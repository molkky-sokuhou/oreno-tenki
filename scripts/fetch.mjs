// 天気予報くらべ — 各サービスから予報を集めて、ひとつの JSON にまとめる
// GitHub Actions で 1 時間ごとに実行する。外部ライブラリは使わない（Node 20 以上）。
//
// 使い方:  node scripts/fetch.mjs <出力ファイル> [前回のファイル]
//   前回のファイルがあれば、取得に失敗したサービスだけ前回の値を引き継ぐ（「前回の値」と表示）。

import { readFile, writeFile, rename } from "node:fs/promises";
import dns from "node:dns";

// GitHub の実行環境では IPv6 でつなぎに行って時間切れになることがあるため、IPv4 を先に使う
dns.setDefaultResultOrder("ipv4first");

export const VERSION = "2026.12.01";

// ---- 地点（今後ふやすときはここに足す） ----
export const POINTS = [
  {
    id: "miyoshi-ikeda",
    name: "三好市 池田町",
    sub: "三好市役所付近",
    lat: 34.02,
    lon: 133.8,
    jma: {
      office: "360000", // 徳島地方気象台
      area: "360010", // 徳島県 北部
      areaName: "徳島県北部",
      tempPoint: "71066", // 池田
      tempPointName: "池田",
      weeklyTempPoint: "71106", // 週間の気温は徳島のみ
      weeklyTempPointName: "徳島",
    },
    links: [
      { name: "気象庁", url: "https://www.jma.go.jp/bosai/forecast/#area_type=class20s&area_code=3620800" },
      { name: "tenki.jp", url: "https://tenki.jp/forecast/8/39/7110/36208/" },
      { name: "ウェザーニュース", url: "https://weathernews.jp/onebox/tenki/tokushima/36208/" },
    ],
  },
];

// ---- 数値予報モデル（Open-Meteo 経由。1モデル1回ずつ取りに行き、失敗を切り離す） ----
export const MODELS = [
  { id: "jma_seamless", name: "気象庁モデル", org: "気象庁（日本）", note: "日本の数値予報（MSM・GSM）。気象庁の発表予報のもとになる計算結果そのもの" },
  { id: "ecmwf_ifs025", name: "ECMWF", org: "ヨーロッパ中期予報センター", note: "精度の高さで知られる、ヨーロッパの全球モデル" },
  { id: "gfs_seamless", name: "GFS", org: "アメリカ海洋大気庁（NOAA）", note: "アメリカの全球モデル。多くの天気アプリの元データ" },
  { id: "icon_seamless", name: "ICON", org: "ドイツ気象局（DWD）", note: "ドイツの全球モデル。7日先くらいまで" },
  { id: "ukmo_seamless", name: "英国気象局", org: "英国気象局（Met Office）", note: "イギリスの全球モデル" },
  { id: "meteofrance_seamless", name: "フランス気象局", org: "Météo-France", note: "フランスの全球モデル（ARPEGE）。4日先くらいまで" },
  { id: "gem_seamless", name: "カナダ気象局", org: "カナダ環境・気候変動省", note: "カナダの全球モデル（GEM）" },
];

const HOURS = 48; // 時間ごとの表示は48時間分
const DAYS = 8; // 日ごとは今日を含めて8日分
const TIMEOUT_MS = 20000;
const MAX_BYTES = 3_000_000; // 想定より大きい応答は捨てる

const REPO = process.env.GITHUB_REPOSITORY || "local";
const USER_AGENT = `miyoshi-tenki-kurabe/${VERSION} (+https://github.com/${REPO})`;

// ================= 共通 =================

// 通信の失敗・混雑（429・5xx）は、少し待って2回まで取り直す
async function getJSON(url) {
  let last;
  for (const wait of [0, 3000, 8000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      return await getJSONOnce(url);
    } catch (e) {
      last = e;
      if (!e.retry) break;
    }
  }
  throw last;
}

async function getJSONOnce(url) {
  let res;
  try {
    res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
    });
  } catch (e) {
    throw Object.assign(new Error(`通信失敗 ${e.cause?.code || e.message}`), { retry: true });
  }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { retry: res.status === 429 || res.status >= 500 });
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("応答が大きすぎます");
  return JSON.parse(text);
}

// 数値だけを通す（それ以外は null）。範囲外も null。
function num(v, min, max, digits = 1) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}
const T = (v) => num(v, -60, 60, 1); // 気温
const P = (v) => num(v, 0, 500, 1); // 降水量 mm
const PCT = (v) => num(v, 0, 100, 0); // 確率 %
const W = (v) => num(v, 0, 100, 1); // 風速 m/s

// 文字列は短く・制御文字なし（表示側でも textContent でしか使わない）
function str(v, max = 60) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[　\s]+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

// 日本時間の "YYYY-MM-DDTHH:00"
function jstHourKey(date) {
  const j = new Date(date.getTime() + 9 * 3600e3);
  return j.toISOString().slice(0, 13) + ":00";
}
function jstDateKey(date) {
  return new Date(date.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
}
// "2026-12-01T17:00"（日本時間）→ Date
function fromJstKey(key) {
  return new Date(key + ":00+09:00");
}

function hourAxis(now) {
  const start = fromJstKey(jstHourKey(now));
  return Array.from({ length: HOURS }, (_, i) => jstHourKey(new Date(start.getTime() + i * 3600e3)));
}
function dayAxis(now) {
  const d0 = new Date(jstDateKey(now) + "T00:00:00+09:00");
  return Array.from({ length: DAYS }, (_, i) => jstDateKey(new Date(d0.getTime() + i * 86400e3)));
}

// ================= 天気の分類 =================
// 表示用のカテゴリ: hare, harekumori, kumori, kiri, kosame, ame, ooame, mizore, yuki, kaminari

function catFromWmo(c) {
  if (c == null) return null;
  if (c === 0 || c === 1) return "hare";
  if (c === 2) return "harekumori";
  if (c === 3) return "kumori";
  if (c === 45 || c === 48) return "kiri";
  if ([51, 53, 55, 56, 57, 61, 80].includes(c)) return "kosame";
  if ([63, 81].includes(c)) return "ame";
  if ([65, 82].includes(c)) return "ooame";
  if ([66, 67].includes(c)) return "mizore";
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "yuki";
  if (c >= 95 && c <= 99) return "kaminari";
  return null;
}

function catFromMetno(sym) {
  if (typeof sym !== "string") return null;
  const s = sym.replace(/_(day|night|polartwilight)$/, "");
  if (s.includes("thunder")) return "kaminari";
  if (s.includes("sleet")) return "mizore";
  if (s.includes("snow")) return "yuki";
  if (s.startsWith("heavyrain")) return "ooame";
  if (s.startsWith("lightrain")) return "kosame";
  if (s.startsWith("rain")) return "ame";
  if (s === "fog") return "kiri";
  if (s === "cloudy") return "kumori";
  if (s === "partlycloudy") return "harekumori";
  if (s === "clearsky" || s === "fair") return "hare";
  return null;
}

// 気象庁の天気コード → 文（よく出るもの）
const JMA_TELOPS = {
  100: "晴", 101: "晴時々曇", 102: "晴一時雨", 103: "晴時々雨", 104: "晴一時雪", 105: "晴時々雪",
  106: "晴一時雨か雪", 107: "晴時々雨か雪", 108: "晴一時雨か雷雨", 110: "晴後時々曇", 111: "晴後曇",
  112: "晴後一時雨", 113: "晴後時々雨", 114: "晴後雨", 115: "晴後一時雪", 116: "晴後時々雪", 117: "晴後雪",
  118: "晴後雨か雪", 119: "晴後雨か雷雨", 120: "晴朝夕一時雨", 121: "晴朝の内一時雨", 122: "晴夕方一時雨",
  123: "晴山沿い雷雨", 124: "晴山沿い雪", 125: "晴午後は雷雨", 126: "晴昼頃から雨", 127: "晴夕方から雨",
  128: "晴夜は雨", 130: "朝の内霧後晴", 131: "晴明け方霧", 132: "晴朝夕曇", 140: "晴時々雨で雷を伴う",
  160: "晴一時雪か雨", 170: "晴時々雪か雨", 181: "晴後雪か雨",
  200: "曇", 201: "曇時々晴", 202: "曇一時雨", 203: "曇時々雨", 204: "曇一時雪", 205: "曇時々雪",
  206: "曇一時雨か雪", 207: "曇時々雨か雪", 208: "曇一時雨か雷雨", 209: "霧", 210: "曇後時々晴", 211: "曇後晴",
  212: "曇後一時雨", 213: "曇後時々雨", 214: "曇後雨", 215: "曇後一時雪", 216: "曇後時々雪", 217: "曇後雪",
  218: "曇後雨か雪", 219: "曇後雨か雷雨", 220: "曇朝夕一時雨", 221: "曇朝の内一時雨", 222: "曇夕方一時雨",
  223: "曇日中時々晴", 224: "曇昼頃から雨", 225: "曇夕方から雨", 226: "曇夜は雨", 228: "曇昼頃から雪",
  229: "曇夕方から雪", 230: "曇夜は雪", 231: "曇海上海岸は霧か霧雨", 240: "曇時々雨で雷を伴う",
  250: "曇時々雪で雷を伴う", 260: "曇一時雪か雨", 270: "曇時々雪か雨", 281: "曇後雪か雨",
  300: "雨", 301: "雨時々晴", 302: "雨時々止む", 303: "雨時々雪", 304: "雨か雪", 306: "大雨",
  308: "雨で暴風を伴う", 309: "雨一時雪", 311: "雨後晴", 313: "雨後曇", 314: "雨後時々雪", 315: "雨後雪",
  316: "雨か雪後晴", 317: "雨か雪後曇", 320: "朝の内雨後晴", 321: "朝の内雨後曇", 322: "雨朝晩一時雪",
  323: "雨昼頃から晴", 324: "雨夕方から晴", 325: "雨夜は晴", 326: "雨夕方から雪", 327: "雨夜は雪",
  328: "雨一時強く降る", 329: "雨一時みぞれ", 340: "雪か雨", 350: "雨で雷を伴う", 361: "雪か雨後晴",
  371: "雪か雨後曇",
  400: "雪", 401: "雪時々晴", 402: "雪時々止む", 403: "雪時々雨", 405: "大雪", 406: "風雪強い",
  407: "暴風雪", 409: "雪一時雨", 411: "雪後晴", 413: "雪後曇", 414: "雪後雨", 420: "朝の内雪後晴",
  421: "朝の内雪後曇", 422: "雪昼頃から雨", 423: "雪夕方から雨", 425: "雪一時強く降る", 426: "雪後みぞれ",
  427: "雪一時みぞれ", 450: "雪で雷を伴う",
};
function jmaText(code) {
  const t = JMA_TELOPS[code];
  if (!t) return null;
  // 区切りに空白を入れておく（画面ではこの空白の位置でだけ折り返す）
  return t.replace(/晴/g, "晴れ").replace(/曇/g, "くもり").replace(/後/g, "のち")
    .replace(/(のち|時々|一時|朝の内|朝夕|朝晩|昼頃|夕方|夜は|明け方|日中|午後は|山沿い|海上)/g, " $1").trim();
}
function catFromJma(code, text) {
  const c = Number(code);
  if (!Number.isInteger(c)) return null;
  const main = Math.floor(c / 100);
  const t = text || "";
  if (t.includes("雷")) return "kaminari";
  if (main === 1) return /くもり|曇/.test(t) ? "harekumori" : "hare";
  if (main === 2) return c === 209 ? "kiri" : "kumori";
  if (main === 3) return c === 306 || c === 328 ? "ooame" : "ame";
  if (main === 4) return "yuki";
  return null;
}
function jmaWet(code, text) {
  const main = Math.floor(Number(code) / 100);
  return main === 3 || main === 4 || /雨|雪|みぞれ/.test(text || "");
}

// ================= Open-Meteo =================

async function fetchModel(point, model, hours, days) {
  const q = new URLSearchParams({
    latitude: String(point.lat),
    longitude: String(point.lon),
    hourly: "temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
    models: model.id,
    timezone: "Asia/Tokyo",
    wind_speed_unit: "ms",
    forecast_days: String(DAYS + 1),
  });
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
  const h = j.hourly || {};
  const d = j.daily || {};
  const pick = (obj, key) => obj[key] ?? obj[`${key}_${model.id}`] ?? [];
  const hIdx = new Map((h.time || []).map((t, i) => [t, i]));
  const dIdx = new Map((d.time || []).map((t, i) => [t, i]));

  const hv = (key, fn) => hours.map((t) => (hIdx.has(t) ? fn(pick(h, key)[hIdx.get(t)]) : null));
  const dv = (key, fn) => days.map((t) => (dIdx.has(t) ? fn(pick(d, key)[dIdx.get(t)]) : null));

  const hourly = {
    temp: hv("temperature_2m", T),
    precip: hv("precipitation", P),
    pop: hv("precipitation_probability", PCT),
    wind: hv("wind_speed_10m", W),
    cat: hv("weather_code", (c) => catFromWmo(num(c, 0, 99, 0))),
  };
  const precipSum = dv("precipitation_sum", P);
  // Open-Meteo の日の天気は「その日いちばん悪い天気」なので、霧雨程度でも雨になる。
  // 1日の降水量が1mm未満なら、雨・雪の印はくもりに戻す
  const WET = ["kosame", "ame", "ooame", "mizore", "yuki", "kaminari"];
  const dayCat = dv("weather_code", (c) => catFromWmo(num(c, 0, 99, 0)))
    .map((c, i) => (c && WET.includes(c) && precipSum[i] != null && precipSum[i] < 1 ? "kumori" : c));
  const daily = {
    cat: dayCat,
    tmax: dv("temperature_2m_max", T),
    tmin: dv("temperature_2m_min", T),
    precip: precipSum,
    pop: dv("precipitation_probability_max", PCT),
    wind: dv("wind_speed_10m_max", W),
    wet: precipSum.map((p) => (p == null ? null : p >= 1)),
    text: days.map(() => null),
  };
  if (hourly.temp.every((v) => v == null) && daily.tmax.every((v) => v == null)) {
    throw new Error("データが空でした");
  }
  return { kind: "model", hourly, daily };
}

// ================= ノルウェー気象局（yr.no） =================

async function fetchMetno(point, hours, days) {
  const q = new URLSearchParams({ lat: point.lat.toFixed(4), lon: point.lon.toFixed(4) });
  const j = await getJSON(`https://api.met.no/weatherapi/locationforecast/2.0/complete?${q}`);
  const ts = j?.properties?.timeseries;
  if (!Array.isArray(ts) || ts.length === 0) throw new Error("データが空でした");

  const byHour = new Map();
  const dayAgg = new Map(days.map((d) => [d, { temps: [], precip: 0, havePrecip: false, cats: [], pops: [], winds: [] }]));
  const RANK = ["hare", "harekumori", "kumori", "kiri", "kosame", "ame", "mizore", "yuki", "ooame", "kaminari"];

  for (let i = 0; i < ts.length; i++) {
    const e = ts[i];
    const t = new Date(e?.time);
    if (Number.isNaN(t.getTime())) continue;
    const det = e?.data?.instant?.details || {};
    const n1 = e?.data?.next_1_hours;
    const n6 = e?.data?.next_6_hours;
    const key = jstHourKey(t);
    const temp = T(det.air_temperature);
    const wind = W(det.wind_speed);
    byHour.set(key, {
      temp,
      wind,
      precip: n1 ? P(n1?.details?.precipitation_amount) : null,
      pop: n1 ? PCT(n1?.details?.probability_of_precipitation) : null,
      cat: n1 ? catFromMetno(n1?.summary?.symbol_code) : null,
    });

    const agg = dayAgg.get(jstDateKey(t));
    if (!agg) continue;
    if (temp != null) agg.temps.push(temp);
    if (wind != null) agg.winds.push(wind);
    const next = ts[i + 1] ? new Date(ts[i + 1].time) : null;
    const step1h = next && next.getTime() - t.getTime() === 3600e3;
    const block = step1h && n1 ? n1 : !step1h && n6 ? n6 : null;
    if (block) {
      const p = P(block?.details?.precipitation_amount);
      if (p != null) { agg.precip += p; agg.havePrecip = true; }
      const pp = PCT(block?.details?.probability_of_precipitation);
      if (pp != null) agg.pops.push(pp);
      const hourJ = (t.getUTCHours() + 9) % 24;
      if (hourJ >= 6 && hourJ <= 18) {
        const c = catFromMetno(block?.summary?.symbol_code);
        if (c) agg.cats.push(c);
      }
    }
  }

  const hourly = { temp: [], precip: [], pop: [], wind: [], cat: [] };
  for (const k of hours) {
    const v = byHour.get(k) || {};
    hourly.temp.push(v.temp ?? null);
    hourly.precip.push(v.precip ?? null);
    hourly.pop.push(v.pop ?? null);
    hourly.wind.push(v.wind ?? null);
    hourly.cat.push(v.cat ?? null);
  }

  const daily = { cat: [], tmax: [], tmin: [], precip: [], pop: [], wind: [], wet: [], text: [] };
  for (const d of days) {
    const a = dayAgg.get(d);
    const enough = a.temps.length >= 3;
    // 昼間の天気のうち、いちばん強いもの（雨が少しでもあれば雨）。ただし降水1mm未満の日はくもり以下にとどめる
    let cat = a.cats.reduce((best, c) => (RANK.indexOf(c) > RANK.indexOf(best) ? c : best), a.cats[0] || null);
    const sum = a.havePrecip ? Math.round(a.precip * 10) / 10 : null;
    if (cat && sum != null && sum < 1 && RANK.indexOf(cat) > RANK.indexOf("kiri")) {
      const dry = a.cats.filter((c) => RANK.indexOf(c) <= RANK.indexOf("kiri"));
      cat = dry.reduce((best, c) => (RANK.indexOf(c) > RANK.indexOf(best) ? c : best), dry[0] || "kumori");
    }
    daily.cat.push(enough ? cat : null);
    daily.tmax.push(enough ? Math.max(...a.temps) : null);
    daily.tmin.push(enough ? Math.min(...a.temps) : null);
    daily.precip.push(enough ? sum : null);
    daily.pop.push(enough && a.pops.length ? Math.max(...a.pops) : null);
    daily.wind.push(enough && a.winds.length ? Math.max(...a.winds) : null);
    daily.wet.push(enough && sum != null ? sum >= 1 : null);
    daily.text.push(null);
  }
  if (hourly.temp.every((v) => v == null)) throw new Error("この先48時間のデータがありません");
  return { kind: "model", hourly, daily };
}

// ================= 気象庁（発表予報） =================

async function fetchJma(point, hours, days) {
  const cfg = point.jma;
  if (!/^\d{6}$/.test(cfg.office)) throw new Error("設定が不正です");
  const j = await getJSON(`https://www.jma.go.jp/bosai/forecast/data/forecast/${cfg.office}.json`);
  if (!Array.isArray(j) || j.length < 1) throw new Error("形式が想定と違います");
  const [short, weekly] = j;

  const day = new Map(days.map((d) => [d, { code: null, text: null, pops: [], tmin: null, tmax: null, pop: null }]));
  const blocks = []; // 6時間ごとの降水確率
  const findArea = (series, code) => (series?.areas || []).find((a) => a?.area?.code === code);

  // 3日分の天気（文つき）
  const s0 = short?.timeSeries?.[0];
  const a0 = findArea(s0, cfg.area);
  (s0?.timeDefines || []).forEach((td, i) => {
    const d = day.get(jstDateKey(new Date(td)));
    if (!d || !a0) return;
    d.code = num(a0.weatherCodes?.[i], 100, 499, 0);
    d.text = str(a0.weathers?.[i], 40);
  });
  // 降水確率（6時間ごと）
  const s1 = short?.timeSeries?.[1];
  const a1 = findArea(s1, cfg.area);
  (s1?.timeDefines || []).forEach((td, i) => {
    const start = new Date(td);
    const pop = PCT(a1?.pops?.[i]);
    if (Number.isNaN(start.getTime()) || pop == null) return;
    blocks.push({ start: jstHourKey(start), end: jstHourKey(new Date(start.getTime() + 6 * 3600e3)), pop });
    const d = day.get(jstDateKey(start));
    if (d) d.pops.push(pop);
  });
  // 気温（池田）
  const s2 = short?.timeSeries?.[2];
  const a2 = findArea(s2, cfg.tempPoint);
  const tByDay = new Map();
  (s2?.timeDefines || []).forEach((td, i) => {
    const key = jstDateKey(new Date(td));
    if (!tByDay.has(key)) tByDay.set(key, []);
    tByDay.get(key).push(T(a2?.temps?.[i]));
  });
  let first = true;
  for (const [key, vals] of tByDay) {
    const d = day.get(key);
    if (!d) { first = false; continue; }
    const [a, b] = vals;
    if (vals.length >= 2) {
      // 当日の昼以降の発表では、朝の最低気温の欄にも最高気温が入る
      if (first && a === b) d.tmax = b;
      else { d.tmin = a; d.tmax = b; }
    }
    first = false;
  }
  const tempFrom = Object.fromEntries(days.map((d) => [d, tByDay.has(d) ? cfg.tempPointName : null]));

  // 週間（県全体の天気、徳島の気温）
  const w0 = weekly?.timeSeries?.[0];
  const wa0 = (w0?.areas || [])[0];
  (w0?.timeDefines || []).forEach((td, i) => {
    const d = day.get(jstDateKey(new Date(td)));
    if (!d) return;
    if (d.code == null) {
      d.code = num(wa0?.weatherCodes?.[i], 100, 499, 0);
      d.text = jmaText(d.code);
    }
    if (!d.pops.length) d.pop = PCT(wa0?.pops?.[i]);
  });
  const w1 = weekly?.timeSeries?.[1];
  const wa1 = findArea(w1, cfg.weeklyTempPoint);
  (w1?.timeDefines || []).forEach((td, i) => {
    const key = jstDateKey(new Date(td));
    const d = day.get(key);
    if (!d || d.tmax != null || d.tmin != null) return;
    const mx = T(wa1?.tempsMax?.[i]);
    const mn = T(wa1?.tempsMin?.[i]);
    if (mx != null || mn != null) {
      d.tmax = mx;
      d.tmin = mn;
      tempFrom[key] = cfg.weeklyTempPointName;
    }
  });

  const daily = { cat: [], tmax: [], tmin: [], precip: [], pop: [], wind: [], wet: [], text: [], tempFrom: [] };
  for (const k of days) {
    const d = day.get(k);
    const pop = d.pops.length ? Math.max(...d.pops) : d.pop;
    const text = d.text ? d.text : d.code ? jmaText(d.code) : null;
    daily.cat.push(d.code ? catFromJma(d.code, text) : null);
    daily.text.push(text);
    daily.tmax.push(d.tmax);
    daily.tmin.push(d.tmin);
    daily.precip.push(null);
    daily.pop.push(pop ?? null);
    daily.wind.push(null);
    daily.wet.push(d.code ? jmaWet(d.code, text) || (pop ?? 0) >= 50 : null);
    daily.tempFrom.push(d.tmax != null || d.tmin != null ? tempFrom[k] : null);
  }
  if (daily.cat.every((c) => c == null)) throw new Error("予報が見つかりません");

  const first48 = hours[0];
  const last48 = hours[hours.length - 1];
  const popBlocks = blocks.filter((b) => b.end > first48 && b.start <= last48);
  const reported = str(short?.reportDatetime, 30);
  return { kind: "official", popBlocks, daily, reportedAt: reported };
}

// ================= まとめ =================

export async function collect(now = new Date(), previous = null) {
  const out = { version: VERSION, generatedAt: now.toISOString(), points: [] };
  for (const point of POINTS) {
    const hours = hourAxis(now);
    const days = dayAxis(now);
    const jobs = [
      { id: "jma-official", name: "気象庁の発表", org: "気象庁（徳島地方気象台）", note: `気象庁が人の目を通して発表する予報。天気と降水確率は${point.jma.areaName}全体、気温は${point.jma.tempPointName}（3日先まで）と${point.jma.weeklyTempPointName}（それより先）`, run: () => fetchJma(point, hours, days) },
      ...MODELS.map((m) => ({
        ...m,
        id: `om-${m.id}`,
        // 名前の違う同じモデルがあれば、順に試す
        run: async () => {
          let last;
          for (const mid of [m.id, ...(m.alt || [])]) {
            try { return await fetchModel(point, { ...m, id: mid }, hours, days); } catch (e) { last = e; }
          }
          throw last;
        },
      })),
      { id: "metno", name: "ノルウェー気象局", org: "ノルウェー気象局（yr.no）", note: "ECMWF をもとに独自に補正した予報。北欧の天気アプリ yr.no の元データ", run: () => fetchMetno(point, hours, days) },
    ];

    const prevPoint = previous?.points?.find((p) => p.id === point.id);
    // Open-Meteo へは一度に押しかけないよう1つずつ、ほかは並行して取る
    let chain = Promise.resolve();
    const serial = (fn) => (chain = chain.then(fn, fn));
    const results = await Promise.all(
      jobs.map((job) => (job.id.startsWith("om-") ? serial(() => runJob(job)) : runJob(job)))
    );
    async function runJob(job) {
      {
        const base = { id: job.id, name: job.name, org: job.org, note: job.note };
        try {
          const data = await job.run();
          return { ...base, ...data, status: "ok", fetchedAt: now.toISOString() };
        } catch (err) {
          console.error(`[${point.id}] ${job.id}: ${err.message}`);
          const old = prevPoint?.sources?.find((s) => s.id === job.id && s.status !== "error");
          const fresh = old && Date.now() - new Date(old.fetchedAt).getTime() < 24 * 3600e3;
          if (fresh) return reindex(old, prevPoint, hours, days, base);
          return { ...base, status: "error", kind: job.id === "jma-official" ? "official" : "model" };
        }
      }
    }

    out.points.push({
      id: point.id,
      name: point.name,
      sub: point.sub,
      lat: point.lat,
      lon: point.lon,
      links: point.links,
      hours,
      days,
      sources: results,
    });
  }
  return out;
}

// 前回の値を今回の時間軸に合わせ直す（ずれた分は null）
function reindex(old, prevPoint, hours, days, base) {
  const hmap = (arr) => hours.map((t) => { const i = prevPoint.hours.indexOf(t); return i >= 0 ? arr?.[i] ?? null : null; });
  const dmap = (arr) => days.map((t) => { const i = prevPoint.days.indexOf(t); return i >= 0 ? arr?.[i] ?? null : null; });
  const s = { ...base, kind: old.kind, status: "stale", fetchedAt: old.fetchedAt, reportedAt: old.reportedAt };
  if (old.hourly) s.hourly = Object.fromEntries(Object.entries(old.hourly).map(([k, v]) => [k, hmap(v)]));
  if (old.daily) s.daily = Object.fromEntries(Object.entries(old.daily).map(([k, v]) => [k, dmap(v)]));
  if (old.popBlocks) s.popBlocks = old.popBlocks.filter((b) => b.end > hours[0]);
  return s;
}

// 前回のファイルは外から来たものとして扱い、形と大きさを確かめてから使う
async function loadPrevious(path) {
  if (!path) return null;
  try {
    const text = await readFile(path, "utf8");
    if (text.length > MAX_BYTES) return null;
    const j = JSON.parse(text);
    if (!j || !Array.isArray(j.points)) return null;
    // 再検証：数値以外を落とす
    for (const p of j.points) {
      if (!Array.isArray(p.hours) || !Array.isArray(p.days) || !Array.isArray(p.sources)) return null;
      for (const s of p.sources) {
        for (const grp of [s.hourly, s.daily]) {
          if (!grp) continue;
          for (const k of Object.keys(grp)) {
            if (!Array.isArray(grp[k])) { delete grp[k]; continue; }
            grp[k] = grp[k].map((v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "boolean" ? v : typeof v === "string" ? str(v, 40) : null));
          }
        }
        if (Array.isArray(s.popBlocks)) {
          s.popBlocks = s.popBlocks
            .map((b) => ({ start: str(b?.start, 20), end: str(b?.end, 20), pop: PCT(b?.pop) }))
            .filter((b) => b.start && b.end && b.pop != null);
        }
      }
    }
    return j;
  } catch {
    return null;
  }
}

// ---- 実行 ----
if (import.meta.url === `file://${process.argv[1]}`) {
  const outPath = process.argv[2] || "site/data/forecast.json";
  const prev = await loadPrevious(process.argv[3]);
  const data = await collect(new Date(), prev);
  const ok = data.points.flatMap((p) => p.sources).filter((s) => s.status === "ok").length;
  const total = data.points.flatMap((p) => p.sources).length;
  console.log(`取得できたサービス: ${ok} / ${total}`);
  // 確認用の要約（記録に残る）
  for (const p of data.points) {
    console.log(`地点 ${p.id}  時間 ${p.hours[0]}〜  日 ${p.days[0]}〜`);
    for (const s of p.sources) {
      const d = s.daily || {};
      console.log(`  ${s.status.padEnd(5)} ${s.id.padEnd(26)} 最高 ${JSON.stringify(d.tmax)} 天気 ${JSON.stringify(d.cat)}`);
    }
    const j = p.sources.find((s) => s.id === "jma-official");
    if (j?.daily) console.log(`  気象庁 文 ${JSON.stringify(j.daily.text)} 確率 ${JSON.stringify(j.daily.pop)} 最低 ${JSON.stringify(j.daily.tmin)} 気温地点 ${JSON.stringify(j.daily.tempFrom)}`);
    const m = p.sources.find((s) => s.id === "om-jma_seamless");
    if (m?.hourly) console.log(`  気象庁モデル 1時間ごと 気温 ${JSON.stringify(m.hourly.temp.slice(0, 6))} 雨 ${JSON.stringify(m.hourly.precip.slice(0, 6))} 確率 ${JSON.stringify(m.hourly.pop.slice(0, 6))}`);
    const n = p.sources.find((s) => s.id === "metno");
    if (n?.hourly) console.log(`  ノルウェー 気温 ${JSON.stringify(n.hourly.temp.slice(0, 6))} 日の雨 ${JSON.stringify(n.daily.precip)}`);
  }
  if (ok === 0 && !prev) {
    console.error("ひとつも取得できませんでした。");
    process.exit(1);
  }
  await writeFile(outPath + ".tmp", JSON.stringify(data));
  await rename(outPath + ".tmp", outPath);
}
