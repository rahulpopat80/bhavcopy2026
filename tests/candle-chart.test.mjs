import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
    isPriceScaleConsistent,
    sanitizeCandleSeriesOutliers,
    resolveInrMetalScaling
} from '../api/chart-guard.js';

function loadRfTvChartsExports() {
    const code = fs.readFileSync(new URL('../rf-tradingview-charts.js', import.meta.url), 'utf8');
    const sandbox = {
        window: {},
        document: {
            documentElement: { getAttribute: () => 'dark' }
        },
        localStorage: { getItem: () => null, setItem: () => {} },
        Intl,
        Math,
        Number,
        Array,
        Object,
        Map,
        Set,
        Date,
        JSON,
        String,
        Boolean,
        console
    };
    vm.runInNewContext(code, sandbox);
    return sandbox.window.RfTvCharts;
}

test('isPriceScaleConsistent rejects USD-vs-INR unit spikes and accepts normal moves', () => {
    assert.equal(isPriceScaleConsistent(158763, 45.4), false);
    assert.equal(isPriceScaleConsistent(45.4, 158763), false);
    assert.equal(isPriceScaleConsistent(160250, 160209), true);
    assert.equal(isPriceScaleConsistent(45.65, 45.4), true);
    assert.equal(isPriceScaleConsistent(0, 45.4), false);
    assert.equal(isPriceScaleConsistent(-10, 45.4), false);
});

test('sanitizeCandleSeriesOutliers neutralizes a corrupt USD->INR spike candle', () => {
    const baseTime = 1796600000;
    const candles = [
        { time: baseTime, open: 45.1, high: 45.4, low: 45.0, close: 45.3, volume: 100 },
        { time: baseTime + 300, open: 45.3, high: 45.6, low: 45.2, close: 45.5, volume: 120 },
        { time: baseTime + 600, open: 45.5, high: 45.7, low: 45.3, close: 45.4, volume: 110 },
        { time: baseTime + 900, open: 45.4, high: 45.6, low: 45.3, close: 45.4, volume: 90 },
        // Corrupt live bar exactly like the bug screenshot: O:45.40 H:158800 L:45.40 C:158763
        { time: baseTime + 1200, open: 45.4, high: 158800, low: 45.4, close: 158763, volume: 50 }
    ];

    const cleaned = sanitizeCandleSeriesOutliers(candles);
    assert.equal(cleaned.length, 5);
    const last = cleaned[cleaned.length - 1];
    assert.ok(last.high < 60, `Expected corrupt high 158800 to be clamped, got ${last.high}`);
    assert.ok(last.close < 60, `Expected corrupt close 158763 to be clamped, got ${last.close}`);
});

test('resolveInrMetalScaling scales SILVER_INR and GOLD_INR cleanly even when MCX and TV FX fail', () => {
    // Case 1: MCX direct failed, TV FX failed, but live-market snapshot has silver INR + prevClose
    const silverScaled = resolveInrMetalScaling({
        symbol: 'SILVER_INR',
        comexRef: 45.37,
        mcxRes: null,
        snapItem: { price: 160209, prevClose: 163730 },
        liveFxPrice: null,
        snapUsdInrPrice: 92.7,
        yahooFxPrice: null,
        metaPrevClose: 46.123
    });
    assert.ok(silverScaled.scaleFactor > 3000 && silverScaled.scaleFactor < 4000);
    assert.equal(silverScaled.livePrice, 160209);
    assert.equal(silverScaled.prevClose, 163730);

    // Case 2: GOLD_INR with MCX live price but missing MCX prevClose -> scales metaPrevClose to INR (never returns 3783 USD!)
    const goldScaled = resolveInrMetalScaling({
        symbol: 'GOLD_INR',
        comexRef: 3782.7,
        mcxRes: { price: 128783, prevClose: null },
        snapItem: null,
        liveFxPrice: 92.7,
        snapUsdInrPrice: null,
        yahooFxPrice: null,
        metaPrevClose: 3783.3
    });
    assert.equal(goldScaled.livePrice, 128783);
    assert.ok(goldScaled.prevClose > 100000, `Expected INR prevClose, got ${goldScaled.prevClose}`);
});

test('computeStampCardPlacement anchors BUY closely below candle, SELL closely above, with thin leader line & zero overlap', () => {
    const RfTvCharts = loadRfTvChartsExports();
    assert.equal(typeof RfTvCharts.computeStampCardPlacement, 'function');

    const placedBoxes = [];
    // CALL BUY on a mid-chart candle
    const callPlacement = RfTvCharts.computeStampCardPlacement({
        x: 420,
        highY: 180,
        lowY: 210,
        entryY: 205,
        cardW: 150,
        cardH: 62,
        paneW: 900,
        paneH: 480,
        isCall: true,
        placedBoxes
    });
    assert.ok(callPlacement, 'CALL BUY should be placed');
    assert.equal(callPlacement.isCardBelow, true);
    const callGap = callPlacement.top - 210;
    assert.ok(callGap >= 38 && callGap <= 54, `CALL BUY card should clear BUY marker while staying close to candle (gap=${callGap})`);
    assert.equal(callPlacement.line.x2, 420);
    assert.ok(callPlacement.line.y1 > callPlacement.line.y2, 'Leader line should point upward from CALL BUY card to candle low');
    placedBoxes.push({ left: callPlacement.left, top: callPlacement.top, w: 150, h: 62 });

    // PUT BUY on a mid-chart candle
    const putPlacement = RfTvCharts.computeStampCardPlacement({
        x: 560,
        highY: 200,
        lowY: 230,
        entryY: 205,
        cardW: 150,
        cardH: 62,
        paneW: 900,
        paneH: 480,
        isCall: false,
        placedBoxes
    });
    assert.ok(putPlacement, 'PUT BUY should be placed');
    assert.equal(putPlacement.isCardBelow, false);
    const putGap = 200 - (putPlacement.top + 62);
    assert.ok(putGap >= 38 && putGap <= 54, `PUT BUY card should clear SELL marker while staying close above candle (gap=${putGap})`);
    assert.equal(putPlacement.line.x2, 560);
    assert.ok(putPlacement.line.y1 < putPlacement.line.y2, 'Leader line should point downward from PUT BUY card to candle high');
    placedBoxes.push({ left: putPlacement.left, top: putPlacement.top, w: 150, h: 62 });

    // Adjacent PUT BUY near same X should avoid overlapping the first PUT BUY card
    const secondPut = RfTvCharts.computeStampCardPlacement({
        x: 540,
        highY: 205,
        lowY: 235,
        entryY: 210,
        cardW: 150,
        cardH: 62,
        paneW: 900,
        paneH: 480,
        isCall: false,
        placedBoxes
    });
    assert.ok(secondPut, 'Nearby PUT BUY should find a non-overlapping slot');
    const overlaps = placedBoxes.some(b =>
        secondPut.left < b.left + b.w && secondPut.left + 150 > b.left &&
        secondPut.top < b.top + b.h && secondPut.top + 62 > b.top
    );
    assert.equal(overlaps, false, 'Placed indicator cards must never overlap');
});
