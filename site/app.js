// 天気予報くらべ — 画面
// 外から来た値は textContent / 属性でしか使わない（innerHTML は使わない）
"use strict";
(function () {
  const APP_VERSION = "2026.12.01";
  const DATA_URL = "data/forecast.json";
  const STALE_HOURS = 3;

  const SHORT = {
    "jma-official": "気象庁の発表",
    "om-jma_seamless": "気象庁モデル",
    "om-ecmwf_ifs025": "ECMWF",
    "om-gfs_seamless": "GFS",
    "om-icon_seamless": "ICON",
    "om-ukmo_seamless": "英国",
    "om-meteofrance_seamless": "フランス",
    "om-gem_seamless": "カナダ",
    "om-kma_seamless": "韓国",
    "metno": "ノルウェー",
  };
  const MARKNAME = {
    "jma-official": "気象庁\n発表",
    "om-jma_seamless": "気象庁\nモデル",
  };
  const ROWNAME = {
    "jma-official": ["気象庁の 発表", "人が見て 出す予報"],
    "om-jma_seamless": ["気象庁 モデル", "日本"],
    "om-ecmwf_ifs025": ["ECMWF", "ヨーロッパ"],
    "om-gfs_seamless": ["GFS", "アメリカ"],
    "om-icon_seamless": ["ICON", "ドイツ"],
    "om-ukmo_seamless": ["英国 気象局", "イギリス"],
    "om-meteofrance_seamless": ["フランス 気象局", "フランス"],
    "om-gem_seamless": ["カナダ 気象局", "カナダ"],
    "om-kma_seamless": ["韓国 気象庁", "韓国"],
    "metno": ["ノルウェー 気象局", "yr.no"],
  };
  const CAT = {
    hare: { word: "晴れ", wet: false },
    harekumori: { word: "晴れ時々くもり", wet: false },
    kumori: { word: "くもり", wet: false },
    kiri: { word: "霧", wet: false },
    kosame: { word: "小雨", wet: true },
    ame: { word: "雨", wet: true },
    ooame: { word: "強い雨", wet: true },
    mizore: { word: "みぞれ", wet: true },
    yuki: { word: "雪", wet: true },
    kaminari: { word: "雷雨", wet: true },
  };
  const WD = ["日", "月", "火", "水", "木", "金", "土"];

  // ---------------- 小道具 ----------------
  const $ = (id) => document.getElementById(id);
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "colSpan" || k === "rowSpan") el[k] = v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of kids.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    return el;
  }
  // ことばのかたまり（途中で折り返さない）
  const nb = (t) => h("span", { class: "nb", text: t });
  // 空白で区切った文を、区切りの位置でだけ折り返す形にする
  const chunks = (t) => String(t || "").split(/\s+/).filter(Boolean).map(nb);
  const plain = (t) => (t ? String(t).replace(/\s+/g, "") : "");
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* 保存できない環境では覚えない */ } },
  };
  const fmt = (v, d = 0) => (v == null ? "—" : Number(v).toFixed(d));
  const median = (a) => {
    const b = a.filter((x) => x != null).sort((x, y) => x - y);
    if (!b.length) return null;
    const m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  };
  const isDateKey = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const isHourKey = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(v);

  function dayLabel(key, idx) {
    const [y, m, d] = key.split("-").map(Number);
    const wd = WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const rel = ["今日", "明日", "あさって"][idx];
    return { rel, md: `${m}/${d}`, wd, full: `${m}月${d}日（${wd}）` };
  }

  // ---------------- 天気記号 ----------------
  function wxIcon(cat, label) {
    const svg = s("svg", { viewBox: "0 0 24 24", class: "wx", role: "img" });
    const t = s("title");
    t.textContent = label || (cat && CAT[cat] ? CAT[cat].word : "予報なし");
    svg.append(t);
    const C = { cx: 12, cy: 12, r: 8.5 };
    switch (cat) {
      case "hare":
        svg.append(s("circle", { ...C, class: "ln" }), s("line", { x1: 12, y1: 3.5, x2: 12, y2: 20.5, class: "ln" }));
        break;
      case "harekumori":
        svg.append(s("circle", { cx: 8.5, cy: 12, r: 6, class: "ln" }), s("line", { x1: 8.5, y1: 6, x2: 8.5, y2: 18, class: "ln" }),
          s("circle", { cx: 17, cy: 12, r: 5, class: "ln" }), s("circle", { cx: 17, cy: 12, r: 2.2, class: "ln" }));
        break;
      case "kumori":
        svg.append(s("circle", { ...C, class: "ln" }), s("circle", { cx: 12, cy: 12, r: 4.2, class: "ln" }));
        break;
      case "kiri":
        svg.append(s("circle", { ...C, class: "ln" }), s("line", { x1: 6, y1: 10, x2: 18, y2: 10, class: "ln" }), s("line", { x1: 6, y1: 14, x2: 18, y2: 14, class: "ln" }));
        break;
      case "kosame":
        svg.append(s("circle", { ...C, class: "ln wet" }), s("circle", { cx: 12, cy: 12, r: 3.6, class: "wetf" }));
        break;
      case "ame":
        svg.append(s("circle", { ...C, class: "wetf" }));
        break;
      case "ooame":
        svg.append(s("circle", { cx: 12, cy: 12, r: 10.5, class: "ln wet" }), s("circle", { cx: 12, cy: 12, r: 7.5, class: "wetf" }));
        break;
      case "mizore":
        svg.append(s("circle", { ...C, class: "ln wet" }), s("path", { d: "M12 3.5 A8.5 8.5 0 0 0 12 20.5 Z", class: "wetf" }));
        break;
      case "yuki": {
        svg.append(s("circle", { ...C, class: "ln wet" }));
        for (const a of [0, 60, 120]) {
          const r = (a * Math.PI) / 180;
          svg.append(s("line", { x1: 12 - 5 * Math.sin(r), y1: 12 - 5 * Math.cos(r), x2: 12 + 5 * Math.sin(r), y2: 12 + 5 * Math.cos(r), class: "ln wet" }));
        }
        break;
      }
      case "kaminari":
        svg.append(s("circle", { cx: 10, cy: 10, r: 7, class: "wetf" }), s("path", { d: "M15 15 L19 15 L16.5 18.5 L21 22", class: "ln" }));
        break;
      default:
        svg.append(s("circle", { ...C, class: "none" }));
    }
    return svg;
  }

  // ---------------- 表示の切り替え ----------------
  function setupTheme() {
    const root = document.documentElement;
    const btn = $("theme-btn");
    const prefersDark = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const apply = (t) => {
      root.dataset.theme = t;
      btn.textContent = t === "dark" ? "明るい画面" : "暗い画面";
      btn.setAttribute("aria-label", t === "dark" ? "明るい画面にする" : "暗い画面にする");
    };
    apply(store.get("tk-theme") || (prefersDark() ? "dark" : "light"));
    btn.addEventListener("click", () => {
      const t = root.dataset.theme === "dark" ? "light" : "dark";
      store.set("tk-theme", t);
      apply(t);
    });
  }
  function setupSize() {
    const root = document.documentElement;
    const btn = $("size-btn");
    const order = ["m", "l", "xl"];
    const name = { m: "標準", l: "大きめ", xl: "特大" };
    const apply = (z) => {
      root.dataset.size = z;
      btn.textContent = `文字 ${name[z]}`;
      btn.setAttribute("aria-label", `文字の大きさ：いまは${name[z]}。押すと切り替わります`);
    };
    const saved = store.get("tk-size");
    apply(order.includes(saved) ? saved : "m");
    btn.addEventListener("click", () => {
      const z = order[(order.indexOf(root.dataset.size) + 1) % order.length];
      store.set("tk-size", z);
      apply(z);
      if (state.data) renderFan();
    });
  }

  // ---------------- 版の自動切り替え ----------------
  function showNotice(msg, actionLabel, action) {
    const n = $("notice");
    n.replaceChildren(msg);
    if (actionLabel) {
      const b = h("button", { type: "button", text: actionLabel });
      b.addEventListener("click", action);
      n.append(b);
    }
    n.hidden = false;
  }
  async function checkVersion() {
    try {
      const r = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json();
      const v = typeof j.version === "string" && /^[\d.]{6,20}$/.test(j.version) ? j.version : null;
      if (!v || v === APP_VERSION) return;
      let tried = null;
      try { tried = sessionStorage.getItem("tk-tried"); } catch { /* なし */ }
      const go = () => location.replace(`./?v=${encodeURIComponent(v)}`);
      if (tried === v) {
        showNotice(`新しい版（${v}）があります。`, "切り替える", go);
        return;
      }
      try { sessionStorage.setItem("tk-tried", v); } catch { /* なし */ }
      showNotice(`新しい版（${v}）に切り替えます…`);
      setTimeout(go, 1200);
    } catch { /* 電波がないときは何もしない */ }
  }

  // ---------------- データ ----------------
  const state = { data: null, pointIdx: 0, mode: "rain", fanIdx: null, loadedAt: 0 };

  async function loadData(manual) {
    const stamp = $("stamp");
    if (manual) stamp.textContent = "確かめています…";
    try {
      const r = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (!j || !Array.isArray(j.points) || !j.points.length) throw new Error("形式");
      state.data = j;
      state.loadedAt = Date.now();
      if (state.pointIdx >= j.points.length) state.pointIdx = 0;
      renderAll();
    } catch {
      if (state.data) {
        stamp.textContent = "新しい予報を読み込めませんでした。前に読み込んだ予報を出しています。";
        stamp.classList.add("old");
      } else {
        stamp.textContent = "予報を読み込めませんでした。";
        $("soon").replaceChildren(h("p", { class: "err", text: "予報を読み込めませんでした。電波の良いところで「最新にする」を押してください。" }));
      }
    }
  }

  // ---------------- 描画 ----------------
  function point() { return state.data.points[state.pointIdx]; }
  function sourcesOf(p) {
    return (p.sources || []).filter((x) => x && typeof x.id === "string");
  }
  function usable(src) { return src.status === "ok" || src.status === "stale"; }

  function renderAll() {
    const p = point();
    document.title = `天気予報くらべ｜${p.name}`;
    $("point-name").textContent = p.name;
    $("point-coords").replaceChildren(nb(p.sub || ""), " ", nb(`北緯${fmt(p.lat, 2)}°`), " ", nb(`東経${fmt(p.lon, 2)}°`));
    renderStamp();
    renderPoints();
    renderSoon();
    renderWeek();
    renderHours();
    renderSources();
    renderLinks();
  }

  function renderStamp() {
    const stamp = $("stamp");
    const g = new Date(state.data.generatedAt);
    if (Number.isNaN(g.getTime())) { stamp.textContent = ""; return; }
    const ageH = (Date.now() - g.getTime()) / 3600e3;
    const t = `${g.getMonth() + 1}月${g.getDate()}日 ${g.getHours()}:${String(g.getMinutes()).padStart(2, "0")}`;
    stamp.replaceChildren(nb(t), nb("に集めた予報"), " ", nb("（1時間ごとに更新）"));
    stamp.classList.toggle("old", ageH > STALE_HOURS);
    if (ageH > STALE_HOURS) stamp.replaceChildren(nb(`${t} に集めた予報です。`), nb("更新が止まっているようです"));
  }

  function renderPoints() {
    const nav = $("points");
    const pts = state.data.points;
    nav.hidden = pts.length < 2;
    if (pts.length < 2) return;
    nav.replaceChildren(...pts.map((p, i) => {
      const b = h("button", { type: "button", text: p.name, "aria-current": i === state.pointIdx ? "true" : "false" });
      b.addEventListener("click", () => { state.pointIdx = i; renderAll(); });
      return b;
    }));
  }

  // 日ごとのまとめ
  function dayStats(p, di) {
    const rows = sourcesOf(p).filter(usable).filter((x) => x.daily);
    const wetVals = rows.map((x) => x.daily.wet?.[di]).filter((v) => typeof v === "boolean");
    const tmax = rows.map((x) => x.daily.tmax?.[di]).filter((v) => typeof v === "number");
    const tmin = rows.map((x) => x.daily.tmin?.[di]).filter((v) => typeof v === "number");
    const wet = wetVals.filter(Boolean).length;
    const n = wetVals.length;
    const r = n ? wet / n : 0;
    const spread = tmax.length ? Math.max(...tmax) - Math.min(...tmax) : 0;
    const split = n >= 3 && r > 0.25 && r < 0.75;
    let verdict;
    if (!n) verdict = "予報がありません";
    else if (wet === 0) verdict = "どの予報も雨なし";
    else if (wet === n) verdict = "どの予報も雨";
    else if (r >= 0.75) verdict = "ほとんどの予報が雨";
    else if (r <= 0.25) verdict = "ほとんどの予報が雨なし";
    else verdict = "雨か晴れか、 意見が割れています";
    return {
      n, wet, split, spread, verdict,
      tmaxLo: tmax.length ? Math.round(Math.min(...tmax)) : null,
      tmaxHi: tmax.length ? Math.round(Math.max(...tmax)) : null,
      tmaxMid: median(tmax), tminMid: median(tmin),
      tminLo: tmin.length ? Math.round(Math.min(...tmin)) : null,
      tminHi: tmin.length ? Math.round(Math.max(...tmin)) : null,
    };
  }

  function renderSoon() {
    const p = point();
    const wrap = $("soon");
    const out = [];
    const days = (p.days || []).filter(isDateKey);
    for (let di = 0; di < Math.min(3, days.length); di++) {
      const L = dayLabel(days[di], di);
      const st = dayStats(p, di);
      const marks = h("div", { class: "marks", role: "list", "aria-label": "予報ごとの天気" });
      for (const src of sourcesOf(p)) {
        const cat = usable(src) ? src.daily?.cat?.[di] ?? null : null;
        const label = `${SHORT[src.id] || src.name}：${cat ? plain(src.daily?.text?.[di]) || CAT[cat]?.word : "予報なし"}`;
        marks.append(h("div", { class: "mark", role: "listitem" }, wxIcon(cat, label), h("span", { class: "who", text: MARKNAME[src.id] || SHORT[src.id] || src.name })));
      }
      const tag = st.split ? "割れている" : st.n && (st.wet === 0 || st.wet === st.n) ? "そろっている" : "ほぼ一致";
      const tempLine = st.tmaxLo == null ? null : h("p", null,
        nb("最高気温"), " ", h("span", { class: "big", text: st.tmaxLo === st.tmaxHi ? `${st.tmaxLo}℃` : `${st.tmaxLo}〜${st.tmaxHi}℃` }),
        st.tminLo != null ? [" ", nb(`最低 ${st.tminLo === st.tminHi ? st.tminLo : `${st.tminLo}〜${st.tminHi}`}℃`)] : null);
      out.push(h("article", { class: `day${st.split ? " split" : ""}` },
        h("div", { class: "day-head" }, h("span", { class: "day-name", text: L.rel }), h("span", { class: "day-date", text: L.full }), h("span", { class: "tag", text: tag })),
        marks,
        h("p", { class: "big" }, chunks(st.verdict)),
        st.n ? h("p", null, nb(`${st.n}つの予報のうち、`), nb(`雨の予想は${st.wet}つ`)) : null,
        tempLine,
        st.spread >= 4 ? h("p", { class: "small" }, nb("最高気温の予想に"), nb(`${Math.round(st.spread)}℃の幅があります`)) : null,
      ));
    }
    wrap.replaceChildren(...out);
    const ll = $("legend-list");
    if (!ll.children.length) {
      ll.append(...Object.entries(CAT).map(([k, v]) => h("li", null, wxIcon(k, v.word), h("span", { text: v.word }))));
      ll.append(h("li", null, wxIcon(null, "予報なし"), h("span", { text: "予報なし" })));
    }
  }

  function renderWeek() {
    const p = point();
    const days = (p.days || []).filter(isDateKey);
    const srcs = sourcesOf(p);
    const stats = days.map((_, di) => dayStats(p, di));
    const head = h("tr", null, h("th", { class: "corner", scope: "col", text: "予報" }),
      days.map((d, di) => {
        const L = dayLabel(d, di);
        return h("th", { scope: "col", class: stats[di].split ? "split" : null }, L.rel || L.md, h("span", { class: "wd", text: L.rel ? `${L.md}（${L.wd}）` : `（${L.wd}）` }));
      }));
    const sumRow = h("tr", { class: "summary" }, h("th", { scope: "row" }, "まとめ", h("span", { class: "org" }, chunks("全部の 予報から"))),
      stats.map((st) => h("td", null, st.n ? h("div", { class: "cell" },
        h("span", { class: "sum-line" }, "雨 ", h("b", { text: String(st.wet) }), `／${st.n}`),
        st.tmaxMid != null ? h("span", { class: "sum-line" }, "最高 ", h("b", { text: `${Math.round(st.tmaxMid)}°` })) : null,
        st.split ? h("span", { class: "sum-line", text: "割れている" }) : null,
      ) : "—")));
    const body = srcs.map((src) => {
      const [nm, org] = ROWNAME[src.id] || [src.name, src.org];
      const th = h("th", { scope: "row" }, chunks(nm), h("span", { class: "org" }, chunks(src.status === "stale" ? "前回の値" : org)));
      const tr = h("tr", { class: src.id === "jma-official" ? "official" : null }, th);
      if (!usable(src) || !src.daily) {
        tr.append(h("td", { colSpan: days.length, class: "note" }, h("span", { class: "stick", text: "今回は取得できませんでした" })));
        return tr;
      }
      days.forEach((_, di) => {
        const d = src.daily;
        const cat = d.cat?.[di];
        if (cat == null && d.tmax?.[di] == null) { tr.append(h("td", { class: "na", text: "—" })); return; }
        const official = src.id === "jma-official";
        const text = d.text?.[di] || (cat ? CAT[cat]?.word : "");
        const rain = src.id === "jma-official"
          ? (d.pop?.[di] != null ? h("span", { class: `r${d.pop[di] >= 50 ? " on" : ""}`, text: `降水${d.pop[di]}%` }) : null)
          : (d.precip?.[di] != null ? h("span", { class: `r${d.precip[di] >= 1 ? " on" : ""}`, text: `${fmt(d.precip[di], d.precip[di] < 10 ? 1 : 0)}mm` }) : null);
        tr.append(h("td", null, h("div", { class: "cell" },
          wxIcon(cat, plain(text)),
          official ? h("span", { class: "lbl" }, chunks(text)) : null,
          h("span", { class: "t" }, d.tmax?.[di] != null ? `${Math.round(d.tmax[di])}°` : "—", h("span", { class: "lo", text: ` / ${d.tmin?.[di] != null ? Math.round(d.tmin[di]) + "°" : "—"}` })),
          rain,
          d.tempFrom?.[di] ? h("span", { class: "from", text: `気温は${d.tempFrom[di]}` }) : null,
        )));
      });
      return tr;
    });
    const table = h("table", { class: "grid week" }, h("thead", null, head), h("tbody", null, sumRow, body));
    $("week-wrap").replaceChildren(table);
  }

  // ---------------- 48時間 ----------------
  function rainClass(v) {
    if (v == null) return "";
    if (v < 0.1) return "zero";
    if (v < 1) return "q1";
    if (v < 5) return "q2";
    if (v < 10) return "q3";
    if (v < 20) return "q4";
    return "q5";
  }
  function hourText(key) {
    const hr = Number(key.slice(11, 13));
    return String(hr);
  }

  function renderRainStart(p) {
    const hours = (p.hours || []).filter(isHourKey);
    const starts = [];
    let n = 0;
    for (const src of sourcesOf(p)) {
      if (!usable(src) || !src.hourly?.precip) continue;
      const pr = src.hourly.precip;
      if (!pr.some((v) => v != null)) continue;
      n++;
      const i = pr.findIndex((v) => v != null && v >= 0.5);
      if (i >= 0) starts.push(i);
    }
    const el = $("rain-start");
    if (!n) { el.textContent = ""; return; }
    if (!starts.length) { el.replaceChildren(nb("この先48時間、"), nb("雨（1時間0.5mm以上）を予想している予報はありません。")); return; }
    if (starts.length < n / 2) {
      el.replaceChildren(nb(`${n}つのうち${starts.length}つだけが`), nb("48時間のうちに雨を予想。"), nb("降らない見方の方が多めです。"));
      return;
    }
    const mi = Math.round(median(starts));
    const key = hours[mi];
    const di = (p.days || []).indexOf(key.slice(0, 10));
    const L = dayLabel(key.slice(0, 10), di);
    const first = Math.min(...starts);
    const fk = hours[first];
    const fd = (p.days || []).indexOf(fk.slice(0, 10));
    const FL = dayLabel(fk.slice(0, 10), fd);
    el.replaceChildren(
      nb(`${n}つのうち${starts.length}つが雨を予想。`),
      nb("降り出しは"), nb(`${L.rel || L.md} ${Number(key.slice(11, 13))}時ごろ`), nb("の見方が真ん中です"),
      first < mi ? nb(`（早い予報では${FL.rel || FL.md} ${Number(fk.slice(11, 13))}時）`) : null, nb("。"));
  }

  function renderHours() {
    const p = point();
    renderRainStart(p);
    const hours = (p.hours || []).filter(isHourKey);
    const mode = state.mode;
    document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));

    // 日付の帯
    const dateRow = h("tr", { class: "dates" }, h("th", { class: "corner", scope: "col", text: "" }));
    let i = 0;
    while (i < hours.length) {
      const d = hours[i].slice(0, 10);
      let j = i;
      while (j < hours.length && hours[j].slice(0, 10) === d) j++;
      const di = (p.days || []).indexOf(d);
      const L = dayLabel(d, di);
      dateRow.append(h("th", { scope: "colgroup", colSpan: j - i, class: i > 0 ? "day-start" : null, text: `${L.rel ? L.rel + " " : ""}${L.md}（${L.wd}）` }));
      i = j;
    }
    const hourRow = h("tr", null, h("th", { class: "corner", scope: "col", text: mode === "rain" ? "mm/時" : mode === "temp" ? "℃" : "m/秒" }),
      hours.map((k, idx) => h("th", { scope: "col", class: idx > 0 && k.endsWith("T00:00") ? "day-start" : null, text: `${hourText(k)}時` })));

    const rows = sourcesOf(p).map((src) => {
      const [nm, org] = ROWNAME[src.id] || [src.name, src.org];
      const tr = h("tr", { class: src.id === "jma-official" ? "official" : null },
        h("th", { scope: "row" }, chunks(nm), h("span", { class: "org" }, chunks(src.status === "stale" ? "前回の値" : org))));
      if (!usable(src)) { tr.append(h("td", { colSpan: hours.length, class: "note" }, h("span", { class: "stick", text: "今回は取得できませんでした" }))); return tr; }
      if (src.kind === "official") {
        if (mode !== "rain" || !Array.isArray(src.popBlocks)) {
          tr.append(h("td", { colSpan: hours.length, class: "note" }, h("span", { class: "stick", text: mode === "rain" ? "発表がありません" : "1時間ごとの発表はありません" })));
          return tr;
        }
        // 6時間ごとの降水確率を横に伸ばして並べる
        let k = 0;
        while (k < hours.length) {
          const b = src.popBlocks.find((x) => isHourKey(x.start) && x.start <= hours[k] && hours[k] < x.end);
          if (!b) { tr.append(h("td", { class: "zero", text: "" })); k++; continue; }
          let e = k;
          while (e < hours.length && hours[e] < b.end) e++;
          const cls = ["block", b.pop >= 70 ? "q4" : b.pop >= 50 ? "q3" : b.pop >= 30 ? "q2" : b.pop >= 10 ? "q1" : "zero"];
          if (k > 0 && hours[k].endsWith("T00:00")) cls.push("day-start");
          tr.append(h("td", { colSpan: e - k, class: cls.join(" "), text: `降水確率 ${b.pop}%` }));
          k = e;
        }
        return tr;
      }
      const arr = mode === "rain" ? src.hourly?.precip : mode === "temp" ? src.hourly?.temp : src.hourly?.wind;
      hours.forEach((key, idx) => {
        const v = arr?.[idx];
        const cls = [];
        if (idx > 0 && key.endsWith("T00:00")) cls.push("day-start");
        let text = "—";
        if (v != null) {
          if (mode === "rain") { cls.push(rainClass(v)); text = v < 0.1 ? "·" : fmt(v, v < 10 ? 1 : 0); }
          else if (mode === "temp") text = fmt(v, 0);
          else { text = fmt(v, 0); if (v >= 7) cls.push("windy"); }
        }
        tr.append(h("td", { class: cls.join(" ") || null, text }));
      });
      return tr;
    });

    const table = h("table", { class: "grid hours" }, h("thead", null, dateRow, hourRow), h("tbody", null, rows));
    $("hour-wrap").replaceChildren(table);

    const note = $("hour-note");
    if (mode === "rain") {
      note.replaceChildren(
        nb("数字は1時間の降水量（mm）。"), nb("「·」は降らない予想。"), nb("気象庁の発表は6時間ごとの降水確率です。"),
        h("span", { class: "scale" },
          ...[["q1", "1mm未満"], ["q2", "1〜5mm"], ["q3", "5〜10mm"], ["q4", "10〜20mm"], ["q5", "20mm以上"]].map(([c, t]) => h("span", null, h("i", { class: c }), t))));
    } else if (mode === "temp") {
      note.replaceChildren(nb("数字は気温（℃）。"), nb("上の図は、全部の予報の幅と真ん中の値です。"));
    } else {
      note.replaceChildren(nb("数字は地上10mの風速（m/秒）。"), nb("7m/秒以上に色を付けています。"));
    }
    $("fan").hidden = mode !== "temp";
    if (mode === "temp") renderFan();
  }

  // 気温の幅（帯）と真ん中の線
  function renderFan() {
    const fan = $("fan");
    if (fan.hidden || !state.data) return;
    const p = point();
    const hours = (p.hours || []).filter(isHourKey);
    const srcs = sourcesOf(p).filter(usable).filter((x) => x.hourly?.temp);
    const cols = hours.map((_, i) => srcs.map((x) => x.hourly.temp[i]).filter((v) => typeof v === "number"));
    const lo = cols.map((c) => (c.length ? Math.min(...c) : null));
    const hi = cols.map((c) => (c.length ? Math.max(...c) : null));
    const mid = cols.map((c) => median(c));
    const all = cols.flat();
    if (!all.length) { fan.replaceChildren(h("p", { class: "empty", text: "気温の予報がありません" })); return; }
    const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const W = Math.max(300, Math.round(fan.clientWidth - 14)), H = Math.round(150 + fs * 4), L = Math.round(fs * 1.9), R = 8, T = 10, B = Math.round(fs * 1.6);
    const yMin = Math.floor(Math.min(...all) / 2) * 2 - 1;
    const yMax = Math.ceil(Math.max(...all) / 2) * 2 + 1;
    const x = (i) => L + (i * (W - L - R)) / Math.max(1, hours.length - 1);
    const y = (v) => T + ((yMax - v) * (H - T - B)) / (yMax - yMin);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "48時間の気温の予想の幅" });
    const step = yMax - yMin > 16 ? 4 : 2;
    for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) {
      svg.append(s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "axis" }));
      const t = s("text", { x: L - 4, y: y(v) + fs * 0.3, "text-anchor": "end", "font-size": fs * 0.75 }); t.textContent = `${v}`; svg.append(t);
    }
    hours.forEach((k, i) => {
      const hr = Number(k.slice(11, 13));
      if (hr === 0 && i > 0) svg.append(s("line", { x1: x(i), x2: x(i), y1: T, y2: H - B, class: "axis-strong" }));
      if (hr % (W < 500 ? 6 : 3) === 0) { const t = s("text", { x: x(i), y: H - 6, "text-anchor": "middle", "font-size": fs * 0.75 }); t.textContent = hr === 0 ? `${Number(k.slice(8, 10))}日` : `${hr}時`; svg.append(t); }
    });
    // 帯
    let d = "", d2 = "";
    hours.forEach((_, i) => { if (hi[i] != null) d += `${d ? "L" : "M"}${x(i).toFixed(1)} ${y(hi[i]).toFixed(1)} `; });
    for (let i = hours.length - 1; i >= 0; i--) if (lo[i] != null) d += `L${x(i).toFixed(1)} ${y(lo[i]).toFixed(1)} `;
    svg.append(s("path", { d: d + "Z", class: "band" }));
    hours.forEach((_, i) => { if (mid[i] != null) d2 += `${d2 ? "L" : "M"}${x(i).toFixed(1)} ${y(mid[i]).toFixed(1)} `; });
    svg.append(s("path", { d: d2, class: "mid" }));
    const cross = s("line", { x1: 0, x2: 0, y1: T, y2: H - B, class: "cross", visibility: "hidden" });
    svg.append(cross);
    const hit = s("rect", { x: L, y: 0, width: W - L - R, height: H, fill: "transparent" });
    svg.append(hit);

    const tip = h("p", { class: "fan-tip", "aria-live": "polite" });
    const show = (i) => {
      state.fanIdx = i;
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      const k = hours[i];
      const di = (p.days || []).indexOf(k.slice(0, 10));
      const Ld = dayLabel(k.slice(0, 10), di);
      const per = srcs.map((x) => [SHORT[x.id] || x.name, x.hourly.temp[i]]).filter(([, v]) => typeof v === "number");
      tip.replaceChildren(
        h("b", { text: `${Ld.rel || Ld.md} ${Number(k.slice(11, 13))}時` }), " ",
        nb(`真ん中 ${fmt(mid[i], 1)}℃`), " ", nb(`（${fmt(lo[i], 1)}〜${fmt(hi[i], 1)}℃）`), h("br"),
        ...per.flatMap(([n, v]) => [nb(`${n} ${fmt(v, 1)}`), "　"]));
    };
    const pick = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(hours.length - 1, Math.round(((px - L) * (hours.length - 1)) / (W - L - R))));
      show(i);
    };
    hit.addEventListener("pointermove", pick);
    hit.addEventListener("pointerdown", pick);
    fan.replaceChildren(
      h("div", { class: "fan-key" }, h("span", null, h("i", { class: "b" }), "全部の予報の幅"), h("span", null, h("i", { class: "m" }), "真ん中の値")),
      svg, tip);
    show(state.fanIdx ?? Math.min(hours.length - 1, 12));
  }

  function renderSources() {
    const p = point();
    const list = sourcesOf(p).map((src) => {
      const [nm] = ROWNAME[src.id] || [src.name];
      let st;
      if (src.status === "ok") st = h("span", { class: "st ok", text: "取得できています" });
      else if (src.status === "stale") {
        const f = new Date(src.fetchedAt);
        st = h("span", { class: "st stale", text: Number.isNaN(f.getTime()) ? "今回は取得できず、前回の値" : `今回は取得できず、${f.getMonth() + 1}/${f.getDate()} ${f.getHours()}時の値` });
      } else st = h("span", { class: "st error", text: "今回は取得できませんでした" });
      return h("li", null,
        h("span", { class: "nm", text: plain(nm) }), h("span", { class: "og", text: src.org || "" }),
        src.note ? h("p", { text: src.note }) : null, st);
    });
    $("sources").replaceChildren(...list);
  }

  function renderLinks() {
    const p = point();
    const ok = (u) => { try { const x = new URL(u); return x.protocol === "https:"; } catch { return false; } };
    $("links").replaceChildren(...(p.links || []).filter((l) => l && ok(l.url)).map((l) =>
      h("li", null, h("a", { href: l.url, target: "_blank", rel: "noopener noreferrer", text: `${l.name} で見る` }))));
  }

  // ---------------- はじまり ----------------
  function setupModes() {
    document.querySelectorAll(".seg button").forEach((b) => {
      b.addEventListener("click", () => { state.mode = b.dataset.mode; if (state.data) renderHours(); });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("ver").textContent = APP_VERSION;
    setupTheme();
    setupSize();
    setupModes();
    $("refresh-btn").addEventListener("click", () => { checkVersion(); loadData(true); });
    loadData(false);
    checkVersion();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { checkVersion(); if (Date.now() - state.loadedAt > 5 * 60e3) loadData(false); }
    });
    setInterval(() => { checkVersion(); loadData(false); }, 10 * 60e3);
    let rt = null;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (state.data && state.mode === "temp") renderFan(); }, 200); });
  });
})();
