import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function createNotifHubSandbox(initialStorage = new Map(), opts = {}) {
    const code = fs.readFileSync(path.resolve('rf-notif-hub.js'), 'utf8');
    const createStubEl = () => ({
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return true; }
        },
        dataset: {},
        style: {},
        textContent: '',
        innerHTML: '',
        disabled: false,
        checked: false,
        indeterminate: false,
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        appendChild() {}
    });

    const elements = new Map();
    const doc = {
        readyState: 'complete',
        hidden: true,
        addEventListener() {},
        removeEventListener() {},
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, createStubEl());
            return elements.get(id);
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        createDocumentFragment() {
            return { children: [], appendChild(c) { this.children.push(c); } };
        },
        createElement() { return createStubEl(); }
    };

    const intervals = [];
    const timeouts = [];
    const sandbox = {
        window: {},
        globalThis: {},
        document: doc,
        addEventListener() {},
        removeEventListener() {},
        localStorage: {
            get length() { return initialStorage.size; },
            key: i => Array.from(initialStorage.keys())[i] ?? null,
            getItem: k => (initialStorage.has(k) ? initialStorage.get(k) : null),
            setItem: (k, v) => { initialStorage.set(k, String(v)); },
            removeItem: k => { initialStorage.delete(k); }
        },
        fetch: async () => ({ ok: false, json: async () => ({}) }),
        setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
        clearInterval: () => {},
        setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
        clearTimeout: () => {},
        requestAnimationFrame: fn => { fn(); return 1; },
        Math,
        Number,
        Date,
        Map,
        Set,
        Array,
        Object,
        JSON,
        Intl,
        console
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    if (!opts.deferInit) {
        for (const t of timeouts) {
            if (typeof t.fn === 'function' && t.ms <= 100) t.fn();
        }
    }
    return { hub: sandbox.RfNotifHub, storage: initialStorage, runInit: () => timeouts.forEach(t => { if (typeof t.fn === 'function' && t.ms <= 100) t.fn(); }) };
}

test('Notification Hub Pin stays checked across updates, SL/TGT transitions, and page reloads until unchecked', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    const oldRec = hub.upsertSignal({
        id: 'pin_test_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25550',
        expiryTag: '22DEC2026',
        entry: 120,
        liveLtp: 124,
        target1: 145,
        target2: 170,
        sl: 98,
        createdMs: Date.now() - 600000
    });
    const newerRec = hub.upsertSignal({
        id: 'pin_test_2',
        module: 'AI DIGITAL',
        symbol: 'BANKNIFTY',
        side: 'PUT',
        strike: '63000',
        expiryTag: '29DEC2026',
        entry: 220,
        liveLtp: 225,
        target1: 260,
        target2: 300,
        sl: 185,
        createdMs: Date.now() - 60000
    });
    assert.ok(oldRec && newerRec);

    // Without pin, newer entry should be first
    assert.equal(hub.getEntries()[0].id, 'pin_test_2');

    // Pin older record -> must jump to index 0
    hub.setRecordPinned(oldRec, true);
    assert.equal(hub.getEntries()[0].id, 'pin_test_1');
    assert.equal(hub.getEntries()[0].pinned, true);

    // Even if re-upserted with pinned: false or settled SL_HIT, pinned lock must keep it checked & in entries at index 0
    hub.upsertSignal({
        id: 'pin_test_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25550',
        expiryTag: '22DEC2026',
        entry: 120,
        liveLtp: 90,
        target1: 145,
        target2: 170,
        sl: 98,
        status: 'SL_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optTroughLtp: 90,
        pinned: false,
        createdMs: Date.now() - 600000
    });
    assert.equal(hub.getEntries()[0].id, 'pin_test_1');
    assert.equal(hub.getEntries()[0].pinned, true);

    // Even a brand new signal arrives later -> pinned entry MUST stay at top
    hub.upsertSignal({
        id: 'pin_test_3',
        module: 'CANDLE CHART BASIC',
        symbol: 'HDFCBANK',
        side: 'CALL',
        strike: '870',
        expiryTag: '29DEC2026',
        entry: 15,
        liveLtp: 16,
        target1: 22,
        target2: 28,
        sl: 11,
        createdMs: Date.now()
    });
    assert.equal(hub.getEntries()[0].id, 'pin_test_1');
    assert.equal(hub.getEntries()[0].pinned, true);

    // Simulate fresh reload using same localStorage
    const { hub: reloadedHub } = createNotifHubSandbox(sharedStorage);
    const reloadedEntries = reloadedHub.getEntries();
    assert.equal(reloadedEntries[0].id, 'pin_test_1');
    assert.equal(reloadedEntries[0].pinned, true);

    // Now explicitly uncheck Pin -> must unpin & move settled SL_HIT record out of top/entries
    reloadedHub.setRecordPinned(reloadedEntries[0], false);
    assert.equal(reloadedHub.getEntries().some(r => r.id === 'pin_test_1' && r.pinned), false);
});

test('Notification Hub reconciles false spot-derived Target/SL Hit against actual option prices', () => {
    const { hub } = createNotifHubSandbox(new Map());

    // Spot hit target, so raw signal claims TGT_2_HIT, yet Live Option LTP (8.35) is far below Tgt 1 (12.54) / Tgt 2 (14.96)
    const unconfirmed = hub.upsertSignal({
        id: 'rec_false_hit_1',
        module: 'CANDLE CHART BASIC',
        symbol: 'HDFCBANK',
        side: 'CALL',
        strike: '870',
        expiryTag: '29DEC2026',
        entry: 7.10,
        liveLtp: 8.35,
        target1: 12.54,
        target2: 14.96,
        sl: 6,
        status: 'TGT_2_HIT',
        resultText: 'Tgt 2 Hit',
        optOutcomeConfirmed: false
    });
    assert.equal(unconfirmed.status, 'OPEN');
    assert.equal(unconfirmed.resultText, 'OPEN');
    assert.ok(unconfirmed.chancePct > 0 && unconfirmed.chancePct < 100);

    // When live option feed genuinely reaches Target 1 (12.80 >= 12.54), confirm TGT_1_HIT
    unconfirmed.liveLtp = 12.80;
    hub.reconcileOptionResultFromPrices(unconfirmed, true);
    assert.equal(unconfirmed.status, 'TGT_1_HIT');
    assert.equal(unconfirmed.resultText, 'Tgt 1 Hit');
    assert.equal(unconfirmed.optOutcomeConfirmed, true);
    assert.equal(unconfirmed.chancePct, 100);

    // When live option feed genuinely reaches Target 2 (15.10 >= 14.96), confirm TGT_2_HIT
    unconfirmed.liveLtp = 15.10;
    hub.reconcileOptionResultFromPrices(unconfirmed, true);
    assert.equal(unconfirmed.status, 'TGT_2_HIT');
    assert.equal(unconfirmed.resultText, 'Tgt 2 Hit');
    assert.equal(unconfirmed.chancePct, 100);

    // Verify false SL Hit when live option LTP is above SL & Entry reverts to OPEN
    const falseSl = hub.upsertSignal({
        id: 'rec_false_sl_1',
        module: 'AI DIGITAL',
        symbol: 'SBIN',
        side: 'PUT',
        strike: '1090',
        expiryTag: '29DEC2026',
        entry: 24.5,
        liveLtp: 26.0,
        target1: 31.0,
        target2: 37.0,
        sl: 19,
        status: 'SL_HIT',
        resultText: 'SL Hit',
        optOutcomeConfirmed: false
    });
    assert.equal(falseSl.status, 'OPEN');
    assert.equal(falseSl.resultText, 'OPEN');
});

test('AI Digital Engine reconciles unconfirmed spot Target Hit against live option ATM LTP when isLiveOc is true', () => {
    const sharedCode = fs.readFileSync(path.resolve('ai-charts-engine.js'), 'utf8');
    const digitalCode = fs.readFileSync(path.resolve('ai-digital-engine.js'), 'utf8');
    const sandbox = {
        window: {},
        globalThis: {},
        Math, Number, Date, Map, Set, Array, Object, JSON
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(sharedCode, sandbox);
    vm.runInNewContext(digitalCode, sandbox);

    const eng = sandbox.RfAiDigitalEngine;
    const marketTimeMs = Date.UTC(2026, 11, 22, 5, 30, 0); // 11:00 AM IST (active NIFTY market hours)
    const plan = {
        optEntry: 100.00,
        optSl: 82,
        optTgt1: 128.00,
        optTgt2: 156.00,
        optPts1: 28,
        optPts2: 56,
        pointsTargeted: '1000',
        contractLabel: '22DEC2026 25550 CE',
        atmStrike: 25550,
        optType: 'CE',
        optDecimals: 2,
        expiryTag: '22DEC2026',
        isLiveOc: true,
        liveAtmPrice: 108.5
    };
    // Spot signal passed its spot target, so signal.status is TARGET_HIT,
    // but live option LTP (108.5) has NOT reached option tgt1 (128.0).
    const rec = eng.buildAiDigitalLedgerRecord('NIFTY', {
        symbol: 'NIFTY',
        category: 'index',
        direction: 'BUY',
        interval: '5m',
        id: 'sig_opt_recon_1',
        signalTime: Math.floor(marketTimeMs / 1000),
        status: 'TARGET_HIT',
        entry: 25500,
        sl: 25440,
        tgt1: 25560,
        tgt2: 25620,
        possibilityPct: 100
    }, plan, { nowMs: marketTimeMs });

    assert.ok(rec);
    assert.equal(rec.status, 'ACTIVE');
    assert.equal(rec.resultText, 'OPEN');
    assert.equal(rec.optOutcomeConfirmed, false);
    assert.ok(rec.possibilityPct > 0 && rec.possibilityPct < 100);
});

test('Notification Hub prevents stale ledger snapshot (12.48) from overwriting live strike LTP (25.90)', () => {
    const sharedStorage = new Map();
    const staleLedger = [
        {
            id: 'aid_sbin_1090_pe',
            symbol: 'SBIN',
            direction: 'SELL',
            optType: 'PE',
            optStrike: 1090,
            expiryTag: '29DEC2026',
            contractLabel: '29DEC2026 1090 PE',
            lotSize: 750,
            entry: '₹14.00',
            liveLtp: 12.48,
            tgt1: '₹30.00',
            tgt2: '₹36.00',
            sl: '₹9',
            status: 'ACTIVE',
            resultText: 'OPEN',
            isLiveOc: false,
            timestampMs: Date.now() - 120000
        }
    ];
    sharedStorage.set('rf_ai_digital_ledger_v1', JSON.stringify(staleLedger));

    const { hub } = createNotifHubSandbox(sharedStorage);
    let rec = hub.getEntries().find(r => r.symbolBase === 'SBIN' && String(r.strike) === '1090');
    assert.ok(rec);
    assert.equal(rec.liveLtp, 12.48);

    // Live Option Chain quote arrives at 25.90 for exact SBIN|29DEC2026|1090|PE
    const key = hub.getOptionBatchKey(rec);
    assert.equal(key, 'SBIN|29DEC2026|1090|PE');
    hub.ingestOptionBatchQuotes([
        {
            key,
            ltp: 25.90,
            change: 11.90,
            expiry: '2026-12-29',
            strike: 1090,
            atmStrike: 1090,
            matchedExact: true
        }
    ]);
    hub.applyOptionBatchQuoteToRecord(rec);
    assert.equal(rec.liveLtp, 25.90);
    assert.equal(rec.isLiveOcLtp, true);

    // Periodic 5s syncFromExistingLedgers() and preserveLiveLtp upserts MUST NOT revert 25.90 -> 12.48
    hub.syncFromExistingLedgers();
    hub.upsertSignal({
        id: 'aid_sbin_1090_pe',
        module: 'AI DIGITAL',
        symbol: 'SBIN',
        side: 'PUT',
        strike: '1090',
        expiryTag: '29DEC2026',
        entry: 14.00,
        liveLtp: 12.48,
        target1: 30,
        target2: 36,
        sl: 9
    }, { skipRender: true, preserveLiveLtp: true });

    rec = hub.getEntries().find(r => r.symbolBase === 'SBIN' && String(r.strike) === '1090');
    assert.equal(rec.liveLtp, 25.90);
});

test('applyOptionBatchQuoteToRecord rejects mismatched expiry, non-exact match, or wrong strike quotes', () => {
    const { hub } = createNotifHubSandbox(new Map());
    const rec = hub.upsertSignal({
        id: 'strict_guard_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25550',
        expiryTag: '29DEC2026',
        entry: 80,
        liveLtp: 82.30,
        target1: 105,
        target2: 130,
        sl: 65,
        isLiveOcLtp: true
    });
    const key = hub.getOptionBatchKey(rec);
    assert.equal(key, 'NIFTY|29DEC2026|25550|CE');

    // Mismatched expiry (22DEC2026 returning 4.65 under 29DEC2026 key) must be rejected
    hub.ingestOptionBatchQuotes([
        { key, ltp: 4.65, expiry: '2026-12-22', strike: 25550, matchedExact: true }
    ]);
    assert.equal(hub.applyOptionBatchQuoteToRecord(rec), 0);
    assert.equal(rec.liveLtp, 82.30);

    // Non-exact strike fallback must be rejected
    hub.ingestOptionBatchQuotes([
        { key, ltp: 12.48, expiry: '2026-12-29', strike: 25800, matchedExact: false }
    ]);
    assert.equal(hub.applyOptionBatchQuoteToRecord(rec), 0);
    assert.equal(rec.liveLtp, 82.30);

    // Distant strike even if flagged matchedExact must be rejected
    hub.ingestOptionBatchQuotes([
        { key, ltp: 12.48, expiry: '2026-12-29', strike: 25800, matchedExact: true }
    ]);
    assert.equal(hub.applyOptionBatchQuoteToRecord(rec), 0);
    assert.equal(rec.liveLtp, 82.30);

    // Exact expiry + exact strike updates cleanly
    hub.ingestOptionBatchQuotes([
        { key, ltp: 84.15, expiry: '2026-12-29', strike: 25550, matchedExact: true }
    ]);
    hub.applyOptionBatchQuoteToRecord(rec);
    assert.equal(rec.liveLtp, 84.15);
});

test('AI Digital Engine resolveLedgerItemLiveLtp rejects mismatched expiry or distant wrong strike', () => {
    const sharedCode = fs.readFileSync(path.resolve('ai-charts-engine.js'), 'utf8');
    const digitalCode = fs.readFileSync(path.resolve('ai-digital-engine.js'), 'utf8');
    const sandbox = {
        window: {},
        globalThis: {},
        Math, Number, Date, Map, Set, Array, Object, JSON
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(sharedCode, sandbox);
    vm.runInNewContext(digitalCode, sandbox);

    const eng = sandbox.RfAiDigitalEngine;
    const item = {
        symbol: 'NIFTY',
        direction: 'BUY',
        expiryTag: '29DEC2026',
        contractLabel: '29DEC2026 25550 CE',
        optStrike: 25550,
        optType: 'CE',
        optDecimals: 2,
        entry: '₹80.00',
        liveLtp: 82.30
    };

    // Wrong expiry OC chain (2026-12-22) must be ignored -> keeps stored 82.30
    const wrongExpOc = {
        expiry: '2026-12-22',
        rows: [{ strike: 25550, ceLtp: 4.65, peLtp: 18.20 }]
    };
    const resWrongExp = eng.resolveLedgerItemLiveLtp(item, wrongExpOc);
    assert.equal(resWrongExp.ltp, 82.30);

    // Same expiry but strike 25550 missing (only 25800 present) must NOT jump to 12.48
    const wrongStrikeOc = {
        expiry: '2026-12-29',
        rows: [{ strike: 25800, ceLtp: 12.48, peLtp: 290.00 }]
    };
    const resWrongStrike = eng.resolveLedgerItemLiveLtp(item, wrongStrikeOc);
    assert.equal(resWrongStrike.ltp, 82.30);

    // Exact expiry + exact strike updates to 83.75
    const validOc = {
        expiry: '2026-12-29',
        rows: [{ strike: 25550, ceLtp: 83.75, peLtp: 140.00 }]
    };
    const resValid = eng.resolveLedgerItemLiveLtp(item, validOc);
    assert.equal(resValid.ltp, 83.75);
});

test('Hard-coded Lock keeps locked entry at row 0 across restarts, empty ledgers, status changes, and newer signals until unlocked', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    const lockedRec = hub.upsertSignal({
        id: 'hard_lock_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25600',
        expiryTag: '29DEC2026',
        entry: 110,
        liveLtp: 115,
        target1: 140,
        target2: 170,
        sl: 85,
        createdMs: Date.now() - 3600000
    });
    assert.ok(lockedRec);

    hub.setRecordLocked(lockedRec, true);
    assert.equal(hub.isRecordLocked(lockedRec), true);
    assert.equal(hub.getLockedRecords().some(r => r.id === 'hard_lock_1'), true);
    assert.ok(sharedStorage.has('rf_notif_locked_records_v1'));

    // Simulate system restart / wiped primary hub storage & ledgers (only rf_notif_locked_records_v1 remains)
    sharedStorage.delete('rf_notif_hub_v1');
    sharedStorage.delete('rf_ai_digital_master_ledger_v2');
    sharedStorage.delete('rf_aio_master_signal_log_v1');

    const { hub: restartedHub } = createNotifHubSandbox(sharedStorage);
    assert.equal(restartedHub.getEntries()[0]?.id, 'hard_lock_1');
    assert.equal(restartedHub.isRecordLocked(restartedHub.getEntries()[0]), true);

    // Even when brand-new signals arrive or locked entry hits SL/T2, locked entry remains at index 0
    restartedHub.upsertSignal({
        id: 'newer_signal_after_lock',
        module: 'AI DIGITAL',
        symbol: 'BANKNIFTY',
        side: 'PUT',
        strike: '63000',
        expiryTag: '29DEC2026',
        entry: 210,
        liveLtp: 215,
        target1: 250,
        target2: 290,
        sl: 180,
        createdMs: Date.now() + 60000
    });
    restartedHub.upsertSignal({
        id: 'hard_lock_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25600',
        expiryTag: '29DEC2026',
        entry: 110,
        liveLtp: 175,
        target1: 140,
        target2: 170,
        sl: 85,
        status: 'TGT_2_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optPeakLtp: 175
    });
    assert.equal(restartedHub.getEntries()[0]?.id, 'hard_lock_1');
    assert.equal(restartedHub.isRecordLocked(restartedHub.getEntries()[0]), true);

    // Explicitly unlock -> removes from rf_notif_locked_records_v1 and allows normal sorting/archiving
    restartedHub.setRecordLocked(restartedHub.getEntries()[0], false);
    assert.equal(restartedHub.isRecordLocked('hard_lock_1'), false);
    assert.equal(restartedHub.getLockedRecords().length, 0);
});

test('Seen / Unseen eye toggle defaults new signals to unseen and persists seen state across reloads', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    const rec = hub.upsertSignal({
        id: 'seen_test_1',
        sigId: 'sig_seen_shared_99',
        module: 'CANDLE CHART BASIC',
        symbol: 'RELIANCE',
        side: 'CALL',
        strike: '1500',
        expiryTag: '29DEC2026',
        entry: 32,
        liveLtp: 34,
        target1: 40,
        target2: 48,
        sl: 25
    });
    assert.ok(rec);
    assert.equal(hub.isRecordUnseen(rec), true);
    assert.equal(hub.isRecordSeen(rec), false);

    hub.setRecordSeen(rec, true);
    assert.equal(hub.isRecordUnseen(rec), false);
    assert.equal(hub.isRecordSeen(rec), true);
    assert.equal(hub.isRecordSeen({ id: 'aio_sig_seen_shared_99', sigId: 'sig_seen_shared_99' }), true);
    assert.ok(sharedStorage.has('rf_notif_seen_v1'));

    const { hub: reloadedHub } = createNotifHubSandbox(sharedStorage);
    const reloadedRec = reloadedHub.getEntries().find(r => r.id === 'seen_test_1');
    assert.ok(reloadedRec);
    assert.equal(reloadedHub.isRecordSeen(reloadedRec), true);
    assert.equal(reloadedHub.isRecordUnseen(reloadedRec), false);
    assert.equal(reloadedHub.isRecordSeen({ id: 'aid_ai_digital_sig_seen_shared_99', sigId: 'sig_seen_shared_99' }), true);
});

test('Permanent Delete removes selected records from hub, locks, and module ledgers and blocks respawning', () => {
    const sharedStorage = new Map();
    sharedStorage.set('rf_ai_digital_master_ledger_v2', JSON.stringify([
        {
            id: 'del_aid_1',
            symbol: 'TCS',
            direction: 'BUY',
            optType: 'CE',
            optStrike: 3500,
            expiryTag: '29DEC2026',
            contractLabel: '29DEC2026 3500 CE',
            entry: '₹45.00',
            liveLtp: 47.00,
            tgt1: '₹55.00',
            tgt2: '₹65.00',
            sl: '₹35',
            status: 'ACTIVE',
            timestampMs: Date.now()
        }
    ]));
    sharedStorage.set('rf_aio_master_signal_log_v1', JSON.stringify([
        {
            id: 'del_aio_1',
            symbol: 'INFY',
            direction: 'SELL',
            optType: 'PE',
            optStrike: 1600,
            expiryTag: '29DEC2026',
            entry: 28,
            liveLtp: 29,
            target1: 35,
            target2: 42,
            sl: 21,
            createdMs: Date.now()
        }
    ]));

    const { hub } = createNotifHubSandbox(sharedStorage);
    const target = hub.getEntries().find(r => r.id === 'del_aid_1' || r.symbolBase === 'TCS');
    assert.ok(target);
    hub.setRecordLocked(target, true);
    assert.equal(hub.isRecordLocked(target), true);

    hub.setRecordSelected(target.id, true);
    const deletedCount = hub.permanentlyDeleteSelected();
    assert.ok(deletedCount >= 1);

    assert.equal(hub.isDeletedRecord(target), true);
    assert.equal(hub.isRecordLocked(target), false);
    assert.equal(hub.getEntries().some(r => r.id === target.id), false);
    assert.equal(hub.getArchive().some(r => r.id === target.id), false);

    const aidAfter = JSON.parse(sharedStorage.get('rf_ai_digital_master_ledger_v2') || '[]');
    assert.equal(aidAfter.some(r => r.id === 'del_aid_1'), false);

    // Respawn attempts via upsertSignal or reload must be blocked permanently
    const respawned = hub.upsertSignal({
        id: 'del_aid_1',
        module: 'AI DIGITAL',
        symbol: 'TCS',
        side: 'CALL',
        strike: '3500',
        expiryTag: '29DEC2026',
        entry: 45,
        liveLtp: 48,
        target1: 55,
        target2: 65,
        sl: 35
    });
    assert.equal(respawned, null);
    assert.equal(hub.getEntries().some(r => r.id === target.id || r.id === 'del_aid_1'), false);

    const { hub: reloadedHub } = createNotifHubSandbox(sharedStorage);
    assert.equal(reloadedHub.isDeletedRecord('del_aid_1'), true);
    assert.equal(reloadedHub.getEntries().some(r => r.id === target.id || r.id === 'del_aid_1'), false);
});

test('Early upsertSignal before init timeout and Logout/Login (onAuthSessionChanged) never wipe Locked or Seen state', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    const sig = hub.upsertSignal({
        id: 'aio_auth_persist_1',
        sigId: 'auth_persist_1',
        module: 'ALL-IN-ONE TERMINAL',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25550',
        expiryTag: '29DEC2026',
        entry: 105,
        liveLtp: 109,
        target1: 130,
        target2: 155,
        sl: 85
    });
    assert.ok(sig);
    hub.setRecordLocked(sig, true);
    hub.setRecordSeen(sig, true);
    assert.equal(hub.isRecordLocked(sig), true);
    assert.equal(hub.isRecordSeen(sig), true);

    // Boot a new runtime WITHOUT running deferred init() yet (deferInit: true) and immediately call upsertSignal
    const { hub: earlyBootHub, runInit } = createNotifHubSandbox(sharedStorage, { deferInit: true });
    earlyBootHub.upsertSignal({
        id: 'early_other_sig',
        module: 'AI DIGITAL',
        symbol: 'BANKNIFTY',
        side: 'PUT',
        strike: '63100',
        expiryTag: '29DEC2026',
        entry: 200,
        liveLtp: 204,
        target1: 240,
        target2: 280,
        sl: 165
    });
    runInit();

    const restored = earlyBootHub.getEntries().find(r => r.id === 'aio_auth_persist_1');
    assert.ok(restored);
    assert.equal(earlyBootHub.isRecordLocked(restored), true);
    assert.equal(earlyBootHub.isRecordSeen(restored), true);
    assert.equal(earlyBootHub.getEntries()[0].id, 'aio_auth_persist_1');

    // Simulate Logout -> Re-Login calling onAuthSessionChanged()
    earlyBootHub.onAuthSessionChanged({ uid: 'test_user_1' });
    const afterRelogin = earlyBootHub.getEntries().find(r => r.id === 'aio_auth_persist_1');
    assert.ok(afterRelogin);
    assert.equal(earlyBootHub.isRecordLocked(afterRelogin), true);
    assert.equal(earlyBootHub.isRecordSeen(afterRelogin), true);
    assert.equal(earlyBootHub.isRecordSeen({ id: 'auth_persist_1', sigId: 'auth_persist_1', symbol: 'NIFTY50', entry: 105 }), true);
});

test('Target 1, Target 2, and SL Hit keep entry Seen and never create Unseen alerts; only new OPEN signals start Unseen', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    // 1. Fresh OPEN chart signal starts Unseen
    const freshOpen = hub.upsertSignal({
        id: 'open_new_1',
        sigId: 'sig_open_new_1',
        module: 'AI CHARTS',
        symbol: 'RELIANCE',
        side: 'CALL',
        strike: '1500',
        expiryTag: '29DEC2026',
        entry: 30,
        liveLtp: 31.5,
        target1: 38,
        target2: 46,
        sl: 24
    });
    assert.equal(hub.isRecordUnseen(freshOpen), true);
    assert.equal(hub.isRecordSeen(freshOpen), false);

    // Mark it Seen, then hit Target 1 -> MUST remain Seen (both entry and any event log row)
    hub.setRecordSeen(freshOpen, true);
    assert.equal(hub.isRecordSeen(freshOpen), true);

    hub.upsertSignal({
        id: 'open_new_1',
        sigId: 'sig_open_new_1',
        module: 'AI CHARTS',
        symbol: 'RELIANCE',
        side: 'CALL',
        strike: '1500',
        expiryTag: '29DEC2026',
        entry: 30,
        liveLtp: 39.5,
        target1: 38,
        target2: 46,
        sl: 24,
        status: 'TGT_1_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optPeakLtp: 39.5
    });
    const afterT1 = hub.getEntries().find(r => r.id === 'open_new_1');
    assert.ok(afterT1);
    assert.equal(afterT1.status, 'TGT_1_HIT');
    assert.equal(hub.isRecordSeen(afterT1), true);
    assert.equal(hub.isRecordUnseen(afterT1), false);

    // Hit Target 2 -> moves to Contract Over archive, MUST remain Seen & events remain Seen
    hub.upsertSignal({
        id: 'open_new_1',
        sigId: 'sig_open_new_1',
        module: 'AI CHARTS',
        symbol: 'RELIANCE',
        side: 'CALL',
        strike: '1500',
        expiryTag: '29DEC2026',
        entry: 30,
        liveLtp: 47.0,
        target1: 38,
        target2: 46,
        sl: 24,
        status: 'TGT_2_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optPeakLtp: 47.0
    });
    const archivedT2 = hub.getArchive().find(r => r.id === 'open_new_1');
    assert.ok(archivedT2);
    assert.equal(hub.isRecordSeen(archivedT2), true);
    const matchingEvents = hub.getEvents().filter(e => e.recId === 'open_new_1');
    assert.ok(matchingEvents.length > 0);
    assert.equal(matchingEvents.every(e => hub.isRecordSeen(e)), true);

    // 2. Even an untouched OPEN entry hitting SL_HIT MUST NOT become Unseen
    hub.upsertSignal({
        id: 'sl_entry_1',
        module: 'AI DIGITAL',
        symbol: 'TCS',
        side: 'PUT',
        strike: '3500',
        expiryTag: '29DEC2026',
        entry: 50,
        liveLtp: 51,
        target1: 62,
        target2: 75,
        sl: 38
    });
    assert.equal(hub.isRecordUnseen(hub.getEntries().find(r => r.id === 'sl_entry_1')), true);

    hub.upsertSignal({
        id: 'sl_entry_1',
        module: 'AI DIGITAL',
        symbol: 'TCS',
        side: 'PUT',
        strike: '3500',
        expiryTag: '29DEC2026',
        entry: 50,
        liveLtp: 36,
        target1: 62,
        target2: 75,
        sl: 38,
        status: 'SL_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optTroughLtp: 36
    });
    const slArchived = hub.getArchive().find(r => r.id === 'sl_entry_1');
    assert.ok(slArchived);
    assert.equal(hub.isRecordSeen(slArchived), true);
    assert.equal(hub.isRecordUnseen(slArchived), false);
});

test('Bulk Eye header toggle switches all visible rows Seen/Unseen and persists across reload', () => {
    const sharedStorage = new Map();
    const { hub } = createNotifHubSandbox(sharedStorage);

    const a = hub.upsertSignal({
        id: 'bulk_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25500',
        expiryTag: '29DEC2026',
        entry: 95,
        liveLtp: 97,
        target1: 115,
        target2: 140,
        sl: 78
    });
    const b = hub.upsertSignal({
        id: 'bulk_2',
        module: 'CANDLE CHART BASIC',
        symbol: 'HDFCBANK',
        side: 'PUT',
        strike: '870',
        expiryTag: '29DEC2026',
        entry: 18,
        liveLtp: 19,
        target1: 24,
        target2: 30,
        sl: 13
    });
    assert.equal(hub.isRecordUnseen(a), true);
    assert.equal(hub.isRecordUnseen(b), true);

    // 1st click on Header Eye -> marks all Seen
    const firstState = hub.toggleVisibleSeen(hub.getEntries());
    assert.equal(firstState, true);
    assert.equal(hub.getEntries().every(r => hub.isRecordSeen(r)), true);

    // Verify reload preserves All Seen
    const { hub: reloaded1 } = createNotifHubSandbox(sharedStorage);
    assert.equal(reloaded1.getEntries().every(r => reloaded1.isRecordSeen(r)), true);

    // 2nd click on Header Eye -> marks all Unseen and persists across reload
    const secondState = reloaded1.toggleVisibleSeen(reloaded1.getEntries());
    assert.equal(secondState, false);
    assert.equal(reloaded1.getEntries().every(r => reloaded1.isRecordUnseen(r)), true);

    const { hub: reloaded2 } = createNotifHubSandbox(sharedStorage);
    assert.equal(reloaded2.getEntries().every(r => reloaded2.isRecordUnseen(r)), true);
});

test('Contract Over 4-module filters accurately isolate each module archive', () => {
    const { hub } = createNotifHubSandbox(new Map());
    const mods = [
        { id: 'co_aio', module: 'ALL-IN-ONE TERMINAL', modKey: 'aio', sym: 'GOLDM', strike: '78000' },
        { id: 'co_ccb', module: 'CANDLE CHART BASIC', modKey: 'candle_chart_basic', sym: 'HDFCBANK', strike: '870' },
        { id: 'co_aid', module: 'AI DIGITAL', modKey: 'ai_digital', sym: 'NIFTY50', strike: '25550' },
        { id: 'co_aic', module: 'AI CHARTS', modKey: 'ai_charts', sym: 'BANKNIFTY', strike: '63000' }
    ];
    mods.forEach((m, idx) => {
        hub.upsertSignal({
            id: m.id,
            module: m.module,
            symbol: m.sym,
            side: 'CALL',
            strike: m.strike,
            expiryTag: '29DEC2026',
            entry: 50 + idx * 10,
            liveLtp: 100 + idx * 10,
            target1: 70 + idx * 10,
            target2: 90 + idx * 10,
            sl: 35 + idx * 10,
            status: 'TGT_2_HIT',
            optOutcomeConfirmed: true,
            isLiveOcLtp: true,
            optPeakLtp: 100 + idx * 10
        });
    });

    hub.setActiveView('contract_over');
    hub.setContractOverFilter('all');
    assert.equal(hub.getFilteredRows().length, 4);

    for (const m of mods) {
        hub.setContractOverFilter(m.modKey);
        const rows = hub.getFilteredRows();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].moduleId, m.modKey);
        assert.equal(rows[0].id, m.id);
    }

    hub.setContractOverFilter('all');
    assert.equal(hub.getFilteredRows().length, 4);
});

test('Batched ledger sync avoids localStorage write storms and skips unchanged ledgers while single new signals render immediately', () => {
    const code = fs.readFileSync(path.resolve('rf-notif-hub.js'), 'utf8');
    let setItemCalls = 0;
    let tbodyWrites = 0;
    const rawStorage = new Map();
    const createEl = (id = '') => ({
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        dataset: {},
        style: {},
        textContent: '',
        _html: '',
        get innerHTML() { return this._html; },
        set innerHTML(v) { this._html = v; if (id === 'notification-msg-tbody') tbodyWrites += 1; },
        disabled: false,
        checked: false,
        indeterminate: false,
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        appendChild() { if (id === 'notification-msg-tbody') tbodyWrites += 1; }
    });
    const elements = new Map();
    const timeouts = [];
    const sandbox = {
        window: {},
        globalThis: {},
        document: {
            readyState: 'complete',
            hidden: false,
            addEventListener() {},
            removeEventListener() {},
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, createEl(id));
                return elements.get(id);
            },
            querySelector() { return null; },
            querySelectorAll() { return []; },
            createDocumentFragment() { return { children: [], appendChild(c) { this.children.push(c); } }; },
            createElement() { return createEl(); }
        },
        addEventListener() {},
        removeEventListener() {},
        localStorage: {
            get length() { return rawStorage.size; },
            key: i => Array.from(rawStorage.keys())[i] ?? null,
            getItem: k => (rawStorage.has(k) ? rawStorage.get(k) : null),
            setItem: (k, v) => { setItemCalls += 1; rawStorage.set(k, String(v)); },
            removeItem: k => { rawStorage.delete(k); }
        },
        fetch: async () => ({ ok: false, json: async () => ({}) }),
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
        clearTimeout: () => {},
        requestAnimationFrame: fn => { fn(); return 1; },
        Math, Number, Date, Map, Set, Array, Object, JSON, Intl, console
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    timeouts.forEach(t => { if (t.ms <= 100) t.fn(); });

    const items = Array.from({ length: 50 }, (_, i) => ({
        id: `batch_${i}`,
        sigId: `sig_batch_${i}`,
        source: i % 2 === 0 ? 'ai_digital' : 'ai_charts',
        symbol: `SYM${i}`,
        scriptCode: `SYM${i}`,
        contractLabel: `SYM${i} 1000 CE`,
        direction: 'BUY',
        optType: 'CE',
        optStrike: 1000 + i * 50,
        expiryTag: '29DEC2026',
        entry: 100 + i,
        liveLtp: 102 + i,
        tgt1: 120 + i,
        tgt2: 140 + i,
        sl: 85 + i,
        possibilityPct: 88,
        status: 'OPEN',
        timestamp: Date.now() - 10 * 60 * 1000 - i * 1000
    }));
    rawStorage.set('rf_ai_digital_master_ledger_v2', JSON.stringify(items));

    setItemCalls = 0;
    sandbox.RfNotifHub.syncFromExistingLedgers(false);
    assert.ok(setItemCalls > 0 && setItemCalls <= 10, `Expected <= 10 localStorage writes for 50-item batch, got ${setItemCalls}`);
    assert.equal(sandbox.RfNotifHub.getEntries().length, 50);

    setItemCalls = 0;
    sandbox.RfNotifHub.syncFromExistingLedgers(false);
    assert.equal(setItemCalls, 0, `Expected 0 writes for unchanged ledger, got ${setItemCalls}`);

    tbodyWrites = 0;
    sandbox.appendNotificationMsgLog({
        id: 'instant_tip_1',
        module: 'AI CHARTS',
        symbol: 'BANKNIFTY',
        symbolCode: 'BANKNIFTY',
        contractLabel: 'BANKNIFTY 63000 CE',
        direction: 'BUY',
        optionType: 'CE',
        strike: '63000',
        expiryTag: '29DEC2026',
        entry: 250,
        liveLtp: 252,
        target1: 290,
        target2: 330,
        sl: 220,
        chancePct: 91,
        status: 'OPEN',
        timestampMs: Date.now()
    });
    assert.ok(tbodyWrites > 0, 'Expected immediate tbody render for brand-new signal');
    assert.equal(sandbox.RfNotifHub.getEntries().some(r => r.id === 'instant_tip_1'), true);
});

test('Anti-spam Active Trade Lock blocks 15+ duplicate ticks for same Strike/Index and locks single Entry/T1/T2/SL', () => {
    const { hub } = createNotifHubSandbox(new Map());
    const baseMs = Date.now() - 20 * 60 * 1000;

    // Valid >= 85% Special Index setup
    const first = hub.upsertSignal({
        id: 'sensex_lock_1',
        module: 'AI CHARTS',
        symbol: 'SENSEX',
        side: 'CALL',
        strike: '83000',
        expiryTag: '24DEC2026',
        entry: 280.00,
        liveLtp: 280.00,
        target1: 350.00,
        target2: 430.00,
        sl: 245,
        chancePct: 92,
        confluenceScore: 92,
        isSpecialIndex: true,
        specialTag: '★ SPECIAL INDEX',
        createdMs: baseMs
    });
    assert.ok(first);
    assert.equal(first.chancePct, 92, 'Must preserve verified >= 85% confluence score instead of dropping to entry progress ratio');

    // Simulate 15 duplicate tick entries at slightly different prices within 2 minutes
    for (let i = 1; i <= 15; i++) {
        hub.upsertSignal({
            id: `sensex_spam_${i}`,
            module: 'AI CHARTS',
            symbol: 'SENSEX',
            side: 'CALL',
            strike: '83000',
            expiryTag: '24DEC2026',
            entry: 280.00 + i * 2.5,
            liveLtp: 280.00 + i * 2.5,
            target1: 360.00 + i * 2,
            target2: 440.00 + i * 2,
            sl: 250 + i,
            chancePct: 90,
            createdMs: baseMs + i * 8000
        });
    }

    // Even a shifted strike on the same OPEN index within 15 min must be blocked
    const shiftedBlocked = hub.upsertSignal({
        id: 'sensex_shifted_83100',
        module: 'AI CHARTS',
        symbol: 'SENSEX',
        side: 'CALL',
        strike: '83100',
        expiryTag: '24DEC2026',
        entry: 230.00,
        liveLtp: 230.00,
        target1: 295.00,
        target2: 375.00,
        sl: 195,
        chancePct: 91,
        createdMs: baseMs + 180000
    });
    assert.equal(shiftedBlocked, null, 'Shifted strike on same OPEN index must be blocked');

    const sensexRows = hub.getEntries().filter(r => r.symbolBase.includes('SENSEX'));
    assert.equal(sensexRows.length, 1, 'Expected strictly 1 locked row for SENSEX 83000 CE');
    assert.equal(sensexRows[0].entry, 280.00, 'Locked Entry Price must never shift on duplicate tick entries');
    assert.equal(sensexRows[0].target1, 350.00, 'Locked Target 1 must stay fixed');
    assert.equal(sensexRows[0].target2, 430.00, 'Locked Target 2 must stay fixed');
    assert.equal(sensexRows[0].sl, 245, 'Locked Stop Loss must stay fixed');
});

test('Weak signals below 85% CHANCE % are strictly blocked and discarded; settled trade allows new >= 85% setup after 15m cooldown', () => {
    const { hub } = createNotifHubSandbox(new Map());
    const t0 = Date.now() - 30 * 60 * 1000;

    for (const weakPct of [25, 48, 63, 74, 84]) {
        const res = hub.upsertSignal({
            id: `weak_${weakPct}`,
            module: 'AI CHARTS',
            symbol: 'NIFTY50',
            side: 'CALL',
            strike: '25500',
            expiryTag: '29DEC2026',
            entry: 150,
            liveLtp: 150,
            target1: 210,
            target2: 280,
            sl: 120,
            chancePct: weakPct,
            isSpecialIndex: weakPct === 63,
            createdMs: t0
        });
        assert.equal(res, null, `Expected weak ${weakPct}% signal to be blocked`);
    }
    assert.equal(hub.getEntries().length, 0);

    // Valid >= 85% trade enters cleanly
    const valid1 = hub.upsertSignal({
        id: 'nifty_valid_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25500',
        expiryTag: '29DEC2026',
        entry: 150,
        liveLtp: 150,
        target1: 210,
        target2: 280,
        sl: 120,
        chancePct: 88,
        createdMs: t0
    });
    assert.ok(valid1);

    // Settle it via Target 2 Hit
    hub.upsertSignal({
        id: 'nifty_valid_1',
        module: 'AI CHARTS',
        symbol: 'NIFTY50',
        side: 'CALL',
        strike: '25500',
        expiryTag: '29DEC2026',
        entry: 150,
        liveLtp: 285,
        target1: 210,
        target2: 280,
        sl: 120,
        status: 'TGT_2_HIT',
        optOutcomeConfirmed: true,
        isLiveOcLtp: true,
        optPeakLtp: 285
    });

    // Within 15-minute cooldown -> MUST be blocked (including NIFTY alias vs NIFTY50)
    const tooSoon = hub.upsertSignal({
        id: 'nifty_too_soon',
        module: 'AI DIGITAL',
        symbol: 'NIFTY',
        side: 'CALL',
        strike: '25550',
        expiryTag: '29DEC2026',
        entry: 140,
        liveLtp: 140,
        target1: 200,
        target2: 270,
        sl: 110,
        chancePct: 90,
        createdMs: t0 + 5 * 60 * 1000
    });
    assert.equal(tooSoon, null, 'Re-entry within 15-min cooldown must be blocked');

    // After 15-minute cooldown & previous trade settled -> ALLOWED cleanly
    const afterCooldown = hub.upsertSignal({
        id: 'nifty_after_cooldown',
        module: 'AI CHARTS',
        symbol: 'NIFTY',
        side: 'CALL',
        strike: '25600',
        expiryTag: '29DEC2026',
        entry: 145,
        liveLtp: 145,
        target1: 205,
        target2: 275,
        sl: 115,
        chancePct: 91,
        createdMs: t0 + 16 * 60 * 1000
    });
    assert.ok(afterCooldown, 'New >= 85% signal after settlement + 15m cooldown must be allowed');
});

test('Global Active Trade Lock spans all 4 modules (incl. GOLD/GOLDM), caps OPEN CHANCE % strictly at 85%-95%, and blocks mid-candle signals', () => {
    const { hub } = createNotifHubSandbox(new Map());
    const baseMs = Date.now() - 10 * 60 * 1000;

    // 1. Mid-candle forming signal must be strictly blocked across any module
    const midCandle = hub.upsertSignal({
        id: 'mid_candle_gold_1',
        module: 'ALL-IN-ONE TERMINAL',
        symbol: 'GOLD',
        side: 'CALL',
        strike: '123500',
        expiryTag: '05FEB2027',
        entry: 1600,
        liveLtp: 1600,
        target1: 1750,
        target2: 1900,
        sl: 1520,
        chancePct: 92,
        isConfirmedClosedCandle: false,
        createdMs: baseMs
    });
    assert.equal(midCandle, null, 'Mid-candle unclosed bar signal must be rejected');

    // 2. Confirmed closed-candle GOLD signal enters with chance capped strictly at 95% (even if raw score is 100)
    const goldOpen = hub.upsertSignal({
        id: 'aio_gold_lock_1',
        module: 'ALL-IN-ONE TERMINAL',
        symbol: 'GOLD',
        side: 'CALL',
        strike: '123500',
        expiryTag: '05FEB2027',
        entry: 1600,
        liveLtp: 1600,
        target1: 1750,
        target2: 1900,
        sl: 1520,
        chancePct: 100,
        confluenceScore: 100,
        isConfirmedClosedCandle: true,
        createdMs: baseMs
    });
    assert.ok(goldOpen);
    assert.equal(goldOpen.chancePct, 95, 'OPEN CHANCE % must be strictly capped at 95%');

    // 3. Cross-module duplicate GOLDM signals from CCB, AI DIGITAL, and AI CHARTS MUST all be blocked
    for (const mod of ['CANDLE CHART BASIC', 'AI DIGITAL', 'AI CHARTS']) {
        const dup = hub.upsertSignal({
            id: `dup_${mod}_goldm`,
            module: mod,
            symbol: 'GOLDM',
            side: 'CALL',
            strike: '123500',
            expiryTag: '05FEB2027',
            entry: 1612,
            liveLtp: 1612,
            target1: 1765,
            target2: 1920,
            sl: 1530,
            chancePct: 90,
            isConfirmedClosedCandle: true,
            createdMs: baseMs + 30000
        });
        assert.ok(dup, 'Expected merge/update return on exact OPEN strike match');
    }
    const goldRows = hub.getEntries().filter(r => r.symbolBase.includes('GOLD'));
    assert.equal(goldRows.length, 1, 'Cross-module GOLD/GOLDM entries must collapse into strictly 1 locked row');
    assert.equal(goldRows[0].entry, 1600, 'Locked Entry Price from first module must stay untouched');
    assert.equal(goldRows[0].moduleLabel, 'ALL-IN-ONE TERMINAL', 'Original module tag must stay locked');

    // 4. Shifted strike GOLDM 124000 from AI CHARTS while GOLD 123500 is OPEN must be strictly blocked
    const shiftedGold = hub.upsertSignal({
        id: 'shifted_goldm_124000',
        module: 'AI CHARTS',
        symbol: 'GOLDM',
        side: 'CALL',
        strike: '124000',
        expiryTag: '05FEB2027',
        entry: 1420,
        liveLtp: 1420,
        target1: 1580,
        target2: 1740,
        sl: 1340,
        chancePct: 91,
        isConfirmedClosedCandle: true,
        createdMs: baseMs + 60000
    });
    assert.equal(shiftedGold, null, 'Cross-module shifted strike on same OPEN GOLD/GOLDM position must be blocked');
});

