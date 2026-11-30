'use strict';

const { nickname, nameIndex, totalNames } = require('../nickname_lookup_core.js');

const pageSize = 50;
const searchScanSize = 500;
const pageScanSize = 4000;
const shardSize = 65536;
const retentionMs = 30 * 86400000;

const RECORD = `
local function remember(total, candidates, bitmap, offset, name, state, checkedAt, now, retention)
  if redis.call('SETBIT', bitmap, offset, 1) == 0 then redis.call('INCR', total) end
  if state == 'missing' and checkedAt > now - retention then
    redis.call('ZADD', candidates, checkedAt, name)
    redis.call('PEXPIRE', candidates, retention)
  elseif state == 'found' then
    redis.call('ZREM', candidates, name)
  end
end
`;

const IMPORT = RECORD + `
local cursor = redis.call('GET', KEYS[1]) or '0'
if cursor ~= ARGV[1] then return cursor end
local now = tonumber(ARGV[3])
local retention = tonumber(ARGV[4])
for i = 4, #KEYS, 2 do
  local j = i + 1
  local raw = redis.call('GET', KEYS[i])
  if raw then
    local ok, result = pcall(cjson.decode, raw)
    if ok and type(result) == 'table' and type(result.checkedAt) == 'number' and
      (result.state == 'found' or result.state == 'missing') then
      remember(KEYS[2], KEYS[3], KEYS[i+1], tonumber(ARGV[j]), ARGV[j+1], result.state, result.checkedAt, now, retention)
    end
  end
end
redis.call('SET', KEYS[1], ARGV[2])
return ARGV[2]
`;

const READ = `
local checked = tonumber(redis.call('GET', KEYS[1]) or '0')
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
local count = redis.call('ZCARD', KEYS[2])
local pageSize = tonumber(ARGV[3])
local pages = math.max(1, math.ceil(count / pageSize))
local page = math.min(pages, tonumber(ARGV[2]))
local entries = {}
if page > 0 then
  entries = redis.call('ZREVRANGE', KEYS[2], (page - 1) * pageSize, page * pageSize - 1, 'WITHSCORES')
end
return {checked, count, page, pages, entries}
`;

const READ_CANDIDATES = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
local start = 0
if ARGV[2] ~= '' then
  local score = redis.call('ZSCORE', KEYS[1], ARGV[2])
  if score and tonumber(score) == tonumber(ARGV[3]) then
    start = redis.call('ZREVRANK', KEYS[1], ARGV[2]) + 1
  else
    start = redis.call('ZCOUNT', KEYS[1], '(' .. ARGV[3], '+inf')
  end
end
return redis.call('ZREVRANGE', KEYS[1], start, start + tonumber(ARGV[4]), 'WITHSCORES')
`;

function createNicknameArchive(command, prefix) {
  const total = prefix + ':checked:total';
  const candidates = prefix + ':missing:recent';
  const migration = prefix + ':archive:import';
  const results = prefix + ':result:';

  function position(name) {
    const index = nameIndex(name);
    return {
      key: prefix + ':checked:' + Math.floor(index / shardSize),
      offset: index % shardSize
    };
  }

  async function backfill() {
    let cursor = String(await command(['GET', migration]) || '0');
    const stopAt = Date.now() + 2500;
    for (let step = 0; cursor !== 'done' && step < 8 && Date.now() < stopAt; step++) {
      const [next, resultKeys] = await command(['SCAN', cursor, 'MATCH', results + '*', 'COUNT', 100]);
      const keys = [migration, total, candidates];
      const args = [cursor, String(next) === '0' ? 'done' : String(next), Date.now(), retentionMs];
      for (const key of resultKeys) {
        const name = key.slice(results.length);
        if (!nickname.test(name)) continue;
        const bit = position(name);
        keys.push(key, bit.key);
        args.push(bit.offset, name);
      }
      cursor = String(await command(['EVAL', IMPORT, keys.length, ...keys, ...args]));
    }
    return cursor !== 'done';
  }

  async function overview(page) {
    const importing = await backfill();
    const [checked, missing, current, pages, entries] = await command([
      'EVAL', READ, 2, total, candidates, Date.now() - retentionMs, page, pageSize
    ]);
    const names = [];
    for (let i = 0; i < entries.length; i += 2) {
      names.push({ name: entries[i], checkedAt: Number(entries[i + 1]) });
    }
    return { checked, total: totalNames, missing, page: current, pages, names, importing };
  }

  function readCandidates(after, scanSize, cutoff) {
    return command([
      'EVAL', READ_CANDIDATES, 1, candidates, cutoff,
      after?.name ?? '', after?.checkedAt ?? 0, scanSize
    ]);
  }

  async function searchCandidates(match, after) {
    const entries = await readCandidates(after, searchScanSize, Date.now() - retentionMs);
    const names = [];
    let cursor = '';
    for (let i = 0; i < entries.length; i += 2) {
      const name = entries[i];
      const checkedAt = Number(entries[i + 1]);
      if (i === 2 * searchScanSize || names.length === pageSize) break;
      cursor = i + 2 < entries.length ? `${name}.${checkedAt}` : '';
      if (after && checkedAt === after.checkedAt && name >= after.name) continue;
      if (match(name)) names.push({ name });
    }
    return { names, cursor };
  }

  async function searchCandidatePage(match, requestedPage) {
    const cutoff = Date.now() - retentionMs;
    const start = (requestedPage - 1) * pageSize;
    const names = [];
    let lastNames = [];
    let missing = 0;
    let after;
    for (;;) {
      const entries = await readCandidates(after, pageScanSize, cutoff);
      const end = Math.min(entries.length, 2 * pageScanSize);
      for (let i = 0; i < end; i += 2) {
        const name = entries[i];
        if (after && Number(entries[i + 1]) === after.checkedAt && name >= after.name) continue;
        if (!match(name)) continue;
        const entry = { name };
        if (missing % pageSize === 0) lastNames = [];
        lastNames.push(entry);
        if (missing >= start && missing < start + pageSize) names.push(entry);
        missing++;
      }
      if (entries.length <= end) break;
      after = { name: entries[end - 2], checkedAt: Number(entries[end - 1]) };
    }
    const pages = Math.max(1, Math.ceil(missing / pageSize));
    return { names: requestedPage > pages ? lastNames : names, missing, page: Math.min(requestedPage, pages), pages };
  }

  return { total, candidates, position, overview, searchCandidates, searchCandidatePage };
}

module.exports = { createNicknameArchive, RECORD, retentionMs, candidatePageSize: pageSize };
