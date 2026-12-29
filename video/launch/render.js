// node render.js            -> full film into out/
// node render.js 1.2 4.5    -> still frames into out/stills/
const { chromium } = require('playwright'), { spawn, execFileSync, execFile } = require('child_process'), fs = require('fs'), path = require('path');
const FPS = 30, DUR = 30, WORKERS = 4, OUT = path.join(__dirname, 'out');
const ff = a => new Promise((ok, no) => execFile('ffmpeg', ['-y', '-loglevel', 'error', ...a], e => e ? no(e) : ok()));
(async () => {
  const stills = process.argv.slice(2).map(Number);
  fs.mkdirSync(OUT + '/stills', { recursive: true });
  const b = await chromium.launch();
  const open = async () => {
    const pg = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    pg.on('pageerror', e => { console.error(e); process.exit(1); });
    await pg.goto('file://' + __dirname + '/index.html#render');
    await pg.evaluate(() => { const i = new Image(); i.src = 'assets/sandbox.png'; window.keep = i; return i.decode(); });
    await pg.evaluate(() => Promise.all(['500 20px PJ', '800 20px PJ', '500 20px JB', '700 20px JB'].map(f => document.fonts.load(f))));
    return pg;
  };
  if (stills.length) {
    const pg = await open();
    for (const t of stills) { await pg.evaluate(t => render(t), t); await pg.screenshot({ path: `${OUT}/stills/${t.toFixed(2)}.png` }); }
    return b.close();
  }
  const N = FPS * DUR, per = N / WORKERS;
  await Promise.all([...Array(WORKERS)].map(async (_, w) => {
    const pg = await open(); let shot;
    const enc = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', FPS, '-c:v', 'png', '-i', '-', '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', `${OUT}/part${w}.mkv`], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let i = w * per; i < (w + 1) * per; i++) {
      if (await pg.evaluate(t => render(t), i / FPS) || !shot) shot = await pg.screenshot();
      if (!enc.stdin.write(shot)) await new Promise(r => enc.stdin.once('drain', r));
    }
    enc.stdin.end(); await new Promise(r => enc.on('close', r));
  }));
  const pg = await open();
  fs.writeFileSync(OUT + '/events.json', JSON.stringify(await pg.evaluate(() => EVENTS)));
  await b.close();
  execFileSync('python3', [__dirname + '/audio.py', OUT + '/events.json', OUT + '/ui.wav'], { stdio: 'inherit' });
  fs.writeFileSync(OUT + '/parts.txt', [...Array(WORKERS)].map((_, w) => `file part${w}.mkv`).join('\n'));
  await ff(['-f', 'concat', '-i', OUT + '/parts.txt', '-i', OUT + '/ui.wav', '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-profile:v', 'high',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '192k', '-t', DUR, '-movflags', '+faststart', `${OUT}/kyro-launch.mp4`]);
})();
