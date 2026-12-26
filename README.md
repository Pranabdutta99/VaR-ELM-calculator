# NSE VaR EOD auto-loader for your Netlify calculator

## What this adds
- Fetches the Capital Market VaR End-of-Day file on every page load.
- Uses NSE's daily reports metadata first, selecting the `_6.DAT` EOD snapshot.
- Falls back to checking recent archive dates in IST order. Weekends and holidays are skipped because files are absent.
- Loads the downloaded text through the calculator's existing NSE parser.
- Keeps the manual NSE file upload as a backup.
- Does not change BSE mapping or bhavcopy parsing.

## Files
- `index.html`: updated frontend.
- `netlify/functions/nse-var.js`: server-side NSE proxy.
- `_redirects`: retains the existing Yahoo Finance proxy rule.

## Deploy
1. Put `index.html` and `_redirects` in the Netlify site's publish directory (usually the repository root or `public/`).
2. Put `nse-var.js` at `netlify/functions/nse-var.js`.
3. If your publish directory is not the repository root, add a `netlify.toml` at the repository root:
   ```toml
   [build]
     publish = "public"
     functions = "netlify/functions"
   ```
   Change `public` to your actual publish directory. If `index.html` is in the repository root, use `publish = "."`.
4. Commit and push, or upload the project folder to Netlify.
5. After deployment, open:
   `https://YOUR-SITE.netlify.app/.netlify/functions/nse-var`
   It should return plain text beginning with NSE DAT records and response headers `X-NSE-Filename` and `X-NSE-Trading-Date`.
6. Reload the calculator. In Files & mapping, the NSE status line should show the loaded filename and scrip count.

## Important notes
- NSE's EOD snapshot is `_6.DAT`; `_1` is the begin-day file and `_2` through `_5` are intraday snapshots.
- NSE may change undocumented endpoints or impose additional bot checks. The function reports a visible error and the manual upload remains available.
- The archive fallback scans 15 calendar dates. If NSE has an unusually long outage/holiday closure, extend the `back <= 14` limit.
- This is a server-side fetch, not a guarantee that NSE will always permit automated access. Check NSE's terms and permitted use before production deployment.
- Netlify function execution limits apply. The daily-reports metadata route is preferred to avoid the archive scan.
