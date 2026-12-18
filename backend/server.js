import { createServer } from "node:http";
import https from "node:https";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, "../frontend");
const PORT = Number(process.env.PORT) || 3000;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CHART_TTL = 20_000;
const FUND_TTL = 6 * 60 * 60 * 1000;
const FX_TTL = 15 * 60 * 1000;
const SYMBOL = /^[A-Z0-9.^=-]{1,24}$/;
const FX_FALLBACK = {
  USD: 0.92,
  INR: 0.011,
  BRL: 0.16,
  GBP: 1.17,
  GBp: 0.0117,
  JPY: 0.0061,
  CHF: 1.04,
  SEK: 0.088,
  DKK: 0.134,
  NOK: 0.087,
  CAD: 0.66,
  AUD: 0.6,
  HKD: 0.12,
};

function errMsg(err) {
  if (!(err instanceof Error)) return String(err);
  const c = err.cause;
  return c ? `${err.message} (${c.code || c.name || ""} ${c.message || ""})`.trim() : err.message;
}

const cache = new Map();

function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.val);
  const pendKey = `${key}:pending`;
  const pending = cache.get(pendKey);
  if (pending && pending.exp > Date.now()) return pending.val;
  const promise = fn()
    .then((val) => {
      cache.set(key, { exp: Date.now() + ttl, val });
      cache.delete(pendKey);
      return val;
    })
    .catch((error) => {
      cache.delete(pendKey);
      throw error;
    });
  cache.set(pendKey, { exp: Date.now() + 40_000, val: promise });
  return promise;
}

const YH_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

/** Yahoo Finance exige cookie + crumb em vários endpoints (quoteSummary, quote). */
let yahooSession = { cookie: "", crumb: "", exp: 0 };
let yahooSessionPromise = null;
let yahooSessionFailUntil = 0;

function extractCookies(res) {
  const cookies = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).filter(Boolean);
  if (!cookies.length) {
    const sc = res.headers.get("set-cookie");
    if (sc) cookies.push(sc.split(";")[0]);
  }
  return cookies;
}

async function refreshYahooSession() {
  let lastErr = new Error("Yahoo: sem sessão");
  const seeds = ["https://fc.yahoo.com", "https://finance.yahoo.com/quote/AAPL"];
  for (const seed of seeds) {
    try {
      const res = await fetch(seed, {
        headers: { "User-Agent": UA, Accept: "text/html,*/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      const cookies = extractCookies(res);
      if (!cookies.length) throw new Error(`Yahoo: sem cookie (${seed} -> ${res.status})`);
      const cookie = cookies.join("; ");
      for (const host of YH_HOSTS) {
        try {
          const crumbRes = await fetch(`https://${host}/v1/test/getcrumb`, {
            headers: { "User-Agent": UA, Cookie: cookie, Accept: "*/*" },
            signal: AbortSignal.timeout(10_000),
          });
          const crumb = (await crumbRes.text()).trim();
          if (crumbRes.ok && crumb && crumb.length <= 80 && !/[<{]|too many/i.test(crumb)) {
            yahooSession = { cookie, crumb, exp: Date.now() + 45 * 60 * 1000 };
            return yahooSession;
          }
          lastErr = new Error(`Yahoo: crumb inválido (${host} ${crumbRes.status})`);
        } catch (err) {
          lastErr = err;
        }
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function getYahooSession(force = false) {
  if (!force && yahooSession.crumb && yahooSession.exp > Date.now()) return yahooSession;
  if (yahooSessionPromise) return yahooSessionPromise;
  if (!force && yahooSessionFailUntil > Date.now()) throw new Error("Yahoo: sessão em pausa após falha");
  yahooSessionPromise = refreshYahooSession()
    .catch((err) => {
      yahooSession = { cookie: "", crumb: "", exp: 0 };
      yahooSessionFailUntil = Date.now() + 60_000;
      throw err;
    })
    .finally(() => {
      yahooSessionPromise = null;
    });
  return yahooSessionPromise;
}

function withCrumb(url, crumb) {
  if (!crumb) return url;
  return url.includes("?") ? `${url}&crumb=${encodeURIComponent(crumb)}` : `${url}?crumb=${encodeURIComponent(crumb)}`;
}

async function fetchJson(url, { auth = false } = {}) {
  const headers = { "User-Agent": UA, Accept: "application/json" };
  let session = null;
  if (auth) {
    session = await getYahooSession();
    headers.Cookie = session.cookie;
    url = withCrumb(url, session.crumb);
  }
  let res = await fetch(url, { headers, signal: AbortSignal.timeout(12_000) });
  if (auth && (res.status === 401 || res.status === 403)) {
    session = await getYahooSession(true);
    headers.Cookie = session.cookie;
    const bare = url.replace(/([?&])crumb=[^&]*/g, "").replace(/\?&/, "?").replace(/[?&]$/, "");
    url = withCrumb(bare, session.crumb);
    res = await fetch(url, { headers, signal: AbortSignal.timeout(12_000) });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Tenta query1 e depois query2. `path` começa em "/". */
async function fetchYahoo(path, opts) {
  let lastErr;
  for (const host of YH_HOSTS) {
    try {
      return await fetchJson(`https://${host}${path}`, opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

async function loadChart(symbol, range) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${range}`;
  const json = await fetchJson(url);
  const result = json.chart?.result?.[0];
  if (!result) throw new Error("sem gráfico");
  const meta = result.meta ?? {};
  const price = num(meta.regularMarketPrice);
  if (price == null || price <= 0) throw new Error("sem preço");
  const timestamps = result.timestamp ?? [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const bars = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    if (typeof close === "number" && Number.isFinite(close)) bars.push({ ts: timestamps[i], close });
  }
  return {
    price,
    currency: typeof meta.currency === "string" ? meta.currency : "USD",
    name: meta.shortName || meta.longName || symbol,
    exchange: meta.fullExchangeName || meta.exchangeName || "Global",
    quoteType: typeof meta.instrumentType === "string" ? meta.instrumentType : "",
    changePercent: num(meta.regularMarketChangePercent),
    gmtoffset: num(meta.gmtoffset) ?? 0,
    bars,
  };
}

function lastPoint(series) {
  if (!Array.isArray(series)) return null;
  for (let i = series.length - 1; i >= 0; i--) {
    const row = series[i];
    const raw = row?.reportedValue?.raw;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return { raw, asOf: typeof row.asOfDate === "string" ? row.asOfDate : null };
    }
  }
  return null;
}

function rawNum(obj) {
  if (obj == null) return null;
  if (typeof obj === "number" && Number.isFinite(obj)) return obj;
  if (typeof obj?.raw === "number" && Number.isFinite(obj.raw)) return obj.raw;
  if (typeof obj?.fmt === "string") {
    const n = parseFloat(obj.fmt.replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const EMPTY_FUND = { eps: null, epsAsOf: null, peReported: null, peAsOf: null, ter: null };

async function loadFundamentalsFromQuoteSummary(symbol) {
  const path =
    `/v10/finance/quoteSummary/${encodeURIComponent(symbol)}` +
    `?modules=defaultKeyStatistics,summaryDetail,financialData`;
  const json = await fetchYahoo(path, { auth: true });
  const result = json.quoteSummary?.result?.[0];
  if (!result) throw new Error("sem quoteSummary");
  const dks = result.defaultKeyStatistics ?? {};
  const sd = result.summaryDetail ?? {};
  const fd = result.financialData ?? {};

  const eps = rawNum(dks.trailingEps) ?? rawNum(fd.trailingEps) ?? rawNum(dks.epsTrailingTwelveMonths) ?? null;
  const peReported = rawNum(sd.trailingPE) ?? rawNum(dks.trailingPE) ?? rawNum(fd.trailingPE) ?? null;
  const ter = rawNum(dks.annualReportExpenseRatio);
  return {
    eps,
    epsAsOf: null,
    peReported: peReported != null && peReported > 0 ? peReported : null,
    peAsOf: null,
    ter: ter != null && ter > 0 ? Math.round(ter * 10000) / 100 : null,
  };
}

async function loadFundamentalsFromQuote(symbol) {
  const json = await fetchYahoo(`/v7/finance/quote?symbols=${encodeURIComponent(symbol)}`, { auth: true });
  const q = json.quoteResponse?.result?.[0];
  if (!q) throw new Error("sem quote");
  const eps = rawNum(q.epsTrailingTwelveMonths);
  const pe = rawNum(q.trailingPE);
  const ter = rawNum(q.annualReportExpenseRatio);
  return {
    eps,
    epsAsOf: null,
    peReported: pe != null && pe > 0 ? pe : null,
    peAsOf: null,
    ter: ter != null && ter > 0 ? Math.round(ter * 10000) / 100 : null,
  };
}

/** Não precisa de cookie/crumb, por isso funciona mesmo quando a sessão Yahoo falha. */
async function loadFundamentalsFromTimeseries(symbol) {
  const now = Math.floor(Date.now() / 1000);
  const start = now - 800 * 24 * 3600;
  const path =
    `/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}` +
    `?symbol=${encodeURIComponent(symbol)}&type=trailingDilutedEPS,trailingBasicEPS,trailingPeRatio,quarterlyDilutedEPS,quarterlyBasicEPS,annualReportExpenseRatio` +
    `&period1=${start}&period2=${now}`;
  const json = await fetchYahoo(path, { auth: false });
  const rows = json.timeseries?.result ?? [];
  let eps = null;
  let epsAsOf = null;
  let epsBasic = null;
  let epsBasicAsOf = null;
  let peReported = null;
  let peAsOf = null;
  let ter = null;
  for (const row of rows) {
    const type = row.meta?.type?.[0];
    if (type === "trailingDilutedEPS") {
      const point = lastPoint(row.trailingDilutedEPS);
      if (point) {
        eps = point.raw;
        epsAsOf = point.asOf;
      }
    }
    if (type === "trailingBasicEPS") {
      const point = lastPoint(row.trailingBasicEPS);
      if (point) {
        epsBasic = point.raw;
        epsBasicAsOf = point.asOf;
      }
    }
    if (type === "trailingPeRatio") {
      const point = lastPoint(row.trailingPeRatio);
      if (point) {
        peReported = point.raw;
        peAsOf = point.asOf;
      }
    }
    if (type === "annualReportExpenseRatio") {
      const point = lastPoint(row.annualReportExpenseRatio);
      if (point && point.raw > 0) ter = Math.round(point.raw * 10000) / 100;
    }
  }
  if (eps == null && epsBasic != null) {
    eps = epsBasic;
    epsAsOf = epsBasicAsOf;
  }
  // Sem EPS "trailing": somar os 4 últimos trimestres
  if (eps == null) {
    for (const type of ["quarterlyDilutedEPS", "quarterlyBasicEPS"]) {
      const row = rows.find((r) => r.meta?.type?.[0] === type);
      const pts = (row?.[type] ?? [])
        .filter((x) => typeof x?.reportedValue?.raw === "number" && typeof x.asOfDate === "string")
        .sort((a, b) => a.asOfDate.localeCompare(b.asOfDate));
      if (pts.length >= 4) {
        const last4 = pts.slice(-4);
        eps = last4.reduce((sum, x) => sum + x.reportedValue.raw, 0);
        epsAsOf = last4[3].asOfDate;
        break;
      }
    }
  }
  return {
    eps,
    epsAsOf,
    peReported: peReported != null && peReported > 0 ? peReported : null,
    peAsOf,
    ter,
    _rows: rows.map((r) => {
      const t = r.meta?.type?.[0];
      return { type: t, points: Array.isArray(r[t]) ? r[t].length : 0 };
    }),
  };
}

/** Lê o P/E diretamente da página pública do Yahoo (não usa crumb). */
async function loadFundamentalsFromPage(symbol) {
  const { status, text: html } = await fetchText(`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/key-statistics/`, {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "en-US,en;q=0.9",
  });
  if (status !== 200) throw new Error(`página HTTP ${status}`);
  const grab = (name) => {
    const re = new RegExp(`[\\\\]*"${name}[\\\\]*"\\s*:\\s*\\{\\s*[\\\\]*"raw[\\\\]*"\\s*:\\s*(-?[0-9.]+(?:[eE][+-]?[0-9]+)?)`);
    const m = html.match(re);
    return m ? Number(m[1]) : null;
  };
  const pe = grab("trailingPE");
  const eps = grab("trailingEps") ?? grab("epsTrailingTwelveMonths");
  const ter = grab("annualReportExpenseRatio");
  if (pe == null && eps == null) {
    throw new Error(`página sem P/E (${html.length} bytes${/consent/i.test(html) ? ", pede consentimento" : ""})`);
  }
  return {
    eps,
    epsAsOf: null,
    peReported: pe != null && pe > 0 ? pe : null,
    peAsOf: null,
    ter: ter != null && ter > 0 ? Math.round(ter * 10000) / 100 : null,
  };
}

/** Yahoo -> código de bolsa do Google Finance */
const GOOGLE_EXCH = {
  NS: "NSE", BO: "BOM", LS: "ELI", SA: "BVMF", PA: "EPA", AS: "AMS", MI: "BIT", DE: "ETR", F: "FRA",
  L: "LON", T: "TYO", HK: "HKG", SW: "SWX", ST: "STO", CO: "CPH", OL: "OSL", MC: "BME", BR: "EBR",
  TO: "TSE", V: "CVE", AX: "ASX", HE: "HEL", VI: "VIE", IR: "ISE", SI: "SGX", KS: "KRX", TW: "TPE",
  SS: "SHA", SZ: "SHE", MX: "BMV", JO: "JSE", TA: "TLV",
};

function parseNumber(text) {
  const t = String(text ?? "").replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  if (!t || t === "-" || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** GET por https com limite de cabeçalhos alto (o Yahoo devolve cabeçalhos enormes). */
function fetchText(url, headers = {}, redirects = 3) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        headers: { "Accept-Encoding": "identity", ...headers },
        maxHeaderSize: 1024 * 1024,
        timeout: 15_000,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
          res.resume();
          return resolve(fetchText(new URL(res.headers.location, url).href, headers, redirects - 1));
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

async function googleFinancePe(code) {
  const { status, text: html } = await fetchText(`https://www.google.com/finance/quote/${encodeURIComponent(code)}?hl=en&gl=US`, {
    "User-Agent": UA,
    Accept: "text/html",
    "Accept-Language": "en-US,en;q=0.9",
    Cookie: "CONSENT=PENDING+987; SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmRlIAEaBgiAo_CmBg",
  });
  const title = (html.match(/<title>([^<]{0,80})/i)?.[1] ?? "").trim();
  if (status !== 200) throw new Error(`${code} HTTP ${status} "${title}"`);
  const idx = html.indexOf("P/E ratio");
  if (idx < 0) throw new Error(`${code}: sem campo P/E ("${title}", ${html.length} bytes)`);
  const chunk = html.slice(idx, idx + 2500);
  const m = chunk.match(/>\s*(-?[0-9][0-9,]*(?:\.[0-9]+)?)\s*</);
  return m ? parseNumber(m[1]) : null; // null = Google mostra "—" (prejuízo / ETF)
}

async function loadFundamentalsFromGoogle(symbol) {
  const dot = symbol.lastIndexOf(".");
  const suffix = dot > 0 ? symbol.slice(dot + 1) : "";
  let codes;
  if (suffix) {
    const exch = GOOGLE_EXCH[suffix];
    if (!exch) throw new Error(`Google: bolsa .${suffix} não mapeada`);
    codes = [`${symbol.slice(0, dot).replace(/-/g, ".")}:${exch}`];
  } else {
    const base = symbol.replace(/-/g, ".");
    codes = [`${base}:NASDAQ`, `${base}:NYSE`, `${base}:NYSEARCA`];
  }
  const errors = [];
  for (const code of codes) {
    try {
      const pe = await googleFinancePe(code);
      return { eps: null, epsAsOf: null, peReported: pe != null && pe > 0 ? pe : null, peAsOf: null, ter: null };
    } catch (err) {
      errors.push(errMsg(err));
    }
  }
  throw new Error("Google: " + errors.join(" | "));
}

async function nasdaqGet(path) {
  const { status, text } = await fetchText(`https://api.nasdaq.com${path}`, {
    "User-Agent": UA,
    Accept: "application/json, text/plain, */*",
    Origin: "https://www.nasdaq.com",
    Referer: "https://www.nasdaq.com/",
  });
  if (status !== 200) throw new Error(`Nasdaq HTTP ${status}`);
  return JSON.parse(text);
}

async function loadFundamentalsFromNasdaq(symbol) {
  if (symbol.includes(".") || symbol.includes("=") || symbol.startsWith("^")) throw new Error("Nasdaq: só ações dos EUA");
  const sym = encodeURIComponent(symbol);
  let pe = null;
  let eps = null;
  let found = false;
  let keys = "";

  try {
    const json = await nasdaqGet(`/api/quote/${sym}/summary?assetclass=stocks`);
    const data = json?.data?.summaryData;
    if (data && typeof data === "object") {
      keys = Object.keys(data).join(",");
      for (const [key, item] of Object.entries(data)) {
        const label = `${key} ${item?.label ?? ""}`;
        if (/p\/?e.?ratio/i.test(label) && !/forward/i.test(label)) {
          found = true;
          pe = parseNumber(item?.value);
        }
        if (/earnings.?per.?share|^eps/i.test(label) && !/forward/i.test(label)) {
          found = true;
          eps = parseNumber(item?.value);
        }
      }
    }
  } catch (err) {
    keys = `summary: ${errMsg(err)}`;
  }

  // Alternativa: EPS dos últimos 4 trimestres reportados
  if (pe == null && eps == null) {
    try {
      const json = await nasdaqGet(`/api/company/${sym}/earnings-surprise`);
      const rows = json?.data?.earningsSurpriseTable?.rows ?? [];
      const vals = rows.map((r) => parseNumber(r?.eps)).filter((v) => v != null).slice(0, 4);
      if (vals.length === 4) {
        eps = vals.reduce((a, b) => a + b, 0);
        found = true;
      }
    } catch (err) {
      keys += ` | earnings: ${errMsg(err)}`;
    }
  }

  if (!found) throw new Error(`Nasdaq: sem P/E nem EPS (${keys.slice(0, 200)})`);
  return { eps, epsAsOf: null, peReported: pe != null && pe > 0 ? pe : null, peAsOf: null, ter: null };
}

const FUND_SOURCES = [
  ["timeseries", loadFundamentalsFromTimeseries],
  ["quoteSummary", loadFundamentalsFromQuoteSummary],
  ["quote", loadFundamentalsFromQuote],
  ["nasdaq", loadFundamentalsFromNasdaq],
  ["google", loadFundamentalsFromGoogle],
  ["page", loadFundamentalsFromPage],
];

/**
 * Tenta várias fontes do Yahoo. Só lança erro se TODAS falharem
 * (assim uma falha temporária nunca fica em cache durante 6 horas).
 */
async function loadFundamentals(symbol) {
  const errors = [];
  let confirmedEmpty = false;
  let ter = null;
  for (const [name, fn] of FUND_SOURCES) {
    try {
      const r = await fn(symbol);
      if (r.ter != null && ter == null) ter = r.ter;
      if (r.peReported != null || r.eps != null) {
        return { eps: r.eps, epsAsOf: r.epsAsOf, peReported: r.peReported, peAsOf: r.peAsOf, ter: r.ter ?? ter };
      }
      // Uma resposta vazia só é "legítima" (ETF, prejuízo) se vier de uma fonte completa;
      // o timeseries vazio pode ser só bloqueio, por isso não conta.
      if (name !== "timeseries") confirmedEmpty = true;
    } catch (err) {
      const msg = errMsg(err);
      errors.push(`${name}: ${msg}`);
      console.error(`[fund:${name}] ${symbol}`, msg);
    }
  }
  if (!confirmedEmpty) throw new Error(errors.join(" | ") || "sem dados");
  return { ...EMPTY_FUND, ter };
}

const fundFailUntil = new Map();

function getFundamentals(symbol) {
  const until = fundFailUntil.get(symbol);
  if (until && until > Date.now()) return Promise.resolve(EMPTY_FUND);
  return cached(`fund:${symbol}`, FUND_TTL, () => loadFundamentals(symbol)).catch((err) => {
    fundFailUntil.set(symbol, Date.now() + 90_000); // tenta de novo daqui a 90 s
    console.error(`[fund] ${symbol} falhou`, errMsg(err));
    return EMPTY_FUND;
  });
}

function utcDate(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function closeOnOrBefore(bars, date) {
  let best = null;
  for (const bar of bars) {
    if (utcDate(bar.ts) <= date) best = bar.close;
    else break;
  }
  return best;
}

function closeAtOrBeforeTs(bars, target) {
  let best = null;
  for (const bar of bars) {
    if (bar.ts <= target) best = bar.close;
    else break;
  }
  return best;
}

function windowReturn(price, bars, days) {
  if (bars.length < 2) return null;
  const target = bars[bars.length - 1].ts - days * 86400;
  if (bars[0].ts > target + 21 * 86400) return null;
  const past = closeAtOrBeforeTs(bars, target);
  if (past == null || past === 0) return null;
  return ((price - past) / past) * 100;
}

function ytdReturn(price, bars, gmtoffset) {
  if (!bars.length) return null;
  const last = bars[bars.length - 1].ts;
  const year = new Date((last + gmtoffset) * 1000).getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1) / 1000 - gmtoffset;
  const first = bars.find((bar) => bar.ts >= yearStart);
  if (!first || first.close === 0) return null;
  return ((price - first.close) / first.close) * 100;
}

function chooseLivePe(price, eps, peReported, closeOnReport) {
  const fromEps = eps != null && Math.abs(eps) > 1e-6 ? price / eps : null;
  const fromAnchor =
    peReported != null && closeOnReport != null && closeOnReport > 0
      ? peReported * (price / closeOnReport)
      : null;
  if (fromEps != null && fromAnchor != null && fromAnchor !== 0) {
    const ratio = fromEps / fromAnchor;
    if (ratio > 1.35 || ratio < 1 / 1.35) return { pe: fromAnchor, live: true, method: "anchor" };
    return { pe: fromEps, live: true, method: "eps" };
  }
  if (fromEps != null) return { pe: fromEps, live: true, method: "eps" };
  if (fromAnchor != null) return { pe: fromAnchor, live: true, method: "anchor" };
  if (peReported != null) return { pe: peReported, live: false, method: "reported" };
  return { pe: null, live: false, method: "none" };
}

function sectorOf(symbol, name) {
  const s = `${symbol} ${name}`.toUpperCase();
  if (/(NVDA|TCS|INFY|AAPL|MSFT|ASML|GOOGL|META|AMD)/.test(s)) return "Tecnologia";
  if (/(GALP|PETR|RELIANCE|SHEL|XOM|BP\b)/.test(s)) return "Energia";
  if (/(EDP|ENEL|ENGIE|IBER)/.test(s)) return "Utilidades Públicas";
  if (/(PG|KO\b|PEP|ULVR|\bUL\b|BEI|JNJ|NESN)/.test(s)) return "Consumo Defensivo";
  if (/(AMZN|TSLA|NKE|WHR)/.test(s)) return "Consumo Cíclico";
  if (/(JPM|BAC|BNP|HDB|HSBA)/.test(s)) return "Serviços Financeiros";
  if (/(PFE|AZN|LLY|NOVO)/.test(s)) return "Saúde";
  if (/(ETF|UCITS|ISHARES|VANGUARD|AMUNDI|XTRACKERS|SPDR)/.test(s)) return "ETF / Fundo";
  return "Geral";
}

function round2(value) {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

async function rateToEur(currency) {
  const code = currency.toUpperCase();
  if (code === "EUR") return 1;
  return cached(`fx:${code}`, FX_TTL, async () => {
    try {
      const chart = await loadChart(`${code}EUR=X`, "5d");
      return chart.price;
    } catch {
      return FX_FALLBACK[code] ?? 1;
    }
  });
}

async function getQuote(symbol) {
  const [chart, fund] = await Promise.all([
    cached(`chart:${symbol}`, CHART_TTL, () => loadChart(symbol, "5y")),
    getFundamentals(symbol),
  ]);
  const closeOnReport = fund.peAsOf ? closeOnOrBefore(chart.bars, fund.peAsOf) : null;
  const chosen = chooseLivePe(chart.price, fund.eps, fund.peReported, closeOnReport);
  const rate = await rateToEur(chart.currency);
  const sector = sectorOf(symbol, chart.name);
  const day =
    chart.changePercent != null
      ? chart.changePercent
      : chart.bars.length >= 2
        ? ((chart.price - chart.bars[chart.bars.length - 2].close) / chart.bars[chart.bars.length - 2].close) * 100
        : null;
  const spark = chart.bars.slice(-22).map((bar) => Math.round(bar.close * rate * 100) / 100);
  if (spark.length) spark[spark.length - 1] = Math.round(chart.price * rate * 100) / 100;
  return {
    ticker: symbol,
    name: chart.name,
    market: chart.exchange,
    quoteType: chart.quoteType,
    sector,
    origCurrency: chart.currency,
    origPrice: round2(chart.price) ?? chart.price,
    price: round2(chart.price * rate) ?? chart.price * rate,
    ret1D: round2(day),
    ret1W: round2(windowReturn(chart.price, chart.bars, 7)),
    ret1M: round2(windowReturn(chart.price, chart.bars, 30)),
    ret3M: round2(windowReturn(chart.price, chart.bars, 91)),
    ret6M: round2(windowReturn(chart.price, chart.bars, 182)),
    ret1Y: round2(windowReturn(chart.price, chart.bars, 365)),
    retYTD: round2(ytdReturn(chart.price, chart.bars, chart.gmtoffset)),
    ret3Y: round2(windowReturn(chart.price, chart.bars, 365 * 3)),
    ret5Y: round2(windowReturn(chart.price, chart.bars, 365 * 5)),
    pe: round2(chosen.pe),
    peReported: round2(fund.peReported),
    peLive: chosen.live,
    peMethod: chosen.method,
    eps: fund.eps != null ? Math.round(fund.eps * 1000) / 1000 : null,
    epsAsOf: fund.epsAsOf,
    peAsOf: fund.peAsOf,
    ter: fund.ter ?? null,
    isTech: sector === "Tecnologia",
    spark,
    updatedAt: Date.now(),
  };
}

async function searchSymbols(query) {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}`;
  const json = await fetchJson(url);
  return (json.quotes ?? [])
    .filter((item) => typeof item.symbol === "string")
    .slice(0, 8)
    .map((item) => ({
      symbol: String(item.symbol),
      name: String(item.shortname || item.longname || item.symbol),
      exch: String(item.exchange || ""),
      type: String(item.quoteType || ""),
    }));
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

function sendJson(res, body, status = 200) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function handleQuote(url, res) {
  const raw = url.searchParams.get("symbols") ?? url.searchParams.get("symbol") ?? "";
  const symbols = [...new Set(raw.split(",").map((part) => part.trim().toUpperCase()).filter(Boolean))].slice(0, 12);
  if (!symbols.length) return sendJson(res, { error: "Símbolo em falta." }, 400);
  if (symbols.some((symbol) => !SYMBOL.test(symbol))) return sendJson(res, { error: "Símbolo inválido." }, 400);
  const single = !url.searchParams.get("symbols");
  const results = await mapPool(symbols, 4, async (symbol) => {
    try {
      return { ok: true, quote: await getQuote(symbol) };
    } catch (error) {
      console.error(`[quote] ${symbol}`, error instanceof Error ? error.message : error);
      return { ok: false, symbol, error: "Sem cotação para este símbolo." };
    }
  });
  if (single) {
    const first = results[0];
    if (!first.ok) return sendJson(res, { error: first.error }, 404);
    return sendJson(res, first.quote);
  }
  return sendJson(res, {
    quotes: results.flatMap((result) => (result.ok ? [result.quote] : [])),
    errors: results.flatMap((result) => (result.ok ? [] : [{ symbol: result.symbol, error: result.error }])),
  });
}

async function handleSearch(url, res) {
  const query = (url.searchParams.get("q") ?? "").replace(/[^\p{L}\p{N} .&-]/gu, "").trim();
  if (query.length < 2 || query.length > 40) return sendJson(res, []);
  try {
    return sendJson(res, await searchSymbols(query));
  } catch (error) {
    console.error("[search]", error instanceof Error ? error.message : error);
    return sendJson(res, []);
  }
}

async function handleDebug(url, res) {
  const symbol = (url.searchParams.get("symbol") ?? "AAPL").trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return sendJson(res, { error: "Símbolo inválido." }, 400);
  const out = { symbol, node: process.version, sources: {} };
  try {
    const s = await getYahooSession();
    out.session = { ok: true, crumbLength: s.crumb.length };
  } catch (err) {
    out.session = { ok: false, error: errMsg(err) };
  }
  for (const [name, fn] of FUND_SOURCES) {
    try {
      out.sources[name] = { ok: true, data: await fn(symbol) };
    } catch (err) {
      out.sources[name] = { ok: false, error: errMsg(err) };
    }
  }
  return sendJson(res, out);
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function handleStatic(pathname, res) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = normalize(join(publicDir, rel));
  if (!file.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Não encontrado");
  }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (req.method === "GET" && url.pathname === "/api/quote") return await handleQuote(url, res);
    if (req.method === "GET" && url.pathname === "/api/search") return await handleSearch(url, res);
    if (req.method === "GET" && url.pathname === "/api/debug") return await handleDebug(url, res);
    if (req.method === "GET") return await handleStatic(url.pathname, res);
    res.writeHead(405);
    res.end("Method not allowed");
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendJson(res, { error: "Erro interno." }, 500);
  }
}).listen(PORT, "0.0.0.0", () => {
  console.log(`Alentejano Analista a escutar na porta ${PORT}`);
});