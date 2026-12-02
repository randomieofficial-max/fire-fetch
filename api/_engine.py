"""Fire Fetch engine (shared by api/info.py and api/info2.py): reads a video link and lists every file that can be downloaded.

Speed + scale design:
- Links are cleaned first (tracking junk removed), so every visitor asking for the same
  video hits the same cached answer on Vercel's CDN instead of re-asking the site.
- Answers are also kept in this server's memory for 30 minutes, and if many people ask
  for the same video at the same moment only ONE lookup runs; everyone shares the result.
- YouTube: tries the methods that currently work from Vercel, one after another (fast
  fail), remembers which one worked last and starts with it next time. Mirrors are only
  a last resort, so downloads come straight from YouTube's fast servers.
"""
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
from concurrent.futures import ThreadPoolExecutor, as_completed, wait, FIRST_COMPLETED
import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
import urllib.request

import yt_dlp

SECRET = os.environ.get("DL_SECRET", "").encode()
YT_PROXY = os.environ.get("YT_PROXY", "").strip()  # optional: residential proxy, used only if YouTube blocks us
YT_COOKIES = os.environ.get("YT_COOKIES", "").strip()  # optional: cookies.txt text of a spare YouTube account
KEEP_HEADERS = {"user-agent", "referer", "origin", "accept", "accept-language", "cookie"}
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0 Safari/537.36"
TOKEN_LIFE = 6 * 3600
CACHE_LIFE = 30 * 60

# YouTube methods that give downloadable links from Vercel (tested Dec 2026), best first.
# android_vr was removed: its links return 403 when downloading.
# "mweb" needs a JavaScript runtime (deno, downloaded automatically, see below) and is the method
# that still gets through when YouTube shows the "confirm you're not a bot" wall.
YT_CLIENTS = [["default"], ["tv_embedded"], ["android"], ["mweb"]]
JS_CLIENTS = {"mweb"}
_yt_order = list(range(len(YT_CLIENTS)))
_yt_lock = threading.Lock()


PIPED_DEFAULT = ["https://pipedapi.kavin.rocks", "https://api.piped.private.coffee", "https://pipedapi.adminforge.de"]
INVIDIOUS_DEFAULT = ["https://inv.nadeko.net", "https://invidious.nerdvpn.de", "https://yewtu.be"]

# deno (a JavaScript runtime) lets yt-dlp use the "mweb" YouTube method. Vercel doesn't keep
# program files from pip, so the server downloads deno (42 MB, ~1-2 s inside AWS) into /tmp the
# first time a YouTube link is looked up, in the background, and reuses it afterwards.
DENO_URL = "https://github.com/denoland/deno/releases/download/v2.9.8/deno-x86_64-unknown-linux-gnu.zip"
_deno = {"path": None, "thread": None}
_deno_lock = threading.Lock()


def _download_deno():
    import shutil
    import zipfile
    try:
        local = shutil.which("deno")
        if local:
            _deno["path"] = local
            return
        target = "/tmp/deno"
        if not os.path.exists(target):
            zpath = "/tmp/deno.zip"
            with urllib.request.urlopen(urllib.request.Request(DENO_URL, headers={"User-Agent": UA}), timeout=40) as r, \
                    open(zpath, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            with zipfile.ZipFile(zpath) as z, z.open("deno") as src, open(target + ".part", "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)
            os.chmod(target + ".part", 0o755)
            os.replace(target + ".part", target)
            os.remove(zpath)
        _deno["path"] = target
    except Exception as e:  # noqa: BLE001
        print("deno download failed:", str(e)[:200])


def warm_deno():
    with _deno_lock:
        if _deno["thread"] is None or (not _deno["thread"].is_alive() and not _deno["path"]):
            _deno["thread"] = threading.Thread(target=_download_deno, daemon=True)
            _deno["thread"].start()


def deno_path(wait=25):
    warm_deno()
    _deno["thread"].join(wait)
    return _deno["path"]


_cache = {}           # normalized url -> (time, items, platform)
_inflight = {}        # normalized url -> threading.Event
_cache_lock = threading.Lock()

TRACKING = re.compile(r"^(utm_.*|si|feature|igsh|igshid|ref_src|ref_url|fbclid|gclid|mibextid|share_id|"
                      r"_r|_t|is_from_webapp|sender_device|sender_web_id|embeds_.*)$", re.I)


# ---------------------------------------------------------------- helpers

def sign(payload):
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    sig = hmac.new(SECRET, raw.encode(), hashlib.sha256).hexdigest()[:32]
    return raw + "." + sig


def clean_name(text, ext):
    text = re.sub(r"[\\/:*?\"<>|\r\n\t]+", " ", text or "video")
    text = re.sub(r"\s+", " ", text).strip()[:90] or "video"
    return f"{text}.{ext or 'mp4'}"


def get_json(url, timeout=8):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def reachable(url, headers=None):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-0", **(headers or {})})
        with urllib.request.urlopen(req, timeout=6) as r:
            return r.status in (200, 206)
    except Exception:
        return False


def platform_of(url):
    host = (urlparse(url).hostname or "").lower()
    table = [
        ("youtube", ("youtube.com", "youtu.be", "youtube-nocookie.com")),
        ("tiktok", ("tiktok.com",)),
        ("instagram", ("instagram.com",)),
        ("facebook", ("facebook.com", "fb.watch", "fb.com")),
        ("x", ("twitter.com", "x.com")),
        ("reddit", ("reddit.com", "redd.it")),
        ("vimeo", ("vimeo.com",)),
        ("pinterest", ("pinterest.", "pin.it")),
        ("soundcloud", ("soundcloud.com",)),
        ("twitch", ("twitch.tv",)),
        ("dailymotion", ("dailymotion.com", "dai.ly")),
    ]
    for name, hosts in table:
        if any(h in host for h in hosts):
            return name
    return "web"


def youtube_id(url):
    m = re.search(r"(?:v=|youtu\.be/|/shorts/|/live/|/embed/|/v/)([A-Za-z0-9_-]{11})", url)
    return m.group(1) if m else None


def normalize(url):
    """Same video -> same text, so caches work for everyone. Mirrors normalize() in app.js."""
    url = url.strip()
    if platform_of(url) == "youtube":
        vid = youtube_id(url)
        if vid:
            return "https://www.youtube.com/watch?v=" + vid
    try:
        p = urlparse(url)
        q = [(k, v) for k, v in parse_qs(p.query, keep_blank_values=True).items() if not TRACKING.match(k)]
        query = urlencode([(k, v[0]) for k, v in sorted(q)])
        host = (p.hostname or "").lower()
        if host in ("twitter.com", "www.twitter.com", "mobile.twitter.com", "www.x.com", "mobile.x.com"):
            host = "x.com"
        return urlunparse(("https", host + (f":{p.port}" if p.port else ""), p.path.rstrip("/") or "/", "", query, ""))
    except Exception:
        return url


def ext_from_mime(mime, fallback="mp4"):
    mime = (mime or "").lower()
    if "webm" in mime:
        return "webm"
    if "audio/mp4" in mime or "m4a" in mime:
        return "m4a"
    if "mp4" in mime:
        return "mp4"
    if "mpeg" in mime:
        return "mp3"
    return fallback


# ---------------------------------------------------------------- packaging

def package(title, author, duration, thumb, fmts, expires, source, page):
    title = (title or "video").split("\n")[0][:140]
    best = {"av": {}, "video": {}, "audio": {}, "image": {}}
    seen = set()

    def score(f):
        ext, vc = f.get("ext"), (f.get("vcodec") or "").lower()
        s = 0
        if ext == "mp4":
            s = 3 if ("avc" in vc or "h264" in vc or not vc) else 2
        elif ext == "webm":
            s = 1
        return (s, f.get("tbr") or 0)

    for f in fmts:
        url, kind = f.get("url"), f.get("kind")
        if not url or not kind or url in seen:
            continue
        seen.add(url)
        if kind == "audio":
            key = (f.get("ext"), int(round((f.get("abr") or 0) / 8)))
        else:
            key = f.get("height") or f.get("label") or url[-24:]
        prev = best[kind].get(key)
        if prev and kind != "audio" and score(prev) >= score(f):
            continue
        if prev and kind == "audio" and (prev.get("abr") or 0) >= (f.get("abr") or 0):
            continue
        best[kind][key] = f

    def out(kind):
        rows = list(best[kind].values())
        if kind == "audio":
            rows.sort(key=lambda f: f.get("abr") or 0, reverse=True)
        else:
            rows.sort(key=lambda f: (f.get("height") or 0, f.get("tbr") or 0), reverse=True)
        res = []
        for f in rows:
            ext = f.get("ext") or "mp4"
            if kind == "audio":
                label = f"{int(f['abr'])} kbps" if f.get("abr") else "Original"
            else:
                label = f.get("label") or (f"{f['height']}p" if f.get("height") else "Original")
            fid = str(f.get("fid") or "")
            size = int(f.get("size") or 0)
            res.append({
                "label": label,
                "ext": ext,
                "size": size,
                "height": f.get("height") or 0,
                "fps": int(f.get("fps") or 0),
                "abr": int(f.get("abr") or 0),
                "fid": fid,
                # p/f/k let the download step fetch a fresh link by itself if this one stops working
                "token": sign({"u": f["url"], "h": f.get("headers") or {}, "n": clean_name(title, ext), "e": expires,
                               "p": page, "f": fid, "k": kind, "hh": f.get("height") or 0, "x": ext, "s": size}),
            })
        return res

    return {
        "title": title,
        "author": author or "",
        "duration": duration or 0,
        "thumbnail": thumb,
        "source": source,
        "av": out("av"),
        "video": out("video"),
        "audio": out("audio"),
        "image": out("image"),
    }


def has_media(item):
    return bool(item["av"] or item["video"] or item["audio"] or item["image"])


# ---------------------------------------------------------------- yt-dlp

def ytdlp_formats(ydl, info):
    formats = info.get("formats") or []
    if not formats and info.get("url"):
        formats = [info]
    rows = []
    for f in formats:
        url = f.get("url")
        proto = (f.get("protocol") or "https").lower()
        if not url or proto not in ("http", "https") or f.get("fragments"):
            continue
        if "c=ANDROID_VR" in url:  # these links refuse downloads
            continue
        vc, ac = f.get("vcodec"), f.get("acodec")
        ext = (f.get("ext") or "mp4").lower()
        if vc == "none" and ac == "none":
            kind = "image" if ext in ("jpg", "jpeg", "png", "webp") else None
        elif vc == "none":
            kind = "audio"
        elif ac == "none":
            kind = "video"
        else:
            kind = "av"
        if not kind:
            continue
        h, w = f.get("height") or 0, f.get("width") or 0
        height = min(h, w) if (h and w) else h
        fid = str(f.get("format_id") or "")
        label = None
        if not height:
            if fid.lower() in ("hd", "sd"):
                label = fid.upper()
            elif f.get("format_note") and len(f["format_note"]) < 18:
                label = f["format_note"]
        headers = {k: v for k, v in (f.get("http_headers") or info.get("http_headers") or {}).items()
                   if k.lower() in KEEP_HEADERS and v}
        try:
            ck = ydl.cookiejar.get_cookie_header(url)
            if ck:
                headers["Cookie"] = ck
        except Exception:
            pass
        rows.append({
            "url": url, "kind": kind, "height": height, "label": label, "fid": fid,
            "abr": f.get("abr") or 0, "tbr": f.get("tbr") or 0, "fps": f.get("fps") or 0,
            "ext": "m4a" if (kind == "audio" and ext == "mp4") else ext,
            "vcodec": vc if vc not in (None, "none") else "",
            "size": f.get("filesize") or f.get("filesize_approx") or 0,
            "headers": headers,
        })
    return rows


def cookie_file():
    if not YT_COOKIES:
        return None
    path = "/tmp/yt_cookies.txt"
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(YT_COOKIES.replace("\\n", "\n").replace("\\t", "\t") + "\n")
    return path


def via_ytdlp(url, clients=None, proxy=None, cookies=None):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "cachedir": False,
        "socket_timeout": 12,
        "retries": 1,
        "extractor_retries": 0,
    }
    if clients:
        opts["extractor_args"] = {"youtube": {"player_client": clients}}
        deno = deno_path() if JS_CLIENTS & set(clients) else None
        opts["js_runtimes"] = {"deno": {"path": deno}} if deno else {}
    if proxy:
        opts["proxy"] = proxy
    if cookies:
        opts["cookiefile"] = cookies
        deno = deno_path()
        if deno:
            opts["js_runtimes"] = {"deno": {"path": deno}}
    expires = int(time.time()) + TOKEN_LIFE
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)
        entries = info.get("entries") if info.get("_type") in ("playlist", "multi_video") else None
        src = [e for e in list(entries)[:12] if e] if entries else [info]
        items = []
        for e in src:
            thumb = e.get("thumbnail") or ((e.get("thumbnails") or [{}])[-1].get("url"))
            items.append(package(
                e.get("title") or e.get("description"),
                e.get("uploader") or e.get("channel") or e.get("creator"),
                e.get("duration"), thumb, ytdlp_formats(ydl, e), expires, "main", url,
            ))
    return [i for i in items if has_media(i)]


def rich(items):
    """A YouTube answer is only 'good' if it has real quality choices, not just one 360p file."""
    return any(len(i["video"]) + len(i["av"]) >= 2 for i in items)


# ---------------------------------------------------------------- YouTube mirrors (last resort)

def via_piped(api, vid, page):
    d = get_json(f"{api.rstrip('/')}/streams/{vid}")
    if d.get("error") or not (d.get("videoStreams") or d.get("audioStreams")):
        raise RuntimeError(d.get("error") or "no streams")
    rows = []
    for s in d.get("videoStreams") or []:
        if not s.get("url"):
            continue
        h, w = s.get("height") or 0, s.get("width") or 0
        height = min(h, w) if (h and w) else (h or int(re.sub(r"\D", "", s.get("quality") or "0") or 0))
        rows.append({"url": s["url"], "kind": "video" if s.get("videoOnly") else "av", "height": height,
                     "tbr": (s.get("bitrate") or 0) / 1000, "fps": s.get("fps") or 0, "fid": s.get("itag") or "",
                     "ext": ext_from_mime(s.get("mimeType")), "vcodec": s.get("codec") or "",
                     "size": s.get("contentLength") or 0})
    for s in d.get("audioStreams") or []:
        if s.get("url"):
            rows.append({"url": s["url"], "kind": "audio", "abr": (s.get("bitrate") or 0) / 1000, "fid": s.get("itag") or "",
                         "ext": ext_from_mime(s.get("mimeType"), "m4a"), "size": s.get("contentLength") or 0})
    test = next((r for r in rows if r["kind"] in ("av", "video")), rows[0])
    if not reachable(test["url"]):
        raise RuntimeError("piped stream unreachable")
    item = package(d.get("title"), d.get("uploader"), d.get("duration"), f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                   rows, int(time.time()) + 4 * 3600, "mirror", page)
    return [item] if has_media(item) else []


def via_invidious(inst, vid, page):
    base = inst.rstrip("/")
    d = get_json(f"{base}/api/v1/videos/{vid}?local=true")
    if d.get("error"):
        raise RuntimeError(d["error"])

    def absu(u):
        return base + u if u and u.startswith("/") else u

    def short_side(size, res):
        m = re.match(r"(\d+)x(\d+)", size or "")
        if m:
            return min(int(m.group(1)), int(m.group(2)))
        return int(re.sub(r"\D", "", res or "0") or 0)

    rows = []
    for s in d.get("formatStreams") or []:
        rows.append({"url": absu(s.get("url")), "kind": "av", "height": short_side(s.get("size"), s.get("resolution")),
                     "ext": s.get("container") or "mp4", "vcodec": s.get("encoding") or "avc1", "fid": s.get("itag") or ""})
    for s in d.get("adaptiveFormats") or []:
        t = s.get("type") or ""
        if t.startswith("audio"):
            rows.append({"url": absu(s.get("url")), "kind": "audio", "abr": int(s.get("bitrate") or 0) / 1000,
                         "ext": "m4a" if "mp4" in t else ext_from_mime(t, "m4a"), "size": int(s.get("clen") or 0),
                         "fid": s.get("itag") or ""})
        elif t.startswith("video"):
            rows.append({"url": absu(s.get("url")), "kind": "video", "height": short_side(s.get("size"), s.get("resolution")),
                         "tbr": int(s.get("bitrate") or 0) / 1000, "fps": s.get("fps") or 0,
                         "ext": s.get("container") or ext_from_mime(t), "vcodec": s.get("encoding") or t,
                         "size": int(s.get("clen") or 0), "fid": s.get("itag") or ""})
    rows = [r for r in rows if r.get("url")]
    if not rows:
        raise RuntimeError("no streams")
    test = next((r for r in rows if r["kind"] == "av"), rows[0])
    if not reachable(test["url"]):
        raise RuntimeError("invidious stream unreachable")
    item = package(d.get("title"), d.get("author"), d.get("lengthSeconds"), f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                   rows, int(time.time()) + 4 * 3600, "mirror", page)
    return [item] if has_media(item) else []


def mirrors(vid, page):
    jobs = [(via_piped, (p, vid, page)) for p in PIPED_DEFAULT] + [(via_invidious, (i, vid, page)) for i in INVIDIOUS_DEFAULT]
    pool = ThreadPoolExecutor(max_workers=len(jobs))
    try:
        futs = [pool.submit(fn, *a) for fn, a in jobs]
        for fut in as_completed(futs, timeout=14):
            try:
                items = fut.result()
                if items:
                    return items
            except Exception:
                pass
    except Exception:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return []


# ---------------------------------------------------------------- YouTube

def youtube(url, last_chance=False):
    """Try working methods fast, best-known first. A second method starts if the first is slow
    (hedging), so a stuck request never makes the visitor wait long."""
    warm_deno()
    with _yt_lock:
        order = list(_yt_order)
    errors, fallback = [], None
    pool = ThreadPoolExecutor(max_workers=len(order))
    try:
        pending = {}
        queue = list(order)

        def launch():
            idx = queue.pop(0)
            pending[pool.submit(via_ytdlp, url, YT_CLIENTS[idx])] = idx

        launch()
        while pending:
            done, _ = wait(list(pending), timeout=3.5, return_when=FIRST_COMPLETED)
            if not done:  # slow: start the next method alongside
                if queue:
                    launch()
                continue
            for fut in done:
                idx = pending.pop(fut)
                try:
                    items = fut.result()
                except Exception as e:  # noqa: BLE001
                    errors.append(str(e))
                    items = []
                if items and rich(items):
                    with _yt_lock:  # remember the winner for next time
                        if idx in _yt_order:
                            _yt_order.remove(idx)
                        _yt_order.insert(0, idx)
                    return items
                if items and not fallback:
                    fallback = items
            if not pending and queue:
                launch()
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    if YT_PROXY and not fallback:
        try:
            items = via_ytdlp(url, ["default"], YT_PROXY)
            if items:
                return items
        except Exception as e:  # noqa: BLE001
            errors.append("proxy: " + str(e))
    if YT_COOKIES and not fallback:
        try:
            items = via_ytdlp(url, ["default"], YT_PROXY or None, cookie_file())
            if items:
                return items
        except Exception as e:  # noqa: BLE001
            errors.append("cookies: " + str(e))
    if fallback:
        return fallback
    vid = youtube_id(url)
    if vid and last_chance:  # public mirrors are slow and often down: only on the final attempt
        items = mirrors(vid, url)
        if items:
            return items
    print("youtube failed:", " | ".join(e[:160] for e in errors)[:1500])
    raise RuntimeError(errors[0] if errors else "all sources failed")


# ---------------------------------------------------------------- X backup

def x_fallback(url):
    m = re.search(r"/status(?:es)?/(\d+)", url)
    if not m:
        return []
    data = get_json(f"https://api.fxtwitter.com/i/status/{m.group(1)}", timeout=10)
    tw = data.get("tweet") or {}
    media = tw.get("media") or {}
    title = (tw.get("text") or "X video").split("\n")[0][:140] or "X video"
    author = (tw.get("author") or {}).get("name") or ""
    expires = int(time.time()) + TOKEN_LIFE
    items = []
    for v in media.get("videos") or []:
        rows = []
        for x in v.get("variants") or []:
            if "mp4" not in (x.get("content_type") or "") or not x.get("url"):
                continue
            q = re.search(r"/(\d+)x(\d+)/", x["url"])
            rows.append({"url": x["url"], "kind": "av", "ext": "mp4", "tbr": (x.get("bitrate") or 0) / 1000,
                         "fid": str(x.get("bitrate") or ""),
                         "height": min(int(q.group(1)), int(q.group(2))) if q else 0})
        if not rows and v.get("url"):
            rows = [{"url": v["url"], "kind": "av", "ext": "mp4"}]
        it = package(title, author, v.get("duration"), v.get("thumbnail_url"), rows, expires, "mirror", url)
        if has_media(it):
            items.append(it)
    for ph in media.get("photos") or []:
        if ph.get("url"):
            items.append(package(title, author, 0, ph["url"],
                                 [{"url": ph["url"], "kind": "image", "ext": "jpg", "label": "Photo", "fid": "photo"}],
                                 expires, "mirror", url))
    return items


def friendly_error(msg, platform):
    m = msg.lower()
    if platform == "youtube":
        if "private" in m:
            return "This YouTube video is private."
        if "age" in m and ("confirm" in m or "restricted" in m):
            return "This YouTube video is age-restricted, so it can't be fetched without an account."
        if "members" in m:
            return "This YouTube video is for channel members only."
        if "not available" in m and "country" in m:
            return "This YouTube video is blocked in our server's country."
        if "unavailable" in m or "removed" in m or "terminated" in m:
            return "This YouTube video is unavailable or was removed."
        if "not a bot" in m:
            return "YouTube is blocking our servers for this video right now. Try again in a few minutes."
        return "YouTube is busy right now. Try again in a few seconds."
    if "authentication is required" in m or "logged-in" in m or "cookies" in m:
        return "This site only lets signed-in accounts fetch videos right now, so Fire Fetch can't get this one."
    if "private" in m or "login" in m or "log in" in m:
        return "This post is private or needs a login, so it can't be fetched."
    if "unsupported url" in m:
        return "That link isn't a supported video page. Paste the link to the post itself."
    if "404" in m or "not found" in m or "unavailable" in m:
        return "That video is unavailable or was removed."
    return "Couldn't read that link. Check it opens in your browser, then try again."


# ---------------------------------------------------------------- lookup with cache + sharing

def lookup(url, platform, last_chance=False):
    if platform == "youtube":
        return youtube(url, last_chance)
    try:
        return via_ytdlp(url)
    except Exception as e:  # noqa: BLE001
        if platform == "x":
            try:
                items = x_fallback(url)
                if items:
                    return items
            except Exception as e2:  # noqa: BLE001
                print("x fallback error:", str(e2)[:300])
        raise e


def cached_lookup(url, platform, fresh=False, last_chance=False):
    now = time.time()
    with _cache_lock:
        for k in [k for k, v in _cache.items() if now - v[0] > CACHE_LIFE]:
            _cache.pop(k, None)
        hit = _cache.get(url)
        if hit and not fresh:
            return hit[1], True
        ev = _inflight.get(url)
        leader = ev is None
        if leader:
            ev = _inflight[url] = threading.Event()
    if not leader:  # someone is already fetching this exact video: wait and share
        ev.wait(50)
        with _cache_lock:
            hit = _cache.get(url)
        if hit:
            return hit[1], True
    try:
        items = lookup(url, platform, last_chance)
        if items:
            with _cache_lock:
                _cache[url] = (time.time(), items, platform)
                if len(_cache) > 400:
                    _cache.pop(next(iter(_cache)), None)
        return items, False
    finally:
        if leader:
            with _cache_lock:
                _inflight.pop(url, None)
            ev.set()


class handler(BaseHTTPRequestHandler):
    def _send(self, code, body, cache=False):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        # CDN keeps good answers 30 min, so popular videos never touch YouTube again
        self.send_header("Cache-Control", "public, max-age=0, s-maxage=1800" if cache else "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def do_GET(self):
        if not SECRET:
            return self._send(500, {"error": "Fire Fetch isn't set up yet (DL_SECRET is missing)."})
        qs = parse_qs(urlparse(self.path).query)
        raw = (qs.get("url") or [""])[0].strip()
        if not re.match(r"^https?://", raw):
            return self._send(400, {"error": "Paste a full link that starts with https://"})
        url = normalize(raw)
        platform = platform_of(url)
        fresh = bool(qs.get("fresh"))
        t0 = time.time()
        try:
            # info and info2 are the same engine on separate servers (separate internet addresses).
            # If YouTube blocks one, the page asks the other, which also tries public mirrors.
            last_chance = urlparse(self.path).path.rstrip("/").endswith("info2")
            items, hit = cached_lookup(url, platform, fresh, last_chance)
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            print("extract error:", url, msg[:500])
            if platform == "x" and "no video could be found" in msg.lower():
                return self._send(422, {"error": "That post has no video or photo to download."})
            retry = platform == "youtube" and not any(w in msg.lower() for w in ("private", "unavailable", "removed", "age", "members"))
            return self._send(503 if retry else 422, {"error": friendly_error(msg, platform), "retry": retry, "detail": msg[:300]})
        if not items:
            return self._send(422, {"error": "Found the post, but it has no downloadable video or audio."})
        return self._send(200, {"platform": platform, "items": items, "ms": int((time.time() - t0) * 1000),
                                "cached": hit}, cache=not fresh)
