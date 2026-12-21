import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHttpError } from './validation.js';
import { STANDARD_COLUMNS } from './gemini.js';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

let cachedToken = null;
let cachedTokenExpiryMs = 0;

function getDefaultDataFile() {
  if (process.env.SMARTCAPTURE_DATA_FILE) {
    return process.env.SMARTCAPTURE_DATA_FILE;
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'smartcapture-records.json');
  }
  return path.resolve(process.cwd(), 'data', 'records.json');
}

/**
 * Format a Google Sheets A1 range safely by single-quoting the sheet tab name.
 * @param {string} sheetName
 * @param {string} range
 * @returns {string}
 */
export function formatSheetRange(sheetName, range) {
  const escaped = String(sheetName || 'Sheet1').replace(/'/g, "''");
  return `'${escaped}'!${range}`;
}

/**
 * Normalize PEM private keys stored in environment variables (handling escaped `\n`).
 * @param {string} rawKey
 * @returns {string}
 */
export function normalizePrivateKey(rawKey) {
  let key = String(rawKey || '').trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

/**
 * Build a signed RS256 JWT assertion for a Google Service Account.
 * @param {{ clientEmail: string, privateKey: string, nowSeconds?: number }} params
 * @returns {string}
 */
export function createServiceAccountJwt({
  clientEmail,
  privateKey,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(
    JSON.stringify({
      iss: clientEmail,
      scope: SHEETS_SCOPE,
      aud: TOKEN_ENDPOINT,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
    })
  ).toString('base64url');

  const signingInput = `${header}.${claims}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(normalizePrivateKey(privateKey), 'base64url');

  return `${signingInput}.${signature}`;
}

async function getAccessToken({ clientEmail, privateKey, fetchImpl = fetch }) {
  const nowMs = Date.now();
  if (cachedToken && nowMs < cachedTokenExpiryMs - 60_000) {
    return cachedToken;
  }

  const assertion = createServiceAccountJwt({ clientEmail, privateKey });
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const msg = data?.error_description || data?.error || `OAuth token request failed (${res.status}).`;
    throw createHttpError(502, `Google authentication failed: ${msg}`);
  }

  cachedToken = data.access_token;
  cachedTokenExpiryMs = nowMs + (Number(data.expires_in) || 3600) * 1000;
  return cachedToken;
}

/**
 * Merge existing headers with keys across a batch of entries (case-insensitive match).
 * Each entry becomes one separate row aligned to the shared headers.
 * @param {string[]} existingHeaders
 * @param {Array<Record<string, string>> | Record<string, string>} entriesOrSingle
 * @returns {{ headers: string[], updated: boolean, rows: string[][], row: string[] }}
 */
export function buildHeadersAndRows(existingHeaders, entriesOrSingle) {
  const entries = Array.isArray(entriesOrSingle) ? entriesOrSingle : [entriesOrSingle];
  const headers = existingHeaders.map((h) => String(h).trim()).filter(Boolean);
  const indexByLower = new Map();

  headers.forEach((header, idx) => {
    const lower = header.toLowerCase();
    if (!indexByLower.has(lower)) {
      indexByLower.set(lower, idx);
    }
  });

  let updated = false;
  for (const entry of entries) {
    for (const key of Object.keys(entry || {})) {
      const cleanKey = key.trim();
      if (!cleanKey) continue;
      const lower = cleanKey.toLowerCase();
      if (!indexByLower.has(lower)) {
        indexByLower.set(lower, headers.length);
        headers.push(cleanKey);
        updated = true;
      }
    }
  }

  const rows = entries.map((entry) => {
    const row = new Array(headers.length).fill('');
    for (const [key, value] of Object.entries(entry || {})) {
      const idx = indexByLower.get(key.trim().toLowerCase());
      if (idx !== undefined) {
        row[idx] = value ?? '';
      }
    }
    return row;
  });

  return { headers, updated, rows, row: rows[0] || [] };
}

// Backwards-compatible alias
export const buildHeaderAndRow = buildHeadersAndRows;

/**
 * Read the local JSON dynamic records store.
 * @param {string} [dataFile]
 */
export async function readLocalStore(dataFile = getDefaultDataFile()) {
  try {
    const content = await fs.readFile(dataFile, 'utf8');
    const parsed = JSON.parse(content);
    return {
      headers: Array.isArray(parsed.headers) ? parsed.headers : [],
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { headers: [], records: [] };
    }
    throw err;
  }
}

async function writeLocalStore(store, dataFile = getDefaultDataFile()) {
  await fs.mkdir(path.dirname(dataFile), { recursive: true });
  await fs.writeFile(dataFile, JSON.stringify(store, null, 2), 'utf8');
}

/**
 * Append one or more rows to the built-in local store.
 * @param {Array<Record<string, string>>} entries
 * @param {{ dataFile?: string, syncedToSheets?: boolean, updatedRange?: string | null }} [options]
 */
export async function saveBatchToLocalStore(entries, options = {}) {
  const dataFile = options.dataFile || getDefaultDataFile();
  const store = await readLocalStore(dataFile);

  const initialHeaders =
    store.headers.length > 0 ? store.headers : ['captured_at', ...STANDARD_COLUMNS];
  const { headers } = buildHeadersAndRows(initialHeaders, entries);

  const createdRecords = entries.map((entry) => ({
    id: crypto.randomUUID(),
    capturedAt: entry.captured_at || new Date().toISOString(),
    fields: entry,
    syncedToSheets: Boolean(options.syncedToSheets),
    updatedRange: options.updatedRange || null,
  }));

  store.headers = headers;
  // Append in chronological scan order (Rows 1..10, then 11..20, etc.)
  store.records = [...store.records, ...createdRecords];
  await writeLocalStore(store, dataFile);

  return { records: createdRecords, headers, totalRecords: store.records.length };
}

/**
 * Remove a single record from the local store by ID.
 * @param {string} recordId
 * @param {string} [dataFile]
 */
export async function deleteLocalRecord(recordId, dataFile = getDefaultDataFile()) {
  const store = await readLocalStore(dataFile);
  const before = store.records.length;
  store.records = store.records.filter((r) => r.id !== recordId);
  if (store.records.length === before) {
    return false;
  }
  await writeLocalStore(store, dataFile);
  return true;
}

/**
 * Clear all records from the local store.
 * @param {string} [dataFile]
 */
export async function clearLocalStore(dataFile = getDefaultDataFile()) {
  await writeLocalStore(
    { headers: ['captured_at', ...STANDARD_COLUMNS], records: [] },
    dataFile
  );
  return true;
}

/**
 * Convert records into an RFC-4180 CSV string with UTF-8 BOM for Google Sheets / Excel.
 * @param {string[]} headers
 * @param {Array<{ fields: Record<string, string>, capturedAt?: string }>} records
 * @returns {string}
 */
export function buildCsvFromRecords(headers, records) {
  let effectiveHeaders =
    headers && headers.length > 0 ? [...headers] : ['captured_at', ...STANDARD_COLUMNS];
  const lowerSet = new Set(effectiveHeaders.map((h) => h.toLowerCase()));

  for (const rec of records) {
    for (const key of Object.keys(rec.fields || {})) {
      if (!lowerSet.has(key.toLowerCase())) {
        lowerSet.add(key.toLowerCase());
        effectiveHeaders.push(key);
      }
    }
  }

  const escapeCsvCell = (value) => {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [effectiveHeaders.map(escapeCsvCell).join(',')];

  for (const rec of records) {
    const fieldMap = new Map(
      Object.entries(rec.fields || {}).map(([k, v]) => [k.toLowerCase(), v])
    );
    if (!fieldMap.has('captured_at') && rec.capturedAt) {
      fieldMap.set('captured_at', rec.capturedAt);
    }
    const row = effectiveHeaders.map((h) => escapeCsvCell(fieldMap.get(h.toLowerCase()) ?? ''));
    lines.push(row.join(','));
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

async function appendViaAppsScript(entries, { appsScriptUrl, sheetName, fetchImpl }) {
  const response = await fetchImpl(appsScriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'follow',
    body: JSON.stringify({
      sheetName,
      entries,
      entry: entries[0],
    }),
  });

  const rawText = await response.text();
  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    if (rawText.trim().startsWith('<')) {
      throw createHttpError(
        502,
        'Google Apps Script returned HTML instead of JSON. Ensure the Web App is deployed with "Who has access: Anyone".'
      );
    }
    throw createHttpError(502, `Unexpected response from Google Apps Script (HTTP ${response.status}).`);
  }

  if (!response.ok || !data?.success) {
    throw createHttpError(502, data?.error || `Google Apps Script failed (HTTP ${response.status}).`);
  }

  return {
    mode: 'apps-script',
    spreadsheetId: null,
    sheetName: data.sheetName || sheetName,
    updatedRange: data.updatedRange || null,
    headers: Array.isArray(data.headers) ? data.headers : Object.keys(entries[0] || {}),
  };
}

async function appendViaServiceAccount(
  entries,
  { spreadsheetId, sheetName, clientEmail, privateKey, fetchImpl }
) {
  const accessToken = await getAccessToken({ clientEmail, privateKey, fetchImpl });
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  const headerRange = encodeURIComponent(formatSheetRange(sheetName, '1:1'));
  const headerRes = await fetchImpl(`${baseUrl}/values/${headerRange}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const headerData = await headerRes.json().catch(() => ({}));
  if (!headerRes.ok) {
    const msg = headerData?.error?.message || `Failed to read Google Sheet headers (${headerRes.status}).`;
    throw createHttpError(502, msg);
  }

  const existingHeaders = Array.isArray(headerData.values?.[0]) ? headerData.values[0] : [];
  const { headers, updated, rows } = buildHeadersAndRows(existingHeaders, entries);

  if (updated) {
    const writeHeaderRange = encodeURIComponent(formatSheetRange(sheetName, 'A1'));
    const putHeaderRes = await fetchImpl(
      `${baseUrl}/values/${writeHeaderRange}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          range: formatSheetRange(sheetName, 'A1'),
          majorDimension: 'ROWS',
          values: [headers],
        }),
      }
    );

    const putHeaderData = await putHeaderRes.json().catch(() => ({}));
    if (!putHeaderRes.ok) {
      const msg =
        putHeaderData?.error?.message ||
        `Failed to update Google Sheet headers (${putHeaderRes.status}).`;
      throw createHttpError(502, msg);
    }
  }

  const appendRange = encodeURIComponent(formatSheetRange(sheetName, 'A1'));
  const appendRes = await fetchImpl(
    `${baseUrl}/values/${appendRange}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        range: formatSheetRange(sheetName, 'A1'),
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  const appendData = await appendRes.json().catch(() => ({}));
  if (!appendRes.ok) {
    const msg = appendData?.error?.message || `Failed to append rows to Google Sheet (${appendRes.status}).`;
    throw createHttpError(502, msg);
  }

  return {
    mode: 'service-account',
    spreadsheetId,
    sheetName,
    updatedRange: appendData?.updates?.updatedRange || null,
    headers,
  };
}

/**
 * Determine which Google Sheets sync backend is configured (if any).
 */
export function getSheetsConfigStatus() {
  if (process.env.GOOGLE_APPS_SCRIPT_URL) {
    return { enabled: true, mode: 'apps-script' };
  }
  if (
    process.env.GOOGLE_SHEET_ID &&
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    process.env.GOOGLE_PRIVATE_KEY
  ) {
    return { enabled: true, mode: 'service-account' };
  }
  return { enabled: false, mode: 'local-only' };
}

/**
 * Save one or many student rows as individual rows in the compiled list (and sync to Google Sheets if configured).
 * @param {Array<Record<string, string>> | Record<string, string>} recordsOrSingle
 */
export async function saveCapturedEntries(recordsOrSingle, options = {}) {
  const rawList = Array.isArray(recordsOrSingle) ? recordsOrSingle : [recordsOrSingle];
  const timestamp = options.capturedAt || new Date().toISOString();

  const entries = rawList.map((fields) => ({
    ...(Object.prototype.hasOwnProperty.call(fields, 'captured_at')
      ? {}
      : { captured_at: timestamp }),
    ...fields,
  }));

  const appsScriptUrl = options.appsScriptUrl ?? process.env.GOOGLE_APPS_SCRIPT_URL;
  const spreadsheetId = options.spreadsheetId ?? process.env.GOOGLE_SHEET_ID;
  const sheetName = options.sheetName ?? process.env.GOOGLE_SHEET_NAME ?? 'Sheet1';
  const clientEmail = options.clientEmail ?? process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = options.privateKey ?? process.env.GOOGLE_PRIVATE_KEY;
  const fetchImpl = options.fetchImpl ?? fetch;

  let sheetsResult = null;
  let sheetsError = null;
  const sheetsConfigured =
    Boolean(appsScriptUrl) || Boolean(spreadsheetId && clientEmail && privateKey);

  if (sheetsConfigured) {
    try {
      if (appsScriptUrl && !options.spreadsheetId) {
        sheetsResult = await appendViaAppsScript(entries, {
          appsScriptUrl,
          sheetName,
          fetchImpl,
        });
      } else {
        sheetsResult = await appendViaServiceAccount(entries, {
          spreadsheetId,
          sheetName,
          clientEmail,
          privateKey,
          fetchImpl,
        });
      }
    } catch (err) {
      sheetsError = err?.message || 'Google Sheets sync failed.';
    }
  }

  let localResult = null;
  if (options.skipLocalStore !== true) {
    localResult = await saveBatchToLocalStore(entries, {
      dataFile: options.dataFile,
      syncedToSheets: Boolean(sheetsResult),
      updatedRange: sheetsResult?.updatedRange || null,
    });
  }

  return {
    savedCount: entries.length,
    savedEntries: entries,
    records: localResult?.records || [],
    headers: sheetsResult?.headers || localResult?.headers || ['captured_at', ...STANDARD_COLUMNS],
    sheets: {
      configured: sheetsConfigured,
      synced: Boolean(sheetsResult),
      mode: sheetsResult?.mode || (sheetsConfigured ? 'error' : 'local-only'),
      sheetName: sheetsResult?.sheetName || sheetName,
      updatedRange: sheetsResult?.updatedRange || null,
      error: sheetsError,
    },
  };
}

// Backwards-compatible alias
export const saveCapturedEntry = saveCapturedEntries;
