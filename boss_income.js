(function (root) {
  'use strict';
  const { MapleBossDB, BossSchedule, JsonStorage } = root;

  // 메소 = 원 단위 그대로. 억/만 단위 화면 표기는 toLocaleString으로 처리.
  // 보스는 1인 클리어 최고 난이도(diffs[0]) 보상이 높은 순서로 정렬돼 있다.
  var BOSS_DATA = [
    { name:"검은 마법사", icon:"icons/boss/black_mage.webp", monthly:true, diffs:[
      { label:"익스트림", price:5680000000 },
      { label:"하드", price:465000000 }
    ]},
    { name:"카링", icon:"icons/boss/kaling.webp", diffs:[
      { label:"익스트림", price:5387000000 },
      { label:"하드", price:1560000000 },
      { label:"노멀", price:576000000 },
      { label:"이지", price:320000000 }
    ]},
    { name:"유피테르", icon:"icons/boss/jupiter.webp", diffs:[
      { label:"하드", price:4845000000 },
      { label:"노멀", price:1560000000 }
    ]},
    { name:"최초의 대적자", icon:"icons/boss/first_challenger.webp", diffs:[
      { label:"익스트림", price:4712000000 },
      { label:"하드", price:1390000000 },
      { label:"노멀", price:532000000 },
      { label:"이지", price:261000000 }
    ]},
    { name:"감시자 칼로스", icon:"icons/boss/watcher_kalos.webp", diffs:[
      { label:"익스트림", price:4104000000 },
      { label:"카오스", price:1230000000 },
      { label:"노멀", price:479000000 },
      { label:"이지", price:238000000 }
    ]},
    { name:"발드릭스", icon:"icons/boss/baldrix.webp", diffs:[
      { label:"하드", price:3078000000 },
      { label:"노멀", price:1320000000 }
    ]},
    { name:"벨로나", icon:"icons/boss/vellona.webp", diffs:[
      { label:"하드", price:2950000000 },
      { label:"노멀", price:824000000 },
      { label:"이지", price:396000000 }
    ]},
    { name:"찬란한 흉성", icon:"icons/boss/radiant.webp", diffs:[
      { label:"하드", price:2678000000 },
      { label:"노멀", price:593000000 }
    ]},
    { name:"림보", icon:"icons/boss/limbo.webp", diffs:[
      { label:"하드", price:2385000000 },
      { label:"노멀", price:995000000 }
    ]},
    { name:"선택받은 세렌", icon:"icons/boss/seren.webp", diffs:[
      { label:"익스트림", price:1840000000 },
      { label:"하드", price:302000000 },
      { label:"노멀", price:167000000 }
    ]},
    { name:"스우", icon:"icons/boss/suu.webp", diffs:[
      { label:"익스트림", price:545000000 },
      { label:"하드", price:48900000 },
      { label:"노멀", price:8350000 }
    ]},
    { name:"진 힐라", icon:"icons/boss/jin_hilla.webp", diffs:[
      { label:"하드", price:100000000 },
      { label:"노멀", price:67600000 }
    ]},
    { name:"듄켈", icon:"icons/boss/dunkel.webp", diffs:[
      { label:"하드", price:89600000 },
      { label:"노멀", price:23700000 }
    ]},
    { name:"윌", icon:"icons/boss/will.webp", diffs:[
      { label:"하드", price:73200000 },
      { label:"노멀", price:20500000 },
      { label:"이지", price:16100000 }
    ]},
    { name:"가디언 엔젤 슬라임", icon:"icons/boss/guardian_angel_slime.webp", diffs:[
      { label:"카오스", price:71300000 },
      { label:"노멀", price:12700000 }
    ]},
    { name:"더스크", icon:"icons/boss/dusk.webp", diffs:[
      { label:"카오스", price:66300000 },
      { label:"노멀", price:22000000 }
    ]},
    { name:"루시드", icon:"icons/boss/lucid.webp", diffs:[
      { label:"하드", price:59700000 },
      { label:"노멀", price:17800000 },
      { label:"이지", price:14900000 }
    ]},
    { name:"데미안", icon:"icons/boss/damien.webp", diffs:[
      { label:"하드", price:46400000 },
      { label:"노멀", price:8750000 }
    ]},
    { name:"파풀라투스", icon:"icons/boss/papulatus.webp", diffs:[
      { label:"카오스", price:6550000 }
    ]},
    { name:"벨룸", icon:"icons/boss/vellum.webp", diffs:[
      { label:"카오스", price:4640000 }
    ]},
    { name:"매그너스", icon:"icons/boss/magnus.webp", diffs:[
      { label:"하드", price:4280000 }
    ]},
    { name:"피에르", icon:"icons/boss/pierre.webp", diffs:[
      { label:"카오스", price:4080000 }
    ]},
    { name:"반반", icon:"icons/boss/banban.webp", diffs:[
      { label:"카오스", price:4070000 }
    ]},
    { name:"블러디 퀸", icon:"icons/boss/bloody_queen.webp", diffs:[
      { label:"카오스", price:4070000 }
    ]},
    { name:"자쿰", icon:"icons/boss/zakum.webp", diffs:[
      { label:"카오스", price:4040000 }
    ]}
  ];
  var DB_DIFFICULTY = { '이지':'Easy', '노멀':'Normal', '하드':'Hard', '카오스':'Chaos', '익스트림':'Extreme' };
  var DB_BOSS_ALIASES = Object.create(null);
  function bossAliasKey(name){ return String(name || '').replace(/\s+/g, '').toLowerCase(); }
  Object.keys(MapleBossDB).forEach(function(key){
    var data = MapleBossDB[key];
    if (!data || !data.Name) return;
    var boss = BOSS_DATA.find(function(b){ return b.name === data.Name; });
    if (!boss) return;
    (MapleBossDB.BossAliases[key] || []).concat(data.Name).forEach(function(alias){ DB_BOSS_ALIASES[bossAliasKey(alias)] = boss.name; });
    boss.diffs.forEach(function(diff){
      var details = data[DB_DIFFICULTY[diff.label]];
      if (details) { diff.details = details; diff.maxParty = details.RestrictionPersonnel; }
    });
  });
  // 보스 이름으로 바로 찾을 수 있는 조회용 맵. 저장 데이터는 보스 "이름"을 키로 쓰므로
  // 정렬 순서나 가격이 바뀌어도(예: 보상 개편, 순서 재정렬) 저장된 캐릭터의 체크 상태가
  // 깨지지 않는다. idx는 이전 저장 데이터 호환용으로만 유지한다.
  var BOSS_BY_NAME = Object.create(null);
  BOSS_DATA.forEach(function(b, i){ b.idx = i; BOSS_BY_NAME[b.name] = b; });

  var WEEKLY_CAP = 12;
  var WEEKS_PER_MONTH = 4;

  var LS_KEY = 'boss_income_state';

  function partyLimit(bossName, diffIdx){
    var boss = BOSS_BY_NAME[bossName];
    if (!boss) return 99;
    var diff = boss.diffs[diffIdx];
    if (diff) return diff.maxParty || 6;
    return Math.max.apply(null, boss.diffs.map(function(d){ return d.maxParty || 6; }));
  }
  function validParty(value, bossName, diffIdx){
    var n = Number(value);
    return Number.isFinite(n) ? Math.min(partyLimit(bossName, diffIdx), Math.max(1, Math.round(n))) : 1;
  }

  function normalizeCharacterImage(value){
    var image = typeof value === 'string' ? value.trim() : '';
    return /^https:\/\/open\.api\.nexon\.com\/static\/maplestory\/character\/look\/[A-Za-z0-9]+(?:\?[^\s"'<>]*)?$/.test(image) ? image : '';
  }

  // characters: [{ name, bosses: { [bossName]: { diffIdx, party } } }]
  // bosses is a map keyed by boss name — a boss can only be cleared at one
  // difficulty per week, so checking a new difficulty simply overwrites it.
  function normalizeCharacter(raw){
    var bosses = Object.create(null);
    if (raw && raw.bosses){
      if (Array.isArray(raw.bosses)){
        // 아주 예전 버전(드롭다운 방식)의 배열 데이터 호환: 같은 보스가 여러 번 있으면 마지막 것만 사용
        raw.bosses.forEach(function(e){
          var boss = e && BOSS_DATA[e.bossIdx];
          if (boss && Number.isInteger(e.diffIdx) && boss.diffs[e.diffIdx]) bosses[boss.name] = { diffIdx: e.diffIdx, party: validParty(e.party, boss.name, e.diffIdx), complete:BossSchedule.isTrue(e.complete), source:e.source === 'scheduler' ? 'scheduler' : '' };
        });
      } else {
        Object.keys(raw.bosses).forEach(function(k){
          var e = raw.bosses[k];
          // k가 숫자 인덱스였던 이전 버전 데이터는 보스 순서가 바뀌면 더 이상 신뢰할 수
          // 없어 건너뛴다. 이름 키인 경우에만 복원한다.
          var boss = BOSS_BY_NAME[k];
          if (e && boss && Number.isInteger(e.diffIdx) && boss.diffs[e.diffIdx]) bosses[k] = { diffIdx: e.diffIdx, party: validParty(e.party, boss.name, e.diffIdx), complete:BossSchedule.isTrue(e.complete), source:e.source === 'scheduler' ? 'scheduler' : '' };
        });
      }
    }
    // 저장 데이터도 주간 한도를 검증하고, 초과 시 1인 수익이 높은 12개를 남긴다.
    Object.keys(bosses).filter(function(k){ return !BOSS_BY_NAME[k].monthly; }).sort(function(a,b){
      return BOSS_BY_NAME[b].diffs[bosses[b].diffIdx].price / bosses[b].party - BOSS_BY_NAME[a].diffs[bosses[a].diffIdx].price / bosses[a].party;
    }).slice(WEEKLY_CAP).forEach(function(k){ delete bosses[k]; });
    return {
      name: raw && typeof raw.name === 'string' ? raw.name.trim().slice(0,20) || '캐릭터' : '캐릭터',
      bosses: bosses,
      ocid: raw && typeof raw.ocid === 'string' ? raw.ocid : '',
      worldName: raw && typeof raw.worldName === 'string' ? raw.worldName : '',
      characterClass: raw && typeof raw.characterClass === 'string' ? raw.characterClass : '',
      characterLevel: raw && Number.isFinite(+raw.characterLevel) ? +raw.characterLevel : 0,
      characterImage: normalizeCharacterImage(raw && (raw.characterImage || raw.character_image)),
      lastSyncedAt: raw && typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : ''
    };
  }

  function loadState(){
    try {
      var parsed = JsonStorage.local.read(LS_KEY);
      if (!parsed || !Array.isArray(parsed.characters)) return null;
      return parsed.characters.map(normalizeCharacter);
    } catch(e){ return null; }
  }

  function weeklyCount(ch){
    var n = 0;
    Object.keys(ch.bosses).forEach(function(idx){
      if (!BOSS_BY_NAME[idx].monthly) n++;
    });
    return n;
  }

  function charTotals(ch){
    var weeklyMeso = 0, monthlyOnlyMeso = 0, earnedMeso = 0, count = 0, completedCount = 0, weeklyCompletedCount = 0;
    Object.keys(ch.bosses).forEach(function(idx){
      var boss = BOSS_BY_NAME[idx];
      var entry = ch.bosses[idx];
      var diff = boss.diffs[entry.diffIdx];
      var per = Math.floor(diff.price / validParty(entry.party, boss.name, entry.diffIdx));
      count++;
      if (entry.complete){
        completedCount++;
        if (!boss.monthly) { earnedMeso += per; weeklyCompletedCount++; }
      }
      if (boss.monthly) monthlyOnlyMeso += per;
      else weeklyMeso += per;
    });
    var monthlyMeso = weeklyMeso * WEEKS_PER_MONTH + monthlyOnlyMeso;
    return { weeklyMeso: weeklyMeso, earnedMeso:earnedMeso, monthlyMeso: monthlyMeso, weeklyCount: weeklyCount(ch), totalCount: count, completedCount:completedCount, weeklyCompletedCount:weeklyCompletedCount };
  }

  function weeklyProjection(){
    var characters = loadState() || [];
    return characters.reduce(function(result, character){
      var totals = charTotals(character);
      result.meso += totals.weeklyMeso;
      if (totals.weeklyCount) result.characterCount++;
      return result;
    }, { meso:0, characterCount:0 });
  }

  root.BossIncome = {
    BOSS_DATA, BOSS_BY_NAME, DB_BOSS_ALIASES, bossAliasKey, WEEKLY_CAP, LS_KEY,
    partyLimit, validParty, normalizeCharacterImage, normalizeCharacter, loadState,
    weeklyCount, charTotals, weeklyProjection
  };
})(globalThis);
