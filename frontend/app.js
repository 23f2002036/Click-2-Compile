const LOCAL_RECORDS_KEY = 'smartcapture_records_v3';
const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.85;

const STANDARD_COLUMNS = [
  'student name',
  'mobile 1',
  'mobile 2',
  'email ID',
  'school name',
  'current grade',
  'course looking for',
];

const els = {
  statusBadge: document.getElementById('statusBadge'),
  tabScanBtn: document.getElementById('tabScanBtn'),
  tabRecordsBtn: document.getElementById('tabRecordsBtn'),
  recordsCountBadge: document.getElementById('recordsCountBadge'),

  scanView: document.getElementById('scanView'),
  recordsView: document.getElementById('recordsView'),

  steps: Array.from(document.querySelectorAll('.step')),
  alertBanner: document.getElementById('alertBanner'),
  alertMessage: document.getElementById('alertMessage'),
  alertCloseBtn: document.getElementById('alertCloseBtn'),

  captureSection: document.getElementById('captureSection'),
  dropZone: document.getElementById('dropZone'),
  cameraInput: document.getElementById('cameraInput'),
  uploadInput: document.getElementById('uploadInput'),
  autoExtractToggle: document.getElementById('autoExtractToggle'),

  previewSection: document.getElementById('previewSection'),
  previewFrame: document.getElementById('previewFrame'),
  previewImage: document.getElementById('previewImage'),
  imageMetaBadge: document.getElementById('imageMetaBadge'),
  toggleZoomBtn: document.getElementById('toggleZoomBtn'),
  extractOverlay: document.getElementById('extractOverlay'),
  previewActions: document.getElementById('previewActions'),
  retakeBtn: document.getElementById('retakeBtn'),
  extractBtn: document.getElementById('extractBtn'),

  formSection: document.getElementById('formSection'),
  extractedTitle: document.getElementById('extractedTitle'),
  fieldsForm: document.getElementById('fieldsForm'),
  studentsContainer: document.getElementById('studentsContainer'),
  addStudentBtn: document.getElementById('addStudentBtn'),
  rescanBtn: document.getElementById('rescanBtn'),
  saveBtn: document.getElementById('saveBtn'),

  successSection: document.getElementById('successSection'),
  successTitle: document.getElementById('successTitle'),
  successDetails: document.getElementById('successDetails'),
  savedSummary: document.getElementById('savedSummary'),
  scanAnotherBtn: document.getElementById('scanAnotherBtn'),
  viewRecordsAfterSaveBtn: document.getElementById('viewRecordsAfterSaveBtn'),

  clearAllBtn: document.getElementById('clearAllBtn'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  recordsSearchInput: document.getElementById('recordsSearchInput'),
  viewTableBtn: document.getElementById('viewTableBtn'),
  viewCardsBtn: document.getElementById('viewCardsBtn'),
  recordsEmptyState: document.getElementById('recordsEmptyState'),
  recordsTableWrap: document.getElementById('recordsTableWrap'),
  recordsTableBody: document.getElementById('recordsTableBody'),
  recordsList: document.getElementById('recordsList'),
};

let currentImage = null;
let isExtracting = false;
let isSaving = false;
let allRecords = [];
let compiledViewMode = 'table';

init();

function init() {
  registerServiceWorker();
  bindEvents();
  checkBackendHealth();
  loadAllRecords();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

function bindEvents() {
  els.alertCloseBtn.addEventListener('click', hideAlert);

  els.tabScanBtn.addEventListener('click', () => switchTab('scan'));
  els.tabRecordsBtn.addEventListener('click', () => switchTab('records'));
  els.viewRecordsAfterSaveBtn.addEventListener('click', () => switchTab('records'));

  els.cameraInput.addEventListener('change', (e) => handleFileSelection(e.target));
  els.uploadInput.addEventListener('change', (e) => handleFileSelection(e.target));

  ['dragenter', 'dragover'].forEach((evtName) => {
    els.dropZone.addEventListener(evtName, (e) => {
      e.preventDefault();
      els.dropZone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((evtName) => {
    els.dropZone.addEventListener(evtName, (e) => {
      e.preventDefault();
      els.dropZone.classList.remove('drag-over');
    });
  });

  els.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
  });

  els.toggleZoomBtn.addEventListener('click', () => {
    const zoomed = els.previewFrame.classList.toggle('zoomed');
    els.previewFrame.classList.toggle(
      'compact',
      !zoomed && !els.formSection.classList.contains('hidden')
    );
    els.toggleZoomBtn.textContent = zoomed ? 'Shrink' : 'Zoom';
  });

  els.retakeBtn.addEventListener('click', resetToCapture);
  els.extractBtn.addEventListener('click', extractFromCurrentImage);
  els.addStudentBtn.addEventListener('click', () => {
    const card = createStudentCard({});
    els.studentsContainer.appendChild(card);
    renumberStudentCards();
    card.querySelector('input')?.focus();
  });

  els.rescanBtn.addEventListener('click', () => {
    els.formSection.classList.add('hidden');
    els.previewFrame.classList.remove('compact');
    els.previewActions.classList.remove('hidden');
    setStep(1);
    extractFromCurrentImage();
  });

  els.fieldsForm.addEventListener('submit', handleSaveSubmit);
  els.scanAnotherBtn.addEventListener('click', resetToCapture);

  els.recordsSearchInput.addEventListener('input', renderCompiledRecords);
  els.exportCsvBtn.addEventListener('click', exportRecordsCsv);
  els.clearAllBtn.addEventListener('click', handleClearAllRecords);

  els.viewTableBtn.addEventListener('click', () => {
    compiledViewMode = 'table';
    els.viewTableBtn.classList.add('active');
    els.viewCardsBtn.classList.remove('active');
    renderCompiledRecords();
  });

  els.viewCardsBtn.addEventListener('click', () => {
    compiledViewMode = 'cards';
    els.viewCardsBtn.classList.add('active');
    els.viewTableBtn.classList.remove('active');
    renderCompiledRecords();
  });
}

function switchTab(tabName) {
  const isScan = tabName === 'scan';
  els.tabScanBtn.classList.toggle('active', isScan);
  els.tabScanBtn.setAttribute('aria-selected', String(isScan));
  els.tabRecordsBtn.classList.toggle('active', !isScan);
  els.tabRecordsBtn.setAttribute('aria-selected', String(!isScan));

  els.scanView.classList.toggle('hidden', !isScan);
  els.recordsView.classList.toggle('hidden', isScan);

  if (!isScan) {
    loadAllRecords();
  }
}

async function checkBackendHealth() {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) throw new Error('Health check failed');
    const data = await res.json();
    const geminiOk = Boolean(data?.configured?.gemini);
    const sheetsOk = Boolean(data?.configured?.googleSheets);

    els.statusBadge.classList.remove('ready', 'warn');
    els.statusBadge.classList.add(geminiOk ? 'ready' : 'warn');

    if (!geminiOk) {
      els.statusBadge.querySelector('.status-text').textContent = 'Add Gemini Key';
    } else if (sheetsOk) {
      els.statusBadge.querySelector('.status-text').textContent = 'AI + Sheets Ready';
    } else {
      els.statusBadge.querySelector('.status-text').textContent = 'AI + List Ready';
    }
  } catch {
    els.statusBadge.classList.add('warn');
    els.statusBadge.querySelector('.status-text').textContent = 'Offline Mode';
  }
}

function setStep(activeStep) {
  els.steps.forEach((stepEl) => {
    const num = Number(stepEl.dataset.step);
    stepEl.classList.toggle('active', num === activeStep);
    stepEl.classList.toggle('done', num < activeStep);
  });
}

function showAlert(message, type = 'error') {
  els.alertMessage.textContent = message;
  els.alertBanner.className = `alert ${type}`;
}

function hideAlert() {
  els.alertBanner.classList.add('hidden');
  els.alertMessage.textContent = '';
}

async function handleFileSelection(inputEl) {
  const file = inputEl.files?.[0];
  inputEl.value = '';
  if (file) {
    await processSelectedFile(file);
  }
}

async function processSelectedFile(file) {
  hideAlert();

  if (!file.type.startsWith('image/')) {
    showAlert('Please select a valid image file (camera photo, JPEG, PNG, or WebP).');
    return;
  }

  try {
    currentImage = await compressImageFile(file);

    els.previewImage.src = currentImage.previewUrl;
    els.imageMetaBadge.textContent = `${currentImage.width}×${currentImage.height} · ${currentImage.sizeKB} KB`;
    els.previewFrame.classList.remove('compact', 'zoomed');
    els.toggleZoomBtn.textContent = 'Zoom';

    els.captureSection.classList.add('hidden');
    els.formSection.classList.add('hidden');
    els.successSection.classList.add('hidden');
    els.previewSection.classList.remove('hidden');
    els.previewActions.classList.remove('hidden');
    setStep(1);

    if (els.autoExtractToggle.checked) {
      await extractFromCurrentImage();
    }
  } catch (err) {
    showAlert(err.message || 'Could not load that image. Please try another photo.');
  }
}

async function compressImageFile(file) {
  let bitmapOrImg;
  let cleanupUrl = null;

  if (typeof createImageBitmap === 'function') {
    try {
      bitmapOrImg = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmapOrImg = await createImageBitmap(file);
    }
  } else {
    cleanupUrl = URL.createObjectURL(file);
    bitmapOrImg = await loadHtmlImage(cleanupUrl);
  }

  try {
    const srcWidth = bitmapOrImg.width || bitmapOrImg.naturalWidth;
    const srcHeight = bitmapOrImg.height || bitmapOrImg.naturalHeight;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(srcWidth, srcHeight));

    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmapOrImg, 0, 0, targetWidth, targetHeight);

    const mimeType = 'image/jpeg';
    const dataUrl = canvas.toDataURL(mimeType, JPEG_QUALITY);
    const base64Data = dataUrl.split(',')[1];
    const sizeKB = Math.max(1, Math.round((base64Data.length * 3) / 4 / 1024));

    return {
      base64Data,
      mimeType,
      previewUrl: dataUrl,
      width: targetWidth,
      height: targetHeight,
      sizeKB,
    };
  } finally {
    if (typeof bitmapOrImg?.close === 'function') {
      bitmapOrImg.close();
    }
    if (cleanupUrl) {
      URL.revokeObjectURL(cleanupUrl);
    }
  }
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode selected image.'));
    img.src = src;
  });
}

async function extractFromCurrentImage() {
  if (!currentImage || isExtracting) return;

  hideAlert();
  isExtracting = true;
  els.extractOverlay.classList.remove('hidden');
  els.extractBtn.disabled = true;
  els.retakeBtn.disabled = true;

  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: currentImage.base64Data,
        mimeType: currentImage.mimeType,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || `Extraction failed (HTTP ${res.status}).`);
    }

    const records = Array.isArray(data.records)
      ? data.records
      : data.fields && Object.keys(data.fields).length > 0
        ? [data.fields]
        : [];

    renderStudentEditor(records);

    if (records.length === 0) {
      showAlert(
        'No readable student rows were detected. You can enter details manually below or retake a clearer photo.',
        'warning'
      );
    }

    els.previewFrame.classList.add('compact');
    els.previewActions.classList.add('hidden');
    els.formSection.classList.remove('hidden');
    setStep(2);
  } catch (err) {
    showAlert(err.message || 'Could not extract student rows. Please try again.');
  } finally {
    isExtracting = false;
    els.extractOverlay.classList.add('hidden');
    els.extractBtn.disabled = false;
    els.retakeBtn.disabled = false;
  }
}

function renderStudentEditor(records) {
  els.studentsContainer.innerHTML = '';
  const list = records.length > 0 ? records : [{}];
  list.forEach((rec) => {
    els.studentsContainer.appendChild(createStudentCard(rec));
  });
  renumberStudentCards();
}

function getInputTypeForColumn(col) {
  if (col === 'mobile 1' || col === 'mobile 2') return 'tel';
  if (col === 'email ID') return 'email';
  return 'text';
}

function createStudentCard(recordData) {
  const card = document.createElement('div');
  card.className = 'student-card';

  const header = document.createElement('div');
  header.className = 'student-card-header';

  const badge = document.createElement('span');
  badge.className = 'student-badge';
  badge.textContent = 'Student #1';

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'field-remove-btn';
  removeBtn.textContent = '×';
  removeBtn.title = 'Remove student row';
  removeBtn.setAttribute('aria-label', 'Remove student row');
  removeBtn.addEventListener('click', () => {
    card.remove();
    if (els.studentsContainer.children.length === 0) {
      els.studentsContainer.appendChild(createStudentCard({}));
    }
    renumberStudentCards();
  });

  header.append(badge, removeBtn);

  const grid = document.createElement('div');
  grid.className = 'student-grid';

  for (const col of STANDARD_COLUMNS) {
    const fieldWrap = document.createElement('label');
    fieldWrap.className =
      col === 'student name' || col === 'school name' || col === 'course looking for'
        ? 'student-field student-field-wide'
        : 'student-field';

    const labelEl = document.createElement('span');
    labelEl.className = 'student-field-label';
    labelEl.textContent = col;

    const input = document.createElement('input');
    input.type = getInputTypeForColumn(col);
    input.className = 'field-value-input';
    input.dataset.col = col;
    input.value = recordData?.[col] ?? '';
    input.placeholder = `Enter ${col}...`;

    fieldWrap.append(labelEl, input);
    grid.appendChild(fieldWrap);
  }

  card.append(header, grid);
  return card;
}

function renumberStudentCards() {
  const cards = Array.from(els.studentsContainer.querySelectorAll('.student-card'));
  cards.forEach((card, index) => {
    const badge = card.querySelector('.student-badge');
    if (badge) {
      badge.textContent = `Student #${index + 1}`;
    }
  });
  const count = cards.length;
  els.extractedTitle.textContent = `Extracted Students (${count} ${count === 1 ? 'row' : 'rows'})`;
  els.saveBtn.innerHTML = `<span>Save ${count} ${count === 1 ? 'Row' : 'Rows'} to List</span>`;
}

function collectStudentRows() {
  const cards = Array.from(els.studentsContainer.querySelectorAll('.student-card'));
  const rows = [];

  for (const card of cards) {
    const row = {};
    let hasValue = false;
    for (const col of STANDARD_COLUMNS) {
      const input = card.querySelector(`input[data-col="${col}"]`);
      const val = input ? input.value.trim() : '';
      row[col] = val;
      if (val) hasValue = true;
    }
    if (hasValue) {
      rows.push(row);
    }
  }

  if (rows.length === 0) {
    throw new Error('Please enter at least one student detail before saving.');
  }

  return rows;
}

async function handleSaveSubmit(e) {
  e.preventDefault();
  if (isSaving) return;

  hideAlert();

  let rows;
  try {
    rows = collectStudentRows();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  isSaving = true;
  els.saveBtn.disabled = true;
  els.saveBtn.innerHTML = `<span>Saving ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}...</span>`;

  try {
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: rows }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || `Failed to save (HTTP ${res.status}).`);
    }

    const returnedRecords = Array.isArray(data.records) && data.records.length > 0
      ? data.records
      : rows.map((row) => ({
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          capturedAt: new Date().toISOString(),
          fields: row,
          syncedToSheets: Boolean(data.sheets?.synced),
          updatedRange: data.sheets?.updatedRange || null,
        }));

    upsertLocalRecords(returnedRecords);
    await loadAllRecords();

    if (data.sheets?.configured && !data.sheets?.synced && data.sheets?.error) {
      showAlert(
        `Saved ${rows.length} row(s) to Compiled List, but Google Sheets sync failed: ${data.sheets.error}`,
        'warning'
      );
    }

    renderSavedSuccess(rows, data);
  } catch (err) {
    showAlert(err.message || 'Could not save rows.');
  } finally {
    isSaving = false;
    els.saveBtn.disabled = false;
    renumberStudentCards();
  }
}

function renderSavedSuccess(rows, responseData) {
  els.previewSection.classList.add('hidden');
  els.formSection.classList.add('hidden');
  els.successSection.classList.remove('hidden');
  setStep(3);

  const count = rows.length;
  els.successTitle.textContent = `${count} ${count === 1 ? 'Row' : 'Rows'} Added to Compiled List`;

  const sheets = responseData.sheets || {};
  if (sheets.synced) {
    els.successDetails.textContent = sheets.updatedRange
      ? `Saved to Compiled List & synced to Google Sheets (${sheets.updatedRange}).`
      : `Saved to Compiled List & synced to Google Sheets ("${sheets.sheetName || 'Sheet1'}").`;
  } else {
    els.successDetails.textContent =
      'Each student has been added as a separate row. Open "Compiled List" to view the table or Export CSV.';
  }

  els.savedSummary.innerHTML = '';
  rows.forEach((row, idx) => {
    const line = document.createElement('div');
    line.className = 'saved-summary-row';

    const left = document.createElement('span');
    left.className = 'saved-summary-key';
    left.textContent = `Row ${idx + 1}`;

    const right = document.createElement('span');
    right.className = 'saved-summary-val';
    right.textContent =
      [row['student name'], row['mobile 1'], row['current grade'], row['course looking for']]
        .filter(Boolean)
        .join(' · ') || 'Saved';

    line.append(left, right);
    els.savedSummary.appendChild(line);
  });
}

function resetToCapture() {
  hideAlert();
  currentImage = null;
  els.previewImage.removeAttribute('src');
  els.studentsContainer.innerHTML = '';

  els.previewSection.classList.add('hidden');
  els.formSection.classList.add('hidden');
  els.successSection.classList.add('hidden');
  els.captureSection.classList.remove('hidden');
  setStep(1);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* --- Compiled List Store, Table & CSV Export --- */

function readDeviceRecords() {
  try {
    const raw = localStorage.getItem(LOCAL_RECORDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDeviceRecords(records) {
  localStorage.setItem(LOCAL_RECORDS_KEY, JSON.stringify(records));
}

function upsertLocalRecords(newRecords) {
  const incomingIds = new Set(newRecords.map((r) => r.id));
  const existing = readDeviceRecords().filter((r) => !incomingIds.has(r.id));
  writeDeviceRecords([...newRecords, ...existing]);
}

async function loadAllRecords() {
  const deviceRecords = readDeviceRecords();
  let merged = [...deviceRecords];

  try {
    const res = await fetch('/api/records');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.records)) {
        const byId = new Map();
        for (const rec of data.records) byId.set(rec.id, rec);
        for (const rec of deviceRecords) {
          if (!byId.has(rec.id)) byId.set(rec.id, rec);
        }
        merged = Array.from(byId.values());
        writeDeviceRecords(merged);
      }
    }
  } catch {
    // Keep device records if offline
  }

  allRecords = merged;
  els.recordsCountBadge.textContent = String(allRecords.length);
  renderCompiledRecords();
}

function getFilteredRecords() {
  const query = els.recordsSearchInput.value.trim().toLowerCase();
  if (!query) return allRecords;
  return allRecords.filter((rec) =>
    JSON.stringify(rec.fields || {}).toLowerCase().includes(query)
  );
}

function renderCompiledRecords() {
  const filtered = getFilteredRecords();
  const hasAny = filtered.length > 0;

  els.recordsEmptyState.classList.toggle('hidden', hasAny);
  els.exportCsvBtn.disabled = allRecords.length === 0;
  els.clearAllBtn.disabled = allRecords.length === 0;

  els.recordsTableWrap.classList.toggle('hidden', !hasAny || compiledViewMode !== 'table');
  els.recordsList.classList.toggle('hidden', !hasAny || compiledViewMode !== 'cards');

  if (!hasAny) {
    els.recordsTableBody.innerHTML = '';
    els.recordsList.innerHTML = '';
    return;
  }

  if (compiledViewMode === 'table') {
    renderTableRows(filtered);
  } else {
    renderCardRows(filtered);
  }
}

function renderTableRows(records) {
  els.recordsTableBody.innerHTML = '';

  records.forEach((rec, idx) => {
    const fields = rec.fields || {};
    const tr = document.createElement('tr');

    const numTd = document.createElement('td');
    numTd.textContent = String(idx + 1);
    tr.appendChild(numTd);

    for (const col of STANDARD_COLUMNS) {
      const td = document.createElement('td');
      td.textContent = fields[col] || '—';
      tr.appendChild(td);
    }

    const timeTd = document.createElement('td');
    timeTd.textContent = formatTime(rec.capturedAt);
    tr.appendChild(timeTd);

    const actionTd = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'field-remove-btn';
    delBtn.textContent = '×';
    delBtn.title = 'Delete row';
    delBtn.setAttribute('aria-label', 'Delete row');
    delBtn.addEventListener('click', () => handleDeleteRecord(rec.id));
    actionTd.appendChild(delBtn);
    tr.appendChild(actionTd);

    els.recordsTableBody.appendChild(tr);
  });
}

function renderCardRows(records) {
  els.recordsList.innerHTML = '';

  for (const rec of records) {
    const fields = rec.fields || {};
    const title = fields['student name'] || fields['mobile 1'] || 'Student Entry';

    const card = document.createElement('div');
    card.className = 'record-card';

    const top = document.createElement('div');
    top.className = 'record-top';

    const info = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'record-title';
    titleEl.textContent = title;

    const metaEl = document.createElement('div');
    metaEl.className = 'record-meta';

    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatTime(rec.capturedAt);

    const pill = document.createElement('span');
    pill.className = `sync-pill ${rec.syncedToSheets ? 'synced' : 'local'}`;
    pill.textContent = rec.syncedToSheets ? 'Synced to Sheets' : 'Saved in list';

    metaEl.append(timeSpan, pill);
    info.append(titleEl, metaEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'field-remove-btn';
    delBtn.textContent = '×';
    delBtn.title = 'Delete row';
    delBtn.setAttribute('aria-label', 'Delete row');
    delBtn.addEventListener('click', () => handleDeleteRecord(rec.id));

    top.append(info, delBtn);

    const kvWrap = document.createElement('div');
    kvWrap.className = 'record-fields';
    for (const col of STANDARD_COLUMNS) {
      const val = fields[col];
      if (!String(val || '').trim()) continue;
      const kv = document.createElement('div');
      kv.className = 'record-kv';
      const kEl = document.createElement('span');
      kEl.className = 'record-k';
      kEl.textContent = col;
      const vEl = document.createElement('span');
      vEl.className = 'record-v';
      vEl.textContent = val;
      kv.append(kEl, vEl);
      kvWrap.appendChild(kv);
    }

    card.append(top, kvWrap);
    els.recordsList.appendChild(card);
  }
}

async function handleDeleteRecord(id) {
  const remaining = allRecords.filter((r) => r.id !== id);
  allRecords = remaining;
  writeDeviceRecords(remaining);
  els.recordsCountBadge.textContent = String(remaining.length);
  renderCompiledRecords();

  try {
    await fetch(`/api/records?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // Best-effort server delete
  }
}

async function handleClearAllRecords() {
  if (allRecords.length === 0) return;
  if (!window.confirm(`Clear all ${allRecords.length} rows from the local compiled list?`)) {
    return;
  }

  allRecords = [];
  writeDeviceRecords([]);
  els.recordsCountBadge.textContent = '0';
  renderCompiledRecords();

  try {
    await fetch('/api/records?all=true', { method: 'DELETE' });
  } catch {
    // Best-effort server clear
  }
}

function exportRecordsCsv() {
  if (allRecords.length === 0) return;

  const headers = ['captured_at', ...STANDARD_COLUMNS];

  const escapeCell = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };

  const rows = [headers.map(escapeCell).join(',')];
  const chronological = [...allRecords].reverse();
  for (const rec of chronological) {
    const fields = rec.fields || {};
    const rowValues = [
      rec.capturedAt || fields.captured_at || '',
      ...STANDARD_COLUMNS.map((col) => fields[col] ?? ''),
    ];
    rows.push(rowValues.map(escapeCell).join(','));
  }

  const csvContent = `\uFEFF${rows.join('\r\n')}\r\n`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartcapture-students-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatTime(isoString) {
  try {
    return new Date(isoString).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
