// Pure candlestick sanitization & scale-guard helpers (shared by server & unit tests)

/**
 * Checks whether a live price is scale-consistent with a reference candle close.
 * Prevents currency/unit mismatches (e.g., USD 45.40 vs INR 158,763) from creating giant chart spikes.
 */
export function isPriceScaleConsistent(candidatePrice, referencePrice, minRatio = 0.5, maxRatio = 2.0) {
    const p = Number(candidatePrice);
    const ref = Number(referencePrice);
    if (!Number.isFinite(p) || p <= 0) return false;
    if (!Number.isFinite(ref) || ref <= 0) return true;
    const ratio = p / ref;
    return ratio >= minRatio && ratio <= maxRatio;
}

/**
 * Computes the median of a positive numeric array.
 */
export function computeMedian(values) {
    const nums = (Array.isArray(values) ? values : [])
        .map(Number)
        .filter(n => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
    if (nums.length === 0) return NaN;
    const mid = Math.floor(nums.length / 2);
    return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

/**
 * Removes or clamps extreme single-bar data glitches (e.g., 5x+ corrupted prints or USD/INR unit leaks)
 * while preserving legitimate market moves and volatility.
 */
export function sanitizeCandleSeriesOutliers(candles) {
    if (!Array.isArray(candles) || candles.length === 0) return [];

    // Step 1: Filter out invalid/non-positive candles
    const valid = [];
    for (let i = 0; i < candles.length; i++) {
        const c = candles[i];
        if (!c) continue;
        const t = Math.floor(Number(c.time));
        const o = Number(c.open);
        const h = Number(c.high);
        const l = Number(c.low);
        const cl = Number(c.close);
        const v = Number(c.volume || 0);
        if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(o) || o <= 0 || !Number.isFinite(h) || h <= 0 || !Number.isFinite(l) || l <= 0 || !Number.isFinite(cl) || cl <= 0) {
            continue;
        }
        valid.push({
            ...c,
            time: t,
            open: o,
            high: Math.max(h, o, cl),
            low: Math.min(l, o, cl),
            close: cl,
            volume: Number.isFinite(v) && v >= 0 ? v : 0
        });
    }

    if (valid.length < 4) return valid;

    // Step 2: Check each bar against local window median to detect unit/glitch spikes
    const cleaned = [];
    const n = valid.length;
    for (let i = 0; i < n; i++) {
        const cur = valid[i];
        const winStart = Math.max(0, i - 5);
        const winEnd = Math.min(n - 1, i + 5);
        const neighborCloses = [];
        for (let j = winStart; j <= winEnd; j++) {
            if (j === i) continue;
            neighborCloses.push(valid[j].close);
        }
        const localMed = computeMedian(neighborCloses);
        if (!Number.isFinite(localMed) || localMed <= 0) {
            cleaned.push(cur);
            continue;
        }

        // If the entire candle's open & close are wildly off-scale (>3x or <0.33x local median), drop corrupt bar
        const openOk = isPriceScaleConsistent(cur.open, localMed, 0.35, 3.0);
        const closeOk = isPriceScaleConsistent(cur.close, localMed, 0.35, 3.0);
        if (!openOk && !closeOk) {
            continue;
        }

        // If open is valid but close spiked wildly (e.g. O:45.40 -> C:158763), clamp close/high/low back to sane range
        let o = openOk ? cur.open : cur.close;
        let cl = closeOk ? cur.close : cur.open;
        let h = cur.high;
        let l = cur.low;

        const bodyRef = (o + cl) / 2;
        if (!isPriceScaleConsistent(h, bodyRef, 0.5, 2.2)) {
            h = Math.max(o, cl);
        }
        if (!isPriceScaleConsistent(l, bodyRef, 0.45, 2.0)) {
            l = Math.min(o, cl);
        }

        cleaned.push({
            ...cur,
            open: o,
            high: Math.max(h, o, cl),
            low: Math.min(l, o, cl),
            close: cl
        });
    }

    return cleaned;
}

/**
 * Resolves INR metal (GOLD_INR / SILVER_INR) scaling factor, livePrice, and prevClose
 * with multi-tier fallbacks so USD COMEX candles are NEVER returned unscaled for INR symbols.
 */
export function resolveInrMetalScaling({
    symbol,
    comexRef,
    mcxRes,
    snapItem,
    liveFxPrice,
    snapUsdInrPrice,
    yahooFxPrice,
    metaPrevClose
}) {
    const isGold = symbol === 'GOLD_INR';
    const gramsMultiplier = isGold ? (10 / 31.1034768) : (1000 / 31.1034768);
    const refUsd = Number(comexRef);

    // 1. Best live INR price (MCX direct -> live-market snapshot which includes MCX/IBJA/FX parity)
    const mcxPrice = Number(mcxRes?.price);
    const snapPrice = Number(snapItem?.price);
    const bestInrPrice = (Number.isFinite(mcxPrice) && mcxPrice > 0)
        ? mcxPrice
        : ((Number.isFinite(snapPrice) && snapPrice > 0) ? snapPrice : null);

    // 2. Best USD/INR FX rate
    const fxCandidates = [liveFxPrice, snapUsdInrPrice, yahooFxPrice];
    let fxRate = null;
    for (const c of fxCandidates) {
        const n = Number(c);
        if (Number.isFinite(n) && n > 50 && n < 200) {
            fxRate = n;
            break;
        }
    }

    let scaleFactor = null;
    let resolvedLivePrice = null;

    if (bestInrPrice && Number.isFinite(refUsd) && refUsd > 0) {
        scaleFactor = bestInrPrice / refUsd;
        resolvedLivePrice = bestInrPrice;
    } else if (fxRate) {
        scaleFactor = fxRate * gramsMultiplier;
        resolvedLivePrice = (Number.isFinite(refUsd) && refUsd > 0) ? refUsd * scaleFactor : null;
    } else {
        // Absolute last-resort safe parity fallback so USD prices never leak into an INR chart
        const safeFallbackFx = 85.0;
        scaleFactor = safeFallbackFx * gramsMultiplier;
        resolvedLivePrice = (Number.isFinite(refUsd) && refUsd > 0) ? refUsd * scaleFactor : null;
    }

    // 3. Resolve INR prevClose (NEVER return unscaled USD prevClose!)
    const mcxPrev = Number(mcxRes?.prevClose);
    const snapPrev = Number(snapItem?.prevClose);
    const metaPrevNum = Number(metaPrevClose);
    let resolvedPrevClose = null;
    if (Number.isFinite(mcxPrev) && mcxPrev > 0 && isPriceScaleConsistent(mcxPrev, resolvedLivePrice, 0.5, 2.0)) {
        resolvedPrevClose = mcxPrev;
    } else if (Number.isFinite(snapPrev) && snapPrev > 0 && isPriceScaleConsistent(snapPrev, resolvedLivePrice, 0.5, 2.0)) {
        resolvedPrevClose = snapPrev;
    } else if (Number.isFinite(metaPrevNum) && metaPrevNum > 0 && scaleFactor) {
        resolvedPrevClose = metaPrevNum * scaleFactor;
    } else {
        resolvedPrevClose = resolvedLivePrice;
    }

    return {
        scaleFactor,
        livePrice: resolvedLivePrice,
        prevClose: resolvedPrevClose
    };
}
