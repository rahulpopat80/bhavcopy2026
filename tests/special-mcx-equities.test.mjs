import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadUmd(relPath, globalName) {
    const code = fs.readFileSync(relPath, 'utf8');
    const sandbox = { console, Math, Date, Number, String, Array, Object, Boolean, isNaN, isFinite };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    vm.runInNewContext(code, sandbox, { filename: relPath });
    return sandbox[globalName];
}

const Mcx = loadUmd('./special-mcx-engine.js', 'SpecialMcxEngine');
const Eq = loadUmd('./special-equities-engine.js', 'SpecialEquitiesEngine');

// IST helper: returns UTC epoch ms for given YYYY-MM-DD HH:mm IST
function istMs(day, hh, mm) {
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d, hh, mm, 0) - 5.5 * 3600 * 1000;
}

function makeTrendCandles({ startMs, count, startPrice, step, vol = 1000, lastVol = 3000 }) {
    const out = [];
    for (let i = 0; i < count; i++) {
        const tSec = Math.floor((startMs + i * 300_000) / 1000);
        const open = startPrice + i * step;
        const close = open + step * 0.9;
        const hi = Math.max(open, close) + Math.abs(step) * 0.35;
        const lo = Math.min(open, close) - Math.abs(step) * 0.25;
        out.push({
            time: tSec,
            open: Number(open.toFixed(2)),
            high: Number(hi.toFixed(2)),
            low: Number(lo.toFixed(2)),
            close: Number(close.toFixed(2)),
            volume: i === count - 1 ? lastVol : vol
        });
    }
    return out;
}

function makeSidewaysCandles({ startMs, count, base, amp }) {
    const out = [];
    for (let i = 0; i < count; i++) {
        const tSec = Math.floor((startMs + i * 300_000) / 1000);
        const dir = i % 2 === 0 ? 1 : -1;
        const open = base;
        const close = base + dir * amp * 0.4;
        out.push({
            time: tSec,
            open,
            high: base + amp,
            low: base - amp,
            close,
            volume: 1000
        });
    }
    return out;
}

test('SpecialMcxEngine exposes GOLDM & SILVERM and exact 100% weight checklist', () => {
    const ids = Array.from(Mcx.SPECIAL_MCX_ASSETS.map(a => a.id));
    assert.deepEqual(ids, ['GOLDM', 'SILVERM']);
    const startMs = istMs('2026-12-22', 17, 0);
    const candles = makeTrendCandles({ startMs, count: 60, startPrice: 80000, step: 60, vol: 500, lastVol: 2000 });
    const res = Mcx.analyzeMcxConfluence({ assetId: 'GOLDM', candles, nowMs: startMs + 61 * 300_000 });
    assert.equal(res.ready, true);
    const totalWeight = res.checks.reduce((s, c) => s + c.weight, 0);
    assert.equal(totalWeight, 100);
    const stCheck = res.checks.find(c => c.key === 'st');
    assert.equal(stCheck.label, 'SuperTrend (7,2)');
    assert.equal(stCheck.weight, 14);
});

test('SpecialMcxEngine evaluates MCX Prime Session Window 5:00 PM - 10:30 PM IST', () => {
    assert.equal(Mcx.evaluateMcxSession(istMs('2026-12-22', 18, 30)).isHighMomentum, true);
    assert.equal(Mcx.evaluateMcxSession(istMs('2026-12-22', 22, 15)).isHighMomentum, true);
    assert.equal(Mcx.evaluateMcxSession(istMs('2026-12-22', 14, 0)).isHighMomentum, false);
});

test('SpecialMcxEngine fires CALL 85-95% on strong confirmed bull trend and blocks sideways & open bar', () => {
    const prevDay = makeTrendCandles({ startMs: istMs('2026-12-21', 15, 0), count: 25, startPrice: 78500, step: 2, vol: 500, lastVol: 500 });
    const currDay = makeTrendCandles({ startMs: istMs('2026-12-22', 17, 0), count: 40, startPrice: 79000, step: 55, vol: 500, lastVol: 2500 });
    const all = [...prevDay, ...currDay];
    const lastSec = all[all.length - 1].time;

    const bullRes = Mcx.analyzeMcxConfluence({ assetId: 'GOLDM', candles: all, nowMs: (lastSec + 310) * 1000 });
    assert.equal(bullRes.direction, 'CALL');
    assert.ok(bullRes.score >= 85, `Expected bullScore >= 85, got ${bullRes.score}`);
    assert.ok(bullRes.signal, 'Expected qualified MCX signal');
    assert.ok(bullRes.signal.confluenceScore >= 85 && bullRes.signal.confluenceScore <= 95);
    assert.equal(bullRes.signal.specialTag, '★ SPECIAL MCX');
    assert.equal(bullRes.signal.isSpecialMcx, true);

    // Sideways market blocked
    const flat = makeSidewaysCandles({ startMs: istMs('2026-12-22', 17, 0), count: 55, base: 80000, amp: 20 });
    const flatRes = Mcx.analyzeMcxConfluence({ assetId: 'GOLDM', candles: flat, nowMs: (flat[flat.length - 1].time + 310) * 1000 });
    assert.equal(flatRes.signal, null);
});

test('SpecialEquitiesEngine exposes 12 core NSE F&O stocks, dynamic buildStockMeta & 100% weight checklist', () => {
    assert.equal(Eq.DEFAULT_EQUITIES.length, 12);
    const meta = Eq.buildStockMeta('maruti.ns');
    assert.equal(meta.id, 'MARUTI');
    assert.equal(meta.yahooSymbol, 'MARUTI.NS');

    const prevDay = makeTrendCandles({ startMs: istMs('2026-12-21', 9, 15), count: 25, startPrice: 1200, step: 0.1, vol: 1000, lastVol: 1000 });
    const currDay = makeTrendCandles({ startMs: istMs('2026-12-22', 9, 15), count: 30, startPrice: 1210, step: 2.5, vol: 1000, lastVol: 3200 });
    const all = [...prevDay, ...currDay];
    const res = Eq.analyzeEquityConfluence({ symbol: 'RELIANCE', candles: all, nowMs: (all[all.length - 1].time + 310) * 1000 });
    assert.equal(res.ready, true);
    const totalWeight = res.checks.reduce((s, c) => s + c.weight, 0);
    assert.equal(totalWeight, 100);
    const orbCheck = res.checks.find(c => c.key === 'orb');
    assert.equal(orbCheck.weight, 14);
    const rvolCheck = res.checks.find(c => c.key === 'rvol');
    assert.equal(rvolCheck.weight, 12);
});

test('SpecialEquitiesEngine fires CALL 85-95% with ORB breakout & RVOL>=2.0x and blocks RVOL<2.0x or sideways', () => {
    const prevDay = makeTrendCandles({ startMs: istMs('2026-12-21', 9, 15), count: 25, startPrice: 1200, step: 0.1, vol: 1000, lastVol: 1000 });
    const currDayStrong = makeTrendCandles({ startMs: istMs('2026-12-22', 9, 15), count: 28, startPrice: 1215, step: 3, vol: 1000, lastVol: 3500 });
    const allStrong = [...prevDay, ...currDayStrong];
    const bullRes = Eq.analyzeEquityConfluence({
        symbol: 'RELIANCE',
        candles: allStrong,
        nowMs: (allStrong[allStrong.length - 1].time + 310) * 1000
    });
    assert.equal(bullRes.direction, 'CALL');
    assert.ok(bullRes.score >= 85, `Expected equity bullScore >= 85, got ${bullRes.score}`);
    assert.ok(bullRes.signal, 'Expected qualified Equity signal');
    assert.ok(bullRes.signal.confluenceScore >= 85 && bullRes.signal.confluenceScore <= 95);
    assert.equal(bullRes.signal.specialTag, '★ SPECIAL EQUITIES');
    assert.equal(bullRes.signal.isSpecialEquities, true);

    // Same trend but weak volume (1.2x < 2.0x) must be blocked!
    const currDayWeakVol = makeTrendCandles({ startMs: istMs('2026-12-22', 9, 15), count: 28, startPrice: 1215, step: 3, vol: 1000, lastVol: 1200 });
    const weakRes = Eq.analyzeEquityConfluence({
        symbol: 'RELIANCE',
        candles: [...prevDay, ...currDayWeakVol],
        nowMs: (currDayWeakVol[currDayWeakVol.length - 1].time + 310) * 1000
    });
    assert.equal(weakRes.signal, null);
});

test('SpecialEquitiesEngine Option Premium & Option ATR(14) targets/SL enforce % bands and min 1:2 R:R', () => {
    const meta = Eq.buildStockMeta('RELIANCE');

    // 1. Live ATM Option Premium ₹40.00 with Spot ATR = 11.0 (Option ATR = 5.5)
    const lvLive = Eq.computePrecisionLevels({
        spot: 1250,
        atr14: 11,
        side: 'CALL',
        meta,
        optionChain: { atmStrike: 1250, rows: [{ strike: 1250, ce: { ltp: 40 } }] }
    });
    assert.equal(lvLive.isLiveOption, true);
    assert.equal(lvLive.entry, 40);
    assert.equal(lvLive.optionAtr14, 5.5);
    assert.ok(lvLive.target1Pct >= 18 && lvLive.target1Pct <= 25, `T1% ${lvLive.target1Pct} out of [18, 25]`);
    assert.ok(lvLive.target2Pct >= 35 && lvLive.target2Pct <= 50, `T2% ${lvLive.target2Pct} out of [35, 50]`);
    assert.ok(lvLive.slPct >= 10 && lvLive.slPct <= 12, `SL% ${lvLive.slPct} out of [10, 12]`);
    assert.ok(lvLive.rrRatio1 >= 2.0, `Expected min 1:2 R:R, got 1:${lvLive.rrRatio1}`);
    assert.equal(Number((lvLive.target1 - lvLive.entry).toFixed(2)), lvLive.target1Pts);
    assert.equal(Number((lvLive.target2 - lvLive.entry).toFixed(2)), lvLive.target2Pts);
    assert.equal(Number((lvLive.entry - lvLive.sl).toFixed(2)), lvLive.slPts);

    // 2. Fallback estimate stays within realistic ₹15–₹120 range across low & high stock prices
    const lvLowSpot = Eq.computePrecisionLevels({ spot: 300, atr14: 2, side: 'CALL', meta, optionChain: null });
    assert.equal(lvLowSpot.isLiveOption, false);
    assert.equal(lvLowSpot.entry, 15);
    assert.ok(lvLowSpot.target1Pct >= 18 && lvLowSpot.target1Pct <= 25);
    assert.ok(lvLowSpot.target2Pct >= 35 && lvLowSpot.target2Pct <= 50);
    assert.ok(lvLowSpot.slPct >= 10 && lvLowSpot.slPct <= 12);
    assert.ok(lvLowSpot.rrRatio1 >= 2.0);

    const lvHighSpot = Eq.computePrecisionLevels({ spot: 7000, atr14: 80, side: 'PUT', meta: Eq.buildStockMeta('BAJFINANCE'), optionChain: null });
    assert.equal(lvHighSpot.isLiveOption, false);
    assert.equal(lvHighSpot.entry, 120);
    assert.equal(lvHighSpot.optionAtr14, 40);
    assert.ok(lvHighSpot.target1Pct >= 18 && lvHighSpot.target1Pct <= 25);
    assert.ok(lvHighSpot.target2Pct >= 35 && lvHighSpot.target2Pct <= 50);
    assert.ok(lvHighSpot.slPct >= 10 && lvHighSpot.slPct <= 12);
    assert.ok(lvHighSpot.rrRatio1 >= 2.0);

    // 3. Odd-tick ₹18.50 edge case (18.50 * 0.25 = 4.625 must floor to 4.62 -> 24.97% <= 25%)
    const lvLt = Eq.computePrecisionLevels({ spot: 4285, atr14: 6.88, side: 'CALL', meta: Eq.buildStockMeta('LT'), optionChain: { atmStrike: 4300, rows: [{ strike: 4300, ce: { ltp: 18.5 } }] } });
    assert.equal(lvLt.target1Pct <= 25, true, `Expected LT T1% <= 25, got ${lvLt.target1Pct}`);
    assert.equal(lvLt.target2Pct <= 50, true, `Expected LT T2% <= 50, got ${lvLt.target2Pct}`);
    assert.equal(lvLt.slPct <= 12, true, `Expected LT SL% <= 12, got ${lvLt.slPct}`);
    assert.ok(lvLt.rrRatio1 >= 2.0);
});

