import { buildCsvFromRecords, readLocalStore } from '../backend/storage.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed. Use GET.' }));
    return;
  }

  try {
    const store = await readLocalStore();
    const csv = buildCsvFromRecords(store.headers, store.records);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="smartcapture-records.csv"'
    );
    res.end(csv);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'Failed to export CSV.' }));
  }
}
