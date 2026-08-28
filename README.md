# SLAX STUDIO

[![Live Studio](https://img.shields.io/badge/LIVE-OPEN_STUDIO-e8e8e5?style=flat-square&labelColor=0a0a0c)](https://slax.studio)
![Next.js](https://img.shields.io/badge/NEXT.JS-16-e8e8e5?style=flat-square&labelColor=0a0a0c)
![Cloudflare Workers](https://img.shields.io/badge/CLOUDFLARE-WORKERS-e8e8e5?style=flat-square&labelColor=0a0a0c)

SLAX STUDIO lets you slow tracks down, add reverb, boost bass and volume, shift pitch, edit waveforms, and export WAV files directly in your browser. Audio stays local unless you choose to create an expiring share link.

## Demo

https://github.com/user-attachments/assets/8c114dc6-9172-4df8-98f5-c3e617fdf3b1

## Run locally

```bash
npm install
npm run dev
```

Open the local address printed by the development server.

To run the static application and Worker API together with local R2 storage:

```bash
npm run preview
```

## Verify

```bash
npm run build
npm run lint
npm run typecheck
```

The production build is exported to `out`.

## Cloudflare Workers

Enable R2 once in the Cloudflare dashboard, then create the private audio bucket:

```bash
npx wrangler r2 bucket create slax-studio-audio
```

Deploy from the terminal with:

```bash
npm run deploy
```

For a connected GitHub build, use:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Node.js version: `22.13.0`

The Worker serves the static export from `out`, handles expiring audio shares, enforces a 30 MB share limit, stores shared files in the private R2 bucket, limits each network to three share uploads, 60 metadata reads, and 20 audio requests per minute, and clears expired objects every day.

## Included

- Local WAV, MP3, M4A, FLAC, AAC, and OGG import
- Real waveform generation with cursor-centered scroll zoom and horizontal panning
- Draggable selection handles, split markers, crop, undo, and redo
- Master volume, low-shelf EQ, reverb, and pitch controls
- Live frequency spectrum visualization
- Looping, keyboard shortcuts, and rendered WAV export
- IndexedDB history for up to 50 audio files with per-track settings
- Seven-day share links with streamed audio playback and exact expiration details
- Responsive silver-on-charcoal desktop studio interface

Audio stays in the browser unless Share is pressed. Sharing renders the active edit to WAV and uploads it to the configured private R2 bucket. Stem-separation controls remain disabled integration points for a future processing module.
