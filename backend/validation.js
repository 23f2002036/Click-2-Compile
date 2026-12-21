/**
 * Shared validation and payload parsing helpers for SmartCapture API handlers.
 */

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

// Stay comfortably under Vercel's 4.5 MB serverless request body limit
export const MAX_IMAGE_BASE64_BYTES = 4 * 1024 * 1024;

/**
 * Parse a JSON request body from Vercel's pre-parsed `req.body` or a raw Node stream.
 * @param {import('node:http').IncomingMessage & { body?: unknown }} req
 * @param {number} [maxBytes=4718592]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(req, maxBytes = 4.5 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const text = req.body.toString('utf8').trim();
      return text ? JSON.parse(text) : {};
    }
    if (typeof req.body === 'object') {
      return req.body;
    }
  }

  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw createHttpError(
        413,
        'Request payload too large. Please use a smaller or compressed image.'
      );
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

/**
 * Extract raw base64 payload and MIME type from either a data URL or separate fields.
 * @param {{ image?: unknown, mimeType?: unknown }} payload
 * @returns {{ base64Data: string, mimeType: string }}
 */
export function validateImagePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw createHttpError(400, 'Request body must be a JSON object.');
  }

  const { image, mimeType: providedMime } = payload;
  if (typeof image !== 'string' || !image.trim()) {
    throw createHttpError(400, 'Missing "image" field.');
  }

  let mimeType = typeof providedMime === 'string' ? providedMime.trim().toLowerCase() : '';
  let base64Data = image.trim();

  const dataUrlMatch = base64Data.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    mimeType = mimeType || dataUrlMatch[1].trim().toLowerCase();
    base64Data = dataUrlMatch[2].trim();
  }

  if (mimeType === 'image/jpg') {
    mimeType = 'image/jpeg';
  }
  if (!mimeType) {
    mimeType = 'image/jpeg';
  }

  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    throw createHttpError(400, `Unsupported image type "${mimeType}". Use JPEG, PNG, or WebP.`);
  }

  base64Data = base64Data.replace(/\s+/g, '');

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64Data) || base64Data.length < 16) {
    throw createHttpError(400, 'Invalid base64 image data.');
  }

  const estimatedBytes = Math.floor((base64Data.length * 3) / 4);
  if (estimatedBytes > MAX_IMAGE_BASE64_BYTES) {
    throw createHttpError(413, 'Image exceeds 4 MB limit after encoding. Please retake or compress.');
  }

  return { base64Data, mimeType };
}

/**
 * Validate and sanitize a single field map.
 * @param {unknown} rawFields
 * @returns {Record<string, string>}
 */
export function sanitizeFields(rawFields) {
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    throw createHttpError(400, 'Each entry must be a key-value object.');
  }

  const cleaned = {};
  for (const [rawKey, rawVal] of Object.entries(rawFields)) {
    const key = String(rawKey).trim();
    if (!key) continue;

    if (rawVal === null || rawVal === undefined) {
      cleaned[key] = '';
    } else if (typeof rawVal === 'object') {
      cleaned[key] = JSON.stringify(rawVal);
    } else {
      cleaned[key] = String(rawVal).trim();
    }
  }

  const hasAnyNonEmptyValue = Object.values(cleaned).some((val) => val.length > 0);
  if (Object.keys(cleaned).length === 0 || !hasAnyNonEmptyValue) {
    throw createHttpError(400, 'Please provide at least one non-empty field before saving.');
  }

  return cleaned;
}

/**
 * Validate and sanitize either `{ records: [...] }` or `{ fields: {...} }` for batch saving.
 * @param {{ records?: unknown, fields?: unknown }} payload
 * @returns {Array<Record<string, string>>}
 */
export function sanitizeRecordsPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw createHttpError(400, 'Request body must be a JSON object.');
  }

  if (Array.isArray(payload.records)) {
    const cleanedRows = [];
    for (const row of payload.records) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const cleaned = {};
      for (const [rawKey, rawVal] of Object.entries(row)) {
        const key = String(rawKey).trim();
        if (!key) continue;
        cleaned[key] =
          rawVal === null || rawVal === undefined
            ? ''
            : typeof rawVal === 'object'
              ? JSON.stringify(rawVal)
              : String(rawVal).trim();
      }
      if (Object.values(cleaned).some((v) => v.length > 0)) {
        cleanedRows.push(cleaned);
      }
    }

    if (cleanedRows.length === 0) {
      throw createHttpError(400, 'Please provide at least one non-empty row before saving.');
    }
    return cleanedRows;
  }

  return [sanitizeFields(payload.fields)];
}

/**
 * Create an Error with an HTTP status code attached.
 * @param {number} statusCode
 * @param {string} message
 * @returns {Error & { statusCode: number }}
 */
export function createHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}
