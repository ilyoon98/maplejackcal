'use strict';

const { nickname, nameIndex, totalNames } = require('../nickname_lookup_core.js');

const pageSize = 50;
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

  return { total, candidates, position, overview };
}

module.exports = { createNicknameArchive, RECORD, retentionMs, candidatePageSize: pageSize };
