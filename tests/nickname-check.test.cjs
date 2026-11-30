'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../api/nickname-check.js');
const { nameAt } = require('../nickname_lookup_core.js');
const { createNicknameArchive } = require('../server/nickname-archive.cjs');
const { createNicknameStore } = require('../server/nickname-store.cjs');

function request(handler, names, url, body = { names }) {
  return new Promise((resolve, reject) => {
    const req = url
      ? { method: 'GET', url, headers: {} }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body };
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

test('랜덤 예약은 전달받은 제외 목록만 받고 예약 토큰을 후속 조회에 전달한다', async () => {
  const token = '00000000-0000-4000-8000-000000000001';
  const store = {
    async randomBatch(excluded) {
      assert.deepEqual(excluded, ['다라']);
      return { names: ['가나'], token };
    },
    async reserve(names, claimed) {
      assert.equal(claimed, token);
      return { names: [], cached: [{ name: names[0], state: 'found' }] };
    }
  };
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'test-key' },
    async () => { throw new Error('Unexpected Nexon lookup'); }, () => store);
  const allocated = await request(handler, null, null, { action: 'random', excluded: ['다라'] });
  assert.deepEqual(allocated.body, { names: ['가나'], token });
  assert.equal((await request(handler, null, null, { action: 'random', excluded: ['bad'] })).status, 400);
  assert.equal((await request(handler, ['가나'], null, { names: ['가나'], token: 'bad' })).status, 400);
  assert.equal((await request(handler, ['가나'], null, { names: ['가나'], token })).body.results[0].state, 'found');
});

test('전체 진행도와 후보 페이지는 공용 저장소를 읽으며 넥슨 API를 호출하지 않는다', async () => {
  const seen = [];
  const store = {
    async overview(page) {
      seen.push(page);
      return { checked: 123, total: 124813584, names: page ? [{ name: '온솔', checkedAt: 456 }] : [] };
    }
  };
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'test-key' },
    async () => { throw new Error('Unexpected Nexon lookup'); }, () => store);
  assert.deepEqual((await request(handler, null, '/api/nickname-check')).body.names, []);
  assert.deepEqual((await request(handler, null, '/api/nickname-check?page=2')).body.names, [{ name: '온솔', checkedAt: 456 }]);
  assert.equal((await request(handler, null, '/api/nickname-check?page=0')).status, 400);
  assert.equal((await request(handler, null, '/api/nickname-check?page=2&page=3')).status, 400);
  assert.deepEqual(seen, [0, 2]);
});

test('후보 검색은 읽은 구간을 이어 가며 초성과 받침 없는 입력을 처리한다', async () => {
  const now = Date.now();
  const names = [...Array.from({ length: 500 }, (_, index) => nameAt(index)), '슬희', '서희'];
  const archive = createNicknameArchive(async ([command, , keyCount, , cutoff, after, , count]) => {
    assert.equal(command, 'EVAL');
    assert.equal(keyCount, 1);
    assert.ok(cutoff < now);
    const start = after ? names.indexOf(after) + 1 : 0;
    return names.slice(start, start + count + 1).flatMap((name, index) => [name, String(now - start - index)]);
  }, 'test');
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'test-key' },
    async () => { throw new Error('Unexpected Nexon lookup'); }, () => archive);
  for (const term of ['ㅅㅎ', '스']) {
    const url = '/api/nickname-check?search=' + encodeURIComponent(term);
    const first = await request(handler, null, url);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.names, []);
    assert.ok(first.body.cursor);
    const next = await request(handler, null, url + '&after=' + encodeURIComponent(first.body.cursor));
    assert.deepEqual(next.body, {
      names: term === 'ㅅㅎ' ? [{ name: '슬희' }, { name: '서희' }] : [{ name: '슬희' }],
      cursor: ''
    });
  }
  assert.equal((await request(handler, null, '/api/nickname-check?search=abc')).status, 400);
  assert.equal((await request(handler, null, '/api/nickname-check?search=abc&search=abc')).status, 400);
  assert.equal((await request(handler, null, '/api/nickname-check?search=스&after=invalid')).status, 400);
});

test('후보 검색 페이지는 전체 일치 건수를 집계하고 해당 페이지의 최대 50개만 반환한다', async () => {
  const now = Date.now();
  const matching = Array.from({ length: 53 }, (_, index) => '슬' + String.fromCharCode('하'.charCodeAt(0) + index));
  const names = [...Array.from({ length: 3990 }, (_, index) => nameAt(index)), ...matching];
  const archive = createNicknameArchive(async ([command, , keyCount, , cutoff, after, , count]) => {
    assert.equal(command, 'EVAL');
    assert.equal(keyCount, 1);
    assert.ok(cutoff < now);
    const start = after ? names.indexOf(after) + 1 : 0;
    return names.slice(start, start + count + 1).flatMap((name, index) => [name, String(now - start - index)]);
  }, 'test');
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'test-key' },
    async () => { throw new Error('Unexpected Nexon lookup'); }, () => archive);
  const url = '/api/nickname-check?search=' + encodeURIComponent('ㅅㅎ') + '&page=';
  for (const requested of [1, 2, 3]) {
    const page = Math.min(2, requested);
    const response = await request(handler, null, url + requested);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      names: matching.slice((page - 1) * 50, page * 50).map(name => ({ name })),
      missing: 53, page, pages: 2
    });
  }
  assert.deepEqual((await request(handler, null, '/api/nickname-check?search=쀍&page=1')).body,
    { names: [], missing: 0, page: 1, pages: 1 });
  assert.equal((await request(handler, null, url + '0')).status, 400);
  assert.equal((await request(handler, null, url + '2&after=슬희.1234')).status, 400);
});

test('만료된 캐시의 조회 이력과 후보 기록을 받아 새 넥슨 요청 없이 응답한다', async () => {
  const env = { NICKNAME_NEXON_API_KEY: 'test-key' };
  const checkedAt = Date.now() - 3600000;
  const store = createNicknameStore('test-key', env, async args => {
    const keyCount = args[2];
    const keys = args.slice(3, 3 + keyCount);
    const params = args.slice(3 + keyCount);
    assert.equal(keyCount, 12);
    assert.match(keys[5], /:missing:recent$/);
    assert.deepEqual(keys.slice(6, 10).map(key => key.split(':').slice(-2).join(':')),
      ['result:가나', 'result:다라', 'lock:가나', 'lock:다라']);
    const archive = createNicknameArchive(null, keys[5].split(':missing:recent')[0]);
    const first = archive.position('가나');
    const second = archive.position('다라');
    assert.deepEqual(keys.slice(10), [first.key, second.key]);
    assert.deepEqual(params.slice(5), ['가나', '다라', first.offset, second.offset]);
    return [[JSON.stringify({ state: 'missing', checkedAt }), '{"state":"recorded"}'], [], 0, ''];
  });
  const handler = createHandler(env, async () => { throw new Error('Unexpected Nexon lookup'); }, () => store);
  assert.deepEqual((await request(handler, ['가나', '다라'])).body.results, [
    { name: '가나', state: 'missing', checkedAt, cached: true },
    { name: '다라', state: 'recorded', cached: true }
  ]);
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
