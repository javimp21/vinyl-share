# Vinyl Share

A local web app that renders a procedural 3D **Audio-Technica AT-LP70XBT** turntable (Black/Silver) in Three.js / React Three Fiber, animates rigged WebXR hand models placing the record by the edge and pressing `START`, matches real vinyl pressing colors and photos, and exports deterministic H.264/AAC MP4 videos (square or 4:5, at 720p, 1080p or 1440p) ready to share on X.

Built because X/Twitter stopped showing playable Spotify previews.

## Features

- **The room is the record**: the page, the controls and the 3D set share one full-viewport canvas and are painted with the colors of the chosen cover (OKLCH, with enforced text contrast). The lights dim while the hands bring the record, and the color floods the room when the needle drops. The video ends as it starts, so it loops cleanly.
- **What you frame is what you get**: the crop marks on the page are the exact 1:1 or 4:5 frame that ends up in the MP4.
- **Cinematic camera**: keyframed shots (placement, needle close-up, overhead) joined with monotone cubic curves, or a fixed camera.
- **Three rooms**: `Color`, `Estudio` and `Escritorio`, with an optional album sleeve behind the deck and an optional dust cover.
- **Procedural 3D turntable & LP**: AT-LP70XBT chassis, aluminum platter, felt slipmat, J-shaped tonearm with AT-VM95C stylus, dust cover, and vinyl grooves with PBR bump, roughness, and radial anisotropy maps.
- **Rigged 3D hand animation**: Oblique edge-only L-grip placing the LP onto the spindle and pressing `START` without intersecting the tonearm (supports natural hands, white gloves, or black gloves).
- **Song, artist, and album search**: Combined **iTunes ES** + **Deezer** search with typo/article-tolerant ranking, artist discography drill-down (albums + singles/EPs), and numbered album tracklists.
- **Real vinyl pressing matching**:
  - **Discogs** lookup across master release variants with real disc/label photo detection (`Foto real` mode projects the actual disc photo under the 3D groove maps, and automatically distinguishes full-disc photos from center-label close-ups with a manual override).
  - Optional **Tavily** web-search fallback when Discogs only lists an uncolored LP without a full-disc photo.
  - Perceptual **cover-palette fallback** when no pressing data is available.
- **4-mode center label**: `Real` (cropped from the real vinyl photo when available, falling back to cover art), `Portada`, `Negro`, or `Blanco`.
- **Local full-audio upload**: Upload your own `MP3`, `WAV`, `M4A`, `FLAC`, `OGG`, or `AAC` file to pick any timestamp (with an interactive waveform scrubber). Reads ID3v2 tags + embedded `APIC` cover art directly in the browser, with filename cleanup + catalog lookup to auto-populate cover art, caption metadata, and Discogs vinyl lookup.
- **Full songs & album mode with YouTube**: choosing a song plays it whole from the official YouTube player, which stays out of the picture, so there is only the turntable. Choose **Poner álbum entero** to ride an album track by track across the grooves with prev/next controls and auto-advance. Phones ask for a first tap: the play button on the turntable lets it through to the player. Tap the screen for the bar: the needle follows it to any part. The **YouTube** filter chip finds what the catalogue does not have. `Crear vídeo` opens the editor and `Cambiar` jumps back to search. YouTube asks for a player that is always in sight and may block a site that hides it. When running locally (with `yt-dlp`) or deployed with the 24/7 Docker worker, full YouTube audio can also be loaded into the editor and exported into the MP4; on Vercel alone it falls back to the 30 s preview or an uploaded file.
- **Shareable links**: copy a compact URL (`?q=...&v=...`) to open the same track, vinyl finish, and room color directly in the browser.
- **TV mode with Spotify** (optional, needs Spotify Premium): the page becomes a Spotify speaker called `Vinyl Share`. Pick it from the Spotify app, or tap `Traer la música`, and the full song plays with nothing on screen but the turntable: the needle rides the whole track, lifts on pause and seeks, and the record is swapped when the album changes. Move the mouse for the sleeve, title and full-screen buttons. Keys: space or Enter to pause, left and right arrows to change song, Esc to leave.
- **Deterministic MP4 export**: Frame-by-frame WebGL capture encoded in the browser with **WebCodecs** (or piped over WebSocket into local **FFmpeg** as a fallback), with the song title rendered inside the scene, mixed with synthesized turntable foley (`START` click, needle drop/lift, vinyl settle) and encoded as `yuv420p` H.264 + AAC (`30 fps`, `1:1`, `4:5`, or `9:16`, optional **Entrada rápida** ~2 s needle-drop intro, at 720p, 1080p or 1440p).

## Prerequisites

- **Node.js 20+**
- **`ffmpeg`** and **`ffprobe`** available on `PATH`

## Quick Start

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173` (Vite frontend on `:5173`, Express/WebSocket backend on `:3001`).

### Production Build (Single Port)

```bash
npm run build
npm start
```

Open `http://localhost:3001`. On Windows, `scripts/launch-vinyl-share.vbs` starts the built server silently in the background (no console window) and opens the browser. Use `scripts/stop-vinyl-share.ps1` to stop it.

### Useful Scripts

- `npm run typecheck` — runs TypeScript checks for both client (`tsconfig.json`) and server (`tsconfig.server.json`).
- `npm run build` — builds the frontend bundle into `dist/`.
- `npm start` — starts the Express backend serving `dist/`, `/api/*`, and `/ws/export`.

## Optional API Keys

You can configure these either inside a local `.env` file (see `.env.example`) or from the bottom of the `Disco` tab when running locally:

- `DISCOGS_TOKEN` — enables Discogs release & variant lookups (https://www.discogs.com/settings/developers).
- `TAVILY_API_KEY` — enables free web-search fallback when Discogs has no color/full-disc photo (https://app.tavily.com/home).

- `YOUTUBE_API_KEY` — searches YouTube from the page and plays the first result (YouTube Data API v3, 100 searches a day for free). Without it, the user pastes the link. YouTube blocks most songs on `127.0.0.1`, so test this on `http://localhost:5173`.
- `VITE_SPOTIFY_CLIENT_ID` — shows the `Modo tele` button. Create an app at https://developer.spotify.com/dashboard and add `http://127.0.0.1:5173/` as a redirect URI (Spotify rejects `localhost`). It is a public ID: the login uses PKCE, so there is no secret to store. Spotify only lets in the owner of the app and up to 5 more users added in its dashboard. On a public site the button stays hidden until someone comes in through `/?tv`. This one can only be set in `.env` (or in the build command of `vercel.json`), and Vite reads it at start and build time.

No key is required to run the app, play previews, upload local audio, customize vinyl colors, or export MP4s.

## 24/7 Deployment (Docker + `yt-dlp`)

The included `Dockerfile` bundles Node 22, `ffmpeg`, `yt-dlp`, `yt-dlp-ejs`, and the `bgutil` HTTP PO token provider so full YouTube audio extraction works 24/7 without keeping your PC turned on.

### Option 1: Hybrid (Vercel frontend + Docker audio worker)

Keeps your existing Vercel domain (and the iOS app URL) intact while streaming `.m4a` files directly from the worker with signed HMAC URLs (bypassing Vercel's 4.5 MB serverless limit):

1. Deploy this repo to Railway, Fly.io, Render, or a VPS using `Dockerfile`.
2. Set these env vars on the worker:
   - `YOUTUBE_AUDIO_SECRET=<long-random-secret>`
   - `CORS_ORIGIN=https://vinyl-share-theta.vercel.app`
   - `WORKER_ONLY=1`
   - Optional if YouTube blocks the datacenter IP: `YOUTUBE_COOKIES_B64` (base64 of a Netscape `cookies.txt`), `YOUTUBE_PROXY_URL`, or `YTDLP_EXTRACTOR_ARGS`.
3. Set these env vars on Vercel and redeploy:
   - `YOUTUBE_AUDIO_WORKER_URL=https://<your-worker-domain>`
   - `YOUTUBE_AUDIO_SECRET=<same-secret>`

### Option 2: All-in-one Docker

Deploy the `Dockerfile` directly without Vercel (omit `WORKER_ONLY` so the server also serves `dist/`). Set `DISCOGS_TOKEN`, `TAVILY_API_KEY`, and `YOUTUBE_API_KEY` as needed; token editing endpoints are automatically disabled in production.

## iPhone App (beta)

`ios/` is a small app with no dependencies that puts TV mode on a TV from an iPhone. Turn on Screen Mirroring and the TV shows only the turntable, full screen, while the phone keeps the buttons. It loads the published site in a single web view that moves between both screens, so the site has to be deployed first. Going back to the Home Screen or to another app may bring the plain mirror back.

It needs iOS 17 or later, and Xcode 27 to build. Without a Mac, the `iPhone app` workflow in GitHub Actions builds it on every change. To send it to TestFlight:

1. In App Store Connect, create an app with the bundle ID `io.github.javimp21.vinylshare` and a team API key with the Admin role.
2. In the repository settings, create an environment called `testflight` with the secrets `ASC_KEY` (contents of the `.p8` file), `ASC_KEY_ID`, `ASC_ISSUER_ID` and `APPLE_TEAM_ID`.
3. Run the workflow by hand on `main` with *Upload to TestFlight* checked.

## Attribution

The rigged anatomical hand models in `public/models/` (`hand-left.glb`, `hand-right.glb`) are the MIT-licensed WebXR Input Profiles generic hand assets.
