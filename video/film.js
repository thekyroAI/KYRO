// The whole film is a pure function of time: render(t) draws the desktop at t seconds.
const DUR = 30, INK = '#15161A', RUST = '#8F4A14', RED = '#C4261D', BLUE = '#2B3BFF', PAPER = '#FBFAF6', MUTE = '#5E5D57';
const p = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const mix = (a, b, k) => a + (b - a) * k;
const io = k => k * k * (3 - 2 * k);              // ease in and out
const jerk = k => k * k * k * (10 - 15 * k + 6 * k * k); // hand-like motion
const out = k => 1 - (1 - k) ** 3;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const T = (x, y, s, size, o = {}) =>
  `<div class="t ${o.mono === false ? '' : 'm'} ${o.b ? 'b' : ''}" style="left:${x}px;top:${y}px;font-size:${size}px;color:${o.c || INK};opacity:${o.op ?? 1};${o.css || ''}">${o.html ? s : esc(s)}</div>`;
const box = (x, y, w, h, css, inner = '') => `<div style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${css}">${inner}</div>`;
const group = (html, css = '') => `<div class="g" style="${css}">${html}</div>`;
const chip = (right, y, s, bg, fg, border) =>
  `<div class="b" style="right:${1920 - right}px;top:${y - 28}px;height:56px;padding:0 20px;font-size:36px;line-height:${52}px;background:${bg};color:${fg};border:2px solid ${border}">${s}</div>`;
const win = (x, y, w, h, title, o = {}) =>
  `<div class="w" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;transform:rotate(${o.rot || 0}deg) scale(${o.s ?? 1});${o.css || ''}">
   <div class="bar" style="background:${o.focus ? '#DEDBD0' : PAPER}"></div>
   <div style="left:16px;top:14px;width:18px;height:18px;border:2px solid ${INK};background:${o.focus ? INK : 'none'}"></div>
   ${T(48, 22, title, 26, { mono: false, b: 1 })}${o.in || ''}</div>`;
const typed = (s, t, t0, cps) => s.slice(0, Math.max(0, Math.floor((t - t0) * cps)));
const caret = t => (t * 1.9 % 1 < .55 ? '▌' : ' ');

// ---- timing ----
const CAPS = [[0, 'This agent just read', '4 broken feeds.'], [2.5, 'Wrong decimals. Stale price.', 'Agent stopped.'],
  [5, 'Kyro reads all of it.', 'Web2 + onchain.'], [8, 'Messy in.', 'One schema out.'], [12, 'Checked before', 'your agent acts.'],
  [15, 'Decimals. Staleness.', 'Schema. Verified.'], [18, 'Pay per call.', 'x402 + MCP.'], [21, 'Signed. Timestamped.', 'Onchain receipt.'],
  [24, 'Every paid call.', 'On the record.'], [27]];
const POPS = [0.12, 0.55, 0.98, 1.41], ERRS = [2.62, 2.95, 3.28], HALT = 3.9;
const CMD = 'kyro normalize DEMO', CMD0 = 5.35, CPS = 17, ENTER = 6.6;
const DRAG = [8.4, 10.9], LO = 806, HI = 236;
const lineY = t => t < 12 ? mix(LO, HI, io(p(t, ...DRAG))) : mix(HI, 424, out(p(t, 12, 12.4)));
const CK = { dec: 13.3, stale: 13.9, re: 14.7, fresh: 15.3, schema: 16.1, blue: 16.35 };
const RESUME = 18.45, CALL = [18.75, 19.35, 19.85, 20.35], OK = 21.05, RCLICK = 22.35, ROW = 24.9;
const FIELD = 27.75, CTA = 'Point your agent at Kyro', CTA0 = 27.95;

// ---- the six values. Tokens: k keep, d drop, i insert ----
const RAWF = { sans: "'Liberation Sans'", serif: "'Liberation Serif'", mono: "'Liberation Mono'" };
const V = [ // row order in the JSON
  { key: 'asset', tok: [['d', 'sym: demo_tkn'], ['i', 'DEMO']], col: 1, lv: 0, f: 'serif', name: 'stock token', r: 1.8 },
  { key: 'quote_usd', tok: [['d', '"px": "'], ['k', '101.'], ['q', '20'], ['d', '"']], col: 0, lv: 0, f: 'sans', name: 'quote API, 47m old', r: -2 },
  { key: 'pool_usdg', tok: [['k', '101'], ['i', '.'], ['k', '35'], ['d', '0000']], col: 1, lv: 1, f: 'mono', name: 'DEX pool', r: -1.6 },
  { key: 'revenue_musd', tok: [['d', 'DEMO;Q3;"'], ['k', '1'], ['d', '.'], ['k', '204'], ['d', ','], ['i', '.'], ['k', '50'], ['d', '"']], col: 0, lv: 1, f: 'mono', name: 'earnings.csv', r: 1.5 },
  { key: 'wallet_units', tok: [['k', '2'], ['i', '.'], ['k', '5'], ['d', '00000000000000000']], col: 1, lv: 2, f: 'sans', name: 'wallet', r: 2 },
  { key: 'news_at', tok: [['d', '29 Dec 26 14:02 EST'], ['i', '2026-12-29T19:02:00Z']], col: 0, lv: 2, f: 'serif', name: 'news.xml', r: -1.4 },
];
V.forEach((v, i) => {
  v.i = i; v.x = v.col ? 976 : 460; v.y = 236 + v.lv * 186 + (v.col ? 0 : 12); v.vy = v.y + 108;
  let t = DRAG[0]; while (lineY(t) > v.vy) t += 1 / 240; v.t = t; v.end = t + .45;
  v.dock = 6.75 + (v.lv * 2 + v.col) * .13;
});
const FLY = .45;

// ---- cursor ----
const circ = [3.35, 3.88];
const KEYS = [[0, 1250, 745], [.3, 1250, 745], [1.35, 1010, 505], [2.4, 1010, 505], [2.55, 1010, 505], [3.3, 1290, 470], [3.9, 1290, 470], [5, 1290, 470], [5.22, 800, 152], [6.7, 800, 152], [7.1, 915, 195], [7.75, 915, 195], [8.28, 968, 808], [8.4, 968, 808],
  [11.2, 968, 240], [11.9, 1010, 330], [13.2, 1010, 330], [13.85, 1075, 316], [15.7, 1075, 316], [16.5, 1425, 640], [18, 1425, 640], [18.38, 1400, 768], [21.5, 1400, 768], [22.25, 700, 542], [23.9, 700, 542], [24.6, 1120, 640], [25.7, 1010, 498], [27.1, 1010, 498], [27.65, 1110, 716], [28, 1110, 716], [28.5, 1390, 790], [30, 1390, 790]];
const CLICKS = [2.55, 5.24, RESUME, RCLICK, FIELD];
function cursor(t) {
  let x, y;
  if (t >= DRAG[0] && t <= DRAG[1] + .1) { x = 968 + Math.sin((t - DRAG[0]) * 2.1) * 9; y = lineY(t) + 2; }
  else if (t >= circ[0] && t <= circ[1]) { const a = io(p(t, ...circ)) * Math.PI * 2; x = 1165 + Math.cos(a) * 125; y = 470 + Math.sin(a) * 42; }
  else {
    let i = KEYS.findIndex(k => k[0] > t); if (i < 0) i = KEYS.length - 1; if (i === 0) i = 1;
    const [a, ax, ay] = KEYS[i - 1], [b, bx, by] = KEYS[i], k = jerk(p(t, a, b)), arc = Math.sin(k * Math.PI) * Math.hypot(bx - ax, by - ay) * .05;
    x = mix(ax, bx, k) + arc; y = mix(ay, by, k) - arc;
    if (t > DRAG[1] && t < 11.2) { x = 968 + Math.sin(5.46) * 9 * (1 - p(t, 11, 11.2)); y = 238; }
  }
  const c = CLICKS.find(c => t >= c && t < c + .32), down = CLICKS.some(c => t >= c - .02 && t < c + .1) || (t >= DRAG[0] && t < DRAG[1]);
  const ring = c === undefined ? '' : (k => `<div style="left:${x - 34 * k}px;top:${y - 34 * k}px;width:${68 * k}px;height:${68 * k}px;border:3px solid ${INK};border-radius:50%;opacity:${1 - k}"></div>`)(out(p(t, c, c + .32)));
  return ring + `<svg style="position:absolute;left:${x - 3}px;top:${y - 3}px;transform:scale(${down ? .86 : 1});transform-origin:3px 3px" width="42" height="56" viewBox="0 0 21 28"><path d="M1.5 1.5v20l4.8-4.4 3.3 7.8 3.7-1.6-3.3-7.6h6.6z" fill="${INK}" stroke="#fff" stroke-width="1.6"/></svg>`;
}

// ---- scenes ----
const RAWWIN = [
  [436, 84, -2.4, 'earnings.csv', 'mono', ['ticker;qtr;rev_m', 'DEMO;Q3;"1.204,50"', 'DEMO;Q2;"1.187,10"']],
  [986, 72, 1.8, 'news.xml', 'serif', ['<sym>demo_tkn</sym>', '<pubDate>29 Dec 26', '14:02 EST</pubDate>']],
  [446, 540, 2, 'quote API', 'sans', ['{ "px": "101.20",', '  "ts": "18:15",', '  "ccy": null }']],
  [980, 528, -1.9, 'DEX pool', 'mono', ['amt0 101350000', 'amt1 1000000000000', 'dec  ?']],
];
const raws = t => RAWWIN.map(([x, y, r, title, f, ls], i) => t < POPS[i] ? '' :
  win(x, y, 500, 280, title, { rot: r, s: mix(.92, 1, out(p(t, POPS[i], POPS[i] + .1))), in: ls.map((l, j) => T(26, 92 + j * 62, l, f === 'mono' ? 35 : 38, { c: RUST, css: `font-family:${RAWF[f]}` })).join('') })).join('');

function agentSmall(t) {
  const x = 500, y = 210, L = (i, s, c, o = {}) => T(36, 96 + i * 66, s, 40, { c, ...o });
  const reads = ['read earnings.csv', 'read news.xml', 'read quote API', 'read DEX pool'];
  let b;
  if (t < 2.55) b = reads.map((s, i) => t > i * .43 - .2 ? L(i, '> ' + s, INK) : '').join('') + L(Math.min(4, 1 + Math.floor((t + .2) / .43)), '> ' + caret(t), INK);
  else b = L(0, '> merge feeds', MUTE) + [['ERR csv    bad delimiter'], ['ERR price  101.20 vs 101350000'], ['ERR quote  stale 47m']]
    .map(([s], i) => t >= ERRS[i] ? L(1 + i, s, RED, { b: 1 }) : '').join('') +
    (t >= HALT ? `<div style="left:36px;top:362px;width:844px;height:98px;background:${RED}"></div>` + T(62, 411, 'HALT: no trade', 58, { c: '#fff', b: 1 }) : '');
  return win(x, y, 920, 500, 'agent console', { focus: 1, in: b });
}

function kyro(t) {
  const Y = lineY(t), m = out(p(t, 12, 12.4)), fs = mix(44, 38, m), step = mix(66, 47, m), y0 = mix(286, 456, m), rowY = i => y0 + i * step, ch = fs * .6;
  let h = win(440, 64, 1040, 766, 'Kyro', { focus: 1 });
  h += box(442, 110, 1036, 66, `background:#fff;border-bottom:2px solid ${INK}`);
  h += T(468, 143, '$ ' + typed(CMD, t, CMD0, CPS) + (t < ENTER ? caret(t) : ''), 38, { b: 1 });
  // raw zone, wiped by the Line
  let raw = '';
  if (t < 12) {
    if (t > ENTER) raw += T(28, 30, 'Web2', 30, { mono: false, b: 1, c: MUTE }) + T(536, 30, 'Robinhood Chain', 30, { mono: false, b: 1, c: MUTE });
    for (const v of V) {
      const k = out(p(t, v.dock, v.dock + .28)), dx = (v.col ? 1 : -1) * 620 * (1 - k); if (t < v.dock || t > DRAG[1] - .1) continue;
      raw += `<div class="w" style="background:#F3E9DB;border-color:${RUST};left:${v.x - 442 + dx}px;top:${v.y - 176}px;width:484px;height:160px;transform:rotate(${v.r}deg)">${T(20, 32, v.name, 28, { mono: false, b: 1, c: RUST })}</div>`;
    }
  } else {
    const sl = -260 * (1 - m), now = (a, b) => t >= a && t < b;
    const run = s => chip(1452, 0, s, PAPER, INK, INK), ok = chip(1452, 0, 'VERIFIED', BLUE, '#fff', BLUE);
    const st = [t < 12.55 ? '' : t < CK.dec ? run('CHECKING') : ok,
      t < CK.dec ? '' : t < CK.stale ? run('CHECKING') : t < CK.re ? chip(1452, 0, 'STALE', RED, '#fff', RED) : t < CK.fresh ? run('REFETCH' + '.'.repeat(1 + Math.floor(t * 6) % 3)) : ok,
      t < CK.fresh ? '' : t < CK.schema ? run('CHECKING') : ok];
    const rows = [['Decimals', '6 and 18'], ['Staleness', t < CK.fresh ? '47m old' : '2s old'], ['Schema', '6 of 6 fields']];
    raw += rows.map((r, i) => { const y = 42 + i * 80 + sl;
      return T(28, y, r[0], 46, { mono: false, b: 1 }) + T(300, y, r[1], 38, { c: i === 1 && now(CK.stale, CK.fresh) ? RED : INK }) + `<div style="left:-442px;top:${y}px;width:1920px;height:0">${st[i]}</div>` + (i < 2 ? box(0, y + 40, 1036, 2, 'background:#D5D2C6') : ''); }).join('');
  }
  h += box(442, 176, 1036, Math.max(0, Y - 176), 'background:#EFEDE4;overflow:hidden', raw);
  // JSON
  const all = V[0].end; 
  if (t > DRAG[0] + .6) h += T(476, rowY(7), '}', fs, { op: p(t, 9.1, 9.3), c: t > CK.blue + .84 ? BLUE : INK });
  if (t > all - .1) h += T(476, rowY(0), '{', fs, { c: t > CK.blue ? BLUE : INK });
  for (const v of V) {
    if (t < v.dock) continue;
    const k = p(t, v.t, v.t + FLY), blue = t >= CK.blue + v.i * .13, c = blue ? BLUE : k > .6 ? INK : RUST;
    const key = `  "${v.key}": "`, fx = 476 + key.length * ch, fy = rowY(v.i + 1), mv = p(k, .66, 1) ** 2, my = io(p(k, .5, .74)); // drop first, then slide
   
    const dx = (v.col ? 1 : -1) * 620 * (1 - out(p(t, v.dock, v.dock + .28)));
    if (k >= 1) h += T(476, fy, key, fs, { c }) ;
    const clean = k > .08, q = io(p(k, .28, .62)), size = mix(35, fs, mv);
    const body = v.tok.map(([ty, s]) => {
      if (ty === 'q') { s = t >= CK.fresh ? '32' : '20'; ty = 'k'; }
      if (!clean) return ty === 'i' ? '' : esc(s);
      const w = ty === 'k' ? 1 : ty === 'd' ? 1 - q : q;
      return w ? `<span style="width:${s.length * w}ch">${esc(s)}</span>` : '';
    }).join('');
    const flash = v.key === 'quote_usd' && t >= CK.fresh && t < CK.fresh + .5 ? 'background:#fff;outline:3px solid ' + INK + ';' : '';
    h += box(442, 110, 1036, 716, 'overflow:hidden', `<div class="v m" style="${clean ? '' : `font-family:${RAWF[v.f]};`}left:${mix(v.x + 22 + dx, fx, mv) - 442}px;top:${(k > .08 && k < 1 ? Math.max(mix(v.vy, fy, my), Math.min(fy, Y + 34)) : mix(v.vy, fy, my)) - 110 - size * .6}px;font-size:${size}px;color:${c};transform-origin:left;transform:rotate(${v.r * (1 - p(k, .08, .3))}deg);${flash}">${body}</div>`);
    if (k >= 1) h += T(fx + ch * v.tok.reduce((n, [a, s]) => n + (a === 'd' ? 0 : s.length), 0), fy, v.i < 5 ? '",' : '"', fs, { c });
  }
  // the Line
  h += box(436, Y - 5, 1048, 10, `background:${BLUE}`) + box(916, Y - 15, 88, 30, `background:${BLUE}`) + box(938, Y - 5, 44, 3, 'background:#fff') + box(938, Y + 3, 44, 3, 'background:#fff');
  return h;
}

function agentBig(t) {
  const L = (y, s, o = {}) => T(476, y, s, 40, o);
  let h = win(440, 64, 1040, 766, 'agent console', { focus: 1 });
  if (t < 21) {
    h += L(160, 'HALT: no trade', { c: MUTE });
    const ls = [['> kyro.snapshot("DEMO")', 'MCP'], ['< 402 Payment Required', 'HTTP'], ['> pay with x402', 'USDG'], ['> signed, retrying call', '']];
    ls.forEach(([s, tag], i) => { if (t < CALL[i]) return; const y = 256 + i * 92;
      h += T(476, y, typed(s, t, CALL[i], 60), 46, { b: 1 }) + (tag && t > CALL[i] + .35 ? chip(1448, y, tag, PAPER, INK, INK) : ''); });
    const hit = t >= RESUME && t < RESUME + .14;
    h += box(1130, 712, 318, 84, `border:2px solid ${INK};background:${hit ? INK : t > RESUME ? '#DEDBD0' : PAPER}`, T(28, 40, t > RESUME ? 'Agent running' : 'Resume agent', 36, { mono: false, b: 1, c: hit ? '#fff' : INK }));
  } else {
    const rows = [['200 OK', INK], ['{ "asset": "DEMO",', BLUE], ['  "quote_usd": "101.32",', BLUE], ['  "pool_usdg": "101.35", ... }', BLUE]];
    rows.forEach(([s, c], i) => { if (t > OK + i * .07) h += T(476, 152 + i * 60, s, i ? 42 : 46, { b: 1, c }); });
    [['issued_at', '2026-12-29T19:02:41Z'], ['signature', '0xDEMO...51G'], ['receipt', '0xDEMO...0001']].forEach(([a, b], i) => {
      if (t < OK + .35 + i * .12) return; const y = 414 + i * 62;
      h += (i === 2 && t > RCLICK ? box(460, y - 30, 1000, 60, `background:#DEDBD0`) : '') + L(y, a, { b: 1 }) + T(716, y, b, 40, { css: i === 2 ? 'text-decoration:underline;' : '' }); });
    const k = out(p(t, RCLICK + .05, RCLICK + .3));
    if (k > 0) h += box(442, 582, 1036, 246, 'overflow:hidden', `<div style="left:0;top:${246 * (1 - k)}px;width:1036px;height:246px;background:#fff;border-top:2px solid ${INK}">` +
      T(32, 44, 'Onchain receipt', 40, { mono: false, b: 1 }) + T(32, 116, 'tx    0xDEMO...0001', 38) + T(32, 184, 'call  kyro.snapshot', 38) + T(600, 116, 'paid  USDG', 38) + T(600, 184, 'chain 4663', 38) + '</div>');
  }
  return h;
}

function dash(t) {
  let h = win(440, 64, 1040, 766, 'Kyro dashboard', { focus: 1 });
  ['Paid calls', 'Receipts', 'Agents'].forEach((s, i) => { h += box(472 + i * 330, 138, 316, 150, `border:2px solid ${INK}`, T(20, 38, s, 32, { mono: false, b: 1 }) + T(20, 100, 'PLACEHOLDER', 32, { c: MUTE })); });
  h += T(472, 334, 'Call feed', 38, { mono: false, b: 1 }) + box(472, 370, 976, 2, `background:${INK}`);
  const k = out(p(t, ROW, ROW + .25));
  let r = '';
  for (let i = 0; i < 5; i++) { const y = 46 + (i + k) * 92;
    r += box(20, y - 12, 250 + (i * 53) % 90, 24, 'background:#D5D2C6') + box(440, y - 12, 100, 24, 'background:#D5D2C6') + box(640, y - 12, 210 + (i * 37) % 70, 24, 'background:#D5D2C6') + box(0, y + 45, 976, 2, 'background:#DEDBD0'); }
  if (k > 0) r += box(0, 92 * (k - 1), 976, 92, `background:${BLUE}`, T(20, 46, 'kyro.snapshot', 38, { b: 1, c: '#fff' }) + T(400, 46, 'x402', 38, { b: 1, c: '#fff' }) + T(600, 46, '0xDEMO...0001', 38, { b: 1, c: '#fff' }));
  return h + box(472, 372, 976, 452, 'overflow:hidden', r);
}

function endcard(t) {
  const k = out(p(t, 27.15, 27.5)), w = 1920 * k;
  let h = box(960 - w / 2, 545, w, 10, `background:${BLUE}`);
  const c = (y, s, size, o = {}) => T(960, y, s, size, { mono: false, b: 1, css: 'transform:translate(-50%,-50%);', ...o });
  if (t > 27.2) h += c(330, 'Web2 + Robinhood Chain.', 82) + c(440, 'One verified language.', 82);
  if (t > 27.45) h += c(632, 'Kyro', 76) + box(620, 690, 680, 84, `background:#fff;border:2px solid ${INK}`, T(28, 41, typed(CTA, t, CTA0, 20) + (t > FIELD ? caret(t) : ''), 40, { b: 0 })) +
    c(1000, 'Not affiliated with or endorsed by Robinhood.', 30, { b: 0, c: MUTE });
  return h;
}

const LOG = [[.2, 'csv opened'], [.6, 'xml opened'], [1, 'quote opened'], [1.5, 'pool opened'], [2.7, 'csv error'], [3, 'unit mismatch'], [3.3, 'stale quote'], [3.9, 'agent halted'], [5, 'kyro opened'], [6.6, 'sources loaded'], [11, 'schema ready'], [13.3, 'decimals ok'], [13.9, 'quote stale'], [15.3, 'quote refreshed'], [16.1, 'schema ok'], [18.4, 'agent resumed'], [19.4, '402 received'], [20.4, 'payment signed'], [21.1, 'response ok'], [22.4, 'receipt opened'], [24.9, 'call recorded']];
function gutters(t) {
  const n = LOG.filter(l => l[0] <= t).slice(-9);
  return t >= 27.1 ? '' : T(28, 96, 'Sources', 26, { mono: false, b: 1, c: MUTE }) + ['earnings.csv', 'news.xml', 'quote API', 'stock token', 'DEX pool', 'wallet'].map((s, i) => box(28, 134 + i * 46, 18, 18, `border:2px solid ${MUTE}`) + T(60, 143 + i * 46, s, 24, { c: MUTE })).join('') +
    T(1530, 96, 'Event log', 26, { mono: false, b: 1, c: MUTE }) + n.map((l, i) => T(1530, 143 + i * 46, l[1], 24, { c: MUTE })).join('');
}
function menubar(t) {
  const ss = String(20 + Math.floor(t)).padStart(2, '0');
  return box(0, 0, 1920, 46, `background:${PAPER};border-bottom:2px solid ${INK}`) + T(24, 22, 'Kyro desk', 26, { mono: false, b: 1 }) +
    T(960, 22, 'Simulated demo', 28, { mono: false, b: 1, css: 'transform:translate(-50%,-50%);' }) + T(1748, 22, `19:02:${ss}Z`, 24);
}
function caption(t) {
  if (t >= 27) return '';
  const c = CAPS.filter(c => c[0] <= t).pop();
  return box(440, 850, 1040, 180, `background:${INK}`) + [1, 2].map(i => T(960, 902 + (i - 1) * 77, c[i], 68, { mono: false, b: 1, c: '#fff', css: 'transform:translate(-50%,-50%);' })).join('');
}

function render(t) {
  const open = a => { const k = out(p(t, a, a + .12)); return `transform-origin:960px 450px;transform:scale(${mix(.95, 1, k)});opacity:${mix(.3, 1, k)}`; };
  let s, z = 1;
  if (t < 5) { z = mix(1, 1.13, io(p(t, 2.55, 3.1))); s = t < 2.55 ? agentSmall(t) + raws(t) : raws(t) + agentSmall(t); }
  else if (t < 18) s = group(kyro(t), open(5));
  else if (t < 24) s = group(agentBig(t), open(18));
  else if (t < 27) s = group(dash(t), open(24));
  else { const k = p(t, 27, 27.22); s = (k < 1 ? group(dash(26.99), `transform-origin:960px 1080px;transform:scale(${1 - k * k});opacity:${1 - k}`) : '') + endcard(t); }
  const html = gutters(t) + group(group(s + cursor(t), `transform-origin:960px 470px;transform:scale(${z})`)) + menubar(t) + caption(t);
  if (html === render.last) return false; // nothing moved since the last frame
  document.getElementById('s').innerHTML = render.last = html;
  return true;
}

// Sound cues, exported so audio always matches the picture.
const EVENTS = [...POPS.map(t => [t, 'pop']), ...ERRS.map(t => [t, 'err']), [HALT, 'halt'], ...CLICKS.map(t => [t, 'click']),
  ...[...CMD].map((_, i) => [CMD0 + (i + 1) / CPS, 'key']), [ENTER, 'enter'], ...V.map(v => [v.dock + .2, 'soft']), [DRAG[0], 'click'],
  ...V.map(v => [v.end, 'tick']), [11, 'snap'], [CK.dec, 'tick'], [CK.stale, 'err'], [CK.fresh, 'tick'], [CK.schema, 'tick'],
  ...CALL.flatMap(t => [0, 1, 2, 3, 4, 5].map(i => [t + i * .055, 'akey'])), [OK, 'tick'], [RCLICK + .06, 'slide'], [24, 'soft'], [ROW, 'tick'], [27, 'soft'],
  ...[...CTA].map((_, i) => [CTA0 + (i + 1) / 20, 'key']), [29.3, 'snap']].sort((a, b) => a[0] - b[0]);

if (!location.hash) { // open index.html directly for a live preview
  const go = t0 => requestAnimationFrame(function f(n) { render(((n - t0) / 1000) % DUR); requestAnimationFrame(f); });
  document.fonts.ready.then(() => go(performance.now()));
}
