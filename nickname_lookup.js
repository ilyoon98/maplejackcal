(function () {
  'use strict';

  const core = window.NicknameLookup;
  const storageKey = 'maple-nickname-lookup-v1';
  const retentionMs = 30 * 86400000;
  const number = new Intl.NumberFormat('ko-KR');
  const date = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul'
  });
  const states = { found: '이미 사용 중', missing: 'API에서 찾지 못함', pending: '미확인' };
  const get = id => document.getElementById('nickname' + id);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const mode = () => document.querySelector('input[name="nicknameMode"]:checked').value;
  const rangeSettings = () => ({
    first: core.normalize(get('First').value), last: core.normalize(get('Last').value),
    noFinal: get('NoFinal').checked, page
  });
  let page = 1;
  let range;
  let controller;
  let checking = [];
  let cooldown = 0;
  let saved = true;
  let archivePage = 1;
  let archiveRequest;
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
    get('Submit').disabled = Boolean(controller);
    get('Submit').textContent = controller && !randomActive ? '조회 중…' : manual ? '입력한 닉네임 조회' : '이 페이지 조회';
    get('Submit').className = manual ? 'ux-button' : 'primary';
    get('Random').hidden = !manual;
    get('Random').disabled = Boolean(controller);
    get('Random').textContent = randomActive ? '랜덤 조회 중…' : pendingRandom() ? '남은 랜덤 후보 조회' : '랜덤 100개 만들고 조회';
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
    get('Counts').hidden = single;
    get('FilterField').hidden = single;
    get('MissingCount').textContent = missing;
    get('FoundCount').textContent = found;
    get('PendingCount').textContent = names.length - checked;
    const origin = batch.range ? `글자 조건 ${number.format(batch.range.page)}페이지` : '직접 입력';
    const time = batch.updatedAt ? `마지막 응답 ${date.format(batch.updatedAt)} (한국 시간).` : '';
    const saveNote = batch.restored ? ' 브라우저에 저장된 결과입니다.' : '';
    const progress = `${checked} / ${names.length}개 확인.`;
    const scope = random ? `랜덤 조회. ${progress} ${time}` : single ? time
      : `${origin}. ${names[0]} 외 ${names.length - 1}개. ${progress} ${time}`;
    get('ResultScope').hidden = !scope;
    get('ResultScope').textContent = scope + saveNote;
    const storage = batch.storage || [];
    const stored = storage.filter(value => value === 'saved').length;
    const reused = storage.filter(value => value === 'reused').length;
    const failed = storage.filter(value => value === 'failed').length;
    const personal = storage.filter(value => value === 'personal').length;
    const summary = get('ServerSummary');
    summary.hidden = !batch.storage;
    summary.textContent = `공용 서버에 ${stored}개 저장. 저장된 ${reused}개 재사용.` +
      (failed ? ` 서버 저장 실패 ${failed}개.` : '') +
      (personal ? ` 개인 키로 조회 ${personal}개.` : '') +
      ' 캐릭터가 조회된 이름은 24시간, 찾지 못한 이름은 15분 동안 보관합니다.';
    get('Progress').max = names.length;
    get('Progress').value = checked;
    get('Progress').hidden = checked === names.length;
    get('Copy').hidden = missing === 0;
    get('Notice').hidden = missing === 0;

    const filter = single ? 'all' : get('ResultFilter').value;
    const rows = names.flatMap((name, index) => {
      const state = results[index] || 'pending';
      if (filter !== 'all' && state !== filter) return [];
      const row = document.createElement('li');
      row.dataset.state = state;
      const label = document.createElement('strong');
      label.textContent = name;
      const badge = document.createElement('span');
      badge.className = 'nickname-state';
      badge.textContent = state === 'pending' && controller ? checking.includes(name) ? '조회 중' : '조회 대기' : states[state];
      row.append(label, badge);
      const serverState = storage[index];
      if (serverState) {
        const label = document.createElement('small');
        label.className = 'nickname-server-state';
        label.dataset.storage = serverState;
        label.textContent = { saved: '서버에 저장', reused: '공용 기록 재사용', failed: '서버 저장 실패', personal: '개인 키로 조회' }[serverState];
        row.append(label);
      }
      return [row];
    });
    if (!single) rows.sort((left, right) => (left.dataset.state !== 'missing') - (right.dataset.state !== 'missing'));
    get('Rows').replaceChildren(...rows);
    get('RowsEmpty').hidden = rows.length > 0;
    if (filter !== 'all') {
      get('RowsEmpty').textContent = '선택한 상태에 해당하는 닉네임이 없습니다.';
    } else if (random) {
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

  function showChecking(names) {
    checking = names;
    const current = get('Current');
    current.hidden = !names.length;
    current.textContent = names.length ? '지금 조회 중인 이름 ' + names.join(', ') : '';
    renderResults();
  }

  async function loadArchive(pageNumber = get('Archive').open ? archivePage : 0, opener) {
    archiveRequest?.abort();
    const request = new AbortController();
    archiveRequest = request;
    const status = get('ArchiveStatus');
    const listStatus = get('ArchiveListStatus');
    const refresh = get('ArchiveRefresh');
    refresh.setAttribute('aria-busy', 'true');
    status.textContent = '공용 진행도를 불러오는 중…';
    if (pageNumber) listStatus.textContent = '공용 후보를 불러오는 중…';
    try {
      const response = await fetch('/api/nickname-check' + (pageNumber ? '?page=' + pageNumber : ''), {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]), cache: 'no-store'
      });
      if (!response.ok) throw new Error('Nickname archive unavailable');
      const result = await response.json();
      request.signal.throwIfAborted();
      get('ArchiveChecked').textContent = number.format(result.checked);
      const progress = get('ArchiveProgress');
      progress.hidden = false;
      progress.max = result.total;
      progress.value = result.checked;
      status.textContent = result.importing ? '이전에 저장된 기록을 집계 중입니다. 새로고침하면 반영된 수를 볼 수 있어요.' : '';
      if (!pageNumber) return;
      archivePage = result.page;
      const rows = result.names.map(entry => {
        const item = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = entry.name;
        const when = document.createElement('time');
        when.dateTime = new Date(entry.checkedAt).toISOString();
        when.textContent = date.format(entry.checkedAt);
        item.append(name, when);
        return item;
      });
      get('ArchiveNames').replaceChildren(...rows);
      listStatus.textContent = rows.length
        ? `후보 ${number.format(result.missing)}개. ${number.format(archivePage)} / ${number.format(result.pages)} 페이지. 확인 시각은 한국 시간입니다.`
        : '공용 목록에 아직 후보가 없습니다.';
      get('ArchivePages').hidden = result.pages < 2;
      get('ArchivePrev').disabled = archivePage <= 1;
      get('ArchiveNext').disabled = archivePage >= result.pages;
      if (opener?.disabled) listStatus.focus({ preventScroll: true });
    } catch (error) {
      if (request.signal.aborted) return;
      status.textContent = '공용 기록을 불러오지 못했습니다. 새로고침을 눌러 다시 시도하세요.';
      if (pageNumber) listStatus.textContent = '공용 후보 조회에 실패했습니다.';
    } finally {
      if (archiveRequest === request) refresh.removeAttribute('aria-busy');
    }
  }

  function pendingRandom() {
    return batch?.random && Date.now() - batch.startedAt < retentionMs && batch.results.includes(null);
  }

  function readRandomQuery() {
    const excluded = [...core.parseNames(get('Names').value).names, ...(batch?.names || [])];
    const names = pendingRandom() ? batch.names : core.randomNames(core.pageSize, excluded);
    return { names, range: null, random: true };
  }

  async function lookupShared(names, signal, save) {
    let pending = names;
    let lastResponse = Date.now();
    while (pending.length) {
      signal.throwIfAborted();
      const candidates = pending.slice(0, core.batchSize);
      showChecking(candidates);
      const response = await fetch('/api/nickname-check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: candidates }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)])
      });
      const data = await response.json();
      signal.throwIfAborted();
      if (response.ok && Array.isArray(data.results)) {
        const resolved = data.results.filter(entry => candidates.includes(entry.name) &&
          (entry.state === 'found' || entry.state === 'missing'));
        if (resolved.length) {
          const completed = new Set(resolved.map(entry => entry.name));
          pending = pending.filter(name => !completed.has(name));
          lastResponse = Date.now();
          save(resolved);
        }
      }
      if (data.issue || !response.ok || !Array.isArray(data.results)) {
        throw Object.assign(new Error('Shared nickname lookup failed'), { code: data.issue });
      }
      if (pending.length && Date.now() - lastResponse > 35000) {
        throw Object.assign(new Error('Shared nickname lookup is busy'), { code: 'sharedBusy' });
      }
      if (pending.length && (data.waitMs > 0 || !data.results.length)) {
        await pause(Math.min(core.intervalMs, data.waitMs || 500));
      }
    }
  }

  async function search(button, read) {
    if (controller) return;
    status('');
    get('KeyLink').hidden = true;
    const query = read();
    if (!query) return;
    const key = NexonKey.get();
    const resume = batch && Date.now() - batch.startedAt < retentionMs && batch.results.includes(null) &&
      Boolean(batch.random) === Boolean(query.random) &&
      JSON.stringify(batch.range) === JSON.stringify(query.range) &&
      query.names.length === batch.names.length && query.names.every((name, index) => name === batch.names[index]);
    const previous = batch?.updatedAt && !resume ? batch : null;
    const previousFilter = get('ResultFilter').value;
    if (!resume) {
      batch = { ...query, startedAt: Date.now(), updatedAt: null, results: query.names.map(() => null), storage: query.names.map(() => null) };
      get('ResultFilter').value = 'all';
    }
    if (!previous) saveBatch();
    const moveFocus = document.activeElement === button;
    controller = new AbortController();
    const { signal } = controller;
    const indexes = new Map(batch.names.map((name, index) => [name, index]));
    const remaining = () => batch.names.filter((_, index) => !batch.results[index]);
    const save = results => {
      batch.storage ||= batch.names.map(() => null);
      for (const { name, state, cached, saved: serverSaved } of results) {
        const index = indexes.get(name);
        batch.results[index] = state;
        batch.storage[index] = cached ? 'reused' : serverSaved === true ? 'saved' : serverSaved === false ? 'failed' : 'personal';
      }
      batch.updatedAt = Date.now();
      batch.restored = false;
      saveBatch();
      renderResults();
    };
    renderControls();
    renderResults();
    if (moveFocus) get('Stop').focus();
    status(resume ? '남은 닉네임을 조회 중…' : query.random ? `랜덤 닉네임 ${query.names.length}개를 조회 중…` : '닉네임 조회 중…');
    try {
      try {
        await lookupShared(remaining(), signal, save);
      } catch (error) {
        if (error.code !== 'sharedUnavailable' || !key) throw error;
        if (cooldown > Date.now()) throw Object.assign(new Error('Personal API cooldown'), { rateLimited: true, retryAfterMs: cooldown - Date.now() });
        status('이 브라우저에 등록한 키로 조회 중…');
        const api = new NexonApi((...args) => fetch(...args), () => key);
        const request = api.get.bind(api);
        const names = remaining();
        for (let i = 0; i < names.length; i++) {
          if (i) await pause(250);
          signal.throwIfAborted();
          showChecking([names[i]]);
          const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
          const state = await core.lookup(request, names[i], requestSignal);
          signal.throwIfAborted();
          save([{ name: names[i], state }]);
        }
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
      } else if (error.code === 'rateLimited' || error.code === 'dailyLimit' || error.code === 'sharedBusy') {
        status(`공용 조회 대기. 잠시 뒤 다시 시도하세요. ${retry}`, 'warning');
      } else if (error.code === 'sharedUnavailable') {
        get('KeyLink').hidden = false;
        status('공용 조회에 연결할 수 없습니다. 다시 시도하거나 API 키 설정에서 개인 키를 등록하세요.', 'warning');
      } else if (['OPENAPI00002', 'OPENAPI00005', 'OPENAPI00006'].includes(error.code)) {
        status('조회 실패. API 키 설정에서 한국 메이플스토리용 키를 확인한 뒤 다시 조회하세요.', 'error');
      } else {
        status(`조회 실패. 넥슨 API 연결이나 응답을 확인할 수 없습니다. ${retry}`, 'error');
      }
    } finally {
      const returnFocus = document.activeElement === get('Stop');
      controller = null;
      showChecking([]);
      renderControls();
      if (returnFocus) button.focus({ preventScroll: true });
      void loadArchive();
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
  get('Archive').addEventListener('toggle', () => { if (get('Archive').open) void loadArchive(); });
  get('ArchiveRefresh').addEventListener('click', () => void loadArchive());
  get('ArchivePrev').addEventListener('click', event => void loadArchive(archivePage - 1, event.currentTarget));
  get('ArchiveNext').addEventListener('click', event => void loadArchive(archivePage + 1, event.currentTarget));
  get('Copy').addEventListener('click', async () => {
    const names = batch.names.filter((_, index) => batch.results[index] === 'missing');
    try {
      await navigator.clipboard.writeText(names.join('\n'));
      SiteUX.toast(get('Toast'), `API에서 못 찾은 이름 ${names.length}개를 복사했습니다.`);
    } catch {
      SiteUX.toast(get('Toast'), '브라우저의 클립보드 권한을 확인한 뒤 다시 복사하세요.', 'warning');
    }
  });
  if (batch) batch.restored = true;
  renderRange();
  renderControls();
  renderResults();
  get('ArchiveTotal').textContent = '/ ' + number.format(core.totalNames) + '개 조회됨';
  void loadArchive();
})();
