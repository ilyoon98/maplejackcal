'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHandler } = require('../api/maple-events.js');

function request(handler, url = '/api/maple-events', method = 'GET') {
  return new Promise((resolve, reject) => {
    const res = {
      setHeader() {},
      end(raw) { resolve({ status: this.statusCode, body: JSON.parse(raw) }); }
    };
    handler({ method, url }, res).catch(reject);
  });
}

test('공개 이벤트와 썬데이 이미지만 반환하고 다음 호출에 공용 기록을 읽는다', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-28T04:00:00Z') });
  const map = new Map();
  const store = {
    async reserve(names) {
      const [name] = names;
      return { owner: 'test', names: map.has(name) ? [] : names, cached: map.has(name) ? [map.get(name)] : [] };
    },
    async complete(owner, results) {
      assert.equal(owner, 'test');
      for (const result of results) map.set(result.name, result);
    }
  };
  const calls = [];
  const handler = createHandler({ NICKNAME_NEXON_API_KEY: 'events-test-key' }, async (raw, init) => {
    assert.equal(init.headers['x-nxopen-api-key'], 'events-test-key');
    const url = new URL(raw);
    calls.push(url.pathname);
    if (url.pathname.endsWith('/notice-event/detail')) {
      assert.equal(url.searchParams.get('notice_id'), '111');
      return Response.json({ contents: '<img src="https://maplestory.nexon.com/event.png"><img src="https://other.test/external.png">' });
    }
    assert.ok(url.pathname.endsWith('/notice-event'));
    return Response.json({ event_notice: [{
      notice_id: 111, title: '썬데이 메이플', url: 'https://maplestory.nexon.com/News/Event/111',
      date_event_start: '2026-11-29T00:00:00+09:00', date_event_end: '2026-11-29T23:59:59+09:00',
      internal_field: 'omit-me'
    }, { notice_id: 222, title: '다른 도메인', url: 'https://other.test/' }] });
  }, () => store);

  const first = await request(handler);
  assert.equal(first.status, 200);
  assert.equal(first.body.event_notice.length, 1);
  assert.deepEqual(first.body.sunday_event, { notice_id: 111, image_urls: ['https://maplestory.nexon.com/event.png'] });
  assert.doesNotMatch(JSON.stringify(first.body), /events-test-key|omit-me|other\.test/);
  assert.deepEqual(await request(handler), first);
  assert.equal(calls.length, 2);
  assert.equal((await request(handler, '/api/maple-events?notice_id=222')).status, 400);
  assert.equal((await request(handler, '/api/maple-events', 'POST')).status, 405);
  assert.equal(calls.length, 2);
});
