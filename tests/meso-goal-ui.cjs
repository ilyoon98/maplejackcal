'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const base = 'http://meso-goal.test';
const goalUrl = base + '/meso_goal.html';
const kstToday = '2026-11-29T14:00:00+09:00';
const bossPlan = { characters: [
  { name: '첫째', bosses: { '스우': { diffIdx: 0, party: 2 }, '검은 마법사': { diffIdx: 0, party: 1, complete: true } } },
  { name: '둘째', bosses: { '스우': { diffIdx: 0, party: 1, complete: true } } }
] };
const HuntingIncome = require('../hunting_income.js');
const { koreanAmount } = require('../money_input.js');
const hunting = { ...HuntingIncome.defaults, monster: 260, sixMinuteKills: 1000, fragmentPrice: 0 };
const option = (drop, meso) => ({ potential_option_1: '아이템 드롭률 : +' + drop + '%', potential_option_2: '메소 획득량 : +' + meso + '%' });
const equipment = {
  preset_no: 1,
  item_equipment: [option(20, 20), option(20, 20)],
  item_equipment_preset_2: [option(20, 20), option(20, 20), option(20, 20)],
  item_equipment_preset_3: [option(40, 20), option(40, 20), option(40, 0)]
};
const abilities = {
  preset_no: 1,
  ability_info: [{ ability_value: '공격력 +30' }],
  ability_preset_2: { ability_info: [{ ability_value: '메소 획득량 20% 증가' }] }
};

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    let failStats = true;
    let failAbility = true;
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === 'https://open.api.nexon.com'
        && ['/maplestory/v1/id', '/maplestory/v1/character/stat', '/maplestory/v1/character/item-equipment',
          '/maplestory/v1/character/ability'].includes(url.pathname)) {
        assert.equal(route.request().headers()['x-nxopen-api-key'], 'test-key');
        if (url.pathname.endsWith('/id')) return route.fulfill({ json: { ocid: 'test-ocid' } });
        assert.equal(url.searchParams.get('ocid'), 'test-ocid');
        if (url.pathname.endsWith('/item-equipment')) return route.fulfill({ json: equipment });
        if (url.pathname.endsWith('/ability')) {
          return failAbility ? route.fulfill({ status: 500, json: { error: {} } }) : route.fulfill({ json: abilities });
        }
        if (failStats) return route.fulfill({ status: 500, json: { error: {} } });
        return route.fulfill({ json: { final_stat: [
          { stat_name: '아이템 드롭률', stat_value: '67' }, { stat_name: '메소 획득량', stat_value: '100' }
        ] } });
      }
      if (url.origin !== base) return route.abort();
      const asset = path.resolve(root, '.' + decodeURIComponent(url.pathname));
      assert.ok(asset.startsWith(root + path.sep));
      try {
        await fs.access(asset);
      } catch {
        return route.fulfill({ status: 404 });
      }
      return route.fulfill({ path: asset });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date(kstToday));
    await page.goto(base + '/docs/prototypes/meso-goal.html');
    await page.waitForURL(goalUrl);
    await page.goto(base + '/index.html');
    assert.match(await page.locator('.tool-card[href="meso_goal.html"] h2').textContent(), /^메소 목표 일지/);
    const calculatorTab = page.getByRole('button', { name: '계산기', exact: true });
    await calculatorTab.press('Enter');
    await page.locator('.site-menu a[href="meso_goal.html"]').press('Enter');
    await page.waitForURL(goalUrl);
    assert.equal(await page.locator('.site-menu a[href="meso_goal.html"]').getAttribute('aria-current'), 'page');

    const goal = suffix => page.locator('#goal-' + suffix);
    const read = async (suffix, value) => assert.equal(await goal(suffix).textContent(), value);
    const setOpening = async value => {
      if (!(await goal('balance').isVisible())) await goal('opening').locator('summary').press('Enter');
      await goal('balance').fill(value);
    };
    assert.equal(await page.locator('h1').textContent(), '메소 목표 일지');
    const buffIcons = page.locator('.goal-options img');
    assert.equal(await buffIcons.count(), 3);
    assert.ok(await buffIcons.evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0)));
    assert.equal(await goal('weekly-basis').count(), 0);
    assert.equal(await goal('rates-source').count(), 0);
    assert.equal(await page.getByRole('link', { name: '사냥터·조각가 설정 (새 탭)' }).count(), 0);
    assert.equal(await goal('sessions-note').isVisible(), false);
    assert.equal(await goal('hunt-days-note').isVisible(), false);
    assert.equal(await goal('fragment-price').inputValue(), '');
    assert.equal(await goal('fragment-price').getAttribute('placeholder'), '기본 650');
    await read('arrival', '목표 금액을 입력하세요.');
    assert.equal(await goal('balance').isVisible(), true);
    assert.equal(await goal('diary-entry-title').textContent(), '수입과 지출 기록');
    await goal('opening').locator('summary').press('Space');
    assert.equal(await goal('balance').isVisible(), false);
    await goal('opening').locator('summary').press('Enter');
    assert.equal(await goal('balance').isVisible(), true);
    await read('opening-balance', '0 메소');
    await read('boss-income', '0 메소');
    await read('weekly-hunt', '—');
    await read('weekly-total', '—');
    await goal('diary-mode-closing').check();
    await goal('diary-closing').fill('10000000');
    await goal('diary-save').click();
    assert.match(await goal('diary-error').textContent(), /시작 보유 메소를 입력하세요/);
    assert.equal(await goal('diary-closing').inputValue(), '10000000');
    await read('current-balance', '0 메소');
    await goal('amount').fill('0.000000001');
    assert.equal(await goal('amount').getAttribute('aria-invalid'), 'true');
    await page.evaluate(() => {
      localStorage.setItem('meso-goal.plan.v1', JSON.stringify({ amount: '100,000,001', balance: '1200' }));
      localStorage.setItem('meso-goal.diary.v1.legacy', JSON.stringify({ at: Date.now() - 86_400_000, text: '기존 메모' }));
    });
    await page.reload();
    assert.equal(await goal('amount').inputValue(), '1.00000001');
    assert.equal(await goal('balance').inputValue(), '0.000012');
    assert.equal(await goal('hunt-days').inputValue(), '7');
    await read('amount-note', '1억 1 메소');
    await read('opening-balance', '1200 메소');
    await read('current-balance', '1200 메소');
    await page.evaluate(() => {
      localStorage.setItem('meso-goal.plan.v1', JSON.stringify({
        amountUnit: 'eok', amount: '480', balance: '6,000,000,001'
      }));
    });
    await page.reload();
    assert.equal(await goal('amount').inputValue(), '480');
    assert.equal(await goal('balance').inputValue(), '60.00000001');
    await read('current-balance', '60억 1 메소');
    await goal('amount').fill('1');
    await setOpening('0');
    await goal('sessions').fill('0');
    await read('arrival', '사냥 수입 또는 주간 보스 수익을 설정하세요.');
    await read('weekly-total', '0 메소');

    const source = await context.newPage();
    await source.goto(base + '/boss_income_calc.html');
    await source.evaluate(({ bossPlan, hunting }) => {
      localStorage.setItem('boss_income_state', JSON.stringify(bossPlan));
      localStorage.setItem('hunting.settings.v1', JSON.stringify(hunting));
    }, { bossPlan, hunting });
    await goal('weekly-total').filter({ hasText: '8억 1750만 메소' }).waitFor();
    await read('boss-income', '8억 1750만 메소');
    await read('weekly-hunt', '0 메소');
    await read('weekly-total', '8억 1750만 메소');
    await read('days', '7');
    await read('arrival', '2026년 12월 6일 달성 예상');
    await source.reload();
    assert.equal(await source.locator('#sumWeekly').textContent(), '8억 1,750만');

    await goal('sessions').fill('1');
    await goal('character').fill('테스터');
    await goal('lookup').click();
    assert.equal(await goal('key-link').isVisible(), true);
    await goal('drop').fill('0');
    await goal('meso').fill('0');
    await read('effective-rates', '적용 아획 70%, 메소 배율 ×1.8');
    const buffNames = ['wealthElixir', 'unionWealth', 'unionLuck'];
    for (const name of buffNames) await goal(name).uncheck();
    await goal('fragment-price').fill('0');
    await read('session-income', '585만 메소');

    await page.evaluate(() => localStorage.setItem('nxopen_api_key', 'test-key'));
    await goal('lookup').click();
    await page.getByText('조회 실패.', { exact: false }).waitFor();
    await read('session-income', '585만 메소');
    failStats = false;
    await goal('lookup').click();
    await page.getByText('일부 조회.', { exact: false }).waitFor();
    await read('session-income', '2145만 메소');
    failAbility = false;
    await goal('lookup').click();
    await page.getByText('기대 수익이 가장 높은 프리셋을 적용했습니다.').waitFor();
    assert.equal(await goal('drop').inputValue(), '87');
    assert.equal(await goal('meso').inputValue(), '140');
    await read('session-income', '2340만 메소');
    for (const name of buffNames) await goal(name).check();
    await read('effective-rates', '적용 아획 157%, 메소 배율 ×3.48');
    await read('session-income', '3393만 메소');
    for (const name of buffNames) await goal(name).uncheck();

    const projectedSale = price => {
      const estimate = new HuntingIncome({ ...hunting, drop: 147, meso: 120, fragmentPrice: price, buffs: {} });
      return '조각 판매 예상 ' + koreanAmount(Math.round(estimate.fragmentMeso)) + ' 포함';
    };
    await goal('fragment-price').fill('');
    assert.equal(await goal('drop').inputValue(), '147');
    assert.equal(await goal('meso').inputValue(), '120');
    await read('fragment-income', projectedSale(6_500_000));
    await goal('fragment-price').fill('1,300.0001');
    await read('fragment-income', projectedSale(13_000_001));
    await source.close();
    await page.reload();
    assert.equal(await goal('fragment-price').inputValue(), '1,300.0001');
    await read('fragment-income', projectedSale(13_000_001));
    await goal('fragment-price').fill('-1');
    assert.equal(await goal('fragment-price').getAttribute('aria-invalid'), 'true');
    await read('arrival', '조각 판매가를 확인하세요.');
    await goal('fragment-price').fill('1,300.0001');
    await goal('sell-fragments').press('Space');
    assert.equal(await goal('fragment-price').isDisabled(), true);
    assert.equal(await goal('drop').inputValue(), '87');
    assert.equal(await goal('meso').inputValue(), '140');
    await read('fragment-income', '솔 에르다 조각 보관');

    await goal('sessions').fill('1.5');
    await read('daily-income', '3510만 메소');
    await read('weekly-hunt', '2억 4570만 메소');
    await read('weekly-total', '10억 6320만 메소');
    const breakdown = page.getByText('수익 내역과 계산 기준', { exact: true });
    assert.equal(await goal('current-balance').isVisible(), true);
    assert.equal(await goal('remaining').isVisible(), true);
    assert.equal(await goal('weekly-total').isVisible(), true);
    assert.equal(await goal('boss-income').isVisible(), false);
    await breakdown.press('Enter');
    assert.equal(await goal('boss-income').isVisible(), true);
    await breakdown.press('Space');
    assert.equal(await goal('boss-income').isVisible(), false);
    await page.getByRole('link', { name: '일지에 수익 기록하기' }).press('Enter');
    assert.equal(await goal('diary-title').evaluate(title => title === document.activeElement), true);
    await read('days', '3');
    await goal('hunt-days').fill('8');
    assert.equal(await goal('hunt-days').getAttribute('aria-invalid'), 'true');
    await read('weekly-total', '—');
    await read('days', '—');
    await goal('hunt-days').fill('3');
    await read('daily-income', '3510만 메소');
    await read('weekly-hunt', '1억 530만 메소');
    await read('weekly-total', '9억 2280만 메소');
    await read('days', '5');
    await read('arrival', '2026년 12월 4일 달성 예상');
    await goal('amount').fill('10');
    await read('days', '12');
    await page.reload();
    assert.equal(await goal('hunt-days').inputValue(), '3');
    await read('days', '12');
    await goal('hunt-days').fill('0');
    await read('weekly-hunt', '0 메소');
    await read('weekly-total', '8억 1750만 메소');
    await read('days', '14');
    await goal('hunt-days').fill('7');
    await goal('amount').fill('10.63200001');
    await read('days', '8');
    await setOpening('10.63200001');
    await read('days', '0');
    await setOpening('0');

    const memo = goal('diary-memo');
    const save = page.getByRole('button', { name: '일지 남기기' });
    await save.click();
    await goal('diary-error').waitFor();
    await goal('diary-income').fill('-1.5');
    await save.click();
    assert.equal(await goal('diary-income').getAttribute('aria-invalid'), 'true');
    await goal('diary-income').fill('50,000,000');
    await goal('diary-sessions').fill('1.5');
    await memo.fill('오늘은 사냥 1.5소재\n주간 보스도 완료');
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function () {
        Storage.prototype.setItem = write;
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      };
    });
    await save.click();
    await goal('diary-error').waitFor();
    assert.match(await memo.inputValue(), /주간 보스도 완료/);
    await read('current-balance', '0 메소');
    await memo.focus();
    await memo.press('Tab');
    assert.equal(await save.evaluate(button => button === document.activeElement), true);
    await save.press('Enter');
    await read('current-balance', '5000만 메소');
    await read('days', '7');
    assert.equal(await goal('fragment-price').inputValue(), '1,300.0001');
    assert.equal(await goal('fragment-price').isDisabled(), true);
    await read('arrival', '2026년 12월 6일 달성 예상');
    assert.equal(await goal('balance').inputValue(), '0');
    await page.reload();
    assert.equal(await memo.inputValue(), '');
    const latest = goal('diary-list').locator('li').first();
    assert.equal(await latest.locator('p').textContent(), '오늘은 사냥 1.5소재\n주간 보스도 완료');
    assert.equal(await latest.locator('time').textContent(), '2026년 11월 29일');
    assert.match(await latest.textContent(), /실제 수익 5000만 메소.*소재 1.5회/);
    assert.equal(await goal('diary-list').getByText('기존 메모').count(), 1);
    assert.equal(await goal('sell-fragments').isChecked(), false);
    await read('current-balance', '5000만 메소');
    await read('days', '7');

    const edit = latest.getByRole('button', { name: /기록 수정$/ });
    const remove = latest.getByRole('button', { name: /기록 삭제$/ });
    const editSave = goal('diary-save');
    await setOpening('0.25');
    await read('opening-balance', '2500만 메소');
    await read('current-balance', '7500만 메소');
    await memo.fill('새 기록 초안');
    await edit.press('Enter');
    assert.equal(await goal('diary-income').inputValue(), '50000000');
    assert.equal(await goal('diary-income').evaluate(input => input === document.activeElement), true);
    await memo.fill('취소할 수정');
    await goal('diary-cancel').press('Enter');
    assert.equal(await memo.inputValue(), '새 기록 초안');
    assert.equal(await edit.evaluate(button => button === document.activeElement), true);
    await edit.press('Enter');
    await goal('diary-income').fill('100000000');
    await memo.fill('정산 후 수익 수정');
    await page.clock.setFixedTime(new Date('2026-11-30T14:00:00+09:00'));
    await editSave.press('Enter');
    assert.equal(await latest.locator('time').textContent(), '2026년 11월 29일');
    assert.equal(await latest.locator('p').textContent(), '정산 후 수익 수정');
    assert.equal(await memo.inputValue(), '새 기록 초안');
    await read('current-balance', '1억 2500만 메소');
    await goal('amount').fill('11');
    await read('days', '7');
    await page.reload();
    await read('opening-balance', '2500만 메소');
    await read('current-balance', '1억 2500만 메소');
    assert.equal(await latest.locator('p').textContent(), '정산 후 수익 수정');
    await edit.press('Enter');
    await memo.fill('이 탭의 미저장 수정');
    const otherTab = await context.newPage();
    await otherTab.goto(goalUrl);
    await otherTab.evaluate(key => {
      const entry = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...entry, text: '다른 탭에서 저장한 기록' }));
    }, await latest.getAttribute('data-entry-key'));
    await latest.getByText('다른 탭에서 저장한 기록').waitFor();
    await editSave.press('Enter');
    await goal('diary-error').filter({ hasText: '다른 탭에서 바뀐 기록' }).waitFor();
    assert.equal(await memo.inputValue(), '이 탭의 미저장 수정');
    await goal('diary-cancel').press('Enter');
    await otherTab.close();

    await remove.press('Enter');
    const confirm = page.getByRole('dialog', { name: '일지 기록을 삭제할까요?' });
    await confirm.waitFor();
    assert.equal(await confirm.getByRole('button', { name: '취소' }).evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'hidden' });
    assert.equal(await remove.evaluate(button => button === document.activeElement), true);
    await read('current-balance', '1억 2500만 메소');
    await remove.press('Enter');
    await confirm.getByRole('button', { name: '기록 삭제' }).press('Enter');
    await latest.getByText('기존 메모').waitFor();
    await read('current-balance', '2500만 메소');
    await read('days', '8');
    await page.reload();
    assert.equal(await goal('diary-list').locator('li').count(), 1);
    await read('current-balance', '2500만 메소');

    await goal('diary-income').fill('-50,000,000');
    assert.equal(await goal('diary-income').getAttribute('aria-invalid'), 'false');
    await read('diary-income-note', '-5000만 메소');
    await save.press('Enter');
    await latest.getByText('지출 5000만 메소').waitFor();
    await read('current-balance', '-2500만 메소');
    await read('remaining', '11억 2500만 메소');
    await read('progress-text', '0%');
    await read('days', '9');
    await page.reload();
    assert.equal(await goal('balance').isVisible(), true);
    await latest.getByText('지출 5000만 메소').waitFor();
    await read('current-balance', '-2500만 메소');
    await edit.press('Enter');
    assert.equal(await goal('diary-income').inputValue(), '-50000000');
    await goal('diary-income').fill('−10000000');
    await editSave.press('Enter');
    await latest.getByText('지출 1000만 메소').waitFor();
    await read('current-balance', '1500만 메소');
    await remove.press('Enter');
    await confirm.getByText(/지출 1000만 메소만큼 합계가 늘어납니다/).waitFor();
    await confirm.getByRole('button', { name: '기록 삭제' }).press('Enter');
    await latest.getByText('기존 메모').waitFor();
    await read('current-balance', '2500만 메소');
    await read('days', '8');

    await goal('diary-mode-direct').press('ArrowRight');
    assert.equal(await goal('diary-mode-closing').isChecked(), true);
    await goal('diary-closing').fill('900000000');
    await read('diary-preview', '기록 전 보유 2500만 메소. 이번 기록의 순증가 8억 7500만 메소.');
    await save.click();
    await read('current-balance', '9억 메소');
    await read('days', '6');
    await goal('diary-closing').fill('900000000');
    assert.match(await goal('diary-preview').textContent(), /잔액 변동 없음/);
    await goal('diary-closing').fill('850000000');
    await read('diary-preview', '기록 전 보유 9억 메소. 이번 기록의 순감소 5000만 메소.');
    await save.click();
    await read('current-balance', '8억 5000만 메소');
    await read('days', '7');
    await page.reload();
    await read('current-balance', '8억 5000만 메소');
    assert.match(await latest.textContent(), /마감 잔액 8억 5000만 메소.*순감소 5000만 메소/);
    const earlier = goal('diary-list').locator('li').nth(1);
    await earlier.getByRole('button', { name: /기록 수정$/ }).press('Enter');
    assert.equal(await goal('diary-closing').inputValue(), '900000000');
    assert.match(await goal('diary-preview').textContent(), /기록 전 보유 2500만 메소/);
    await goal('diary-closing').fill('925000000');
    await editSave.press('Enter');
    await read('current-balance', '8억 5000만 메소');
    assert.match(await latest.textContent(), /순감소 7500만 메소/);
    await remove.press('Enter');
    await confirm.getByText(/이 기록 전의 보유 메소부터/).waitFor();
    await confirm.getByRole('button', { name: '기록 삭제' }).press('Enter');
    await latest.getByText('마감 잔액 9억 2500만 메소').waitFor();
    await read('current-balance', '9억 2500만 메소');

    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await breakdown.press('Enter');
      for (const fontSize of ['100%', '200%']) {
        await page.locator('html').evaluate((html, size) => { html.style.fontSize = size; }, fontSize);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
          '가로 넘침 없음 (' + width + 'px, ' + fontSize + ')');
        if (width <= 960) {
          await save.evaluate(button => button.scrollIntoView({ block: 'end' }));
          const [buttonBottom, dockTop] = await save.evaluate(button => [button.getBoundingClientRect().bottom,
            document.querySelector('.ux-result-dock').getBoundingClientRect().top]);
          assert.ok(buttonBottom <= dockTop,
            '일지 버튼이 결과 이동 버튼에 가려지지 않음 (' + width + 'px, ' + fontSize + ', ' + buttonBottom + ' / ' + dockTop + ')');
        }
      }
      await breakdown.press('Enter');
      await page.locator('html').evaluate(html => { html.style.fontSize = ''; });
      if (width <= 960) {
        await page.getByRole('button', { name: /결과 보기/ }).press('Enter');
        assert.equal(await goal('result').evaluate(card => card === document.activeElement), true);
      }
    }
    const help = page.getByRole('button', { name: /도움말/ });
    await help.press('Enter');
    assert.equal(await page.locator('#uxHelp').evaluate(dialog => dialog.open), true);
    assert.equal(await page.locator('#uxHelp .ux-guide-step').count(), 6);
    await page.keyboard.press('Escape');
    assert.equal(await help.evaluate(button => button === document.activeElement), true);
    assert.deepEqual(errors, []);
    console.log('메소 목표 일지: 메뉴 진입, 주간 사냥 일정, 예상 달성일, 저장 후 복원 및 모바일 확인');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
