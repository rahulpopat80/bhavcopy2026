// =========================================================================
// Fullscreen Option Strike Chart Modal (Double-Click from Master Hub)
// - Opens exact CE/PE strike-rate chart on dblclick of any Unified Live
//   Signals & Notification Feed row.
// - Pressing Escape (or clicking Close) returns to the exact same screen.
// - All overlay indicators can be Shown / Hidden; DEFAULT = HIDDEN.
// - SuperTrend UP (▲) & DOWN (▼) arrows are displayed directly on candles.
// - Respects Market-Hours Freeze (never mutates closed/expired LTPs).
// =========================================================================
(function () {
    'use strict';

    const POLL_MS = 12000;
    const TF_RANGE_MAP = {
        '1m': '1d',
        '3m': '3d',
        '5m': '5d',
        '15m': '10d',
        '1h': '1mo'
    };

    const state = {
        isOpen: false,
        signal: null,
        timeframe: '5m',
        chartMode: 'option', // 'option' (default strike rate CE/PE) | 'spot'
        indicatorsVisible: false, // DEFAULT = HIDDEN per user request!
        showStArrows: true, // SuperTrend UP/DOWN arrows always shown by default
        individual: {
            stLine: true,
            vwap: true,
            ema5: true,
            ema9: true,
            ema13: true,
            ema21: true,
            orb: true,
            volume: true,
            levels: true
        },
        spotCandles: [],
        activeCandles: [],
        computed: null,
        liveIv: null,
        chart: null,
        series: {},
        markersPlugin: null,
        priceLines: [],
        resizeObs: null,
        pollTimer: null,
        overlayRaf: null,
        prevScrollY: 0,
        prevOverflow: '',
        returnTab: '',
        drag: {
            entryBoxPos: null,    // { x, y } px relative to canvas wrap
            exitBoxPos: null,     // { x, y } px relative to canvas wrap
            entryBarIdx: null,    // optional candle index override
            exitBarIdx: null,     // optional candle index override
            active: null          // { kind: 'entryBox'|'exitBox'|'entryLine'|'exitLine', ... }
        },
        lastHoverBar: null,
        lastMarkerCoords: null
    };

    function getEng() { return window.StrikeChartEngine; }
    function getMhEng() { return window.MasterHubEngine; }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function fmtPrice(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtSignedInr(v) {
        const n = Math.round(Number(v) || 0);
        return `${n > 0 ? '+' : (n < 0 ? '-' : '')}₹${Math.abs(n).toLocaleString('en-IN')}`;
    }

    function isLightMode() {
        return document.body.classList.contains('light-mode') || document.documentElement.getAttribute('data-theme') === 'light';
    }

    function getPalette() {
        const light = isLightMode();
        return {
            bg: light ? '#ffffff' : '#090e1a',
            text: light ? '#1e293b' : '#cbd5e1',
            grid: light ? 'rgba(148, 163, 184, 0.22)' : 'rgba(51, 65, 85, 0.35)',
            border: light ? '#cbd5e1' : '#1e293b',
            up: light ? '#059669' : '#22c55e',
            down: light ? '#dc2626' : '#ef4444',
            upVol: light ? 'rgba(5, 150, 105, 0.32)' : 'rgba(34, 197, 94, 0.34)',
            downVol: light ? 'rgba(220, 38, 38, 0.32)' : 'rgba(239, 68, 68, 0.34)'
        };
    }

    function ensureModalDom() {
        let el = document.getElementById('mh-strike-chart-modal');
        if (el) return el;
        el = document.createElement('div');
        el.id = 'mh-strike-chart-modal';
        el.className = 'mh-sc-modal hidden';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-label', 'Option Strike Fullscreen Chart');
        el.innerHTML = `
            <div class="mh-sc-header">
                <div class="mh-sc-title-wrap">
                    <span id="mh-sc-tab-badge" class="mh-seg-badge is-index">INDEX</span>
                    <span id="mh-sc-intra-badge" class="mh-intraday-badge hidden">INTRADAY</span>
                    <h2 id="mh-sc-title" class="mh-sc-title">--</h2>
                    <span id="mh-sc-side-pill" class="mh-side-pill is-ce">CE</span>
                    <span id="mh-sc-mkt-badge" class="mh-sc-mkt-badge">LIVE</span>
                </div>
                <div class="mh-sc-stats" id="mh-sc-stats"></div>
                <button type="button" id="mh-sc-close-btn" class="mh-sc-close-btn" aria-label="Close chart (Escape)">
                    <i class="fa-solid fa-xmark" aria-hidden="true"></i> ESC · Close
                </button>
            </div>
            <div class="mh-sc-toolbar">
                <div class="mh-sc-group" role="group" aria-label="Chart Mode">
                    <button type="button" class="mh-sc-btn active" data-sc-mode="option">Option Strike (CE/PE)</button>
                    <button type="button" class="mh-sc-btn" data-sc-mode="spot">Underlying Spot</button>
                </div>
                <div class="mh-sc-group" role="group" aria-label="Timeframe">
                    <button type="button" class="mh-sc-btn" data-sc-tf="1m">1m</button>
                    <button type="button" class="mh-sc-btn" data-sc-tf="3m">3m</button>
                    <button type="button" class="mh-sc-btn active" data-sc-tf="5m">5m</button>
                    <button type="button" class="mh-sc-btn" data-sc-tf="15m">15m</button>
                    <button type="button" class="mh-sc-btn" data-sc-tf="1h">1h</button>
                </div>
                <div class="mh-sc-group" role="group" aria-label="Indicator Controls">
                    <button type="button" id="mh-sc-arrows-btn" class="mh-sc-btn is-arrows active" aria-pressed="true" title="Show/Hide SuperTrend Up & Down Arrows">
                        <span class="mh-sc-arrow-dot-up">▲</span><span class="mh-sc-arrow-dot-dn">▼</span> ST Arrows: ON
                    </button>
                    <button type="button" id="mh-sc-ind-toggle-btn" class="mh-sc-btn is-ind-toggle" aria-pressed="false" title="Show or Hide all overlay indicators (Default: Hidden)">
                        <i class="fa-solid fa-eye-slash" aria-hidden="true"></i> Indicators: HIDDEN
                    </button>
                </div>
                <button type="button" id="mh-sc-reset-markers-btn" class="mh-sc-btn mh-sc-reset-btn hidden" title="Reset moved suggestion boxes and lines">
                    <i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Reset Markers
                </button>
                <div id="mh-sc-readout" class="mh-sc-readout"></div>
            </div>
            <div id="mh-sc-ind-bar" class="mh-sc-ind-bar hidden" role="group" aria-label="Individual Indicators">
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="stLine" checked><span class="sw" style="background:#22c55e"></span>SuperTrend Line</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="vwap" checked><span class="sw" style="background:#eab308"></span>VWAP</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="ema5" checked><span class="sw" style="background:#38bdf8"></span>EMA 5</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="ema9" checked><span class="sw" style="background:#a78bfa"></span>EMA 9</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="ema13" checked><span class="sw" style="background:#fb923c"></span>EMA 13</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="ema21" checked><span class="sw" style="background:#f472b6"></span>EMA 21</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="orb" checked><span class="sw" style="background:#06b6d4"></span>15m ORB</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="volume" checked><span class="sw" style="background:#64748b"></span>Vol + SMA20</label>
                <label class="mh-sc-chip"><input type="checkbox" data-sc-ind="levels" checked><span class="sw" style="background:#f59e0b"></span>Entry / T1 / T2 / SL</label>
            </div>
            <div class="mh-sc-canvas-wrap" id="mh-sc-canvas-wrap">
                <div id="mh-sc-ohlc-bar" class="mh-sc-ohlc-bar" aria-live="polite"></div>
                <div id="mh-sc-chart-host" class="mh-sc-chart-host"></div>
                <div id="mh-sc-trade-overlay" class="mh-sc-trade-overlay hidden">
                    <svg id="mh-sc-trade-svg" class="mh-sc-trade-svg"></svg>
                    <div id="mh-sc-line-entry" class="mh-sc-line-handle is-entry hidden" role="slider" aria-label="Move entry marker line" title="Drag left/right to move Entry candle line">
                        <span class="mh-sc-line-cap">⋮ ENTRY</span>
                    </div>
                    <div id="mh-sc-line-exit" class="mh-sc-line-handle is-exit hidden" role="slider" aria-label="Move exit marker line" title="Drag left/right to move Target/SL candle line">
                        <span class="mh-sc-line-cap">⋮ EXIT</span>
                    </div>
                    <div id="mh-sc-sugg-entry" class="mh-sc-sugg-box is-entry hidden" title="Drag to move suggestion box"></div>
                    <div id="mh-sc-sugg-exit" class="mh-sc-sugg-box is-exit hidden" title="Drag to move suggestion box"></div>
                </div>
                <div id="mh-sc-status" class="mh-sc-status hidden"></div>
            </div>
        `;
        document.body.appendChild(el);
        bindModalEvents(el);
        bindOverlayDragEvents(el);
        return el;
    }

    function bindModalEvents(modal) {
        modal.querySelector('#mh-sc-close-btn')?.addEventListener('click', closeChart);

        modal.querySelectorAll('button[data-sc-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.scMode === 'spot' ? 'spot' : 'option';
                if (state.chartMode === mode) return;
                state.chartMode = mode;
                modal.querySelectorAll('button[data-sc-mode]').forEach(b => b.classList.toggle('active', b === btn));
                rebuildChartSeries();
            });
        });

        modal.querySelectorAll('button[data-sc-tf]').forEach(btn => {
            btn.addEventListener('click', () => {
                const tf = btn.dataset.scTf || '5m';
                if (state.timeframe === tf) return;
                state.timeframe = tf;
                modal.querySelectorAll('button[data-sc-tf]').forEach(b => b.classList.toggle('active', b === btn));
                loadChartData(false);
            });
        });

        modal.querySelector('#mh-sc-arrows-btn')?.addEventListener('click', () => {
            state.showStArrows = !state.showStArrows;
            syncToggleButtons();
            applyMarkers();
        });

        modal.querySelector('#mh-sc-ind-toggle-btn')?.addEventListener('click', () => {
            state.indicatorsVisible = !state.indicatorsVisible;
            syncToggleButtons();
            applyIndicatorVisibility();
        });

        modal.querySelectorAll('input[data-sc-ind]').forEach(chk => {
            chk.addEventListener('change', () => {
                const key = chk.dataset.scInd;
                if (key && key in state.individual) {
                    state.individual[key] = chk.checked;
                    applyIndicatorVisibility();
                }
            });
        });

        modal.querySelector('#mh-sc-reset-markers-btn')?.addEventListener('click', resetDragPositions);

        // Escape key closes fullscreen chart and returns cleanly to exact previous screen
        window.addEventListener('keydown', (ev) => {
            if (!state.isOpen) return;
            if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                closeChart();
            }
        }, true);
    }

    function resetDragPositions() {
        state.drag.entryBoxPos = null;
        state.drag.exitBoxPos = null;
        state.drag.entryBarIdx = null;
        state.drag.exitBarIdx = null;
        state.drag.active = null;
        syncResetButton();
        scheduleTradeOverlay();
    }

    function hasAnyDragOffset() {
        const d = state.drag;
        return Boolean(d.entryBoxPos || d.exitBoxPos || d.entryBarIdx !== null || d.exitBarIdx !== null);
    }

    function syncResetButton() {
        const btn = document.getElementById('mh-sc-reset-markers-btn');
        if (btn) btn.classList.toggle('hidden', !hasAnyDragOffset());
    }

    function formatBarDateTimeIst(unixSec) {
        const s = Number(unixSec);
        if (!Number.isFinite(s) || s <= 0) return '--';
        const d = new Date(s * 1000);
        return d.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        }).toUpperCase();
    }

    function renderOhlcBar(bar) {
        const el = document.getElementById('mh-sc-ohlc-bar');
        const sig = state.signal;
        if (!el || !sig) return;
        const targetBar = bar || (state.activeCandles.length ? state.activeCandles[state.activeCandles.length - 1] : null);
        if (!targetBar) {
            el.innerHTML = '';
            return;
        }
        const o = Number(targetBar.open);
        const h = Number(targetBar.high);
        const l = Number(targetBar.low);
        const c = Number(targetBar.close);
        const vol = Number(targetBar.volume) || 0;
        const diff = c - o;
        const pct = o > 0 ? (diff / o) * 100 : 0;
        const dirCls = diff >= 0 ? 'is-up' : 'is-dn';
        const shortSide = String(sig.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
        const label = state.chartMode === 'spot'
            ? `${sig.symbol || '--'} SPOT`
            : `${sig.symbol || '--'} ${sig.strike || ''} ${shortSide}`;
        const volStr = vol >= 100000 ? `${(vol / 100000).toFixed(2)}L` : (vol >= 1000 ? `${(vol / 1000).toFixed(1)}K` : String(Math.round(vol)));
        el.innerHTML = `
            <span class="mh-sc-ohlc-sym">${esc(label)}</span>
            <span class="mh-sc-ohlc-time">${esc(formatBarDateTimeIst(targetBar.time))}</span>
            <span class="mh-sc-ohlc-kv"><small>O</small> <strong class="${dirCls}">₹${fmtPrice(o)}</strong></span>
            <span class="mh-sc-ohlc-kv"><small>H</small> <strong class="${dirCls}">₹${fmtPrice(h)}</strong></span>
            <span class="mh-sc-ohlc-kv"><small>L</small> <strong class="${dirCls}">₹${fmtPrice(l)}</strong></span>
            <span class="mh-sc-ohlc-kv"><small>C</small> <strong class="${dirCls}">₹${fmtPrice(c)}</strong></span>
            <span class="mh-sc-ohlc-chg ${dirCls}">${diff >= 0 ? '+' : '-'}₹${fmtPrice(Math.abs(diff))} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)</span>
            ${vol > 0 ? `<span class="mh-sc-ohlc-vol"><small>V</small> ${esc(volStr)}</span>` : ''}
        `;
    }

    function bindOverlayDragEvents(modal) {
        const wrap = modal.querySelector('#mh-sc-canvas-wrap');
        const eBox = modal.querySelector('#mh-sc-sugg-entry');
        const xBox = modal.querySelector('#mh-sc-sugg-exit');
        const eLine = modal.querySelector('#mh-sc-line-entry');
        const xLine = modal.querySelector('#mh-sc-line-exit');
        if (!wrap) return;

        const startDrag = (kind, el) => (ev) => {
            if (ev.target && ev.target.closest('button, input, select')) return;
            if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
            ev.preventDefault();
            ev.stopPropagation();
            const rect = wrap.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            state.drag.active = {
                kind,
                el,
                pointerId: ev.pointerId,
                startX: ev.clientX,
                startY: ev.clientY,
                originLeft: elRect.left - rect.left,
                originTop: elRect.top - rect.top
            };
            el.classList.add('is-dragging');
            try { el.setPointerCapture(ev.pointerId); } catch (_) {}
        };

        if (eBox) eBox.addEventListener('pointerdown', startDrag('entryBox', eBox));
        if (xBox) xBox.addEventListener('pointerdown', startDrag('exitBox', xBox));
        if (eLine) eLine.addEventListener('pointerdown', startDrag('entryLine', eLine));
        if (xLine) xLine.addEventListener('pointerdown', startDrag('exitLine', xLine));

        const onMove = (ev) => {
            const act = state.drag.active;
            if (!act || !state.isOpen) return;
            ev.preventDefault();
            ev.stopPropagation();
            const host = document.getElementById('mh-sc-chart-host');
            const rect = wrap.getBoundingClientRect();
            const plotW = Math.max(120, (host?.clientWidth || rect.width) - 66);
            const plotH = Math.max(120, (host?.clientHeight || rect.height) - 30);

            if (act.kind === 'entryBox' || act.kind === 'exitBox') {
                const bw = act.el.offsetWidth || 180;
                const bh = act.el.offsetHeight || 96;
                const nx = Math.max(8, Math.min(plotW - bw - 8, act.originLeft + (ev.clientX - act.startX)));
                const ny = Math.max(8, Math.min(plotH - bh - 8, act.originTop + (ev.clientY - act.startY)));
                if (act.kind === 'entryBox') state.drag.entryBoxPos = { x: nx, y: ny };
                else state.drag.exitBoxPos = { x: nx, y: ny };
                syncResetButton();
                scheduleTradeOverlay();
                return;
            }

            if ((act.kind === 'entryLine' || act.kind === 'exitLine') && state.chart && state.activeCandles.length) {
                const localX = Math.max(0, Math.min(plotW, ev.clientX - rect.left));
                const logical = state.chart.timeScale().coordinateToLogical(localX);
                if (Number.isFinite(logical)) {
                    const idx = Math.max(0, Math.min(state.activeCandles.length - 1, Math.round(logical)));
                    if (act.kind === 'entryLine') state.drag.entryBarIdx = idx;
                    else state.drag.exitBarIdx = idx;
                    renderOhlcBar(state.activeCandles[idx]);
                    syncResetButton();
                    scheduleTradeOverlay();
                }
            }
        };

        const endDrag = () => {
            const act = state.drag.active;
            if (!act) return;
            act.el.classList.remove('is-dragging');
            try { act.el.releasePointerCapture(act.pointerId); } catch (_) {}
            state.drag.active = null;
        };

        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', endDrag);
        window.addEventListener('pointercancel', endDrag);
    }

    function syncToggleButtons() {
        const modal = document.getElementById('mh-strike-chart-modal');
        if (!modal) return;
        const indBtn = modal.querySelector('#mh-sc-ind-toggle-btn');
        const indBar = modal.querySelector('#mh-sc-ind-bar');
        const arrowsBtn = modal.querySelector('#mh-sc-arrows-btn');

        if (indBtn) {
            indBtn.classList.toggle('active', state.indicatorsVisible);
            indBtn.setAttribute('aria-pressed', state.indicatorsVisible ? 'true' : 'false');
            indBtn.innerHTML = state.indicatorsVisible
                ? '<i class="fa-solid fa-eye" aria-hidden="true"></i> Indicators: SHOWN'
                : '<i class="fa-solid fa-eye-slash" aria-hidden="true"></i> Indicators: HIDDEN';
        }
        if (indBar) indBar.classList.toggle('hidden', !state.indicatorsVisible);

        if (arrowsBtn) {
            arrowsBtn.classList.toggle('active', state.showStArrows);
            arrowsBtn.setAttribute('aria-pressed', state.showStArrows ? 'true' : 'false');
            arrowsBtn.innerHTML = `<span class="mh-sc-arrow-dot-up">▲</span><span class="mh-sc-arrow-dot-dn">▼</span> ST Arrows: ${state.showStArrows ? 'ON' : 'OFF'}`;
        }
    }

    function renderHeader() {
        const sig = state.signal;
        if (!sig) return;
        const mhEng = getMhEng();
        const now = Date.now();
        const mktOpen = !mhEng || (mhEng.isSegmentMarketOpen(sig.segment, now) && !mhEng.isContractExpired(sig.expiryTag, now));
        const isIntra = Boolean(sig.isIntraday || String(sig.tradeType || '').toUpperCase() === 'INTRADAY');
        const shortSide = String(sig.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';

        const tabBadge = document.getElementById('mh-sc-tab-badge');
        if (tabBadge) {
            const isOther = String(sig.segment || '').toUpperCase() === 'OTHER_EQUITY' || String(sig.moduleLabel || '').toUpperCase().includes('OTHER EQUIT');
            tabBadge.textContent = isOther ? 'OTHER EQ' : (sig.segment || 'INDEX');
            tabBadge.className = `mh-seg-badge ${isOther ? 'is-other-eq' : (sig.segment === 'MCX' ? 'is-mcx' : (sig.segment === 'EQUITY' ? 'is-equity' : 'is-index'))}`;
        }
        const intraBadge = document.getElementById('mh-sc-intra-badge');
        if (intraBadge) intraBadge.classList.toggle('hidden', !isIntra);

        const titleEl = document.getElementById('mh-sc-title');
        if (titleEl) {
            titleEl.textContent = `${sig.symbol || '--'} ${sig.strike || ''} ${shortSide} · ${sig.expiryTag || ''}`.trim();
        }
        const sidePill = document.getElementById('mh-sc-side-pill');
        if (sidePill) {
            sidePill.textContent = shortSide;
            sidePill.className = `mh-side-pill ${shortSide === 'PE' ? 'is-pe' : 'is-ce'}`;
        }
        const isFrozen = Boolean(mhEng && typeof mhEng.isLtpFrozen === 'function' && mhEng.isLtpFrozen(sig));
        const mktBadge = document.getElementById('mh-sc-mkt-badge');
        if (mktBadge) {
            mktBadge.textContent = isFrozen ? 'TGT 2 HIT · LTP FROZEN' : (mktOpen ? 'LIVE' : 'MARKET CLOSED · FROZEN');
            mktBadge.className = `mh-sc-mkt-badge ${isFrozen ? 'is-frozen' : (mktOpen ? 'is-live' : 'is-closed')}`;
        }

        const statsEl = document.getElementById('mh-sc-stats');
        if (statsEl) {
            const pnl = Number(sig.pnl) || 0;
            const chg = Number(sig.changePct) || 0;
            const pnlCls = pnl > 0 ? 'is-pos' : (pnl < 0 ? 'is-neg' : '');
            const chgCls = chg > 0 ? 'is-pos' : (chg < 0 ? 'is-neg' : '');
            const isOver = mhEng && mhEng.isContractOver(sig);
            const durLabel = (isOver && mhEng && typeof mhEng.formatDurationLabel === 'function')
                ? mhEng.formatDurationLabel(sig.timestampMs, sig.settledAtMs)
                : '';
            statsEl.innerHTML = `
                <span><small>ENTRY</small> ₹${fmtPrice(sig.entry)}</span>
                <span><small>LTP</small> <strong>₹${fmtPrice(sig.liveLtp)}</strong></span>
                <span class="${pnlCls}"><small>P/L</small> ${fmtSignedInr(pnl)}</span>
                <span class="${chgCls}"><small>CHG</small> ${chg > 0 ? '+' : ''}${chg.toFixed(2)}%</span>
                <span class="is-t1"><small>T1</small> ₹${fmtPrice(sig.target1)}</span>
                <span class="is-t2"><small>T2</small> ₹${fmtPrice(sig.target2)}</span>
                <span class="is-sl"><small>SL</small> ₹${fmtPrice(sig.sl)}</span>
                <span><small>LOT</small> ${esc(sig.lotSize || '--')}</span>
                ${durLabel ? `<span class="mh-dur-badge"><small>DONE</small> ⏱ ${esc(durLabel)}</span>` : ''}
            `;
        }
    }

    function clearPriceLines() {
        const cSeries = state.series.candles;
        if (cSeries && state.priceLines.length) {
            for (const pl of state.priceLines) {
                try { cSeries.removePriceLine(pl); } catch (_) {}
            }
        }
        state.priceLines = [];
    }

    function applyPriceLines() {
        clearPriceLines();
        const cSeries = state.series.candles;
        const sig = state.signal;
        if (!cSeries || !sig || state.chartMode !== 'option') return;
        if (!state.indicatorsVisible || !state.individual.levels) return;

        const defs = [
            { price: Number(sig.entry), title: 'ENTRY', color: '#f59e0b', style: 2 },
            { price: Number(sig.target1), title: 'T1', color: '#38bdf8', style: 2 },
            { price: Number(sig.target2), title: 'T2', color: '#22c55e', style: 2 },
            { price: Number(sig.sl), title: 'SL', color: '#ef4444', style: 2 }
        ];
        for (const d of defs) {
            if (!Number.isFinite(d.price) || d.price <= 0) continue;
            try {
                const pl = cSeries.createPriceLine({
                    price: d.price,
                    color: d.color,
                    lineWidth: 1,
                    lineStyle: d.style,
                    axisLabelVisible: true,
                    title: d.title
                });
                state.priceLines.push(pl);
            } catch (_) {}
        }
    }

    function applyMarkers() {
        const eng = getEng();
        if (!state.markersPlugin || !eng) return;
        if (!state.showStArrows || !state.computed || !state.computed.supertrend) {
            try { state.markersPlugin.setMarkers([]); } catch (_) {}
            return;
        }
        const markers = eng.buildSupertrendArrowMarkers(state.computed.supertrend.signals, {
            upColor: '#22c55e',
            downColor: '#ef4444',
            showLabels: false
        });
        try { state.markersPlugin.setMarkers(markers); } catch (_) {}
    }

    function applyIndicatorVisibility() {
        const showAll = state.indicatorsVisible;
        const ind = state.individual;
        const map = {
            stUp: showAll && ind.stLine,
            stDown: showAll && ind.stLine,
            vwap: showAll && ind.vwap,
            ema5: showAll && ind.ema5,
            ema9: showAll && ind.ema9,
            ema13: showAll && ind.ema13,
            ema21: showAll && ind.ema21,
            orbHigh: showAll && ind.orb,
            orbLow: showAll && ind.orb,
            volume: showAll && ind.volume,
            volSma: showAll && ind.volume
        };
        for (const [k, visible] of Object.entries(map)) {
            const s = state.series[k];
            if (s && typeof s.applyOptions === 'function') {
                try { s.applyOptions({ visible: Boolean(visible) }); } catch (_) {}
            }
        }
        applyPriceLines();
        applyMarkers();
    }

    function toLinePoints(candles, arr) {
        const out = [];
        for (let i = 0; i < candles.length; i++) {
            const v = arr[i];
            if (Number.isFinite(v)) out.push({ time: candles[i].time, value: v });
        }
        return out;
    }

    function hideTradeOverlay() {
        const ov = document.getElementById('mh-sc-trade-overlay');
        if (ov) ov.classList.add('hidden');
        const svg = document.getElementById('mh-sc-trade-svg');
        if (svg) svg.innerHTML = '';
        ['mh-sc-sugg-entry', 'mh-sc-sugg-exit', 'mh-sc-line-entry', 'mh-sc-line-exit'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.classList.add('hidden');
        });
    }

    function scheduleTradeOverlay() {
        if (state.overlayRaf) return;
        state.overlayRaf = requestAnimationFrame(() => {
            state.overlayRaf = null;
            updateTradeOverlay();
        });
    }

    function closestBoxAnchor(boxRect, px, py) {
        const cx = boxRect.x + boxRect.w * 0.5;
        const cy = boxRect.y + boxRect.h * 0.5;
        const left = boxRect.x;
        const right = boxRect.x + boxRect.w;
        const top = boxRect.y;
        const bottom = boxRect.y + boxRect.h;
        // Clamp point to box edges for crisp clean leader line connection
        if (px < left) return { x: left, y: Math.max(top + 8, Math.min(bottom - 8, cy)) };
        if (px > right) return { x: right, y: Math.max(top + 8, Math.min(bottom - 8, cy)) };
        if (py < top) return { x: Math.max(left + 12, Math.min(right - 12, cx)), y: top };
        return { x: Math.max(left + 12, Math.min(right - 12, cx)), y: bottom };
    }

    function rectsOverlap(a, b, pad = 10) {
        return !(
            a.x + a.w + pad < b.x ||
            b.x + b.w + pad < a.x ||
            a.y + a.h + pad < b.y ||
            b.y + b.h + pad < a.y
        );
    }

    function buildPnlMeta(sig, entryPx, exitPx) {
        const lot = Number(sig.lotSize) || 1;
        const refEntry = Number(entryPx) || 0;
        const refExit = Number(exitPx) || 0;
        const rawPnl = refEntry > 0 && refExit > 0 ? (refExit - refEntry) * lot : (Number(sig.pnl) || 0);
        const rawPct = refEntry > 0 && refExit > 0 ? ((refExit - refEntry) / refEntry) * 100 : (Number(sig.changePct) || 0);
        const cls = rawPnl > 0 ? 'is-pos' : (rawPnl < 0 ? 'is-neg' : '');
        const pctStr = `${rawPct > 0 ? '+' : ''}${rawPct.toFixed(2)}%`;
        return { pnl: rawPnl, pct: rawPct, cls, text: `${fmtSignedInr(rawPnl)} (${pctStr})` };
    }

    function updateTradeOverlay() {
        const eng = getEng();
        const ov = document.getElementById('mh-sc-trade-overlay');
        const svg = document.getElementById('mh-sc-trade-svg');
        const eBox = document.getElementById('mh-sc-sugg-entry');
        const xBox = document.getElementById('mh-sc-sugg-exit');
        const eLine = document.getElementById('mh-sc-line-entry');
        const xLine = document.getElementById('mh-sc-line-exit');
        const host = document.getElementById('mh-sc-chart-host');
        if (!ov || !svg || !eBox || !xBox || !host || !state.chart || !state.series.candles || !eng || !state.signal) {
            hideTradeOverlay();
            return;
        }
        if (!state.activeCandles.length || typeof eng.resolveTradeMarkers !== 'function') {
            hideTradeOverlay();
            return;
        }

        const trade = eng.resolveTradeMarkers(state.activeCandles, state.signal, {
            mode: state.chartMode,
            entryBarIdxOverride: state.drag.entryBarIdx,
            exitBarIdxOverride: state.drag.exitBarIdx
        });
        if (!trade || !trade.entry) {
            hideTradeOverlay();
            return;
        }

        const hostW = host.clientWidth || 0;
        const hostH = host.clientHeight || 0;
        let priceScaleW = 64;
        try {
            const psw = state.chart.priceScale('right').width();
            if (Number.isFinite(psw) && psw > 24 && psw < 160) priceScaleW = psw;
        } catch (_) {}
        let timeScaleH = 28;
        try {
            const tsh = state.chart.timeScale().height();
            if (Number.isFinite(tsh) && tsh > 16 && tsh < 80) timeScaleH = tsh;
        } catch (_) {}
        const plotW = Math.max(120, hostW - priceScaleW - 2);
        const plotH = Math.max(120, hostH - timeScaleH - 2);

        const ts = state.chart.timeScale();
        const cSeries = state.series.candles;

        const exRaw = ts.timeToCoordinate(trade.entry.time);
        const eyRaw = cSeries.priceToCoordinate(trade.entry.price);
        const hasEntry = exRaw !== null && eyRaw !== null && Number.isFinite(exRaw) && Number.isFinite(eyRaw)
            && exRaw >= -12 && exRaw <= plotW + 16 && eyRaw >= -12 && eyRaw <= plotH + 12;

        let hasExit = false;
        let xxRaw = null;
        let xyRaw = null;
        if (trade.exit) {
            xxRaw = ts.timeToCoordinate(trade.exit.time);
            xyRaw = cSeries.priceToCoordinate(trade.exit.price);
            hasExit = xxRaw !== null && xyRaw !== null && Number.isFinite(xxRaw) && Number.isFinite(xyRaw)
                && xxRaw >= -12 && xxRaw <= plotW + 16 && xyRaw >= -12 && xyRaw <= plotH + 12;
        }

        if (!hasEntry && !hasExit) {
            hideTradeOverlay();
            return;
        }

        ov.classList.remove('hidden');
        svg.setAttribute('viewBox', `0 0 ${hostW} ${hostH}`);
        svg.setAttribute('width', String(hostW));
        svg.setAttribute('height', String(hostH));

        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const ex = hasEntry ? clamp(exRaw, 6, plotW - 6) : 0;
        const ey = hasEntry ? clamp(eyRaw, 8, plotH - 8) : 0;
        const xx = hasExit ? clamp(xxRaw, 6, plotW - 6) : 0;
        const xy = hasExit ? clamp(xyRaw, 8, plotH - 8) : 0;

        // Position draggable vertical marker line handles
        if (eLine) {
            if (hasEntry) {
                eLine.style.left = `${Math.round(ex)}px`;
                eLine.style.height = `${Math.round(plotH)}px`;
                eLine.classList.remove('hidden');
            } else {
                eLine.classList.add('hidden');
            }
        }
        if (xLine) {
            if (hasExit && trade.exit) {
                xLine.style.left = `${Math.round(xx)}px`;
                xLine.style.height = `${Math.round(plotH)}px`;
                xLine.className = `mh-sc-line-handle is-exit ${trade.exit.tone === 'loss' ? 'is-loss' : (trade.exit.tone === 'sqoff' ? 'is-sqoff' : 'is-win')}`;
                const cap = xLine.querySelector('.mh-sc-line-cap');
                if (cap) {
                    cap.textContent = trade.exit.tone === 'loss' ? '⋮ SL HIT' : (trade.exit.tone === 'sqoff' ? '⋮ SQ-OFF' : '⋮ EXIT');
                    cap.style.top = (hasEntry && Math.abs(xx - ex) < 64) ? '30px' : '8px';
                }
                xLine.classList.remove('hidden');
            } else {
                xLine.classList.add('hidden');
            }
        }

        const sig = state.signal;
        const mhEng = getMhEng();
        const shortSide = String(sig.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
        const strikeTxt = (sig.strike && String(sig.strike) !== '--') ? String(sig.strike) : '';
        const contractTitle = `${sig.symbol || '--'} ${strikeTxt ? `${strikeTxt} ` : ''}${shortSide}`.trim();
        const expTxt = (sig.expiryTag && String(sig.expiryTag) !== '--') ? String(sig.expiryTag) : '';
        const t1Txt = Number(sig.target1) > 0 ? `₹${fmtPrice(sig.target1)}` : '--';
        const t2Txt = Number(sig.target2) > 0 ? `₹${fmtPrice(sig.target2)}` : '--';
        const slTxt = Number(sig.sl) > 0 ? `₹${fmtPrice(sig.sl)}` : '--';
        const entryDisplay = trade.entry.isMoved ? trade.entry.displayPrice : (Number(sig.entry) || trade.entry.displayPrice);
        const exitRefPx = trade.exit
            ? (trade.exit.isMoved ? trade.exit.displayPrice : (Number(sig.liveLtp) > 0 ? Number(sig.liveLtp) : trade.exit.displayPrice))
            : Number(sig.liveLtp);
        const pnlInfo = buildPnlMeta(sig, entryDisplay, exitRefPx);
        const durTxt = (trade.exit && trade.exit.durationText) || trade.entry.durationText || '';
        const light = isLightMode();
        const isFrozen = Boolean(mhEng && typeof mhEng.isLtpFrozen === 'function' && mhEng.isLtpFrozen(sig));
        const statusLabel = trade.exit
            ? (trade.exit.label || sig.resultText || 'COMPLETED')
            : (sig.resultText || 'OPEN');
        const boxTone = trade.exit
            ? (trade.exit.tone === 'loss' ? 'is-loss' : (trade.exit.tone === 'sqoff' ? 'is-sqoff' : 'is-win'))
            : (String(sig.status || '').toUpperCase() === 'TGT_1_HIT' ? 'is-win' : 'is-entry');
        const createdDt = [
            trade.entry.dateText || sig.dateStr || '',
            trade.entry.timeOnlyText || sig.timeStr || ''
        ].filter(Boolean).join(' · ');
        const exitDt = trade.exit
            ? [trade.exit.dateText || '', trade.exit.timeOnlyText || ''].filter(Boolean).join(' · ')
            : '';

        // Single modern elevated Suggestion Box positioned WELL ABOVE candles,
        // connected by TWO crisp lines: Entry (creation) candle AND Exit (completion) candle!
        if (xBox) xBox.classList.add('hidden');
        let eRect = null;
        if (hasEntry || hasExit) {
            eBox.className = `mh-sc-sugg-box mh-sc-sugg-unified ${boxTone}`;
            eBox.innerHTML = `
                <div class="mh-sc-sugg-accent ${boxTone}"></div>
                <div class="mh-sc-sugg-head">
                    <span class="mh-sc-sugg-dot ${boxTone}"></span>
                    <span class="mh-sc-sugg-contract">${esc(contractTitle)}</span>
                    <span class="mh-sc-sugg-side ${shortSide === 'PE' ? 'is-pe' : 'is-ce'}">${esc(shortSide)}</span>
                    <span class="mh-sc-sugg-result ${boxTone}">${esc(statusLabel)}</span>
                    <span class="mh-sc-drag-grip" aria-hidden="true">⋮⋮</span>
                </div>
                <div class="mh-sc-sugg-meta-row">
                    <span class="mh-sc-sugg-dt" title="Suggestion Created Date & Time">
                        <i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(createdDt || '--')}
                    </span>
                    ${expTxt ? `<span class="mh-sc-sugg-exp">${esc(expTxt)}</span>` : ''}
                </div>
                ${exitDt ? `<div class="mh-sc-sugg-meta-sub">Completed: <strong>${esc(exitDt)}</strong>${durTxt ? ` <span class="mh-sc-sugg-dur">⏱ ${esc(durTxt)}</span>` : ''}</div>` : ''}
                <div class="mh-sc-sugg-grid is-four">
                    <div class="mh-sc-tile is-entry-tile rf-entry-has-btns"><span>ENTRY</span><strong class="is-entry-val">${esc(trade.entry.priceText)}</strong>${window.SamcoOrderBridge ? window.SamcoOrderBridge.renderTradeButtons({ symbol: sig.symbol, exchange: sig.exchange || sig.segment || sig.tab, strike: strikeTxt, optionType: shortSide, expiry: expTxt, entry: entryDisplay, sl: sig.sl, target1: sig.target1, target2: sig.target2, liveLtp: exitRefPx, lotSize: sig.lotSize, source: 'Strike Chart' }) : ''}</div>
                    <div class="mh-sc-tile is-t1-tile"><span>TARGET-1</span><strong class="is-t1-val">${esc(t1Txt)}</strong></div>
                    <div class="mh-sc-tile is-t2-tile"><span>TARGET-2</span><strong class="is-t2-val">${esc(t2Txt)}</strong></div>
                    <div class="mh-sc-tile is-sl-tile"><span>SL</span><strong class="is-sl-val">${esc(slTxt)}</strong></div>
                </div>
                <div class="mh-sc-sugg-foot">
                    <span class="mh-sc-sugg-ltp">${isFrozen ? 'Frozen LTP 🔒' : (trade.exit ? 'Exit LTP' : 'Live LTP')}: <strong>₹${fmtPrice(exitRefPx)}</strong></span>
                    <span class="mh-sc-sugg-pnl ${pnlInfo.cls}">P/L ${esc(pnlInfo.text)}</span>
                </div>
            `;
            eBox.classList.remove('hidden');
            const ew = Math.max(292, eBox.offsetWidth || 312);
            const eh = Math.max(122, eBox.offsetHeight || 136);
            if (state.drag.entryBoxPos) {
                eRect = {
                    x: clamp(state.drag.entryBoxPos.x, 8, Math.max(8, plotW - ew - 8)),
                    y: clamp(state.drag.entryBoxPos.y, 44, Math.max(44, plotH - eh - 8)),
                    w: ew,
                    h: eh
                };
            } else {
                // Center above midpoint between creation & completion candles (or above entry candle if OPEN)
                const anchorX = (hasEntry && hasExit) ? ((ex + xx) * 0.5) : (hasEntry ? ex : xx);
                let bx = clamp(anchorX - ew * 0.5, 12, Math.max(12, plotW - ew - 12));

                // Highest candle top across entry/exit span so the suggestion box floats CLEANLY above all candles underneath
                let highestY = hasEntry ? ey : xy;
                if (hasEntry) {
                    const eBarHigh = state.activeCandles[trade.entry.index]?.high;
                    const eHighY = Number.isFinite(eBarHigh) ? state.series.candles.priceToCoordinate(eBarHigh) : null;
                    if (Number.isFinite(eHighY)) highestY = Math.min(highestY, eHighY);
                }
                if (hasExit) {
                    const xBarHigh = state.activeCandles[trade.exit.index]?.high;
                    const xHighY = Number.isFinite(xBarHigh) ? state.series.candles.priceToCoordinate(xBarHigh) : null;
                    if (Number.isFinite(xHighY)) highestY = Math.min(highestY, xHighY);
                    if (hasEntry) {
                        const loI = Math.min(trade.entry.index, trade.exit.index);
                        const hiI = Math.max(trade.entry.index, trade.exit.index);
                        for (let k = loI; k <= hiI; k++) {
                            const bh = state.activeCandles[k]?.high;
                            const hy = Number.isFinite(bh) ? state.series.candles.priceToCoordinate(bh) : null;
                            if (Number.isFinite(hy)) highestY = Math.min(highestY, hy);
                        }
                    }
                }
                // Keep elevated comfortably ABOVE candle high (with clean breathing gap for connector lines)
                let by = highestY - eh - 46;
                if (by < 44) by = 44;
                by = clamp(by, 44, Math.max(44, plotH - eh - 12));
                eRect = { x: bx, y: by, w: ew, h: eh };
            }
            eBox.style.left = `${Math.round(eRect.x)}px`;
            eBox.style.top = `${Math.round(eRect.y)}px`;
        } else {
            eBox.classList.add('hidden');
        }

        const entryColor = light ? '#d97706' : '#f59e0b';
        const exitColor = trade.exit ? trade.exit.color : (light ? '#16a34a' : '#22c55e');
        const parts = [];

        // Subtle vertical candle guide hairlines (aligned with draggable line handles)
        if (hasEntry) {
            parts.push(`<line x1="${ex.toFixed(1)}" y1="22" x2="${ex.toFixed(1)}" y2="${plotH}" stroke="${entryColor}" stroke-opacity="0.42" stroke-width="1.2" stroke-dasharray="4 4" />`);
        }
        if (hasExit) {
            parts.push(`<line x1="${xx.toFixed(1)}" y1="22" x2="${xx.toFixed(1)}" y2="${plotH}" stroke="${exitColor}" stroke-opacity="0.42" stroke-width="1.2" stroke-dasharray="4 4" />`);
        }

        // Direct subtle span line connecting Creation candle -> Completion candle
        if (hasEntry && hasExit) {
            parts.push(`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${xy.toFixed(1)}" stroke="${exitColor}" stroke-opacity="0.18" stroke-width="5" stroke-linecap="round" />`);
            parts.push(`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${xy.toFixed(1)}" stroke="${exitColor}" stroke-opacity="0.7" stroke-width="1.7" stroke-dasharray="5 4" stroke-linecap="round" />`);
            const dist = Math.hypot(xx - ex, xy - ey);
            if (dist > 78 && trade.exit?.durationText) {
                const mx = (ex + xx) * 0.5;
                const my = (ey + xy) * 0.5;
                const pillTxt = `⏱ ${trade.exit.durationText}`;
                const pw = Math.max(64, pillTxt.length * 6.8 + 16);
                const pillFill = light ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.94)';
                const pillTextColor = light ? '#0f172a' : '#f8fafc';
                parts.push(`<rect x="${(mx - pw * 0.5).toFixed(1)}" y="${(my - 11).toFixed(1)}" width="${pw.toFixed(1)}" height="22" rx="11" fill="${pillFill}" stroke="${exitColor}" stroke-width="1.35" />`);
                parts.push(`<text x="${mx.toFixed(1)}" y="${(my + 4).toFixed(1)}" text-anchor="middle" fill="${pillTextColor}" font-size="10.5" font-weight="700" font-family="Inter,system-ui,sans-serif">${esc(pillTxt)}</text>`);
            }
        }

        const buildCurvedConnector = (sx, sy, tx, ty, color, dashed, label) => {
            const cpx = sx + (tx - sx) * 0.25;
            const cpy = sy + (ty - sy) * 0.65;
            const dashAttr = dashed ? ' stroke-dasharray="5 3"' : '';
            const halo = light ? 'rgba(255,255,255,0.88)' : 'rgba(9,14,26,0.85)';
            let s = '';
            s += `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}" fill="none" stroke="${halo}" stroke-width="3.6" stroke-linecap="round"${dashAttr} />`;
            s += `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"${dashAttr} />`;
            s += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4" fill="${color}" stroke="${halo}" stroke-width="1.5" />`;
            if (label) {
                const lw = Math.max(46, label.length * 6.4 + 12);
                const lx = clamp(tx - lw * 0.5, 6, plotW - lw - 6);
                const ly = clamp(ty + 11, 20, plotH - 22);
                const pillFill = light ? '#ffffff' : '#0b1120';
                s += `<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${lw.toFixed(1)}" height="17" rx="4" fill="${pillFill}" stroke="${color}" stroke-width="1.2" />`;
                s += `<text x="${(lx + lw * 0.5).toFixed(1)}" y="${(ly + 11.8).toFixed(1)}" text-anchor="middle" fill="${color}" font-size="9" font-weight="800" font-family="JetBrains Mono, monospace">${esc(label)}</text>`;
            }
            return s;
        };

        // Connector Line 1: Suggestion Box -> Creation (Entry) Candle
        if (hasEntry && eRect) {
            const ea = {
                x: clamp(ex < eRect.x + eRect.w * 0.5 ? eRect.x + eRect.w * 0.24 : eRect.x + eRect.w * 0.5, eRect.x + 18, eRect.x + eRect.w - 18),
                y: eRect.y + eRect.h
            };
            if (!hasExit) ea.x = clamp(ex, eRect.x + 20, eRect.x + eRect.w - 20);
            if (ey < eRect.y) ea.y = eRect.y;
            parts.push(buildCurvedConnector(ea.x, ea.y, ex, ey, entryColor, false, 'ENTRY'));
        }

        // Connector Line 2: Suggestion Box -> Completion (Target / SL Hit) Candle
        if (hasExit && eRect) {
            const xa = {
                x: clamp(xx > eRect.x + eRect.w * 0.5 ? eRect.x + eRect.w * 0.76 : eRect.x + eRect.w * 0.5, eRect.x + 18, eRect.x + eRect.w - 18),
                y: eRect.y + eRect.h
            };
            if (xy < eRect.y) xa.y = eRect.y;
            const exitTag = trade.exit?.tone === 'loss' ? 'SL HIT' : (trade.exit?.tone === 'sqoff' ? 'SQ-OFF' : (String(sig.status) === 'TGT_2_HIT' ? 'TGT 2' : 'TGT 1'));
            parts.push(buildCurvedConnector(xa.x, xa.y, xx, xy, exitColor, true, exitTag));
        }

        // Glowing candle anchor dots (drawn on top of connector lines)
        if (hasEntry) {
            parts.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="10" fill="${entryColor}" fill-opacity="0.22" />`);
            parts.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="5" fill="${entryColor}" stroke="${light ? '#ffffff' : '#0f172a'}" stroke-width="2" />`);
        }
        if (hasExit) {
            parts.push(`<circle cx="${xx.toFixed(1)}" cy="${xy.toFixed(1)}" r="11" fill="${exitColor}" fill-opacity="0.24" />`);
            parts.push(`<circle cx="${xx.toFixed(1)}" cy="${xy.toFixed(1)}" r="5.5" fill="${exitColor}" stroke="${light ? '#ffffff' : '#0f172a'}" stroke-width="2" />`);
        }

        svg.innerHTML = parts.join('');
    }

    function disposeChart() {
        if (state.overlayRaf) {
            cancelAnimationFrame(state.overlayRaf);
            state.overlayRaf = null;
        }
        hideTradeOverlay();
        clearPriceLines();
        if (state.resizeObs) {
            try { state.resizeObs.disconnect(); } catch (_) {}
            state.resizeObs = null;
        }
        state.markersPlugin = null;
        if (state.chart) {
            try { state.chart.remove(); } catch (_) {}
            state.chart = null;
        }
        state.series = {};
    }

    function rebuildChartSeries() {
        const host = document.getElementById('mh-sc-chart-host');
        const statusEl = document.getElementById('mh-sc-status');
        const LWC = window.LightweightCharts;
        const eng = getEng();
        if (!host || !LWC || !eng || !state.signal) return;

        disposeChart();
        host.innerHTML = '';

        const candles = state.chartMode === 'spot'
            ? state.spotCandles
            : eng.deriveOptionCandles(state.spotCandles, {
                strike: state.signal.strike,
                optionType: state.signal.optionType,
                expiryTag: state.signal.expiryTag,
                entry: state.signal.entry,
                liveLtp: state.signal.liveLtp,
                iv: state.liveIv
            });
        state.activeCandles = candles;

        if (!candles.length) {
            if (statusEl) {
                statusEl.textContent = 'No chart candles available for this contract right now.';
                statusEl.classList.remove('hidden');
            }
            return;
        }
        if (statusEl) statusEl.classList.add('hidden');

        const isIntra = Boolean(state.signal.isIntraday || String(state.signal.tradeType || '').toUpperCase() === 'INTRADAY');
        const computed = eng.computeAllIndicators(candles, {
            stLength: 7,
            stMultiplier: isIntra ? 1.5 : 2,
            isIntraday: isIntra
        });
        state.computed = computed;

        const pal = getPalette();
        const width = Math.max(320, host.clientWidth || window.innerWidth);
        const height = Math.max(300, host.clientHeight || (window.innerHeight - 130));

        const chart = LWC.createChart(host, {
            width,
            height,
            layout: {
                background: { color: pal.bg },
                textColor: pal.text,
                fontSize: 12
            },
            grid: {
                vertLines: { color: pal.grid },
                horzLines: { color: pal.grid }
            },
            crosshair: { mode: 1 },
            rightPriceScale: { borderColor: pal.border, scaleMargins: { top: 0.30, bottom: 0.16 } },
            timeScale: {
                borderColor: pal.border,
                timeVisible: true,
                secondsVisible: false
            },
            localization: {
                timeFormatter: (unixSec) => {
                    const d = new Date(unixSec * 1000);
                    return d.toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false
                    });
                }
            }
        });
        state.chart = chart;

        const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
            upColor: pal.up,
            downColor: pal.down,
            wickUpColor: pal.up,
            wickDownColor: pal.down,
            borderVisible: false,
            priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
            autoscaleInfoProvider: state.chartMode === 'option' ? (original) => {
                const res = original();
                if (!res || !res.priceRange) return res;
                return {
                    priceRange: {
                        minValue: Math.max(0, res.priceRange.minValue),
                        maxValue: Math.max(1, res.priceRange.maxValue)
                    },
                    margins: res.margins
                };
            } : undefined
        });
        candleSeries.setData(candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
        state.series.candles = candleSeries;

        // SuperTrend UP/DOWN line split (hidden by default until user enables Indicators)
        const stUpPts = [];
        const stDnPts = [];
        for (let i = 0; i < candles.length; i++) {
            const v = computed.supertrend.line[i];
            const d = computed.supertrend.dir[i];
            if (!Number.isFinite(v)) continue;
            if (d === 1) stUpPts.push({ time: candles[i].time, value: v });
            else stDnPts.push({ time: candles[i].time, value: v });
        }
        state.series.stUp = chart.addSeries(LWC.LineSeries, { color: '#22c55e', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: false });
        state.series.stUp.setData(stUpPts);
        state.series.stDown = chart.addSeries(LWC.LineSeries, { color: '#ef4444', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: false });
        state.series.stDown.setData(stDnPts);

        // VWAP, EMA 5/9/13/21
        const addLine = (key, data, color, widthPx = 1.5, title = '') => {
            const s = chart.addSeries(LWC.LineSeries, {
                color,
                lineWidth: widthPx,
                priceLineVisible: false,
                lastValueVisible: false,
                visible: false,
                title
            });
            s.setData(data);
            state.series[key] = s;
        };
        addLine('vwap', toLinePoints(candles, computed.vwap), '#eab308', 2, 'VWAP');
        addLine('ema5', toLinePoints(candles, computed.ema5), '#38bdf8', 1.5, 'EMA5');
        addLine('ema9', toLinePoints(candles, computed.ema9), '#a78bfa', 1.5, 'EMA9');
        addLine('ema13', toLinePoints(candles, computed.ema13), '#fb923c', 1.5, 'EMA13');
        addLine('ema21', toLinePoints(candles, computed.ema21), '#f472b6', 1.5, 'EMA21');

        // 15-Min ORB High / Low horizontal lines across the chart
        if (computed.orb.high !== null) {
            const orbH = candles.map(c => ({ time: c.time, value: computed.orb.high }));
            addLine('orbHigh', orbH, '#06b6d4', 1, 'ORB H');
        }
        if (computed.orb.low !== null) {
            const orbL = candles.map(c => ({ time: c.time, value: computed.orb.low }));
            addLine('orbLow', orbL, '#0ea5e9', 1, 'ORB L');
        }

        // Volume + 20-SMA overlay (separate bottom scale)
        const volSeries = chart.addSeries(LWC.HistogramSeries, {
            priceFormat: { type: 'volume' },
            priceScaleId: 'vol',
            visible: false
        });
        volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        volSeries.setData(candles.map(c => ({
            time: c.time,
            value: c.volume,
            color: c.close >= c.open ? pal.upVol : pal.downVol
        })));
        state.series.volume = volSeries;

        const volSmaSeries = chart.addSeries(LWC.LineSeries, {
            color: '#94a3b8',
            lineWidth: 1,
            priceScaleId: 'vol',
            priceLineVisible: false,
            lastValueVisible: false,
            visible: false
        });
        volSmaSeries.setData(toLinePoints(candles, computed.volSma20));
        state.series.volSma = volSmaSeries;

        // SuperTrend UP (▲) and DOWN (▼) arrow markers plugin
        if (typeof LWC.createSeriesMarkers === 'function') {
            try {
                state.markersPlugin = LWC.createSeriesMarkers(candleSeries, [], { autoScale: true });
            } catch (_) {}
        }

        // Update readout summary (SuperTrend count + RSI)
        const readoutEl = document.getElementById('mh-sc-readout');
        if (readoutEl) {
            const sigs = computed.supertrend.signals || [];
            const upCount = sigs.filter(s => s.type === 'BUY').length;
            const dnCount = sigs.filter(s => s.type === 'SELL').length;
            const lastRsi = computed.rsi14.filter(Number.isFinite).slice(-1)[0];
            const lastDir = computed.supertrend.dir[computed.supertrend.dir.length - 1];
            readoutEl.innerHTML = `
                <span class="mh-sc-st-pill ${lastDir === 1 ? 'is-up' : 'is-dn'}">ST(${computed.stLength},${computed.stMult}): ${lastDir === 1 ? '▲ UP' : '▼ DOWN'}</span>
                <span class="mh-sc-arrow-count">▲${upCount} · ▼${dnCount}</span>
                ${Number.isFinite(lastRsi) ? `<span class="mh-sc-rsi">RSI(14): ${lastRsi.toFixed(1)}</span>` : ''}
            `;
        }

        applyIndicatorVisibility();
        try { chart.timeScale().fitContent(); } catch (_) {}
        try {
            chart.timeScale().subscribeVisibleLogicalRangeChange(() => scheduleTradeOverlay());
        } catch (_) {}
        // Live OHLC crosshair readout for hovered candle strike price
        const barByTime = new Map();
        for (const c of candles) barByTime.set(c.time, c);
        state.barByTime = barByTime;
        renderOhlcBar(candles[candles.length - 1]);
        try {
            chart.subscribeCrosshairMove((param) => {
                const liveCandles = state.activeCandles || [];
                const fallbackBar = liveCandles[liveCandles.length - 1] || null;
                if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
                    state.lastHoverBar = null;
                    if (fallbackBar) renderOhlcBar(fallbackBar);
                    return;
                }
                const hovered = state.barByTime ? state.barByTime.get(param.time) : null;
                if (hovered) {
                    state.lastHoverBar = hovered;
                    renderOhlcBar(hovered);
                }
            });
        } catch (_) {}
        scheduleTradeOverlay();

        if (typeof ResizeObserver === 'function') {
            state.resizeObs = new ResizeObserver(() => {
                if (!state.chart || !host) return;
                const w = Math.max(320, host.clientWidth);
                const h = Math.max(280, host.clientHeight);
                try { state.chart.applyOptions({ width: w, height: h }); } catch (_) {}
                scheduleTradeOverlay();
            });
            state.resizeObs.observe(host);
        }
    }

    function updateChartInPlace() {
        const eng = getEng();
        if (!state.chart || !state.series.candles || !eng || !state.signal) {
            rebuildChartSeries();
            return;
        }
        const candles = state.chartMode === 'spot'
            ? state.spotCandles
            : eng.deriveOptionCandles(state.spotCandles, {
                strike: state.signal.strike,
                optionType: state.signal.optionType,
                expiryTag: state.signal.expiryTag,
                entry: state.signal.entry,
                liveLtp: state.signal.liveLtp,
                iv: state.liveIv
            });
        if (!candles.length) return;

        // Preserve user's exact zoom/pan logical range across live background refreshes!
        let prevRange = null;
        try { prevRange = state.chart.timeScale().getVisibleLogicalRange(); } catch (_) {}

        state.activeCandles = candles;
        const isIntra = Boolean(state.signal.isIntraday || String(state.signal.tradeType || '').toUpperCase() === 'INTRADAY');
        const computed = eng.computeAllIndicators(candles, {
            stLength: 7,
            stMultiplier: isIntra ? 1.5 : 2,
            isIntraday: isIntra
        });
        state.computed = computed;

        const pal = getPalette();
        try {
            state.series.candles.setData(candles.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close })));
            const stUpPts = [];
            const stDnPts = [];
            for (let i = 0; i < candles.length; i++) {
                const v = computed.supertrend.line[i];
                const d = computed.supertrend.dir[i];
                if (!Number.isFinite(v)) continue;
                if (d === 1) stUpPts.push({ time: candles[i].time, value: v });
                else stDnPts.push({ time: candles[i].time, value: v });
            }
            state.series.stUp?.setData(stUpPts);
            state.series.stDown?.setData(stDnPts);
            state.series.vwap?.setData(toLinePoints(candles, computed.vwap));
            state.series.ema5?.setData(toLinePoints(candles, computed.ema5));
            state.series.ema9?.setData(toLinePoints(candles, computed.ema9));
            state.series.ema13?.setData(toLinePoints(candles, computed.ema13));
            state.series.ema21?.setData(toLinePoints(candles, computed.ema21));
            if (computed.orb.high !== null) state.series.orbHigh?.setData(candles.map(c => ({ time: c.time, value: computed.orb.high })));
            if (computed.orb.low !== null) state.series.orbLow?.setData(candles.map(c => ({ time: c.time, value: computed.orb.low })));
            state.series.volume?.setData(candles.map(c => ({
                time: c.time,
                value: c.volume,
                color: c.close >= c.open ? pal.upVol : pal.downVol
            })));
            state.series.volSma?.setData(toLinePoints(candles, computed.volSma20));
        } catch (_) {}

        const readoutEl = document.getElementById('mh-sc-readout');
        if (readoutEl) {
            const sigs = computed.supertrend.signals || [];
            const upCount = sigs.filter(s => s.type === 'BUY').length;
            const dnCount = sigs.filter(s => s.type === 'SELL').length;
            const lastRsi = computed.rsi14.filter(Number.isFinite).slice(-1)[0];
            const lastDir = computed.supertrend.dir[computed.supertrend.dir.length - 1];
            readoutEl.innerHTML = `
                <span class="mh-sc-st-pill ${lastDir === 1 ? 'is-up' : 'is-dn'}">ST(${computed.stLength},${computed.stMult}): ${lastDir === 1 ? '▲ UP' : '▼ DOWN'}</span>
                <span class="mh-sc-arrow-count">▲${upCount} · ▼${dnCount}</span>
                ${Number.isFinite(lastRsi) ? `<span class="mh-sc-rsi">RSI(14): ${lastRsi.toFixed(1)}</span>` : ''}
            `;
        }

        const barByTime = new Map();
        for (const c of candles) barByTime.set(c.time, c);
        state.barByTime = barByTime;
        if (state.lastHoverBar && barByTime.has(state.lastHoverBar.time)) {
            state.lastHoverBar = barByTime.get(state.lastHoverBar.time);
            renderOhlcBar(state.lastHoverBar);
        } else if (!state.lastHoverBar) {
            renderOhlcBar(candles[candles.length - 1]);
        }

        applyMarkers();
        if (prevRange && Number.isFinite(prevRange.from) && Number.isFinite(prevRange.to)) {
            try { state.chart.timeScale().setVisibleLogicalRange(prevRange); } catch (_) {}
        }
        scheduleTradeOverlay();
    }

    async function loadChartData(isBackgroundPoll) {
        const sig = state.signal;
        const eng = getEng();
        const mhEng = getMhEng();
        if (!sig || !eng) return;

        const statusEl = document.getElementById('mh-sc-status');
        if (!isBackgroundPoll && statusEl) {
            statusEl.textContent = `Loading ${sig.symbol} ${sig.strike} ${sig.optionType} (${state.timeframe})…`;
            statusEl.classList.remove('hidden');
        }

        const ySym = eng.mapSignalToYahooSymbol(sig.symbol, sig.segment);
        const range = TF_RANGE_MAP[state.timeframe] || '5d';
        try {
            const resp = await fetch(`/api/yahoo?symbol=${encodeURIComponent(ySym)}&interval=${encodeURIComponent(state.timeframe)}&range=${encodeURIComponent(range)}`, { cache: 'no-store' });
            const json = await resp.json();
            if (Array.isArray(json.candles) && json.candles.length > 0) {
                state.spotCandles = json.candles
                    .map(c => ({
                        time: Number(c.time),
                        open: Number(c.open),
                        high: Number(c.high),
                        low: Number(c.low),
                        close: Number(c.close),
                        volume: Math.max(0, Number(c.volume) || 0)
                    }))
                    .filter(c => Number.isFinite(c.time) && c.open > 0 && c.close > 0)
                    .sort((a, b) => a.time - b.time);
            }
        } catch (_) {}

        // Refresh live IV/LTP strictly when market is open & expiry matches
        const now = Date.now();
        const mktOpen = !mhEng || (mhEng.isSegmentMarketOpen(sig.segment, now) && !mhEng.isContractExpired(sig.expiryTag, now));
        if (mktOpen && mhEng) {
            try {
                const expIso = mhEng.expiryTagToIso(sig.expiryTag);
                const ocUrl = `/api/option-chain?symbol=${encodeURIComponent(sig.symbol)}${expIso ? `&expiry=${encodeURIComponent(expIso)}` : ''}&full=1`;
                const ocResp = await fetch(ocUrl, { cache: 'no-store' });
                const oc = await ocResp.json();
                if (oc && mhEng.doesExpiryMatch(sig.expiryTag, oc.expiry) && Array.isArray(oc.rows)) {
                    const row = oc.rows.find(r => Math.abs(Number(r.strike) - Number(sig.strike)) < 0.01);
                    if (row) {
                        const isPut = String(sig.optionType || 'CE').toUpperCase() === 'PE';
                        const iv = Number(isPut ? row.peIv : row.ceIv);
                        const ltp = Number(isPut ? row.peLtp : row.ceLtp);
                        if (Number.isFinite(iv) && iv > 2) state.liveIv = iv;
                        const isFrozen = Boolean(mhEng.isLtpFrozen && mhEng.isLtpFrozen(sig));
                        if (!isFrozen && Number.isFinite(ltp) && ltp > 0) {
                            sig.liveLtp = ltp;
                            const calc = mhEng.computePnlAndChange(sig.entry, ltp, sig.lotSize);
                            sig.pnl = calc.pnl;
                            sig.changePct = calc.changePct;
                            renderHeader();
                        }
                    }
                }
            } catch (_) {}
        }

        if (!state.isOpen) return;
        if (isBackgroundPoll && state.chart && state.series.candles) {
            updateChartInPlace();
        } else {
            rebuildChartSeries();
        }
    }

    function openChart(sig, opts = {}) {
        if (!sig) return;
        const modal = ensureModalDom();
        state.signal = { ...sig };
        state.returnTab = String((opts && opts.returnTab) || '');
        state.isOpen = true;
        state.chartMode = 'option';
        state.timeframe = '5m';
        // DEFAULT: Indicators HIDDEN on open; SuperTrend UP/DOWN Arrows ON
        state.indicatorsVisible = false;
        state.showStArrows = true;
        state.liveIv = null;
        state.spotCandles = [];
        state.lastHoverBar = null;
        state.drag.entryBoxPos = null;
        state.drag.exitBoxPos = null;
        state.drag.entryBarIdx = null;
        state.drag.exitBarIdx = null;
        state.drag.active = null;
        state.prevScrollY = window.scrollY || 0;
        state.prevOverflow = document.body.style.overflow || '';
        syncResetButton();

        modal.querySelectorAll('button[data-sc-mode]').forEach(b => b.classList.toggle('active', b.dataset.scMode === 'option'));
        modal.querySelectorAll('button[data-sc-tf]').forEach(b => b.classList.toggle('active', b.dataset.scTf === '5m'));
        syncToggleButtons();
        renderHeader();

        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';

        loadChartData(false);

        if (state.pollTimer) clearInterval(state.pollTimer);
        state.pollTimer = setInterval(() => {
            if (!state.isOpen || !state.signal) return;
            const mhEng = getMhEng();
            const now = Date.now();
            if (mhEng && (mhEng.isLtpFrozen?.(state.signal) || !mhEng.isSegmentMarketOpen(state.signal.segment, now) || mhEng.isContractExpired(state.signal.expiryTag, now))) {
                return;
            }
            loadChartData(true);
        }, POLL_MS);
    }

    function closeChart() {
        const modal = document.getElementById('mh-strike-chart-modal');
        const returnTab = state.returnTab;
        state.isOpen = false;
        state.returnTab = '';
        if (state.pollTimer) {
            clearInterval(state.pollTimer);
            state.pollTimer = null;
        }
        disposeChart();
        if (modal) modal.classList.add('hidden');
        document.body.style.overflow = state.prevOverflow;
        if (returnTab === 'other-equities' && window.RfOtherEquities && typeof window.RfOtherEquities.openTab === 'function') {
            window.RfOtherEquities.openTab();
        }
        window.scrollTo({ top: state.prevScrollY, behavior: 'instant' });
    }

    function applyThemeToChart() {
        if (!state.chart) return;
        const pal = getPalette();
        try {
            state.chart.applyOptions({
                layout: { background: { color: pal.bg }, textColor: pal.text },
                grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
                rightPriceScale: { borderColor: pal.border },
                timeScale: { borderColor: pal.border }
            });
        } catch (_) {}
        scheduleTradeOverlay();
    }

    if (typeof MutationObserver === 'function') {
        const themeObs = new MutationObserver(() => {
            if (state.isOpen && state.chart) applyThemeToChart();
        });
        const attach = () => {
            if (document.body) themeObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
            if (document.documentElement) themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
        else attach();
    }

    window.RfStrikeChart = {
        open: openChart,
        close: closeChart,
        isOpen: () => state.isOpen,
        getState: () => ({
            isOpen: state.isOpen,
            chartMode: state.chartMode,
            timeframe: state.timeframe,
            indicatorsVisible: state.indicatorsVisible,
            showStArrows: state.showStArrows,
            signal: state.signal ? { ...state.signal } : null,
            stSignalsCount: state.computed?.supertrend?.signals?.length || 0
        })
    };
})();
