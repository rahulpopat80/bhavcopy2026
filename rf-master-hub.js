// =========================================================================
// Rahul Finance — Master Super-AI Command Hub UI Controller
// Unifies SPECIAL INDEX (>75%), SPECIAL MCX (>=85%), SPECIAL EQUITY (>=85%)
// with 0ms sync to SPECIAL MSG, Web Audio API Synthesizer, Cross-Device
// Tombstone Sync, and DAILY MAX LOSS AUTO-STOP Capital Protection Shield.
// =========================================================================
(function () {
    'use strict';

    const STORAGE_KEY = 'rf_master_hub_state_v1';
    const SOUND_KEY = 'rf_aio_sound_enabled_v1';
    const CLOUD_DOC_ID = 'master_hub_v1';
    const LTP_POLL_MS = 900;
    const FAST_SYNC_MS = 250;
    const CLOUD_DEBOUNCE_MS = 80;
    const NEW_FLASH_MS = 5000;
    const LIVE_CHANNEL_NAME = 'rf_master_hub_live_v1';

    // ---------------------------------------------------------------------
    // Web Audio API Synthesizer (Zero External MP3s)
    // ---------------------------------------------------------------------
    const RfMasterAudio = (function () {
        let ctx = null;
        let lastPlayedAt = Object.create(null);

        function isEnabled() {
            try {
                const raw = localStorage.getItem(SOUND_KEY);
                return raw !== '0' && raw !== 'false';
            } catch (_) {
                return true;
            }
        }

        function ensureCtx(allowCreate) {
            try {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return null;
                if (!ctx && allowCreate) ctx = new Ctx();
                if (ctx && ctx.state === 'suspended') {
                    ctx.resume().catch(() => {});
                }
                return ctx;
            } catch (_) {
                return null;
            }
        }

        function unlock() {
            const c = ensureCtx(true);
            return Boolean(c);
        }

        function canPlay(kind, cooldownMs) {
            const now = Date.now();
            const prev = lastPlayedAt[kind] || 0;
            if (now - prev < cooldownMs) return false;
            lastPlayedAt[kind] = now;
            return true;
        }

        function scheduleTone(c, { freqStart, freqEnd, startAt, dur, type = 'sine', gainPeak = 0.2 }) {
            const osc = c.createOscillator();
            const gain = c.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freqStart, startAt);
            if (freqEnd && freqEnd !== freqStart) {
                osc.frequency.linearRampToValueAtTime(freqEnd, startAt + dur);
            }
            gain.gain.setValueAtTime(0.0001, startAt);
            gain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
            osc.connect(gain);
            gain.connect(c.destination);
            osc.start(startAt);
            osc.stop(startAt + dur + 0.02);
        }

        // Crisp Double High-Pitch Ascending Beep (880Hz -> 1174Hz) for BUY CALL (CE)
        function playCallBeep(force = false) {
            if (!force && (!isEnabled() || !canPlay('ce', 900))) return false;
            const c = ensureCtx(true);
            if (!c) return false;
            const t0 = c.currentTime;
            scheduleTone(c, { freqStart: 880, startAt: t0, dur: 0.11, type: 'triangle', gainPeak: 0.22 });
            scheduleTone(c, { freqStart: 1174.66, startAt: t0 + 0.13, dur: 0.15, type: 'triangle', gainPeak: 0.24 });
            scheduleTone(c, { freqStart: 880, startAt: t0 + 0.34, dur: 0.11, type: 'triangle', gainPeak: 0.22 });
            scheduleTone(c, { freqStart: 1174.66, startAt: t0 + 0.47, dur: 0.18, type: 'triangle', gainPeak: 0.26 });
            return true;
        }

        // Crisp Double Low-Pitch Descending Beep (660Hz -> 440Hz) for BUY PUT (PE)
        function playPutBeep(force = false) {
            if (!force && (!isEnabled() || !canPlay('pe', 900))) return false;
            const c = ensureCtx(true);
            if (!c) return false;
            const t0 = c.currentTime;
            scheduleTone(c, { freqStart: 660, startAt: t0, dur: 0.12, type: 'triangle', gainPeak: 0.22 });
            scheduleTone(c, { freqStart: 440, startAt: t0 + 0.14, dur: 0.16, type: 'triangle', gainPeak: 0.24 });
            scheduleTone(c, { freqStart: 660, startAt: t0 + 0.36, dur: 0.12, type: 'triangle', gainPeak: 0.22 });
            scheduleTone(c, { freqStart: 440, startAt: t0 + 0.50, dur: 0.18, type: 'triangle', gainPeak: 0.26 });
            return true;
        }

        // Celebratory Chime for TARGET-1 / TARGET-2 Hit
        function playTargetChime(force = false) {
            if (!force && (!isEnabled() || !canPlay('tgt', 1100))) return false;
            const c = ensureCtx(true);
            if (!c) return false;
            const t0 = c.currentTime;
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((f, idx) => {
                scheduleTone(c, { freqStart: f, startAt: t0 + idx * 0.1, dur: idx === 3 ? 0.36 : 0.16, type: 'sine', gainPeak: 0.22 });
            });
            return true;
        }

        // Loud Warning Buzzer Alert for Daily Max Loss / Consecutive SL Auto-Stop
        function playRiskBuzzer(force = false) {
            if (!force && (!isEnabled() || !canPlay('risk', 2500))) return false;
            const c = ensureCtx(true);
            if (!c) return false;
            const t0 = c.currentTime;
            for (let i = 0; i < 3; i++) {
                scheduleTone(c, { freqStart: 220, freqEnd: 185, startAt: t0 + i * 0.28, dur: 0.22, type: 'sawtooth', gainPeak: 0.2 });
                scheduleTone(c, { freqStart: 277, freqEnd: 233, startAt: t0 + i * 0.28 + 0.01, dur: 0.2, type: 'square', gainPeak: 0.1 });
            }
            return true;
        }

        function testSound() {
            unlock();
            const ok = playCallBeep(true);
            setTimeout(() => { playTargetChime(true); }, 720);
            return ok;
        }

        return {
            isEnabled,
            unlock,
            playCallBeep,
            playPutBeep,
            playTargetChime,
            playRiskBuzzer,
            testSound
        };
    })();

    window.RfMasterAudio = RfMasterAudio;

    // Unlock audio context on first user click/keydown anywhere
    ['pointerdown', 'keydown'].forEach(evName => {
        window.addEventListener(evName, () => { RfMasterAudio.unlock(); }, { once: true, passive: true });
    });

    // ---------------------------------------------------------------------
    // Hub State
    // ---------------------------------------------------------------------
    const state = {
        activeView: 'live',       // 'live' | 'special_msg' | 'contract_over'
        segmentFilter: 'ALL',     // 'ALL' | 'INDEX' | 'MCX' | 'EQUITY'
        signals: [],              // unified normalized master records
        specialMsgs: [],          // 0ms notification feed events for Master Hub
        tombstones: {},           // id / dedupKey -> deletedAtMs
        clearedBeforeMs: 0,       // global clear-all watermark
        pinnedKeys: {},           // id / dedupKey -> pinnedAtMs (or true legacy)
        unpinnedKeys: {},         // id / dedupKey -> unpinnedAtMs (explicit user uncheck wins)
        riskConfig: {
            dailyMaxLoss: 5000,
            dailyProfitLock: 15000,
            maxConsecutiveSL: 3,
            overrideDateKey: '',
            overrideResetAt: 0
        },
        lastRiskStatus: 'ARMED',
        lastCloudUpdatedAt: 0,
        cloudUnsub: null,
        cloudUid: '',
        ltpTimer: null,
        fastSyncTimer: null,
        lastSourceFp: '',
        liveChannel: null,
        ltpPolling: false,
        ocCache: new Map(),
        lastClosedReconcileAt: 0,
        pendingClosedReconcile: false,
        confirmClearArmed: false,
        confirmClearTimer: null,
        newSignalTimestamps: new Map(),
        hydrated: false
    };

    const getEngine = () => window.MasterHubEngine;

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => (
            ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
        ));
    }

    function fmtNum(v, dec = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function fmtSignedInr(v) {
        const n = Math.round(Number(v) || 0);
        const abs = Math.abs(n).toLocaleString('en-IN');
        return `${n < 0 ? '-' : (n > 0 ? '+' : '')}₹${abs}`;
    }

    function isTabVisible() {
        const pane = document.getElementById('master-hub-tab-content');
        return Boolean(pane && !pane.classList.contains('hidden'));
    }

    // ---------------------------------------------------------------------
    // Persistence: localStorage + real-time Firestore cross-device sync
    // ---------------------------------------------------------------------
    function loadLocal() {
        const eng = getEngine();
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return;
            if (parsed.riskConfig && eng) {
                state.riskConfig = eng.sanitizeRiskConfig(parsed.riskConfig);
            }
            if (parsed.tombstones && typeof parsed.tombstones === 'object') {
                state.tombstones = parsed.tombstones;
            }
            if (parsed.clearedBeforeMs) {
                state.clearedBeforeMs = Number(parsed.clearedBeforeMs) || 0;
            }
            if (parsed.pinnedKeys && typeof parsed.pinnedKeys === 'object') {
                state.pinnedKeys = parsed.pinnedKeys;
            }
            if (parsed.unpinnedKeys && typeof parsed.unpinnedKeys === 'object') {
                state.unpinnedKeys = parsed.unpinnedKeys;
            }
            if (Array.isArray(parsed.signals) && eng) {
                const rawNorm = parsed.signals
                    .filter(s => !(typeof eng.isOtherEquitySignal === 'function' && eng.isOtherEquitySignal(s)))
                    .map(s => eng.normalizeMasterSignal(s))
                    .filter(s => s && !eng.isContractExpired(s.expiryTag) && eng.passesSegmentGate(s) && eng.hasMinTargetPoints(s) && !eng.isTombstoned(s, state.tombstones, state.clearedBeforeMs))
                    .map(s => ({ ...s, pinned: resolvePinnedFlag(s) }));
                state.signals = eng.dedupeMasterSignals(rawNorm);
            }
            if (Array.isArray(parsed.specialMsgs)) {
                const rawMsgs = parsed.specialMsgs
                    .filter(m => !(eng && typeof eng.isOtherEquitySignal === 'function' && eng.isOtherEquitySignal(m)))
                    .map(m => eng ? (eng.normalizeMasterSignal(m) ? { ...eng.normalizeMasterSignal(m), msgTag: m.msgTag, msgKey: m.msgKey, msgTimeMs: m.msgTimeMs } : null) : m)
                    .filter(m => m && (!eng || (!eng.isContractExpired(m.expiryTag) && eng.passesSegmentGate(m) && eng.hasMinTargetPoints(m) && !eng.isTombstoned(m, state.tombstones, state.clearedBeforeMs))));
                state.specialMsgs = (eng ? eng.dedupeMasterSignals(rawMsgs) : rawMsgs).slice(0, 200);
            }
            state.lastCloudUpdatedAt = Number(parsed.updatedAt) || 0;
        } catch (_) {}
    }

    function purgeExpiredSignals({ persist = true } = {}) {
        const eng = getEngine();
        if (!eng || typeof eng.partitionExpiredSignals !== 'function') return 0;
        const now = Date.now();
        const sigPart = eng.partitionExpiredSignals(state.signals, now);
        const msgPart = eng.partitionExpiredSignals(state.specialMsgs, now);
        const removedCount = sigPart.expired.length + msgPart.expired.length;
        if (removedCount === 0) return 0;

        for (const item of [...sigPart.expired, ...msgPart.expired]) {
            if (item?.id) {
                state.tombstones[item.id] = now;
                delete state.pinnedKeys[item.id];
            }
            if (item?.dedupKey) {
                state.tombstones[item.dedupKey] = now;
                delete state.pinnedKeys[item.dedupKey];
            }
        }
        state.signals = sigPart.active;
        state.specialMsgs = msgPart.active;
        if (persist) saveState({ pushImmediate: true });
        return removedCount;
    }

    function buildPersistPayload() {
        const updatedAt = Date.now();
        state.lastCloudUpdatedAt = updatedAt;
        return {
            updatedAt,
            riskConfig: state.riskConfig,
            tombstones: state.tombstones,
            clearedBeforeMs: state.clearedBeforeMs,
            pinnedKeys: state.pinnedKeys,
            unpinnedKeys: state.unpinnedKeys,
            signals: state.signals.slice(0, 250),
            specialMsgs: state.specialMsgs.slice(0, 180)
        };
    }

    function toKeyTs(val) {
        if (val === true) return 1;
        const n = Number(val);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }

    function resolvePinnedFlag(sig) {
        if (!sig) return false;
        const id = sig.id || '';
        const dk = sig.dedupKey || '';
        const pinTs = Math.max(id ? toKeyTs(state.pinnedKeys[id]) : 0, dk ? toKeyTs(state.pinnedKeys[dk]) : 0);
        const unpinTs = Math.max(id ? toKeyTs(state.unpinnedKeys[id]) : 0, dk ? toKeyTs(state.unpinnedKeys[dk]) : 0);
        if (unpinTs > 0 && unpinTs >= pinTs) return false;
        if (pinTs > 0) return true;
        // Only user-clicked pins (in pinnedKeys) keep a row pinned at top; never auto-pin from stale source flags
        return false;
    }

    let cloudSaveTimer = null;
    function broadcastLiveMessage(msg) {
        try {
            if (state.liveChannel && typeof state.liveChannel.postMessage === 'function') {
                state.liveChannel.postMessage(msg);
            }
        } catch (_) {}
    }

    function saveState({ pushImmediate = false, skipBroadcast = false } = {}) {
        const payload = buildPersistPayload();
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        } catch (_) {}
        if (!skipBroadcast) {
            broadcastLiveMessage({ type: 'state', payload });
        }
        if (pushImmediate) {
            if (cloudSaveTimer) { clearTimeout(cloudSaveTimer); cloudSaveTimer = null; }
            pushCloud(payload);
        } else {
            if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
            cloudSaveTimer = setTimeout(() => {
                cloudSaveTimer = null;
                pushCloud(payload);
            }, CLOUD_DEBOUNCE_MS);
        }
    }

    async function pushCloud(payload) {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid) return;
            await window.firebase.firestore()
                .collection('users').doc(user.uid)
                .collection('appData').doc(CLOUD_DOC_ID)
                .set(payload, { merge: false });
        } catch (_) {}
    }

    function mergeSignalLists(localList, incomingList, eng) {
        const byId = new Map();
        const combined = [...(Array.isArray(localList) ? localList : []), ...(Array.isArray(incomingList) ? incomingList : [])];
        for (const raw of combined) {
            if (typeof eng.isOtherEquitySignal === 'function' && eng.isOtherEquitySignal(raw)) continue;
            const n = eng.normalizeMasterSignal(raw);
            if (!n || !eng.passesSegmentGate(n) || !eng.hasMinTargetPoints(n)) continue;
            if (eng.isContractExpired(n.expiryTag)) continue;
            if (eng.isTombstoned(n, state.tombstones, state.clearedBeforeMs)) continue;
            const pinned = resolvePinnedFlag(n);
            const prev = byId.get(n.id);
            if (!prev) {
                byId.set(n.id, { ...n, pinned });
                continue;
            }
            const prevRank = eng.statusRank(prev.status);
            const nextRank = eng.statusRank(n.status);
            const sameStrikePair = eng.strikesMatch(prev.strike, n.strike);
            const prevCorrupt = typeof eng.isCorruptFrozenPrice === 'function' && eng.isCorruptFrozenPrice(prev);
            const nextCorrupt = typeof eng.isCorruptFrozenPrice === 'function' && eng.isCorruptFrozenPrice(n);
            const nextLiveOverPrevUnverified = sameStrikePair && !nextCorrupt && ((Boolean(n.isLiveOcLtp) && !prev.isLiveOcLtp && !prev.optOutcomeConfirmed) || prevCorrupt);
            const prevLiveOverNextUnverified = sameStrikePair && !prevCorrupt && ((Boolean(prev.isLiveOcLtp) && !n.isLiveOcLtp && !n.optOutcomeConfirmed) || nextCorrupt);
            const useNextAsPrimary = nextLiveOverPrevUnverified
                ? true
                : (prevLiveOverNextUnverified
                    ? false
                    : (nextRank > prevRank || (nextRank === prevRank && (Number(n.timestampMs) || 0) >= (Number(prev.timestampMs) || 0))));
            const primary = useNextAsPrimary ? n : prev;
            const secondary = useNextAsPrimary ? prev : n;
            const sameStrike = eng.strikesMatch(primary.strike, secondary.strike);
            const sameEntryPlan = sameStrike && (
                !(primary.entry > 0) || !(secondary.entry > 0)
                || Math.abs(primary.entry - secondary.entry) <= 0.01
            );
            const prevFrozen = typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(prev);
            const nextFrozen = typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(n);
            const anyFrozen = sameEntryPlan && (prevFrozen || nextFrozen);
            let liveLtp;
            let frozenLtp = 0;
            let ltpFrozen = false;
            let isLiveOcLtp = Boolean(primary.isLiveOcLtp);
            if (anyFrozen) {
                const fSrc = prevFrozen ? prev : n;
                frozenLtp = Number(fSrc.frozenLtp || fSrc.liveLtp);
                liveLtp = frozenLtp;
                ltpFrozen = frozenLtp > 0;
                isLiveOcLtp = true;
            } else if (sameStrike) {
                if (primary.isLiveOcLtp && primary.liveLtp > 0) {
                    liveLtp = primary.liveLtp;
                    isLiveOcLtp = true;
                } else if (secondary.isLiveOcLtp && secondary.liveLtp > 0) {
                    liveLtp = secondary.liveLtp;
                    isLiveOcLtp = true;
                } else {
                    liveLtp = n.liveLtp > 0 ? n.liveLtp : prev.liveLtp;
                }
            } else {
                liveLtp = primary.liveLtp > 0 ? primary.liveLtp : primary.entry;
            }
            const finalStatus = ltpFrozen ? 'TGT_2_HIT' : primary.status;
            const merged = {
                ...secondary,
                ...primary,
                strike: primary.strike || (sameStrike ? secondary.strike : '--'),
                entry: primary.entry > 0 ? primary.entry : (sameStrike ? secondary.entry : 0),
                liveLtp,
                frozenLtp,
                ltpFrozen,
                isLiveOcLtp,
                optOutcomeConfirmed: Boolean(ltpFrozen || primary.optOutcomeConfirmed || (sameEntryPlan && secondary.optOutcomeConfirmed)),
                target1: primary.target1 > 0 ? primary.target1 : (sameEntryPlan ? secondary.target1 : 0),
                target2: primary.target2 > 0 ? primary.target2 : (sameEntryPlan ? secondary.target2 : 0),
                sl: primary.sl > 0 ? primary.sl : (sameEntryPlan ? secondary.sl : 0),
                status: finalStatus,
                resultText: ltpFrozen ? 'TGT 2 HIT' : primary.resultText,
                chancePct: Math.max(prev.chancePct || 0, n.chancePct || 0),
                pinned: resolvePinnedFlag(primary),
                settledAtMs: sameEntryPlan
                    ? (finalStatus === 'OPEN' || finalStatus === 'TGT_1_HIT' ? 0 : Math.max(prev.settledAtMs || 0, n.settledAtMs || 0))
                    : (Number(primary.settledAtMs) || 0)
            };
            const calc = eng.computePnlAndChange(merged.entry, merged.liveLtp, merged.lotSize);
            merged.pnl = calc.pnl;
            merged.changePct = calc.changePct;
            byId.set(n.id, merged);
        }
        return eng.dedupeMasterSignals(Array.from(byId.values()));
    }

    function applyCloudSnapshot(data, { fromLocalChannel = false } = {}) {
        const eng = getEngine();
        if (!eng || !data || typeof data !== 'object') return;
        const incomingTs = Number(data.updatedAt) || 0;
        const isNewerMeta = incomingTs > state.lastCloudUpdatedAt;
        if (isNewerMeta) state.lastCloudUpdatedAt = incomingTs;

        // Merge tombstones monotonically (deletes always win across PC & Mobile)
        if (data.tombstones && typeof data.tombstones === 'object') {
            state.tombstones = { ...state.tombstones, ...data.tombstones };
        }
        state.clearedBeforeMs = Math.max(state.clearedBeforeMs, Number(data.clearedBeforeMs) || 0);

        if (data.unpinnedKeys && typeof data.unpinnedKeys === 'object') {
            for (const [k, v] of Object.entries(data.unpinnedKeys)) {
                const ts = toKeyTs(v);
                if (ts > toKeyTs(state.unpinnedKeys[k])) state.unpinnedKeys[k] = ts;
            }
        }
        if (data.pinnedKeys && typeof data.pinnedKeys === 'object') {
            for (const [k, v] of Object.entries(data.pinnedKeys)) {
                const ts = toKeyTs(v);
                if (ts > toKeyTs(state.pinnedKeys[k]) && ts > toKeyTs(state.unpinnedKeys[k])) {
                    state.pinnedKeys[k] = ts;
                }
            }
        }
        if (isNewerMeta && data.riskConfig) {
            state.riskConfig = eng.sanitizeRiskConfig(data.riskConfig);
            syncRiskInputsFromState();
        }

        const prevSigCount = state.signals.length;
        const prevTopId = state.signals[0]?.id || '';
        const prevMsgCount = state.specialMsgs.length;
        const prevRiskStatus = state.lastRiskStatus;

        // Always merge non-tombstoned signals even under minor cross-device clock skew
        if (Array.isArray(data.signals)) {
            if (isNewerMeta && fromLocalChannel && data.signals.length === 0) {
                state.signals = [];
            } else {
                state.signals = mergeSignalLists(state.signals, data.signals, eng);
            }
        }
        if (Array.isArray(data.specialMsgs)) {
            if (isNewerMeta && fromLocalChannel && data.specialMsgs.length === 0) {
                state.specialMsgs = [];
            } else {
                const rawMsgs = [...state.specialMsgs, ...data.specialMsgs]
                    .map(m => {
                        const n = eng.normalizeMasterSignal(m);
                        return n ? { ...n, msgTag: m.msgTag, msgKey: m.msgKey, msgTimeMs: m.msgTimeMs } : null;
                    })
                    .filter(m => m && !eng.isContractExpired(m.expiryTag) && eng.passesSegmentGate(m) && eng.hasMinTargetPoints(m) && !eng.isTombstoned(m, state.tombstones, state.clearedBeforeMs));
                state.specialMsgs = eng.dedupeMasterSignals(rawMsgs).slice(0, 200);
            }
        }
        const purgedOnSync = purgeExpiredSignals({ persist: false });

        if (!fromLocalChannel) {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify({
                    updatedAt: state.lastCloudUpdatedAt,
                    riskConfig: state.riskConfig,
                    tombstones: state.tombstones,
                    clearedBeforeMs: state.clearedBeforeMs,
                    pinnedKeys: state.pinnedKeys,
                    unpinnedKeys: state.unpinnedKeys,
                    signals: state.signals,
                    specialMsgs: state.specialMsgs
                }));
            } catch (_) {}
        }

        const changed = isNewerMeta
            || purgedOnSync > 0
            || state.signals.length !== prevSigCount
            || (state.signals[0]?.id || '') !== prevTopId
            || state.specialMsgs.length !== prevMsgCount
            || state.lastRiskStatus !== prevRiskStatus;
        if (changed) {
            checkRiskTransitionAndAlert();
            renderAll();
            reconcileExactOptionLtps();
        }
    }

    function subscribeCloud() {
        try {
            if (!window.firebase || !window.firebase.auth || !window.firebase.firestore) return;
            const user = window.firebase.auth().currentUser;
            if (!user || !user.uid || state.cloudUid === user.uid) return;
            if (typeof state.cloudUnsub === 'function') {
                try { state.cloudUnsub(); } catch (_) {}
            }
            state.cloudUid = user.uid;
            state.cloudUnsub = window.firebase.firestore()
                .collection('users').doc(user.uid)
                .collection('appData').doc(CLOUD_DOC_ID)
                .onSnapshot(snap => {
                    if (snap && snap.exists) applyCloudSnapshot(snap.data());
                }, () => {});
        } catch (_) {}
    }

    // ---------------------------------------------------------------------
    // Risk Guard removed per user request (non-blocking pass-through)
    // ---------------------------------------------------------------------
    function getRiskEvaluation() {
        return { paused: false, status: 'ARMED', reason: '', netPnl: 0, totalLoss: 0, lossUsedPct: 0, consecutiveSL: 0, profitLockTriggered: false, maxLossTriggered: false, consecutiveSlTriggered: false, config: state.riskConfig };
    }

    function isNewSignalsPaused() {
        return false;
    }

    function shouldBlockNewSignal() {
        return false;
    }

    function checkRiskTransitionAndAlert() {
        const risk = getRiskEvaluation();
        state.lastRiskStatus = 'ARMED';
        return risk;
    }

    // ---------------------------------------------------------------------
    // Real-Time 0ms Unified Ingestion Engine
    // ---------------------------------------------------------------------
    function upsertMasterSignal(raw, { isBrandNewEvent = false, prevStatus = '', silent = false } = {}) {
        const eng = getEngine();
        if (!eng || !raw) return null;

        // Strictly isolate Other Equities signals — they appear ONLY in the Other Equities tab
        if (typeof eng.isOtherEquitySignal === 'function' && eng.isOtherEquitySignal(raw)) return null;

        const norm = eng.normalizeMasterSignal(raw);
        if (!norm) return null;

        // Enforce strict probability gate per segment (INDEX >75%, MCX >=85%, EQUITY >=85%)
        if (!eng.passesSegmentGate(norm)) return null;

        // Enforce strict minimum target points (> 15) for Call/Put entries
        if (!eng.hasMinTargetPoints(norm)) return null;

        // Auto-reject contracts whose expiry date has already passed
        if (eng.isContractExpired(norm.expiryTag)) return null;

        // Never resurrect tombstoned or cleared records
        if (eng.isTombstoned(norm, state.tombstones, state.clearedBeforeMs)) return null;

        const normLockKey = eng.getActiveLockKey(norm);
        const normIsOpen = !eng.isContractOver(norm);
        const existingIdx = state.signals.findIndex(s => {
            if (s.id === norm.id || s.dedupKey === norm.dedupKey) return true;
            // Also prevent duplicate currently-OPEN entries for same Symbol+Side+Expiry across dates
            if (normIsOpen && !eng.isContractOver(s) && eng.getActiveLockKey(s) === normLockKey) return true;
            return false;
        });
        if (existingIdx !== -1) {
            const ex = state.signals[existingIdx];
            const prevSt = prevStatus || ex.status;
            const prevLtp = ex.liveLtp;
            const exRank = eng.statusRank(ex.status);
            const normRank = eng.statusRank(norm.status);
            const sameStrike = eng.strikesMatch(ex.strike, norm.strike);
            const sameEntryPlan = sameStrike && (
                !(ex.entry > 0) || !(norm.entry > 0)
                || Math.abs(ex.entry - norm.entry) <= 0.01
            );
            const exCorrupt = typeof eng.isCorruptFrozenPrice === 'function' && eng.isCorruptFrozenPrice(ex);
            const normCorrupt = typeof eng.isCorruptFrozenPrice === 'function' && eng.isCorruptFrozenPrice(norm);
            const normLiveOverExUnverified = sameStrike && !normCorrupt && ((Boolean(norm.isLiveOcLtp) && !ex.isLiveOcLtp && !ex.optOutcomeConfirmed) || exCorrupt);
            const exLiveOverNormUnverified = sameStrike && !exCorrupt && ((Boolean(ex.isLiveOcLtp) && !norm.isLiveOcLtp && !norm.optOutcomeConfirmed) || normCorrupt);
            const useNormPrimary = normLiveOverExUnverified
                ? true
                : (exLiveOverNormUnverified
                    ? false
                    : (normRank > exRank || (normRank === exRank && (norm.timestampMs >= ex.timestampMs || (sameEntryPlan && norm.liveLtp > 0)))));
            const primary = useNormPrimary ? norm : ex;
            const secondary = useNormPrimary ? ex : norm;
            const keepStatus = normLiveOverExUnverified
                ? norm.status
                : (exLiveOverNormUnverified ? ex.status : (normRank >= exRank ? norm.status : ex.status));
            const keepResultText = normLiveOverExUnverified
                ? norm.resultText
                : (exLiveOverNormUnverified ? ex.resultText : (normRank >= exRank ? norm.resultText : ex.resultText));
            const exFrozen = typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(ex);
            const normFrozen = typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(norm);
            const anyFrozen = sameEntryPlan && (exFrozen || normFrozen);
            let nextLiveLtp;
            let nextFrozenLtp = 0;
            let nextLtpFrozen = false;
            let nextIsLiveOcLtp = Boolean(primary.isLiveOcLtp);
            if (anyFrozen) {
                const fSrc = exFrozen ? ex : norm;
                nextFrozenLtp = Number(fSrc.frozenLtp || fSrc.liveLtp);
                nextLiveLtp = nextFrozenLtp;
                nextLtpFrozen = nextFrozenLtp > 0;
                nextIsLiveOcLtp = true;
            } else if (sameStrike) {
                if (norm.isLiveOcLtp && norm.liveLtp > 0) {
                    nextLiveLtp = norm.liveLtp;
                    nextIsLiveOcLtp = true;
                } else if (ex.isLiveOcLtp && ex.liveLtp > 0) {
                    nextLiveLtp = ex.liveLtp;
                    nextIsLiveOcLtp = true;
                } else {
                    nextLiveLtp = norm.liveLtp > 0 ? norm.liveLtp : ex.liveLtp;
                }
            } else {
                nextLiveLtp = primary.liveLtp > 0 ? primary.liveLtp : primary.entry;
            }
            const finalStatus = nextLtpFrozen ? 'TGT_2_HIT' : keepStatus;
            const finalResultText = nextLtpFrozen ? 'TGT 2 HIT' : keepResultText;
            // Strictly keep (strike, entry, target1, target2, sl) atomic to one contract trade plan
            const merged = {
                ...ex,
                strike: sameStrike ? (primary.strike || secondary.strike) : primary.strike,
                entry: sameEntryPlan ? (ex.entry > 0 ? ex.entry : norm.entry) : primary.entry,
                liveLtp: nextLiveLtp,
                frozenLtp: nextFrozenLtp,
                ltpFrozen: nextLtpFrozen,
                isLiveOcLtp: nextIsLiveOcLtp,
                optOutcomeConfirmed: Boolean(nextLtpFrozen || primary.optOutcomeConfirmed || (sameEntryPlan && secondary.optOutcomeConfirmed)),
                status: finalStatus,
                resultText: finalResultText,
                target1: sameEntryPlan ? (norm.target1 > 0 ? norm.target1 : ex.target1) : primary.target1,
                target2: sameEntryPlan ? (norm.target2 > 0 ? norm.target2 : ex.target2) : primary.target2,
                sl: sameEntryPlan ? (norm.sl > 0 ? norm.sl : ex.sl) : primary.sl,
                chancePct: Math.max(ex.chancePct, norm.chancePct),
                isIntraday: Boolean(ex.isIntraday || norm.isIntraday),
                tradeType: (ex.isIntraday || norm.isIntraday || String(ex.tradeType || '').toUpperCase() === 'INTRADAY' || String(norm.tradeType || '').toUpperCase() === 'INTRADAY') ? 'INTRADAY' : (ex.tradeType || norm.tradeType || ''),
                pinned: resolvePinnedFlag(ex),
                settledAtMs: sameEntryPlan
                    ? (finalStatus === 'OPEN' || finalStatus === 'TGT_1_HIT' ? 0 : Math.max(ex.settledAtMs || 0, norm.settledAtMs || 0))
                    : (Number(primary.settledAtMs) || 0)
            };
            const calc = eng.computePnlAndChange(merged.entry, merged.liveLtp, merged.lotSize);
            merged.pnl = calc.pnl;
            merged.changePct = calc.changePct;
            state.signals[existingIdx] = merged;
            // Keep SPECIAL MSG synced in-place with no duplicate row
            pushSpecialMsgEntry(merged, merged.status === 'OPEN' ? 'NEW' : merged.resultText);

            // Celebratory chime on TARGET-1 / TARGET-2 hit
            if (!silent && prevSt !== merged.status && (merged.status === 'TGT_1_HIT' || merged.status === 'TGT_2_HIT')) {
                RfMasterAudio.playTargetChime(false);
                pushSpecialMsgEntry(merged, merged.status === 'TGT_2_HIT' ? 'TGT 2 HIT' : 'TGT 1 HIT');
            } else if (!silent && prevSt !== merged.status && merged.status === 'SL_HIT') {
                pushSpecialMsgEntry(merged, 'SL HIT');
            }

            const risk = checkRiskTransitionAndAlert();
            const statusChanged = prevSt !== merged.status;
            if (isTabVisible()) {
                const rowExists = Boolean(document.querySelector(`#mh-table-tbody tr[data-mh-id="${CSS.escape(merged.id)}"]`));
                if (statusChanged || !rowExists) renderAll();
                else patchRowDom(merged, prevLtp);
                renderRiskPanel(risk);
            }
            if (statusChanged) {
                saveState({ pushImmediate: true });
            }
            return merged;
        }

        // Brand-new signal: enforce Daily Risk Guard auto-stop kill-switch!
        if (!silent && isNewSignalsPaused()) {
            return null;
        }

        const isLiveArrival = Boolean(!silent && (isBrandNewEvent || state.hydrated));
        if (isLiveArrival) {
            norm.newUntilMs = Date.now() + NEW_FLASH_MS;
            state.newSignalTimestamps.set(norm.id, norm.newUntilMs);
        }
        norm.pinned = resolvePinnedFlag(norm);
        state.signals.unshift(norm);

        if (isLiveArrival) {
            pushSpecialMsgEntry(norm, 'NEW');
            if (norm.optionType === 'PE') RfMasterAudio.playPutBeep(false);
            else RfMasterAudio.playCallBeep(false);
            // Schedule auto-removal of the 5s glowing NEW highlight
            setTimeout(() => {
                if (isTabVisible()) {
                    const tr = document.querySelector(`#mh-table-tbody tr[data-mh-id="${CSS.escape(norm.id)}"]`);
                    if (tr) {
                        tr.classList.remove('mh-row-new');
                        tr.querySelector('.mh-new-badge')?.remove();
                    }
                }
            }, NEW_FLASH_MS + 150);
        } else if (state.specialMsgs.findIndex(m => m.id === norm.id) === -1) {
            pushSpecialMsgEntry(norm, norm.status === 'OPEN' ? 'NEW' : norm.resultText);
        }

        saveState({ pushImmediate: isLiveArrival });
        checkRiskTransitionAndAlert();
        if (isTabVisible()) renderAll();
        return norm;
    }

    function pushSpecialMsgEntry(sig, tag) {
        const eng = getEngine();
        const dedupKey = eng ? eng.buildDedupKey(sig) : (sig.dedupKey || sig.id);
        const lockKey = eng ? eng.getActiveLockKey(sig) : '';
        const isOpen = eng ? !eng.isContractOver(sig) : (sig.status !== 'TGT_2_HIT' && sig.status !== 'SL_HIT');
        const entry = {
            ...sig,
            dedupKey,
            msgTag: tag || (sig.status === 'OPEN' ? 'NEW' : sig.resultText),
            msgKey: dedupKey,
            msgTimeMs: Date.now()
        };
        const idx = state.specialMsgs.findIndex(m => {
            if (!m) return false;
            if (m.id === sig.id || m.dedupKey === dedupKey || m.msgKey === dedupKey) return true;
            if (isOpen && eng && !eng.isContractOver(m) && eng.getActiveLockKey(m) === lockKey) return true;
            return false;
        });
        if (idx !== -1) {
            state.specialMsgs[idx] = { ...entry, pinned: resolvePinnedFlag(entry) };
        } else {
            state.specialMsgs.unshift(entry);
        }
        if (state.specialMsgs.length > 200) state.specialMsgs.length = 200;
    }

    function onHubSignalUpdate(rec, meta = {}) {
        if (!rec) return;
        upsertMasterSignal(rec, {
            isBrandNewEvent: Boolean(meta.isBrandNew),
            prevStatus: meta.prevStatus || '',
            silent: Boolean(meta.silent)
        });
    }

    function buildSourceFingerprint(entries, eqSigs) {
        const parts = [`n:${entries.length}`, `e:${eqSigs.length}`];
        const maxScan = Math.min(entries.length, 40);
        for (let i = 0; i < maxScan; i++) {
            const r = entries[i];
            if (!r) continue;
            parts.push(`${r.id || ''}:${r.status || ''}:${r.liveLtp || 0}:${r.chancePct ?? r.possibilityPct ?? ''}:${r.pinned ? 1 : 0}`);
        }
        const eqScan = Math.min(eqSigs.length, 25);
        for (let i = 0; i < eqScan; i++) {
            const r = eqSigs[i];
            if (!r) continue;
            parts.push(`eq:${r.id || ''}:${r.status || ''}:${r.liveLtp || 0}:${r.chancePct ?? r.possibilityPct ?? ''}`);
        }
        return parts.join('|');
    }

    function syncFromExistingSources({ silent = true, force = false } = {}) {
        let entries = [];
        let eqSigs = [];
        try {
            if (window.RfNotifHub && typeof window.RfNotifHub.getEntries === 'function') {
                entries = window.RfNotifHub.getEntries() || [];
            }
        } catch (_) {}
        try {
            if (window.RfSpecialEquity && typeof window.RfSpecialEquity.getSignals === 'function') {
                eqSigs = window.RfSpecialEquity.getSignals() || [];
            }
        } catch (_) {}

        const fp = buildSourceFingerprint(entries, eqSigs);
        if (!force && fp === state.lastSourceFp) {
            return false;
        }
        state.lastSourceFp = fp;

        const existingIds = new Set(state.signals.map(s => s.id));
        let changed = false;
        for (const r of entries) {
            const res = upsertMasterSignal(r, { silent: silent || existingIds.has(r?.id) });
            if (res) changed = true;
        }
        for (const r of eqSigs) {
            const res = upsertMasterSignal({ ...r, segment: 'EQUITY', module: 'SPECIAL EQUITY' }, { silent: silent || existingIds.has(r?.id) });
            if (res) changed = true;
        }
        if (changed) checkRiskTransitionAndAlert();
        return changed;
    }

    function fastSyncFromSources() {
        syncFromExistingSources({ silent: !state.hydrated, force: false });
        if (!state.cloudUid) subscribeCloud();
    }

    // ---------------------------------------------------------------------
    // Sub-Second Live Option LTP Polling (Active trades keep tracking even when PAUSED!)
    // ---------------------------------------------------------------------
    async function fetchChainCached(sym, expiryIso = '') {
        const now = Date.now();
        const cacheKey = `${sym}::${expiryIso || 'NEAR'}`;
        const cached = state.ocCache.get(cacheKey);
        const ttl = (cached && cached.backoffMs) ? cached.backoffMs : 750;
        if (cached && (now - cached.ts) < ttl) return cached.data;
        try {
            const qs = new URLSearchParams({ symbol: sym, full: '1' });
            if (expiryIso) qs.set('expiry', expiryIso);
            const res = await fetch(`/api/option-chain?${qs.toString()}`, { cache: 'no-store' });
            if (!res.ok) {
                const errData = cached ? cached.data : null;
                state.ocCache.set(cacheKey, { ts: now, data: errData, backoffMs: 30000 });
                return errData;
            }
            const data = await res.json();
            state.ocCache.set(cacheKey, { ts: now, data, backoffMs: 0 });
            return data;
        } catch (_) {
            const errData = cached ? cached.data : null;
            state.ocCache.set(cacheKey, { ts: now, data: errData, backoffMs: 30000 });
            return errData;
        }
    }

    function extractStrikeLtp(chain, strike, optType, signalExpiryTag = '', opts = {}) {
        const eng = getEngine();
        if (eng && typeof eng.extractExactStrikeLtp === 'function') {
            return eng.extractExactStrikeLtp(chain, strike, optType, signalExpiryTag, opts);
        }
        if (!chain || !Array.isArray(chain.rows)) return 0;
        if (eng && signalExpiryTag && !eng.doesExpiryMatch(signalExpiryTag, chain.expiry || chain.expiryTag)) {
            const holidayOk = Boolean(
                opts && opts.allowHolidayShift === true
                && chain.resolvedHolidayExpiry === true
                && typeof eng.isHolidayShiftedExpiryMatch === 'function'
                && eng.isHolidayShiftedExpiryMatch(signalExpiryTag, chain.expiry || chain.expiryTag, 3)
            );
            if (!holidayOk) return 0;
        }
        const target = Number(String(strike ?? '').replace(/[^0-9.]/g, ''));
        if (!(target > 0)) return 0;
        let best = null;
        let diffMin = Infinity;
        for (const r of chain.rows) {
            const rs = Number(String(r?.strike ?? '').replace(/[^0-9.]/g, ''));
            if (!(rs > 0)) continue;
            const d = Math.abs(rs - target);
            if (d < diffMin) { diffMin = d; best = r; }
        }
        if (!best || diffMin > Math.max(0.5, target * 0.0001)) return 0;
        const v = Number(optType === 'CE' ? best.ceLtp : best.peLtp);
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    function reconcileExactOptionLtps({ force = false } = {}) {
        const now = Date.now();
        if (!force && (now - state.lastClosedReconcileAt) < 60000) return;
        state.lastClosedReconcileAt = now;
        if (state.ltpPolling) {
            state.pendingClosedReconcile = true;
            return;
        }
        pollLiveLtps({ allowClosed: true });
    }

    async function pollLiveLtps({ allowClosed = false } = {}) {
        const eng = getEngine();
        if (!eng || state.signals.length === 0) return;
        if (state.ltpPolling) {
            if (allowClosed) state.pendingClosedReconcile = true;
            return;
        }
        const now = Date.now();
        // Normally poll only signals whose segment market is open; allowClosed runs one-shot reconciliation to heal stale/corrupted LTPs
        const eligibleSignals = state.signals.filter(s => {
            if (!s) return false;
            if (typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(s)) return false;
            if (eng.isContractExpired(s.expiryTag, now)) return false;
            if (!allowClosed && !eng.isSegmentMarketOpen(s.segment, now)) return false;
            return true;
        });
        if (eligibleSignals.length === 0) return;

        state.ltpPolling = true;
        try {
            const fetchTargets = new Map();
            for (const s of eligibleSignals) {
                const expIso = eng.expiryTagToIso(s.expiryTag);
                const key = `${s.symbol}::${expIso || 'NEAR'}`;
                if (!fetchTargets.has(key)) fetchTargets.set(key, { sym: s.symbol, expIso });
            }
            const chains = new Map();
            await Promise.all(Array.from(fetchTargets.entries()).map(async ([key, t]) => {
                const c = await fetchChainCached(t.sym, t.expIso);
                if (c) chains.set(key, c);
            }));

            let statusMutated = false;
            let ltpHealed = false;
            for (let i = 0; i < state.signals.length; i++) {
                const sig = state.signals[i];
                if (!sig || eng.isContractExpired(sig.expiryTag, now)) continue;
                // Confirmed TGT_2_HIT LTP is permanently frozen at the hit price
                if (typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(sig)) continue;
                const isOpenNow = eng.isSegmentMarketOpen(sig.segment, now);
                if (!allowClosed && !isOpenNow) continue;
                const expIso = eng.expiryTagToIso(sig.expiryTag);
                const chain = chains.get(`${sig.symbol}::${expIso || 'NEAR'}`);
                if (!chain) continue;
                const ltp = extractStrikeLtp(chain, sig.strike, sig.optionType, sig.expiryTag, { allowHolidayShift: true });
                if (!(ltp > 0)) continue;

                const isHolidayHealed = Boolean(
                    chain.resolvedHolidayExpiry === true
                    && typeof eng.isHolidayShiftedExpiryMatch === 'function'
                    && !eng.doesExpiryMatch(sig.expiryTag, chain.expiry || chain.expiryTag)
                    && eng.isHolidayShiftedExpiryMatch(sig.expiryTag, chain.expiry || chain.expiryTag, 3)
                );
                const resolvedExpiryTag = isHolidayHealed && typeof eng.isoToExpiryTag === 'function'
                    ? eng.isoToExpiryTag(chain.expiry || chain.expiryTag)
                    : '';

                const prevLtp = sig.liveLtp;
                const prevStatus = sig.status;
                const prevExpiryTag = sig.expiryTag;
                const ltpChanged = Math.abs(ltp - (Number(prevLtp) || 0)) > 0.009;
                const updated = eng.reconcileMasterStatus(sig, ltp, { fromLiveOc: true, resolvedExpiryTag });
                state.signals[i] = updated;
                const expiryChanged = updated.expiryTag !== prevExpiryTag;
                const statusHealed = updated.status !== prevStatus;
                if (ltpChanged || expiryChanged || statusHealed || (!sig.isLiveOcLtp && updated.isLiveOcLtp)) {
                    ltpHealed = true;
                    // Keep matching SPECIAL MSG entries aligned with the verified exact option-chain LTP, expiry, and status
                    for (let j = 0; j < state.specialMsgs.length; j++) {
                        const m = state.specialMsgs[j];
                        if (!m) continue;
                        const sameExp = eng.doesExpiryMatch(m.expiryTag, updated.expiryTag)
                            || (expiryChanged && eng.doesExpiryMatch(m.expiryTag, prevExpiryTag));
                        const sameContract = m.id === updated.id || (
                            m.symbol === updated.symbol
                            && m.optionType === updated.optionType
                            && sameExp
                            && eng.strikesMatch(m.strike, updated.strike)
                        );
                        if (sameContract) {
                            const healedM = eng.reconcileMasterStatus(m, ltp, { fromLiveOc: true, resolvedExpiryTag });
                            state.specialMsgs[j] = {
                                ...healedM,
                                msgTag: m.msgTag,
                                msgKey: m.msgKey,
                                msgTimeMs: m.msgTimeMs
                            };
                        }
                    }
                }

                if (updated.status !== prevStatus) {
                    statusMutated = true;
                    if (isOpenNow && eng.statusRank(updated.status) > eng.statusRank(prevStatus)) {
                        if (updated.status === 'TGT_1_HIT' || updated.status === 'TGT_2_HIT') {
                            RfMasterAudio.playTargetChime(false);
                            pushSpecialMsgEntry(updated, updated.status === 'TGT_2_HIT' ? 'TGT 2 HIT' : 'TGT 1 HIT');
                        } else if (updated.status === 'SL_HIT') {
                            pushSpecialMsgEntry(updated, 'SL HIT');
                        }
                    }
                }
                if (isTabVisible()) patchRowDom(updated, prevLtp);
            }
            const risk = checkRiskTransitionAndAlert();
            if (statusMutated || ltpHealed) {
                state.signals = eng.dedupeMasterSignals(state.signals);
                state.specialMsgs = eng.dedupeMasterSignals(state.specialMsgs);
                saveState();
                if (isTabVisible()) renderAll();
            } else if (isTabVisible()) {
                renderRiskPanel(risk);
            }
        } finally {
            state.ltpPolling = false;
            if (state.pendingClosedReconcile) {
                state.pendingClosedReconcile = false;
                setTimeout(() => pollLiveLtps({ allowClosed: true }), 80);
            }
        }
    }

    // ---------------------------------------------------------------------
    // Row Actions (Pin, Delete, Clear All — cross-device tombstone synced!)
    // ---------------------------------------------------------------------
    function togglePin(id) {
        const sig = state.signals.find(s => s.id === id);
        if (!sig) return;
        const now = Date.now();
        sig.pinned = !sig.pinned;
        if (sig.pinned) {
            state.pinnedKeys[sig.id] = now;
            if (sig.dedupKey) state.pinnedKeys[sig.dedupKey] = now;
            delete state.unpinnedKeys[sig.id];
            if (sig.dedupKey) delete state.unpinnedKeys[sig.dedupKey];
        } else {
            delete state.pinnedKeys[sig.id];
            if (sig.dedupKey) delete state.pinnedKeys[sig.dedupKey];
            state.unpinnedKeys[sig.id] = now;
            if (sig.dedupKey) state.unpinnedKeys[sig.dedupKey] = now;
        }
        // Keep matching specialMsgs row in sync
        for (const m of state.specialMsgs) {
            if (m && (m.id === sig.id || (sig.dedupKey && m.dedupKey === sig.dedupKey))) {
                m.pinned = sig.pinned;
            }
        }
        // Propagate pin/unpin to RfNotifHub so fastSync never reverts the user's checkbox
        try {
            if (window.RfNotifHub && typeof window.RfNotifHub.setRecordPinned === 'function') {
                window.RfNotifHub.setRecordPinned(sig, sig.pinned);
            }
        } catch (_) {}
        saveState({ pushImmediate: true });
        renderAll();
    }

    function deleteRow(id) {
        const now = Date.now();
        const sig = state.signals.find(s => s.id === id);
        state.tombstones[id] = now;
        if (sig && sig.dedupKey) state.tombstones[sig.dedupKey] = now;
        delete state.pinnedKeys[id];
        if (sig && sig.dedupKey) delete state.pinnedKeys[sig.dedupKey];
        const delDedup = sig && sig.dedupKey ? sig.dedupKey : '';
        state.signals = state.signals.filter(s => s.id !== id && (!delDedup || s.dedupKey !== delDedup));
        state.specialMsgs = state.specialMsgs.filter(m => m.id !== id && (!delDedup || m.dedupKey !== delDedup));
        saveState({ pushImmediate: true });
        checkRiskTransitionAndAlert();
        renderAll();
    }

    function clearAllSignals() {
        const btn = document.getElementById('mh-clear-all-btn');
        if (!state.confirmClearArmed) {
            state.confirmClearArmed = true;
            if (btn) btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> Confirm Clear All?';
            if (btn) btn.classList.add('is-confirming');
            if (state.confirmClearTimer) clearTimeout(state.confirmClearTimer);
            state.confirmClearTimer = setTimeout(() => {
                state.confirmClearArmed = false;
                if (btn) {
                    btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Clear All';
                    btn.classList.remove('is-confirming');
                }
            }, 4000);
            return;
        }
        state.confirmClearArmed = false;
        if (state.confirmClearTimer) { clearTimeout(state.confirmClearTimer); state.confirmClearTimer = null; }
        if (btn) {
            btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Clear All';
            btn.classList.remove('is-confirming');
        }
        const now = Date.now();
        state.clearedBeforeMs = now;
        for (const s of state.signals) {
            state.tombstones[s.id] = now;
            if (s.dedupKey) state.tombstones[s.dedupKey] = now;
        }
        state.signals = [];
        state.specialMsgs = [];
        state.pinnedKeys = {};
        state.unpinnedKeys = {};
        saveState({ pushImmediate: true });
        checkRiskTransitionAndAlert();
        renderAll();
    }

    function saveRiskLimitsFromUi() {
        const eng = getEngine();
        if (!eng) return;
        const maxLossEl = document.getElementById('mh-risk-maxloss');
        const profitLockEl = document.getElementById('mh-risk-profitlock');
        const consecEl = document.getElementById('mh-risk-consecsl');
        state.riskConfig = eng.sanitizeRiskConfig({
            ...state.riskConfig,
            dailyMaxLoss: maxLossEl ? maxLossEl.value : state.riskConfig.dailyMaxLoss,
            dailyProfitLock: profitLockEl ? profitLockEl.value : state.riskConfig.dailyProfitLock,
            maxConsecutiveSL: consecEl ? consecEl.value : state.riskConfig.maxConsecutiveSL
        });
        saveState({ pushImmediate: true });
        checkRiskTransitionAndAlert();
        renderAll();
        const savedTag = document.getElementById('mh-risk-saved-tag');
        if (savedTag) {
            savedTag.textContent = 'Saved ✓';
            savedTag.classList.add('is-visible');
            setTimeout(() => savedTag.classList.remove('is-visible'), 2000);
        }
    }

    function overrideAndResetRiskLock() {
        const eng = getEngine();
        if (!eng) return;
        const now = Date.now();
        state.riskConfig = {
            ...state.riskConfig,
            overrideDateKey: eng.getIstDateKey(now),
            overrideResetAt: now
        };
        state.lastRiskStatus = 'ARMED';
        saveState({ pushImmediate: true });
        renderAll();
    }

    // ---------------------------------------------------------------------
    // UI Rendering
    // ---------------------------------------------------------------------
    function syncRiskInputsFromState() {
        const maxLossEl = document.getElementById('mh-risk-maxloss');
        const profitLockEl = document.getElementById('mh-risk-profitlock');
        const consecEl = document.getElementById('mh-risk-consecsl');
        if (maxLossEl && document.activeElement !== maxLossEl) maxLossEl.value = String(state.riskConfig.dailyMaxLoss);
        if (profitLockEl && document.activeElement !== profitLockEl) profitLockEl.value = String(state.riskConfig.dailyProfitLock);
        if (consecEl && document.activeElement !== consecEl) consecEl.value = String(state.riskConfig.maxConsecutiveSL);
    }

    function syncSoundButtonsUi() {
        const on = RfMasterAudio.isEnabled();
        const hubBtn = document.getElementById('mh-sound-toggle-btn');
        if (hubBtn) {
            hubBtn.classList.toggle('is-muted', !on);
            hubBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            hubBtn.innerHTML = on
                ? '<i class="fa-solid fa-volume-high"></i> SOUND ON'
                : '<i class="fa-solid fa-volume-xmark"></i> MUTED';
        }
    }

    function renderRiskPanel() {
        syncSoundButtonsUi();
        const pill = document.getElementById('mh-status-pill');
        if (pill) {
            const eng = getEngine();
            const now = Date.now();
            const anyOpenMkt = !eng || eng.isSegmentMarketOpen('INDEX', now) || eng.isSegmentMarketOpen('MCX', now);
            pill.className = `mh-status-pill ${anyOpenMkt ? 'is-live' : 'is-closed'}`;
            pill.textContent = anyOpenMkt ? 'LIVE SYNC · 0ms' : 'MARKET CLOSED · LTP FROZEN';
        }
    }

    function getBaseRowsForView(view) {
        const eng = getEngine();
        if (!eng) return [];
        const v = view || state.activeView;
        if (v === 'special_msg') return eng.dedupeMasterSignals(state.specialMsgs);
        if (v === 'contract_over') return eng.dedupeMasterSignals(state.signals).filter(s => eng.isContractOver(s));
        // 'live' -> MASTER LIVE SIGNALS shows ONLY active OPEN / TGT_1_HIT entries
        return eng.dedupeMasterSignals(state.signals).filter(s => !eng.isContractOver(s));
    }

    function autoSquareOffIntraday(nowMs = Date.now()) {
        const intraEng = window.IntradayScalpingEngine;
        const mhEng = getEngine();
        if (!intraEng || !mhEng) return 0;
        let closedCount = 0;
        for (let i = 0; i < state.signals.length; i++) {
            const sig = state.signals[i];
            if (!sig || !intraEng.shouldAutoSquareOff(sig, nowMs)) continue;
            const livePx = Number(sig.liveLtp || sig.entry || 0);
            const calc = mhEng.computePnlAndChange(sig.entry, livePx, sig.lotSize);
            const closed = {
                ...sig,
                status: 'AUTO_SQ_OFF',
                resultText: intraEng.formatAutoSqOffLabel(livePx),
                pnl: calc.pnl,
                changePct: calc.changePct,
                settledAtMs: nowMs
            };
            state.signals[i] = closed;
            pushSpecialMsgEntry(closed, closed.resultText);
            try {
                if (window.RfNotifHub && typeof window.RfNotifHub.upsertSignal === 'function') {
                    window.RfNotifHub.upsertSignal(closed, { silent: false });
                }
            } catch (_) {}
            closedCount += 1;
        }
        if (closedCount > 0) {
            RfMasterAudio.playRiskBuzzer(false);
            saveState({ pushImmediate: true });
            checkRiskTransitionAndAlert();
            if (isTabVisible()) renderAll();
        }
        return closedCount;
    }

    function getVisibleRows() {
        const eng = getEngine();
        if (!eng) return [];
        const base = getBaseRowsForView(state.activeView);
        let filtered = base;
        if (state.segmentFilter === 'INTRADAY') {
            filtered = base.filter(s => Boolean(s.isIntraday || String(s.tradeType || '').toUpperCase() === 'INTRADAY'));
        } else if (state.segmentFilter !== 'ALL') {
            filtered = base.filter(s => s.segment === state.segmentFilter);
        }
        return eng.sortMasterRows(filtered);
    }

    function getResBadgeClass(status) {
        if (status === 'TGT_2_HIT' || status === 'TGT_1_HIT') return 'is-win';
        if (status === 'SL_HIT') return 'is-loss';
        if (status === 'AUTO_SQ_OFF') return 'is-sqoff';
        return 'is-open';
    }

    function refreshMinAgoLabels() {
        const eng = getEngine();
        if (!eng || !isTabVisible()) return;
        const now = Date.now();
        document.querySelectorAll('#mh-table-tbody [data-f="ago"]').forEach(el => {
            const ts = Number(el.dataset.ts || 0);
            if (ts > 0) {
                const txt = eng.formatMinAgoSuffix(ts, now);
                if (el.textContent !== txt) el.textContent = txt;
            }
        });
    }

    function patchRowDom(sig, prevLtp) {
        const eng = getEngine();
        const tr = document.querySelector(`#mh-table-tbody tr[data-mh-id="${CSS.escape(sig.id)}"]`);
        if (!tr) return;
        const agoEl = tr.querySelector('[data-f="ago"]');
        if (agoEl && eng && sig.timestampMs > 0) {
            const nextAgo = eng.formatMinAgoSuffix(sig.timestampMs, Date.now());
            if (agoEl.textContent !== nextAgo) agoEl.textContent = nextAgo;
        }
        const ltpEl = tr.querySelector('[data-f="ltp"]');
        if (ltpEl) {
            const isFrozen = Boolean(eng && typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(sig));
            const nextTxt = `₹${fmtNum(sig.liveLtp, 2)}${isFrozen ? ' 🔒' : ''}`;
            if (ltpEl.textContent !== nextTxt) {
                ltpEl.textContent = nextTxt;
                if (isFrozen) {
                    ltpEl.classList.add('mh-ltp-frozen');
                    ltpEl.title = 'LTP permanently frozen at Target-2 hit price';
                } else if (prevLtp > 0 && Math.abs(sig.liveLtp - prevLtp) > 0.005) {
                    const cls = sig.liveLtp > prevLtp ? 'mh-flash-up' : 'mh-flash-down';
                    ltpEl.classList.remove('mh-flash-up', 'mh-flash-down');
                    requestAnimationFrame(() => ltpEl.classList.add(cls));
                }
            }
        }
        const pnlEl = tr.querySelector('[data-f="pnl"]');
        if (pnlEl) {
            pnlEl.textContent = fmtSignedInr(sig.pnl);
            pnlEl.className = `mh-num mh-td-pnl ${sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '')}`;
        }
        const chgEl = tr.querySelector('[data-f="chg"]');
        if (chgEl) {
            chgEl.textContent = `${sig.changePct > 0 ? '+' : ''}${Number(sig.changePct || 0).toFixed(2)}%`;
            chgEl.className = `mh-num ${sig.changePct > 0 ? 'is-pos' : (sig.changePct < 0 ? 'is-neg' : '')}`;
        }
        const resEl = tr.querySelector('[data-f="res"]');
        if (resEl) {
            resEl.textContent = sig.resultText || 'OPEN';
            resEl.className = `mh-res-badge ${getResBadgeClass(sig.status)}`;
        }
        if (typeof syncAiCardIfSelected === 'function') syncAiCardIfSelected(sig);
    }

    function renderCounts() {
        const liveRows = getBaseRowsForView('live');
        const msgRows = getBaseRowsForView('special_msg');
        const overRows = getBaseRowsForView('contract_over');
        const activeBase = state.activeView === 'special_msg' ? msgRows : (state.activeView === 'contract_over' ? overRows : liveRows);
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
        set('mh-cnt-live', liveRows.length);
        set('mh-cnt-msg', msgRows.length);
        set('mh-cnt-over', overRows.length);
        set('mh-cnt-all', activeBase.length);
        set('mh-cnt-intraday', activeBase.filter(s => Boolean(s.isIntraday || String(s.tradeType || '').toUpperCase() === 'INTRADAY')).length);
        set('mh-cnt-index', activeBase.filter(s => s.segment === 'INDEX').length);
        set('mh-cnt-mcx', activeBase.filter(s => s.segment === 'MCX').length);
        set('mh-cnt-equity', activeBase.filter(s => s.segment === 'EQUITY').length);
    }

    function renderTable() {
        const eng = getEngine();
        const tbody = document.getElementById('mh-table-tbody');
        if (!tbody) return;
        renderCounts();
        const rows = getVisibleRows();
        const countBadge = document.getElementById('mh-table-count');
        if (countBadge) {
            const unit = state.activeView === 'special_msg' ? 'Msgs' : (state.activeView === 'contract_over' ? 'Over' : 'Open');
            countBadge.textContent = `${rows.length} ${unit}`;
        }

        if (rows.length === 0) {
            const emptyMsg = state.activeView === 'contract_over'
                ? 'No settled trades yet. <strong>TGT 2 HIT</strong>, <strong>SL HIT</strong>, and <strong>AUTO SQ-OFF</strong> entries move here automatically from <strong>MASTER LIVE SIGNALS</strong>.'
                : 'No open qualifying signals right now. Active gates: <strong>INTRADAY (≥80%)</strong> · <strong>INDEX &gt; 75%</strong> · <strong>MCX ≥ 85%</strong> · <strong>EQUITY ≥ 85%</strong>.';
            tbody.innerHTML = `<tr><td colspan="19" class="mh-empty-row">${emptyMsg}</td></tr>`;
            return;
        }

        const fmtPtsCompact = (val) => {
            const n = Number(val);
            if (!Number.isFinite(n)) return '--';
            const rounded = Math.round(n * 10) / 10;
            const sign = rounded > 0 ? '+' : '';
            return `${sign}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
        };
        const computeMhTgtPts = (sig) => {
            const entry = Number(sig?.entry) || 0;
            const t1 = Number(sig?.target1) || 0;
            const t2 = Number(sig?.target2) || 0;
            if (entry <= 0) return { text: '--', title: 'Entry unavailable', pos: false };
            const p1 = t1 > 0 ? (t1 - entry) : NaN;
            const p2 = t2 > 0 ? (t2 - entry) : NaN;
            if (Number.isFinite(p1) && Number.isFinite(p2)) {
                return {
                    text: `${fmtPtsCompact(p1)} / ${fmtPtsCompact(p2)}`,
                    title: `Tgt 1 - Entry: ${fmtPtsCompact(p1)} pts | Tgt 2 - Entry: ${fmtPtsCompact(p2)} pts`,
                    pos: p1 > 0 || p2 > 0
                };
            }
            if (Number.isFinite(p1)) return { text: `${fmtPtsCompact(p1)} pts`, title: `Tgt 1 - Entry: ${fmtPtsCompact(p1)} pts`, pos: p1 > 0 };
            if (Number.isFinite(p2)) return { text: `${fmtPtsCompact(p2)} pts`, title: `Tgt 2 - Entry: ${fmtPtsCompact(p2)} pts`, pos: p2 > 0 };
            return { text: '--', title: 'Target unavailable', pos: false };
        };

        const now = Date.now();
        tbody.innerHTML = rows.map(sig => {
            const sideCls = sig.optionType === 'PE' ? 'is-pe' : 'is-ce';
            const segCls = sig.segment === 'INDEX' ? 'is-index' : (sig.segment === 'MCX' ? 'is-mcx' : 'is-equity');
            const resCls = getResBadgeClass(sig.status);
            const pnlCls = sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '');
            const chgCls = sig.changePct > 0 ? 'is-pos' : (sig.changePct < 0 ? 'is-neg' : '');
            const isNew = Boolean((sig.newUntilMs || state.newSignalTimestamps.get(sig.id) || 0) > now);
            const isIntra = Boolean(sig.isIntraday || String(sig.tradeType || '').toUpperCase() === 'INTRADAY');
            const isSelected = Boolean(previewState.selectedId && previewState.selectedId === sig.id);
            const rowCls = [sig.pinned ? 'is-pinned' : '', isNew ? 'mh-row-new' : '', isSelected ? 'is-selected' : ''].filter(Boolean).join(' ');
            const isOver = Boolean(eng && eng.isContractOver(sig));
            const durText = (isOver && eng && typeof eng.formatDurationLabel === 'function')
                ? eng.formatDurationLabel(sig.timestampMs, sig.settledAtMs)
                : '';
            const agoText = (!isOver && eng) ? eng.formatMinAgoSuffix(sig.timestampMs, now) : '';
            const shortSide = sig.optionType === 'PE' ? 'PE' : 'CE';
            const narration = (eng && typeof eng.formatNarration === 'function')
                ? eng.formatNarration(sig)
                : [sig.symbol, shortSide, sig.strike !== '--' ? sig.strike : ''].filter(Boolean).join(' ') || '--';
            const tgtPtsInfo = computeMhTgtPts(sig);

            return `
                <tr data-mh-id="${esc(sig.id)}" class="${rowCls}" title="Double-click to open fullscreen strike chart (${esc(sig.symbol)} ${esc(sig.strike)} ${shortSide})">
                    <td class="mh-num">${esc(sig.dateStr || '--')}</td>
                    <td class="mh-num mh-time-cell">
                        <span class="mh-time-main">${esc(sig.timeStr || '--')}</span>
                        ${durText ? `<span class="mh-dur-badge" data-f="dur" title="Completed in ${esc(durText)}">⏱ ${esc(durText)}</span>` : (agoText ? `<span class="mh-min-ago" data-f="ago" data-ts="${Number(sig.timestampMs) || 0}">${esc(agoText)}</span>` : '')}
                    </td>
                    <td class="mh-tab-cell">
                        <span class="mh-seg-badge ${segCls}">${esc(sig.segment)}</span>
                        ${isIntra ? '<span class="mh-intraday-badge">INTRADAY</span>' : ''}
                    </td>
                    <td class="mh-side-cell"><span class="mh-side-pill ${sideCls}">${shortSide}</span></td>
                    <td class="mh-sym-cell">
                        <strong>${esc(sig.symbol)}</strong>
                        ${isNew ? '<span class="mh-new-badge">NEW</span>' : ''}
                    </td>
                    <td class="mh-num">${esc(sig.expiryTag || '--')}</td>
                    <td class="mh-num">${esc(sig.strike || '--')}</td>
                    <td class="mh-narration-cell">
                        <div class="mh-narr-wrap">
                            <span class="mh-narr-txt" title="${esc(narration)}">${esc(narration)}</span>
                            ${narration !== '--' ? `<button type="button" class="mh-copy-narr-btn" data-mh-copy="${esc(narration)}" title="Copy Narration" aria-label="Copy ${esc(narration)}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>` : ''}
                        </div>
                    </td>
                    <td class="mh-num">${esc(sig.lotSize || '--')}</td>
                    <td class="mh-chk-cell">
                        <input type="checkbox" class="mh-pin-chk" data-mh-pin="${esc(sig.id)}" ${sig.pinned ? 'checked' : ''} aria-label="Pin ${esc(sig.symbol)} ${esc(sig.strike)} ${shortSide}">
                    </td>
                    <td class="mh-num">₹${fmtNum(sig.entry, 2)}</td>
                    <td class="mh-num${eng && typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(sig) ? ' mh-ltp-frozen' : ''}" data-f="ltp"${eng && typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(sig) ? ' title="LTP permanently frozen at Target-2 hit price"' : ''}>₹${fmtNum(sig.liveLtp, 2)}${eng && typeof eng.isLtpFrozen === 'function' && eng.isLtpFrozen(sig) ? ' 🔒' : ''}</td>
                    <td class="mh-num mh-td-pnl ${pnlCls}" data-f="pnl">${fmtSignedInr(sig.pnl)}</td>
                    <td class="mh-num is-t1">₹${fmtNum(sig.target1, 2)}</td>
                    <td class="mh-num is-t2">₹${fmtNum(sig.target2, 2)}</td>
                    <td class="mh-num is-sl">₹${fmtNum(sig.sl, 2)}</td>
                    <td class="mh-num mh-td-tgtpts ${tgtPtsInfo.pos ? 'is-pos' : ''}" title="${esc(tgtPtsInfo.title)}">${esc(tgtPtsInfo.text)}</td>
                    <td><span class="mh-res-badge ${resCls}" data-f="res"${durText ? ` title="Completed in ${esc(durText)}"` : ''}>${esc(sig.resultText || 'OPEN')}</span></td>
                    <td class="mh-num mh-chg-del-cell">
                        <span class="${chgCls}" data-f="chg">${sig.changePct > 0 ? '+' : ''}${Number(sig.changePct || 0).toFixed(2)}%</span>
                        <button type="button" class="mh-del-row-btn" data-mh-del="${esc(sig.id)}" title="Delete row permanently across devices" aria-label="Delete ${esc(sig.symbol)} row">
                            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
        ensurePreviewSelection(rows);
    }

    function copyNarrationText(text, btn) {
        if (!text) return;
        const markCopied = () => {
            if (!btn) return;
            btn.classList.add('is-copied');
            btn.setAttribute('title', 'Copied!');
            btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i>';
            if (btn.__copyTimer) clearTimeout(btn.__copyTimer);
            btn.__copyTimer = setTimeout(() => {
                btn.classList.remove('is-copied');
                btn.setAttribute('title', 'Copy Narration');
                btn.innerHTML = '<i class="fa-regular fa-copy" aria-hidden="true"></i>';
            }, 1200);
        };
        const fallbackCopy = () => {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                if (ok) markCopied();
            } catch (_) {}
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
        } else {
            fallbackCopy();
        }
    }

    function renderAll() {
        purgeExpiredSignals({ persist: false });
        renderRiskPanel();
        renderTable();
    }

    // ---------------------------------------------------------------------
    // Split Workspace 5m Preview Chart + Draggable Glassmorphic AI Signal Card
    // ---------------------------------------------------------------------
    const previewState = {
        selectedId: null,
        selectedSig: null,
        timeframe: '5m',
        chart: null,
        candleSeries: null,
        entryLine: null,
        t1Line: null,
        t2Line: null,
        slLine: null,
        candles: [],
        lastYahooSym: '',
        lastTf: '',
        fetchSeq: 0,
        resizeObs: null,
        dragPos: null,
        dragging: null,
        themeObsBound: false,
        pollTimer: null
    };

    function isLightThemeActive() {
        return document.documentElement.getAttribute('data-theme') === 'light'
            || document.body.classList.contains('light-mode');
    }

    function mapToYahooSym(sig) {
        if (!sig) return '^NSEI';
        const scEng = window.StrikeChartEngine;
        if (scEng && typeof scEng.mapSignalToYahooSymbol === 'function') {
            return scEng.mapSignalToYahooSymbol(sig.symbol, sig.segment);
        }
        const raw = String(sig.symbol || '').trim().toUpperCase();
        if (raw.includes('BANKNIFTY') || raw.includes('BANK NIFTY')) return '^NSEBANK';
        if (raw.includes('NIFTY')) return '^NSEI';
        if (raw.includes('SENSEX')) return '^BSESN';
        if (raw.includes('GOLD')) return 'GC=F';
        if (raw.includes('SILVER')) return 'SI=F';
        if (raw.includes('CRUDE')) return 'CL=F';
        return raw.endsWith('.NS') || raw.startsWith('^') ? raw : `${raw}.NS`;
    }

    function getPreviewPalette() {
        if (isLightThemeActive()) {
            return {
                bg: '#F8FAFC',
                text: '#334155',
                grid: 'rgba(148, 163, 184, 0.22)',
                border: '#CBD5E1',
                up: '#10B981',
                dn: '#EF4444'
            };
        }
        return {
            bg: '#090D16',
            text: '#94A3B8',
            grid: 'rgba(30, 41, 59, 0.72)',
            border: '#1E293B',
            up: '#10B981',
            dn: '#EF4444'
        };
    }

    function ensurePreviewChart() {
        const host = document.getElementById('mh-live-chart-host');
        if (!host || !window.LightweightCharts) return null;
        if (previewState.chart) return previewState.chart;
        const pal = getPreviewPalette();
        const chart = window.LightweightCharts.createChart(host, {
            width: Math.max(240, host.clientWidth || 560),
            height: Math.max(300, host.clientHeight || 480),
            layout: {
                background: { color: pal.bg },
                textColor: pal.text,
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: 11
            },
            grid: {
                vertLines: { color: pal.grid },
                horzLines: { color: pal.grid }
            },
            crosshair: { mode: 0 },
            rightPriceScale: { borderColor: pal.border },
            timeScale: { borderColor: pal.border, timeVisible: true, secondsVisible: false }
        });
        const LWC = window.LightweightCharts;
        const candleOpts = {
            upColor: pal.up,
            downColor: pal.dn,
            borderUpColor: pal.up,
            borderDownColor: pal.dn,
            wickUpColor: pal.up,
            wickDownColor: pal.dn
        };
        const series = (typeof chart.addSeries === 'function' && LWC.CandlestickSeries)
            ? chart.addSeries(LWC.CandlestickSeries, candleOpts)
            : chart.addCandlestickSeries(candleOpts);
        previewState.chart = chart;
        previewState.candleSeries = series;
        chart.timeScale().subscribeVisibleLogicalRangeChange(() => drawAiCardConnector());
        if (typeof ResizeObserver === 'function' && !previewState.resizeObs) {
            previewState.resizeObs = new ResizeObserver(() => {
                if (!previewState.chart) return;
                const w = host.clientWidth;
                const h = host.clientHeight;
                if (w > 40 && h > 40) {
                    try { previewState.chart.applyOptions({ width: w, height: h }); } catch (_) {}
                    drawAiCardConnector();
                }
            });
            previewState.resizeObs.observe(host);
        }
        if (!previewState.themeObsBound && typeof MutationObserver === 'function') {
            previewState.themeObsBound = true;
            const obs = new MutationObserver(() => {
                if (!previewState.chart) return;
                const p = getPreviewPalette();
                try {
                    previewState.chart.applyOptions({
                        layout: { background: { color: p.bg }, textColor: p.text },
                        grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
                        rightPriceScale: { borderColor: p.border },
                        timeScale: { borderColor: p.border }
                    });
                } catch (_) {}
                drawAiCardConnector();
            });
            obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
            obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
        return chart;
    }

    function clearPreviewPriceLines() {
        if (!previewState.candleSeries) return;
        for (const key of ['entryLine', 't1Line', 't2Line', 'slLine']) {
            if (previewState[key]) {
                try { previewState.candleSeries.removePriceLine(previewState[key]); } catch (_) {}
                previewState[key] = null;
            }
        }
    }

    function applyPreviewPriceLines() {
        clearPreviewPriceLines();
        if (!previewState.candleSeries || !previewState.selectedSig || !previewState.candles.length) return;
        const lastClose = previewState.candles[previewState.candles.length - 1].close;
        const sig = previewState.selectedSig;
        // Draw spot-referenced price lines only when levels lie within the spot chart's realistic price band
        const inRange = (p) => Number.isFinite(p) && p > 0 && lastClose > 0 && p >= lastClose * 0.4 && p <= lastClose * 1.8;
        const add = (key, price, color, title, style) => {
            if (!inRange(Number(price))) return;
            try {
                previewState[key] = previewState.candleSeries.createPriceLine({
                    price: Number(price),
                    color,
                    lineWidth: 1,
                    lineStyle: style,
                    axisLabelVisible: true,
                    title
                });
            } catch (_) {}
        };
        add('entryLine', sig.entry, '#FBBF24', 'ENTRY', 2);
        add('t1Line', sig.target1, '#06B6D4', 'T1', 2);
        add('t2Line', sig.target2, '#10B981', 'T2', 0);
        add('slLine', sig.sl, '#EF4444', 'SL', 2);
    }

    function drawAiCardConnector() {
        const svg = document.getElementById('mh-ai-card-svg');
        const wrap = document.getElementById('mh-live-chart-wrap');
        const card = document.getElementById('mh-ai-signal-card');
        if (!svg || !wrap || !card || !previewState.chart || !previewState.candleSeries || !previewState.candles.length) {
            if (svg) svg.innerHTML = '';
            return;
        }
        const wrapRect = wrap.getBoundingClientRect();
        if (wrapRect.width < 120 || wrapRect.height < 120) {
            svg.innerHTML = '';
            return;
        }
        const sig = previewState.selectedSig;
        let anchorCandle = previewState.candles[previewState.candles.length - 1];
        if (sig && sig.timestampMs > 0) {
            const sigSec = Math.floor(sig.timestampMs / 1000);
            let bestDiff = Infinity;
            for (const c of previewState.candles) {
                const d = Math.abs(c.time - sigSec);
                if (d < bestDiff) { bestDiff = d; anchorCandle = c; }
            }
        }
        let tx = NaN;
        let ty = NaN;
        try {
            tx = previewState.chart.timeScale().timeToCoordinate(anchorCandle.time);
            ty = previewState.candleSeries.priceToCoordinate(anchorCandle.close);
        } catch (_) {}
        if (!Number.isFinite(tx) || !Number.isFinite(ty) || tx < 8 || tx > wrapRect.width - 52 || ty < 8 || ty > wrapRect.height - 28) {
            svg.innerHTML = '';
            return;
        }
        const cardRect = card.getBoundingClientRect();
        const cl = cardRect.left - wrapRect.left;
        const ct = cardRect.top - wrapRect.top;
        const cr = cl + cardRect.width;
        const cb = ct + cardRect.height;
        const cx = tx < cl ? cl : (tx > cr ? cr : (cl + cr) / 2);
        const cy = Math.max(ct + 14, Math.min(cb - 14, ty));
        const st = String(sig?.status || '').toUpperCase();
        const stroke = st.includes('SL') ? '#EF4444' : (st.includes('TARGET') || st.includes('TGT') ? '#10B981' : '#06B6D4');
        const mx = (cx + tx) / 2;
        svg.setAttribute('viewBox', `0 0 ${Math.round(wrapRect.width)} ${Math.round(wrapRect.height)}`);
        svg.innerHTML = `
            <path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} C ${mx.toFixed(1)} ${cy.toFixed(1)}, ${mx.toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}"
                fill="none" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="4 3" stroke-opacity="0.88" />
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5" fill="${stroke}" />
            <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="5" fill="${stroke}" fill-opacity="0.24" stroke="${stroke}" stroke-width="1.6" />
            <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="2.2" fill="#F8FAFC" />
        `;
    }

    function updateAiSignalCard(sig) {
        const card = document.getElementById('mh-ai-signal-card');
        const titleEl = document.getElementById('mh-chart-sym-title');
        const sideEl = document.getElementById('mh-chart-side-pill');
        const topLtpEl = document.getElementById('mh-chart-live-ltp');
        if (!card) return;
        const strikeEl = document.getElementById('mh-ai-card-strike');
        const confEl = document.getElementById('mh-ai-card-conf');
        const metaEl = document.getElementById('mh-ai-card-meta');
        const entryEl = document.getElementById('mh-ai-entry');
        const t1El = document.getElementById('mh-ai-t1');
        const t2El = document.getElementById('mh-ai-t2');
        const slEl = document.getElementById('mh-ai-sl');
        const ltpEl = document.getElementById('mh-ai-ltp');
        const pnlEl = document.getElementById('mh-ai-pnl');
        const stEl = document.getElementById('mh-ai-status');

        if (!sig) {
            card.classList.remove('is-win', 'is-loss');
            if (titleEl) titleEl.textContent = 'NIFTY 50';
            if (sideEl) sideEl.classList.add('hidden');
            const lastC = previewState.candles.length ? previewState.candles[previewState.candles.length - 1].close : 0;
            if (topLtpEl) topLtpEl.textContent = lastC > 0 ? `₹${fmtNum(lastC, 2)}` : '—';
            if (strikeEl) strikeEl.textContent = 'NIFTY 50 · Spot Feed';
            if (confEl) confEl.textContent = 'AI READY';
            if (metaEl) metaEl.textContent = 'Click any row in Master Signal Log to lock strike & levels';
            if (entryEl) entryEl.textContent = '—';
            if (t1El) t1El.textContent = '—';
            if (t2El) t2El.textContent = '—';
            if (slEl) slEl.textContent = '—';
            if (ltpEl) ltpEl.textContent = lastC > 0 ? `₹${fmtNum(lastC, 2)}` : '—';
            if (pnlEl) { pnlEl.textContent = '—'; pnlEl.className = 'mh-ai-pnl'; }
            if (stEl) { stEl.textContent = 'STANDBY'; stEl.className = 'mh-res-badge is-open'; }
            drawAiCardConnector();
            return;
        }

        const shortSide = sig.optionType === 'PE' ? 'PE' : 'CE';
        const resCls = getResBadgeClass(sig.status);
        card.classList.toggle('is-win', resCls === 'is-win');
        card.classList.toggle('is-loss', resCls === 'is-loss');

        const displayStrike = [sig.symbol, sig.strike && sig.strike !== '--' ? sig.strike : '', shortSide].filter(Boolean).join(' ');
        if (titleEl) titleEl.textContent = displayStrike;
        if (sideEl) {
            sideEl.textContent = shortSide;
            sideEl.className = `mh-side-pill ${shortSide === 'PE' ? 'is-pe' : 'is-ce'}`;
        }
        if (topLtpEl) topLtpEl.textContent = `₹${fmtNum(sig.liveLtp, 2)}`;
        if (strikeEl) strikeEl.textContent = displayStrike;
        const rawConf = Number(sig.confidence || sig.confluenceScore || sig.score || sig.aiScore || 0);
        const confTxt = rawConf > 0 ? `AI ${Math.round(rawConf)}%` : (sig.segment === 'INDEX' ? 'AI >75%' : 'AI ≥85%');
        if (confEl) confEl.textContent = confTxt;
        if (metaEl) metaEl.textContent = `${sig.segment || 'INDEX'} · ${sig.expiryTag || 'Active Expiry'} · Lot ${sig.lotSize || '--'}`;
        if (entryEl) entryEl.textContent = `₹${fmtNum(sig.entry, 2)}`;
        if (t1El) t1El.textContent = `₹${fmtNum(sig.target1, 2)}`;
        if (t2El) t2El.textContent = `₹${fmtNum(sig.target2, 2)}`;
        if (slEl) slEl.textContent = `₹${fmtNum(sig.sl, 2)}`;
        if (ltpEl) ltpEl.textContent = `₹${fmtNum(sig.liveLtp, 2)}`;
        if (pnlEl) {
            pnlEl.textContent = fmtSignedInr(sig.pnl);
            pnlEl.className = `mh-ai-pnl ${sig.pnl > 0 ? 'is-pos' : (sig.pnl < 0 ? 'is-neg' : '')}`;
        }
        if (stEl) {
            stEl.textContent = sig.resultText || 'OPEN';
            stEl.className = `mh-res-badge ${resCls}`;
        }
        drawAiCardConnector();
    }

    function syncAiCardIfSelected(sig) {
        if (!sig || !previewState.selectedId || sig.id !== previewState.selectedId) return;
        previewState.selectedSig = { ...sig };
        updateAiSignalCard(previewState.selectedSig);
    }

    async function loadPreviewChart(forceReload) {
        const host = document.getElementById('mh-live-chart-host');
        const statusEl = document.getElementById('mh-live-chart-status');
        if (!host) return;
        const chart = ensurePreviewChart();
        if (!chart || !previewState.candleSeries) {
            if (statusEl) {
                statusEl.textContent = 'Chart engine initializing…';
                statusEl.classList.remove('hidden');
            }
            return;
        }
        const ySym = mapToYahooSym(previewState.selectedSig);
        const tf = previewState.timeframe || '5m';
        if (!forceReload && ySym === previewState.lastYahooSym && tf === previewState.lastTf && previewState.candles.length > 0) {
            applyPreviewPriceLines();
            drawAiCardConnector();
            return;
        }
        const seq = ++previewState.fetchSeq;
        if (statusEl) {
            statusEl.textContent = `Loading ${previewState.selectedSig ? previewState.selectedSig.symbol : 'NIFTY 50'} (${tf})…`;
            statusEl.classList.remove('hidden');
        }
        const range = tf === '1m' ? '1d' : (tf === '15m' ? '1mo' : '5d');
        try {
            const resp = await fetch(`/api/yahoo?symbol=${encodeURIComponent(ySym)}&interval=${encodeURIComponent(tf)}&range=${encodeURIComponent(range)}`, { cache: 'no-store' });
            const json = await resp.json();
            if (seq !== previewState.fetchSeq) return;
            const list = Array.isArray(json.candles)
                ? json.candles
                    .map(c => ({
                        time: Number(c.time),
                        open: Number(c.open),
                        high: Number(c.high),
                        low: Number(c.low),
                        close: Number(c.close)
                    }))
                    .filter(c => Number.isFinite(c.time) && c.open > 0 && c.close > 0)
                    .sort((a, b) => a.time - b.time)
                : [];
            if (list.length > 0) {
                previewState.candles = list;
                previewState.lastYahooSym = ySym;
                previewState.lastTf = tf;
                previewState.candleSeries.setData(list);
                applyPreviewPriceLines();
                chart.timeScale().fitContent();
                if (statusEl) statusEl.classList.add('hidden');
                updateAiSignalCard(previewState.selectedSig);
                requestAnimationFrame(drawAiCardConnector);
            } else if (statusEl) {
                statusEl.textContent = `No candle data returned for ${ySym}`;
            }
        } catch (_) {
            if (seq === previewState.fetchSeq && statusEl) {
                statusEl.textContent = 'Chart feed temporarily unavailable';
            }
        }
    }

    function selectPreviewSignal(sig, opts = {}) {
        previewState.selectedId = sig ? sig.id : null;
        previewState.selectedSig = sig ? { ...sig } : null;
        document.querySelectorAll('#mh-table-tbody tr[data-mh-id]').forEach(tr => {
            tr.classList.toggle('is-selected', Boolean(sig && tr.dataset.mhId === sig.id));
        });
        updateAiSignalCard(previewState.selectedSig);
        if (isTabVisible()) {
            loadPreviewChart(Boolean(opts.force));
        }
    }

    function ensurePreviewSelection(rows) {
        if (!Array.isArray(rows) || rows.length === 0) {
            if (previewState.selectedId !== null) {
                selectPreviewSignal(null);
            } else {
                updateAiSignalCard(null);
                if (isTabVisible() && !previewState.candles.length) loadPreviewChart(false);
            }
            return;
        }
        const match = previewState.selectedId ? rows.find(r => r.id === previewState.selectedId) : null;
        if (match) {
            previewState.selectedSig = { ...match };
            updateAiSignalCard(previewState.selectedSig);
        } else {
            selectPreviewSignal(rows[0]);
        }
    }

    function bindAiCardDrag() {
        const card = document.getElementById('mh-ai-signal-card');
        const wrap = document.getElementById('mh-live-chart-wrap');
        if (!card || !wrap || card.dataset.dragBound === '1') return;
        card.dataset.dragBound = '1';

        card.addEventListener('pointerdown', ev => {
            if (ev.target.closest('button, a, input')) return;
            const cRect = card.getBoundingClientRect();
            const wRect = wrap.getBoundingClientRect();
            previewState.dragging = {
                pointerId: ev.pointerId,
                startX: ev.clientX,
                startY: ev.clientY,
                origLeft: cRect.left - wRect.left,
                origTop: cRect.top - wRect.top
            };
            card.classList.add('is-dragging');
            try { card.setPointerCapture(ev.pointerId); } catch (_) {}
        });

        card.addEventListener('pointermove', ev => {
            const d = previewState.dragging;
            if (!d || ev.pointerId !== d.pointerId) return;
            const wRect = wrap.getBoundingClientRect();
            const maxLeft = Math.max(8, wRect.width - card.offsetWidth - 8);
            const maxTop = Math.max(8, wRect.height - card.offsetHeight - 8);
            const nextLeft = Math.max(8, Math.min(maxLeft, d.origLeft + (ev.clientX - d.startX)));
            const nextTop = Math.max(8, Math.min(maxTop, d.origTop + (ev.clientY - d.startY)));
            card.style.left = `${nextLeft.toFixed(1)}px`;
            card.style.top = `${nextTop.toFixed(1)}px`;
            previewState.dragPos = { left: nextLeft, top: nextTop };
            drawAiCardConnector();
        });

        const endDrag = ev => {
            if (!previewState.dragging || ev.pointerId !== previewState.dragging.pointerId) return;
            previewState.dragging = null;
            card.classList.remove('is-dragging');
        };
        card.addEventListener('pointerup', endDrag);
        card.addEventListener('pointercancel', endDrag);

        document.getElementById('mh-chart-reset-card-btn')?.addEventListener('click', () => {
            card.style.left = '14px';
            card.style.top = '14px';
            previewState.dragPos = null;
            drawAiCardConnector();
        });
    }

    // ---------------------------------------------------------------------
    // Tab Navigation & Event Wiring
    // ---------------------------------------------------------------------
    function openMasterHubTab() {
        document.body.classList.remove('samco-fullscreen-mode', 'wa-fullscreen-mode', 'rf-leader-focus-mode');
        const samcoDock = document.getElementById('samco-minimized-dock');
        const samcoIframe = document.getElementById('samco-web-iframe');
        if (samcoDock && !window.__rfSamcoDockDismissed && samcoIframe && samcoIframe.getAttribute('src')) {
            samcoDock.classList.remove('hidden');
        }
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('tab-master-hub')?.classList.add('active');
        document.querySelectorAll('#main-app div[id$="-tab-content"], #main-app section[id$="-tab-content"]').forEach(el => {
            el.classList.add('hidden');
        });
        document.getElementById('master-hub-tab-content')?.classList.remove('hidden');
        const wsTitle = document.getElementById('workspace-title');
        if (wsTitle) wsTitle.textContent = 'Master Super-AI Command Hub';
        window.RfTerminalUI?.updateActiveWorkspaceTitle?.();
        syncFromExistingSources();
        renderAll();
        reconcileExactOptionLtps();
        requestAnimationFrame(() => loadPreviewChart(false));
    }

    function wireEvents() {
        document.getElementById('tab-master-hub')?.addEventListener('click', openMasterHubTab);

        // Hide Master Hub pane when switching to any other sidebar tab
        document.addEventListener('click', ev => {
            const navBtn = ev.target.closest('.nav-btn');
            if (navBtn && navBtn.id && navBtn.id !== 'tab-master-hub') {
                document.getElementById('master-hub-tab-content')?.classList.add('hidden');
                document.getElementById('tab-master-hub')?.classList.remove('active');
            }
        });
        // Refresh sidebar unseen badge when Master Hub state updates
        window.addEventListener('rf:badges-refresh', () => {});

        // Sound test & mute toggle (top bar + hub header)
        const triggerTestSound = () => {
            RfMasterAudio.testSound();
        };
        document.getElementById('topbar-test-sound-btn')?.addEventListener('click', triggerTestSound);
        document.getElementById('mh-test-sound-btn')?.addEventListener('click', triggerTestSound);
        document.getElementById('mh-sound-toggle-btn')?.addEventListener('click', () => {
            document.getElementById('topbar-sound-toggle')?.click();
            setTimeout(syncSoundButtonsUi, 40);
        });
        window.addEventListener('rf:sound-changed', syncSoundButtonsUi);

        // Clear All buttons (Header + Table panel)
        document.getElementById('mh-clear-all-btn')?.addEventListener('click', clearAllSignals);
        document.getElementById('mh-log-clear-btn')?.addEventListener('click', clearAllSignals);

        // Quick NOTIFICATION MSG jump pill
        document.getElementById('mh-notif-quick-btn')?.addEventListener('click', () => {
            document.getElementById('tab-notification-msg')?.click();
        });

        // Mobile/Tablet 1-by-1 Workspace Switcher
        document.querySelector('.mh-mobile-ws-tabs')?.addEventListener('click', ev => {
            const btn = ev.target.closest('button[data-mh-pane]');
            if (!btn) return;
            const pane = btn.dataset.mhPane || 'log';
            const ws = document.getElementById('mh-split-workspace');
            if (ws) ws.dataset.mobilePane = pane;
            document.querySelectorAll('.mh-mobile-ws-tabs button[data-mh-pane]').forEach(b => {
                const active = b === btn;
                b.classList.toggle('active', active);
                b.setAttribute('aria-selected', String(active));
            });
            if (pane === 'chart') {
                requestAnimationFrame(() => {
                    loadPreviewChart(false);
                    const host = document.getElementById('mh-live-chart-host');
                    if (previewState.chart && host && host.clientWidth > 40) {
                        try { previewState.chart.applyOptions({ width: host.clientWidth, height: host.clientHeight }); } catch (_) {}
                        drawAiCardConnector();
                    }
                });
            }
        });

        // Left Panel 5m/1m/15m TF switcher & Expand button
        document.getElementById('mh-preview-tf-group')?.addEventListener('click', ev => {
            const btn = ev.target.closest('button[data-mh-tf]');
            if (!btn) return;
            previewState.timeframe = btn.dataset.mhTf || '5m';
            document.querySelectorAll('#mh-preview-tf-group button[data-mh-tf]').forEach(b => b.classList.toggle('active', b === btn));
            loadPreviewChart(true);
        });
        document.getElementById('mh-chart-expand-btn')?.addEventListener('click', () => {
            if (previewState.selectedSig && window.RfStrikeChart && typeof window.RfStrikeChart.open === 'function') {
                window.RfStrikeChart.open(previewState.selectedSig);
            } else {
                document.getElementById('tab-candle-chart')?.click();
            }
        });

        bindAiCardDrag();

        // View tabs (MASTER LIVE SIGNALS vs SPECIAL MSG)
        document.getElementById('mh-view-tabs')?.addEventListener('click', ev => {
            const btn = ev.target.closest('button[data-mh-view]');
            if (!btn) return;
            state.activeView = btn.dataset.mhView || 'live';
            document.querySelectorAll('#mh-view-tabs button[data-mh-view]').forEach(b => b.classList.toggle('active', b === btn));
            renderTable();
        });

        // Segment filter pills
        document.getElementById('mh-segment-filters')?.addEventListener('click', ev => {
            const btn = ev.target.closest('button[data-mh-seg]');
            if (!btn) return;
            state.segmentFilter = btn.dataset.mhSeg || 'ALL';
            document.querySelectorAll('#mh-segment-filters button[data-mh-seg]').forEach(b => b.classList.toggle('active', b === btn));
            renderTable();
        });

        // Table pin, delete, single-click chart sync & double-click fullscreen strike chart delegation
        const tbodyEl = document.getElementById('mh-table-tbody');
        tbodyEl?.addEventListener('change', ev => {
            const chk = ev.target.closest('input[data-mh-pin]');
            if (chk) togglePin(chk.dataset.mhPin);
        });
        tbodyEl?.addEventListener('click', ev => {
            const copyBtn = ev.target.closest('button[data-mh-copy]');
            if (copyBtn) {
                ev.stopPropagation();
                copyNarrationText(copyBtn.dataset.mhCopy || '', copyBtn);
                return;
            }
            const del = ev.target.closest('button[data-mh-del]');
            if (del) {
                deleteRow(del.dataset.mhDel);
                return;
            }
            if (ev.target.closest('input[data-mh-pin], .mh-chk-cell')) return;
            const tr = ev.target.closest('tr[data-mh-id]');
            if (!tr) return;
            const id = tr.dataset.mhId;
            const sig = state.signals.find(s => s.id === id)
                || state.specialMsgs.find(s => s.id === id);
            if (sig) selectPreviewSignal(sig);
        });
        tbodyEl?.addEventListener('dblclick', ev => {
            if (ev.target.closest('input[data-mh-pin], button[data-mh-del], button[data-mh-copy], .mh-chk-cell')) return;
            const tr = ev.target.closest('tr[data-mh-id]');
            if (!tr) return;
            const id = tr.dataset.mhId;
            const sig = state.signals.find(s => s.id === id)
                || state.specialMsgs.find(s => s.id === id);
            if (sig && window.RfStrikeChart && typeof window.RfStrikeChart.open === 'function') {
                window.RfStrikeChart.open(sig);
            }
        });

        // Global delegated Narration Copy button handler (works across ALL tabs!)
        window.rfCopyNarration = copyNarrationText;
        if (!window.__rfGlobalNarrCopyBound) {
            window.__rfGlobalNarrCopyBound = true;
            document.addEventListener('click', ev => {
                const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-mh-copy]') : null;
                if (!btn) return;
                if (tbodyEl && tbodyEl.contains(btn)) return; // already handled above
                ev.stopPropagation();
                copyNarrationText(btn.dataset.mhCopy || '', btn);
            });
            document.addEventListener('dblclick', ev => {
                const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-mh-copy]') : null;
                if (!btn) return;
                ev.stopPropagation();
            });
        }

        // Real-time custom event hook for 0ms dispatch from any segment
        window.addEventListener('rf:master-signal', ev => {
            if (ev && ev.detail) onHubSignalUpdate(ev.detail, { isBrandNew: true, silent: false });
        });

        // Instant cross-tab sync via BroadcastChannel (<20ms) and storage fallback
        if (!state.liveChannel && typeof window.BroadcastChannel === 'function') {
            try {
                state.liveChannel = new window.BroadcastChannel(LIVE_CHANNEL_NAME);
                state.liveChannel.addEventListener('message', ev => {
                    const data = ev && ev.data;
                    if (!data) return;
                    if (data.type === 'state' && data.payload) {
                        applyCloudSnapshot(data.payload, { fromLocalChannel: true });
                    } else if (data.type === 'signal' && data.rec) {
                        onHubSignalUpdate(data.rec, data.meta || { isBrandNew: true, silent: false });
                    }
                });
            } catch (_) {}
        }

        if (!window.__rfMasterHubStorageBound) {
            window.__rfMasterHubStorageBound = true;
            window.addEventListener('storage', ev => {
                const k = String((ev && ev.key) || '');
                if (k === STORAGE_KEY && ev.newValue) {
                    try {
                        applyCloudSnapshot(JSON.parse(ev.newValue), { fromLocalChannel: true });
                    } catch (_) {}
                } else if (
                    k.startsWith('rf_notif_hub_') ||
                    k.startsWith('rf_special_equity_') ||
                    k.startsWith('rf_ai_digital_')
                ) {
                    syncFromExistingSources({ silent: !state.hydrated, force: true });
                }
            });
        }
    }

    function init() {
        loadLocal();
        wireEvents();
        syncFromExistingSources({ silent: true, force: true });
        state.hydrated = true;
        renderAll();
        subscribeCloud();
        reconcileExactOptionLtps({ force: true });

        // Sub-300ms fingerprinted catch-up loop (zero wasted CPU when unchanged)
        if (!state.fastSyncTimer) {
            state.fastSyncTimer = setInterval(fastSyncFromSources, FAST_SYNC_MS);
        }

        if (!state.ltpTimer) {
            let tickCount = 0;
            state.ltpTimer = setInterval(() => {
                pollLiveLtps();
                if (!state.cloudUid) subscribeCloud();
                tickCount += 1;
                if (tickCount % 16 === 0) refreshMinAgoLabels();
                if (tickCount % 20 === 0) {
                    if (purgeExpiredSignals({ persist: true }) > 0) renderAll();
                }
            }, LTP_POLL_MS);
        }
    }

    window.RfMasterHub = {
        openTab: openMasterHubTab,
        upsertSignal: upsertMasterSignal,
        onHubSignalUpdate,
        fastSync: fastSyncFromSources,
        autoSquareOffIntraday,
        isNewSignalsPaused,
        shouldBlockNewSignal,
        getRiskEvaluation,
        overrideAndResetRiskLock,
        deleteRow,
        clearAllSignals,
        purgeExpiredSignals,
        reconcileExactOptionLtps,
        getSignals: () => [...state.signals],
        getSpecialMsgs: () => [...state.specialMsgs],
        audio: RfMasterAudio
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
