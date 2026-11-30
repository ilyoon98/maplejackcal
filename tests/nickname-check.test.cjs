'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../api/nickname-check.js');

function request(handler, names) {
  return new Promise((resolve, reject) => {
    const req = { method: 'POST', headers: { 'content-type': 'application/json' }, body: { names } };
    const res = {
      setHeader() {},
      end(raw) { resolve({ status: this.statusCode, body: JSON.parse(raw) }); }
    };
    handler(req, res).catch(reject);
  });
}

test('공용 기록을 재사용하고 서버 키로 확인한 결과에서 식별자를 제외한다', async () => {
  const cache = new Map([['다라', { state: 'found', checkedAt: 123 }]]);
  const store = {
    async reserve(names) {
      const cached = names.filter(name => cache.has(name)).map(name => ({ name, ...cache.get(name), cached: true }));
      return { owner: 'operation', names: names.filter(name => !cache.has(name)), cached, waitMs: 0 };
    },
    async complete(owner, results) {
      assert.equal(owner, 'operation');
      for (const { name, state, checkedAt } of results) cache.set(name, { state, checkedAt });
      return new Set(results.map(result => result.name));
    }
  };
  const calls = [];
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'server-test-key' }, async (url, options) => {
    const target = new URL(url);
    assert.equal(target.pathname, '/maplestory/v1/id');
    assert.equal(options.headers['x-nxopen-api-key'], 'server-test-key');
    const name = target.searchParams.get('character_name');
    calls.push(name);
    return name === '가나' ? Response.json({ error: { name: 'OPENAPI00004' } }, { status: 400 }) : Response.json({ ocid: 'test-ocid' });
  }, () => store);

  const first = await request(handler, ['가나', '다라', '마바']);
  assert.equal(first.status, 200);
  assert.deepEqual(calls, ['가나', '마바']);
  assert.deepEqual(first.body.results.map(({ name, state }) => [name, state]), [
    ['다라', 'found'], ['가나', 'missing'], ['마바', 'found']
  ]);
  assert.doesNotMatch(JSON.stringify(first.body), /server-test-key|test-ocid/);
  assert.ok(first.body.results.filter(result => !result.cached).every(result => result.saved));
  assert.doesNotMatch(JSON.stringify([...cache]), /server-test-key|test-ocid/);
  const again = await request(handler, ['가나', '다라', '마바']);
  assert.ok(again.body.results.every(result => result.cached));
  assert.equal(calls.length, 2);
});

test('한도에 걸린 후보는 미조회로 처리하지 않고 넥슨 재시도 대기시간을 전달한다', async () => {
  const store = {
    async reserve(names) { return { owner: 'one', names, cached: [], waitMs: 0 }; },
    async complete(owner, results, ratePauseMs) {
      assert.equal(owner, 'one');
      assert.deepEqual(results, [{ name: '가나', state: 'error' }]);
      assert.equal(ratePauseMs, 7000);
      return new Set();
    }
  };
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'test-key' }, async () =>
    new Response('', { status: 429, headers: { 'Retry-After': '7' } }), () => store);
  const response = await request(handler, ['가나']);
  assert.equal(response.status, 200);
  assert.equal(response.body.issue, 'rateLimited');
  assert.equal(response.body.results[0].state, 'error');
  assert.equal(response.body.cacheFailed, false);
});

test('비정상 후보와 한도를 넘긴 묶음을 거부하고 공용 설정이 없으면 명확하게 응답한다', async () => {
  const handler = createHandler({}, async () => { throw new Error('Unexpected upstream lookup'); });
  for (const names of [[], ['가나', '가나'], ['ab'], ['다라\n'], ['가가', '나나', '다다', '라라', '마마']]) {
    assert.equal((await request(handler, names)).status, 400);
  }
  assert.deepEqual(await request(handler, ['가나']), { status: 503, body: { issue: 'sharedUnavailable' } });
});
