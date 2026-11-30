(function (root) {
  'use strict';

  const firstCode = 0xac00;
  const syllableCount = 0xd7a3 - firstCode + 1;
  const totalNames = syllableCount ** 2;
  const syllable = /^[가-힣]$/u;
  const nickname = /^[가-힣]{2}$/u;
  const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const pageSize = 100;
  const batchSize = 4;
  const intervalMs = 1100;
  const randomSyllables = [...new Set((
    '가각간감갑강개건검결경고곤곰공과구국굴궁규금기길꽃나낙난남낭내노논놀누눈늘니닐' +
    '다단달담당대더도독돈돌동두둔둥드들라락란람랑래량러려로록론루룬류리린림마말맑매' +
    '머메모목몽무묵문물미민밀바박반밤방배백별보복봄부불비빛사산살상새샘서석선설섬성' +
    '세소솔송수순숲슬시신심아안알암애야약양어언얼여연열염영예오옥온올와우운울원유윤' +
    '율은의이인일자잔잠장재저적전절점정제조종주준줄지진찬채천청초추춘치카코쿠타태' +
    '토투파판팔패포푸풀풍피하한해향현호홍화환효후훈휘희'
  ))];

  function normalize(value) {
    return value.trim().normalize('NFC');
  }

  function nameIndex(name) {
    return (name.charCodeAt(0) - firstCode) * syllableCount + name.charCodeAt(1) - firstCode;
  }

  function nameAt(index) {
    return String.fromCharCode(firstCode + Math.floor(index / syllableCount), firstCode + index % syllableCount);
  }

  function parseNames(value) {
    const tokens = value.split(/[,，\r\n]+/u).map(normalize).filter(Boolean);
    const names = [...new Set(tokens)];
    return { names, invalid: names.find(name => !nickname.test(name)) };
  }

  function candidateMatcher(value) {
    const query = [...normalize(value).replace(/[\u1100-\u1112]/gu, letter => initials[letter.charCodeAt(0) - 0x1100])];
    if (!query.length || query.length > 2 || query.some(letter => !syllable.test(letter) && !initials.includes(letter))) return null;
    function matchesAt(name, start) {
      return query.every((letter, index) => {
        const offset = name.charCodeAt(start + index) - firstCode;
        if (!syllable.test(letter)) return letter === initials[Math.floor(offset / (21 * 28))];
        const expected = letter.charCodeAt(0) - firstCode;
        return expected % 28 ? offset === expected : Math.floor(offset / 28) === expected / 28;
      });
    }
    return name => matchesAt(name, 0) || (query.length === 1 && matchesAt(name, 1));
  }

  function randomNames(count, existing = []) {
    const used = new Set(existing);
    const names = [];
    const pick = () => randomSyllables[Math.floor(Math.random() * randomSyllables.length)];
    while (names.length < count) {
      const name = pick() + pick();
      if (used.has(name)) continue;
      used.add(name);
      names.push(name);
    }
    return names;
  }

  function axis(letter, noFinal) {
    if (letter) return { count: 1, at: () => letter };
    const step = noFinal ? 28 : 1;
    return { count: syllableCount / step, at: index => String.fromCharCode(firstCode + index * step) };
  }

  function combinations(first, last, noFinal) {
    const left = axis(first, noFinal);
    const right = axis(last, noFinal);
    const total = left.count * right.count;
    return {
      total,
      pages: Math.ceil(total / pageSize),
      page(number) {
        const start = (number - 1) * pageSize;
        const end = Math.min(start + pageSize, total);
        const names = [];
        for (let index = start; index < end; index++) {
          names.push(left.at(Math.floor(index / right.count)) + right.at(index % right.count));
        }
        return names;
      }
    };
  }

  async function lookup(get, name, signal) {
    try {
      const result = await get('/id', { character_name: name }, { signal, cache: 'no-store', strictJson: true });
      if (typeof result?.ocid === 'string' && result.ocid.trim()) return 'found';
      throw new Error('Unexpected character lookup response');
    } catch (error) {
      // The documented code covers both an absent name and invalid parameters.
      if (error.status === 400 && ['OPENAPI00003', 'OPENAPI00004'].includes(error.code)) return 'missing';
      throw error;
    }
  }

  const core = { normalize, parseNames, candidateMatcher, randomNames, syllable, nickname, totalNames, nameIndex, nameAt, pageSize, batchSize, intervalMs, combinations, lookup };
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.NicknameLookup = core;
})(globalThis);
