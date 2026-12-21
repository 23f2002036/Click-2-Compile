/**
 * SmartCapture — Google Apps Script Web App Receiver
 * Supports batch appending multiple student rows from one scan under shared headers.
 */

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);

    var entries = [];
    if (Array.isArray(payload.entries) && payload.entries.length > 0) {
      entries = payload.entries;
    } else if (payload.entry && typeof payload.entry === 'object') {
      entries = [payload.entry];
    } else if (payload.fields && typeof payload.fields === 'object') {
      entries = [payload.fields];
    }

    if (entries.length === 0) {
      return jsonOutput({ success: false, error: 'No entry fields provided.' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetName = payload.sheetName || '';
    var sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getSheets()[0];
    if (!sheet) {
      sheet = ss.insertSheet(sheetName || 'Sheet1');
    }

    var lock = LockService.getScriptLock();
    lock.waitLock(10000);

    try {
      var lastCol = sheet.getLastColumn();
      var existingHeaders =
        lastCol > 0 && sheet.getLastRow() > 0
          ? sheet.getRange(1, 1, 1, lastCol).getValues()[0]
          : [];

      var headers = [];
      var indexByLower = {};

      for (var i = 0; i < existingHeaders.length; i++) {
        var h = String(existingHeaders[i]).trim();
        if (h) {
          headers.push(h);
          indexByLower[h.toLowerCase()] = headers.length - 1;
        }
      }

      var headersUpdated = false;
      for (var r = 0; r < entries.length; r++) {
        var keys = Object.keys(entries[r] || {});
        for (var j = 0; j < keys.length; j++) {
          var key = String(keys[j]).trim();
          if (!key) continue;
          var lower = key.toLowerCase();
          if (indexByLower[lower] === undefined) {
            indexByLower[lower] = headers.length;
            headers.push(key);
            headersUpdated = true;
          }
        }
      }

      if (headersUpdated) {
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      }

      var rows = [];
      for (var rIdx = 0; rIdx < entries.length; rIdx++) {
        var entry = entries[rIdx] || {};
        var row = [];
        for (var c = 0; c < headers.length; c++) {
          row.push('');
        }
        var entryKeys = Object.keys(entry);
        for (var k = 0; k < entryKeys.length; k++) {
          var kTrim = String(entryKeys[k]).trim();
          var colIdx = indexByLower[kTrim.toLowerCase()];
          if (colIdx !== undefined) {
            var val = entry[entryKeys[k]];
            row[colIdx] = val === null || val === undefined ? '' : String(val);
          }
        }
        rows.push(row);
      }

      var startRow = Math.max(sheet.getLastRow() + 1, 2);
      var range = sheet.getRange(startRow, 1, rows.length, headers.length);
      range.setNumberFormat('@');
      range.setValues(rows);

      var endRow = startRow + rows.length - 1;
      return jsonOutput({
        success: true,
        sheetName: sheet.getName(),
        updatedRange:
          sheet.getName() + '!A' + startRow + ':' + columnToLetter(headers.length) + endRow,
        headers: headers,
        savedCount: rows.length,
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonOutput({
      success: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

function columnToLetter(col) {
  var letter = '';
  while (col > 0) {
    var temp = (col - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    col = Math.floor((col - temp - 1) / 26);
  }
  return letter;
}

function jsonOutput(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
