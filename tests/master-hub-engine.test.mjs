import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const code = fs.readFileSync(new URL('../master-hub-engine.js', import.meta.url), 'utf8');
const sandbox = { module: { exports: {} }, exports: {} };
vm.runInNewContext(code, sandbox);
const Engine = sandbox.module.exports;

test('segment classification accurately routes INDEX, MCX, and EQUITY', () => {
    assert.equal(Engine.classifySegment({ symbol: 'NIFTY' }), 'INDEX');
    assert.equal(Engine.classifySegment({ symbol: 'BANKNIFTY' }), 'INDEX');
    assert.equal(Engine.classifySegment({ symbol: 'SENSEX' }), 'INDEX');
    assert.equal(Engine.classifySegment({ symbol: 'GOLDM' }), 'MCX');
    assert.equal(Engine.classifySegment({ symbol: 'SILVERM' }), 'MCX');
    assert.equal(Engine.classifySegment({ symbol: 'RELIANCE', module: 'SPECIAL EQUITY' }), 'EQUITY');
    assert.equal(Engine.classifySegment({ symbol: 'TCS' }), 'EQUITY');
});

test('strict segment probability gates: INDEX > 75%, MCX >= 85%, EQUITY >= 85%', () => {
    assert.equal(Engine.passesSegmentGate({ symbol: 'NIFTY', chancePct: 75 }), false);
    assert.equal(Engine.passesSegmentGate({ symbol: 'NIFTY', chancePct: 76 }), true);
    assert.equal(Engine.passesSegmentGate({ symbol: 'SENSEX', chancePct: 75.5 }), true);

    assert.equal(Engine.passesSegmentGate({ symbol: 'GOLDM', chancePct: 84 }), false);
    assert.equal(Engine.passesSegmentGate({ symbol: 'GOLDM', chancePct: 85 }), true);
    assert.equal(Engine.passesSegmentGate({ symbol: 'SILVERM', chancePct: 84.9 }), false);
    assert.equal(Engine.passesSegmentGate({ symbol: 'SILVERM', chancePct: 85 }), true);

    assert.equal(Engine.passesSegmentGate({ symbol: 'RELIANCE', chancePct: 84 }), false);
    assert.equal(Engine.passesSegmentGate({ symbol: 'RELIANCE', chancePct: 85 }), true);
    assert.equal(Engine.passesSegmentGate({ symbol: 'TCS', chancePct: 92 }), true);
});

test('Daily Max Loss Auto-Stop triggers when daily loss >= limit and resets on override or next day', () => {
    const nowMs = Date.UTC(2026, 11, 29, 5, 0, 0); // 10:30 AM IST
    const todayKey = Engine.getIstDateKey(nowMs);
    const sigs = [
        Engine.normalizeMasterSignal({ id: 'a', symbol: 'NIFTY', entry: 100, liveLtp: 60, lotSize: 75, status: 'SL_HIT', chancePct: 88, timestampMs: nowMs - 60000, dateKey: todayKey, settledAtMs: nowMs - 30000 }),
        Engine.normalizeMasterSignal({ id: 'b', symbol: 'BANKNIFTY', entry: 200, liveLtp: 140, lotSize: 35, status: 'OPEN', chancePct: 85, timestampMs: nowMs - 20000, dateKey: todayKey })
    ];
    // Total P/L = (60-100)*75 + (140-200)*35 = -3000 + -2100 = -5100 (exceeds 5000)
    const eval1 = Engine.evaluateDailyRisk(sigs, { dailyMaxLoss: 5000, dailyProfitLock: 15000, maxConsecutiveSL: 3 }, nowMs);
    assert.equal(eval1.netPnl, -5100);
    assert.equal(eval1.maxLossTriggered, true);
    assert.equal(eval1.paused, true);
    assert.match(eval1.reason, /DAILY MAX LOSS LIMIT REACHED/);

    // Override & Reset Risk Lock unlocks for today
    const evalOverride = Engine.evaluateDailyRisk(sigs, { dailyMaxLoss: 5000, maxConsecutiveSL: 3, overrideDateKey: todayKey, overrideResetAt: nowMs }, nowMs + 1000);
    assert.equal(evalOverride.paused, false);
    assert.equal(evalOverride.netPnl, 0);

    // Next trading day automatically resets without needing override
    const nextDayMs = nowMs + 24 * 3600 * 1000;
    const evalNextDay = Engine.evaluateDailyRisk(sigs, { dailyMaxLoss: 5000, maxConsecutiveSL: 3 }, nextDayMs);
    assert.equal(evalNextDay.paused, false);
    assert.equal(evalNextDay.netPnl, 0);
});

test('Consecutive Stop-Loss Auto-Stop triggers at 3 SLs and resets on target hit', () => {
    const nowMs = Date.UTC(2026, 11, 29, 5, 30, 0);
    const todayKey = Engine.getIstDateKey(nowMs);
    const threeSL = [
        Engine.normalizeMasterSignal({ id: 's1', symbol: 'TCS', entry: 50, liveLtp: 48, lotSize: 175, status: 'SL_HIT', chancePct: 90, timestampMs: nowMs - 300000, settledAtMs: nowMs - 290000, dateKey: todayKey }),
        Engine.normalizeMasterSignal({ id: 's2', symbol: 'SBIN', entry: 50, liveLtp: 49, lotSize: 750, status: 'SL_HIT', chancePct: 90, timestampMs: nowMs - 200000, settledAtMs: nowMs - 190000, dateKey: todayKey }),
        Engine.normalizeMasterSignal({ id: 's3', symbol: 'INFY', entry: 50, liveLtp: 48, lotSize: 400, status: 'SL_HIT', chancePct: 90, timestampMs: nowMs - 100000, settledAtMs: nowMs - 90000, dateKey: todayKey })
    ];
    const r1 = Engine.evaluateDailyRisk(threeSL, { dailyMaxLoss: 50000, maxConsecutiveSL: 3 }, nowMs);
    assert.equal(r1.consecutiveSL, 3);
    assert.equal(r1.consecutiveSlTriggered, true);
    assert.equal(r1.paused, true);

    // Intervening win resets streak
    const withWin = [
        ...threeSL.slice(0, 2),
        Engine.normalizeMasterSignal({ id: 'w1', symbol: 'LT', entry: 50, liveLtp: 58, lotSize: 150, status: 'TGT_2_HIT', chancePct: 92, timestampMs: nowMs - 150000, settledAtMs: nowMs - 140000, dateKey: todayKey }),
        threeSL[2]
    ];
    const r2 = Engine.evaluateDailyRisk(withWin, { dailyMaxLoss: 50000, maxConsecutiveSL: 3 }, nowMs);
    assert.equal(r2.consecutiveSL, 1);
    assert.equal(r2.paused, false);
});

test('Daily Profit Lock triggers when net P/L >= target', () => {
    const nowMs = Date.UTC(2026, 11, 29, 6, 0, 0);
    const todayKey = Engine.getIstDateKey(nowMs);
    const winSig = [
        Engine.normalizeMasterSignal({ id: 'g1', symbol: 'GOLDM', entry: 1000, liveLtp: 2600, lotSize: 10, status: 'TGT_2_HIT', chancePct: 92, timestampMs: nowMs - 5000, settledAtMs: nowMs - 1000, dateKey: todayKey })
    ];
    const r = Engine.evaluateDailyRisk(winSig, { dailyMaxLoss: 5000, dailyProfitLock: 15000, maxConsecutiveSL: 3 }, nowMs);
    assert.equal(r.netPnl, 16000);
    assert.equal(r.profitLockTriggered, true);
    assert.equal(r.paused, true);
});

test('tombstones, clear-all watermark, and pin-first sorting work accurately', () => {
    const s1 = Engine.normalizeMasterSignal({ id: 'x1', symbol: 'NIFTY', entry: 100, liveLtp: 110, lotSize: 75, chancePct: 80, timestampMs: 1000, pinned: true });
    const s2 = Engine.normalizeMasterSignal({ id: 'x2', symbol: 'SENSEX', entry: 200, liveLtp: 220, lotSize: 20, chancePct: 85, timestampMs: 2000, pinned: false });

    assert.equal(Engine.isTombstoned(s1, { x1: 5000 }, 0), true);
    assert.equal(Engine.isTombstoned(s2, {}, 2500), true);
    assert.equal(Engine.isTombstoned(s2, {}, 1500), false);

    const sorted = Engine.sortMasterRows([s2, s1]);
    assert.equal(sorted[0].id, 'x1');
    assert.equal(sorted[1].id, 'x2');
    assert.equal(sorted[0].pnl, 750);
    assert.equal(sorted[0].changePct, 10);
});
