(function () {
  'use strict';

  const core = window.NicknameLookup;
  const storageKey = 'maple-nickname-lookup-v1';
  const retentionMs = 30 * 86400000;
  const number = new Intl.NumberFormat('ko-KR');
  const date = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul'
  });
  const states = { found: '이미 사용 중', missing: 'API에서 찾지 못함', pending: '아직 조회 안 함' };
  const get = id => document.getElementById('nickname' + id);
  const mode = () => document.querySelector('input[name="nicknameMode"]:checked').value;
  const rangeSettings = () => ({
    first: core.normalize(get('First').value), last: core.normalize(get('Last').value),
    noFinal: get('NoFinal').checked, page
  });
  let page = 1;
  let range;
  let controller;
  let cooldown = 0;
  let saved = true;
  let batch = JsonStorage.local.read(storageKey);

  if (!batch || !Number.isFinite(batch.startedAt) || Date.now() - batch.startedAt >= retentionMs ||
    !Array.isArray(batch.names) || !batch.names.length || batch.names.length > core.pageSize ||
    !batch.names.every(name => typeof name === 'string' && core.nickname.test(name)) ||
    !Array.isArray(batch.results) || batch.results.length !== batch.names.length ||
    !batch.results.every(value => value === null || value === 'found' || value === 'missing')) {
    batch = null;
    JsonStorage.local.remove(storageKey);
  }

  if (batch) {
    cooldown = Number(batch.cooldown) || 0;
    if (batch.range) {
      document.querySelector('input[name="nicknameMode"][value="range"]').checked = true;
      get('First').value = batch.range.first;
      get('Last').value = batch.range.last;
      get('NoFinal').checked = batch.range.noFinal;
      page = batch.range.page;
    } else if (!batch.random) {
      get('Names').value = batch.names.join('\n');
    }
  }

  function clearError(field, errorId) {
    field.removeAttribute('aria-invalid');
    get(errorId).hidden = true;
    get(errorId).textContent = '';
  }

  function inputError(field, errorId, message) {
    field.setAttribute('aria-invalid', 'true');
    get(errorId).textContent = '입력 오류. ' + message;
    get(errorId).hidden = false;
  }

  function status(message, tone = '') {
    get('Status').textContent = message;
    get('Status').dataset.tone = tone;
  }

  function renderRange() {
    const { first, last, noFinal } = rangeSettings();
    const invalidFirst = first && !core.syllable.test(first);
    const invalidLast = last && !core.syllable.test(last);
    clearError(get('First'), 'RangeError');
    clearError(get('Last'), 'RangeError');
    if (invalidFirst) inputError(get('First'), 'RangeError', '첫 글자에 한글 음절 하나를 입력하세요.');
    if (invalidLast) inputError(get('Last'), 'RangeError', invalidFirst
      ? '첫 글자와 끝 글자에 한글 음절을 각각 하나씩 입력하세요.' : '끝 글자에 한글 음절 하나를 입력하세요.');
    clearError(get('PageNumber'), 'PageError');
    range = invalidFirst || invalidLast ? null : core.combinations(first, last, noFinal);
    const canBrowse = Boolean(range?.pages);
    get('Pagination').hidden = !canBrowse;
    get('Preview').hidden = !canBrowse;
    if (!canBrowse) {
      get('RangeSummary').textContent = range ? '조건에 맞는 조합이 없습니다. 글자를 지우거나 받침 조건을 해제하세요.' : '';
      get('PreviewNames').replaceChildren();
      return;
    }
    page = Math.min(range.pages, Math.max(1, page));
    const names = range.page(page);
    get('PageNumber').max = range.pages;
    get('PageNumber').value = page;
    get('Prev').disabled = page === 1;
    get('Next').disabled = page === range.pages;
    const nameRange = names.length === 1 ? names[0] : `${names[0]}~${names.at(-1)}`;
    get('RangeSummary').textContent = `조합 ${number.format(range.total)}개 중 ${number.format(page)} / ${number.format(range.pages)} 페이지. 이 페이지는 ${nameRange} ${names.length}개입니다.`;
    get('PreviewNames').replaceChildren(...names.map(name => {
      const item = document.createElement('li');
      item.textContent = name;
      return item;
    }));
  }

  function goToPage(next) {
    if (!range?.pages || !Number.isInteger(next) || next < 1 || next > range.pages) {
      inputError(get('PageNumber'), 'PageError', `1~${number.format(range?.pages || 1)} 사이의 정수를 입력하세요.`);
      get('PageNumber').focus();
      return false;
    }
    page = next;
    renderRange();
    return true;
  }

  function renderControls() {
    const manual = mode() === 'manual';
    const randomActive = controller && batch?.random;
    get('Options').disabled = Boolean(controller);
    get('Manual').hidden = !manual;
    get('Range').hidden = manual;
    get('KeyState').textContent = NexonKey.has() ? '등록한 넥슨 API 키를 사용합니다.' : '조회하려면 넥슨 API 키를 등록하세요.';
    get('Submit').disabled = Boolean(controller);
    get('Submit').textContent = controller && !randomActive ? '조회 중…' : '닉네임 조회';
    get('Random').hidden = !manual;
    get('Random').disabled = Boolean(controller);
    get('Random').textContent = randomActive ? '랜덤 조회 중…' : pendingRandom() ? '남은 랜덤 후보 조회' : '랜덤 10개 만들고 조회';
    get('Stop').hidden = !controller;
  }

  function renderResults() {
    get('ResultEmpty').hidden = Boolean(batch);
    get('Result').hidden = !batch;
    if (!batch) return;
    const { names, results, random } = batch;
    const single = names.length === 1;
    const missing = results.filter(value => value === 'missing').length;
    const found = results.filter(value => value === 'found').length;
    const checked = missing + found;
    get('Result').classList.toggle('is-single', single);
    get('Result').classList.toggle('is-random', Boolean(random));
    get('Counts').hidden = single;
    get('FilterField').hidden = single || Boolean(random);
    get('MissingCount').textContent = missing;
    get('FoundCount').textContent = found;
    get('PendingCount').textContent = names.length - checked;
    const origin = batch.range ? `조합 탐색 ${number.format(batch.range.page)}페이지` : '직접 입력';
    const time = batch.updatedAt ? `마지막 응답 ${date.format(batch.updatedAt)} (한국 시간).` : '';
    const saveNote = batch.restored ? ' 브라우저에 저장된 결과입니다.' : '';
    const progress = `${checked} / ${names.length}개 확인.`;
    const scope = random ? `랜덤 조회. ${progress} ${time}` : single ? time
      : `${origin}. ${names[0]} 외 ${names.length - 1}개. ${progress} ${time}`;
    get('ResultScope').hidden = !scope;
    get('ResultScope').textContent = scope + saveNote;
    get('Progress').max = names.length;
    get('Progress').value = checked;
    get('Progress').hidden = checked === names.length;
    get('Copy').hidden = missing === 0;
    get('Notice').hidden = missing === 0;

    const showAll = !random && (single || get('ResultFilter').value === 'all');
    const rows = names.flatMap((name, index) => {
      const state = results[index] || 'pending';
      if (!showAll && state !== 'missing') return [];
      const row = document.createElement('li');
      row.dataset.state = state;
      const label = document.createElement('strong');
      label.textContent = name;
      const badge = document.createElement('span');
      badge.className = 'nickname-state';
      badge.textContent = states[state];
      row.append(label, badge);
      return [row];
    });
    get('Rows').replaceChildren(...rows);
    get('RowsEmpty').hidden = rows.length > 0;
    if (random) {
      get('RowsEmpty').textContent = checked < names.length
        ? '확인한 이름 중 후보가 아직 없습니다.'
        : '이번에 찾은 후보가 없습니다. 랜덤 버튼을 눌러 새로 찾아보세요.';
    } else {
      get('RowsEmpty').textContent = checked < names.length
        ? '지금까지 API에서 찾지 못한 이름은 0개입니다. 전체 결과에서 남은 이름을 볼 수 있습니다.'
        : '이 묶음에서 API에서 찾지 못한 이름은 0개입니다. 다른 닉네임을 조회해 보세요.';
    }
  }

  function readQuery() {
    if (mode() === 'manual') {
      const field = get('Names');
      const { names, invalid } = core.parseNames(field.value);
      let message = '';
      if (invalid) message = `‘${invalid.slice(0, 24)}’을 한글 두 글자로 입력하세요.`;
      else if (!names.length) message = '조회할 한글 두 글자 닉네임을 입력하세요.';
      else if (names.length > core.pageSize) message = '닉네임을 100개 이하로 줄여 주세요.';
      if (message) {
        inputError(field, 'NamesError', message);
        field.focus();
        return null;
      }
      return { names, range: null };
    }
    if (!range) {
      document.querySelector('#nicknameRange [aria-invalid="true"]')?.focus();
      return null;
    }
    if (!range.pages) {
      status('조건에 맞는 닉네임 조합이 없습니다.', 'warning');
      return null;
    }
    const requestedPage = get('PageNumber').valueAsNumber;
    if (requestedPage !== page && !goToPage(requestedPage)) return null;
    return { names: range.page(page), range: rangeSettings() };
  }

  function saveBatch() {
    batch.cooldown = cooldown;
    saved = JsonStorage.local.write(storageKey, batch);
  }

  function retryMessage() {
    return cooldown > Date.now()
      ? `호출 제한. ${date.format(cooldown)} (한국 시간) 이후 다시 조회하세요.`
      : '호출 제한. 잠시 뒤 다시 조회하세요. 일일 한도에 도달했다면 다음 날 다시 시도하세요.';
  }

  function pendingRandom() {
    return batch?.random && Date.now() - batch.startedAt < retentionMs && batch.results.includes(null);
  }

  function readRandomQuery() {
    const excluded = [...core.parseNames(get('Names').value).names, ...(batch?.names || [])];
    const names = pendingRandom() ? batch.names : core.randomNames(10, excluded);
    return { names, range: null, random: true };
  }

  async function search(button, read) {
    if (controller) return;
    status('');
    const query = read();
    if (!query) return;
    const key = NexonKey.get();
    if (!key) {
      status('조회하려면 위의 API 키 설정에서 넥슨 키를 등록하세요.', 'warning');
      return;
    }
    if (cooldown > Date.now()) {
      status(retryMessage(), 'warning');
      return;
    }
    const resume = batch && Date.now() - batch.startedAt < retentionMs && batch.results.includes(null) &&
      Boolean(batch.random) === Boolean(query.random) &&
      JSON.stringify(batch.range) === JSON.stringify(query.range) &&
      query.names.length === batch.names.length && query.names.every((name, index) => name === batch.names[index]);
    const previous = batch?.updatedAt && !resume ? batch : null;
    const previousFilter = get('ResultFilter').value;
    if (!resume) {
      batch = { ...query, startedAt: Date.now(), updatedAt: null, results: query.names.map(() => null) };
      get('ResultFilter').value = 'all';
    }
    if (!previous) saveBatch();
    const moveFocus = document.activeElement === button;
    controller = new AbortController();
    const { signal } = controller;
    const api = new NexonApi((...args) => fetch(...args), () => key);
    const request = api.get.bind(api);
    renderControls();
    renderResults();
    if (moveFocus) get('Stop').focus();
    status(resume ? '남은 닉네임을 조회 중…' : query.random ? '랜덤 닉네임 10개를 조회 중…' : '닉네임 조회 중…');
    try {
      for (let i = 0; i < batch.names.length; i++) {
        if (batch.results[i]) continue;
        signal.throwIfAborted();
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
        const result = await core.lookup(request, batch.names[i], requestSignal);
        signal.throwIfAborted();
        batch.results[i] = result;
        batch.updatedAt = Date.now();
        batch.restored = false;
        saveBatch();
        renderResults();
        // A single sequential queue with at least 250 ms between requests.
        if (i + 1 < batch.names.length) await new Promise(resolve => setTimeout(resolve, 250));
      }
      const verdict = query.random ? ` 후보 ${batch.results.filter(value => value === 'missing').length}개를 찾았습니다.`
        : batch.names.length === 1 ? ` ‘${batch.names[0]}’ ${states[batch.results[0]]}.` : '';
      const storageMessage = saved ? '이 브라우저에 저장했습니다.' : '브라우저 저장 공간을 사용할 수 없어 새로고침하면 결과가 사라집니다.';
      status(`조회 완료.${verdict} ${storageMessage}`, saved ? 'success' : 'warning');
    } catch (error) {
      if (previous && !batch.updatedAt) {
        batch = previous;
        get('ResultFilter').value = previousFilter;
        renderResults();
      }
      const retry = query.random
        ? pendingRandom() ? '랜덤 버튼으로 남은 후보를 조회할 수 있습니다.' : '랜덤 버튼으로 새 후보를 조회할 수 있습니다.'
        : '같은 조건으로 다시 조회하면 남은 닉네임부터 이어집니다.';
      if (signal.aborted) status(`조회 중단. ${retry}`, 'warning');
      else if (error.rateLimited) {
        cooldown = Date.now() + (error.retryAfterMs || 0);
        saveBatch();
        status(retryMessage(), 'warning');
      } else if (['OPENAPI00002', 'OPENAPI00005', 'OPENAPI00006'].includes(error.code)) {
        status('조회 실패. API 키 설정에서 한국 메이플스토리용 키를 확인한 뒤 다시 조회하세요.', 'error');
      } else {
        status(`조회 실패. 넥슨 API 연결이나 응답을 확인할 수 없습니다. ${retry}`, 'error');
      }
    } finally {
      const returnFocus = document.activeElement === get('Stop');
      controller = null;
      renderControls();
      if (returnFocus) button.focus({ preventScroll: true });
    }
  }

  get('Query').addEventListener('submit', event => {
    event.preventDefault();
    search(get('Submit'), readQuery);
  });
  get('Stop').addEventListener('click', () => controller?.abort());
  get('Options').addEventListener('change', event => {
    if (event.target.name === 'nicknameMode') {
      status('');
      renderControls();
    }
  });
  get('Names').addEventListener('input', () => clearError(get('Names'), 'NamesError'));
  get('Random').addEventListener('click', () => search(get('Random'), readRandomQuery));
  function updateRange(event) {
    if (event.isComposing) return;
    page = 1;
    renderRange();
  }
  for (const id of ['First', 'Last', 'NoFinal']) {
    get(id).addEventListener('input', updateRange);
  }
  get('First').addEventListener('compositionend', updateRange);
  get('Last').addEventListener('compositionend', updateRange);
  get('PageNumber').addEventListener('input', () => clearError(get('PageNumber'), 'PageError'));
  get('PageNumber').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      goToPage(get('PageNumber').valueAsNumber);
    }
  });
  get('Go').addEventListener('click', () => goToPage(get('PageNumber').valueAsNumber));
  get('Prev').addEventListener('click', () => {
    if (goToPage(page - 1) && page === 1) get('PageNumber').focus();
  });
  get('Next').addEventListener('click', () => {
    if (goToPage(page + 1) && page === range.pages) get('PageNumber').focus();
  });
  get('ResultFilter').addEventListener('change', renderResults);
  get('Copy').addEventListener('click', async () => {
    const names = batch.names.filter((_, index) => batch.results[index] === 'missing');
    try {
      await navigator.clipboard.writeText(names.join('\n'));
      SiteUX.toast(get('Toast'), `API에서 못 찾은 이름 ${names.length}개를 복사했습니다.`);
    } catch {
      SiteUX.toast(get('Toast'), '브라우저의 클립보드 권한을 확인한 뒤 다시 복사하세요.', 'warning');
    }
  });
  window.addEventListener('nexon-key-changed', renderControls);
  window.addEventListener('storage', event => {
    if (event.key === NexonKey.STORAGE_KEY || event.key === null) renderControls();
  });

  if (batch) batch.restored = true;
  renderRange();
  renderControls();
  renderResults();
})();
