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

test('dedupeMasterSignals collapses same-day shifted-strike and different-time duplicates (SILVERM scenario)', () => {
    const tBase = Date.UTC(2026, 11, 23, 11, 5, 0); // 23 DEC 04:35 PM IST
    const rows = [
        Engine.normalizeMasterSignal({ id: 'm1', symbol: 'SILVERM', optionType: 'CE', expiryTag: '25JAN2027', strike: '149000', lotSize: 5, entry: 5601, liveLtp: 7868, status: 'TGT_2_HIT', chancePct: 90, timestampMs: tBase + 5.75 * 3600 * 1000 }),
        Engine.normalizeMasterSignal({ id: 'm2', symbol: 'SILVERM', optionType: 'CE', expiryTag: '25JAN2027', strike: '148000', lotSize: 5, entry: 6032, liveLtp: 8437.5, status: 'TGT_2_HIT', chancePct: 89, timestampMs: tBase + 5.75 * 3600 * 1000 }),
        Engine.normalizeMasterSignal({ id: 'm3', symbol: 'SILVERM', optionType: 'CE', expiryTag: '25JAN2027', strike: '148000', lotSize: 5, entry: 5944, liveLtp: 7691, status: 'TGT_2_HIT', chancePct: 88, timestampMs: tBase + 2.33 * 3600 * 1000 }),
        Engine.normalizeMasterSignal({ id: 'm4', symbol: 'SILVERM', optionType: 'CE', expiryTag: '25JAN2027', strike: '149000', lotSize: 5, entry: 5714, liveLtp: 7868, status: 'TGT_2_HIT', chancePct: 87, timestampMs: tBase }),
        Engine.normalizeMasterSignal({ id: 'eq1', symbol: 'ICICIBANK', optionType: 'CE', expiryTag: '29DEC2026', strike: '1630', lotSize: 700, entry: 3.9, liveLtp: 21.5, status: 'TGT_2_HIT', chancePct: 91, timestampMs: tBase - 3600 * 1000 }),
        Engine.normalizeMasterSignal({ id: 'open1', symbol: 'NIFTY', optionType: 'CE', expiryTag: '29DEC2026', strike: '25350', lotSize: 75, entry: 120, liveLtp: 132, status: 'OPEN', chancePct: 80, timestampMs: tBase + 6 * 3600 * 1000 }),
        Engine.normalizeMasterSignal({ id: 'open2', symbol: 'NIFTY', optionType: 'CE', expiryTag: '29DEC2026', strike: '25400', lotSize: 75, entry: 100, liveLtp: 105, status: 'OPEN', chancePct: 82, timestampMs: tBase + 30 * 3600 * 1000 })
    ];

    const deduped = Engine.dedupeMasterSignals(rows);
    // 4 SILVERM CE 25JAN2027 on 23 DEC collapse into 1; 2 OPEN NIFTY CE 29DEC2026 collapse into 1; ICICIBANK stays 1
    assert.equal(deduped.length, 3);
    const silverm = deduped.find(r => r.symbol === 'SILVERM');
    assert.ok(silverm);
    assert.equal(silverm.chancePct, 90);
    assert.equal(silverm.status, 'TGT_2_HIT');

    // Contract Over classification: TGT_2_HIT & SL_HIT move to Contract Over; OPEN & TGT_1_HIT stay in Live Signals
    assert.equal(Engine.isContractOver({ status: 'OPEN' }), false);
    assert.equal(Engine.isContractOver({ status: 'TGT_1_HIT' }), false);
    assert.equal(Engine.isContractOver({ status: 'TGT_2_HIT' }), true);
    assert.equal(Engine.isContractOver({ status: 'SL_HIT' }), true);

    assert.equal(deduped.filter(r => !Engine.isContractOver(r)).length, 1);
    assert.equal(deduped.filter(r => Engine.isContractOver(r)).length, 2);
});

test('formatMinAgoSuffix returns clean human-readable Min Ago labels', () => {
    const now = Date.UTC(2026, 11, 29, 6, 0, 0);
    assert.equal(Engine.formatMinAgoSuffix(now - 15 * 1000, now), '(Just Now)');
    assert.equal(Engine.formatMinAgoSuffix(now - 12 * 60 * 1000, now), '(12 Min Ago)');
    assert.equal(Engine.formatMinAgoSuffix(now - 90 * 60 * 1000, now), '(1 H 30 M Ago)');
    assert.equal(Engine.formatMinAgoSuffix(now - 2 * 3600 * 1000, now), '(2 H Ago)');
    assert.equal(Engine.formatMinAgoSuffix(now - 26 * 3600 * 1000, now), '(1 D 2 H Ago)');
});

test('market-hours freeze guard and strict expiry matching block stale/mismatched LTP updates', () => {
    // 2026-12-29 is Tuesday
    const nseOpen = Date.UTC(2026, 11, 29, 5, 30, 0);   // 11:00 IST
    const nseClosed = Date.UTC(2026, 11, 29, 10, 0, 0); // 15:30 IST
    const mcxLate = Date.UTC(2026, 11, 29, 17, 59, 0);  // 23:29 IST
    const mcxClosed = Date.UTC(2026, 11, 29, 18, 0, 0); // 23:30 IST
    const sunday = Date.UTC(2026, 11, 27, 6, 0, 0);

    assert.equal(Engine.isSegmentMarketOpen('INDEX', nseOpen), true);
    assert.equal(Engine.isSegmentMarketOpen('EQUITY', nseOpen), true);
    assert.equal(Engine.isSegmentMarketOpen('INDEX', nseClosed), false);
    assert.equal(Engine.isSegmentMarketOpen('EQUITY', nseClosed), false);
    assert.equal(Engine.isSegmentMarketOpen('MCX', mcxLate), true);
    assert.equal(Engine.isSegmentMarketOpen('MCX', mcxClosed), false);
    assert.equal(Engine.isSegmentMarketOpen('MCX', sunday), false);

    // Strictly reject stamping 25JAN2027 chain price onto 29DEC2026 ICICI 1630 CE row
    assert.equal(Engine.expiryTagToIso('29DEC2026'), '2026-12-29');
    assert.equal(Engine.doesExpiryMatch('29DEC2026', '2027-01-25'), false);
    assert.equal(Engine.doesExpiryMatch('25JAN2027', '2027-01-25'), true);
    assert.equal(Engine.doesExpiryMatch('29DEC2026', ''), false);
    assert.equal(Engine.isContractExpired('28DEC2026', nseOpen), true);
    assert.equal(Engine.isContractExpired('29DEC2026', nseOpen), false);
});

test('formatDurationLabel formats completion times and live LTP updates preserve Contract Over status', () => {
    const start = Date.UTC(2026, 11, 29, 4, 45, 0); // 10:15 IST
    assert.equal(Engine.formatDurationLabel(start, start + 45 * 60 * 1000), '45 Min');
    assert.equal(Engine.formatDurationLabel(start, start + 75 * 60 * 1000), '1 H 15 M');
    assert.equal(Engine.formatDurationLabel(start, start + 120 * 60 * 1000), '2 H');
    assert.equal(Engine.formatDurationLabel(start, start + 25 * 1000), '< 1 Min');
    assert.equal(Engine.formatDurationLabel(start, start), '');

    const settled = Engine.normalizeMasterSignal({
        id: 'over_1',
        segment: 'MCX',
        symbol: 'SILVERM',
        optionType: 'CE',
        strike: 152000,
        lotSize: 5,
        expiryTag: '25JAN2027',
        entry: 5600,
        liveLtp: 6200,
        target1: 5900,
        target2: 6150,
        sl: 5400,
        status: 'TGT_2_HIT',
        resultText: 'TGT 2 HIT',
        chancePct: 89,
        timestampMs: start,
        settledAtMs: start + 45 * 60 * 1000
    });
    const updated = Engine.reconcileMasterStatus(settled, 6350);
    assert.equal(updated.status, 'TGT_2_HIT');
    assert.equal(updated.resultText, 'TGT 2 HIT');
    assert.equal(updated.settledAtMs, start + 45 * 60 * 1000);
    assert.equal(updated.liveLtp, 6350);
    assert.equal(updated.pnl, (6350 - 5600) * 5);
});

test('formatNarration returns combined SCRIPTNAME CE/PE STRIKEPRICE label', () => {
    assert.equal(
        Engine.formatNarration({ symbol: 'ICICIBANK', optionType: 'CE', expiryTag: '29DEC2026', strike: '1630' }),
        'ICICIBANK CE 1630'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'BANK NIFTY', optionType: 'PUT (PE)', expiryTag: '29dec2026', strike: 62700 }),
        'BANKNIFTY PE 62700'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'SILVERM', optionType: 'CE', expiryTag: '--', strike: 149000 }),
        'SILVERM CE 149000'
    );
    assert.equal(
        Engine.formatNarration({ symbolBase: 'BANKNIFTY', side: 'PUT', strike: '62700' }),
        'BANKNIFTY PE 62700'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'NIFTY', contractLabel: 'NIFTY 25500 CE', direction: 'BUY' }),
        'NIFTY CE 25500'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'GOLDM', instrumentType: 'FUTURE' }),
        'GOLDM FUT'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'INFY', instrumentType: 'CASH' }),
        'INFY'
    );
    assert.equal(
        Engine.formatNarration({ scriptName: 'RELIANCE', direction: 'BUY' }),
        'RELIANCE'
    );
    assert.equal(
        Engine.formatNarration({ scriptName: 'NIFTY 25600 PE' }),
        'NIFTY PE 25600'
    );
    assert.equal(
        Engine.formatNarration({ scriptName: 'BANKNIFTY PUT 62500' }),
        'BANKNIFTY PE 62500'
    );
    assert.equal(
        Engine.formatNarration({ scriptName: 'TCS CALL 2500' }),
        'TCS CE 2500'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'BANKNIFTY PUT 62500' }),
        'BANKNIFTY PE 62500'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'NIFTY', contractLabel: 'NIFTY 25500 PUT' }),
        'NIFTY PE 25500'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'GOLDM', contractLabel: 'GOLDM 124500 CALL' }),
        'GOLDM CE 124500'
    );
    assert.equal(
        Engine.formatNarration({ symbol: 'INFY', side: 'CALL', strike: 1800 }),
        'INFY CE 1800'
    );
    assert.equal(Engine.formatNarration(null), '--');
});

test('partitionExpiredSignals and filterExpiredSignals auto-delete only expired contracts', () => {
    const nowIstDec30 = Date.UTC(2026, 11, 30, 5, 0, 0); // 2026-12-30 10:30 IST
    const list = [
        { id: 'old-dec29', expiryTag: '29DEC2026', symbol: 'NIFTY' },
        { id: 'old-dec22', expiry: '2026-12-22', symbol: 'BANKNIFTY' },
        { id: 'today-dec30', expiryTag: '30DEC2026', symbol: 'SENSEX' },
        { id: 'future-jan27', expiryTag: '25JAN2027', symbol: 'RELIANCE' },
        { id: 'spot-no-exp', expiryTag: '--', symbol: 'TCS' }
    ];
    const part = Engine.partitionExpiredSignals(list, nowIstDec30);
    assert.deepEqual(Array.from(part.expired, x => x.id), ['old-dec29', 'old-dec22']);
    assert.deepEqual(Array.from(part.active, x => x.id), ['today-dec30', 'future-jan27', 'spot-no-exp']);
    assert.deepEqual(Array.from(Engine.filterExpiredSignals(list, nowIstDec30), x => x.id), ['today-dec30', 'future-jan27', 'spot-no-exp']);
});

test('hasMinTargetPoints requires strictly > 15 target points for Call/Put entries only', () => {
    assert.equal(Engine.MIN_TARGET_POINTS, 15);
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'HDFCBANK', optionType: 'PE', strike: 840, entry: 19.70, target1: 23.47, target2: 25.60 }),
        false
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'NIFTY', optionType: 'CE', strike: 25200, entry: 100, target1: 115, target2: 125 }),
        false
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'NIFTY', optionType: 'CE', strike: 25200, entry: 100, target1: 115.05, target2: 130 }),
        true
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'MARUTI', optionType: 'PE', strike: 13000, entry: 312.80, target1: 350.31, target2: 361.67 }),
        true
    );
    assert.equal(
        Engine.hasMinTargetPoints({ scriptName: 'FINNIFTY 27950 PE', entry: 422.60, target: 432.60 }),
        false
    );
    assert.equal(
        Engine.hasMinTargetPoints({ scriptName: 'FINNIFTY 27950 PE', entry: 422.60, target: 515.55 }),
        true
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'TCS', optionType: 'CE', strike: 2500, entry: 100, target1: 80 }),
        false
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'TCS', optionType: 'CE', strike: 2500, entry: 100 }),
        false
    );
    assert.equal(
        Engine.hasMinTargetPoints({ symbol: 'INFY', instrumentType: 'CASH', entry: 1800, target: 1810 }),
        true
    );
    assert.equal(
        Engine.hasMinTargetPoints({ scriptName: 'RELIANCE', entry: 1250, target: 1258 }),
        true
    );
});

test('strikesMatch and extractExactStrikeLtp strictly reject adjacent or distant strikes and mismatched expiry', () => {
    assert.equal(Engine.strikesMatch('25200', 25200), true);
    assert.equal(Engine.strikesMatch('25,200', 25200), true);
    assert.equal(Engine.strikesMatch('25200', '25250'), false);
    assert.equal(Engine.strikesMatch('25200', '24200'), false);
    assert.equal(Engine.strikesMatch('148000', '149000'), false);

    const chain = {
        expiry: '2027-01-05',
        rows: [
            { strike: 24200, ceLtp: 1099.16, peLtp: 12.5 },
            { strike: 25150, ceLtp: 199.4, peLtp: 78.2 },
            { strike: 25200, ceLtp: 166, peLtp: 96.3 },
            { strike: 25250, ceLtp: 136.5, peLtp: 118.9 }
        ]
    };
    assert.equal(Engine.extractExactStrikeLtp(chain, '25200', 'CE', '05JAN2027'), 166);
    assert.equal(Engine.extractExactStrikeLtp(chain, '25200', 'PE', '05JAN2027'), 96.3);
    // Missing strike must NOT snap to adjacent 25150 / 25250 / 24200
    assert.equal(Engine.extractExactStrikeLtp(chain, '25220', 'CE', '05JAN2027'), 0);
    assert.equal(Engine.extractExactStrikeLtp(chain, '25300', 'CE', '05JAN2027'), 0);
    // Wrong expiry must be rejected even when strike matches
    assert.equal(Engine.extractExactStrikeLtp(chain, '25200', 'CE', '25JAN2027'), 0);
});

test('dedupeMasterSignals never mixes entry, liveLtp, targets, or SL across different strikes', () => {
    const tBase = Date.UTC(2026, 11, 30, 5, 0, 0);
    const deepItm = Engine.normalizeMasterSignal({
        id: 'n_deep',
        symbol: 'NIFTY',
        optionType: 'CE',
        expiryTag: '05JAN2027',
        strike: '24200',
        lotSize: 75,
        entry: 1020,
        liveLtp: 1099.16,
        target1: 1120,
        target2: 1180,
        sl: 960,
        status: 'OPEN',
        chancePct: 82,
        timestampMs: tBase
    });
    const atm = Engine.normalizeMasterSignal({
        id: 'n_atm',
        symbol: 'NIFTY',
        optionType: 'CE',
        expiryTag: '05JAN2027',
        strike: '25200',
        lotSize: 75,
        entry: 145,
        liveLtp: 166,
        target1: 199.97,
        target2: 211.18,
        sl: 129,
        status: 'OPEN',
        chancePct: 85,
        timestampMs: tBase + 60000
    });

    const deduped = Engine.dedupeMasterSignals([deepItm, atm]);
    assert.equal(deduped.length, 1);
    const kept = deduped[0];
    assert.equal(kept.strike, '25200');
    assert.equal(kept.entry, 145);
    assert.equal(kept.liveLtp, 166);
    assert.equal(kept.target1, 199.97);
    assert.equal(kept.target2, 211.18);
    assert.equal(kept.sl, 129);
    assert.equal(kept.pnl, Math.round((166 - 145) * 75));

    // Same strike with different entry plans must keep (entry, target1, target2, sl) atomic (no SL > ENTRY)
    const planA = Engine.normalizeMasterSignal({
        id: 'p_a',
        symbol: 'NIFTY',
        optionType: 'CE',
        expiryTag: '05JAN2027',
        strike: '25200',
        lotSize: 75,
        entry: 48.7,
        liveLtp: 166,
        target1: 0,
        target2: 0,
        sl: 0,
        status: 'OPEN',
        chancePct: 84,
        timestampMs: tBase
    });
    const planB = Engine.normalizeMasterSignal({
        id: 'p_b',
        symbol: 'NIFTY',
        optionType: 'CE',
        expiryTag: '05JAN2027',
        strike: '25200',
        lotSize: 75,
        entry: 109.5,
        liveLtp: 166,
        target1: 161.61,
        target2: 179.03,
        sl: 94,
        status: 'TGT_1_HIT',
        chancePct: 90,
        timestampMs: tBase + 120000
    });
    const mergedSameStrike = Engine.dedupeMasterSignals([planA, planB]);
    assert.equal(mergedSameStrike.length, 1);
    assert.equal(mergedSameStrike[0].entry, 109.5);
    assert.equal(mergedSameStrike[0].sl, 94);
    assert.ok(mergedSameStrike[0].sl < mergedSameStrike[0].entry);
});

test('holiday-shifted expiry healing and unverified false TGT_2_HIT recovery (BHARTIARTL 1980 CE)', () => {
    const chain = {
        expiry: '2027-01-25',
        resolvedHolidayExpiry: true,
        rows: [
            { strike: 1960, ceLtp: 46.2, peLtp: 28.4 },
            { strike: 1980, ceLtp: 33.7, peLtp: 41.5 },
            { strike: 2000, ceLtp: 24.1, peLtp: 56.9 }
        ]
    };
    // Default strict call still rejects mismatched expiry
    assert.equal(Engine.extractExactStrikeLtp(chain, '1980', 'CE', '26JAN2027'), 0);
    // Explicit holiday-shift opt-in accepts 1-day Republic Day shift (26JAN -> 25JAN)
    assert.equal(Engine.extractExactStrikeLtp(chain, '1980', 'CE', '26JAN2027', { allowHolidayShift: true }), 33.7);
    // Distant expiry (05JAN2027 vs 25JAN2027) is STILL strictly rejected even with allowHolidayShift
    assert.equal(Engine.extractExactStrikeLtp(chain, '1980', 'CE', '05JAN2027', { allowHolidayShift: true }), 0);

    // Corrupted unverified TGT_2_HIT row (568.77 on a 32.10 option) must heal back to OPEN @ 33.70
    const bad = Engine.normalizeMasterSignal({
        id: 'bh_bad',
        symbol: 'BHARTIARTL',
        segment: 'EQUITY',
        optionType: 'CE',
        expiryTag: '26JAN2027',
        strike: '1980',
        lotSize: 475,
        entry: 32.10,
        liveLtp: 568.77,
        target1: 81.80,
        target2: 94.69,
        sl: 27.00,
        status: 'TGT_2_HIT',
        resultText: 'TGT 2 HIT',
        chancePct: 88,
        isLiveOcLtp: false,
        optOutcomeConfirmed: false,
        settledAtMs: Date.UTC(2027, 0, 1, 4, 35, 0)
    });
    const healed = Engine.reconcileMasterStatus(bad, 33.70, { fromLiveOc: true, resolvedExpiryTag: '25JAN2027' });
    assert.equal(healed.expiryTag, '25JAN2027');
    assert.equal(healed.expiry, '2027-01-25');
    assert.equal(healed.liveLtp, 33.70);
    assert.equal(healed.status, 'OPEN');
    assert.equal(healed.resultText, 'OPEN');
    assert.equal(healed.pnl, 760);
    assert.equal(healed.isLiveOcLtp, true);
    assert.equal(healed.optOutcomeConfirmed, false);
    assert.equal(healed.settledAtMs, 0);

    // Confirmed legitimate TGT_2_HIT must stay locked even if LTP later pulls back
    const legit = Engine.normalizeMasterSignal({
        id: 'bh_legit',
        symbol: 'BHARTIARTL',
        segment: 'EQUITY',
        optionType: 'CE',
        expiryTag: '25JAN2027',
        strike: '1980',
        lotSize: 475,
        entry: 32.10,
        liveLtp: 96.00,
        target1: 81.80,
        target2: 94.69,
        sl: 27.00,
        status: 'TGT_2_HIT',
        chancePct: 90,
        isLiveOcLtp: true,
        optOutcomeConfirmed: true
    });
    const kept = Engine.reconcileMasterStatus(legit, 33.70, { fromLiveOc: true });
    assert.equal(kept.status, 'TGT_2_HIT');
    assert.equal(kept.optOutcomeConfirmed, true);

    // Dedupe must prefer verified live OC OPEN row (33.70) over unverified stale TGT_2_HIT row (568.77)
    const liveRow = Engine.normalizeMasterSignal({
        id: 'bh_live',
        symbol: 'BHARTIARTL',
        segment: 'EQUITY',
        optionType: 'CE',
        expiryTag: '25JAN2027',
        strike: '1980',
        lotSize: 475,
        entry: 32.10,
        liveLtp: 33.70,
        target1: 81.80,
        target2: 94.69,
        sl: 27.00,
        status: 'OPEN',
        chancePct: 88,
        isLiveOcLtp: true,
        optOutcomeConfirmed: false
    });
    const bad25 = { ...bad, expiryTag: '25JAN2027', expiry: '2027-01-25', dedupKey: Engine.buildDedupKey({ ...bad, expiryTag: '25JAN2027' }) };
    const merged = Engine.dedupeMasterSignals([bad25, liveRow]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].liveLtp, 33.70);
    assert.equal(merged[0].status, 'OPEN');
    assert.equal(merged[0].pnl, 760);
    assert.equal(merged[0].isLiveOcLtp, true);
});

test('confirmed TGT_2_HIT permanently freezes liveLtp, pnl, and changePct at hit price', () => {
    const open = Engine.normalizeMasterSignal({
        id: 'freeze_t2',
        symbol: 'NIFTY',
        segment: 'INDEX',
        optionType: 'CE',
        expiryTag: '25JAN2027',
        strike: '25200',
        lotSize: 75,
        entry: 100,
        liveLtp: 100,
        target1: 120,
        target2: 140,
        sl: 85,
        status: 'OPEN',
        chancePct: 88,
        isLiveOcLtp: true,
        optOutcomeConfirmed: false
    });
    const hitT2 = Engine.reconcileMasterStatus(open, 142.50, { fromLiveOc: true });
    assert.equal(hitT2.status, 'TGT_2_HIT');
    assert.equal(hitT2.optOutcomeConfirmed, true);
    assert.equal(hitT2.ltpFrozen, true);
    assert.equal(hitT2.frozenLtp, 142.50);
    assert.equal(hitT2.liveLtp, 142.50);
    assert.equal(Engine.isLtpFrozen(hitT2), true);

    // Subsequent higher tick must NOT change liveLtp/pnl/changePct
    const laterHigher = Engine.reconcileMasterStatus(hitT2, 185.00, { fromLiveOc: true });
    assert.equal(laterHigher.liveLtp, 142.50);
    assert.equal(laterHigher.frozenLtp, 142.50);
    assert.equal(laterHigher.pnl, hitT2.pnl);
    assert.equal(laterHigher.changePct, hitT2.changePct);

    // Subsequent lower tick must NOT change liveLtp/pnl/changePct
    const laterLower = Engine.reconcileMasterStatus(laterHigher, 72.10, { fromLiveOc: true });
    assert.equal(laterLower.liveLtp, 142.50);
    assert.equal(laterLower.pnl, hitT2.pnl);
    assert.equal(laterLower.changePct, hitT2.changePct);
    assert.equal(laterLower.status, 'TGT_2_HIT');

    // Dedupe must preserve frozen LTP over a newer live tick on same entry plan
    const newerDrifted = Engine.normalizeMasterSignal({
        ...open,
        id: 'freeze_t2_dup',
        liveLtp: 199.00,
        status: 'TGT_2_HIT',
        optOutcomeConfirmed: false,
        isLiveOcLtp: true,
        timestampMs: open.timestampMs + 60000
    });
    const deduped = Engine.dedupeMasterSignals([hitT2, newerDrifted]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].liveLtp, 142.50);
    assert.equal(deduped[0].ltpFrozen, true);
});

test('corrupt outlier frozen TGT_2_HIT (BHARTIARTL CE 1980 ₹564.72) unlocks and heals to true live OC ₹34.10', () => {
    const corruptRaw = {
        id: 'bh_corrupt_564',
        symbol: 'BHARTIARTL',
        segment: 'EQUITY',
        optionType: 'CE',
        expiryTag: '25JAN2027',
        strike: '1980',
        lotSize: 475,
        entry: 32.10,
        liveLtp: 564.72,
        frozenLtp: 564.72,
        ltpFrozen: true,
        target1: 81.80,
        target2: 94.69,
        sl: 27.00,
        status: 'TGT_2_HIT',
        resultText: 'TGT 2 HIT',
        chancePct: 88,
        isLiveOcLtp: true,
        optOutcomeConfirmed: true
    };
    assert.equal(Engine.isCorruptFrozenPrice(corruptRaw), true);
    assert.equal(Engine.isCorruptFrozenPrice(corruptRaw, 34.10), true);

    const norm = Engine.normalizeMasterSignal(corruptRaw);
    assert.equal(norm.optOutcomeConfirmed, false);
    assert.equal(norm.ltpFrozen, false);
    assert.equal(norm.frozenLtp, 0);
    assert.equal(norm.isLiveOcLtp, false);
    assert.equal(Engine.isLtpFrozen(norm), false);

    const healed = Engine.reconcileMasterStatus(corruptRaw, 34.10, { fromLiveOc: true });
    assert.equal(healed.liveLtp, 34.10);
    assert.equal(healed.status, 'OPEN');
    assert.equal(healed.resultText, 'OPEN');
    assert.equal(healed.ltpFrozen, false);
    assert.equal(healed.frozenLtp, 0);
    assert.equal(healed.optOutcomeConfirmed, false);
    assert.equal(healed.isLiveOcLtp, true);
    assert.equal(healed.pnl, 950);

    // Genuine TGT_2_HIT near target2 must NOT be flagged corrupt and must stay permanently frozen
    const genuine = {
        entry: 95.00,
        target1: 120.00,
        target2: 142.50,
        sl: 80.00,
        status: 'TGT_2_HIT',
        optOutcomeConfirmed: true,
        ltpFrozen: true,
        frozenLtp: 142.50,
        liveLtp: 142.50
    };
    assert.equal(Engine.isCorruptFrozenPrice(genuine), false);
    assert.equal(Engine.isCorruptFrozenPrice(genuine, 72.10), false);
    const kept = Engine.reconcileMasterStatus(genuine, 72.10, { fromLiveOc: true });
    assert.equal(kept.liveLtp, 142.50);
    assert.equal(kept.status, 'TGT_2_HIT');
    assert.equal(kept.ltpFrozen, true);
});


