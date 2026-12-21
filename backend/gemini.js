import { createHttpError } from './validation.js';

export const STANDARD_COLUMNS = [
  'student name',
  'mobile 1',
  'mobile 2',
  'email ID',
  'school name',
  'current grade',
  'course looking for',
];

export const EXTRACTION_PROMPT = `Extract EVERY person/student entry visible on this entire page from top to bottom and return a valid JSON array of objects only.
A single page typically contains around 10 student entries (or more/fewer) — do NOT stop early, do NOT skip any row, and do NOT merge multiple students into one object.
Each student entry MUST be a separate object in the JSON array with ONLY these exact 7 keys:
- "student name"
- "mobile 1"
- "mobile 2"
- "email ID"
- "school name"
- "current grade"
- "course looking for"

If any of the 7 fields is blank or missing for a student, set its value to "".
Do not explain.`;

const HANDWRITING_SYSTEM_INSTRUCTION =
  'You are a high-precision OCR and tabular data extraction assistant for handwritten student inquiry sheets and registers. ' +
  'Scan the entire image carefully from top to bottom and extract EVERY student row present (for example, all 10 entries on a 10-entry sheet) in exact top-to-bottom order. ' +
  'Transcribe handwritten names, 10-digit mobile numbers, email addresses, school names, grades/classes, and courses accurately without omitting any row or merging rows. ' +
  'Always output a JSON array of objects with the exact 7 keys: "student name", "mobile 1", "mobile 2", "email ID", "school name", "current grade", "course looking for".';

const RESPONSE_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      'student name': { type: 'STRING' },
      'mobile 1': { type: 'STRING' },
      'mobile 2': { type: 'STRING' },
      'email ID': { type: 'STRING' },
      'school name': { type: 'STRING' },
      'current grade': { type: 'STRING' },
      'course looking for': { type: 'STRING' },
    },
    required: [
      'student name',
      'mobile 1',
      'mobile 2',
      'email ID',
      'school name',
      'current grade',
      'course looking for',
    ],
  },
};

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const KEY_ALIASES = new Map([
  ['student name', 'student name'],
  ['student_name', 'student name'],
  ['studentname', 'student name'],
  ['student', 'student name'],
  ['name', 'student name'],
  ['full name', 'student name'],
  ['full_name', 'student name'],
  ['candidate name', 'student name'],

  ['mobile 1', 'mobile 1'],
  ['mobile_1', 'mobile 1'],
  ['mobile1', 'mobile 1'],
  ['mobile', 'mobile 1'],
  ['mobile no', 'mobile 1'],
  ['mobile number', 'mobile 1'],
  ['phone', 'mobile 1'],
  ['phone 1', 'mobile 1'],
  ['phone_1', 'mobile 1'],
  ['phone number', 'mobile 1'],
  ['contact', 'mobile 1'],
  ['contact no', 'mobile 1'],
  ['tel', 'mobile 1'],

  ['mobile 2', 'mobile 2'],
  ['mobile_2', 'mobile 2'],
  ['mobile2', 'mobile 2'],
  ['phone 2', 'mobile 2'],
  ['phone_2', 'mobile 2'],
  ['alt phone', 'mobile 2'],
  ['alt mobile', 'mobile 2'],
  ['alternate phone', 'mobile 2'],
  ['alternate mobile', 'mobile 2'],
  ['parent mobile', 'mobile 2'],
  ['secondary phone', 'mobile 2'],

  ['email id', 'email ID'],
  ['email_id', 'email ID'],
  ['emailid', 'email ID'],
  ['email', 'email ID'],
  ['e-mail', 'email ID'],
  ['mail', 'email ID'],

  ['school name', 'school name'],
  ['school_name', 'school name'],
  ['schoolname', 'school name'],
  ['school', 'school name'],
  ['college', 'school name'],
  ['institution', 'school name'],
  ['institute', 'school name'],
  ['organization', 'school name'],

  ['current grade', 'current grade'],
  ['current_grade', 'current grade'],
  ['currentgrade', 'current grade'],
  ['grade', 'current grade'],
  ['class', 'current grade'],
  ['std', 'current grade'],
  ['standard', 'current grade'],
  ['year', 'current grade'],

  ['course looking for', 'course looking for'],
  ['course_looking_for', 'course looking for'],
  ['course', 'course looking for'],
  ['course interested', 'course looking for'],
  ['interested course', 'course looking for'],
  ['program', 'course looking for'],
  ['stream', 'course looking for'],
]);

/**
 * Strip markdown code fences if a model wraps JSON in ```json ... ```.
 * @param {string} rawText
 * @returns {string}
 */
export function stripCodeFences(rawText) {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function createEmptyRecord() {
  const rec = {};
  for (const col of STANDARD_COLUMNS) {
    rec[col] = '';
  }
  return rec;
}

function mapKeyToStandardColumn(rawKey) {
  const normalized = String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  return KEY_ALIASES.get(normalized) || null;
}

/**
 * Normalize a single parsed student object into the 7 standard columns.
 * @param {Record<string, unknown>} rawObj
 * @returns {Record<string, string>}
 */
export function normalizeStudentRecord(rawObj) {
  const record = createEmptyRecord();
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return record;
  }

  for (const [rawKey, rawVal] of Object.entries(rawObj)) {
    if (rawVal === null || rawVal === undefined) continue;

    const canonical = mapKeyToStandardColumn(rawKey);
    const valStr = Array.isArray(rawVal)
      ? rawVal.map((v) => String(v ?? '').trim()).filter(Boolean).join(', ')
      : typeof rawVal === 'object'
        ? JSON.stringify(rawVal)
        : String(rawVal).trim();

    if (!valStr) continue;

    if (canonical) {
      if (canonical === 'mobile 1' && !record['mobile 1'] && !record['mobile 2']) {
        const splitNums = valStr.split(/\s*[,/;|]\s*/).filter(Boolean);
        if (splitNums.length >= 2) {
          record['mobile 1'] = splitNums[0];
          record['mobile 2'] = splitNums[1];
          continue;
        }
      }
      if (!record[canonical]) {
        record[canonical] = valStr;
      } else if (canonical === 'mobile 1' && !record['mobile 2'] && record['mobile 1'] !== valStr) {
        record['mobile 2'] = valStr;
      }
    }
  }

  return record;
}

/**
 * Normalize Gemini JSON output into an array of student records (one row per student).
 * @param {unknown} parsed
 * @returns {Array<Record<string, string>>}
 */
export function normalizeExtractedRecords(parsed) {
  let items = [];

  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const arrayProp = ['records', 'students', 'entries', 'data', 'items', 'rows'].find((k) =>
      Array.isArray(parsed[k])
    );
    items = arrayProp ? parsed[arrayProp] : [parsed];
  }

  const normalized = items
    .map((item) => normalizeStudentRecord(item))
    .filter((rec) => Object.values(rec).some((val) => val.trim() !== ''));

  return normalized;
}

async function callGeminiGenerateContent({
  base64Data,
  mimeType,
  apiKey,
  model,
  fetchImpl,
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: HANDWRITING_SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            { text: EXTRACTION_PROMPT },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 8192,
      },
    }),
  });

  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

/**
 * Send a base64 image to Gemini Vision API and return structured student rows.
 * @param {{ base64Data: string, mimeType: string, apiKey?: string, model?: string, fetchImpl?: typeof fetch }} params
 * @returns {Promise<{ records: Array<Record<string, string>>, columns: string[], model: string }>}
 */
export async function extractFieldsWithGemini({
  base64Data,
  mimeType,
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw createHttpError(
      500,
      'GEMINI_API_KEY is not configured. Add a free API key from Google AI Studio to your .env file.'
    );
  }

  let activeModel = model;
  let { response, payload } = await callGeminiGenerateContent({
    base64Data,
    mimeType,
    apiKey,
    model: activeModel,
    fetchImpl,
  });

  if (!response.ok) {
    const apiMsg = payload?.error?.message || `Gemini API returned HTTP ${response.status}.`;
    if (
      activeModel !== DEFAULT_GEMINI_MODEL &&
      /no longer available/i.test(apiMsg)
    ) {
      activeModel = DEFAULT_GEMINI_MODEL;
      ({ response, payload } = await callGeminiGenerateContent({
        base64Data,
        mimeType,
        apiKey,
        model: activeModel,
        fetchImpl,
      }));
    }
  }

  if (!response.ok) {
    const apiMsg = payload?.error?.message || `Gemini API returned HTTP ${response.status}.`;
    const status = response.status === 429 ? 429 : 502;
    throw createHttpError(status, apiMsg);
  }

  const parts = payload?.candidates?.[0]?.content?.parts;
  const rawText = Array.isArray(parts)
    ? parts
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('')
        .trim()
    : '';

  if (!rawText) {
    const finishReason = payload?.candidates?.[0]?.finishReason;
    throw createHttpError(
      502,
      finishReason
        ? `Gemini did not return text output (finishReason: ${finishReason}).`
        : 'Gemini returned an empty response.'
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(stripCodeFences(rawText));
  } catch {
    throw createHttpError(502, 'Gemini response was not valid JSON.');
  }

  const records = normalizeExtractedRecords(parsed);
  return {
    records,
    columns: [...STANDARD_COLUMNS],
    model: activeModel,
  };
}
