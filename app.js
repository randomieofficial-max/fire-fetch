const $ = s => document.querySelector(s);
const form = $("#f"), input = $("#u"), msg = $("#msg"), out = $("#results"), go = $("#go");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
$("#yr").textContent = new Date().getFullYear();

// The engine lives on Vercel. If this page is opened from another host (Netlify, Hostinger…)
// it still talks to the Vercel engine.
const API = /(^|\.)vercel\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? "" : "https://fire-fetch.vercel.app";
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Five copies of the engine on separate servers. If YouTube blocks one, the next one is asked.
const ENGINES = ["/api/info", "/api/info2", "/api/info3", "/api/info4", "/api/info5"];

let ci = 0;
document.querySelectorAll("[data-split]").forEach(r => {
  r.innerHTML = [...r.textContent].map(c => `<span class="ch" style="--i:${ci++}">${c}</span>`).join("");
});

const NAMES = ["YouTube","TikTok","Instagram","X","Facebook","Pinterest","SoundCloud","Twitch","Dailymotion","Vimeo"];
document.querySelectorAll(".marq .track").forEach((t, k) => {
  const list = k ? [...NAMES].reverse() : NAMES;
  const html = list.map(n => `<span>${n}</span>`).join("");
  t.innerHTML = html + html;
});

/* dot field background: 30 fps, fewer dots on phones, pauses while a download is working */
(() => {
  const cv = $("#field"), cx = cv.getContext("2d");
  let W, H, dpr, mx = -999, my = -999, t = 0, run = true, last = 0, GAP = 30;
  const size = () => {
    dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    GAP = W < 760 ? 38 : 30;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const draw = () => {
    cx.clearRect(0, 0, W, H);
    for (let y = GAP / 2; y < H; y += GAP) for (let x = GAP / 2; x < W; x += GAP) {
      const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
      const near = d2 < 28900 ? 1 - Math.sqrt(d2) / 170 : 0;
      const wave = reduce ? 0 : (Math.sin(t + x * .012 + y * .008) + 1) * .5;
      const r = .7 + near * 2.4 + wave * .35;
      cx.fillStyle = `rgba(255,255,255,${.08 + near * .55 + wave * .05})`;
      cx.beginPath(); cx.arc(x, y, r, 0, 6.283); cx.fill();
    }
  };
  const loop = now => {
    if (run && now - last > 33 && !document.body.classList.contains("working")) { last = now; t += .024; draw(); }
    requestAnimationFrame(loop);
  };
  addEventListener("resize", () => { size(); draw(); });
  addEventListener("pointermove", e => { mx = e.clientX; my = e.clientY; }, { passive: true });
  document.addEventListener("pointerleave", () => { mx = my = -999; });
  document.addEventListener("visibilitychange", () => { run = !document.hidden; });
  size(); draw(); if (!reduce) requestAnimationFrame(loop);
})();

(() => {
  $(".cur")?.remove();
  if (!matchMedia("(pointer:fine)").matches) return;
  document.addEventListener("pointermove", e => {
    const b = e.target.closest(".go,.dlbtn");
    document.querySelectorAll(".go,.dlbtn").forEach(el => { if (el !== b) el.style.transform = ""; });
    if (!b || reduce) return;
    const r = b.getBoundingClientRect();
    b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * .06}px,${(e.clientY - r.top - r.height / 2) * .16}px)`;
  });
  const fb = $("#fieldbox");
  fb.addEventListener("pointermove", e => { const r = fb.getBoundingClientRect(); fb.style.setProperty("--mx", e.clientX - r.left + "px"); fb.style.setProperty("--my", e.clientY - r.top + "px"); });
})();

const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .2 });
document.querySelectorAll(".reveal").forEach((el, i) => { el.style.transitionDelay = i * 90 + "ms"; io.observe(el); });

const detect = u => {
  try {
    const h = new URL(u).hostname;
    const map = {youtube:/youtu/,tiktok:/tiktok/,instagram:/instagram/,x:/(^|\.)x\.com|twitter/,facebook:/facebook|fb\.(watch|com)/,
      pinterest:/pinterest|pin\.it/,soundcloud:/soundcloud/,twitch:/twitch/,dailymotion:/dailymotion|dai\.ly/};
    for (const k in map) if (map[k].test(h)) return k;
    return "web";
  } catch { return null; }
};
const light = () => { const p = detect(input.value.trim()); document.querySelectorAll(".sites span").forEach(s => s.classList.toggle("on", s.dataset.p === p)); };
input.addEventListener("input", light);
const fmtSize = b => !b ? "" : b > 1e9 ? (b/1e9).toFixed(2)+" GB" : b > 1e6 ? (b/1e6).toFixed(1)+" MB" : Math.max(1, Math.round(b/1e3))+" KB";
const fmtDur = s => { s = Math.round(s||0); if (!s) return ""; const h=Math.floor(s/3600), m=Math.floor(s%3600/60), x=String(s%60).padStart(2,"0"); return h ? `${h}:${String(m).padStart(2,"0")}:${x}` : `${m}:${x}`; };
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const say = (t, err) => { msg.className = "msg" + (err ? " err" : ""); msg.textContent = t; };
const cleanTitle = t => (String(t || "video").replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "video");

// Same video -> same link text, so everyone shares one cached answer (mirrors normalize() in api/info.py).
const TRACK = /^(utm_.*|si|feature|igsh|igshid|ref_src|ref_url|fbclid|gclid|mibextid|share_id|_r|_t|is_from_webapp|sender_device|sender_web_id|embeds_.*)$/i;
const ytId = u => (/(?:v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/|\/v\/)([A-Za-z0-9_-]{11})/.exec(u) || [])[1];
function normalize(raw) {
  raw = raw.trim();
  if (detect(raw) === "youtube" && ytId(raw)) return "https://www.youtube.com/watch?v=" + ytId(raw);
  try {
    const u = new URL(raw);
    let host = u.hostname.toLowerCase();
    if (/^(www\.|mobile\.)?(twitter|x)\.com$/.test(host)) host = "x.com";
    const q = [...new URLSearchParams(u.search)].filter(([k]) => !TRACK.test(k));
    const seen = new Set(), keep = [];
    for (const [k, v] of q) if (!seen.has(k)) { seen.add(k); keep.push([k, v]); }
    keep.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    const qs = keep.length ? "?" + new URLSearchParams(keep).toString() : "";
    return "https://" + host + (u.port ? ":" + u.port : "") + (u.pathname.replace(/\/+$/, "") || "/") + qs;
  } catch { return raw; }
}

$("#paste").addEventListener("click", async () => {
  try { input.value = (await navigator.clipboard.readText()).trim(); light(); fetchIt(); }
  catch { say("Your browser blocked pasting. Press and hold in the box, then choose Paste."); input.focus(); }
});
input.addEventListener("paste", () => setTimeout(() => { light(); if (/^https?:\/\//.test(input.value.trim())) fetchIt(); }, 30));
form.addEventListener("submit", e => { e.preventDefault(); fetchIt(); });

let ctrl = null, seq = 0, PAGE = "";
async function fetchIt() {
  const raw = input.value.trim();
  if (!raw) return;
  if (!/^https?:\/\//.test(raw)) return say("Paste a full link that starts with https://", true);
  const url = normalize(raw);
  if (ctrl) ctrl.abort();           // a new link replaces the old one straight away
  ctrl = new AbortController();
  const my = ++seq, signal = ctrl.signal;
  form.classList.add("busy"); document.body.classList.add("loading"); go.textContent = "Fetching";
  say("Reading the link…");
  out.innerHTML = `<div class="skel"><i class="t"></i><div><i class="l" style="width:80%"></i><i class="l" style="width:45%"></i><i class="l" style="width:60%;height:44px;margin-top:28px"></i><i class="l" style="width:90%;height:62px"></i></div></div>`;
  const slow = setTimeout(() => my === seq && say("Still working on it…"), 4000);
  const t0 = performance.now();
  try {
    let data = null, lastErr = null;
    for (let a = 0; a < ENGINES.length && !data; a++) {
      try {
        const r = await fetch(`${API}${ENGINES[a]}?url=${encodeURIComponent(url)}`, { signal });
        const j = await r.json().catch(() => ({ error: "The server took too long. Trying again…", retry: true }));
        if (r.ok && !j.error) { data = j; break; }
        lastErr = new Error(j.error || "Couldn't read that link.");
        if (!(j.retry || r.status >= 500)) break;   // a real "no" (private, removed…) isn't retried
      } catch (e) {
        if (signal.aborted) return;
        lastErr = e instanceof TypeError ? new Error("Couldn't reach Fire Fetch. Check your internet connection and try again.") : e;
      }
      if (a < ENGINES.length - 1) { say(a ? `Still trying, server ${a + 2} of ${ENGINES.length}…` : "Busy for a second, trying another server…"); await sleep(150); }
    }
    if (my !== seq) return;
    if (!data) throw lastErr;
    PAGE = url;
    const n = data.items.length;
    say(`Ready in ${((performance.now() - t0) / 1000).toFixed(1)}s${n > 1 ? ` · ${n} videos in this post` : ""}.`);
    render(data.items);
  } catch (e) {
    if (my !== seq || signal.aborted) return;
    out.innerHTML = "";
    say(e.message || "Couldn't read that link.", true);
  } finally {
    clearTimeout(slow);
    if (my === seq) { form.classList.remove("busy"); document.body.classList.remove("loading"); go.textContent = "Fetch"; }
  }
}

function bestAudioFor(ext, audios) {
  if (!audios.length) return null;
  const want = ext === "webm" ? "webm" : "m4a";
  return audios.find(a => a.ext === want) || audios[0];
}
function choicesFor(it) {
  const tabs = [];
  const audios = it.audio || [];
  const withSound = (it.av || []).map(f => ({ ...f, kind: "file", sub: [f.ext.toUpperCase(), fmtSize(f.size), f.fps > 30 ? f.fps + "fps" : ""] }));
  const haveH = new Set(withSound.map(f => f.height));
  for (const v of it.video || []) {
    if (haveH.has(v.height) || !audios.length) continue;
    const a = bestAudioFor(v.ext, audios);
    const outExt = (v.ext === "webm" && a.ext === "webm") ? "webm" : (v.ext === "mp4" && a.ext === "m4a") ? "mp4" : "mkv";
    const total = (v.size || 0) + (a.size || 0);
    withSound.push({ ...v, kind: "merge", audio: a, aExt: a.ext, outExt, size: total,
      sub: [outExt.toUpperCase(), fmtSize(total), v.fps > 30 ? v.fps + "fps" : ""] });
    haveH.add(v.height);
  }
  withSound.sort((a, b) => (b.height || 0) - (a.height || 0));
  if (withSound.length) tabs.push({ id: "av", name: "Video", list: withSound });
  if (audios.length) tabs.push({ id: "audio", name: "Sound only", list: audios.map(f => ({ ...f, kind: "file", sub: [f.ext.toUpperCase(), fmtSize(f.size)] })) });
  if ((it.video || []).length) tabs.push({ id: "video", name: "No sound", list: it.video.map(f => ({ ...f, kind: "file", sub: [f.ext.toUpperCase(), fmtSize(f.size), f.fps > 30 ? f.fps + "fps" : ""] })) });
  if ((it.image || []).length) tabs.push({ id: "image", name: "Photo", list: it.image.map(f => ({ ...f, kind: "file", sub: [f.ext.toUpperCase(), fmtSize(f.size)] })) });
  return tabs;
}
// Start on a sensible quality (best up to 1080p) instead of a huge 4K file.
const defaultPick = t => { if (!t || t.id === "audio") return 0; const k = t.list.findIndex(f => (f.height || 0) <= 1080); return k < 0 ? 0 : k; };

const STATE = [];
const DL_ICON = `<svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 3v14M5 11l7 7 7-7M4 21h16"/></svg>`;
const OK_ICON = `<svg class="arrow check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>`;

function render(items) {
  STATE.length = 0;
  out.innerHTML = items.map((it, i) => {
    const tabs = choicesFor(it);
    STATE[i] = { it, tabs, tab: 0, pick: defaultPick(tabs[0]) };
    return `<article class="item" data-i="${i}" style="animation-delay:${i * 100}ms">
      <div class="thumb">${it.thumbnail ? `<img src="${esc(it.thumbnail)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ""}
        ${it.duration ? `<span class="badge r">${fmtDur(it.duration)}</span>` : ""}
        ${it.source === "mirror" ? `<span class="badge l">Backup source</span>` : ""}</div>
      <div class="meta">
        <h2>${esc(it.title)}</h2>
        ${it.author ? `<p class="by">${esc(it.author)}</p>` : ""}
        <div class="tabs" role="tablist"><span class="pill"></span>
          ${tabs.map((t, k) => `<button type="button" class="tab" role="tab" data-tab="${k}" aria-selected="${k === 0}">${t.name}<small>${t.list.length}</small></button>`).join("")}
        </div>
        <div class="chips" role="group" aria-label="Quality"></div>
        <p class="note"></p>
        <button type="button" class="dlbtn"><span class="fill"></span><span class="lbl"></span><span class="pct"></span>${DL_ICON}</button>
        <p class="status" aria-live="polite"></p>
      </div>
    </article>`;
  }).join("");
  out.querySelectorAll(".item").forEach(el => { drawChips(el); movePill(el); });
  out.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

function movePill(el) {
  const s = STATE[el.dataset.i], tabs = el.querySelector(".tabs"), b = tabs.querySelectorAll(".tab")[s.tab];
  if (!b) { tabs.style.display = "none"; return; }
  const pill = tabs.querySelector(".pill");
  pill.style.width = b.offsetWidth + "px";
  pill.style.transform = `translateX(${b.offsetLeft}px)`;
  tabs.querySelectorAll(".tab").forEach((t, k) => t.setAttribute("aria-selected", k === s.tab));
}

function drawChips(el) {
  const s = STATE[el.dataset.i], t = s.tabs[s.tab];
  const box = el.querySelector(".chips");
  if (!t) { box.innerHTML = "<p class='note'>Nothing to download in this post.</p>"; el.querySelector(".dlbtn").hidden = true; return; }
  box.innerHTML = t.list.map((f, k) => `<button type="button" class="chip" style="--i:${k}" data-k="${k}" aria-pressed="${k === s.pick}">
      <b>${esc(f.label)}${f.height >= 2160 ? "<em>4K</em>" : f.height >= 1440 ? "<em>2K</em>" : f.height >= 720 ? "<em>HD</em>" : ""}</b>
      <small>${esc(f.sub.filter(Boolean).join(" · "))}</small></button>`).join("");
  updateButton(el);
}

function updateButton(el) {
  const s = STATE[el.dataset.i], t = s.tabs[s.tab], f = t.list[s.pick];
  const btn = el.querySelector(".dlbtn");
  btn.className = "dlbtn"; btn.querySelector(".fill").style.transform = "";
  btn.querySelector(".pct").textContent = "";
  btn.lastElementChild.outerHTML = DL_ICON;
  const what = t.id === "audio" ? `sound ${f.label}` : t.id === "image" ? "photo" : f.label;
  const ext = f.kind === "merge" ? f.outExt : f.ext;
  btn.querySelector(".lbl").textContent = `Download ${what} · ${ext.toUpperCase()}${f.size ? " · " + fmtSize(f.size) : ""}`;
  el.querySelector(".note").textContent = f.kind === "merge"
    ? "This quality comes as separate picture and sound files. Fire Fetch joins them on your device, so it takes a little longer."
    : t.id === "video" ? "Picture only. This file has no sound." : "";
  el.querySelector(".status").textContent = "";
}
// Load the joiner in the background only when someone is about to use it (saves phone data).
const maybeWarm = e => {
  const el = e.target.closest(".item"); if (!el || !e.target.closest(".dlbtn,.chip")) return;
  const s = STATE[el.dataset.i], f = s?.tabs[s.tab]?.list[s.pick];
  if (f?.kind === "merge") warmJoiner();
};
out.addEventListener("pointerover", maybeWarm);
out.addEventListener("pointerdown", maybeWarm);
out.addEventListener("focusin", maybeWarm);

out.addEventListener("click", e => {
  const el = e.target.closest(".item"); if (!el) return;
  const s = STATE[el.dataset.i];
  const tab = e.target.closest(".tab");
  if (tab) { s.tab = +tab.dataset.tab; s.pick = defaultPick(s.tabs[s.tab]); movePill(el); drawChips(el); return; }
  const chip = e.target.closest(".chip");
  if (chip) {
    const r = chip.getBoundingClientRect(), rip = document.createElement("i");
    rip.className = "rip"; rip.style.left = e.clientX - r.left + "px"; rip.style.top = e.clientY - r.top + "px";
    chip.appendChild(rip); setTimeout(() => rip.remove(), 650);
    s.pick = +chip.dataset.k;
    el.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", c === chip));
    updateButton(el); maybeWarm(e); return;
  }
  const btn = e.target.closest(".dlbtn");
  if (btn && !btn.classList.contains("run")) startDownload(el, btn);
});
addEventListener("resize", () => out.querySelectorAll(".item").forEach(movePill));

/* ------------------------------------------------------------------ fast + unbreakable downloads
   Files are pulled in 8 MB parts, 4 parts at the same time. Each part retries by itself up to
   6 times, so a dropped connection or a hiccup never kills the whole download. */
const SEG = 8 * 1024 * 1024, PAR = 4, SEG_TRIES = 6;
const MEM_LIMIT = (navigator.deviceMemory || 4) >= 4 ? 900e6 : 400e6;
const dlURL = f => API + "/api/dl?t=" + encodeURIComponent(f.token);

async function errText(r) {
  const t = (await r.text().catch(() => "")).trim();
  return new Error(t.slice(0, 160) || "Download failed. Try again.");
}

// If a download link is no longer accepted, get a fresh one for the same quality.
async function renewToken(f) {
  if (!PAGE) return;
  let j = null;
  for (const ep of ENGINES) {
    const r = await fetch(`${API}${ep}?url=${encodeURIComponent(PAGE)}&fresh=${Date.now()}`).catch(() => null);
    j = r && r.ok ? await r.json().catch(() => null) : null;
    if (j && j.items) break;
  }
  if (!j || !j.items) return;
  for (const it of j.items) for (const k of ["av", "video", "audio", "image"]) for (const g of it[k] || []) {
    if ((f.fid && g.fid === f.fid) || (!f.fid && g.height === f.height && g.ext === f.ext && g.abr === f.abr)) { f.token = g.token; return; }
  }
}

async function openPart(f, s, e) {
  let last;
  for (let a = 0; a < SEG_TRIES; a++) {
    try {
      const r = await fetch(dlURL(f), { headers: { Range: `bytes=${s}-${e}` } });
      if (r.status === 206 || r.status === 200) return r;
      last = await errText(r);
      if (r.status === 410) await renewToken(f).catch(() => {});
      else if (r.status === 416) throw last;
    } catch (err) { last = err; }
    await sleep(400 * 2 ** a);
  }
  throw last;
}

async function readInto(r, s, e, sink, onBytes) {
  const rd = r.body.getReader();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (got + value.length > e - s + 1) throw new Error("Too much data");
      await sink.write(s + got, value); got += value.length; onBytes(value.length);
    }
    if (got !== e - s + 1) throw new Error("Connection dropped");
  } catch (err) { onBytes(-got); throw err; }
}

async function runPart(f, s, e, sink, onBytes, firstResp) {
  for (let a = 0; ; a++) {
    try {
      const r = firstResp || await openPart(f, s, e);
      firstResp = null;
      return await readInto(r, s, e, sink, onBytes);
    } catch (err) {
      if (a >= SEG_TRIES - 1) throw err;
      await sleep(400 * 2 ** a);
    }
  }
}

function memSink(total) {
  let buf;
  try { buf = new Uint8Array(total); } catch { throw new Error("This file is too big for this device's memory. Pick a lower quality."); }
  return { write: (pos, data) => { buf.set(data, pos); }, done: async () => buf };
}
function fileSink(writable) {
  let chain = Promise.resolve();
  return {
    write: (pos, data) => (chain = chain.then(() => writable.write({ type: "write", position: pos, data }))),
    done: async () => { await chain; await writable.close(); return null; },
  };
}

// Downloads one file. Returns { data: Uint8Array|Blob|null, type, name }.
async function grab(f, onBytes, makeSink = memSink) {
  const first = await openPart(f, 0, SEG - 1);
  const type = first.headers.get("content-type") || "application/octet-stream";
  const nm = (/filename\*=UTF-8''([^;]+)/.exec(first.headers.get("content-disposition") || "") || [])[1];
  const name = nm ? decodeURIComponent(nm) : "";
  if (first.status === 200) {
    // This site doesn't allow parts: take it in one go.
    const rd = first.body.getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); onBytes(value.length); }
    const blob = new Blob(parts, { type });
    if (makeSink !== memSink) { const sink = await makeSink(blob.size); await sink.write(0, blob); await sink.done(); return { data: null, type, name }; }
    return { data: new Uint8Array(await blob.arrayBuffer()), type, name };
  }
  const total = parseInt((first.headers.get("content-range") || "").split("/")[1], 10);
  if (!(total > 0)) throw new Error("The download didn't start properly. Try again.");
  const sink = await makeSink(total);
  const parts = [];
  for (let s = 0; s < total; s += SEG) parts.push([s, Math.min(s + SEG, total) - 1]);
  let i = 1;
  const worker = async () => { while (i < parts.length) { const [s, e] = parts[i++]; await runPart(f, s, e, sink, onBytes); } };
  await Promise.all([runPart(f, ...parts[0], sink, onBytes, first), ...Array.from({ length: Math.min(PAR - 1, parts.length - 1) }, worker)]);
  return { data: await sink.done(), type, name };
}

function burst(el) {
  if (reduce) return;
  const r = el.getBoundingClientRect();
  for (let i = 0; i < 18; i++) {
    const p = document.createElement("i"); p.className = "spark";
    const a = Math.random() * Math.PI * 2, d = 60 + Math.random() * 90;
    p.style.left = r.right - 32 + "px"; p.style.top = r.top + r.height / 2 + "px";
    p.style.setProperty("--dx", Math.cos(a) * d + "px"); p.style.setProperty("--dy", Math.sin(a) * d + "px");
    document.body.appendChild(p); setTimeout(() => p.remove(), 800);
  }
}
function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function browserDownload(f) {
  const a = document.createElement("a");
  a.href = dlURL(f); a.download = "";
  document.body.appendChild(a); a.click(); a.remove();
}
function meter(btn, statusEl, expected) {
  let got = 0; const t0 = performance.now();
  const fill = btn.querySelector(".fill"), pct = btn.querySelector(".pct");
  return {
    add(n) {
      got = Math.max(0, got + n); const T = expected;
      const speed = got / Math.max((performance.now() - t0) / 1000, .1);
      if (T) { const p = Math.min(got / T, 1); fill.style.transform = `scaleX(${p})`; pct.textContent = Math.round(p * 100) + "%"; }
      statusEl.textContent = `${fmtSize(got)}${T ? " of " + fmtSize(T) : ""} · ${fmtSize(speed)}/s`;
    },
    set(p, text) { fill.style.transform = `scaleX(${p})`; pct.textContent = Math.round(p * 100) + "%"; if (text) statusEl.textContent = text; }
  };
}

async function startDownload(el, btn) {
  const s = STATE[el.dataset.i], f = s.tabs[s.tab].list[s.pick], statusEl = el.querySelector(".status");
  const ext = f.kind === "merge" ? f.outExt : f.ext;
  const fileName = `${cleanTitle(s.it.title)}${f.kind === "merge" ? " " + f.label : ""}.${ext}`;
  let makeSink = memSink;

  if (f.kind === "file" && f.size > MEM_LIMIT) {
    if (window.showSaveFilePicker) {
      // Big file on a computer: write straight to disk, part by part (no memory limit).
      try {
        const h = await showSaveFilePicker({ suggestedName: fileName });
        const w = await h.createWritable();
        makeSink = async () => fileSink(w);
      } catch (e) { if (e.name === "AbortError") return; }
    }
    if (makeSink === memSink) {
      // Big file on a phone: hand it to the browser's own downloader (it can pause and resume).
      browserDownload(f);
      statusEl.textContent = "Big file: it's downloading in your browser's downloads. If it pauses, tap Resume there.";
      return;
    }
  }

  btn.classList.add("run"); document.body.classList.add("working");
  el.querySelectorAll(".chip,.tab").forEach(b => b.disabled = true);
  const m = meter(btn, statusEl, f.size);
  try {
    if (f.kind === "merge") await mergeDownload(f, m, fileName);
    else {
      const res = await grab(f, n => m.add(n), makeSink);
      if (res.data) save(new Blob([res.data], { type: res.type }), res.name || fileName);
    }
    btn.classList.remove("run"); btn.classList.add("done");
    btn.querySelector(".fill").style.transform = ""; btn.querySelector(".pct").textContent = "";
    btn.querySelector(".lbl").textContent = "Saved to your device"; btn.lastElementChild.outerHTML = OK_ICON;
    burst(btn);
    statusEl.textContent = "Pick another quality to download it too.";
  } catch (err) {
    btn.classList.remove("run"); btn.querySelector(".fill").style.transform = ""; btn.querySelector(".pct").textContent = "";
    statusEl.textContent = (err.message || "Download failed. Try again.").slice(0, 200);
  } finally {
    document.body.classList.remove("working");
    el.querySelectorAll(".chip,.tab").forEach(b => b.disabled = false);
  }
}

/* ------------------------------------------------------------------ joining HD picture + sound */
let ffReady = null;
const FF_CDNS = ["https://cdn.jsdelivr.net/npm", "https://unpkg.com"];
const loadScript = src => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error("Couldn't load the joiner. Check your connection.")); }; document.head.appendChild(s); });
async function blobURL(url, type, onBytes) {
  const r = await fetch(url); if (!r.ok) throw new Error("Couldn't load the joiner.");
  const total = +r.headers.get("content-length") || 0, reader = r.body.getReader(), parts = [];
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); onBytes && onBytes(value.length, total); }
  return URL.createObjectURL(new Blob(parts, { type }));
}
let ffProgress = () => {};
function getFF() {
  if (ffReady) return ffReady;
  ffReady = (async () => {
    let lastErr;
    for (const cdn of FF_CDNS) {   // a second CDN is tried if the first is blocked or down
      try {
        const V = `${cdn}/@ffmpeg/ffmpeg@0.12.10/dist/umd`, C = `${cdn}/@ffmpeg/core@0.12.10/dist/esm`;
        if (!window.FFmpegWASM) await loadScript(V + "/ffmpeg.js");
        const ff = new FFmpegWASM.FFmpeg();
        let got = 0;
        const loading = ff.load({
          classWorkerURL: await blobURL(V + "/814.ffmpeg.js", "text/javascript"),
          coreURL: await blobURL(C + "/ffmpeg-core.js", "text/javascript"),
          wasmURL: await blobURL(C + "/ffmpeg-core.wasm", "application/wasm", (n, t) => { got += n; ffProgress(got, t || 32e6); }),
        });
        await Promise.race([loading, sleep(90000).then(() => { throw new Error("The joiner didn't start. Reload the page and try again."); })]);
        return ff;
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  })();
  ffReady.catch(() => { ffReady = null; });
  return ffReady;
}
// Start loading the joiner in the background as soon as a joined quality is chosen.
function warmJoiner() {
  const go = () => getFF().catch(() => {});
  (window.requestIdleCallback || (cb => setTimeout(cb, 300)))(go);
}

async function mergeDownload(f, m, fileName) {
  const maxJoin = Math.min(MEM_LIMIT * 1.6, 1.6e9);
  if (f.size > maxJoin) throw new Error("This quality is too big to join on this device. Pick a lower quality, or use Sound only / No sound.");
  let prep = "";
  ffProgress = (got, total) => { prep = got < total ? `Preparing the joiner ${Math.min(99, Math.round(got / total * 100))}% · ` : ""; };
  const ffP = getFF();
  ffP.catch(() => {});
  let vGot = 0, aGot = 0;
  const tick = () => m.set(Math.min((vGot + aGot) / (f.size || 1), 1) * .9, `${prep}${fmtSize(vGot + aGot)} of ${fmtSize(f.size)}`);
  const [v, a] = await Promise.all([
    grab(f, n => { vGot += n; tick(); }),
    grab(f.audio, n => { aGot += n; tick(); }),
  ]);
  let ff;
  try { m.set(.9, "Getting the joiner ready…"); ff = await ffP; }
  catch {
    // Joiner blocked on this network: still give the visitor their files, as two parts.
    save(new Blob([v.data], { type: v.type }), fileName.replace(/\.\w+$/, "") + " (picture)." + f.ext);
    save(new Blob([a.data], { type: a.type }), fileName.replace(/\.\w+$/, "") + " (sound)." + f.aExt);
    return;
  }
  m.set(.92, "Joining picture and sound…");
  const vn = "v." + f.ext, an = "a." + f.aExt, on = "out." + f.outExt;
  await ff.writeFile(vn, v.data);
  await ff.writeFile(an, a.data);
  v.data = a.data = null;
  const onProg = ({ progress }) => m.set(.92 + Math.min(Math.max(progress, 0), 1) * .08, "Joining picture and sound…");
  ff.on("progress", onProg);
  const run = async (outName, extra) => ff.exec(["-i", vn, "-i", an, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", ...extra, outName]);
  let code = await run(on, f.outExt === "mp4" ? ["-movflags", "+faststart"] : []);
  let outName = on, outExt = f.outExt;
  if (code !== 0) { outName = "out.mkv"; outExt = "mkv"; code = await run(outName, []); }   // MKV accepts any mix
  ff.off("progress", onProg);
  if (code !== 0) throw new Error("Joining failed for this quality. Try another one, or download picture and sound separately.");
  const data = await ff.readFile(outName);
  await Promise.all([vn, an, on, "out.mkv"].map(n => ff.deleteFile(n).catch(() => {})));
  const mime = outExt === "mp4" ? "video/mp4" : outExt === "webm" ? "video/webm" : "video/x-matroska";
  save(new Blob([data.buffer], { type: mime }), fileName.replace(/\.\w+$/, "." + outExt));
}

const q = new URLSearchParams(location.search).get("url");
if (q) { input.value = q; light(); fetchIt(); }

/* thumbnail tilt */
out.addEventListener("pointermove", e => {
  const t = e.target.closest(".thumb"); if (!t || reduce) return;
  const r = t.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
  t.style.transform = `perspective(700px) rotateY(${x * 10}deg) rotateX(${-y * 10}deg)`;
});
out.addEventListener("pointerout", e => { const t = e.target.closest(".thumb"); if (t && !t.contains(e.relatedTarget)) t.style.transform = ""; });

/* typewriter example links */
(() => {
  if (reduce) return;
  const ex = ["https://www.youtube.com/watch?v=…", "https://www.tiktok.com/@creator/video/…", "https://www.instagram.com/reel/…", "https://x.com/user/status/…", "https://www.facebook.com/watch/?v=…"];
  let i = 0, j = 0, del = false;
  const step = () => {
    if (document.activeElement === input || input.value) { input.placeholder = "Paste a video link"; return setTimeout(step, 900); }
    const w = ex[i];
    j += del ? -1 : 1;
    input.placeholder = w.slice(0, j) || " ";
    if (!del && j >= w.length) { del = true; return setTimeout(step, 1500); }
    if (del && j <= 0) { del = false; i = (i + 1) % ex.length; }
    setTimeout(step, del ? 18 : 42);
  };
  setTimeout(step, 1600);
})();
