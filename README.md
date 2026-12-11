# VidZe — web

The VidZe design system (soft white ground, coral-red accents, 24–28px tactile cards) built as a
real web app, wired to **live YouTube data** through a JavaScript port of the UpZe InnerTube layer
that ships in the Android app.

No mock data, no fixtures, no API key of your own. Every title, thumbnail, view count, channel,
playlist, Short and video stream on screen comes from YouTube at the moment you look at it.

```
npm start          →  http://127.0.0.1:5173
```

Node 18 or newer. There are **no dependencies** — `npm install` is not needed and nothing is fetched
from a package registry. The only network calls are to YouTube itself (and Google Fonts for the two
typefaces, with a system-font fallback if that is blocked).

---

## What you get

Every screen from the VidZe design, plus the screens the design left out:

| Screen | Route | Notes |
|---|---|---|
| Home | `#/` | Your real feed when YouTube serves one; otherwise shelves of real, view-sorted searches. Continue watching and new-from-subscriptions are layered on top. |
| Explore | `#/explore` | Category shelves (Live now, Music, Gaming, Movies, News, Sports, Learning, Podcasts, Science…). |
| Search | `#/search?q=` | Live suggestions, filters (videos, channels, playlists, live, most-viewed, newest), Shorts rail, infinite continuation. |
| Watch | `#/watch/:id` | Adaptive player, quality ladder, captions, comments, up-next, autoplay, like/save/playlist/share/download. |
| Shorts | `#/shorts/:id?` | Vertical snap feed, real Shorts, autoplay on scroll. |
| Channel | `#/channel/:id?tab=` | Home / Videos / Shorts / Playlists / About, subscribe. |
| Subscriptions | `#/subs` | Channel rail + latest uploads from the channels you follow. |
| Library | `#/library` | History, playlists, saved, liked, settings. |
| History | `#/history` | With progress bars and per-item removal. |
| Playlist | `#/playlist/:id`, `#/pl/:id` | Real YouTube playlists and playlists you made. |
| Saved & downloads | `#/downloads` | Saved videos; download hands you the MP4. |
| Liked | `#/liked` | |
| Settings | `#/settings` | Theme, quality, autoplay, ambient, data saver, clear history, connection check. |
| Notifications | `#/notifications` | |
| You | `#/you` | |

Responsive: a floating pill tab bar and full-bleed layout under 900px; a left rail, wider grid and
two-column watch page above it. Light and dark palettes both come straight from the design system.

## How it works

```
browser ──▶ /api/*  ──▶ server/innertube.js ──▶ www.youtube.com/youtubei/v1/{browse,search,next}
                                                 (WEB client + visitor id)
        ◀── /api/media?u=… ◀── googlevideo.com  (byte ranges, dressed as the minting client)
```

* **`server/innertube.js`** — the transport, ported from UpZe's `yt/Innertube.kt`: WEB client context,
  a visitor id from `sw.js_data` (single-flight, cached), and the matching `x-goog-visitor-id`,
  `x-youtube-client-name` and `x-youtube-client-version` headers.
* **`server/player.js`** — the `player` endpoint, ported from UpZe's `PlayerClient` + `StreamResolver`
  walk. It tries ANDROID_VR → VISIONOS → IOS → ANDROID_MUSIC → TVHTML5 → ANDROID_VR_LEGACY →
  IOS_RECENT and stops at the first client that returns **unciphered** formats. Ciphered-only clients
  (ANDROID, WEB_REMIX) stay out of the anonymous walk, exactly as in the app.
* **`server/parse.js`** — YouTube returns a tree of `*Renderer` objects with no schema. This turns
  `videoRenderer`, `lockupViewModel`, `shortsLockupViewModel`, `channelRenderer`, `playlistRenderer`
  and friends into one small model, drops promoted (ad) lockups, and keeps shelves in order.
* **`server/index.js`** — the API and the static host, on `node:http`, no framework.
* **`server/net.js`** — honours `HTTPS_PROXY` / `NO_PROXY` (Node's `fetch` does not), so it also works
  behind a corporate proxy.
* **`public/js/player.js`** — the player. YouTube's adaptive formats are fragmented MP4 with an
  `initRange` and an `indexRange`, so two byte ranges are enough to feed two `SourceBuffer`s: that is
  what UpZe's DASH manifest does through Media3, done here by hand. One codec family for the whole
  ladder, so a quality change never rebuilds the decoder. Falls back to the progressive MP4 if
  MediaSource is unavailable or refuses the mime.

### Why a proxy for the video bytes

`googlevideo.com` sends no CORS headers, and it checks that the request for the bytes carries the same
client that minted the URL (the `c=`/`cver=` in the query). So `/api/media` re-derives the client from
the URL itself (`player.forStreamUrl`, ported from UpZe), sets the matching User-Agent/Origin/Referer,
and passes the `Range` header through untouched. Only `*.googlevideo.com` is allowed — anything else is
a 400, so this can never act as an open proxy.

## Settings and data

State lives in `data/db.json` (created on first write): history, subscriptions, playlists, saved,
likes, notifications, settings. Delete the file to reset. Set `VIDZE_DATA_DIR` to move it.

| Env var | Default | What it does |
|---|---|---|
| `PORT` | `5173` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address — set `0.0.0.0` to reach it from your phone on the same Wi-Fi |
| `VIDZE_DATA_DIR` | `./data` | Where `db.json` lives |
| `VIDZE_MEDIA_HOSTS` | *(empty)* | Extra hostnames the media proxy may fetch (a mirror). Empty keeps it googlevideo-only |
| `HTTPS_PROXY` | *(unset)* | Egress proxy, honoured with `NO_PROXY` |

## Honest limits

These are YouTube's, not the app's, and each one degrades visibly instead of silently:

* **Anonymous home feed.** YouTube serves a personalised home only to a visitor with history; from a
  fresh visitor or a datacentre IP it returns an empty "try searching" page. VidZe detects that and
  builds Home from real view-sorted searches instead, so the page is never blank. Run it from a home
  connection and the real feed appears.
* **Comments** are behind a session for anonymous clients on many networks. The watch page says so
  and carries on.
* **Age-restricted and members-only videos** cannot be played without a signed-in session.
* **Downloads** give you the progressive 360p MP4 — the adaptive ladder is DASH-only, and muxing it
  into a single file in the browser is not something this app does.
* **Stream URLs expire** (about six hours). Reload the watch page to re-mint them.

## Files

```
server/   index.js  innertube.js  player.js  parse.js  store.js  net.js
public/   index.html  css/app.css  js/{app,api,ui,player,screens}.js
test-api.sh   exercises every endpoint against live YouTube
test-media.sh proves byte-range passthrough and the SSRF guard with a local origin
```

## Credit

`server/innertube.js` and `server/player.js` are JavaScript ports of UpZe's InnerTube layer
(`sources/src/main/java/com/ravi/musicspot/yt/`), which is itself derived from OpenTune 1.0.4
(GPL-3.0-or-later). This project keeps that licence. The UI follows `vidze_design_system.md`.

## GitHub Pages edition

GitHub Pages cannot run `server/`, so the hosted copy adapts `public/js/api.js`
to talk browser-direct to a public Invidious instance (same return shapes as
the server) and keeps history/subscriptions/playlists/settings in
localStorage. Adaptive video is video-only, so the player syncs a companion
audio element to the muted picture. Run `npm start` locally for the original
InnerTube server version, which is kept in this repo unchanged.
