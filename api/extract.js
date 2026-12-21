import { extractFieldsWithGemini } from '../backend/gemini.js';
import { readJsonBody, validateImagePayload } from '../backend/validation.js';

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
    const { base64Data, mimeType } = validateImagePayload(body);
    const result = await extractFieldsWithGemini({ base64Data, mimeType });

    return sendJson(res, 200, {
      success: true,
      model: result.model,
      columns: result.columns,
      records: result.records,
      fields: result.records[0] || {},
    });
  } catch (err) {
    const statusCode =
      err instanceof SyntaxError ? 400 : Number(err?.statusCode) || 500;
    const message =
      err instanceof SyntaxError
        ? 'Invalid JSON request body.'
        : err?.message || 'Failed to extract fields from image.';
    return sendJson(res, statusCode, { success: false, error: message });
  }
}
