import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import {
  validateImagePayload,
  sanitizeFields,
  sanitizeRecordsPayload,
} from '../backend/validation.js';
import {
  EXTRACTION_PROMPT,
  STANDARD_COLUMNS,
  extractFieldsWithGemini,
  normalizeExtractedRecords,
  stripCodeFences,
} from '../backend/gemini.js';
import {
  buildCsvFromRecords,
  buildHeadersAndRows,
  clearLocalStore,
  createServiceAccountJwt,
  deleteLocalRecord,
  formatSheetRange,
  readLocalStore,
  saveCapturedEntries,
} from '../backend/storage.js';
import extractHandler from '../api/extract.js';
import saveHandler from '../api/save.js';
import recordsHandler from '../api/records.js';
import healthHandler from '../api/health.js';

function createMockResponse() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk = '') {
      body += chunk;
    },
    get json() {
      return body ? JSON.parse(body) : null;
    },
    get headers() {
      return headers;
    },
  };
}

function createJsonReq(method, payload, url = '/') {
  const stream = Readable.from([JSON.stringify(payload)]);
  stream.method = method;
  stream.url = url;
  return stream;
}

test('validateImagePayload accepts data URLs and raw base64', () => {
  const sampleBase64 = Buffer.from('fake-jpeg-binary-payload-1234').toString('base64');

  const fromDataUrl = validateImagePayload({
    image: `data:image/png;base64,${sampleBase64}`,
  });
  assert.equal(fromDataUrl.mimeType, 'image/png');
  assert.equal(fromDataUrl.base64Data, sampleBase64);

  const fromRaw = validateImagePayload({
    image: sampleBase64,
    mimeType: 'image/jpg',
  });
  assert.equal(fromRaw.mimeType, 'image/jpeg');
  assert.equal(fromRaw.base64Data, sampleBase64);
});

test('validateImagePayload rejects invalid MIME types and empty payloads', () => {
  const sampleBase64 = Buffer.from('fake-payload-123456').toString('base64');
  assert.throws(() => validateImagePayload({ image: '' }), /Missing "image"/);
  assert.throws(
    () => validateImagePayload({ image: sampleBase64, mimeType: 'application/pdf' }),
    /Unsupported image type/
  );
});

test('sanitizeFields and sanitizeRecordsPayload validate single and batch rows', () => {
  const cleaned = sanitizeFields({
    'student name': ' John Doe ',
    'mobile 1': 9876543210,
    'mobile 2': null,
  });
  assert.deepEqual(cleaned, {
    'student name': 'John Doe',
    'mobile 1': '9876543210',
    'mobile 2': '',
  });

  const batch = sanitizeRecordsPayload({
    records: [
      { 'student name': 'Asha', 'mobile 1': '9876543210' },
      { 'student name': '   ', 'mobile 1': '' },
      { 'student name': 'Ravi', 'current grade': '12th' },
    ],
  });
  assert.equal(batch.length, 2);
  assert.equal(batch[1]['student name'], 'Ravi');

  assert.throws(() => sanitizeFields({ name: '   ' }), /at least one non-empty field/);
  assert.throws(() => sanitizeRecordsPayload({ records: [] }), /at least one non-empty row/);
});

test('Gemini helpers normalize multi-student arrays into the 7 standard columns', () => {
  const fenced = '```json\n[{"student name":"John Doe"}]\n```';
  assert.equal(stripCodeFences(fenced), '[{"student name":"John Doe"}]');

  const records = normalizeExtractedRecords({
    students: [
      {
        name: 'Asha Verma',
        mobile: '9876543210 / 9123456789',
        email: 'asha@example.com',
        school: 'DAV Public School',
        class: '12th',
        course: 'JEE',
      },
      {
        'student name': 'Ravi Kumar',
        'mobile 1': '9988776655',
        'mobile 2': '',
        'email ID': '',
        'school name': 'KV Delhi',
        'current grade': '11th',
        'course looking for': 'NEET',
      },
    ],
  });

  assert.equal(records.length, 2);
  assert.deepEqual(Object.keys(records[0]), STANDARD_COLUMNS);
  assert.deepEqual(records[0], {
    'student name': 'Asha Verma',
    'mobile 1': '9876543210',
    'mobile 2': '9123456789',
    'email ID': 'asha@example.com',
    'school name': 'DAV Public School',
    'current grade': '12th',
    'course looking for': 'JEE',
  });
  assert.equal(records[1]['student name'], 'Ravi Kumar');
  assert.equal(records[1]['course looking for'], 'NEET');
});

test('extractFieldsWithGemini returns multi-row student records and falls back on deprecated model', async () => {
  const calledUrls = [];
  const sampleBase64 = Buffer.from('jpeg-image-bytes-here').toString('base64');

  const result = await extractFieldsWithGemini({
    base64Data: sampleBase64,
    mimeType: 'image/jpeg',
    apiKey: 'test-key',
    model: 'gemini-2.5-flash',
    fetchImpl: async (url, init) => {
      calledUrls.push(url);
      if (url.includes('gemini-2.5-flash')) {
        return {
          ok: false,
          status: 404,
          async json() {
            return {
              error: {
                message: 'This model models/gemini-2.5-flash is no longer available to new users.',
              },
            };
          },
        };
      }

      const body = JSON.parse(init.body);
      assert.equal(body.contents[0].parts[0].text, EXTRACTION_PROMPT);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        { 'student name': 'Asha', 'mobile 1': '9876543210' },
                        { 'student name': 'Ravi', 'mobile 1': '9123456789' },
                      ]),
                    },
                  ],
                },
              },
            ],
          };
        },
      };
    },
  });

  assert.equal(calledUrls.length, 2);
  assert.match(calledUrls[1], /gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(result.model, 'gemini-3.5-flash-lite');
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0]['student name'], 'Asha');
  assert.equal(result.records[1]['student name'], 'Ravi');
});

test('Batch save creates one row per student under the 7 columns and exports CSV', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartcapture-test-'));
  const dataFile = path.join(tempDir, 'records.json');

  try {
    const batch = await saveCapturedEntries(
      [
        {
          'student name': 'Asha',
          'mobile 1': '9876543210',
          'mobile 2': '',
          'email ID': 'asha@mail.com',
          'school name': 'DPS',
          'current grade': '12th',
          'course looking for': 'JEE',
        },
        {
          'student name': 'Ravi',
          'mobile 1': '9123456789',
          'mobile 2': '9000011111',
          'email ID': '',
          'school name': 'KV',
          'current grade': '11th',
          'course looking for': 'NEET',
        },
      ],
      { dataFile, appsScriptUrl: '', spreadsheetId: '', capturedAt: '2026-12-15T06:00:00.000Z' }
    );

    assert.equal(batch.savedCount, 2);
    assert.deepEqual(batch.headers, ['captured_at', ...STANDARD_COLUMNS]);

    const store = await readLocalStore(dataFile);
    assert.equal(store.records.length, 2);

    const csv = buildCsvFromRecords(store.headers, store.records);
    const lines = csv.trim().split(/\r?\n/);
    assert.equal(lines.length, 3); // header + 2 student rows
    assert.match(lines[0], /student name,mobile 1,mobile 2,email ID,school name,current grade,course looking for/);

    const deleted = await deleteLocalRecord(batch.records[0].id, dataFile);
    assert.equal(deleted, true);
    assert.equal((await readLocalStore(dataFile)).records.length, 1);

    await clearLocalStore(dataFile);
    assert.equal((await readLocalStore(dataFile)).records.length, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Storage helpers sign JWT, align multiple rows, and batch-sync to Apps Script', async () => {
  assert.equal(formatSheetRange("Participant's Log", '1:1'), "'Participant''s Log'!1:1");

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const jwt = createServiceAccountJwt({
    clientEmail: 'svc@project.iam.gserviceaccount.com',
    privateKey,
    nowSeconds: 1700000000,
  });
  const [h, p, s] = jwt.split('.');
  const verified = crypto
    .createVerify('RSA-SHA256')
    .update(`${h}.${p}`)
    .verify(publicKey, s, 'base64url');
  assert.equal(verified, true);

  const aligned = buildHeadersAndRows(['captured_at', ...STANDARD_COLUMNS], [
    { captured_at: '2026-12-15T06:00:00.000Z', 'student name': 'Asha', 'mobile 1': '9876543210' },
    { captured_at: '2026-12-15T06:00:00.000Z', 'student name': 'Ravi', 'mobile 1': '9123456789' },
  ]);
  assert.equal(aligned.updated, false);
  assert.equal(aligned.rows.length, 2);
  assert.equal(aligned.rows[0][1], 'Asha');
  assert.equal(aligned.rows[1][1], 'Ravi');

  let postedEntriesCount = 0;
  const appsScriptResult = await saveCapturedEntries(
    [
      { 'student name': 'Asha', 'mobile 1': '9876543210' },
      { 'student name': 'Ravi', 'mobile 1': '9123456789' },
    ],
    {
      skipLocalStore: true,
      appsScriptUrl: 'https://script.google.com/macros/s/test-deploy/exec',
      sheetName: 'Sheet1',
      capturedAt: '2026-12-15T06:00:00.000Z',
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        postedEntriesCount = body.entries.length;
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              success: true,
              sheetName: 'Sheet1',
              updatedRange: 'Sheet1!A2:H3',
              headers: ['captured_at', ...STANDARD_COLUMNS],
            });
          },
        };
      },
    }
  );
  assert.equal(postedEntriesCount, 2);
  assert.equal(appsScriptResult.sheets.synced, true);
  assert.equal(appsScriptResult.sheets.updatedRange, 'Sheet1!A2:H3');
});

test('API handlers enforce HTTP methods and validate bad payloads', async () => {
  const getExtractRes = createMockResponse();
  await extractHandler(createJsonReq('GET', {}), getExtractRes);
  assert.equal(getExtractRes.statusCode, 405);

  const badSaveRes = createMockResponse();
  await saveHandler(createJsonReq('POST', { records: [] }), badSaveRes);
  assert.equal(badSaveRes.statusCode, 400);
  assert.equal(badSaveRes.json.success, false);

  const badRecordsRes = createMockResponse();
  await recordsHandler(createJsonReq('POST', {}), badRecordsRes);
  assert.equal(badRecordsRes.statusCode, 405);

  const healthRes = createMockResponse();
  healthHandler({ method: 'GET' }, healthRes);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.json.ok, true);
});
