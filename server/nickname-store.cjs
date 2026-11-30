'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { redisCommand } = require('./rate-store.cjs');
const { intervalMs, pageSize, randomNames, totalNames, nameAt } = require('../nickname_lookup_core.js');
const { createNicknameArchive, RECORD, retentionMs } = require('./nickname-archive.cjs');

const prefix = '{maplejackcal:nickname:v1}';
const cacheTtl = { found: 86400, missing: 900 };

// Reserve names and quota together so simultaneous requests reuse in-flight lookups.
const RESERVE = `
local count = (#KEYS - 6) / 3
local cached, eligible, admitted = {}, {}, {}
local waiting = 0
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
for i = 1, count do
  local value = redis.call('GET', KEYS[6+i])
  local name = ARGV[5+i]
  local bitmapOffset = tonumber(ARGV[5+count+i])
  if not value and bitmapOffset >= 0 and redis.call('GETBIT', KEYS[6+2*count+i], bitmapOffset) == 1 then
    local checkedAt = tonumber(redis.call('ZSCORE', KEYS[6], name) or '0')
    if checkedAt > now - tonumber(ARGV[5]) then
      value = cjson.encode({state = 'missing', checkedAt = checkedAt})
    else
      value = '{"state":"recorded"}'
    end
  end
  cached[i] = value or ''
  if not value then
    local expires = tonumber(redis.call('ZSCORE', KEYS[4], name) or '0')
    local reserved = expires > now and redis.call('HGET', KEYS[5], name) ~= ARGV[4]
    if not reserved and redis.call('EXISTS', KEYS[6+count+i]) == 0 then
      table.insert(eligible, i)
    else
      waiting = 500
    end
  end
end
if #eligible == 0 then return {cached, admitted, waiting, ''} end
if redis.call('EXISTS', KEYS[3]) == 1 then return {cached, admitted, 0, 'rateLimited'} end
local gate = redis.call('PTTL', KEYS[1])
local used = gate > 0 and tonumber(redis.call('GET', KEYS[1])) or 0
if used >= 4 then return {cached, admitted, gate, ''} end

redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - 86400000)
local remaining = tonumber(ARGV[2]) - redis.call('ZCARD', KEYS[2])
if remaining <= 0 then return {cached, admitted, 0, 'dailyLimit'} end

local limit = math.min(remaining, #eligible, 4 - used)
for n = 1, limit do
  local i = eligible[n]
  redis.call('ZADD', KEYS[2], now, ARGV[1] .. ':' .. i)
  redis.call('SET', KEYS[6+count+i], ARGV[1], 'PX', 15000)
  table.insert(admitted, i)
end
redis.call('PEXPIRE', KEYS[2], 86400000)
if gate > 0 then
  redis.call('INCRBY', KEYS[1], limit)
else
  redis.call('SET', KEYS[1], limit, 'PX', ARGV[3])
  gate = tonumber(ARGV[3])
end
return {cached, admitted, used + limit >= 4 and gate or waiting, ''}
`;

const RANDOM = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local count = math.min(tonumber(ARGV[2]), tonumber(ARGV[3]) - tonumber(redis.call('GET', KEYS[1]) or '0'))
if count <= 0 then return {'exhausted', {}} end
if redis.call('EXISTS', KEYS[5]) == 1 then return {'rateLimited', {}} end
if tonumber(ARGV[4]) - redis.call('ZCOUNT', KEYS[4], now - 86400000, '+inf') < count then
  return {'dailyLimit', {}}
end
local expired = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now)
for _, name in ipairs(expired) do
  redis.call('ZREM', KEYS[2], name)
  redis.call('HDEL', KEYS[3], name)
end
if redis.call('ZCARD', KEYS[2]) + count > 1500 then return {'sharedBusy', {}} end
local selected = {}
for k = 6, #KEYS, 3 do
  local j = 5 + ((k - 6) / 3) * 2
  local name = ARGV[j]
  if not redis.call('ZSCORE', KEYS[2], name) and redis.call('EXISTS', KEYS[k+1], KEYS[k+2]) == 0
      and redis.call('GETBIT', KEYS[k], tonumber(ARGV[j+1])) == 0 then
    table.insert(selected, name)
    if #selected == count then break end
  end
end
if #selected < count then return {'sampleSmall', {}} end
for _, name in ipairs(selected) do
  redis.call('ZADD', KEYS[2], now + 180000, name)
  redis.call('HSET', KEYS[3], name, ARGV[1])
end
redis.call('PEXPIRE', KEYS[2], 180000)
redis.call('PEXPIRE', KEYS[3], 180000)
return {'', selected, now + 180000}
`;

const COMPLETE = RECORD + `
local pause = tonumber(ARGV[2])
if pause > 0 and pause > redis.call('PTTL', KEYS[1]) then
  redis.call('SET', KEYS[1], '1', 'PX', pause)
end
local saved = {}
local now = tonumber(ARGV[3])
local retention = tonumber(ARGV[4])
for i = 6, #KEYS, 3 do
  if redis.call('GET', KEYS[i]) == ARGV[1] then
    local n = (i - 6) / 3
    local j = 5 + n * 6
    local value = ARGV[j]
    local ttl = tonumber(ARGV[j+1])
    if ttl > 0 then
      local offset = tonumber(ARGV[j+2])
      if offset >= 0 then
        remember(KEYS[2], KEYS[3], KEYS[i+2], offset, ARGV[j+3], ARGV[j+4], tonumber(ARGV[j+5]), now, retention)
        redis.call('ZREM', KEYS[4], ARGV[j+3])
        redis.call('HDEL', KEYS[5], ARGV[j+3])
      end
      redis.call('SET', KEYS[i+1], value, 'EX', ttl)
      table.insert(saved, n + 1)
    end
    redis.call('DEL', KEYS[i])
  end
end
return saved
`;

function createNicknameStore(apiKey, env = process.env, command = redisCommand(env), scope = '') {
  if (!command || !apiKey) return null;
  const cachePrefix = prefix + (env.VERCEL_ENV === 'preview' ? ':preview' : '') + scope;
  const archive = createNicknameArchive(command, cachePrefix);
  const quotaPrefix = prefix + ':quota:' + createHash('sha256').update(apiKey).digest('hex');
  const pauseKey = quotaPrefix + ':pause';
  const queued = cachePrefix + ':random:queued';
  const owners = cachePrefix + ':random:owners';
  const resultKey = name => cachePrefix + ':result:' + name;
  const lockKey = name => cachePrefix + ':lock:' + name;
  const configuredLimit = Number(env.NICKNAME_NEXON_DAILY_LIMIT);
  const dailyLimit = Number.isInteger(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 20000000
    ? configuredLimit
    : 900;

  async function reserve(names, token = '') {
    const owner = randomUUID();
    const positions = names.map(name => scope ? { key: archive.total, offset: -1 } : archive.position(name));
    const keys = [quotaPrefix + ':gate', quotaPrefix, pauseKey, queued, owners, archive.candidates,
      ...names.map(resultKey), ...names.map(lockKey), ...positions.map(bit => bit.key)];
    const [cached, admitted, waitMs, issue] = await command([
      'EVAL', RESERVE, keys.length, ...keys, owner, dailyLimit, intervalMs, token, retentionMs,
      ...names, ...positions.map(bit => bit.offset)
    ]);
    return {
      owner, waitMs, issue,
      names: admitted.map(index => names[index - 1]),
      cached: names.flatMap((name, index) => {
        if (!cached[index]) return [];
        return [{ ...JSON.parse(cached[index]), name, cached: true }];
      })
    };
  }

  async function randomBatch(excluded) {
    const token = randomUUID();
    for (let attempt = 0; attempt < 4; attempt++) {
      const candidates = new Set(attempt === 0 ? randomNames(160, excluded) : []);
      while (candidates.size < 160) {
        const name = nameAt(Math.floor(Math.random() * totalNames));
        if (!excluded.includes(name)) candidates.add(name);
      }
      const keys = [archive.total, queued, owners, quotaPrefix, pauseKey];
      const args = [token, pageSize, totalNames, dailyLimit];
      for (const name of candidates) {
        const bit = archive.position(name);
        keys.push(bit.key, resultKey(name), lockKey(name));
        args.push(name, bit.offset);
      }
      const [issue, names, expiresAt] = await command(['EVAL', RANDOM, keys.length, ...keys, ...args]);
      if (issue !== 'sampleSmall') return { issue, names, token, expiresAt };
    }
    return { issue: 'sharedBusy', names: [] };
  }

  async function complete(owner, results, ratePauseMs) {
    const keys = [pauseKey, archive.total, archive.candidates, queued, owners];
    const values = [];
    for (const { name, state, checkedAt, data, ttl } of results) {
      const bit = !scope && (state === 'found' || state === 'missing') ? archive.position(name) : null;
      keys.push(lockKey(name), resultKey(name), bit?.key ?? archive.total);
      values.push(JSON.stringify({ state, checkedAt, data }), ttl ?? cacheTtl[state] ?? 0,
        bit?.offset ?? -1, name, state, checkedAt ?? 0);
    }
    const saved = await command(['EVAL', COMPLETE, keys.length, ...keys, owner, Math.ceil(ratePauseMs), Date.now(), retentionMs, ...values]);
    return new Set(saved.map(index => results[index - 1].name));
  }

  return {
    reserve, complete, randomBatch, overview: archive.overview,
    searchCandidates: archive.searchCandidates, searchCandidatePage: archive.searchCandidatePage
  };
}

module.exports = { createNicknameStore };
