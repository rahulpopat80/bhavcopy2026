// =========================================================================
// Rahul Finance — Sidebar Unseen / New Entry Count Badges
// Displays crisp inline "(3)" counts beside sidebar navigation tab labels
// whenever a tab has new/unseen entries, clearing dynamically when opened.
// =========================================================================
(function () {
    'use strict';

    const SEEN_STORE_KEY = 'rf_sidebar_seen_ids_v1';
    const TAB_BADGE_IDS = [
        'tab-master-hub',
        'tab-notification-msg',
        'tab-other-equities',
        'tab-ai-digital-list'
    ];

    let seenMap = {
        master: new Set(),
        aiDigital: new Set()
    };

    function loadSeen() {
        try {
            const raw = localStorage.getItem(SEEN_STORE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (Array.isArray(parsed.master)) seenMap.master = new Set(parsed.master.map(String));
                if (Array.isArray(parsed.aiDigital)) seenMap.aiDigital = new Set(parsed.aiDigital.map(String));
            }
        } catch (_) {}
    }

    function saveSeen() {
        try {
            localStorage.setItem(SEEN_STORE_KEY, JSON.stringify({
                master: Array.from(seenMap.master).slice(-2000),
                aiDigital: Array.from(seenMap.aiDigital).slice(-2000)
            }));
        } catch (_) {}
    }

    function ensureBadgeSpan(tabId) {
        const btn = document.getElementById(tabId);
        if (!btn) return null;
        let badge = btn.querySelector('.nav-unseen-count');
        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'nav-unseen-count hidden';
            badge.dataset.navBadge = tabId;
            badge.setAttribute('aria-live', 'polite');
            btn.appendChild(badge);
        }
        return badge;
    }

    function setBadgeCount(tabId, count, opts = {}) {
        const badge = ensureBadgeSpan(tabId);
        if (!badge) return;
        const n = Math.max(0, Math.floor(Number(count) || 0));
        if (n > 0) {
            const txt = `(${n})`;
            if (badge.textContent !== txt) badge.textContent = txt;
            badge.classList.remove('hidden', 'is-zero');
        } else if (opts.showZero) {
            if (badge.textContent !== '(0)') badge.textContent = '(0)';
            badge.classList.remove('hidden');
            badge.classList.add('is-zero');
        } else {
            if (badge.textContent !== '') badge.textContent = '';
            badge.classList.add('hidden');
            badge.classList.remove('is-zero');
        }
    }

    function getMasterSignalIds() {
        try {
            const raw = localStorage.getItem('rf_master_hub_state_v1');
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            const sigs = Array.isArray(parsed?.signals) ? parsed.signals : [];
            return sigs.map(s => String(s?.id || '')).filter(Boolean);
        } catch (_) {
            return [];
        }
    }

    function getAiDigitalIds() {
        try {
            const raw = localStorage.getItem('rf_ai_digital_master_ledger_v2');
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rows) ? parsed.rows : []);
            return arr.map(r => String(r?.id || '')).filter(Boolean);
        } catch (_) {
            return [];
        }
    }

    function getNotifHubUnseenCount() {
        try {
            const hub = window.RfNotifHub;
            if (!hub || typeof hub.isRecordUnseen !== 'function') return 0;
            const entries = typeof hub.getEntries === 'function' ? hub.getEntries() : [];
            let cnt = 0;
            for (const r of entries) {
                if (r && hub.isRecordUnseen(r)) cnt += 1;
            }
            return cnt;
        } catch (_) {
            return 0;
        }
    }

    function getOtherEquitiesUnseenCount() {
        try {
            const oe = window.RfOtherEquities;
            if (oe && typeof oe.getUnseenCount === 'function') return oe.getUnseenCount();
            const raw = localStorage.getItem('rf_other_equities_state_v1');
            if (!raw) return 0;
            const parsed = JSON.parse(raw);
            const sigs = Array.isArray(parsed?.signals) ? parsed.signals : [];
            const seen = new Set(Array.isArray(parsed?.seenIds) ? parsed.seenIds.map(String) : []);
            return sigs.filter(s => s?.id && !seen.has(String(s.id))).length;
        } catch (_) {
            return 0;
        }
    }

    function isTabActive(tabId) {
        return Boolean(document.getElementById(tabId)?.classList.contains('active'));
    }

    function refreshBadges() {
        // Master Command Hub
        const masterIds = getMasterSignalIds();
        if (isTabActive('tab-master-hub')) {
            let changed = false;
            for (const id of masterIds) {
                if (!seenMap.master.has(id)) {
                    seenMap.master.add(id);
                    changed = true;
                }
            }
            if (changed) saveSeen();
            setBadgeCount('tab-master-hub', 0);
        } else {
            const unseenMaster = masterIds.filter(id => !seenMap.master.has(id)).length;
            setBadgeCount('tab-master-hub', unseenMaster);
        }

        // NOTIFICATION MSG — clears to (0) when tab is opened, increments only on new arrivals
        let notifUnseen = getNotifHubUnseenCount();
        if (isTabActive('tab-notification-msg') && notifUnseen > 0) {
            const hub = window.RfNotifHub;
            if (hub && typeof hub.markAllEntriesSeen === 'function') {
                hub.markAllEntriesSeen();
                notifUnseen = 0;
            }
        }
        setBadgeCount('tab-notification-msg', notifUnseen, { showZero: true });
        const quickNotifBadge = document.getElementById('mh-notif-quick-badge');
        if (quickNotifBadge) {
            const qn = Math.max(0, Math.floor(Number(notifUnseen) || 0));
            quickNotifBadge.textContent = String(qn);
            if (qn > 0) {
                quickNotifBadge.classList.remove('hidden', 'is-zero');
            } else {
                quickNotifBadge.classList.add('hidden');
            }
        }

        // Other Equities
        if (isTabActive('tab-other-equities')) {
            setBadgeCount('tab-other-equities', 0);
        } else {
            setBadgeCount('tab-other-equities', getOtherEquitiesUnseenCount());
        }

        // AI DIGITAL LIST
        const aidIds = getAiDigitalIds();
        if (isTabActive('tab-ai-digital-list')) {
            let changed = false;
            for (const id of aidIds) {
                if (!seenMap.aiDigital.has(id)) {
                    seenMap.aiDigital.add(id);
                    changed = true;
                }
            }
            if (changed) saveSeen();
            setBadgeCount('tab-ai-digital-list', 0);
        } else {
            const unseenAid = aidIds.filter(id => !seenMap.aiDigital.has(id)).length;
            setBadgeCount('tab-ai-digital-list', unseenAid);
        }
    }

    function init() {
        loadSeen();
        TAB_BADGE_IDS.forEach(ensureBadgeSpan);
        refreshBadges();
        window.addEventListener('rf:badges-refresh', refreshBadges);
        window.addEventListener('rf:master-signal', () => setTimeout(refreshBadges, 80));
        window.addEventListener('rf:other-equity-signal', () => setTimeout(refreshBadges, 80));
        window.addEventListener('storage', refreshBadges);
        document.addEventListener('click', ev => {
            const nav = ev.target.closest?.('.nav-btn');
            if (nav) setTimeout(refreshBadges, 120);
        });
        setInterval(refreshBadges, 1500);
    }

    window.RfSidebarBadges = {
        refresh: refreshBadges,
        setBadgeCount
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else setTimeout(init, 100);
})();
