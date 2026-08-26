# SLAX STUDIO

SLAX STUDIO is a private, browser-local audio workspace with waveform editing, live EQ and ambience controls, pitch shifting, spectrum analysis, edit history, and WAV export.

## Run locally

```bash
npm install
npm run dev
```

Open the local address printed by the development server.

## Verify

```bash
npm run build
npm run lint
npm run typecheck
```

The production build is exported to `out`.

## Cloudflare Pages

Connect the GitHub repository in Cloudflare Pages and use:

- Framework preset: Next.js (Static HTML Export)
- Build command: `npm run build`
- Build output directory: `out`
- Node.js version: `22.13.0`

Each push to the production branch creates a new deployment.

## Included

- Local WAV, MP3, M4A, FLAC, AAC, and OGG import
- Real waveform generation with cursor-centered scroll zoom and horizontal panning
- Draggable selection handles, split markers, crop, undo, and redo
- Master volume, low-shelf EQ, reverb, and pitch controls
- Live frequency spectrum visualization
- Looping, keyboard shortcuts, local sharing, and rendered WAV export
- Responsive silver-on-charcoal desktop studio interface

The stem-separation controls are present as disabled integration points for a future processing module. Audio stays in the browser unless a future integration explicitly changes that behavior.
