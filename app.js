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
  if (data.layout === "sbl_gymming") return renderSblPage(data);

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

/* ==========================================================================
   PAGE 3 · SBL GYMMING & IRON SCIENCE RENDERER
   ========================================================================== */
let sblState = {
  data: null,
  chartMode: "w1",
  activeDayIdx: 0,
  hevyOverride: null,
};

const SBL_MUSCLE_TARGETS = {
  "Chest": [10, 16],
  "Back (Lats & Upper)": [12, 18],
  "Quads": [10, 14],
  "Hamstrings": [8, 12],
  "Glutes & Adductors": [6, 12],
  "Side & Front Delts": [8, 14],
  "Rear Delts": [6, 12],
  "Biceps": [8, 14],
  "Triceps": [8, 14],
  "Calves": [8, 12],
  "Abs & Core": [6, 12],
};

function sblClassifyExercise(name) {
  const low = String(name || "").trim().toLowerCase();
  if (low.includes("calf")) return [["Calves"], []];
  if (low.includes("crunch") || low.includes("ab ") || low.includes("plank")) return [["Abs & Core"], []];
  if (low.includes("rear delt") || low.includes("reverse fly") || low.includes("face pull")) return [["Rear Delts"], ["Back (Lats & Upper)"]];
  if (low.includes("lateral raise")) return [["Side & Front Delts"], []];
  if (low.includes("shoulder press") || low.includes("overhead press")) return [["Side & Front Delts"], ["Triceps"]];
  if (low.includes("leg curl")) return [["Hamstrings"], []];
  if (low.includes("rdl") || low.includes("romanian") || low.includes("deadlift") || low.includes("back extension")) {
    return [["Hamstrings", "Glutes & Adductors"], ["Back (Lats & Upper)"]];
  }
  if (low.includes("bulgarian")) return [["Quads", "Glutes & Adductors"], []];
  if (low.includes("leg extension")) return [["Quads"], []];
  if (low.includes("leg press") || low.includes("squat") || low.includes("lunge")) return [["Quads"], ["Glutes & Adductors"]];
  if (low.includes("hip") || low.includes("glute") || low.includes("adduct") || low.includes("abduct")) return [["Glutes & Adductors"], []];
  if (low.includes("dip")) return [["Triceps"], ["Chest", "Side & Front Delts"]];
  if (low.includes("tricep") || low.includes("pushdown") || low.includes("pressdown") || low.includes("kickback") || low.includes("cross cable extension")) {
    return [["Triceps"], []];
  }
  if (low.includes("curl")) return [["Biceps"], []];
  if (low.includes("fly") || low.includes("pec") || low.includes("butterfly")) return [["Chest"], []];
  if (low.includes("chest") || low.includes("bench")) return [["Chest"], ["Triceps", "Side & Front Delts"]];
  if (low.includes("shrug")) return [["Back (Lats & Upper)"], []];
  if (low.includes("row")) return [["Back (Lats & Upper)"], ["Biceps", "Rear Delts"]];
  if (low.includes("straight arm")) return [["Back (Lats & Upper)"], []];
  if (low.includes("pulldown") || low.includes("pull up") || low.includes("pull-up")) return [["Back (Lats & Upper)"], ["Biceps"]];
  return [[], []];
}

function sblParseCsvLine(line) {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === "," && !inQ) {
      out.push(cur); cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function sblParseHevyRows(rows) {
  const parsed = [];
  for (const r of rows) {
    const st = new Date(r.start_time);
    const et = r.end_time ? new Date(r.end_time) : null;
    if (isNaN(st.getTime())) continue;
    parsed.push({ ...r, _st: st, _et: et && !isNaN(et.getTime()) ? et : null });
  }
  if (!parsed.length) return null;

  const latestMs = Math.max(...parsed.map(r => r._st.getTime()));
  const cutoff12w = latestMs - 84 * 86400 * 1000;
  const cutStart = new Date("2026-11-02T00:00:00").getTime();

  const w12 = parsed.filter(r => r._st.getTime() >= cutoff12w);
  const w12Work = w12.filter(r => String(r.set_type || "").trim().toLowerCase() !== "warmup");

  const sessMap = new Map();
  for (const r of w12) {
    const k = `${r._st.getTime()}||${r.title || "Workout"}`;
    if (!sessMap.has(k)) sessMap.set(k, []);
    sessMap.get(k).push(r);
  }

  let totalTonnage = 0;
  for (const r of w12Work) {
    totalTonnage += (parseFloat(r.weight_kg) || 0) * (parseFloat(r.reps) || 0);
  }

  const durs = [];
  const last10 = [];
  const sortedSessions = [...sessMap.values()].sort((a, b) => b[0]._st - a[0]._st);
  for (const srows of sortedSessions) {
    const st = srows[0]._st, et = srows[0]._et;
    const mins = et && et > st ? (et - st) / 60000 : 0;
    if (mins >= 10 && mins <= 240) durs.push(mins);
    if (last10.length < 10) {
      const wsets = srows.filter(x => String(x.set_type || "").trim().toLowerCase() !== "warmup");
      const ton = wsets.reduce((s, x) => s + (parseFloat(x.weight_kg) || 0) * (parseFloat(x.reps) || 0), 0);
      const exs = [...new Set(wsets.map(x => (x.exercise_title || "").trim()))];
      last10.push({
        date: st.toISOString().slice(0, 10),
        date_short: st.toLocaleDateString("en-US", { month: "short", day: "2-digit" }),
        title: (srows[0].title || "Workout").trim(),
        duration_min: Math.round(mins),
        working_sets: wsets.length,
        tonnage_kg: Math.round(ton),
        exercise_count: exs.length,
        top_exercises: exs.slice(0, 4).join(", ") + (exs.length > 4 ? ` +${exs.length - 4}` : ""),
      });
    }
  }

  const dCnt = {}, iCnt = {};
  for (const r of w12Work) {
    const [dm, im] = sblClassifyExercise(r.exercise_title);
    dm.forEach(m => { dCnt[m] = (dCnt[m] || 0) + 1; });
    im.forEach(m => { iCnt[m] = (iCnt[m] || 0) + 0.5; });
  }
  const fractional_volume = Object.entries(SBL_MUSCLE_TARGETS).map(([muscle, [tmin, tmax]]) => {
    const d_wk = Math.round(((dCnt[muscle] || 0) / 12) * 10) / 10;
    const i_wk = Math.round(((iCnt[muscle] || 0) / 12) * 10) / 10;
    const tot = Math.round((d_wk + i_wk) * 10) / 10;
    const status = tot < tmin * 0.75 ? "UNDER-DOSED" : tot < tmin ? "LOW" : tot <= tmax ? "OPTIMAL" : "HIGH";
    return { muscle, direct_per_wk: d_wk, indirect_per_wk: i_wk, fractional_per_wk: tot, target_min: tmin, target_max: tmax, status };
  }).sort((a, b) => b.fractional_per_wk - a.fractional_per_wk);

  const isoWords = ["curl", "extension", "pushdown", "pressdown", "kickback", "fly", "lateral raise", "calf", "crunch", "abduction", "adductor", "shrug"];
  const byEx = new Map();
  for (const r of parsed) {
    if (r._st.getTime() < cutStart) continue;
    if (String(r.set_type || "").trim().toLowerCase() === "warmup") continue;
    const w = parseFloat(r.weight_kg) || 0, reps = parseFloat(r.reps) || 0;
    if (w <= 0 || reps <= 0) continue;
    const ex = (r.exercise_title || "").trim();
    const dkey = r._st.toISOString().slice(0, 10);
    if (!byEx.has(ex)) byEx.set(ex, new Map());
    if (!byEx.get(ex).has(dkey)) byEx.get(ex).set(dkey, []);
    byEx.get(ex).get(dkey).push({ w, reps: Math.round(reps), e1rm: w * (1 + reps / 30) });
  }
  const fmtSet = s => `${Number.isInteger(s.w) ? s.w : s.w.toFixed(1)}×${s.reps}`;
  const cut_overload = [];
  for (const [ex, dmap] of byEx.entries()) {
    if (dmap.size < 2) continue;
    const dates = [...dmap.keys()].sort();
    const bestOf = arr => arr.reduce((b, x) => x.e1rm > b.e1rm ? x : b, arr[0]);
    const firstB = bestOf(dmap.get(dates[0]));
    const lastB = bestOf(dmap.get(dates[dates.length - 1]));
    const allSets = [...dmap.values()].flat();
    const peakB = bestOf(allSets);
    const delta = Math.round(((lastB.e1rm - firstB.e1rm) / firstB.e1rm) * 1000) / 10;
    const minR = Math.min(...allSets.map(x => x.reps));
    const isIso = isoWords.some(k => ex.toLowerCase().includes(k));
    cut_overload.push({
      exercise: ex,
      sessions: dates.length,
      first_set: fmtSet(firstB),
      latest_set: fmtSet(lastB),
      peak_set: fmtSet(peakB),
      e1rm_delta_pct: delta,
      min_reps: minR,
      overshoot: isIso && minR <= 4,
      status: delta >= 2.5 ? "GAINING" : delta <= -2.0 ? "REGRESSING" : "STALLED",
    });
  }
  cut_overload.sort((a, b) => b.sessions - a.sessions || a.exercise.localeCompare(b.exercise));

  const fmtDate = ms => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
  return {
    summary: {
      window_start: fmtDate(cutoff12w),
      window_end: fmtDate(latestMs),
      total_sessions: sortedSessions.length,
      sessions_per_week: Math.round((sortedSessions.length / 12) * 100) / 100,
      working_sets: w12Work.length,
      sets_per_week: Math.round((w12Work.length / 12) * 10) / 10,
      total_tonnage_kg: Math.round(totalTonnage),
      avg_duration_min: durs.length ? Math.round((durs.reduce((a, b) => a + b, 0) / durs.length) * 10) / 10 : 0,
    },
    last_10_sessions: last10,
    fractional_volume,
    cut_overload,
    source_tag: "LOCAL CSV OVERRIDE",
  };
}

function sblParseHevyCsvText(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter(l => l.trim());
  if (lines.length < 2) return null;
  const headers = sblParseCsvLine(lines[0]).map(h => h.trim().replace(/^\uFEFF/, ""));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = sblParseCsvLine(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = vals[idx] || ""; });
    rows.push(obj);
  }
  return sblParseHevyRows(rows);
}

async function sblFetchHevyProApi(apiKey) {
  // Ready-to-wire Hevy Pro API endpoint (requires valid Hevy Pro api-key)
  const allRows = [];
  let page = 1;
  while (page <= 6) {
    const res = await fetch(`https://api.hevyapp.com/v1/workouts?page=${page}&pageSize=10`, {
      headers: { "api-key": apiKey.trim() },
    });
    if (!res.ok) throw new Error(`Hevy API HTTP ${res.status}`);
    const payload = await res.json();
    const workouts = payload.workouts || [];
    if (!workouts.length) break;
    for (const w of workouts) {
      for (const ex of (w.exercises || [])) {
        for (const s of (ex.sets || [])) {
          allRows.push({
            title: w.title || "Workout",
            start_time: w.start_time,
            end_time: w.end_time,
            exercise_title: ex.title || "",
            set_type: s.type || "normal",
            weight_kg: s.weight_kg ?? "",
            reps: s.reps ?? "",
          });
        }
      }
    }
    if (page >= (payload.page_count || 1)) break;
    page++;
  }
  const parsed = sblParseHevyRows(allRows);
  if (parsed) parsed.source_tag = "HEVY PRO API LIVE";
  return parsed;
}

function renderSblChartSvg(progress, mode) {
  const days = progress.days || [];
  const weighed = days.filter(d => d.weight_kg != null);
  if (!weighed.length) return `<p class="drop-meta">No weigh-in records available yet.</p>`;

  const W = 980, H = 270, padL = 52, padR = 26, padT = 22, padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const isRunway = mode === "24w";
  const is14d = mode === "14d";

  let slice = weighed;
  if (is14d) slice = weighed.slice(-14);

  const lastPt = weighed[weighed.length - 1];
  const lastRolling = lastPt.rolling_7d_kg ?? lastPt.weight_kg;
  const totalRunwayDays = (progress.max_weeks || 24) * 7; // 168
  const remWeeks = Math.max(0, (totalRunwayDays - lastPt.day_index) / 7);
  const projEndKg = Math.round((lastRolling - 0.30 * remWeeks) * 100) / 100;

  // Y bounds
  const yVals = slice.flatMap(d => [d.weight_kg, d.rolling_7d_kg].filter(v => v != null));
  if (isRunway) yVals.push(projEndKg);
  const rawMin = Math.min(...yVals);
  const rawMax = Math.max(...yVals);
  const minY = Math.floor((rawMin - 0.6) * 2) / 2;
  const maxY = Math.ceil((rawMax + 0.6) * 2) / 2;
  const ySpan = Math.max(1.5, maxY - minY);

  const mapY = val => padT + plotH - ((val - minY) / ySpan) * plotH;

  let minX = slice[0].day_index;
  let maxX = isRunway ? totalRunwayDays : Math.max(slice[slice.length - 1].day_index, minX + 1);
  if (isRunway) minX = 1;
  const xSpan = Math.max(1, maxX - minX);
  const mapX = dayIdx => padL + ((dayIdx - minX) / xSpan) * plotW;

  // Horizontal grid lines (5 ticks)
  const yTicks = 5;
  let gridHtml = "";
  for (let i = 0; i <= yTicks; i++) {
    const f = i / yTicks;
    const val = minY + ySpan * f;
    const y = mapY(val);
    gridHtml += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="chart-grid" />`;
    gridHtml += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="chart-axis">${val.toFixed(1)}</text>`;
  }

  // X axis labels
  let xAxisHtml = "";
  if (isRunway) {
    for (let wk = 1; wk <= 22; wk += (wk === 1 ? 1 : 2)) {
      const dayIdx = (wk - 1) * 7 + 1;
      const x = mapX(dayIdx);
      xAxisHtml += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" class="chart-grid" opacity="0.35" />`;
      xAxisHtml += `<text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" class="chart-axis">W${wk}</text>`;
    }
    const x24 = mapX(totalRunwayDays);
    xAxisHtml += `<line x1="${x24.toFixed(1)}" y1="${padT}" x2="${x24.toFixed(1)}" y2="${padT + plotH}" class="chart-grid" opacity="0.35" />`;
    xAxisHtml += `<text x="${x24.toFixed(1)}" y="${H - 10}" text-anchor="end" class="chart-axis">W24</text>`;
  } else {
    const step = Math.max(1, Math.ceil(slice.length / 10));
    slice.forEach((d, idx) => {
      if (idx % step === 0 || idx === slice.length - 1) {
        const x = mapX(d.day_index);
        xAxisHtml += `<text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" class="chart-axis">${esc(d.date_short)}</text>`;
      }
    });
  }

  // Rolling 7D line path
  const rollPts = slice.filter(d => d.rolling_7d_kg != null);
  const rollPath = rollPts
    .map((d, i) => `${i === 0 ? "M" : "L"}${mapX(d.day_index).toFixed(1)},${mapY(d.rolling_7d_kg).toFixed(1)}`)
    .join(" ");

  // Projected -0.30 kg/wk runway line + non-overlapping label
  let projHtml = "";
  if (isRunway) {
    const x1 = mapX(lastPt.day_index);
    const y1 = mapY(lastRolling);
    const x2 = mapX(totalRunwayDays);
    const y2 = mapY(projEndKg);
    const labelY = Math.max(padT + 14, Math.min(padT + plotH - 10, y2 - 10));
    projHtml = `
      <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="sbl-bw-proj" />
      <circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="4" class="sbl-bw-dot-low" />
      <rect x="${(x2 - 196).toFixed(1)}" y="${(labelY - 13).toFixed(1)}" width="194" height="18" fill="var(--paper)" stroke="var(--accent-2)" stroke-width="1" />
      <text x="${(x2 - 6).toFixed(1)}" y="${(labelY - 0.5).toFixed(1)}" text-anchor="end" class="sbl-proj-label">PROJ -0.30 kg/wk → ${projEndKg.toFixed(1)} kg</text>
    `;
  }

  const lowKg = progress.kpis?.cycle_low_kg;
  const dotsHtml = slice.map(d => {
    const cx = mapX(d.day_index);
    const cy = mapY(d.weight_kg);
    const isLow = lowKg != null && d.weight_kg === lowKg;
    const tipTitle = `${d.date_short} (W${d.week} ${d.dow}) · Scale: ${d.weight_kg.toFixed(2)} kg · 7D Avg: ${d.rolling_7d_kg != null ? d.rolling_7d_kg.toFixed(2) + " kg" : "—"}${d.kcal ? ` · ${d.kcal} kcal` : ""}${d.notes ? ` · ${d.notes}` : ""}`;
    return `
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isLow ? 4.8 : 3.8}"
        class="sbl-bw-dot ${isLow ? "sbl-bw-dot-low" : ""}"
        data-date="${esc(d.date_short)} (W${d.week} ${esc(d.dow)})"
        data-scale="${d.weight_kg.toFixed(2)}"
        data-roll="${d.rolling_7d_kg != null ? d.rolling_7d_kg.toFixed(2) : "—"}"
        data-kcal="${d.kcal != null ? d.kcal : "—"}"
        data-note="${esc(d.notes || "")}">
        <title>${esc(tipTitle)}</title>
      </circle>`;
  }).join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sbl-bw-svg" role="img" aria-label="24-Week Bodyweight and 7-Day Rolling Average Chart">
      ${gridHtml}
      ${xAxisHtml}
      <path d="${rollPath}" class="sbl-bw-rolling" />
      ${projHtml}
      ${dotsHtml}
    </svg>`;
}

function renderSblWorkoutDay(plan, dayIdx) {
  const day = (plan.days || [])[dayIdx];
  if (!day) return `<p class="drop-meta">No workout plan loaded.</p>`;
  if (day.is_rest) {
    return `
      <h4 class="sbl-day-banner">${esc(day.code)} · ${esc(day.title)}</h4>
      <div class="sbl-ex-card">
        <div class="sbl-ex-top"><span>Scheduled Recovery Day</span><span class="sbl-badge good">REST</span></div>
        <p class="sbl-ex-notes">Hit 14k step baseline, 4L hydration, 8h sleep, and lock 150g+ protein floor. Avoid extra high-fatigue cardio if systemic fatigue is elevated.</p>
      </div>`;
  }
  const exHtml = (day.exercises || []).map(ex => `
    <div class="sbl-ex-card ${ex.incomplete ? "incomplete" : ""}">
      <div class="sbl-ex-top">
        <span>${esc(ex.name)}</span>
        <span class="sbl-ex-specs">${esc(ex.sets)} sets · ${esc(ex.reps)} reps · ${esc(ex.rest)}</span>
      </div>
      ${ex.incomplete ? `<div style="margin-top:4px;"><span class="sbl-badge alert">MISSING PRESCRIPTION — FLAG COACH</span></div>` : ""}
      ${ex.notes ? `<p class="sbl-ex-notes">${esc(ex.notes)}</p>` : ""}
      ${ex.logged ? `<div class="sbl-ex-logged">Logged: ${esc(ex.logged)}</div>` : ""}
      ${(ex.links || []).length ? `<div class="sbl-ex-links">${ex.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">▶ ${esc(l.label)}</a>`).join("")}</div>` : ""}
    </div>`).join("");
  return `<h4 class="sbl-day-banner">${esc(day.code)} · ${esc(day.title)} (${day.exercise_count} lifts)</h4>${exHtml}`;
}

function renderSblHevyWidgets(hevy) {
  const hs = hevy.summary || {};
  const summaryHtml = `
    <div class="sbl-mini-kpis">
      <div class="sbl-mini-kpi">
        <div class="lbl">12W Sessions</div>
        <div class="val">${hs.total_sessions ?? 0}</div>
        <div class="sub">${hs.sessions_per_week ?? 0}/wk · ${hs.avg_duration_min ?? 0}m avg</div>
      </div>
      <div class="sbl-mini-kpi">
        <div class="lbl">Working Sets</div>
        <div class="val">${hs.working_sets ?? 0}</div>
        <div class="sub">${hs.sets_per_week ?? 0} sets/wk (excl. warmups)</div>
      </div>
      <div class="sbl-mini-kpi">
        <div class="lbl">12W Tonnage</div>
        <div class="val">${Number(hs.total_tonnage_kg || 0).toLocaleString()}</div>
        <div class="sub">kg lifted (${esc(hs.window_start || "")}–${esc(hs.window_end || "")})</div>
      </div>
      <div class="sbl-mini-kpi">
        <div class="lbl">Data Source</div>
        <div class="val" style="font-size:14px;padding-top:4px;">${esc(hevy.source_tag || "DRIVE SYNC")}</div>
        <div class="sub">Strictly last 84 days</div>
      </div>
    </div>`;

  const maxScale = 18;
  const volHtml = (hevy.fractional_volume || []).map(v => {
    const pct = Math.min(100, (v.fractional_per_wk / maxScale) * 100);
    const minMark = Math.min(100, (v.target_min / maxScale) * 100);
    const fillCls = v.status === "UNDER-DOSED" ? "under" : v.status === "LOW" ? "low" : "";
    const badgeCls = v.status === "UNDER-DOSED" ? "alert" : v.status === "LOW" ? "warn" : "good";
    return `
      <div class="sbl-vol-row">
        <div class="sbl-vol-head">
          <span><strong>${esc(v.muscle)}</strong> <span class="sbl-muted">(${v.direct_per_wk}d + ${v.indirect_per_wk}i)</span></span>
          <span><strong>${v.fractional_per_wk}</strong>/wk <span class="sbl-badge ${badgeCls}">${esc(v.status)}</span></span>
        </div>
        <div class="sbl-vol-track" title="Target band: ${v.target_min}–${v.target_max} fractional sets/wk">
          <div class="sbl-vol-fill ${fillCls}" style="width:${pct.toFixed(1)}%"></div>
          <div class="sbl-vol-target-mark" style="left:${minMark.toFixed(1)}%"></div>
        </div>
      </div>`;
  }).join("");

  const ovRows = (hevy.cut_overload || []).map(o => {
    const cls = o.e1rm_delta_pct > 0 ? "sbl-pos" : o.e1rm_delta_pct < 0 ? "sbl-neg" : "sbl-muted";
    const sign = o.e1rm_delta_pct > 0 ? "+" : "";
    return `
      <tr>
        <td>
          <strong>${esc(o.exercise)}</strong>
          <div class="sbl-mono sbl-muted">${o.sessions} sessions${o.overshoot ? ` · <span class="sbl-badge alert">≤4R OVERSHOOT</span>` : ""}</div>
        </td>
        <td class="sbl-mono">${esc(o.first_set)} → ${esc(o.latest_set)}</td>
        <td class="sbl-mono">${esc(o.peak_set)}</td>
        <td class="sbl-mono ${cls}">${sign}${o.e1rm_delta_pct.toFixed(1)}%</td>
      </tr>`;
  }).join("");

  const sessRows = (hevy.last_10_sessions || []).map(s => `
    <tr>
      <td class="sbl-mono">${esc(s.date_short)}</td>
      <td>
        <strong>${esc(s.title)}</strong>
        <div class="sbl-muted" style="font-size:11.5px;">${esc(s.top_exercises)}</div>
      </td>
      <td class="sbl-mono">${s.duration_min}m</td>
      <td class="sbl-mono">${s.working_sets}</td>
      <td class="sbl-mono">${Number(s.tonnage_kg || 0).toLocaleString()} kg</td>
    </tr>`).join("");

  return { summaryHtml, volHtml, ovRows, sessRows };
}

function bindSblChartEvents(progress) {
  const stage = document.getElementById("sblChartStage");
  const tip = document.getElementById("sblChartTooltip");
  if (!stage || !tip) return;
  stage.querySelectorAll(".sbl-bw-dot").forEach(dot => {
    dot.addEventListener("mouseenter", () => {
      const note = dot.dataset.note ? `<br/>Note: ${esc(dot.dataset.note)}` : "";
      tip.innerHTML = `<strong>${esc(dot.dataset.date)}</strong><br/>Scale: ${esc(dot.dataset.scale)} kg · 7D Avg: ${esc(dot.dataset.roll)} kg<br/>Calories: ${esc(dot.dataset.kcal)} kcal${note}`;
      tip.style.display = "block";
    });
    dot.addEventListener("mousemove", e => {
      const rect = stage.getBoundingClientRect();
      let left = e.clientX - rect.left + 12;
      let top = e.clientY - rect.top - 14;
      if (left + 250 > rect.width) left = Math.max(8, left - 260);
      if (top < 4) top = 8;
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    });
    dot.addEventListener("mouseleave", () => { tip.style.display = "none"; });
  });
}

function updateSblHevyDom(hevy) {
  const parts = renderSblHevyWidgets(hevy);
  const sumEl = document.getElementById("sblHevySummary");
  const volEl = document.getElementById("sblFractionalVol");
  const ovEl = document.getElementById("sblCutOverloadBody");
  const sessEl = document.getElementById("sblLast10Body");
  if (sumEl) sumEl.innerHTML = parts.summaryHtml;
  if (volEl) volEl.innerHTML = parts.volHtml;
  if (ovEl) ovEl.innerHTML = parts.ovRows;
  if (sessEl) sessEl.innerHTML = parts.sessRows;
}

function renderSblPage(data) {
  sblState.data = data;
  sblState.hevyOverride = null;

  document.getElementById("editionNo").textContent = data.edition_number || "PAGE 3 · SBL GYMMING";
  document.getElementById("editionDate").textContent = data.edition_date || "";
  document.getElementById("algoForecast").textContent = data.editorial_notes?.forecast || "Cut steady.";
  document.getElementById("pageOwner").textContent = data.owner || "SBL Gymming Editor";
  document.getElementById("updatedAt").textContent = `Synced: ${data.updated_at || "—"}`;
  document.getElementById("tickerContent").textContent = (data.ticker_items || []).join("   ✦   ") || "SBL WIRE ACTIVE";

  const k = data.kpis || {};
  const hk = data.hackathon || {};
  const progress = data.progress || {};
  const plan = data.workout_plan || {};
  const nutr = data.nutrition_plan || {};
  const hevy = data.hevy || {};
  const recs = data.recommendations || { diet: [], training: [] };
  const lit = data.literature || [];
  const hevyParts = renderSblHevyWidgets(hevy);

  const stepsPct = Math.min(100, Math.round(((k.avg_steps_7d || 0) / (k.step_target || 14000)) * 100));
  const deltaSign = (k.delta_vs_w1_kg || 0) > 0 ? "+" : "";
  const rateSign = (k.weekly_rate_kg || 0) > 0 ? "+" : "";
  const tape = (progress.tape_measurements || [])[progress.tape_measurements?.length - 1];

  const syncHtml = (data.sync_ledger || []).map(item => {
    const bCls = item.status === "NEW LOGS" ? "good" : item.status === "UPDATED" ? "warn" : "muted";
    return `
      <div class="sbl-sync-card">
        <div class="sbl-sync-top">
          <span class="sbl-sync-title"><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.label)}</a></span>
          <span class="sbl-badge ${bCls}">${esc(item.status)}</span>
        </div>
        <div class="sbl-sync-meta">${esc(item.name)} · Modified: ${esc(item.modified_human)}</div>
        <div class="sbl-sync-meta">${esc(item.diff_note)}</div>
      </div>`;
  }).join("");

  const dayTabsHtml = (plan.days || []).map((d, idx) => `
    <button class="sbl-day-btn ${d.is_rest ? "rest" : ""} ${idx === sblState.activeDayIdx ? "active" : ""}" data-day-idx="${idx}">
      ${esc(d.code)}${d.is_rest ? "·R" : ""}
    </button>`).join("");

  const mealsHtml = (nutr.meals || []).map(m => `
    <div class="sbl-nutr-block">
      <div class="sbl-nutr-slot">${esc(m.slot)}</div>
      <div class="sbl-nutr-text">${esc(m.items)}</div>
      ${m.swap ? `<div class="sbl-nutr-swap">⇄ ${esc(m.swap)}</div>` : ""}
    </div>`).join("");

  const suppsHtml = (nutr.supplements || []).map(s => `
    <div class="sbl-nutr-block">
      <div class="sbl-nutr-slot">${esc(s.timing)}</div>
      <div class="sbl-nutr-text">${esc(s.items)}</div>
    </div>`).join("");

  const tapeHtml = tape ? `
    <div style="margin-top:10px;">
      <div class="sbl-nutr-slot">W${tape.week} Tape Baseline (${esc(tape.date)}) — Re-Measure Due</div>
      <div class="sbl-tape-strip">
        <div class="sbl-tape-cell">Neck<strong>${tape.neck_cm ?? "—"} cm</strong></div>
        <div class="sbl-tape-cell">Chest<strong>${tape.chest_cm ?? "—"} cm</strong></div>
        <div class="sbl-tape-cell">Waist<strong>${tape.waist_cm ?? "—"} cm</strong></div>
        <div class="sbl-tape-cell">Hips<strong>${tape.hips_cm ?? "—"} cm</strong></div>
        <div class="sbl-tape-cell">Thighs<strong>${tape.thighs_cm ?? "—"} cm</strong></div>
        <div class="sbl-tape-cell">Biceps<strong>${tape.biceps_cm ?? "—"} cm</strong></div>
      </div>
    </div>` : "";

  const progressRowsHtml = (progress.latest_21_days || []).map(d => {
    const macroStr = d.kcal != null
      ? `${d.kcal} kcal · ${d.protein_g ?? "—"}P / ${d.carbs_g ?? "—"}C / ${d.fat_g ?? "—"}F`
      : (d.macros_raw || "—");
    const stepCls = (d.steps || 0) >= 20000 ? "sbl-neg" : (d.steps || 0) >= 14000 ? "sbl-pos" : "sbl-muted";
    return `
      <tr>
        <td class="sbl-mono"><strong>${esc(d.date_short)}</strong> <span class="sbl-muted">W${d.week} ${esc(d.dow)}</span></td>
        <td class="sbl-mono">${d.weight_kg != null ? d.weight_kg.toFixed(2) + " kg" : "—"}</td>
        <td class="sbl-mono"><strong>${d.rolling_7d_kg != null ? d.rolling_7d_kg.toFixed(2) + " kg" : "—"}</strong></td>
        <td class="sbl-mono">${esc(macroStr)}</td>
        <td class="sbl-mono ${stepCls}">${d.steps != null ? Number(d.steps).toLocaleString() : "—"}</td>
        <td>${esc(d.cardio || "—")}${d.notes ? ` · <span class="sbl-muted">${esc(d.notes)}</span>` : ""}</td>
      </tr>`;
  }).join("");

  const renderRecs = list => list.map(r => `
    <div class="sbl-rec-card ${esc(r.severity)}">
      <span class="sbl-badge ${esc(r.severity)}">${esc(r.tag)}</span>
      <h4>${esc(r.title)}</h4>
      <p>${esc(r.body)}</p>
    </div>`).join("");

  const litHtml = lit.map(st => `
    <article class="sbl-lit-card">
      <div>
        <span class="sbl-badge warn">${esc(st.badge)}</span>
        <h3 class="sbl-lit-title"><a href="${esc(st.url)}" target="_blank" rel="noopener">${esc(st.title)}</a></h3>
        <div class="sbl-lit-cite">${esc(st.citation)}</div>
      </div>
      <div class="sbl-lit-part"><strong>1. What They Did</strong>${esc(st.what_they_did)}</div>
      <div class="sbl-lit-part"><strong>2. How They Did It</strong>${esc(st.how_they_did_it)}</div>
      <div class="sbl-lit-part"><strong>3. Results</strong>${esc(st.results)}</div>
      <div class="sbl-lit-part"><strong>4. Conclusion</strong>${esc(st.conclusion)}</div>
      <div class="sbl-lit-applied"><strong>Applied To Your Plan</strong>${esc(st.applied_to_plan)}</div>
    </article>`).join("");

  const body = document.getElementById("newspaperBody");
  body.innerHTML = `
    <!-- 1. Masthead Hero & KPI Ledger -->
    <section class="hero-banner">
      <div class="kicker">${esc(data.section_name)} · ${esc(data.channel_badge)}</div>
      <h2 class="hero-headline">${esc(data.headline)}</h2>
      <p class="hero-sub">${esc(data.subheadline)}</p>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">7-Day Rolling Avg Weight</div>
          <div class="kpi-val money">${Number(k.rolling_7d_kg || 0).toFixed(2)} kg</div>
          <div class="kpi-sub">${deltaSign}${Number(k.delta_vs_w1_kg || 0).toFixed(2)} kg vs W1 (${Number(k.w1_avg_kg || 0).toFixed(2)}) · Scale ${Number(k.latest_scale_kg || 0).toFixed(2)} (${esc(k.latest_scale_date)})</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Cycle Low &amp; Weekly Rate</div>
          <div class="kpi-val">${Number(k.cycle_low_kg || 0).toFixed(2)} kg</div>
          <div class="kpi-sub">Low ${esc(k.cycle_low_date)} · ${rateSign}${Number(k.weekly_rate_kg || 0).toFixed(2)} kg/wk (${k.elapsed_weeks} wks)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">7D Avg Calories &amp; Protein</div>
          <div class="kpi-val">${Number(k.avg_kcal_7d || 0).toLocaleString()} kcal</div>
          <div class="kpi-sub">${k.avg_protein_7d ?? 0}g P (${Number(k.protein_g_per_kg || 0).toFixed(2)} g/kg) · ${k.avg_carbs_7d ?? 0}C · ${k.avg_fat_7d ?? 0}F</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">7D Avg Steps vs 14k Target</div>
          <div class="kpi-val">${Number(k.avg_steps_7d || 0).toLocaleString()}</div>
          <div class="kpi-sub">Target ${Number(k.step_target || 14000).toLocaleString()} (${(k.steps_delta || 0) >= 0 ? "+" : ""}${Number(k.steps_delta || 0).toLocaleString()}) · ${k.steps_20k_days || 0} days ≥20k</div>
          <div class="geo-bar-wrap">
            <div class="geo-bar-fill" style="width:${stepsPct}%;background:var(--accent-2)"></div>
          </div>
        </div>
      </div>

      <div class="exchange-strip">
        <div class="stock-pill"><span><strong>$CUT</strong> W${progress.current_week || 7}/24</span><span class="stock-up">${deltaSign}${Number(k.delta_vs_w1_kg || 0).toFixed(2)} KG</span></div>
        <div class="stock-pill"><span><strong>$HEVY</strong> 12W Tonnage</span><span class="stock-up">${Number(hevy.summary?.total_tonnage_kg || 0).toLocaleString()} KG</span></div>
        <div class="stock-pill"><span><strong>$PROT</strong> 7D Floor</span><span class="${(k.protein_g_per_kg || 0) >= 2.0 ? "stock-up" : "stock-down"}">${Number(k.protein_g_per_kg || 0).toFixed(2)} G/KG</span></div>
        <div class="stock-pill"><span><strong>$LEGS</strong> Quads/Calves</span><span class="stock-down">UNDER-DOSED</span></div>
      </div>
    </section>

    <!-- 2. Breaking Special Dispatch — Hevy Labs €11,000 Hackathon -->
    <section class="sbl-dispatch">
      <div class="sbl-dispatch-top">
        <span class="kicker">${esc(hk.kicker)}</span>
        <span class="badge red">OPEN: ${esc(hk.window)} · WINNERS: ${esc(hk.winners_date)}</span>
      </div>
      <h3 class="sbl-dispatch-headline">${esc(hk.headline)}</h3>
      <div class="sbl-dispatch-meta">
        <span class="badge">PRIZE POOL: ${esc(hk.prize_pool)}</span>
        <span class="badge">AUTH: HEVY OAUTH (SHARED) / PRO API-KEY (PERSONAL)</span>
      </div>
      <p style="margin:6px 0;">${esc(hk.summary)}</p>
      <div class="sbl-pitch-box">
        <strong>OUR SBL × HEVY LABS SUBMISSION PITCH ANGLE</strong>
        ${esc(hk.pitch_angle)}
      </div>
      <div class="sbl-link-row">
        ${(hk.links || []).map(l => `<a class="sbl-btn-link" href="${esc(l.url)}" target="_blank" rel="noopener">↗ ${esc(l.label)}</a>`).join("")}
      </div>
    </section>

    <!-- 3. Interactive 24-Week Bodyweight & 7-Day Rolling Average SVG Chart -->
    <section class="chart-section">
      <div class="chart-head">
        <div>
          <span class="kicker">BODYWEIGHT TELEMETRY · 24-WEEK CUT RUNWAY (W1 = NOV 2, 2026)</span>
          <h3 class="chart-title">Daily Scale Weigh-Ins &amp; 7-Day Rolling Average</h3>
        </div>
        <div class="sbl-chart-controls" id="sblChartModes">
          <button class="sbl-toggle-btn ${sblState.chartMode === "w1" ? "active" : ""}" data-mode="w1">W1–CURRENT</button>
          <button class="sbl-toggle-btn ${sblState.chartMode === "14d" ? "active" : ""}" data-mode="14d">LAST 14D</button>
          <button class="sbl-toggle-btn ${sblState.chartMode === "24w" ? "active" : ""}" data-mode="24w">24-WEEK RUNWAY</button>
        </div>
      </div>
      <div class="chart-legend" style="margin-bottom:8px;">
        <span><i class="leg-dot solid"></i> 7-Day Rolling Avg</span>
        <span>● Daily Weigh-In (hover for macros/notes)</span>
        <span><i class="leg-dot dashed" style="border-color:var(--accent-2)"></i> Projected -0.30 kg/wk (Runway)</span>
      </div>
      <div class="sbl-chart-stage" id="sblChartStage">
        <div id="sblChartSvgWrap">${renderSblChartSvg(progress, sblState.chartMode)}</div>
        <div class="sbl-tooltip" id="sblChartTooltip"></div>
      </div>
    </section>

    <!-- 4. Spreadsheet Sync & Diff Ledger -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">GOOGLE DRIVE WIRE · REPEATABLE SYNC LEDGER</div>
          <h2 class="sbl-section-title">Synced Sources &amp; Row-Diff Status</h2>
        </div>
        <span class="badge">CLI: python sync_page3.py</span>
      </div>
      <div class="sbl-sync-grid">${syncHtml}</div>
    </section>

    <!-- 5. The Iron Desk (3-Column Broadsheet) -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">THE IRON DESK · 8-DAY SPLIT · NUTRITION · HEVY 12W VOLUME</div>
          <h2 class="sbl-section-title">Training, Fuel &amp; Fractional Volume Audit</h2>
        </div>
        <span class="badge">${esc(plan.split_name)}</span>
      </div>

      <div class="sbl-iron-grid">
        <!-- Col 1: Interactive D1-D8 Workout Plan -->
        <div class="col-box">
          <h4 class="col-heading"><span>WORKOUT PLAN (D1–D8)</span><span>${plan.training_days || 5}T / ${plan.rest_days || 3}R</span></h4>
          <div class="sbl-day-tabs" id="sblDayTabs">${dayTabsHtml}</div>
          <div id="sblDayPanel">${renderSblWorkoutDay(plan, sblState.activeDayIdx)}</div>
        </div>

        <!-- Col 2: Daily Nutrition Plan -->
        <div class="col-box">
          <h4 class="col-heading"><span>NUTRITION &amp; SUPPLEMENTS</span><span>DAILY PROTOCOL</span></h4>
          ${mealsHtml}
          <h4 class="col-heading" style="margin-top:12px;"><span>AM / PRE-WO / PM STACK</span><span>TIMED</span></h4>
          ${suppsHtml}
          <h4 class="col-heading" style="margin-top:12px;"><span>CARDIO &amp; NON-NEGOTIABLES</span><span>4L · 8H · 14K</span></h4>
          <ul class="sbl-rule-list">
            ${(nutr.rules || []).map(r => `<li>${esc(r)}</li>`).join("")}
          </ul>
          ${tapeHtml}
        </div>

        <!-- Col 3: Hevy 12W Summary + CSV Dropzone + Fractional Volume -->
        <div class="col-box">
          <h4 class="col-heading"><span>HEVY 12-WEEK ENGINE</span><span>PELLAND 2026</span></h4>
          <div id="sblHevySummary">${hevyParts.summaryHtml}</div>

          <label class="sbl-dropzone" id="sblCsvDropzone">
            <input type="file" id="sblCsvInput" accept=".csv,text/csv" />
            <strong>⬆ DROP OR CLICK TO LOAD <code>workouts.csv</code></strong>
            <span class="sbl-drop-sub" id="sblDropStatus">Client-side override · Last 12W + Cut-Phase e1RM recalculated live</span>
          </label>

          <div class="sbl-api-bar">
            <input type="password" class="sbl-api-input" id="sblHevyApiKey" placeholder="Hevy Pro api-key (api.hevyapp.com/v1/workouts)" />
            <button class="btn-press" id="sblHevyApiBtn" title="Fetch directly from Hevy Pro API">SYNC API</button>
            <button class="btn-press" id="sblHevyResetBtn" style="display:none;" title="Revert to synced page3.json">RESET</button>
          </div>

          <h4 class="col-heading"><span>ACTUAL 12W FRACTIONAL SETS/WK</span><span>1.0D + 0.5I</span></h4>
          <div id="sblFractionalVol">${hevyParts.volHtml}</div>
        </div>
      </div>
    </section>

    <!-- 6. 12-Week Hevy Logbook & Cut-Phase Progressive Overload Desk -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">HEVY LOGBOOK · CUT PHASE MEASURED FROM NOV 2, 2026 ONWARD</div>
          <h2 class="sbl-section-title">Cut-Phase Progressive Overload &amp; Last 10 Sessions</h2>
        </div>
        <span class="badge">WARMUPS EXCLUDED · EPLEY e1RM</span>
      </div>
      <div class="sbl-two-col">
        <div>
          <h4 class="col-heading"><span>CUT-PHASE PROGRESSION (NOV 2 → PRESENT)</span><span>${(hevy.cut_overload || []).length} LIFTS</span></h4>
          <div class="sbl-table-scroll">
            <table class="sbl-table">
              <thead>
                <tr><th>Exercise</th><th>First → Latest</th><th>Peak</th><th>e1RM Δ%</th></tr>
              </thead>
              <tbody id="sblCutOverloadBody">${hevyParts.ovRows}</tbody>
            </table>
          </div>
        </div>
        <div>
          <h4 class="col-heading"><span>LAST 10 HEVY SESSIONS</span><span>12-WEEK WINDOW</span></h4>
          <div class="sbl-table-scroll">
            <table class="sbl-table">
              <thead>
                <tr><th>Date</th><th>Session &amp; Lifts</th><th>Dur</th><th>Sets</th><th>Tonnage</th></tr>
              </thead>
              <tbody id="sblLast10Body">${hevyParts.sessRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    </section>

    <!-- 7. Daily Progress Ledger (Latest 21 Logged Days) -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">DAILY PROGRESS LEDGER · LATEST 21 LOGGED DAYS</div>
          <h2 class="sbl-section-title">Scale, 7-Day Rolling Average, Macros, Steps &amp; Cardio</h2>
        </div>
        <span class="badge">${progress.logged_days_count || 0} TOTAL DAYS LOGGED</span>
      </div>
      <div class="sbl-table-scroll">
        <table class="sbl-table">
          <thead>
            <tr>
              <th>Date / Wk</th>
              <th>Scale</th>
              <th>7D Avg</th>
              <th>Calories &amp; P / C / F</th>
              <th>Steps</th>
              <th>Cardio &amp; Notes</th>
            </tr>
          </thead>
          <tbody>${progressRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <!-- 8. Science-Based Recommendations (Diet + Training) -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">COACHING &amp; ANALYTICS DESK · GROUNDED IN YOUR LIVE NUMBERS</div>
          <h2 class="sbl-section-title">Science-Based Recommendations (Diet + Training)</h2>
        </div>
        <span class="badge red">DATA-DRIVEN AUDITS</span>
      </div>
      <div class="sbl-rec-grid">
        <div>
          <h4 class="col-heading"><span>DIET, RECOVERY &amp; CARDIO AUDITS</span><span>${(recs.diet || []).length} ITEMS</span></h4>
          ${renderRecs(recs.diet || [])}
        </div>
        <div>
          <h4 class="col-heading"><span>TRAINING, VOLUME &amp; OVERLOAD AUDITS</span><span>${(recs.training || []).length} ITEMS</span></h4>
          ${renderRecs(recs.training || [])}
        </div>
      </div>
    </section>

    <!-- 9. The SBL Literature Desk (Newest 2025-2026 Peer-Reviewed Research) -->
    <section class="sbl-section">
      <div class="sbl-section-head">
        <div>
          <div class="kicker">THE SBL LITERATURE DESK · 2025–2026 PEER-REVIEWED RESISTANCE TRAINING</div>
          <h2 class="sbl-section-title">Latest Hypertrophy &amp; Strength Science Applied To Your Plan</h2>
        </div>
        <span class="badge">${lit.length} PEER-REVIEWED STUDIES</span>
      </div>
      <div class="sbl-lit-grid">${litHtml}</div>
    </section>
  `;

  // Wire interactive controls
  bindSblChartEvents(progress);

  document.querySelectorAll("#sblChartModes .sbl-toggle-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      sblState.chartMode = btn.dataset.mode;
      document.querySelectorAll("#sblChartModes .sbl-toggle-btn").forEach(b => b.classList.toggle("active", b === btn));
      const wrap = document.getElementById("sblChartSvgWrap");
      if (wrap) {
        wrap.innerHTML = renderSblChartSvg(progress, sblState.chartMode);
        bindSblChartEvents(progress);
      }
    });
  });

  document.querySelectorAll("#sblDayTabs .sbl-day-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      sblState.activeDayIdx = Number(btn.dataset.dayIdx);
      document.querySelectorAll("#sblDayTabs .sbl-day-btn").forEach(b => b.classList.toggle("active", b === btn));
      const panel = document.getElementById("sblDayPanel");
      if (panel) panel.innerHTML = renderSblWorkoutDay(plan, sblState.activeDayIdx);
    });
  });

  // Wire client-side workouts.csv drag-and-drop & file input override
  const dropzone = document.getElementById("sblCsvDropzone");
  const csvInput = document.getElementById("sblCsvInput");
  const dropStatus = document.getElementById("sblDropStatus");
  const resetBtn = document.getElementById("sblHevyResetBtn");

  const handleCsvFile = file => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = sblParseHevyCsvText(String(reader.result || ""));
      if (!parsed) {
        dropStatus.textContent = "Could not parse workouts.csv — check Hevy CSV headers.";
        return;
      }
      sblState.hevyOverride = parsed;
      updateSblHevyDom(parsed);
      dropStatus.textContent = `Loaded ${file.name} (${parsed.summary.total_sessions} sessions / ${parsed.summary.working_sets} sets in last 12W)`;
      if (resetBtn) resetBtn.style.display = "inline-block";
    };
    reader.readAsText(file);
  };

  if (csvInput) {
    csvInput.addEventListener("change", e => handleCsvFile(e.target.files?.[0]));
  }
  if (dropzone) {
    ["dragenter", "dragover"].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
    dropzone.addEventListener("drop", e => handleCsvFile(e.dataTransfer?.files?.[0]));
  }

  // Wire ready-to-use Hevy Pro API button
  const apiBtn = document.getElementById("sblHevyApiBtn");
  const apiInput = document.getElementById("sblHevyApiKey");
  if (apiBtn && apiInput) {
    apiBtn.addEventListener("click", async () => {
      const key = apiInput.value.trim();
      if (!key) { dropStatus.textContent = "Enter a Hevy Pro api-key to pull live from api.hevyapp.com/v1/workouts."; return; }
      dropStatus.textContent = "Querying Hevy Pro API...";
      try {
        const parsed = await sblFetchHevyProApi(key);
        if (!parsed) { dropStatus.textContent = "Hevy API returned 0 workouts."; return; }
        sblState.hevyOverride = parsed;
        updateSblHevyDom(parsed);
        dropStatus.textContent = `Live Hevy Pro API synced (${parsed.summary.total_sessions} sessions in 12W)`;
        if (resetBtn) resetBtn.style.display = "inline-block";
      } catch (err) {
        dropStatus.textContent = `Hevy API error: ${err.message}`;
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      sblState.hevyOverride = null;
      updateSblHevyDom(hevy);
      dropStatus.textContent = "Reverted to Google Drive synced page3.json";
      resetBtn.style.display = "none";
    });
  }

  updateClocks();
}
