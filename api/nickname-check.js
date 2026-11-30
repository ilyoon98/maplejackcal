'use strict';

const NexonApi = require('../nexon_api.js');
const { batchSize, candidateMatcher, nickname, lookup, totalNames, pageSize } = require('../nickname_lookup_core.js');
const { createNicknameStore } = require('../server/nickname-store.cjs');
const { candidatePageSize } = require('../server/nickname-archive.cjs');

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  req.setEncoding('utf8');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 4096) throw new SyntaxError('Body too large');
  }
  return JSON.parse(raw);
}

const validName = name => typeof name === 'string' && name.length === 2 && nickname.test(name);
const validPage = page => Number.isSafeInteger(page) && page >= 1 && page <= Math.ceil(totalNames / candidatePageSize);

async function check(api, names) {
  const get = api.get.bind(api);
  const attempts = await Promise.allSettled(names.map(name => lookup(get, name, AbortSignal.timeout(5000))));
  let issue = null;
  let ratePauseMs = 0;
  const results = attempts.map((attempt, index) => {
    const name = names[index];
    if (attempt.status === 'fulfilled') return { name, state: attempt.value, checkedAt: Date.now() };
    const error = attempt.reason;
    if (error.rateLimited) {
      ratePauseMs = Math.max(ratePauseMs, error.retryAfterMs || 5000);
      issue = 'rateLimited';
    } else if (!issue && (error.status === 403 || error.code === 'OPENAPI00005')) {
      issue = 'sharedUnavailable';
    }
    return { name, state: 'error' };
  });
  if (!issue && results.some(result => result.state === 'error')) issue = 'upstream';
  return { results, issue, ratePauseMs };
}

function createHandler(env = process.env, fetchImpl = fetch, makeStore = createNicknameStore) {
  return async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    function reply(status, body) {
      res.statusCode = status;
      res.end(JSON.stringify(body));
    }
    if (req.method === 'GET') {
      const query = new URL(req.url, 'http://localhost').searchParams;
      const isSearch = query.has('search');
      let page = 0;
      let match, after;
      if (isSearch) {
        match = candidateMatcher(query.get('search'));
        const cursor = query.get('after');
        const hasPage = query.has('page');
        if (!match || (hasPage && cursor !== null) || query.size !== (hasPage || cursor !== null ? 2 : 1)) {
          return reply(400, { issue: 'invalid' });
        }
        if (hasPage) {
          page = Number(query.get('page'));
          if (!validPage(page)) return reply(400, { issue: 'invalid' });
        } else if (cursor !== null) {
          const pieces = /^([가-힣]{2})\.([1-9]\d{0,15})$/u.exec(cursor);
          if (!pieces || !Number.isSafeInteger(Number(pieces[2]))) return reply(400, { issue: 'invalid' });
          after = { name: pieces[1], checkedAt: Number(pieces[2]) };
        }
      } else if (query.size) {
        page = Number(query.get('page'));
        if (query.size !== 1 || !validPage(page)) {
          return reply(400, { issue: 'invalid' });
        }
      }
      try {
        const key = env.NICKNAME_NEXON_API_KEY?.trim();
        const store = key && makeStore(key, env);
        if (!store) return reply(503, { issue: 'sharedUnavailable' });
        if (!isSearch) return reply(200, await store.overview(page));
        return reply(200, page ? await store.searchCandidatePage(match, page) : await store.searchCandidates(match, after));
      } catch {
        return reply(503, { issue: 'sharedUnavailable' });
      }
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return reply(405, { issue: 'method' });
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return reply(403, { issue: 'origin' });
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, { issue: 'contentType' });
    }
    let body;
    try {
      body = (await readBody(req)) ?? {};
    } catch {
      return reply(400, { issue: 'invalid' });
    }
    const { action, names, token = '' } = body;
    const apiKey = env.NICKNAME_NEXON_API_KEY?.trim();
    if (action === 'random') {
      const { excluded = [] } = body;
      if (!Array.isArray(excluded) || excluded.length > 2 * pageSize || !excluded.every(validName)) {
        return reply(400, { issue: 'invalid' });
      }
      try {
        const store = apiKey && makeStore(apiKey, env);
        if (!store) return reply(503, { issue: 'sharedUnavailable' });
        return reply(200, await store.randomBatch(excluded));
      } catch {
        return reply(503, { issue: 'sharedUnavailable' });
      }
    }
    if (action !== undefined || !Array.isArray(names) || names.length < 1 || names.length > batchSize ||
        !names.every(validName) || (token !== '' && (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token))) ||
        new Set(names).size !== names.length) {
      return reply(400, { issue: 'invalid' });
    }

    let store, reservation;
    const startedAt = Date.now();
    try {
      store = apiKey && makeStore(apiKey, env);
      if (!store) return reply(503, { issue: 'sharedUnavailable' });
      reservation = await store.reserve(names, token);
    } catch {
      return reply(503, { issue: 'sharedUnavailable' });
    }
    if (!reservation.names.length) {
      return reply(200, { results: reservation.cached, waitMs: reservation.waitMs, issue: reservation.issue });
    }

    const api = new NexonApi(fetchImpl, () => apiKey);
    const { results, issue, ratePauseMs } = await check(api, reservation.names);
    let saved = new Set();
    try {
      saved = await store.complete(reservation.owner, results, ratePauseMs);
    } catch {}
    for (const result of results) {
      if (result.state !== 'error') result.saved = saved.has(result.name);
    }
    return reply(200, {
      results: [...reservation.cached, ...results],
      waitMs: Math.max(0, reservation.waitMs - (Date.now() - startedAt)),
      issue,
      cacheFailed: results.some(result => result.saved === false)
    });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
