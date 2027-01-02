// =========================================================================
// Rahul Finance — Master Super-AI Command Hub Engine
// Pure UMD module: works in browser (window.MasterHubEngine) & Node tests.
// Handles:
//   1. Segment classification (INDEX, MCX, EQUITY) & strict probability gates
//      - INDEX  (NIFTY, BANKNIFTY, SENSEX):  Probability % >  75%
//      - MCX    (GOLDM, SILVERM):            Probability % >= 85%
//      - EQUITY (NSE F&O Stocks):            Probability % >= 85%
//   2. Unified 16-column normalization, P/L & % change math, pin-first sorting
//   3. Cross-device Tombstone + Clear-All anti-resurrection guards
//   4. Daily Max Loss Auto-Stop & Consecutive SL Kill-Switch Engine
// =========================================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.MasterHubEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const IST_OFFSET_MS = 5.5 * 3600 * 1000;
    const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const MIN_TARGET_POINTS = 15;

    const DEFAULT_RISK_CONFIG = Object.freeze({
        dailyMaxLoss: 5000,
        dailyProfitLock: 15000,
        maxConsecutiveSL: 3,
        overrideDateKey: '',
        overrideResetAt: 0
    });

    const INDEX_SYMBOLS = new Set(['NIFTY', 'NIFTY50', 'NIFTY 50', '^NSEI', 'BANKNIFTY', 'BANK NIFTY', '^NSEBANK', 'SENSEX', '^BSESN', 'FINNIFTY', 'MIDCPNIFTY']);
    const MCX_SYMBOLS = new Set(['GOLDM', 'GOLDMINI', 'GOLD MINI', 'GOLDM_INR', 'GOLD', 'GOLD_INR', 'SILVERM', 'SILVERMINI', 'SILVER MINI', 'SILVERM_INR', 'SILVER', 'SILVER_INR']);

    function round2(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.round((n + Number.EPSILON) * 100) / 100;
    }

    function parseNum(v) {
        if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
        const cleaned = String(v ?? '').replace(/[^0-9.-]/g, '');
        if (!cleaned) return 0;
        const n = Number(cleaned);
        return Number.isFinite(n) ? n : 0;
    }

    function getIstParts(epochMs) {
        const ms = Number(epochMs);
        const safeMs = Number.isFinite(ms) && ms > 0 ? ms : Date.now();
        const d = new Date(safeMs + IST_OFFSET_MS);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const h24 = d.getUTCHours();
        const min = String(d.getUTCMinutes()).padStart(2, '0');
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const h12 = String(h24 % 12 || 12).padStart(2, '0');
        return {
            dateKey: `${yyyy}-${mm}-${dd}`,
            dateShort: `${dd} ${MONTHS_SHORT[d.getUTCMonth()]}`,
            time12: `${h12}:${min} ${ampm}`
        };
    }

    function getIstDateKey(epochMs) {
        return getIstParts(epochMs).dateKey;
    }

    function expiryTagToIso(tag) {
        const s = String(tag || '').trim().toUpperCase();
        if (!s || s === '--') return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const m = s.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})$/);
        if (!m) return '';
        const idx = MONTHS_SHORT.indexOf(m[2]);
        if (idx === -1) return '';
        const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
        return `${yr}-${String(idx + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }

    function dayDiffIso(isoA, isoB) {
        const a = Date.parse(`${String(isoA || '').trim()}T00:00:00Z`);
        const b = Date.parse(`${String(isoB || '').trim()}T00:00:00Z`);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
        return Math.round((a - b) / 86400000);
    }

    function isoToExpiryTag(iso) {
        const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return '';
        const mo = Number(m[2]);
        if (!(mo >= 1 && mo <= 12)) return '';
        return `${m[3]}${MONTHS_SHORT[mo - 1]}${m[1]}`;
    }

    function isHolidayShiftedExpiryMatch(signalExpiryTag, chainExpiry, maxDays = 3) {
        const sigIso = expiryTagToIso(signalExpiryTag);
        const chIso = expiryTagToIso(chainExpiry);
        if (!sigIso || !chIso) return false;
        const abs = Math.abs(dayDiffIso(sigIso, chIso));
        return abs >= 0 && abs <= maxDays;
    }

    function doesExpiryMatch(signalExpiryTag, chainExpiry) {
        const sigIso = expiryTagToIso(signalExpiryTag);
        const chIso = expiryTagToIso(chainExpiry);
        // Reject when both exist and differ (prevents stamping JAN2027 price onto DEC2026 row)
        if (sigIso && chIso) return sigIso === chIso;
        // If signal specifies an expiry tag and chain omits expiry, reject for safety
        if (sigIso && !chIso) return false;
        return true;
    }

    function isContractExpired(signalExpiryTag, epochMs = Date.now()) {
        const expIso = expiryTagToIso(signalExpiryTag);
        if (!expIso) return false;
        const todayIso = getIstDateKey(epochMs);
        return expIso < todayIso;
    }

    function partitionExpiredSignals(list, epochMs = Date.now()) {
        const active = [];
        const expired = [];
        if (!Array.isArray(list)) return { active, expired };
        for (const item of list) {
            if (!item) continue;
            const expTag = item.expiryTag || item.expiry || '';
            if (isContractExpired(expTag, epochMs)) expired.push(item);
            else active.push(item);
        }
        return { active, expired };
    }

    function filterExpiredSignals(list, epochMs = Date.now()) {
        return partitionExpiredSignals(list, epochMs).active;
    }

    function isSegmentMarketOpen(segment, epochMs = Date.now()) {
        const ms = Number.isFinite(Number(epochMs)) ? Number(epochMs) : Date.now();
        const d = new Date(ms + IST_OFFSET_MS);
        const day = d.getUTCDay(); // 0=Sun, 6=Sat
        if (day === 0 || day === 6) return false;
        const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
        const seg = String(segment || 'EQUITY').trim().toUpperCase();
        if (seg === 'MCX') {
            return mins >= 9 * 60 && mins < 23 * 60 + 30;
        }
        // NSE/BSE INDEX & EQUITY: 09:15 AM – 03:30 PM IST
        return mins >= 9 * 60 + 15 && mins < 15 * 60 + 30;
    }

    function formatMinAgoSuffix(createdMs, nowMs = Date.now()) {
        const ts = Number(createdMs);
        if (!Number.isFinite(ts) || ts <= 0) return '';
        const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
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

    function formatDurationLabel(startMs, endMs) {
        const s = Number(startMs);
        const e = Number(endMs);
        if (!Number.isFinite(s) || !Number.isFinite(e) || s <= 0 || e <= s) return '';
        const diffSec = Math.floor((e - s) / 1000);
        const totalMins = Math.floor(diffSec / 60);
        if (totalMins < 1) return '< 1 Min';
        if (totalMins < 60) return `${totalMins} Min`;
        const hrs = Math.floor(totalMins / 60);
        const remM = totalMins % 60;
        if (hrs < 24) return remM > 0 ? `${hrs} H ${remM} M` : `${hrs} H`;
        const days = Math.floor(hrs / 24);
        const remH = hrs % 24;
        return remH > 0 ? `${days} D ${remH} H` : `${days} D`;
    }

    function normalizeSymbol(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (!s) return '';
        if (s === '^NSEI' || s === 'NIFTY 50' || s === 'NIFTY50') return 'NIFTY';
        if (s === '^NSEBANK' || s === 'BANK NIFTY') return 'BANKNIFTY';
        if (s === '^BSESN') return 'SENSEX';
        if (s === 'GOLDM_INR' || s === 'GOLD MINI' || s === 'GOLDMINI') return 'GOLDM';
        if (s === 'SILVERM_INR' || s === 'SILVER MINI' || s === 'SILVERMINI') return 'SILVERM';
        if (s === 'GOLD_INR') return 'GOLD';
        if (s === 'SILVER_INR') return 'SILVER';
        return s.replace(/\.NS$/i, '').replace(/\.BO$/i, '');
    }

    function formatNarration(sig) {
        if (!sig || typeof sig !== 'object') return '--';
        const inst = String(sig.instrumentType || '').trim().toUpperCase();
        const rawSym = sig.symbolBase || sig.symbolCode || sig.symbol || sig.script || sig.scriptName || '';
        let sym = normalizeSymbol(rawSym);
        const contractRaw = String(sig.contractLabel || '').trim().toUpperCase();
        let side = '';
        const rawSide = sig.optionType || sig.optType || sig.side || sig.callPut || '';
        if (rawSide) {
            const sUp = String(rawSide).trim().toUpperCase();
            if (sUp.includes('PE') || sUp.includes('PUT') || sUp === 'SELL') side = 'PE';
            else if (sUp.includes('CE') || sUp.includes('CALL') || sUp === 'BUY') side = 'CE';
        }
        const rawStrike = sig.strike !== undefined && sig.strike !== null && String(sig.strike).trim() !== ''
            ? sig.strike
            : (sig.optStrike !== undefined && sig.optStrike !== null ? sig.optStrike : '');
        let strike = (String(rawStrike).trim() && String(rawStrike).trim() !== '--' && Number(rawStrike) !== 0)
            ? String(rawStrike).trim()
            : '';

        // Parse strike & CE/PE/CALL/PUT from contractLabel, scriptName, or rawSym if missing
        const toOptCode = (tok) => {
            const t = String(tok || '').trim().toUpperCase();
            if (t === 'PUT' || t === 'PE') return 'PE';
            if (t === 'CALL' || t === 'CE') return 'CE';
            return t;
        };
        const parseSource = contractRaw || String(sig.scriptName || '').trim().toUpperCase() || sym;
        if (parseSource) {
            const optMatch = parseSource.match(/^([A-Z0-9&.^-]+)\s+(?:\d{1,2}[A-Z]{3}\d{2,4}\s+)?(\d+(?:\.\d+)?)\s*(CE|PE|CALL|PUT)\b/);
            const optMatch2 = !optMatch && parseSource.match(/^([A-Z0-9&.^-]+)\s+(?:\d{1,2}[A-Z]{3}\d{2,4}\s+)?(CE|PE|CALL|PUT)\s+(\d+(?:\.\d+)?)\b/);
            if (optMatch) {
                if (!sym || sym.includes(' ')) sym = normalizeSymbol(optMatch[1]);
                if (!strike) strike = optMatch[2];
                if (!side) side = toOptCode(optMatch[3]);
            } else if (optMatch2) {
                if (!sym || sym.includes(' ')) sym = normalizeSymbol(optMatch2[1]);
                if (!side) side = toOptCode(optMatch2[2]);
                if (!strike) strike = optMatch2[3];
            }
        }

        if (inst === 'CASH' || inst === 'EQUITY_CASH' || inst === 'STOCK') {
            return sym || '--';
        }
        if (inst === 'FUTURE' || inst === 'FUT') {
            return sym ? `${sym} FUT` : '--';
        }

        // Plain equity / broker tip without CE/PE/strike -> return clean script name (still normalize PUT/CALL words)
        if (!strike && !side && !contractRaw) {
            const plain = (sym || String(sig.scriptName || '').trim().toUpperCase() || '--')
                .replace(/\bPUT\b/g, 'PE')
                .replace(/\bCALL\b/g, 'CE');
            return plain;
        }

        // Keep existing default behavior: option signals with strike always output "SYMBOL CE/PE STRIKE"
        if (!side && strike) {
            side = normalizeOptionType(sig.direction || rawSide);
        }
        if (side) side = toOptCode(side);
        const parts = [sym, side, strike].filter(Boolean);
        return parts.length
            ? parts.join(' ').replace(/\bPUT\b/g, 'PE').replace(/\bCALL\b/g, 'CE')
            : '--';
    }

    function classifySegment(record) {
        if (!record || typeof record !== 'object') return 'EQUITY';
        const segExplicit = String(record.segment || '').trim().toUpperCase();
        if (segExplicit === 'INDEX' || segExplicit === 'MCX' || segExplicit === 'EQUITY') return segExplicit;

        const modRaw = String(record.module || record.moduleLabel || record.moduleId || '').toUpperCase();
        const symRaw = String(record.symbol || record.script || '').toUpperCase();
        const sym = normalizeSymbol(symRaw);

        if (modRaw.includes('SPECIAL INDEX') || INDEX_SYMBOLS.has(sym) || INDEX_SYMBOLS.has(symRaw)) return 'INDEX';
        if (modRaw.includes('SPECIAL MCX') || MCX_SYMBOLS.has(sym) || MCX_SYMBOLS.has(symRaw) || modRaw === 'MCX') return 'MCX';
        if (modRaw.includes('SPECIAL EQUITY') || modRaw.includes('EQUITY')) return 'EQUITY';
        return 'EQUITY';
    }

    /**
     * Strict probability gates per segment:
     *   INDEX  (NIFTY, BANKNIFTY, SENSEX):  probability >  75%
     *   MCX    (GOLDM, SILVERM):            probability >= 85%
     *   EQUITY (NSE F&O Stocks):            probability >= 85%
     */
    function getSegmentMinRule(segment) {
        if (segment === 'INDEX') return { operator: '>', threshold: 75, label: '> 75%' };
        if (segment === 'MCX') return { operator: '>=', threshold: 85, label: '≥ 85%' };
        return { operator: '>=', threshold: 85, label: '≥ 85%' };
    }

    function passesSegmentGate(record) {
        const seg = classifySegment(record);
        const rawProb = record.chancePct ?? record.momentumScore ?? record.probability ?? record.confidence ?? record.score ?? 0;
        const prob = parseNum(rawProb);
        if (!Number.isFinite(prob) || prob <= 0) return false;
        const isIntra = Boolean(record.isIntraday || String(record.tradeType || '').toUpperCase() === 'INTRADAY');
        if (isIntra) return prob >= 80;
        if (seg === 'INDEX') return prob > 75;
        if (seg === 'MCX') return prob >= 85;
        return prob >= 85;
    }

    function isCallPutRecord(record) {
        if (!record || typeof record !== 'object') return false;
        const inst = String(record.instrumentType || '').trim().toUpperCase();
        if (inst === 'CASH' || inst === 'EQUITY_CASH' || inst === 'STOCK' || inst === 'FUTURE' || inst === 'FUT') {
            return false;
        }
        const sideRaw = String(record.optionType || record.optType || record.side || record.callPut || '').trim().toUpperCase();
        if (/\b(CE|PE|CALL|PUT)\b/.test(sideRaw)) return true;
        const strike = parseNum(record.strike ?? record.optStrike);
        if (strike > 0) return true;
        const labelRaw = String(record.contractLabel || record.scriptName || record.pipeLabel || '').trim().toUpperCase();
        if (/\b(CE|PE|CALL|PUT)\b/.test(labelRaw)) return true;
        return false;
    }

    function computeTargetPoints(record) {
        if (!record || typeof record !== 'object') {
            return { t1Pts: NaN, t2Pts: NaN, primaryPts: NaN };
        }
        const entry = parseNum(record.entry);
        const t1 = parseNum(record.target1 ?? record.tgt1 ?? record.target ?? record.targetPrice);
        const t2 = parseNum(record.target2 ?? record.tgt2);
        const isShortOption = String(record.action || '').trim().toUpperCase() === 'SELL' && isCallPutRecord(record);
        let t1Pts = NaN;
        let t2Pts = NaN;
        if (entry > 0) {
            if (t1 > 0) t1Pts = isShortOption ? (entry - t1) : (t1 - entry);
            if (t2 > 0) t2Pts = isShortOption ? (entry - t2) : (t2 - entry);
        }
        let primaryPts = Number.isFinite(t1Pts) ? t1Pts : (Number.isFinite(t2Pts) ? t2Pts : NaN);
        if (!Number.isFinite(primaryPts)) {
            const fallbackPts = parseNum(record.profitPts ?? record.optPts1 ?? record.targetPoints);
            if (fallbackPts > 0) primaryPts = fallbackPts;
        }
        return { t1Pts, t2Pts, primaryPts };
    }

    function hasMinTargetPoints(record, minPts = MIN_TARGET_POINTS) {
        if (!record || typeof record !== 'object') return false;
        if (!isCallPutRecord(record)) return true;
        const { primaryPts } = computeTargetPoints(record);
        return Number.isFinite(primaryPts) && primaryPts > Number(minPts);
    }

    function normalizeOptionType(raw) {
        const s = String(raw || '').trim().toUpperCase();
        if (s.includes('PE') || s.includes('PUT') || s === 'SELL') return 'PE';
        return 'CE';
    }

    function normalizeStatus(rawStatus, rawResultText) {
        const st = String(rawStatus || '').trim().toUpperCase();
        const rt = String(rawResultText || '').trim().toUpperCase();
        if (st === 'AUTO_SQ_OFF' || rt.includes('AUTO SQ-OFF') || rt.includes('AUTO SQUARE')) return 'AUTO_SQ_OFF';
        if (st === 'TGT_2_HIT' || st === 'TGT2_HIT' || rt.includes('TGT 2') || rt.includes('TGT-2') || rt.includes('TARGET 2')) return 'TGT_2_HIT';
        if (st === 'TGT_1_HIT' || st === 'TGT1_HIT' || rt.includes('TGT 1') || rt.includes('TGT-1') || rt.includes('TARGET 1')) return 'TGT_1_HIT';
        if (st === 'SL_HIT' || st === 'STOPLOSS' || rt.includes('SL HIT') || rt.includes('STOP LOSS')) return 'SL_HIT';
        return 'OPEN';
    }

    function statusToResultText(status, liveLtp, customResultText) {
        if (status === 'AUTO_SQ_OFF') {
            if (customResultText && String(customResultText).toUpperCase().includes('AUTO SQ-OFF')) {
                return String(customResultText);
            }
            const px = round2(parseNum(liveLtp));
            return px > 0 ? `AUTO SQ-OFF @ ₹${px.toFixed(2)}` : 'AUTO SQ-OFF';
        }
        if (status === 'TGT_2_HIT') return 'TGT 2 HIT';
        if (status === 'TGT_1_HIT') return 'TGT 1 HIT';
        if (status === 'SL_HIT') return 'SL HIT';
        return 'OPEN';
    }

    function computePnlAndChange(entry, liveLtp, lotSize) {
        const e = parseNum(entry);
        const l = parseNum(liveLtp);
        const qty = Math.max(1, Math.round(parseNum(lotSize) || 1));
        if (!(e > 0) || !(l > 0)) return { pnl: 0, changePct: 0 };
        const pts = l - e;
        return {
            pnl: Math.round(pts * qty),
            changePct: round2((pts / e) * 100)
        };
    }

    function isContractOver(sig) {
        if (!sig) return false;
        const st = normalizeStatus(sig.status, sig.resultText);
        return st === 'TGT_2_HIT' || st === 'SL_HIT' || st === 'AUTO_SQ_OFF';
    }

    function isCorruptFrozenPrice(sig, candidateLiveOcLtp = 0) {
        if (!sig || typeof sig !== 'object') return false;
        const entry = parseNum(sig.entry);
        const t2 = parseNum(sig.target2 || sig.t2);
        const px = parseNum(sig.frozenLtp || sig.settledLtp || sig.liveLtp || sig.ltp);
        if (!(px > 0) || !(entry > 0)) return false;
        // Extreme outlier relative to trade plan (e.g. BHARTIARTL 1980 CE: entry 32.10, T2 94.69, corrupt 564.72)
        if (t2 > 0 && px > Math.max(t2 * 2.2, entry * 3.5)) return true;
        // If a real live exact-strike Option Chain quote directly contradicts an inflated TGT_2_HIT frozen price
        const oc = parseNum(candidateLiveOcLtp);
        if (oc > 0 && t2 > 0 && px > t2 * 1.6 && oc < t2 * 0.9) return true;
        return false;
    }

    /**
     * Detects unit-mismatched / frankenstein long-option trade plans where targets
     * or stop loss are wildly off the option premium scale (e.g. Entry 16.90 with
     * Target-1 138.97 / Target-2 152.37, or Entry 116.90 with Target-1 1152.90).
     */
    function isCorruptOptionPlan(entry, target1, target2, sl) {
        const e = parseNum(entry);
        if (!(e > 0)) return false;
        const t1 = parseNum(target1);
        const t2 = parseNum(target2);
        const s = parseNum(sl);
        if (t1 > 0 && (t1 <= e || t1 > e * 2.2)) return true;
        if (t2 > 0 && (t2 <= e || t2 > e * 3.0)) return true;
        if (t1 > 0 && t2 > 0 && t2 < t1) return true;
        if (s > 0 && s >= e) return true;
        return false;
    }

    function sanitizeOptionPlan(raw) {
        const e = round2(parseNum(raw?.entry));
        let t1 = round2(parseNum(raw?.target1 ?? raw?.t1 ?? raw?.tgt1));
        let t2 = round2(parseNum(raw?.target2 ?? raw?.t2 ?? raw?.tgt2));
        let s = round2(parseNum(raw?.sl ?? raw?.stopLoss ?? raw?.sl1));
        if (!(e > 0)) {
            return { entry: 0, target1: t1, target2: t2, sl: s, repaired: false };
        }
        const swapped = (t1 > 0 && t2 > 0 && t2 < t1 && t1 <= e * 3.0 && t2 <= e * 2.2);
        if (swapped) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
        }
        const slInvalid = (s <= 0 || s >= e);
        const targetsCorrupt = (t1 > 0 && (t1 <= e || t1 > e * 2.2))
            || (t2 > 0 && (t2 <= e || t2 > e * 3.0))
            || (t1 > 0 && t2 > 0 && t2 < t1);

        let repaired = swapped;
        if (slInvalid || (s < e * 0.45 && targetsCorrupt)) {
            s = e >= 5 ? Math.max(1, Math.round(e * 0.85)) : round2(Math.max(0.05, e * 0.85));
            repaired = true;
        }
        if (targetsCorrupt) {
            const risk = Math.max(e >= 10 ? 1 : 0.25, e - s);
            const t1Gain = Math.min(e * 0.45, Math.max(e * 0.22, risk * 1.6));
            const t2Gain = Math.min(e * 0.80, Math.max(t1Gain * 1.55, risk * 2.6));
            t1 = round2(e + t1Gain);
            t2 = round2(Math.max(t1 + (e >= 10 ? 0.5 : 0.1), e + t2Gain));
            repaired = true;
        } else if (t1 > 0 && !(t2 > 0)) {
            const t1Gain = Math.max(0.5, t1 - e);
            t2 = round2(e + Math.min(e * 0.80, t1Gain * 1.55));
        }
        return { entry: e, target1: t1, target2: t2, sl: s, repaired };
    }

    function isLtpFrozen(sig) {
        if (!sig) return false;
        const st = normalizeStatus(sig.status, sig.resultText);
        if (st !== 'TGT_2_HIT') return false;
        if (!sig.optOutcomeConfirmed) return false;
        const fpx = parseNum(sig.frozenLtp || sig.settledLtp || sig.liveLtp);
        if (!(fpx > 0)) return false;
        if (isCorruptFrozenPrice(sig)) return false;
        return true;
    }

    function isOtherEquitySignal(record) {
        if (!record || typeof record !== 'object') return false;
        const seg = String(record.segment || '').trim().toUpperCase();
        const mod = String(record.module || record.moduleLabel || record.moduleId || '').trim().toUpperCase();
        return seg === 'OTHER_EQUITY' || seg === 'OTHER EQUITIES' || mod.includes('OTHER EQUIT');
    }

    function statusRank(status) {
        const st = normalizeStatus(status, '');
        if (st === 'TGT_2_HIT') return 3;
        if (st === 'SL_HIT' || st === 'AUTO_SQ_OFF') return 2;
        if (st === 'TGT_1_HIT') return 1;
        return 0;
    }

    function getActiveLockKey(rec) {
        const seg = classifySegment(rec);
        const sym = normalizeSymbol(rec.symbol || rec.script);
        const side = normalizeOptionType(rec.optionType || rec.side || rec.callPut);
        const exp = String(rec.expiryTag || rec.expiry || '--').trim().toUpperCase() || '--';
        return `${seg}|${sym}|${side}|${exp}`;
    }

    function parseStrikeNumber(val) {
        if (val === null || val === undefined) return 0;
        const num = Number(String(val).replace(/[^0-9.]/g, ''));
        return Number.isFinite(num) && num > 0 ? num : 0;
    }

    function strikesMatch(strikeA, strikeB) {
        const a = parseStrikeNumber(strikeA);
        const b = parseStrikeNumber(strikeB);
        if (a <= 0 && b <= 0) return true;
        if (a <= 0 || b <= 0) return false;
        const ref = Math.max(a, b);
        return Math.abs(a - b) <= Math.max(0.5, ref * 0.0001);
    }

    function extractExactStrikeLtp(chain, strike, optType, signalExpiryTag = '', opts = {}) {
        if (!chain || !Array.isArray(chain.rows) || chain.rows.length === 0) return 0;
        const chExp = chain.expiry || chain.expiryTag;
        // Strictly reject mismatched expiry (e.g., never stamp 25JAN2027 onto 05JAN2027);
        // allow ±3 day holiday shift ONLY when explicitly opted in and chain confirms resolvedHolidayExpiry
        if (signalExpiryTag && String(signalExpiryTag).trim() !== '--' && !doesExpiryMatch(signalExpiryTag, chExp)) {
            const holidayOk = Boolean(
                opts && opts.allowHolidayShift === true
                && chain.resolvedHolidayExpiry === true
                && isHolidayShiftedExpiryMatch(signalExpiryTag, chExp, 3)
            );
            if (!holidayOk) return 0;
        }
        const target = parseStrikeNumber(strike);
        if (!(target > 0)) return 0;
        let best = null;
        let diffMin = Infinity;
        for (const r of chain.rows) {
            const rs = parseStrikeNumber(r?.strike);
            if (!(rs > 0)) continue;
            const d = Math.abs(rs - target);
            if (d < diffMin) { diffMin = d; best = r; }
        }
        // Strict exact-strike tolerance: reject adjacent/distant strikes (e.g. 25150/25250/24200 vs 25200)
        if (!best || diffMin > Math.max(0.5, target * 0.0001)) return 0;
        const side = normalizeOptionType(optType);
        const v = Number(side === 'PE' ? best.peLtp : best.ceLtp);
        return Number.isFinite(v) && v > 0 ? round2(v) : 0;
    }

    /**
     * Strict same-day contract deduplication key:
     * Prevents duplicate entries for the same Segment + Symbol + CE/PE + Expiry + IST Date,
     * even when entry price drifts or ATM strike shifts by 1 step (e.g. SILVERM 148000 vs 149000).
     */
    function buildDedupKey(rec) {
        const base = getActiveLockKey(rec);
        const tsRaw = Number(rec.timestampMs || rec.createdMs || rec.updatedAt || 0);
        const dateKey = String(rec.dateKey || getIstDateKey(tsRaw > 0 ? tsRaw : Date.now())).trim() || getIstDateKey(Date.now());
        return `${base}|${dateKey}`;
    }

    function normalizeMasterSignal(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const symbol = normalizeSymbol(raw.symbol || raw.script);
        if (!symbol) return null;
        const segment = classifySegment({ ...raw, symbol });
        const optionType = normalizeOptionType(raw.optionType || raw.side || raw.callPut);
        const entry = round2(parseNum(raw.entry));
        if (!(entry > 0)) return null;
        const liveLtpRaw = parseNum(raw.liveLtp || raw.ltp || entry);
        let status = normalizeStatus(raw.status, raw.resultText || raw.result);
        const plan = sanitizeOptionPlan({
            entry,
            target1: raw.target1 || raw.t1 || raw.tgt1,
            target2: raw.target2 || raw.t2 || raw.tgt2,
            sl: raw.sl || raw.stopLoss || raw.sl1
        });
        const target1 = plan.target1;
        const target2 = plan.target2;
        const sl = plan.sl;
        const frozenRaw = parseNum(raw.frozenLtp || raw.settledLtp);
        const corruptFrozen = plan.repaired || (status === 'TGT_2_HIT' && isCorruptFrozenPrice({ entry, target2, frozenLtp: frozenRaw || liveLtpRaw, liveLtp: liveLtpRaw }));
        let optConfirmed = corruptFrozen ? false : Boolean(raw.optOutcomeConfirmed);
        const isFrozen = !corruptFrozen && status === 'TGT_2_HIT' && optConfirmed && (frozenRaw > 0 || liveLtpRaw > 0);
        const frozenLtp = isFrozen ? round2(frozenRaw > 0 ? frozenRaw : liveLtpRaw) : 0;
        const liveLtp = isFrozen ? frozenLtp : (liveLtpRaw > 0 ? round2(liveLtpRaw) : entry);

        // Sanitize tracked option peak/trough against corrupt outlier prices
        let optPeakLtp = parseNum(raw.optPeakLtp);
        if (optPeakLtp > 0 && target2 > 0 && optPeakLtp > Math.max(target2 * 2.2, entry * 3.5)) optPeakLtp = 0;
        if (plan.repaired && optPeakLtp > entry * 2.5) optPeakLtp = 0;
        let optTroughLtp = parseNum(raw.optTroughLtp);
        if (optTroughLtp > 0 && entry > 0 && optTroughLtp > entry * 3.5) optTroughLtp = 0;

        // Re-evaluate impossible outcome statuses (e.g. TGT_1_HIT when live < entry with no valid peak >= target1)
        const effPeak = Math.max(liveLtp, optPeakLtp);
        const effTrough = optTroughLtp > 0 ? Math.min(liveLtp, optTroughLtp) : liveLtp;
        if (status !== 'AUTO_SQ_OFF' && entry > 0 && liveLtp > 0) {
            if (plan.repaired) {
                optConfirmed = false;
                if (target2 > entry && liveLtp >= target2) status = 'TGT_2_HIT';
                else if (target1 > entry && liveLtp >= target1) status = 'TGT_1_HIT';
                else if (sl > 0 && liveLtp <= sl && liveLtp < entry) status = 'SL_HIT';
                else status = 'OPEN';
            } else if (status === 'TGT_2_HIT' && !(target2 > entry && effPeak >= target2)) {
                optConfirmed = false;
                if (target1 > entry && effPeak >= target1) status = 'TGT_1_HIT';
                else if (sl > 0 && liveLtp <= sl && liveLtp < entry) status = 'SL_HIT';
                else status = 'OPEN';
            } else if (status === 'TGT_1_HIT' && !(target1 > entry && effPeak >= target1)) {
                optConfirmed = false;
                if (sl > 0 && liveLtp <= sl && liveLtp < entry) status = 'SL_HIT';
                else status = 'OPEN';
            } else if (status === 'SL_HIT' && !(sl > 0 && effTrough <= sl && effTrough < entry)) {
                optConfirmed = false;
                if (target2 > entry && liveLtp >= target2) status = 'TGT_2_HIT';
                else if (target1 > entry && liveLtp >= target1) status = 'TGT_1_HIT';
                else status = 'OPEN';
            }
        }

        const lotSize = Math.max(1, Math.round(parseNum(raw.lotSize || raw.lot) || 1));
        const chancePct = round2(parseNum(raw.chancePct ?? raw.probability ?? raw.confidence ?? 0));
        const tsRaw = Number(raw.timestampMs || raw.createdMs || raw.updatedAt || 0);
        const timestampMs = Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Date.now();
        const ist = getIstParts(timestampMs);
        const resolvedDateKey = String(raw.dateKey || ist.dateKey);
        const calc = computePnlAndChange(entry, liveLtp, lotSize);
        const dedupKey = buildDedupKey({
            segment,
            symbol,
            optionType,
            expiryTag: raw.expiryTag || raw.expiry,
            dateKey: resolvedDateKey,
            timestampMs
        });
        const id = String(raw.id || `mh_${dedupKey.replace(/[^A-Z0-9_|.-]/g, '')}`);

        const isIntraday = Boolean(raw.isIntraday || String(raw.tradeType || '').toUpperCase() === 'INTRADAY');
        return {
            id,
            dedupKey,
            segment,
            isIntraday,
            tradeType: isIntraday ? 'INTRADAY' : String(raw.tradeType || 'POSITIONAL').toUpperCase(),
            moduleLabel: String(raw.moduleLabel || raw.module || `SPECIAL ${segment}`).toUpperCase(),
            timestampMs,
            dateKey: String(raw.dateKey || ist.dateKey),
            dateStr: String(raw.dateStr || ist.dateShort),
            timeStr: String(raw.timeStr || ist.time12),
            optionType,
            symbol,
            expiry: String(raw.expiry || ''),
            expiryTag: String(raw.expiryTag || raw.expiry || '--'),
            strike: raw.strike !== undefined && raw.strike !== null && raw.strike !== '' ? String(raw.strike) : '--',
            lotSize,
            pinned: Boolean(raw.pinned || raw.locked),
            entry,
            liveLtp,
            frozenLtp,
            ltpFrozen: isFrozen,
            optPeakLtp,
            optTroughLtp,
            pnl: calc.pnl,
            target1,
            target2,
            sl,
            status,
            resultText: statusToResultText(status, liveLtp, raw.resultText || raw.result),
            changePct: calc.changePct,
            chancePct,
            isLiveOcLtp: corruptFrozen ? false : Boolean(raw.isLiveOcLtp),
            optOutcomeConfirmed: optConfirmed,
            settledAtMs: (status === 'TGT_2_HIT' || status === 'SL_HIT' || status === 'AUTO_SQ_OFF')
                ? (Number(raw.settledAtMs) || timestampMs)
                : 0,
            newUntilMs: Number(raw.newUntilMs || 0) || 0
        };
    }

    function reconcileMasterStatus(sig, liveLtp, opts = {}) {
        const ltp = round2(parseNum(liveLtp));
        if (!(ltp > 0)) return sig;
        const fromLiveOc = Boolean(opts && opts.fromLiveOc === true);
        const resolvedExpiryTag = String(opts && opts.resolvedExpiryTag ? opts.resolvedExpiryTag : '').trim().toUpperCase();
        const plan = sanitizeOptionPlan(sig);
        const entry = plan.entry;
        const t1 = plan.target1;
        const t2 = plan.target2;
        const sl = plan.sl;
        let status = normalizeStatus(sig.status, sig.resultText);
        let settledAtMs = Number(sig.settledAtMs || 0);
        let optOutcomeConfirmed = plan.repaired ? false : Boolean(sig.optOutcomeConfirmed);
        let frozenLtp = plan.repaired ? 0 : parseNum(sig.frozenLtp || sig.settledLtp);
        let optPeakLtp = parseNum(sig.optPeakLtp);
        if (optPeakLtp > 0 && t2 > 0 && optPeakLtp > Math.max(t2 * 2.2, entry * 3.5)) optPeakLtp = 0;
        let optTroughLtp = parseNum(sig.optTroughLtp);
        if (optTroughLtp > 0 && entry > 0 && optTroughLtp > entry * 3.5) optTroughLtp = 0;
        if (fromLiveOc && ltp > 0) {
            optPeakLtp = Math.max(optPeakLtp, ltp);
            optTroughLtp = optTroughLtp > 0 ? Math.min(optTroughLtp, ltp) : ltp;
        }
        const isLiveOcLtp = fromLiveOc ? true : Boolean(sig.isLiveOcLtp);

        // Once Target-2 is genuinely hit & confirmed (and NOT a corrupt outlier or repaired plan), FREEZE LTP permanently at the hit price!
        if (!plan.repaired && status === 'TGT_2_HIT' && optOutcomeConfirmed && !isCorruptFrozenPrice(sig, fromLiveOc ? ltp : 0)) {
            const lockedPx = round2(frozenLtp > 0 ? frozenLtp : (parseNum(sig.liveLtp) > 0 ? parseNum(sig.liveLtp) : (t2 > 0 ? t2 : ltp)));
            const nextExpiryTag = resolvedExpiryTag && resolvedExpiryTag !== '--' ? resolvedExpiryTag : sig.expiryTag;
            const nextExpiryIso = expiryTagToIso(nextExpiryTag) || sig.expiry || '';
            const nextDedupKey = (nextExpiryTag !== sig.expiryTag)
                ? buildDedupKey({ ...sig, expiryTag: nextExpiryTag })
                : sig.dedupKey;
            const calcLocked = computePnlAndChange(entry, lockedPx, sig.lotSize);
            return {
                ...sig,
                entry,
                target1: t1,
                target2: t2,
                sl,
                expiry: nextExpiryIso,
                expiryTag: nextExpiryTag,
                dedupKey: nextDedupKey,
                liveLtp: lockedPx,
                frozenLtp: lockedPx,
                ltpFrozen: true,
                optPeakLtp: Math.max(optPeakLtp, lockedPx),
                optTroughLtp,
                isLiveOcLtp,
                optOutcomeConfirmed: true,
                status: 'TGT_2_HIT',
                resultText: statusToResultText('TGT_2_HIT', lockedPx, sig.resultText),
                pnl: calcLocked.pnl,
                changePct: calcLocked.changePct,
                settledAtMs: settledAtMs || Date.now()
            };
        }
        // Break any corrupt outlier TGT_2_HIT freeze so real exact Option Chain quote heals it immediately!
        if (status === 'TGT_2_HIT' && (plan.repaired || isCorruptFrozenPrice(sig, fromLiveOc ? ltp : 0))) {
            optOutcomeConfirmed = false;
            frozenLtp = 0;
        }

        const peak = Math.max(ltp, optPeakLtp);
        const trough = optTroughLtp > 0 ? Math.min(ltp, optTroughLtp) : ltp;

        if (status === 'AUTO_SQ_OFF') {
            // Keep manual/auto EOD square-off locked
        } else if (plan.repaired || status === 'TGT_2_HIT' || status === 'TGT_1_HIT' || status === 'SL_HIT') {
            const invalidT2 = status === 'TGT_2_HIT' && !(t2 > entry && peak >= t2);
            const invalidT1 = status === 'TGT_1_HIT' && !(t1 > entry && peak >= t1);
            const invalidSl = status === 'SL_HIT' && !(sl > 0 && trough <= sl && trough < entry);
            const shouldReEval = plan.repaired || invalidT2 || invalidT1 || invalidSl || (fromLiveOc && !optOutcomeConfirmed);
            if (shouldReEval) {
                if (t2 > entry && ltp >= t2) {
                    status = 'TGT_2_HIT';
                    optOutcomeConfirmed = fromLiveOc;
                    frozenLtp = fromLiveOc ? ltp : 0;
                    if (!settledAtMs) settledAtMs = Date.now();
                } else if (t1 > entry && ltp >= t1) {
                    status = 'TGT_1_HIT';
                    optOutcomeConfirmed = fromLiveOc;
                    settledAtMs = 0;
                    frozenLtp = 0;
                } else if (sl > 0 && ltp <= sl && ltp < entry) {
                    status = 'SL_HIT';
                    optOutcomeConfirmed = fromLiveOc;
                    if (!settledAtMs) settledAtMs = Date.now();
                    frozenLtp = 0;
                } else {
                    status = 'OPEN';
                    optOutcomeConfirmed = false;
                    settledAtMs = 0;
                    frozenLtp = 0;
                }
            } else if (status === 'TGT_1_HIT') {
                // Upgrade genuine TGT_1_HIT to TGT_2_HIT when live option quote hits Target-2
                if (t2 > entry && ltp >= t2) {
                    status = 'TGT_2_HIT';
                    settledAtMs = Date.now();
                    if (fromLiveOc) {
                        optOutcomeConfirmed = true;
                        frozenLtp = ltp;
                    }
                }
            }
        } else {
            if (t2 > entry && ltp >= t2) {
                status = 'TGT_2_HIT';
                settledAtMs = Date.now();
                if (fromLiveOc) {
                    optOutcomeConfirmed = true;
                    frozenLtp = ltp;
                }
            } else if (sl > 0 && ltp <= sl && ltp < entry) {
                status = 'SL_HIT';
                settledAtMs = Date.now();
                if (fromLiveOc) optOutcomeConfirmed = true;
            } else if (t1 > entry && ltp >= t1) {
                status = 'TGT_1_HIT';
                if (fromLiveOc) optOutcomeConfirmed = true;
            }
        }

        const isNowFrozen = status === 'TGT_2_HIT' && optOutcomeConfirmed && frozenLtp > 0;
        const effectiveLtp = isNowFrozen ? round2(frozenLtp) : ltp;
        const nextExpiryTag = resolvedExpiryTag && resolvedExpiryTag !== '--' ? resolvedExpiryTag : sig.expiryTag;
        const nextExpiryIso = expiryTagToIso(nextExpiryTag) || sig.expiry || '';
        const nextDedupKey = (nextExpiryTag !== sig.expiryTag)
            ? buildDedupKey({ ...sig, expiryTag: nextExpiryTag })
            : sig.dedupKey;
        const calc = computePnlAndChange(entry, effectiveLtp, sig.lotSize);
        return {
            ...sig,
            entry,
            target1: t1,
            target2: t2,
            sl,
            expiry: nextExpiryIso,
            expiryTag: nextExpiryTag,
            dedupKey: nextDedupKey,
            liveLtp: effectiveLtp,
            frozenLtp: isNowFrozen ? round2(frozenLtp) : 0,
            ltpFrozen: isNowFrozen,
            optPeakLtp,
            optTroughLtp,
            isLiveOcLtp,
            optOutcomeConfirmed,
            status,
            resultText: statusToResultText(status, effectiveLtp, sig.resultText),
            pnl: calc.pnl,
            changePct: calc.changePct,
            settledAtMs
        };
    }

    function mergeDuplicatePair(existing, candidate) {
        if (!existing) return candidate;
        if (!candidate) return existing;
        const exRank = statusRank(existing.status);
        const caRank = statusRank(candidate.status);
        const exTs = Number(existing.timestampMs) || 0;
        const caTs = Number(candidate.timestampMs) || 0;
        const sameStrikePair = strikesMatch(existing.strike, candidate.strike);
        const caLiveOverExUnverified = sameStrikePair && Boolean(candidate.isLiveOcLtp) && !existing.isLiveOcLtp && !existing.optOutcomeConfirmed;
        const exLiveOverCaUnverified = sameStrikePair && Boolean(existing.isLiveOcLtp) && !candidate.isLiveOcLtp && !candidate.optOutcomeConfirmed;
        const primary = caLiveOverExUnverified
            ? candidate
            : (exLiveOverCaUnverified
                ? existing
                : (caRank > exRank
                    ? candidate
                    : (exRank > caRank ? existing : (caTs >= exTs ? candidate : existing))));
        const secondary = primary === existing ? candidate : existing;
        const sameStrike = strikesMatch(primary.strike, secondary.strike);
        const sameEntryPlan = sameStrike && (
            !(primary.entry > 0) || !(secondary.entry > 0)
            || Math.abs(primary.entry - secondary.entry) <= 0.01
        );
        // Never mix entry, target1, target2, or sl across different strikes or different entry plans
        const entry = primary.entry > 0 ? primary.entry : (sameStrike ? secondary.entry : 0);
        const primaryFrozen = isLtpFrozen(primary);
        const secondaryFrozen = sameEntryPlan && isLtpFrozen(secondary);
        let liveLtp;
        let frozenLtp = 0;
        let ltpFrozen = false;
        let isLiveOcLtp = Boolean(primary.isLiveOcLtp);
        if (primaryFrozen) {
            frozenLtp = round2(parseNum(primary.frozenLtp || primary.liveLtp));
            liveLtp = frozenLtp;
            ltpFrozen = true;
        } else if (secondaryFrozen) {
            frozenLtp = round2(parseNum(secondary.frozenLtp || secondary.liveLtp));
            liveLtp = frozenLtp;
            ltpFrozen = true;
        } else if (sameStrike) {
            if (primary.isLiveOcLtp && primary.liveLtp > 0) {
                liveLtp = primary.liveLtp;
                isLiveOcLtp = true;
            } else if (secondary.isLiveOcLtp && secondary.liveLtp > 0) {
                liveLtp = secondary.liveLtp;
                isLiveOcLtp = true;
            } else {
                liveLtp = primary.liveLtp > 0 ? primary.liveLtp : (secondary.liveLtp > 0 ? secondary.liveLtp : entry);
            }
        } else {
            liveLtp = primary.liveLtp > 0 ? primary.liveLtp : entry;
        }
        const lotSize = primary.lotSize > 0 ? primary.lotSize : secondary.lotSize;
        const target1 = primary.target1 > 0 ? primary.target1 : (sameEntryPlan ? secondary.target1 : 0);
        const target2 = primary.target2 > 0 ? primary.target2 : (sameEntryPlan ? secondary.target2 : 0);
        const sl = primary.sl > 0 ? primary.sl : (sameEntryPlan ? secondary.sl : 0);
        const calc = computePnlAndChange(entry, liveLtp, lotSize);
        const optOutcomeConfirmed = Boolean(ltpFrozen || primary.optOutcomeConfirmed || (sameEntryPlan && secondary.optOutcomeConfirmed));
        const finalStatus = ltpFrozen ? 'TGT_2_HIT' : primary.status;
        return {
            ...secondary,
            ...primary,
            strike: primary.strike || (sameStrike ? secondary.strike : '--'),
            pinned: Boolean(existing.pinned || candidate.pinned),
            chancePct: Math.max(Number(existing.chancePct) || 0, Number(candidate.chancePct) || 0),
            target1,
            target2,
            sl,
            entry,
            liveLtp,
            frozenLtp,
            ltpFrozen,
            isLiveOcLtp,
            optOutcomeConfirmed,
            status: finalStatus,
            resultText: ltpFrozen ? 'TGT 2 HIT' : primary.resultText,
            lotSize,
            pnl: calc.pnl,
            changePct: calc.changePct,
            settledAtMs: sameEntryPlan
                ? (finalStatus === 'OPEN' || finalStatus === 'TGT_1_HIT' ? 0 : Math.max(Number(existing.settledAtMs) || 0, Number(candidate.settledAtMs) || 0))
                : (Number(primary.settledAtMs) || 0),
            newUntilMs: Math.max(Number(existing.newUntilMs) || 0, Number(candidate.newUntilMs) || 0),
            msgTag: primary.msgTag || secondary.msgTag,
            msgKey: primary.msgKey || secondary.msgKey,
            msgTimeMs: Math.max(Number(existing.msgTimeMs) || 0, Number(candidate.msgTimeMs) || 0) || undefined
        };
    }

    function dedupeMasterSignals(list) {
        if (!Array.isArray(list) || list.length === 0) return [];
        const byDedup = new Map();
        for (const item of list) {
            if (!item) continue;
            const key = buildDedupKey(item);
            if (!byDedup.has(key)) {
                byDedup.set(key, { ...item, dedupKey: key });
            } else {
                byDedup.set(key, mergeDuplicatePair(byDedup.get(key), { ...item, dedupKey: key }));
            }
        }
        // Second pass: collapse multiple currently-OPEN entries for the same Segment+Symbol+Side+Expiry across dates
        const activeByLock = new Map();
        const result = [];
        for (const item of byDedup.values()) {
            if (isContractOver(item)) {
                result.push(item);
                continue;
            }
            const lockKey = getActiveLockKey(item);
            if (!activeByLock.has(lockKey)) {
                activeByLock.set(lockKey, result.length);
                result.push(item);
            } else {
                const idx = activeByLock.get(lockKey);
                result[idx] = mergeDuplicatePair(result[idx], item);
            }
        }
        return result;
    }

    function sortMasterRows(rows) {
        return (Array.isArray(rows) ? [...rows] : []).sort((a, b) => {
            const pa = a && a.pinned ? 1 : 0;
            const pb = b && b.pinned ? 1 : 0;
            if (pa !== pb) return pb - pa;
            return (Number(b?.timestampMs) || 0) - (Number(a?.timestampMs) || 0);
        });
    }

    function isTombstoned(sig, tombstones, clearedBeforeMs) {
        if (!sig) return true;
        const clearTs = Number(clearedBeforeMs) || 0;
        if (clearTs > 0 && (Number(sig.timestampMs) || 0) <= clearTs) return true;
        if (tombstones && typeof tombstones === 'object') {
            if (tombstones[sig.id]) return true;
            if (sig.dedupKey && tombstones[sig.dedupKey]) return true;
        }
        return false;
    }

    function sanitizeRiskConfig(raw) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const maxLossRaw = parseNum(src.dailyMaxLoss);
        const profitLockRaw = parseNum(src.dailyProfitLock);
        const consecRaw = Math.round(parseNum(src.maxConsecutiveSL));
        return {
            dailyMaxLoss: maxLossRaw > 0 ? Math.round(maxLossRaw) : DEFAULT_RISK_CONFIG.dailyMaxLoss,
            dailyProfitLock: profitLockRaw >= 0 ? Math.round(profitLockRaw) : DEFAULT_RISK_CONFIG.dailyProfitLock,
            maxConsecutiveSL: consecRaw >= 1 ? consecRaw : DEFAULT_RISK_CONFIG.maxConsecutiveSL,
            overrideDateKey: String(src.overrideDateKey || ''),
            overrideResetAt: Number(src.overrideResetAt) || 0
        };
    }

    /**
     * Evaluate the Daily Risk Guard (Capital Protection Shield).
     * Sums realized + unrealized P/L (Lot Size * Points) across active/checked/settled
     * trades for the current IST trading date (after any manual override today).
     */
    function evaluateDailyRisk(signals, rawConfig, nowMs = Date.now()) {
        const cfg = sanitizeRiskConfig(rawConfig);
        const todayKey = getIstDateKey(nowMs);
        const resetAt = cfg.overrideDateKey === todayKey ? cfg.overrideResetAt : 0;

        const list = Array.isArray(signals) ? signals : [];
        let netPnl = 0;
        let realizedPnl = 0;
        let unrealizedPnl = 0;
        let activeCount = 0;
        let winsToday = 0;
        let lossesToday = 0;

        const settledForStreak = [];

        for (const s of list) {
            if (!s) continue;
            const dateKey = s.dateKey || getIstDateKey(s.timestampMs || nowMs);
            if (dateKey !== todayKey) continue;

            const status = normalizeStatus(s.status, s.resultText);
            const isActive = status === 'OPEN' || status === 'TGT_1_HIT';
            const isSettled = status === 'TGT_2_HIT' || status === 'SL_HIT';
            const eventTs = isSettled ? (Number(s.settledAtMs) || Number(s.timestampMs) || 0) : (Number(s.timestampMs) || 0);

            // After a manual Override & Reset today, only count trades created/settled after overrideResetAt
            if (resetAt > 0 && eventTs <= resetAt) continue;

            // Count checked/pinned trades, active trades, and today's settled trades
            const included = Boolean(s.pinned || isActive || isSettled);
            if (!included) continue;

            const pnl = Number.isFinite(Number(s.pnl))
                ? Math.round(Number(s.pnl))
                : computePnlAndChange(s.entry, s.liveLtp, s.lotSize).pnl;

            netPnl += pnl;
            if (isActive) {
                unrealizedPnl += pnl;
                activeCount += 1;
            } else if (isSettled) {
                realizedPnl += pnl;
                settledForStreak.push({ status, ts: eventTs });
                if (status === 'TGT_2_HIT') winsToday += 1;
                else if (status === 'SL_HIT') lossesToday += 1;
            }
            if (status === 'TGT_1_HIT') {
                winsToday += 1;
                settledForStreak.push({ status, ts: Number(s.timestampMs) || 0 });
            }
        }

        // Compute consecutive SLs from most recent settled events
        settledForStreak.sort((a, b) => a.ts - b.ts);
        let consecutiveSL = 0;
        for (let i = settledForStreak.length - 1; i >= 0; i--) {
            if (settledForStreak[i].status === 'SL_HIT') consecutiveSL += 1;
            else break;
        }

        const totalLoss = netPnl < 0 ? Math.abs(netPnl) : 0;
        const lossUsedPct = cfg.dailyMaxLoss > 0 ? Math.min(100, Math.round((totalLoss / cfg.dailyMaxLoss) * 100)) : 0;

        const maxLossTriggered = cfg.dailyMaxLoss > 0 && totalLoss >= cfg.dailyMaxLoss;
        const consecutiveSlTriggered = cfg.maxConsecutiveSL > 0 && consecutiveSL >= cfg.maxConsecutiveSL;
        const profitLockTriggered = cfg.dailyProfitLock > 0 && netPnl >= cfg.dailyProfitLock;

        let status = 'ARMED';
        let reason = '';
        let paused = false;

        if (maxLossTriggered) {
            status = 'MAX_LOSS_STOP';
            reason = 'DAILY MAX LOSS LIMIT REACHED — NEW SIGNALS AUTO-PAUSED FOR TODAY';
            paused = true;
        } else if (consecutiveSlTriggered) {
            status = 'CONSEC_SL_STOP';
            reason = `MAX CONSECUTIVE STOP-LOSSES (${consecutiveSL}/${cfg.maxConsecutiveSL}) REACHED — NEW SIGNALS AUTO-PAUSED FOR TODAY`;
            paused = true;
        } else if (profitLockTriggered) {
            status = 'PROFIT_LOCKED';
            reason = `DAILY PROFIT LOCK TARGET (₹${cfg.dailyProfitLock.toLocaleString('en-IN')}) REACHED — GREEN DAY LOCKED`;
            paused = true;
        }

        return {
            todayKey,
            config: cfg,
            netPnl: Math.round(netPnl),
            realizedPnl: Math.round(realizedPnl),
            unrealizedPnl: Math.round(unrealizedPnl),
            totalLoss: Math.round(totalLoss),
            lossUsedPct,
            activeCount,
            winsToday,
            lossesToday,
            consecutiveSL,
            maxLossTriggered,
            consecutiveSlTriggered,
            profitLockTriggered,
            paused,
            status,
            reason
        };
    }

    return {
        DEFAULT_RISK_CONFIG,
        MIN_TARGET_POINTS,
        getIstParts,
        getIstDateKey,
        expiryTagToIso,
        isoToExpiryTag,
        dayDiffIso,
        isHolidayShiftedExpiryMatch,
        doesExpiryMatch,
        isContractExpired,
        partitionExpiredSignals,
        filterExpiredSignals,
        isSegmentMarketOpen,
        formatMinAgoSuffix,
        formatDurationLabel,
        normalizeSymbol,
        formatNarration,
        classifySegment,
        getSegmentMinRule,
        passesSegmentGate,
        isCallPutRecord,
        computeTargetPoints,
        hasMinTargetPoints,
        normalizeOptionType,
        normalizeStatus,
        statusToResultText,
        isContractOver,
        isCorruptFrozenPrice,
        isCorruptOptionPlan,
        sanitizeOptionPlan,
        isLtpFrozen,
        isOtherEquitySignal,
        statusRank,
        getActiveLockKey,
        parseStrikeNumber,
        strikesMatch,
        extractExactStrikeLtp,
        computePnlAndChange,
        buildDedupKey,
        normalizeMasterSignal,
        reconcileMasterStatus,
        dedupeMasterSignals,
        sortMasterRows,
        isTombstoned,
        sanitizeRiskConfig,
        evaluateDailyRisk
    };
});
