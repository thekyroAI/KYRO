# Kyro desk film

30 seconds, 1920 × 1080, 30 fps: `final/kyro-desk.mp4`. It is built from four design frames: a paper desk, sticky notes, pills, cards and stamps.

- `film.js` holds all the text, timing and motion. Open `index.html` to watch it loop.
- `node render.js` renders `out/kyro-desk.mp4`; `node render.js 6 13.5` saves stills at those seconds. Needs Playwright, ffmpeg and Python with NumPy.
- `audio.py` makes the soft background sound.
- `assets/clip.png` and `assets/binder.png` are cut from the design frames, and the clouds in `film.js` are traced from them. Fonts are under the Open Font License.
- The last beat shows the designed economic model, as the "Economic model" card says. It is not a record of live payments, buybacks or staking.
