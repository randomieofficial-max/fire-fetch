// Fire Fetch download step: passes the chosen file to the visitor with its real title as the name.
//
// Why downloads don't fail any more:
// - The file is fetched from the site in small 4 MB pieces, 4 pieces at a time (much faster
//   than one long connection, which sites like YouTube slow down on purpose).
// - Every piece is retried up to 5 times. If the site says the link has expired (403/404/410),
//   this step gets a brand-new link by itself and carries on from the same byte.
// - It understands "Range" requests, so the page can download big files in parallel parts and
//   the browser can resume a paused download.
import crypto from "node:crypto";

const SECRET = process.env.DL_SECRET || "";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0 Safari/537.36";
const PIECE = 4 * 1024 * 1024;
const WINDOW = 4;
const TRIES = 5;
const fresh = new Map(); // video+format -> newest working link (shared by everyone on this server)
const refreshing = new Map();

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Disposition, Content-Type, Accept-Ranges",
};

function verify(token) {
  if (!SECRET || !token || !token.includes(".")) return null;
  const [raw, sig] = token.split(".");
  const expect = crypto.createHmac("sha256", SECRET).update(raw).digest("hex").slice(0, 32);
  if (!sig || sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const data = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!data.u || !/^https?:\/\//.test(data.u)) return null;
    return data;
  } catch {
    return null;
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const keyOf = d => `${d.p}|${d.f}|${d.k}|${d.hh}|${d.x}`;

function text(status, body, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS, ...extra } });
}

function disposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function findMatch(items, d) {
  const all = [];
  for (const it of items || []) for (const k of ["av", "video", "audio", "image"]) for (const f of it[k] || []) all.push({ ...f, kind: k });
  const same = all.filter(f => f.kind === d.k);
  return (d.f && same.find(f => f.fid === d.f))
    || same.find(f => f.height === d.hh && f.ext === d.x && (!d.s || !f.size || f.size === d.s))
    || same.find(f => f.height === d.hh && f.ext === d.x)
    || (d.k === "audio" ? same.find(f => f.ext === d.x) : null);
}

// Ask our own engine for a fresh link to the same video + same quality.
async function refresh(src, origin) {
  const d = src.d;
  if (!d.p) throw new Error("link expired");
  const key = keyOf(d);
  const known = fresh.get(key);
  if (known && known.u !== src.u && Date.now() - known.t < 20 * 60e3) return Object.assign(src, { u: known.u, h: known.h });
  if (!refreshing.has(key)) {
    refreshing.set(key, (async () => {
      let j = {}, ok = false;
      for (const ep of ["info", "info2", "info3", "info4", "info5"]) {   // same engine on 5 servers
        const r = await fetch(`${origin}/api/${ep}?url=${encodeURIComponent(d.p)}&fresh=${Date.now()}`, { signal: AbortSignal.timeout(55000) }).catch(() => null);
        j = r ? await r.json().catch(() => ({})) : {};
        if (r && r.ok && j.items) { ok = true; break; }
      }
      if (!ok) throw new Error(j.error || "refresh failed");
      const pick = findMatch(j.items, d);
      const nd = pick && verify(pick.token);
      if (!nd) throw new Error("same quality not found");
      const next = { u: nd.u, h: { "User-Agent": UA, ...(nd.h || {}) }, t: Date.now() };
      fresh.set(key, next);
      if (fresh.size > 500) fresh.delete(fresh.keys().next().value);
      return next;
    })().finally(() => setTimeout(() => refreshing.delete(key), 1000)));
  }
  const next = await refreshing.get(key);
  return Object.assign(src, { u: next.u, h: next.h });
}

const EXPIRED = new Set([401, 403, 404, 410]);

// Learn the file size and whether the site allows piece-by-piece downloading.
async function probe(src, origin) {
  let last;
  for (let a = 0; a < TRIES; a++) {
    try {
      const r = await fetch(src.u, { headers: { ...src.h, Range: "bytes=0-0" }, signal: AbortSignal.timeout(20000) });
      const type = r.headers.get("content-type") || "application/octet-stream";
      if (r.status === 206) {
        await r.arrayBuffer();
        const total = parseInt((r.headers.get("content-range") || "").split("/")[1], 10);
        if (total > 0) return { ranges: true, total, type };
        return { ranges: false, total: 0, type };
      }
      if (r.status === 200) {
        r.body?.cancel().catch(() => {});
        return { ranges: false, total: +r.headers.get("content-length") || 0, type };
      }
      last = new Error("upstream " + r.status);
      if (EXPIRED.has(r.status) && a < 3) { await refresh(src, origin); continue; }
    } catch (e) {
      last = e;
    }
    await sleep(250 * 2 ** a);
  }
  throw last;
}

async function fetchPiece(src, start, end, origin) {
  let last;
  for (let a = 0; a < TRIES; a++) {
    try {
      const r = await fetch(src.u, { headers: { ...src.h, Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(30000) });
      if (r.status === 206) {
        const buf = new Uint8Array(await r.arrayBuffer());
        if (buf.length === end - start + 1) return buf;
        last = new Error("short piece");
      } else {
        r.body?.cancel().catch(() => {});
        last = new Error("upstream " + r.status);
        if (EXPIRED.has(r.status) && a < 3) { await refresh(src, origin); continue; }
      }
    } catch (e) {
      last = e;
    }
    await sleep(300 * 2 ** a);
  }
  throw last;
}

// Streams bytes start..end in order, keeping WINDOW pieces downloading in parallel ahead of the visitor.
function rangeStream(src, start, end, origin) {
  let next = start;
  const queue = [];
  const fill = () => {
    while (queue.length < WINDOW && next <= end) {
      const s = next, e = Math.min(next + PIECE - 1, end);
      next = e + 1;
      const p = fetchPiece(src, s, e, origin);
      p.catch(() => {});
      queue.push(p);
    }
  };
  return new ReadableStream({
    start() { fill(); },
    async pull(controller) {
      if (!queue.length) return controller.close();
      try {
        const buf = await queue.shift();
        fill();
        controller.enqueue(buf);
      } catch (e) {
        console.error("piece failed", String(e));
        controller.error(e);
      }
    },
    cancel() { queue.length = 0; next = end + 1; },
  }, { highWaterMark: 0 });
}

function parseRange(h, total) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((h || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start, end;
  if (m[1] === "") { start = Math.max(0, total - +m[2]); end = total - 1; }
  else { start = +m[1]; end = m[2] === "" ? total - 1 : Math.min(+m[2], total - 1); }
  if (start > end || start >= total) return { bad: true };
  return { start, end };
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Range", "Access-Control-Max-Age": "86400" } });
}

export async function GET(request) {
  const url = new URL(request.url);
  const d = verify(url.searchParams.get("t"));
  if (!d) return text(410, "This download link is not valid. Fetch the video again.");
  const origin = url.origin;
  const src = { u: d.u, h: { "User-Agent": UA, ...(d.h || {}) }, d };
  const known = d.p && fresh.get(keyOf(d));
  if (known && Date.now() - known.t < 20 * 60e3) Object.assign(src, { u: known.u, h: known.h });
  const name = d.n || "video.mp4";
  if (d.e && Date.now() / 1000 > d.e && !known) {
    // Old link: quietly fetch a new one for the same video instead of failing.
    try { await refresh(src, origin); } catch { return text(410, "This download link expired. Fetch the video again."); }
  }

  let info;
  try {
    info = await probe(src, origin);
  } catch (e) {
    console.error("probe failed", String(e));
    return text(502, "The video site refused the download. Fetch the video again.");
  }

  const tag = '"' + crypto.createHash("sha1").update(d.p ? keyOf(d) : d.u).digest("hex").slice(0, 20) + '"';
  const headers = {
    ...CORS,
    "Content-Type": info.type,
    "Content-Disposition": disposition(name),
    "Cache-Control": "no-store",
    "X-Fire-Total": String(info.total || 0),
  };

  if (!info.ranges) {
    // Site doesn't allow pieces: plain pass-through, retried until the first byte arrives.
    for (let a = 0; a < TRIES; a++) {
      try {
        const up = await fetch(src.u, { headers: src.h, signal: AbortSignal.timeout(30000) });
        if (up.ok) {
          const len = up.headers.get("content-length");
          return new Response(up.body, { status: 200, headers: { ...headers, ...(len ? { "Content-Length": len } : {}) } });
        }
        up.body?.cancel().catch(() => {});
        if (EXPIRED.has(up.status) && a < 3) await refresh(src, origin).catch(() => {});
      } catch {}
      await sleep(300 * 2 ** a);
    }
    return text(502, "The video site refused the download. Fetch the video again.");
  }

  const total = info.total;
  let start = 0, end = total - 1, status = 200;
  const rh = request.headers.get("range");
  if (rh) {
    const r = parseRange(rh, total);
    if (r?.bad) return text(416, "Range not satisfiable", { "Content-Range": `bytes */${total}` });
    if (r) { start = r.start; end = r.end; status = 206; }
  }
  Object.assign(headers, {
    "Accept-Ranges": "bytes",
    "ETag": tag,
    "Last-Modified": "Thu, 01 Jan 2026 00:00:00 GMT",
    "Content-Length": String(end - start + 1),
  });
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${total}`;
  return new Response(rangeStream(src, start, end, origin), { status, headers });
}
