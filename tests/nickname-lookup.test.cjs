const assert = require('node:assert/strict');
const { test } = require('node:test');
const core = require('../nickname_lookup_core.js');
const NexonApi = require('../nexon_api.js');

test('every Hangul pair is addressable by page in code point order', () => {
  const range = core.combinations('', '', false);
  assert.equal(range.total, 124813584);
  assert.equal(core.totalNames, range.total);
  assert.equal(range.pages, 1248136);
  assert.equal(range.page(1)[0], '가가');
  assert.deepEqual(range.page(112).slice(71, 73), ['가힣', '각가']);
  assert.equal(core.nameIndex('가가'), 0);
  assert.equal(core.nameIndex('각가'), 11172);
  assert.equal(core.nameIndex('힣힣'), range.total - 1);
  assert.equal(range.page(range.pages).length, 84);
  assert.equal(range.page(range.pages).at(-1), '힣힣');
  assert.deepEqual(range.page(range.pages + 1), []);

  const ending = core.combinations('', '달', false);
  assert.equal(ending.total, 11172);
  assert.deepEqual(ending.page(1).slice(0, 2), ['가달', '각달']);
  assert.equal(core.combinations('', '', true).total, 159201);
  assert.deepEqual(core.combinations('가', '', true).page(1).slice(0, 3), ['가가', '가개', '가갸']);
  assert.equal(core.combinations('달', '', true).total, 399);
  assert.deepEqual(core.combinations('달', '', true).page(1).slice(0, 3), ['달가', '달개', '달갸']);
  assert.deepEqual(core.combinations('', '빛', true).page(1).slice(0, 3), ['가빛', '개빛', '갸빛']);
  assert.deepEqual(core.combinations('달', '빛', true).page(1), ['달빛']);
});

test('direct input accepts decomposed Hangul and deduplicates normalized names', () => {
  assert.deepEqual(core.parseNames(`${'단풍'.normalize('NFD')}, 단풍，달빛\n여울`), {
    names: ['단풍', '달빛', '여울'], invalid: undefined
  });
  assert.equal(core.parseNames('단풍, ㄱ나').invalid, 'ㄱ나');
  assert.deepEqual(core.parseNames('단풍 , 달빛\r\n 여울').names, ['단풍', '달빛', '여울']);
  assert.equal(core.parseNames('단풍 달빛').invalid, '단풍 달빛');
});

test('shared candidate search matches initials and syllables typed before their final consonant', () => {
  for (const query of ['슬희', 'ㅅㅎ', 'ᄉᄒ', '스', '스ㅎ', '희', '슬']) {
    assert.equal(core.candidateMatcher(query)('슬희'), true, query);
  }
  assert.equal(core.candidateMatcher('ㅅㅎ')('희슬'), false);
  assert.equal(core.candidateMatcher('스')('서희'), false);
  assert.equal(core.candidateMatcher('슴')('슬희'), false);
  assert.equal(core.candidateMatcher('ㅎ')('희슬'), true);
  for (const query of ['', 'ㅅ ㅎ', 'ㄳ', 'abc', '슬희야']) assert.equal(core.candidateMatcher(query), null);
});

test('random suggestions contain two Hangul syllables and do not repeat entered names', () => {
  const first = core.randomNames(core.pageSize);
  const next = core.randomNames(core.pageSize, first);
  assert.equal(first.length, 100);
  assert.equal(next.length, 100);
  assert.equal(new Set([...first, ...next]).size, 200);
  assert.ok([...first, ...next].every(name => core.nickname.test(name)));
});

test('only an OCID or the documented ambiguous code resolves a nickname', async () => {
  const mock = (status, body) => new NexonApi(async (url, options) => {
    assert.equal(new URL(url).pathname, '/maplestory/v1/id');
    assert.equal(new URL(url).searchParams.get('character_name'), '달빛');
    assert.equal(options.headers['x-nxopen-api-key'], 'test-key');
    return new Response(JSON.stringify(body), { status });
  }, () => 'test-key');
  const lookup = api => core.lookup(api.get.bind(api), '달빛');
  const error = name => ({ error: { name } });
  assert.equal(await lookup(mock(200, { ocid: 'fixture' })), 'found');
  assert.equal(await lookup(mock(400, error('OPENAPI00004'))), 'missing');
  await assert.rejects(lookup(mock(400, error('OPENAPI00005'))), { code: 'OPENAPI00005' });
  await assert.rejects(lookup(mock(429, error('OPENAPI00007'))), { rateLimited: true });
  await assert.rejects(lookup(mock(500, error('OPENAPI00004'))), { status: 500 });
  await assert.rejects(lookup(mock(200, { ocid: null })), /Unexpected character lookup response/);
});
