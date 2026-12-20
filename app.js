/* app.js — virtual scroller, filtering, search, sticky auto-scroll */
(() => {
  // ── CONSTANTS ──────────────────────────────────────────────
  const ROW_HEIGHT   = 24;          // must match CSS --row-height
  const OVERSCAN     = 5;           // extra rows above/below viewport
  const MAX_DOM_ROWS = 60;          // hard contract: document.querySelectorAll('.log-row').length <= 60
  const STREAM_RATE  = 25;          // logs/sec
  const UNLOCK_THRESHOLD = 60;      // (not used here, kept for symmetry)

  // ── DOM REFS ───────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const viewport    = $('viewport'),
        spacer      = $('spacer'),
        slice       = $('slice'),
        statTotal   = $('statTotal'),
        statFiltered= $('statFiltered'),
        statDom     = $('statDom'),
        statFps     = $('statFps'),
        btnPause    = $('btnPause'),
        btnClear    = $('btnClear'),
        btnJump     = $('btnJumpLatest'),
        searchInput = $('searchInput'),
        searchForm  = $('searchForm'),
        matchCount  = $('matchCount'),
        btnPrev     = $('btnPrev'),
        btnNext     = $('btnNext'),
        levelBtns   = document.querySelectorAll('.level-btn');

  // ── STATE ──────────────────────────────────────────────────
  let allLogs       = [];           // master array (50k + stream)
  let viewLogs      = [];           // filtered + searched view
  let levelFilter   = 'ALL';
  let searchQuery   = '';
  let searchRegex   = null;
  let matchIndices  = [];           // indices into viewLogs
  let currentMatch  = -1;           // index into matchIndices
  let autoScroll    = true;         // pinned to bottom?
  let userScrolling = false;        // true while user is scrolling (debounced)
  let streamHandle  = null;
  let paused        = false;

  // row pool: fixed array of ≤ 60 DOM nodes, reused forever
  const rowPool = [];
  let poolInitialized = false;

  // rAF batching
  let rafPending = false;
  let lastRenderScrollTop = -1;
  let lastRenderViewLen = -1;

  // FPS meter
  let fpsLast = performance.now(), fpsFrames = 0;

  // ── 1. BOOTSTRAP ───────────────────────────────────────────
  function init() {
    allLogs = LogGenerator.createInitialLogs(50000);
    rebuildView();
    initPool();
    bindEvents();
    render();                     // first paint
    startStreaming();
    requestAnimationFrame(fpsLoop);
    updateStats();
  }

  // ── 2. ROW POOL (≤ 60 nodes) ───────────────────────────────
  /**
   * Pre-create MAX_DOM_ROWS row elements ONCE.
   * They are hidden with display:none until needed; we never create/remove
   * rows after this — only update textContent & toggle visibility.
   * This guarantees querySelectorAll('.log-row').length <= 60 forever.
   */
  function initPool() {
    slice.innerHTML = '';
    for (let i = 0; i < MAX_DOM_ROWS; i++) {
      const row = document.createElement('div');
      row.className = 'log-row';
      row.style.display = 'none';
      row.innerHTML = '<span class="ts"></span><span class="lvl"></span><span class="msg"></span>';
      slice.appendChild(row);
      rowPool.push(row);
    }
    poolInitialized = true;
  }

  // ── 3. VIEW PIPELINE (filter + search) ─────────────────────
  function rebuildView() {
    // 3a. level filter
    let v = levelFilter === 'ALL'
      ? allLogs
      : allLogs.filter(l => l.level === levelFilter);

    // 3b. keyword / regex search
    if (searchQuery) {
      v = v.filter(l => matchesSearch(l));
    }

    viewLogs = v;

    // 3c. recompute match indices (for Next/Prev)
    if (searchQuery) {
      matchIndices = [];
      for (let i = 0; i < viewLogs.length; i++) {
        if (matchesSearch(viewLogs[i])) matchIndices.push(i);
      }
      currentMatch = matchIndices.length ? 0 : -1;
    } else {
      matchIndices = [];
      currentMatch = -1;
    }

    // 3d. resize spacer to total view length
    spacer.style.height = (viewLogs.length * ROW_HEIGHT) + 'px';

    // 3e. if auto-scroll pinned, keep bottom
    if (autoScroll) {
      viewport.scrollTop = spacer.scrollHeight;
    }
    scheduleRender();
    updateStats();
    updateMatchUI();
  }

  function matchesSearch(log) {
    if (!searchQuery) return false;
    const hay = log.msg;
    if (searchRegex) {
      try { return searchRegex.test(hay); } catch { return false; }
    }
    return hay.toLowerCase().includes(searchQuery.toLowerCase());
  }

  // ── 4. VIRTUAL SCROLL MATH ─────────────────────────────────
  /**
   * Given scrollTop, viewportHeight, rowHeight, totalCount →
   * { start, end, offsetY }
   * This is the provided pattern, with overscan.
   */
  function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan = OVERSCAN) {
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
    const end = Math.min(totalCount, start + visibleCount);
    return { start, end, offsetY: start * rowHeight };
  }

  // ── 5. RENDER (reuses pool, never exceeds 60 nodes) ────────
  function render() {
    rafPending = false;
    const vh = viewport.clientHeight;
    const st = viewport.scrollTop;

    // Fast-path: nothing changed & not forced
    if (st === lastRenderScrollTop && viewLogs.length === lastRenderViewLen) {
      // still update stats occasionally? cheap enough — skip
      // return;   // (we keep rendering anyway to be safe; cheap)
    }

    const { start, end, offsetY } = getVisibleRange(st, vh, ROW_HEIGHT, viewLogs.length);

    // move the slice to the correct vertical offset
    slice.style.transform = `translateY(${offsetY}px)`;

    // fill the pool
    const visibleCount = end - start;
    const poolLen = rowPool.length;           // === 60
    const active = Math.min(visibleCount, poolLen);

    for (let i = 0; i < active; i++) {
      const row = rowPool[i];
      const log = viewLogs[start + i];
      row.style.display = '';
      row.dataset.id = log.id;
      row.dataset.level = log.level;

      // update children via textContent (XSS-safe, no innerHTML on user data)
      const [tsEl, lvlEl, msgEl] = row.children;
      tsEl.textContent  = formatTs(log.ts);
      lvlEl.textContent = log.level;
      msgEl.textContent = log.msg;

      // search highlight
      const isMatch = searchQuery && matchesSearch(log);
      row.classList.toggle('match', !!isMatch);
      row.classList.toggle('current-match',
        currentMatch >= 0 && matchIndices[currentMatch] === start + i);

      // highlight the keyword inside msg (safe, using textContent splitting)
      if (isMatch && searchQuery && !searchRegex) {
        highlightText(msgEl, log.msg, searchQuery);
      } else if (isMatch && searchRegex) {
        highlightRegex(msgEl, log.msg, searchRegex);
      }
    }

    // hide unused pool rows
    for (let i = active; i < poolLen; i++) {
      rowPool[i].style.display = 'none';
    }

    lastRenderScrollTop = st;
    lastRenderViewLen = viewLogs.length;

    // update DOM stat (pool size, not visible count)
    statDom.textContent = poolLen;   // always <= 60

    // if auto-scroll is on, keep pinned to bottom after layout
    if (autoScroll && !userScrolling) {
      const maxScroll = Math.max(0, spacer.scrollHeight - viewport.clientHeight);
      if (viewport.scrollTop < maxScroll) viewport.scrollTop = maxScroll;
    }
  }

  function scheduleRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(render);
  }

  // ── 6. STREAMING ───────────────────────────────────────────
  function startStreaming() {
    streamHandle = LogGenerator.startStream((batch) => {
      if (paused) return;
      // append batch to master
      for (const log of batch) allLogs.push(log);

      // If level filter or search active, only append matching logs to view
      // (cheap: test each new log once)
      const oldLen = viewLogs.length;
      for (const log of batch) {
        const levelOk = levelFilter === 'ALL' || log.level === levelFilter;
        const searchOk = !searchQuery || matchesSearch(log);
        if (levelOk && searchOk) viewLogs.push(log);
      }

      // resize spacer
      spacer.style.height = (viewLogs.length * ROW_HEIGHT) + 'px';

      // update match indices for newly arrived matches
      if (searchQuery) {
        for (let i = oldLen; i < viewLogs.length; i++) {
          if (matchesSearch(viewLogs[i])) matchIndices.push(i);
        }
      }

      // if auto-scroll pinned, jump to bottom
      if (autoScroll && !userScrolling) {
        viewport.scrollTop = spacer.scrollHeight;
      }

      scheduleRender();
      updateStats();
    }, { ratePerSec: STREAM_RATE });
  }

  // ── 7. STICKY AUTO-SCROLL ──────────────────────────────────
  /**
   * How we distinguish user-scroll from our own auto-scroll:
   * - We set `autoScroll = true` when the user is at/near the bottom.
   * - On `scroll` event, we compute distanceFromBottom.
   *   If > 4px → user scrolled up → autoScroll = false, show Jump pill.
   *   If <= 4px → user scrolled back to bottom → autoScroll = true, hide pill.
   * - Our own programmatic scrollTop assignment in render()/stream() does NOT
   *   fire `scroll` (or fires with scrollTop === maxScroll), so it never trips
   *   the "user scrolled up" branch.
   * - We also set `userScrolling = true` during the scroll event and clear it
   *   after 150ms debounce, so the next rAF render doesn't fight the user.
   */
  function onScroll() {
    const maxScroll = Math.max(0, spacer.scrollHeight - viewport.clientHeight);
    const distFromBottom = maxScroll - viewport.scrollTop;

    if (distFromBottom > 4) {
      // user scrolled up
      autoScroll = false;
      btnJump.classList.remove('hidden');
      btnJump.setAttribute('aria-hidden', 'false');
      userScrolling = true;
      clearTimeout(onScroll._t);
      onScroll._t = setTimeout(() => { userScrolling = false; }, 150);
      scheduleRender();
    } else {
      // at bottom
      autoScroll = true;
      btnJump.classList.add('hidden');
      btnJump.setAttribute('aria-hidden', 'true');
      scheduleRender();
    }
  }

  // ── 8. JUMP TO LATEST ──────────────────────────────────────
  function jumpToLatest() {
    autoScroll = true;
    viewport.scrollTop = spacer.scrollHeight;
    btnJump.classList.add('hidden');
    btnJump.setAttribute('aria-hidden', 'true');
    scheduleRender();
  }

  // ── 9. FILTER + SEARCH HANDLERS ────────────────────────────
  function setLevel(level) {
    levelFilter = level;
    levelBtns.forEach(b => b.classList.toggle('active', b.dataset.level === level));
    rebuildView();
    // if auto-scroll was on, keep it on
    if (autoScroll) {
      viewport.scrollTop = spacer.scrollHeight;
    }
    scheduleRender();
  }

  function onSearchInput() {
    const raw = searchInput.value.trim();
    searchQuery = raw;
    searchRegex = null;
    if (raw.startsWith('/') && raw.endsWith('/') && raw.length > 2) {
      try { searchRegex = new RegExp(raw.slice(1, -1), 'i'); }
      catch { searchRegex = null; }
    }
    rebuildView();
  }

  function onNextMatch() {
    if (!matchIndices.length) return;
    currentMatch = (currentMatch + 1) % matchIndices.length;
    scrollToMatch();
  }
  function onPrevMatch() {
    if (!matchIndices.length) return;
    currentMatch = (currentMatch - 1 + matchIndices.length) % matchIndices.length;
    scrollToMatch();
  }

  /**
   * Jump the virtual viewport directly to the target row.
   * The target's y-position = index * ROW_HEIGHT.
   * We center it in the viewport for visibility.
   * Works with any level filter because matchIndices are indices into viewLogs.
   */
  function scrollToMatch() {
    if (currentMatch < 0 || !matchIndices.length) return;
    const viewIndex = matchIndices[currentMatch];
    const y = viewIndex * ROW_HEIGHT;
    const vh = viewport.clientHeight;
    const targetScroll = Math.max(0, y - vh / 2 + ROW_HEIGHT / 2);
    viewport.scrollTop = targetScroll;
    autoScroll = false;                       // jumping to a match un-pins auto-follow
    btnJump.classList.remove('hidden');
    btnJump.setAttribute('aria-hidden', 'false');
    scheduleRender();
    updateMatchUI();
  }

  // ── 10. HIGHLIGHT HELPERS (XSS-safe) ───────────────────────
  function highlightText(el, text, query) {
    el.textContent = '';
    const lower = text.toLowerCase();
    const q = query.toLowerCase();
    let idx = 0;
    while (true) {
      const found = lower.indexOf(q, idx);
      if (found === -1) {
        el.appendChild(document.createTextNode(text.slice(idx)));
        break;
      }
      if (found > idx) el.appendChild(document.createTextNode(text.slice(idx, found)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(found, found + q.length);
      el.appendChild(mark);
      idx = found + q.length;
    }
  }

  function highlightRegex(el, text, regex) {
    el.textContent = '';
    const globalRe = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
    let last = 0, m;
    while ((m = globalRe.exec(text)) !== null) {
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      el.appendChild(mark);
      last = m.index + m[0].length;
      if (m[0].length === 0) globalRe.lastIndex++; // safety
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
  }

  // ── 11. STATS + FPS ────────────────────────────────────────
  function updateStats() {
    statTotal.textContent = allLogs.length.toLocaleString();
    statFiltered.textContent = viewLogs.length.toLocaleString();
    statDom.textContent = rowPool.length;   // <= 60
  }

  function updateMatchUI() {
    if (!searchQuery) {
      matchCount.textContent = '0 matches';
      return;
    }
    if (!matchIndices.length) {
      matchCount.textContent = '0 matches';
      return;
    }
    matchCount.textContent = `${currentMatch + 1} / ${matchIndices.length} matches`;
  }

  function fpsLoop(now) {
    fpsFrames++;
    if (now - fpsLast >= 500) {
      const fps = Math.round((fpsFrames * 1000) / (now - fpsLast));
      statFps.textContent = fps;
      fpsFrames = 0;
      fpsLast = now;
    }
    requestAnimationFrame(fpsLoop);
  }

  // ── 12. EVENTS ─────────────────────────────────────────────
  function bindEvents() {
    viewport.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', scheduleRender);

    levelBtns.forEach(b => b.addEventListener('click', () => setLevel(b.dataset.level)));

    searchInput.addEventListener('input', onSearchInput);
    searchForm.addEventListener('submit', (e) => { e.preventDefault(); onNextMatch(); });
    btnNext.addEventListener('click', onNextMatch);
    btnPrev.addEventListener('click', onPrevMatch);

    btnJump.addEventListener('click', jumpToLatest);

    btnPause.addEventListener('click', () => {
      paused = !paused;
      btnPause.setAttribute('aria-pressed', String(paused));
      btnPause.textContent = paused ? '▶ Resume' : '⏸ Pause';
      if (paused) streamHandle?.pause(); else streamHandle?.resume();
    });

    btnClear.addEventListener('click', () => {
      allLogs = [];
      viewLogs = [];
      matchIndices = [];
      currentMatch = -1;
      spacer.style.height = '0px';
      rowPool.forEach(r => r.style.display = 'none');
      updateStats();
      updateMatchUI();
    });

    // Esc clears search
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        searchInput.value = '';
        searchQuery = '';
        searchRegex = null;
        rebuildView();
      }
    });
  }

  // ── 13. MISC ───────────────────────────────────────────────
  function formatTs(ts) {
    const d = new Date(ts);
    return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  }

  // ── GO ─────────────────────────────────────────────────────
  init();
})();