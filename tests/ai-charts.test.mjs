import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { resolveActiveOptionExpiry } from '../api/option-chain.js';

const VALID_TIERS = new Set([
    'Strong Buy',
    'Mid Buy',
    'Low Buy',
    'Strong Sell',
    'Mid Sell',
    'Low Sell'
]);

function loadAiEngine() {
    const code = fs.readFileSync(path.resolve('ai-charts-engine.js'), 'utf8');
    const storage = new Map();
    const sandbox = {
        window: {},
        globalThis: {},
        Math,
        Number,
        Date,
        Map,
        Set,
        Array,
        Object,
        JSON,
        localStorage: {
            get length() { return storage.size; },
            key: (i) => Array.from(storage.keys())[i] ?? null,
            getItem: (k) => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => { storage.set(k, String(v)); },
            removeItem: (k) => { storage.delete(k); }
        }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return { engine: sandbox.RfAiChartsEngine, storage };
}

function makeSidewaysCandles(count = 120, base = 24000) {
    const candles = [];
    let t = 1710000000;
    for (let i = 0; i < count; i++) {
        const wave = Math.sin(i * 0.4) * 3;
        const open = base + wave;
        const close = base + wave + (i % 2 === 0 ? 1.5 : -1.5);
        const high = Math.max(open, close) + 2;
        const low = Math.min(open, close) - 2;
        candles.push({ time: t + i * 300, open, high, low, close, volume: 1000 });
    }
    return candles;
}

function makeTrendingConfluenceCandles(count = 150, base = 24000, scale = 1) {
    const candles = [];
    let t = 1710000000;
    let price = base;
    for (let i = 0; i < count; i++) {
        let delta = 0;
        let vol = 1200;
        if (i < 35) {
            delta = (-18 + Math.sin(i) * 4) * scale;
            vol = 1600;
        } else if (i < 95) {
            delta = (30 + Math.cos(i * 0.25) * 6) * scale;
            vol = 3000;
        } else {
            delta = (-32 + Math.sin(i * 0.25) * 6) * scale;
            vol = 3200;
        }
        const open = price;
        const close = price + delta;
        const high = Math.max(open, close) + 12 * scale;
        const low = Math.min(open, close) - 12 * scale;
        candles.push({ time: t + i * 300, open, high, low, close, volume: vol });
        price = close;
    }
    return candles;
}

test('rejects low-volatility sideways market with < 50 pt profit potential on NIFTY 50', () => {
    const { engine } = loadAiEngine();
    const sideways = makeSidewaysCandles(120, 24000);
    const res = engine.generateAiChartSignals(sideways, {
        symbol: '^NSEI',
        interval: '5m',
        minProfitPts: 50,
        maxProfitPts: 100,
        decimals: 2
    });
    assert.equal(res.signals.length, 0, 'Sideways candles should emit zero 50-100 pt AI signals');
    assert.equal(res.markers.length, 0, 'Chart markers must remain empty for clean candle view');
});

test('emits unified AI Expert signals with valid Strong/Mid/Avg tiers and dual Tgt 1/2 (50-100 pts) + SL 1/2 on NIFTY 50', () => {
    const { engine } = loadAiEngine();
    const trending = makeTrendingConfluenceCandles(150, 24000);
    const res = engine.generateAiChartSignals(trending, {
        symbol: '^NSEI',
        interval: '5m',
        minProfitPts: 50,
        maxProfitPts: 100,
        decimals: 2
    });
    assert.ok(res.signals.length > 0, 'Trending multi-indicator confluence candles should produce signals');
    assert.equal(res.markers.length, 0, 'AI Charts must not plot noisy arrow markers on candles');
    assert.ok(res.compositeBias && typeof res.compositeBias.strengthTier === 'string');

    for (const sig of res.signals) {
        assert.ok(VALID_TIERS.has(sig.strengthTier), `Unexpected strengthTier: ${sig.strengthTier}`);
        assert.ok(sig.profitPts >= 50 && sig.profitPts <= 100, `Expected profitPts in [50, 100], got ${sig.profitPts}`);
        assert.ok(sig.profitPts2 >= sig.profitPts && sig.profitPts2 <= 100, `Expected profitPts2 in [50, 100], got ${sig.profitPts2}`);
        assert.ok(sig.direction === 'BUY' || sig.direction === 'SELL');
        if (sig.direction === 'BUY') {
            assert.ok(sig.strengthTier.endsWith('Buy'));
            assert.ok(sig.sl2 < sig.sl1 && sig.sl1 < sig.entry, 'BUY SLs must satisfy sl2 < sl1 < entry');
            assert.ok(sig.entry < sig.tgt1 && sig.tgt1 < sig.tgt2, 'BUY targets must satisfy entry < tgt1 < tgt2');
        } else {
            assert.ok(sig.strengthTier.endsWith('Sell'));
            assert.ok(sig.sl2 > sig.sl1 && sig.sl1 > sig.entry, 'SELL SLs must satisfy sl2 > sl1 > entry');
            assert.ok(sig.entry > sig.tgt1 && sig.tgt1 > sig.tgt2, 'SELL targets must satisfy entry > tgt1 > tgt2');
        }
        assert.equal(Object.isFrozen(sig), true, 'Emitted signal object must be frozen');
    }
});

test('classifyStrengthTier maps score bands to exact Strong/Mid/Low Buy and Sell labels', () => {
    const { engine } = loadAiEngine();
    assert.equal(engine.classifyStrengthTier('BUY', 88).strengthTier, 'Strong Buy');
    assert.equal(engine.classifyStrengthTier('BUY', 74).strengthTier, 'Mid Buy');
    assert.equal(engine.classifyStrengthTier('BUY', 64).strengthTier, 'Low Buy');
    assert.equal(engine.classifyStrengthTier('SELL', 85).strengthTier, 'Strong Sell');
    assert.equal(engine.classifyStrengthTier('SELL', 72).strengthTier, 'Mid Sell');
    assert.equal(engine.classifyStrengthTier('SELL', 63).strengthTier, 'Low Sell');
});

test('keeps Entry, Tgt 1/2, and SL 1/2 strictly immutable after subsequent bar updates', () => {
    const { engine } = loadAiEngine();
    const baseCandles = makeTrendingConfluenceCandles(110, 24000);
    const firstRun = engine.generateAiChartSignals(baseCandles, {
        symbol: 'NIFTY_LOCK_TEST',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 2
    });
    assert.ok(firstRun.signals.length > 0, 'Need at least one signal to verify immutability');
    const original = firstRun.signals[0];

    const mutated = baseCandles.map(c => ({ ...c }));
    const idx = mutated.findIndex(c => c.time === original.signalTime);
    assert.ok(idx >= 0);
    mutated[idx].close += 33.75;
    mutated[idx].high += 40;
    const lastT = mutated[mutated.length - 1].time;
    mutated.push({
        time: lastT + 300,
        open: mutated[mutated.length - 1].close,
        high: mutated[mutated.length - 1].close + 10,
        low: mutated[mutated.length - 1].close - 10,
        close: mutated[mutated.length - 1].close + 5,
        volume: 1500
    });

    const secondRun = engine.generateAiChartSignals(mutated, {
        symbol: 'NIFTY_LOCK_TEST',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 2
    });
    const matched = secondRun.signals.find(s => s.signalTime === original.signalTime);
    assert.ok(matched, 'Locked signal must remain present across re-evaluations');
    assert.equal(matched.entry, original.entry, 'Locked Entry must never change');
    assert.equal(matched.tgt1, original.tgt1, 'Locked Tgt 1 must never change');
    assert.equal(matched.tgt2, original.tgt2, 'Locked Tgt 2 must never change');
    assert.equal(matched.sl1, original.sl1, 'Locked SL 1 must never change');
    assert.equal(matched.sl2, original.sl2, 'Locked SL 2 must never change');
    assert.equal(matched.strengthTier, original.strengthTier, 'Locked strengthTier must never change');
});

test('chronological outcome transitions: distinguishes Target 1 Achieved vs Target 2 Achieved and never downgrades T1 to SL_HIT', () => {
    const { engine } = loadAiEngine();
    const baseTime = 1710000000;
    const sig = {
        direction: 'BUY',
        signalTime: baseTime,
        entry: 24100,
        tgt1: 24160,
        tgt2: 24200,
        sl1: 24060,
        sl2: 24020,
        target: 24160,
        sl: 24020,
        status: 'ACTIVE',
        targetHitLevel: 0,
        tgt2Hit: false
    };
    // Case 1: Hits Tgt 1 on bar 1, then reverses to SL 2 on bar 2 -> permanently locks at Target 1 Achieved (targetHitLevel = 1)
    const candlesT1Only = [
        { time: baseTime, open: 24090, high: 24105, low: 24088, close: 24100, volume: 1000 },
        { time: baseTime + 300, open: 24100, high: 24172, low: 24095, close: 24168, volume: 1500 },
        { time: baseTime + 600, open: 24168, high: 24168, low: 24005, close: 24015, volume: 2000 }
    ];
    const outcomeT1 = engine.evaluateSignalOutcome(sig, candlesT1Only, 0, 24010);
    assert.equal(outcomeT1.status, 'TARGET_HIT');
    assert.equal(outcomeT1.targetHitLevel, 1);
    assert.equal(outcomeT1.tgt2Hit, false);
    assert.equal(outcomeT1.outcomeTime, baseTime + 300);
    const recheckT1 = engine.evaluateSignalOutcome(outcomeT1, candlesT1Only, 0, 23950);
    assert.equal(recheckT1.status, 'TARGET_HIT');
    assert.equal(recheckT1.targetHitLevel, 1);

    // Case 2: Hits Tgt 1 on bar 1, then continues to Tgt 2 on bar 2 -> upgrades to Target 2 Achieved (targetHitLevel = 2)
    const candlesT2 = [
        { time: baseTime, open: 24090, high: 24105, low: 24088, close: 24100, volume: 1000 },
        { time: baseTime + 300, open: 24100, high: 24172, low: 24095, close: 24168, volume: 1500 },
        { time: baseTime + 600, open: 24168, high: 24212, low: 24160, close: 24208, volume: 2200 }
    ];
    const outcomeT2 = engine.evaluateSignalOutcome(sig, candlesT2, 0, 24208);
    assert.equal(outcomeT2.status, 'TARGET_HIT');
    assert.equal(outcomeT2.targetHitLevel, 2);
    assert.equal(outcomeT2.tgt2Hit, true);

    // Case 3: Hits Tgt 1 on bar 1, then live tick crosses Tgt 2 -> upgrades to Target 2 Achieved immediately
    const candlesLiveT2 = [
        { time: baseTime, open: 24090, high: 24105, low: 24088, close: 24100, volume: 1000 },
        { time: baseTime + 300, open: 24100, high: 24172, low: 24095, close: 24168, volume: 1500 }
    ];
    const partialT1 = engine.evaluateSignalOutcome(sig, candlesLiveT2, 0, 24175);
    assert.equal(partialT1.status, 'TARGET_HIT');
    assert.equal(partialT1.targetHitLevel, 1);
    const upgradedLive = engine.evaluateSignalOutcome(partialT1, candlesLiveT2, 0, 24205);
    assert.equal(upgradedLive.status, 'TARGET_HIT');
    assert.equal(upgradedLive.targetHitLevel, 2);
    assert.equal(upgradedLive.tgt2Hit, true);
});

test('chronological outcome transitions: SL_HIT locks permanently even if later bars rally to Tgt 1', () => {
    const { engine } = loadAiEngine();
    const baseTime = 1710000000;
    const sig = {
        direction: 'SELL',
        signalTime: baseTime,
        entry: 24500,
        tgt1: 24470,
        tgt2: 24450,
        sl1: 24530,
        sl2: 24550,
        target: 24470,
        sl: 24550,
        status: 'ACTIVE'
    };
    const candles = [
        { time: baseTime, open: 24510, high: 24512, low: 24495, close: 24500, volume: 1000 },
        { time: baseTime + 300, open: 24500, high: 24555, low: 24498, close: 24552, volume: 1800 },
        { time: baseTime + 600, open: 24552, high: 24552, low: 24440, close: 24450, volume: 2100 }
    ];
    const outcome = engine.evaluateSignalOutcome(sig, candles, 0, 24445);
    assert.equal(outcome.status, 'SL_HIT');
    assert.equal(outcome.outcomeTime, baseTime + 300);
    const recheck = engine.evaluateSignalOutcome(outcome, candles, 0, 24300);
    assert.equal(recheck.status, 'SL_HIT');
});

test('mergeLiveTickIntoAiCandles updates live MCX Gold/Silver bar, rolls over new 5m bar, and rejects scale-mismatched ticks', () => {
    const { engine } = loadAiEngine();
    const t0 = 1765200000; // aligned to 300s
    const candles = [
        { time: t0, open: 158500, high: 158700, low: 158400, close: 158600, volume: 420 }
    ];

    // 1. Same 5m bucket tick updates high & close in place
    const sameBar = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 159120,
        liveTime: t0 + 120
    });
    assert.equal(sameBar.changed, true);
    assert.equal(sameBar.rolledNewBar, false);
    assert.equal(candles.length, 1);
    assert.equal(candles[0].close, 159120);
    assert.equal(candles[0].high, 159120);
    assert.equal(candles[0].low, 158400);

    // 2. Next 5m bucket tick rolls forward a new candle cleanly
    const nextBar = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 159350,
        liveTime: t0 + 365
    });
    assert.equal(nextBar.changed, true);
    assert.equal(nextBar.rolledNewBar, true);
    assert.equal(candles.length, 2);
    assert.equal(candles[1].time, t0 + 300);
    assert.equal(candles[1].open, 159120);
    assert.equal(candles[1].close, 159350);
    assert.equal(candles[1].high, 159350);

    // 3. USD price tick (e.g. $45 Silver) on INR MCX chart (~159,000) is strictly rejected
    const badScale = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 45.4,
        liveTime: t0 + 400
    });
    assert.equal(badScale.changed, false);
    assert.equal(badScale.bar, null);
    assert.equal(candles.length, 2);
    assert.equal(candles[1].close, 159350);
});

test('buildOptionalIndicatorSeriesData toggles all 5 AI Charts indicators cleanly (OFF -> empty, ON -> populated)', () => {
    const { engine } = loadAiEngine();
    const candles = makeTrendingConfluenceCandles(100, 24000);
    const analysis = engine.generateAiChartSignals(candles, {
        symbol: '^NSEI',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 2
    });

    // Default flags should all be false (optional / clean by default)
    assert.deepEqual({ ...engine.DEFAULT_OPTIONAL_INDICATORS }, {
        emaCross: false,
        supertrend: false,
        vwap: false,
        bb: false,
        volume: false
    });

    // 1. All OFF -> every series array must be empty (no hidden scaling distortion)
    const allOff = engine.buildOptionalIndicatorSeriesData(candles, analysis.indicators, engine.DEFAULT_OPTIONAL_INDICATORS);
    assert.equal(allOff.ema20.length, 0);
    assert.equal(allOff.ema60.length, 0);
    assert.equal(allOff.stUp.length, 0);
    assert.equal(allOff.stDown.length, 0);
    assert.equal(allOff.vwap.length, 0);
    assert.equal(allOff.bbUpper.length, 0);
    assert.equal(allOff.bbMiddle.length, 0);
    assert.equal(allOff.bbLower.length, 0);
    assert.equal(allOff.volume.length, 0);

    // 2. All ON -> every indicator emits valid time-aligned points
    const allOn = engine.buildOptionalIndicatorSeriesData(candles, analysis.indicators, {
        emaCross: true,
        supertrend: true,
        vwap: true,
        bb: true,
        volume: true
    });
    assert.ok(allOn.ema20.length >= 80, 'EMA 20 should populate from bar 19 onward');
    assert.ok(allOn.ema60.length >= 40, 'EMA 60 should populate from bar 59 onward');
    assert.equal(allOn.stUp.length, candles.length, 'Supertrend up series aligns 1:1 with candles (whitespace on inactive bars)');
    assert.equal(allOn.stDown.length, candles.length, 'Supertrend down series aligns 1:1 with candles');
    const stUpVals = allOn.stUp.filter(p => Number.isFinite(p.value));
    const stDownVals = allOn.stDown.filter(p => Number.isFinite(p.value));
    assert.ok(stUpVals.length > 0 && stDownVals.length > 0, 'Trending reversal data should have both bull & bear Supertrend segments');
    assert.equal(allOn.vwap.length, candles.length, 'VWAP ((H+L+C)/3) should cover every candle');
    assert.ok(allOn.bbUpper.length >= 80 && allOn.bbMiddle.length >= 80 && allOn.bbLower.length >= 80, 'Bollinger (20,2,SMA) bands should populate');
    assert.equal(allOn.volume.length, candles.length, 'Volume histogram should cover every candle');
    // Check BB ordering: lower <= middle <= upper
    for (let i = 0; i < allOn.bbMiddle.length; i++) {
        assert.ok(allOn.bbLower[i].value <= allOn.bbMiddle[i].value && allOn.bbMiddle[i].value <= allOn.bbUpper[i].value);
    }

    // 3. Individual toggle (only VWAP + Volume) leaves others empty
    const partial = engine.buildOptionalIndicatorSeriesData(candles, null, {
        emaCross: false,
        supertrend: false,
        vwap: true,
        bb: false,
        volume: true
    });
    assert.equal(partial.ema20.length, 0);
    assert.equal(partial.stUp.length, 0);
    assert.equal(partial.bbUpper.length, 0);
    assert.equal(partial.vwap.length, candles.length, 'Computes VWAP on demand even when precomputed indicators are null');
    assert.equal(partial.volume.length, candles.length);
});

test('enforces 500-1000 pt on Gold/Silver, 300-500 pt on SENSEX, and 50-100 pt on NIFTY50/BANKNIFTY', () => {
    const { engine } = loadAiEngine();

    assert.equal(engine.isGoldOrSilverInrSymbol('GOLD_INR'), true);
    assert.equal(engine.isGoldOrSilverInrSymbol('SILVER_INR'), true);
    assert.equal(engine.isGoldOrSilverInrSymbol('^NSEI'), false);

    assert.deepEqual({ ...engine.getEffectiveProfitBand('GOLD_INR', 25, 50) }, {
        minProfitPts: 500,
        maxProfitPts: 1000,
        isCommodityBand: true
    });
    assert.deepEqual({ ...engine.getEffectiveProfitBand('SILVER_INR', 25, 50) }, {
        minProfitPts: 500,
        maxProfitPts: 1000,
        isCommodityBand: true
    });
    assert.deepEqual({ ...engine.getEffectiveProfitBand('^NSEI', 25, 50) }, {
        minProfitPts: 50,
        maxProfitPts: 100,
        isCommodityBand: false
    });
    assert.deepEqual({ ...engine.getEffectiveProfitBand('^BSESN', 25, 50) }, {
        minProfitPts: 300,
        maxProfitPts: 500,
        isCommodityBand: false
    });

    // Small-move Gold candles (~50-80 pt swings, well below 500-1000 pt requirement) -> MUST emit 0 signals
    const smallGold = makeTrendingConfluenceCandles(150, 129500, 1);
    const smallGoldRes = engine.generateAiChartSignals(smallGold, {
        symbol: 'GOLD_INR',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 0,
        useLocalStorage: false
    });
    assert.equal(smallGoldRes.effectiveBand.minProfitPts, 500);
    assert.equal(smallGoldRes.effectiveBand.maxProfitPts, 1000);
    assert.equal(smallGoldRes.signals.length, 0, 'Gold candles with <500 pt movement potential must emit zero signals');

    // Strong 500-1000 pt breakout Gold/Silver candles -> emits valid 500-1000 pt target signals
    const bigMoveSilver = [];
    let t = 1710000000;
    let p = 158000;
    for (let i = 0; i < 150; i++) {
        let delta = 0;
        let vol = 2000;
        if (i < 35) {
            delta = -190 + Math.sin(i) * 35;
            vol = 2000;
        } else if (i < 95) {
            delta = 260 + Math.cos(i * 0.25) * 40;
            vol = 4200; // volume surge during breakout
        } else {
            delta = -270 + Math.sin(i * 0.25) * 40;
            vol = 4500;
        }
        const open = p;
        const close = p + delta;
        const high = Math.max(open, close) + 85;
        const low = Math.min(open, close) - 85;
        bigMoveSilver.push({ time: t + i * 300, open, high, low, close, volume: vol });
        p = close;
    }
    const bigRes = engine.generateAiChartSignals(bigMoveSilver, {
        symbol: 'SILVER_INR',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 0,
        useLocalStorage: false
    });
    assert.ok(bigRes.signals.length > 0, 'Silver with strong 500-1000 pt momentum should emit signals');
    for (const s of bigRes.signals) {
        assert.ok(s.profitPts >= 500 && s.profitPts <= 1000, `Expected Tgt 1 profitPts in [500, 1000], got ${s.profitPts}`);
        assert.ok(s.profitPts2 >= s.profitPts && s.profitPts2 <= 1000, `Expected Tgt 2 profitPts2 in [500, 1000], got ${s.profitPts2}`);
    }
});

test('reconcileHistoryWithLiveCandles preserves live bars across history refresh and rolls OPEN market buckets immediately', () => {
    const { engine } = loadAiEngine();
    const t0 = 1796811600; // aligned 5m bucket
    const fetched = [
        { time: t0, open: 129700, high: 129740, low: 129660, close: 129688, volume: 300 },
        { time: t0 + 300, open: 129674, high: 129680, low: 129602, close: 129603, volume: 180 },
        // Unaligned Yahoo tail bar inside the same t0+300 bucket
        { time: t0 + 367, open: 129606, high: 129612, low: 129600, close: 129606, volume: 0 }
    ];
    const existingLive = [
        { time: t0, open: 129700, high: 129740, low: 129660, close: 129688, volume: 300 },
        { time: t0 + 300, open: 129674, high: 129695, low: 129590, close: 129615, volume: 180 },
        { time: t0 + 600, open: 129615, high: 129690, low: 129595, close: 129675, volume: 45 }
    ];

    const reconciled = engine.reconcileHistoryWithLiveCandles(fetched, existingLive, '5m');
    assert.equal(reconciled.length, 3, 'Should fold unaligned tail and keep live-rolled t0+600 bar');
    assert.equal(reconciled[1].time, t0 + 300);
    assert.equal(reconciled[1].high, 129695, 'Must preserve live high on overlapping bucket');
    assert.equal(reconciled[2].time, t0 + 600);
    assert.equal(reconciled[2].high, 129690, 'Must preserve live-accumulated candle across history sync');
    assert.equal(reconciled[2].close, 129675);

    // When marketState is OPEN, live tick at t0+960 rolls forward even if first tick price equals last close
    const rolled = engine.mergeLiveTickIntoAiCandles(reconciled, '5m', {
        livePrice: 129675,
        liveTime: t0 + 960,
        marketState: 'OPEN'
    });
    assert.equal(rolled.rolledNewBar, true, 'OPEN market must roll forward to current live 5m bucket');
    assert.equal(reconciled.length, 4);
    assert.equal(reconciled[3].time, t0 + 900);
});

test('supports GOLDM_INR and SILVERM_INR with 0-decimal precision, 500-1000 pt band, and 2-tick spike wick protection', () => {
    const { engine } = loadAiEngine();

    assert.equal(engine.isGoldOrSilverInrSymbol('GOLDM_INR'), true);
    assert.equal(engine.isGoldOrSilverInrSymbol('SILVERM_INR'), true);
    assert.equal(engine.getPrecisionForSymbol('GOLDM_INR'), 0);
    assert.equal(engine.getPrecisionForSymbol('SILVERM_INR'), 0);

    assert.deepEqual({ ...engine.getEffectiveProfitBand('GOLDM_INR', 25, 50) }, {
        minProfitPts: 500,
        maxProfitPts: 1000,
        isCommodityBand: true
    });
    assert.deepEqual({ ...engine.getEffectiveProfitBand('SILVERM_INR', 25, 50) }, {
        minProfitPts: 500,
        maxProfitPts: 1000,
        isCommodityBand: true
    });

    // Single isolated +1.2% freak tick on 5m Silver Mini must be ignored until confirmed by a 2nd tick
    const t0 = 1796811600;
    const candles = [
        { time: t0, open: 160500, high: 160600, low: 160420, close: 160550, volume: 220 }
    ];
    const freak1 = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 162500, // +1.21% single-tick jump
        liveTime: t0 + 45,
        marketState: 'OPEN'
    });
    assert.equal(freak1.changed, false, 'Unconfirmed single freak tick must not stamp giant upper wick');
    assert.equal(candles[0].high, 160600);

    // Normal tick immediately clears pending freak tick and updates cleanly
    const normal = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 160620,
        liveTime: t0 + 50,
        marketState: 'OPEN'
    });
    assert.equal(normal.changed, true);
    assert.equal(candles[0].high, 160620);

    // Confirmed 2-tick genuine move (>0.65%) IS accepted on the 2nd consistent tick
    const move1 = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 161800,
        liveTime: t0 + 60,
        marketState: 'OPEN'
    });
    assert.equal(move1.changed, false);
    const move2 = engine.mergeLiveTickIntoAiCandles(candles, '5m', {
        livePrice: 161850,
        liveTime: t0 + 62,
        marketState: 'OPEN'
    });
    assert.equal(move2.changed, true, 'Second confirming tick should be accepted');
    assert.equal(candles[0].close, 161850);
});

test('strictly clamps NIFTY50/BANKNIFTY to 50-100, SENSEX to 300-500, and GOLD/SILVER/MINI to 500-1000 regardless of caller args', () => {
    const { engine } = loadAiEngine();

    for (const sym of ['^NSEI', 'NIFTY 50', '^NSEBANK', 'BANK NIFTY']) {
        assert.equal(engine.isNiftyOrBankNiftySymbol(sym), true, `${sym} should be recognized as Nifty/BankNifty`);
        assert.deepEqual({ ...engine.getEffectiveProfitBand(sym, 10, 200) }, {
            minProfitPts: 50,
            maxProfitPts: 100,
            isCommodityBand: false
        });
    }

    for (const sym of ['^BSESN', 'SENSEX']) {
        assert.equal(engine.isSensexSymbol(sym), true, `${sym} should be recognized as SENSEX`);
        assert.deepEqual({ ...engine.getEffectiveProfitBand(sym, 10, 200) }, {
            minProfitPts: 300,
            maxProfitPts: 500,
            isCommodityBand: false
        });
    }

    for (const sym of ['GOLD_INR', 'SILVER_INR', 'GOLDM_INR', 'SILVERM_INR', 'GOLD (₹)', 'GOLD MINI (₹)', 'SILVER MINI (₹)']) {
        assert.equal(engine.isGoldOrSilverInrSymbol(sym), true, `${sym} should be recognized as INR Gold/Silver`);
        assert.deepEqual({ ...engine.getEffectiveProfitBand(sym, 10, 100) }, {
            minProfitPts: 500,
            maxProfitPts: 1000,
            isCommodityBand: true
        });
    }

    // Weak SENSEX candles (~40 pt bars, ATR < 75) -> MUST emit 0 signals (not strong enough for 300-500 pt move)
    const weakSensex = makeTrendingConfluenceCandles(150, 84500, 1);
    const weakSensexRes = engine.generateAiChartSignals(weakSensex, {
        symbol: '^BSESN',
        interval: '5m',
        minProfitPts: 10,
        maxProfitPts: 150,
        decimals: 2,
        useLocalStorage: false
    });
    assert.equal(weakSensexRes.signals.length, 0, 'Weak SENSEX candles (<300 pt potential) must emit 0 signals');

    // Strong SENSEX breakout candles (~140+ pt bars) -> MUST emit signals strictly within [300, 500]
    const strongSensex = makeTrendingConfluenceCandles(150, 84500, 4.5);
    const sensexRes = engine.generateAiChartSignals(strongSensex, {
        symbol: '^BSESN',
        interval: '5m',
        minProfitPts: 10,
        maxProfitPts: 150,
        decimals: 2,
        useLocalStorage: false
    });
    assert.ok(sensexRes.signals.length > 0, 'Strong-move SENSEX candles should emit signals');
    for (const sig of sensexRes.signals) {
        assert.ok(sig.profitPts >= 300 && sig.profitPts <= 500, `Expected SENSEX Tgt 1 in [300, 500], got ${sig.profitPts}`);
        assert.ok(sig.profitPts2 >= sig.profitPts && sig.profitPts2 <= 500, `Expected SENSEX Tgt 2 in [300, 500], got ${sig.profitPts2}`);
    }
});

test('buildOptionSuggestionPlan derives live ATM CE/PE option pricing for NIFTY, BANKNIFTY, SENSEX, GOLDM & SILVERM', () => {
    const { engine } = loadAiEngine();

    // 1. NIFTY SELL -> ATM PE from live Option Chain
    const niftyOc = {
        symbol: 'NIFTY',
        currency: 'INR',
        expiry: '2026-12-17',
        spotPrice: 25719.45,
        atmStrike: 25700,
        rows: [
            { strike: 25650, ceLtp: 215.2, peLtp: 112.4, isAtm: false },
            { strike: 25700, ceLtp: 180.7, peLtp: 137.3, isAtm: true },
            { strike: 25750, ceLtp: 151.1, peLtp: 165.8, isAtm: false }
        ]
    };
    const niftySellSig = {
        id: 'AI_SELL_1',
        direction: 'SELL',
        entry: 25718,
        tgt1: 25660,
        tgt2: 25620,
        sl1: 25768,
        sl2: 25808
    };
    assert.equal(engine.getOptionStrikeStep('^NSEI', niftyOc, 25718), 50);
    const niftyPlan = engine.buildOptionSuggestionPlan(niftySellSig, niftyOc, '^NSEI', 'NIFTY');
    assert.equal(niftyPlan.optType, 'PE');
    assert.equal(niftyPlan.atmStrike, 25700);
    assert.equal(niftyPlan.contractLabel, 'NIFTY 25,700 PE');
    assert.equal(niftyPlan.isLiveOc, true);
    assert.equal(niftyPlan.optEntry, 137.3);
    assert.ok(niftyPlan.optSl2 > 0 && niftyPlan.optSl2 < niftyPlan.optSl1 && niftyPlan.optSl1 < niftyPlan.optEntry, 'PE buy SL ordering must hold');
    assert.ok(niftyPlan.optEntry < niftyPlan.optTgt1 && niftyPlan.optTgt1 < niftyPlan.optTgt2, 'PE buy Target ordering must hold');
    assert.equal(niftyPlan.optPts1, Math.round(niftyPlan.optTgt1 - niftyPlan.optEntry));

    // Locked option entry stays immutable even if OC LTP later changes
    const niftyOcLater = { ...niftyOc, rows: [{ strike: 25700, ceLtp: 205, peLtp: 99, isAtm: true }] };
    const lockedPlan = engine.buildOptionSuggestionPlan(niftySellSig, niftyOcLater, '^NSEI', 'NIFTY', niftyPlan.optEntry);
    assert.equal(lockedPlan.optEntry, 137.3);

    // 2. SENSEX SELL on expiry day where PE LTP decayed to 0.5 -> falls back cleanly to CE parity (> 5)
    const sensexOc = {
        symbol: 'SENSEX',
        currency: 'INR',
        expiry: '2026-12-10',
        spotPrice: 83839.77,
        atmStrike: 83800,
        rows: [
            { strike: 83700, ceLtp: 240, peLtp: 0.4, isAtm: false },
            { strike: 83800, ceLtp: 167.45, peLtp: 0.5, isAtm: true },
            { strike: 83900, ceLtp: 98.2, peLtp: 1.1, isAtm: false }
        ]
    };
    const sensexSellSig = {
        id: 'AI_SELL_SENSEX',
        direction: 'SELL',
        entry: 83830,
        tgt1: 83510,
        tgt2: 83350,
        sl1: 84120,
        sl2: 84380
    };
    const sensexPlan = engine.buildOptionSuggestionPlan(sensexSellSig, sensexOc, '^BSESN', 'SENSEX');
    assert.equal(sensexPlan.contractLabel, 'SENSEX 83,800 PE');
    assert.equal(sensexPlan.isLiveOc, true);
    assert.ok(sensexPlan.optEntry > 100, `Expected healthy ATM option entry (>100), got ${sensexPlan.optEntry}`);
    assert.ok(sensexPlan.optSl2 > 0 && sensexPlan.optSl2 < sensexPlan.optSl1 && sensexPlan.optSl1 < sensexPlan.optEntry);
    assert.ok(sensexPlan.optEntry < sensexPlan.optTgt1 && sensexPlan.optTgt1 < sensexPlan.optTgt2);

    // 3. GOLDM BUY & SILVERM SELL with USD ETF Option Chain + MCX INR parity
    const goldmOc = {
        symbol: 'GOLDM',
        currency: 'USD',
        expiry: '2026-12-18',
        spotPrice: 352.71,
        atmStrike: 353,
        mcxInr: { price: 129002 },
        rows: [
            { strike: 353, ceLtp: 2.64, peLtp: 3.77, isAtm: true }
        ]
    };
    const goldmBuySig = {
        id: 'AI_BUY_GOLDM',
        direction: 'BUY',
        entry: 129040,
        tgt1: 129600,
        tgt2: 129950,
        sl1: 128520,
        sl2: 128100
    };
    assert.equal(engine.getOptionStrikeStep('GOLDM_INR', goldmOc, 129040), 500);
    const goldmPlan = engine.buildOptionSuggestionPlan(goldmBuySig, goldmOc, 'GOLDM_INR', 'GOLDM');
    assert.equal(goldmPlan.optType, 'CE');
    assert.equal(goldmPlan.contractLabel, 'GOLDM 1,29,000 CE');
    assert.equal(goldmPlan.optDecimals, 0);
    assert.equal(goldmPlan.isLiveOc, true);
    assert.ok(goldmPlan.optEntry >= 900 && goldmPlan.optEntry <= 1050, `Expected MCX INR parity CE ~966, got ${goldmPlan.optEntry}`);
    assert.ok(goldmPlan.optSl2 > 0 && goldmPlan.optSl2 < goldmPlan.optSl1 && goldmPlan.optSl1 < goldmPlan.optEntry);
    assert.ok(goldmPlan.optEntry < goldmPlan.optTgt1 && goldmPlan.optTgt1 < goldmPlan.optTgt2);

    const silvermOc = {
        symbol: 'SILVERM',
        currency: 'USD',
        expiry: '2026-12-18',
        spotPrice: 42.51,
        atmStrike: 42.5,
        mcxInr: { price: 161498 },
        rows: [
            { strike: 42.5, ceLtp: 1.02, peLtp: 1.04, isAtm: true }
        ]
    };
    const silvermSellSig = {
        id: 'AI_SELL_SILVERM',
        direction: 'SELL',
        entry: 161620,
        tgt1: 161000,
        tgt2: 160650,
        sl1: 162150,
        sl2: 162600
    };
    assert.equal(engine.getOptionStrikeStep('SILVERM_INR', silvermOc, 161620), 1000);
    const silvermPlan = engine.buildOptionSuggestionPlan(silvermSellSig, silvermOc, 'SILVERM_INR', 'SILVERM');
    assert.equal(silvermPlan.optType, 'PE');
    assert.equal(silvermPlan.contractLabel, 'SILVERM 1,62,000 PE');
    assert.equal(silvermPlan.optDecimals, 0);
    assert.equal(silvermPlan.isLiveOc, true);
    assert.ok(silvermPlan.optEntry >= 3800 && silvermPlan.optEntry <= 4100, `Expected MCX INR parity PE ~3951, got ${silvermPlan.optEntry}`);
    assert.ok(silvermPlan.optSl2 > 0 && silvermPlan.optSl2 < silvermPlan.optSl1 && silvermPlan.optSl1 < silvermPlan.optEntry);
    assert.ok(silvermPlan.optEntry < silvermPlan.optTgt1 && silvermPlan.optTgt1 < silvermPlan.optTgt2);
});

test('resolveActiveOptionExpiry auto-rolls MCX (28DEC2026 -> 25JAN2027 -> 23FEB2027) and NSE/BSE after close in IST', () => {
    const mcxExpiries = ['2026-12-28', '2027-01-25', '2027-02-23'];

    // Before 23:30 IST on 28DEC2026 -> stays 2026-12-28
    const beforeMcxClose = Date.parse('2026-12-28T23:25:00+05:30');
    const r1 = resolveActiveOptionExpiry(mcxExpiries, '2026-12-28', 'MCX', beforeMcxClose);
    assert.equal(r1.activeExpiry, '2026-12-28');
    assert.equal(r1.rolledOver, false);
    assert.deepEqual(r1.activeExpiries, ['2026-12-28', '2027-01-25', '2027-02-23']);

    // After 23:30 IST on 28DEC2026 -> automatically rolls to 2027-01-25
    const afterMcxClose = Date.parse('2026-12-28T23:35:00+05:30');
    const r2 = resolveActiveOptionExpiry(mcxExpiries, '2026-12-28', 'MCX', afterMcxClose);
    assert.equal(r2.activeExpiry, '2027-01-25');
    assert.equal(r2.rolledOver, true);
    assert.deepEqual(r2.activeExpiries, ['2027-01-25', '2027-02-23']);

    // After 25JAN2027 completes -> automatically rolls to 2027-02-23
    const afterJanExpiry = Date.parse('2027-01-26T09:15:00+05:30');
    const r3 = resolveActiveOptionExpiry(mcxExpiries, '2027-01-25', 'MCX', afterJanExpiry);
    assert.equal(r3.activeExpiry, '2027-02-23');
    assert.equal(r3.rolledOver, true);
    assert.deepEqual(r3.activeExpiries, ['2027-02-23']);

    // NSE/BSE SENSEX: stays on 2026-12-10 before 15:30 IST, rolls to 2026-12-17 at 15:35 IST
    const sensexExpiries = ['2026-12-10', '2026-12-17', '2026-12-24'];
    const beforeNseClose = Date.parse('2026-12-10T15:25:00+05:30');
    const s1 = resolveActiveOptionExpiry(sensexExpiries, '2026-12-10', 'NSE_BSE', beforeNseClose);
    assert.equal(s1.activeExpiry, '2026-12-10');
    assert.equal(s1.rolledOver, false);

    const afterNseClose = Date.parse('2026-12-10T15:35:00+05:30');
    const s2 = resolveActiveOptionExpiry(sensexExpiries, '2026-12-10', 'NSE_BSE', afterNseClose);
    assert.equal(s2.activeExpiry, '2026-12-17');
    assert.equal(s2.rolledOver, true);
    assert.deepEqual(s2.activeExpiries, ['2026-12-17', '2026-12-24']);
});

test('buildOptionSuggestionPlan matches exact live INR MCX SILVERM 28DEC2026 161000 Call/Put prices & formats expiry tags', () => {
    const { engine } = loadAiEngine();

    assert.equal(engine.formatOptionExpiryTag('2026-12-28'), '28DEC2026');
    assert.equal(engine.formatOptionExpiryTag('2027-01-25'), '25JAN2027');
    assert.equal(engine.formatOptionExpiryTag('2026-12-17'), '17DEC2026');

    const liveSilvermOc = {
        symbol: 'SILVERM',
        currency: 'INR',
        expiry: '2026-12-28',
        expiries: ['2026-12-28', '2027-01-25'],
        spotPrice: 161107,
        atmStrike: 161000,
        rows: [
            { strike: 160500, ceLtp: 7050, peLtp: 6420, isAtm: false },
            { strike: 161000, ceLtp: 6800, peLtp: 6697, isAtm: true },
            { strike: 161500, ceLtp: 6540, peLtp: 6975, isAtm: false }
        ]
    };

    const buySig = {
        id: 'AI_BUY_SILVERM_LIVE',
        direction: 'BUY',
        entry: 161107,
        tgt1: 161707,
        tgt2: 162007,
        sl1: 160607,
        sl2: 160207
    };
    assert.equal(engine.getOptionStrikeStep('SILVERM_INR', liveSilvermOc, 161107), 500);
    const callPlan = engine.buildOptionSuggestionPlan(buySig, liveSilvermOc, 'SILVERM_INR', 'SILVERM');
    assert.equal(callPlan.optType, 'CE');
    assert.equal(callPlan.atmStrike, 161000);
    assert.equal(callPlan.expiryTag, '28DEC2026');
    assert.equal(callPlan.contractLabel, 'SILVERM 1,61,000 CE');
    assert.equal(callPlan.optEntry, 6800);
    assert.equal(callPlan.isLiveOc, true);
    assert.ok(callPlan.optSl2 > 0 && callPlan.optSl2 < callPlan.optSl1 && callPlan.optSl1 < callPlan.optEntry);
    assert.ok(callPlan.optEntry < callPlan.optTgt1 && callPlan.optTgt1 < callPlan.optTgt2);

    const sellSig = {
        id: 'AI_SELL_SILVERM_LIVE',
        direction: 'SELL',
        entry: 161107,
        tgt1: 160507,
        tgt2: 160207,
        sl1: 161607,
        sl2: 162007
    };
    const putPlan = engine.buildOptionSuggestionPlan(sellSig, liveSilvermOc, 'SILVERM_INR', 'SILVERM');
    assert.equal(putPlan.optType, 'PE');
    assert.equal(putPlan.atmStrike, 161000);
    assert.equal(putPlan.expiryTag, '28DEC2026');
    assert.equal(putPlan.contractLabel, 'SILVERM 1,61,000 PE');
    assert.equal(putPlan.optEntry, 6697);
    assert.equal(putPlan.isLiveOc, true);
    assert.ok(putPlan.optSl2 > 0 && putPlan.optSl2 < putPlan.optSl1 && putPlan.optSl1 < putPlan.optEntry);
    assert.ok(putPlan.optEntry < putPlan.optTgt1 && putPlan.optTgt1 < putPlan.optTgt2);
});

test('resolveAiSignalCardPlacements guarantees visible suggestion windows across Single, Split, Grid 2x2, tiny panes, and scrolled views', () => {
    const { engine } = loadAiEngine();
    // Stub solver that simulates strict rejection when candleObstacles is non-empty, and succeeds when relaxed
    const mockSolver = ({ x, entryY, cardW, cardH, paneW, paneH, placedBoxes, candleObstacles }) => {
        if (paneW < cardW + 12 || paneH < cardH + 12) return null;
        if (candleObstacles && candleObstacles.length > 0) return null;
        const left = Math.max(6, Math.min(paneW - cardW - 6, Math.round(x - cardW / 2)));
        const top = Math.max(6, Math.min(paneH - cardH - 6, Math.round(entryY > paneH / 2 ? 8 : paneH - cardH - 8)));
        const overlaps = placedBoxes.some(b => left < b.left + b.w + 6 && left + cardW + 6 > b.left && top < b.top + b.h + 6 && top + cardH + 6 > b.top);
        if (overlaps) return null;
        return { left, top, line: { x1: left + cardW / 2, y1: top, x2: x, y2: entryY }, transformOrigin: 'center center' };
    };

    // 1. Wide Single/Split pane (paneH=400 >= 340) with dense diagonal candles blocking Pass 1 -> Pass 2 guarantees 2 cards
    const diagonalRes = engine.resolveAiSignalCardPlacements({
        items: [
            { id: 'S1', isCall: true, x: 140, highY: 160, lowY: 220, entryY: 190, cardW: 210, cardH: 180 },
            { id: 'S2', isCall: false, x: 460, highY: 150, lowY: 210, entryY: 180, cardW: 210, cardH: 180 }
        ],
        paneW: 640,
        paneH: 400,
        candleObstacles: [{ idx: 0, x: 140, topY: 40, bottomY: 360, halfW: 6 }],
        solver: mockSolver
    });
    assert.equal(diagonalRes.length, 2, 'Pass 2 must guarantee 2 non-overlapping cards even when paneH >= 340');
    assert.equal(diagonalRes.every(p => p.scale === 1), true);

    // 2. Ultra-tight Grid (2x2) tile where cardH (195) > paneH (180) -> auto-scales cleanly inside bounds, NEVER returns 0
    const tinyGridRes = engine.resolveAiSignalCardPlacements({
        items: [
            { id: 'G1', isCall: true, x: 150, highY: 70, lowY: 110, entryY: 90, cardW: 210, cardH: 195 }
        ],
        paneW: 300,
        paneH: 180,
        candleObstacles: [{ idx: 0, x: 150, topY: 10, bottomY: 170, halfW: 5 }],
        solver: mockSolver
    });
    assert.equal(tinyGridRes.length, 1, 'Ultra-tight Grid 2x2 tile must always render at least 1 scaled card');
    assert.ok(tinyGridRes[0].scale < 1 && tinyGridRes[0].scale >= 0.56);
    assert.ok(tinyGridRes[0].left >= 6 && tinyGridRes[0].left + tinyGridRes[0].effW <= 300);
    assert.ok(tinyGridRes[0].top >= 6 && tinyGridRes[0].top + tinyGridRes[0].effH <= 180);

    // 3. All signal candles scrolled off-screen to the left (x < -100) -> Pass 3 docks the latest signal visibly
    const scrolledRes = engine.resolveAiSignalCardPlacements({
        items: [
            { id: 'OLD1', isCall: true, x: -320, highY: 120, lowY: 150, entryY: 135, cardW: 190, cardH: 150 },
            { id: 'LATEST', isCall: false, x: -85, highY: 100, lowY: 130, entryY: 115, cardW: 190, cardH: 150 }
        ],
        paneW: 520,
        paneH: 300,
        candleObstacles: [],
        solver: mockSolver
    });
    assert.equal(scrolledRes.length, 1, 'Pass 3 must dock the newest signal cleanly even when scrolled off-screen');
    assert.equal(scrolledRes[0].index, 1);
    assert.equal(scrolledRes[0].isPinnedFallback, true);
    assert.ok(scrolledRes[0].left >= 6 && scrolledRes[0].left + scrolledRes[0].effW <= 520);
    assert.ok(scrolledRes[0].top >= 6 && scrolledRes[0].top + scrolledRes[0].effH <= 300);
});

test('purges stale 174,000 SILVERM lock on 161,000 candle and never suggests far-OTM 174,000 CE when Silver Mini trades at 161,000', () => {
    const { engine, storage } = loadAiEngine();

    // Seed a corrupted stale localStorage lock at 174,000 on a candle whose real price is ~161,589
    const candles = [];
    let t = 1796880000;
    let p = 160000;
    for (let i = 0; i < 120; i++) {
        let delta = 0;
        if (i < 35) delta = -180 + Math.sin(i) * 30;
        else if (i < 95) delta = 220 + Math.cos(i * 0.25) * 35;
        else delta = -240 + Math.sin(i * 0.25) * 35;
        const open = p;
        const close = p + delta;
        const high = Math.max(open, close) + 80;
        const low = Math.min(open, close) - 80;
        candles.push({ time: t + i * 300, open, high, low, close, volume: 2600 });
        p = close;
    }

    const targetBar = candles[50];
    const staleLockKey = 'rf_ai_charts_locked_signals_v6::SILVERM_INR|5m|500|1000';
    const legacyV5Key = 'rf_ai_charts_locked_signals_v5::SILVERM_INR|5m|500|1000';
    storage.set(legacyV5Key, JSON.stringify([{ id: 'OLD_V5', profitPts: 500, profitPts2: 825 }]));
    storage.set(staleLockKey, JSON.stringify([{
        id: `AI_BUY_${targetBar.time}`,
        symbol: 'SILVERM_INR',
        interval: '5m',
        time: targetBar.time,
        signalTime: targetBar.time,
        direction: 'BUY',
        strengthTier: 'Mid Buy',
        entry: 174000,
        tgt1: 174600,
        tgt2: 174950,
        sl1: 173500,
        sl2: 173000,
        status: 'ACTIVE'
    }]));

    // 1. Consistency check must reject 174,000 on ~160k candle and accept normal 0.2% intraday variation
    assert.equal(engine.isLockedSignalConsistentWithCandle({ entry: 174000 }, { open: 161483, high: 161660, low: 161289, close: 161589 }), false);
    assert.equal(engine.isLockedSignalConsistentWithCandle({ entry: 161500 }, { open: 161483, high: 161660, low: 161289, close: 161589 }), true);

    // 2. Engine must purge the stale 174,000 lock instead of displaying it
    const res = engine.generateAiChartSignals(candles, {
        symbol: 'SILVERM_INR',
        interval: '5m',
        minProfitPts: 500,
        maxProfitPts: 1000,
        decimals: 0,
        useLocalStorage: true
    });
    for (const s of res.signals) {
        assert.ok(s.entry < 170000, `Stale 174,000 lock must be purged, got entry ${s.entry}`);
    }
    assert.equal(storage.has(legacyV5Key), false, 'Legacy v5 locked cache with fixed 270-479 targets must be cleaned automatically');

    // 3. Even if a stale sig.entry=174000 were passed directly to buildOptionSuggestionPlan with candleClose=161589
    //    and live SILVERM Option Chain spot=161000, it must snap cleanly to 161,000/162,000 ATM — NEVER 174,000!
    const liveSilvermOc = {
        symbol: 'SILVERM',
        currency: 'INR',
        expiry: '2026-12-28',
        spotPrice: 161029,
        atmStrike: 161000,
        rows: [
            { strike: 160000, ceLtp: 7081.5, peLtp: 6348, isAtm: false },
            { strike: 161000, ceLtp: 6577, peLtp: 6804, isAtm: true },
            { strike: 162000, ceLtp: 6062.5, peLtp: 7312.5, isAtm: false },
            { strike: 174000, ceLtp: 2150, peLtp: 14800, isAtm: false }
        ]
    };
    const planWithCandleGuard = engine.buildOptionSuggestionPlan(
        { id: 'STALE', direction: 'BUY', entry: 174000, tgt1: 174600, tgt2: 174950, sl1: 173500, sl2: 173000 },
        liveSilvermOc,
        'SILVERM_INR',
        'SILVERM',
        null,
        161254
    );
    assert.equal(planWithCandleGuard.atmStrike, 161000);
    assert.equal(planWithCandleGuard.contractLabel, 'SILVERM 1,61,000 CE');
    assert.equal(planWithCandleGuard.optEntry, 6577);

    // Also test without candleRefPrice when futures diverges >5% from live Option Chain spot
    const planWithSpotGuard = engine.buildOptionSuggestionPlan(
        { id: 'FAR_FUT', direction: 'BUY', entry: 174000, tgt1: 174600, tgt2: 174950, sl1: 173500, sl2: 173000 },
        liveSilvermOc,
        'SILVERM_INR',
        'SILVERM'
    );
    assert.equal(planWithSpotGuard.atmStrike, 161000);
    assert.equal(planWithSpotGuard.contractLabel, 'SILVERM 1,61,000 CE');
    assert.equal(planWithSpotGuard.optEntry, 6577);
});

test('sanitizeAiCandleWicks, mergeLiveTickIntoAiCandles, and reconcileHistoryWithLiveCandles block sudden giant Gold Mini candles (118,056 vs 128,917)', () => {
    const { engine } = loadAiEngine();
    const baseTime = 1796880000;
    const candles = [];
    for (let i = 0; i < 15; i++) {
        const o = 128860 + (i % 2 === 0 ? 15 : -10);
        const c = o + (i % 2 === 0 ? 30 : -25);
        candles.push({
            time: baseTime + i * 300,
            open: o,
            high: Math.max(o, c) + 45,
            low: Math.min(o, c) - 45,
            close: c,
            volume: 300
        });
    }

    // 1. Live tick feed suddenly drops -8.5% to 118,056 TWICE -> hard >2.5% wall must reject BOTH ticks!
    const liveSeries = candles.map(c => ({ ...c }));
    const lastTime = liveSeries[liveSeries.length - 1].time;
    const r1 = engine.mergeLiveTickIntoAiCandles(liveSeries, '5m', { livePrice: 118056, liveTime: lastTime + 20, marketState: 'OPEN' });
    const r2 = engine.mergeLiveTickIntoAiCandles(liveSeries, '5m', { livePrice: 118060, liveTime: lastTime + 25, marketState: 'OPEN' });
    assert.equal(r1.changed, false, 'First -8.5% impossible intraday fallback tick must be rejected');
    assert.equal(r2.changed, false, 'Repeated -8.5% impossible intraday fallback tick must also be rejected');
    assert.ok(liveSeries[liveSeries.length - 1].low > 128000, `Bar low must stay clean above 128k, got ${liveSeries[liveSeries.length - 1].low}`);

    // 2. sanitizeAiCandleWicks repairs giant solid body (open: 118056, close: 128917) cleanly
    const corrupted = candles.map(c => ({ ...c }));
    corrupted.push({
        time: baseTime + 15 * 300,
        open: 118056,
        high: 128925,
        low: 118056,
        close: 128917,
        volume: 250
    });
    const repaired = engine.sanitizeAiCandleWicks(corrupted);
    assert.ok(repaired[repaired.length - 1].open > 128500, `Expected repaired open > 128500, got ${repaired[repaired.length - 1].open}`);
    assert.ok(repaired[repaired.length - 1].low > 128200, `Expected repaired low > 128200, got ${repaired[repaired.length - 1].low}`);
    assert.equal(repaired[repaired.length - 1].close, 128917);

    // 3. reconcileHistoryWithLiveCandles rejects an existing glitched bar whose low fell -8.5%
    const freshHist = candles.map(c => ({ ...c }));
    const badLive = candles.map(c => ({ ...c }));
    badLive[badLive.length - 1].low = 118056;
    const reconciled = engine.reconcileHistoryWithLiveCandles(freshHist, badLive, '5m');
    assert.ok(reconciled[reconciled.length - 1].low > 128000, 'Reconcile must not inherit glitched -8.5% live low');
});

test('computeOptionPricesForSpotLevel & buildOptionPriceScaleTicks align live CE/PE series accurately beside the chart price scale', () => {
    const { engine } = loadAiEngine();

    const goldmOc = {
        symbol: 'GOLDM',
        currency: 'INR',
        expiry: '2026-12-29',
        spotPrice: 128917,
        atmStrike: 129000,
        rows: [
            { strike: 126000, ceLtp: 4950, peLtp: 1850, isAtm: false },
            { strike: 127000, ceLtp: 4320, peLtp: 2240, isAtm: false },
            { strike: 128000, ceLtp: 3760, peLtp: 2700, isAtm: false },
            { strike: 129000, ceLtp: 3273, peLtp: 3220, isAtm: true },
            { strike: 130000, ceLtp: 2820, peLtp: 3780, isAtm: false },
            { strike: 131000, ceLtp: 2410, peLtp: 4410, isAtm: false },
            { strike: 132000, ceLtp: 2040, peLtp: 5090, isAtm: false }
        ]
    };

    // 1. At liveSpot (128,917), ATM 129,000 CE & PE match the exact live Option Chain LTP!
    const atLive = engine.computeOptionPricesForSpotLevel(128917, goldmOc, 'GOLDM_INR', 128917);
    assert.equal(atLive.activeStrike, 129000);
    assert.equal(atLive.expiryTag, '29DEC2026');
    assert.equal(atLive.isLiveOc, true);
    assert.equal(atLive.ce, 3273);
    assert.equal(atLive.pe, 3220);

    // 2. When underlying moves UP (+2,000 to 130,917), CE rises strongly & PE falls; when DOWN (-2,000 to 126,917), PE rises & CE falls
    const atUp = engine.computeOptionPricesForSpotLevel(130917, goldmOc, 'GOLDM_INR', 128917);
    const atDown = engine.computeOptionPricesForSpotLevel(126917, goldmOc, 'GOLDM_INR', 128917);
    assert.equal(atUp.ce, 4320, 'Up +2000 spot should map effK=127000 -> CE 4320');
    assert.equal(atUp.pe, 2240, 'Up +2000 spot should map effK=127000 -> PE 2240');
    assert.equal(atDown.ce, 2410, 'Down -2000 spot should map effK=131000 -> CE 2410');
    assert.equal(atDown.pe, 4410, 'Down -2000 spot should map effK=131000 -> PE 4410');

    // 3. buildOptionPriceScaleTicks generates monotonic vertical CE/PE ticks + liveRow + crosshairRow
    const topP = 136000;
    const botP = 122000;
    const paneHeight = 360;
    const priceToY = (p) => ((topP - p) / (topP - botP)) * paneHeight;
    const yToPrice = (y) => topP - (y / paneHeight) * (topP - botP);

    const scale = engine.buildOptionPriceScaleTicks({
        paneHeight,
        priceToY,
        yToPrice,
        liveSpot: 128917,
        crosshairY: priceToY(126917),
        ocData: goldmOc,
        chartSymbol: 'GOLDM_INR'
    });

    assert.ok(scale.ticks.length >= 4, `Expected >= 4 vertical ticks, got ${scale.ticks.length}`);
    assert.ok(scale.liveRow, 'liveRow must be present');
    assert.equal(scale.liveRow.ce, 3273);
    assert.equal(scale.liveRow.pe, 3220);
    assert.ok(scale.crosshairRow, 'crosshairRow must be present');
    assert.equal(scale.crosshairRow.ce, 2410);
    assert.equal(scale.crosshairRow.pe, 4410);

    // Verify strict visual monotonicity top-to-bottom: CE decreases downward, PE increases downward
    for (let i = 1; i < scale.ticks.length; i++) {
        assert.ok(scale.ticks[i].y > scale.ticks[i - 1].y, 'Ticks must be sorted top to bottom');
        assert.ok(scale.ticks[i].ce <= scale.ticks[i - 1].ce, 'CE must decrease as price goes down');
        assert.ok(scale.ticks[i].pe >= scale.ticks[i - 1].pe, 'PE must increase as price goes down');
    }

    // 4. Custom strike selection (130,000) returns exact 130,000 CE/PE at liveSpot
    const customAtLive = engine.computeOptionPricesForSpotLevel(128917, goldmOc, 'GOLDM_INR', 128917, 130000);
    assert.equal(customAtLive.activeStrike, 130000);
    assert.equal(customAtLive.ce, 2820);
    assert.equal(customAtLive.pe, 3780);

    // 5. Stale/illiquid BSE SENSEX deep-ITM Call print (720.1 < ATM 794.7) must NEVER flatten CE ladder above spot
    const staleSensexOc = {
        symbol: 'SENSEX',
        currency: 'INR',
        expiry: '2026-12-17',
        spotPrice: 83839.77,
        atmStrike: 83800,
        rows: [
            { strike: 83300, ceLtp: 720.1, peLtp: 340.0, isAtm: false },
            { strike: 83500, ceLtp: 720.1, peLtp: 440.0, isAtm: false },
            { strike: 83800, ceLtp: 794.7, peLtp: 610.0, isAtm: true },
            { strike: 84000, ceLtp: 675.0, peLtp: 760.0, isAtm: false }
        ]
    };
    const sxAtLive = engine.computeOptionPricesForSpotLevel(83839.77, staleSensexOc, '^BSESN', 83839.77);
    const sxUp500 = engine.computeOptionPricesForSpotLevel(84339.77, staleSensexOc, '^BSESN', 83839.77);
    const sxUp1000 = engine.computeOptionPricesForSpotLevel(84839.77, staleSensexOc, '^BSESN', 83839.77);
    assert.equal(sxAtLive.ce, 794.7);
    assert.ok(sxUp500.ce > sxAtLive.ce + 220, `SENSEX CE at +500 spot must rise strongly above ATM 794.7, got ${sxUp500.ce}`);
    assert.ok(sxUp1000.ce > sxUp500.ce + 250, `SENSEX CE at +1000 spot must rise strictly above +500 level, got ${sxUp1000.ce}`);
});

test('eliminates consecutive flat-ceiling giant candles & giant unconfirmed upper wick while preserving genuine breakouts', () => {
    const { engine } = loadAiEngine();
    const baseTime = 1796900000;
    const baseSeries = [];
    // 14 normal 5m Silver Mini candles around ~156,000 with ~180 pt ranges
    for (let i = 0; i < 14; i++) {
        const o = 156000 + (i % 3) * 35 - (i % 2) * 20;
        const c = o + (i % 2 === 0 ? 75 : -65);
        baseSeries.push({
            time: baseTime + i * 300,
            open: o,
            high: Math.max(o, c) + 55,
            low: Math.min(o, c) - 55,
            close: c,
            volume: 280
        });
    }

    // Exact 4-bar flat-ceiling defect from user screenshot:
    // Bar N-3: green body at bottom + giant green upper wick up to fake ceiling Y = 157,950 (+1.2%)
    // Bar N-2: giant solid red tower from open=157,950 down to close=156,050
    // Bar N-1: second consecutive giant solid red tower from open=157,950 down to close=156,010
    // Bar N: normal red candle at bottom
    const ceilingY = 157950;
    const corrupted = baseSeries.map(c => ({ ...c }));
    corrupted.push(
        { time: baseTime + 14 * 300, open: 156000, high: ceilingY, low: 155960, close: 156120, volume: 260 },
        { time: baseTime + 15 * 300, open: ceilingY, high: ceilingY, low: 156020, close: 156050, volume: 290 },
        { time: baseTime + 16 * 300, open: ceilingY, high: ceilingY, low: 155980, close: 156010, volume: 310 },
        { time: baseTime + 17 * 300, open: 156010, high: 156040, low: 155890, close: 155920, volume: 240 }
    );

    // 1. sanitizeAiCandleWicks repairs BOTH red towers AND clamps Bar N-3's giant upper wick
    const cleaned = engine.sanitizeAiCandleWicks(corrupted);
    assert.equal(cleaned.length, corrupted.length);
    for (let idx = 14; idx <= 17; idx++) {
        const b = cleaned[idx];
        assert.ok(b.high < 156600, `Bar #${idx} high (${b.high}) must be clamped cleanly below fake ceiling ${ceilingY}`);
        assert.ok(b.open < 156600, `Bar #${idx} open (${b.open}) must stay near real trading range`);
        assert.ok(b.high - b.low < 700, `Bar #${idx} range (${b.high - b.low}) must stay proportional to neighbors`);
    }

    // 2. reconcileHistoryWithLiveCandles rejects stale scale-shifted tail bars & anchors rolled live opens
    const fetched = baseSeries.map(c => ({ ...c }));
    const staleLive = baseSeries.map(c => ({ ...c }));
    staleLive[staleLive.length - 1] = {
        ...staleLive[staleLive.length - 1],
        high: ceilingY // glitched overlap high
    };
    staleLive.push(
        { time: baseTime + 14 * 300, open: ceilingY, high: ceilingY, low: 155980, close: 156060, volume: 80 },
        { time: baseTime + 15 * 300, open: ceilingY, high: ceilingY, low: 155950, close: 156020, volume: 70 }
    );
    const reconciled = engine.reconcileHistoryWithLiveCandles(fetched, staleLive, '5m');
    for (const b of reconciled.slice(-4)) {
        assert.ok(b.high < 156600, `Reconciled tail high (${b.high}) must not inherit fake ceiling ${ceilingY}`);
        assert.ok(b.open < 156600, `Reconciled tail open (${b.open}) must anchor cleanly to previous close`);
    }

    // 3. Genuine multi-bar rally where adjacent bodies actually climb and stay higher IS preserved
    const genuine = baseSeries.map(c => ({ ...c }));
    genuine.push(
        { time: baseTime + 14 * 300, open: 156050, high: 156480, low: 156030, close: 156440, volume: 500 },
        { time: baseTime + 15 * 300, open: 156440, high: 156880, low: 156400, close: 156850, volume: 560 },
        { time: baseTime + 16 * 300, open: 156850, high: 157250, low: 156810, close: 157200, volume: 540 }
    );
    const genuineCleaned = engine.sanitizeAiCandleWicks(genuine);
    assert.equal(genuineCleaned[14].close, 156440);
    assert.equal(genuineCleaned[15].close, 156850);
    assert.equal(genuineCleaned[16].close, 157200);
    assert.ok(genuineCleaned[16].high >= 157200, 'Genuine sustained rally high must be preserved');
});

test('resolvePaneIndicators, extractSavedCandleIndicatorSelection & PIVOT series enable per-screen custom and My Picks indicators', () => {
    const { engine } = loadAiEngine();

    // 1. normalizeOptionalIndicators & resolvePaneIndicators allow global default vs per-pane custom override
    const globalFlags = engine.normalizeOptionalIndicators({ emaCross: true, vwap: true });
    assert.deepEqual({ ...globalFlags }, {
        emaCross: true,
        supertrend: false,
        vwap: true,
        bb: false,
        pivot: false,
        volume: false
    });

    const paneDefault = engine.resolvePaneIndicators(globalFlags, null);
    assert.deepEqual({ ...paneDefault }, { ...globalFlags }, 'Pane without custom override inherits global flags');

    const panePartial = engine.resolvePaneIndicators(globalFlags, { pivot: true });
    assert.deepEqual({ ...panePartial }, {
        emaCross: true,
        supertrend: false,
        vwap: true,
        bb: false,
        pivot: true,
        volume: false
    }, 'Partial custom override adds/overrides only specified keys while inheriting unspecified global flags');

    const paneCustom = engine.resolvePaneIndicators(globalFlags, {
        emaCross: false,
        supertrend: true,
        vwap: false,
        bb: false,
        pivot: true,
        volume: true
    });
    assert.deepEqual({ ...paneCustom }, {
        emaCross: false,
        supertrend: true,
        vwap: false,
        bb: false,
        pivot: true,
        volume: true
    }, 'Full per-pane custom selection operates independently of global flags');

    // 2. extractSavedCandleIndicatorSelection maps Candle Chart config (including vol -> volume) cleanly
    const fromCandleFlags = engine.extractSavedCandleIndicatorSelection({
        emaCross: true,
        supertrend: false,
        vwap: true,
        bb: true,
        vol: true,
        pivot: true
    });
    assert.deepEqual({ ...fromCandleFlags }, {
        emaCross: true,
        supertrend: false,
        vwap: true,
        bb: true,
        pivot: true,
        volume: true
    });

    // Empty object safely defaults all 6 keys to false
    assert.deepEqual({ ...engine.extractSavedCandleIndicatorSelection({}) }, {
        emaCross: false,
        supertrend: false,
        vwap: false,
        bb: false,
        pivot: false,
        volume: false
    });

    // 3. PIVOT indicator builds R3/R2/R1/P/S1/S2/S3 price lines only when enabled
    const candles = makeTrendingConfluenceCandles(90, 24000);
    const analysis = engine.generateAiChartSignals(candles, {
        symbol: '^NSEI',
        interval: '5m',
        minProfitPts: 25,
        maxProfitPts: 50,
        decimals: 2,
        useLocalStorage: false
    });

    const pivotOff = engine.buildOptionalIndicatorSeriesData(candles, analysis.indicators, { pivot: false });
    assert.deepEqual([...pivotOff.pivots], []);

    const pivotOn = engine.buildOptionalIndicatorSeriesData(candles, analysis.indicators, { pivot: true });
    assert.equal(pivotOn.pivots.length, 7);
    assert.deepEqual(Array.from(pivotOn.pivots, p => p.title), ['R3', 'R2', 'R1', 'P', 'S1', 'S2', 'S3']);
    assert.ok(pivotOn.pivots.every(p => Number.isFinite(p.price) && p.price > 0));
});

test('computeDynamicTargetPlan & buildOptionSuggestionPlan produce unique setup-specific Points Targeted instead of fixed 270-479 / 27-48 constants', () => {
    const { engine } = loadAiEngine();

    const liveSilvermOc = {
        symbol: 'SILVERM',
        currency: 'INR',
        expiry: '2026-12-28',
        spotPrice: 161100,
        atmStrike: 161000,
        rows: [
            { strike: 160500, ceLtp: 7050, peLtp: 6420, isAtm: false },
            { strike: 161000, ceLtp: 6800, peLtp: 6697, isAtm: true },
            { strike: 161500, ceLtp: 6540, peLtp: 6975, isAtm: false }
        ]
    };

    // Setup A: Modest Low Buy — small body, muted volume (0.85x), high RSI (69), tight pivot resistance (220 pts)
    const modestTarget = engine.computeDynamicTargetPlan({
        candle: { open: 161020, high: 161190, low: 160990, close: 161105 },
        direction: 'BUY',
        scored: {
            bullScore: 68,
            effAtr: 185,
            curEr: 0.25,
            curRsi: 69,
            bodyRatio: 0.425,
            closePos: 0.575,
            upperWickRatio: 0.425,
            lowerWickRatio: 0.15,
            hasRealVol: true,
            volRatio: 0.85,
            stDistAtr: 1.9,
            isBullFlip: false
        },
        bestScore: 68,
        effAtr: 185,
        bbUp: 161310,
        bbLo: 160600,
        bbRoom: 205,
        pivotRoom: 220,
        minProfitPts: 500,
        maxProfitPts: 1000,
        decimals: 0
    });

    // Setup B: Explosive Strong Buy — full-body marubozu candle, 2.2x institutional volume surge, ST flip, wide Pivot/BB/RSI runway
    const explosiveTarget = engine.computeDynamicTargetPlan({
        candle: { open: 160780, high: 161240, low: 160760, close: 161225 },
        direction: 'BUY',
        scored: {
            bullScore: 91,
            effAtr: 390,
            curEr: 0.56,
            curRsi: 54,
            bodyRatio: 0.927,
            closePos: 0.968,
            upperWickRatio: 0.031,
            lowerWickRatio: 0.041,
            hasRealVol: true,
            volRatio: 2.2,
            stDistAtr: 0.9,
            isBullFlip: true
        },
        bestScore: 91,
        effAtr: 390,
        bbUp: 162100,
        bbLo: 160300,
        bbRoom: 875,
        pivotRoom: 940,
        minProfitPts: 500,
        maxProfitPts: 1000,
        decimals: 0
    });

    // Spot target ranges must stay within band [500, 1000] and differ meaningfully by setup quality
    assert.ok(modestTarget.tgt1Pts >= 500 && modestTarget.tgt1Pts <= 1000);
    assert.ok(explosiveTarget.tgt1Pts >= 500 && explosiveTarget.tgt1Pts <= 1000);
    assert.ok(explosiveTarget.tgt1Pts > modestTarget.tgt1Pts + 120,
        `Explosive setup Tgt1 (${explosiveTarget.tgt1Pts}) must exceed modest setup (${modestTarget.tgt1Pts}) by >120 pts`);
    assert.ok(explosiveTarget.tgt2Pts > modestTarget.tgt2Pts + 140,
        `Explosive setup Tgt2 (${explosiveTarget.tgt2Pts}) must exceed modest setup (${modestTarget.tgt2Pts}) by >140 pts`);

    // Verify option Points Targeted also varies dynamically (neither stuck at 270–479!)
    const modestPlan = engine.buildOptionSuggestionPlan({
        id: 'MODEST_BUY',
        direction: 'BUY',
        strengthScore: 68,
        movePotential: modestTarget.movePotential,
        entry: 161105,
        tgt1: 161105 + modestTarget.tgt1Pts,
        tgt2: 161105 + modestTarget.tgt2Pts,
        sl1: 160680,
        sl2: 160350
    }, liveSilvermOc, 'SILVERM_INR', 'SILVERM');

    const explosivePlan = engine.buildOptionSuggestionPlan({
        id: 'EXPLOSIVE_BUY',
        direction: 'BUY',
        strengthScore: 91,
        movePotential: explosiveTarget.movePotential,
        entry: 161225,
        tgt1: 161225 + explosiveTarget.tgt1Pts,
        tgt2: 161225 + explosiveTarget.tgt2Pts,
        sl1: 160740,
        sl2: 160320
    }, liveSilvermOc, 'SILVERM_INR', 'SILVERM');

    assert.notEqual(`${modestPlan.optPts1}-${modestPlan.optPts2}`, `${explosivePlan.optPts1}-${explosivePlan.optPts2}`,
        'Distinct market conditions must produce distinct Points Targeted ranges');
    assert.ok(explosivePlan.optPts1 > modestPlan.optPts1 + 80,
        `Explosive option Tgt1 (${explosivePlan.optPts1}) must clearly exceed modest (${modestPlan.optPts1})`);
    assert.ok(explosivePlan.optPts2 > modestPlan.optPts2 + 120,
        `Explosive option Tgt2 (${explosivePlan.optPts2}) must clearly exceed modest (${modestPlan.optPts2})`);

    // End-to-end check: generateAiChartSignals over varied Nifty candles emits distinct profitPts across signals (never constant 50 / 82.5)
    const variedNiftyCandles = [];
    let t = 1710000000;
    let p = 24000;
    for (let i = 0; i < 180; i++) {
        let delta = 0;
        let vol = 1500;
        if (i < 35) {
            delta = -24 + Math.sin(i) * 4;
            vol = 1800;
        } else if (i < 75) {
            delta = 26 + (i % 4) * 3;
            vol = 2100 + (i - 35) * 20;
        } else if (i < 110) {
            delta = -34 - (i % 3) * 6;
            vol = 3600 + (i - 75) * 40;
        } else {
            delta = 46 + (i % 5) * 5;
            vol = 5200 + (i - 110) * 60;
        }
        const open = p;
        const close = p + delta;
        const high = Math.max(open, close) + 12;
        const low = Math.min(open, close) - 10;
        variedNiftyCandles.push({ time: t + i * 300, open, high, low, close, volume: vol });
        p = close;
    }
    const niftyRes = engine.generateAiChartSignals(variedNiftyCandles, {
        symbol: '^NSEI',
        interval: '5m',
        minProfitPts: 50,
        maxProfitPts: 100,
        decimals: 2,
        useLocalStorage: false
    });
    assert.ok(niftyRes.signals.length >= 2, `Expected >=2 signals on varied multi-regime chart, got ${niftyRes.signals.length}`);
    const uniqueRanges = new Set(niftyRes.signals.map(s => `${s.profitPts}|${s.profitPts2}`));
    assert.ok(uniqueRanges.size >= 2, `Signals across distinct volume/candle regimes must not share identical targets, got ${Array.from(uniqueRanges).join(', ')}`);

    // Basis/historical-swing guard: when historical signal spot (148,000) is >5% below live OC spot (161,100),
    // option Points Targeted must still derive from the actual 640-900 pt move — NOT the 13,100 pt spot gap!
    const basisSnappedPlan = engine.buildOptionSuggestionPlan({
        id: 'HIST_SILVER_BUY',
        direction: 'BUY',
        strengthScore: 79,
        movePotential: 0.46,
        entry: 148000,
        tgt1: 148640,
        tgt2: 148900,
        sl1: 147480,
        sl2: 147100,
        profitPts: 640,
        profitPts2: 900,
        riskPts1: 520,
        riskPts: 900
    }, liveSilvermOc, 'SILVER_INR', 'SILVER');
    assert.ok(basisSnappedPlan.optPts1 >= 250 && basisSnappedPlan.optPts1 <= 520,
        `Basis-snapped historical Silver optPts1 must reflect 640 pt move, got ${basisSnappedPlan.optPts1}`);
    assert.ok(basisSnappedPlan.optPts2 > basisSnappedPlan.optPts1 && basisSnappedPlan.optPts2 <= 750,
        `Basis-snapped historical Silver optPts2 must reflect 900 pt move, got ${basisSnappedPlan.optPts2}`);
});

test('computeCandleAtmOptionOhlc returns accurate ATM Call & Put Open/High/Low/Close prices for any hovered candle', () => {
    const { engine } = loadAiEngine();

    const niftyOc = {
        symbol: 'NIFTY',
        currency: 'INR',
        expiry: '2026-12-15',
        spotPrice: 25719.45,
        atmStrike: 25700,
        rows: [
            { strike: 25650, ceLtp: 215.2, peLtp: 112.4, isAtm: false },
            { strike: 25700, ceLtp: 180.7, peLtp: 137.3, isAtm: true },
            { strike: 25750, ceLtp: 151.1, peLtp: 165.8, isAtm: false }
        ]
    };

    // 1. Live NIFTY green candle closing at exact OC spot (25719.45) -> ATM 25,700 CE & PE Close match OC LTP
    const liveBar = { open: 25695, high: 25748, low: 25680, close: 25719.45 };
    const liveOhlc = engine.computeCandleAtmOptionOhlc(liveBar, niftyOc, '^NSEI', 25719.45, 'NIFTY');
    assert.equal(liveOhlc.atmStrike, 25700);
    assert.equal(liveOhlc.ceLabel, 'NIFTY 25,700 CE');
    assert.equal(liveOhlc.peLabel, 'NIFTY 25,700 PE');
    assert.equal(liveOhlc.expiryTag, '15DEC2026');
    assert.equal(liveOhlc.isLiveOc, true);
    assert.equal(liveOhlc.ce.close, 180.7);
    assert.equal(liveOhlc.pe.close, 137.3);
    assert.ok(liveOhlc.ce.low <= liveOhlc.ce.open && liveOhlc.ce.open <= liveOhlc.ce.close && liveOhlc.ce.close <= liveOhlc.ce.high,
        'CE OHLC on bullish candle must satisfy low <= open <= close <= high');
    assert.ok(liveOhlc.pe.low <= liveOhlc.pe.close && liveOhlc.pe.close <= liveOhlc.pe.open && liveOhlc.pe.open <= liveOhlc.pe.high,
        'PE OHLC on bullish candle must move inversely (low <= close <= open <= high)');
    assert.ok(liveOhlc.ce.diff > 0 && liveOhlc.pe.diff < 0);

    // 2. Earlier NIFTY candle trading around 25,920 -> ATM snaps to 25,900 (ATM when that candle formed!)
    const histBar = { open: 25895, high: 25945, low: 25885, close: 25920 };
    const histOhlc = engine.computeCandleAtmOptionOhlc(histBar, niftyOc, '^NSEI', 25719.45, 'NIFTY');
    assert.equal(histOhlc.atmStrike, 25900);
    assert.equal(histOhlc.ceLabel, 'NIFTY 25,900 CE');
    assert.equal(histOhlc.peLabel, 'NIFTY 25,900 PE');
    assert.ok(histOhlc.ce.close > 150 && histOhlc.ce.close < 220, `Historical ATM CE should stay ATM-calibrated, got ${histOhlc.ce.close}`);
    assert.ok(histOhlc.pe.close > 110 && histOhlc.pe.close < 180, `Historical ATM PE should stay ATM-calibrated, got ${histOhlc.pe.close}`);
    assert.ok(histOhlc.ce.low <= Math.min(histOhlc.ce.open, histOhlc.ce.close) && histOhlc.ce.high >= Math.max(histOhlc.ce.open, histOhlc.ce.close));
    assert.ok(histOhlc.pe.low <= Math.min(histOhlc.pe.open, histOhlc.pe.close) && histOhlc.pe.high >= Math.max(histOhlc.pe.open, histOhlc.pe.close));

    // 3. Bearish MCX SILVERM candle -> CE drops while PE rises sharply
    const silvermOc = {
        symbol: 'SILVERM',
        currency: 'INR',
        expiry: '2026-12-28',
        spotPrice: 161100,
        atmStrike: 161000,
        rows: [
            { strike: 160000, ceLtp: 7320, peLtp: 6180, isAtm: false },
            { strike: 161000, ceLtp: 6800, peLtp: 6697, isAtm: true },
            { strike: 162000, ceLtp: 6290, peLtp: 7240, isAtm: false }
        ]
    };
    const bearSilverBar = { open: 161240, high: 161360, low: 160720, close: 160840 };
    const silverOhlc = engine.computeCandleAtmOptionOhlc(bearSilverBar, silvermOc, 'SILVERM_INR', 161100, 'SILVERM');
    assert.equal(silverOhlc.atmStrike, 161000);
    assert.equal(silverOhlc.optDecimals, 0);
    assert.ok(silverOhlc.ce.diff < 0, 'CE must finish negative on red Silver Mini candle');
    assert.ok(silverOhlc.pe.diff > 0, 'PE must finish positive on red Silver Mini candle');
    assert.ok(silverOhlc.pe.high >= silverOhlc.pe.close && silverOhlc.pe.open >= silverOhlc.pe.low);

    // 4. Far-month futures chart (>5% basis over live OC) translates seamlessly to active OC strike
    const farFutBar = { open: 173240, high: 173360, low: 172720, close: 172840 };
    const farOhlc = engine.computeCandleAtmOptionOhlc(farFutBar, silvermOc, 'SILVERM_INR', 173100, 'SILVERM');
    assert.equal(farOhlc.atmStrike, 161000);
    assert.ok(farOhlc.pe.close > 6500 && farOhlc.pe.close < 7500);
});

test('resolveStampedCandleAtmOptionOhlc permanently freezes closed candles and exports exact Grid 2x2 defaults', () => {
    const { engine } = loadAiEngine();
    assert.deepEqual(
        Array.from(engine.GRID_DEFAULT_SYMBOLS),
        ['SENSEX', 'NIFTY', 'SILVERM', 'GOLDM'],
        'Grid (2x2) default panes must be Top-Left SENSEX, Top-Right NIFTY, Bottom-Left SILVERM, Bottom-Right GOLDM'
    );

    engine.clearCandleOptionStamps();
    const key = engine.buildCandleOptStampCacheKey({ chartSymbol: '^NSEI', interval: '5m', expiry: '2026-12-15' });
    const stampMap = engine.loadCandleOptionStampMap(key);

    const ocAtStamp = {
        symbol: 'NIFTY',
        currency: 'INR',
        expiry: '2026-12-15',
        spotPrice: 25650,
        atmStrike: 25650,
        rows: [
            { strike: 25600, ceLtp: 192.0, peLtp: 112.0, isAtm: false },
            { strike: 25650, ceLtp: 155.4, peLtp: 146.4, isAtm: true },
            { strike: 25700, ceLtp: 121.0, peLtp: 185.0, isAtm: false }
        ]
    };

    const closedBar = { time: 1796960700, open: 25590.35, high: 25645.75, low: 25551.55, close: 25637.70 };
    const first = engine.resolveStampedCandleAtmOptionOhlc({
        bar: closedBar,
        barTimeSec: closedBar.time,
        stampMap,
        stampStorageKey: key,
        ocData: ocAtStamp,
        chartSymbol: '^NSEI',
        liveSpot: 25650,
        ocSymbol: 'NIFTY',
        isClosedBar: true,
        persist: true
    });
    assert.ok(first.stampedOhlc, 'Should stamp closed candle ATM Call & Put OHLC');
    assert.equal(first.stampedOhlc.locked, true);

    // Later live market moves +250 pts and Option Chain prices completely change!
    const ocMuchLater = {
        symbol: 'NIFTY',
        currency: 'INR',
        expiry: '2026-12-15',
        spotPrice: 25900,
        atmStrike: 25900,
        rows: [
            { strike: 25650, ceLtp: 340.0, peLtp: 48.0, isAtm: false },
            { strike: 25900, ceLtp: 148.0, peLtp: 138.0, isAtm: true }
        ]
    };

    const second = engine.resolveStampedCandleAtmOptionOhlc({
        bar: closedBar,
        barTimeSec: closedBar.time,
        stampMap,
        stampStorageKey: key,
        ocData: ocMuchLater,
        chartSymbol: '^NSEI',
        liveSpot: 25900,
        ocSymbol: 'NIFTY',
        isClosedBar: true,
        persist: true
    });
    assert.equal(second.didStamp, false, 'Already-stamped closed candle must NOT re-compute');
    assert.deepEqual(second.stampedOhlc.ce, first.stampedOhlc.ce, 'Stamped closed candle CE O/H/L/C must stay 100% fixed');
    assert.deepEqual(second.stampedOhlc.pe, first.stampedOhlc.pe, 'Stamped closed candle PE O/H/L/C must stay 100% fixed');

    // Active forming candle: Open locks on start, High/Low expand monotonically, then freeze permanently upon close
    const liveKey = engine.buildCandleOptStampCacheKey({ chartSymbol: 'SILVERM_INR', interval: '5m', expiry: '2026-12-28' });
    const liveMap = engine.loadCandleOptionStampMap(liveKey);
    const silverOc1 = {
        symbol: 'SILVERM',
        currency: 'INR',
        expiry: '2026-12-28',
        spotPrice: 161000,
        atmStrike: 161000,
        rows: [
            { strike: 160000, ceLtp: 7350, peLtp: 6150 },
            { strike: 161000, ceLtp: 6800, peLtp: 6700, isAtm: true },
            { strike: 162000, ceLtp: 6250, peLtp: 7250 }
        ]
    };
    const formingT = 1796961000;
    const tick1 = engine.resolveStampedCandleAtmOptionOhlc({
        bar: { time: formingT, open: 161000, high: 161100, low: 160950, close: 161100 },
        barTimeSec: formingT,
        stampMap: liveMap,
        stampStorageKey: liveKey,
        ocData: silverOc1,
        chartSymbol: 'SILVERM_INR',
        liveSpot: 161100,
        ocSymbol: 'SILVERM',
        isClosedBar: false,
        persist: false
    });
    const stampedOpenCe = tick1.stampedOhlc.ce.open;
    const stampedOpenPe = tick1.stampedOhlc.pe.open;
    const peakHighCe = tick1.stampedOhlc.ce.high;

    // Even if spot drops later in the same candle and far-month basis shifts, Open & intraday peak stay intact
    const tick2 = engine.resolveStampedCandleAtmOptionOhlc({
        bar: { time: formingT, open: 161000, high: 161100, low: 160600, close: 160700 },
        barTimeSec: formingT,
        stampMap: liveMap,
        stampStorageKey: liveKey,
        ocData: { ...silverOc1, spotPrice: 160700 },
        chartSymbol: 'SILVERM_INR',
        liveSpot: 160700,
        ocSymbol: 'SILVERM',
        isClosedBar: false,
        persist: false
    });
    assert.equal(tick2.stampedOhlc.ce.open, stampedOpenCe, 'Forming candle CE Open remains fixed');
    assert.equal(tick2.stampedOhlc.pe.open, stampedOpenPe, 'Forming candle PE Open remains fixed');
    assert.ok(tick2.stampedOhlc.ce.high >= peakHighCe, 'Forming candle CE High preserves earlier intraday peak');

    // Now the candle closes -> freezes forever with its observed Open/High/Low
    const finalized = engine.resolveStampedCandleAtmOptionOhlc({
        bar: { time: formingT, open: 161000, high: 161100, low: 160600, close: 160700 },
        barTimeSec: formingT,
        stampMap: liveMap,
        stampStorageKey: liveKey,
        ocData: silverOc1,
        chartSymbol: 'SILVERM_INR',
        liveSpot: 162500,
        ocSymbol: 'SILVERM',
        isClosedBar: true,
        persist: true
    });
    assert.equal(finalized.stampedOhlc.locked, true);
    assert.equal(finalized.stampedOhlc.ce.open, stampedOpenCe);
    assert.ok(finalized.stampedOhlc.ce.high >= peakHighCe);
});

test('GOLDM Hover HUD OHLC & Suggestion Window guarantee exact strike & Entry Price parity even after old 1000-step stamps', () => {
    const { engine } = loadAiEngine();
    engine.clearCandleOptionStamps();

    const candle0310 = {
        time: 1796938800,
        open: 125797,
        high: 125848,
        low: 125675,
        close: 125712
    };

    const goldmLiveOc = {
        symbol: 'GOLDM',
        currency: 'INR',
        expiry: '2026-12-29',
        spotPrice: 125300,
        atmStrike: 125500,
        rows: [
            { strike: 124500, ceLtp: 3778, peLtp: 2965, isAtm: false },
            { strike: 125000, ceLtp: 3501, peLtp: 3192.5, isAtm: false },
            { strike: 125500, ceLtp: 3240, peLtp: 3422.5, isAtm: true },
            { strike: 126000, ceLtp: 2979.5, peLtp: 3673, isAtm: false }
        ]
    };

    // Even BEFORE live OC arrives, GOLDM fallback step must already be 500 -> 1,25,500 (never 1,26,000!)
    assert.equal(engine.getOptionStrikeStep('GOLDM_INR', null, 125712), 500);

    // Seed a legacy pre-fix 1000-step stale stamp in map at 1,26,000 PE = ₹3,890
    const key = engine.buildCandleOptStampCacheKey({ chartSymbol: 'GOLDM_INR', interval: '5m', expiry: '2026-12-29' });
    const stampMap = engine.loadCandleOptionStampMap(key);
    stampMap.set(candle0310.time, {
        barTimeSec: candle0310.time,
        barO: 125797,
        barH: 125848,
        barL: 125675,
        barC: 125712,
        atmStrike: 126000,
        isLiveOc: true,
        locked: true,
        isClosed: true,
        optDecimals: 0,
        ce: { open: 3522, high: 3555, low: 3442, close: 3466, diff: -56 },
        pe: { open: 3850, high: 3920, low: 3810, close: 3890, diff: 40 }
    });

    // When resolved with live 500-step GOLDM OC, stale legacy stamp upgrades cleanly to 1,25,500
    const res = engine.resolveStampedCandleAtmOptionOhlc({
        bar: candle0310,
        barTimeSec: candle0310.time,
        stampMap,
        stampStorageKey: key,
        ocData: goldmLiveOc,
        chartSymbol: 'GOLDM_INR',
        liveSpot: 125300,
        ocSymbol: 'GOLDM',
        isClosedBar: true,
        persist: true
    });
    assert.ok(res.stampedOhlc);
    assert.equal(res.stampedOhlc.atmStrike, 125500);
    assert.equal(res.stampedOhlc.strikeStep, 500);
    assert.ok(res.stampedOhlc.pe.close >= res.stampedOhlc.pe.low && res.stampedOhlc.pe.close <= res.stampedOhlc.pe.high);

    const plan = engine.buildOptionSuggestionPlan(
        { id: 'AI_SELL_0310', direction: 'SELL', entry: 125712, tgt1: 125100, tgt2: 124750, sl1: 126150, sl2: 126500 },
        goldmLiveOc,
        'GOLDM_INR',
        'GOLDM',
        res.stampedOhlc.pe.close,
        candle0310.close,
        res.stampedOhlc.atmStrike
    );
    assert.equal(plan.contractLabel, 'GOLDM 1,25,500 PE');
    assert.equal(plan.optEntry, res.stampedOhlc.pe.close, 'Suggestion Entry Price must exactly equal hovered candle stamped PE Close');
    assert.ok(plan.optEntry >= res.stampedOhlc.pe.low && plan.optEntry <= res.stampedOhlc.pe.high);
});

test('computeOutcomeLeaderConnector creates separated card-to-outcome-candle lines for TARGET_HIT & SL_HIT', () => {
    const { engine } = loadAiEngine();

    // 1. Card above candle -> connects bottom edge of card to top of outcome candle, offset from entryX
    const targetConn = engine.computeOutcomeLeaderConnector({
        boxLeft: 180,
        boxTop: 20,
        boxW: 250,
        boxH: 130,
        outX: 280,
        outHighY: 210,
        outLowY: 245,
        outPriceY: 214,
        entryX: 276,
        paneW: 700,
        paneH: 420
    });
    assert.ok(targetConn, 'Outcome connector must be returned for visible outcome candle');
    assert.equal(targetConn.y1, 150, 'Anchor on bottom edge of card above candle');
    assert.equal(targetConn.x2, 280);
    assert.equal(targetConn.y2, 208, 'Target arrow lands cleanly above outcome candle top');
    assert.ok(Math.abs(targetConn.x1 - 276) >= 8, 'Outcome anchor shifts away from entry anchor to avoid overlapping lines');

    // 2. Card below candle -> connects top edge of card to bottom of SL candle
    const slConn = engine.computeOutcomeLeaderConnector({
        boxLeft: 200,
        boxTop: 260,
        boxW: 220,
        boxH: 120,
        outX: 340,
        outHighY: 110,
        outLowY: 155,
        outPriceY: 150,
        entryX: 240,
        paneW: 700,
        paneH: 420
    });
    assert.ok(slConn);
    assert.equal(slConn.y1, 260);
    assert.equal(slConn.y2, 157);

    // 3. Off-screen outcome candle -> returns null instead of clipped artifact
    assert.equal(engine.computeOutcomeLeaderConnector({
        boxLeft: 100, boxTop: 20, boxW: 220, boxH: 120,
        outX: 745, outHighY: 180, outLowY: 220, outPriceY: 190,
        entryX: 200, paneW: 700, paneH: 420
    }), null);
});




