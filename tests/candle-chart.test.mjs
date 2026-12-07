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
    assert.ok(callGap >= 36 && callGap <= 54, `CALL BUY card should clear BUY marker while staying close to candle (gap=${callGap})`);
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
    assert.ok(putGap >= 36 && putGap <= 54, `PUT BUY card should clear SELL marker while staying close above candle (gap=${putGap})`);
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

test('computeStampCardPlacement never touches any candle (including 5 left/right neighbors) and stays inside chart area', () => {
    const RfTvCharts = loadRfTvChartsExports();
    const paneW = 900;
    const paneH = 500;
    const cardW = 144;
    const cardH = 56;

    // Build 25 candles spaced 16px apart; candle #12 is the PUT BUY signal candle,
    // while neighbor candle #15 (3 candles right) spikes much higher (topY = 150)
    // and candle #9 (3 candles left) also rises high (topY = 165).
    const candleObstacles = [];
    for (let i = 0; i < 25; i++) {
        let topY = 230;
        let bottomY = 290;
        if (i === 9) topY = 165;
        if (i === 15) topY = 150;
        if (i === 10) bottomY = 340;
        candleObstacles.push({
            idx: i,
            x: 200 + i * 16,
            topY,
            bottomY,
            halfW: 5
        });
    }

    const sig = candleObstacles[12];
    const placedPut = RfTvCharts.computeStampCardPlacement({
        x: sig.x,
        highY: sig.topY,
        lowY: sig.bottomY,
        entryY: 250,
        anchorIdx: sig.idx,
        cardW,
        cardH,
        paneW,
        paneH,
        isCall: false,
        placedBoxes: [],
        candleObstacles
    });

    assert.ok(placedPut, 'PUT BUY should clear tall ±5 neighbor candles cleanly');
    assert.equal(placedPut.isCardBelow, false);
    // Must stay strictly inside chart area
    assert.ok(placedPut.left >= 8 && placedPut.left + cardW <= paneW - 8);
    assert.ok(placedPut.top >= 8 && placedPut.top + cardH <= paneH - 8);
    // Must sit strictly above the tallest candle in ±5 neighborhood (topY=150) with clearance
    assert.ok(placedPut.top + cardH <= 150 - 12, `PUT BUY bottom (${placedPut.top + cardH}) must clear tallest ±5 neighbor candle (150)`);
    // Must have ZERO AABB overlap with ANY visible candle
    for (const ob of candleObstacles) {
        const hitsCandle =
            placedPut.left < ob.x + ob.halfW && placedPut.left + cardW > ob.x - ob.halfW &&
            placedPut.top < ob.bottomY && placedPut.top + cardH > ob.topY;
        assert.equal(hitsCandle, false, `Card must not touch candle #${ob.idx}`);
    }
    // Leader line still points straight to the attached signal candle
    assert.equal(placedPut.line.x2, sig.x);

    // CALL BUY on the same signal candle must clear the deepest ±5 neighbor candle (bottomY = 340)
    const placedCall = RfTvCharts.computeStampCardPlacement({
        x: sig.x,
        highY: sig.topY,
        lowY: sig.bottomY,
        entryY: 270,
        anchorIdx: sig.idx,
        cardW,
        cardH,
        paneW,
        paneH,
        isCall: true,
        placedBoxes: [{ left: placedPut.left, top: placedPut.top, w: cardW, h: cardH }],
        candleObstacles
    });
    assert.ok(placedCall, 'CALL BUY should clear deep ±5 neighbor candles cleanly');
    assert.equal(placedCall.isCardBelow, true);
    assert.ok(placedCall.top >= 340 + 12, `CALL BUY top (${placedCall.top}) must clear lowest ±5 neighbor candle (340)`);
    assert.ok(placedCall.top + cardH <= paneH - 8);
    assert.equal(typeof placedCall.transformOrigin, 'string');
});
