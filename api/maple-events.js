'use strict';

const NexonApi = require('../nexon_api.js');
const sunday = require('../sunday_event.js');
const { createNicknameStore } = require('../server/nickname-store.cjs');
const { redisCommand } = require('../server/rate-store.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function createHandler(env = process.env, fetchImpl = fetch, makeStore = key =>
  createNicknameStore(key, env, redisCommand(env, fetchImpl), ':events')) {
  return async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const reply = (status, value) => {
      res.statusCode = status;
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return reply(405, { error: 'METHOD_NOT_ALLOWED' });
    }
    if (new URL(req.url, 'https://localhost').search) return reply(400, { error: 'INVALID_QUERY' });

    const key = env.NICKNAME_NEXON_API_KEY?.trim();
    try {
      const store = key && makeStore(key);
      if (!store) return reply(503, { error: 'EVENTS_UNAVAILABLE' });
      const api = new NexonApi(fetchImpl, () => key);
      const load = async (name, ttl, fetchData) => {
        const deadline = Date.now() + 2500;
        let claim = await store.reserve([name]);
        while (!claim.names.length && !claim.cached.length && !claim.issue && Date.now() < deadline) {
          await pause(Math.min(claim.waitMs || 500, 1100));
          claim = await store.reserve([name]);
        }
        if (claim.cached.length) return claim.cached[0].data;
        if (!claim.names.length) throw new Error('EVENTS_BUSY');
        const checkedAt = Date.now();
        let data, ratePause = 0;
        try {
          data = await fetchData();
          return data;
        } catch (error) {
          if (error.rateLimited) ratePause = error.retryAfterMs || 5000;
          throw error;
        } finally {
          try {
            await store.complete(claim.owner, [{ name, state: data ? 'found' : 'error', checkedAt, data, ttl: data ? ttl : 0 }], ratePause);
          } catch {}
        }
      };
      const event_notice = await load('list', 900, async () => {
        const body = await api.get('/notice-event', {}, { signal: AbortSignal.timeout(5000), strictJson: true });
        if (!Array.isArray(body?.event_notice)) throw new Error('INVALID_EVENTS');
        return body.event_notice.map(sunday.safeEvent).filter(Boolean);
      });
      const now = Date.now();
      const event = sunday.isWithinDisplayWindow(now) && sunday.selectEvent(event_notice, sunday.latestRefreshAt(now), now);
      let sunday_event = null;
      if (event && Number.isSafeInteger(event.notice_id) && event.notice_id > 0) {
        try {
          const images = await load('sunday:' + event.notice_id, 1800, async () => {
            const detail = await api.get('/notice-event/detail', { notice_id: event.notice_id }, {
              signal: AbortSignal.timeout(5000), strictJson: true
            });
            return sunday.extractImageUrls(detail?.contents);
          });
          sunday_event = { notice_id: event.notice_id, image_urls: images };
        } catch {}
      }
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
      return reply(200, { event_notice, sunday_event });
    } catch {
      return reply(503, { error: 'EVENTS_UNAVAILABLE' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
