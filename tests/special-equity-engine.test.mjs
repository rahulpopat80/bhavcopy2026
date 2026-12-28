import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../special-equity-engine.js', import.meta.url), 'utf8');
const sandbox = { window: {}, globalThis: {}, console, Date, Math, Array, Object, Map, Set, Number, String, Boolean, RegExp, parseInt, parseFloat, isNaN, isFinite };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.runInNewContext(src, sandbox, { filename: 'special-equity-engine.js' });
const Engine = sandbox.SpecialEquityEngine;

function istEpochSec(dayStr, hh, mm) {
    const [y, m, d] = dayStr.split('-').map(Number);
    return Math.floor((Date.UTC(y, m - 1, d, hh, mm, 0) - 5.5 * 3600 * 1000) / 1000);
}

function buildBreakoutSeries(direction) {
    // 25 bars starting at 09:15 IST on a Wednesday (2026-12-23)
    const bars = [];
    const baseDay = '2026-12-23';
    for (let i = 0; i < 25; i++) {
        const totalMin = 9 * 60 + 15 + i * 5;
        const hh = Math.floor(totalMin / 60);
        const mm = totalMin % 60;
        const time = istEpochSec(baseDay, hh, mm);

        if (i < 3) {
            // 15-min ORB: flat 1000..1010
            bars.push({ time, open: 1004, high: 1010, low: 1000, close: 1005, volume: 10000 });
        } else if (i < 24) {
            // Gentle trend inside/near range with normal volume
            const step = direction === 'CE' ? 0.6 : -0.6;
            const c = 1005 + (i - 2) * step;
            bars.push({
                time,
                open: c - step * 0.4,
                high: c + 2.5,
                low: c - 2.5,
                close: c,
                volume: 10000
            });
        } else {
            // Final breakout / breakdown candle with strong RVOL (>= 2.2x)
            if (direction === 'CE') {
                bars.push({ time, open: 1017, high: 1034, low: 1016, close: 1033, volume: 26000 });
            } else {
                bars.push({ time, open: 993, high: 994, low: 974, close: 975, volume: 26000 });
            }
        }
    }
    return bars;
}

test('target universe contains exact 12 high-liquidity NSE F&O stocks', () => {
    const syms = Array.from(Engine.TARGET_UNIVERSE, s => s.symbol);
    assert.deepEqual(syms, [
        'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'HCLTECH', 'INFY',
        'LT', 'TATAMOTORS', 'TRENT', 'AXISBANK', 'TCS', 'BAJFINANCE'
    ]);
});

test('5-indicator confluence engine fires BUY CALL (CE) and BUY PUT (PE) with Chance >= 85%', () => {
    const ceBars = buildBreakoutSeries('CE');
    const ceNowMs = ceBars[ceBars.length - 1].time * 1000; // 11:15 AM IST (active window)
    const ceRes = Engine.evaluateStockSetup(ceBars, { symbol: 'RELIANCE', nowMs: ceNowMs });
    assert.equal(ceRes.ready, true);
    assert.equal(ceRes.ceAligned, 5);
    assert.equal(ceRes.signal, 'CE');
    assert.ok(ceRes.chancePct >= 85 && ceRes.chancePct <= 95);
    assert.ok(ceRes.rvol >= 1.5);
    assert.equal(ceRes.superTrendDir, 1);
    assert.ok(ceRes.spotClose > ceRes.orbHigh);
    assert.ok(ceRes.spotClose > ceRes.vwap);
    assert.ok(ceRes.ema9 > ceRes.ema21);

    const peBars = buildBreakoutSeries('PE');
    const peNowMs = peBars[peBars.length - 1].time * 1000;
    const peRes = Engine.evaluateStockSetup(peBars, { symbol: 'INFY', nowMs: peNowMs });
    assert.equal(peRes.peAligned, 5);
    assert.equal(peRes.signal, 'PE');
    assert.ok(peRes.chancePct >= 85 && peRes.chancePct <= 95);
    assert.equal(peRes.superTrendDir, -1);
    assert.ok(peRes.spotClose < peRes.orbLow);
});

test('low volume (< 1.5x 20-SMA) blocks signal even when price indicators align', () => {
    const bars = buildBreakoutSeries('CE');
    bars[bars.length - 1].volume = 11000; // RVOL ~ 1.1x < 1.5x
    const res = Engine.evaluateStockSetup(bars, { symbol: 'TCS', nowMs: bars[bars.length - 1].time * 1000 });
    assert.equal(res.checks.ce.rvol, false);
    assert.equal(res.ceAligned, 4);
    assert.equal(res.signal, null);
    assert.ok(res.chancePct < 85);
});

test('ATM option premium levels use exact ATR(14) formulas (0.50x SL, 0.75x T1, 1.25x T2)', () => {
    const lv = Engine.computeOptionLevels(40.0, 10.0);
    assert.equal(lv.entry, 40);
    assert.equal(lv.sl, 35);       // 40 - 0.50 * 10
    assert.equal(lv.target1, 47.5); // 40 + 0.75 * 10
    assert.equal(lv.target2, 52.5); // 40 + 1.25 * 10
});

test('IST session window allows 09:30–11:30 & 13:45–15:00 and blocks lunch & after 15:05', () => {
    assert.equal(Engine.evaluateSessionWindow(istEpochSec('2026-12-23', 9, 25) * 1000).allowed, false);
    assert.equal(Engine.evaluateSessionWindow(istEpochSec('2026-12-23', 10, 15) * 1000).allowed, true);
    assert.equal(Engine.evaluateSessionWindow(istEpochSec('2026-12-23', 12, 30) * 1000).allowed, false);
    assert.equal(Engine.evaluateSessionWindow(istEpochSec('2026-12-23', 14, 15) * 1000).allowed, true);
    assert.equal(Engine.evaluateSessionWindow(istEpochSec('2026-12-23', 15, 10) * 1000).allowed, false);
});

test('duplicate lock blocks same stock+direction while OPEN and unlocks after settlement', () => {
    const existing = [
        { symbol: 'RELIANCE', optionType: 'CE', status: 'OPEN' },
        { symbol: 'SBIN', optionType: 'PE', status: 'TGT_1_HIT' }
    ];
    assert.equal(Engine.canTriggerSignal(existing, 'RELIANCE', 'CE'), false);
    assert.equal(Engine.canTriggerSignal(existing, 'RELIANCE', 'PE'), true);
    assert.equal(Engine.canTriggerSignal(existing, 'SBIN', 'PE'), true);
});

test('reconcileTradeMetrics & pinned-row top sorting work accurately', () => {
    const sig = { entry: 50, target1: 57.5, target2: 62.5, sl: 45, lotSize: 500, status: 'OPEN' };
    assert.equal(Engine.reconcileTradeMetrics(sig, 58).status, 'TGT_1_HIT');
    assert.equal(Engine.reconcileTradeMetrics(sig, 58).pnl, 4000);
    assert.equal(Engine.reconcileTradeMetrics(sig, 58).changePct, 16);
    assert.equal(Engine.reconcileTradeMetrics(sig, 63).status, 'TGT_2_HIT');
    assert.equal(Engine.reconcileTradeMetrics(sig, 44).status, 'SL_HIT');

    const sorted = Engine.sortSignalsPinnedFirst([
        { id: '1', pinned: false, timestampMs: 300 },
        { id: '2', pinned: true, timestampMs: 100 },
        { id: '3', pinned: false, timestampMs: 200 }
    ]);
    assert.equal(sorted[0].id, '2');
    assert.equal(sorted[1].id, '1');
});

test('strict entry gate: requires all 5/5 positive indicators AND chancePct > 75%', () => {
    const ceBars = buildBreakoutSeries('CE');
    const ceRes = Engine.evaluateStockSetup(ceBars, { symbol: 'RELIANCE', nowMs: ceBars[ceBars.length - 1].time * 1000 });
    assert.equal(ceRes.allFivePositive, true);
    assert.ok(ceRes.chancePct > 75);
    assert.equal(ceRes.signal, 'CE');

    // Partial setup (4/5) MUST stay <= 75% and emit no signal
    for (let aligned = 0; aligned < 5; aligned++) {
        assert.ok(Engine.computeChancePct(aligned, 3.0, 1050, 1000, 5) <= 75);
    }
    const lowVolBars = buildBreakoutSeries('CE');
    lowVolBars[lowVolBars.length - 1].volume = 11000;
    const partialRes = Engine.evaluateStockSetup(lowVolBars, { symbol: 'TCS', nowMs: lowVolBars[lowVolBars.length - 1].time * 1000 });
    assert.equal(partialRes.allFivePositive, false);
    assert.ok(partialRes.chancePct <= 75);
    assert.equal(partialRes.signal, null);
});

test('TATAMOTORS uses TMPV.NS and RVOL falls back past zero-volume auction tick', () => {
    const tata = Engine.TARGET_UNIVERSE.find(s => s.symbol === 'TATAMOTORS');
    assert.equal(tata.yahoo, 'TMPV.NS');

    const bars = buildBreakoutSeries('CE');
    const last = bars[bars.length - 1];
    bars.push({ time: last.time + 300, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 });
    const res = Engine.evaluateStockSetup(bars, { symbol: 'TATAMOTORS', nowMs: last.time * 1000 });
    assert.ok(res.rvol >= 1.5);
});

