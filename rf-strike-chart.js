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
        prevOverflow: ''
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
            <div class="mh-sc-canvas-wrap">
                <div id="mh-sc-chart-host" class="mh-sc-chart-host"></div>
                <div id="mh-sc-trade-overlay" class="mh-sc-trade-overlay hidden" aria-hidden="true">
                    <svg id="mh-sc-trade-svg" class="mh-sc-trade-svg"></svg>
                    <div id="mh-sc-sugg-entry" class="mh-sc-sugg-box is-entry hidden"></div>
                    <div id="mh-sc-sugg-exit" class="mh-sc-sugg-box is-exit hidden"></div>
                </div>
                <div id="mh-sc-status" class="mh-sc-status hidden"></div>
            </div>
        `;
        document.body.appendChild(el);
        bindModalEvents(el);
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
            tabBadge.textContent = sig.segment || 'INDEX';
            tabBadge.className = `mh-seg-badge ${sig.segment === 'MCX' ? 'is-mcx' : (sig.segment === 'EQUITY' ? 'is-equity' : 'is-index')}`;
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
        const mktBadge = document.getElementById('mh-sc-mkt-badge');
        if (mktBadge) {
            mktBadge.textContent = mktOpen ? 'LIVE' : 'MARKET CLOSED · FROZEN';
            mktBadge.className = `mh-sc-mkt-badge ${mktOpen ? 'is-live' : 'is-closed'}`;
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
        const eBox = document.getElementById('mh-sc-sugg-entry');
        const xBox = document.getElementById('mh-sc-sugg-exit');
        if (eBox) eBox.classList.add('hidden');
        if (xBox) xBox.classList.add('hidden');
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

    function updateTradeOverlay() {
        const eng = getEng();
        const ov = document.getElementById('mh-sc-trade-overlay');
        const svg = document.getElementById('mh-sc-trade-svg');
        const eBox = document.getElementById('mh-sc-sugg-entry');
        const xBox = document.getElementById('mh-sc-sugg-exit');
        const host = document.getElementById('mh-sc-chart-host');
        if (!ov || !svg || !eBox || !xBox || !host || !state.chart || !state.series.candles || !eng || !state.signal) {
            hideTradeOverlay();
            return;
        }
        if (!state.activeCandles.length || typeof eng.resolveTradeMarkers !== 'function') {
            hideTradeOverlay();
            return;
        }

        const trade = eng.resolveTradeMarkers(state.activeCandles, state.signal, { mode: state.chartMode });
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

        const sig = state.signal;
        const shortSide = String(sig.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';

        // Populate Entry suggestion box
        let eRect = null;
        if (hasEntry) {
            eBox.innerHTML = `
                <div class="mh-sc-sugg-head"><span class="mh-sc-sugg-dot is-entry"></span><strong>ENTRY CREATED</strong></div>
                <div class="mh-sc-sugg-price">${esc(trade.entry.priceText)} <span class="mh-sc-sugg-sub">${esc(shortSide)}</span></div>
                <div class="mh-sc-sugg-time">${esc(trade.entry.timeText)}</div>
            `;
            eBox.classList.remove('hidden');
            const ew = Math.max(138, eBox.offsetWidth || 152);
            const eh = Math.max(58, eBox.offsetHeight || 64);
            let bx = ex - ew - 34;
            if (bx < 10) bx = ex + 34;
            bx = clamp(bx, 10, Math.max(10, plotW - ew - 8));
            let by = ey - eh - 30;
            if (by < 10) by = ey + 30;
            by = clamp(by, 10, Math.max(10, plotH - eh - 8));
            eRect = { x: bx, y: by, w: ew, h: eh };
        } else {
            eBox.classList.add('hidden');
        }

        // Populate Exit suggestion box
        let xRect = null;
        if (hasExit && trade.exit) {
            const toneCls = trade.exit.tone === 'loss' ? 'is-loss' : (trade.exit.tone === 'sqoff' ? 'is-sqoff' : 'is-win');
            xBox.className = `mh-sc-sugg-box is-exit ${toneCls}`;
            xBox.innerHTML = `
                <div class="mh-sc-sugg-head"><span class="mh-sc-sugg-dot ${toneCls}"></span><strong>${esc(trade.exit.label)}</strong></div>
                <div class="mh-sc-sugg-price">${esc(trade.exit.priceText)}${trade.exit.durationText ? ` <span class="mh-sc-sugg-dur">⏱ ${esc(trade.exit.durationText)}</span>` : ''}</div>
                <div class="mh-sc-sugg-time">${esc(trade.exit.timeText)}</div>
            `;
            xBox.classList.remove('hidden');
            const xw = Math.max(146, xBox.offsetWidth || 166);
            const xh = Math.max(58, xBox.offsetHeight || 64);
            let bx = xx + 34;
            if (bx + xw > plotW - 8) bx = xx - xw - 34;
            bx = clamp(bx, 10, Math.max(10, plotW - xw - 8));
            let by = xy < plotH * 0.5 ? xy + 30 : xy - xh - 30;
            by = clamp(by, 10, Math.max(10, plotH - xh - 8));
            xRect = { x: bx, y: by, w: xw, h: xh };

            // Avoid overlapping with Entry suggestion box
            if (eRect && rectsOverlap(eRect, xRect, 12)) {
                const tryBelow = clamp(eRect.y + eRect.h + 18, 10, Math.max(10, plotH - xh - 8));
                const tryAbove = clamp(eRect.y - xh - 18, 10, Math.max(10, plotH - xh - 8));
                xRect.y = !rectsOverlap(eRect, { ...xRect, y: tryBelow }, 8) ? tryBelow : tryAbove;
            }
        } else {
            xBox.classList.add('hidden');
        }

        if (eRect) {
            eBox.style.left = `${Math.round(eRect.x)}px`;
            eBox.style.top = `${Math.round(eRect.y)}px`;
        }
        if (xRect) {
            xBox.style.left = `${Math.round(xRect.x)}px`;
            xBox.style.top = `${Math.round(xRect.y)}px`;
        }

        const entryColor = '#f59e0b';
        const exitColor = trade.exit ? trade.exit.color : '#22c55e';
        const parts = [];

        // Subtle vertical candle guide hairlines
        if (hasEntry) {
            parts.push(`<line x1="${ex.toFixed(1)}" y1="0" x2="${ex.toFixed(1)}" y2="${plotH}" stroke="${entryColor}" stroke-opacity="0.28" stroke-width="1" stroke-dasharray="3 4" />`);
        }
        if (hasExit) {
            parts.push(`<line x1="${xx.toFixed(1)}" y1="0" x2="${xx.toFixed(1)}" y2="${plotH}" stroke="${exitColor}" stroke-opacity="0.28" stroke-width="1" stroke-dasharray="3 4" />`);
        }

        // Direct dashed span line connecting Entry candle -> Target/SL Hit candle
        if (hasEntry && hasExit) {
            parts.push(`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${xy.toFixed(1)}" stroke="${exitColor}" stroke-opacity="0.28" stroke-width="5" stroke-linecap="round" />`);
            parts.push(`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${xy.toFixed(1)}" stroke="${exitColor}" stroke-width="2" stroke-dasharray="6 4" stroke-linecap="round" />`);
            const dx = xx - ex;
            const dy = xy - ey;
            const dist = Math.hypot(dx, dy);
            if (dist > 78 && trade.exit?.durationText) {
                const mx = (ex + xx) * 0.5;
                const my = (ey + xy) * 0.5;
                const pillTxt = `⏱ ${trade.exit.durationText}`;
                const pw = Math.max(58, pillTxt.length * 6.8 + 14);
                parts.push(`<rect x="${(mx - pw * 0.5).toFixed(1)}" y="${(my - 11).toFixed(1)}" width="${pw.toFixed(1)}" height="22" rx="11" fill="rgba(15,23,42,0.92)" stroke="${exitColor}" stroke-width="1.2" />`);
                parts.push(`<text x="${mx.toFixed(1)}" y="${(my + 4).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-size="10.5" font-weight="700" font-family="Inter,system-ui,sans-serif">${esc(pillTxt)}</text>`);
            }
        }

        // Leader line: Entry candle -> Entry suggestion box
        if (hasEntry && eRect) {
            const ea = closestBoxAnchor(eRect, ex, ey);
            parts.push(`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${ea.x.toFixed(1)}" y2="${ea.y.toFixed(1)}" stroke="${entryColor}" stroke-width="1.75" stroke-linecap="round" />`);
            parts.push(`<circle cx="${ea.x.toFixed(1)}" cy="${ea.y.toFixed(1)}" r="3" fill="${entryColor}" />`);
        }

        // Leader line: Exit candle -> Exit suggestion box
        if (hasExit && xRect) {
            const xa = closestBoxAnchor(xRect, xx, xy);
            parts.push(`<line x1="${xx.toFixed(1)}" y1="${xy.toFixed(1)}" x2="${xa.x.toFixed(1)}" y2="${xa.y.toFixed(1)}" stroke="${exitColor}" stroke-width="1.75" stroke-linecap="round" />`);
            parts.push(`<circle cx="${xa.x.toFixed(1)}" cy="${xa.y.toFixed(1)}" r="3" fill="${exitColor}" />`);
        }

        // Glowing candle anchor dots (drawn on top of lines)
        if (hasEntry) {
            parts.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="10" fill="${entryColor}" fill-opacity="0.22" />`);
            parts.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="5" fill="${entryColor}" stroke="#0f172a" stroke-width="2" />`);
        }
        if (hasExit) {
            parts.push(`<circle cx="${xx.toFixed(1)}" cy="${xy.toFixed(1)}" r="11" fill="${exitColor}" fill-opacity="0.24" />`);
            parts.push(`<circle cx="${xx.toFixed(1)}" cy="${xy.toFixed(1)}" r="5.5" fill="${exitColor}" stroke="#0f172a" stroke-width="2" />`);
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
            rightPriceScale: { borderColor: pal.border, scaleMargins: { top: 0.08, bottom: 0.18 } },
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
                        if (Number.isFinite(ltp) && ltp > 0) {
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

    function openChart(sig) {
        if (!sig) return;
        const modal = ensureModalDom();
        state.signal = { ...sig };
        state.isOpen = true;
        state.chartMode = 'option';
        state.timeframe = '5m';
        // DEFAULT: Indicators HIDDEN on open; SuperTrend UP/DOWN Arrows ON
        state.indicatorsVisible = false;
        state.showStArrows = true;
        state.liveIv = null;
        state.spotCandles = [];
        state.prevScrollY = window.scrollY || 0;
        state.prevOverflow = document.body.style.overflow || '';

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
            if (mhEng && (!mhEng.isSegmentMarketOpen(state.signal.segment, now) || mhEng.isContractExpired(state.signal.expiryTag, now))) {
                return;
            }
            loadChartData(true);
        }, POLL_MS);
    }

    function closeChart() {
        const modal = document.getElementById('mh-strike-chart-modal');
        state.isOpen = false;
        if (state.pollTimer) {
            clearInterval(state.pollTimer);
            state.pollTimer = null;
        }
        disposeChart();
        if (modal) modal.classList.add('hidden');
        document.body.style.overflow = state.prevOverflow;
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
