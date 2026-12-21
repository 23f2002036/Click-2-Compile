import { saveCapturedEntries } from '../backend/storage.js';
import { readJsonBody, sanitizeRecordsPayload } from '../backend/validation.js';

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
  }

  try {
    const body = await readJsonBody(req);
    const rows = sanitizeRecordsPayload(body);
    const result = await saveCapturedEntries(rows);

    return sendJson(res, 200, {
      success: true,
      savedCount: result.savedCount,
      records: result.records,
      record: result.records[0] || null,
      headers: result.headers,
      entries: result.savedEntries,
      sheets: result.sheets,
    });
  } catch (err) {
    const statusCode =
      err instanceof SyntaxError ? 400 : Number(err?.statusCode) || 500;
    const message =
      err instanceof SyntaxError
        ? 'Invalid JSON request body.'
        : err?.message || 'Failed to save entries.';
    return sendJson(res, statusCode, { success: false, error: message });
  }
}
