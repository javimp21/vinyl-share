# Vinyl Share

A local web app that renders a procedural 3D **Audio-Technica AT-LP70XBT** turntable (Black/Silver) in Three.js / React Three Fiber, animates rigged WebXR hand models placing the record by the edge and pressing `START`, matches real vinyl pressing colors and photos, and exports deterministic H.264/AAC MP4 videos (`1080x1080` or `1080x1350`) ready to share on X.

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
- **Local full-audio upload**: Upload your own `MP3`, `WAV`, `M4A`, `FLAC`, `OGG`, or `AAC` file to pick any timestamp. Uses `ffprobe` tag reading + filename cleanup + catalog lookup to auto-populate cover art, caption metadata, and Discogs vinyl lookup (with embedded cover extraction fallback).
- **YouTube audio**: search videos or paste a link. On the web nothing has to be installed: the video plays in the official embedded player while the browser records, trims and converts the sound of the tab (desktop Chrome or Edge). When the local server has `yt-dlp`, it downloads the audio instead, also from the command line with `npm run yt-audio -- --help`.
- **Moment picker and long clips**: audition any moment of a full track and use from 6 seconds up to 10 minutes of it. The tonearm tracks inward across the record as it plays.
- **Deterministic MP4 export**: Frame-by-frame WebGL capture encoded in the browser with **WebCodecs** (or piped over WebSocket into local **FFmpeg** as a fallback), with the song title rendered inside the scene, mixed with synthesized turntable foley (`START` click, needle drop/lift, vinyl settle) and encoded as `yuv420p` H.264 + AAC (`30 fps`, `1:1` or `4:5`).

## Prerequisites

- **Node.js 20+**
- **`ffmpeg`** and **`ffprobe`** available on `PATH`
- **`yt-dlp`** on `PATH` (optional: faster YouTube audio than recording it)

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173` (Vite frontend on `:5173`, Express/WebSocket backend on `:3001`).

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

Neither key is required to run the app, play previews, upload local audio, customize vinyl colors, or export MP4s.

## Attribution

The rigged anatomical hand models in `public/models/` (`hand-left.glb`, `hand-right.glb`) are the MIT-licensed WebXR Input Profiles generic hand assets.
