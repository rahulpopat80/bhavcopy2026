// =========================================================================
// /rf-leaders.js
// NSE EQ-Series Leader (લીડર) Table + Interactive Indicator Chart Modal
// Data comes from GET /api/nse-leaders (official NSE UDiFF Bhavcopy + live
// prices cached server-side; 0 bytes stored in browser localStorage/Firebase).
// =========================================================================
(function () {
    'use strict';

    const STATE = {
        data: null,
        activeTab: '1d',       // '1d' | '2d' | '3d' | '5d' | '30d' | 'common'
        searchQuery: '',
        sortKey: null,
        sortDir: 'desc',       // 'asc' | 'desc'
        rowLimit: 15,          // 15 | 25 | 50 | 'all'
        loading: false,
        refreshingLive: false,
        lastFetchedAt: 0,
        lastLiveMap: {},       // sym -> price (for tick flash)
        liveTimer: null,
        errorMsg: '',
        modal: {
            open: false,
            symbol: '',
            row: null,
            tf: '1d',
            candles: [],
            requestSeq: 0,
            indicators: {
                ema20: true,
                ema50: true,
                sma200: false,
                bb: false,
                supertrend: false,
                vwap: false,
                volume: true,
                rsi: false,
                macd: false
            },
            mainChart: null,
            rsiChart: null,
            macdChart: null,
            resizeObs: null,
            syncLock: false
        }
    };

    const TAB_META = {
        '1d': { label: 'PRICE 1-DAY', shortLabel: '1-Day', defaultSort: 'gainPct' },
        '2d': { label: 'PRICE 2-DAY', shortLabel: '2-Day', defaultSort: 'gainPct' },
        '3d': { label: 'PRICE 3-DAY', shortLabel: '3-Day', defaultSort: 'gainPct' },
        '5d': { label: 'PRICE 5-DAY', shortLabel: '5-Day', defaultSort: 'gainPct' },
        '30d': { label: 'PRICE 30-DAY', shortLabel: '30-Day', defaultSort: 'gainPct' },
        'common': { label: 'COMMON', shortLabel: 'Common', defaultSort: 'matches' }
    };

    const TF_FETCH_MAP = {
        '5m':  { interval: '5m',  range: '5d',  intraday: true,  label: '5m (5D)' },
        '15m': { interval: '15m', range: '1mo', intraday: true,  label: '15m (1M)' },
        '1h':  { interval: '1h',  range: '1mo', intraday: true,  label: '1h (1M)' },
        '1d':  { interval: '1y',  range: '1y',  intraday: false, label: 'Daily (1Y)' },
        '1w':  { interval: '5y',  range: '5y',  intraday: false, label: 'Weekly (5Y)' },
        '1mo': { interval: '1mo', range: '3mo', intraday: true,  label: '1H Swing (3M)' },
        '1y':  { interval: '1y',  range: '2y',  intraday: false, label: 'Daily (2Y)' }
    };

    const INDICATOR_STYLES = {
        ema20: '#38bdf8',
        ema50: '#f59e0b',
        sma200: '#a855f7',
        bbUpper: '#818cf8',
        bbMid: '#6366f1',
        bbLower: '#818cf8',
        stUp: '#22c55e',
        stDown: '#ef4444',
        vwap: '#eab308',
        rsi: '#38bdf8',
        macd: '#38bdf8',
        macdSignal: '#f97316'
    };

    let uiBound = false;

    function escHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtNum(val, digits = 2) {
        const n = Number(val);
        if (!Number.isFinite(n)) return '—';
        return n.toLocaleString('en-IN', {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        });
    }

    function fmtRs(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return '₹' + fmtNum(n, 2);
    }

    function fmtSignedRs(val) {
        const n = Number(val);
        if (!Number.isFinite(n)) return '—';
        const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
        return `${sign}₹${fmtNum(Math.abs(n), 2)}`;
    }

    function fmtSignedPct(val) {
        const n = Number(val);
        if (!Number.isFinite(n)) return '—';
        const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
        return `${sign}${fmtNum(Math.abs(n), 2)}%`;
    }

    function fmtVol(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return '—';
        if (n >= 1e7) return (n / 1e7).toFixed(2) + ' Cr';
        if (n >= 1e5) return (n / 1e5).toFixed(2) + ' L';
        if (n >= 1e3) return (n / 1e3).toFixed(1) + ' K';
        return String(Math.round(n));
    }

    function isLightTheme() {
        const attr = document.documentElement.getAttribute('data-theme');
        return attr === 'light' || document.body.classList.contains('light-mode');
    }

    function isTabVisible() {
        const el = document.getElementById('research-tab-content');
        return Boolean(el && !el.classList.contains('hidden'));
    }

    function getRowsForActiveTab() {
        if (!STATE.data || !STATE.data.lists) return [];
        const raw = STATE.data.lists[STATE.activeTab] || [];
        const q = STATE.searchQuery.trim().toUpperCase();
        let filtered = raw;
        if (q) {
            filtered = raw.filter(r =>
                String(r.symbol || '').toUpperCase().includes(q) ||
                String(r.name || '').toUpperCase().includes(q)
            );
        }

        const key = STATE.sortKey || TAB_META[STATE.activeTab]?.defaultSort || 'gainPct';
        const dir = STATE.sortDir === 'asc' ? 1 : -1;

        return filtered.slice().sort((a, b) => {
            if (key === 'symbol') {
                return String(a.symbol || '').localeCompare(String(b.symbol || '')) * dir;
            }
            if (STATE.activeTab === 'common' && key === 'matches') {
                const diff = (Number(a.matches) || 0) - (Number(b.matches) || 0);
                if (diff !== 0) return diff * dir;
                const avgDiff = (Number(a.avgGainPct) || 0) - (Number(b.avgGainPct) || 0);
                if (avgDiff !== 0) return avgDiff * dir;
                return ((Number(a.pct1d) || 0) - (Number(b.pct1d) || 0)) * dir;
            }
            const av = Number(a[key]);
            const bv = Number(b[key]);
            const aOk = Number.isFinite(av);
            const bOk = Number.isFinite(bv);
            if (!aOk && !bOk) return 0;
            if (!aOk) return 1;
            if (!bOk) return -1;
            return (av - bv) * dir;
        });
    }

    function updateMetaAndCounts() {
        const d = STATE.data;
        const badge = document.getElementById('rf-ldr-meta-badge');
        const info = document.getElementById('rf-ldr-date-info');

        if (badge) {
            if (STATE.loading && !d) {
                badge.textContent = 'Syncing...';
            } else if (d && d.ok) {
                const liveTag = STATE.refreshingLive ? ' · Syncing' : (d.isLiveNewer ? ' · LIVE' : ' · EOD');
                badge.textContent = `${fmtNum(d.eqCount, 0)} EQ${liveTag}`;
            } else {
                badge.textContent = 'Unavailable';
            }
        }

        if (info) {
            if (d && d.ok && d.baseDates) {
                const bd = d.baseDates;
                const upd = d.liveMarketUpdatedAt
                    ? new Date(d.liveMarketUpdatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
                    : '';
                const bhavTxt = `Bhavcopy ${d.latestBhavDate || d.latestDate} (${d.tradingDaysLoaded}d)`;
                const activeBase = STATE.activeTab === 'common'
                    ? `1D ${bd['1d']} · 5D ${bd['5d']} · 30D ${bd['30d']}`
                    : `Base ${bd[STATE.activeTab] || d.latestDate}`;
                info.textContent = `${bhavTxt} · ${activeBase}${upd ? ` · Live ${upd}` : ''}`;
            } else if (STATE.errorMsg) {
                info.textContent = STATE.errorMsg;
            } else {
                info.textContent = 'Fetching official NSE Bhavcopy...';
            }
        }

        const lists = d?.lists || {};
        ['1d', '2d', '3d', '5d', '30d', 'common'].forEach(k => {
            const cntEl = document.getElementById(`rf-ldr-cnt-${k}`);
            if (cntEl) cntEl.textContent = String((lists[k] || []).length);
        });

        document.querySelectorAll('#rf-ldr-tabs .rf-ldr-tab').forEach(btn => {
            const isAct = btn.getAttribute('data-ldr-tab') === STATE.activeTab;
            btn.classList.toggle('active', isAct);
            btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });

        document.querySelectorAll('#rf-ldr-limit-group .rf-ldr-limit-btn').forEach(btn => {
            const val = btn.getAttribute('data-limit');
            const isAct = String(STATE.rowLimit) === val;
            btn.classList.toggle('active', isAct);
        });

        renderSpotlight();
    }

    function renderSpotlight() {
        const el = document.getElementById('rf-ldr-spotlight');
        if (!el) return;
        const lists = STATE.data?.lists;
        if (!lists) {
            el.innerHTML = '';
            return;
        }
        const cards = [
            { seg: '1d', cls: 'is-1d', label: 'TOP 1-DAY', row: (lists['1d'] || [])[0] },
            { seg: '5d', cls: 'is-5d', label: 'TOP 5-DAY', row: (lists['5d'] || [])[0] },
            { seg: '30d', cls: 'is-30d', label: 'TOP 30-DAY', row: (lists['30d'] || [])[0] },
            { seg: 'common', cls: 'is-common', label: 'TOP COMMON', row: (lists.common || [])[0], isCommon: true }
        ].filter(c => c.row && c.row.symbol);

        el.innerHTML = cards.map(c => {
            const r = c.row;
            const sym = escHtml(r.symbol);
            const stat = c.isCommon
                ? `${Number(r.matches) || 0}/5 Match`
                : fmtSignedPct(r.gainPct);
            const sub = c.isCommon
                ? escHtml((r.matchedTags || []).join(' · '))
                : fmtRs(r.livePrice);
            return `
                <button type="button" class="rf-ldr-spot-card ${c.cls}" data-sym="${sym}" title="Open ${sym} chart">
                    <div class="rf-ldr-spot-top">
                        <span class="rf-ldr-spot-lbl">${c.label}</span>
                        <span class="rf-ldr-spot-stat">${stat}</span>
                    </div>
                    <div class="rf-ldr-spot-bot">
                        <strong class="rf-ldr-spot-sym">${sym}</strong>
                        <span class="rf-ldr-spot-sub">${sub}</span>
                    </div>
                </button>
            `;
        }).join('');
    }

    function sortArrow(key) {
        const activeKey = STATE.sortKey || TAB_META[STATE.activeTab]?.defaultSort || 'gainPct';
        if (activeKey !== key) return '<span class="rf-ldr-sort-ic">↕</span>';
        return `<span class="rf-ldr-sort-ic is-on">${STATE.sortDir === 'asc' ? '▲' : '▼'}</span>`;
    }

    function renderTable() {
        const thead = document.getElementById('rf-ldr-thead');
        const tbody = document.getElementById('rf-ldr-tbody');
        if (!thead || !tbody) return;

        const isCommon = STATE.activeTab === 'common';
        const bd = STATE.data?.baseDates || {};

        if (isCommon) {
            thead.innerHTML = `
                <tr>
                    <th class="is-left" data-sort="symbol">SCRIPT ${sortArrow('symbol')}</th>
                    <th class="is-center" data-sort="matches">COMMON ${sortArrow('matches')}</th>
                    <th class="is-num" data-sort="p1d">PRICE 1-DAY ${sortArrow('p1d')}<small>${escHtml(bd['1d'] || '')}</small></th>
                    <th class="is-num" data-sort="p2d">PRICE 2-DAY ${sortArrow('p2d')}<small>${escHtml(bd['2d'] || '')}</small></th>
                    <th class="is-num" data-sort="p3d">PRICE 3-DAY ${sortArrow('p3d')}<small>${escHtml(bd['3d'] || '')}</small></th>
                    <th class="is-num" data-sort="p5d">PRICE 5-DAY ${sortArrow('p5d')}<small>${escHtml(bd['5d'] || '')}</small></th>
                    <th class="is-num" data-sort="p30d">PRICE 30-DAY ${sortArrow('p30d')}<small>${escHtml(bd['30d'] || '')}</small></th>
                    <th class="is-num" data-sort="livePrice">LIVE PRICE ${sortArrow('livePrice')}</th>
                    <th class="is-num" data-sort="gain">GAIN/LOSS (1D) ${sortArrow('gain')}</th>
                    <th class="is-num" data-sort="gainPct">GAIN/LOSS (%) ${sortArrow('gainPct')}</th>
                </tr>
            `;
        } else {
            const pLabel = TAB_META[STATE.activeTab]?.label || 'PRICE';
            const pDate = bd[STATE.activeTab] || '';
            thead.innerHTML = `
                <tr>
                    <th class="is-left" data-sort="symbol">SCRIPT ${sortArrow('symbol')}</th>
                    <th class="is-num" data-sort="basePrice">${escHtml(pLabel)} ${sortArrow('basePrice')}<small>${escHtml(pDate)}</small></th>
                    <th class="is-num" data-sort="livePrice">LIVE PRICE ${sortArrow('livePrice')}</th>
                    <th class="is-num" data-sort="gain">GAIN/LOSS ${sortArrow('gain')}</th>
                    <th class="is-num" data-sort="gainPct">GAIN/LOSS (%) ${sortArrow('gainPct')}</th>
                </tr>
            `;
        }

        if (STATE.loading && !STATE.data) {
            tbody.innerHTML = `<tr><td class="rf-ldr-empty" colspan="${isCommon ? 10 : 5}"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Loading official NSE EQ Bhavcopy &amp; live prices...</td></tr>`;
            return;
        }

        if (!STATE.data || !STATE.data.ok) {
            tbody.innerHTML = `<tr><td class="rf-ldr-empty is-err" colspan="${isCommon ? 10 : 5}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${escHtml(STATE.errorMsg || 'Unable to load NSE Leader data.')}</td></tr>`;
            return;
        }

        const allRows = getRowsForActiveTab();
        const showEl = document.getElementById('rf-ldr-showing-txt');
        if (allRows.length === 0) {
            tbody.innerHTML = `<tr><td class="rf-ldr-empty" colspan="${isCommon ? 10 : 5}">No matching NSE EQ companies found.</td></tr>`;
            if (showEl) showEl.textContent = 'Showing 0 of 0';
            return;
        }

        const isSearching = Boolean(STATE.searchQuery.trim());
        const limitNum = (!isSearching && STATE.rowLimit !== 'all') ? Number(STATE.rowLimit) || 15 : allRows.length;
        const rows = allRows.slice(0, limitNum);
        if (showEl) {
            showEl.textContent = `Showing ${rows.length} of ${allRows.length} · Click row for Chart`;
        }

        const maxAbsPct = Math.max(1, ...allRows.map(r => Math.abs(Number(r.gainPct) || 0)));

        const html = rows.map((r, i) => {
            const sym = escHtml(r.symbol);
            const rawName = r.name && r.name !== r.symbol ? String(r.name) : '';
            const name = rawName ? escHtml(rawName) : '';
            const gain = Number(r.gain);
            const gainPct = Number(r.gainPct);
            const cls = gain > 0 ? 'is-pos' : (gain < 0 ? 'is-neg' : 'is-flat');
            const barW = Math.min(100, Math.max(6, Math.round((Math.abs(gainPct) / maxAbsPct) * 100)));
            const rankCls = i === 0 ? ' r-1' : (i === 1 ? ' r-2' : (i === 2 ? ' r-3' : ''));
            const prevTick = STATE.lastLiveMap[r.symbol];
            let flashCls = '';
            if (prevTick && Number.isFinite(Number(r.livePrice)) && Number(r.livePrice) !== prevTick) {
                flashCls = Number(r.livePrice) > prevTick ? ' rf-ldr-tick-up' : ' rf-ldr-tick-dn';
            }
            const liveDot = r.isLive ? '<span class="rf-ldr-live-dot" title="Live market price"></span>' : '';
            const pctCell = `<td class="is-num rf-ldr-pct-cell ${cls}">
                <div class="rf-ldr-pct-bar-wrap">
                    <span class="rf-ldr-pct-bar ${cls}" style="width:${barW}%"></span>
                    <span class="rf-ldr-pct-txt">${fmtSignedPct(gainPct)}</span>
                </div>
            </td>`;

            if (isCommon) {
                const mCount = Number(r.matches) || 0;
                const bCls = mCount >= 4 ? 'is-high' : (mCount === 3 ? 'is-mid' : 'is-low');
                const tags = (r.matchedTags || []).map(t => `<span class="rf-ldr-tag tag-${escHtml(String(t).toLowerCase())}">${escHtml(t)}</span>`).join('');
                return `
                    <tr class="rf-ldr-row" data-sym="${sym}" title="${sym}${name ? ' — ' + name : ''} · Click for Chart">
                        <td class="is-left rf-ldr-script-cell">
                            <div class="rf-ldr-script-inner">
                                <span class="rf-ldr-rank${rankCls}">${i + 1}</span>
                                <span class="rf-ldr-sym">${sym}</span>
                                ${name ? `<span class="rf-ldr-cname-inline">${name}</span>` : ''}
                            </div>
                        </td>
                        <td class="is-center rf-ldr-common-cell">
                            <div class="rf-ldr-common-inline">
                                <strong class="rf-ldr-common-badge ${bCls}">${mCount}/5</strong>
                                <div class="rf-ldr-tags">${tags}</div>
                            </div>
                        </td>
                        <td class="is-num">${fmtRs(r.p1d)}</td>
                        <td class="is-num">${fmtRs(r.p2d)}</td>
                        <td class="is-num">${fmtRs(r.p3d)}</td>
                        <td class="is-num">${fmtRs(r.p5d)}</td>
                        <td class="is-num">${fmtRs(r.p30d)}</td>
                        <td class="is-num rf-ldr-live-cell ${cls}${flashCls}">${liveDot}${fmtRs(r.livePrice)}</td>
                        <td class="is-num rf-ldr-gain-cell ${cls}">${fmtSignedRs(gain)}</td>
                        ${pctCell}
                    </tr>
                `;
            }

            return `
                <tr class="rf-ldr-row" data-sym="${sym}" title="${sym}${name ? ' — ' + name : ''} · Click for Chart">
                    <td class="is-left rf-ldr-script-cell">
                        <div class="rf-ldr-script-inner">
                            <span class="rf-ldr-rank${rankCls}">${i + 1}</span>
                            <span class="rf-ldr-sym">${sym}</span>
                            ${name ? `<span class="rf-ldr-cname-inline">${name}</span>` : ''}
                            <i class="fa-solid fa-chart-candlestick rf-ldr-row-chart-ic" aria-hidden="true"></i>
                        </div>
                    </td>
                    <td class="is-num">${fmtRs(r.basePrice)}</td>
                    <td class="is-num rf-ldr-live-cell ${cls}${flashCls}">${liveDot}${fmtRs(r.livePrice)}</td>
                    <td class="is-num rf-ldr-gain-cell ${cls}">${fmtSignedRs(gain)}</td>
                    ${pctCell}
                </tr>
            `;
        }).join('');

        tbody.innerHTML = html;

        for (const r of rows) {
            if (Number.isFinite(Number(r.livePrice)) && Number(r.livePrice) > 0) {
                STATE.lastLiveMap[r.symbol] = Number(r.livePrice);
            }
        }
    }

    async function fetchLeaders(forceRefresh = false) {
        if (STATE.loading) return;
        STATE.loading = true;
        STATE.errorMsg = '';
        const btn = document.getElementById('rf-ldr-refresh-btn');
        if (btn) btn.classList.add('is-spinning');
        updateMetaAndCounts();
        if (!STATE.data) renderTable();

        try {
            const url = forceRefresh ? '/api/nse-leaders?refreshLive=1' : '/api/nse-leaders';
            const res = await fetch(url, { cache: 'no-store' });
            const json = await res.json();
            if (!res.ok || !json.ok) {
                throw new Error(json.error || `HTTP ${res.status}`);
            }
            STATE.data = json;
            STATE.lastFetchedAt = Date.now();
            STATE.errorMsg = '';
        } catch (err) {
            STATE.errorMsg = err?.message || 'Failed to load NSE Bhavcopy leaders';
        } finally {
            STATE.loading = false;
            if (btn) btn.classList.remove('is-spinning');
            updateMetaAndCounts();
            renderTable();
        }
    }

    function applyQuotesPatchToList(list, quotes, isCommon) {
        if (!Array.isArray(list)) return;
        for (const r of list) {
            const q = quotes[r.symbol];
            if (!q || !(Number(q.price) > 0)) continue;
            const livePrice = Number(q.price);
            r.livePrice = livePrice;
            r.isLive = true;
            const base = isCommon ? Number(r.p1d) : Number(r.basePrice);
            if (base > 0) {
                r.gain = Math.round((livePrice - base) * 100) / 100;
                r.gainPct = Math.round(((livePrice - base) / base) * 10000) / 100;
            }
            const pct = (b) => (Number(b) > 0 ? Math.round(((livePrice - Number(b)) / Number(b)) * 10000) / 100 : null);
            r.pct1d = pct(r.p1d);
            r.pct2d = pct(r.p2d);
            r.pct3d = pct(r.p3d);
            r.pct5d = pct(r.p5d);
            r.pct30d = pct(r.p30d);
        }
    }

    async function refreshVisibleLivePrices(force = false) {
        if (!isTabVisible() || !STATE.data || !STATE.data.ok || STATE.refreshingLive || STATE.loading) return;
        const rows = getRowsForActiveTab().slice(0, 60);
        const syms = rows.map(r => r.symbol).filter(Boolean);
        if (syms.length === 0) return;

        STATE.refreshingLive = true;
        try {
            const res = await fetch(`/api/nse-leaders?symbols=${encodeURIComponent(syms.join(','))}${force ? '&force=1' : ''}`, {
                cache: 'no-store'
            });
            if (!res.ok) return;
            const json = await res.json();
            if (!json.ok || !json.quotes) return;

            const lists = STATE.data.lists;
            ['1d', '2d', '3d', '5d', '30d'].forEach(k => applyQuotesPatchToList(lists[k], json.quotes, false));
            applyQuotesPatchToList(lists.common, json.quotes, true);
            STATE.data.liveMarketUpdatedAt = json.updatedAt || new Date().toISOString();

            updateMetaAndCounts();
            renderTable();

            // Also update open modal header LTP if viewing one of these symbols
            if (STATE.modal.open && STATE.modal.symbol && json.quotes[STATE.modal.symbol]) {
                const ltpEl = document.getElementById('rf-ldr-mc-ltp');
                if (ltpEl) ltpEl.textContent = fmtRs(json.quotes[STATE.modal.symbol].price);
            }
        } catch (_) {
            // Silent retry on next interval
        } finally {
            STATE.refreshingLive = false;
        }
    }

    function ensureLiveTimer() {
        if (STATE.liveTimer) return;
        STATE.liveTimer = setInterval(() => {
            if (document.hidden || !isTabVisible()) return;
            refreshVisibleLivePrices(false);
        }, 20000);
    }

    function findRowBySymbol(sym) {
        const target = String(sym || '').trim().toUpperCase();
        if (!target || !STATE.data || !STATE.data.lists) return null;
        const activeList = STATE.data.lists[STATE.activeTab] || [];
        const hit = activeList.find(r => r.symbol === target);
        if (hit) return hit;
        for (const k of ['common', '1d', '2d', '3d', '5d', '30d']) {
            const found = (STATE.data.lists[k] || []).find(r => r.symbol === target);
            if (found) return found;
        }
        return null;
    }

    // ---------------------------------------------------------------------
    // Technical Indicators Math (Pure JS, fast on 200-600 candles)
    // ---------------------------------------------------------------------
    function calcSMA(candles, period) {
        const out = [];
        let sum = 0;
        for (let i = 0; i < candles.length; i++) {
            sum += candles[i].close;
            if (i >= period) sum -= candles[i - period].close;
            if (i >= period - 1) {
                out.push({ time: candles[i].time, value: Math.round((sum / period) * 100) / 100 });
            }
        }
        return out;
    }

    function calcEMA(candles, period) {
        const out = [];
        if (candles.length < period) return out;
        const k = 2 / (period + 1);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += candles[i].close;
        let ema = sum / period;
        out.push({ time: candles[period - 1].time, value: Math.round(ema * 100) / 100 });
        for (let i = period; i < candles.length; i++) {
            ema = (candles[i].close - ema) * k + ema;
            out.push({ time: candles[i].time, value: Math.round(ema * 100) / 100 });
        }
        return out;
    }

    function calcBollinger(candles, period = 20, mult = 2) {
        const upper = [], mid = [], lower = [];
        for (let i = period - 1; i < candles.length; i++) {
            let sum = 0;
            for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
            const mean = sum / period;
            let sq = 0;
            for (let j = i - period + 1; j <= i; j++) {
                const d = candles[j].close - mean;
                sq += d * d;
            }
            const sd = Math.sqrt(sq / period);
            const t = candles[i].time;
            upper.push({ time: t, value: Math.round((mean + mult * sd) * 100) / 100 });
            mid.push({ time: t, value: Math.round(mean * 100) / 100 });
            lower.push({ time: t, value: Math.round((mean - mult * sd) * 100) / 100 });
        }
        return { upper, mid, lower };
    }

    function calcVWAP(candles, intraday) {
        const out = [];
        let cumPV = 0;
        let cumV = 0;
        let lastDay = '';
        for (let i = 0; i < candles.length; i++) {
            const c = candles[i];
            if (intraday) {
                const dKey = new Date((c.time + 19800) * 1000).toISOString().slice(0, 10);
                if (dKey !== lastDay) {
                    cumPV = 0;
                    cumV = 0;
                    lastDay = dKey;
                }
            }
            const typ = (c.high + c.low + c.close) / 3;
            const vol = Math.max(0, Number(c.volume) || 0);
            if (vol > 0) {
                cumPV += typ * vol;
                cumV += vol;
            }
            if (cumV > 0) {
                out.push({ time: c.time, value: Math.round((cumPV / cumV) * 100) / 100 });
            }
        }
        return out;
    }

    function calcSuperTrend(candles, period = 10, mult = 3) {
        const up = [], down = [];
        if (candles.length <= period + 1) return { up, down };

        const tr = [0];
        for (let i = 1; i < candles.length; i++) {
            const h = candles[i].high;
            const l = candles[i].low;
            const pc = candles[i - 1].close;
            tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
        }

        const atr = new Array(candles.length).fill(0);
        let sum = 0;
        for (let i = 1; i <= period; i++) sum += tr[i];
        atr[period] = sum / period;
        for (let i = period + 1; i < candles.length; i++) {
            atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
        }

        let finalUpper = 0;
        let finalLower = 0;
        let trend = 1; // 1 = up, -1 = down

        for (let i = period; i < candles.length; i++) {
            const c = candles[i];
            const hl2 = (c.high + c.low) / 2;
            const basicUpper = hl2 + mult * atr[i];
            const basicLower = hl2 - mult * atr[i];

            if (i === period) {
                finalUpper = basicUpper;
                finalLower = basicLower;
                trend = c.close >= hl2 ? 1 : -1;
            } else {
                const prevClose = candles[i - 1].close;
                finalUpper = (basicUpper < finalUpper || prevClose > finalUpper) ? basicUpper : finalUpper;
                finalLower = (basicLower > finalLower || prevClose < finalLower) ? basicLower : finalLower;
                if (trend === 1 && c.close < finalLower) trend = -1;
                else if (trend === -1 && c.close > finalUpper) trend = 1;
            }

            if (trend === 1) {
                up.push({ time: c.time, value: Math.round(finalLower * 100) / 100 });
                down.push({ time: c.time });
            } else {
                down.push({ time: c.time, value: Math.round(finalUpper * 100) / 100 });
                up.push({ time: c.time });
            }
        }
        return { up, down };
    }

    function calcRSI(candles, period = 14) {
        const out = [];
        if (candles.length <= period) return out;
        let avgGain = 0;
        let avgLoss = 0;
        for (let i = 1; i <= period; i++) {
            const diff = candles[i].close - candles[i - 1].close;
            if (diff > 0) avgGain += diff;
            else avgLoss += -diff;
        }
        avgGain /= period;
        avgLoss /= period;

        const pushVal = (i) => {
            const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
            const rsi = avgLoss === 0 ? 100 : (100 - 100 / (1 + rs));
            out.push({ time: candles[i].time, value: Math.round(rsi * 100) / 100 });
        };
        pushVal(period);
        for (let i = period + 1; i < candles.length; i++) {
            const diff = candles[i].close - candles[i - 1].close;
            const gain = diff > 0 ? diff : 0;
            const loss = diff < 0 ? -diff : 0;
            avgGain = (avgGain * (period - 1) + gain) / period;
            avgLoss = (avgLoss * (period - 1) + loss) / period;
            pushVal(i);
        }
        return out;
    }

    function calcMACD(candles, fast = 12, slow = 26, signal = 9) {
        const macd = [], sig = [], hist = [];
        if (candles.length < slow + signal) return { macd, sig, hist };

        const emaValues = (arr, p) => {
            const res = new Array(arr.length).fill(null);
            if (arr.length < p) return res;
            const k = 2 / (p + 1);
            let s = 0;
            for (let i = 0; i < p; i++) s += arr[i];
            let e = s / p;
            res[p - 1] = e;
            for (let i = p; i < arr.length; i++) {
                e = (arr[i] - e) * k + e;
                res[i] = e;
            }
            return res;
        };

        const closes = candles.map(c => c.close);
        const ef = emaValues(closes, fast);
        const es = emaValues(closes, slow);

        const macdRaw = [];
        const macdIdx = [];
        for (let i = slow - 1; i < candles.length; i++) {
            if (ef[i] != null && es[i] != null) {
                macdRaw.push(ef[i] - es[i]);
                macdIdx.push(i);
            }
        }
        const sigRaw = emaValues(macdRaw, signal);
        for (let j = 0; j < macdRaw.length; j++) {
            const i = macdIdx[j];
            const t = candles[i].time;
            const mv = Math.round(macdRaw[j] * 1000) / 1000;
            macd.push({ time: t, value: mv });
            if (sigRaw[j] != null) {
                const sv = Math.round(sigRaw[j] * 1000) / 1000;
                const hv = Math.round((mv - sv) * 1000) / 1000;
                sig.push({ time: t, value: sv });
                hist.push({
                    time: t,
                    value: hv,
                    color: hv >= 0 ? 'rgba(34,197,94,0.65)' : 'rgba(239,68,68,0.65)'
                });
            }
        }
        return { macd, sig, hist };
    }

    // ---------------------------------------------------------------------
    // Chart Modal Lifecycle & Rendering (Lightweight Charts v5)
    // ---------------------------------------------------------------------
    function destroyModalCharts() {
        const m = STATE.modal;
        if (m.resizeObs) {
            try { m.resizeObs.disconnect(); } catch (_) {}
            m.resizeObs = null;
        }
        ['mainChart', 'rsiChart', 'macdChart'].forEach(k => {
            if (m[k]) {
                try { m[k].remove(); } catch (_) {}
                m[k] = null;
            }
        });
    }

    function getChartPalette() {
        const light = isLightTheme();
        return {
            bg: light ? '#ffffff' : '#0b1220',
            text: light ? '#334155' : '#94a3b8',
            grid: light ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.1)',
            border: light ? '#cbd5e1' : 'rgba(148,163,184,0.2)',
            cross: light ? '#475569' : '#64748b'
        };
    }

    function setChartStatus(text, isError = false) {
        const el = document.getElementById('rf-ldr-chart-status');
        if (!el) return;
        if (!text) {
            el.classList.add('hidden');
            el.textContent = '';
            el.classList.remove('is-err');
            return;
        }
        el.textContent = text;
        el.classList.toggle('is-err', Boolean(isError));
        el.classList.remove('hidden');
    }

    function renderModalStats(row) {
        const wrap = document.getElementById('rf-ldr-mc-stats');
        if (!wrap) return;
        if (!row) {
            wrap.innerHTML = '';
            return;
        }
        const chip = (lbl, pctVal, priceVal) => {
            const p = Number(pctVal);
            const cls = Number.isFinite(p) ? (p > 0 ? 'is-pos' : (p < 0 ? 'is-neg' : '')) : '';
            return `<div class="rf-ldr-stat-item">
                <span>${escHtml(lbl)}</span>
                <strong class="${cls}">${Number.isFinite(p) ? fmtSignedPct(p) : '—'}</strong>
                ${Number(priceVal) > 0 ? `<small>${fmtRs(priceVal)}</small>` : ''}
            </div>`;
        };
        const matchHtml = row.matches
            ? `<div class="rf-ldr-stat-item"><span>COMMON</span><strong class="is-pos">${row.matches}/5</strong><small>${escHtml((row.matchedTags || []).join(' '))}</small></div>`
            : '';
        wrap.innerHTML = [
            chip('1-DAY', row.pct1d, row.p1d),
            chip('2-DAY', row.pct2d, row.p2d),
            chip('3-DAY', row.pct3d, row.p3d),
            chip('5-DAY', row.pct5d, row.p5d),
            chip('30-DAY', row.pct30d, row.p30d),
            matchHtml,
            `<div class="rf-ldr-stat-item"><span>VOLUME</span><strong>${fmtVol(row.volume)}</strong><small>Bhavcopy EQ</small></div>`
        ].join('');
    }

    function syncIndicatorButtonsUI() {
        document.querySelectorAll('#rf-ldr-ind-group .rf-ldr-ind-btn').forEach(btn => {
            const k = btn.getAttribute('data-ind');
            btn.classList.toggle('active', Boolean(STATE.modal.indicators[k]));
        });
        document.querySelectorAll('#rf-ldr-tf-group .rf-ldr-tf-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tf') === STATE.modal.tf);
        });
    }

    function renderModalCharts() {
        destroyModalCharts();
        const LWC = window.LightweightCharts;
        const mainEl = document.getElementById('rf-ldr-chart-main');
        const rsiWrap = document.getElementById('rf-ldr-chart-rsi-wrap');
        const rsiEl = document.getElementById('rf-ldr-chart-rsi');
        const macdWrap = document.getElementById('rf-ldr-chart-macd-wrap');
        const macdEl = document.getElementById('rf-ldr-chart-macd');
        if (!LWC || !mainEl) {
            setChartStatus('Chart library unavailable.', true);
            return;
        }

        const candles = STATE.modal.candles || [];
        if (candles.length === 0) return;

        const ind = STATE.modal.indicators;
        const pal = getChartPalette();
        const tfCfg = TF_FETCH_MAP[STATE.modal.tf] || TF_FETCH_MAP['1d'];

        if (rsiWrap) rsiWrap.classList.toggle('hidden', !ind.rsi);
        if (macdWrap) macdWrap.classList.toggle('hidden', !ind.macd);

        const baseOpts = (el, showTimeScale) => ({
            width: Math.max(300, el.clientWidth || 860),
            height: Math.max(110, el.clientHeight || 380),
            layout: {
                background: { type: LWC.ColorType.Solid, color: pal.bg },
                textColor: pal.text,
                fontSize: 11
            },
            grid: {
                vertLines: { color: pal.grid },
                horzLines: { color: pal.grid }
            },
            crosshair: {
                mode: LWC.CrosshairMode.Normal,
                vertLine: { color: pal.cross, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: pal.cross },
                horzLine: { color: pal.cross, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: pal.cross }
            },
            rightPriceScale: { borderColor: pal.border },
            timeScale: {
                borderColor: pal.border,
                timeVisible: tfCfg.intraday,
                secondsVisible: false,
                visible: showTimeScale
            }
        });

        const mainChart = LWC.createChart(mainEl, baseOpts(mainEl, !ind.rsi && !ind.macd));
        STATE.modal.mainChart = mainChart;

        const candleSeries = mainChart.addSeries(LWC.CandlestickSeries, {
            upColor: '#22c55e',
            downColor: '#ef4444',
            borderUpColor: '#22c55e',
            borderDownColor: '#ef4444',
            wickUpColor: '#22c55e',
            wickDownColor: '#ef4444'
        });
        candleSeries.setData(candles);
        candleSeries.priceScale().applyOptions({
            scaleMargins: { top: 0.08, bottom: ind.volume ? 0.24 : 0.08 }
        });

        if (ind.volume) {
            const volSeries = mainChart.addSeries(LWC.HistogramSeries, {
                priceFormat: { type: 'volume' },
                priceScaleId: ''
            });
            volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
            volSeries.setData(candles.map(c => ({
                time: c.time,
                value: Number(c.volume) || 0,
                color: c.close >= c.open ? 'rgba(34,197,94,0.38)' : 'rgba(239,68,68,0.38)'
            })));
        }

        const addLine = (data, color, title, width = 1.6, lineStyle = LWC.LineStyle.Solid) => {
            if (!data || data.length === 0) return;
            const s = mainChart.addSeries(LWC.LineSeries, {
                color,
                lineWidth: width,
                lineStyle,
                priceLineVisible: false,
                lastValueVisible: true,
                title
            });
            s.setData(data);
        };

        if (ind.ema20) addLine(calcEMA(candles, 20), INDICATOR_STYLES.ema20, 'EMA 20', 1.6);
        if (ind.ema50) addLine(calcEMA(candles, 50), INDICATOR_STYLES.ema50, 'EMA 50', 1.6);
        if (ind.sma200) addLine(calcSMA(candles, 200), INDICATOR_STYLES.sma200, 'SMA 200', 1.8);
        if (ind.bb) {
            const bb = calcBollinger(candles, 20, 2);
            addLine(bb.upper, INDICATOR_STYLES.bbUpper, 'BB Upper', 1.2, LWC.LineStyle.Dashed);
            addLine(bb.mid, INDICATOR_STYLES.bbMid, 'BB Mid', 1.1, LWC.LineStyle.Dotted);
            addLine(bb.lower, INDICATOR_STYLES.bbLower, 'BB Lower', 1.2, LWC.LineStyle.Dashed);
        }
        if (ind.supertrend) {
            const st = calcSuperTrend(candles, 10, 3);
            addLine(st.up, INDICATOR_STYLES.stUp, 'ST Bull', 2);
            addLine(st.down, INDICATOR_STYLES.stDown, 'ST Bear', 2);
        }
        if (ind.vwap) addLine(calcVWAP(candles, tfCfg.intraday), INDICATOR_STYLES.vwap, 'VWAP', 1.6);

        const chartsToSync = [mainChart];

        if (ind.rsi && rsiEl) {
            const rsiChart = LWC.createChart(rsiEl, baseOpts(rsiEl, !ind.macd));
            STATE.modal.rsiChart = rsiChart;
            const rsiSeries = rsiChart.addSeries(LWC.LineSeries, {
                color: INDICATOR_STYLES.rsi,
                lineWidth: 1.6,
                priceLineVisible: false,
                lastValueVisible: true,
                title: 'RSI 14'
            });
            rsiSeries.setData(calcRSI(candles, 14));
            rsiSeries.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.6)', lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true });
            rsiSeries.createPriceLine({ price: 30, color: 'rgba(34,197,94,0.6)', lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true });
            chartsToSync.push(rsiChart);
        }

        if (ind.macd && macdEl) {
            const macdChart = LWC.createChart(macdEl, baseOpts(macdEl, true));
            STATE.modal.macdChart = macdChart;
            const mData = calcMACD(candles, 12, 26, 9);
            const hSeries = macdChart.addSeries(LWC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
            hSeries.setData(mData.hist);
            const mSeries = macdChart.addSeries(LWC.LineSeries, { color: INDICATOR_STYLES.macd, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true, title: 'MACD' });
            mSeries.setData(mData.macd);
            const sSeries = macdChart.addSeries(LWC.LineSeries, { color: INDICATOR_STYLES.macdSignal, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true, title: 'Signal' });
            sSeries.setData(mData.sig);
            chartsToSync.push(macdChart);
        }

        // Sync visible time range across main + sub-panes
        if (chartsToSync.length > 1) {
            chartsToSync.forEach(src => {
                src.timeScale().subscribeVisibleLogicalRangeChange(range => {
                    if (!range || STATE.modal.syncLock) return;
                    STATE.modal.syncLock = true;
                    chartsToSync.forEach(dst => {
                        if (dst !== src) {
                            try { dst.timeScale().setVisibleLogicalRange(range); } catch (_) {}
                        }
                    });
                    STATE.modal.syncLock = false;
                });
            });
        }

        mainChart.timeScale().fitContent();
        chartsToSync.slice(1).forEach(c => {
            try {
                const r = mainChart.timeScale().getVisibleLogicalRange();
                if (r) c.timeScale().setVisibleLogicalRange(r);
            } catch (_) {}
        });

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                if (STATE.modal.mainChart && mainEl.clientWidth > 0) {
                    STATE.modal.mainChart.applyOptions({ width: mainEl.clientWidth, height: mainEl.clientHeight });
                }
                if (STATE.modal.rsiChart && rsiEl && rsiEl.clientWidth > 0) {
                    STATE.modal.rsiChart.applyOptions({ width: rsiEl.clientWidth, height: rsiEl.clientHeight });
                }
                if (STATE.modal.macdChart && macdEl && macdEl.clientWidth > 0) {
                    STATE.modal.macdChart.applyOptions({ width: macdEl.clientWidth, height: macdEl.clientHeight });
                }
            });
            ro.observe(mainEl);
            STATE.modal.resizeObs = ro;
        }
    }

    async function loadModalChartData() {
        const m = STATE.modal;
        if (!m.open || !m.symbol) return;
        const seq = ++m.requestSeq;
        const tfCfg = TF_FETCH_MAP[m.tf] || TF_FETCH_MAP['1d'];
        setChartStatus(`Loading ${m.symbol} (${tfCfg.label}) candles...`, false);

        try {
            const url = `/api/yahoo?symbol=${encodeURIComponent(m.symbol + '.NS')}&interval=${encodeURIComponent(tfCfg.interval)}&range=${encodeURIComponent(tfCfg.range)}`;
            const res = await fetch(url, { cache: 'no-store' });
            const json = await res.json();
            if (seq !== m.requestSeq || !m.open) return;
            if (!res.ok || !Array.isArray(json.candles) || json.candles.length === 0) {
                throw new Error(json.error || 'No candles available for this symbol');
            }

            // Ensure strictly ascending unique timestamps for Lightweight Charts
            const byTime = new Map();
            for (const c of json.candles) {
                const t = Number(c.time);
                const o = Number(c.open);
                const h = Number(c.high);
                const l = Number(c.low);
                const cl = Number(c.close);
                if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(cl)) continue;
                byTime.set(t, { time: t, open: o, high: h, low: l, close: cl, volume: Number(c.volume) || 0 });
            }
            m.candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

            const ltpEl = document.getElementById('rf-ldr-mc-ltp');
            const chgEl = document.getElementById('rf-ldr-mc-chg');
            const ltp = Number(json.livePrice) || m.candles[m.candles.length - 1]?.close;
            const prev = Number(json.prevClose);
            if (ltpEl && Number.isFinite(ltp) && ltp > 0) ltpEl.textContent = fmtRs(ltp);
            if (chgEl && Number.isFinite(ltp) && Number.isFinite(prev) && prev > 0) {
                const diff = ltp - prev;
                const pct = (diff / prev) * 100;
                chgEl.textContent = `${fmtSignedRs(diff)} (${fmtSignedPct(pct)})`;
                chgEl.className = `rf-ldr-mc-chg ${diff >= 0 ? 'is-pos' : 'is-neg'}`;
            }

            setChartStatus('');
            renderModalCharts();
        } catch (err) {
            if (seq !== m.requestSeq) return;
            destroyModalCharts();
            setChartStatus(`Chart unavailable for ${m.symbol}: ${err?.message || 'Error'}`, true);
        }
    }

    function openChartModal(symbol) {
        const sym = String(symbol || '').trim().toUpperCase();
        if (!sym) return;
        const modal = document.getElementById('rf-leader-chart-modal');
        if (!modal) return;

        const row = findRowBySymbol(sym);
        STATE.modal.open = true;
        STATE.modal.symbol = sym;
        STATE.modal.row = row;
        STATE.modal.candles = [];

        const symEl = document.getElementById('rf-ldr-mc-sym');
        const nameEl = document.getElementById('rf-ldr-mc-name');
        const ltpEl = document.getElementById('rf-ldr-mc-ltp');
        const chgEl = document.getElementById('rf-ldr-mc-chg');

        if (symEl) symEl.textContent = sym;
        if (nameEl) nameEl.textContent = row?.name && row.name !== sym ? row.name : 'NSE EQ';
        if (ltpEl) ltpEl.textContent = row?.livePrice ? fmtRs(row.livePrice) : '--';
        if (chgEl) {
            if (row && Number.isFinite(Number(row.gainPct))) {
                const cls = Number(row.gainPct) >= 0 ? 'is-pos' : 'is-neg';
                chgEl.textContent = `${fmtSignedRs(row.gain)} (${fmtSignedPct(row.gainPct)})`;
                chgEl.className = `rf-ldr-mc-chg ${cls}`;
            } else {
                chgEl.textContent = '';
                chgEl.className = 'rf-ldr-mc-chg';
            }
        }

        renderModalStats(row);
        syncIndicatorButtonsUI();
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';

        loadModalChartData();
    }

    function closeChartModal() {
        const modal = document.getElementById('rf-leader-chart-modal');
        STATE.modal.open = false;
        STATE.modal.requestSeq++;
        destroyModalCharts();
        if (modal) modal.classList.add('hidden');
        document.body.style.overflow = '';
    }

    function bindUI() {
        if (uiBound) return;
        uiBound = true;

        const tabsWrap = document.getElementById('rf-ldr-tabs');
        if (tabsWrap) {
            tabsWrap.addEventListener('click', (e) => {
                const btn = e.target.closest('.rf-ldr-tab[data-ldr-tab]');
                if (!btn) return;
                const tab = btn.getAttribute('data-ldr-tab');
                if (!tab || !TAB_META[tab] || tab === STATE.activeTab) return;
                STATE.activeTab = tab;
                STATE.sortKey = null;
                STATE.sortDir = 'desc';
                updateMetaAndCounts();
                renderTable();
                refreshVisibleLivePrices(false);
            });
        }

        const searchEl = document.getElementById('rf-ldr-search');
        if (searchEl) {
            let sTimer = null;
            searchEl.addEventListener('input', () => {
                clearTimeout(sTimer);
                sTimer = setTimeout(() => {
                    STATE.searchQuery = searchEl.value || '';
                    renderTable();
                }, 120);
            });
        }

        const refreshBtn = document.getElementById('rf-ldr-refresh-btn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => fetchLeaders(true));
        }

        const thead = document.getElementById('rf-ldr-thead');
        if (thead) {
            thead.addEventListener('click', (e) => {
                const th = e.target.closest('th[data-sort]');
                if (!th) return;
                const key = th.getAttribute('data-sort');
                const curKey = STATE.sortKey || TAB_META[STATE.activeTab]?.defaultSort || 'gainPct';
                if (curKey === key) {
                    STATE.sortDir = STATE.sortDir === 'desc' ? 'asc' : 'desc';
                } else {
                    STATE.sortKey = key;
                    STATE.sortDir = key === 'symbol' ? 'asc' : 'desc';
                }
                renderTable();
            });
        }

        const tbody = document.getElementById('rf-ldr-tbody');
        if (tbody) {
            tbody.addEventListener('click', (e) => {
                const tr = e.target.closest('tr.rf-ldr-row[data-sym]');
                if (!tr) return;
                openChartModal(tr.getAttribute('data-sym'));
            });
        }

        const spotEl = document.getElementById('rf-ldr-spotlight');
        if (spotEl) {
            spotEl.addEventListener('click', (e) => {
                const card = e.target.closest('.rf-ldr-spot-card[data-sym]');
                if (!card) return;
                openChartModal(card.getAttribute('data-sym'));
            });
        }

        const limitGroup = document.getElementById('rf-ldr-limit-group');
        if (limitGroup) {
            limitGroup.addEventListener('click', (e) => {
                const btn = e.target.closest('.rf-ldr-limit-btn[data-limit]');
                if (!btn) return;
                const val = btn.getAttribute('data-limit');
                STATE.rowLimit = val === 'all' ? 'all' : (Number(val) || 15);
                updateMetaAndCounts();
                renderTable();
            });
        }

        const modal = document.getElementById('rf-leader-chart-modal');
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target.closest('[data-ldr-close="1"]')) {
                    closeChartModal();
                }
            });
        }

        const tfGroup = document.getElementById('rf-ldr-tf-group');
        if (tfGroup) {
            tfGroup.addEventListener('click', (e) => {
                const btn = e.target.closest('.rf-ldr-tf-btn[data-tf]');
                if (!btn) return;
                const tf = btn.getAttribute('data-tf');
                if (!tf || !TF_FETCH_MAP[tf] || tf === STATE.modal.tf) return;
                STATE.modal.tf = tf;
                syncIndicatorButtonsUI();
                loadModalChartData();
            });
        }

        const indGroup = document.getElementById('rf-ldr-ind-group');
        if (indGroup) {
            indGroup.addEventListener('click', (e) => {
                const btn = e.target.closest('.rf-ldr-ind-btn[data-ind]');
                if (!btn) return;
                const key = btn.getAttribute('data-ind');
                if (!key || !(key in STATE.modal.indicators)) return;
                STATE.modal.indicators[key] = !STATE.modal.indicators[key];
                syncIndicatorButtonsUI();
                if (STATE.modal.candles.length > 0) {
                    renderModalCharts();
                }
            });
        }

        const fullBtn = document.getElementById('rf-ldr-mc-full-btn');
        if (fullBtn) {
            fullBtn.addEventListener('click', () => {
                if (!STATE.modal.symbol) return;
                const tf = STATE.modal.tf;
                const mappedTf = tf === '1d' ? '1y' : (tf === '1w' ? '5y' : tf);
                if (typeof window.openCandleChartFullscreenTab === 'function') {
                    window.openCandleChartFullscreenTab(STATE.modal.symbol, mappedTf);
                }
            });
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && STATE.modal.open) {
                closeChartModal();
            }
        });
    }

    function onTabOpen() {
        bindUI();
        ensureLiveTimer();
        const stale = !STATE.data || (Date.now() - STATE.lastFetchedAt) > 2 * 60 * 1000;
        if (stale) {
            fetchLeaders(false);
        } else {
            updateMetaAndCounts();
            renderTable();
            refreshVisibleLivePrices(false);
        }
    }

    window.RfLeaders = {
        onTabOpen,
        refresh: () => fetchLeaders(true),
        refreshVisibleLivePrices,
        openChartModal,
        closeChartModal
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            bindUI();
            if (isTabVisible()) onTabOpen();
        });
    } else {
        bindUI();
        if (isTabVisible()) onTabOpen();
    }
})();
