(function () {
  'use strict';

  const field = name => document.getElementById('goal-' + name);
  const storage = JsonStorage.local;
  const planKey = 'meso-goal.plan.v1';
  const diaryPrefix = 'meso-goal.diary.v1.';
  const number = new Intl.NumberFormat('ko-KR');
  const rateNumber = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
  const dateFormat = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'long', timeZone: 'Asia/Seoul'
  });
  const day = 86_400_000;
  const daysPerWeek = 7;
  const eok = 100_000_000n;
  const maxMeso = BigInt(Number.MAX_SAFE_INTEGER);
  const money = value => value === null ? '—'
    : MoneyInput.koreanAmount(typeof value === 'bigint' ? value : BigInt(Math.round(value)));

  const planFields = ['amount', 'balance', 'sessions', 'hunt-days', 'character', 'drop', 'meso'];
  const buffNames = Object.keys(HuntingIncome.buffs);
  const options = [...buffNames, 'sell-fragments'];
  const plan = storage.read(planKey);
  let diaryEntries = [];
  let ratesSource = typeof plan?.ratesSource?.name === 'string'
    && typeof plan.ratesSource.at === 'number'
    && Number.isFinite(new Date(plan.ratesSource.at).getTime()) ? plan.ratesSource : null;
  for (const name of planFields) {
    if (typeof plan?.[name] === 'string') field(name).value = plan[name];
  }
  if (plan?.amountUnit !== 'eok') {
    const previous = parseMeso(field('amount').value.trim());
    field('amount').value = previous > 0n
      ? (previous / eok + '.' + String(previous % eok).padStart(8, '0')).replace(/0+$/, '').replace(/\.$/, '')
      : '';
  }
  for (const name of options) {
    if (typeof plan?.options?.[name] === 'boolean') field(name).checked = plan.options[name];
  }
  for (const name of buffNames) {
    const { drop, meso, finalMeso } = HuntingIncome.buffs[name];
    field(name + '-effect').textContent = [
      drop && '아획 +' + drop + '%p',
      meso && '메획 +' + meso + '%p',
      finalMeso && '최종 메소 ×' + (1 + finalMeso / 100)
    ].filter(Boolean).join(', ');
  }

  function setNote(name, message, error = false) {
    const note = field(name);
    note.textContent = message;
    note.hidden = !message;
    note.classList.toggle('goal-error', error);
  }

  function parseMeso(raw, inEok = false) {
    const pattern = inEok
      ? /^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,8})?|\.\d{1,8})$/
      : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
    if (!pattern.test(raw)) return null;
    const [whole, fraction = ''] = raw.replaceAll(',', '').split('.');
    const value = inEok ? BigInt(whole || '0') * eok + BigInt(fraction.padEnd(8, '0')) : BigInt(whole);
    return value <= maxMeso ? value : null;
  }

  function amount(name, fallback, hint = '') {
    const input = field(name);
    const raw = input.value.trim();
    const inEok = name === 'amount';
    const value = parseMeso(raw, inEok);
    const valid = value !== null && (!inEok || value > 0n);
    const invalid = raw !== '' && !valid;
    input.setAttribute('aria-invalid', String(invalid));
    setNote(name + '-note', invalid
      ? inEok ? '입력 오류. 0보다 큰 억 단위 금액을 소수 8자리까지 입력하세요. 최대 ' + money(maxMeso) + '입니다.'
        : '입력 오류. 0 이상 ' + money(maxMeso) + ' 이하의 정수를 입력하세요.'
      : raw ? [money(value), hint].filter(Boolean).join(' · ') : hint, invalid);
    return raw === '' ? fallback : valid ? value : null;
  }

  function numericInput(name, hint, error) {
    const input = field(name);
    const invalid = !input.validity.valid;
    input.setAttribute('aria-invalid', String(invalid));
    setNote(name + '-note', invalid ? '입력 오류. ' + error : hint, invalid);
    return !invalid && input.value !== '' ? input.valueAsNumber : null;
  }

  function daysToGoal(remaining, daily, huntDays, weeklyTotal) {
    if (remaining === 0) return 0;
    if (remaining === null || !weeklyTotal) return null;
    const fullWeeks = Math.max(0, Math.ceil(remaining / weeklyTotal) - 1);
    const left = remaining - fullWeeks * weeklyTotal;
    const huntsNeeded = daily > 0 ? Math.ceil(left / daily) : Infinity;
    // 매주 첫날부터 사냥일을 고르게 배치하고, 보스 수익은 마지막 날에 더한다.
    const finalDay = huntsNeeded <= huntDays ? 1 + Math.floor((huntsNeeded - 1) * daysPerWeek / huntDays) : daysPerWeek;
    return daysPerWeek * fullWeeks + finalDay;
  }

  function update() {
    const target = amount('amount', null, field('amount').value.trim() ? '' : '50을 입력하면 50억 메소입니다.');
    const startBalance = amount('balance', 0n, '일지의 실제 수익을 시작 보유 메소에 더합니다.');
    const balance = startBalance === null ? null
      : diaryEntries.reduce((total, entry) => total + BigInt(entry.meso ?? 0), startBalance);
    const sessions = numericInput('sessions', '1소재는 30분입니다.', '0~48회에서 0.5회 단위로 입력하세요.');
    const huntDays = numericInput('hunt-days', '0일이면 보스 수익만 계산합니다.', '0~7일 사이의 정수를 입력하세요.');
    const settings = HuntingIncome.loadSettings();
    const sell = field('sell-fragments').checked;
    const buffs = Object.fromEntries(buffNames.map(name => [name, field(name).checked]));
    const createHunt = (drop, meso) => new HuntingIncome({
      ...settings, drop, meso, buffs, fragmentPrice: sell ? settings.fragmentPrice : 0
    });
    let best;
    let hunt;
    for (const candidate of Array.isArray(ratesSource?.candidates) ? ratesSource.candidates : []) {
      if (!['drop', 'meso'].every(name => Number.isFinite(candidate?.[name]) && candidate[name] >= 0 && candidate[name] <= 10000)) continue;
      const estimate = createHunt(candidate.drop, candidate.meso);
      const higherRates = best && (candidate.meso > best.meso || (candidate.meso === best.meso && candidate.drop > best.drop));
      if (!hunt || estimate.sessionMeso > hunt.sessionMeso || (estimate.sessionMeso === hunt.sessionMeso && higherRates)) {
        best = candidate;
        hunt = estimate;
      }
    }
    if (best) {
      field('drop').value = best.drop;
      field('meso').value = best.meso;
    }
    const drop = numericInput('drop', '', '0~10,000%를 입력하세요.');
    const meso = numericInput('meso', '', '0~10,000%를 입력하세요.');
    if (!hunt && drop !== null && meso !== null) hunt = createHunt(drop, meso);
    const bosses = BossIncome.weeklyProjection();
    const daily = sessions === 0 ? 0 : sessions === null || !hunt ? null : hunt.sessionMeso * sessions;
    const weeklyHunt = huntDays === null ? null : huntDays === 0 ? 0 : daily === null ? null : daily * huntDays;
    const weeklyTotal = weeklyHunt === null ? null : weeklyHunt + bosses.meso;
    const remaining = target === null || balance === null ? null : balance >= target ? 0 : Number(target - balance);
    const days = daysToGoal(remaining, daily, huntDays, weeklyTotal);

    const kills = settings.sixMinuteKills !== '' && settings.sixMinuteKills != null
      ? '6분 ' + number.format(settings.sixMinuteKills) + '마리'
      : '젠당 ' + number.format(settings.mobs) + '마리';
    field('hunt-settings').textContent = '몬스터 Lv. ' + settings.monster + ', ' + kills
      + (sell ? ', 조각 개당 ' + money(settings.fragmentPrice ?? HuntingIncome.defaults.fragmentPrice) : '') + ' 기준.';
    field('weekly-hunt').textContent = money(weeklyHunt);
    field('weekly-total').textContent = money(weeklyTotal);
    let basis = '';
    if (days > 0 && weeklyHunt > 0) {
      basis = '하루 ' + number.format(sessions * 30) + '분씩 주 ' + number.format(huntDays) + '일 사냥';
      if (bosses.meso > 0) basis += '하고 7일마다 보스 수익을 더해요.';
      else basis += '하는 기준이에요.';
    } else if (days > 0 && weeklyHunt === 0) {
      basis = '7일마다 들어오는 보스 수익을 기준으로 계산했어요.';
    }
    setNote('weekly-basis', basis);
    field('boss-income').textContent = money(bosses.meso);
    field('boss-source').textContent = bosses.characterCount
      ? number.format(bosses.characterCount) + '캐릭터의 저장된 주간 보스 기준.' : '저장된 주간 보스가 없어 0 메소로 계산합니다.';
    field('session-income').textContent = money(hunt?.sessionMeso ?? null);
    field('daily-income').textContent = money(daily);
    field('current-balance').textContent = money(balance);
    setNote('effective-rates', hunt ? '적용 아획 ' + rateNumber.format(hunt.rewards.effectiveDrop)
      + '%, 메소 배율 ×' + rateNumber.format(hunt.rewards.mesoMultiplier) : '');
    setNote('fragment-income', hunt ? sell ? '조각 판매 예상 ' + money(hunt.fragmentMeso) + ' 포함' : '솔 에르다 조각 보관' : '');
    field('remaining').textContent = money(remaining);
    field('progress-group').hidden = remaining === null;
    if (remaining !== null) {
      const progress = Number(1000n * (target - BigInt(remaining)) / target) / 10;
      field('progress').value = progress;
      field('progress-text').textContent = number.format(progress) + '%';
    }

    let arrival;
    if (target === null) arrival = '목표 금액을 입력하세요.';
    else if (balance === null) arrival = '현재 보유 메소를 확인하세요.';
    else if (days === 0) arrival = '이미 목표 메소를 모았어요.';
    else if (huntDays === null) arrival = '주간 사냥 일수를 입력하세요.';
    else if (weeklyTotal === null && sessions === null) arrival = '하루 소재 횟수를 입력하세요.';
    else if (weeklyTotal === null) arrival = '아획과 메획을 입력하거나 불러오세요.';
    else if (days === null) arrival = '사냥 수입 또는 주간 보스 수익을 설정하세요.';
    else {
      const date = new Date(Date.now() + days * day);
      arrival = Number.isFinite(date.getTime()) && date.getUTCFullYear() <= 9999
        ? dateFormat.format(date) + ' 달성 예상' : '현재 수익으로는 예상 날짜가 9999년을 넘습니다.';
    }
    field('days').textContent = days === null ? '—' : number.format(days);
    field('days-unit').hidden = days === null;
    field('arrival').textContent = arrival;
    const presetLabel = best ? (best.gear ? '장비 ' + best.gear + '번' : '현재 장비') + ', '
      + (best.ability ? '어빌리티 ' + best.ability + '번' : '현재 어빌리티') + ' 기준 추정' : '조회 당시 종합 능력치';
    setNote('rates-source', ratesSource ? ratesSource.name + '의 ' + presetLabel + '. '
      + dateFormat.format(ratesSource.at) + ' 조회.' + (ratesSource.partial ? ' 일부 프리셋 조회 실패.' : '') : '');
  }

  function savePlan() {
    const values = Object.fromEntries(planFields.map(name => [name, field(name).value]));
    const selections = Object.fromEntries(options.map(name => [name, field(name).checked]));
    field('storage-error').hidden = storage.write(planKey, { ...values, amountUnit: 'eok', options: selections, ratesSource });
  }

  const characterInput = field('character');
  const lookup = field('lookup');
  let request;
  function resetLookup() {
    request?.abort();
    request = null;
    lookup.disabled = false;
    lookup.textContent = '추천 프리셋 불러오기';
    characterInput.removeAttribute('aria-invalid');
    setNote('character-status', '');
    field('key-link').hidden = true;
  }

  for (const name of planFields) {
    const input = field(name);
    input.addEventListener('input', () => {
      if (['character', 'drop', 'meso'].includes(name)) resetLookup();
      if (name === 'drop' || name === 'meso') ratesSource = null;
      update();
      savePlan();
    });
    if (name === 'balance') {
      input.addEventListener('blur', () => {
        if (input.value.trim() && input.getAttribute('aria-invalid') === 'false') {
          input.value = number.format(Number(input.value.replaceAll(',', '')));
          savePlan();
        }
      });
    }
  }
  for (const name of options) {
    field(name).addEventListener('change', () => {
      update();
      savePlan();
    });
  }

  field('character-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (request) return;
    resetLookup();
    const name = characterInput.value.trim();
    if (!name) {
      characterInput.setAttribute('aria-invalid', 'true');
      setNote('character-status', '입력 오류. 캐릭터 닉네임을 입력하세요.', true);
      characterInput.focus();
      return;
    }
    if (!NexonKey.has()) {
      setNote('character-status', 'API 키를 등록하거나 아획과 메획을 직접 입력하세요.');
      field('key-link').hidden = false;
      return;
    }

    const pending = new AbortController();
    request = pending;
    const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(15_000)]);
    lookup.disabled = true;
    lookup.textContent = '조회 중…';
    setNote('character-status', name + '의 능력치와 프리셋을 불러오는 중…');
    try {
      const id = await NexonApi.browser.get('/id', { character_name: name }, { signal });
      if (typeof id?.ocid !== 'string' || !id.ocid) throw new Error('PROFILE_MISSING');
      const get = path => NexonApi.browser.get('/character/' + path, { ocid: id.ocid }, { signal });
      const [data, [equipment, ability]] = await Promise.all([
        get('stat'), Promise.allSettled([get('item-equipment'), get('ability')])
      ]);
      const presets = MesoGoalPresets.compareStats(data, equipment.value, ability.value);
      if (request !== pending) return;
      if (!presets) {
        setNote('character-status', '조회 실패. 아획과 메획을 모두 확인할 수 없습니다. 다시 시도하거나 직접 입력하세요.', true);
        return;
      }
      ratesSource = { name, at: Date.now(), ...presets };
      setNote('character-status', presets.partial
        ? '일부 조회. 확인된 프리셋으로 계산했습니다. 다시 불러올 수 있어요.'
        : '기대 수익이 가장 높은 프리셋을 적용했습니다.');
      update();
      savePlan();
    } catch (error) {
      if (request !== pending) return;
      const message = error.code === 'OPENAPI00003' || error.message === 'PROFILE_MISSING'
        ? '닉네임을 확인한 뒤 다시 시도하세요.' : '잠시 후 다시 시도하거나 아획과 메획을 직접 입력하세요.';
      setNote('character-status', '조회 실패. ' + message, true);
    } finally {
      pending.abort();
      if (request === pending) {
        request = null;
        lookup.disabled = false;
        lookup.textContent = '추천 프리셋 불러오기';
      }
    }
  });

  function renderDiary() {
    diaryEntries = [];
    try {
      diaryEntries = Object.keys(localStorage).filter(key => key.startsWith(diaryPrefix))
        .map(key => storage.read(key))
        .filter(entry => typeof entry?.text === 'string' && Number.isFinite(entry.at) && Math.abs(entry.at) <= 8.64e15)
        .map(entry => ({
          ...entry,
          meso: Number.isSafeInteger(entry.meso) && entry.meso >= 0 ? entry.meso : null,
          sessions: Number.isFinite(entry.sessions) && entry.sessions >= 0 ? entry.sessions : null
        }))
        .sort((first, second) => second.at - first.at);
    } catch {
      // Browser storage may be unavailable. Saving reports the error next to the memo.
    }
    const list = field('diary-list');
    list.replaceChildren(...diaryEntries.map(entry => {
      const row = document.createElement('li');
      const date = document.createElement('time');
      date.dateTime = new Date(entry.at).toISOString();
      date.textContent = dateFormat.format(entry.at);
      row.append(date);
      const values = [
        entry.meso === null ? '' : '실제 수익 ' + money(entry.meso),
        entry.sessions === null ? '' : '소재 ' + number.format(entry.sessions) + '회'
      ].filter(Boolean);
      if (values.length) {
        const info = document.createElement('div');
        info.className = 'goal-diary-values';
        for (const value of values) {
          const line = document.createElement('span');
          line.textContent = value;
          info.append(line);
        }
        row.append(info);
      }
      if (entry.text) {
        const memo = document.createElement('p');
        memo.textContent = entry.text;
        row.append(memo);
      }
      return row;
    }));
    list.hidden = !diaryEntries.length;
    field('diary-empty').hidden = Boolean(diaryEntries.length);
  }

  const memo = field('diary-memo');
  const diaryForm = field('diary-form');
  function diaryInputs() {
    const meso = amount('diary-income', null);
    const sessions = numericInput('diary-sessions', '', '0~48회에서 0.5회 단위로 입력하세요.');
    return { meso, sessions };
  }
  diaryForm.addEventListener('input', () => {
    diaryInputs();
    setNote('diary-error', '');
  });
  diaryForm.addEventListener('submit', event => {
    event.preventDefault();
    const { meso, sessions } = diaryInputs();
    const invalid = diaryForm.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    const text = memo.value.trim();
    if (!text && meso === null && sessions === null) {
      setNote('diary-error', '입력 오류. 실제 수익, 소재 횟수, 메모 중 하나를 적어주세요.', true);
      field('diary-income').focus();
      return;
    }
    const at = Date.now();
    const id = at + '-' + crypto.getRandomValues(new Uint32Array(1))[0];
    if (!storage.write(diaryPrefix + id, { at, text, meso: meso === null ? null : Number(meso), sessions })) {
      setNote('diary-error', '저장 실패. 이 브라우저의 저장 설정을 확인한 뒤 다시 시도하세요.', true);
      return;
    }
    diaryForm.reset();
    diaryInputs();
    setNote('diary-error', '');
    refreshDiary();
    SiteUX.toast(field('toast'), meso === null ? '일지를 이 브라우저에 저장했습니다.'
      : '일지를 저장하고 실제 수익 ' + money(meso) + '를 보유 메소에 더했습니다.');
  });

  function refreshDiary() {
    renderDiary();
    update();
  }
  window.addEventListener('storage', event => {
    if (event.key === null || event.key.startsWith(diaryPrefix)) refreshDiary();
    else if ([BossIncome.LS_KEY, HuntingIncome.storageKey].includes(event.key)) update();
  });
  window.addEventListener('pageshow', refreshDiary);
  refreshDiary();
})();
