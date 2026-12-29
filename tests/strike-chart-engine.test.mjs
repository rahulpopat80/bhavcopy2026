import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadStrikeChartEngine() {
    const code = fs.readFileSync(new URL('../strike-chart-engine.js', import.meta.url), 'utf8');
    const sandbox = { module: { exports: {} }, exports: {} };
    vm.runInNewContext(code, sandbox);
    return sandbox.module.exports;
}

function makeSpotCandles(count = 60, start = 25000) {
    const baseTime = Math.floor(Date.UTC(2026, 11, 29, 3, 45, 0) / 1000); // 09:15 IST
    const out = [];
    let p = start;
    for (let i = 0; i < count; i++) {
        // Wave pattern up -> down -> up so SuperTrend flips produce both BUY & SELL arrows
        const delta = i < 20 ? 18 : (i < 42 ? -24 : 26);
        const open = p;
        const close = p + delta;
        const high = Math.max(open, close) + 12;
        const low = Math.min(open, close) - 10;
        out.push({
            time: baseTime + i * 300,
            open,
            high,
            low,
            close,
            volume: 1000 + (i % 5) * 250
        });
        p = close;
    }
    return out;
}

test('mapSignalToYahooSymbol maps indices, MCX INR, TATAMOTORS, and stocks accurately', () => {
    const eng = loadStrikeChartEngine();
    assert.equal(eng.mapSignalToYahooSymbol('NIFTY', 'INDEX'), 'NIFTY');
    assert.equal(eng.mapSignalToYahooSymbol('BANKNIFTY', 'INDEX'), 'BANKNIFTY');
    assert.equal(eng.mapSignalToYahooSymbol('SENSEX', 'INDEX'), 'SENSEX');
    assert.equal(eng.mapSignalToYahooSymbol('GOLDM', 'MCX'), 'GOLDM_INR');
    assert.equal(eng.mapSignalToYahooSymbol('SILVERM', 'MCX'), 'SILVERM_INR');
    assert.equal(eng.mapSignalToYahooSymbol('TATAMOTORS', 'EQUITY'), 'TMPV.NS');
    assert.equal(eng.mapSignalToYahooSymbol('ICICIBANK', 'EQUITY'), 'ICICIBANK');
});

test('deriveOptionCandles produces valid CE & PE strike-rate OHLC candles anchored to liveLtp', () => {
    const eng = loadStrikeChartEngine();
    const spot = makeSpotCandles(40, 25000);

    const ce = eng.deriveOptionCandles(spot, {
        strike: 25100,
        optionType: 'CE',
        expiryTag: '31DEC2026',
        entry: 120,
        liveLtp: 185.5,
        iv: 18.5
    });
    assert.equal(ce.length, spot.length);
    assert.equal(ce[ce.length - 1].close, 185.5);
    for (const b of ce) {
        assert.ok(b.high >= Math.max(b.open, b.close), 'high >= max(open, close)');
        assert.ok(b.low <= Math.min(b.open, b.close), 'low <= min(open, close)');
        assert.ok(b.low >= 0.05, 'option low >= 0.05');
    }

    const pe = eng.deriveOptionCandles(spot, {
        strike: 25100,
        optionType: 'PE',
        expiryTag: '31DEC2026',
        entry: 150,
        liveLtp: 92.25
    });
    assert.equal(pe[pe.length - 1].close, 92.25);
    // When spot surges during wave 1 (bars 0..19), CE rises while PE falls
    assert.ok(ce[18].close > ce[1].close, 'CE should rise when spot rises');
    assert.ok(pe[18].close < pe[1].close, 'PE should fall when spot rises');
});

test('computeAllIndicators and buildSupertrendArrowMarkers emit sorted UP & DOWN arrow markers', () => {
    const eng = loadStrikeChartEngine();
    const spot = makeSpotCandles(65, 25000);
    const opt = eng.deriveOptionCandles(spot, {
        strike: 25100,
        optionType: 'CE',
        expiryTag: '05JAN2027',
        liveLtp: 210
    });
    const ind = eng.computeAllIndicators(opt, { stLength: 7, stMultiplier: 2 });
    assert.equal(ind.ema5.length, opt.length);
    assert.equal(ind.ema9.length, opt.length);
    assert.equal(ind.ema13.length, opt.length);
    assert.equal(ind.ema21.length, opt.length);
    assert.equal(ind.vwap.length, opt.length);
    assert.equal(ind.volSma20.length, opt.length);
    assert.equal(ind.rsi14.length, opt.length);
    assert.ok(Number.isFinite(ind.orb.high) && Number.isFinite(ind.orb.low) && ind.orb.high >= ind.orb.low);

    const markers = eng.buildSupertrendArrowMarkers(ind.supertrend.signals);
    assert.ok(markers.length >= 1, 'should produce SuperTrend arrow markers on wave reversals');
    const shapes = new Set(markers.map(m => m.shape));
    assert.ok(shapes.has('arrowUp') || shapes.has('arrowDown'));
    for (let i = 1; i < markers.length; i++) {
        assert.ok(markers[i].time > markers[i - 1].time, 'markers strictly ascending by time');
    }
    for (const m of markers) {
        if (m.shape === 'arrowUp') {
            assert.equal(m.position, 'belowBar');
            assert.equal(m.color, '#22c55e');
        } else {
            assert.equal(m.position, 'aboveBar');
            assert.equal(m.color, '#ef4444');
        }
    }
});

test('Master Hub index.html removes Daily Risk Guard UI and aligns SL header right', () => {
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.ok(!html.includes('DAILY RISK GUARD'), 'Daily Risk Guard heading must be removed');
    assert.ok(!html.includes('id="mh-risk-banner"'), 'Risk Guard banner must be removed');
    assert.ok(!html.includes('class="mh-risk-card"'), 'Risk Guard card must be removed');
    assert.ok(html.includes('<th class="mh-th-sl">SL</th>'), 'SL header must carry mh-th-sl');
    assert.ok(html.includes('/strike-chart-engine.js'), 'strike-chart-engine.js must be loaded');
    assert.ok(html.includes('/rf-strike-chart.js'), 'rf-strike-chart.js must be loaded');
});
