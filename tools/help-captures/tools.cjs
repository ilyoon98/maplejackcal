// Reproducible help illustrations. Every account, character and price is fictional.
const { run } = require('../help-capture-lib.cjs');
const scouter = require('../../scouter_data.js');
const nickname = require('../../nickname_lookup_core.js');

async function seed(page, values) {
  await page.addInitScript(values => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
  }, values);
}
async function fill(page, entries) {
  for (const [selector, value] of entries) await page.locator(selector).fill(String(value));
  await page.locator('h1').click();
}
const recipes = {
  'nickname_lookup.html': {
    async prepare(page) {
      await page.clock.setFixedTime(new Date('2026-11-29T03:00:00Z'));
      await page.route('**/api/nickname-check?*', route => {
        const query = new URL(route.request().url()).searchParams;
        const page = Number(query.get('page')) || 1;
        if (query.has('search')) {
          const matching = ['슬희', ...Array.from({ length: 52 }, (_, index) => '슬' + String.fromCharCode('하'.charCodeAt(0) + index))];
          const names = matching.slice((page - 1) * 50, page * 50).map(name => ({ name }));
          return route.fulfill({ json: { names, missing: matching.length, page, pages: 2 } });
        }
        const names = Array.from({ length: page === 1 ? 50 : 3 }, (_, i) => ({
          name: nickname.nameAt(10000 + (page - 1) * 50 + i),
          checkedAt: Date.parse('2026-11-29T02:30:00Z')
        }));
        return route.fulfill({ json: { checked: 246, total: 124813584, missing: 53, page, pages: 2, names } });
      });
      await page.route('**/api/nickname-check', route => route.fulfill({ json: {
        ...(route.request().method() === 'GET'
          ? { checked: 246, total: 124813584 }
          : { results: route.request().postDataJSON().names.map(name => ({ name, state: name === '예시' ? 'found' : 'missing', saved: true })) })
      } }));
    },
    async capture(page, shot) {
      await page.setViewportSize({ width: 472, height: 1000 });
      await page.getByText('246', { exact: true }).waitFor();
      await shot('archive-progress', ['.nickname-archive-count'], { crop: ['#nicknameArchiveTitle', '#nicknameArchiveTab'] });
      await page.locator('#nicknameArchiveTab').click();
      await page.locator('#nicknameArchiveNames li').first().waitFor();
      await shot('archive-list', ['#nicknameArchiveTab', '#nicknameArchivePages'], {
        crop: ['#nicknameArchiveListStatus', page.locator('#nicknameArchiveNames li').nth(9)]
      });
      await page.locator('#nicknameArchiveTerm').fill('ㅅㅎ');
      await page.getByText('슬희', { exact: true }).waitFor();
      await shot('archive-search', ['#nicknameArchiveSearch', '#nicknameArchivePages'], {
        crop: [page.locator('#nicknameArchiveNames li').nth(4)]
      });
      await page.locator('#nicknameSearchTab').click();
      await page.locator('#nicknameNames').fill('예시, 가루\n온솔');
      await shot('direct', ['#nicknameNames'], { crop: ['label[for="nicknameNames"]'] });
      await shot('direct-lookup', ['#nicknameSubmit'], { crop: ['#nicknameRandom'] });
      await page.locator('#nicknameSubmit').click();
      await page.waitForFunction(() => document.querySelector('#nicknameStatus').textContent.includes('조회 완료'));
      await shot('direct-result', ['#nicknameRows li[data-state="found"]', page.locator('#nicknameRows li[data-state="missing"]').first()]);
      await page.getByRole('button', { name: '글자 조건' }).click();
      await page.locator('#nicknameFirst').fill('달');
      await page.locator('#nicknameNoFinal').check();
      await shot('range', ['.nickname-filters'], { crop: ['#nicknameNoFinalHint'] });
      await shot('range-lookup', ['#nicknameSubmit'], { crop: ['#nicknameRangeHint'] });
      await page.locator('#nicknameLast').fill('루');
      await page.locator('#nicknameSubmit').click();
      await page.waitForFunction(() => document.querySelector('#nicknameStatus').textContent.includes('조회 완료'));
      await shot('range-result', ['#nicknameRows li'], { crop: ['#nicknameResultTitle'] });
      await page.getByRole('button', { name: '직접 입력' }).click();
      let randomRequests = 0;
      await page.route('**/api/nickname-check', route => {
        if (route.request().method() === 'GET') return route.fulfill({ json: { checked: 346, total: 124813584 } });
        const body = route.request().postDataJSON();
        if (body.action === 'random') {
          const names = Array.from({ length: 100 }, (_, index) => nickname.nameAt(10000 + index));
          return route.fulfill({ json: { names, token: '00000000-0000-4000-8000-000000000001', expiresAt: Date.parse('2026-11-29T03:03:00Z') } });
        }
        return route.fulfill({ json: {
          results: body.names.map(name => ({ name, state: ++randomRequests <= 98 ? 'found' : 'missing', saved: true }))
        } });
      });
      await shot('random-lookup', ['#nicknameRandom'], { crop: ['#nicknameSubmit'] });
      await page.locator('#nicknameRandom').click();
      await page.waitForFunction(() => document.querySelector('#nicknameStatus').textContent.includes('조회 완료'));
      await page.locator('#nicknameResultFilter').selectOption('missing');
      await shot('random-result', ['#nicknameRows'], { crop: ['#nicknameCounts'] });
    }
  },
  'boss_income_calc.html': {
    async prepare(page) {
      await seed(page, {boss_income_state:{characters:[
        {name:'예시용사',worldName:'스카니아',characterClass:'히어로',characterLevel:280,bosses:{'스우':{diffIdx:1,party:1,complete:true},'데미안':{diffIdx:0,party:1,complete:true},'루시드':{diffIdx:0,party:2,complete:false},'윌':{diffIdx:0,party:2,complete:false}}},
        {name:'예시마법사',worldName:'스카니아',characterClass:'비숍',characterLevel:275,bosses:{'스우':{diffIdx:1,party:2,complete:false},'데미안':{diffIdx:0,party:2,complete:false}}}
      ]}});
    },
    async capture(page, shot) {
      await page.locator('#charChipList .char-chip').first().waitFor();
      const direct = page.getByRole('button', { name: '직접 검색' });
      if (await direct.isVisible()) await direct.click();
      await page.locator('#schedulerCharacterName').fill('예시용사');
      await shot('settings', ['#schedulerCharacterName', '#schedulerFetchBtn']);
      const boss = page.locator('#bossList .boss-row').filter({ has: page.getByRole('button', { name: '루시드 완료 처리' }).first() });
      await shot('boss', [boss.locator('.diff-option[aria-pressed="true"]'), boss.locator('select')]);
      await shot('character', [boss.locator('.ux-complete-toggle')], { crop: [boss.locator('.row-preview')] });
      await boss.locator('.ux-complete-toggle').click();
      await shot('result', ['#weeklyIncomeLabel', '#sumEarned'], { crop: ['.weekly-summary'] });
    }
  },
  'boss_buff_planner.html': {
    async prepare(page) {
      await seed(page, {'bossBuffPlanner.v1':{moveMin:1,slackPct:10,showAllBosses:false,excludeCompleted:false,bosses:[
        {name:'듄켈',diff:'하드',mult:300,on:true},
        {name:'진 힐라',diff:'하드',mult:250,on:true},
        {name:'루시드',diff:'하드',mult:400,on:true},
        {name:'윌',diff:'하드',mult:350,on:true}
      ]}});
    },
    async capture(page, shot) {
      await page.locator('#bossList .boss-row').first().waitFor();
      const boss = page.locator('#bossList .boss-row').first();
      await shot('settings', [boss.locator('.row-include'), boss.locator('.row-diff'), boss.locator('.row-mult'), boss.locator('.row-time')]);
      await shot('timing', ['.route-item:has(#moveMin)', '.route-item:has(#slackPct)']);
      const pack = page.locator('.pack-bin').first();
      await shot('result', [pack.locator('.bin-time'), pack.locator('.route')], { crop: [pack.locator('.bin-head')] });
    }
  },
  'party_boss_scheduler.html': {
    async prepare(page) {
      const now = Date.now();
      const snapshots = [['예시용사',80,'히어로'],['예시마법사',65,'비숍']].map(([name,percent,job])=>({
        schemaVersion:1,characterName:name,preset:'00000',sourceUrl:scouter.resultUrl(name,'00000'),fetchedAt:new Date(now).toISOString(),
        conditions:{view:'all',bossTimeMinutes:20,destinyChampion:false,simulation:false},
        character:{name,world:'스카니아',job,level:280,image:'',updatedAt:now},rates:[{bossId:'Lucid|Hard',percent,eligibility:''}]
      }));
      await page.route('**/api/**', route=>{
        if (route.request().method() !== 'GET') throw new Error('Capture must not write to APIs');
        const url = new URL(route.request().url());
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(url.pathname==='/api/boss-rates'?{schemaVersion:1,snapshots,accounts:[{id:'example-a',label:'예시 계정 A',characters:[{name:'예시용사'}]},{id:'example-b',label:'예시 계정 B',characters:[{name:'예시마법사'}]}],persistent:false}:{parties:[]})});
      });
    },
    async capture(page, shot) {
      await shot('create', ['#party-create-toggle']);
      await page.locator('#party-create-toggle').click();
      await page.locator('#party-name').fill('도움말 예시 파티');
      await shot('open-boss', ['#party-open-boss']);
      await page.locator('#party-open-boss').click();
      await page.locator('#party-boss-query').fill('루시드');
      await shot('boss', ['#party-boss-search', page.locator('#party-boss-results button').first()], { viewport: true, order: true });
      await page.locator('#party-boss-results button').first().click();
      await shot('difficulty', [page.locator('#party-difficulty-options button').filter({hasText:'하드'})], { crop: ['#party-difficulty-options'], viewport: true });
      await page.locator('#party-difficulty-options button').filter({hasText:'하드'}).click();
      for (const name of ['예시용사','예시마법사']) {
        await page.locator('#party-draft-character').selectOption(name);
        await page.locator('#party-draft-add').click();
      }
      await shot('settings', ['label:has(#party-draft-account)', 'label:has(#party-draft-character)', '#party-draft-add'], { order: true });
      await shot('members', ['#party-save']);
      await page.locator('#party-save').click();
      await shot('result', [page.locator('#party-detail-content .party-summary-grid > *').filter({ hasText: '환산 합계' })]);
    }
  },
  'trade_margin_calc.html': {
    async capture(page, shot) {
      await fill(page, [['#buyPrice','7000000'],['#qty','10'],['#extraCost','2000000'],['#sellPrice','8500000']]);
      await shot('settings', ['.tm-field:has(#buyPrice)', '.tm-field:has(#qty)']);
      await shot('sale', ['.tm-field:has(#sellPrice)', '#feeOptions']);
      await shot('result', ['#breakEvenBox', '#verdictBox .tm-verdict-head']);
    }
  },
  'meso_market_calc.html': {
    async capture(page, shot) {
      await fill(page, [['#baseRate','2304'],['#amount','10'],['#sellRate','2350'],['#buyFee','1'],['#sellFee','0']]);
      await shot('settings', ['.mm-field:has(#baseRate)', '.mm-field:has(#amount)']);
      await shot('sale', ['.mm-field:has(#sellRate)']);
      await shot('result', ['.mm-even', '#verdictBox .mm-verdict-head']);
    }
  },
  'meso_goal.html': {
    async prepare(page) {
      await page.clock.setFixedTime(new Date('2026-11-29T03:00:00Z'));
      await seed(page, {
        'meso-goal.plan.v1': { amountUnit: 'eok', balanceUnit: 'eok', balance: '4' },
        boss_income_state: { characters: [
          { name: '예시용사', bosses: { '스우': { diffIdx: 0, party: 2 } } }
        ] }
      });
    },
    async capture(page, shot) {
      await fill(page, [['#goal-amount', '50']]);
      await shot('goal', ['.field:has(#goal-amount)']);
      await fill(page, [['#goal-sessions', '1.5'], ['#goal-hunt-days', '3'], ['#goal-drop', '200'], ['#goal-meso', '100']]);
      await shot('schedule', ['.goal-schedule']);
      await shot('result', ['.goal-arrival', '.goal-summary'], { crop: ['#goal-result-title', '.goal-method summary'] });
      await shot('opening', ['#goal-opening summary', '.field:has(#goal-balance)']);
      await fill(page, [['#goal-diary-income', '-50000000']]);
      await page.locator('#goal-diary-save').click();
      await page.getByRole('button', { name: '알림 닫기' }).click();
      await shot('diary', ['#goal-diary-save', '.goal-diary-entry-actions'], { crop: ['#goal-diary-list li'] });
      await page.locator('#goal-diary-mode-closing').check();
      await fill(page, [['#goal-diary-closing', '445000000']]);
      await shot('closing', ['.field:has(#goal-diary-closing)'], { crop: ['#goal-diary-form fieldset'] });
    }
  },
  'hunting_calc.html': {
    async capture(page, shot) {
      await fill(page, [['[name="drop"]','200'],['[name="meso"]','100'],['[name="monster"]','280'],['[name="mobs"]','38'],['[name="sixMinuteKills"]','1800'],['#actualFragments','10'],['#huntingTarget','1,000,000,000']]);
      await shot('settings', ['label:has([name="drop"])', 'label:has([name="meso"])', 'label:has([name="monster"])']);
      await shot('kills', ['label:has([name="mobs"])', 'label:has([name="sixMinuteKills"])']);
      await shot('buffs', ['#fragmentPrice', '.hunt-buffs'], { crop: ['label[for="fragmentPrice"]'] });
      await shot('fragments', ['.hunt-reward.fragment']);
      await shot('result', ['#huntingTarget', '.hunt-session-count'], { crop: ['.hunt-session'] });
    }
  },
  'accessory_planner.html': {
    async prepare(page) {
      const prices = Array.from({length:9},(_,i)=>[10,11,35,40,38].map((price,j)=>({value:String(price+i),owned:i===0&&j===3})));
      const preferences=Array(18).fill('');preferences[0]='drop';preferences[1]='meso';
      await seed(page, {'accessoryPlanner.prices.v3':prices,'accessoryPlanner.preferences.v1':preferences});
    },
    async capture(page, shot) {
      await page.locator('#accessory-prices input').first().waitFor();
      await shot('settings', ['.accessory-target:has(input[type="range"]) >> nth=0', '.accessory-target:has(input[type="range"]) >> nth=1']);
      await shot('equipment', ['#accessory-slots [data-slot="0"]'], { crop: ['#accessory-slots'] });
      await shot('prices', ['#accessory-prices .accessory-owned[aria-checked="true"]', '#accessory-prices .accessory-price >> nth=3'], { crop: ['#accessory-price-hint'] });
      await shot('result', ['#accessory-result-status'], { crop: ['#accessory-result-title'] });
    }
  },
  'wealth_elixir_calc.html': {
    async prepare(page) {
      await seed(page, {wealthElixirCalc:{p:{seed:700000,oil:5000000,crystal:300000,stone:300000,recipe:10000000},on:{seed:true,oil:true,crystal:true,stone:true,recipe:true},elixir:5000000,crafts:10,discount:false}});
    },
    async capture(page, shot) {
      await page.locator('#recoBox:not(.hidden)').waitFor();
      await shot('settings', ['#matRows input:not([type="checkbox"]) >> nth=0', '#matRows input:not([type="checkbox"]) >> nth=1'], { crop: ['#matRows > :first-child'] });
      await shot('elixir', ['.mm-field:has(#p_elixir)']);
      await shot('crafts', ['#crafts', '[data-discount="0"]'], { crop: ['#craftChips'] });
      await shot('routes', ['#recoTitle'], { crop: ['#recoBox'] });
      await shot('result', ['#verdictBox .mm-verdict-head'], { crop: ['#verdictCrafts'] });
    }
  },
  'coin_shop_calc.html': {
    async capture(page, shot) {
      await page.locator('#weekPills button').nth(3).click();
      await page.locator('.item-row:visible .qty-input:not(.own-input)').nth(0).fill('10');
      await page.locator('.item-row:visible .qty-input:not(.own-input)').nth(1).fill('5');
      await page.locator('h1').click();
      await shot('settings', [page.locator('#weekPills button').nth(3)], { crop: ['#weekPills'] });
      const item = page.locator('.item-row:visible').first();
      await shot('item', [item.locator('.plus')], { crop: [item] });
      await shot('result', ['#summaryCard .big-grid > div:has(#nowLeftBig)']);
      await shot('cart', ['#buyAllBtn']);
    }
  }
};
module.exports = recipes;
if (require.main === module) run('tools',recipes).catch(error=>{console.error(error);process.exitCode=1;});
