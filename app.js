let manifest = null;
let currentPageFile = "data/page1.json";

function updateClocks() {
  const now = new Date();
  const ist = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  }).format(now);
  const est = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true
  }).format(now);
  document.getElementById("clockIST").textContent = ist;
  document.getElementById("clockEST").textContent = est;

  // Live countdowns on all scheduled drop pills
  document.querySelectorAll("[data-sched-iso]").forEach((el) => {
    const target = new Date(el.getAttribute("data-sched-iso"));
    const diff = target - now;
    if (isNaN(diff)) return;
    if (diff <= 0) {
      el.textContent = "DROPPING NOW";
      return;
    }
    const hrs = Math.floor(diff / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    el.textContent = `T-${hrs}h ${mins}m`;
  });
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderRollingChart(series) {
  if (!series || !series.length) return "";
  const W = 960, H = 195, padL = 44, padR = 16, padT = 18, padB = 30;
  const maxV = Math.max(100, ...series.map(d => d.views));
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const stepX = plotW / Math.max(1, series.length - 1);

  const pts = series.map((d, i) => {
    const x = padL + i * stepX;
    const y = padT + plotH - (d.views / maxV) * plotH;
    return { ...d, x, y };
  });

  const avgPts = pts.map((p, i) => {
    const slice = series.slice(Math.max(0, i - 2), i + 1);
    const avg = slice.reduce((a, b) => a + b.views, 0) / slice.length;
    return { x: p.x, y: padT + plotH - (avg / maxV) * plotH, avg: Math.round(avg) };
  });

  const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const avgD = avgPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const total14d = series.reduce((a, b) => a + b.views, 0);

  const gridLines = [0, 0.5, 1].map(f => {
    const y = padT + plotH * (1 - f);
    const val = Math.round(maxV * f);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="chart-grid" />
      <text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" class="chart-axis">${val}</text>`;
  }).join("");

  const dots = pts.map(p => `
    <g class="chart-pt">
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" class="chart-dot">
        <title>${esc(p.date)}: ${p.views.toLocaleString()} views</title>
      </circle>
      <text x="${p.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" class="chart-axis">${esc(p.date)}</text>
    </g>`).join("");

  return `
    <section class="chart-section">
      <div class="chart-head">
        <div>
          <span class="kicker">MARKET PERFORMANCE · 14-DAY ROLLING</span>
          <h3 class="chart-title">Daily Views Velocity</h3>
        </div>
        <div class="chart-legend">
          <span><i class="leg-dot solid"></i> Daily Views</span>
          <span><i class="leg-dot dashed"></i> 3-Day Rolling Avg</span>
          <span class="badge">${total14d.toLocaleString()} views (14d)</span>
        </div>
      </div>
      <div class="chart-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="rolling-svg" preserveAspectRatio="none">
          ${gridLines}
          <path d="${areaD}" class="chart-area" />
          <path d="${lineD}" class="chart-line" />
          <path d="${avgD}" class="chart-avg" />
          ${dots}
        </svg>
      </div>
    </section>`;
}

function renderPage(data) {
  document.getElementById("editionNo").textContent = data.edition_number || `PAGE ${data.page_number}`;
  document.getElementById("editionDate").textContent = data.edition_date || "";
  document.getElementById("algoForecast").textContent = data.editorial_notes?.forecast || "Clear skies.";
  document.getElementById("pageOwner").textContent = data.owner || "—";
  document.getElementById("updatedAt").textContent = `Synced: ${data.updated_at || "—"}`;

  const ticker = (data.ticker_items || []).join("   ✦   ");
  document.getElementById("tickerContent").textContent = ticker || "NO WIRE DISPATCHES";

  const k = data.kpis || {};
  const tier1Html = k.tier1_pct != null ? `
    <div class="kpi-card">
      <div class="kpi-label">YT Tier-1 Geo (28d)</div>
      <div class="kpi-val">${k.tier1_pct}%</div>
      <div class="kpi-sub">Target: ${k.tier1_target_pct || 45}%+ (US/UK/CA/AU)</div>
      <div class="geo-bar-wrap">
        <div class="geo-bar-fill" style="width:${Math.min(100, k.tier1_pct)}%"></div>
        <div class="geo-bar-target" style="left:${k.tier1_target_pct || 45}%"></div>
      </div>
    </div>` : "";

  const stockHtml = (data.stock_exchange || []).length ? `
    <div class="exchange-strip">
      ${data.stock_exchange.map(s => `
        <div class="stock-pill">
          <span><strong>${esc(s.sym)}</strong> ${esc(s.label)}</span>
          <span class="${s.up ? "stock-up" : "stock-down"}">${esc(s.delta)}</span>
        </div>`).join("")}
    </div>` : "";

  const channelsHtml = (data.channels || []).map((ch) => {
    const queueList = (ch.queue || []).slice(0, 3);
    const queueCards = queueList.length
      ? queueList.map((q, idx) => `
          <div class="drop-card compact ${idx === 0 ? "next-up" : ""}">
            <div class="drop-top">
              <span><strong>${esc(q.format)}</strong> · ${esc(q.est_label)}</span>
              <span class="countdown-pill" data-sched-iso="${esc(q.scheduled_iso)}">...</span>
            </div>
            <div class="drop-title">${esc(q.title)}</div>
            <div class="drop-meta">${esc(q.ist_label)} · 📍 ${esc(q.location)}</div>
          </div>`).join("")
      : `<p class="drop-meta">No clips queued yet for this campaign.</p>`;

    const trendsList = (ch.trends || []).slice(0, 3);
    const trendsHtml = trendsList.length
      ? trendsList.map((t, i) => `
          <div class="trend-item">
            <div class="trend-vel">#${i + 1} · ${esc(t.velocity_vph)} views/hr ${t.outlier_x ? `· ${esc(t.outlier_x)}x SUBS` : ""}</div>
            <div class="trend-title"><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a></div>
            <div class="trend-sub">${esc(t.views)} views · ${esc(t.duration_s)}s · ${esc(t.like_pct)}% likes</div>
          </div>`).join("")
      : `<p class="drop-meta">Awaiting next 08:25 IST trend dispatch.</p>`;

    const prevList = (ch.previous_drops || []).slice(0, 3);
    const prevHtml = prevList.length
      ? prevList.map((p) => `
          <div class="prev-row">
            <div>
              <a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>
              <div class="drop-meta">${esc(p.date)} · ${esc(p.duration)}</div>
            </div>
            <span class="prev-views">${p.views} views</span>
          </div>`).join("")
      : `<p class="drop-meta">No published clips recorded yet.</p>`;

    return `
      <section class="channel-section">
        <div class="channel-header">
          <div>
            <div class="kicker">${esc(ch.category)}</div>
            <h2 class="channel-title">${esc(ch.name)}</h2>
          </div>
          <div class="channel-badges">
            <span class="badge">${esc(ch.handle)}</span>
            <span class="badge red">${esc(ch.cpm)}</span>
          </div>
        </div>
        <div class="broadsheet-cols">
          <div class="col-box">
            <h4 class="col-heading"><span>THE WIRE · NEXT UP</span><span>TOP ${queueList.length}</span></h4>
            ${queueCards}
          </div>
          <div class="col-box">
            <h4 class="col-heading"><span>THE TREND DESK · TOP 3</span><span>UNIQUE</span></h4>
            ${trendsHtml}
          </div>
          <div class="col-box">
            <h4 class="col-heading"><span>THE BOX SCORE · LATEST</span><span>TOP ${prevList.length}</span></h4>
            ${prevHtml}
          </div>
        </div>
      </section>`;
  }).join("");

  const body = document.getElementById("newspaperBody");
  body.innerHTML = `
    <section class="hero-banner">
      <div class="kicker">${esc(data.section_name)} · ${esc(data.channel_badge)}</div>
      <h2 class="hero-headline">${esc(data.headline)}</h2>
      <p class="hero-sub">${esc(data.subheadline)}</p>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">${esc(k.money_label || "Money Generated")}</div>
          <div class="kpi-val money">$${Number(k.money_generated_usd || 0).toFixed(2)}</div>
          <div class="kpi-sub">${k.cr_pending_clips != null ? `${k.cr_pending_clips} pending · ${k.cr_rejected_clips || 0} rejected` : "Live ledger"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Channel Views (28d)</div>
          <div class="kpi-val">${Number(k.total_views_28d ?? k.total_views ?? 0).toLocaleString()}</div>
          <div class="kpi-sub">YouTube Shorts + IG Reels active</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Armed Drops</div>
          <div class="kpi-val">${k.clips_queued ?? 0}</div>
          <div class="kpi-sub">All US-awake IST slots</div>
        </div>
        ${tier1Html}
      </div>
      ${stockHtml}
    </section>

    ${renderRollingChart(data.rolling_daily_views)}

    ${channelsHtml}

    <section class="editorial-grid two-col">
      <div class="editorial-card">
        <h3>📰 Editor's Desk Dispatch</h3>
        <p>${esc(data.editorial_notes?.market_brief || "")}</p>
      </div>
      <div class="editorial-card">
        <h3>🔮 Algorithm Horoscope</h3>
        <p>${esc(data.editorial_notes?.algorithm_horoscope || "Stay short, stay sharp, loop hard.")}</p>
      </div>
    </section>
  `;
  updateClocks();
}

async function loadPage(file) {
  currentPageFile = file;
  document.querySelectorAll(".page-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.file === file);
  });
  const res = await fetch(`${file}?t=${Date.now()}`);
  const data = await res.json();
  renderPage(data);
}

async function init() {
  const res = await fetch(`data/manifest.json?t=${Date.now()}`);
  manifest = await res.json();
  document.getElementById("paperMotto").textContent = manifest.motto;

  const tabsEl = document.getElementById("pageTabs");
  tabsEl.innerHTML = manifest.pages.map((p, i) => `
    <button class="page-tab ${i === 0 ? "active" : ""}" data-file="${p.file}">${esc(p.tab)}</button>
  `).join("");
  tabsEl.querySelectorAll(".page-tab").forEach(btn => {
    btn.addEventListener("click", () => loadPage(btn.dataset.file));
  });

  await loadPage(manifest.pages[0].file);
  setInterval(updateClocks, 1000);
}

document.getElementById("themeBtn").addEventListener("click", () => {
  const html = document.documentElement;
  const isNoir = html.getAttribute("data-theme") === "noir";
  html.setAttribute("data-theme", isNoir ? "newsprint" : "noir");
  document.getElementById("themeBtn").textContent = isNoir ? "🌙 NIGHT DESK" : "☀️ NEWSPRINT";
});

document.getElementById("refreshBtn").addEventListener("click", () => loadPage(currentPageFile));
document.getElementById("sirenBtn").addEventListener("click", () => {
  const sheet = document.querySelector(".paper-sheet");
  sheet.classList.remove("flash-extra");
  void sheet.offsetWidth;
  sheet.classList.add("flash-extra");
  const b = document.getElementById("breakingBadge");
  b.textContent = "🚨 EXTRA! EXTRA!";
  setTimeout(() => { b.textContent = "LIVE WIRE"; }, 2500);
});

init();
