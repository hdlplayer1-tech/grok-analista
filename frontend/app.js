const BASE = ["RELIANCE.NS", "TCS.NS", "GALP.LS", "EDP.LS", "PETR4.SA", "NVDA"];
const PROFILES = ["HDL", "Buffett", "Graham", "Simons", "Burry", "Dalio"];
const COPY = {
  HDL: "Queda de 1 ano ≥ 30% e P/E < 25 (tecnologia) ou < 15.",
  Buffett: "P/E < 20 e queda de 1 ano inferior a 20%.",
  Graham: "P/E < 15 e cotação abaixo de há um ano.",
  Simons: "Variação positiva no dia ou no mês.",
  Burry: "Queda de 1 ano ≥ 25% e P/E < 18.",
  Dalio: "P/E < 22 em setor defensivo, ou ano resiliente.",
};

const GICS_SECTORS = [
  "Energia",
  "Materiais",
  "Indústria",
  "Consumo Discricionário",
  "Consumo Básico",
  "Saúde",
  "Financeiro",
  "Tecnologias de Informação",
  "Serviços de Comunicação",
  "Utilidades",
  "Imobiliário",
];

const CHART_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#84cc16",
  "#14b8a6",
  "#a855f7",
  "#ef4444",
  "#64748b",
];

let quotes = {};
let watchlist = JSON.parse(localStorage.getItem("aa_watchlist_v7") || "null") || ["RELIANCE.NS", "GALP.LS", "NVDA", "PETR4.SA"];
let recent = JSON.parse(localStorage.getItem("aa_recent_v1") || "null") || [];
let profile = "HDL";
let overrides = {};
let footer = "HDL";

function esc(value) {
  return String(value)
    .replace(/&/g, "\u0026amp;")
    .replace(/</g, "\u0026lt;")
    .replace(/>/g, "\u0026gt;")
    .replace(/"/g, "\u0026quot;")
    .replace(/'/g, "\u0026#39;");
}
function money(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function pct(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return sign + n.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
}
function tone(n) {
  if (n == null) return "";
  return n >= 0 ? "positive" : "negative";
}
function peOk(pe, max) {
  return pe != null && pe > 0 && pe < max;
}
function fmtRet(v) {
  return v == null ? "n/d" : pct(v);
}

function evaluateSignal(stock, prof) {
  const pe = stock.pe;
  const y = stock.ret1Y;
  const limit = stock.isTech ? 25 : 15;
  if (prof === "HDL") {
    const pass = y != null && y <= -30 && peOk(pe, limit);
    return { pass, text: pass ? "APROVADO HDL" : "REPROVADO HDL", detail: `1 ano ${fmtRet(y)} · P/E ${money(pe)} (< ${limit})` };
  }
  if (prof === "Buffett") {
    const pass = peOk(pe, 20) && y != null && y > -20;
    return { pass, text: pass ? "APROVADO BUFFETT" : "REPROVADO BUFFETT", detail: `P/E ${money(pe)} (< 20) · 1 ano ${fmtRet(y)}` };
  }
  if (prof === "Graham") {
    const pass = peOk(pe, 15) && y != null && y < 0;
    return { pass, text: pass ? "APROVADO GRAHAM" : "REPROVADO GRAHAM", detail: `P/E ${money(pe)} (< 15) · 1 ano ${fmtRet(y)}` };
  }
  if (prof === "Simons") {
    const pass = (stock.ret1D != null && stock.ret1D > 0) || (stock.ret1M != null && stock.ret1M > 0);
    return { pass, text: pass ? "COMPRA QUANT" : "NEUTRO QUANT", detail: `1D ${fmtRet(stock.ret1D)} · 1M ${fmtRet(stock.ret1M)}` };
  }
  if (prof === "Burry") {
    const pass = y != null && y <= -25 && peOk(pe, 18);
    return { pass, text: pass ? "APROVADO BURRY" : "REPROVADO BURRY", detail: `1 ano ${fmtRet(y)} · P/E ${money(pe)} (< 18)` };
  }
  const sector = stock.sector || "";
  const defensive = /Energia|Utilidades|Consumo/.test(sector);
  const pass = peOk(pe, 22) && (defensive || (y != null && y > -10));
  return { pass, text: pass ? "APROVADO DALIO" : "REPROVADO DALIO", detail: `${sector} · P/E ${money(pe)} (< 22)` };
}

function peHtml(stock) {
  if (stock.pe == null) return `<span class="text-zinc-500">N/A</span>`;
  let note = "publicado";
  let title = "Último P/E publicado";
  if (stock.peLive && stock.peMethod === "eps" && stock.eps != null) {
    note = "ao vivo";
    title = `P/E = ${stock.origPrice} ${stock.origCurrency} ÷ EPS ${stock.eps} (12 meses${stock.epsAsOf ? ", " + stock.epsAsOf : ""})`;
  } else if (stock.peLive) {
    note = "ao vivo";
    title = `P/E publicado${stock.peAsOf ? " em " + stock.peAsOf : ""} ajustado ao preço atual`;
  }
  return `<div title="${title}"><div class="font-semibold text-white">${money(stock.pe)}</div><div class="text-[10px] text-rose-400">${note}</div></div>`;
}

function spark(points) {
  if (!points || points.length < 2) return "";
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 80;
  const h = 24;
  const d = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = points[points.length - 1] >= points[0];
  return `<svg width="${w}" height="${h}"><polyline fill="none" stroke="${up ? "#4ade80" : "#ef4444"}" stroke-width="2" points="${d}"/></svg>`;
}

function screenerTickers() {
  return recent.length ? recent.slice(0, 10) : BASE.slice();
}

async function refresh(symbols) {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  if (!unique.length) return;
  const res = await fetch("/api/quote?symbols=" + encodeURIComponent(unique.join(",")));
  if (!res.ok) throw new Error("falha");
  const body = await res.json();
  for (const quote of body.quotes || []) quotes[quote.ticker] = quote;
  const missing = (body.errors || []).map((e) => e.symbol);
  const err = document.getElementById("loadError");
  if (err) {
    err.textContent = missing.length ? "Sem dados para " + missing.join(", ") : "";
    err.classList.toggle("hidden", !missing.length);
  }
  const clock = document.getElementById("clock");
  if (clock) clock.textContent = "atualizado " + new Date().toLocaleTimeString("pt-PT");
  renderScreenerTable();
  renderWatchlistTable();
  renderPortfolio();
}

document.addEventListener("DOMContentLoaded", () => {
  const portfolioTickers = portfolio.map((p) => p.ticker);
  refresh([...screenerTickers(), ...watchlist, ...portfolioTickers]).catch(() => {
    const err = document.getElementById("loadError");
    if (err) {
      err.textContent = "Não foi possível obter cotações.";
      err.classList.remove("hidden");
    }
  });
  setInterval(() => {
    if (document.hidden) return;
    const pTickers = portfolio.map((p) => p.ticker);
    refresh([...screenerTickers(), ...watchlist, ...pTickers]).catch(() => {});
  }, 30000);
  injectFooter();
  renderPortfolio();
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-gics-bubble-wrap]")) {
    if (activeGicsSectorBubble !== null) {
      activeGicsSectorBubble = null;
      renderPortfolio();
    }
  }
});

let searchTimeout;
function handleSearchInput(e) {
  clearTimeout(searchTimeout);
  const query = e.target.value.trim();
  const dropdown = document.getElementById("searchResultsDropdown");
  if (query.length < 2) {
    dropdown.classList.add("hidden");
    return;
  }
  searchTimeout = setTimeout(async () => {
    const res = await fetch("/api/search?q=" + encodeURIComponent(query));
    const data = await res.json();
    if (!data.length) {
      dropdown.classList.add("hidden");
      return;
    }
    dropdown.innerHTML = data
      .filter((item) => /^[A-Z0-9.^=-]{1,24}$/i.test(item.symbol))
      .map(
        (item) =>
          `<button type="button" onclick="selectStock('${esc(item.symbol)}')" class="w-full text-left p-3 hover:bg-red-950/50 cursor-pointer flex justify-between border-b border-zinc-800"><div><span class="font-bold text-white text-sm">${esc(item.symbol)}</span><span class="text-xs text-zinc-400 block">${esc(item.name)}</span></div><span class="text-[10px] bg-red-950 text-rose-300 border border-red-800/60 px-2 py-1 rounded">${esc(item.exch)}</span></button>`,
      )
      .join("");
    dropdown.classList.remove("hidden");
  }, 280);
}

async function selectStock(symbol) {
  document.getElementById("searchResultsDropdown").classList.add("hidden");
  document.getElementById("searchInput").value = "";
  recent = [symbol, ...recent.filter((s) => s !== symbol)].slice(0, 10);
  localStorage.setItem("aa_recent_v1", JSON.stringify(recent));
  await refresh([symbol]);
}

function switchTab(tabName) {
  document.querySelectorAll(".tab-content").forEach((el) => el.classList.remove("active"));
  const a = document.getElementById("tabBtnScreener");
  const b = document.getElementById("tabBtnWatchlist");
  const c = document.getElementById("tabBtnPortfolio");
  const modelsBar = document.getElementById("globalModelsBar");

  const inactiveTabClass = "px-4 py-2 rounded-lg font-bold text-sm transition text-zinc-400 hover:text-white hover:bg-zinc-900";
  const activeTabClass = "px-4 py-2 rounded-lg font-bold text-sm transition bg-red-800 text-white border border-red-600/70 shadow-lg shadow-red-950/60";

  a.className = inactiveTabClass;
  b.className = inactiveTabClass;
  c.className = inactiveTabClass;

  if (tabName === "screener") {
    document.getElementById("tabScreener").classList.add("active");
    a.className = activeTabClass;
    if (modelsBar) modelsBar.classList.remove("hidden");
  } else if (tabName === "watchlist") {
    document.getElementById("tabWatchlist").classList.add("active");
    b.className = activeTabClass;
    if (modelsBar) modelsBar.classList.remove("hidden");
    renderWatchlistTable();
  } else if (tabName === "portfolio") {
    document.getElementById("tabPortfolio").classList.add("active");
    c.className = activeTabClass;
    if (modelsBar) modelsBar.classList.add("hidden");
    renderPortfolio();
  }
}

function setGlobalProfile(next) {
  profile = next;
  PROFILES.forEach((p) => {
    const btn = document.getElementById("btn-" + p);
    if (!btn) return;
    btn.className =
      p === next
        ? "p-3 rounded-lg border text-center font-bold transition border-red-500 bg-red-950/70 text-rose-300 text-xs shadow"
        : "p-3 rounded-lg border text-center font-bold transition border-zinc-800 bg-zinc-900 text-zinc-300 text-xs hover:border-red-900/80";
  });
  const badgeScr = document.getElementById("activeProfileBadgeScreener");
  const badgeWatch = document.getElementById("activeProfileBadgeWatchlist");
  if (badgeScr) badgeScr.textContent = "Analista: " + next;
  if (badgeWatch) badgeWatch.textContent = "Analista: " + next;
  renderScreenerTable();
  renderWatchlistTable();
}

function changeStockAnalyst(ticker, next) {
  overrides[ticker] = next;
  renderScreenerTable();
  renderWatchlistTable();
}

function toggleWatchlist(ticker) {
  watchlist = watchlist.includes(ticker) ? watchlist.filter((t) => t !== ticker) : [...watchlist, ticker];
  localStorage.setItem("aa_watchlist_v7", JSON.stringify(watchlist));
  if (!quotes[ticker]) refresh([ticker]);
  else {
    renderScreenerTable();
    renderWatchlistTable();
  }
}

function signalCell(stock) {
  const used = overrides[stock.ticker] || profile;
  const signal = evaluateSignal(stock, used);
  return `<div class="space-y-1"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${signal.pass ? "badge-pass" : "badge-fail"}" title="${signal.detail}">${signal.text}</span><div class="text-[10px] text-zinc-400 max-w-[220px]">${signal.detail}</div><select onchange="changeStockAnalyst('${stock.ticker}', this.value)" class="bg-black border border-zinc-700 text-[10px] text-zinc-200 rounded px-1 py-0.5 focus:outline-none focus:border-red-600">${PROFILES.map((p) => `<option value="${p}" ${used === p ? "selected" : ""}>${p}</option>`).join("")}</select></div>`;
}

function renderScreenerTable() {
  const tbody = document.getElementById("screenerTableBody");
  tbody.innerHTML = screenerTickers()
    .map((ticker) => {
      const stock = quotes[ticker];
      if (!stock) return `<tr><td class="p-3 text-zinc-500" colspan="10">${ticker} · a carregar</td></tr>`;
      const starred = watchlist.includes(ticker);
      return `<tr class="hover:bg-red-950/25 border-b border-zinc-900">
        <td class="p-3 text-center"><button onclick="toggleWatchlist('${ticker}')" class="text-lg ${starred ? "text-amber-400" : "text-zinc-600 hover:text-amber-300"}">★</button></td>
        <td class="p-3 font-bold text-white">${stock.ticker}<span class="block text-xs font-normal text-zinc-400">${stock.name}</span></td>
        <td class="p-3 text-xs text-zinc-300">${stock.market}</td>
        <td class="p-3 text-xs text-rose-400">${stock.sector}</td>
        <td class="p-3 font-semibold text-emerald-400">€${money(stock.price)}</td>
        <td class="p-3 text-xs text-zinc-400">${money(stock.origPrice)} ${stock.origCurrency}</td>
        <td class="p-3 font-bold ${tone(stock.ret1D)}">${pct(stock.ret1D)}</td>
        <td class="p-3">${peHtml(stock)}</td>
        <td class="p-3">${spark(stock.spark)}</td>
        <td class="p-3">${signalCell(stock)}</td>
      </tr>`;
    })
    .join("");
}

function renderWatchlistTable() {
  const tbody = document.getElementById("watchlistTableBody");
  const empty = document.getElementById("watchlistEmptyState");
  const wrap = document.getElementById("watchlistTableWrapper");
  document.getElementById("watchlistCountBadge").textContent = watchlist.length;
  if (!watchlist.length) {
    empty.classList.remove("hidden");
    wrap.classList.add("hidden");
    tbody.innerHTML = "";
    return;
  }
  empty.classList.add("hidden");
  wrap.classList.remove("hidden");
  tbody.innerHTML = watchlist
    .map((ticker) => {
      const stock = quotes[ticker];
      if (!stock) return `<tr><td class="p-3 text-zinc-500" colspan="12">${ticker} · a carregar</td></tr>`;
      return `<tr class="hover:bg-red-950/25 border-b border-zinc-900">
        <td class="p-3"><button onclick="toggleWatchlist('${ticker}')" class="text-amber-400">★</button></td>
        <td class="p-3 font-bold text-white">${stock.ticker}<span class="block text-xs font-normal text-zinc-400">${stock.name}</span></td>
        <td class="p-3 text-emerald-400">€${money(stock.price)}</td>
        <td class="p-3">${peHtml(stock)}</td>
        <td class="p-3 text-xs ${tone(stock.ret1D)}">${pct(stock.ret1D)}</td>
        <td class="p-3 text-xs ${tone(stock.ret1W)}">${pct(stock.ret1W)}</td>
        <td class="p-3 text-xs ${tone(stock.ret1M)}">${pct(stock.ret1M)}</td>
        <td class="p-3 text-xs ${tone(stock.ret1Y)}">${pct(stock.ret1Y)}</td>
        <td class="p-3 text-xs ${tone(stock.ret3Y)}">${pct(stock.ret3Y)}</td>
        <td class="p-3 text-xs ${tone(stock.ret5Y)}">${pct(stock.ret5Y)}</td>
        <td class="p-3 text-xs ${tone(stock.retYTD)}">${pct(stock.retYTD)}</td>
        <td class="p-3">${signalCell(stock)}</td>
      </tr>`;
    })
    .join("");
}

function injectFooter() {
  const html = `<div class="card p-4"><h3 class="text-xs font-bold text-rose-300/90 uppercase mb-3">Modelos</h3><div class="flex flex-wrap gap-2 mb-3">${PROFILES.map((p) => `<button onclick="selectFooter('${p}')" class="px-3 py-2 rounded-lg text-xs font-bold border transition ${footer === p ? "bg-red-800 border-red-500 text-white" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-red-900"}">${p}</button>`).join("")}</div><p id="footerCopy" class="text-xs text-zinc-300">${COPY[footer]}</p></div>`;
  document.querySelectorAll(".analyst-footer-bar").forEach((el) => el.remove());
  for (const id of ["tabScreener", "tabWatchlist"]) {
    const div = document.createElement("div");
    div.className = "analyst-footer-bar";
    div.innerHTML = html;
    document.getElementById(id).appendChild(div);
  }
}
function selectFooter(p) {
  footer = p;
  injectFooter();
}

/* ============================================================================
   SEPARADOR PORTEFÓLIO — SETORES GICS, GRÁFICOS CIRCULARES E ANALISTAS
   ============================================================================ */

const ASSET_TYPES = [
  { id: "stock", label: "Ação individual", isStock: true, isEtf: false },
  { id: "etf_broad", label: "ETF de ações", isStock: false, isEtf: true },
  { id: "etf_bond", label: "ETF de obrigações", isStock: false, isEtf: true },
  { id: "etf_thematic", label: "ETF temático / setorial", isStock: false, isEtf: true },
  { id: "etf_gold", label: "ETC Ouro / matérias-primas", isStock: false, isEtf: true },
  { id: "crypto", label: "Cripto / especulativo", isStock: false, isEtf: false },
  { id: "cash", label: "Liquidez / mercado monetário", isStock: false, isEtf: false },
];

const PORTFOLIO_ANALYSTS = [
  {
    id: "buffett",
    name: "Warren Buffett",
    tagline: "Qualidade, vantagens competitivas (moats) e múltiplos P/E comportáveis.",
    weights: [
      { key: "qualityConcentration", label: "Foco e peso das empresas", weight: 35 },
      { key: "valuationPe", label: "Rácio P/E comportável", weight: 25 },
      { key: "sectorSpread", label: "Diversificação setorial", weight: 25 },
      { key: "lowSpec", label: "Ausência de especulação", weight: 15 },
    ],
  },
  {
    id: "lynch",
    name: "Peter Lynch",
    tagline: "GARP, portefólio equilibrado (6 a 15 posições) e crescimento.",
    weights: [
      { key: "sweetSpotCount", label: "Número ideal de posições (6-15)", weight: 35 },
      { key: "noDominantConcentration", label: "Equilíbrio de pesos", weight: 30 },
      { key: "growthPotential", label: "Potencial de mercado", weight: 20 },
      { key: "lowSpec", label: "Controlo de risco", weight: 15 },
    ],
  },
  {
    id: "fisher",
    name: "Philip Fisher",
    tagline: "Empresas excecionais de crescimento e concentração em líderes.",
    weights: [
      { key: "focusQuality", label: "Concentração em líderes", weight: 40 },
      { key: "sectorSpread", label: "Diversificação por indústrias", weight: 30 },
      { key: "lowSpec", label: "Zero apostas puramente especulativas", weight: 30 },
    ],
  },
  {
    id: "bogle",
    name: "John Bogle",
    tagline: "Custos baixos, fundos de índice amplos e simplicidade.",
    weights: [
      { key: "costs", label: "Custos e comissões (TER)", weight: 35 },
      { key: "broad", label: "Exposição a índices amplos", weight: 30 },
      { key: "simplicity", label: "Simplicidade da carteira", weight: 20 },
      { key: "lowSpec", label: "Baixa especulação", weight: 15 },
    ],
  },
  {
    id: "swensen",
    name: "David Swensen",
    tagline: "Alocação diversificada entre classes de ativos e reequilíbrio.",
    weights: [
      { key: "multiAsset", label: "Diversificação multicalasse", weight: 35 },
      { key: "broad", label: "Núcleo em ativos globais", weight: 25 },
      { key: "costs", label: "Custos controlados", weight: 20 },
      { key: "lowSpec", label: "Disciplina institucional", weight: 20 },
    ],
  },
  {
    id: "bernstein",
    name: "William Bernstein",
    tagline: "Controlo de risco, obrigações estabilizadoras e custos baixos.",
    weights: [
      { key: "riskBalance", label: "Proteção e obrigações", weight: 35 },
      { key: "diversification", label: "Diversificação global", weight: 30 },
      { key: "costs", label: "Custos baixos", weight: 20 },
      { key: "simplicity", label: "Simplicidade", weight: 15 },
    ],
  },
];

let portfolio = JSON.parse(localStorage.getItem("aa_portfolio_all_v1") || "[]");
let selectedPortfolioAnalyst = localStorage.getItem("aa_portfolio_analyst_all_v1") || "buffett";
let selectedPortfolioChartTab = localStorage.getItem("aa_portfolio_chart_tab_v1") || "assets";
let activeGicsSectorBubble = null;
let pendingPortfolioAsset = null;
let portfolioSearchTimeout = null;

function savePortfolio() {
  localStorage.setItem("aa_portfolio_all_v1", JSON.stringify(portfolio));
}

function findPortfolioIndexById(id) {
  return portfolio.findIndex((p) => String(p.id) === String(id));
}

function classifyAsset(item) {
  const qType = (item.type || item.quoteType || "").toUpperCase();
  const text = `${item.symbol || ""} ${item.name || ""}`.toUpperCase();
  if (qType === "CRYPTOCURRENCY" || /(BTC|ETH|SOL|CRYPTO|BITCOIN|ETHEREUM)/.test(text)) return "crypto";
  if (qType === "ETF" || qType === "MUTUALFUND" || /(ETF|UCITS|ISHARES|VANGUARD|AMUNDI|XTRACKERS|SPDR|INVESCO)/.test(text)) {
    if (/(BOND|AGGREGATE|TREASURY|GILT|OBRIG|GOVT|CORP BOND)/.test(text)) return "etf_bond";
    if (/(GOLD|SILVER|COMMODIT)/.test(text)) return "etf_gold";
    if (/(AI|ROBOT|CLEAN ENERGY|SEMICONDUCTOR|TECH)/.test(text)) return "etf_thematic";
    return "etf_broad";
  }
  return "stock";
}

function handlePortfolioSearchInput(e) {
  clearTimeout(portfolioSearchTimeout);
  pendingPortfolioAsset = null;
  const query = e.target.value.trim();
  const dropdown = document.getElementById("portfolioSearchDropdown");
  if (query.length < 2) {
    dropdown.classList.add("hidden");
    return;
  }
  portfolioSearchTimeout = setTimeout(async () => {
    try {
      const res = await fetch("/api/search?q=" + encodeURIComponent(query));
      const data = await res.json();
      if (!data.length) {
        dropdown.classList.add("hidden");
        return;
      }
      dropdown.innerHTML = data
        .filter((item) => /^[A-Z0-9.^=-]{1,24}$/i.test(item.symbol))
        .map(
          (item) =>
            `<button type="button" onclick='selectPortfolioCandidate(${JSON.stringify({
              symbol: item.symbol,
              name: item.name,
              exch: item.exch || "",
              type: item.type || "",
            }).replace(/'/g, "&#39;")})' class="w-full text-left p-3 hover:bg-red-950/50 cursor-pointer flex justify-between items-center border-b border-zinc-800">
              <div>
                <span class="font-bold text-white text-sm">${esc(item.symbol)}</span>
                <span class="text-xs text-zinc-400 block">${esc(item.name)}</span>
              </div>
              <span class="text-[10px] bg-red-950 text-rose-300 border border-red-800/60 px-2 py-1 rounded">${esc(item.exch)}</span>
            </button>`,
        )
        .join("");
      dropdown.classList.remove("hidden");
    } catch {
      dropdown.classList.add("hidden");
    }
  }, 260);
}

function selectPortfolioCandidate(item) {
  pendingPortfolioAsset = item;
  document.getElementById("portfolioSearchInput").value = `${item.name} (${item.symbol})`;
  document.getElementById("portfolioSearchDropdown").classList.add("hidden");
  document.getElementById("portfolioSharesInput").focus();
}

async function addPortfolioPosition() {
  const searchInput = document.getElementById("portfolioSearchInput");
  const sharesInput = document.getElementById("portfolioSharesInput");
  const feedback = document.getElementById("portfolioFeedback");

  const rawQuery = searchInput.value.trim();
  const sharesVal = parseFloat(String(sharesInput.value).replace(",", "."));

  if (!rawQuery) {
    feedback.textContent = "Procura primeiro um ativo (nome, ticker ou ISIN).";
    feedback.className = "text-sm text-amber-400";
    return;
  }
  if (!Number.isFinite(sharesVal) || sharesVal <= 0) {
    feedback.textContent = "Indica um número de ações/unidades válido (ex.: 10 ou 1.5).";
    feedback.className = "text-sm text-amber-400";
    sharesInput.focus();
    return;
  }

  let candidate = pendingPortfolioAsset;
  if (!candidate) {
    try {
      const res = await fetch("/api/search?q=" + encodeURIComponent(rawQuery));
      const data = await res.json();
      if (data && data.length) {
        candidate = data[0];
      }
    } catch {}
  }

  if (!candidate) {
    feedback.textContent = "Não foi encontrado nenhum ativo com essa pesquisa.";
    feedback.className = "text-sm text-red-400";
    return;
  }

  let quoteData = null;
  try {
    const qRes = await fetch("/api/quote?symbol=" + encodeURIComponent(candidate.symbol));
    if (qRes.ok) {
      quoteData = await qRes.json();
      quotes[candidate.symbol.toUpperCase()] = quoteData;
    }
  } catch {}

  const finalName = (quoteData && quoteData.name) || candidate.name || candidate.symbol;
  const detectedType = classifyAsset({
    symbol: candidate.symbol,
    name: finalName,
    type: (quoteData && quoteData.quoteType) || candidate.type,
  });
  const detectedTer = quoteData && typeof quoteData.ter === "number" ? quoteData.ter : null;

  const existingIndex = portfolio.findIndex((p) => p.ticker.toUpperCase() === candidate.symbol.toUpperCase());
  if (existingIndex >= 0) {
    portfolio[existingIndex].shares = portfolio[existingIndex].shares + sharesVal;
  } else {
    portfolio.push({
      id: Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      ticker: candidate.symbol.toUpperCase(),
      name: finalName,
      type: detectedType,
      gicsSector: "",
      shares: sharesVal,
      ter: detectedTer,
    });
  }

  savePortfolio();
  pendingPortfolioAsset = null;
  searchInput.value = "";
  sharesInput.value = "";
  document.getElementById("portfolioSearchDropdown").classList.add("hidden");

  feedback.textContent = `Adicionado/Atualizado: ${finalName}.`;
  feedback.className = "text-sm text-zinc-300";

  if (!quotes[candidate.symbol.toUpperCase()]) {
    refresh([candidate.symbol.toUpperCase()]);
  } else {
    renderPortfolio();
  }
}

function updatePositionType(id, newType) {
  const index = findPortfolioIndexById(id);
  if (index < 0 || !portfolio[index]) return;
  portfolio[index].type = newType;
  if (newType !== "stock") {
    portfolio[index].gicsSector = "";
  }
  const typeMeta = ASSET_TYPES.find((t) => t.id === newType);
  if (!typeMeta || !typeMeta.isEtf) {
    portfolio[index].ter = null;
  }
  savePortfolio();
  renderPortfolio();
}

function updatePositionSector(id, newSector) {
  const index = findPortfolioIndexById(id);
  if (index < 0 || !portfolio[index]) return;
  portfolio[index].gicsSector = GICS_SECTORS.includes(newSector) ? newSector : "";
  savePortfolio();
  renderPortfolio();
}

function updatePositionShares(id, rawVal) {
  const index = findPortfolioIndexById(id);
  if (index < 0 || !portfolio[index]) return;
  const parsed = parseFloat(String(rawVal).replace(",", "."));
  portfolio[index].shares = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  savePortfolio();
  renderPortfolio();
}

function updatePositionTer(id, rawTer) {
  const index = findPortfolioIndexById(id);
  if (index < 0 || !portfolio[index]) return;
  const cleaned = String(rawTer).trim().replace(",", ".");
  if (!cleaned || cleaned.toLowerCase() === "n/d") {
    portfolio[index].ter = null;
  } else {
    const parsed = parseFloat(cleaned);
    portfolio[index].ter = Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  savePortfolio();
  renderPortfolio();
}

function removePortfolioPosition(id) {
  const index = findPortfolioIndexById(id);
  if (index < 0) return;
  portfolio.splice(index, 1);
  savePortfolio();
  renderPortfolio();
}

function clearPortfolio() {
  portfolio = [];
  activeGicsSectorBubble = null;
  savePortfolio();
  const feedback = document.getElementById("portfolioFeedback");
  if (feedback) feedback.classList.add("hidden");
  renderPortfolio();
}

function selectPortfolioAnalyst(analystId) {
  selectedPortfolioAnalyst = analystId;
  localStorage.setItem("aa_portfolio_analyst_all_v1", analystId);
  renderPortfolio();
}

function setPortfolioChartTab(tabId) {
  selectedPortfolioChartTab = tabId;
  activeGicsSectorBubble = null;
  localStorage.setItem("aa_portfolio_chart_tab_v1", tabId);
  renderPortfolio();
}

function toggleGicsSectorBubble(sectorKey, event) {
  if (event) event.stopPropagation();
  activeGicsSectorBubble = activeGicsSectorBubble === sectorKey ? null : sectorKey;
  renderPortfolio();
}

function scoreColorClass(score) {
  if (score >= 7) return "text-emerald-400";
  if (score >= 5) return "text-amber-400";
  return "text-red-400";
}

function barColorClass(score) {
  if (score >= 7) return "bg-emerald-500";
  if (score >= 5) return "bg-amber-500";
  return "bg-red-600";
}

function scoreLabelPt(score) {
  if (score >= 9) return "excelente";
  if (score >= 7) return "boa";
  if (score >= 5) return "razoável";
  return "fraca";
}

function computeUnifiedPortfolioMetrics() {
  let total = 0;
  const processedPositions = portfolio
    .map((p, idx) => {
      const q = quotes[p.ticker];
      const price = q ? q.price : 0;
      const gicsSector = p.type === "stock" ? p.gicsSector || "" : "";
      const pe = q ? q.pe : null;
      const value = (p.shares || 0) * price;
      total += value;
      return {
        ...p,
        id: p.id || `pos_${idx}_${p.ticker}`,
        price,
        gicsSector,
        pe,
        value,
      };
    })
    .sort((a, b) => b.value - a.value);

  if (total <= 0) return { total: 0, stockTotalValue: 0, processedPositions, metrics: null };

  const count = processedPositions.length;
  const maxWeight = Math.max(...processedPositions.map((p) => (p.value / total) * 100));
  const stockPositions = processedPositions.filter((p) => p.type === "stock");
  const stockTotalValue = stockPositions.reduce((acc, s) => acc + s.value, 0);

  const sectorsSet = new Set(stockPositions.map((p) => p.gicsSector).filter(Boolean));
  const distinctSectors = sectorsSet.size;

  let broadWeight = 0;
  let bondWeight = 0;
  let goldWeight = 0;
  let specValue = 0;
  let validPeCount = 0;
  let sumPe = 0;
  let etfTotalWeight = 0;
  let etfKnownTerWeight = 0;
  let weightedTerSum = 0;

  for (const p of processedPositions) {
    const w = (p.value / total) * 100;
    if (p.type === "etf_broad") broadWeight += w;
    else if (p.type === "etf_bond" || p.type === "cash") bondWeight += w;
    else if (p.type === "etf_gold") goldWeight += w;
    else if (p.type === "crypto") specValue += p.value;

    if (p.type && p.type.startsWith("etf_")) {
      etfTotalWeight += w;
      if (p.ter != null && Number.isFinite(p.ter)) {
        etfKnownTerWeight += w;
        weightedTerSum += w * p.ter;
      }
    }

    if (p.pe != null && p.pe > 0) {
      validPeCount++;
      sumPe += p.pe;
    }
  }

  const specWeight = (specValue / total) * 100;
  const avgPe = validPeCount > 0 ? sumPe / validPeCount : 18;

  const unknownEtfWeight = Math.max(0, etfTotalWeight - etfKnownTerWeight);
  const effectiveTer = etfTotalWeight > 0 ? (weightedTerSum + unknownEtfWeight * 0.3) / etfTotalWeight : 0.15;
  const majorityMissingTer = etfTotalWeight > 0 && etfKnownTerWeight < etfTotalWeight * 0.5;

  let costsScore = 10;
  if (effectiveTer <= 0.15) costsScore = 10;
  else if (effectiveTer <= 0.25) costsScore = 8;
  else if (effectiveTer <= 0.4) costsScore = 6;
  else costsScore = 4;
  if (majorityMissingTer && costsScore > 6) costsScore = 6;

  let qualityConcentrationScore = maxWeight > 50 ? 4 : maxWeight > 30 ? 7 : 10;
  let valuationPeScore = avgPe > 30 ? 4 : avgPe > 20 ? 7 : 10;
  let sectorSpreadScore = distinctSectors >= 3 ? 10 : distinctSectors === 2 ? 7 : 4;
  let lowSpecScore = specWeight <= 2 ? 10 : specWeight <= 10 ? 7 : 3;

  let sweetSpotCountScore = count >= 6 && count <= 15 ? 10 : count <= 20 ? 7 : 4;
  let noDominantConcentrationScore = maxWeight <= 25 ? 10 : maxWeight <= 40 ? 7 : 4;
  let growthPotentialScore = 8;
  let focusQualityScore = count >= 5 && count <= 15 ? 10 : 7;

  let broadScore = Math.min(10, Math.max(0, Math.round(((broadWeight || (count >= 5 ? 60 : 30)) / 85) * 10)));
  let simplicityScore = count <= 6 ? 10 : count <= 12 ? 7 : 4;
  let diversificationScore = Math.min(10, Math.max(2, Math.round(distinctSectors * 2.5)));
  let riskBalanceScore = bondWeight >= 15 ? 9 : 6;
  let multiAssetScore = distinctSectors >= 3 || bondWeight > 0 ? 9 : 6;

  return {
    total,
    stockTotalValue,
    processedPositions,
    metrics: {
      count,
      maxWeight,
      distinctSectors,
      avgPe,
      specWeight,
      broadWeight,
      bondWeight,
      effectiveTer,
      missingEtfTer: majorityMissingTer,
      scores: {
        qualityConcentration: qualityConcentrationScore,
        valuationPe: valuationPeScore,
        sectorSpread: sectorSpreadScore,
        lowSpec: lowSpecScore,
        sweetSpotCount: sweetSpotCountScore,
        noDominantConcentration: noDominantConcentrationScore,
        growthPotential: growthPotentialScore,
        focusQuality: focusQualityScore,
        costs: costsScore,
        broad: broadScore,
        simplicity: simplicityScore,
        diversification: diversificationScore,
        riskBalance: riskBalanceScore,
        multiAsset: multiAssetScore,
      },
    },
  };
}

function buildPieChartHtml(slices, centerTitle, centerSubtitle, emptyMessage, options = {}) {
  const validSlices = slices
    .filter((s) => s.value > 0)
    .sort((a, b) => b.value - a.value);

  if (!validSlices.length) {
    return `<div class="md:col-span-12 py-10 text-center text-xs text-zinc-400">${esc(emptyMessage)}</div>`;
  }

  const sum = validSlices.reduce((acc, s) => acc + s.value, 0);
  let currentDeg = 0;
  const gradientParts = validSlices.map((s, idx) => {
    const pctVal = (s.value / sum) * 100;
    const deg = (pctVal / 100) * 360;
    const color = CHART_COLORS[idx % CHART_COLORS.length];
    const start = currentDeg.toFixed(2);
    const end = (currentDeg + deg).toFixed(2);
    currentDeg += deg;
    return { ...s, pctVal, color, segment: `${color} ${start}deg ${end}deg` };
  });

  const conicCss = gradientParts.map((g) => g.segment).join(", ");
  const isGicsMode = Boolean(options.isGicsMode);
  const sectorCompaniesMap = options.sectorCompaniesMap || {};

  return `
    <div class="md:col-span-5 flex flex-col items-center justify-center py-2">
      <div class="relative w-52 h-52 rounded-full shadow-inner flex items-center justify-center" style="background: conic-gradient(${conicCss});">
        <div class="w-32 h-32 rounded-full bg-zinc-950 border border-red-900/60 flex flex-col items-center justify-center text-center px-2">
          <span class="text-sm font-extrabold text-white">${esc(centerTitle)}</span>
          <span class="text-[10px] text-zinc-400 mt-0.5">${esc(centerSubtitle)}</span>
        </div>
      </div>
    </div>
    <div class="md:col-span-7 space-y-2 max-h-72 overflow-y-auto pr-1" ${isGicsMode ? 'data-gics-bubble-wrap="1"' : ""}>
      ${gradientParts
        .map((item) => {
          const pctStr = `${item.pctVal.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
          if (!isGicsMode) {
            return `
              <div class="flex items-center justify-between text-xs bg-zinc-950/80 border border-zinc-800 rounded-lg px-3 py-2">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-3 h-3 rounded-full shrink-0" style="background-color: ${item.color};"></span>
                  <span class="font-semibold text-zinc-200 truncate">${esc(item.label)}</span>
                </div>
                <div class="flex items-center gap-3 shrink-0 ml-2">
                  <span class="text-zinc-400">€${money(item.value)}</span>
                  <span class="font-bold text-white w-14 text-right">${pctStr}</span>
                </div>
              </div>`;
          }

          const isOpen = activeGicsSectorBubble === item.label;
          const companies = (sectorCompaniesMap[item.label] || []).sort((a, b) => b.value - a.value);

          const bubbleHtml = isOpen
            ? `
              <div class="relative mt-2 ml-2 bg-black border border-red-700/80 rounded-xl p-3.5 shadow-2xl shadow-red-950/50 text-xs">
                <span class=" -top-2 left-5 w-3.5 h-3.5 bg-black border-l border-t border-red-700/80 rotate-45 absolute"></span>
                <div class="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-zinc-800">
                  <span class="font-bold text-rose-300">Empresas em ${esc(item.label)}</span>
                  <button
                    type="button"
                    onclick="toggleGicsSectorBubble('${esc(item.label)}', event)"
                    class="text-[10px] text-zinc-400 hover:text-white px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700"
                  >Fechar</button>
                </div>
                ${
                  companies.length
                    ? `<ul class="space-y-1.5">
                        ${companies
                          .map((c) => {
                            const compPct = item.value > 0 ? (c.value / item.value) * 100 : 0;
                            return `<li class="flex items-center justify-between gap-2 text-zinc-200">
                              <span class="truncate"><strong class="text-white">${esc(c.name)}</strong> <span class="text-zinc-400">(${esc(c.ticker)})</span></span>
                              <span class="shrink-0 text-zinc-300 font-semibold">€${money(c.value)} <span class="text-zinc-400">(${compPct.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%)</span></span>
                            </li>`;
                          })
                          .join("")}
                      </ul>`
                    : `<p class="text-zinc-400">Sem empresas neste setor.</p>`
                }
              </div>`
            : "";

          return `
            <div class="space-y-1">
              <button
                type="button"
                onclick="toggleGicsSectorBubble('${esc(item.label)}', event)"
                class="w-full text-left flex items-center justify-between text-xs rounded-lg px-3 py-2 transition border ${
                  isOpen
                    ? "bg-red-950/50 border-red-600/80"
                    : "bg-zinc-950/80 border-zinc-800 hover:border-red-900/70"
                }"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-3 h-3 rounded-full shrink-0" style="background-color: ${item.color};"></span>
                  <span class="font-semibold text-zinc-200 truncate">${esc(item.label)}</span>
                  <span class="text-[10px] text-zinc-400 shrink-0">(${companies.length})</span>
                </div>
                <div class="flex items-center gap-3 shrink-0 ml-2">
                  <span class="text-zinc-400">€${money(item.value)}</span>
                  <span class="font-bold text-white w-14 text-right">${pctStr}</span>
                </div>
              </button>
              ${bubbleHtml}
            </div>`;
        })
        .join("")}
    </div>
  `;
}

function renderPortfolioCharts(total, stockTotalValue, processedPositions) {
  const section = document.getElementById("portfolioChartsSection");
  const content = document.getElementById("portfolioChartContent");
  if (!section || !content) return;

  if (!processedPositions.length || total <= 0) {
    section.classList.add("hidden");
    content.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");

  const tabs = ["assets", "stocks", "gics"];
  for (const t of tabs) {
    const btn = document.getElementById(
      t === "assets" ? "chartTabAssets" : t === "stocks" ? "chartTabStocks" : "chartTabGics",
    );
    if (!btn) continue;
    btn.className =
      selectedPortfolioChartTab === t
        ? "px-3 py-1.5 rounded-lg text-xs font-bold transition bg-red-800 text-white border border-red-600/70 shadow"
        : "px-3 py-1.5 rounded-lg text-xs font-bold transition bg-zinc-900 text-zinc-300 border border-zinc-800 hover:text-white hover:border-red-900";
  }

  if (selectedPortfolioChartTab === "assets") {
    const slices = processedPositions.map((p) => ({
      label: `${p.name} (${p.ticker})`,
      value: p.value,
    }));
    content.innerHTML = buildPieChartHtml(
      slices,
      `${money(total)} €`,
      "Total Portefólio",
      "Sem valores de mercado calculados para os ativos.",
    );
    return;
  }

  const individualStocks = processedPositions
    .filter((p) => p.type === "stock" && p.value > 0)
    .sort((a, b) => b.value - a.value);

  if (selectedPortfolioChartTab === "stocks") {
    const slices = individualStocks.map((s) => ({
      label: `${s.name} (${s.ticker})`,
      value: s.value,
    }));
    content.innerHTML = buildPieChartHtml(
      slices,
      `${money(stockTotalValue)} €`,
      "Total Ações Individuais",
      "Não existem posições classificadas como «Ação individual» com valor positivo.",
    );
    return;
  }

  if (selectedPortfolioChartTab === "gics") {
    const sectorTotals = {};
    const sectorCompaniesMap = {};
    for (const s of individualStocks) {
      const key = s.gicsSector || "Sem setor GICS selecionado";
      sectorTotals[key] = (sectorTotals[key] || 0) + s.value;
      if (!sectorCompaniesMap[key]) sectorCompaniesMap[key] = [];
      sectorCompaniesMap[key].push({ name: s.name, ticker: s.ticker, value: s.value });
    }
    const slices = Object.entries(sectorTotals)
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);

    content.innerHTML = buildPieChartHtml(
      slices,
      `${money(stockTotalValue)} €`,
      "Base: Ações Individuais",
      "Não existem posições classificadas como «Ação individual» com valor positivo.",
      { isGicsMode: true, sectorCompaniesMap },
    );
  }
}

function evaluateAnalystUnified(analyst, metrics) {
  let weightedSum = 0;
  const breakdown = analyst.weights.map((item) => {
    const s = metrics.scores[item.key] ?? 7;
    weightedSum += s * (item.weight / 100);
    return { ...item, score: s };
  });

  const finalScore = Math.min(10, Math.max(1, Math.round(weightedSum)));
  const sorted = [...breakdown].sort((a, b) => b.score - a.score);
  const bestCriterion = sorted[0];
  const worstCriterion = sorted[sorted.length - 1];

  const strengths = [];
  const weaknesses = [];
  const improvements = [];

  if (metrics.count >= 5 && metrics.count <= 15) {
    strengths.push(`Número equilibrado de ativos (${metrics.count}), ideal para acompanhamento.`);
  } else if (metrics.count > 15) {
    strengths.push(`Diversificação alargada com ${metrics.count} posições.`);
    weaknesses.push("Demasiadas posições podem diluir o potencial de retorno das melhores convicções.");
    improvements.push("Foca o capital nas tuas principais apostas.");
  } else {
    strengths.push(`Portefólio focado com ${metrics.count} posições.`);
    weaknesses.push("Baixo número de ativos eleva o risco individual.");
    improvements.push("Considera adicionar mais 2 a 3 ativos para mitigar volatilidade.");
  }

  if (metrics.specWeight > 10) {
    weaknesses.push(`Exposição especulativa elevada (${metrics.specWeight.toFixed(1)}%).`);
    improvements.push("Reduz o peso de ativos altamente especulativos.");
  } else {
    strengths.push("Exposição a ativos especulativos controlada.");
  }

  if (!strengths.length) strengths.push("Boa estrutura geral de ativos.");
  if (!weaknesses.length) weaknesses.push("Nenhum desequilíbrio grave detetado.");
  if (!improvements.length) improvements.push("Manter consistência no plano de aportes.");

  return {
    score: finalScore,
    breakdown,
    bestCriterion,
    worstCriterion,
    strengths,
    weaknesses,
    improvements,
  };
}

function renderPortfolio() {
  const tbody = document.getElementById("portfolioTableBody");
  const empty = document.getElementById("portfolioEmptyState");
  const wrap = document.getElementById("portfolioTableWrapper");
  const warning = document.getElementById("portfolioTerWarning");
  const analystsSection = document.getElementById("portfolioAnalystsSection");

  if (!tbody) return;

  if (!portfolio.length) {
    empty.classList.remove("hidden");
    wrap.classList.add("hidden");
    if (warning) warning.classList.add("hidden");
    analystsSection.classList.add("hidden");
    renderPortfolioCharts(0, 0, []);
    tbody.innerHTML = "";
    document.getElementById("portfolioTotalValue").textContent = "0,00 €";
    return;
  }

  empty.classList.add("hidden");
  wrap.classList.remove("hidden");
  analystsSection.classList.remove("hidden");

  const { total, stockTotalValue, processedPositions, metrics } = computeUnifiedPortfolioMetrics();

  document.getElementById("portfolioTotalValue").textContent = `${money(total)} €`;
  if (warning) warning.classList.toggle("hidden", !(metrics && metrics.missingEtfTer));

  const missingTickers = portfolio.filter((p) => !quotes[p.ticker]).map((p) => p.ticker);
  if (missingTickers.length > 0) {
    refresh(missingTickers);
  }

  tbody.innerHTML = processedPositions
    .map((pos) => {
      const posIdEsc = esc(pos.id);
      const weightPct = total > 0 ? (pos.value / total) * 100 : 0;
      const typeMeta = ASSET_TYPES.find((t) => t.id === pos.type) || ASSET_TYPES[0];

      const sectorCell =
        pos.type === "stock"
          ? `<select
              onchange="updatePositionSector('${posIdEsc}', this.value)"
              class="bg-black border border-zinc-700 rounded-lg px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-red-600"
            >
              <option value="" ${!pos.gicsSector ? "selected" : ""}>Selecionar setor GICS...</option>
              ${GICS_SECTORS.map(
                (sec) => `<option value="${esc(sec)}" ${pos.gicsSector === sec ? "selected" : ""}>${esc(sec)}</option>`,
              ).join("")}
            </select>`
          : `<span class="text-zinc-500">—</span>`;

      const terCell = typeMeta.isEtf
        ? `<div class="inline-flex flex-col items-start">
            <input
              type="text"
              value="${pos.ter != null ? esc(String(pos.ter).replace(".", ",")) : ""}"
              placeholder="n/d"
              onchange="updatePositionTer('${posIdEsc}', this.value)"
              class="w-20 bg-black border border-zinc-700 rounded px-2 py-1 text-zinc-200 text-xs focus:outline-none focus:border-red-600"
            >
            <span class="text-[10px] text-zinc-500 mt-0.5">%</span>
          </div>`
        : `<span class="text-zinc-500">—</span>`;

      return `<tr class="hover:bg-red-950/25 border-b border-zinc-900">
        <td class="p-3">
          <div class="font-bold text-white leading-snug">${esc(pos.name)}</div>
          <div class="text-xs text-zinc-400 mt-0.5">${esc(pos.ticker)} · Preço: <span class="text-emerald-400">€${money(pos.price)}</span></div>
        </td>
        <td class="p-3">
          <select
            onchange="updatePositionType('${posIdEsc}', this.value)"
            class="bg-black border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-red-600"
          >
            ${ASSET_TYPES.map(
              (t) => `<option value="${t.id}" ${pos.type === t.id ? "selected" : ""}>${esc(t.label)}</option>`,
            ).join("")}
          </select>
        </td>
        <td class="p-3">${sectorCell}</td>
        <td class="p-3">
          <input
            type="number"
            step="any"
            min="0"
            value="${pos.shares}"
            onchange="updatePositionShares('${posIdEsc}', this.value)"
            class="w-28 bg-black border border-zinc-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-red-600"
          >
          <div class="text-[10px] text-zinc-400 mt-1">= €${money(pos.value)}</div>
        </td>
        <td class="p-3 font-bold text-white">
          ${weightPct.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
        </td>
        <td class="p-3">${terCell}</td>
        <td class="p-3 text-right">
          <button
            type="button"
            onclick="removePortfolioPosition('${posIdEsc}')"
            title="Remover posição"
            class="text-zinc-500 hover:text-red-400 px-2 py-1 text-sm transition"
          >✕</button>
        </td>
      </tr>`;
    })
    .join("");

  renderPortfolioCharts(total, stockTotalValue, processedPositions);

  if (!metrics) return;

  const cardsContainer = document.getElementById("portfolioAnalystCards");
  const evaluations = {};

  cardsContainer.innerHTML = PORTFOLIO_ANALYSTS.map((analyst) => {
    const ev = evaluateAnalystUnified(analyst, metrics);
    evaluations[analyst.id] = ev;
    const isSelected = analyst.id === selectedPortfolioAnalyst;
    return `<button
      type="button"
      onclick="selectPortfolioAnalyst('${analyst.id}')"
      class="p-4 rounded-xl border text-center transition flex flex-col items-center justify-center min-h-[110px] ${
        isSelected
          ? "border-red-500 bg-red-950/60 shadow-lg shadow-red-950/50"
          : "border-zinc-800 bg-zinc-950/80 hover:border-red-900/70"
      }"
    >
      <div class="text-xs font-bold ${isSelected ? "text-rose-300" : "text-zinc-200"} leading-snug mb-2">
        ${esc(analyst.name)}
      </div>
      <div class="flex items-baseline justify-center">
        <span class="text-2xl font-extrabold ${scoreColorClass(ev.score)}">${ev.score}</span>
        <span class="text-xs font-bold text-zinc-400 ml-0.5">/10</span>
      </div>
    </button>`;
  }).join("");

  const activeAnalyst =
    PORTFOLIO_ANALYSTS.find((a) => a.id === selectedPortfolioAnalyst) || PORTFOLIO_ANALYSTS[0];
  const activeEval = evaluations[activeAnalyst.id];

  const detailContainer = document.getElementById("portfolioAnalystDetail");
  detailContainer.innerHTML = `
    <div class="flex items-center gap-4 pt-2">
      <div class="flex items-baseline">
        <span class="text-4xl font-extrabold ${scoreColorClass(activeEval.score)}">${activeEval.score}</span>
        <span class="text-base font-bold text-zinc-400 ml-1">/10</span>
      </div>
      <div>
        <h3 class="text-lg font-bold text-white">${esc(activeAnalyst.name)}</h3>
        <p class="text-xs text-zinc-400">${esc(activeAnalyst.tagline)}</p>
      </div>
    </div>

    <p class="text-sm text-zinc-200 leading-relaxed">
      A nota é ${activeEval.score}/10 (${scoreLabelPt(activeEval.score)}). Sob a perspetiva de ${esc(activeAnalyst.name)}
      (${esc(activeAnalyst.tagline.toLowerCase().replace(/\.$/, ""))}), o ponto forte é «${esc(activeEval.bestCriterion.label.toLowerCase())}»
      e o ponto de atenção é «${esc(activeEval.worstCriterion.label.toLowerCase())}».
    </p>

    <div class="space-y-2.5">
      <h4 class="text-xs font-bold text-rose-400 uppercase tracking-wider">Critérios de Avaliação</h4>
      <div class="space-y-2">
        ${activeEval.breakdown
          .map(
            (b) => `
          <div class="grid grid-cols-12 items-center gap-3 text-xs">
            <div class="col-span-5 sm:col-span-4 text-zinc-200">
              ${esc(b.label)} <span class="text-zinc-500">(${b.weight}%)</span>
            </div>
            <div class="col-span-5 sm:col-span-7 bg-black rounded-full h-2.5 overflow-hidden border border-zinc-900">
              <div class="${barColorClass(b.score)} h-2.5 rounded-full transition-all" style="width: ${b.score * 10}%"></div>
            </div>
            <div class="col-span-2 sm:col-span-1 text-right font-semibold text-zinc-200">
              ${b.score}/10
            </div>
          </div>`,
          )
          .join("")}
      </div>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold text-emerald-400 uppercase tracking-wider">Pontos fortes</h4>
      <ul class="list-disc list-inside space-y-1 text-sm text-zinc-200">
        ${activeEval.strengths.map((s) => `<li>${esc(s)}</li>`).join("")}
      </ul>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold text-red-400 uppercase tracking-wider">Pontos de atenção</h4>
      <ul class="list-disc list-inside space-y-1 text-sm text-zinc-200">
        ${activeEval.weaknesses.map((w) => `<li>${esc(w)}</li>`).join("")}
      </ul>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold text-rose-300 uppercase tracking-wider">Como otimizar</h4>
      <ol class="list-decimal list-inside space-y-1 text-sm text-zinc-200">
        ${activeEval.improvements.map((imp) => `<li>${esc(imp)}</li>`).join("")}
      </ol>
    </div>

    <p class="text-[11px] text-zinc-500 pt-2 border-t border-zinc-800">
      Avaliação inspirada nos princípios de ${esc(activeAnalyst.name)}. Não constitui recomendação financeira.
    </p>
  `;
}