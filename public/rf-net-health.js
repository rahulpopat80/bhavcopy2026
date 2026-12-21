// =============================================================================
// Global Always-Visible Connectivity Health Beacon (Green Blink = Live, Red Blink = Offline/Slow)
// Works across ALL tabs, scrolled pages, CSS fullscreen, and Native Fullscreen.
// =============================================================================
(function (root) {
    'use strict';

    const DEFAULT_SLOW_THRESHOLD_MS = 1500;
    const PROBE_TIMEOUT_MS = 3000;
    const PROBE_INTERVAL_MS = 3500;

    function evaluateConnectivityHealth(input = {}) {
        const online = input.online !== false;
        const lastProbeOk = input.lastProbeOk !== false;
        const lastRttMs = Number(input.lastRttMs);
        const hasRtt = Number.isFinite(lastRttMs) && lastRttMs >= 0;
        const consecutiveFailures = Number(input.consecutiveFailures) || 0;
        const effectiveType = String(input.effectiveType || '').toLowerCase().trim();
        const connectionRttMs = Number(input.connectionRttMs);
        const slowThresholdMs = Number.isFinite(Number(input.slowThresholdMs)) && Number(input.slowThresholdMs) > 0
            ? Number(input.slowThresholdMs)
            : DEFAULT_SLOW_THRESHOLD_MS;

        if (!online) {
            return {
                status: 'bad',
                reason: 'OFFLINE',
                label: 'OFFLINE',
                rttText: 'No Net',
                detail: 'ઇન્ટરનેટ કનેક્ટિવિટી બંધ છે (Offline)',
                rttMs: null
            };
        }

        if (!lastProbeOk || consecutiveFailures >= 1) {
            return {
                status: 'bad',
                reason: 'PROBE_FAILED',
                label: 'NO SIGNAL',
                rttText: 'Retry',
                detail: 'સર્વર કનેક્ટિવિટી મળી રહી નથી (Connection Issue)',
                rttMs: hasRtt ? Math.round(lastRttMs) : null
            };
        }

        if (hasRtt && lastRttMs >= slowThresholdMs) {
            const rounded = Math.round(lastRttMs);
            return {
                status: 'bad',
                reason: 'SLOW_LATENCY',
                label: 'SLOW',
                rttText: `${rounded}ms`,
                detail: `કનેક્ટિવિટી સ્લો છે (${rounded}ms)`,
                rttMs: rounded
            };
        }

        if (
            effectiveType === 'slow-2g' ||
            effectiveType === '2g' ||
            (Number.isFinite(connectionRttMs) && connectionRttMs >= slowThresholdMs)
        ) {
            const rounded = hasRtt
                ? Math.round(lastRttMs)
                : (Number.isFinite(connectionRttMs) ? Math.round(connectionRttMs) : null);
            return {
                status: 'bad',
                reason: 'SLOW_NETWORK',
                label: 'SLOW',
                rttText: rounded != null ? `${rounded}ms` : 'Slow',
                detail: 'નેટવર્ક સ્પીડ સ્લો છે (Slow Connection)',
                rttMs: rounded
            };
        }

        const rounded = hasRtt ? Math.round(lastRttMs) : null;
        return {
            status: 'good',
            reason: 'ONLINE',
            label: 'LIVE',
            rttText: rounded != null ? `${rounded}ms` : 'OK',
            detail: rounded != null
                ? `કનેક્ટિવિટી પ્રોપર ચાલુ છે (${rounded}ms)`
                : 'કનેક્ટિવિટી પ્રોપર ચાલુ છે (Healthy)',
            rttMs: rounded
        };
    }

    const exported = {
        DEFAULT_SLOW_THRESHOLD_MS,
        evaluateConnectivityHealth
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = exported;
    }

    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return;
    }

    const state = {
        online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
        lastProbeOk: true,
        lastRttMs: null,
        consecutiveFailures: 0,
        lastEvaluation: evaluateConnectivityHealth({
            online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
            lastProbeOk: true
        }),
        probeInFlight: false,
        timerId: null
    };

    function getNetworkInfoSnapshot() {
        try {
            const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
            if (!conn) return { effectiveType: '', connectionRttMs: NaN };
            return {
                effectiveType: String(conn.effectiveType || ''),
                connectionRttMs: Number(conn.rtt)
            };
        } catch (_) {
            return { effectiveType: '', connectionRttMs: NaN };
        }
    }

    function ensureBeaconElement() {
        let el = document.getElementById('rf-net-health-beacon');
        if (!el) {
            el = document.createElement('button');
            el.type = 'button';
            el.id = 'rf-net-health-beacon';
            el.className = 'rf-net-health-beacon is-good';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            el.setAttribute('data-health', 'good');
            el.setAttribute('data-reason', 'ONLINE');
            el.innerHTML = `
                <span class="rf-nh-led" aria-hidden="true"></span>
                <span class="rf-nh-text">LIVE</span>
                <span class="rf-nh-rtt">OK</span>
            `;
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                checkNow();
            });
        }
        const fsEl = document.fullscreenElement;
        const host = (fsEl && fsEl !== document.documentElement && fsEl !== document.body) ? fsEl : document.body;
        if (host && el.parentElement !== host) {
            host.appendChild(el);
        }
        return el;
    }

    function renderBeacon() {
        const netInfo = getNetworkInfoSnapshot();
        const evalRes = evaluateConnectivityHealth({
            online: state.online,
            lastProbeOk: state.lastProbeOk,
            lastRttMs: state.lastRttMs,
            consecutiveFailures: state.consecutiveFailures,
            effectiveType: netInfo.effectiveType,
            connectionRttMs: netInfo.connectionRttMs
        });
        state.lastEvaluation = evalRes;

        const el = ensureBeaconElement();
        if (!el) return evalRes;

        const isGood = evalRes.status === 'good';
        el.classList.toggle('is-good', isGood);
        el.classList.toggle('is-bad', !isGood);
        el.setAttribute('data-health', evalRes.status);
        el.setAttribute('data-reason', evalRes.reason);
        el.title = `${evalRes.detail} — Click to re-check`;
        el.setAttribute('aria-label', `Connectivity ${evalRes.label}: ${evalRes.detail}`);

        const textEl = el.querySelector('.rf-nh-text');
        const rttEl = el.querySelector('.rf-nh-rtt');
        if (textEl) textEl.textContent = evalRes.label;
        if (rttEl) rttEl.textContent = evalRes.rttText;

        return evalRes;
    }

    async function checkNow() {
        state.online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
        if (!state.online) {
            state.lastProbeOk = false;
            state.lastRttMs = null;
            return renderBeacon();
        }
        if (state.probeInFlight) return state.lastEvaluation;

        state.probeInFlight = true;
        const start = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS) : null;

        try {
            const res = await fetch(`/api/health?_t=${Date.now()}`, {
                method: 'GET',
                cache: 'no-store',
                signal: controller ? controller.signal : undefined
            });
            const end = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
            const rtt = Math.max(1, end - start);
            if (res && res.ok) {
                state.lastProbeOk = true;
                state.consecutiveFailures = 0;
                state.lastRttMs = rtt;
            } else {
                state.lastProbeOk = false;
                state.consecutiveFailures += 1;
                state.lastRttMs = rtt;
            }
        } catch (_) {
            const end = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
            state.lastProbeOk = false;
            state.consecutiveFailures += 1;
            state.lastRttMs = Math.max(1, end - start);
        } finally {
            if (timeoutId) clearTimeout(timeoutId);
            state.probeInFlight = false;
        }

        return renderBeacon();
    }

    function init() {
        if (!document.body) return;
        ensureBeaconElement();
        renderBeacon();
        checkNow();

        window.addEventListener('offline', () => {
            state.online = false;
            state.lastProbeOk = false;
            state.lastRttMs = null;
            renderBeacon();
        });

        window.addEventListener('online', () => {
            state.online = true;
            state.consecutiveFailures = 0;
            renderBeacon();
            checkNow();
        });

        document.addEventListener('fullscreenchange', () => {
            ensureBeaconElement();
        });

        try {
            const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
            if (conn && typeof conn.addEventListener === 'function') {
                conn.addEventListener('change', () => {
                    renderBeacon();
                    checkNow();
                });
            }
        } catch (_) {}

        if (state.timerId) clearInterval(state.timerId);
        state.timerId = setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            checkNow();
        }, PROBE_INTERVAL_MS);
    }

    root.RfNetHealth = {
        ...exported,
        checkNow,
        getState: () => ({ ...state, evaluation: state.lastEvaluation })
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})(typeof window !== 'undefined' ? window : globalThis);
