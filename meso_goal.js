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
  const amountUnits = { amount: '억', balance: '억', 'fragment-price': '만' };
  function money(value) {
    if (value === null) return '—';
    const rounded = typeof value === 'bigint' ? value : BigInt(Math.round(value));
    return rounded < 0n ? '-' + MoneyInput.koreanAmount(-rounded) : MoneyInput.koreanAmount(rounded);
  }

  const planFields = ['amount', 'balance', 'sessions', 'hunt-days', 'character', 'drop', 'meso', 'fragment-price'];
  const buffNames = Object.keys(HuntingIncome.buffs);
  const options = [...buffNames, 'sell-fragments'];
  const plan = storage.read(planKey);
  let diaryEntries = [];
  let diaryProjection;
  let ratesSource = typeof plan?.ratesSource?.name === 'string'
    && typeof plan.ratesSource.at === 'number'
    && Number.isFinite(new Date(plan.ratesSource.at).getTime()) ? plan.ratesSource : null;
  for (const name of planFields) {
    if (typeof plan?.[name] === 'string') field(name).value = plan[name];
  }
  for (const name of ['amount', 'balance']) {
    if (plan?.[name + 'Unit'] === 'eok') continue;
    const input = field(name);
    const previous = parseMeso(input.value.trim());
    if (previous === null) {
      input.value = '';
      continue;
    }
    const fraction = String(previous % eok).padStart(8, '0').replace(/0+$/, '');
    input.value = String(previous / eok) + (fraction ? '.' + fraction : '');
  }
  for (const name of options) {
    if (typeof plan?.options?.[name] === 'boolean') field(name).checked = plan.options[name];
  }
  function setNote(name, message, error = false) {
    const note = field(name);
    note.textContent = message;
    note.hidden = !message;
    note.classList.toggle('goal-error', error);
  }

  function parseMeso(raw, decimalPlaces = 0) {
    const match = /^(\d+|\d{1,3}(?:,\d{3})+)?(?:\.(\d+))?$/.exec(raw);
    if (!match || !raw) return null;
    const [, whole = '0', fraction = ''] = match;
    if (fraction.length > decimalPlaces) return null;
    const value = BigInt(whole.replaceAll(',', '') + fraction.padEnd(decimalPlaces, '0'));
    return value <= maxMeso ? value : null;
  }

  function amount(name, fallback) {
    const input = field(name);
    const raw = input.disabled ? '' : input.value.trim();
    const unit = amountUnits[name];
    const decimalPlaces = unit === '억' ? 8 : unit === '만' ? 4 : 0;
    const sign = name === 'diary-income' ? /^[+\-−]/.exec(raw)?.[0] : undefined;
    const magnitude = parseMeso(sign ? raw.slice(1) : raw, decimalPlaces);
    const value = magnitude !== null && sign && sign !== '+' ? -magnitude : magnitude;
    const valid = value !== null && (name !== 'amount' || value > 0n);
    const invalid = raw !== '' && !valid;
    input.setAttribute('aria-invalid', String(invalid));
    let note = '';
    if (invalid) {
      const range = name === 'amount' ? '0보다 큰' : '0 이상인';
      note = unit
        ? '입력 오류. ' + range + ' ' + unit + ' 단위 금액을 소수 ' + decimalPlaces + '자리까지 입력하세요. 최대 ' + money(maxMeso) + '입니다.'
        : name === 'diary-closing' ? '입력 오류. 0 이상 ' + money(maxMeso) + ' 이하의 정수를 입력하세요.'
          : '입력 오류. 수입과 지출은 각각 ' + money(maxMeso) + ' 이하의 정수로 입력하세요.';
    } else if (raw && ['amount', 'diary-income', 'diary-closing'].includes(name)) {
      note = money(value);
    }
    setNote(name + '-note', note, invalid);
    return raw === '' ? fallback : valid ? value : null;
  }

  function numericInput(name, error) {
    const input = field(name);
    const invalid = !input.validity.valid;
    input.setAttribute('aria-invalid', String(invalid));
    setNote(name + '-note', invalid ? '입력 오류. ' + error : '', invalid);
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
    const target = amount('amount', null);
    const startBalance = amount('balance', 0n);
    field('opening-balance').textContent = money(startBalance);
    const opening = field('balance').value.trim();
    if (diaryProjection?.opening !== opening) {
      diaryProjection = projectDiary(startBalance, opening);
      renderDiary();
    }
    const { balance } = diaryProjection;
    const sessions = numericInput('sessions', '0~48회에서 0.5회 단위로 입력하세요.');
    const huntDays = numericInput('hunt-days', '0~7일 사이의 정수를 입력하세요.');
    const settings = HuntingIncome.loadSettings();
    const sell = field('sell-fragments').checked;
    field('fragment-price').disabled = !sell;
    const fragmentPrice = amount('fragment-price', sell ? BigInt(HuntingIncome.defaults.fragmentPrice) : 0n);
    const buffs = Object.fromEntries(buffNames.map(name => [name, field(name).checked]));
    const createHunt = (drop, meso) => new HuntingIncome({
      ...settings, drop, meso, buffs, fragmentPrice: Number(fragmentPrice)
    });
    let best;
    let hunt;
    if (fragmentPrice !== null && Array.isArray(ratesSource?.candidates)) {
      for (const candidate of ratesSource.candidates) {
        if (!['drop', 'meso'].every(name => Number.isFinite(candidate?.[name]) && candidate[name] >= 0 && candidate[name] <= 10000)) continue;
        const estimate = createHunt(candidate.drop, candidate.meso);
        const higherRates = best && (candidate.meso > best.meso || (candidate.meso === best.meso && candidate.drop > best.drop));
        if (!hunt || estimate.sessionMeso > hunt.sessionMeso || (estimate.sessionMeso === hunt.sessionMeso && higherRates)) {
          best = candidate;
          hunt = estimate;
        }
      }
    }
    if (best) {
      field('drop').value = best.drop;
      field('meso').value = best.meso;
    }
    const drop = numericInput('drop', '0~10,000%를 입력하세요.');
    const meso = numericInput('meso', '0~10,000%를 입력하세요.');
    if (!hunt && fragmentPrice !== null && drop !== null && meso !== null) hunt = createHunt(drop, meso);
    const bosses = BossIncome.weeklyProjection();
    const daily = sessions === 0 ? 0 : sessions === null || !hunt ? null : hunt.sessionMeso * sessions;
    const weeklyHunt = huntDays === null ? null : huntDays === 0 ? 0 : daily === null ? null : daily * huntDays;
    const weeklyTotal = weeklyHunt === null ? null : weeklyHunt + bosses.meso;
    const remaining = target === null || balance === null ? null : balance >= target ? 0n : target - balance;
    const days = daysToGoal(remaining === null ? null : Number(remaining), daily, huntDays, weeklyTotal);

    field('weekly-hunt').textContent = money(weeklyHunt);
    field('weekly-total').textContent = money(weeklyTotal);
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
      const progress = balance <= 0n ? 0 : Number(1000n * (target - remaining) / target) / 10;
      field('progress').value = progress;
      field('progress-text').textContent = number.format(progress) + '%';
    }

    let arrival;
    if (target === null) arrival = '목표 금액을 입력하세요.';
    else if (balance === null) arrival = '일지의 시작 보유 메소를 확인하세요.';
    else if (days === 0) arrival = '이미 목표 메소를 모았어요.';
    else if (huntDays === null) arrival = '주간 사냥 일수를 입력하세요.';
    else if (weeklyTotal === null && sessions === null) arrival = '하루 소재 횟수를 입력하세요.';
    else if (weeklyTotal === null && fragmentPrice === null) arrival = '조각 판매가를 확인하세요.';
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
    diaryInputs();
  }

  function savePlan(errorField = 'storage-error') {
    const values = Object.fromEntries(planFields.map(name => [name, field(name).value]));
    const selections = Object.fromEntries(options.map(name => [name, field(name).checked]));
    const saved = storage.write(planKey, {
      ...values, amountUnit: 'eok', balanceUnit: 'eok', options: selections, ratesSource
    });
    field(errorField).hidden = saved;
    if (saved) {
      field('storage-error').hidden = true;
      field('balance-storage-error').hidden = true;
    }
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
      savePlan(name === 'balance' ? 'balance-storage-error' : 'storage-error');
    });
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

  const diaryForm = field('diary-form');
  const diaryList = field('diary-list');
  const diaryFields = ['diary-income', 'diary-closing', 'diary-sessions', 'diary-memo'].map(field);
  const closingMode = field('diary-mode-closing');
  const balancePrompt = '시작 보유 메소를 입력하세요. 0부터 시작했다면 0을 입력하세요.';
  let diaryEdit = null;

  function readDiaryEntry(key) {
    const entry = storage.read(key);
    if (typeof entry?.text !== 'string' || !Number.isFinite(entry.at) || Math.abs(entry.at) > 8.64e15) return null;
    return {
      key, at: entry.at, text: entry.text, order: Number.isFinite(entry.order) ? entry.order : 0,
      meso: Number.isSafeInteger(entry.meso) ? entry.meso : null,
      closing: Number.isSafeInteger(entry.closing) && entry.closing >= 0 ? entry.closing : null,
      sessions: Number.isFinite(entry.sessions) && entry.sessions >= 0 ? entry.sessions : null
    };
  }

  function isCurrentDiaryEntry(entry) {
    const current = readDiaryEntry(entry.key);
    return current && current.at === entry.at && current.text === entry.text
      && current.meso === entry.meso && current.closing === entry.closing && current.sessions === entry.sessions;
  }

  function diaryAction(label, date, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ux-button';
    button.textContent = label;
    button.setAttribute('aria-label', date + ' 기록 ' + label);
    button.addEventListener('click', handler);
    return button;
  }

  function loadDiary() {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(diaryPrefix))
        .map(readDiaryEntry)
        .filter(Boolean)
        .sort((first, second) => second.at - first.at || second.order - first.order);
    } catch {
      // Browser storage may be unavailable. Saving reports the error next to the memo.
      return [];
    }
  }

  function projectDiary(balance, opening) {
    let hasBaseline = opening !== '';
    const before = new Map();
    // A saved closing balance anchors all following entries, including when edits change earlier totals.
    for (const entry of [...diaryEntries].reverse()) {
      before.set(entry.key, hasBaseline ? balance : null);
      if (entry.closing !== null) {
        balance = BigInt(entry.closing);
        hasBaseline = true;
      } else if (entry.meso !== null && balance !== null) {
        balance += BigInt(entry.meso);
        hasBaseline = true;
      }
    }
    return { opening, balance, before, beforeNew: hasBaseline ? balance : null };
  }

  function changeLabel(change) {
    if (change === 0n) return '잔액 변동 없음';
    return change > 0n ? '순증가 ' + money(change) : '순감소 ' + money(-change);
  }

  function renderDiary() {
    diaryList.replaceChildren(...diaryEntries.map(entry => {
      const row = document.createElement('li');
      row.dataset.entryKey = entry.key;
      const content = document.createElement('div');
      content.className = 'goal-diary-entry';
      const date = document.createElement('time');
      date.dateTime = new Date(entry.at).toISOString();
      date.textContent = dateFormat.format(entry.at);
      content.append(date);
      const before = diaryProjection.before.get(entry.key);
      let change = '';
      if (entry.closing !== null && before !== null) change = changeLabel(BigInt(entry.closing) - before);
      else if (entry.meso !== null) change = entry.meso < 0 ? '지출 ' + money(-entry.meso) : '실제 수익 ' + money(entry.meso);
      const values = [
        entry.closing === null ? '' : '마감 잔액 ' + money(entry.closing),
        change,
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
        content.append(info);
      }
      if (entry.text) {
        const memo = document.createElement('p');
        memo.textContent = entry.text;
        content.append(memo);
      }
      const actions = document.createElement('div');
      actions.className = 'goal-diary-entry-actions';
      const edit = diaryAction('수정', date.textContent, () => beginDiaryEdit(entry));
      edit.dataset.diaryEdit = '';
      edit.disabled = Boolean(diaryEdit);
      actions.append(edit, diaryAction('삭제', date.textContent, () => deleteDiaryEntry(entry)));
      row.append(content, actions);
      return row;
    }));
    diaryList.hidden = !diaryEntries.length;
    field('diary-empty').hidden = Boolean(diaryEntries.length);
  }

  function diaryInputs() {
    const byClosing = closingMode.checked;
    field('diary-direct-fields').hidden = byClosing;
    field('diary-closing-fields').hidden = !byClosing;
    field('diary-income').disabled = byClosing;
    field('diary-closing').disabled = !byClosing;
    const meso = amount('diary-income', null);
    const closing = amount('diary-closing', null);
    const sessions = numericInput('diary-sessions', '0~48회에서 0.5회 단위로 입력하세요.');
    const before = diaryEdit ? diaryProjection.before.get(diaryEdit.entry.key) ?? null : diaryProjection.beforeNew;
    if (byClosing) {
      const preview = before === null ? balancePrompt : '기록 전 보유 ' + money(before)
        + (closing === null ? '.' : '. 이번 기록의 ' + changeLabel(closing - before) + '.');
      setNote('diary-preview', preview);
    }
    return { meso, closing, sessions, before };
  }

  function fillDiary(values, byClosing = closingMode.checked) {
    field(byClosing ? 'diary-mode-closing' : 'diary-mode-direct').checked = true;
    diaryFields.forEach((input, index) => { input.value = values[index]; });
    diaryInputs();
    setNote('diary-error', '');
    field('diary-save').textContent = diaryEdit ? '수정 저장' : '일지 남기기';
    field('diary-cancel').hidden = !diaryEdit;
    setNote('diary-mode', diaryEdit ? dateFormat.format(diaryEdit.entry.at) + ' 기록 수정 중' : '');
    diaryList.querySelectorAll('[data-diary-edit]').forEach(button => { button.disabled = Boolean(diaryEdit); });
  }

  function beginDiaryEdit(entry) {
    diaryEdit = { entry, draft: diaryFields.map(input => input.value), draftClosing: closingMode.checked };
    fillDiary([entry.meso ?? '', entry.closing ?? '', entry.sessions ?? '', entry.text], entry.closing !== null);
    field(closingMode.checked ? 'diary-closing' : 'diary-income').focus();
  }

  function endDiaryEdit() {
    const { draft, draftClosing } = diaryEdit;
    diaryEdit = null;
    fillDiary(draft, draftClosing);
  }

  function focusDiaryEntry(key) {
    const row = Array.from(diaryList.children).find(item => item.dataset.entryKey === key);
    const button = row?.querySelector('button:not(:disabled)');
    (button ?? field('diary-title')).focus();
  }

  field('diary-cancel').addEventListener('click', () => {
    const { key } = diaryEdit.entry;
    endDiaryEdit();
    focusDiaryEntry(key);
  });

  async function deleteDiaryEntry(entry) {
    let message = dateFormat.format(entry.at) + ' 기록을 삭제합니다.';
    const index = diaryEntries.findIndex(item => item.key === entry.key);
    const laterClosing = diaryEntries.slice(0, index).some(item => item.closing !== null);
    if (entry.closing !== null || laterClosing) message += ' 이 기록 전의 보유 메소부터 이후 잔액을 다시 계산합니다.';
    else if (entry.meso > 0) message += ' 수입 ' + money(entry.meso) + '만큼 합계가 줄어듭니다.';
    else if (entry.meso < 0) message += ' 지출 ' + money(-entry.meso) + '만큼 합계가 늘어납니다.';
    if (!await SiteUX.confirm('일지 기록을 삭제할까요?', message, '기록 삭제')) return;
    if (!isCurrentDiaryEntry(entry)) {
      refreshDiary();
      focusDiaryEntry(entry.key);
      SiteUX.toast(field('toast'), '다른 탭에서 바뀐 기록입니다. 일지를 다시 확인하세요.', 'notice');
      return;
    }
    if (!storage.remove(entry.key)) {
      SiteUX.toast(field('toast'), '삭제 실패. 이 브라우저의 저장 설정을 확인한 뒤 다시 시도하세요.', 'notice');
      return;
    }
    const removedIndex = diaryEntries.findIndex(item => item.key === entry.key);
    if (diaryEdit?.entry.key === entry.key) endDiaryEdit();
    refreshDiary();
    focusDiaryEntry((diaryEntries[removedIndex] ?? diaryEntries.at(-1))?.key);
    SiteUX.toast(field('toast'), '일지 기록을 삭제했습니다.');
  }

  diaryForm.addEventListener('input', () => {
    diaryInputs();
    setNote('diary-error', '');
  });
  diaryForm.addEventListener('submit', event => {
    event.preventDefault();
    if (closingMode.checked) refreshDiary();
    const { meso, closing, sessions, before } = diaryInputs();
    const invalid = diaryForm.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    const text = field('diary-memo').value.trim();
    const entry = diaryEdit?.entry;
    if (closing !== null && before === null && entry?.closing !== Number(closing)) {
      setNote('diary-error', '입력 오류. ' + balancePrompt, true);
      field('opening').open = true;
      field('balance').focus();
      return;
    }
    if (!text && meso === null && closing === null && sessions === null) {
      setNote('diary-error', '입력 오류. 메소 금액, 소재 횟수, 메모 중 하나를 적어주세요.', true);
      field(closingMode.checked ? 'diary-closing' : 'diary-income').focus();
      return;
    }
    if (entry && !isCurrentDiaryEntry(entry)) {
      setNote('diary-error', '다른 탭에서 바뀐 기록입니다. 수정 취소 후 일지를 다시 확인하세요.', true);
      return;
    }
    const at = entry?.at ?? Date.now();
    const key = entry?.key ?? diaryPrefix + at + '-' + crypto.getRandomValues(new Uint32Array(1))[0];
    const record = { at, order: entry?.order ?? performance.timeOrigin + performance.now(), text, sessions,
      meso: meso === null ? null : Number(meso), closing: closing === null ? null : Number(closing) };
    if (!storage.write(key, record)) {
      setNote('diary-error', '저장 실패. 이 브라우저의 저장 설정을 확인한 뒤 다시 시도하세요.', true);
      return;
    }
    if (entry) endDiaryEdit();
    else fillDiary(['', '', '', '']);
    refreshDiary();
    if (entry) focusDiaryEntry(key);
    SiteUX.toast(field('toast'), entry ? '일지 기록을 수정했습니다.'
      : closing !== null ? '마감 잔액 ' + money(closing) + '를 이 브라우저에 저장했습니다.'
      : meso === null ? '일지를 이 브라우저에 저장했습니다.'
      : meso < 0n ? '일지를 저장하고 지출 ' + money(-meso) + '를 모은 메소에서 뺐습니다.'
      : '일지를 저장하고 실제 수익 ' + money(meso) + '를 보유 메소에 더했습니다.');
  });

  function refreshDiary() {
    diaryEntries = loadDiary();
    diaryProjection = undefined;
    update();
  }
  window.addEventListener('storage', event => {
    if (event.key === null || event.key.startsWith(diaryPrefix)) refreshDiary();
    else if ([BossIncome.LS_KEY, HuntingIncome.storageKey].includes(event.key)) update();
  });
  window.addEventListener('pageshow', refreshDiary);
  refreshDiary();
})();
