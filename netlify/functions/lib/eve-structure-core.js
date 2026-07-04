const { getSupabase } = require("./supabase");

const DEFAULT_MARKETS = [
  { symbol: "XAU/USD", display_name: "Gold", asset_class: "metal", enabled: true, scan_priority: 1 },
  { symbol: "XAG/USD", display_name: "Silver", asset_class: "metal", enabled: true, scan_priority: 2 },
  { symbol: "EUR/USD", display_name: "Euro / Dollar", asset_class: "forex", enabled: true, scan_priority: 3 },
  { symbol: "GBP/USD", display_name: "Pound / Dollar", asset_class: "forex", enabled: true, scan_priority: 4 },
  { symbol: "USD/JPY", display_name: "Dollar / Yen", asset_class: "forex", enabled: true, scan_priority: 5 },
  { symbol: "AUD/USD", display_name: "Aussie / Dollar", asset_class: "forex", enabled: true, scan_priority: 6 },
  { symbol: "USD/CAD", display_name: "Dollar / Cad", asset_class: "forex", enabled: true, scan_priority: 7 },
  { symbol: "EUR/JPY", display_name: "Euro / Yen", asset_class: "forex", enabled: true, scan_priority: 8 },
  { symbol: "GBP/JPY", display_name: "Pound / Yen", asset_class: "forex", enabled: true, scan_priority: 9 },
  { symbol: "BTC/USD", display_name: "Bitcoin", asset_class: "crypto", enabled: true, scan_priority: 10 },
  { symbol: "ETH/USD", display_name: "Ethereum", asset_class: "crypto", enabled: true, scan_priority: 11 },
  { symbol: "SOL/USD", display_name: "Solana", asset_class: "crypto", enabled: true, scan_priority: 12 }
];

const TIMEFRAMES = ["h1", "m15", "m5"];

const INTERVALS = [
  { key: "h1", td: "1h", outputsize: 220 },
  { key: "m15", td: "15min", outputsize: 220 },
  { key: "m5", td: "5min", outputsize: 220 }
];

function clamp(n, min, max) { return Math.max(min, Math.min(max, Number.isFinite(n) ? n : 0)); }
function round(n, dp = 2) { const p = Math.pow(10, dp); return Math.round((Number(n) || 0) * p) / p; }
function mean(arr) { const clean = arr.filter(Number.isFinite); return clean.length ? clean.reduce((a,b)=>a+b,0) / clean.length : 0; }
function fmtLevel(level) { return Number.isFinite(Number(level)) ? Number(level) : null; }

function dateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const obj = {};
  for (const p of parts) obj[p.type] = p.value;
  const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dayOfWeek: weekdays[obj.weekday], hour: Number(obj.hour), minute: Number(obj.minute) };
}

function sessionScore(market, londonMinutes) {
  const hour = Math.floor(londonMinutes / 60);
  if (market.asset_class === "crypto") {
    if (hour >= 12 && hour <= 22) return 85;
    if (hour >= 7 && hour < 12) return 75;
    return 65;
  }
  if (market.asset_class === "metal") {
    if (hour >= 12 && hour <= 21) return 100;
    if (hour >= 7 && hour < 12) return 85;
    if (hour >= 22 || hour < 1) return 55;
    return 45;
  }
  if (market.asset_class === "forex") {
    if (hour >= 7 && hour < 12) return 95;
    if (hour >= 12 && hour <= 17) return 100;
    if (hour >= 18 && hour <= 21) return 65;
    if (hour >= 23 || hour < 6) return 45;
    return 60;
  }
  return 50;
}

function marketOpenInfo(market, now = new Date()) {
  const ny = dateParts(now, "America/New_York");
  const london = dateParts(now, "Europe/London");
  const minutesNY = ny.hour * 60 + ny.minute;
  const minutesLondon = london.hour * 60 + london.minute;

  if (market.asset_class === "crypto") {
    return { is_open: true, mode: "crypto_24_7", reason: "Crypto open 24/7", session_score: sessionScore(market, minutesLondon) };
  }

  if (market.asset_class === "forex") {
    const open =
      (ny.dayOfWeek === 0 && minutesNY >= 17 * 60 + 5) ||
      (ny.dayOfWeek >= 1 && ny.dayOfWeek <= 4) ||
      (ny.dayOfWeek === 5 && minutesNY <= 16 * 60 + 55);
    return { is_open: open, mode: open ? "weekday" : "closed", reason: open ? "Forex market open" : "Forex market closed", session_score: open ? sessionScore(market, minutesLondon) : 0 };
  }

  if (market.asset_class === "metal") {
    const broadlyOpen =
      (ny.dayOfWeek === 0 && minutesNY >= 18 * 60 + 5) ||
      (ny.dayOfWeek >= 1 && ny.dayOfWeek <= 4) ||
      (ny.dayOfWeek === 5 && minutesNY <= 16 * 60 + 55);
    const dailyBreak = ny.dayOfWeek >= 1 && ny.dayOfWeek <= 5 && minutesNY >= 16 * 60 + 55 && minutesNY < 18 * 60 + 5;
    const open = broadlyOpen && !dailyBreak;
    return { is_open: open, mode: open ? "weekday" : "closed", reason: open ? "Metal market open" : "Metal market closed / daily break", session_score: open ? sessionScore(market, minutesLondon) : 0 };
  }

  return { is_open: false, mode: "closed", reason: "Unknown market type", session_score: 0 };
}

function parseCandleDate(candleDatetime) {
  const s = String(candleDatetime || "").replace(" ", "T");
  const d = new Date(s.endsWith("Z") ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseCacheCandles(row) {
  const raw = row?.candles;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c) => ({
      datetime: c.datetime || c.time,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close)
    }))
    .filter((c) => c.datetime && [c.open, c.high, c.low, c.close].every(Number.isFinite));
}

function parseTwelveDataValues(payload) {
  if (!payload) return [];
  if (payload.status === "error") {
    throw new Error(payload.message || payload.code || "Twelve Data returned an error.");
  }
  if (!Array.isArray(payload.values)) return [];

  return payload.values
    .map((v) => ({
      datetime: v.datetime,
      open: Number(v.open),
      high: Number(v.high),
      low: Number(v.low),
      close: Number(v.close),
      volume: v.volume === undefined ? null : Number(v.volume)
    }))
    .filter((v) => v.datetime && [v.open, v.high, v.low, v.close].every(Number.isFinite))
    .reverse();
}

async function fetchCandles(symbol, interval, outputsize) {
  const apiKey = process.env.TWELVEDATA_API_KEY;
  if (!apiKey) throw new Error("TWELVEDATA_API_KEY is not set in Netlify environment variables.");

  const url = new URL("https://api.twelvedata.com/time_series");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", interval);
  url.searchParams.set("outputsize", String(outputsize));
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("format", "JSON");
  url.searchParams.set("timezone", "UTC");

  const exchange = process.env.TWELVEDATA_EXCHANGE;
  if (exchange) url.searchParams.set("exchange", exchange);

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Twelve Data HTTP ${res.status} for ${symbol} ${interval}`);
  return parseTwelveDataValues(await res.json());
}

async function saveCandleCache(sb, symbol, candlesByTf, fetchedAtIso) {
  const rows = [];
  for (const tf of INTERVALS) {
    const candles = candlesByTf[tf.key] || [];
    const latest = candles[candles.length - 1];
    rows.push({
      symbol,
      timeframe: tf.key,
      candles,
      latest_price: latest?.close || null,
      latest_candle_at: latest?.datetime || null,
      fetched_at: fetchedAtIso,
      source: "eve_structure"
    });
  }
  const { error } = await sb.from("eve_candle_cache").upsert(rows, { onConflict: "symbol,timeframe" });
  if (error) {
    // The structure scanner can still work from the live fetched candles if cache writing fails.
    console.warn("Could not save EVE Structure candle cache:", error.message || error);
  }
}

function isCacheFresh(row, timeframe, marketIsOpen, now = new Date()) {
  if (!row || !marketIsOpen) return false;
  const fetched = row.fetched_at ? new Date(row.fetched_at) : null;
  if (!fetched || Number.isNaN(fetched.getTime())) return false;
  const maxAgeMs = timeframe === "m5" ? 16 * 60 * 1000 : timeframe === "m15" ? 35 * 60 * 1000 : 90 * 60 * 1000;
  return now.getTime() - fetched.getTime() <= maxAgeMs;
}

function trueRanges(candles) {
  const trs = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return trs;
}

function recentAtr(candles, lookback = 40) {
  const trs = trueRanges(candles).slice(-lookback);
  return mean(trs) || Math.max((candles[candles.length - 1]?.close || 1) * 0.001, 0.00001);
}

function candleCloseBeyond(candle, level, direction, atrValue) {
  const buffer = Math.max((atrValue || 0) * 0.03, Math.abs(level || 0) * 0.000005);
  return direction === "bullish" ? candle.close > level + buffer : candle.close < level - buffer;
}

function findSwings(candles, left = 2, right = 2) {
  if (!Array.isArray(candles) || candles.length < left + right + 20) return [];
  const atrValue = recentAtr(candles, 60);
  const raw = [];

  for (let i = left; i < candles.length - right; i += 1) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh) raw.push({ type: "high", index: i, price: c.high, datetime: c.datetime });
    if (isLow) raw.push({ type: "low", index: i, price: c.low, datetime: c.datetime });
  }

  raw.sort((a, b) => a.index - b.index || (a.type === "low" ? -1 : 1));

  // Merge adjacent same-type swings and remove weak noise swings.
  const merged = [];
  for (const s of raw) {
    const last = merged[merged.length - 1];
    if (last && last.type === s.type) {
      if ((s.type === "high" && s.price > last.price) || (s.type === "low" && s.price < last.price)) {
        merged[merged.length - 1] = s;
      }
      continue;
    }
    if (last && Math.abs(s.price - last.price) < atrValue * 0.35) {
      continue;
    }
    merged.push(s);
  }

  return merged.slice(-80);
}

function directionFromSwingPattern(swings) {
  const highs = swings.filter((s) => s.type === "high").slice(-3);
  const lows = swings.filter((s) => s.type === "low").slice(-3);
  if (highs.length >= 2 && lows.length >= 2) {
    const hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    const hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    const lh = highs[highs.length - 1].price < highs[highs.length - 2].price;
    const ll = lows[lows.length - 1].price < lows[lows.length - 2].price;
    if (hh && hl) return "bullish";
    if (lh && ll) return "bearish";
  }
  return "mixed";
}

function buildBreakEvents(candles, swings, atrValue) {
  const events = [];
  for (const swing of swings) {
    // Only use confirmed swings that have at least one candle after the confirmation window.
    const direction = swing.type === "high" ? "bullish" : "bearish";
    for (let i = swing.index + 1; i < candles.length; i += 1) {
      if (candleCloseBeyond(candles[i], swing.price, direction, atrValue)) {
        events.push({
          direction,
          level: swing.price,
          swing_type: swing.type,
          swing_time: swing.datetime,
          swing_index: swing.index,
          break_time: candles[i].datetime,
          break_index: i,
          break_close: candles[i].close
        });
        break;
      }
    }
  }

  events.sort((a, b) => a.break_index - b.break_index || a.swing_index - b.swing_index);

  const classified = [];
  let activeBias = directionFromSwingPattern(swings.filter((s) => s.index < (events[0]?.break_index || 999999)));
  let lastBrokenKey = new Set();

  for (const ev of events) {
    const key = `${ev.swing_type}:${ev.swing_index}`;
    if (lastBrokenKey.has(key)) continue;
    lastBrokenKey.add(key);

    let eventType = "BOS";
    if (activeBias === "mixed") {
      eventType = "BOS";
      activeBias = ev.direction;
    } else if (ev.direction !== activeBias) {
      eventType = "CHoCH";
      activeBias = ev.direction;
    } else {
      eventType = "BOS";
    }
    classified.push({ ...ev, event_type: eventType, structure_bias_after: activeBias });
  }

  return classified;
}

function lastSwingBefore(swings, type, index) {
  return swings.filter((s) => s.type === type && s.index < index).slice(-1)[0] || null;
}

function analyseStructureTimeframe(candles, tf) {
  if (!Array.isArray(candles) || candles.length < 70) {
    return { ok: false, timeframe: tf, bias: "mixed", status: "Not enough candles", swings: [], events: [] };
  }
  const atrValue = recentAtr(candles, 60);
  const swings = findSwings(candles, tf === "h1" ? 2 : 2, tf === "h1" ? 2 : 2);
  const events = buildBreakEvents(candles, swings, atrValue);
  const latestEvent = events[events.length - 1] || null;
  const latestChoch = events.filter((e) => e.event_type === "CHoCH").slice(-1)[0] || null;
  const latestBos = events.filter((e) => e.event_type === "BOS").slice(-1)[0] || null;

  let bias = latestEvent?.structure_bias_after || directionFromSwingPattern(swings);
  if (!bias) bias = "mixed";

  const latestHigh = swings.filter((s) => s.type === "high").slice(-1)[0] || null;
  const latestLow = swings.filter((s) => s.type === "low").slice(-1)[0] || null;
  let protectedLevel = null;
  let dangerLabel = null;
  if (bias === "bullish" && latestEvent) {
    const low = lastSwingBefore(swings, "low", latestEvent.break_index) || latestLow;
    protectedLevel = low?.price || null;
    dangerLabel = protectedLevel ? `Bearish danger below ${round(protectedLevel, 5)}` : null;
  }
  if (bias === "bearish" && latestEvent) {
    const high = lastSwingBefore(swings, "high", latestEvent.break_index) || latestHigh;
    protectedLevel = high?.price || null;
    dangerLabel = protectedLevel ? `Bullish danger above ${round(protectedLevel, 5)}` : null;
  }

  const currentPrice = candles[candles.length - 1].close;
  const recentEvents = events.slice(-6);
  const eventAgeCandles = latestEvent ? candles.length - 1 - latestEvent.break_index : 999;
  const recencyScore = clamp(100 - eventAgeCandles * 6, 20, 100);
  const swingCountScore = clamp(swings.length * 3, 0, 100);
  const score = clamp(recencyScore * 0.55 + swingCountScore * 0.25 + (latestChoch ? 10 : 0) + (latestBos ? 10 : 0), 0, 100);

  return {
    ok: true,
    timeframe: tf,
    bias,
    score: round(score, 2),
    current_price: currentPrice,
    atr: round(atrValue, 8),
    latest_event: latestEvent,
    latest_choch: latestChoch,
    latest_bos: latestBos,
    bullish_break_level: fmtLevel(latestHigh?.price),
    bearish_break_level: fmtLevel(latestLow?.price),
    protected_level: fmtLevel(protectedLevel),
    danger_label: dangerLabel,
    swing_count: swings.length,
    recent_events: recentEvents,
    status: latestEvent ? `${latestEvent.direction} ${latestEvent.event_type}` : "No confirmed break"
  };
}

function getStructureBias(h1, m15, m5) {
  if (!m15.ok) return "mixed";
  if (m15.bias === "bullish" && (m5.bias === "bullish" || h1.bias === "bullish")) return "bullish";
  if (m15.bias === "bearish" && (m5.bias === "bearish" || h1.bias === "bearish")) return "bearish";
  return "mixed";
}

function scoreOverall(h1, m15, m5, openInfo, bias) {
  const aligned = [h1, m15, m5].filter((x) => x.bias === bias).length;
  let score = 0;
  if (bias !== "mixed") score += aligned * 20;
  score += (m15.score || 0) * 0.35;
  score += (m5.score || 0) * 0.25;
  score += (h1.score || 0) * 0.15;
  score += (openInfo.session_score || 0) * 0.05;
  if (bias === "mixed") score = Math.min(score, 62);
  return clamp(score, 0, 100);
}

function makeEventKey(symbol, event) {
  if (!event) return null;
  return `${symbol}:${event.event_type}:${event.direction}:${round(event.level, 8)}:${event.break_time}`;
}

function analyseMarket(market, cacheByTf, openInfo, now = new Date()) {
  if (!openInfo.is_open) {
    return {
      symbol: market.symbol,
      display_name: market.display_name,
      asset_class: market.asset_class,
      is_open: false,
      is_stale: false,
      rank: null,
      structure_bias: "closed",
      score: 0,
      status: "Closed",
      reason: openInfo.reason,
      latest_price: null,
      latest_candle_at: null,
      raw: { openInfo }
    };
  }

  const h1Candles = parseCacheCandles(cacheByTf.h1);
  const m15Candles = parseCacheCandles(cacheByTf.m15);
  const m5Candles = parseCacheCandles(cacheByTf.m5);
  const m5Fresh = isCacheFresh(cacheByTf.m5, "m5", openInfo.is_open, now);
  const m15Fresh = isCacheFresh(cacheByTf.m15, "m15", openInfo.is_open, now);

  if (!m5Candles.length || !m15Candles.length || !m5Fresh || !m15Fresh) {
    const latest = m5Candles[m5Candles.length - 1];
    return {
      symbol: market.symbol,
      display_name: market.display_name,
      asset_class: market.asset_class,
      is_open: false,
      is_stale: true,
      rank: null,
      structure_bias: "stale",
      score: 0,
      status: "Waiting for fresh candle cache",
      reason: "EVE Structure needs fresh H1/M15/M5 candle data. Check Twelve Data key or scan logs.",
      latest_price: latest?.close || null,
      latest_candle_at: latest?.datetime || null,
      cache_fetched_at: cacheByTf.m5?.fetched_at || null,
      raw: { openInfo, cacheByTf: Object.fromEntries(Object.entries(cacheByTf).map(([k,v]) => [k, { fetched_at: v?.fetched_at, candles: Array.isArray(v?.candles) ? v.candles.length : 0 }])) }
    };
  }

  const h1 = analyseStructureTimeframe(h1Candles, "h1");
  const m15 = analyseStructureTimeframe(m15Candles, "m15");
  const m5 = analyseStructureTimeframe(m5Candles, "m5");
  const bias = getStructureBias(h1, m15, m5);
  const score = scoreOverall(h1, m15, m5, openInfo, bias);
  const latestPrice = m5.current_price || m15.current_price || h1.current_price || null;
  const latestCandle = m5Candles[m5Candles.length - 1];

  let status = "Structure unclear";
  if (score >= 85) status = "Clean structure";
  else if (score >= 72) status = "Strong structure";
  else if (score >= 60) status = "Structure watch";
  else if (bias !== "mixed") status = "Weak structure";

  const mainEvent = m15.latest_event || m5.latest_event || null;
  const parts = [
    `H1 ${h1.bias || "mixed"}`,
    `M15 ${m15.bias || "mixed"}`,
    `M5 ${m5.bias || "mixed"}`
  ];
  if (m15.latest_choch) parts.push(`M15 CHoCH ${m15.latest_choch.direction} at ${round(m15.latest_choch.level, 5)}`);
  if (m15.latest_bos) parts.push(`M15 BOS ${m15.latest_bos.direction} at ${round(m15.latest_bos.level, 5)}`);

  return {
    symbol: market.symbol,
    display_name: market.display_name,
    asset_class: market.asset_class,
    is_open: true,
    is_stale: false,
    rank: null,
    structure_bias: bias,
    score: round(score, 2),
    status,
    reason: `${bias.toUpperCase()} structure: ${parts.join(", ")}.`,
    latest_price: latestPrice,
    latest_candle_at: latestCandle?.datetime || null,
    cache_fetched_at: cacheByTf.m5?.fetched_at || null,
    h1_bias: h1.bias,
    m15_bias: m15.bias,
    m5_bias: m5.bias,
    h1_score: h1.score || 0,
    m15_score: m15.score || 0,
    m5_score: m5.score || 0,
    choch_direction: m15.latest_choch?.direction || null,
    choch_level: fmtLevel(m15.latest_choch?.level),
    choch_time: m15.latest_choch?.break_time || null,
    choch_close: fmtLevel(m15.latest_choch?.break_close),
    bos_direction: m15.latest_bos?.direction || null,
    bos_level: fmtLevel(m15.latest_bos?.level),
    bos_time: m15.latest_bos?.break_time || null,
    bos_close: fmtLevel(m15.latest_bos?.break_close),
    bullish_break_level: fmtLevel(m15.bullish_break_level),
    bearish_break_level: fmtLevel(m15.bearish_break_level),
    protected_level: fmtLevel(m15.protected_level),
    latest_event_type: mainEvent?.event_type || null,
    latest_event_direction: mainEvent?.direction || null,
    latest_event_level: fmtLevel(mainEvent?.level),
    latest_event_time: mainEvent?.break_time || null,
    latest_event_key: makeEventKey(market.symbol, mainEvent),
    raw: { h1, m15, m5, openInfo }
  };
}

async function loadSettings(sb) {
  const { data, error } = await sb.from("eve_structure_settings").select("key,value,updated_at");
  if (error) throw error;
  const settings = {};
  for (const row of data || []) settings[row.key] = row.value;
  if (settings.scanner_enabled === undefined) settings.scanner_enabled = true;
  return settings;
}

async function setScannerEnabled(enabled, changedBy = "admin") {
  const sb = getSupabase();
  const { error } = await sb.from("eve_structure_settings").upsert({
    key: "scanner_enabled",
    value: Boolean(enabled),
    updated_at: new Date().toISOString(),
    changed_by: changedBy
  });
  if (error) throw error;
  return Boolean(enabled);
}

async function loadMarkets(sb) {
  const { data, error } = await sb
    .from("eve_markets")
    .select("symbol,display_name,asset_class,enabled,scan_priority")
    .eq("enabled", true)
    .order("scan_priority", { ascending: true });
  if (error) {
    if (String(error.message || "").toLowerCase().includes("eve_markets")) return DEFAULT_MARKETS;
    throw error;
  }
  return data && data.length ? data : DEFAULT_MARKETS;
}

async function loadCandleCache(sb, symbols) {
  const { data, error } = await sb
    .from("eve_candle_cache")
    .select("symbol,timeframe,candles,latest_price,latest_candle_at,fetched_at,source")
    .in("symbol", symbols)
    .in("timeframe", TIMEFRAMES);
  if (error) throw error;
  const map = new Map();
  for (const row of data || []) {
    if (!map.has(row.symbol)) map.set(row.symbol, {});
    map.get(row.symbol)[row.timeframe] = row;
  }
  return map;
}

async function runStructureScan({ source = "scheduled", force = false } = {}) {
  const sb = getSupabase();
  const startedAt = new Date();
  const settings = await loadSettings(sb);
  const scannerEnabled = settings.scanner_enabled !== false;

  const inserted = await sb.from("eve_structure_scan_runs").insert({
    started_at: startedAt.toISOString(),
    mode: scannerEnabled ? "starting" : "scanner_off",
    scanner_enabled: scannerEnabled,
    source,
    markets_requested: 0,
    markets_scanned: 0,
    markets_open: 0,
    errors: []
  }).select("id").single();
  if (inserted.error) throw inserted.error;
  const runId = inserted.data.id;

  if (!scannerEnabled && !force) {
    await sb.from("eve_structure_scan_runs").update({ completed_at: new Date().toISOString(), mode: "scanner_off", notes: "Structure scanner is OFF. No calculations made." }).eq("id", runId);
    return { ok: true, scan_id: runId, mode: "scanner_off", scanner_enabled: false, markets: [] };
  }

  const markets = await loadMarkets(sb);
  const now = new Date();
  const fetchedAtIso = now.toISOString();
  const results = [];
  const errors = [];
  const openInfos = markets.map((m) => ({ market: m, openInfo: marketOpenInfo(m, now) }));
  const openMarkets = openInfos.filter((x) => x.openInfo.is_open);
  const cryptoOnly = openMarkets.length > 0 && openMarkets.every((x) => x.market.asset_class === "crypto");
  const mode = cryptoOnly ? "weekend_crypto_only" : "weekday";

  for (const { market, openInfo } of openInfos) {
    try {
      if (!openInfo.is_open) {
        results.push(analyseMarket(market, {}, openInfo, now));
        continue;
      }

      const candlesByTf = {};
      for (const tf of INTERVALS) {
        candlesByTf[tf.key] = await fetchCandles(market.symbol, tf.td, tf.outputsize);
      }
      await saveCandleCache(sb, market.symbol, candlesByTf, fetchedAtIso);

      const cacheByTf = Object.fromEntries(
        INTERVALS.map((tf) => [tf.key, { candles: candlesByTf[tf.key], fetched_at: fetchedAtIso }])
      );
      results.push(analyseMarket(market, cacheByTf, openInfo, now));
    } catch (err) {
      errors.push({ symbol: market.symbol, message: err.message || String(err) });
      results.push({
        symbol: market.symbol,
        display_name: market.display_name,
        asset_class: market.asset_class,
        is_open: false,
        is_stale: true,
        structure_bias: "error",
        score: 0,
        status: "Error / excluded",
        reason: err.message || "Structure error",
        latest_price: null,
        latest_candle_at: null,
        raw: { error: err.message || String(err), openInfo }
      });
    }
  }

  const rankable = results.filter((r) => r.is_open && !r.is_stale && !["closed", "error", "stale"].includes(r.structure_bias));
  rankable.sort((a,b) => Number(b.score || 0) - Number(a.score || 0));
  rankable.forEach((r, i) => { r.rank = i + 1; });
  const top = rankable[0] || null;

  // Load prior result map for bias flip alarms.
  const { data: priorRun } = await sb.from("eve_structure_scan_runs").select("id").neq("id", runId).order("started_at", { ascending: false }).limit(1).maybeSingle();
  let previousBySymbol = new Map();
  if (priorRun?.id) {
    const { data: prevRows } = await sb.from("eve_structure_market_results").select("symbol,structure_bias").eq("scan_id", priorRun.id);
    previousBySymbol = new Map((prevRows || []).map((r) => [r.symbol, r.structure_bias]));
  }

  const rows = results.map((r) => ({
    scan_id: runId,
    symbol: r.symbol,
    display_name: r.display_name,
    asset_class: r.asset_class,
    is_open: Boolean(r.is_open),
    is_stale: Boolean(r.is_stale),
    rank: r.rank || null,
    structure_bias: r.structure_bias || "mixed",
    score: r.score || 0,
    status: r.status || null,
    reason: r.reason || null,
    latest_price: r.latest_price || null,
    latest_candle_at: r.latest_candle_at || null,
    cache_fetched_at: r.cache_fetched_at || null,
    h1_bias: r.h1_bias || null,
    m15_bias: r.m15_bias || null,
    m5_bias: r.m5_bias || null,
    h1_score: r.h1_score || null,
    m15_score: r.m15_score || null,
    m5_score: r.m5_score || null,
    choch_direction: r.choch_direction || null,
    choch_level: r.choch_level || null,
    choch_time: r.choch_time || null,
    choch_close: r.choch_close || null,
    bos_direction: r.bos_direction || null,
    bos_level: r.bos_level || null,
    bos_time: r.bos_time || null,
    bos_close: r.bos_close || null,
    bullish_break_level: r.bullish_break_level || null,
    bearish_break_level: r.bearish_break_level || null,
    protected_level: r.protected_level || null,
    latest_event_type: r.latest_event_type || null,
    latest_event_direction: r.latest_event_direction || null,
    latest_event_level: r.latest_event_level || null,
    latest_event_time: r.latest_event_time || null,
    latest_event_key: r.latest_event_key || null,
    previous_structure_bias: previousBySymbol.get(r.symbol) || null,
    raw: r.raw || {}
  }));

  if (rows.length) {
    const { error: rowErr } = await sb.from("eve_structure_market_results").insert(rows);
    if (rowErr) throw rowErr;
    await checkStructureAlarms(sb, rows);
  }

  const completedAt = new Date();
  const { error: updateErr } = await sb.from("eve_structure_scan_runs").update({
    completed_at: completedAt.toISOString(),
    mode,
    scanner_enabled: scannerEnabled,
    markets_requested: markets.length,
    markets_scanned: results.filter((r) => r.is_open).length,
    markets_open: rankable.length,
    top_symbol: top?.symbol || null,
    errors,
    notes: errors.length ? "Structure scan completed with errors." : "Structure scan completed from Twelve Data and saved to Supabase."
  }).eq("id", runId);
  if (updateErr) throw updateErr;

  return { ok: true, scan_id: runId, mode, scanner_enabled: scannerEnabled, markets_requested: markets.length, markets_open: rankable.length, top_symbol: top?.symbol || null, errors, started_at: startedAt.toISOString(), completed_at: completedAt.toISOString() };
}

function nextStructureScanIso(from = new Date()) {
  const d = new Date(from.getTime());
  d.setUTCSeconds(0, 0);
  const minute = d.getUTCMinutes();
  const targets = [1,6,11,16,21,26,31,36,41,46,51,56];
  let next = targets.find((m) => m > minute);
  if (next === undefined) {
    d.setUTCHours(d.getUTCHours() + 1);
    next = 1;
  }
  d.setUTCMinutes(next);
  return d.toISOString();
}

async function getLatestResults() {
  const sb = getSupabase();
  const settings = await loadSettings(sb);
  const { data: run, error: runError } = await sb.from("eve_structure_scan_runs")
    .select("id,started_at,completed_at,mode,scanner_enabled,markets_requested,markets_scanned,markets_open,top_symbol,source,notes,errors")
    .order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (runError) throw runError;

  let rows = [];
  if (run?.id) {
    const { data, error } = await sb.from("eve_structure_market_results")
      .select("*")
      .eq("scan_id", run.id)
      .order("rank", { ascending: true, nullsFirst: false })
      .order("score", { ascending: false });
    if (error) throw error;
    rows = data || [];
  }

  const top = rows.find((r) => r.rank === 1) || null;
  const leaders = {
    forex: rows.filter((r) => r.asset_class === "forex" && r.is_open).sort((a,b)=>(a.rank || 999)-(b.rank || 999))[0] || null,
    metal: rows.filter((r) => r.asset_class === "metal" && r.is_open).sort((a,b)=>(a.rank || 999)-(b.rank || 999))[0] || null,
    crypto: rows.filter((r) => r.asset_class === "crypto" && r.is_open).sort((a,b)=>(a.rank || 999)-(b.rank || 999))[0] || null
  };

  return {
    ok: true,
    generated_at: new Date().toISOString(),
    next_scan_at: nextStructureScanIso(new Date()),
    scanner_enabled: settings.scanner_enabled !== false,
    latest_run: run || null,
    markets: rows,
    top,
    leaders,
    price_alarms: await loadStructureAlarms(sb)
  };
}

async function getLatestPriceForSymbol(sb, symbol) {
  const { data, error } = await sb.from("eve_structure_market_results")
    .select("latest_price,created_at")
    .eq("symbol", symbol)
    .not("latest_price", "is", null)
    .order("created_at", { ascending: false })
    .limit(1).maybeSingle();
  if (error) throw error;
  return Number(data?.latest_price) || null;
}

async function loadStructureAlarms(sb = getSupabase()) {
  const { data, error } = await sb.from("eve_structure_alarms")
    .select("*")
    .order("is_triggered", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) {
    if (String(error.message || "").toLowerCase().includes("eve_structure_alarms")) return [];
    throw error;
  }
  return data || [];
}

async function createCustomPriceAlarm({ symbol, target_price, trigger_direction = "auto", label = null }) {
  const sb = getSupabase();
  const target = Number(target_price);
  if (!symbol) throw new Error("Market symbol is required.");
  if (!Number.isFinite(target) || target <= 0) throw new Error("Valid target price is required.");
  const latestPrice = await getLatestPriceForSymbol(sb, symbol);
  let direction = String(trigger_direction || "auto").toLowerCase();
  if (direction === "auto") direction = latestPrice !== null && target < latestPrice ? "below" : "above";
  if (!["above", "below"].includes(direction)) throw new Error("Alarm direction must be above, below or auto.");
  const { data, error } = await sb.from("eve_structure_alarms").insert({
    symbol,
    alarm_type: "custom_price",
    target_price: target,
    trigger_direction: direction,
    label,
    is_active: true,
    is_triggered: false,
    last_checked_price: latestPrice,
    last_checked_at: latestPrice === null ? null : new Date().toISOString()
  }).select("*").single();
  if (error) throw error;
  return data;
}

async function toggleEventAlarm({ symbol, alarm_type, enabled = true }) {
  const sb = getSupabase();
  if (!symbol) throw new Error("Market symbol is required.");
  if (!["choch", "bos", "bias_flip"].includes(alarm_type)) throw new Error("Alarm type must be choch, bos, or bias_flip.");

  if (!enabled) {
    const { error } = await sb.from("eve_structure_alarms").update({ is_active: false, updated_at: new Date().toISOString() }).eq("symbol", symbol).eq("alarm_type", alarm_type).eq("is_active", true);
    if (error) throw error;
    return { symbol, alarm_type, is_active: false };
  }

  const { data, error } = await sb.from("eve_structure_alarms").insert({
    symbol,
    alarm_type,
    is_active: true,
    is_triggered: false,
    label: `${symbol} ${alarm_type.toUpperCase()} alarm`
  }).select("*").single();
  if (error) throw error;
  return data;
}

async function deleteAlarm(id) {
  const sb = getSupabase();
  if (!id) throw new Error("Alarm id is required.");
  const { error } = await sb.from("eve_structure_alarms").delete().eq("id", id);
  if (error) throw error;
  return true;
}

async function acknowledgeAlarm(id) {
  const sb = getSupabase();
  if (!id) throw new Error("Alarm id is required.");
  const { data, error } = await sb.from("eve_structure_alarms").update({ is_active: false, acknowledged_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw error;
  return data;
}

async function acknowledgeAllTriggeredAlarms() {
  const sb = getSupabase();
  const { error } = await sb.from("eve_structure_alarms").update({ is_active: false, acknowledged_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("is_triggered", true).is("acknowledged_at", null);
  if (error) throw error;
  return true;
}

async function checkStructureAlarms(sb, resultRows) {
  const symbols = [...new Set((resultRows || []).map((r) => r.symbol))];
  if (!symbols.length) return { checked: 0, triggered: 0 };
  const { data: alarms, error } = await sb.from("eve_structure_alarms").select("*").eq("is_active", true).eq("is_triggered", false).in("symbol", symbols);
  if (error) {
    if (String(error.message || "").toLowerCase().includes("eve_structure_alarms")) return { checked: 0, triggered: 0 };
    throw error;
  }
  if (!alarms || !alarms.length) return { checked: 0, triggered: 0 };

  const bySymbol = new Map(resultRows.map((r) => [r.symbol, r]));
  const nowIso = new Date().toISOString();
  let triggered = 0;

  for (const alarm of alarms) {
    const row = bySymbol.get(alarm.symbol);
    if (!row || !row.is_open || row.is_stale) continue;
    const update = { updated_at: nowIso };
    let hit = false;
    let triggerPrice = null;
    let triggerEventKey = null;

    if (alarm.alarm_type === "custom_price") {
      const current = Number(row.latest_price);
      const target = Number(alarm.target_price);
      update.last_checked_price = current;
      update.last_checked_at = nowIso;
      if (Number.isFinite(current) && Number.isFinite(target)) {
        hit = alarm.trigger_direction === "above" ? current >= target : current <= target;
        triggerPrice = current;
      }
    }

    if (alarm.alarm_type === "choch" && row.latest_event_type === "CHoCH") {
      triggerEventKey = row.latest_event_key;
      hit = triggerEventKey && alarm.last_triggered_event_key !== triggerEventKey;
      triggerPrice = row.latest_event_level;
    }

    if (alarm.alarm_type === "bos" && row.latest_event_type === "BOS") {
      triggerEventKey = row.latest_event_key;
      hit = triggerEventKey && alarm.last_triggered_event_key !== triggerEventKey;
      triggerPrice = row.latest_event_level;
    }

    if (alarm.alarm_type === "bias_flip") {
      const prev = row.previous_structure_bias;
      const curr = row.structure_bias;
      if (prev && curr && prev !== curr && !["mixed", "stale", "closed", "error"].includes(curr)) {
        triggerEventKey = `${row.symbol}:bias_flip:${prev}->${curr}:${row.created_at}`;
        hit = alarm.last_triggered_event_key !== triggerEventKey;
        triggerPrice = row.latest_price;
      }
    }

    if (hit) {
      update.is_triggered = true;
      update.is_active = false;
      update.triggered_at = nowIso;
      update.trigger_price = triggerPrice;
      update.trigger_event_key = triggerEventKey;
      update.last_triggered_event_key = triggerEventKey || alarm.last_triggered_event_key;
      triggered += 1;
    }

    const { error: updateError } = await sb.from("eve_structure_alarms").update(update).eq("id", alarm.id);
    if (updateError) throw updateError;
  }
  return { checked: alarms.length, triggered };
}

module.exports = {
  DEFAULT_MARKETS,
  runStructureScan,
  getLatestResults,
  setScannerEnabled,
  createCustomPriceAlarm,
  toggleEventAlarm,
  deleteAlarm,
  acknowledgeAlarm,
  acknowledgeAllTriggeredAlarms,
  loadStructureAlarms,
  marketOpenInfo,
  nextStructureScanIso
};
