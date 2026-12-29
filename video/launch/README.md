# Kyro launch video, brand version

`final/kyro-launch.mp4`: 1920x1080, 30 fps, 30 s.

- `film.js` holds all text, timing and motion. Open `index.html` for a live preview.
- `node render.js` renders to `out/`. `node render.js 12.3 20` makes stills.
- `python3 fetch.py <API address>` refreshes `data.js`, the Kyro responses on screen. The current ones come from a local copy of Kyro that read Robinhood Chain mainnet and signed with a temporary key. With a production response, the "example" labels (`EX` in `film.js`) can go.
- `assets/sandbox.png` is a capture of https://kyroai.xyz/sandbox.

The "x402 live" and "Pay per call in USDG" labels are true only once payments are switched on. Post it after that.
