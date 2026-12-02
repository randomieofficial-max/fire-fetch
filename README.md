# Fire Fetch

Universal video downloader: paste a link from YouTube, TikTok, Instagram, X, Facebook and 1,000+ other sites, then pick any quality, sound only, or video without sound.

Live site: https://fire-fetch.vercel.app

## What's in this folder

- index.html: the page (design, styles, layout)
- app.js: everything that happens in the browser (animations, fetching links, the quality picker, fast part-by-part downloading, joining HD picture and sound)
- api/_engine.py: the server engine that reads a link and lists every downloadable file (yt-dlp, several YouTube methods, caching)
- api/info.py, api/info2.py: two copies of the engine that Vercel runs on separate servers. If YouTube blocks one server's internet address, the page asks the other
- api/dl.js: server step that passes a chosen file to the visitor with its real title as the file name
- requirements.txt: tells Vercel to install yt-dlp and deno (deno helps YouTube get past its "are you a bot" wall)
- package.json: tells Vercel the JavaScript settings
- vercel.json: server region and time limits

## Why it's fast

- Links are cleaned (tracking bits like `?si=` removed) so everyone asking for the same video shares one saved answer. Popular videos open almost instantly.
- If many people paste the same video at the same moment, the server looks it up only once.
- The server pulls each file from the site in 8 MB pieces, 3 at a time. YouTube slows single long connections down on purpose; pieces avoid that (tested: 80 MB in about 3 seconds instead of about 2 minutes).
- The browser no longer asks 16 public "mirror" sites at the same time (they were often the slow ones that answered first).
- Defaults to the best quality up to 1080p instead of huge 4K files.

## Why downloads don't fail

- If the connection drops, the page continues from the exact byte where it stopped (as many times as needed, as long as it keeps making progress). Every piece on the server retries up to 5 times.
- If a site says a link has expired, the server fetches a brand-new link for the same quality and carries on from the same byte.
- Old links (after 6 hours) are refreshed automatically instead of failing.
- Big files on phones go to the browser's own downloader, which can pause and resume. Big files on computers are written straight to disk.
- If the joiner (for HD picture + sound) can't load, it tries a second server, and if that fails too you still get the picture and sound as two files.

## YouTube blocks (important)

YouTube shows a "confirm you're not a bot" wall to many videos when they are requested from big server companies (Vercel, Amazon, Google Cloud). Fire Fetch tries 4 YouTube methods on 2 servers, but for many popular videos all of them are blocked. Every serious downloader site solves this the same way:

- `YT_PROXY` (best): buy a "residential proxy" and add its address in Vercel as an environment variable named `YT_PROXY` (for example `http://user:pass@host:port`). It is only used when YouTube blocks the normal way, so it uses very little proxy data.
- `YT_COOKIES` (free, but risky): the cookies.txt text of a spare YouTube account. YouTube can ban that account, so never use your main one.

Both are optional and only used when everything else is blocked.

## How to put it online yourself (Vercel)

1. Make a free account at https://vercel.com
2. Install Node.js from https://nodejs.org (the LTS version)
3. Open a terminal in this folder and run:

   npm i -g vercel
   vercel login
   vercel --prod

4. Answer the questions: pick your account, say "no" to linking an existing project if this is new, and accept the defaults.
5. Vercel prints your live address when it finishes.

Required: in the Vercel dashboard, open the project, go to Settings > Environment Variables and add DL_SECRET with any long random text (at least 32 characters). Downloads won't work without it. It's already set on the live fire-fetch project.

## Other hosts (Netlify, Hostinger)

You can upload just index.html and app.js to any host. When the page is not on vercel.app it automatically uses the engine at https://fire-fetch.vercel.app, so everything keeps working.
