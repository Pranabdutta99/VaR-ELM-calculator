// Netlify Function: fetch the latest NSE Capital Market VaR End-of-Day file.
// EOD snapshot is suffix _6.DAT (the other suffixes are begin-day/intraday files).

const NSE_HOME = "https://www.nseindia.com/";
const NSE_DAILY_REPORTS = "https://www.nseindia.com/api/daily-reports?key=CM";
const ARCHIVE_BASE = "https://nsearchives.nseindia.com/archives/nsccl/var/";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function istDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { ddmmyyyy: `${p.day}${p.month}${p.year}`, iso: `${p.year}-${p.month}-${p.day}` };
}

function previousDateString(daysBack) {
  // Use UTC arithmetic on an IST-derived calendar date, avoiding host timezone drift.
  const { ddmmyyyy } = istDateParts();
  const d = new Date(Date.UTC(
    Number(ddmmyyyy.slice(4, 8)),
    Number(ddmmyyyy.slice(2, 4)) - 1,
    Number(ddmmyyyy.slice(0, 2)) - daysBack
  ));
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${day}${month}${d.getUTCFullYear()}`;
}

function cookieHeader(response) {
  // Node's fetch exposes getSetCookie() on newer runtimes; fall back to set-cookie.
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  return cookies.map(c => c.split(";")[0]).filter(Boolean).join("; ");
}

async function nseFetch(url, cookie = "") {
  const headers = {
    "User-Agent": USER_AGENT,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/all-reports",
    "Origin": "https://www.nseindia.com",
    "Connection": "keep-alive"
  };
  if (cookie) headers.Cookie = cookie;
  return fetch(url, { method: "GET", headers, redirect: "follow" });
}

function isValidDat(buffer) {
  if (!buffer || buffer.length < 100) return false;
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096)).toString("utf8");
  if (/^\s*<!doctype html|^\s*<html/i.test(sample)) return false;
  // The file should contain NSE detail records (record type 20); parser remains in browser.
  return /(^|[\r\n|,])20([|,\s]|[A-Z0-9])/m.test(sample) || !/^\s*\{/.test(sample);
}

async function fetchFromDailyReports(cookie) {
  const response = await nseFetch(NSE_DAILY_REPORTS, cookie);
  if (!response.ok) throw new Error(`NSE daily-reports API returned HTTP ${response.status}`);
  const data = await response.json();

  const candidates = [
    ...(Array.isArray(data.CurrentDay) ? data.CurrentDay : []),
    ...(Array.isArray(data.PreviousDay) ? data.PreviousDay : [])
  ].filter(item => {
    const filename = String(item.fileActlName || "");
    const display = String(item.displayName || "");
    return /C_VAR1_\d{8}_6\.DAT$/i.test(filename) ||
      (/var/i.test(display) && /end.?of.?day/i.test(display) && /\.DAT$/i.test(filename));
  });

  candidates.sort((a, b) => {
    const da = String(a.tradingDate || "").toUpperCase();
    const db = String(b.tradingDate || "").toUpperCase();
    return db.localeCompare(da);
  });

  for (const item of candidates) {
    if (!item.filePath || !item.fileActlName) continue;
    const url = new URL(item.fileActlName, item.filePath.endsWith("/") ? item.filePath : item.filePath + "/");
    if (!["nsearchives.nseindia.com", "www.nseindia.com"].includes(url.hostname)) continue;

    const fileResponse = await nseFetch(url.toString(), cookie);
    if (!fileResponse.ok) continue;
    const buffer = Buffer.from(await fileResponse.arrayBuffer());
    if (!isValidDat(buffer)) continue;
    return {
      buffer,
      filename: item.fileActlName,
      tradingDate: item.tradingDate || ""
    };
  }
  throw new Error("No downloadable VaR End of Day file found in NSE current/previous reports.");
}

async function fetchFromArchive(cookie) {
  // Fallback scans recent calendar dates. NSE holidays/weekends are naturally skipped
  // because nonexistent archive files return 404. The metadata API above is preferred.
  for (let back = 0; back <= 14; back++) {
    const date = previousDateString(back);
    const filename = `C_VAR1_${date}_6.DAT`;
    const response = await nseFetch(ARCHIVE_BASE + filename, cookie);
    if (!response.ok) continue;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (isValidDat(buffer)) {
      const tradingDate = `${date.slice(0, 2)}-${date.slice(2, 4)}-${date.slice(4, 8)}`;
      return { buffer, filename, tradingDate };
    }
  }
  throw new Error("NSE EOD VaR file not found in the latest 15 calendar days.");
}

exports.handler = async function () {
  let cookie = "";
  try {
    // Warm up an NSE session to collect cookies where NSE requires them.
    try {
      const warm = await nseFetch(NSE_HOME);
      cookie = cookieHeader(warm);
    } catch (_) {
      // The NSE archive host may still be reachable without a homepage session.
    }

    let result;
    try {
      result = await fetchFromDailyReports(cookie);
    } catch (metadataError) {
      result = await fetchFromArchive(cookie);
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300, stale-while-revalidate=60",
        "X-NSE-Filename": result.filename,
        "X-NSE-Trading-Date": result.tradingDate,
        "Access-Control-Expose-Headers": "X-NSE-Filename, X-NSE-Trading-Date"
      },
      body: result.buffer.toString("utf8")
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store"
      },
      body: `Unable to retrieve NSE EOD VaR file. ${error.message}`
    };
  }
};
