import { getSheetsConfigStatus } from '../backend/storage.js';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed. Use GET.' }));
    return;
  }

  const sheetsStatus = getSheetsConfigStatus();

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: true,
      service: 'smartcapture',
      configured: {
        gemini: Boolean(process.env.GEMINI_API_KEY),
        googleSheets: sheetsStatus.enabled,
        storageMode: sheetsStatus.mode,
      },
      sheetName: process.env.GOOGLE_SHEET_NAME || 'Sheet1',
    })
  );
}
