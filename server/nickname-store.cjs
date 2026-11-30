'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { redisCommand } = require('./rate-store.cjs');
const { intervalMs } = require('../nickname_lookup_core.js');

const prefix = '{maplejackcal:nickname:v1}';
const cacheTtl = { found: 86400, missing: 900 };

// Reserve names and quota together so simultaneous requests reuse in-flight lookups.
const RESERVE = `
local count = (#KEYS - 3) / 2
local cached, eligible, admitted = {}, {}, {}
local waiting = 0
for i = 1, count do
  local value = redis.call('GET', KEYS[3+i])
  cached[i] = value or ''
  if not value then
    if redis.call('EXISTS', KEYS[3+count+i]) == 0 then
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

local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - 86400000)
local remaining = tonumber(ARGV[2]) - redis.call('ZCARD', KEYS[2])
if remaining <= 0 then return {cached, admitted, 0, 'dailyLimit'} end

local limit = math.min(remaining, #eligible, 4 - used)
for n = 1, limit do
  local i = eligible[n]
  redis.call('ZADD', KEYS[2], now, ARGV[1] .. ':' .. i)
  redis.call('SET', KEYS[3+count+i], ARGV[1], 'PX', 15000)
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

const COMPLETE = `
local pause = tonumber(ARGV[2])
if pause > 0 and pause > redis.call('PTTL', KEYS[1]) then
  redis.call('SET', KEYS[1], '1', 'PX', pause)
end
local saved = {}
for i = 2, #KEYS, 2 do
  if redis.call('GET', KEYS[i]) == ARGV[1] then
    local value = ARGV[i+1]
    local ttl = tonumber(ARGV[i+2])
    if ttl > 0 then
      redis.call('SET', KEYS[i+1], value, 'EX', ttl)
      table.insert(saved, i / 2)
    end
    redis.call('DEL', KEYS[i])
  end
end
return saved
`;

function createNicknameStore(apiKey, env = process.env, command = redisCommand(env), scope = '') {
  if (!command || !apiKey) return null;
  const cachePrefix = prefix + (env.VERCEL_ENV === 'preview' ? ':preview' : '') + scope;
  const quotaPrefix = prefix + ':quota:' + createHash('sha256').update(apiKey).digest('hex');
  const pauseKey = quotaPrefix + ':pause';
  const resultKey = name => cachePrefix + ':result:' + name;
  const lockKey = name => cachePrefix + ':lock:' + name;
  const configuredLimit = Number(env.NICKNAME_NEXON_DAILY_LIMIT);
  const dailyLimit = Number.isInteger(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 20000000
    ? configuredLimit
    : 900;

  async function reserve(names) {
    const owner = randomUUID();
    const keys = [quotaPrefix + ':gate', quotaPrefix, pauseKey, ...names.map(resultKey), ...names.map(lockKey)];
    const [cached, admitted, waitMs, issue] = await command([
      'EVAL', RESERVE, keys.length, ...keys, owner, dailyLimit, intervalMs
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

  async function complete(owner, results, ratePauseMs) {
    const keys = [pauseKey];
    const values = [];
    for (const { name, state, checkedAt, data, ttl } of results) {
      keys.push(lockKey(name), resultKey(name));
      values.push(JSON.stringify({ state, checkedAt, data }), ttl ?? cacheTtl[state] ?? 0);
    }
    const saved = await command(['EVAL', COMPLETE, keys.length, ...keys, owner, Math.ceil(ratePauseMs), ...values]);
    return new Set(saved.map(index => results[index - 1].name));
  }

  return { reserve, complete };
}

module.exports = { createNicknameStore };
