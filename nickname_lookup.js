(function () {
  'use strict';

  const core = window.NicknameLookup;
  const storageKey = 'maple-nickname-lookup-v1';
  const retentionMs = 30 * 86400000;
  const number = new Intl.NumberFormat('ko-KR');
  const states = { found: '사용 중', missing: '닉네임 없음', recorded: '조회 기록 있음', pending: '미확인' };
  const resolvedStates = ['found', 'missing', 'recorded'];
  const sharedMessages = {
    dailyLimit: '공용 조회의 24시간 한도에 도달했습니다.',
    rateLimited: '넥슨이 조회를 잠시 제한했습니다. 잠시 뒤 다시 시도하세요.',
    sharedBusy: '다른 조회가 진행 중입니다. 잠시 뒤 다시 시도하세요.',
    sharedUnavailable: '공용 조회를 불러오지 못했습니다. 잠시 뒤 다시 시도하세요.',
    exhausted: '모든 조합을 조회했습니다.'
  };
  const get = id => document.getElementById('nickname' + id);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let searchMode = 'manual';
  let range;
  let controller;
  let checking = [];
  let drawing = false;
  let visibleCount = Infinity;
  let revealTimer;
  let progressFrame;
  let firstProgress = true;
  let cooldown = 0;
  let saved = true;
  let archivePage = 1;
  let archiveRequest;
  let archiveSearchRequest;
  let archiveSearchTimer;
  let archiveTerm = '';
  let archiveCursor = '';
  let batch = JsonStorage.local.read(storageKey);

  if (!batch || !Number.isFinite(batch.startedAt) || Date.now() - batch.startedAt >= retentionMs ||
    !Array.isArray(batch.names) || !batch.names.length || batch.names.length > core.pageSize ||
    !batch.names.every(name => typeof name === 'string' && core.nickname.test(name)) ||
    !Array.isArray(batch.results) || batch.results.length !== batch.names.length ||
    !batch.results.every(value => value === null || resolvedStates.includes(value))) {
    batch = null;
    JsonStorage.local.remove(storageKey);
  }

  if (batch) {
    cooldown = Number(batch.cooldown) || 0;
    if (batch.range) {
      searchMode = 'range';
      get('First').value = batch.range.first;
      get('Last').value = batch.range.last;
      get('NoFinal').checked = batch.range.noFinal;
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

  function renderPagination(pager, current, pages) {
    pager.hidden = !pages;
    if (!pages) return;
    const focused = document.activeElement;
    const summary = pager.querySelector('[data-page-summary]');
    pager.dataset.current = current;
    summary.textContent = `${number.format(current)} / ${number.format(pages)} 페이지`;
    pager.querySelector('[data-page-controls]').hidden = pages === 1;
    const previous = pager.querySelector('[data-page-edge="prev"]');
    const next = pager.querySelector('[data-page-edge="next"]');
    previous.disabled = current === 1;
    next.disabled = current === pages;
    previous.dataset.page = current - 1;
    next.dataset.page = current + 1;

    const start = Math.max(1, Math.min(current - 1, pages - 2));
    const visible = pages <= 5
      ? Array.from({ length: pages }, (_, index) => index + 1)
      : [...new Set([1, start, start + 1, start + 2, pages])];
    const numbers = pager.querySelector('[data-page-numbers]');
    const restoreFocus = numbers.contains(focused) || (pager.contains(focused) && focused.disabled);
    const children = [];
    let lastPage = 0;
    for (const value of visible) {
      if (lastPage && value > lastPage + 1) {
        const gap = document.createElement('span');
        gap.textContent = '…';
        gap.setAttribute('aria-hidden', 'true');
        children.push(gap);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ux-button';
      button.dataset.page = value;
      button.setAttribute('aria-label', number.format(value) + ' 페이지');
      button.textContent = number.format(value);
      if (value === current) button.setAttribute('aria-current', 'page');
      children.push(button);
      lastPage = value;
    }
    numbers.replaceChildren(...children);
    if (restoreFocus) {
      const target = pages > 1 ? numbers.querySelector('[aria-current="page"]') : summary;
      if (pages === 1) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  }

  function pageNavigation(pager, onChange) {
    pager.addEventListener('click', event => {
      const button = event.target.closest('button[data-page]');
      if (!button || button.dataset.page === pager.dataset.current) return;
      void onChange(Number(button.dataset.page));
    });
  }

  function renderRange() {
    const first = core.normalize(get('First').value);
    const last = core.normalize(get('Last').value);
    const noFinal = get('NoFinal').checked;
    const invalidFirst = first && !core.syllable.test(first);
    const invalidLast = last && !core.syllable.test(last);
    clearError(get('First'), 'RangeError');
    clearError(get('Last'), 'RangeError');
    if (invalidFirst) inputError(get('First'), 'RangeError', '첫 글자에 한글 음절 하나를 입력하세요.');
    if (invalidLast) inputError(get('Last'), 'RangeError', invalidFirst
      ? '첫 글자와 끝 글자에 한글 음절을 각각 하나씩 입력하세요.' : '끝 글자에 한글 음절 하나를 입력하세요.');
    get('NoFinalHint').hidden = !noFinal;
    range = (first || last) && !invalidFirst && !invalidLast
      ? { settings: { first, last, noFinal }, ...core.combinations(first, last, noFinal) }
      : null;
  }

  function matchesRange() {
    return range && batch?.range &&
      Object.entries(range.settings).every(([key, value]) => batch.range[key] === value);
  }

  function nextRangeAction() {
    if (!matchesRange() || Date.now() - batch.startedAt >= retentionMs) {
      return { page: 1, label: '조건으로 조회' };
    }
    const { page } = batch.range;
    if (batch.results.includes(null)) return { page, label: '남은 후보 조회' };
    if (page < range.pages) {
      const count = Math.min(core.pageSize, range.total - page * core.pageSize);
      return { page: page + 1, label: `다음 ${count}개 조회` };
    }
    return { page: 1, label: '다시 조회' };
  }

  function renderControls() {
    const manual = searchMode === 'manual';
    const busy = Boolean(controller || drawing);
    const randomActive = drawing || (controller && batch?.random);
    get('Options').disabled = busy;
    get('Options').querySelectorAll('[data-mode]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === searchMode));
    });
    get('Manual').hidden = !manual;
    get('Range').hidden = manual;
    get('ResultCard').hidden = !manual && !matchesRange();
    get('Submit').disabled = busy || (!manual && !range);
    get('Submit').textContent = controller && !randomActive ? '조회 중…' : manual ? '입력한 닉네임 조회' : nextRangeAction().label;
    get('Submit').className = manual ? 'ux-button' : 'primary';
    get('Random').hidden = !manual;
    get('Random').disabled = busy;
    get('Random').textContent = drawing ? '새 닉네임 고르는 중…' : randomActive ? '랜덤 조회 중…' : pendingRandom() ? '남은 랜덤 후보 조회' : '랜덤 100개 만들고 조회';
    get('Stop').hidden = !controller;
  }

  function renderResults() {
    get('ResultEmpty').hidden = Boolean(batch);
    get('Result').hidden = !batch;
    if (!batch) return;
    const { names, results } = batch;
    const single = names.length === 1;
    const missing = results.filter(value => value === 'missing').length;
    const found = results.filter(value => value === 'found').length;
    const recorded = results.filter(value => value === 'recorded').length;
    const checked = missing + found + recorded;
    get('Result').classList.toggle('is-single', single);
    get('Counts').hidden = single;
    get('FilterField').hidden = single;
    get('MissingCount').textContent = missing;
    get('FoundCount').textContent = found;
    get('Recorded').hidden = recorded === 0;
    get('RecordedCount').textContent = recorded;
    get('PendingCount').textContent = names.length - checked;
    get('ResultScope').hidden = single;
    get('ResultScope').textContent = `${checked} / ${names.length}개 조회`;
    const storage = batch.storage || [];
    const failed = storage.filter(value => value === 'failed').length;
    const summary = get('ServerSummary');
    summary.hidden = !failed;
    summary.textContent = failed ? `공용 기록에 반영되지 않은 결과 ${failed}개` : '';
    get('Progress').max = names.length;
    get('Progress').value = checked;
    get('Progress').hidden = checked === names.length;
    get('Notice').hidden = missing === 0;

    const filter = single ? 'all' : get('ResultFilter').value;
    const rows = names.slice(0, visibleCount).flatMap((name, index) => {
      const state = results[index] || 'pending';
      if (filter !== 'all' && state !== filter) return [];
      const label = state === 'pending' && controller ? checking.includes(name) ? '조회 중' : '대기' : states[state];
      return [nicknameCard(name, state, label)];
    });
    if (!single && visibleCount >= names.length) rows.sort((left, right) => (left.dataset.state !== 'missing') - (right.dataset.state !== 'missing'));
    replaceNicknameCards(get('Rows'), rows);
    get('RowsEmpty').hidden = rows.length > 0;
    get('RowsEmpty').textContent = visibleCount === 0 ? '닉네임을 펼치는 중…' : '해당하는 닉네임이 없습니다.';
  }

  function readQuery() {
    if (searchMode === 'manual') {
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
      (get('Range').querySelector('[aria-invalid="true"]') || get('First')).focus();
      return null;
    }
    const { page } = nextRangeAction();
    return { names: range.page(page), range: { ...range.settings, page } };
  }

  function saveBatch() {
    batch.cooldown = cooldown;
    saved = JsonStorage.local.write(storageKey, batch);
  }

  function retryMessage() {
    return cooldown > Date.now()
      ? `호출 제한. 약 ${Math.ceil((cooldown - Date.now()) / 60000)}분 뒤 다시 조회하세요.`
      : '호출 제한. 잠시 뒤 다시 조회하세요. 일일 한도에 도달했다면 다음 날 다시 시도하세요.';
  }

  function showChecking(names) {
    checking = names;
    renderResults();
  }

  function revealNames() {
    visibleCount = 0;
    const reveal = () => {
      visibleCount++;
      renderResults();
      if (visibleCount < batch.names.length) revealTimer = setTimeout(reveal, 26);
    };
    revealTimer = setTimeout(reveal, 26);
  }

  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function showArchiveProgress(result) {
    cancelAnimationFrame(progressFrame);
    const label = get('ArchiveChecked');
    const progress = get('ArchiveProgress');
    label.textContent = number.format(result.checked);
    progress.hidden = false;
    progress.max = result.total;
    if (!firstProgress || reduceMotion() || !result.checked) {
      progress.value = result.checked;
    } else {
      const start = performance.now();
      const animate = time => {
        const phase = Math.min(1, (time - start) / 850);
        const value = Math.round(result.checked * (1 - (1 - phase) ** 3));
        label.textContent = number.format(value);
        progress.value = value;
        if (phase < 1) progressFrame = requestAnimationFrame(animate);
      };
      label.textContent = '0';
      progress.value = 0;
      progressFrame = requestAnimationFrame(animate);
    }
    firstProgress = false;
  }

  function nicknameCard(name, state, label) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const title = document.createElement('strong');
    button.type = 'button';
    button.className = 'ux-button nickname-copy-card';
    button.dataset.copyName = name;
    button.title = name + ' 복사';
    button.setAttribute('aria-label', label ? `${button.title}, ${label}` : button.title);
    title.textContent = name;
    button.append(title);
    if (state) {
      item.dataset.state = state;
      const badge = document.createElement('span');
      badge.className = 'nickname-state';
      badge.textContent = label;
      button.append(badge);
    }
    item.append(button);
    return item;
  }

  function replaceNicknameCards(list, cards) {
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.copyName : null;
    list.replaceChildren(...cards);
    if (focused) cards.find(card => card.firstElementChild.dataset.copyName === focused)?.firstElementChild.focus({ preventScroll: true });
  }

  async function loadArchive(pageNumber = get('ArchivePanel').hidden || archiveTerm ? 0 : archivePage) {
    archiveRequest?.abort();
    const request = new AbortController();
    archiveRequest = request;
    const status = get('ArchiveStatus');
    const listStatus = get('ArchiveListStatus');
    if (pageNumber) listStatus.textContent = '빈 닉네임 목록을 불러오는 중…';
    try {
      const response = await fetch('/api/nickname-check' + (pageNumber ? '?page=' + pageNumber : ''), {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]), cache: 'no-store'
      });
      if (!response.ok) throw new Error('Nickname archive unavailable');
      const result = await response.json();
      request.signal.throwIfAborted();
      showArchiveProgress(result);
      status.textContent = result.importing ? '이전 조회 기록을 집계 중입니다.' : '';
      if (!pageNumber || archiveTerm) return;
      archivePage = result.page;
      const rows = result.names.map(({ name }) => nicknameCard(name));
      replaceNicknameCards(get('ArchiveNames'), rows);
      listStatus.textContent = rows.length
        ? `후보 ${number.format(result.missing)}개`
        : '아직 빈 닉네임 후보가 없습니다.';
      renderPagination(get('ArchivePages'), archivePage, rows.length ? result.pages : 0);
    } catch (error) {
      if (request.signal.aborted) return;
      status.textContent = '전체 진행도를 불러오지 못했습니다.';
      if (pageNumber && !archiveTerm) listStatus.textContent = '빈 닉네임 목록을 불러오지 못했습니다.';
    }
  }

  async function findArchive(term, cursor = '') {
    archiveSearchRequest?.abort();
    const request = new AbortController();
    archiveSearchRequest = request;
    const list = get('ArchiveNames');
    const listStatus = get('ArchiveListStatus');
    const more = get('ArchiveMore');
    more.textContent = '더 찾기';
    listStatus.textContent = '빈 닉네임을 검색하는 중…';
    more.disabled = true;
    try {
      const query = new URLSearchParams({ search: term });
      if (cursor) query.set('after', cursor);
      const response = await fetch('/api/nickname-check?' + query, {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]), cache: 'no-store'
      });
      if (!response.ok) throw new Error('Nickname archive search unavailable');
      const data = await response.json();
      request.signal.throwIfAborted();
      list.append(...data.names.map(({ name }) => nicknameCard(name)));
      archiveCursor = data.cursor;
      const count = list.childElementCount;
      listStatus.textContent = count ? `검색 결과 ${number.format(count)}개`
        : archiveCursor ? '아직 일치하는 후보가 없어요.' : '일치하는 후보가 없어요.';
      if (!archiveCursor && document.activeElement === more) listStatus.focus({ preventScroll: true });
      more.hidden = !archiveCursor;
    } catch {
      if (request.signal.aborted) return;
      listStatus.textContent = '검색 결과를 불러오지 못했습니다.';
      more.textContent = '다시 시도';
      more.hidden = false;
    } finally {
      if (!request.signal.aborted) more.disabled = false;
    }
  }

  function updateArchiveSearch(event) {
    const field = get('ArchiveTerm');
    const term = core.normalize(field.value);
    const changed = term !== archiveTerm;
    const listStatus = get('ArchiveListStatus');
    clearError(field, 'ArchiveError');
    if (changed) {
      clearTimeout(archiveSearchTimer);
      archiveSearchRequest?.abort();
      archiveTerm = term;
      archiveCursor = '';
      get('ArchiveClear').hidden = !term;
      get('ArchiveMore').hidden = true;
      get('ArchivePages').hidden = true;
      get('ArchiveNames').replaceChildren();
      listStatus.textContent = '';
    }
    if (!term) {
      if (changed) void loadArchive(1);
    } else if (!core.candidateMatcher(term)) {
      if (!event?.isComposing) inputError(field, 'ArchiveError', '한글이나 초성을 한두 글자 입력하세요.');
    } else if (changed) {
      listStatus.textContent = '빈 닉네임을 검색하는 중…';
      archiveSearchTimer = setTimeout(() => void findArchive(term), 150);
    }
  }

  function pendingRandom() {
    return batch?.token && batch.expiresAt > Date.now() && batch.results.includes(null);
  }

  async function drawRandom() {
    if (controller || drawing) return;
    const button = get('Random');
    if (pendingRandom()) {
      void search(button, () => ({ names: batch.names, token: batch.token, range: null, random: true }));
      return;
    }
    const restoreFocus = document.activeElement === button;
    drawing = true;
    status('');
    get('KeyLink').hidden = true;
    renderControls();
    let query;
    try {
      const entered = core.parseNames(get('Names').value).names.filter(name => core.nickname.test(name)).slice(0, core.pageSize);
      const excluded = [...new Set([...entered, ...(batch?.names || [])])];
      const response = await postShared({ action: 'random', excluded }, AbortSignal.timeout(25000));
      if (response.issue) status(sharedMessages[response.issue] || sharedMessages.sharedUnavailable, 'warning');
      else if (response.names.length) query = { names: response.names, token: response.token, expiresAt: response.expiresAt, range: null, random: true };
    } catch {
      status(sharedMessages.sharedUnavailable, 'error');
    } finally {
      drawing = false;
      renderControls();
      if (restoreFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
    }
    if (query) void search(button, () => query);
  }

  async function postShared(body, signal) {
    const response = await fetch('/api/nickname-check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal
    });
    const data = await response.json();
    signal.throwIfAborted();
    if (!response.ok && !data.issue) throw new Error('Shared nickname lookup failed');
    return data;
  }

  async function lookupShared(names, token, signal, save) {
    let pending = names;
    let lastResponse = Date.now();
    while (pending.length) {
      signal.throwIfAborted();
      const candidates = pending.slice(0, core.batchSize);
      showChecking(candidates);
      const data = await postShared({ names: candidates, token }, AbortSignal.any([signal, AbortSignal.timeout(25000)]));
      if (Array.isArray(data.results)) {
        const resolved = data.results.filter(entry => candidates.includes(entry.name) && resolvedStates.includes(entry.state));
        if (resolved.length) {
          const completed = new Set(resolved.map(entry => entry.name));
          pending = pending.filter(name => !completed.has(name));
          lastResponse = Date.now();
          save(resolved);
        }
      }
      if (data.issue || !Array.isArray(data.results)) {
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
    if (controller || drawing) return;
    status('');
    get('KeyLink').hidden = true;
    const query = read();
    if (!query) return;
    const key = NexonKey.get();
    const resume = batch && Date.now() - batch.startedAt < retentionMs && batch.results.includes(null) &&
      Boolean(batch.random) === Boolean(query.random) &&
      JSON.stringify(batch.range) === JSON.stringify(query.range) &&
      query.names.length === batch.names.length && query.names.every((name, index) => name === batch.names[index]);
    const previous = batch?.updatedAt && !resume && !query.random ? batch : null;
    const previousFilter = get('ResultFilter').value;
    clearTimeout(revealTimer);
    visibleCount = Infinity;
    if (!resume) {
      batch = { ...query, startedAt: Date.now(), updatedAt: null, results: query.names.map(() => null), storage: query.names.map(() => null) };
      get('ResultFilter').value = 'all';
      if (query.random && !reduceMotion()) revealNames();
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
      saveBatch();
      renderResults();
    };
    renderControls();
    renderResults();
    if (moveFocus) get('Stop').focus();
    status(resume ? '남은 닉네임을 조회 중…' : query.random ? `랜덤 닉네임 ${query.names.length}개를 조회 중…` : '닉네임 조회 중…');
    try {
      try {
        await lookupShared(remaining(), batch.token || '', signal, save);
      } catch (error) {
        if (error.code !== 'sharedUnavailable' || !key || query.random) throw error;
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
      status(saved ? '조회 완료.' : '조회 완료. 브라우저에 기록을 저장하지 못했습니다.', saved ? 'success' : 'warning');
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
      } else if (sharedMessages[error.code] && error.code !== 'sharedUnavailable') {
        status(sharedMessages[error.code], 'warning');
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
  get('Options').addEventListener('click', event => {
    const button = event.target.closest('button[data-mode]');
    if (button && button.dataset.mode !== searchMode) {
      searchMode = button.dataset.mode;
      status('');
      renderControls();
    }
  });
  get('Names').addEventListener('input', () => clearError(get('Names'), 'NamesError'));
  get('Random').addEventListener('click', drawRandom);
  function updateRange(event) {
    if (event.isComposing) return;
    status('');
    get('KeyLink').hidden = true;
    renderRange();
    renderControls();
  }
  for (const id of ['First', 'Last', 'NoFinal']) {
    get(id).addEventListener('input', updateRange);
  }
  get('First').addEventListener('compositionend', updateRange);
  get('Last').addEventListener('compositionend', updateRange);
  get('ResultFilter').addEventListener('change', renderResults);
  const tabs = [get('SearchTab'), get('ArchiveTab')];
  function chooseTab(index) {
    tabs.forEach((tab, position) => {
      const selected = index === position;
      tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute('aria-selected', String(selected));
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    });
    if (index === 1) void loadArchive();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => chooseTab(index));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
      chooseTab(next);
      tabs[next].focus();
    });
  });
  pageNavigation(get('ArchivePages'), loadArchive);
  get('ArchiveTerm').addEventListener('input', updateArchiveSearch);
  get('ArchiveTerm').addEventListener('compositionend', updateArchiveSearch);
  get('ArchiveClear').addEventListener('click', () => {
    const field = get('ArchiveTerm');
    field.value = '';
    field.focus();
    updateArchiveSearch();
  });
  get('ArchiveMore').addEventListener('click', () => {
    void findArchive(archiveTerm, archiveCursor);
  });
  for (const list of [get('Rows'), get('ArchiveNames')]) {
    list.addEventListener('click', async event => {
      const button = event.target.closest('button[data-copy-name]');
      if (!button) return;
      const name = button.dataset.copyName;
      try {
        await navigator.clipboard.writeText(name);
        SiteUX.toast(get('Toast'), `‘${name}’ 닉네임을 복사했습니다.`);
      } catch {
        SiteUX.toast(get('Toast'), '브라우저의 클립보드 권한을 확인한 뒤 다시 복사하세요.', 'warning');
      }
    });
  }
  renderRange();
  renderControls();
  renderResults();
  get('ArchiveTotal').textContent = '/ ' + number.format(core.totalNames) + '개 조회됨';
  void loadArchive();
})();
