(function (global) {
    'use strict';

    const STORE_KEY = 'rf_notif_hub_v1';
    const LIFETIME_KEY = 'rf_notif_lifetime_stats_v1';
    const NOTIF_EVENTS_KEY = 'rf_notif_events_log_v1';
    const DELETED_KEY = 'rf_notif_deleted_keys_v1';
    const PINNED_KEY = 'rf_notif_pinned_keys_v1';
    const LOCKED_RECORDS_KEY = 'rf_notif_locked_records_v1';
    const SEEN_KEY = 'rf_notif_seen_v1';
    const LIFETIME_SCHEMA_VERSION = 2;
    const MAX_ACTIVE_ROWS = 400;
    const MAX_ARCHIVE_ROWS = 800;
    const MAX_EVENT_ROWS = 400;
    const LIVE_TICK_MS = 220; // ~4.5 updates/sec

    const MODULES = [
        { id: 'aio', key: 'ALL-IN-ONE TERMINAL', label: 'ALL-IN-ONE TERMINAL', short: 'ALL-IN-ONE', color: '#38bdf8' },
        { id: 'candle_chart_basic', key: 'CANDLE CHART BASIC', label: 'CANDLE CHART BASIC', short: 'CANDLE BASIC', color: '#fbbf24' },
        { id: 'ai_digital', key: 'AI DIGITAL', label: 'AI DIGITAL', short: 'AI DIGITAL', color: '#a855f7' },
        { id: 'ai_charts', key: 'AI CHARTS', label: 'AI CHARTS', short: 'AI CHARTS', color: '#34d399' }
    ];

    const MODULE_BY_KEY = Object.create(null);
    MODULES.forEach(m => { MODULE_BY_KEY[m.id] = m; MODULE_BY_KEY[m.key] = m; });

    const DEFAULT_LOTS = {
        NIFTY: 75, NIFTY50: 75, '^NSEI': 75,
        BANKNIFTY: 35, '^NSEBANK': 35,
        SENSEX: 20, '^BSESN': 20,
        FINNIFTY: 65, MIDCPNIFTY: 120,
        GOLD: 100, GOLD_INR: 100, GOLDM: 10, GOLDM_INR: 10,
        SILVER: 30, SILVER_INR: 30, SILVERM: 5, SILVERM_INR: 5,
        RELIANCE: 500, TCS: 175, HDFCBANK: 550, ICICIBANK: 700,
        INFY: 400, SBIN: 750, ITC: 1600, LT: 150,
        AXISBANK: 625, KOTAKBANK: 400, BHARTIARTL: 475,
        TATAMOTORS: 550, MARUTI: 50, SUNPHARMA: 350, BAJFINANCE: 125
    };

    const FULLSCREEN_TICKERS = [
        { id: 'NIFTY', label: 'NIFTY 50', aliases: ['^NSEI', 'NIFTY', 'NIFTY 50', 'NIFTY50'] },
        { id: 'SENSEX', label: 'SENSEX', aliases: ['^BSESN', 'SENSEX'] },
        { id: 'BANKNIFTY', label: 'BANK NIFTY', aliases: ['^NSEBANK', 'BANKNIFTY', 'BANK NIFTY'] },
        { id: 'SILVERM', label: 'SILVER MINI', aliases: ['SILVERM', 'SILVERM_INR', 'SILVER MINI'] },
        { id: 'GOLDM', label: 'GOLD MINI', aliases: ['GOLDM', 'GOLDM_INR', 'GOLD MINI'] }
    ];

    const DURABLE_IDB_NAME = 'rf_notif_durable_v1';
    const DURABLE_IDB_STORE = 'hub_state';
    const CLOUD_DOC_ID = '__rf_notif_hub_state_v1';

    let persistedLoaded = false;
    let initStarted = false;
    let cloudSyncTimer = null;

    const state = {
        activeView: 'main', // 'main' | 'contract_over' | 'notifications' | 'tips_count'
        contractOverFilter: 'all', // 'all' | 'aio' | 'candle_chart_basic' | 'ai_digital' | 'ai_charts'
        selectedModules: new Set(['all']),
        isFullscreen: false,
        entries: [],
        archive: [],
        notifEvents: [],
        lifetime: createEmptyLifetime(),
        liveTimer: null,
        scanTimer: null,
        lastSyncAt: 0,
        lastRenderAt: 0,
        lastPriceCache: Object.create(null),
        lastTickerSnapshot: Object.create(null),
        rowDomMap: new Map(),
        eventRowDomMap: new Map(),
        hydrated: false,
        lastBeepAt: 0,
        selectedIds: new Set(),
        selectedEventKeys: new Set(),
        deletedIds: new Set(),
        deletedSeKeys: new Set(),
        pinnedIds: new Set(),
        pinnedSeKeys: new Set(),
        lockedRecordsMap: new Map(),
        lockedTs: Object.create(null),
        unlockedTs: Object.create(null),
        seenIds: new Set(),
        seenSeKeys: new Set(),
        explicitUnseenIds: new Set(),
        explicitUnseenSeKeys: new Set(),
        seenTs: Object.create(null),
        unseenTs: Object.create(null)
    };

    let __rfBeepAudioCtx = null;
    let userAudioUnlocked = false;
    function getBeepAudioCtx(allowCreate = false) {
        if (!allowCreate && !userAudioUnlocked) return null;
        try {
            const Ctx = global.AudioContext || global.webkitAudioContext;
            if (!Ctx) return null;
            if (!__rfBeepAudioCtx) __rfBeepAudioCtx = new Ctx();
            if (__rfBeepAudioCtx.state === 'suspended') __rfBeepAudioCtx.resume().catch(() => {});
            return __rfBeepAudioCtx;
        } catch (_) {
            return null;
        }
    }

    function isSoundAlertEnabled() {
        try {
            if (global.RfSound && typeof global.RfSound.isEnabled === 'function') {
                return Boolean(global.RfSound.isEnabled());
            }
            const raw = localStorage.getItem('rf_aio_sound_enabled_v1');
            return raw !== '0' && raw !== 'false';
        } catch (_) {
            return true;
        }
    }

    function playNewSuggestionBeep(force = false) {
        if (!force && !isSoundAlertEnabled()) return false;
        const now = Date.now();
        if (!force && (now - state.lastBeepAt) < 900) return false;
        state.lastBeepAt = now;
        try {
            const ctx = getBeepAudioCtx();
            if (!ctx) return false;
            const t0 = ctx.currentTime;
            // Clean dual-tone trading alert beep
            const freqs = [880, 1174.66];
            freqs.forEach((f, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(f, t0 + idx * 0.11);
                gain.gain.setValueAtTime(0.0001, t0 + idx * 0.11);
                gain.gain.exponentialRampToValueAtTime(0.18, t0 + idx * 0.11 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.11 + 0.16);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(t0 + idx * 0.11);
                osc.stop(t0 + idx * 0.11 + 0.18);
            });
            return true;
        } catch (_) {
            return false;
        }
    }

    function computeListTotals(records) {
        let profit = 0;
        let loss = 0;
        for (const r of records) {
            const pnl = computeRowPnl(r);
            if (pnl >= 0) profit += pnl;
            else loss += Math.abs(pnl);
        }
        const totalProfit = Math.round(profit);
        const totalLoss = Math.round(loss);
        return {
            count: records.length,
            profit: totalProfit,
            loss: totalLoss,
            net: totalProfit - totalLoss
        };
    }

    function createEmptyLifetime() {
        const out = { schemaV: LIFETIME_SCHEMA_VERSION };
        MODULES.forEach(m => {
            out[m.id] = { tgt1: 0, tgt2: 0, sl: 0, totalProfit: 0, totalLoss: 0, settledIds: {} };
        });
        return out;
    }

    function escapeHtml(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeModuleId(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (!s) return 'ai_charts';
        if (s.includes('ALL-IN-ONE') || s.includes('ALL IN ONE') || s === 'AIO' || s === 'MCX' || s === 'INDEX' || s === 'NSE') return 'aio';
        if (s.includes('CANDLE') || s === 'CANDLE_CHART_BASIC') return 'candle_chart_basic';
        if (s.includes('DIGITAL') || s === 'AI_DIGITAL') return 'ai_digital';
        if (s.includes('CHART') || s === 'AI_CHARTS') return 'ai_charts';
        return 'ai_charts';
    }

    function getModuleMeta(raw) {
        return MODULE_BY_KEY[normalizeModuleId(raw)] || MODULES[3];
    }

    function parsePriceNum(v) {
        if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
        const cleaned = String(v ?? '').replace(/[^0-9.-]/g, '');
        if (!cleaned) return 0;
        const n = Number(cleaned);
        return Number.isFinite(n) ? n : 0;
    }

    function roundEntry010(v) {
        const n = parsePriceNum(v);
        if (!Number.isFinite(n) || n <= 0) return 0;
        return Math.round(n * 10) / 10;
    }

    function roundSlInt(v) {
        const n = parsePriceNum(v);
        if (!Number.isFinite(n) || n <= 0) return 0;
        return Math.round(n);
    }

    function fmtNum(v, decimals = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    }

    function fmtInr(v, decimals = 0) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '₹0';
        const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
        const abs = Math.abs(n);
        return `${sign}₹${abs.toLocaleString('en-IN', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        })}`;
    }

    function getIstNowParts(ms = Date.now()) {
        const d = new Date(Number(ms) || Date.now());
        const formatter = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: 'short',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true
        });
        const parts = {};
        for (const p of formatter.formatToParts(d)) parts[p.type] = p.value;
        const isoFmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        const isoDate = isoFmt.format(d); // YYYY-MM-DD
        const dateLabel = `${parts.day} ${parts.month} ${parts.year}`;
        const hh = String(parts.hour || '12').padStart(2, '0');
        const mm = String(parts.minute || '00').padStart(2, '0');
        const ap = String(parts.dayPeriod || 'AM').toUpperCase();
        return { isoDate, dateLabel, time12: `${hh}:${mm} ${ap}`, ms: d.getTime() };
    }

    function formatAgeSuffix(createdMs, nowMs = Date.now()) {
        const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
        const hrs = Math.floor(diffSec / 3600);
        const mins = Math.floor((diffSec % 3600) / 60);
        if (hrs > 0 && mins > 0) return `(${hrs} H ${mins} M)`;
        if (hrs > 0) return `(${hrs} H)`;
        return `(${Math.max(0, mins)} M)`;
    }

    function formatMinAgoSuffix(createdMs, nowMs = Date.now()) {
        const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
        const totalMins = Math.floor(diffSec / 60);
        if (totalMins < 1) return '(Just Now)';
        if (totalMins < 60) return `(${totalMins} Min Ago)`;
        const hrs = Math.floor(totalMins / 60);
        const rem = totalMins % 60;
        if (hrs < 24) return rem > 0 ? `(${hrs} H ${rem} M Ago)` : `(${hrs} H Ago)`;
        const days = Math.floor(hrs / 24);
        const remH = hrs % 24;
        return remH > 0 ? `(${days} D ${remH} H Ago)` : `(${days} D Ago)`;
    }

    function fmtPtsCompact(val) {
        if (!Number.isFinite(val)) return '--';
        const rounded = Math.round(val * 10) / 10;
        const sign = rounded > 0 ? '+' : '';
        return `${sign}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
    }

    function fmtPctCompact(val) {
        if (!Number.isFinite(val)) return '--';
        const rounded = Math.round(val * 10) / 10;
        const sign = rounded > 0 ? '+' : '';
        return `${sign}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
    }

    function formatSlCellInfo(rec) {
        const sl = Number(rec?.sl) || 0;
        const entry = Number(rec?.entry) || 0;
        if (!rec?.isSpecialEquities || sl <= 0 || entry <= 0) {
            const txt = `₹${fmtNum(sl, 0)}`;
            return { text: txt, html: escapeHtml(txt), title: '', isMulti: false };
        }
        const slPtsRaw = Number.isFinite(Number(rec.slPts)) && Number(rec.slPts) > 0
            ? Number(rec.slPts)
            : Math.max(0, entry - sl);
        const slPctRaw = Number.isFinite(Number(rec.slPct)) && Number(rec.slPct) > 0
            ? Number(rec.slPct)
            : (slPtsRaw / entry) * 100;
        const slPts = Math.round(slPtsRaw * 10) / 10;
        const slPct = Math.round(slPctRaw * 10) / 10;
        const ptsStr = Number.isInteger(slPts) ? String(slPts) : slPts.toFixed(1);
        const pctStr = Number.isInteger(slPct) ? String(slPct) : slPct.toFixed(1);
        const line1 = `₹${fmtNum(sl, 2)}`;
        const line2 = `-${ptsStr} (${pctStr}%)`;
        return {
            text: `${line1} (${line2})`,
            html: `<span class="eq-lv-main">${escapeHtml(line1)}</span><span class="eq-lv-sub">${escapeHtml(line2)}</span>`,
            title: `SL: ₹${fmtNum(sl, 2)} (-${slPts.toFixed(1)} pts / -${slPct.toFixed(1)}%)`,
            isMulti: true
        };
    }

    function computeTgtPointsInfo(rec) {
        const entry = Number(rec?.entry) || 0;
        const t1 = Number(rec?.target1) || 0;
        const t2 = Number(rec?.target2) || 0;
        if (entry <= 0) return { text: '--', html: '--', title: 'Entry unavailable', pos: false, isMulti: false };
        const p1 = t1 > 0 ? (t1 - entry) : NaN;
        const p2 = t2 > 0 ? (t2 - entry) : NaN;
        if (rec?.isSpecialEquities && Number.isFinite(p1) && Number.isFinite(p2)) {
            const pct1 = Number.isFinite(Number(rec.target1Pct)) && Number(rec.target1Pct) > 0
                ? Number(rec.target1Pct)
                : (p1 / entry) * 100;
            const pct2 = Number.isFinite(Number(rec.target2Pct)) && Number(rec.target2Pct) > 0
                ? Number(rec.target2Pct)
                : (p2 / entry) * 100;
            const slVal = Number(rec?.sl) || 0;
            const slPts = slVal > 0 ? Math.max(0, entry - slVal) : NaN;
            const slPct = Number.isFinite(Number(rec.slPct)) && Number(rec.slPct) > 0
                ? Number(rec.slPct)
                : (Number.isFinite(slPts) ? (slPts / entry) * 100 : NaN);
            const l1 = `${fmtPtsCompact(p1)} (${fmtPctCompact(pct1)})`;
            const l2 = `${fmtPtsCompact(p2)} (${fmtPctCompact(pct2)})`;
            return {
                text: `${l1} / ${l2}`,
                html: `<span class="eq-lv-main">${escapeHtml(l1)}</span><span class="eq-lv-sub">${escapeHtml(l2)}</span>`,
                title: `T1: ${fmtPtsCompact(p1)} pts (${fmtPctCompact(pct1)}) | T2: ${fmtPtsCompact(p2)} pts (${fmtPctCompact(pct2)})${Number.isFinite(slPts) ? ` | SL: -${slPts.toFixed(1)} pts (-${slPct.toFixed(1)}%)` : ''}`,
                pos: p1 > 0 || p2 > 0,
                isMulti: true
            };
        }
        if (Number.isFinite(p1) && Number.isFinite(p2)) {
            const txt = `${fmtPtsCompact(p1)} / ${fmtPtsCompact(p2)}`;
            return {
                text: txt,
                html: escapeHtml(txt),
                title: `Tgt 1 - Entry: ${fmtPtsCompact(p1)} pts | Tgt 2 - Entry: ${fmtPtsCompact(p2)} pts`,
                pos: p1 > 0 || p2 > 0,
                isMulti: false
            };
        }
        if (Number.isFinite(p1)) {
            const txt = `${fmtPtsCompact(p1)} pts`;
            return { text: txt, html: escapeHtml(txt), title: `Tgt 1 - Entry: ${fmtPtsCompact(p1)} pts`, pos: p1 > 0, isMulti: false };
        }
        if (Number.isFinite(p2)) {
            const txt = `${fmtPtsCompact(p2)} pts`;
            return { text: txt, html: escapeHtml(txt), title: `Tgt 2 - Entry: ${fmtPtsCompact(p2)} pts`, pos: p2 > 0, isMulti: false };
        }
        return { text: '--', html: '--', title: 'Target unavailable', pos: false, isMulti: false };
    }

    function buildGaugeArcPath(cx, cy, rOuter, rInner, startDeg, endDeg) {
        const rad = Math.PI / 180;
        const x1o = cx + rOuter * Math.cos(startDeg * rad);
        const y1o = cy - rOuter * Math.sin(startDeg * rad);
        const x2o = cx + rOuter * Math.cos(endDeg * rad);
        const y2o = cy - rOuter * Math.sin(endDeg * rad);
        const x2i = cx + rInner * Math.cos(endDeg * rad);
        const y2i = cy - rInner * Math.sin(endDeg * rad);
        const x1i = cx + rInner * Math.cos(startDeg * rad);
        const y1i = cy - rInner * Math.sin(startDeg * rad);
        return [
            `M ${x1o.toFixed(2)} ${y1o.toFixed(2)}`,
            `A ${rOuter} ${rOuter} 0 0 1 ${x2o.toFixed(2)} ${y2o.toFixed(2)}`,
            `L ${x2i.toFixed(2)} ${y2i.toFixed(2)}`,
            `A ${rInner} ${rInner} 0 0 0 ${x1i.toFixed(2)} ${y1i.toFixed(2)}`,
            'Z'
        ].join(' ');
    }

    function buildFiveSegmentGaugeSvg(pct) {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const segments = [
            { from: 179.0, to: 145.0, color: '#ef330a' }, // Red
            { from: 143.0, to: 109.0, color: '#f97316' }, // Orange
            { from: 107.0, to: 73.0,  color: '#facc15' }, // Yellow
            { from: 71.0,  to: 37.0,  color: '#84cc16' }, // Light Green
            { from: 35.0,  to: 1.0,   color: '#16a34a' }  // Green
        ];
        const cx = 56;
        const cy = 50;
        const arcs = segments.map(s =>
            `<path d="${buildGaugeArcPath(cx, cy, 46, 25, s.from, s.to)}" fill="${s.color}"></path>`
        ).join('');
        // 0% -> -86deg (left), 50% -> 0deg (straight up), 100% -> +86deg (right)
        const angleDeg = -86 + (clamped / 100) * 172;
        return `
            <svg viewBox="0 0 112 60" class="notif-gauge-svg" aria-hidden="true">
                ${arcs}
                <g class="notif-gauge-needle" style="transform: rotate(${angleDeg.toFixed(1)}deg); transform-origin: ${cx}px ${cy}px;">
                    <path d="M ${cx - 5.2} ${cy} L ${cx - 1.1} ${cy - 34} Q ${cx} ${cy - 36.2} ${cx + 1.1} ${cy - 34} L ${cx + 5.2} ${cy} A 5.8 5.8 0 1 1 ${cx - 5.2} ${cy} Z" class="notif-gauge-needle-body"></path>
                    <circle cx="${cx}" cy="${cy}" r="7.2" class="notif-gauge-hub"></circle>
                    <circle cx="${cx}" cy="${cy}" r="3.0" class="notif-gauge-hub-inner"></circle>
                </g>
            </svg>
        `;
    }

    function cleanBaseScript(raw) {
        let s = String(raw || '').trim().toUpperCase();
        s = s.replace(/^\^/, '').replace(/\.NS$/i, '').replace(/_INR$/i, '');
        if (s === 'NSEI' || s === 'NIFTY 50' || s === 'NIFTY50' || s === 'NIFTY') return 'NIFTY50';
        if (s === 'NSEBANK' || s === 'BANK NIFTY' || s === 'BANKNIFTY') return 'BANKNIFTY';
        if (s === 'BSESN' || s === 'SENSEX') return 'SENSEX';
        if (s === 'GOLD MINI' || s === 'GOLDM') return 'GOLDM';
        if (s === 'SILVER MINI' || s === 'SILVERM') return 'SILVERM';
        const firstToken = s.split(/\s+/)[0] || s;
        return firstToken.replace(/[^A-Z0-9&_-]/g, '') || s;
    }

    function resolveLotSize(scriptBase, explicitLot) {
        const num = Number(explicitLot);
        if (Number.isFinite(num) && num > 0) return Math.round(num);
        const eng = global.RfAiChartsEngine;
        if (eng && typeof eng.getLotSizeForSymbol === 'function') {
            const found = Number(eng.getLotSizeForSymbol(scriptBase));
            if (Number.isFinite(found) && found > 0) return Math.round(found);
        }
        const aio = global.RfAioStrategyEngine;
        if (aio && typeof aio.getAioLotSize === 'function') {
            const found = Number(aio.getAioLotSize(scriptBase));
            if (Number.isFinite(found) && found > 0) return Math.round(found);
        }
        return DEFAULT_LOTS[cleanBaseScript(scriptBase)] || 1;
    }

    const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

    function isoToExpiryTag(iso) {
        const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return '';
        const monIdx = Number(m[2]) - 1;
        if (monIdx < 0 || monIdx > 11) return '';
        return `${m[3]}${MONTHS_SHORT[monIdx]}${m[1]}`;
    }

    function fallbackScheduleExpiryTag(symbolBase, refMs = Date.now()) {
        const sym = cleanBaseScript(symbolBase);
        const istParts = {};
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });
        for (const p of fmt.formatToParts(new Date(Number(refMs) || Date.now()))) istParts[p.type] = p.value;
        const year = Number(istParts.year);
        const month = Number(istParts.month);
        const day = Number(istParts.day);
        const mins = (Number(istParts.hour === '24' ? 0 : istParts.hour) * 60) + Number(istParts.minute);
        const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        const dow = dowMap[istParts.weekday] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay();
        const isMcx = sym.includes('GOLD') || sym.includes('SILVER');
        const isSensex = sym === 'SENSEX';
        const isNifty = sym === 'NIFTY50' || sym === 'NIFTY';

        const lastWeekday = (y, m, targetDow) => {
            const last = new Date(Date.UTC(y, m, 0));
            const diff = (last.getUTCDay() - targetDow + 7) % 7;
            last.setUTCDate(last.getUTCDate() - diff);
            return last.toISOString().slice(0, 10);
        };

        if (isMcx) {
            const mcxDay = sym.includes('SILVER') ? 28 : 29;
            const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
            const dNum = Math.min(mcxDay, lastDay);
            if (day < dNum || (day === dNum && mins <= 1410)) {
                return isoToExpiryTag(`${year}-${String(month).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`);
            }
            const nm = month === 12 ? 1 : month + 1;
            const ny = month === 12 ? year + 1 : year;
            const nd = Math.min(mcxDay, new Date(Date.UTC(ny, nm, 0)).getUTCDate());
            return isoToExpiryTag(`${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`);
        }
        if (isNifty || isSensex) {
            const targetDow = isSensex ? 4 : 2;
            const d = new Date(Date.UTC(year, month - 1, day));
            let addDays = (targetDow - dow + 7) % 7;
            if (addDays === 0 && mins > 930) addDays = 7;
            d.setUTCDate(d.getUTCDate() + addDays);
            return isoToExpiryTag(d.toISOString().slice(0, 10));
        }
        const curLastTue = lastWeekday(year, month, 2);
        const curIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (curIso < curLastTue || (curIso === curLastTue && mins <= 930)) {
            return isoToExpiryTag(curLastTue);
        }
        const nm = month === 12 ? 1 : month + 1;
        const ny = month === 12 ? year + 1 : year;
        return isoToExpiryTag(lastWeekday(ny, nm, 2));
    }

    function resolveActiveExpiryTag(symbolBase, refMs = Date.now()) {
        const eng = global.RfAiChartsEngine;
        if (eng && typeof eng.resolveCurrentMonthOptionExpiry === 'function') {
            try {
                const resolved = eng.resolveCurrentMonthOptionExpiry(null, '', symbolBase, refMs);
                if (typeof resolved === 'string') {
                    const asTag = isoToExpiryTag(resolved) || (resolved.match(/\b(\d{2}[A-Z]{3}\d{4})\b/i)?.[1] || '').toUpperCase();
                    if (asTag) return asTag;
                } else if (resolved && resolved.expiryTag) {
                    return String(resolved.expiryTag).toUpperCase();
                }
            } catch (_) {}
        }
        return fallbackScheduleExpiryTag(symbolBase, refMs);
    }

    function parseContractParts(entry) {
        const rawText = String(entry.contractLabel || entry.scriptName || entry.symbol || '').toUpperCase();
        const base = cleanBaseScript(entry.symbolCode || entry.symbol || rawText);
        let side = String(entry.optionType || entry.side || entry.direction || '').toUpperCase();
        if (side.includes('PUT') || side.includes('PE') || side.includes('SELL') || side.includes('SHORT')) side = 'PUT';
        else side = 'CALL';

        const refMs = Number(entry.createdMs || entry.timestampMs || entry.eventMs || (Number(entry.signalTimeSec) ? Number(entry.signalTimeSec) * 1000 : Date.now())) || Date.now();
        const rawExpField = String(entry.expiryTag || entry.expiry || '').toUpperCase().trim();
        const expMatch = rawText.match(/\b(\d{2}[A-Z]{3}\d{4})\b/) || rawExpField.match(/\b(\d{2}[A-Z]{3}\d{4})\b/);
        let expiryTag = expMatch ? expMatch[1] : isoToExpiryTag(rawExpField);
        if (!expiryTag || expiryTag === '--') {
            expiryTag = resolveActiveExpiryTag(base, refMs);
        }

        let strike = entry.strike ? String(entry.strike).replace(/[^\d.]/g, '') : '';
        if (!strike) {
            const m = rawText.match(/\b(\d{3,6}(?:\.\d+)?)\s*(?:CE|PE|CALL|PUT)\b/);
            if (m) strike = m[1];
        }
        if (!strike || strike === '--') {
            const spot = readLivePriceForSymbol(base)?.price || 0;
            if (spot > 0) {
                const step = (base === 'NIFTY50') ? 50
                    : (base === 'BANKNIFTY' || base === 'SENSEX') ? 100
                    : (base.includes('GOLD') || base.includes('SILVER')) ? 1000
                    : (spot >= 2000 ? 20 : spot >= 1000 ? 10 : spot >= 500 ? 5 : 2);
                strike = String(Math.round(spot / step) * step);
            }
        }
        const lotSize = resolveLotSize(base, entry.lotSize);
        const expToday = isExpiryToday(expiryTag);
        return { base, side, expiryTag: expiryTag || '--', strike: strike || '--', lotSize, expToday };
    }

    function isExpiryToday(expiryTag) {
        const t = String(expiryTag || '').trim().toUpperCase();
        const m = t.match(/^(\d{2})([A-Z]{3})(\d{4})$/);
        if (!m) return false;
        const now = getIstNowParts();
        const nowParts = now.dateLabel.toUpperCase().split(/\s+/);
        return m[1] === nowParts[0] && m[2] === nowParts[1] && m[3] === nowParts[2];
    }

    const SIGNAL_COOLDOWN_MS = 15 * 60 * 1000;
    const MIN_SIGNAL_CHANCE_PCT = 85;
    const MAX_SIGNAL_CHANCE_PCT = 95;

    function parseIntervalSeconds(intervalStr) {
        const s = String(intervalStr || '5m').trim().toLowerCase();
        const m = s.match(/^(\d+)(s|m|h|d)$/);
        if (!m) return 300;
        const n = Number(m[1]) || 5;
        if (m[2] === 's') return n;
        if (m[2] === 'm') return n * 60;
        if (m[2] === 'h') return n * 3600;
        if (m[2] === 'd') return n * 86400;
        return 300;
    }

    function isConfirmedClosedCandleBar(sigTimeSec, intervalStr, nowMs = Date.now()) {
        const tSec = Number(sigTimeSec) || 0;
        if (tSec <= 0) return true;
        const startMs = tSec * 1000;
        const closeMs = startMs + parseIntervalSeconds(intervalStr) * 1000;
        // Reject ONLY when the bar is actively forming right now (mid-candle tick fluctuation)
        if (nowMs >= startMs && nowMs < closeMs) return false;
        return true;
    }

    function normalizeCanonicalIndexBase(raw) {
        const base = cleanBaseScript(raw);
        if (base === 'NIFTY50' || base === 'NIFTY' || base === 'NSEI') return 'NIFTY';
        if (base === 'BANKNIFTY' || base === 'NSEBANK') return 'BANKNIFTY';
        if (base === 'SENSEX' || base === 'BSESN') return 'SENSEX';
        if (base === 'GOLD' || base === 'GOLDM' || base === 'GOLDMINI') return 'GOLDM';
        if (base === 'SILVER' || base === 'SILVERM' || base === 'SILVERMINI') return 'SILVERM';
        return base;
    }

    function isSameActiveStrikeRecord(a, b) {
        if (!a || !b) return false;
        const baseA = normalizeCanonicalIndexBase(a.symbolBase || a.symbol || a.scriptName);
        const baseB = normalizeCanonicalIndexBase(b.symbolBase || b.symbol || b.scriptName);
        if (!baseA || !baseB || baseA !== baseB) return false;
        const strikeA = String(a.strike || '--').trim();
        const strikeB = String(b.strike || '--').trim();
        const sideA = String(a.side || '').toUpperCase();
        const sideB = String(b.side || '').toUpperCase();
        return strikeA !== '--' && strikeA === strikeB && sideA && sideA === sideB;
    }

    function findActiveOrCooldownConflict(rec) {
        if (!rec) return null;
        const recBase = normalizeCanonicalIndexBase(rec.symbolBase || rec.symbol || rec.scriptName);
        if (!recBase) return null;
        const recMs = Number(rec.createdMs) || Date.now();

        for (const r of state.entries) {
            if (!r || isDeletedRecord(r)) continue;
            const rBase = normalizeCanonicalIndexBase(r.symbolBase || r.symbol || r.scriptName);
            if (rBase !== recBase) continue;
            if (r.status === 'OPEN') {
                return { kind: isSameActiveStrikeRecord(r, rec) ? 'ACTIVE_SAME_STRIKE' : 'ACTIVE_SAME_INDEX', existing: r };
            }
            if (Math.abs(recMs - (Number(r.createdMs) || 0)) < SIGNAL_COOLDOWN_MS) {
                return { kind: 'COOLDOWN_SAME_INDEX', existing: r };
            }
        }
        for (const r of state.archive) {
            if (!r || isDeletedRecord(r)) continue;
            const rBase = normalizeCanonicalIndexBase(r.symbolBase || r.symbol || r.scriptName);
            if (rBase !== recBase) continue;
            if (Math.abs(recMs - (Number(r.createdMs) || 0)) < SIGNAL_COOLDOWN_MS) {
                return { kind: 'COOLDOWN_SAME_INDEX', existing: r };
            }
        }
        return null;
    }

    function getDedupKey(item) {
        const modId = normalizeModuleId(item.moduleId || item.module);
        const base = cleanBaseScript(item.symbolBase || item.symbol || item.scriptName);
        const strike = String(item.strike || '--');
        const side = String(item.side || 'CALL').toUpperCase();
        const dateIso = String(item.dateIso || getIstNowParts(item.createdMs).isoDate);
        return `${modId}|${dateIso}|${base}|${side}|${strike}`;
    }

    function getScriptEntryKey(item) {
        if (!item) return '';
        const base = cleanBaseScript(item.symbolBase || item.symbol || item.scriptName);
        const entryNum = roundEntry010(item.entry);
        if (!base || entryNum <= 0) return '';
        return `${base}::${entryNum.toFixed(1)}`;
    }

    function pruneLegacyStorageForQuota() {
        try {
            if (typeof localStorage === 'undefined') return 0;
            const stampKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('rf_candle_opt_stamp_')) {
                    stampKeys.push({ key: k, size: (localStorage.getItem(k) || '').length });
                }
            }
            stampKeys.sort((a, b) => b.size - a.size);
            let removed = 0;
            for (const item of stampKeys.slice(0, Math.max(4, Math.ceil(stampKeys.length * 0.6)))) {
                try {
                    localStorage.removeItem(item.key);
                    removed += 1;
                } catch (_) {}
            }
            return removed;
        } catch (_) {
            return 0;
        }
    }

    function pruneStaleCandleStampsOnBoot() {
        try {
            if (typeof localStorage === 'undefined') return;
            let totalStampChars = 0;
            const stampKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('rf_candle_opt_stamp_')) {
                    const v = localStorage.getItem(k) || '';
                    totalStampChars += v.length;
                    stampKeys.push({ key: k, size: v.length });
                }
            }
            if (totalStampChars > 1800000 || stampKeys.length > 12) {
                stampKeys.sort((a, b) => b.size - a.size);
                for (let i = 0; i < stampKeys.length; i++) {
                    if (totalStampChars <= 900000 && (stampKeys.length - i) <= 8) break;
                    try {
                        localStorage.removeItem(stampKeys[i].key);
                        totalStampChars -= stampKeys[i].size;
                    } catch (_) {}
                }
            }
        } catch (_) {}
    }

    function safeSetStorageJson(key, value) {
        if (typeof localStorage === 'undefined') return false;
        const raw = JSON.stringify(value);
        try {
            localStorage.setItem(key, raw);
            return true;
        } catch (_) {
            pruneLegacyStorageForQuota();
            try {
                localStorage.setItem(key, raw);
                return true;
            } catch (__err) {
                return false;
            }
        }
    }

    function extractCanonicalIdTokens(rawId) {
        const s = String(rawId || '').trim();
        if (!s) return [];
        const set = new Set([s]);
        const noEventTag = s.replace(/::(NEW|TGT_1_HIT|TGT_2_HIT|SL_HIT|TARGET_HIT|OPEN)$/i, '');
        if (noEventTag && noEventTag !== s) set.add(noEventTag);
        const stripPrefixes = token => {
            let cur = token;
            const m = cur.match(/^(?:aid_(?:ai_digital|ai_charts|candle_chart_basic|ai)_|ccb_|aio_)(.+)$/i);
            if (m && m[1]) {
                cur = m[1];
                set.add(cur);
            }
            return cur;
        };
        stripPrefixes(s);
        stripPrefixes(noEventTag);
        return Array.from(set).filter(Boolean);
    }

    function getCanonicalSignalKeys(rec) {
        if (!rec) return { ids: [], seKey: '' };
        if (typeof rec === 'string') {
            return { ids: extractCanonicalIdTokens(rec), seKey: '' };
        }
        const idSet = new Set();
        [rec.id, rec.recId, rec.sigId, rec.eventKey].forEach(val => {
            extractCanonicalIdTokens(val).forEach(t => idSet.add(t));
        });
        const seKey = getScriptEntryKey(rec);
        return { ids: Array.from(idSet), seKey };
    }

    function syncAioPinnedStorageForRecord(rec, isPin) {
        try {
            if (typeof localStorage === 'undefined' || !rec) return;
            const rawIds = [rec.sigId, rec.id].filter(Boolean).map(v => String(v).replace(/^aio_/, ''));
            if (!rawIds.length) return;
            const storageKey = 'rf_aio_pinned_ids_v1';
            let cur = [];
            try {
                const raw = localStorage.getItem(storageKey);
                const parsed = raw ? JSON.parse(raw) : [];
                if (Array.isArray(parsed)) cur = parsed.map(String);
            } catch (_) {}
            const nextSet = new Set(cur);
            let changed = false;
            rawIds.forEach(rid => {
                if (isPin) {
                    if (!nextSet.has(rid)) { nextSet.add(rid); changed = true; }
                } else {
                    if (nextSet.has(rid)) { nextSet.delete(rid); changed = true; }
                }
            });
            if (changed) {
                localStorage.setItem(storageKey, JSON.stringify(Array.from(nextSet)));
            }
        } catch (_) {}
    }

    function isPinnedKey(id, seKey, sigId) {
        const tokens = [
            ...extractCanonicalIdTokens(id),
            ...extractCanonicalIdTokens(sigId)
        ];
        for (const t of tokens) {
            if (state.pinnedIds.has(t) || state.lockedRecordsMap.has(t)) return true;
        }
        if (seKey && state.pinnedSeKeys.has(seKey)) return true;
        return false;
    }

    function isPinnedRecord(rec) {
        if (!rec) return false;
        if (isDeletedRecord(rec)) return false;
        if (rec.pinned) return true;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        if (ids.some(t => state.pinnedIds.has(t) || state.lockedRecordsMap.has(t))) return true;
        return Boolean(seKey && state.pinnedSeKeys.has(seKey));
    }

    function syncLockedRecordsMap() {
        const now = Date.now();
        for (const r of state.entries) {
            if (!r || isDeletedRecord(r)) continue;
            if (r.pinned && r.id) {
                const { ids, seKey } = getCanonicalSignalKeys(r);
                ids.forEach(t => {
                    state.pinnedIds.add(t);
                    if (!state.lockedTs[t]) state.lockedTs[t] = Number(r.lockedAtMs) || now;
                    delete state.unlockedTs[t];
                });
                if (seKey) {
                    state.pinnedSeKeys.add(seKey);
                    if (!state.lockedTs[seKey]) state.lockedTs[seKey] = Number(r.lockedAtMs) || now;
                    delete state.unlockedTs[seKey];
                }
                state.lockedRecordsMap.set(String(r.id), {
                    ...r,
                    pinned: true,
                    lockedAtMs: Number(r.lockedAtMs) || now
                });
            }
        }
        for (const [idKey, lockedRec] of state.lockedRecordsMap.entries()) {
            if (!lockedRec || isDeletedRecord(lockedRec)) {
                state.lockedRecordsMap.delete(idKey);
                continue;
            }
            const { ids, seKey } = getCanonicalSignalKeys(lockedRec);
            const hasPin = state.pinnedIds.has(idKey) || ids.some(t => state.pinnedIds.has(t)) || (seKey && state.pinnedSeKeys.has(seKey));
            if (!hasPin) {
                state.lockedRecordsMap.delete(idKey);
            }
        }
    }

    function savePinnedKeys() {
        if (!persistedLoaded) return;
        syncLockedRecordsMap();
        safeSetStorageJson(PINNED_KEY, {
            ids: Array.from(state.pinnedIds).slice(-2000),
            seKeys: Array.from(state.pinnedSeKeys).slice(-2000),
            lockedTs: state.lockedTs,
            unlockedTs: state.unlockedTs
        });
        const lockedObj = Object.create(null);
        for (const [idKey, val] of state.lockedRecordsMap.entries()) {
            if (val && !isDeletedRecord(val)) {
                lockedObj[idKey] = { ...val, pinned: true };
            }
        }
        safeSetStorageJson(LOCKED_RECORDS_KEY, lockedObj);
    }

    function setRecordPinned(rec, checked) {
        if (!rec) return;
        ensurePersistedLoaded();
        const isPin = Boolean(checked);
        const nowMs = Date.now();
        const recId = String(rec.id || rec.recId || '');
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        const mk = getDedupKey(rec);

        const matchesSameSignal = r => {
            if (!r) return false;
            const other = getCanonicalSignalKeys(r);
            if (ids.some(t => other.ids.includes(t))) return true;
            if (seKey && other.seKey && seKey === other.seKey) return true;
            if (mk && r.strike && r.strike !== '--' && rec.strike && rec.strike !== '--' && getDedupKey(r) === mk && Math.abs((Number(r.entry) || 0) - (Number(rec.entry) || 0)) <= 1.0) return true;
            return false;
        };

        if (isPin) {
            ids.forEach(t => {
                state.pinnedIds.add(t);
                state.lockedTs[t] = nowMs;
                delete state.unlockedTs[t];
            });
            if (seKey) {
                state.pinnedSeKeys.add(seKey);
                state.lockedTs[seKey] = nowMs;
                delete state.unlockedTs[seKey];
            }
            if (recId) {
                const norm = normalizeRecord({ ...rec, pinned: true, lockedAtMs: rec.lockedAtMs || nowMs }) || { ...rec, pinned: true, lockedAtMs: rec.lockedAtMs || nowMs };
                state.lockedRecordsMap.set(recId, { ...norm, pinned: true, lockedAtMs: rec.lockedAtMs || nowMs });
            }
        } else {
            ids.forEach(t => {
                state.pinnedIds.delete(t);
                state.lockedRecordsMap.delete(t);
                state.unlockedTs[t] = nowMs;
                delete state.lockedTs[t];
            });
            if (seKey) {
                state.pinnedSeKeys.delete(seKey);
                state.unlockedTs[seKey] = nowMs;
                delete state.lockedTs[seKey];
            }
            for (const [lk, lv] of state.lockedRecordsMap.entries()) {
                if (matchesSameSignal(lv)) {
                    state.lockedRecordsMap.delete(lk);
                    state.unlockedTs[lk] = nowMs;
                    delete state.lockedTs[lk];
                }
            }
        }

        for (const r of state.entries) {
            if (matchesSameSignal(r)) {
                r.pinned = isPin;
                r.lockedAtMs = isPin ? (r.lockedAtMs || nowMs) : 0;
                const rKeys = getCanonicalSignalKeys(r);
                if (isPin) {
                    rKeys.ids.forEach(t => {
                        state.pinnedIds.add(t);
                        state.lockedTs[t] = nowMs;
                        delete state.unlockedTs[t];
                    });
                    if (rKeys.seKey) {
                        state.pinnedSeKeys.add(rKeys.seKey);
                        state.lockedTs[rKeys.seKey] = nowMs;
                        delete state.unlockedTs[rKeys.seKey];
                    }
                    if (r.id) state.lockedRecordsMap.set(String(r.id), { ...r, pinned: true, lockedAtMs: r.lockedAtMs });
                } else {
                    rKeys.ids.forEach(t => {
                        state.pinnedIds.delete(t);
                        state.lockedRecordsMap.delete(t);
                        state.unlockedTs[t] = nowMs;
                        delete state.lockedTs[t];
                    });
                    if (rKeys.seKey) {
                        state.pinnedSeKeys.delete(rKeys.seKey);
                        state.unlockedTs[rKeys.seKey] = nowMs;
                        delete state.lockedTs[rKeys.seKey];
                    }
                }
            }
        }
        for (const r of state.archive) {
            if (matchesSameSignal(r)) {
                r.pinned = isPin;
                r.lockedAtMs = isPin ? (r.lockedAtMs || nowMs) : 0;
                const rKeys = getCanonicalSignalKeys(r);
                if (isPin) {
                    rKeys.ids.forEach(t => {
                        state.pinnedIds.add(t);
                        state.lockedTs[t] = nowMs;
                        delete state.unlockedTs[t];
                    });
                    if (rKeys.seKey) {
                        state.pinnedSeKeys.add(rKeys.seKey);
                        state.lockedTs[rKeys.seKey] = nowMs;
                        delete state.unlockedTs[rKeys.seKey];
                    }
                    if (r.id) state.lockedRecordsMap.set(String(r.id), { ...r, pinned: true, lockedAtMs: r.lockedAtMs });
                } else {
                    rKeys.ids.forEach(t => {
                        state.pinnedIds.delete(t);
                        state.lockedRecordsMap.delete(t);
                        state.unlockedTs[t] = nowMs;
                        delete state.lockedTs[t];
                    });
                    if (rKeys.seKey) {
                        state.pinnedSeKeys.delete(rKeys.seKey);
                        state.unlockedTs[rKeys.seKey] = nowMs;
                        delete state.lockedTs[rKeys.seKey];
                    }
                }
            }
        }

        syncAioPinnedStorageForRecord(rec, isPin);
        enforceContractOverTransitions();
        savePersisted();
        renderTable();

        try {
            if (typeof global.renderAiDigitalListTable === 'function') {
                const aidTab = document.getElementById('ai-digital-list-tab-content');
                if (aidTab && !aidTab.classList.contains('hidden')) {
                    global.renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
                }
            }
            if (global.RahulAllInOneTerminal && typeof global.RahulAllInOneTerminal.renderMasterLog === 'function') {
                const aioTab = document.getElementById('all-in-one-tab-content');
                if (aioTab && !aioTab.classList.contains('hidden')) {
                    global.RahulAllInOneTerminal.renderMasterLog();
                }
            }
        } catch (_) {}
    }

    function isExplicitlyUnseen(rec) {
        if (!rec) return false;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        if (ids.some(k => state.explicitUnseenIds.has(k))) return true;
        if (seKey && state.explicitUnseenSeKeys.has(seKey)) return true;
        return false;
    }

    function isSettledOrOutcomeStatus(rec) {
        if (!rec) return false;
        const st = String(rec.status || '').trim().toUpperCase();
        if (st === 'TGT_1_HIT' || st === 'TGT_2_HIT' || st === 'SL_HIT' || st === 'TARGET_HIT') return true;
        const tag = String(rec.eventTag || '').trim().toUpperCase();
        if (tag && tag !== 'NEW') return true;
        return false;
    }

    function isSeenKey(id, seKey, sigId) {
        const tokens = [
            ...extractCanonicalIdTokens(id),
            ...extractCanonicalIdTokens(sigId)
        ];
        if (tokens.some(t => state.explicitUnseenIds.has(t))) return false;
        if (seKey && state.explicitUnseenSeKeys.has(seKey)) return false;
        if (tokens.some(t => state.seenIds.has(t))) return true;
        if (seKey && state.seenSeKeys.has(seKey)) return true;
        return false;
    }

    function isRecordSeen(rec) {
        if (!rec) return false;
        if (isExplicitlyUnseen(rec)) return false;
        if (rec.seen === true) return true;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        if (ids.some(t => state.seenIds.has(t))) return true;
        if (seKey && state.seenSeKeys.has(seKey)) return true;
        if (isSettledOrOutcomeStatus(rec)) return true;
        return false;
    }

    function isRecordUnseen(rec) {
        if (!rec) return false;
        return !isRecordSeen(rec);
    }

    function markRecordAutoSeen(rec) {
        if (!rec) return;
        const nowMs = Date.now();
        rec.seen = true;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        ids.forEach(t => {
            state.seenIds.add(t);
            state.explicitUnseenIds.delete(t);
            state.seenTs[t] = nowMs;
            delete state.unseenTs[t];
        });
        if (seKey) {
            state.seenSeKeys.add(seKey);
            state.explicitUnseenSeKeys.delete(seKey);
            state.seenTs[seKey] = nowMs;
            delete state.unseenTs[seKey];
        }
    }

    function saveSeenKeys() {
        if (!persistedLoaded) return;
        safeSetStorageJson(SEEN_KEY, {
            ids: Array.from(state.seenIds).slice(-5000),
            seKeys: Array.from(state.seenSeKeys).slice(-5000),
            unseenIds: Array.from(state.explicitUnseenIds).slice(-3000),
            unseenSeKeys: Array.from(state.explicitUnseenSeKeys).slice(-3000),
            seenTs: state.seenTs,
            unseenTs: state.unseenTs
        });
    }

    function applySeenDomToRow(idVal, seenVal) {
        if (typeof document === 'undefined' || !idVal) return;
        const applyToRow = tr => {
            if (!tr) return;
            tr.classList.toggle('is-unseen', !seenVal);
            const btn = tr.querySelector('.notif-seen-btn');
            if (btn) {
                btn.classList.toggle('is-seen', seenVal);
                btn.classList.toggle('is-unseen', !seenVal);
                btn.title = seenVal ? 'Seen (click to mark as new)' : 'Mark as seen';
                btn.setAttribute('aria-pressed', seenVal ? 'true' : 'false');
                const ico = btn.querySelector('i');
                if (ico) {
                    ico.classList.toggle('fa-eye-slash', seenVal);
                    ico.classList.toggle('fa-eye', !seenVal);
                }
                const mobTag = btn.querySelector('.notif-chk-mob-tag.is-seen');
                if (mobTag) mobTag.textContent = seenVal ? 'Seen' : 'New';
            }
        };
        try {
            document.querySelectorAll('tr[data-rec-id]').forEach(tr => {
                if (tr.dataset.recId === idVal) applyToRow(tr);
            });
            document.querySelectorAll('tr[data-event-key]').forEach(tr => {
                if (tr.dataset.eventKey === idVal) applyToRow(tr);
            });
        } catch (_) {}
    }

    function syncHeaderSeenButtonState(btn, records, checkSeenFn = isRecordSeen) {
        if (!btn) return;
        const list = Array.isArray(records) ? records : [];
        const hasRows = list.length > 0;
        const allSeen = hasRows && list.every(r => Boolean(checkSeenFn(r)));
        const hasUnseen = hasRows && !allSeen;
        btn.classList.toggle('is-all-seen', allSeen);
        btn.classList.toggle('has-unseen', hasUnseen);
        btn.setAttribute('aria-pressed', allSeen ? 'true' : 'false');
        btn.title = allSeen
            ? 'All entries Seen (click to mark all Unseen)'
            : (hasUnseen ? 'Click to mark all visible entries Seen' : 'Toggle all entries Seen / Unseen');
        const ico = typeof btn.querySelector === 'function' ? btn.querySelector('i') : null;
        if (ico) {
            ico.classList.toggle('fa-eye-slash', allSeen);
            ico.classList.toggle('fa-eye', !allSeen);
        }
    }

    function applySeenStateToRecordInternal(rec, isSeen, nowMs, touchedDomIds) {
        if (!rec) return;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        ids.forEach(k => {
            if (isSeen) {
                state.seenIds.add(k);
                state.explicitUnseenIds.delete(k);
                state.seenTs[k] = nowMs;
                delete state.unseenTs[k];
            } else {
                state.seenIds.delete(k);
                state.explicitUnseenIds.add(k);
                state.unseenTs[k] = nowMs;
                delete state.seenTs[k];
            }
        });
        if (seKey) {
            if (isSeen) {
                state.seenSeKeys.add(seKey);
                state.explicitUnseenSeKeys.delete(seKey);
                state.seenTs[seKey] = nowMs;
                delete state.unseenTs[seKey];
            } else {
                state.seenSeKeys.delete(seKey);
                state.explicitUnseenSeKeys.add(seKey);
                state.unseenTs[seKey] = nowMs;
                delete state.seenTs[seKey];
            }
        }

        const idSet = new Set(ids);
        const matchesSame = r => {
            if (!r) return false;
            const other = getCanonicalSignalKeys(r);
            if (other.ids.some(t => idSet.has(t))) return true;
            return Boolean(seKey && other.seKey && seKey === other.seKey);
        };

        for (const r of state.entries) {
            if (matchesSame(r)) {
                r.seen = isSeen;
                if (r.id) touchedDomIds.add(r.id);
            }
        }
        for (const r of state.archive) {
            if (matchesSame(r)) {
                r.seen = isSeen;
                if (r.id) touchedDomIds.add(r.id);
            }
        }
        for (const ev of state.notifEvents) {
            if (matchesSame(ev)) {
                ev.seen = isSeen;
                if (ev.eventKey) touchedDomIds.add(ev.eventKey);
                if (ev.recId) touchedDomIds.add(ev.recId);
            }
        }
        for (const locked of state.lockedRecordsMap.values()) {
            if (matchesSame(locked)) locked.seen = isSeen;
        }
        ids.forEach(k => touchedDomIds.add(k));
    }

    function refreshCrossTabViewsAfterSeen() {
        try {
            if (typeof global.renderAiDigitalListTable === 'function') {
                const aidTab = document.getElementById('ai-digital-list-tab-content');
                if (aidTab && !aidTab.classList.contains('hidden')) {
                    global.renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
                }
            }
            if (global.RahulAllInOneTerminal && typeof global.RahulAllInOneTerminal.renderMasterLog === 'function') {
                const aioTab = document.getElementById('all-in-one-tab-content');
                if (aioTab && !aioTab.classList.contains('hidden')) {
                    global.RahulAllInOneTerminal.renderMasterLog();
                }
            }
        } catch (_) {}
    }

    function setRecordSeen(rec, seen = true, opts = {}) {
        if (!rec) return;
        ensurePersistedLoaded();
        const isSeen = Boolean(seen);
        const nowMs = Date.now();
        const touchedDomIds = new Set();

        applySeenStateToRecordInternal(rec, isSeen, nowMs, touchedDomIds);

        if (!opts.skipDom) {
            touchedDomIds.forEach(k => applySeenDomToRow(k, isSeen));
            if (state.activeView === 'notifications') {
                syncHeaderSeenButtonState(document.getElementById('notif-events-toggle-all-seen-btn'), dedupEventsKeepEarliest(state.notifEvents));
            } else if (state.activeView !== 'tips_count') {
                syncHeaderSeenButtonState(document.getElementById('notif-toggle-all-seen-btn'), getFilteredRows());
            }
        }

        if (!opts.skipSave) {
            savePersisted();
            refreshCrossTabViewsAfterSeen();
        }
    }

    function setRecordSeenBulk(recordsList, seen = true, opts = {}) {
        ensurePersistedLoaded();
        const list = Array.isArray(recordsList) ? recordsList.filter(Boolean) : [];
        if (list.length === 0) return false;
        const isSeen = Boolean(seen);
        const nowMs = Date.now();
        const touchedDomIds = new Set();

        for (const rec of list) {
            applySeenStateToRecordInternal(rec, isSeen, nowMs, touchedDomIds);
        }

        if (!opts.skipDom) {
            touchedDomIds.forEach(k => applySeenDomToRow(k, isSeen));
        }

        savePersisted();
        if (!opts.skipRender) {
            renderTable();
            refreshCrossTabViewsAfterSeen();
        }
        return isSeen;
    }

    function toggleVisibleSeen(recordsList, opts = {}) {
        ensurePersistedLoaded();
        const list = Array.isArray(recordsList)
            ? recordsList.filter(Boolean)
            : (state.activeView === 'notifications'
                ? dedupEventsKeepEarliest(state.notifEvents)
                : (state.activeView === 'tips_count' ? [] : getFilteredRows()));
        if (list.length === 0) return null;
        const checkFn = typeof opts.checkSeenFn === 'function' ? opts.checkSeenFn : isRecordSeen;
        const allSeen = list.every(r => Boolean(checkFn(r)));
        const nextSeen = !allSeen;
        setRecordSeenBulk(list, nextSeen, opts);
        return nextSeen;
    }

    function normalizeResultStatus(rawStatus, rawResultText) {
        const s = String(rawStatus || '').trim().toUpperCase();
        const r = String(rawResultText || '').trim().toUpperCase();
        const combined = `${s} ${r}`;
        if (s === 'TGT_2_HIT' || combined.includes('TGT 2') || combined.includes('TARGET 2') || combined.includes('TARGET_2') || combined.includes('T2 HIT')) {
            return 'TGT_2_HIT';
        }
        if (s === 'TGT_1_HIT' || s === 'TARGET_HIT' || combined.includes('TGT 1') || combined.includes('TARGET 1') || combined.includes('TARGET_1') || combined.includes('T1 HIT')) {
            return 'TGT_1_HIT';
        }
        if (s === 'SL_HIT' || combined.includes('SL HIT') || combined.includes('SL_HIT') || combined.includes('STOPLOSS') || combined.includes('STOP LOSS')) {
            return 'SL_HIT';
        }
        return 'OPEN';
    }

    function statusDisplayText(status) {
        if (status === 'TGT_2_HIT') return 'Tgt 2 Hit';
        if (status === 'TGT_1_HIT') return 'Tgt 1 Hit';
        if (status === 'SL_HIT') return 'SL Hit';
        return 'OPEN';
    }

    function computeRowPnl(rec) {
        if (!rec) return 0;
        const entry = Number(rec.entry) || 0;
        const ltp = Number(rec.liveLtp) || 0;
        if (entry <= 0 || ltp <= 0) return 0;
        const lot = resolveLotSize(rec.symbolBase || rec.symbol, rec.lotSize);
        return Math.round((ltp - entry) * lot);
    }

    function computeOpenChancePct(rec) {
        const entry = Number(rec?.entry) || 0;
        const ltp = Number(rec?.liveLtp) || 0;
        const t1 = Number(rec?.target1) || 0;
        const sl = Number(rec?.sl) || 0;
        if (entry <= 0 || ltp <= 0) return 70;
        if (t1 > entry && sl > 0 && sl < entry) {
            const ratio = (ltp - sl) / Math.max(0.01, t1 - sl);
            return Math.max(8, Math.min(95, Math.round(10 + ratio * 84)));
        }
        if (ltp >= entry) {
            return Math.max(55, Math.min(92, Math.round(55 + ((ltp - entry) / Math.max(1, entry)) * 120)));
        }
        return Math.max(12, Math.min(49, Math.round(50 - ((entry - ltp) / Math.max(1, entry)) * 150)));
    }

    function reconcileOptionResultFromPrices(rec, fromLiveOptionFeed = false) {
        if (!rec || typeof rec !== 'object') return rec;
        const entry = Number(rec.entry) || 0;
        if (rec.target1 > 0 && rec.target2 > 0 && rec.target2 < rec.target1) {
            const tmp = rec.target1;
            rec.target1 = rec.target2;
            rec.target2 = tmp;
        }
        if (entry > 0 && rec.sl >= entry) {
            rec.sl = roundSlInt(Math.max(1, entry * 0.85));
        }

        const ltp = Number(rec.liveLtp) || 0;
        const t1 = Number(rec.target1) || 0;
        const t2 = Number(rec.target2) || 0;
        const sl = Number(rec.sl) || 0;

        if (fromLiveOptionFeed && ltp > 0) {
            rec.isLiveOcLtp = true;
            rec.optPeakLtp = Math.max(Number(rec.optPeakLtp) || 0, ltp);
            rec.optTroughLtp = (Number(rec.optTroughLtp) > 0) ? Math.min(Number(rec.optTroughLtp), ltp) : ltp;
        }

        if (entry > 0 && ltp > 0) {
            const peak = Math.max(ltp, Number(rec.optPeakLtp) || 0);
            const troughRaw = Number(rec.optTroughLtp) || 0;
            const trough = troughRaw > 0 ? Math.min(ltp, troughRaw) : ltp;

            // Validate pre-existing confirmed flag against tracked option peaks/troughs
            if (rec.optOutcomeConfirmed) {
                if (rec.status === 'TGT_2_HIT' && !(t2 > entry && peak >= t2)) {
                    rec.optOutcomeConfirmed = false;
                } else if (rec.status === 'TGT_1_HIT' && !(t1 > entry && peak >= t1)) {
                    rec.optOutcomeConfirmed = false;
                } else if (rec.status === 'SL_HIT' && !(sl > 0 && trough <= sl && trough < entry)) {
                    rec.optOutcomeConfirmed = false;
                }
            }

            if (fromLiveOptionFeed) {
                if (t2 > entry && ltp >= t2) {
                    rec.status = 'TGT_2_HIT';
                    rec.optOutcomeConfirmed = true;
                } else if (t1 > entry && ltp >= t1 && rec.status !== 'TGT_2_HIT') {
                    rec.status = 'TGT_1_HIT';
                    rec.optOutcomeConfirmed = true;
                } else if (sl > 0 && ltp <= sl && ltp < entry && !rec.optOutcomeConfirmed) {
                    rec.status = 'SL_HIT';
                    rec.optOutcomeConfirmed = true;
                }
            }

            if (!rec.optOutcomeConfirmed) {
                // Unconfirmed or spot-derived status MUST NOT show false Target/SL Hit when option prices never reached it
                if (t2 > entry && ltp >= t2) {
                    rec.status = 'TGT_2_HIT';
                    if (fromLiveOptionFeed || rec.isLiveOcLtp) rec.optOutcomeConfirmed = true;
                } else if (t1 > entry && ltp >= t1) {
                    rec.status = 'TGT_1_HIT';
                    if (fromLiveOptionFeed || rec.isLiveOcLtp) rec.optOutcomeConfirmed = true;
                } else if (sl > 0 && ltp <= sl && ltp < entry) {
                    rec.status = 'SL_HIT';
                    if (fromLiveOptionFeed || rec.isLiveOcLtp) rec.optOutcomeConfirmed = true;
                } else {
                    rec.status = 'OPEN';
                }
            }
        }

        rec.resultText = statusDisplayText(rec.status);
        if (rec.status === 'TGT_2_HIT' || rec.status === 'TGT_1_HIT') {
            rec.chancePct = 100;
        } else if (rec.status === 'SL_HIT') {
            rec.chancePct = 0;
        } else if (Number(rec.signalStrengthPct) >= MIN_SIGNAL_CHANCE_PCT) {
            // Preserve verified technical confluence score strictly within 85%-95% while OPEN
            rec.chancePct = Math.min(MAX_SIGNAL_CHANCE_PCT, Math.max(MIN_SIGNAL_CHANCE_PCT, Math.round(Number(rec.signalStrengthPct))));
        } else if (entry > 0 && ltp > 0) {
            rec.chancePct = computeOpenChancePct(rec);
        }
        return rec;
    }

    function normalizeRecord(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const modMeta = getModuleMeta(raw.moduleId || raw.module || raw.source);
        const createdMs = Number(raw.createdMs || raw.timestampMs || (Number(raw.signalTimeSec) ? Number(raw.signalTimeSec) * 1000 : Date.now())) || Date.now();
        const dt = getIstNowParts(createdMs);
        const parsed = parseContractParts(raw);

        const entry = roundEntry010(raw.entry ?? raw.optEntry ?? raw.entryPrice ?? 0);
        const liveLtpRaw = parsePriceNum(raw.liveLtp ?? raw.ltp ?? raw.currentLtp ?? entry);
        const liveLtp = Number.isFinite(liveLtpRaw) && liveLtpRaw > 0 ? liveLtpRaw : entry;

        const target1 = parsePriceNum(raw.target1 ?? raw.tgt1 ?? raw.optTarget1 ?? 0) || 0;
        const target2 = parsePriceNum(raw.target2 ?? raw.tgt2 ?? raw.optTarget2 ?? 0) || 0;
        const isSpEqRaw = Boolean(raw.isSpecialEquities || String(raw.specialGroup || '').toLowerCase() === 'equities' || String(raw.specialTag || '').toUpperCase().includes('EQUIT'));
        const rawSl = parsePriceNum(raw.sl ?? raw.sl1 ?? raw.stopLoss ?? raw.optSl ?? raw.optSl1 ?? 0) || 0;
        const sl = rawSl > 0
            ? (isSpEqRaw ? Math.round(rawSl * 100) / 100 : roundSlInt(rawSl))
            : (entry > 0 ? (isSpEqRaw ? Math.round(entry * 0.89 * 100) / 100 : roundSlInt(entry * 0.85)) : 0);

        let status = normalizeResultStatus(raw.status, raw.resultText);
        // Never allow market-close expiry text to become SL unless price actually breached SL
        if (String(raw.resultText || '').toUpperCase().includes('MARKET CLOSE') && !(liveLtp > 0 && sl > 0 && liveLtp <= sl)) {
            status = 'OPEN';
        }

        const id = String(raw.id || `${modMeta.id}_${dt.isoDate}_${parsed.base}_${parsed.side}_${parsed.strike}_${Math.round(entry)}`);
        const initialSeen = !isExplicitlyUnseen({ id, sigId: raw.sigId, symbolBase: parsed.base, entry }) && (
            Boolean(raw.seen) ||
            isSeenKey(id, `${parsed.base}::${entry.toFixed(1)}`, raw.sigId) ||
            status === 'TGT_1_HIT' ||
            status === 'TGT_2_HIT' ||
            status === 'SL_HIT'
        );
        const rec = {
            id,
            moduleId: modMeta.id,
            moduleLabel: modMeta.label,
            source: modMeta.id,
            symbol: String(raw.symbolCode || raw.symbol || parsed.base),
            symbolBase: parsed.base,
            side: parsed.side,
            optionType: parsed.side === 'PUT' ? 'PE' : 'CE',
            expiryTag: parsed.expiryTag,
            expToday: parsed.expToday,
            strike: parsed.strike,
            lotSize: parsed.lotSize,
            contractLabel: `${parsed.base} ${parsed.expiryTag} ${parsed.strike} ${parsed.side === 'PUT' ? 'PE' : 'CE'} (Lot = ${parsed.lotSize})`,
            createdMs,
            dateIso: String(raw.dateIso || dt.isoDate),
            dateLabel: String(raw.dateLabel || dt.dateLabel),
            time12: String(raw.time12 || dt.time12),
            entry,
            liveLtp,
            target1,
            target2,
            sl,
            optionAtr14: Number.isFinite(Number(raw.optionAtr14)) && Number(raw.optionAtr14) > 0 ? Number(raw.optionAtr14) : 0,
            target1Pts: Number.isFinite(Number(raw.target1Pts)) ? Number(raw.target1Pts) : 0,
            target2Pts: Number.isFinite(Number(raw.target2Pts)) ? Number(raw.target2Pts) : 0,
            slPts: Number.isFinite(Number(raw.slPts)) ? Number(raw.slPts) : 0,
            target1Pct: Number.isFinite(Number(raw.target1Pct)) ? Number(raw.target1Pct) : 0,
            target2Pct: Number.isFinite(Number(raw.target2Pct)) ? Number(raw.target2Pct) : 0,
            slPct: Number.isFinite(Number(raw.slPct)) ? Number(raw.slPct) : 0,
            status,
            resultText: statusDisplayText(status),
            chancePct: Number.isFinite(Number(raw.chancePct ?? raw.possibilityPct ?? raw.confluenceScore ?? raw.strengthScore)) ? Math.round(Number(raw.chancePct ?? raw.possibilityPct ?? raw.confluenceScore ?? raw.strengthScore)) : 70,
            signalStrengthPct: Number.isFinite(Number(raw.signalStrengthPct ?? raw.confluenceScore ?? raw.strengthScore ?? raw.chancePct ?? raw.possibilityPct)) ? Math.max(0, Math.min(100, Math.round(Number(raw.signalStrengthPct ?? raw.confluenceScore ?? raw.strengthScore ?? raw.chancePct ?? raw.possibilityPct)))) : 0,
            confluenceScore: Number.isFinite(Number(raw.confluenceScore)) ? Math.round(Number(raw.confluenceScore)) : 0,
            pinned: Boolean(raw.pinned) || isPinnedKey(id, `${parsed.base}::${entry.toFixed(1)}`, raw.sigId),
            lockedAtMs: Number(raw.lockedAtMs) || 0,
            seen: initialSeen,
            optOutcomeConfirmed: Boolean(raw.optOutcomeConfirmed),
            isLiveOcLtp: Boolean(raw.isLiveOcLtp),
            lastLtpAt: Number(raw.lastLtpAt) > 0 ? Number(raw.lastLtpAt) : 0,
            optPeakLtp: Number(raw.optPeakLtp) > 0 ? Number(raw.optPeakLtp) : 0,
            optTroughLtp: Number(raw.optTroughLtp) > 0 ? Number(raw.optTroughLtp) : 0,
            interval: String(raw.interval || '5m').toLowerCase(),
            sigId: raw.sigId || null,
            signalTimeSec: Number(raw.signalTimeSec) || Math.floor(createdMs / 1000),
            isSpecialIndex: Boolean(raw.isSpecialIndex || raw.isSpecialMcx || raw.isSpecialEquities),
            isSpecialMcx: Boolean(raw.isSpecialMcx || String(raw.specialGroup || '').toLowerCase() === 'mcx' || String(raw.specialTag || '').toUpperCase().includes('MCX')),
            isSpecialEquities: Boolean(raw.isSpecialEquities || String(raw.specialGroup || '').toLowerCase() === 'equities' || String(raw.specialTag || '').toUpperCase().includes('EQUIT')),
            specialGroup: raw.specialGroup ? String(raw.specialGroup).toLowerCase() : (raw.isSpecialMcx ? 'mcx' : (raw.isSpecialEquities ? 'equities' : (raw.isSpecialIndex ? 'index' : ''))),
            specialTag: raw.specialTag ? String(raw.specialTag) : ''
        };
        reconcileOptionResultFromPrices(rec, false);
        if (isSettledOrOutcomeStatus(rec) && !isExplicitlyUnseen(rec)) {
            rec.seen = true;
        }
        return rec;
    }

    function shouldAdoptIncomingLtp(target, incoming) {
        const incLtp = Number(incoming?.liveLtp) || 0;
        if (incLtp <= 0) return false;
        const curLtp = Number(target?.liveLtp) || 0;
        if (curLtp <= 0) return true;
        const curLive = Boolean(target?.isLiveOcLtp) || (Number(target?.lastLtpAt) || 0) > 0;
        const incLive = Boolean(incoming?.isLiveOcLtp) || (Number(incoming?.lastLtpAt) || 0) > 0;
        if (curLive && !incLive) return false;
        if (incLive && !curLive) return true;
        const curTs = Number(target?.lastLtpAt) || 0;
        const incTs = Number(incoming?.lastLtpAt) || 0;
        if (curTs > 0 && incTs > 0) return incTs >= curTs;
        return curTs === 0;
    }

    function dedupKeepEarliest(list, tsField = 'createdMs') {
        if (!Array.isArray(list) || list.length === 0) return [];
        const sortedAsc = [...list].filter(Boolean).sort((a, b) => {
            const ta = Number(a[tsField]) || 0;
            const tb = Number(b[tsField]) || 0;
            if (ta !== tb) return ta - tb;
            return String(a.id || a.eventKey || '').localeCompare(String(b.id || b.eventKey || ''));
        });
        const out = [];
        const byScriptEntry = new Map();
        const byModKey = new Map();
        const byId = new Set();

        for (const item of sortedAsc) {
            const uid = item.id || item.eventKey || '';
            if (uid && byId.has(uid)) continue;

            const seKey = getScriptEntryKey(item);
            if (seKey && byScriptEntry.has(seKey)) {
                const kept = byScriptEntry.get(seKey);
                kept.pinned = Boolean(kept.pinned || item.pinned || isPinnedRecord(kept) || isPinnedRecord(item));
                const expUnseen = isExplicitlyUnseen(kept) || isExplicitlyUnseen(item);
                kept.seen = !expUnseen && Boolean(kept.seen || item.seen || isRecordSeen(kept) || isRecordSeen(item));
                if (shouldAdoptIncomingLtp(kept, item)) {
                    kept.liveLtp = item.liveLtp;
                    if (Number(item.lastLtpAt) > 0) kept.lastLtpAt = Number(item.lastLtpAt);
                }
                if (item.target1 > 0 && !(kept.target1 > 0)) kept.target1 = item.target1;
                if (item.target2 > 0 && !(kept.target2 > 0)) kept.target2 = item.target2;
                if (item.sl > 0 && !(kept.sl > 0)) kept.sl = item.sl;
                if (item.optPeakLtp > (kept.optPeakLtp || 0)) kept.optPeakLtp = item.optPeakLtp;
                if (item.optTroughLtp > 0 && (!(kept.optTroughLtp > 0) || item.optTroughLtp < kept.optTroughLtp)) kept.optTroughLtp = item.optTroughLtp;
                if (item.isLiveOcLtp) kept.isLiveOcLtp = true;
                if (item.optOutcomeConfirmed) {
                    kept.optOutcomeConfirmed = true;
                    kept.status = item.status;
                }
                reconcileOptionResultFromPrices(kept, false);
                if (isSettledOrOutcomeStatus(kept) && !isExplicitlyUnseen(kept)) kept.seen = true;
                continue;
            }

            if (tsField === 'createdMs') {
                const mk = getDedupKey(item);
                const prevSameMk = byModKey.get(mk);
                const isSameOpenStrikeSpam = Boolean(
                    prevSameMk &&
                    prevSameMk.status === 'OPEN' &&
                    item.status === 'OPEN' &&
                    isSameActiveStrikeRecord(prevSameMk, item)
                );
                if (prevSameMk && (isSameOpenStrikeSpam || (item.strike !== '--' && prevSameMk.strike !== '--' && Math.abs((Number(prevSameMk.entry) || 0) - (Number(item.entry) || 0)) <= 1.0))) {
                    prevSameMk.pinned = Boolean(prevSameMk.pinned || item.pinned || isPinnedRecord(prevSameMk) || isPinnedRecord(item));
                    const expUnseen = isExplicitlyUnseen(prevSameMk) || isExplicitlyUnseen(item);
                    prevSameMk.seen = !expUnseen && Boolean(prevSameMk.seen || item.seen || isRecordSeen(prevSameMk) || isRecordSeen(item));
                    if (shouldAdoptIncomingLtp(prevSameMk, item)) {
                        prevSameMk.liveLtp = item.liveLtp;
                        if (Number(item.lastLtpAt) > 0) prevSameMk.lastLtpAt = Number(item.lastLtpAt);
                    }
                    if (item.optPeakLtp > (prevSameMk.optPeakLtp || 0)) prevSameMk.optPeakLtp = item.optPeakLtp;
                    if (item.optTroughLtp > 0 && (!(prevSameMk.optTroughLtp > 0) || item.optTroughLtp < prevSameMk.optTroughLtp)) prevSameMk.optTroughLtp = item.optTroughLtp;
                    if (item.isLiveOcLtp) prevSameMk.isLiveOcLtp = true;
                    if (item.optOutcomeConfirmed) {
                        prevSameMk.optOutcomeConfirmed = true;
                        prevSameMk.status = item.status;
                    }
                    reconcileOptionResultFromPrices(prevSameMk, false);
                    if (isSettledOrOutcomeStatus(prevSameMk) && !isExplicitlyUnseen(prevSameMk)) prevSameMk.seen = true;
                    continue;
                }
                if (!prevSameMk) byModKey.set(mk, item);
            }

            if (uid) byId.add(uid);
            if (seKey) byScriptEntry.set(seKey, item);
            out.push(item);
        }
        return out;
    }

    function dedupEventsKeepEarliest(list) {
        if (!Array.isArray(list) || list.length === 0) return [];
        const sortedAsc = [...list].filter(Boolean).sort((a, b) => (Number(a.eventMs) || 0) - (Number(b.eventMs) || 0));
        const out = [];
        const bySe = new Map();
        const byKey = new Map();
        for (const ev of sortedAsc) {
            reconcileOptionResultFromPrices(ev, false);
            if (isSettledOrOutcomeStatus(ev) && !isExplicitlyUnseen(ev)) {
                ev.seen = true;
            }
            const ek = String(ev.eventKey || '');
            const seKey = getScriptEntryKey(ev);
            const existing = (seKey && bySe.get(seKey)) || (ek && byKey.get(ek)) || null;
            if (existing) {
                const expUnseen = isExplicitlyUnseen(existing) || isExplicitlyUnseen(ev);
                existing.seen = !expUnseen && Boolean(existing.seen || ev.seen || isRecordSeen(existing) || isRecordSeen(ev));
                if (shouldAdoptIncomingLtp(existing, ev)) {
                    existing.liveLtp = ev.liveLtp;
                    if (Number(ev.lastLtpAt) > 0) existing.lastLtpAt = Number(ev.lastLtpAt);
                    if (ev.isLiveOcLtp) existing.isLiveOcLtp = true;
                }
                if (ev.optOutcomeConfirmed) {
                    existing.optOutcomeConfirmed = true;
                    existing.status = ev.status;
                }
                reconcileOptionResultFromPrices(existing, false);
                if (isSettledOrOutcomeStatus(existing) && !isExplicitlyUnseen(existing)) {
                    existing.seen = true;
                }
                continue;
            }
            if (seKey) bySe.set(seKey, ev);
            if (ek) byKey.set(ek, ev);
            out.push(ev);
        }
        out.sort((a, b) => (Number(b.eventMs) || 0) - (Number(a.eventMs) || 0));
        return out.slice(0, MAX_EVENT_ROWS);
    }

    function isDeletedRecord(rec) {
        if (!rec) return false;
        const { ids, seKey } = getCanonicalSignalKeys(rec);
        if (ids.some(t => state.deletedIds.has(t))) return true;
        if (seKey && state.deletedSeKeys.has(seKey)) return true;
        return false;
    }

    function rebuildLifetimeFromArchive() {
        const fresh = createEmptyLifetime();
        for (const rec of state.archive) {
            if (!rec || !fresh[rec.moduleId]) continue;
            if (rec.status !== 'TGT_2_HIT' && rec.status !== 'SL_HIT') continue;
            const bucket = fresh[rec.moduleId];
            if (bucket.settledIds[rec.id]) continue;
            bucket.settledIds[rec.id] = rec.status;
            const pnl = computeRowPnl(rec);
            if (rec.status === 'TGT_2_HIT') {
                bucket.tgt2 += 1;
                if (pnl >= 0) bucket.totalProfit += pnl;
                else bucket.totalLoss += Math.abs(pnl);
            } else if (rec.status === 'SL_HIT') {
                bucket.sl += 1;
                if (pnl < 0) bucket.totalLoss += Math.abs(pnl);
                else bucket.totalProfit += pnl;
            }
        }
        state.lifetime = fresh;
    }

    function loadPersisted() {
        pruneStaleCandleStampsOnBoot();
        try {
            const rawDel = localStorage.getItem(DELETED_KEY);
            if (rawDel) {
                const parsedDel = JSON.parse(rawDel);
                if (Array.isArray(parsedDel.ids)) {
                    parsedDel.ids.filter(Boolean).map(String).forEach(k => state.deletedIds.add(k));
                }
                if (Array.isArray(parsedDel.seKeys)) {
                    parsedDel.seKeys.filter(Boolean).map(String).forEach(k => state.deletedSeKeys.add(k));
                }
            }
        } catch (_) {}
        try {
            const rawSeen = localStorage.getItem(SEEN_KEY);
            if (rawSeen) {
                const parsedSeen = JSON.parse(rawSeen);
                if (parsedSeen.seenTs && typeof parsedSeen.seenTs === 'object') {
                    Object.entries(parsedSeen.seenTs).forEach(([k, v]) => {
                        if (Number(v) > (state.seenTs[k] || 0)) state.seenTs[k] = Number(v);
                    });
                }
                if (parsedSeen.unseenTs && typeof parsedSeen.unseenTs === 'object') {
                    Object.entries(parsedSeen.unseenTs).forEach(([k, v]) => {
                        if (Number(v) > (state.unseenTs[k] || 0)) state.unseenTs[k] = Number(v);
                    });
                }
                if (Array.isArray(parsedSeen.ids)) {
                    parsedSeen.ids.filter(Boolean).map(String).forEach(k => {
                        if ((state.seenTs[k] || 1) >= (state.unseenTs[k] || 0)) {
                            state.seenIds.add(k);
                            state.explicitUnseenIds.delete(k);
                        }
                    });
                }
                if (Array.isArray(parsedSeen.seKeys)) {
                    parsedSeen.seKeys.filter(Boolean).map(String).forEach(k => {
                        if ((state.seenTs[k] || 1) >= (state.unseenTs[k] || 0)) {
                            state.seenSeKeys.add(k);
                            state.explicitUnseenSeKeys.delete(k);
                        }
                    });
                }
                if (Array.isArray(parsedSeen.unseenIds)) {
                    parsedSeen.unseenIds.filter(Boolean).map(String).forEach(k => {
                        if ((state.unseenTs[k] || 1) > (state.seenTs[k] || 0)) {
                            state.explicitUnseenIds.add(k);
                            state.seenIds.delete(k);
                        }
                    });
                }
                if (Array.isArray(parsedSeen.unseenSeKeys)) {
                    parsedSeen.unseenSeKeys.filter(Boolean).map(String).forEach(k => {
                        if ((state.unseenTs[k] || 1) > (state.seenTs[k] || 0)) {
                            state.explicitUnseenSeKeys.add(k);
                            state.seenSeKeys.delete(k);
                        }
                    });
                }
            }
        } catch (_) {}
        let hasPinnedStore = false;
        try {
            const rawPin = localStorage.getItem(PINNED_KEY);
            if (rawPin) {
                hasPinnedStore = true;
                const parsedPin = JSON.parse(rawPin);
                if (parsedPin.lockedTs && typeof parsedPin.lockedTs === 'object') {
                    Object.entries(parsedPin.lockedTs).forEach(([k, v]) => {
                        if (Number(v) > (state.lockedTs[k] || 0)) state.lockedTs[k] = Number(v);
                    });
                }
                if (parsedPin.unlockedTs && typeof parsedPin.unlockedTs === 'object') {
                    Object.entries(parsedPin.unlockedTs).forEach(([k, v]) => {
                        if (Number(v) > (state.unlockedTs[k] || 0)) state.unlockedTs[k] = Number(v);
                    });
                }
                if (Array.isArray(parsedPin.ids)) {
                    parsedPin.ids.filter(Boolean).map(String).forEach(k => {
                        if ((state.lockedTs[k] || 1) >= (state.unlockedTs[k] || 0)) state.pinnedIds.add(k);
                    });
                }
                if (Array.isArray(parsedPin.seKeys)) {
                    parsedPin.seKeys.filter(Boolean).map(String).forEach(k => {
                        if ((state.lockedTs[k] || 1) >= (state.unlockedTs[k] || 0)) state.pinnedSeKeys.add(k);
                    });
                }
            }
        } catch (_) {}
        try {
            const rawAioPinned = localStorage.getItem('rf_aio_pinned_ids_v1');
            if (rawAioPinned) {
                const arr = JSON.parse(rawAioPinned);
                if (Array.isArray(arr)) {
                    arr.filter(Boolean).map(String).forEach(rawId => {
                        const hubId = rawId.startsWith('aio_') ? rawId : `aio_${rawId}`;
                        if ((state.lockedTs[hubId] || state.lockedTs[rawId] || 1) >= (state.unlockedTs[hubId] || state.unlockedTs[rawId] || 0)) {
                            state.pinnedIds.add(rawId);
                            state.pinnedIds.add(hubId);
                            hasPinnedStore = true;
                        }
                    });
                }
            }
        } catch (_) {}
        try {
            const rawLocked = localStorage.getItem(LOCKED_RECORDS_KEY);
            if (rawLocked) {
                const parsedLocked = JSON.parse(rawLocked);
                if (parsedLocked && typeof parsedLocked === 'object') {
                    Object.entries(parsedLocked).forEach(([k, v]) => {
                        if (!v || typeof v !== 'object') return;
                        const lockTs = Number(v.lockedAtMs) || state.lockedTs[k] || 1;
                        if ((state.unlockedTs[k] || 0) > lockTs) return;
                        const norm = normalizeRecord({ ...v, pinned: true });
                        if (norm && !isDeletedRecord(norm)) {
                            const { ids, seKey } = getCanonicalSignalKeys(norm);
                            if (ids.some(t => (state.unlockedTs[t] || 0) > lockTs) || (seKey && (state.unlockedTs[seKey] || 0) > lockTs)) return;
                            norm.pinned = true;
                            norm.lockedAtMs = Number(v.lockedAtMs) || norm.lockedAtMs || Date.now();
                            state.lockedRecordsMap.set(String(k || norm.id), norm);
                            ids.forEach(t => state.pinnedIds.add(t));
                            if (seKey) state.pinnedSeKeys.add(seKey);
                            hasPinnedStore = true;
                        }
                    });
                }
            }
        } catch (_) {}
        try {
            const raw = localStorage.getItem(STORE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed.entries)) {
                    const loadedEntries = parsed.entries.map(normalizeRecord).filter(r => r && !isDeletedRecord(r));
                    if (loadedEntries.length > 0 || state.entries.length === 0) {
                        state.entries = loadedEntries;
                    }
                }
                if (Array.isArray(parsed.archive)) {
                    const loadedArch = parsed.archive.map(normalizeRecord).filter(r => r && !isDeletedRecord(r));
                    if (loadedArch.length > 0 || state.archive.length === 0) {
                        state.archive = loadedArch;
                    }
                }
                if (!hasPinnedStore) {
                    [...state.entries, ...state.archive].forEach(r => {
                        if (r && r.pinned) {
                            const { ids, seKey } = getCanonicalSignalKeys(r);
                            ids.forEach(t => state.pinnedIds.add(t));
                            if (seKey) state.pinnedSeKeys.add(seKey);
                        }
                    });
                }
            }
        } catch (_) {}

        // Hard-coded guarantee: always rehydrate every locked record straight into active entries
        if (state.lockedRecordsMap.size > 0) {
            const presentIds = new Set(state.entries.map(r => r.id));
            for (const lockedRec of state.lockedRecordsMap.values()) {
                if (lockedRec && !isDeletedRecord(lockedRec) && !presentIds.has(lockedRec.id)) {
                    state.entries.unshift({ ...lockedRec, pinned: true });
                    presentIds.add(lockedRec.id);
                }
            }
        }

        enforceContractOverTransitions();

        let loadedSchemaV = 0;
        try {
            const rawLife = localStorage.getItem(LIFETIME_KEY);
            if (rawLife) {
                const parsed = JSON.parse(rawLife);
                loadedSchemaV = Number(parsed?.schemaV) || 0;
                if (loadedSchemaV >= LIFETIME_SCHEMA_VERSION) {
                    state.lifetime.schemaV = LIFETIME_SCHEMA_VERSION;
                    MODULES.forEach(m => {
                        if (parsed && parsed[m.id]) {
                            state.lifetime[m.id] = {
                                tgt1: Number(parsed[m.id].tgt1) || 0,
                                tgt2: Number(parsed[m.id].tgt2) || 0,
                                sl: Number(parsed[m.id].sl) || 0,
                                totalProfit: Number(parsed[m.id].totalProfit) || 0,
                                totalLoss: Number(parsed[m.id].totalLoss) || 0,
                                settledIds: (parsed[m.id].settledIds && typeof parsed[m.id].settledIds === 'object') ? parsed[m.id].settledIds : {}
                            };
                        }
                    });
                }
            }
        } catch (_) {}

        if (loadedSchemaV < LIFETIME_SCHEMA_VERSION) {
            rebuildLifetimeFromArchive();
        }

        try {
            const rawEvents = localStorage.getItem(NOTIF_EVENTS_KEY);
            if (rawEvents) {
                const parsed = JSON.parse(rawEvents);
                if (Array.isArray(parsed)) {
                    const repaired = parsed
                        .filter(e => e && typeof e === 'object' && e.eventKey && !isDeletedRecord(e))
                        .map(e => {
                            const expRaw = String(e.expiryTag || '').trim().toUpperCase();
                            const validExp = expRaw.match(/^\d{2}[A-Z]{3}\d{4}$/) ? expRaw : (isoToExpiryTag(expRaw) || resolveActiveExpiryTag(e.symbolBase || e.symbol, e.eventMs));
                            const obj = reconcileOptionResultFromPrices({
                                ...e,
                                expiryTag: validExp || '--',
                                expToday: isExpiryToday(validExp)
                            }, false);
                            obj.seen = isRecordSeen({ ...obj, seen: Boolean(e.seen) });
                            return obj;
                        });
                    state.notifEvents = dedupEventsKeepEarliest(repaired);
                }
            }
        } catch (_) {}
        persistedLoaded = true;
    }

    function ensurePersistedLoaded() {
        if (!persistedLoaded) {
            loadPersisted();
        }
    }

    function buildDurableSnapshotPayload() {
        const lockedObj = Object.create(null);
        for (const [idKey, val] of state.lockedRecordsMap.entries()) {
            if (val && !isDeletedRecord(val)) {
                lockedObj[idKey] = { ...val, pinned: true };
            }
        }
        return {
            seenIds: Array.from(state.seenIds).slice(-5000),
            seenSeKeys: Array.from(state.seenSeKeys).slice(-5000),
            unseenIds: Array.from(state.explicitUnseenIds).slice(-3000),
            unseenSeKeys: Array.from(state.explicitUnseenSeKeys).slice(-3000),
            seenTs: state.seenTs,
            unseenTs: state.unseenTs,
            pinnedIds: Array.from(state.pinnedIds).slice(-2000),
            pinnedSeKeys: Array.from(state.pinnedSeKeys).slice(-2000),
            lockedRecords: lockedObj,
            lockedTs: state.lockedTs,
            unlockedTs: state.unlockedTs,
            deletedIds: Array.from(state.deletedIds).slice(-2000),
            deletedSeKeys: Array.from(state.deletedSeKeys).slice(-2000),
            updatedAt: Date.now()
        };
    }

    function applyDurableSnapshot(snap) {
        if (!snap || typeof snap !== 'object') return false;
        let changed = false;

        if (Array.isArray(snap.deletedIds)) {
            snap.deletedIds.filter(Boolean).map(String).forEach(k => {
                if (!state.deletedIds.has(k)) { state.deletedIds.add(k); changed = true; }
            });
        }
        if (Array.isArray(snap.deletedSeKeys)) {
            snap.deletedSeKeys.filter(Boolean).map(String).forEach(k => {
                if (!state.deletedSeKeys.has(k)) { state.deletedSeKeys.add(k); changed = true; }
            });
        }

        const rSeenTs = (snap.seenTs && typeof snap.seenTs === 'object') ? snap.seenTs : {};
        const rUnseenTs = (snap.unseenTs && typeof snap.unseenTs === 'object') ? snap.unseenTs : {};
        const fallbackSnapTs = Number(snap.updatedAt) || 1;

        const acceptSeen = (k, isSeKey) => {
            const seenT = Number(rSeenTs[k]) || fallbackSnapTs;
            const localUnseenT = Number(state.unseenTs[k]) || 0;
            if (seenT >= localUnseenT) {
                if (seenT > (state.seenTs[k] || 0)) state.seenTs[k] = seenT;
                const set = isSeKey ? state.seenSeKeys : state.seenIds;
                const opp = isSeKey ? state.explicitUnseenSeKeys : state.explicitUnseenIds;
                if (!set.has(k)) { set.add(k); changed = true; }
                if (opp.has(k)) { opp.delete(k); changed = true; }
            }
        };
        const acceptUnseen = (k, isSeKey) => {
            const unseenT = Number(rUnseenTs[k]) || fallbackSnapTs;
            const localSeenT = Number(state.seenTs[k]) || 0;
            if (unseenT > localSeenT) {
                if (unseenT > (state.unseenTs[k] || 0)) state.unseenTs[k] = unseenT;
                const set = isSeKey ? state.explicitUnseenSeKeys : state.explicitUnseenIds;
                const opp = isSeKey ? state.seenSeKeys : state.seenIds;
                if (!set.has(k)) { set.add(k); changed = true; }
                if (opp.has(k)) { opp.delete(k); changed = true; }
            }
        };

        if (Array.isArray(snap.seenIds)) snap.seenIds.filter(Boolean).map(String).forEach(k => acceptSeen(k, false));
        if (Array.isArray(snap.seenSeKeys)) snap.seenSeKeys.filter(Boolean).map(String).forEach(k => acceptSeen(k, true));
        if (Array.isArray(snap.unseenIds)) snap.unseenIds.filter(Boolean).map(String).forEach(k => acceptUnseen(k, false));
        if (Array.isArray(snap.unseenSeKeys)) snap.unseenSeKeys.filter(Boolean).map(String).forEach(k => acceptUnseen(k, true));

        const rLockedTs = (snap.lockedTs && typeof snap.lockedTs === 'object') ? snap.lockedTs : {};
        const rUnlockedTs = (snap.unlockedTs && typeof snap.unlockedTs === 'object') ? snap.unlockedTs : {};

        Object.entries(rUnlockedTs).forEach(([k, v]) => {
            const ut = Number(v) || 0;
            if (ut > (state.lockedTs[k] || 0) && ut > (state.unlockedTs[k] || 0)) {
                state.unlockedTs[k] = ut;
                delete state.lockedTs[k];
                if (state.pinnedIds.delete(k)) changed = true;
                if (state.pinnedSeKeys.delete(k)) changed = true;
                if (state.lockedRecordsMap.delete(k)) changed = true;
            }
        });

        if (Array.isArray(snap.pinnedIds)) {
            snap.pinnedIds.filter(Boolean).map(String).forEach(k => {
                const lt = Number(rLockedTs[k]) || fallbackSnapTs;
                if (lt >= (state.unlockedTs[k] || 0)) {
                    if (lt > (state.lockedTs[k] || 0)) state.lockedTs[k] = lt;
                    if (!state.pinnedIds.has(k)) { state.pinnedIds.add(k); changed = true; }
                }
            });
        }
        if (Array.isArray(snap.pinnedSeKeys)) {
            snap.pinnedSeKeys.filter(Boolean).map(String).forEach(k => {
                const lt = Number(rLockedTs[k]) || fallbackSnapTs;
                if (lt >= (state.unlockedTs[k] || 0)) {
                    if (lt > (state.lockedTs[k] || 0)) state.lockedTs[k] = lt;
                    if (!state.pinnedSeKeys.has(k)) { state.pinnedSeKeys.add(k); changed = true; }
                }
            });
        }
        if (snap.lockedRecords && typeof snap.lockedRecords === 'object') {
            Object.entries(snap.lockedRecords).forEach(([k, v]) => {
                if (!v || typeof v !== 'object') return;
                const lt = Number(rLockedTs[k] || v.lockedAtMs) || fallbackSnapTs;
                if (lt < (state.unlockedTs[k] || 0)) return;
                const norm = normalizeRecord({ ...v, pinned: true });
                if (norm && !isDeletedRecord(norm)) {
                    norm.pinned = true;
                    norm.lockedAtMs = Number(v.lockedAtMs) || norm.lockedAtMs || lt;
                    if (!state.lockedRecordsMap.has(k)) changed = true;
                    state.lockedRecordsMap.set(k, norm);
                    const { ids, seKey } = getCanonicalSignalKeys(norm);
                    ids.forEach(t => state.pinnedIds.add(t));
                    if (seKey) state.pinnedSeKeys.add(seKey);
                }
            });
        }

        for (const r of [...state.entries, ...state.archive]) {
            if (!r) continue;
            r.seen = isRecordSeen(r);
            r.pinned = isPinnedRecord(r);
            if (r.pinned) syncAioPinnedStorageForRecord(r, true);
        }
        for (const ev of state.notifEvents) {
            if (!ev) continue;
            ev.seen = isRecordSeen(ev);
        }

        if (changed) {
            enforceContractOverTransitions();
        }
        return changed;
    }

    function openDurableIdb() {
        return new Promise(resolve => {
            try {
                if (typeof indexedDB === 'undefined') { resolve(null); return; }
                const req = indexedDB.open(DURABLE_IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    try {
                        const db = req.result;
                        if (!db.objectStoreNames.contains(DURABLE_IDB_STORE)) {
                            db.createObjectStore(DURABLE_IDB_STORE);
                        }
                    } catch (_) {}
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
    }

    async function saveDurableIdb(payload) {
        try {
            const db = await openDurableIdb();
            if (!db) return;
            await new Promise(resolve => {
                try {
                    const tx = db.transaction(DURABLE_IDB_STORE, 'readwrite');
                    tx.objectStore(DURABLE_IDB_STORE).put(payload, 'current');
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch (_) { resolve(); }
            });
        } catch (_) {}
    }

    async function loadDurableIdb() {
        try {
            const db = await openDurableIdb();
            if (!db) return null;
            return await new Promise(resolve => {
                try {
                    const tx = db.transaction(DURABLE_IDB_STORE, 'readonly');
                    const req = tx.objectStore(DURABLE_IDB_STORE).get('current');
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => resolve(null);
                } catch (_) { resolve(null); }
            });
        } catch (_) {
            return null;
        }
    }

    function getCloudNotifDocRef() {
        try {
            if (typeof firebase === 'undefined' || !firebase.apps || firebase.apps.length === 0) return null;
            const auth = typeof firebase.auth === 'function' ? firebase.auth() : null;
            const user = auth && auth.currentUser;
            if (!user || !user.uid) return null;
            const db = typeof firebase.firestore === 'function' ? firebase.firestore() : null;
            if (!db) return null;
            return db.collection('users').doc(user.uid).collection('watchlist').doc(CLOUD_DOC_ID);
        } catch (_) {
            return null;
        }
    }

    let idbSyncTimer = null;
    function scheduleDurableBackupSync() {
        if (!persistedLoaded) return;
        if (idbSyncTimer) clearTimeout(idbSyncTimer);
        idbSyncTimer = setTimeout(() => {
            idbSyncTimer = null;
            const snapshot = buildDurableSnapshotPayload();
            saveDurableIdb(snapshot);
        }, 350);
        if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
        cloudSyncTimer = setTimeout(() => {
            cloudSyncTimer = null;
            const docRef = getCloudNotifDocRef();
            if (!docRef) return;
            try {
                const payload = buildDurableSnapshotPayload();
                docRef.set(payload, { merge: false }).catch(() => {});
            } catch (_) {}
        }, 1200);
    }

    async function hydrateFromDurableStores() {
        ensurePersistedLoaded();
        let anyChanged = false;
        try {
            const idbSnap = await loadDurableIdb();
            if (idbSnap && applyDurableSnapshot(idbSnap)) {
                anyChanged = true;
            }
        } catch (_) {}
        try {
            const docRef = getCloudNotifDocRef();
            if (docRef) {
                const snap = await docRef.get();
                if (snap && snap.exists) {
                    const cloudData = snap.data();
                    if (applyDurableSnapshot(cloudData)) {
                        anyChanged = true;
                    }
                } else {
                    const initialPayload = buildDurableSnapshotPayload();
                    docRef.set(initialPayload, { merge: false }).catch(() => {});
                }
            }
        } catch (_) {}
        if (anyChanged) {
            savePersisted(true);
            renderTable();
            refreshCrossTabViewsAfterSeen();
            dispatchSpecialSyncEvent('cloud', {});
        }
    }

    function savePersisted(skipDurableSchedule = false) {
        if (!persistedLoaded) return;
        safeSetStorageJson(DELETED_KEY, {
            ids: Array.from(state.deletedIds).slice(-2000),
            seKeys: Array.from(state.deletedSeKeys).slice(-2000)
        });
        saveSeenKeys();
        savePinnedKeys();
        safeSetStorageJson(STORE_KEY, {
            entries: state.entries.slice(0, MAX_ACTIVE_ROWS),
            archive: state.archive.slice(0, MAX_ARCHIVE_ROWS)
        });
        safeSetStorageJson(LIFETIME_KEY, state.lifetime);
        safeSetStorageJson(NOTIF_EVENTS_KEY, state.notifEvents.slice(0, MAX_EVENT_ROWS));
        if (!skipDurableSchedule) {
            scheduleDurableBackupSync();
        }
    }

    function recordNotificationEvent(rec, eventTag = 'NEW', tsOverrideMs) {
        if (!rec || !rec.id) return;
        const eventKey = `${rec.id}::${eventTag}`;
        const seKey = getScriptEntryKey(rec);
        const existingIdx = state.notifEvents.findIndex(e =>
            e.eventKey === eventKey || (seKey && getScriptEntryKey(e) === seKey)
        );
        const isOutcomeAlert = eventTag === 'TGT_1_HIT' || eventTag === 'TGT_2_HIT' || eventTag === 'SL_HIT' || eventTag === 'TARGET_HIT';
        const computedSeen = isOutcomeAlert
            ? (!isExplicitlyUnseen(rec))
            : isRecordSeen(rec);
        const eventMs = Number(tsOverrideMs) > 0 ? Number(tsOverrideMs) : (rec.createdMs || Date.now());
        const ist = getIstNowParts(eventMs);
        const payload = {
            eventKey,
            eventTag,
            recId: rec.id,
            moduleId: rec.moduleId,
            moduleLabel: rec.moduleLabel,
            symbol: rec.symbol,
            symbolBase: rec.symbolBase,
            side: rec.side,
            optionType: rec.optionType,
            expiryTag: rec.expiryTag,
            expToday: Boolean(rec.expToday),
            strike: rec.strike,
            lotSize: rec.lotSize,
            entry: rec.entry,
            liveLtp: rec.liveLtp,
            target1: rec.target1,
            target2: rec.target2,
            sl: rec.sl,
            optionAtr14: Number(rec.optionAtr14) || 0,
            target1Pts: Number(rec.target1Pts) || 0,
            target2Pts: Number(rec.target2Pts) || 0,
            slPts: Number(rec.slPts) || 0,
            target1Pct: Number(rec.target1Pct) || 0,
            target2Pct: Number(rec.target2Pct) || 0,
            slPct: Number(rec.slPct) || 0,
            optOutcomeConfirmed: Boolean(rec.optOutcomeConfirmed),
            isLiveOcLtp: Boolean(rec.isLiveOcLtp),
            optPeakLtp: Number(rec.optPeakLtp) || 0,
            optTroughLtp: Number(rec.optTroughLtp) || 0,
            status: rec.status,
            resultText: statusDisplayText(rec.status),
            seen: computedSeen,
            eventMs,
            dateLabel: ist.dateLabel,
            time12: ist.time12,
            sigId: rec.sigId || null,
            signalTimeSec: rec.signalTimeSec,
            interval: rec.interval || '5m',
            isSpecialIndex: Boolean(rec.isSpecialIndex || rec.isSpecialMcx || rec.isSpecialEquities),
            isSpecialMcx: Boolean(rec.isSpecialMcx),
            isSpecialEquities: Boolean(rec.isSpecialEquities),
            specialGroup: rec.specialGroup ? String(rec.specialGroup) : '',
            specialTag: rec.specialTag ? String(rec.specialTag) : ''
        };
        if (existingIdx !== -1) {
            const prev = state.notifEvents[existingIdx];
            const keepPrevTime = (Number(prev.eventMs) || Infinity) <= eventMs;
            const prevOrOutcomeSeen = isExplicitlyUnseen(prev)
                ? false
                : Boolean(prev.seen || computedSeen || isOutcomeAlert);
            const mergedEv = {
                ...prev,
                liveLtp: shouldAdoptIncomingLtp(prev, rec) ? rec.liveLtp : prev.liveLtp,
                lastLtpAt: Math.max(Number(rec.lastLtpAt) || 0, Number(prev.lastLtpAt) || 0),
                target1: rec.target1 > 0 ? rec.target1 : prev.target1,
                target2: rec.target2 > 0 ? rec.target2 : prev.target2,
                sl: rec.sl > 0 ? rec.sl : prev.sl,
                optOutcomeConfirmed: Boolean(rec.optOutcomeConfirmed || prev.optOutcomeConfirmed),
                isLiveOcLtp: Boolean(rec.isLiveOcLtp || prev.isLiveOcLtp),
                optPeakLtp: Math.max(Number(rec.optPeakLtp) || 0, Number(prev.optPeakLtp) || 0),
                status: rec.optOutcomeConfirmed ? rec.status : prev.status,
                seen: prevOrOutcomeSeen,
                eventMs: keepPrevTime ? prev.eventMs : eventMs,
                dateLabel: keepPrevTime ? prev.dateLabel : ist.dateLabel,
                time12: keepPrevTime ? prev.time12 : ist.time12
            };
            state.notifEvents[existingIdx] = reconcileOptionResultFromPrices(mergedEv, false);
        } else {
            state.notifEvents.unshift(reconcileOptionResultFromPrices(payload, false));
        }
        state.notifEvents = dedupEventsKeepEarliest(state.notifEvents);
    }

    function seedNotificationEventsIfNeeded() {
        const combined = [...state.entries, ...state.archive];
        if (!combined.length) return;
        let added = false;
        const seen = new Set(state.notifEvents.map(e => e.recId));
        for (const rec of combined) {
            if (!rec || !rec.id) continue;
            if (!seen.has(rec.id)) {
                recordNotificationEvent(rec, rec.status && rec.status !== 'OPEN' ? rec.status : 'NEW', rec.createdMs);
                seen.add(rec.id);
                added = true;
            }
        }
        if (added) {
            state.notifEvents.sort((a, b) => (b.eventMs || 0) - (a.eventMs || 0));
        }
    }

    function registerLifetimeOutcome(rec) {
        if (!rec || !state.lifetime[rec.moduleId]) return;
        const bucket = state.lifetime[rec.moduleId];
        if (!bucket.settledIds) bucket.settledIds = {};
        if (rec.status !== 'TGT_2_HIT' && rec.status !== 'SL_HIT') return;
        if (bucket.settledIds[rec.id]) return;
        bucket.settledIds[rec.id] = rec.status;
        const pnl = computeRowPnl(rec);
        if (rec.status === 'TGT_2_HIT') {
            bucket.tgt2 += 1;
            if (pnl >= 0) bucket.totalProfit += pnl;
            else bucket.totalLoss += Math.abs(pnl);
        } else if (rec.status === 'SL_HIT') {
            bucket.sl += 1;
            if (pnl < 0) bucket.totalLoss += Math.abs(pnl);
            else bucket.totalProfit += pnl;
        }
    }

    function dedupList(list) {
        return dedupKeepEarliest(list, 'createdMs');
    }

    function enforceContractOverTransitions() {
        const lockedSeed = [];
        for (const [lk, lv] of state.lockedRecordsMap.entries()) {
            if (lv && !isDeletedRecord(lv)) lockedSeed.push({ ...lv, pinned: true });
            else state.lockedRecordsMap.delete(lk);
        }
        const combined = dedupKeepEarliest([...state.entries, ...state.archive, ...lockedSeed], 'createdMs');
        const stay = [];
        const moved = [];
        for (const rec of combined) {
            if (isDeletedRecord(rec)) continue;
            if (isPinnedRecord(rec)) {
                rec.pinned = true;
                rec.lockedAtMs = rec.lockedAtMs || Date.now();
            }
            reconcileOptionResultFromPrices(rec, false);
            if (!rec.pinned && (rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT')) {
                registerLifetimeOutcome(rec);
                moved.push(rec);
            } else {
                if (rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT') {
                    registerLifetimeOutcome(rec);
                }
                stay.push(rec);
            }
        }
        sortEntriesInPlace(stay);
        sortEntriesInPlace(moved);
        const lockedStay = stay.filter(r => r.pinned);
        const unlockedStay = stay.filter(r => !r.pinned).slice(0, Math.max(0, MAX_ACTIVE_ROWS - lockedStay.length));
        state.entries = [...lockedStay, ...unlockedStay];
        state.archive = moved.slice(0, MAX_ARCHIVE_ROWS);
        state.notifEvents = dedupEventsKeepEarliest(state.notifEvents);
        syncLockedRecordsMap();
    }

    function sortEntriesInPlace(arr) {
        arr.sort((a, b) => {
            const aPin = Boolean(a.pinned);
            const bPin = Boolean(b.pinned);
            if (aPin !== bPin) return aPin ? -1 : 1;
            if (aPin && bPin) {
                const aLock = Number(a.lockedAtMs) || 0;
                const bLock = Number(b.lockedAtMs) || 0;
                if (aLock !== bLock) return bLock - aLock;
            }
            const aOpen = a.status === 'OPEN' || a.status === 'TGT_1_HIT';
            const bOpen = b.status === 'OPEN' || b.status === 'TGT_1_HIT';
            if (aOpen !== bOpen) return aOpen ? -1 : 1;
            return (b.createdMs || 0) - (a.createdMs || 0);
        });
    }

    let __lastUpsertMutated = false;
    let __lastUpsertIsBrandNew = false;
    const ledgerRawFingerprints = new Map();

    function upsertSignal(raw, opts = {}) {
        ensurePersistedLoaded();
        __lastUpsertMutated = false;
        __lastUpsertIsBrandNew = false;
        const rec = normalizeRecord(raw);
        if (!rec || isDeletedRecord(rec)) return null;

        // Check existing in entries or archive (exact id, canonical id, same script+entry price, or active OPEN strike regardless of tick drift)
        const key = getDedupKey(rec);
        const seKey = getScriptEntryKey(rec);
        const recCanonIds = new Set(getCanonicalSignalKeys(rec).ids);
        const isMatch = r => {
            if (!r) return false;
            if (r.id === rec.id) return true;
            const otherIds = getCanonicalSignalKeys(r).ids;
            if (otherIds.some(t => recCanonIds.has(t))) return true;
            if (seKey && getScriptEntryKey(r) === seKey) return true;
            if (r.status === 'OPEN' && isSameActiveStrikeRecord(r, rec)) return true;
            return (getDedupKey(r) === key && r.strike !== '--' && rec.strike !== '--' && Math.abs((Number(r.entry) || 0) - (Number(rec.entry) || 0)) <= 1.0);
        };

        let foundIn = state.entries;
        let idx = state.entries.findIndex(isMatch);
        if (idx === -1) {
            idx = state.archive.findIndex(isMatch);
            if (idx !== -1) foundIn = state.archive;
        }

        let isBrandNew = false;
        let mutated = false;
        if (idx !== -1) {
            const existing = foundIn[idx];
            const isExactSameSignal = existing.id === rec.id || getCanonicalSignalKeys(existing).ids.some(t => recCanonIds.has(t));
            const prevStatus = existing.status;
            const prevLtp = Number(existing.liveLtp) || 0;
            const prevT1 = Number(existing.target1) || 0;
            const prevT2 = Number(existing.target2) || 0;
            const prevSl = Number(existing.sl) || 0;
            const prevPin = Boolean(existing.pinned);
            const prevSeen = Boolean(existing.seen);
            const prevLiveFlag = Boolean(existing.isLiveOcLtp);
            const prevConfirmed = Boolean(existing.optOutcomeConfirmed);
            const wasSeen = isRecordSeen(existing);
            const existingHasFreshLiveLtp = Boolean(
                existing.isLiveOcLtp ||
                (Number(existing.lastLtpAt) || 0) > 0 ||
                optionLtpCache.has(getOptionBatchKey(existing))
            );
            const allowIncomingLtp = Boolean(
                rec.liveLtp > 0 &&
                !opts.preserveLiveLtp &&
                !(existingHasFreshLiveLtp && !rec.isLiveOcLtp)
            );
            if (allowIncomingLtp && Math.abs(rec.liveLtp - prevLtp) > 0.005) {
                existing.prevLiveLtp = prevLtp || rec.liveLtp;
                existing.ltpTrend = rec.liveLtp > existing.prevLiveLtp ? 1 : -1;
                existing.liveLtp = rec.liveLtp;
                if (rec.isLiveOcLtp) existing.lastLtpAt = Number(rec.lastLtpAt) || Date.now();
                mutated = true;
            }
            applyOptionBatchQuoteToRecord(existing);
            // RULE 3: Lock single clean Entry, T1, T2, SL per setup — only update levels on exact same signal id (or if previously unset)
            if (rec.target1 > 0 && rec.target1 !== prevT1 && (isExactSameSignal || prevT1 <= 0)) { existing.target1 = rec.target1; mutated = true; }
            if (rec.target2 > 0 && rec.target2 !== prevT2 && (isExactSameSignal || prevT2 <= 0)) { existing.target2 = rec.target2; mutated = true; }
            if (rec.sl > 0 && rec.sl !== prevSl && (isExactSameSignal || prevSl <= 0)) { existing.sl = rec.sl; mutated = true; }
            if (rec.isLiveOcLtp && !prevLiveFlag) { existing.isLiveOcLtp = true; mutated = true; }
            if (rec.optOutcomeConfirmed) {
                if (!prevConfirmed || existing.status !== rec.status) mutated = true;
                existing.optOutcomeConfirmed = true;
                existing.status = rec.status;
            }
            reconcileOptionResultFromPrices(existing, Boolean(rec.isLiveOcLtp));
            existing.pinned = Boolean(existing.pinned || isPinnedRecord(existing) || rec.pinned);
            if (existing.pinned) {
                if (!prevPin) mutated = true;
                const { ids, seKey: ek } = getCanonicalSignalKeys(existing);
                ids.forEach(t => state.pinnedIds.add(t));
                if (ek) state.pinnedSeKeys.add(ek);
            }
            if (wasSeen && !isExplicitlyUnseen(existing)) {
                existing.seen = true;
            }
            // T1 / T2 / SL Hit transitions MUST keep entry Seen (never turn Unseen)
            if (existing.status !== prevStatus && (existing.status === 'TGT_1_HIT' || existing.status === 'TGT_2_HIT' || existing.status === 'SL_HIT')) {
                markRecordAutoSeen(existing);
                recordNotificationEvent(existing, existing.status, Date.now());
                mutated = true;
                if (state.hydrated && !opts.silent) {
                    playNewSuggestionBeep();
                }
            } else if (isSettledOrOutcomeStatus(existing) && !isExplicitlyUnseen(existing)) {
                markRecordAutoSeen(existing);
            }
            if (existing.status !== prevStatus || existing.seen !== prevSeen || Math.abs((Number(existing.liveLtp) || 0) - prevLtp) > 0.005) {
                mutated = true;
            }
        } else {
            // RULE 2: Strict Technical Strength Filter (CHANCE % 85%-95% only on confirmed closed candle)
            if (!opts.bypassClosedCandle && raw.isConfirmedClosedCandle === false && rec.status === 'OPEN') {
                return null;
            }
            const hasExplicitScore = [raw.signalStrengthPct, raw.confluenceScore, raw.strengthScore, raw.chancePct, raw.possibilityPct]
                .some(v => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)));
            const incomingScore = hasExplicitScore
                ? Math.round(Number(raw.signalStrengthPct ?? raw.confluenceScore ?? raw.strengthScore ?? raw.chancePct ?? raw.possibilityPct))
                : null;
            if (rec.isSpecialIndex && (incomingScore === null || incomingScore < MIN_SIGNAL_CHANCE_PCT)) {
                return null;
            }
            if (!opts.allowLowChance && rec.status === 'OPEN' && hasExplicitScore && incomingScore < MIN_SIGNAL_CHANCE_PCT) {
                return null;
            }

            // RULE 1: Strict Active Trade Lock & 15-minute cooldown (no duplicate signals for same Index/Script or Strike)
            if (!opts.bypassLock && !isSettledOrOutcomeStatus(rec)) {
                const conflict = findActiveOrCooldownConflict(rec);
                if (conflict) {
                    return null;
                }
            }

            isBrandNew = true;
            mutated = true;
            applyOptionBatchQuoteToRecord(rec);
            reconcileOptionResultFromPrices(rec, Boolean(rec.isLiveOcLtp));
            if (isSettledOrOutcomeStatus(rec) && !isExplicitlyUnseen(rec)) {
                markRecordAutoSeen(rec);
            }
            state.entries.unshift(rec);
            const evTag = isSettledOrOutcomeStatus(rec) ? rec.status : 'NEW';
            recordNotificationEvent(rec, evTag, state.hydrated ? Date.now() : (rec.createdMs || Date.now()));
            syncUnreadTabBadge();
            try {
                if (typeof CustomEvent === 'function' && typeof global.dispatchEvent === 'function') {
                    global.dispatchEvent(new CustomEvent('rf:new-signal', { detail: rec }));
                }
            } catch (_) {}
            __lastUpsertMutated = mutated;
            __lastUpsertIsBrandNew = isBrandNew;

            if (!opts.skipReconcileAll && mutated) {
                enforceContractOverTransitions();
            }
            if (!opts.skipSave && mutated) {
                savePersisted();
            }
            if (isBrandNew && !opts.skipPoll) {
                queueImmediateOptionLtpPoll();
            }
            let autoOpened = false;
            if (state.hydrated && !opts.silent) {
                playNewSuggestionBeep();
                updateLiveSignalAlertBar(rec);
                if (!opts.skipAutoOpen) {
                    autoOpened = true;
                    openNotificationMsgAllTab();
                }
            }
            if (!opts.skipRender && mutated && !autoOpened) {
                renderTable();
            }
            if (isSpecialSignalRecord(rec)) {
                dispatchSpecialSyncEvent('upsert', { rec, group: getSpecialGroupOfRecord(rec) });
            }
            return rec;
        }

        __lastUpsertMutated = mutated;
        __lastUpsertIsBrandNew = isBrandNew;

        if (!opts.skipReconcileAll && mutated) {
            enforceContractOverTransitions();
        }
        if (!opts.skipSave && mutated) {
            savePersisted();
        }
        if (isBrandNew && !opts.skipPoll) {
            queueImmediateOptionLtpPoll();
        }
        if (!opts.skipRender && mutated) {
            if (isBrandNew) {
                renderTable();
            } else {
                scheduleRender();
            }
        }
        if (mutated && isSpecialSignalRecord(rec)) {
            dispatchSpecialSyncEvent('upsert', { rec, group: getSpecialGroupOfRecord(rec) });
        }
        return rec;
    }

    function ingestAidLedgerArray(list, opts = {}) {
        if (!Array.isArray(list) || list.length === 0) return false;
        let anyMutated = false;
        let anyNew = false;
        const batchOpts = {
            skipRender: true,
            skipSave: true,
            skipReconcileAll: true,
            skipPoll: true,
            silent: Boolean(opts.silent),
            preserveLiveLtp: opts.preserveLiveLtp !== false
        };
        let latestNewRec = null;
        for (const item of list.slice(0, 600)) {
            if (!item || typeof item !== 'object') continue;
            const srcRaw = String(item.source || '').toLowerCase();
            const modLabel = srcRaw.includes('candle')
                ? 'CANDLE CHART BASIC'
                : (srcRaw.includes('chart') ? 'AI CHARTS' : 'AI DIGITAL');
            const entryNum = parsePriceNum(item.entry);
            if (entryNum <= 0) continue;
            const sigTimeSec = Number(item.signalTimeSec) || (Number(item.timestamp) ? Math.floor(Number(item.timestamp) / 1000) : 0);
            const tf = String(item.interval || '5m').toLowerCase();
            const pushedRec = upsertSignal({
                id: `aid_${srcRaw || 'ai'}_${item.id || item.sigId || ''}`,
                module: modLabel,
                symbol: item.scriptCode || item.symbol,
                symbolCode: item.scriptCode || item.symbol,
                contractLabel: item.contractLabel || item.pipeLabel || item.symbol,
                direction: item.direction,
                optionType: item.optType || item.optionType || item.direction,
                expiryTag: item.expiryTag,
                strike: item.optStrike || item.strike,
                lotSize: item.lotSize,
                entry: entryNum,
                liveLtp: parsePriceNum(item.liveLtp) > 0 ? parsePriceNum(item.liveLtp) : entryNum,
                target1: parsePriceNum(item.tgt1 ?? item.target1),
                target2: parsePriceNum(item.tgt2 ?? item.target2),
                sl: parsePriceNum(item.sl ?? item.sl1),
                status: item.status,
                resultText: item.resultText,
                isLiveOcLtp: Boolean(item.isLiveOc && Number(item.liveLtp) > 0 && Number(item.liveLtp) !== entryNum),
                optOutcomeConfirmed: Boolean(item.optOutcomeConfirmed),
                chancePct: item.possibilityPct,
                signalTimeSec: sigTimeSec,
                isConfirmedClosedCandle: isConfirmedClosedCandleBar(sigTimeSec, tf, Date.now()),
                timestampMs: Number(item.timestamp || item.createdAt) || 0,
                interval: tf,
                sigId: item.sigId || item.id
            }, batchOpts);
            if (__lastUpsertMutated) anyMutated = true;
            if (__lastUpsertIsBrandNew) {
                anyNew = true;
                if (pushedRec) latestNewRec = pushedRec;
            }
        }
        if (anyMutated && !opts.skipRender) {
            enforceContractOverTransitions();
            savePersisted();
            if (anyNew) {
                queueImmediateOptionLtpPoll();
                if (state.hydrated && !opts.silent && latestNewRec) {
                    playNewSuggestionBeep();
                    updateLiveSignalAlertBar(latestNewRec);
                    openNotificationMsgAllTab();
                } else {
                    renderTable();
                }
            } else {
                scheduleRender();
            }
        }
        return anyMutated;
    }

    function syncFromExistingLedgers(force = false) {
        let anyMutated = false;
        let anyNew = false;
        const batchOpts = { skipRender: true, skipSave: true, skipReconcileAll: true, skipPoll: true, preserveLiveLtp: true };

        // 1. Sync AI DIGITAL / AI CHARTS / Candle Chart Basic ledger (skip unchanged localStorage blobs)
        try {
            const aidKeys = [
                'rf_ai_digital_master_ledger_v2',
                'rf_ai_digital_master_ledger_v1',
                'rf_ai_digital_ledger_v1'
            ];
            for (const k of aidKeys) {
                const rawAid = localStorage.getItem(k);
                if (!rawAid) {
                    ledgerRawFingerprints.delete(k);
                    continue;
                }
                if (!force && ledgerRawFingerprints.get(k) === rawAid) continue;
                ledgerRawFingerprints.set(k, rawAid);
                const list = JSON.parse(rawAid);
                if (Array.isArray(list) && list.length > 0) {
                    if (ingestAidLedgerArray(list, { skipRender: true })) {
                        anyMutated = true;
                    }
                }
            }
        } catch (_) {}

        // 2. Sync All-in-One Terminal Master Signal Log (date-keyed object map rf_aio_locked_signals_v6_YYYY-MM-DD)
        try {
            const aioItems = [];
            const seenAioKeys = new Set();
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k) continue;
                if (k.startsWith('rf_aio_locked_signals_v6_') || k === 'rf_aio_master_signal_log_v1' || k === 'rf_aio_signal_log_v1') {
                    seenAioKeys.add(k);
                    const rawAio = localStorage.getItem(k);
                    if (!rawAio) continue;
                    if (!force && ledgerRawFingerprints.get(k) === rawAio) continue;
                    ledgerRawFingerprints.set(k, rawAio);
                    const parsed = JSON.parse(rawAio);
                    if (Array.isArray(parsed)) {
                        aioItems.push(...parsed);
                    } else if (parsed && typeof parsed === 'object') {
                        aioItems.push(...Object.values(parsed));
                    }
                }
            }
            for (const item of aioItems.slice(0, 200)) {
                if (!item || typeof item !== 'object') continue;
                const entryNum = parsePriceNum(item.entry);
                if (entryNum <= 0) continue;
                upsertSignal({
                    id: `aio_${item.id || ''}`,
                    module: 'ALL-IN-ONE TERMINAL',
                    symbol: item.symbolCode || item.symbol,
                    symbolCode: item.symbolCode || item.symbol,
                    contractLabel: item.scriptName || item.contractLabel,
                    direction: item.actionLabel || item.direction,
                    optionType: item.optType || item.optionType || item.actionLabel,
                    expiryTag: item.expiryTag,
                    strike: item.optStrike || item.strike,
                    lotSize: item.lotSize,
                    entry: entryNum,
                    liveLtp: parsePriceNum(item.liveLtp) > 0 ? parsePriceNum(item.liveLtp) : entryNum,
                    target1: parsePriceNum(item.tgt1 ?? item.target1),
                    target2: parsePriceNum(item.tgt2 ?? item.target2),
                    sl: parsePriceNum(item.sl ?? item.sl1),
                    status: item.status,
                    resultText: item.resultText || item.status,
                    chancePct: item.possibilityPct ?? item.chancePct ?? 74,
                    timestampMs: item.timestampMs || item.createdAtMs || (Number(item.signalTime) ? Number(item.signalTime) * 1000 : Date.now()),
                    sigId: item.id
                }, batchOpts);
                if (__lastUpsertMutated) anyMutated = true;
                if (__lastUpsertIsBrandNew) anyNew = true;
            }
            for (const fk of Array.from(ledgerRawFingerprints.keys())) {
                if ((fk.startsWith('rf_aio_locked_signals_v6_') || fk === 'rf_aio_master_signal_log_v1' || fk === 'rf_aio_signal_log_v1') && !seenAioKeys.has(fk)) {
                    ledgerRawFingerprints.delete(fk);
                }
            }
        } catch (_) {}

        // 3. Also pull live in-memory All-in-One signals if exposed (fingerprinted)
        try {
            const memSigs = global.RahulAllInOneTerminal?.getSignals?.();
            if (Array.isArray(memSigs) && memSigs.length > 0) {
                const memFp = memSigs.map(s => `${s?.id || ''}:${s?.status || ''}:${s?.entry || ''}:${s?.tgt1 || ''}:${s?.tgt2 || ''}:${s?.sl || s?.sl1 || ''}`).join('|');
                if (force || ledgerRawFingerprints.get('__aio_mem__') !== memFp) {
                    ledgerRawFingerprints.set('__aio_mem__', memFp);
                    for (const item of memSigs) {
                        if (!item) continue;
                        upsertSignal({ ...item, module: 'ALL-IN-ONE TERMINAL' }, batchOpts);
                        if (__lastUpsertMutated) anyMutated = true;
                        if (__lastUpsertIsBrandNew) anyNew = true;
                    }
                }
            }
        } catch (_) {}

        if (anyMutated || force) {
            enforceContractOverTransitions();
            if (anyMutated) savePersisted();
            if (anyNew) {
                queueImmediateOptionLtpPoll();
                renderTable();
            } else if (anyMutated) {
                scheduleRender();
            }
        }
    }

    // Background Candle Chart Basic scanner using segment SuperTrend + VWAP + ADX(14)>22
    const CCB_SCAN_SCRIPTS = [
        { oc: 'NIFTY', chart: '^NSEI' },
        { oc: 'SENSEX', chart: '^BSESN' },
        { oc: 'BANKNIFTY', chart: '^NSEBANK' },
        { oc: 'GOLDM', chart: 'GOLDM_INR' },
        { oc: 'SILVERM', chart: 'SILVERM_INR' },
        { oc: 'RELIANCE', chart: 'RELIANCE.NS' },
        { oc: 'TCS', chart: 'TCS.NS' },
        { oc: 'HDFCBANK', chart: 'HDFCBANK.NS' },
        { oc: 'ICICIBANK', chart: 'ICICIBANK.NS' },
        { oc: 'INFY', chart: 'INFY.NS' }
    ];
    let ccbScanInFlight = false;
    let ccbLastScanAt = 0;

    function parseYahooBars(yData) {
        if (Array.isArray(yData?.candles) && yData.candles.length > 0) {
            const raw = yData.candles;
            return (global.RfTvCharts && typeof global.RfTvCharts.sanitizeCandlesForTv === 'function')
                ? global.RfTvCharts.sanitizeCandlesForTv(raw)
                : raw.filter(c => c && Number.isFinite(Number(c.time)) && Number(c.close) > 0);
        }
        const res = yData?.chart?.result?.[0];
        const ts = res?.timestamp;
        const q = res?.indicators?.quote?.[0];
        if (!Array.isArray(ts) || !q || !Array.isArray(q.close)) return [];
        const bars = [];
        for (let i = 0; i < ts.length; i++) {
            const c = Number(q.close[i]);
            const o = Number(q.open?.[i] ?? c);
            const h = Number(q.high?.[i] ?? c);
            const l = Number(q.low?.[i] ?? c);
            if (!Number.isFinite(c) || c <= 0) continue;
            bars.push({
                time: Number(ts[i]),
                open: Number.isFinite(o) ? o : c,
                high: Number.isFinite(h) ? h : c,
                low: Number.isFinite(l) ? l : c,
                close: c,
                volume: Number(q.volume?.[i]) || 0
            });
        }
        return bars;
    }

    async function scanSingleCcbScript(sc, todayIso, eng) {
        try {
            const [yRes, oRes] = await Promise.all([
                fetch(`/api/yahoo?symbol=${encodeURIComponent(sc.chart)}&interval=5m`, { cache: 'no-store' }),
                fetch(`/api/option-chain?symbol=${encodeURIComponent(sc.oc)}&full=1`, { cache: 'no-store' })
            ]);
            if (!yRes.ok) return false;
            const yData = await yRes.json();
            const bars = parseYahooBars(yData);
            if (bars.length < 32) return false;
            let ocData = null;
            if (oRes.ok) {
                try {
                    const parsed = await oRes.json();
                    if (parsed && Array.isArray(parsed.rows) && parsed.rows.length > 0) ocData = parsed;
                } catch (_) {}
            }
            const gen = eng.generateCandleChartBasicSignals(bars, { symbol: sc.chart, interval: '5m' });
            if (!gen || !Array.isArray(gen.signals) || gen.signals.length === 0) return false;

            const todaySigs = gen.signals.filter(s => getIstNowParts((s.signalTime || s.time) * 1000).isoDate === todayIso);
            const picked = (todaySigs.length > 0 ? todaySigs : gen.signals.slice(-2));
            const planMap = new Map();
            let scriptMutated = false;
            let scriptNew = false;

            let latestNewCcbRec = null;
            for (const sig of picked) {
                const sigTimeSec = Number(sig.signalTime || sig.time) || 0;
                const closedOk = isConfirmedClosedCandleBar(sigTimeSec, '5m', Date.now());
                const plan = (typeof eng.buildOptionSuggestionPlan === 'function')
                    ? eng.buildOptionSuggestionPlan(sig, ocData, sc.chart, sc.oc, undefined, sig.entry)
                    : null;
                if (plan) planMap.set(sig.id, plan);
                const entryVal = plan ? Number(plan.optEntry) : Number(sig.entry);
                const t1Val = plan ? Number(plan.optTgt1) : Number(sig.tgt1);
                const t2Val = plan ? Number(plan.optTgt2) : Number(sig.tgt2);
                const slVal = plan ? Number(plan.optSl ?? plan.optSl1) : Number(sig.sl);
                const liveVal = (plan && Number(plan.liveAtmPrice) > 0) ? Number(plan.liveAtmPrice) : entryVal;
                const optStatus = (plan?.isLiveOc && Number(plan?.liveAtmPrice) > 0 && entryVal > 0)
                    ? ((t2Val > entryVal && liveVal >= t2Val) ? 'TGT 2 HIT'
                        : ((t1Val > entryVal && liveVal >= t1Val) ? 'TGT 1 HIT'
                            : ((slVal > 0 && liveVal <= slVal && liveVal < entryVal) ? 'SL HIT' : 'OPEN')))
                    : 'OPEN';
                const pushedRec = upsertSignal({
                    id: `ccb_${sig.id}`,
                    module: 'CANDLE CHART BASIC',
                    symbol: sc.oc,
                    symbolCode: sc.oc,
                    contractLabel: plan?.unifiedContractLabel || plan?.contractLabel || `${sc.oc} ${sig.direction === 'SELL' ? 'PE' : 'CE'}`,
                    direction: sig.direction,
                    optionType: plan?.optType || (sig.direction === 'SELL' ? 'PE' : 'CE'),
                    expiryTag: plan?.expiryTag,
                    strike: plan?.atmStrike,
                    lotSize: plan?.lotSize,
                    entry: entryVal,
                    liveLtp: liveVal,
                    target1: t1Val,
                    target2: t2Val,
                    sl: slVal,
                    status: optStatus,
                    isLiveOcLtp: Boolean(plan?.isLiveOc && Number(plan?.liveAtmPrice) > 0),
                    optOutcomeConfirmed: Boolean(plan?.isLiveOc && Number(plan?.liveAtmPrice) > 0 && optStatus !== 'OPEN'),
                    chancePct: sig.strengthScore ?? 0,
                    signalTimeSec: sigTimeSec,
                    isConfirmedClosedCandle: closedOk,
                    interval: '5m',
                    sigId: sig.id
                }, {
                    skipRender: true,
                    skipSave: true,
                    skipReconcileAll: true,
                    skipPoll: true,
                    preserveLiveLtp: !(plan?.isLiveOc && Number(plan?.liveAtmPrice) > 0)
                });
                if (__lastUpsertMutated) scriptMutated = true;
                if (__lastUpsertIsBrandNew) {
                    scriptNew = true;
                    if (pushedRec) latestNewCcbRec = pushedRec;
                }
            }

            if (scriptMutated) {
                enforceContractOverTransitions();
                savePersisted();
                if (scriptNew) {
                    queueImmediateOptionLtpPoll();
                    if (state.hydrated && latestNewCcbRec) {
                        playNewSuggestionBeep();
                        updateLiveSignalAlertBar(latestNewCcbRec);
                        openNotificationMsgAllTab();
                    } else {
                        renderTable();
                    }
                } else {
                    scheduleRender();
                }
            }

            if (typeof global.recordAiDigitalSignalsForLedger === 'function' && picked.length > 0) {
                global.recordAiDigitalSignalsForLedger(sc.oc, picked, planMap, {
                    source: 'candle_chart_basic',
                    interval: '5m',
                    silent: true,
                    skipRender: true
                });
            }
            return scriptMutated;
        } catch (_) {
            return false;
        }
    }

    async function scanCandleChartBasicSignals(force = false) {
        const eng = global.RfAiChartsEngine;
        if (!eng || typeof eng.generateCandleChartBasicSignals !== 'function') return;
        if (ccbScanInFlight) return;
        if (!force && (Date.now() - ccbLastScanAt) < 15000) return;

        ccbScanInFlight = true;
        try {
            const todayIso = getIstNowParts().isoDate;
            const batchSize = 3;
            let anyUpdated = false;
            for (let i = 0; i < CCB_SCAN_SCRIPTS.length; i += batchSize) {
                const batch = CCB_SCAN_SCRIPTS.slice(i, i + batchSize);
                const results = await Promise.all(batch.map(sc => scanSingleCcbScript(sc, todayIso, eng)));
                if (results.some(Boolean)) anyUpdated = true;
            }
            ccbLastScanAt = Date.now();
            if (anyUpdated && typeof global.renderAiDigitalListTable === 'function') {
                global.renderAiDigitalListTable({ skipAutoScan: true, skipPaneSync: true });
            }
        } finally {
            ccbScanInFlight = false;
        }
    }

    function triggerAllModuleScans(force = false) {
        syncFromExistingLedgers(Boolean(force));
        try {
            if (typeof global.scanAiDigitalScriptsForLedger === 'function') {
                global.scanAiDigitalScriptsForLedger('indices', Boolean(force), { silent: true });
                global.scanAiDigitalScriptsForLedger('stocks', Boolean(force), { silent: true });
            }
        } catch (_) {}
        scanCandleChartBasicSignals(Boolean(force));
    }

    function readLivePriceForSymbol(sym) {
        const clean = cleanBaseScript(sym);
        // Check global live price caches first (no network thrash)
        const lm = global.__rfLiveMarketSnapshot || global.lastLiveMarketData;
        if (lm && typeof lm === 'object') {
            const aliases = [sym, clean, `^${clean}`, `${clean}_INR`];
            for (const a of aliases) {
                if (lm[a] && Number(lm[a].price || lm[a].ltp) > 0) {
                    return {
                        price: Number(lm[a].price || lm[a].ltp),
                        chg: Number(lm[a].change ?? lm[a].chg ?? 0),
                        chgPct: Number(lm[a].changePct ?? lm[a].pct ?? 0)
                    };
                }
            }
            // Also check arrays inside live-market response
            const arr = lm.indices || lm.items || lm.quotes;
            if (Array.isArray(arr)) {
                for (const item of arr) {
                    const ic = cleanBaseScript(item.symbol || item.name || '');
                    if (ic === clean && Number(item.price || item.ltp) > 0) {
                        return {
                            price: Number(item.price || item.ltp),
                            chg: Number(item.change ?? 0),
                            chgPct: Number(item.changePct ?? item.pct ?? 0)
                        };
                    }
                }
            }
        }
        // Check DOM price badges populated by main app
        const domMap = {
            NIFTY50: ['aio-tick-nifty', 'hero-nifty-price', 'mc-nifty-price'],
            SENSEX: ['aio-tick-sensex', 'hero-sensex-price', 'mc-sensex-price'],
            BANKNIFTY: ['aio-tick-banknifty', 'hero-banknifty-price'],
            GOLDM: ['aio-tick-goldm', 'hero-goldm-price'],
            SILVERM: ['aio-tick-silverm', 'hero-silverm-price']
        };
        const ids = domMap[clean] || [];
        for (const id of ids) {
            const el = document.getElementById(id);
            if (!el) continue;
            const parsed = Number(String(el.textContent || '').replace(/[^0-9.-]/g, ''));
            if (Number.isFinite(parsed) && parsed > 0) {
                return { price: parsed, chg: 0, chgPct: 0 };
            }
        }
        return state.lastPriceCache[clean] || null;
    }

    // Real-time Option Chain Contract Live LTP Batch Cache (4-5x/sec exact strike/expiry CE/PE premiums)
    const optionLtpCache = new Map(); // batchKey -> { ltp, change, expiry, strike, atmStrike, delta, ts }
    let optBatchInFlight = false;
    let optBatchLastAt = 0;

    function normalizeBatchSymbol(raw) {
        const s = cleanBaseScript(raw || '');
        if (s === 'NIFTY50' || s === '^NSEI') return 'NIFTY';
        if (s === '^NSEBANK') return 'BANKNIFTY';
        if (s === '^BSESN') return 'SENSEX';
        return s || 'NIFTY';
    }

    function getOptionBatchKey(rec) {
        const sym = normalizeBatchSymbol(rec.symbolBase || rec.symbol);
        const exp = String(rec.expiryTag || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
        const strikeNum = Number(String(rec.strike || '').replace(/[^0-9.]/g, '')) || 0;
        const side = (rec.side === 'PUT' || rec.optionType === 'PE') ? 'PE' : 'CE';
        return `${sym}|${exp === '--' ? '' : exp}|${strikeNum}|${side}`;
    }

    function getLtpTrendClass(rec) {
        const trend = Number(rec.ltpTrend || 0);
        if (trend > 0) return 'is-ltp-up';
        if (trend < 0) return 'is-ltp-down';
        const ltp = Number(rec.liveLtp || 0);
        const entry = Number(rec.entry || 0);
        if (ltp > 0 && entry > 0) {
            if (ltp > entry + 0.004) return 'is-ltp-up';
            if (ltp < entry - 0.004) return 'is-ltp-down';
        }
        return '';
    }

    function applyLtpDomUpdate(el, ltpVal, rec, flashDir) {
        if (!el) return;
        const ltpStr = `₹${fmtNum(ltpVal, 2)}`;
        if (el.textContent !== ltpStr) {
            el.textContent = ltpStr;
        }
        const cls = getLtpTrendClass(rec);
        el.classList.toggle('is-ltp-up', cls === 'is-ltp-up');
        el.classList.toggle('is-ltp-down', cls === 'is-ltp-down');
        if (flashDir !== 0) {
            if (typeof global.rfFlashPriceElement === 'function') {
                global.rfFlashPriceElement(el, flashDir, 'is-ltp-flash-up', 'is-ltp-flash-down');
            } else {
                const nextSlot = (el.dataset && el.dataset.rfFlashSlot === 'a') ? 'b' : 'a';
                if (el.dataset) el.dataset.rfFlashSlot = nextSlot;
                el.classList.remove('is-ltp-flash-up', 'is-ltp-flash-down', 'is-ltp-flash-up-a', 'is-ltp-flash-up-b', 'is-ltp-flash-down-a', 'is-ltp-flash-down-b');
                el.classList.add(`${flashDir > 0 ? 'is-ltp-flash-up' : 'is-ltp-flash-down'}-${nextSlot}`);
            }
        }
    }

    function queueImmediateOptionLtpPoll() {
        optBatchLastAt = 0;
        if (!optBatchInFlight) pollLiveOptionLtps(true);
    }

    async function pollLiveOptionLtps(force = false) {
        if (document.hidden && !force) return;
        if (optBatchInFlight) return;
        const now = Date.now();
        if (!force && (now - optBatchLastAt) < 195) return;

        const keySet = new Set();
        const collectSource = state.entries.slice(0, 60);
        for (const r of collectSource) {
            if (!r) continue;
            keySet.add(getOptionBatchKey(r));
            if (keySet.size >= 60) break;
        }
        if (state.activeView === 'notifications' && keySet.size < 60) {
            for (const ev of state.notifEvents.slice(0, 40)) {
                if (!ev) continue;
                keySet.add(getOptionBatchKey(ev));
                if (keySet.size >= 60) break;
            }
        }
        if (keySet.size === 0) return;

        optBatchInFlight = true;
        optBatchLastAt = now;
        try {
            const itemsParam = Array.from(keySet).join(',');
            const res = await fetch(`/api/option-chain?action=ltp-batch&items=${encodeURIComponent(itemsParam)}`, {
                cache: 'no-store'
            });
            if (!res.ok) return;
            const json = await res.json();
            if (!json || !Array.isArray(json.quotes)) return;
            ingestOptionBatchQuotes(json.quotes);
        } catch (_) {
            // Silent retry on next 220ms tick
        } finally {
            optBatchInFlight = false;
        }
    }

    function ingestOptionBatchQuotes(quotes) {
        if (!Array.isArray(quotes) || quotes.length === 0) return 0;
        const ts = Date.now();
        let count = 0;
        for (const q of quotes) {
            if (q && q.key && Number(q.ltp) > 0) {
                optionLtpCache.set(q.key, {
                    ltp: Number(q.ltp),
                    change: Number(q.change || 0),
                    expiry: q.expiry || '',
                    strike: Number(q.strike || 0),
                    atmStrike: Number(q.atmStrike || 0),
                    delta: Number(q.delta || 0),
                    matchedExact: q.matchedExact !== false,
                    ts
                });
                count += 1;
            }
        }
        return count;
    }

    function expiryTagToIso(tag) {
        const s = String(tag || '').trim().toUpperCase();
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const m = s.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})$/);
        if (!m) return '';
        const idx = MONTHS_SHORT.indexOf(m[2]);
        if (idx === -1) return '';
        const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
        return `${yr}-${String(idx + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }

    function applyOptionBatchQuoteToRecord(rec) {
        const key = getOptionBatchKey(rec);
        const q = optionLtpCache.get(key);
        if (!q || !(q.ltp > 0)) return 0;

        // Strictly require matching strike & expiry so LTP only tracks this exact option contract
        const recStrike = Number(String(rec.strike || '').replace(/[^0-9.]/g, '')) || 0;
        if (recStrike > 0) {
            if (q.matchedExact === false) return 0;
            if (q.strike > 0 && Math.abs(q.strike - recStrike) > Math.max(0.5, recStrike * 0.002)) return 0;
        }
        const recExpIso = expiryTagToIso(rec.expiryTag);
        const qExpIso = expiryTagToIso(q.expiry);
        if (recExpIso && qExpIso && qExpIso !== recExpIso) return 0;

        rec.isLiveOcLtp = true;
        const prev = Number(rec.liveLtp || 0);
        if (Math.abs(q.ltp - prev) > 0.004) {
            rec.prevLiveLtp = prev > 0 ? prev : q.ltp;
            rec.ltpTrend = q.ltp > rec.prevLiveLtp ? 1 : -1;
            rec.liveLtp = q.ltp;
            rec.lastLtpAt = q.ts;
            return rec.ltpTrend;
        }
        rec.lastLtpAt = Math.max(Number(rec.lastLtpAt) || 0, Number(q.ts) || 0);
        if (!rec.ltpTrend && q.change !== 0) {
            rec.ltpTrend = q.change > 0 ? 1 : -1;
        }
        return 0;
    }

    function tickLivePricesFast() {
        const panel = document.getElementById('notification-msg-tab-content');
        if (!panel || panel.classList.contains('hidden')) return;

        // Kick off non-blocking 4-5x/sec exact option-contract LTP batch poll
        pollLiveOptionLtps(false);

        // 1. Update fullscreen 5-ticker strip (NIFTY 50, SENSEX, BANK NIFTY, SILVER MINI, GOLD MINI)
        if (state.isFullscreen) {
            for (const tk of FULLSCREEN_TICKERS) {
                const quote = readLivePriceForSymbol(tk.id);
                if (!quote) continue;
                state.lastTickerSnapshot[tk.id] = quote;
                const valEl = document.getElementById(`notif-fs-tick-${tk.id}`);
                if (valEl) {
                    const prev = Number(valEl.dataset.lastVal || 0);
                    const formatted = fmtNum(quote.price, tk.id.includes('GOLD') || tk.id.includes('SILVER') ? 0 : 2);
                    if (valEl.textContent !== formatted) {
                        valEl.textContent = formatted;
                        valEl.dataset.lastVal = String(quote.price);
                        if (prev > 0 && quote.price !== prev) {
                            const tDir = quote.price > prev ? 1 : -1;
                            if (typeof global.rfFlashPriceElement === 'function') {
                                global.rfFlashPriceElement(valEl, tDir, 'is-tick-up', 'is-tick-down');
                            } else {
                                const nextSlot = valEl.dataset.rfFlashSlot === 'a' ? 'b' : 'a';
                                valEl.dataset.rfFlashSlot = nextSlot;
                                valEl.classList.remove('is-tick-up', 'is-tick-down', 'is-tick-up-a', 'is-tick-up-b', 'is-tick-down-a', 'is-tick-down-b');
                                valEl.classList.add(`${tDir > 0 ? 'is-tick-up' : 'is-tick-down'}-${nextSlot}`);
                            }
                        }
                    }
                }
            }
        }

        // 2. Patch visible row LTP (exact option premium), color (green up / red down), & P/L cells in place (ZERO table rebuild!)
        const nowMs = Date.now();
        let statusChanged = false;
        let ltpChanged = false;
        let runningPnlTotal = 0;
        let runningProfit = 0;
        let runningLoss = 0;

        for (const rec of getFilteredRows()) {
            const flashDir = applyOptionBatchQuoteToRecord(rec);
            if (flashDir !== 0) {
                ltpChanged = true;
            }
            const hasLiveOptQuote = optionLtpCache.has(getOptionBatchKey(rec));
            const prevStatus = rec.status;
            reconcileOptionResultFromPrices(rec, hasLiveOptQuote);
            if (rec.status !== prevStatus) {
                statusChanged = true;
                if (rec.status === 'TGT_1_HIT' || rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT') {
                    markRecordAutoSeen(rec);
                    recordNotificationEvent(rec, rec.status, nowMs);
                }
            }

            const pnl = computeRowPnl(rec);
            runningPnlTotal += pnl;
            if (pnl >= 0) runningProfit += pnl;
            else runningLoss += Math.abs(pnl);

            const cached = state.rowDomMap.get(rec.id);
            if (cached) {
                applyLtpDomUpdate(cached.ltpEl, rec.liveLtp, rec, flashDir);
                const pnlStr = fmtInr(pnl, 0);
                if (cached.pnlEl && cached.pnlEl.textContent !== pnlStr) {
                    cached.pnlEl.textContent = pnlStr;
                    cached.pnlEl.classList.toggle('is-pos', pnl > 0);
                    cached.pnlEl.classList.toggle('is-neg', pnl < 0);
                }
                const ageStr = `${rec.time12} ${formatAgeSuffix(rec.createdMs, nowMs)}`;
                if (cached.timeEl && cached.timeEl.textContent !== ageStr) {
                    cached.timeEl.textContent = ageStr;
                }
                if (cached.resEl) {
                    if (cached.resEl.textContent !== rec.resultText) cached.resEl.textContent = rec.resultText;
                    cached.resEl.className = `notif-res-badge ${rec.status === 'TGT_2_HIT' || rec.status === 'TGT_1_HIT' ? 'is-res-tgt' : (rec.status === 'SL_HIT' ? 'is-res-sl' : 'is-res-open')}`;
                }
                const chStr = `${rec.chancePct}%`;
                if (cached.chanceEl && cached.chanceEl.textContent !== chStr) {
                    cached.chanceEl.textContent = chStr;
                }
            }
        }

        const totalProfEl = document.getElementById('notif-total-profit-val');
        if (totalProfEl) {
            const pStr = `Profit: ₹${Math.round(runningProfit).toLocaleString('en-IN')}`;
            if (totalProfEl.textContent !== pStr) totalProfEl.textContent = pStr;
        }
        const totalLossEl = document.getElementById('notif-total-loss-val');
        if (totalLossEl) {
            const lStr = `Loss: -₹${Math.round(runningLoss).toLocaleString('en-IN')}`;
            if (totalLossEl.textContent !== lStr) totalLossEl.textContent = lStr;
        }
        const totalEl = document.getElementById('notif-total-pnl-val');
        if (totalEl) {
            const totalStr = fmtInr(runningPnlTotal, 0);
            if (totalEl.textContent !== totalStr) {
                totalEl.textContent = totalStr;
                totalEl.classList.toggle('is-pos', runningPnlTotal > 0);
                totalEl.classList.toggle('is-neg', runningPnlTotal < 0);
            }
        }

        // Also keep Notifications tab live LTP, green/red color, P/L, Min Ago & totals footer ticking 4-5x/s
        if (state.activeView === 'notifications' && state.eventRowDomMap.size > 0) {
            const liveById = new Map();
            for (const r of state.entries) liveById.set(r.id, r);
            for (const r of state.archive) if (!liveById.has(r.id)) liveById.set(r.id, r);
            let evProfit = 0;
            let evLoss = 0;
            for (const ev of state.notifEvents) {
                const liveRec = liveById.get(ev.recId) || ev;
                const evFlash = applyOptionBatchQuoteToRecord(liveRec);
                if (evFlash !== 0) ltpChanged = true;
                const hasEvOptQuote = optionLtpCache.has(getOptionBatchKey(liveRec));
                const merged = reconcileOptionResultFromPrices({
                    ...ev,
                    entry: Number(ev.entry) > 0 ? ev.entry : liveRec.entry,
                    liveLtp: (Number(liveRec.liveLtp) > 0 ? liveRec.liveLtp : ev.liveLtp),
                    target1: Number(liveRec.target1) > 0 ? liveRec.target1 : ev.target1,
                    target2: Number(liveRec.target2) > 0 ? liveRec.target2 : ev.target2,
                    sl: Number(liveRec.sl) > 0 ? liveRec.sl : ev.sl,
                    optOutcomeConfirmed: Boolean(liveRec.optOutcomeConfirmed || ev.optOutcomeConfirmed),
                    isLiveOcLtp: Boolean(liveRec.isLiveOcLtp || ev.isLiveOcLtp),
                    optPeakLtp: Math.max(Number(liveRec.optPeakLtp) || 0, Number(ev.optPeakLtp) || 0),
                    optTroughLtp: Math.min(Number(liveRec.optTroughLtp) || Infinity, Number(ev.optTroughLtp) || Infinity) || 0,
                    ltpTrend: liveRec.ltpTrend || ev.ltpTrend || 0,
                    status: liveRec.status || ev.status
                }, hasEvOptQuote);
                const evPnl = computeRowPnl(merged);
                if (evPnl >= 0) evProfit += evPnl;
                else evLoss += Math.abs(evPnl);
                const cachedEv = state.eventRowDomMap.get(ev.eventKey);
                if (!cachedEv) continue;
                applyLtpDomUpdate(cachedEv.ltpEl, merged.liveLtp, merged, evFlash);
                if (cachedEv.resEl) {
                    if (cachedEv.resEl.textContent !== merged.resultText) cachedEv.resEl.textContent = merged.resultText;
                    cachedEv.resEl.className = `notif-res-badge ${merged.status === 'TGT_2_HIT' || merged.status === 'TGT_1_HIT' ? 'is-res-tgt' : (merged.status === 'SL_HIT' ? 'is-res-sl' : 'is-res-open')}`;
                }
                const evPnlStr = fmtInr(evPnl, 0);
                if (cachedEv.pnlEl && cachedEv.pnlEl.textContent !== evPnlStr) {
                    cachedEv.pnlEl.textContent = evPnlStr;
                    cachedEv.pnlEl.classList.toggle('is-pos', evPnl > 0);
                    cachedEv.pnlEl.classList.toggle('is-neg', evPnl < 0);
                }
                const evTimeStr = `${ev.time12} ${formatMinAgoSuffix(ev.eventMs, nowMs)}`;
                if (cachedEv.timeEl && cachedEv.timeEl.textContent !== evTimeStr) {
                    cachedEv.timeEl.textContent = evTimeStr;
                }
            }
            const evP = Math.round(evProfit);
            const evL = Math.round(evLoss);
            const evNet = evP - evL;
            const evProfEl = document.getElementById('notif-events-total-profit');
            if (evProfEl) evProfEl.textContent = `Profit: ₹${evP.toLocaleString('en-IN')}`;
            const evLossEl = document.getElementById('notif-events-total-loss');
            if (evLossEl) evLossEl.textContent = `Loss: -₹${evL.toLocaleString('en-IN')}`;
            const evTotEl = document.getElementById('notif-events-total-pnl');
            if (evTotEl) {
                const s = fmtInr(evNet, 0);
                if (evTotEl.textContent !== s) {
                    evTotEl.textContent = s;
                    evTotEl.classList.toggle('is-pos', evNet > 0);
                    evTotEl.classList.toggle('is-neg', evNet < 0);
                }
            }
        }

        // Also keep any active Special Index / MCX / Equities records reconciled even when NOTIFICATION MSG is filtered elsewhere
        let specialTickChanged = false;
        const specialSeenIds = new Set(getFilteredRows().map(r => r && r.id).filter(Boolean));
        for (const rec of state.entries) {
            if (!rec || !isSpecialSignalRecord(rec)) continue;
            if (specialSeenIds.has(rec.id)) {
                specialTickChanged = specialTickChanged || ltpChanged || statusChanged;
                continue;
            }
            const spFlash = applyOptionBatchQuoteToRecord(rec);
            if (spFlash !== 0) {
                ltpChanged = true;
                specialTickChanged = true;
            }
            const hasSpLive = optionLtpCache.has(getOptionBatchKey(rec));
            const prevSpStatus = rec.status;
            reconcileOptionResultFromPrices(rec, hasSpLive);
            if (rec.status !== prevSpStatus) {
                statusChanged = true;
                specialTickChanged = true;
                if (rec.status === 'TGT_1_HIT' || rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT') {
                    markRecordAutoSeen(rec);
                    recordNotificationEvent(rec, rec.status, nowMs);
                }
            }
        }

        if (statusChanged) {
            enforceContractOverTransitions();
            savePersisted();
            scheduleRender();
            dispatchSpecialSyncEvent('tick', {});
        } else if (ltpChanged && (nowMs - (state.lastLtpSaveAt || 0)) >= 10000) {
            state.lastLtpSaveAt = nowMs;
            savePersisted();
            dispatchSpecialSyncEvent('tick', {});
        } else if (specialTickChanged) {
            dispatchSpecialSyncEvent('tick', {});
        }
    }

    function isSpecialSignalRecord(rec) {
        if (!rec) return false;
        if (rec.isSpecialIndex || rec.isSpecialMcx || rec.isSpecialEquities) return true;
        const grp = String(rec.specialGroup || '').toLowerCase();
        if (grp === 'index' || grp === 'mcx' || grp === 'equities') return true;
        return String(rec.specialTag || '').toUpperCase().includes('SPECIAL');
    }

    function getSpecialBadgeMeta(rec) {
        if (!isSpecialSignalRecord(rec)) return null;
        const tagUpper = String(rec.specialTag || '').toUpperCase();
        const grp = String(rec.specialGroup || '').toLowerCase();
        if (rec.isSpecialMcx || grp === 'mcx' || tagUpper.includes('MCX')) {
            return { rowCls: ' is-special-index is-special-mcx', badgeCls: ' is-mcx', label: rec.specialTag || '★ SPECIAL MCX' };
        }
        if (rec.isSpecialEquities || grp === 'equities' || tagUpper.includes('EQUIT')) {
            return { rowCls: ' is-special-index is-special-equities', badgeCls: ' is-equities', label: rec.specialTag || '★ SPECIAL EQUITIES' };
        }
        return { rowCls: ' is-special-index', badgeCls: '', label: rec.specialTag || '★ SPECIAL INDEX' };
    }

    function getSpecialCombinedRows() {
        const seen = new Set();
        const out = [];
        for (const r of [...state.entries, ...state.archive]) {
            if (!r || !isSpecialSignalRecord(r)) continue;
            const key = String(r.id || '');
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);
            out.push(r);
        }
        out.sort((a, b) => {
            const pa = a.pinned ? 1 : 0;
            const pb = b.pinned ? 1 : 0;
            if (pa !== pb) return pb - pa;
            return (Number(b.createdMs) || 0) - (Number(a.createdMs) || 0);
        });
        return out;
    }

    function getFilteredRows() {
        if (state.activeView === 'special_msg') {
            return getSpecialCombinedRows();
        }
        if (state.activeView === 'contract_over') {
            if (state.contractOverFilter && state.contractOverFilter !== 'all') {
                return state.archive.filter(r => r.moduleId === state.contractOverFilter);
            }
            return state.archive;
        }
        if (state.selectedModules.has('all')) return state.entries;
        return state.entries.filter(r => state.selectedModules.has(r.moduleId));
    }

    function setContractOverFilter(val = 'all') {
        const valid = (val === 'aio' || val === 'candle_chart_basic' || val === 'ai_digital' || val === 'ai_charts') ? val : 'all';
        state.contractOverFilter = valid;
        renderTable();
    }

    function renderContractOverFilters() {
        const bar = document.getElementById('notification-contract-over-filters');
        if (!bar) return;
        const show = state.activeView === 'contract_over';
        bar.classList.toggle('hidden', !show);
        if (!show) return;
        const counts = {
            all: state.archive.length,
            aio: state.archive.filter(r => r.moduleId === 'aio').length,
            candle_chart_basic: state.archive.filter(r => r.moduleId === 'candle_chart_basic').length,
            ai_digital: state.archive.filter(r => r.moduleId === 'ai_digital').length,
            ai_charts: state.archive.filter(r => r.moduleId === 'ai_charts').length
        };
        Object.keys(counts).forEach(k => {
            const el = document.getElementById(`notif-co-cnt-${k}`);
            if (el) el.textContent = String(counts[k]);
        });
        bar.querySelectorAll('button[data-co-filter]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.coFilter === state.contractOverFilter);
        });
    }

    function computeModuleStats() {
        const stats = {};
        MODULES.forEach(m => {
            const life = state.lifetime[m.id] || { tgt1: 0, tgt2: 0, sl: 0, totalProfit: 0, totalLoss: 0 };
            let activeProfit = 0;
            let activeLoss = 0;
            let wins = life.tgt2;
            let losses = life.sl;
            let openCnt = 0;

            for (const r of state.entries) {
                if (r.moduleId !== m.id) continue;
                const pnl = computeRowPnl(r);
                if (pnl >= 0) activeProfit += pnl;
                else activeLoss += Math.abs(pnl);
                if (r.status === 'OPEN' || r.status === 'TGT_1_HIT') openCnt += 1;
            }

            const totalProfit = Math.round(life.totalProfit + activeProfit);
            const totalLoss = Math.round(life.totalLoss + activeLoss);
            const settled = wins + losses;
            const winRate = settled > 0 ? Math.round((wins / settled) * 100) : 0;
            stats[m.id] = {
                meta: m,
                wins,
                losses,
                settled,
                openCnt,
                winRate,
                totalProfit,
                totalLoss,
                netPnl: totalProfit - totalLoss
            };
        });
        return stats;
    }

    function renderLifetimeMeter() {
        const grid = document.getElementById('notification-meter-grid');
        if (!grid) return;
        const stats = computeModuleStats();
        grid.innerHTML = MODULES.map(m => {
            const s = stats[m.id];
            const pct = s.winRate;
            const netCls = s.netPnl >= 0 ? 'is-pos' : 'is-neg';
            return `
                <div class="notif-meter-card" data-mod="${m.id}">
                    <div class="notif-meter-gauge-wrap" title="${escapeHtml(m.label)} Win Rate: ${pct}%">
                        ${buildFiveSegmentGaugeSvg(pct)}
                        <span class="notif-meter-gauge-pct">${pct}%</span>
                    </div>
                    <div class="notif-meter-body">
                        <div class="notif-meter-title" style="color:${m.color}">${escapeHtml(m.label)}</div>
                        <div class="notif-meter-counts">
                            <span class="is-win">TGT : ${s.wins}</span>
                            <span class="is-sep">/</span>
                            <span class="is-loss">SL : ${s.losses}</span>
                            <span class="is-sep">/</span>
                            <span class="is-open">Open: ${s.openCnt}</span>
                        </div>
                        <div class="notif-meter-pnl-stack">
                            <span class="is-pos">Profit: ${escapeHtml(fmtInr(s.totalProfit, 0))}</span>
                            <span class="is-neg">Loss: -₹${Math.abs(s.totalLoss).toLocaleString('en-IN')}</span>
                            <strong class="notif-meter-net ${netCls}">Net: ${escapeHtml(fmtInr(s.netPnl, 0))}</strong>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    function renderContractOverPlPanel() {
        const panel = document.getElementById('notification-contract-over-pl-panel');
        if (!panel) return;
        if (state.activeView !== 'contract_over') {
            panel.classList.add('hidden');
            return;
        }
        panel.classList.remove('hidden');
        const byMod = {};
        MODULES.forEach(m => { byMod[m.id] = { profit: 0, loss: 0, wins: 0, losses: 0 }; });
        for (const r of state.archive) {
            const b = byMod[r.moduleId] || byMod.ai_charts;
            const pnl = computeRowPnl(r);
            if (pnl >= 0) b.profit += pnl;
            else b.loss += Math.abs(pnl);
            if (r.status === 'TGT_2_HIT') b.wins += 1;
            if (r.status === 'SL_HIT') b.losses += 1;
        }
        panel.innerHTML = MODULES.map(m => {
            const b = byMod[m.id];
            const net = Math.round(b.profit - b.loss);
            return `
                <div class="notif-co-pl-card">
                    <div class="notif-co-pl-title" style="color:${m.color}">${escapeHtml(m.label)}</div>
                    <div class="notif-co-pl-nums">
                        <span class="is-pos">Total Profit: ₹${Math.round(b.profit).toLocaleString('en-IN')}</span>
                        <span class="is-neg">Total Loss: -₹${Math.round(b.loss).toLocaleString('en-IN')}</span>
                        <strong class="${net >= 0 ? 'is-pos' : 'is-neg'}">Net P/L: ${escapeHtml(fmtInr(net, 0))}</strong>
                    </div>
                    <div class="notif-co-pl-wl">Tgt 2 Hit: ${b.wins} · SL Hit: ${b.losses}</div>
                </div>
            `;
        }).join('');
    }

    function renderNotificationsEventsPanel() {
        const panel = document.getElementById('notification-events-panel');
        const tbody = document.getElementById('notification-events-tbody');
        const tfoot = document.getElementById('notification-events-tfoot');
        if (!panel || !tbody) return;
        if (state.activeView !== 'notifications') {
            state.eventRowDomMap.clear();
            panel.classList.add('hidden');
            return;
        }
        panel.classList.remove('hidden');

        // Build lookup map to always show freshest live LTP / status
        const liveById = new Map();
        for (const r of state.entries) liveById.set(r.id, r);
        for (const r of state.archive) if (!liveById.has(r.id)) liveById.set(r.id, r);

        const list = dedupEventsKeepEarliest(state.notifEvents);
        syncHeaderSeenButtonState(document.getElementById('notif-events-toggle-all-seen-btn'), list);
        if (!list.length) {
            state.eventRowDomMap.clear();
            tbody.innerHTML = '<tr><td colspan="16" class="notif-empty-cell">No notifications generated yet.</td></tr>';
            if (tfoot) tfoot.innerHTML = '';
            syncSelectionControls();
            return;
        }

        const nowMs = Date.now();
        let totalProfit = 0;
        let totalLoss = 0;
        const prevEvMap = state.eventRowDomMap;
        const nextEvMap = new Map();
        const canPatchDom = typeof tbody.insertBefore === 'function';
        const desiredTrs = [];

        for (const ev of list) {
            const liveRec = liveById.get(ev.recId) || ev;
            const mod = getModuleMeta(ev.moduleId);
            const rawExp = String(ev.expiryTag || liveRec.expiryTag || '').trim().toUpperCase();
            const safeExpiryTag = rawExp.match(/^\d{2}[A-Z]{3}\d{4}$/) ? rawExp : (isoToExpiryTag(rawExp) || resolveActiveExpiryTag(ev.symbolBase || ev.symbol, ev.eventMs));
            const hasEvOptQuote = optionLtpCache.has(getOptionBatchKey(liveRec));
            const merged = reconcileOptionResultFromPrices({
                ...ev,
                expiryTag: safeExpiryTag || '--',
                expToday: isExpiryToday(safeExpiryTag),
                entry: Number(ev.entry) > 0 ? ev.entry : liveRec.entry,
                liveLtp: (Number(liveRec.liveLtp) > 0 ? liveRec.liveLtp : ev.liveLtp),
                target1: Number(liveRec.target1) > 0 ? liveRec.target1 : ev.target1,
                target2: Number(liveRec.target2) > 0 ? liveRec.target2 : ev.target2,
                sl: Number(liveRec.sl) > 0 ? liveRec.sl : ev.sl,
                optOutcomeConfirmed: Boolean(liveRec.optOutcomeConfirmed || ev.optOutcomeConfirmed),
                isLiveOcLtp: Boolean(liveRec.isLiveOcLtp || ev.isLiveOcLtp),
                optPeakLtp: Math.max(Number(liveRec.optPeakLtp) || 0, Number(ev.optPeakLtp) || 0),
                optTroughLtp: Math.min(Number(liveRec.optTroughLtp) || Infinity, Number(ev.optTroughLtp) || Infinity) || 0,
                status: liveRec.status || ev.status
            }, hasEvOptQuote);
            const pnl = computeRowPnl(merged);
            if (pnl >= 0) totalProfit += pnl;
            else totalLoss += Math.abs(pnl);
            const sideCls = merged.side === 'PUT' ? 'is-put' : 'is-call';
            const resCls = merged.status === 'TGT_2_HIT' || merged.status === 'TGT_1_HIT'
                ? 'is-res-tgt'
                : (merged.status === 'SL_HIT' ? 'is-res-sl' : 'is-res-open');
            const expTodayHtml = merged.expToday ? `<span class="notif-exp-today">Exp. Today</span>` : '';
            const timeStr = `${ev.time12} ${formatMinAgoSuffix(ev.eventMs, nowMs)}`;
            const tgtPtsInfo = computeTgtPointsInfo(merged);
            const isSel = state.selectedEventKeys.has(ev.eventKey);
            const isSeen = isRecordSeen(ev) || (liveRec && isRecordSeen(liveRec));

            const cached = canPatchDom ? prevEvMap.get(ev.eventKey) : null;
            if (cached && cached.tr && cached.tr.parentNode === tbody) {
                cached.ev = ev;
                cached.merged = merged;
                cached.tr.className = `notif-row notif-event-row${isSeen ? '' : ' is-unseen'}${isSel ? ' is-selected' : ''}`;
                if (cached.selChk && cached.selChk.checked !== isSel) cached.selChk.checked = isSel;
                if (cached.seenBtn) {
                    cached.seenBtn.classList.toggle('is-seen', isSeen);
                    cached.seenBtn.classList.toggle('is-unseen', !isSeen);
                    cached.seenBtn.title = isSeen ? 'Seen (click to mark as new)' : 'Mark as seen';
                    cached.seenBtn.setAttribute('aria-pressed', isSeen ? 'true' : 'false');
                    const ico = cached.seenBtn.querySelector('i');
                    if (ico) {
                        ico.classList.toggle('fa-eye-slash', isSeen);
                        ico.classList.toggle('fa-eye', !isSeen);
                    }
                    const mobTag = cached.seenBtn.querySelector('.notif-chk-mob-tag.is-seen');
                    if (mobTag) mobTag.textContent = isSeen ? 'Seen' : 'New';
                }
                if (cached.timeEl && cached.timeEl.textContent !== timeStr) cached.timeEl.textContent = timeStr;
                if (cached.ltpEl) applyLtpDomUpdate(cached.ltpEl, merged.liveLtp, merged, 0);
                const pnlStr = fmtInr(pnl, 0);
                if (cached.pnlEl && cached.pnlEl.textContent !== pnlStr) {
                    cached.pnlEl.textContent = pnlStr;
                    cached.pnlEl.classList.toggle('is-pos', pnl > 0);
                    cached.pnlEl.classList.toggle('is-neg', pnl < 0);
                }
                if (cached.resEl) {
                    if (cached.resEl.textContent !== merged.resultText) cached.resEl.textContent = merged.resultText;
                    cached.resEl.className = `notif-res-badge ${resCls}`;
                }
                desiredTrs.push(cached.tr);
                nextEvMap.set(ev.eventKey, cached);
                continue;
            }

            const tr = document.createElement('tr');
            tr.className = `notif-row notif-event-row${isSeen ? '' : ' is-unseen'}${isSel ? ' is-selected' : ''}`;
            tr.dataset.eventKey = ev.eventKey;
            if (ev.recId) tr.dataset.recId = ev.recId;
            tr.title = 'Double-click to open chart with this suggestion box';
            tr.innerHTML = `
                <td class="notif-td-date" data-label="Date">${escapeHtml(ev.dateLabel)}</td>
                <td class="notif-td-time" data-role="time" data-label="Time">${escapeHtml(timeStr)}</td>
                <td class="notif-td-mod" data-label="Module"><span class="notif-mod-badge" style="--mod-color:${mod.color}">${escapeHtml(mod.label)}</span></td>
                <td class="notif-td-seen" data-label="Seen">
                    <button type="button" class="notif-seen-btn ${isSeen ? 'is-seen' : 'is-unseen'}" title="${isSeen ? 'Seen (click to mark as new)' : 'Mark as seen'}" aria-pressed="${isSeen ? 'true' : 'false'}" aria-label="Mark notification ${escapeHtml(merged.symbolBase)} as seen">
                        <i class="fa-solid ${isSeen ? 'fa-eye-slash' : 'fa-eye'}" aria-hidden="true"></i>
                        <span class="notif-chk-mob-tag is-seen">${isSeen ? 'Seen' : 'New'}</span>
                    </button>
                </td>
                <td class="notif-td-side" data-label="Type"><span class="np-side ${sideCls}">${escapeHtml(merged.side)}</span></td>
                <td class="notif-td-sym" data-label="Script"><span class="np-sym">${escapeHtml(merged.symbolBase)}</span></td>
                <td class="notif-td-exp" data-label="Expiry"><span class="np-exp">${escapeHtml(merged.expiryTag)}</span>${expTodayHtml}</td>
                <td class="notif-td-strike" data-label="Strike"><span class="np-strike">${escapeHtml(merged.strike)}</span></td>
                <td class="notif-td-num notif-td-entry" data-label="Entry">₹${fmtNum(merged.entry, 2)}</td>
                <td class="notif-td-num notif-td-ltp ${getLtpTrendClass(merged)}" data-role="ltp" data-label="Live LTP">₹${fmtNum(merged.liveLtp, 2)}</td>
                <td class="notif-td-num notif-td-tgts" data-label="Target 1 / 2">₹${fmtNum(merged.target1, 2)} / ₹${fmtNum(merged.target2, 2)}</td>
                <td class="notif-td-num notif-td-sl${formatSlCellInfo(merged).isMulti ? ' is-eq-multi' : ''}" data-label="Stop Loss" title="${escapeHtml(formatSlCellInfo(merged).title)}">${formatSlCellInfo(merged).html}</td>
                <td class="notif-td-num notif-td-tgtpts ${tgtPtsInfo.pos ? 'is-pos' : ''}${tgtPtsInfo.isMulti ? ' is-eq-multi' : ''}" data-label="Tgt Points" title="${escapeHtml(tgtPtsInfo.title)}">${tgtPtsInfo.html}</td>
                <td class="notif-td-num notif-td-pnl ${pnl > 0 ? 'is-pos' : (pnl < 0 ? 'is-neg' : '')}" data-role="pnl" data-label="Profit / Loss">${escapeHtml(fmtInr(pnl, 0))}</td>
                <td class="notif-td-res" data-label="Result"><span class="notif-res-badge ${resCls}" data-role="res">${escapeHtml(merged.resultText)}</span></td>
                <td class="notif-td-sel" data-label="Delete"><label class="notif-inline-chk-lbl" title="Select to delete"><span class="notif-chk-mob-tag is-del">Del</span><input type="checkbox" class="notif-sel-chk" ${isSel ? 'checked' : ''} aria-label="Select notification ${escapeHtml(merged.symbolBase)}"></label></td>
            `;
            const entryObj = {
                tr,
                ev,
                merged,
                seenBtn: tr.querySelector('.notif-seen-btn'),
                selChk: tr.querySelector('.notif-sel-chk'),
                ltpEl: tr.querySelector('[data-role="ltp"]'),
                pnlEl: tr.querySelector('[data-role="pnl"]'),
                resEl: tr.querySelector('[data-role="res"]'),
                timeEl: tr.querySelector('[data-role="time"]')
            };
            const seenTd = tr.querySelector('.notif-td-seen');
            if (seenTd) {
                seenTd.addEventListener('click', e => e.stopPropagation());
                seenTd.addEventListener('dblclick', e => e.stopPropagation());
            }
            if (entryObj.seenBtn) {
                entryObj.seenBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    const cur = entryObj.ev;
                    setRecordSeen(cur, !isRecordSeen(cur));
                });
            }
            const selTd = tr.querySelector('.notif-td-sel');
            if (selTd) {
                selTd.addEventListener('click', e => e.stopPropagation());
                selTd.addEventListener('dblclick', e => e.stopPropagation());
            }
            if (entryObj.selChk) {
                entryObj.selChk.addEventListener('change', e => {
                    const cur = entryObj.ev;
                    if (e.target.checked) state.selectedEventKeys.add(cur.eventKey);
                    else state.selectedEventKeys.delete(cur.eventKey);
                    tr.classList.toggle('is-selected', e.target.checked);
                    syncSelectionControls();
                });
            }
            tr.addEventListener('dblclick', () => openRowChartFullscreen(entryObj.merged));
            desiredTrs.push(tr);
            nextEvMap.set(ev.eventKey, entryObj);
        }

        if (canPatchDom) {
            const desiredSet = new Set(desiredTrs);
            Array.from(tbody.children || []).forEach(child => {
                if (!desiredSet.has(child)) child.remove();
            });
            let cursor = tbody.firstElementChild;
            for (const tr of desiredTrs) {
                if (tr === cursor) {
                    cursor = cursor.nextElementSibling;
                } else {
                    tbody.insertBefore(tr, cursor);
                }
            }
        } else {
            const frag = document.createDocumentFragment();
            desiredTrs.forEach(tr => frag.appendChild(tr));
            tbody.innerHTML = '';
            tbody.appendChild(frag);
        }
        state.eventRowDomMap = nextEvMap;
        syncSelectionControls();

        if (tfoot) {
            const p = Math.round(totalProfit);
            const l = Math.round(totalLoss);
            const net = p - l;
            const cls = net > 0 ? 'is-pos' : (net < 0 ? 'is-neg' : '');
            tfoot.innerHTML = `
                <tr class="notif-total-row">
                    <td colspan="13" class="notif-total-label">
                        Total Suggestions: <strong>${list.length}</strong>
                        <span class="notif-tot-sep">·</span>
                        <span id="notif-events-total-profit" class="is-pos">Profit: ₹${p.toLocaleString('en-IN')}</span>
                        <span class="notif-tot-sep">·</span>
                        <span id="notif-events-total-loss" class="is-neg">Loss: -₹${l.toLocaleString('en-IN')}</span>
                        <span class="notif-tot-sep">·</span>
                        <span>Net P/L:</span>
                    </td>
                    <td id="notif-events-total-pnl" class="notif-td-num notif-td-pnl ${cls}">${escapeHtml(fmtInr(net, 0))}</td>
                    <td colspan="2"></td>
                </tr>
            `;
        }
    }

    function renderTipsCountPanel() {
        const panel = document.getElementById('notification-tips-count-panel');
        const tableWrap = document.getElementById('notification-msg-table-wrap');
        if (!panel || !tableWrap) return;
        const hideMainTable = state.activeView === 'tips_count' || state.activeView === 'notifications';
        tableWrap.classList.toggle('hidden', hideMainTable);
        if (state.activeView !== 'tips_count') {
            panel.classList.add('hidden');
            return;
        }
        panel.classList.remove('hidden');

        const allRecords = [...state.entries, ...state.archive];
        const byMod = {};
        MODULES.forEach(m => { byMod[m.id] = Object.create(null); });
        let grandOk = 0;
        let grandFail = 0;
        let grandOpen = 0;
        for (const r of allRecords) {
            const bucket = byMod[r.moduleId] || byMod.ai_charts;
            const script = r.symbolBase || 'NIFTY50';
            if (!bucket[script]) bucket[script] = { ok: 0, fail: 0, open: 0 };
            if (r.status === 'TGT_2_HIT' || r.status === 'TGT_1_HIT') { bucket[script].ok += 1; grandOk += 1; }
            else if (r.status === 'SL_HIT') { bucket[script].fail += 1; grandFail += 1; }
            else { bucket[script].open += 1; grandOpen += 1; }
        }
        const grandTotals = computeListTotals(allRecords);
        const netCls = grandTotals.net > 0 ? 'is-pos' : (grandTotals.net < 0 ? 'is-neg' : '');

        panel.innerHTML = `<div class="notif-tips-grid">${MODULES.map(m => {
            const scripts = Object.keys(byMod[m.id]).sort();
            let sumOk = 0;
            let sumFail = 0;
            const rowsHtml = scripts.length
                ? scripts.map(sc => {
                    const c = byMod[m.id][sc];
                    sumOk += c.ok;
                    sumFail += c.fail;
                    return `<tr><td class="notif-tips-script" title="${escapeHtml(sc)}">${escapeHtml(sc)}</td><td class="is-pos">${c.ok}</td><td class="is-neg">${c.fail}</td></tr>`;
                }).join('')
                : `<tr><td colspan="3" class="notif-tips-empty">No signals yet</td></tr>`;
            const footHtml = scripts.length
                ? `<tfoot><tr class="notif-tips-total-row"><td>Total</td><td class="is-pos">${sumOk}</td><td class="is-neg">${sumFail}</td></tr></tfoot>`
                : '';
            return `
                <div class="notif-tips-card">
                    <div class="notif-tips-head" style="border-left:3px solid ${m.color}">${escapeHtml(m.label)}</div>
                    <div class="notif-tips-tbl-wrap">
                        <table class="notif-tips-tbl">
                            <colgroup>
                                <col class="notif-tips-col-script">
                                <col class="notif-tips-col-num">
                                <col class="notif-tips-col-num">
                            </colgroup>
                            <thead><tr><th>Script</th><th class="is-num-head">Success</th><th class="is-num-head">Unsuccess</th></tr></thead>
                            <tbody>${rowsHtml}</tbody>
                            ${footHtml}
                        </table>
                    </div>
                </div>
            `;
        }).join('')}</div>
        <div class="notif-tips-summary-bar" role="status">
            <span>Total Suggestions: <strong>${grandTotals.count}</strong></span>
            <span class="is-pos">Success: ${grandOk}</span>
            <span class="is-neg">Unsuccess: ${grandFail}</span>
            <span class="is-open">Open: ${grandOpen}</span>
            <span class="notif-sum-divider" aria-hidden="true">|</span>
            <span class="is-pos">Total Profit: ₹${grandTotals.profit.toLocaleString('en-IN')}</span>
            <span class="is-neg">Total Loss: -₹${grandTotals.loss.toLocaleString('en-IN')}</span>
            <strong class="${netCls}">Net P/L: ${escapeHtml(fmtInr(grandTotals.net, 0))}</strong>
        </div>`;
    }

    function openRowChartFullscreen(rec) {
        if (!rec) return;
        global.__aioReturnToNotificationOnExit = true;
        global.__aidReturnToListOnExit = false;
        if (rec.moduleId === 'aio') {
            if (typeof global.openAioChartFullscreen === 'function') {
                global.openAioChartFullscreen(rec.symbol, rec);
                return;
            }
            const tabBtn = document.getElementById('tab-all-in-one');
            if (tabBtn) tabBtn.click();
            return;
        }
        if (rec.moduleId === 'candle_chart_basic') {
            const tabBtn = document.getElementById('tab-candle-chart');
            if (tabBtn) tabBtn.click();
            setTimeout(() => {
                const inp = document.getElementById('cc-symbol-input');
                const loadBtn = document.getElementById('cc-load-btn');
                if (inp) inp.value = rec.symbolBase || rec.symbol;
                if (loadBtn) loadBtn.click();
                const fsBtn = document.getElementById('cc-fullscreen-toggle-btn');
                if (fsBtn && !document.body.classList.contains('cc-fullscreen-mode')) fsBtn.click();
            }, 120);
            return;
        }
        if (typeof global.openAidChartFullscreenForScript === 'function') {
            global.openAidChartFullscreenForScript(rec.symbol, {
                source: rec.moduleId === 'ai_digital' ? 'ai_digital' : 'ai_charts',
                sigId: rec.sigId,
                signalTimeSec: rec.signalTimeSec,
                interval: rec.interval || '5m',
                returnToNotification: true
            });
            return;
        }
    }

    function renderTable(opts = {}) {
        const tbody = document.getElementById('notification-msg-tbody');
        const tfoot = document.getElementById('notification-msg-tfoot');
        if (!tbody) return;

        renderLifetimeMeter();
        renderContractOverFilters();
        renderContractOverPlPanel();
        renderNotificationsEventsPanel();
        renderTipsCountPanel();

        // Update filter button counts
        const specialCombinedRows = getSpecialCombinedRows();
        const countElMap = {
            all: state.entries.length,
            aio: state.entries.filter(r => r.moduleId === 'aio').length,
            candle_chart_basic: state.entries.filter(r => r.moduleId === 'candle_chart_basic').length,
            ai_digital: state.entries.filter(r => r.moduleId === 'ai_digital').length,
            ai_charts: state.entries.filter(r => r.moduleId === 'ai_charts').length,
            special_msg: specialCombinedRows.length,
            contract_over: state.archive.length,
            notifications: state.notifEvents.length
        };
        Object.keys(countElMap).forEach(k => {
            const el = document.getElementById(`notif-cnt-${k}`);
            if (el) el.textContent = String(countElMap[k]);
        });
        syncUnreadTabBadge();

        if (state.activeView === 'tips_count' || state.activeView === 'notifications') {
            state.rowDomMap.clear();
            syncSelectionControls();
            return;
        }

        const rows = getFilteredRows();
        syncHeaderSeenButtonState(document.getElementById('notif-toggle-all-seen-btn'), rows);
        if (!rows.length) {
            state.rowDomMap.clear();
            const msg = state.activeView === 'special_msg'
                ? 'No Special signals yet. Confirmed 85%–95% setups from Special Index, Special MCX & Special Equities appear here in real time.'
                : state.activeView === 'contract_over'
                ? (state.contractOverFilter !== 'all'
                    ? `No Contract Over signals found for ${getModuleMeta(state.contractOverFilter).label}.`
                    : 'Contract Over archive is empty. Settled Tgt 2 Hit and SL Hit signals appear here permanently.')
                : 'No active signals yet. Live signals from All-in-One Terminal, Candle Chart Basic, AI DIGITAL, and AI CHARTS appear here automatically.';
            tbody.innerHTML = `<tr><td colspan="15" class="notif-empty-cell">${escapeHtml(msg)}</td></tr>`;
            if (tfoot) tfoot.innerHTML = '';
            syncSelectionControls();
            return;
        }

        const nowMs = Date.now();
        const prevDomMap = state.rowDomMap;
        const nextDomMap = new Map();
        const canPatchDom = typeof tbody.insertBefore === 'function' && !opts.force;
        const desiredTrs = [];

        for (const rec of rows) {
            const mod = getModuleMeta(rec.moduleId);
            const pnl = computeRowPnl(rec);
            const isSel = state.selectedIds.has(rec.id);
            const isSeen = isRecordSeen(rec);
            const isPin = Boolean(rec.pinned);
            const sideCls = rec.side === 'PUT' ? 'is-put' : 'is-call';
            const resCls = rec.status === 'TGT_2_HIT' || rec.status === 'TGT_1_HIT'
                ? 'is-res-tgt'
                : (rec.status === 'SL_HIT' ? 'is-res-sl' : 'is-res-open');
            const expTodayHtml = rec.expToday ? `<span class="notif-exp-today">Exp. Today</span>` : '';
            const ageStr = `${rec.time12} ${formatAgeSuffix(rec.createdMs, nowMs)}`;
            const tgtPtsInfo = computeTgtPointsInfo(rec);
            const spMeta = getSpecialBadgeMeta(rec);
            const contractSig = `${rec.moduleId}|${rec.side}|${rec.symbolBase}|${rec.expiryTag}|${rec.strike}|${rec.lotSize}|${rec.expToday ? 1 : 0}|${spMeta ? spMeta.badgeCls + '|' + spMeta.label : ''}`;

            const cached = canPatchDom ? prevDomMap.get(rec.id) : null;
            if (cached && cached.tr && cached.tr.parentNode === tbody) {
                cached.rec = rec;
                cached.tr.className = `notif-row${isPin ? ' is-pinned' : ''}${isSeen ? '' : ' is-unseen'}${isSel ? ' is-selected' : ''}${spMeta ? spMeta.rowCls : ''}`;
                if (cached.selChk && cached.selChk.checked !== isSel) cached.selChk.checked = isSel;
                if (cached.lockBtn) {
                    cached.lockBtn.classList.toggle('is-locked', isPin);
                    cached.lockBtn.classList.toggle('is-unlocked', !isPin);
                    cached.lockBtn.title = isPin ? 'Locked at top (click to unlock)' : 'Lock entry at top';
                    cached.lockBtn.setAttribute('aria-pressed', isPin ? 'true' : 'false');
                    const lockIco = cached.lockBtn.querySelector('i');
                    if (lockIco) {
                        lockIco.classList.toggle('fa-lock', isPin);
                        lockIco.classList.toggle('fa-lock-open', !isPin);
                    }
                }
                if (cached.seenBtn) {
                    cached.seenBtn.classList.toggle('is-seen', isSeen);
                    cached.seenBtn.classList.toggle('is-unseen', !isSeen);
                    cached.seenBtn.title = isSeen ? 'Seen (click to mark as new)' : 'Mark as seen';
                    cached.seenBtn.setAttribute('aria-pressed', isSeen ? 'true' : 'false');
                    const ico = cached.seenBtn.querySelector('i');
                    if (ico) {
                        ico.classList.toggle('fa-eye-slash', isSeen);
                        ico.classList.toggle('fa-eye', !isSeen);
                    }
                    const mobTag = cached.seenBtn.querySelector('.notif-chk-mob-tag.is-seen');
                    if (mobTag) mobTag.textContent = isSeen ? 'Seen' : 'New';
                }
                if (cached.contractSig !== contractSig) {
                    cached.contractSig = contractSig;
                    if (cached.modEl) {
                        cached.modEl.innerHTML = spMeta
                            ? `<span class="notif-special-idx-badge${spMeta.badgeCls}">${escapeHtml(spMeta.label)}</span>`
                            : `<span class="notif-mod-badge" style="--mod-color:${mod.color}">${escapeHtml(mod.label)}</span>`;
                    }
                    if (cached.scriptEl) {
                        cached.scriptEl.innerHTML = `
                            <div class="notif-pipe-grid">
                                <span class="np-side ${sideCls}">${escapeHtml(rec.side)}</span>
                                <span class="np-sep">|</span>
                                <span class="np-sym">${escapeHtml(rec.symbolBase)}</span>
                                <span class="np-sep">|</span>
                                <span class="np-exp">${escapeHtml(rec.expiryTag)}</span>
                                <span class="np-sep">|</span>
                                <span class="np-strike">${escapeHtml(rec.strike)}</span>
                                <span class="np-sep">|</span>
                                <span class="np-lot">Lot = ${escapeHtml(String(rec.lotSize))}</span>
                                ${expTodayHtml}
                            </div>
                        `;
                    }
                }
                if (cached.timeEl && cached.timeEl.textContent !== ageStr) cached.timeEl.textContent = ageStr;
                const entryStr = `₹${fmtNum(rec.entry, 2)}`;
                if (cached.entryEl && cached.entryEl.textContent !== entryStr) cached.entryEl.textContent = entryStr;
                if (cached.ltpEl) applyLtpDomUpdate(cached.ltpEl, rec.liveLtp, rec, 0);
                const tgtsStr = `₹${fmtNum(rec.target1, 2)} / ₹${fmtNum(rec.target2, 2)}`;
                if (cached.tgtsEl && cached.tgtsEl.textContent !== tgtsStr) cached.tgtsEl.textContent = tgtsStr;
                const slInfo = formatSlCellInfo(rec);
                if (cached.slEl) {
                    if (cached.slEl.dataset.valKey !== slInfo.text) {
                        cached.slEl.innerHTML = slInfo.html;
                        cached.slEl.dataset.valKey = slInfo.text;
                    }
                    cached.slEl.classList.toggle('is-eq-multi', Boolean(slInfo.isMulti));
                    if (cached.slEl.title !== slInfo.title) cached.slEl.title = slInfo.title;
                }
                if (cached.tgtPtsEl) {
                    if (cached.tgtPtsEl.dataset.valKey !== tgtPtsInfo.text) {
                        cached.tgtPtsEl.innerHTML = tgtPtsInfo.html;
                        cached.tgtPtsEl.dataset.valKey = tgtPtsInfo.text;
                    }
                    cached.tgtPtsEl.classList.toggle('is-pos', Boolean(tgtPtsInfo.pos));
                    cached.tgtPtsEl.classList.toggle('is-eq-multi', Boolean(tgtPtsInfo.isMulti));
                    cached.tgtPtsEl.title = tgtPtsInfo.title;
                }
                const pnlStr = fmtInr(pnl, 0);
                if (cached.pnlEl && cached.pnlEl.textContent !== pnlStr) {
                    cached.pnlEl.textContent = pnlStr;
                    cached.pnlEl.classList.toggle('is-pos', pnl > 0);
                    cached.pnlEl.classList.toggle('is-neg', pnl < 0);
                }
                if (cached.resEl) {
                    if (cached.resEl.textContent !== rec.resultText) cached.resEl.textContent = rec.resultText;
                    cached.resEl.className = `notif-res-badge ${resCls}`;
                }
                const chStr = `${rec.chancePct}%`;
                if (cached.chanceEl && cached.chanceEl.textContent !== chStr) cached.chanceEl.textContent = chStr;
                desiredTrs.push(cached.tr);
                nextDomMap.set(rec.id, cached);
                continue;
            }

            const tr = document.createElement('tr');
            tr.className = `notif-row${isPin ? ' is-pinned' : ''}${isSeen ? '' : ' is-unseen'}${isSel ? ' is-selected' : ''}${spMeta ? spMeta.rowCls : ''}`;
            tr.dataset.recId = rec.id;
            tr.dataset.notifId = rec.id;
            const modBadgeHtml = spMeta
                ? `<span class="notif-special-idx-badge${spMeta.badgeCls}">${escapeHtml(spMeta.label)}</span>`
                : `<span class="notif-mod-badge" style="--mod-color:${mod.color}">${escapeHtml(mod.label)}</span>`;

            tr.innerHTML = `
                <td class="notif-td-date" data-label="Date">${escapeHtml(rec.dateLabel)}</td>
                <td class="notif-td-time" data-role="time" data-label="Time">${escapeHtml(ageStr)}</td>
                <td class="notif-td-mod" data-label="Module">${modBadgeHtml}</td>
                <td class="notif-td-script" data-label="Contract">
                    <div class="notif-pipe-grid">
                        <span class="np-side ${sideCls}">${escapeHtml(rec.side)}</span>
                        <span class="np-sep">|</span>
                        <span class="np-sym">${escapeHtml(rec.symbolBase)}</span>
                        <span class="np-sep">|</span>
                        <span class="np-exp">${escapeHtml(rec.expiryTag)}</span>
                        <span class="np-sep">|</span>
                        <span class="np-strike">${escapeHtml(rec.strike)}</span>
                        <span class="np-sep">|</span>
                        <span class="np-lot">Lot = ${escapeHtml(String(rec.lotSize))}</span>
                        ${expTodayHtml}
                    </div>
                </td>
                <td class="notif-td-pin" data-label="Lock">
                    <button type="button" class="notif-lock-btn ${isPin ? 'is-locked' : 'is-unlocked'}" title="${isPin ? 'Locked at top (click to unlock)' : 'Lock entry at top'}" aria-pressed="${isPin ? 'true' : 'false'}" aria-label="Lock ${escapeHtml(rec.symbolBase)}">
                        <i class="fa-solid ${isPin ? 'fa-lock' : 'fa-lock-open'}" aria-hidden="true"></i>
                        <span class="notif-chk-mob-tag is-pin">Lock</span>
                    </button>
                </td>
                <td class="notif-td-seen" data-label="Seen">
                    <button type="button" class="notif-seen-btn ${isSeen ? 'is-seen' : 'is-unseen'}" title="${isSeen ? 'Seen (click to mark as new)' : 'Mark as seen'}" aria-pressed="${isSeen ? 'true' : 'false'}" aria-label="Mark as seen ${escapeHtml(rec.symbolBase)}">
                        <i class="fa-solid ${isSeen ? 'fa-eye-slash' : 'fa-eye'}" aria-hidden="true"></i>
                        <span class="notif-chk-mob-tag is-seen">${isSeen ? 'Seen' : 'New'}</span>
                    </button>
                </td>
                <td class="notif-td-num notif-td-entry" data-label="Entry">₹${fmtNum(rec.entry, 2)}</td>
                <td class="notif-td-num notif-td-ltp ${getLtpTrendClass(rec)}" data-role="ltp" data-label="Live LTP">₹${fmtNum(rec.liveLtp, 2)}</td>
                <td class="notif-td-num notif-td-tgts" data-label="Target 1 / 2">₹${fmtNum(rec.target1, 2)} / ₹${fmtNum(rec.target2, 2)}</td>
                <td class="notif-td-num notif-td-sl${formatSlCellInfo(rec).isMulti ? ' is-eq-multi' : ''}" data-label="Stop Loss" data-val-key="${escapeHtml(formatSlCellInfo(rec).text)}" title="${escapeHtml(formatSlCellInfo(rec).title)}">${formatSlCellInfo(rec).html}</td>
                <td class="notif-td-num notif-td-tgtpts ${tgtPtsInfo.pos ? 'is-pos' : ''}${tgtPtsInfo.isMulti ? ' is-eq-multi' : ''}" data-label="Tgt Points" data-val-key="${escapeHtml(tgtPtsInfo.text)}" title="${escapeHtml(tgtPtsInfo.title)}">${tgtPtsInfo.html}</td>
                <td class="notif-td-num notif-td-pnl ${pnl > 0 ? 'is-pos' : (pnl < 0 ? 'is-neg' : '')}" data-role="pnl" data-label="P/L (1 Lot)">${escapeHtml(fmtInr(pnl, 0))}</td>
                <td class="notif-td-res" data-label="Result"><span class="notif-res-badge ${resCls}" data-role="res">${escapeHtml(rec.resultText)}</span></td>
                <td class="notif-td-chance" data-role="chance" data-label="Chance">${escapeHtml(String(rec.chancePct))}%</td>
                <td class="notif-td-sel" data-label="Delete"><label class="notif-inline-chk-lbl" title="Select to delete"><span class="notif-chk-mob-tag is-del">Del</span><input type="checkbox" class="notif-sel-chk" ${isSel ? 'checked' : ''} aria-label="Select ${escapeHtml(rec.symbolBase)}"></label></td>
            `;

            const entryObj = {
                tr,
                rec,
                contractSig,
                modEl: tr.querySelector('.notif-td-mod'),
                scriptEl: tr.querySelector('.notif-td-script'),
                lockBtn: tr.querySelector('.notif-lock-btn'),
                seenBtn: tr.querySelector('.notif-seen-btn'),
                entryEl: tr.querySelector('.notif-td-entry'),
                ltpEl: tr.querySelector('[data-role="ltp"]'),
                tgtsEl: tr.querySelector('.notif-td-tgts'),
                slEl: tr.querySelector('.notif-td-sl'),
                tgtPtsEl: tr.querySelector('.notif-td-tgtpts'),
                pnlEl: tr.querySelector('[data-role="pnl"]'),
                timeEl: tr.querySelector('[data-role="time"]'),
                resEl: tr.querySelector('[data-role="res"]'),
                chanceEl: tr.querySelector('[data-role="chance"]'),
                selChk: tr.querySelector('.notif-sel-chk')
            };

            const pinTd = tr.querySelector('.notif-td-pin');
            if (pinTd) {
                pinTd.addEventListener('click', ev => ev.stopPropagation());
                pinTd.addEventListener('dblclick', ev => ev.stopPropagation());
            }
            if (entryObj.lockBtn) {
                entryObj.lockBtn.addEventListener('click', ev => {
                    ev.stopPropagation();
                    const cur = entryObj.rec;
                    setRecordPinned(cur, !Boolean(cur.pinned));
                });
            }

            const seenTd = tr.querySelector('.notif-td-seen');
            if (seenTd) {
                seenTd.addEventListener('click', ev => ev.stopPropagation());
                seenTd.addEventListener('dblclick', ev => ev.stopPropagation());
            }
            if (entryObj.seenBtn) {
                entryObj.seenBtn.addEventListener('click', ev => {
                    ev.stopPropagation();
                    const cur = entryObj.rec;
                    setRecordSeen(cur, !isRecordSeen(cur));
                });
            }

            const selTd = tr.querySelector('.notif-td-sel');
            if (selTd) {
                selTd.addEventListener('click', ev => ev.stopPropagation());
                selTd.addEventListener('dblclick', ev => ev.stopPropagation());
            }
            if (entryObj.selChk) {
                entryObj.selChk.addEventListener('change', ev => {
                    const cur = entryObj.rec;
                    if (ev.target.checked) state.selectedIds.add(cur.id);
                    else state.selectedIds.delete(cur.id);
                    tr.classList.toggle('is-selected', ev.target.checked);
                    syncSelectionControls();
                });
            }

            tr.title = 'Double-click to open chart with this suggestion box';
            tr.addEventListener('dblclick', () => openRowChartFullscreen(entryObj.rec));
            desiredTrs.push(tr);
            nextDomMap.set(rec.id, entryObj);
        }

        if (canPatchDom) {
            const desiredSet = new Set(desiredTrs);
            Array.from(tbody.children || []).forEach(child => {
                if (!desiredSet.has(child)) child.remove();
            });
            let cursor = tbody.firstElementChild;
            for (const tr of desiredTrs) {
                if (tr === cursor) {
                    cursor = cursor.nextElementSibling;
                } else {
                    tbody.insertBefore(tr, cursor);
                }
            }
        } else {
            const frag = document.createDocumentFragment();
            desiredTrs.forEach(tr => frag.appendChild(tr));
            tbody.innerHTML = '';
            tbody.appendChild(frag);
        }
        state.rowDomMap = nextDomMap;
        syncSelectionControls();

        if (tfoot) {
            const tTotals = computeListTotals(rows);
            const cls = tTotals.net > 0 ? 'is-pos' : (tTotals.net < 0 ? 'is-neg' : '');
            tfoot.innerHTML = `
                <tr class="notif-total-row">
                    <td colspan="11" class="notif-total-label">
                        Total Suggestions: <strong>${tTotals.count}</strong>
                        <span class="notif-tot-sep">·</span>
                        <span id="notif-total-profit-val" class="is-pos">Profit: ₹${tTotals.profit.toLocaleString('en-IN')}</span>
                        <span class="notif-tot-sep">·</span>
                        <span id="notif-total-loss-val" class="is-neg">Loss: -₹${tTotals.loss.toLocaleString('en-IN')}</span>
                        <span class="notif-tot-sep">·</span>
                        <span>Net P/L:</span>
                    </td>
                    <td id="notif-total-pnl-val" class="notif-td-num notif-td-pnl ${cls}">${escapeHtml(fmtInr(tTotals.net, 0))}</td>
                    <td colspan="3"></td>
                </tr>
            `;
        }
    }

    function getActiveSelectableCount() {
        if (state.activeView === 'tips_count') return { total: 0, selected: 0 };
        if (state.activeView === 'notifications') {
            const list = dedupEventsKeepEarliest(state.notifEvents);
            const selected = list.filter(ev => state.selectedEventKeys.has(ev.eventKey)).length;
            return { total: list.length, selected };
        }
        const rows = getFilteredRows();
        const selected = rows.filter(r => state.selectedIds.has(r.id)).length;
        return { total: rows.length, selected };
    }

    function syncSelectionControls() {
        const delBtn = document.getElementById('notif-delete-selected-btn');
        const delCnt = document.getElementById('notif-delete-cnt');
        const confirmWrap = document.getElementById('notif-delete-confirm-wrap');
        const { total, selected } = getActiveSelectableCount();

        if (delCnt) delCnt.textContent = String(selected);
        if (delBtn) {
            delBtn.classList.toggle('hidden', selected === 0);
        }
        if (selected === 0 && confirmWrap) {
            confirmWrap.classList.add('hidden');
        }

        const floatBar = document.getElementById('notif-floating-del-bar');
        const floatCnt = document.getElementById('notif-floating-del-cnt');
        const floatLbl = document.getElementById('notif-floating-sel-label');
        if (floatCnt) floatCnt.textContent = String(selected);
        if (floatLbl) floatLbl.innerHTML = `<strong>${selected}</strong> ${selected === 1 ? 'entry' : 'entries'} selected`;
        if (floatBar) floatBar.classList.toggle('hidden', selected === 0 || state.activeView === 'tips_count');

        const mainChk = document.getElementById('notif-select-all-chk');
        if (mainChk && state.activeView !== 'notifications' && state.activeView !== 'tips_count') {
            mainChk.checked = total > 0 && selected === total;
            mainChk.indeterminate = selected > 0 && selected < total;
        }
        const evChk = document.getElementById('notif-events-select-all-chk');
        if (evChk && state.activeView === 'notifications') {
            evChk.checked = total > 0 && selected === total;
            evChk.indeterminate = selected > 0 && selected < total;
        }
        const mobBar = document.getElementById('notif-mobile-select-bar');
        const mobChk = document.getElementById('notif-mobile-select-all-chk');
        const mobCnt = document.getElementById('notif-mobile-sel-count');
        const mobDel = document.getElementById('notif-mobile-delete-btn');
        if (mobBar) mobBar.classList.toggle('is-hidden-view', state.activeView === 'tips_count' || total === 0);
        if (mobChk) {
            mobChk.checked = total > 0 && selected === total;
            mobChk.indeterminate = selected > 0 && selected < total;
        }
        if (mobCnt) mobCnt.textContent = selected > 0 ? `${selected} selected` : `${total} items`;
        if (mobDel) mobDel.classList.toggle('hidden', selected === 0);
    }

    function permanentlyDeleteSelected() {
        const idsToDelete = new Set();
        const seKeysToDelete = new Set();

        if (state.activeView === 'notifications') {
            const list = dedupEventsKeepEarliest(state.notifEvents);
            const targetEvents = list.filter(ev => state.selectedEventKeys.has(ev.eventKey));
            for (const ev of targetEvents) {
                if (ev.recId) idsToDelete.add(String(ev.recId));
                if (ev.sigId) idsToDelete.add(String(ev.sigId));
                const sk = getScriptEntryKey(ev);
                if (sk) seKeysToDelete.add(sk);
            }
            state.selectedEventKeys.clear();
        } else if (state.activeView !== 'tips_count') {
            const rows = getFilteredRows();
            const targetRows = rows.filter(r => state.selectedIds.has(r.id));
            // Also include any selectedIds directly queued via API even if filter changed
            for (const r of [...rows, ...state.entries, ...state.archive]) {
                if (!r || !state.selectedIds.has(r.id)) continue;
                if (r.id) idsToDelete.add(String(r.id));
                if (r.sigId) idsToDelete.add(String(r.sigId));
                const sk = getScriptEntryKey(r);
                if (sk) seKeysToDelete.add(sk);
            }
            state.selectedIds.forEach(sid => { if (sid) idsToDelete.add(String(sid)); });
            state.selectedIds.clear();
        }

        if (idsToDelete.size === 0 && seKeysToDelete.size === 0) return 0;

        idsToDelete.forEach(id => {
            state.deletedIds.add(id);
            state.pinnedIds.delete(id);
            state.lockedRecordsMap.delete(id);
        });
        seKeysToDelete.forEach(sk => {
            state.deletedSeKeys.add(sk);
            state.pinnedSeKeys.delete(sk);
        });

        const matchesDelete = item => {
            if (!item) return false;
            const id = String(item.id || item.recId || '');
            const sigId = String(item.sigId || '');
            if (id && idsToDelete.has(id)) return true;
            if (sigId && idsToDelete.has(sigId)) return true;
            const sk = getScriptEntryKey(item);
            return Boolean(sk && seKeysToDelete.has(sk));
        };

        for (const [lk, lv] of state.lockedRecordsMap.entries()) {
            if (matchesDelete(lv)) state.lockedRecordsMap.delete(lk);
        }

        const beforeTotal = state.entries.length + state.archive.length + state.notifEvents.length;
        state.entries = state.entries.filter(r => !matchesDelete(r));
        state.archive = state.archive.filter(r => !matchesDelete(r));
        state.notifEvents = state.notifEvents.filter(e => !matchesDelete(e));

        // Clean matching entries from lifetime settledIds so counters stay accurate
        MODULES.forEach(m => {
            const settled = state.lifetime[m.id]?.settledIds;
            if (settled) {
                idsToDelete.forEach(id => { delete settled[id]; });
            }
        });

        // Also purge matching records from persisted AI DIGITAL / AIO ledgers so they never reappear
        try {
            const aidKeys = [
                'rf_ai_digital_master_ledger_v2',
                'rf_ai_digital_master_ledger_v1',
                'rf_ai_digital_ledger_v1'
            ];
            for (const aidKey of aidKeys) {
                const rawAid = localStorage.getItem(aidKey);
                if (!rawAid) continue;
                const parsed = JSON.parse(rawAid);
                if (Array.isArray(parsed)) {
                    const filtered = parsed.filter(item => {
                        if (!item) return false;
                        const sk = getScriptEntryKey({ symbol: item.scriptCode || item.symbol, entry: item.entry });
                        const srcRaw = String(item.source || '').toLowerCase();
                        const itemId = String(item.id || item.sigId || '');
                        const aidId = `aid_${srcRaw || 'ai'}_${itemId}`;
                        return !idsToDelete.has(aidId) && !idsToDelete.has(itemId) && !(sk && seKeysToDelete.has(sk));
                    });
                    if (filtered.length !== parsed.length) {
                        safeSetStorageJson(aidKey, filtered);
                    }
                }
            }
        } catch (_) {}

        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k) continue;
                if (k.startsWith('rf_aio_locked_signals_v6_') || k === 'rf_aio_master_signal_log_v1' || k === 'rf_aio_signal_log_v1') {
                    const rawAio = localStorage.getItem(k);
                    if (!rawAio) continue;
                    const parsed = JSON.parse(rawAio);
                    if (Array.isArray(parsed)) {
                        const filtered = parsed.filter(item => {
                            if (!item) return false;
                            const rawId = String(item.id || '');
                            const aioId = `aio_${rawId}`;
                            const sk = getScriptEntryKey({ symbol: item.symbolCode || item.symbol, entry: item.entry });
                            return !idsToDelete.has(rawId) && !idsToDelete.has(aioId) && !(sk && seKeysToDelete.has(sk));
                        });
                        if (filtered.length !== parsed.length) safeSetStorageJson(k, filtered);
                    } else if (parsed && typeof parsed === 'object') {
                        let changed = false;
                        Object.keys(parsed).forEach(pk => {
                            const item = parsed[pk];
                            if (!item) return;
                            const rawId = String(item.id || pk || '');
                            const aioId = `aio_${rawId}`;
                            const sk = getScriptEntryKey({ symbol: item.symbolCode || item.symbol, entry: item.entry });
                            if (idsToDelete.has(rawId) || idsToDelete.has(aioId) || (sk && seKeysToDelete.has(sk))) {
                                delete parsed[pk];
                                changed = true;
                            }
                        });
                        if (changed) safeSetStorageJson(k, parsed);
                    }
                }
            }
        } catch (_) {}

        purgeSpecialLedgers(idsToDelete, seKeysToDelete);
        savePersisted();
        syncUnreadTabBadge();
        renderTable();
        dispatchSpecialSyncEvent('delete', { deletedIds: Array.from(idsToDelete) });
        const confirmWrap = document.getElementById('notif-delete-confirm-wrap');
        if (confirmWrap) confirmWrap.classList.add('hidden');
        return beforeTotal - (state.entries.length + state.archive.length + state.notifEvents.length);
    }

    let renderScheduled = false;
    function scheduleRender() {
        if (renderScheduled) return;
        renderScheduled = true;
        requestAnimationFrame(() => {
            renderScheduled = false;
            renderTable();
        });
    }

    let __rfFsRibbonAnchor = null;
    function syncFullscreenMarketRibbon(isFs) {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
        const strip = document.getElementById('notif-fs-ticker-strip');
        const ribbon = document.querySelector('section.market-ribbon');
        if (!strip || !ribbon) return;

        if (isFs) {
            if (!__rfFsRibbonAnchor && ribbon.parentNode) {
                __rfFsRibbonAnchor = document.createComment('rf-market-ribbon-anchor');
                ribbon.parentNode.insertBefore(__rfFsRibbonAnchor, ribbon);
            }
            if (typeof strip.querySelectorAll === 'function') {
                strip.querySelectorAll('.notif-fs-tick').forEach(el => el.classList.add('hidden'));
            }
            strip.classList.add('is-live-ribbon-host');
            if (ribbon.parentNode !== strip) {
                strip.appendChild(ribbon);
            }
            strip.classList.remove('hidden');
        } else {
            if (__rfFsRibbonAnchor && __rfFsRibbonAnchor.parentNode && ribbon.parentNode === strip) {
                __rfFsRibbonAnchor.parentNode.insertBefore(ribbon, __rfFsRibbonAnchor);
            }
            strip.classList.remove('is-live-ribbon-host');
            if (typeof strip.querySelectorAll === 'function') {
                strip.querySelectorAll('.notif-fs-tick').forEach(el => el.classList.remove('hidden'));
            }
            strip.classList.add('hidden');
        }
    }

    function setFullscreen(next) {
        state.isFullscreen = Boolean(next);
        const shell = document.getElementById('notification-msg-tab-content');
        const btn = document.getElementById('notif-fullscreen-btn');
        const meter = document.getElementById('notification-meter-grid');
        const strip = document.getElementById('notif-fs-ticker-strip');
        if (shell) shell.classList.toggle('is-notif-fullscreen', state.isFullscreen);
        document.body.classList.toggle('notif-fullscreen-mode', state.isFullscreen);
        if (meter) meter.classList.toggle('hidden', state.isFullscreen);
        syncFullscreenMarketRibbon(state.isFullscreen);
        if (strip && !strip.classList.contains('is-live-ribbon-host')) {
            strip.classList.toggle('hidden', !state.isFullscreen);
        }
        if (btn) {
            btn.innerHTML = state.isFullscreen
                ? '<i class="fa-solid fa-compress"></i> Minimize'
                : '<i class="fa-solid fa-expand"></i> Maximize';
        }
        tickLivePricesFast();
    }

    function bindUiEvents() {
        const fsBtn = document.getElementById('notif-fullscreen-btn');
        if (fsBtn && !fsBtn.dataset.bound) {
            fsBtn.dataset.bound = '1';
            fsBtn.addEventListener('click', () => setFullscreen(!state.isFullscreen));
        }

        const filterBar = document.getElementById('notification-module-filters');
        if (filterBar && !filterBar.dataset.bound) {
            filterBar.dataset.bound = '1';
            filterBar.addEventListener('click', ev => {
                const btn = ev.target.closest('button[data-notif-filter]');
                if (!btn) return;
                const val = btn.dataset.notifFilter;
                if (val === 'special_msg' || val === 'contract_over' || val === 'notifications' || val === 'tips_count') {
                    state.activeView = val;
                    filterBar.querySelectorAll('button[data-notif-filter]').forEach(b => {
                        const bv = b.dataset.notifFilter;
                        b.classList.toggle('active', bv === val);
                    });
                    renderTable();
                    return;
                }
                state.activeView = 'main';
                if (val === 'all') {
                    state.selectedModules = new Set(['all']);
                } else {
                    state.selectedModules.delete('all');
                    if (state.selectedModules.has(val)) state.selectedModules.delete(val);
                    else state.selectedModules.add(val);
                    if (state.selectedModules.size === 0) state.selectedModules.add('all');
                }
                filterBar.querySelectorAll('button[data-notif-filter]').forEach(b => {
                    const bv = b.dataset.notifFilter;
                    if (bv === 'special_msg' || bv === 'contract_over' || bv === 'notifications' || bv === 'tips_count') b.classList.remove('active');
                    else b.classList.toggle('active', state.selectedModules.has(bv));
                });
                renderTable();
            });
        }

        const coFilterBar = document.getElementById('notification-contract-over-filters');
        if (coFilterBar && !coFilterBar.dataset.bound) {
            coFilterBar.dataset.bound = '1';
            coFilterBar.addEventListener('click', ev => {
                const btn = ev.target.closest('button[data-co-filter]');
                if (!btn) return;
                setContractOverFilter(btn.dataset.coFilter || 'all');
            });
        }

        const toggleAllSeenBtn = document.getElementById('notif-toggle-all-seen-btn');
        if (toggleAllSeenBtn && !toggleAllSeenBtn.dataset.bound) {
            toggleAllSeenBtn.dataset.bound = '1';
            toggleAllSeenBtn.addEventListener('click', e => {
                e.stopPropagation();
                toggleVisibleSeen(getFilteredRows());
            });
        }

        const evToggleAllSeenBtn = document.getElementById('notif-events-toggle-all-seen-btn');
        if (evToggleAllSeenBtn && !evToggleAllSeenBtn.dataset.bound) {
            evToggleAllSeenBtn.dataset.bound = '1';
            evToggleAllSeenBtn.addEventListener('click', e => {
                e.stopPropagation();
                toggleVisibleSeen(dedupEventsKeepEarliest(state.notifEvents));
            });
        }

        const clearAllBtn = document.getElementById('notif-clear-all-btn');
        if (clearAllBtn && !clearAllBtn.dataset.bound) {
            clearAllBtn.dataset.bound = '1';
            clearAllBtn.addEventListener('click', () => {
                clearAllNotifications();
            });
        }

        const refreshBtn = document.getElementById('notif-refresh-btn');
        if (refreshBtn && !refreshBtn.dataset.bound) {
            refreshBtn.dataset.bound = '1';
            refreshBtn.addEventListener('click', () => {
                triggerAllModuleScans(true);
            });
        }

        const mainSelAll = document.getElementById('notif-select-all-chk');
        if (mainSelAll && !mainSelAll.dataset.bound) {
            mainSelAll.dataset.bound = '1';
            mainSelAll.addEventListener('click', e => e.stopPropagation());
            mainSelAll.addEventListener('change', e => {
                const rows = getFilteredRows();
                if (e.target.checked) rows.forEach(r => state.selectedIds.add(r.id));
                else rows.forEach(r => state.selectedIds.delete(r.id));
                renderTable();
            });
        }

        const evSelAll = document.getElementById('notif-events-select-all-chk');
        if (evSelAll && !evSelAll.dataset.bound) {
            evSelAll.dataset.bound = '1';
            evSelAll.addEventListener('click', e => e.stopPropagation());
            evSelAll.addEventListener('change', e => {
                const list = dedupEventsKeepEarliest(state.notifEvents);
                if (e.target.checked) list.forEach(ev => state.selectedEventKeys.add(ev.eventKey));
                else list.forEach(ev => state.selectedEventKeys.delete(ev.eventKey));
                renderTable();
            });
        }

        const delBtn = document.getElementById('notif-delete-selected-btn');
        const confirmWrap = document.getElementById('notif-delete-confirm-wrap');
        const confirmYes = document.getElementById('notif-delete-confirm-yes');
        const confirmNo = document.getElementById('notif-delete-confirm-no');

        if (delBtn && !delBtn.dataset.bound) {
            delBtn.dataset.bound = '1';
            delBtn.addEventListener('click', () => {
                permanentlyDeleteSelected();
            });
        }
        if (confirmYes && !confirmYes.dataset.bound) {
            confirmYes.dataset.bound = '1';
            confirmYes.addEventListener('click', () => {
                permanentlyDeleteSelected();
            });
        }
        if (confirmNo && !confirmNo.dataset.bound) {
            confirmNo.dataset.bound = '1';
            confirmNo.addEventListener('click', () => {
                if (confirmWrap) confirmWrap.classList.add('hidden');
            });
        }

        const floatDelBtn = document.getElementById('notif-floating-del-btn');
        if (floatDelBtn && !floatDelBtn.dataset.bound) {
            floatDelBtn.dataset.bound = '1';
            floatDelBtn.addEventListener('click', () => {
                permanentlyDeleteSelected();
            });
        }
        const floatClearBtn = document.getElementById('notif-floating-clear-btn');
        if (floatClearBtn && !floatClearBtn.dataset.bound) {
            floatClearBtn.dataset.bound = '1';
            floatClearBtn.addEventListener('click', () => {
                state.selectedIds.clear();
                state.selectedEventKeys.clear();
                renderTable();
            });
        }

        const mobSelAll = document.getElementById('notif-mobile-select-all-chk');
        if (mobSelAll && !mobSelAll.dataset.bound) {
            mobSelAll.dataset.bound = '1';
            mobSelAll.addEventListener('change', e => {
                if (state.activeView === 'notifications') {
                    const list = dedupEventsKeepEarliest(state.notifEvents);
                    if (e.target.checked) list.forEach(ev => state.selectedEventKeys.add(ev.eventKey));
                    else list.forEach(ev => state.selectedEventKeys.delete(ev.eventKey));
                } else if (state.activeView !== 'tips_count') {
                    const rows = getFilteredRows();
                    if (e.target.checked) rows.forEach(r => state.selectedIds.add(r.id));
                    else rows.forEach(r => state.selectedIds.delete(r.id));
                }
                renderTable();
            });
        }
        const mobDelBtn = document.getElementById('notif-mobile-delete-btn');
        if (mobDelBtn && !mobDelBtn.dataset.bound) {
            mobDelBtn.dataset.bound = '1';
            mobDelBtn.addEventListener('click', () => {
                permanentlyDeleteSelected();
            });
        }

        if (!global.__rfNotifEscBound) {
            global.__rfNotifEscBound = true;
            document.addEventListener('keydown', ev => {
                if (ev.key === 'Escape' && state.isFullscreen) {
                    setFullscreen(false);
                }
            });
        }
    }

    function onAuthSessionChanged() {
        ensurePersistedLoaded();
        ledgerRawFingerprints.clear();
        loadPersisted();
        syncFromExistingLedgers(true);
        seedNotificationEventsIfNeeded();
        renderTable();
        hydrateFromDurableStores();
        refreshCrossTabViewsAfterSeen();
    }

    function init() {
        ensurePersistedLoaded();
        bindUiEvents();
        if (initStarted) {
            renderTable();
            return;
        }
        initStarted = true;

        // Unlock Web Audio on first user interaction so alert beeps play seamlessly
        const unlockAudio = () => {
            userAudioUnlocked = true;
            getBeepAudioCtx(true);
            document.removeEventListener('pointerdown', unlockAudio);
            document.removeEventListener('keydown', unlockAudio);
        };
        document.addEventListener('pointerdown', unlockAudio, { passive: true, once: true });
        document.addEventListener('keydown', unlockAudio, { passive: true, once: true });

        syncFromExistingLedgers(true);
        seedNotificationEventsIfNeeded();
        savePersisted();
        renderTable();
        hydrateFromDurableStores();
        // Only play beep alerts for genuinely NEW suggestions arriving after initial load
        setTimeout(() => { state.hydrated = true; }, 3000);

        // Trigger initial live scans & exact option LTP fetch immediately
        pollLiveOptionLtps(true);
        setTimeout(() => { triggerAllModuleScans(false); }, 150);

        if (!state.liveTimer) {
            state.liveTimer = setInterval(tickLivePricesFast, LIVE_TICK_MS);
        }
        if (!state.scanTimer) {
            state.scanTimer = setInterval(() => {
                syncFromExistingLedgers(false);
                if ((Date.now() - ccbLastScanAt) >= 15000) {
                    scanCandleChartBasicSignals(false);
                }
            }, 5000);
        }
        // Instant 0ms background evaluation on every sub-second WebSocket / stream tick (even when NOTIFICATION MSG is hidden)
        if (!global.__rfNotifFastTickBound) {
            global.__rfNotifFastTickBound = true;
            global.addEventListener('rf:fast-tick', (ev) => {
                try {
                    const streamMap = ev && ev.detail && ev.detail.streamMap;
                    if (streamMap && typeof streamMap === 'object') {
                        const nowMs = Date.now();
                        let bgChanged = false;
                        let bgStatusChanged = false;
                        for (const rec of state.entries) {
                            if (!rec || rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT') continue;
                            const prevSt = rec.status;
                            const applied = applyOptionBatchQuoteToRecord(rec);
                            if (applied !== 0) bgChanged = true;
                            const hasLiveOpt = optionLtpCache.has(getOptionBatchKey(rec));
                            if (hasLiveOpt) {
                                reconcileOptionResultFromPrices(rec, true);
                                if (rec.status !== prevSt) {
                                    bgStatusChanged = true;
                                    bgChanged = true;
                                    if (rec.status === 'TGT_1_HIT' || rec.status === 'TGT_2_HIT' || rec.status === 'SL_HIT') {
                                        markRecordAutoSeen(rec);
                                        recordNotificationEvent(rec, rec.status, nowMs);
                                    }
                                }
                            }
                        }
                        if (bgStatusChanged) {
                            savePersisted();
                        }
                        if (bgChanged) {
                            dispatchSpecialSyncEvent('tick', { group: 'all' });
                        }
                    }
                    const panel = document.getElementById('notification-msg-tab-content');
                    if (panel && !panel.classList.contains('hidden')) {
                        tickLivePricesFast();
                    }
                } catch (_) {}
            });
        }
        // Cross-tab instant sync whenever another tab saves a new AI/Candle/AIO signal
        if (!global.__rfNotifStorageBound) {
            global.__rfNotifStorageBound = true;
            global.addEventListener('storage', ev => {
                const k = String(ev && ev.key || '');
                if (k.startsWith('rf_ai_digital_') || k.startsWith('rf_aio_locked_signals_') || k.startsWith('rf_aio_master_signal_log')) {
                    syncFromExistingLedgers(false);
                    queueImmediateOptionLtpPoll();
                } else if (k === SEEN_KEY || k === PINNED_KEY || k === LOCKED_RECORDS_KEY || k === DELETED_KEY) {
                    loadPersisted();
                    renderTable();
                    refreshCrossTabViewsAfterSeen();
                }
            });
        }
    }

    // Public hooks called from rf-ai-charts.js, rf-all-in-one.js, rf-push.js, app.js
    global.appendNotificationMsgLog = function (payload) {
        return upsertSignal(payload);
    };

    global.syncAidLedgerToNotifHub = function (list) {
        return ingestAidLedgerArray(list);
    };

    global.syncAioSignalsToNotifHub = function (signals) {
        if (!Array.isArray(signals) || signals.length === 0) return;
        let anyMutated = false;
        let anyNew = false;
        let latestNewRec = null;
        for (const s of signals) {
            if (!s) continue;
            const sigTimeSec = Number(s.signalTimeSec || s.candleTime || s.signalTime) || 0;
            const pushedRec = upsertSignal({
                ...s,
                module: 'ALL-IN-ONE TERMINAL',
                isConfirmedClosedCandle: isConfirmedClosedCandleBar(sigTimeSec, s.interval || '5m', Date.now())
            }, {
                skipRender: true,
                skipSave: true,
                skipReconcileAll: true,
                skipPoll: true,
                preserveLiveLtp: true
            });
            if (__lastUpsertMutated) anyMutated = true;
            if (__lastUpsertIsBrandNew) {
                anyNew = true;
                if (pushedRec) latestNewRec = pushedRec;
            }
        }
        if (anyMutated) {
            enforceContractOverTransitions();
            savePersisted();
            if (anyNew) {
                queueImmediateOptionLtpPoll();
                if (state.hydrated && latestNewRec) {
                    playNewSuggestionBeep();
                    updateLiveSignalAlertBar(latestNewRec);
                    openNotificationMsgAllTab();
                } else {
                    renderTable();
                }
            } else {
                scheduleRender();
            }
        }
    };

    const SPECIAL_LEDGER_KEYS = [
        'rf_special_index_signals_v1',
        'rf_special_mcx_signals_v1',
        'rf_special_equities_signals_v1'
    ];

    function getSpecialGroupOfRecord(rec) {
        if (!rec) return '';
        const grp = String(rec.specialGroup || '').toLowerCase();
        const tagUpper = String(rec.specialTag || '').toUpperCase();
        if (rec.isSpecialMcx || grp === 'mcx' || tagUpper.includes('MCX')) return 'mcx';
        if (rec.isSpecialEquities || grp === 'equities' || tagUpper.includes('EQUIT')) return 'equities';
        if (rec.isSpecialIndex || grp === 'index' || tagUpper.includes('INDEX')) return 'index';
        return '';
    }

    function dispatchSpecialSyncEvent(reason = 'sync', extra = {}) {
        try {
            if (typeof CustomEvent === 'function' && typeof global.dispatchEvent === 'function') {
                global.dispatchEvent(new CustomEvent('rf:special-sync', {
                    detail: { reason, ts: Date.now(), ...extra }
                }));
            }
        } catch (_) {}
    }

    function purgeSpecialLedgers(idsToDelete, seKeysToDelete) {
        if (typeof localStorage === 'undefined') return;
        try {
            for (const key of SPECIAL_LEDGER_KEYS) {
                const raw = localStorage.getItem(key);
                if (!raw) continue;
                const parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) continue;
                const filtered = parsed.filter(item => {
                    if (!item) return false;
                    const id = String(item.id || '');
                    const sigId = String(item.sigId || '');
                    const sk = getScriptEntryKey({ symbol: item.symbolBase || item.symbol, entry: item.entry });
                    if (id && idsToDelete.has(id)) return false;
                    if (sigId && idsToDelete.has(sigId)) return false;
                    if (sk && seKeysToDelete && seKeysToDelete.has(sk)) return false;
                    return true;
                });
                if (filtered.length !== parsed.length) {
                    safeSetStorageJson(key, filtered);
                }
            }
        } catch (_) {}
    }

    function getSpecialEntries(group = '') {
        ensurePersistedLoaded();
        const want = String(group || '').toLowerCase();
        const seen = new Set();
        const out = [];
        for (const src of [state.entries, state.archive]) {
            for (const r of src) {
                if (!r || !isSpecialSignalRecord(r)) continue;
                if (seen.has(r.id)) continue;
                const grp = getSpecialGroupOfRecord(r);
                if (want && grp !== want) continue;
                seen.add(r.id);
                const pnl = computeRowPnl(r);
                out.push({
                    ...r,
                    specialGroup: grp,
                    pnl,
                    resultText: statusDisplayText(r.status)
                });
            }
        }
        out.sort((a, b) => (Number(b.createdMs) || 0) - (Number(a.createdMs) || 0));
        return out;
    }

    function deleteEntriesByIds(ids, opts = {}) {
        ensurePersistedLoaded();
        const idList = Array.isArray(ids) ? ids.map(String).filter(Boolean) : [];
        if (!idList.length) return 0;
        const idSet = new Set(idList);
        const allowPinned = Boolean(opts.allowPinned);
        const idsToDelete = new Set();
        const seKeysToDelete = new Set();

        const collectMatches = item => {
            if (!item) return;
            const id = String(item.id || item.recId || '');
            const sigId = String(item.sigId || '');
            if ((id && idSet.has(id)) || (sigId && idSet.has(sigId))) {
                if (!allowPinned && isPinnedRecord(item)) return;
                if (id) idsToDelete.add(id);
                if (sigId) idsToDelete.add(sigId);
                const sk = getScriptEntryKey(item);
                if (sk) seKeysToDelete.add(sk);
            }
        };
        state.entries.forEach(collectMatches);
        state.archive.forEach(collectMatches);
        state.notifEvents.forEach(collectMatches);
        idList.forEach(id => idsToDelete.add(id));

        if (!idsToDelete.size) return 0;
        idsToDelete.forEach(id => {
            state.deletedIds.add(id);
            state.pinnedIds.delete(id);
            state.lockedRecordsMap.delete(id);
            state.selectedIds.delete(id);
        });
        seKeysToDelete.forEach(sk => {
            state.deletedSeKeys.add(sk);
            state.pinnedSeKeys.delete(sk);
        });

        const matchesDel = item => {
            if (!item) return false;
            const id = String(item.id || item.recId || '');
            const sigId = String(item.sigId || '');
            if (id && idsToDelete.has(id)) return true;
            if (sigId && idsToDelete.has(sigId)) return true;
            const sk = getScriptEntryKey(item);
            return Boolean(sk && seKeysToDelete.has(sk));
        };

        const before = state.entries.length + state.archive.length + state.notifEvents.length;
        state.entries = state.entries.filter(r => !matchesDel(r));
        state.archive = state.archive.filter(r => !matchesDel(r));
        state.notifEvents = state.notifEvents.filter(e => !matchesDel(e));
        for (const [lk, lv] of state.lockedRecordsMap.entries()) {
            if (matchesDel(lv)) state.lockedRecordsMap.delete(lk);
        }
        MODULES.forEach(m => {
            const settled = state.lifetime[m.id]?.settledIds;
            if (settled) idsToDelete.forEach(id => { delete settled[id]; });
        });

        purgeSpecialLedgers(idsToDelete, seKeysToDelete);
        savePersisted();
        syncUnreadTabBadge();
        renderTable();
        dispatchSpecialSyncEvent('delete', { deletedIds: Array.from(idsToDelete), group: opts.group || '' });
        return before - (state.entries.length + state.archive.length + state.notifEvents.length);
    }

    function deleteSpecialGroupEntries(group) {
        ensurePersistedLoaded();
        const want = String(group || '').toLowerCase();
        if (!want) return 0;
        const targetIds = [];
        for (const src of [state.entries, state.archive]) {
            for (const r of src) {
                if (!r || !isSpecialSignalRecord(r)) continue;
                if (getSpecialGroupOfRecord(r) !== want) continue;
                if (isPinnedRecord(r)) continue;
                if (r.id) targetIds.push(String(r.id));
            }
        }
        if (!targetIds.length) {
            dispatchSpecialSyncEvent('clear', { deletedIds: [], group: want });
            return 0;
        }
        return deleteEntriesByIds(targetIds, { allowPinned: false, group: want });
    }

    function clearAllNotifications() {
        const keptEntries = [];
        let clearedCount = 0;
        const clearedIds = new Set();
        const clearedSeKeys = new Set();
        const markDeleted = item => {
            if (!item) return;
            const id = String(item.id || item.recId || '');
            const sigId = String(item.sigId || '');
            if (id) { state.deletedIds.add(id); clearedIds.add(id); }
            if (sigId) { state.deletedIds.add(sigId); clearedIds.add(sigId); }
            const sk = getScriptEntryKey(item);
            if (sk) { state.deletedSeKeys.add(sk); clearedSeKeys.add(sk); }
        };
        for (const r of state.entries) {
            if (!r) continue;
            if (isPinnedRecord(r)) {
                keptEntries.push(r);
            } else {
                markDeleted(r);
                clearedCount++;
            }
        }
        for (const ar of state.archive) {
            if (!ar) continue;
            if (!isPinnedRecord(ar)) {
                markDeleted(ar);
                clearedCount++;
            }
        }
        if (state.notifEvents.length > 0) {
            clearedCount += state.notifEvents.length;
            state.notifEvents.forEach(ev => markDeleted(ev));
        }
        // Keep tombstone sets bounded so browser memory stays light
        if (state.deletedIds.size > 2000) {
            const arr = Array.from(state.deletedIds);
            state.deletedIds = new Set(arr.slice(arr.length - 1500));
        }
        if (state.deletedSeKeys.size > 2000) {
            const arr = Array.from(state.deletedSeKeys);
            state.deletedSeKeys = new Set(arr.slice(arr.length - 1500));
        }
        state.entries = keptEntries;
        state.archive = state.archive.filter(ar => ar && isPinnedRecord(ar));
        state.notifEvents = [];
        state.selectedIds.clear();
        state.selectedEventKeys.clear();
        if (state.rowDomMap && typeof state.rowDomMap.clear === 'function') {
            state.rowDomMap.clear();
        }
        const bar = document.getElementById('rf-live-signal-bar');
        if (bar) bar.classList.add('hidden');
        if (__rfLsbTimer) { clearTimeout(__rfLsbTimer); __rfLsbTimer = null; }
        purgeSpecialLedgers(clearedIds, clearedSeKeys);
        savePersisted();
        syncUnreadTabBadge();
        renderTable();
        dispatchSpecialSyncEvent('clear', { deletedIds: Array.from(clearedIds) });
        return clearedCount;
    }

    function openNotificationMsgAllTab() {
        ensurePersistedLoaded();
        if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
            document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => el.classList.add('hidden'));
        }
        const tabBtn = document.getElementById('tab-notification-msg');
        const tabPane = document.getElementById('notification-msg-tab-content');
        if (tabBtn) tabBtn.classList.add('active');
        if (tabPane) tabPane.classList.remove('hidden');
        state.activeView = 'main';
        state.selectedModules = new Set(['all']);
        const filterBar = document.getElementById('notification-module-filters');
        if (filterBar && typeof filterBar.querySelectorAll === 'function') {
            filterBar.querySelectorAll('button[data-notif-filter]').forEach(b => {
                b.classList.toggle('active', b.dataset.notifFilter === 'all');
            });
        }
        bindUiEvents();
        renderTable();
        global.RfTerminalUI?.updateActiveWorkspaceTitle?.();
    }

    global.openNotificationMsgAllTab = openNotificationMsgAllTab;

    global.renderNotificationMsgTab = function () {
        ensurePersistedLoaded();
        bindUiEvents();
        syncFromExistingLedgers();
        renderTable();
    };

    // Hydrate persisted state synchronously BEFORE exposing RfNotifHub or scheduling init()
    ensurePersistedLoaded();

    let __rfLsbTimer = null;
    function syncUnreadTabBadge() {
        const badge = document.getElementById('notif-tab-unread-badge');
        if (badge) {
            const unseenCount = state.entries.reduce((acc, r) => acc + (r && isRecordUnseen(r) ? 1 : 0), 0);
            if (unseenCount > 0) {
                const label = unseenCount > 99 ? '99+' : String(unseenCount);
                if (badge.textContent !== label) badge.textContent = label;
                badge.classList.remove('hidden');
            } else {
                if (badge.textContent !== '0') badge.textContent = '0';
                badge.classList.add('hidden');
            }
        }
        const spBadge = document.getElementById('notif-special-unread-badge');
        if (spBadge) {
            const spUnseen = state.entries.reduce((acc, r) => acc + (r && isSpecialSignalRecord(r) && isRecordUnseen(r) ? 1 : 0), 0);
            if (spUnseen > 0) {
                const label = spUnseen > 99 ? '99+' : String(spUnseen);
                if (spBadge.textContent !== label) spBadge.textContent = label;
                spBadge.classList.remove('hidden');
            } else {
                if (spBadge.textContent !== '0') spBadge.textContent = '0';
                spBadge.classList.add('hidden');
            }
        }
    }

    function updateLiveSignalAlertBar(rec) {
        if (!rec) return;
        const bar = document.getElementById('rf-live-signal-bar');
        if (!bar) return;
        const rawModId = rec.moduleId || (typeof rec.module === 'string' && rec.module.toLowerCase().includes('digital') ? 'aid'
            : typeof rec.module === 'string' && rec.module.toLowerCase().includes('basic') ? 'cc'
            : typeof rec.module === 'string' && rec.module.toLowerCase().includes('all-in-one') ? 'aio'
            : 'aic');
        const mod = rec.moduleId ? getModuleMeta(rec.moduleId) : { label: String(rec.module || rec.source || getModuleMeta(rawModId).label) };
        const modEl = document.getElementById('rf-lsb-mod');
        const symEl = document.getElementById('rf-lsb-sym');
        const sideEl = document.getElementById('rf-lsb-side');
        const priceEl = document.getElementById('rf-lsb-price');
        const timeEl = document.getElementById('rf-lsb-time');
        const sideText = `${rec.side || ''} ${rec.optionType || ''} ${rec.action || ''}`.toUpperCase();
        const isCall = /\b(CALL|CE|BUY\s*CE)\b/.test(sideText) && !/\b(PUT|PE)\b/.test(String(rec.optionType || rec.side || '').toUpperCase());
        const priceVal = Number.isFinite(Number(rec.entry)) && Number(rec.entry) > 0
            ? Number(rec.entry)
            : (Number.isFinite(Number(rec.entryPrice)) && Number(rec.entryPrice) > 0
                ? Number(rec.entryPrice)
                : (Number.isFinite(Number(rec.price)) && Number(rec.price) > 0 ? Number(rec.price) : NaN));
        if (modEl) modEl.textContent = mod.label;
        if (symEl) symEl.textContent = `${rec.symbolBase || rec.symbol || '--'}${rec.strike && rec.strike !== '--' ? ' ' + rec.strike : ''}`;
        if (sideEl) {
            sideEl.textContent = isCall ? 'CALL (CE)' : 'PUT (PE)';
            sideEl.classList.toggle('is-call', isCall);
            sideEl.classList.toggle('is-put', !isCall);
        }
        if (priceEl) priceEl.textContent = Number.isFinite(priceVal) ? `@ ₹${fmtNum(priceVal, 2)}` : '@ ₹--';
        if (timeEl) timeEl.textContent = rec.time12 || rec.time || getIstNowParts().time12;
        bar.classList.toggle('is-call', isCall);
        bar.classList.toggle('is-put', !isCall);
        bar.classList.remove('hidden');
        if (!bar.dataset.bound) {
            bar.dataset.bound = '1';
            bar.addEventListener('click', ev => {
                if (ev.target && ev.target.closest && ev.target.closest('#rf-lsb-close')) return;
                openNotificationMsgAllTab();
            });
            const closeBtn = document.getElementById('rf-lsb-close');
            if (closeBtn) {
                closeBtn.addEventListener('click', ev => {
                    ev.stopPropagation();
                    bar.classList.add('hidden');
                    if (__rfLsbTimer) { clearTimeout(__rfLsbTimer); __rfLsbTimer = null; }
                });
            }
        }
        if (__rfLsbTimer) clearTimeout(__rfLsbTimer);
        __rfLsbTimer = setTimeout(() => {
            __rfLsbTimer = null;
            bar.classList.add('hidden');
        }, 9000);
    }

    global.RfNotifHub = {
        init,
        onAuthSessionChanged,
        upsertSignal,
        renderTable,
        syncUnreadTabBadge,
        updateLiveSignalAlertBar,
        clearAllNotifications,
        openNotificationMsgAllTab,
        syncFromExistingLedgers,
        triggerAllModuleScans,
        scanCandleChartBasicSignals,
        setFullscreen,
        setRecordPinned,
        setRecordLocked: setRecordPinned,
        isRecordLocked: isPinnedRecord,
        getLockedRecords: () => Array.from(state.lockedRecordsMap.values()),
        setRecordSeen,
        setRecordSeenBulk,
        toggleVisibleSeen,
        syncHeaderSeenButtonState,
        isRecordSeen,
        isRecordUnseen,
        isDeletedRecord,
        setContractOverFilter,
        getContractOverFilter: () => state.contractOverFilter,
        getFilteredRows,
        setRecordSelected: (id, checked = true) => {
            if (!id) return;
            if (checked) state.selectedIds.add(String(id));
            else state.selectedIds.delete(String(id));
            syncSelectionControls();
        },
        setEventSelected: (eventKey, checked = true) => {
            if (!eventKey) return;
            if (checked) state.selectedEventKeys.add(String(eventKey));
            else state.selectedEventKeys.delete(String(eventKey));
            syncSelectionControls();
        },
        setActiveView: view => {
            state.activeView = view || 'main';
        },
        permanentlyDeleteSelected,
        deleteEntriesByIds,
        deleteSpecialGroupEntries,
        getSpecialEntries,
        computeRowPnl,
        reconcileOptionResultFromPrices,
        ingestOptionBatchQuotes,
        applyOptionBatchQuoteToRecord,
        getOptionBatchKey,
        playBeep: playNewSuggestionBeep,
        getEntries: () => [...state.entries],
        getArchive: () => [...state.archive],
        getEvents: () => [...state.notifEvents],
        getLifetimeStats: () => computeModuleStats()
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 50);
    }
})(window);
