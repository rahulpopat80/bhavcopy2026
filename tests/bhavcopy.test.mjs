import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import test from 'node:test';
import {
  validateIsoDate,
  sanitizeCsvFilename,
  extractFirstCsvFromZip,
  validateBhavcopyCsv,
  shouldTriggerDailyAutoBhavcopy,
  getMissingBhavcopyDates
} from '../api/bhavcopy.js';

function makeMinimalZip(entryName, content) {
  const nameBuf = Buffer.from(entryName, 'utf8');
  const rawBuf = Buffer.from(content, 'utf8');
  const compBuf = zlib.deflateRawSync(rawBuf);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(rawBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const cdOffset = localHeader.length + nameBuf.length + compBuf.length;
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(0, 8);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(rawBuf.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30);
  cdHeader.writeUInt16LE(0, 32);
  cdHeader.writeUInt32LE(0, 42);

  const cdSize = cdHeader.length + nameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, compBuf, cdHeader, nameBuf, eocd]);
}

test('validateIsoDate accepts valid past/today dates and rejects bad or future dates', () => {
  const nowMs = Date.UTC(2026, 11, 31, 13, 0, 0); // 2026-12-31 18:30 IST
  assert.deepEqual(validateIsoDate('', nowMs), { ok: true, isoDate: '2026-12-31' });
  assert.deepEqual(validateIsoDate('2026-12-31', nowMs), { ok: true, isoDate: '2026-12-31' });
  assert.equal(validateIsoDate('2027-01-01', nowMs).ok, false);
  assert.equal(validateIsoDate('2026-02-30', nowMs).ok, false);
  assert.equal(validateIsoDate('31-12-2026', nowMs).ok, false);
  assert.equal(validateIsoDate('http://evil.example/x.csv', nowMs).ok, false);
});

test('sanitizeCsvFilename strips paths and unsafe characters', () => {
  assert.equal(sanitizeCsvFilename('../../20261231_NSE.csv'), '20261231_NSE.csv');
  assert.equal(sanitizeCsvFilename('evil"name.csv'), 'evil_name.csv');
  assert.equal(sanitizeCsvFilename('notacsv.txt'), 'bhavcopy_NSE.csv');
});

test('extractFirstCsvFromZip extracts CSV and validateBhavcopyCsv parses Samco format', () => {
  const csv = [
    'SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN',
    'RELIANCE,EQ,1250,1265,1245,1260,1259,1248,100000,126000000,31-Dec-2026,1200,INE002A01018',
    'TCS,EQ,4000,4050,3980,4020,4018,3995,50000,201000000,31-Dec-2026,900,INE467B01029',
    'INFY,EQ,1800,1820,1790,1815,1814,1798,80000,145200000,31-Dec-2026,800,INE009A01021',
    'HDFCBANK,EQ,1700,1715,1690,1710,1709,1695,90000,153900000,31-Dec-2026,750,INE040A01034'
  ].join('\n');
  const zip = makeMinimalZip('20261231_NSE.csv', csv);
  const extracted = extractFirstCsvFromZip(zip);
  assert.equal(extracted.filename, '20261231_NSE.csv');

  const check = validateBhavcopyCsv(extracted.csvText, '2026-12-31');
  assert.equal(check.ok, true);
  assert.equal(check.tradingDate, '31-12-2026');
  assert.equal(check.rowCount, 4);

  assert.throws(() => extractFirstCsvFromZip(Buffer.from('not a zip file')), /empty or truncated/i);
  assert.throws(() => extractFirstCsvFromZip(Buffer.from('this buffer is long enough to not be a zip file')), /not a valid ZIP/i);
  assert.throws(() => extractFirstCsvFromZip(makeMinimalZip('notes.txt', 'hello')), /No CSV/i);
});

test('shouldTriggerDailyAutoBhavcopy fires at/after 6:00 PM IST on weekdays only once per day', () => {
  const thurs559pm = Date.UTC(2026, 11, 31, 12, 29, 0); // 17:59 IST Thu
  const thurs600pm = Date.UTC(2026, 11, 31, 12, 30, 0); // 18:00 IST Thu
  const sunday700pm = Date.UTC(2026, 11, 27, 13, 30, 0); // 19:00 IST Sun

  assert.equal(shouldTriggerDailyAutoBhavcopy({ nowMs: thurs559pm }).shouldRun, false);
  assert.equal(shouldTriggerDailyAutoBhavcopy({ nowMs: sunday700pm }).shouldRun, false);

  const due = shouldTriggerDailyAutoBhavcopy({
    nowMs: thurs600pm,
    existingHeaders: ['SYMBOL', 'SERIES', 'DIFF', 'HIGH', '30-12-2026']
  });
  assert.equal(due.shouldRun, true);
  assert.equal(due.isoDate, '2026-12-31');
  assert.equal(due.ddmmyyyy, '31-12-2026');

  // Already present column next to HIGH -> skip
  assert.equal(shouldTriggerDailyAutoBhavcopy({
    nowMs: thurs600pm,
    existingHeaders: ['SYMBOL', 'SERIES', 'DIFF', 'HIGH', '31-12-2026']
  }).shouldRun, false);

  // Already uploaded today -> skip
  assert.equal(shouldTriggerDailyAutoBhavcopy({
    nowMs: thurs600pm,
    lastUploadedDate: '31-12-2026'
  }).shouldRun, false);

  // Retry cooldown active -> skip
  assert.equal(shouldTriggerDailyAutoBhavcopy({
    nowMs: thurs600pm,
    lastAttemptMs: thurs600pm - 5 * 60 * 1000
  }).shouldRun, false);
});

test('getMissingBhavcopyDates catches up missing trading days chronologically including before 6 PM IST', () => {
  const friMorningIst = Date.UTC(2027, 0, 1, 5, 26, 0); // 2027-01-01 10:56 IST (Fri)
  const friEveningIst = Date.UTC(2027, 0, 1, 12, 35, 0); // 2027-01-01 18:05 IST (Fri)
  const sunMorningIst = Date.UTC(2027, 0, 3, 4, 30, 0); // 2027-01-03 10:00 IST (Sun)

  assert.deepEqual(
    getMissingBhavcopyDates({
      existingHeaders: ['SYMBOL', 'SERIES', 'ISIN', 'HIGH', '29-12-2026', '28-12-2026'],
      nowMs: friMorningIst
    }),
    ['2026-12-30', '2026-12-31']
  );

  assert.deepEqual(
    getMissingBhavcopyDates({
      existingHeaders: ['SYMBOL', 'SERIES', 'ISIN', 'HIGH', '29-12-2026'],
      nowMs: friEveningIst
    }),
    ['2026-12-30', '2026-12-31', '2027-01-01']
  );

  assert.deepEqual(
    getMissingBhavcopyDates({
      existingHeaders: ['SYMBOL', 'SERIES', 'ISIN', 'HIGH', '31-12-2026', '30-12-2026', '29-12-2026'],
      nowMs: friMorningIst
    }),
    []
  );

  assert.deepEqual(
    getMissingBhavcopyDates({
      existingHeaders: ['SYMBOL', 'SERIES', 'ISIN', 'HIGH', '30-12-2026'],
      nowMs: sunMorningIst
    }),
    ['2026-12-31', '2027-01-01']
  );
});

