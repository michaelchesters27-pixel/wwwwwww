const state = {
  data: null,
  loading: false,
  adminPassword: localStorage.getItem("eve_admin_password") || "",
  alarmSoundEnabled: localStorage.getItem("eve_alarm_sound_enabled") === "true",
  playedAlarmIds: new Set()
};

const $ = (id) => document.getElementById(id);

function fmtTime(iso) {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d);
}

function fmtDateTime(iso) {
  if (!iso) return "waiting for first result";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "waiting for first result";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d);
}

function formatPrice(value, symbol = "") {
  const n = Number(value);
  if (!Number.isFinite(n)) return "--";
  if (symbol.includes("JPY")) return n.toFixed(3);
  if (symbol.includes("BTC")) return n.toFixed(2);
  if (symbol.includes("ETH") || symbol.includes("SOL") || symbol.includes("XAU") || symbol.includes("XAG")) return n.toFixed(2);
  return n.toFixed(5);
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function showToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add("hidden"), 4200);
}

function badgeClass(bias) {
  if (bias === "bullish") return "bias-bullish";
  if (bias === "bearish") return "bias-bearish";
  return "bias-mixed";
}

function shortBiasLabel(bias) {
  if (bias === "bullish") return "BULL";
  if (bias === "bearish") return "BEAR";
  if (bias === "closed") return "CLOSED";
  if (bias === "stale") return "STALE";
  return "MIX";
}

function tfPill(label, bias) {
  const b = bias || "mixed";
  return `<span class="tf-pill ${b}">${label} ${shortBiasLabel(b)}</span>`;
}

function eventText(type, dir, level, time, symbol) {
  if (!type || !level) return "--";
  return `${dir || ""} ${type} ${formatPrice(level, symbol)}${time ? ` @ ${fmtTime(time)}` : ""}`;
}

function setClock() { $("ukClock").textContent = fmtTime(new Date().toISOString()); }

function modeLabel(mode) {
  if (!mode) return "Waiting";
  if (mode === "weekend_crypto_only") return "Weekend: Crypto Only";
  if (mode === "scanner_off") return "Scanner Off";
  if (mode === "weekday") return "Weekday Markets";
  return mode.replaceAll("_", " ");
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.adminPassword ? { "x-eve-admin-password": state.adminPassword } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

async function loadLatest() {
  if (state.loading) return;
  state.loading = true;
  try {
    const data = await api("/.netlify/functions/latest-results");
    state.data = data;
    render(data);
  } catch (err) {
    showToast(err.message || "Could not load EVE Structure results");
  } finally {
    state.loading = false;
  }
}

function render(data) {
  const run = data.latest_run;
  const scannerEnabled = data.scanner_enabled !== false;
  $("scannerState").textContent = scannerEnabled ? "ON" : "OFF";
  $("marketMode").textContent = modeLabel(run?.mode);
  $("nextScan").textContent = fmtTime(data.next_scan_at);
  $("lastScan").textContent = `Last scan: ${fmtDateTime(run?.completed_at || run?.started_at)}`;
  $("openCount").textContent = `Markets open: ${run?.markets_open ?? 0} / ${run?.markets_requested ?? 12}`;
  $("coreStatus").textContent = scannerEnabled ? "STRUCTURE" : "PAUSED";
  $("toggleBtn").textContent = scannerEnabled ? "Turn Scanner Off" : "Turn Scanner On";
  $("soundBtn").textContent = state.alarmSoundEnabled ? "Alarm Sound Enabled" : "Enable Alarm Sound";

  renderTop(data.top);
  renderLeaders(data);
  renderGrid(data.markets || [], data.price_alarms || []);
  renderAlarmPanel(data.price_alarms || []);
  renderTable(data.markets || []);
  handleTriggeredAlarms(data.price_alarms || []);
}

function renderTop(top) {
  const empty = $("topPickEmpty");
  const content = $("topPickContent");
  if (!top) { empty.classList.remove("hidden"); content.classList.add("hidden"); return; }
  empty.classList.add("hidden"); content.classList.remove("hidden");
  $("topSymbol").textContent = top.symbol;
  $("topScore").textContent = Math.round(Number(top.score || 0));
  $("topReason").textContent = top.reason || "No reason saved.";
  const pill = $("topBias");
  pill.textContent = `${top.structure_bias || "mixed"} • ${top.status || "structure"}`;
  pill.className = `bias-pill ${badgeClass(top.structure_bias)}`;
}

function renderLeader(elId, item) {
  const el = $(elId);
  const strong = el.querySelector("strong");
  const small = el.querySelector("small");
  if (!item) { strong.textContent = "--"; small.textContent = "No open market"; return; }
  strong.textContent = item.symbol;
  small.textContent = `${Math.round(item.score || 0)}% • ${item.structure_bias} • ${item.status}`;
}

function renderLeaders(data) {
  renderLeader("leaderForex", data.leaders?.forex);
  renderLeader("leaderMetal", data.leaders?.metal);
  renderLeader("leaderCrypto", data.leaders?.crypto);
  const latest = (data.markets || []).filter((m) => m.latest_event_time).sort((a,b) => new Date(b.latest_event_time) - new Date(a.latest_event_time))[0];
  const card = $("latestEventCard");
  card.querySelector("strong").textContent = latest ? latest.symbol : "--";
  card.querySelector("small").textContent = latest ? eventText(latest.latest_event_type, latest.latest_event_direction, latest.latest_event_level, latest.latest_event_time, latest.symbol) : "Waiting";
}

function latestAlarmForSymbol(alarms, symbol) { return alarms.find((a) => a.symbol === symbol && !a.acknowledged_at) || null; }
function activeEventAlarm(alarms, symbol, type) { return alarms.find((a) => a.symbol === symbol && a.alarm_type === type && a.is_active && !a.is_triggered); }

function renderGrid(markets, alarms) {
  const grid = $("marketGrid");
  if (!markets.length) {
    grid.innerHTML = `<div class="market-card"><div class="market-symbol">No structure scan yet</div><p class="card-reason">Run the EVE Structure SQL, add TWELVEDATA_API_KEY, then press Scan Now.</p></div>`;
    return;
  }

  grid.innerHTML = markets.map((m) => {
    const score = Math.round(Number(m.score || 0));
    const bias = m.structure_bias || "mixed";
    const classes = ["market-card", bias];
    if (!m.is_open || m.is_stale) classes.push("closed");
    if (m.rank === 1) classes.push("best");
    const rank = m.rank ? `#${m.rank}` : (m.is_open ? "OPEN" : "CLOSED");
    const alarm = latestAlarmForSymbol(alarms, m.symbol);
    const alarmText = alarm
      ? `${alarm.is_triggered ? "ALARM HIT" : "Alarm"} ${alarm.alarm_type}${alarm.target_price ? ` ${formatPrice(alarm.target_price, m.symbol)}` : ""}`
      : "Set Price Alarm";
    const chochActive = activeEventAlarm(alarms, m.symbol, "choch") ? "ON" : "CHoCH";
    const bosActive = activeEventAlarm(alarms, m.symbol, "bos") ? "ON" : "BOS";
    const flipActive = activeEventAlarm(alarms, m.symbol, "bias_flip") ? "ON" : "Flip";

    return `
      <article class="${classes.join(" ")}">
        <div class="market-meta"><span>${rank}</span><span>${m.asset_class}</span></div>
        <div class="market-symbol">${m.symbol}</div>
        <div class="price-row">Latest: <strong>${formatPrice(m.latest_price, m.symbol)}</strong></div>
        <div class="bias-pill ${badgeClass(bias)}">${bias} • ${m.status || "structure"}</div>
        <div class="tf-stack">${tfPill("H1", m.h1_bias)}${tfPill("M15", m.m15_bias)}${tfPill("M5", m.m5_bias)}</div>
        <div class="zone-mini"><span>CHoCH</span><strong>${eventText("", m.choch_direction, m.choch_level, m.choch_time, m.symbol)}</strong></div>
        <div class="zone-mini"><span>BOS</span><strong>${eventText("", m.bos_direction, m.bos_level, m.bos_time, m.symbol)}</strong></div>
        <div class="market-line"><div class="pulse-meter"><div style="width:${score}%"></div></div><div class="score-mini">${score}%</div></div>
        <p class="card-reason">${escapeHtml(m.reason || "No reason saved.")}</p>
        <button class="alarm-btn ${alarm?.is_triggered ? "alarm-hit" : ""}" data-symbol="${m.symbol}" data-price="${m.latest_price || ""}">${escapeHtml(alarmText)}</button>
        <div class="alarm-mini-row">
          <button class="mini-alarm" data-symbol="${m.symbol}" data-type="choch">${chochActive}</button>
          <button class="mini-alarm" data-symbol="${m.symbol}" data-type="bos">${bosActive}</button>
          <button class="mini-alarm" data-symbol="${m.symbol}" data-type="bias_flip">${flipActive}</button>
        </div>
      </article>`;
  }).join("");
}

function renderAlarmPanel(alarms) {
  const list = $("alarmList");
  if (!alarms.length) { list.innerHTML = `<div class="alarm-empty">No structure alarms set.</div>`; return; }
  list.innerHTML = alarms.map((a) => {
    const stateText = a.acknowledged_at ? "Acknowledged" : a.is_triggered ? "Triggered" : a.is_active ? "Active" : "Inactive";
    const classes = ["alarm-item"];
    if (a.is_triggered && !a.acknowledged_at) classes.push("triggered");
    const detail = a.alarm_type === "custom_price"
      ? `${a.trigger_direction} ${formatPrice(a.target_price, a.symbol)}`
      : a.alarm_type.toUpperCase().replace("_", " ");
    return `<div class="${classes.join(" ")}"><div><strong>${a.symbol}</strong><span>${stateText} • ${detail}</span><small>${a.triggered_at ? `Triggered ${fmtDateTime(a.triggered_at)}` : `Last checked ${fmtTime(a.last_checked_at)}`}</small></div><div class="alarm-actions"><button data-ack="${a.id}">Ack</button><button data-del="${a.id}">Delete</button></div></div>`;
  }).join("");
}

function renderTable(markets) {
  const body = $("rankingBody");
  if (!markets.length) { body.innerHTML = `<tr><td colspan="8">No structure results yet.</td></tr>`; return; }
  body.innerHTML = markets.map((m) => `<tr>
    <td>${m.rank || (m.is_open ? "OPEN" : "--")}</td>
    <td>${m.symbol}</td>
    <td>${m.asset_class}</td>
    <td>${m.structure_bias}</td>
    <td>${Math.round(Number(m.score || 0))}%</td>
    <td>${eventText("", m.choch_direction, m.choch_level, m.choch_time, m.symbol)}</td>
    <td>${eventText("", m.bos_direction, m.bos_level, m.bos_time, m.symbol)}</td>
    <td>${escapeHtml(m.reason || m.status || "")}</td>
  </tr>`).join("");
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine"; osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.0);
    osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 1.05);
  } catch (_) {}
}

function handleTriggeredAlarms(alarms) {
  const active = alarms.filter((a) => a.is_triggered && !a.acknowledged_at);
  const banner = $("alarmBanner");
  if (!active.length) { banner.classList.add("hidden"); return; }
  const first = active[0];
  $("alarmTitle").textContent = "EVE STRUCTURE ALARM";
  $("alarmText").textContent = `${first.symbol} ${first.alarm_type}${first.target_price ? ` ${formatPrice(first.target_price, first.symbol)}` : ""}`;
  banner.classList.remove("hidden");
  if (state.alarmSoundEnabled && !state.playedAlarmIds.has(first.id)) { state.playedAlarmIds.add(first.id); beep(); }
}

async function toggleScanner() {
  const enabled = !(state.data?.scanner_enabled !== false);
  await api("/.netlify/functions/toggle-scanner", { method: "POST", body: JSON.stringify({ enabled }) });
  showToast(enabled ? "EVE Structure turned ON" : "EVE Structure turned OFF");
  await loadLatest();
}

async function manualScan() {
  showToast("Running EVE Structure scan...");
  await api("/.netlify/functions/manual-scan", { method: "POST", body: JSON.stringify({}) });
  await loadLatest();
}

async function createPriceAlarm(symbol, latestPrice) {
  const value = prompt(`Set custom price alarm for ${symbol}\nLatest: ${formatPrice(latestPrice, symbol)}\nEnter target price:`);
  if (!value) return;
  await api("/.netlify/functions/price-alarms", { method: "POST", body: JSON.stringify({ action: "create_custom", symbol, target_price: value, trigger_direction: "auto" }) });
  showToast(`${symbol} price alarm set`);
  await loadLatest();
}

async function toggleEventAlarm(symbol, type) {
  await api("/.netlify/functions/price-alarms", { method: "POST", body: JSON.stringify({ action: "toggle_event", symbol, alarm_type: type, enabled: true }) });
  showToast(`${symbol} ${type.toUpperCase()} alarm turned on`);
  await loadLatest();
}

async function acknowledgeAll() {
  await api("/.netlify/functions/price-alarms", { method: "POST", body: JSON.stringify({ action: "acknowledge_all" }) });
  await loadLatest();
}

async function alarmAction(action, id) {
  await api("/.netlify/functions/price-alarms", { method: "POST", body: JSON.stringify({ action, id }) });
  await loadLatest();
}

function setPassword() {
  const value = prompt("Enter EVE admin password for this browser:", state.adminPassword || "");
  if (value === null) return;
  state.adminPassword = value.trim();
  localStorage.setItem("eve_admin_password", state.adminPassword);
  showToast("Admin password saved in this browser");
}

function enableSound() {
  state.alarmSoundEnabled = true;
  localStorage.setItem("eve_alarm_sound_enabled", "true");
  beep();
  $("soundBtn").textContent = "Alarm Sound Enabled";
  showToast("Alarm sound enabled");
}

document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.id === "refreshBtn") loadLatest();
  if (t.id === "toggleBtn") toggleScanner().catch((err) => showToast(err.message));
  if (t.id === "manualScanBtn") manualScan().catch((err) => showToast(err.message));
  if (t.id === "passwordBtn") setPassword();
  if (t.id === "soundBtn") enableSound();
  if (t.id === "ackAllBtn" || t.id === "ackBannerBtn") acknowledgeAll().catch((err) => showToast(err.message));
  if (t.classList.contains("alarm-btn")) createPriceAlarm(t.dataset.symbol, t.dataset.price).catch((err) => showToast(err.message));
  if (t.classList.contains("mini-alarm")) toggleEventAlarm(t.dataset.symbol, t.dataset.type).catch((err) => showToast(err.message));
  if (t.dataset.ack) alarmAction("acknowledge", t.dataset.ack).catch((err) => showToast(err.message));
  if (t.dataset.del) alarmAction("delete", t.dataset.del).catch((err) => showToast(err.message));
});

setInterval(setClock, 1000);
setInterval(loadLatest, 30000);
setClock();
loadLatest();
