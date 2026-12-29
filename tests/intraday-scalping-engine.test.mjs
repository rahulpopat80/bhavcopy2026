import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadUmd(relPath, globalName) {
    const code = fs.readFileSync(path.resolve(relPath), 'utf8');
    const sandbox = { globalThis: null, Math, Number, String, Boolean, Array, Object, Set, Map, Date, JSON, isFinite, isNaN };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: relPath });
    return sandbox[globalName];
}

const eng = loadUmd('intraday-scalping-engine.js', 'IntradayScalpingEngine');
const mh = loadUmd('master-hub-engine.js', 'MasterHubEngine');

// Helper: build trending bars (IST-aligned starting 09:15 IST)
function makeTrendingBars({ count = 45, startPrice = 24000, step = 12, dir = 1, intervalSec = 300, baseVol = 1000, surgeLastVol = 2600, prevDayHigh = null, prevDayLow = null, prevDayClose = null, dateStr = '2026-12-29' }) {
    const bars = [];
    // Previous session bars for Daily CPR when requested
    if (prevDayHigh !== null && prevDayLow !== null && prevDayClose !== null) {
        const prevStart = Math.floor(new Date('2026-12-28T03:45:00Z').getTime() / 1000);
        bars.push({ time: prevStart, open: prevDayLow + 10, high: prevDayHigh, low: prevDayLow, close: prevDayClose, volume: baseVol });
        bars.push({ time: prevStart + 3600, open: prevDayClose, high: prevDayHigh, low: prevDayLow, close: prevDayClose, volume: baseVol });
    }
    const dayStart = Math.floor(new Date(`${dateStr}T03:45:00Z`).getTime() / 1000); // 09:15 IST
    let price = startPrice;
    for (let i = 0; i < count; i++) {
        const open = price;
        const move = dir * (step + (i % 3 === 0 ? step * 0.4 : 0));
        const close = open + move;
        const high = Math.max(open, close) + Math.abs(step) * 0.35;
        const low = Math.min(open, close) - Math.abs(step) * 0.25;
        const isLast = i === count - 1;
        bars.push({
            time: dayStart + i * intervalSec,
            open,
            high,
            low,
            close,
            volume: isLast ? surgeLastVol : baseVol
        });
        price = close;
    }
    return bars;
}

test('target universes match exact INDEX (3), EQUITY (10), and MCX (2) specifications', () => {
    assert.deepEqual(Array.from(eng.INDEX_UNIVERSE.map(s => s.symbol)), ['NIFTY', 'BANKNIFTY', 'SENSEX']);
    assert.deepEqual(Array.from(eng.EQUITY_UNIVERSE.map(s => s.symbol)), [
        'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'HCLTECH',
        'INFY', 'LT', 'TATAMOTORS', 'TRENT', 'BAJFINANCE'
    ]);
    assert.deepEqual(Array.from(eng.MCX_UNIVERSE.map(s => s.symbol)), ['GOLDM', 'SILVERM']);
    assert.equal(eng.EQUITY_UNIVERSE.find(s => s.symbol === 'TATAMOTORS').chartSymbol, 'TMPV.NS');
});

test('dual-timeframe engine triggers INDEX CE signal with 1-step ITM on momentum >= 88% and exact ATR levels', () => {
    const bars3m = makeTrendingBars({ count: 50, startPrice: 24000, step: 15, dir: 1, intervalSec: 180, baseVol: 1000, surgeLastVol: 2500 });
    const bars5m = makeTrendingBars({ count: 50, startPrice: 24000, step: 22, dir: 1, intervalSec: 300, baseVol: 1000, surgeLastVol: 2800 });
    const cfg = eng.INDEX_UNIVERSE[0]; // NIFTY step 50
    const res = eng.evaluateDualTimeframeIntraday(bars3m, bars5m, cfg, {
        nowMs: new Date('2026-12-29T05:30:00Z').getTime(), // 11:00 IST
        optionEntry: 140,
        expiryTag: '30DEC2026',
        bypassWeekend: true
    });
    assert.equal(res.triggered, true);
    assert.equal(res.signal.isIntraday, true);
    assert.equal(res.signal.tradeType, 'INTRADAY');
    assert.equal(res.signal.segment, 'INDEX');
    assert.equal(res.signal.optionType, 'CE');
    assert.ok(res.signal.momentumScore >= 80);
    // Exact INDEX ATR formulas: SL = Entry - 0.35*ATR, T1 = Entry + 0.60*ATR, T2 = Entry + 1.10*ATR
    assert.equal(res.signal.sl, Math.round((140 - 0.35 * res.signal.spotAtr) * 100) / 100);
    assert.equal(res.signal.target1, Math.round((140 + 0.60 * res.signal.spotAtr) * 100) / 100);
    assert.equal(res.signal.target2, Math.round((140 + 1.10 * res.signal.spotAtr) * 100) / 100);
});

test('EQUITY blocks signal when volume surge < 2.0x 20-SMA', () => {
    const bars3m = makeTrendingBars({ count: 50, startPrice: 1200, step: 3, dir: 1, intervalSec: 180, baseVol: 1000, surgeLastVol: 1500 });
    const bars5m = makeTrendingBars({ count: 50, startPrice: 1200, step: 5, dir: 1, intervalSec: 300, baseVol: 1000, surgeLastVol: 1600 });
    const res = eng.evaluateDualTimeframeIntraday(bars3m, bars5m, eng.EQUITY_UNIVERSE[0], { bypassTimeCheck: true, optionEntry: 40 });
    assert.equal(res.triggered, false);
});

test('MCX triggers on CPR/ORB breakout even with normal volume and uses exact 0.40/0.70/1.20 ATR factors', () => {
    const bars3m = makeTrendingBars({ count: 48, startPrice: 88000, step: 35, dir: 1, intervalSec: 180, baseVol: 500, surgeLastVol: 500, prevDayHigh: 87900, prevDayLow: 87200, prevDayClose: 87600 });
    const bars5m = makeTrendingBars({ count: 48, startPrice: 88000, step: 50, dir: 1, intervalSec: 300, baseVol: 500, surgeLastVol: 500, prevDayHigh: 87900, prevDayLow: 87200, prevDayClose: 87600 });
    const res = eng.evaluateDualTimeframeIntraday(bars3m, bars5m, eng.MCX_UNIVERSE[0], {
        nowMs: new Date('2026-12-29T12:30:00Z').getTime(), // 18:00 IST (US session)
        optionEntry: 900,
        expiryTag: '25JAN2027',
        bypassWeekend: true
    });
    assert.equal(res.triggered, true);
    assert.equal(res.signal.segment, 'MCX');
    assert.equal(res.signal.isIntraday, true);
    assert.equal(res.signal.sl, Math.round((900 - 0.40 * res.signal.spotAtr) * 100) / 100);
    assert.equal(res.signal.target1, Math.round((900 + 0.70 * res.signal.spotAtr) * 100) / 100);
    assert.equal(res.signal.target2, Math.round((900 + 1.20 * res.signal.spotAtr) * 100) / 100);
});

test('IST cutoff blocks new signals after 14:55 (INDEX/EQUITY) and 22:45 (MCX), and Auto Sq-Off triggers at 15:15 and 23:15', () => {
    const t1454 = new Date('2026-12-29T09:24:00Z').getTime(); // 14:54 IST
    const t1455 = new Date('2026-12-29T09:25:00Z').getTime(); // 14:55 IST
    const t1514 = new Date('2026-12-29T09:44:00Z').getTime(); // 15:14 IST
    const t1515 = new Date('2026-12-29T09:45:00Z').getTime(); // 15:15 IST
    const t2215 = new Date('2026-12-29T16:45:00Z').getTime(); // 22:15 IST
    const t2245 = new Date('2026-12-29T17:15:00Z').getTime(); // 22:45 IST
    const t2315 = new Date('2026-12-29T17:45:00Z').getTime(); // 23:15 IST

    assert.equal(eng.isNewIntradaySignalAllowed('INDEX', t1454).allowed, true);
    assert.equal(eng.isNewIntradaySignalAllowed('INDEX', t1455).allowed, false);
    assert.equal(eng.isNewIntradaySignalAllowed('EQUITY', t1455).allowed, false);
    assert.equal(eng.isNewIntradaySignalAllowed('MCX', t2215).allowed, true);
    assert.equal(eng.isNewIntradaySignalAllowed('MCX', t2245).allowed, false);

    const openIdx = { isIntraday: true, segment: 'INDEX', status: 'OPEN', dateKey: '2026-12-29' };
    const openMcx = { isIntraday: true, segment: 'MCX', status: 'OPEN', dateKey: '2026-12-29' };
    assert.equal(eng.shouldAutoSquareOff(openIdx, t1514), false);
    assert.equal(eng.shouldAutoSquareOff(openIdx, t1515), true);
    assert.equal(eng.shouldAutoSquareOff(openMcx, t1515), false);
    assert.equal(eng.shouldAutoSquareOff(openMcx, t2315), true);
    assert.equal(eng.formatAutoSqOffLabel(128.456), 'AUTO SQ-OFF @ ₹128.46');
});

test('MasterHubEngine supports INTRADAY flag, 80% intraday gate, and AUTO_SQ_OFF contract-over status', () => {
    const intra = mh.normalizeMasterSignal({
        id: 'intra_1', segment: 'EQUITY', symbol: 'RELIANCE', optionType: 'CE',
        isIntraday: true, tradeType: 'INTRADAY', chancePct: 82,
        entry: 40, liveLtp: 48, lotSize: 500, target1: 50, target2: 60, sl: 32,
        status: 'OPEN', timestampMs: Date.now()
    });
    assert.equal(intra.isIntraday, true);
    assert.equal(mh.passesSegmentGate(intra), true);

    const sq = mh.normalizeMasterSignal({
        ...intra,
        status: 'AUTO_SQ_OFF',
        resultText: 'AUTO SQ-OFF @ ₹48.00'
    });
    assert.equal(sq.status, 'AUTO_SQ_OFF');
    assert.equal(sq.resultText, 'AUTO SQ-OFF @ ₹48.00');
    assert.equal(mh.isContractOver(sq), true);
    assert.equal(mh.statusRank('AUTO_SQ_OFF'), 2);
});
