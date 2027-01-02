// =========================================================================
// Rahul Finance — Live Market-Moving News Ticker (Gujarati + AI Sentiment)
// Smooth CSS-animated infinite marquee, hover-to-pause, strict sentiment
// color coding (#10B981 bullish / #EF4444 bearish / #E2E8F0 neutral),
// no "સારા/ખરાબ સમાચાર" text prefix, IST date/time (date+time on first
// news of the day, time-only on subsequent ones), priority + blinking for
// newly arrived items, impacted NSE stocks & direction arrows.
// Renders strictly with safe DOM APIs (no innerHTML for external content).
// =========================================================================
(function () {
  'use strict';

  const REFRESH_INTERVAL_MS = 3 * 60 * 1000;
  const SEEN_STORAGE_KEY = 'rf_news_seen_keys_v1';
  const NEW_BLINK_TTL_MS = 60 * 1000;

  const SENTIMENT_META = {
    bullish: { cls: 'is-bullish', arrow: '▲' },
    bearish: { cls: 'is-bearish', arrow: '▼' },
    neutral: { cls: 'is-neutral', arrow: '•' },
  };

  let allItems = [];
  let activeScope = 'all'; // 'all' | 'india' | 'global'
  let isPausedManual = false;
  let isLoading = false;
  let lastUpdatedIst = '';
  let refreshTimer = null;
  let seenKeys = loadSeenKeys();
  let newItemExpiryMap = new Map(); // key -> timestamp when blink stops

  function loadSeenKeys() {
    try {
      const raw = localStorage.getItem(SEEN_STORAGE_KEY);
      if (!raw) return null; // null marks very first baseline load
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.slice(-200)) : null;
    } catch {
      return null;
    }
  }

  function saveSeenKeys(set) {
    try {
      const arr = Array.from(set).slice(-200);
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(arr));
    } catch { /* ignore storage quota */ }
  }

  function getItemKey(item) {
    if (!item) return '';
    if (item.url && typeof item.url === 'string' && item.url.trim()) {
      return `u:${item.url.trim().slice(0, 140)}`;
    }
    const clean = String(item.headlineGu || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 90);
    return clean ? `h:${clean}` : '';
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function safeHref(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
    } catch {
      return '';
    }
  }

  function getIstParts(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    const valid = Number.isFinite(d.getTime()) ? d : new Date();
    const dayKey = valid.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
    const dateLabel = valid.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
    }); // e.g., 02 Jan
    const timeLabel = valid.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).toUpperCase(); // e.g., 03:45 PM
    return { ts: valid.getTime(), dayKey, dateLabel, timeLabel };
  }

  function isItemCurrentlyNew(item, now) {
    const key = getItemKey(item);
    if (!key) return false;
    const expiry = newItemExpiryMap.get(key);
    if (!expiry) return false;
    if (now >= expiry) {
      newItemExpiryMap.delete(key);
      return false;
    }
    return true;
  }

  function getOrderedFilteredItems() {
    const filtered = activeScope === 'india'
      ? allItems.filter((i) => i.scope === 'india')
      : activeScope === 'global'
        ? allItems.filter((i) => i.scope === 'global')
        : allItems.slice();

    const now = Date.now();
    // Prioritize newly arrived breaking items FIRST, then newest-first by publishedAt
    filtered.sort((a, b) => {
      const aNew = isItemCurrentlyNew(a, now) ? 1 : 0;
      const bNew = isItemCurrentlyNew(b, now) ? 1 : 0;
      if (aNew !== bNew) return bNew - aNew;
      const ta = Date.parse(a.publishedAt || '') || 0;
      const tb = Date.parse(b.publishedAt || '') || 0;
      return tb - ta;
    });
    return filtered;
  }

  function buildTickerItemNode(item, showDate, isNew) {
    const meta = SENTIMENT_META[item.sentiment] || SENTIMENT_META.neutral;
    const href = safeHref(item.url);
    const { dateLabel, timeLabel } = getIstParts(item.publishedAt);

    const cls = `rf-nt-item ${meta.cls}${isNew ? ' is-new-blink' : ''}`;
    const wrapper = el(href ? 'a' : 'span', cls);
    if (href) {
      wrapper.setAttribute('href', href);
      wrapper.setAttribute('target', '_blank');
      wrapper.setAttribute('rel', 'noopener noreferrer');
      wrapper.setAttribute('title', `${item.source || 'News'} (${dateLabel} ${timeLabel} IST) — સંપૂર્ણ સમાચાર વાંચવા ક્લિક કરો`);
    } else if (item.source) {
      wrapper.setAttribute('title', `${item.source} (${dateLabel} ${timeLabel} IST)`);
    }

    if (isNew) {
      wrapper.appendChild(el('span', 'rf-nt-new-pill', 'NEW'));
    }

    wrapper.appendChild(el('span', 'rf-nt-arrow', meta.arrow));

    const tsText = showDate ? `${dateLabel} · ${timeLabel}` : timeLabel;
    const timeBadge = el('span', 'rf-nt-time-badge', tsText);
    wrapper.appendChild(timeBadge);

    wrapper.appendChild(el('span', 'rf-nt-headline', item.headlineGu || ''));

    if (Array.isArray(item.impactedStocks) && item.impactedStocks.length > 0) {
      wrapper.appendChild(el('span', 'rf-nt-sep', '|'));
      const stocksWrap = el('span', 'rf-nt-stocks');
      item.impactedStocks.forEach((stk, idx) => {
        if (!stk || !stk.symbol) return;
        const isDown = stk.direction === 'down';
        const chip = el('span', `rf-nt-stk ${isDown ? 'is-down' : 'is-up'}`);
        chip.textContent = `${stk.symbol} ${isDown ? '▼' : '▲'}`;
        stocksWrap.appendChild(chip);
        if (idx < item.impactedStocks.length - 1) {
          stocksWrap.appendChild(el('span', 'rf-nt-comma', ','));
        }
      });
      wrapper.appendChild(stocksWrap);
    }

    if (item.scope === 'global') {
      wrapper.appendChild(el('span', 'rf-nt-scope-tag is-global', 'GLOBAL'));
    }

    return wrapper;
  }

  function renderStatusMessage(text, isError) {
    const track = document.getElementById('rf-news-track');
    const bar = document.getElementById('rf-news-ticker-bar');
    if (!track || !bar) return;
    track.textContent = '';
    track.classList.remove('is-scrolling');
    track.style.removeProperty('--rf-nt-duration');
    bar.classList.toggle('has-error', !!isError);

    track.appendChild(el('div', `rf-nt-status ${isError ? 'is-error' : ''}`, text));
  }

  function buildSegment(items, ariaHidden) {
    const seg = el('div', 'rf-nt-segment');
    if (ariaHidden) seg.setAttribute('aria-hidden', 'true');

    const now = Date.now();
    const seenDayKeys = new Set();

    items.forEach((it) => {
      const { dayKey } = getIstParts(it.publishedAt);
      // First news item of each calendar day (including first news of today) shows Date + Time;
      // subsequent news items on the same day show Time only.
      const showDate = !seenDayKeys.has(dayKey);
      seenDayKeys.add(dayKey);

      const isNew = isItemCurrentlyNew(it, now);
      seg.appendChild(buildTickerItemNode(it, showDate, isNew));
      seg.appendChild(el('span', 'rf-nt-dot-sep', '◆'));
    });

    return seg;
  }

  let marqueeResizeObserver = null;
  let lastMeasuredSegW = 0;

  function updateMarqueeDuration() {
    const track = document.getElementById('rf-news-track');
    if (!track) return;
    const segA = track.querySelector('.rf-nt-segment');
    if (!segA) return;
    const segW = Math.round(segA.scrollWidth || segA.getBoundingClientRect().width || 0);
    if (segW <= 0) {
      // Bar is still hidden (e.g., behind login overlay); wait until ResizeObserver fires.
      return;
    }
    if (Math.abs(segW - lastMeasuredSegW) < 4 && track.classList.contains('is-scrolling')) {
      return;
    }
    lastMeasuredSegW = segW;
    // Slightly faster, crisp continuous marquee (~165px/sec)
    const durationSec = Math.max(24, Math.min(320, Math.round(segW / 165)));
    track.style.setProperty('--rf-nt-duration', `${durationSec}s`);
    track.classList.add('is-scrolling');
  }

  function renderTicker() {
    const bar = document.getElementById('rf-news-ticker-bar');
    const track = document.getElementById('rf-news-track');
    const timeEl = document.getElementById('rf-news-updated-time');
    if (!bar || !track) return;

    if (timeEl) {
      timeEl.textContent = lastUpdatedIst ? `${lastUpdatedIst} IST` : '--:--';
    }

    const items = getOrderedFilteredItems();
    if (!items.length) {
      if (isLoading) {
        renderStatusMessage('તાજા બજાર સમાચાર અને AI સેન્ટિમેન્ટ લોડ થઈ રહ્યા છે...', false);
      } else {
        renderStatusMessage('આ કેટેગરીમાં હાલ કોઈ સમાચાર ઉપલબ્ધ નથી — Refresh દબાવો.', false);
      }
      return;
    }

    bar.classList.remove('has-error');
    track.textContent = '';
    track.classList.remove('is-scrolling');
    lastMeasuredSegW = 0;

    const segA = buildSegment(items, false);
    const segB = buildSegment(items, true);
    track.appendChild(segA);
    track.appendChild(segB);

    requestAnimationFrame(() => updateMarqueeDuration());
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => updateMarqueeDuration()).catch(() => {});
    }
  }

  function ingestItems(incoming) {
    const now = Date.now();
    const isInitialBaseline = seenKeys === null;
    if (!seenKeys) seenKeys = new Set();

    let foundNewCount = 0;
    for (const it of incoming) {
      const key = getItemKey(it);
      if (!key) continue;
      if (!isInitialBaseline && !seenKeys.has(key)) {
        newItemExpiryMap.set(key, now + NEW_BLINK_TTL_MS);
        foundNewCount++;
      }
      seenKeys.add(key);
    }
    saveSeenKeys(seenKeys);
    allItems = incoming;

    // Schedule clean removal of blinking highlight after NEW_BLINK_TTL_MS
    if (foundNewCount > 0) {
      setTimeout(() => renderTicker(), NEW_BLINK_TTL_MS + 400);
    }
    return foundNewCount;
  }

  function setLoadingState(loading) {
    isLoading = loading;
    const btn = document.getElementById('rf-news-refresh-btn');
    if (btn) {
      btn.disabled = loading;
      btn.classList.toggle('is-spinning', loading);
    }
  }

  function syncPauseUi() {
    const bar = document.getElementById('rf-news-ticker-bar');
    const pauseBtn = document.getElementById('rf-news-pause-btn');
    if (bar) bar.classList.toggle('is-manual-paused', isPausedManual);
    if (pauseBtn) {
      pauseBtn.setAttribute('aria-pressed', String(isPausedManual));
      pauseBtn.setAttribute('title', isPausedManual ? 'Resume scrolling' : 'Pause scrolling');
      pauseBtn.textContent = '';
      const icon = el('i', isPausedManual ? 'fa-solid fa-play' : 'fa-solid fa-pause');
      icon.setAttribute('aria-hidden', 'true');
      pauseBtn.appendChild(icon);
    }
  }

  async function fetchMarketNews(force) {
    if (isLoading) return;
    setLoadingState(true);
    if (!allItems.length) {
      renderStatusMessage('તાજા બજાર સમાચાર અને AI સેન્ટિમેન્ટ લોડ થઈ રહ્યા છે...', false);
    }

    try {
      const url = force ? '/api/market-news?force=1' : '/api/market-news';
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data || !data.ok) {
        const errMsg = (data && data.error) ? data.error : 'લાઇવ સમાચાર લોડ કરવામાં સમસ્યા આવી.';
        if (!allItems.length) {
          renderStatusMessage(`સમાચાર લોડ ન થઈ શક્યા: ${errMsg}`, true);
        }
        return;
      }

      if (Array.isArray(data.items) && data.items.length > 0) {
        ingestItems(data.items);
        lastUpdatedIst = data.updatedAtIst || '';
        renderTicker();
      } else if (!allItems.length) {
        renderStatusMessage('હાલ કોઈ તાજા બજાર સમાચાર ઉપલબ્ધ નથી.', false);
      }
    } catch {
      if (!allItems.length) {
        renderStatusMessage('નેટવર્ક ખામી: તાજા સમાચાર લોડ થઈ શક્યા નથી.', true);
      }
    } finally {
      setLoadingState(false);
    }
  }

  function wireControls() {
    const refreshBtn = document.getElementById('rf-news-refresh-btn');
    const pauseBtn = document.getElementById('rf-news-pause-btn');
    const scopeWrap = document.getElementById('rf-news-scope-wrap');

    if (refreshBtn && !refreshBtn.dataset.wired) {
      refreshBtn.dataset.wired = '1';
      refreshBtn.addEventListener('click', () => fetchMarketNews(true));
    }

    if (pauseBtn && !pauseBtn.dataset.wired) {
      pauseBtn.dataset.wired = '1';
      pauseBtn.addEventListener('click', () => {
        isPausedManual = !isPausedManual;
        syncPauseUi();
      });
    }

    if (scopeWrap && !scopeWrap.dataset.wired) {
      scopeWrap.dataset.wired = '1';
      scopeWrap.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-news-scope]') : null;
        if (!btn) return;
        const nextScope = btn.getAttribute('data-news-scope') || 'all';
        if (nextScope === activeScope) return;
        activeScope = nextScope;
        scopeWrap.querySelectorAll('[data-news-scope]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-news-scope') === activeScope);
        });
        renderTicker();
      });
    }
  }

  function init() {
    const bar = document.getElementById('rf-news-ticker-bar');
    if (!bar) return;
    wireControls();
    syncPauseUi();
    fetchMarketNews(false);

    if (!marqueeResizeObserver && typeof ResizeObserver === 'function') {
      marqueeResizeObserver = new ResizeObserver(() => {
        updateMarqueeDuration();
      });
      marqueeResizeObserver.observe(bar);
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => updateMarqueeDuration(), 180);
    }, { passive: true });

    if (!refreshTimer) {
      refreshTimer = setInterval(() => {
        if (document.visibilityState === 'visible') {
          fetchMarketNews(false);
        }
      }, REFRESH_INTERVAL_MS);
    }
  }

  window.RfNewsTicker = {
    init,
    refresh: () => fetchMarketNews(true),
    getItems: () => allItems.slice(),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
