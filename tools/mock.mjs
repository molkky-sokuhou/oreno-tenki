// 開発用：各サービスの応答をまねた偽データで fetch.mjs を動かし、画面確認用の JSON を作る
// node tools/mock.mjs site/data/forecast.json
import { writeFile } from "node:fs/promises";
import { collect } from "../scripts/fetch.mjs";

const now = new Date();
const jst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString();
const dayStart = new Date(jst(now).slice(0, 10) + "T00:00:00+09:00");

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// 共通の「本当の天気」：2日目の昼から3日目にかけて雨、5日目にも弱い雨
function truth(h) {
  const day = Math.floor(h / 24), hr = h % 24;
  const base = 9 + 6 * Math.sin(((hr - 9) / 24) * 2 * Math.PI) - day * 0.4;
  let rain = 0;
  if (h > 36 && h < 62) rain = Math.max(0, 3 * Math.sin(((h - 36) / 26) * Math.PI));
  if (h > 104 && h < 116) rain = 0.6;
  return { temp: base, rain };
}

function openMeteo(url) {
  const model = url.searchParams.get("models");
  if (model === "ukmo_seamless") return { status: 503, body: { error: true } };
  const off = { jma_seamless: 0, ecmwf_ifs025: 0.5, gfs_seamless: -1.2, icon_seamless: 0.8, meteofrance_seamless: -0.3, gem_seamless: 1.5, kma_seamless: -0.6 }[model] ?? 0;
  const shift = { gfs_seamless: 5, gem_seamless: -4, kma_seamless: 3 }[model] ?? 0;
  const maxH = model === "meteofrance_seamless" ? 96 : model === "icon_seamless" ? 180 : 216;
  const time = [], t2 = [], pr = [], pp = [], wc = [], ws = [];
  for (let h = 0; h < 216; h++) {
    time.push(jst(new Date(dayStart.getTime() + h * 3600e3)).slice(0, 16));
    const ok = h < maxH;
    const tr = truth(h + shift);
    const rain = Math.max(0, tr.rain * (1 + off * 0.4) + (rnd() - 0.6) * 0.5);
    t2.push(ok ? +(tr.temp + off + (rnd() - 0.5)).toFixed(1) : null);
    pr.push(ok ? +rain.toFixed(1) : null);
    pp.push(ok && ["gfs_seamless", "icon_seamless", "jma_seamless"].includes(model) ? Math.min(100, Math.round(rain * 30 + rnd() * 10)) : null);
    wc.push(ok ? (rain > 4 ? 65 : rain > 1.5 ? 63 : rain > 0.2 ? 61 : rnd() > 0.6 ? 3 : rnd() > 0.5 ? 2 : 0) : null);
    ws.push(ok ? +(1 + rnd() * 3).toFixed(1) : null);
  }
  const dtime = [], dwc = [], dmax = [], dmin = [], dps = [], dpp = [], dws = [];
  for (let d = 0; d < 9; d++) {
    dtime.push(time[d * 24].slice(0, 10));
    const sl = (a) => a.slice(d * 24, d * 24 + 24).filter((v) => v != null);
    const T = sl(t2), R = sl(pr), C = sl(wc), PP = sl(pp), WS = sl(ws);
    dmax.push(T.length ? Math.max(...T) : null);
    dmin.push(T.length ? Math.min(...T) : null);
    dps.push(R.length ? +R.reduce((a, b) => a + b, 0).toFixed(1) : null);
    dwc.push(C.length ? Math.max(...C) : null);
    dpp.push(PP.length ? Math.max(...PP) : null);
    dws.push(WS.length ? Math.max(...WS) : null);
  }
  return {
    status: 200,
    body: {
      latitude: 34.02, longitude: 133.8, timezone: "Asia/Tokyo",
      hourly: { time, temperature_2m: t2, precipitation: pr, precipitation_probability: pp, weather_code: wc, wind_speed_10m: ws },
      daily: { time: dtime, weather_code: dwc, temperature_2m_max: dmax, temperature_2m_min: dmin, precipitation_sum: dps, precipitation_probability_max: dpp, wind_speed_10m_max: dws },
    },
  };
}

function metno() {
  const ts = [];
  const start = new Date(Math.ceil(now.getTime() / 3600e3) * 3600e3);
  for (let i = 0; i < 60; i++) {
    const t = new Date(start.getTime() + i * 3600e3);
    const h = Math.round((t - dayStart) / 3600e3);
    const tr = truth(h + 1);
    const r = +(tr.rain * 0.8).toFixed(1);
    ts.push({ time: t.toISOString(), data: { instant: { details: { air_temperature: +(tr.temp + 0.3).toFixed(1), wind_speed: 2.1 } }, next_1_hours: { summary: { symbol_code: r > 2 ? "rain" : r > 0.1 ? "lightrain" : "partlycloudy_day" }, details: { precipitation_amount: r, probability_of_precipitation: Math.min(100, Math.round(r * 30)) } }, next_6_hours: { summary: { symbol_code: "cloudy" }, details: { precipitation_amount: r * 6 } } } });
  }
  for (let i = 0; i < 26; i++) {
    const t = new Date(start.getTime() + (60 + i * 6) * 3600e3);
    const h = Math.round((t - dayStart) / 3600e3);
    const tr = truth(h);
    ts.push({ time: t.toISOString(), data: { instant: { details: { air_temperature: +tr.temp.toFixed(1), wind_speed: 2.5 } }, next_6_hours: { summary: { symbol_code: tr.rain > 0.3 ? "rain" : "cloudy" }, details: { precipitation_amount: +(tr.rain * 6).toFixed(1) } } } });
  }
  return { status: 200, body: { type: "Feature", properties: { timeseries: ts } } };
}

function jma() {
  const iso = (d, h) => jst(new Date(dayStart.getTime() + d * 86400e3 + h * 3600e3)).slice(0, 19) + "+09:00";
  const popTimes = [];
  for (let h = 12; h < 48; h += 6) popTimes.push(iso(0, h));
  return {
    status: 200,
    body: [
      {
        publishingOffice: "徳島地方気象台", reportDatetime: iso(0, 11),
        timeSeries: [
          { timeDefines: [iso(0, 11), iso(1, 0), iso(2, 0)], areas: [{ area: { name: "北部", code: "360010" }, weatherCodes: ["100", "212", "300"], weathers: ["晴れ", "くもり　昼過ぎ　から　雨", "雨　時々　くもり"] }, { area: { name: "南部", code: "360020" }, weatherCodes: ["100", "200", "300"], weathers: ["晴れ", "くもり", "雨"] }] },
          { timeDefines: popTimes, areas: [{ area: { name: "北部", code: "360010" }, pops: ["0", "0", "10", "20", "60", "70"] }] },
          { timeDefines: [iso(0, 0), iso(0, 9), iso(1, 0), iso(1, 9)], areas: [{ area: { name: "徳島", code: "71106" }, temps: ["16", "16", "8", "15"] }, { area: { name: "池田", code: "71066" }, temps: ["15", "15", "5", "14"] }] },
        ],
      },
      {
        publishingOffice: "徳島地方気象台", reportDatetime: iso(0, 11),
        timeSeries: [
          { timeDefines: [1, 2, 3, 4, 5, 6, 7].map((d) => iso(d, 0)), areas: [{ area: { name: "徳島県", code: "360000" }, weatherCodes: ["212", "313", "201", "202", "101", "100", "200"], pops: ["", "80", "20", "50", "20", "10", "30"], reliabilities: ["", "", "A", "B", "B", "C", "C"] }] },
          { timeDefines: [1, 2, 3, 4, 5, 6, 7].map((d) => iso(d, 0)), areas: [{ area: { name: "徳島", code: "71106" }, tempsMin: ["", "9", "6", "7", "5", "4", "6"], tempsMax: ["", "13", "15", "14", "16", "15", "13"] }] },
        ],
      },
    ],
  };
}

globalThis.fetch = async (u) => {
  const url = new URL(u);
  let r;
  if (url.host === "api.open-meteo.com") r = openMeteo(url);
  else if (url.host === "api.met.no") r = metno();
  else if (url.host === "www.jma.go.jp") r = jma();
  else r = { status: 404, body: {} };
  const text = JSON.stringify(r.body);
  return { ok: r.status === 200, status: r.status, text: async () => text };
};

const data = await collect(now, null);
await writeFile(process.argv[2] || "site/data/forecast.json", JSON.stringify(data, null, 0));
for (const s of data.points[0].sources) console.log(s.status.padEnd(6), s.id, s.daily ? s.daily.tmax.join(",") : "");
