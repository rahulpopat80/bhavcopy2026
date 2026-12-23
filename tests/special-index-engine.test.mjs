import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../special-index-engine.js', import.meta.url), 'utf8');
const sandbox = { window: {}, globalThis: {}, console, Date, Math, Array, Object, Map, Set, Number, String, Boolean, RegExp, parseInt, parseFloat, isNaN, isFinite };
vm.runInNewContext(src, sandbox, { filename: 'special-index-engine.js' });
const Engine = sandbox.window.SpecialIndexEngine;

// IST prime-window timestamp: 2026-12-23 10:15 AM IST (Wednesday) -> UTC 04:45
const PRIME_IST_MS = Date.UTC(2026, 11, 23, 4, 45, 0);
const PREV_DAY_BASE_SEC = Math.floor(Date.UTC(2026, 11, 22, 4, 0, 0) / 1000);
const CURR_DAY_BASE_SEC = Math.floor(Date.UTC(2026, 11, 23, 3, 45, 0) / 1000);

function buildTrendingCandles(direction) {
    const candles = [];
    // Previous IST day: flat consolidation around 25000
    for (let i = 0; i < 30; i++) {
        const base = 25000 + Math.sin(i * 0.5) * 20;
        candles.push({
            time: PREV_DAY_BASE_SEC + i * 300,
            open: base - 5,
            high: base + 12,
            low: base - 12,
            close: base + 4,
            volume: 1000
        });
    }
    // Current IST day: strong breakout trend with institutional volume spike on final bar
    for (let i = 0; i < 35; i++) {
        const step = direction === 'BULL' ? 18 : -18;
        const base = 25020 + step * i;
        const isLast = i === 34;
        const vol = isLast ? 2800 : 1000;
        const spread = isLast ? 48 : 22;
        candles.push({
            time: CURR_DAY_BASE_SEC + i * 300,
            open: base,
            high: direction === 'BULL' ? base + spread : base + 6,
            low: direction === 'BULL' ? base - 6 : base - spread,
            close: direction === 'BULL' ? base + spread - 3 : base - spread + 3,
            volume: vol
        });
    }
    return candles;
}

function buildSidewaysCandles() {
    const candles = [];
    for (let i = 0; i < 65; i++) {
        const base = 25000 + (i % 2 === 0 ? 12 : -12);
        candles.push({
            time: CURR_DAY_BASE_SEC + i * 300,
            open: base - 4,
            high: base + 8,
            low: base - 8,
            close: base + (i % 2 === 0 ? -3 : 3),
            volume: 1000
        });
    }
    return candles;
}

test('Strong bullish 5m trend produces CALL (CE) signal with >= 90% confluence, ADX > 25, RSI > 60, and precision 50-80/120-200 targets with min 1:2 R:R', () => {
    const candles = buildTrendingCandles('BULL');
    const lastSpot = candles[candles.length - 1].close;
    const res = Engine.analyzeIndexConfluence({
        indexId: 'NIFTY',
        candles,
        nowMs: PRIME_IST_MS,
        optionChain: {
            spotPrice: lastSpot,
            atmStrike: 25650,
            expiry: '2026-12-24',
            rows: [{ strike: 25650, ce: { ltp: 175.5 }, pe: { ltp: 162.0 } }]
        }
    });

    assert.equal(res.ready, true);
    assert.equal(res.direction, 'CALL');
    assert.ok(res.score >= 90, `Expected bull score >= 90, got ${res.score}`);
    assert.ok(res.indicators.adx > 25, `Expected ADX > 25, got ${res.indicators.adx}`);
    assert.ok(res.indicators.rsi > 60, `Expected RSI > 60, got ${res.indicators.rsi}`);
    assert.ok(res.signal, 'Expected CALL signal to fire');
    assert.equal(res.signal.side, 'CALL');
    assert.equal(res.signal.optionType, 'CE');
    assert.equal(res.signal.isSpecialIndex, true);
    assert.equal(res.signal.specialTag, '★ SPECIAL INDEX');
    assert.equal(res.signal.strike, '25650');
    assert.equal(res.signal.entry, 175.5);
    assert.ok(res.signal.target1Pts >= 50 && res.signal.target1Pts <= 80);
    assert.ok(res.signal.target2Pts >= 120 && res.signal.target2Pts <= 200);
    assert.ok(res.signal.rrRatio1 >= 2, `Expected R:R >= 2, got ${res.signal.rrRatio1}`);
});

test('Strong bearish 5m trend produces PUT (PE) signal with >= 90% confluence, ADX > 25, RSI < 40', () => {
    const candles = buildTrendingCandles('BEAR');
    const lastSpot = candles[candles.length - 1].close;
    const res = Engine.analyzeIndexConfluence({
        indexId: 'BANKNIFTY',
        candles,
        nowMs: PRIME_IST_MS,
        optionChain: {
            spotPrice: lastSpot,
            atmStrike: Math.round(lastSpot / 100) * 100,
            expiry: '2026-12-23'
        }
    });

    assert.equal(res.ready, true);
    assert.equal(res.direction, 'PUT');
    assert.ok(res.score >= 90, `Expected bear score >= 90, got ${res.score}`);
    assert.ok(res.indicators.adx > 25);
    assert.ok(res.indicators.rsi < 40);
    assert.ok(res.signal, 'Expected PUT signal to fire');
    assert.equal(res.signal.side, 'PUT');
    assert.equal(res.signal.optionType, 'PE');
    assert.equal(res.signal.expiryWarning, true);
    assert.ok(res.session.thetaWarning.length > 0);
});

test('Sideways/choppy market is strictly filtered out (< 90%, signal === null)', () => {
    const res = Engine.analyzeIndexConfluence({
        indexId: 'SENSEX',
        candles: buildSidewaysCandles(),
        nowMs: PRIME_IST_MS
    });
    assert.equal(res.ready, true);
    assert.ok(res.score < 90, `Expected sideways score < 90, got ${res.score}`);
    assert.equal(res.signal, null);
});

test('IST session window highlights 9:25-11:30 AM and 1:30-3:00 PM as prime high-momentum windows', () => {
    const morning = Engine.evaluateIstSession(Date.UTC(2026, 11, 23, 4, 30, 0), '2026-12-30'); // 10:00 AM IST
    const midday = Engine.evaluateIstSession(Date.UTC(2026, 11, 23, 7, 0, 0), '2026-12-30');  // 12:30 PM IST
    const afternoon = Engine.evaluateIstSession(Date.UTC(2026, 11, 23, 8, 30, 0), '2026-12-30'); // 14:00 PM IST
    const expiry = Engine.evaluateIstSession(Date.UTC(2026, 11, 23, 4, 30, 0), '2026-12-23'); // Expiry today

    assert.equal(morning.isHighMomentum, true);
    assert.equal(midday.isHighMomentum, false);
    assert.equal(afternoon.isHighMomentum, true);
    assert.equal(expiry.isExpiryDay, true);
});

test('Confirmed 5m candle-close filter drops actively forming live candle to avoid mid-candle tick spam', () => {
    const candles = buildTrendingCandles('BULL');
    const lastBar = candles[candles.length - 1];
    // Simulate clock 90 seconds into the forming trailing 5m candle
    const midCandleMs = (lastBar.time + 90) * 1000;
    const closedOnly = Engine.selectConfirmedClosedCandles(candles, midCandleMs, 300);
    assert.equal(closedOnly.length, candles.length - 1);
    assert.equal(closedOnly[closedOnly.length - 1].time, candles[candles.length - 2].time);

    // After the 5m candle closes, it is included as a confirmed closed bar
    const afterCloseMs = (lastBar.time + 305) * 1000;
    const afterClose = Engine.selectConfirmedClosedCandles(candles, afterCloseMs, 300);
    assert.equal(afterClose.length, candles.length);
});

