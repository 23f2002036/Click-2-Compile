import { clearLocalStore, deleteLocalRecord, readLocalStore } from '../backend/storage.js';

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const store = await readLocalStore();
      return sendJson(res, 200, {
        success: true,
        headers: store.headers,
        records: store.records,
      });
    } catch (err) {
      return sendJson(res, 500, {
        success: false,
        error: err?.message || 'Could not load records.',
      });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const clearAll = url.searchParams.get('all') === 'true';
      if (clearAll) {
        await clearLocalStore();
        return sendJson(res, 200, { success: true, cleared: true });
      }

      const id = url.searchParams.get('id');
      if (!id) {
        return sendJson(res, 400, { success: false, error: 'Missing record id.' });
      }
      const deleted = await deleteLocalRecord(id);
      return sendJson(res, deleted ? 200 : 404, {
        success: deleted,
        error: deleted ? undefined : 'Record not found.',
      });
    } catch (err) {
      return sendJson(res, 500, {
        success: false,
        error: err?.message || 'Could not delete record.',
      });
    }
  }

  res.setHeader('Allow', 'GET, DELETE');
  return sendJson(res, 405, { error: 'Method not allowed. Use GET or DELETE.' });
}
