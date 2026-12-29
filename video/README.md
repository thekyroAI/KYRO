# Kyro launch video

- `final/kyro-launch-16x9.mp4`: 1920x1080, 30 s, 60 fps
- `final/kyro-launch-1x1.mp4`: 1080x1080 crop of the same film

Everything on screen is simulated demo data, and the video says so. Remove the "Simulated demo" tag (`menubar` in `film.js`) only when the shots are real product captures.

## Edit and re-render

`film.js` holds all text, timing and demo values. Open `index.html` in a browser for a live preview.

Needs Node with Playwright, Python with NumPy, and ffmpeg.

```bash
node render.js
```

Output goes to `out/`. For quick stills, pass times in seconds: `node render.js 4.3 11.5`.

Fonts are Space Grotesk and JetBrains Mono, both under the SIL Open Font License (see `fonts/`).
