import zlib from 'zlib';

const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MAX_ZIP_BYTES = 10 * 1024 * 1024;  // 10 MB safety cap on downloaded archive
const MAX_CSV_BYTES = 15 * 1024 * 1024;  // 15 MB safety cap against zip bombs
const CACHE_TTL_MS = 30 * 60 * 1000;     // 30 minutes
const MAX_CACHE_ENTRIES = 6;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const bhavcopyCache = new Map();

export function getIstTodayIso(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(nowMs));
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

export function validateIsoDate(rawDate, nowMs = Date.now()) {
  const clean = String(rawDate || '').trim();
  if (!clean) {
    return { ok: true, isoDate: getIstTodayIso(nowMs) };
  }
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    return { ok: false, error: 'Invalid date format. Use YYYY-MM-DD.' };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year
    || dt.getUTCMonth() !== month - 1
    || dt.getUTCDate() !== day
  ) {
    return { ok: false, error: 'Invalid calendar date.' };
  }
  const todayIso = getIstTodayIso(nowMs);
  if (clean < '2015-01-01') {
    return { ok: false, error: 'Date must be on or after 2015-01-01.' };
  }
  if (clean > todayIso) {
    return { ok: false, error: 'Cannot fetch bhavcopy for a future date.' };
  }
  return { ok: true, isoDate: clean };
}

export function sanitizeCsvFilename(rawName, fallback = 'bhavcopy_NSE.csv') {
  const base = String(rawName || '').split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!cleaned || !cleaned.toLowerCase().endsWith('.csv')) {
    return fallback;
  }
  return cleaned.slice(0, 120);
}

export function extractAllCsvsFromZip(buf, { maxZipBytes = 15 * 1024 * 1024, maxEntryBytes = MAX_CSV_BYTES, maxTotalBytes = 60 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Archive is empty or truncated');
  }
  if (buf.length > maxZipBytes) {
    throw new Error('Archive exceeds maximum allowed size');
  }
  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Response is not a valid ZIP archive');
  }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0 || cdOffset >= buf.length) {
    throw new Error('ZIP archive contains no entries');
  }

  const files = [];
  let totalUncomp = 0;
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name.toLowerCase().endsWith('.csv')) continue;
    if (uncompSize > maxEntryBytes) {
      throw new Error('CSV entry exceeds maximum allowed size');
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Invalid ZIP local file header');
    }
    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compSize > buf.length) {
      throw new Error('Corrupt ZIP entry bounds');
    }
    const compData = buf.subarray(dataStart, dataStart + compSize);
    const csvBuf = method === 0
      ? compData
      : (method === 8
        ? zlib.inflateRawSync(compData, { maxOutputLength: maxEntryBytes })
        : null);
    if (!csvBuf) {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    totalUncomp += csvBuf.length;
    if (csvBuf.length > maxEntryBytes || totalUncomp > maxTotalBytes) {
      throw new Error('Decompressed CSV exceeds maximum allowed size');
    }
    files.push({
      filename: sanitizeCsvFilename(name),
      csvText: csvBuf.toString('utf8').replace(/^\uFEFF/, '')
    });
  }
  if (files.length === 0) {
    throw new Error('No CSV file found inside ZIP archive');
  }
  return files;
}

export function extractFirstCsvFromZip(buf) {
  const files = extractAllCsvsFromZip(buf, { maxZipBytes: MAX_ZIP_BYTES, maxEntryBytes: MAX_CSV_BYTES, maxTotalBytes: MAX_CSV_BYTES });
  return files[0];
}

function normalizeDateToDdMmYyyy(rawVal) {
  const clean = String(rawVal || '').trim().split(/[T\s]/)[0];
  if (!clean) return '';
  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return `${iso[3].padStart(2, '0')}-${iso[2].padStart(2, '0')}-${iso[1]}`;
  }
  const dmy = clean.match(/^(\d{1,2})-([A-Za-z0-9]{1,3})-(\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mToken = dmy[2].toUpperCase();
    const mIdx = MONTHS_SHORT.indexOf(mToken);
    const mm = mIdx !== -1 ? String(mIdx + 1).padStart(2, '0') : mToken.padStart(2, '0');
    if (/^\d{2}$/.test(mm)) {
      return `${dd}-${mm}-${yr}`;
    }
  }
  const slash = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const yr = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}-${yr}`;
  }
  return '';
}

export function validateBhavcopyCsv(csvText, fallbackIsoDate = '') {
  const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 5) {
    return { ok: false, error: 'Bhavcopy CSV contains too few rows.' };
  }
  const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim().toUpperCase());
  const hasSymbol = headers.some(h => ['SYMBOL', 'TCKRSYMB', 'SC_NAME', 'SC_CODE'].includes(h));
  const hasClose = headers.some(h => ['CLOSE', 'CLSGPRIC', 'CLOSE_PRICE', 'LAST'].includes(h));
  if (!hasSymbol || !hasClose) {
    return { ok: false, error: 'Downloaded CSV is missing required SYMBOL/CLOSE columns.' };
  }
  const dateIdx = headers.findIndex(h => ['TIMESTAMP', 'TRADDT', 'BIZDT', 'DATE', 'TRADING_DATE'].includes(h));
  let tradingDate = '';
  if (dateIdx !== -1 && lines[1]) {
    const rowCols = lines[1].split(',').map(c => c.replace(/^"|"$/g, '').trim());
    tradingDate = normalizeDateToDdMmYyyy(rowCols[dateIdx]);
  }
  if (!tradingDate && fallbackIsoDate) {
    tradingDate = normalizeDateToDdMmYyyy(fallbackIsoDate);
  }
  return {
    ok: true,
    rowCount: lines.length - 1,
    tradingDate,
    headers
  };
}

async function readBoundedBuffer(response, maxBytes) {
  const cl = Number(response.headers.get('content-length') || 0);
  if (cl > maxBytes) {
    throw new Error('Upstream response exceeds size cap');
  }
  const ab = await response.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length > maxBytes) {
    throw new Error('Upstream response exceeds size cap');
  }
  return buf;
}

async function fetchFromNseUdiff(isoDate) {
  const [yyyy, mm, dd] = isoDate.split('-');
  const url = `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${yyyy}${mm}${dd}_F_0000.csv.zip`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'application/zip,application/octet-stream,*/*',
      'Referer': 'https://www.nseindia.com/all-reports'
    },
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) throw new Error(`NSE UDiFF HTTP ${res.status}`);
  const buf = await readBoundedBuffer(res, MAX_ZIP_BYTES);
  const { filename, csvText } = extractFirstCsvFromZip(buf);
  return { source: 'NSE', filename, csvText };
}

async function fetchFromSamco(isoDate) {
  const body = new URLSearchParams();
  body.append('start_date', isoDate);
  body.append('end_date', isoDate);
  body.append('bhavcopy_data[]', 'NSE');
  body.append('show_or_down', '2');

  const res = await fetch('https://www.samco.in/bse_nse_mcx/getBhavcopy', {
    method: 'POST',
    headers: {
      'User-Agent': BROWSER_UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': 'application/zip,application/octet-stream,*/*',
      'Origin': 'https://www.samco.in',
      'Referer': 'https://www.samco.in/bhavcopy-nse-bse-mcx'
    },
    body: body.toString(),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Samco HTTP ${res.status}`);
  const buf = await readBoundedBuffer(res, MAX_ZIP_BYTES);
  const { filename, csvText } = extractFirstCsvFromZip(buf);
  return { source: 'SAMCO', filename, csvText };
}

async function fetchFromNseLegacy(isoDate) {
  const [yyyy, mm, dd] = isoDate.split('-');
  const mon = MONTHS_SHORT[Number(mm) - 1] || 'JAN';
  const url = `https://nsearchives.nseindia.com/content/historical/EQUITIES/${yyyy}/${mon}/cm${dd}${mon}${yyyy}bhav.csv.zip`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'application/zip,application/octet-stream,*/*',
      'Referer': 'https://www.nseindia.com/all-reports'
    },
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) throw new Error(`NSE Legacy HTTP ${res.status}`);
  const buf = await readBoundedBuffer(res, MAX_ZIP_BYTES);
  const { filename, csvText } = extractFirstCsvFromZip(buf);
  return { source: 'NSE', filename, csvText };
}

function getCached(isoDate) {
  const hit = bhavcopyCache.get(isoDate);
  if (!hit) return null;
  if ((Date.now() - hit.cachedAt) > CACHE_TTL_MS) {
    bhavcopyCache.delete(isoDate);
    return null;
  }
  return hit.payload;
}

function setCached(isoDate, payload) {
  if (bhavcopyCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = bhavcopyCache.keys().next().value;
    if (oldestKey) bhavcopyCache.delete(oldestKey);
  }
  bhavcopyCache.set(isoDate, { cachedAt: Date.now(), payload });
}

export function shouldTriggerDailyAutoBhavcopy({ nowMs = Date.now(), existingHeaders = [], lastAttemptMs = 0, lastUploadedDate = '', retryCooldownMs = 15 * 60 * 1000 } = {}) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(nowMs));
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  if (map.weekday === 'Sat' || map.weekday === 'Sun') return { shouldRun: false, reason: 'weekend' };

  const hour = Number(map.hour) % 24;
  if (hour < 18) return { shouldRun: false, reason: 'before-6pm' };

  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const ddmmyyyy = `${map.day}-${map.month}-${map.year}`;
  if (lastUploadedDate === ddmmyyyy) return { shouldRun: false, reason: 'already-uploaded-today', isoDate, ddmmyyyy };

  const headerMatch = Array.isArray(existingHeaders)
    && existingHeaders.some(h => String(h || '').trim() === ddmmyyyy);
  if (headerMatch) return { shouldRun: false, reason: 'column-exists', isoDate, ddmmyyyy };

  if (lastAttemptMs > 0 && (nowMs - lastAttemptMs) < retryCooldownMs) {
    return { shouldRun: false, reason: 'cooldown', isoDate, ddmmyyyy };
  }
  return { shouldRun: true, reason: 'due-after-6pm', isoDate, ddmmyyyy };
}

export function getMissingBhavcopyDates({ existingHeaders = [], nowMs = Date.now(), maxLookbackDays = 10 } = {}) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false
  }).formatToParts(new Date(nowMs));
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = Number(map.hour) % 24;

  let latestMs = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day));
  const dayMs = 24 * 60 * 60 * 1000;
  let dow = new Date(latestMs).getUTCDay();
  if (dow === 6) {
    latestMs -= dayMs;
  } else if (dow === 0) {
    latestMs -= 2 * dayMs;
  } else if (hour < 18) {
    latestMs -= dayMs;
    dow = new Date(latestMs).getUTCDay();
    if (dow === 0) latestMs -= 2 * dayMs;
  }

  const existingSet = new Set();
  let maxExistingMs = -Infinity;
  if (Array.isArray(existingHeaders)) {
    for (const h of existingHeaders) {
      const m = String(h || '').trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
      if (!m) continue;
      const dd = Number(m[1]);
      const mm = Number(m[2]);
      const yyyy = Number(m[3]);
      const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
      if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) continue;
      const iso = `${m[3]}-${m[2]}-${m[1]}`;
      existingSet.add(iso);
      const ms = dt.getTime();
      if (ms > maxExistingMs) maxExistingMs = ms;
    }
  }

  const startFloorMs = latestMs - (Math.max(1, maxLookbackDays) * 2 * dayMs);
  const startMs = Number.isFinite(maxExistingMs)
    ? Math.max(maxExistingMs + dayMs, startFloorMs)
    : latestMs;

  if (startMs > latestMs) return [];

  const missing = [];
  for (let ms = startMs; ms <= latestMs; ms += dayMs) {
    const dt = new Date(ms);
    const d = dt.getUTCDay();
    if (d === 0 || d === 6) continue;
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    if (!existingSet.has(iso)) missing.push(iso);
  }
  return missing.slice(-Math.max(1, maxLookbackDays));
}

export default async function bhavcopyHandler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const rawDate = req.query?.date || '';
  const format = String(req.query?.format || 'json').toLowerCase();
  const checked = validateIsoDate(rawDate);
  if (!checked.ok) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ ok: false, error: checked.error });
  }

  const { isoDate } = checked;
  let payload = getCached(isoDate);

  if (!payload) {
    const errors = [];
    const fetchers = [fetchFromNseUdiff, fetchFromSamco, fetchFromNseLegacy];
    for (const fn of fetchers) {
      try {
        const result = await fn(isoDate);
        const validation = validateBhavcopyCsv(result.csvText, isoDate);
        if (!validation.ok) {
          errors.push(`${fn.name}: ${validation.error}`);
          continue;
        }
        payload = {
          ok: true,
          source: result.source,
          filename: sanitizeCsvFilename(result.filename, `${isoDate.replace(/-/g, '')}_NSE.csv`),
          requestedDate: isoDate,
          tradingDate: validation.tradingDate,
          rowCount: validation.rowCount,
          csvText: result.csvText
        };
        setCached(isoDate, payload);
        break;
      } catch (err) {
        errors.push(`${fn.name}: ${err?.message || 'fetch failed'}`);
      }
    }

    if (!payload) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({
        ok: false,
        requestedDate: isoDate,
        error: `Bhavcopy for ${isoDate} is not available yet from NSE or Samco (holiday or not published).`,
        details: errors.slice(0, 3)
      });
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  if (format === 'csv') {
    const safeName = sanitizeCsvFilename(payload.filename);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    return res.status(200).send(payload.csvText);
  }
  return res.status(200).json(payload);
}
