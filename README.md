# SmartCapture — Field Data Collector

Mobile-first web application (PWA) built for **on-field data collectors** to photograph handwritten papers, forms, attendance sheets, registration slips, or business cards, automatically extract every identifiable detail using **Gemini Vision**, review/edit against the photo, and save dynamically.

## Folder Structure

```text
Smart Capture/
├── frontend/                  # Mobile-first web app (PWA; ready to wrap with Capacitor for native mobile later)
│   ├── index.html             # Scan Paper + Saved Records tabs
│   ├── styles.css             # Touch-friendly mobile UI
│   ├── app.js                 # Camera capture, compression, auto-extract, editable form, CSV export
│   ├── manifest.json          # Home-screen installable PWA manifest
│   ├── sw.js                  # Offline shell service worker
│   └── icon.svg               # App icon
├── backend/                   # Shared backend services & local server
│   ├── gemini.js              # Gemini Vision handwriting & form extraction
│   ├── storage.js             # Dynamic JSON/CSV store + optional Google Sheets sync
│   ├── validation.js          # Image & field sanitization
│   └── server.js              # Local Node.js server (serves frontend/ + /api/*)
├── api/                       # Vercel Serverless Functions
│   ├── extract.js             # POST /api/extract
│   ├── save.js                # POST /api/save
│   ├── records.js             # GET/DELETE /api/records
│   ├── export.js              # GET /api/export (CSV download)
│   └── health.js              # GET /api/health
├── google-apps-script/        # Optional 1-time script for live Google Sheets sync (no Google Cloud needed)
│   └── Code.gs
├── data/                      # Auto-created local records.json
├── tests/
│   └── api.test.js            # Built-in Node.js test suite
├── package.json
├── vercel.json
└── .env.example
```

## Quick Start (Only Gemini Key Needed!)

1. **Get a free Gemini API Key** (no Google Cloud billing required):
   - Go to [Google AI Studio](https://aistudio.google.com/) → **Get API key** → **Create API key**.
2. **Create `.env`** from `.env.example`:
   ```powershell
   Copy-Item .env.example .env
   ```
   Put your key in `.env`:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
3. **Run locally:**
   ```powershell
   npm run dev
   ```
4. Open **http://localhost:3000** (or `http://<your-PC-IP>:3000` on your phone over the same Wi-Fi).
   - Take or upload a photo → AI reads the handwriting → verify against the photo → tap **Save Record**.
   - Open the **Saved Records** tab anytime to search records or tap **Export CSV** to download a spreadsheet you can open in Excel or import straight into Google Sheets.

## Optional: Automatic Live Sync to Google Sheets (1-Time Setup)

If you want every **Save Record** tap on your phone to appear automatically in a live Google Sheet (set up **once**; you never have to run Extensions again):

1. Open your Google Sheet → **Extensions → Apps Script**.
2. Paste `google-apps-script/Code.gs` and click **Save**.
3. Click **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Anyone`).
4. Copy the Web App URL into `.env` (and Vercel Environment Variables):
   ```env
   GOOGLE_APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec
   ```

## Run Tests

```powershell
npm test
```

## Deploy to Vercel (Use on Your Phone Anywhere)

1. Push this repo to GitHub.
2. Import into [Vercel](https://vercel.com/new) (reads `vercel.json` automatically: `frontend/` as output, `api/*.js` as Serverless Functions).
3. Add `GEMINI_API_KEY` (and optionally `GOOGLE_APPS_SCRIPT_URL`) in **Settings → Environment Variables**.
4. Deploy and open the Vercel URL on your phone → **Add to Home Screen** to use it like a mobile app.
