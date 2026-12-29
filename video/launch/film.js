const SHAPE = "M723.3 738.7C628.5 757.2 531.3 701.4 486.3 619.6C441.4 538.3 448.2 431.3 452.4 330.4C454.4 279.7 455.9 230.5 471.4 186.8C486.6 143.7 515.5 105.9 552.7 78.8C590.4 51.3 636.7 34.9 685.4 35.2C733.4 35.4 783.9 51.8 815.5 86.6C847.6 121.9 860.4 176.1 844.8 217.4C829.3 258.7 785.3 287.2 741.9 305.4C698.3 323.6 655.2 331.3 606.6 343.8C582.7 350 557.4 357.2 544.2 373.8C537.6 382.1 534.1 392.7 538.6 400.6C543.2 408.5 555.8 413.6 567.9 418.2C617 436.9 656.7 445.9 702.4 459.3C747.5 472.4 798.4 489.8 826.3 526.1C854.5 562.9 858.9 619.3 837.4 661.2C816.3 702.5 770.1 729.6 723.3 738.7ZM191.7 777C145.6 778.1 98.8 768.9 63.5 742.7C28.1 716.5 4.2 673.4 1.3 628.5C-1.7 583.7 16.2 537.1 42.4 501.6C55.7 483.6 71.2 468.5 84.6 450.7C97.7 433.4 109 413.7 110.4 394.3C113.5 355 76.3 317.4 47.2 281.7C32.5 263.7 19.8 246.2 11.5 225.1C3.3 204.5 -0.7 180.5 0.1 157.6C1.8 111.2 23.7 69.1 57.7 41.4C91.2 14.1 136.6 0.9 181.9 0C227.9 -0.8 273.8 11 308.5 38.5C343.1 66 366.5 109.3 368.9 153C371.3 196.7 352.8 240.9 325.7 276.3C312 294.2 296 309.8 282.5 327.4C269.3 344.5 258.4 363.5 257.3 382.8C256.3 402.6 265.7 422.8 278.9 441.6C291.6 460 307.9 477.2 321.2 495.2C334.9 513.7 345.6 533.1 353.6 553.3C361.4 573.1 366.6 593.7 366.9 615.1C367.6 658.6 348.2 705.6 315.8 735C283.3 764.3 237.9 775.8 191.7 777ZM821 388.5a52.7 52.7 0 1 0 105.4 0a52.7 52.7 0 1 0 -105.4 0Z"; // Kyro's official symbol, unchanged
// The film is a pure function of time. All values in it come from data.js, which fetch.py saves from Kyro.
const DUR = 30, INK = '#111A12', LIME = '#C6F920', MUTE = '#5C665D';
const cl = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const mix = (a, b, k) => a + (b - a) * k, io = k => k * k * (3 - 2 * k), out = k => 1 - (1 - k) ** 3;
const spring = u => u <= 0 ? 0 : 1 - Math.exp(-8.5 * u) * Math.cos(13 * u);
const jerk = k => k * k * k * (10 - 15 * k + 6 * k * k);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const short = (h, a = 6, b = 4) => h.slice(0, a) + '…' + h.slice(-b);
const T = (x, y, s, size, css = '', cls = 'h') => `<div class="t ${cls}" style="left:${x}px;top:${y}px;font-size:${size}px;${css}">${esc(s)}</div>`;

/** Springs in at t0 around its centre, drops out at t1. */
function pop(t, x, y, html, t0, { t1 = 99, rot = 0, cls = '', css = '', twist = 10, dx = 0, dy = 0 } = {}) {
  if (t < t0 || t > t1 + .16) return '';
  const s = spring(t - t0), e = 1 - cl(t, t1, t1 + .16) ** 2;
  return `<div class="${cls}" style="left:${x + dx * (1 - s)}px;top:${y + dy * (1 - s)}px;transform:translate(-50%,-50%) rotate(${rot + (1 - s) * twist}deg) scale(${Math.max(0, s * e)});${css}">${html}</div>`;
}
const pill = (t, x, y, s, size, t0, o = {}) => pop(t, x, y, esc(s), t0, { cls: 'pill', ...o, css: `font-size:${size}px;padding:${size * .42}px ${size * .75}px;${o.css || ''}` });
const tag = (t, x, y, s, size, t0, o = {}) => pop(t, x, y, esc(s), t0, { cls: 'tag', ...o, css: `font-size:${size}px;padding:${size * .15}px ${size * .28}px ${size * .24}px;${o.css || ''}` });
const head = (t, x, y, s, size, t0, o = {}) => pop(t, x, y, esc(s), t0, { cls: 'h', twist: -4, ...o, css: `white-space:pre;line-height:1.1;font-size:${size}px;` });

/** A centred row of stickers that never overlap. Each item: [text, class, size, t0, rotation, css]. */
function row(t, y, gap, items, t1) {
  if (t < items[0][3] || t > t1 + .16) return '';
  const e = 1 - cl(t, t1, t1 + .16) ** 2;
  return `<div style="left:960px;top:${y}px;transform:translate(-50%,-50%);display:flex;align-items:center;gap:${gap}px;white-space:pre">` + items.map(([s, cls, size, t0, rot = 0, css = '']) => {
    const k = spring(t - t0), pad = { pill: [.42, .75, .42], tag: [.15, .28, .24], card: [.13, .38, .28] }[cls];
    return `<span class="${cls === 'card' ? 'card h' : cls}" style="display:inline-block;flex:none;font-size:${size}px;line-height:1.1;${pad ? `padding:${pad[0] * size}px ${pad[1] * size}px ${pad[2] * size}px;` : ''}transform:rotate(${rot + (1 - k) * 12}deg) scale(${Math.max(0, k * e)});${css}">${esc(s)}</span>`;
  }).join('') + '</div>';
}

/** Symbol and wordmark, in the proportions of the banner. */
function lockup(t, cx, cy, k, t0, t1 = 99) {
  const x = -106.5 * k, sy = -29 * k, w = spring(t - t0 - .42), e = 1 - cl(t, t1, t1 + .16) ** 2;
  const slide = mix(71.5 * k, 0, out(cl(t, t0 + .36, t0 + .66))); // the symbol starts in the centre, then makes room
  const s = spring(t - t0);
  if (t < t0 || t > t1 + .16) return '';
  return `<div style="left:${cx}px;top:${cy}px;transform:scale(${e})">
    <svg style="left:${x + slide}px;top:${sy}px;overflow:visible;transform:scale(${s}) rotate(${(1 - s) * -25}deg)" width="${69.15 * k}" height="${58 * k}" viewBox="0 0 926.4 777.1"><path fill="${INK}" d="${SHAPE}"/></svg>
    ${t > t0 + .42 ? `<div style="left:${x + 96 * k}px;top:${sy - 3.6 * k}px;font-weight:500;font-size:${47 * k}px;line-height:${60 * k}px;letter-spacing:.155em;white-space:pre;transform-origin:0 50%;transform:translateX(${(1 - w) * -30 * k}px) scale(${w})">kyro</div>` : ''}</div>`;
}

// ---- what Kyro returned ----
const Q = DATA.quote, A = Q.attestation, R = DATA.receipt;
const pool = DATA.dex.data.pools.reduce((a, b) => +b.reserves?.pair?.decimal > +(a?.reserves?.pair?.decimal ?? -1) ? b : a, null);
const wei = DATA.wallet.data.native.balance;
const rec = k => DATA[k].data.records[0];
const SRC = [
  { name: 'CSV', kind: 'sample', raw: ['Ticker,Fiscal Period,Revenue', 'EXMPL,Q4 2025,"$1,250,000.00"'], hot: '"$1,250,000.00"', env: DATA.csv, val: `"revenue": "${rec('csv').revenue}"` },
  { name: 'XML', kind: 'sample', raw: ['<filing><Ticker>EXMPL</Ticker>', '<NetIncome>$310,000.00</…'], hot: '<NetIncome>$310,000.00', env: DATA.xml, val: `"net_income": "${rec('xml').net_income}"` },
  { name: 'API', kind: 'sample', raw: ['[{"Ticker":"EXMPL",', ' "Closing Price":"$1,234.50"}]'], hot: '"Closing Price":"$1,234.50"', env: DATA.api, val: `"closing_price": "${rec('api').closing_price}"` },
  { name: 'Stock token', kind: 'onchain', raw: [`answer   ${Q.data.price.units}`, `decimals ${Q.data.price.decimals}`], hot: `answer ${Q.data.price.units}`, env: Q, val: `"price": { "decimal": "${Q.data.price.decimal}" }` },
  { name: 'DEX pool', kind: 'onchain', raw: [`reserve0 ${pool.reserves.token.units}`, `reserve1 ${pool.reserves.pair.units}`], hot: `reserve1 ${pool.reserves.pair.units}`, env: DATA.dex, val: `"pair": { "decimal": "${pool.reserves.pair.decimal}" }` },
  { name: 'Wallet', kind: 'onchain', raw: [`balance`, wei.units], hot: wei.units, env: DATA.wallet, val: `"balance": { "decimal": "${wei.decimal.slice(0, 9)}…" }` },
];

// ---- 1. logo ----
const S1 = -.13, S1E = 3.15;
const intro = t => lockup(t, 960, 380, 3.3, S1, S1E) +
  head(t, 960, 660, 'The universal data oracle', 88, .95, { t1: S1E }) + head(t, 960, 762, 'for Robinhood Chain agents.', 88, 1.1, { t1: S1E }) +
  pill(t, 960, 900, 'Robinhood Chain', 40, 1.5, { t1: S1E, rot: -3 });

// ---- 2. the problem ----
const S2 = 3.32, S2E = 7.75, CARDT = i => 4.05 + i * .24;
const GRID = [[345, 510, -3.5], [960, 498, 2], [1575, 512, 3.5], [350, 850, 2.5], [960, 862, -2], [1570, 846, -3]];
function problem(t) {
  let h = head(t, 960, 98, 'Every source speaks', 104, S2, { t1: S2E }) + tag(t, 960, 238, 'a different language.', 104, S2 + .28, { t1: S2E, rot: -1.5 });
  SRC.forEach((s, i) => {
    const [x, y, r] = GRID[i], t0 = CARDT(i); if (t < t0 || t > 8.4) return;
    const g = io(cl(t, 7.8 + i * .03, 8.2 + i * .03)), sp = spring(t - t0), wob = Math.sin(t * 2.6 + i * 1.7) * .8;
    if (g >= 1) return;
    h += `<div class="card" style="left:${mix(x, 960, g)}px;top:${mix(y, 640, g) + (1 - sp) * 60}px;width:584px;height:282px;transform:translate(-50%,-50%) rotate(${mix(r + wob, 0, g) + (1 - sp) * 14}deg) scale(${sp * mix(1, .1, g)})">
      ${T(30, 56, s.name, 48)}${`<div class="m" style="right:26px;top:32px;font-size:25px;font-weight:700;padding:6px 14px 8px;border-radius:99px;${s.kind === 'sample' ? `border:3px solid ${INK}` : `background:${INK};border:3px solid ${INK};color:${LIME}`}">${s.kind}</div>`}
      <div style="left:0;right:0;top:106px;height:4px;background:${INK}"></div>${s.raw.map((l, j) => T(28, 156 + j * 60, l, Math.min(33, 520 / Math.max(...s.raw.map(v => v.length)) / .6), '', 'm')).join('')}</div>`;
  });
  return h;
}

// ---- 3 and 4. the window ----
const WIN = 8.15, RUN = 9.75, STEP = i => 9.95 + i * .84, CHECK = 15.05, WINE = 20.85;
const X = 150, Y = 206, W = 1620, H = 812, BAR = 76;
const CT = [15.45, 15.9, 16.35], RESP = 16.7, STAMP = 17.4, RCPT = 18.15;
function check(t, x, y, r, t0) {
  const s = spring(t - t0); if (t < t0) return `<svg style="left:${x - r}px;top:${y - r}px" width="${2 * r}" height="${2 * r}" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="6 5"/></svg>`;
  const d = 26 * (1 - cl(t, t0 + .08, t0 + .26));
  return `<svg style="left:${x - r}px;top:${y - r}px;transform:scale(${s})" width="${2 * r}" height="${2 * r}" viewBox="0 0 40 40"><circle cx="20" cy="20" r="19" fill="${INK}"/><path d="M11 21l6.5 6.5L29.500 14" fill="none" stroke="${LIME}" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="26" stroke-dashoffset="${d}"/></svg>`;
}
function translate(t) { // sources on the left, one schema on the right
  const i = Math.min(5, Math.max(0, Math.floor((t - STEP(0)) / .84))), s = SRC[i], u = t - STEP(i), k = spring(u - .1);
  let h = `<div style="left:0;top:0;width:430px;height:${H - BAR}px;border-right:5px solid ${INK}"></div>`;
  SRC.forEach((v, j) => { const on = j === i, y = 72 + j * 114;
    h += `<div style="left:26px;top:${y - 45}px;width:372px;height:90px;border-radius:18px;background:${on ? INK : '#fff'};${on ? `transform:scale(${mix(1.06, 1, spring(u))})` : ''}">${T(24, 45, v.name, 42, `color:${on ? LIME : INK}`)}</div>` + (j < i || (on && u > .4) ? check(t, 362, y, 20, STEP(j) + .4) .replace(on ? 'fill="' + INK + '"' : '\0', 'fill="' + LIME + '"').replace(on ? 'stroke="' + LIME + '"' : '\0', 'stroke="' + INK + '"') : ''); });
  // raw value
  h += `<div style="left:462px;top:30px;width:1118px;height:112px;border-radius:18px;border:4px dashed ${INK}"></div>` + T(490, 58, `raw ${s.name} · ${s.kind}`, 24, `color:${MUTE};font-weight:700`, 'm') +
    `<div class="t m" style="left:490px;top:104px;font-size:38px;transform:translateY(-50%) translateX(${(1 - spring(u)) * -60}px);opacity:${cl(u, 0, .1)}">${esc(s.hot)}</div>`;
  const e = s.env, L = [
    ['{', 0], [`  "schemaVersion": "${e.schemaVersion}",`], [`  "sourceType": "${e.sourceType}",`], ['  "data": { …'], [null], ['  },'], [`  "isStale": ${e.isStale},`],
    [`  "validation": { "status": "${e.validation.status}" },`], [`  "attestation": { "signature": "0x…" }`], ['}']];
  L.forEach(([l], j) => { const y = 188 + j * 54, first = cl(t, STEP(0) + j * .045, STEP(0) + j * .045 + .12);
    if (l !== null) h += T(490, y, l, 35, `opacity:${first}`, 'm');
    else h += `<div class="m" style="left:556px;top:${y - 31}px;height:62px;line-height:58px;padding:0 20px;white-space:pre;font-weight:700;font-size:37px;border-radius:14px;background:${LIME};border:4px solid ${INK};transform-origin:0 50%;transform:scale(${k});opacity:${cl(u, .08, .14)}">${esc(s.val)}</div>`; });
  return h;
}
// Signed by a local copy of Kyro with a test key, so the video calls these two an example.
const EX = x => `<div class="m" style="left:${x}px;top:24px;font-size:24px;font-weight:700;padding:5px 13px 7px;border-radius:99px;border:3px solid ${INK}">example</div>`;
function checks(t) {
  const u = t - CHECK, rows = [['Decimals', `${Q.data.price.units} → ${Q.data.price.decimal}`], ['Staleness', `"isStale": ${Q.isStale}`], ['Schema', `"${Q.schemaVersion}" · ${Q.validation.status}`]];
  let h = `<div style="left:790px;top:0;width:5px;height:${H - BAR}px;background:${INK}"></div>`;
  rows.forEach(([a, b], i) => { const y = 128 + i * 236, s = spring(u - .05 - i * .08);
    h += `<div style="left:0;top:${y}px;width:790px;height:0;transform:translateX(${(1 - s) * -80}px)">${T(150, -30, a, 62)}${T(150, 38, b, 31, `opacity:${cl(t, CT[i], CT[i] + .1)}`, 'm')}</div>` + check(t, 82, y, 44, CT[i]) + (i < 2 ? `<div style="left:0;top:${y + 116}px;width:790px;height:4px;background:${INK}"></div>` : ''); });
  if (t > RESP) h += pop(t, 1206, 196, `${T(30, 48, 'Signed response', 42)}${EX(358)}<div style="left:0;right:0;top:90px;height:4px;background:${INK}"></div>` +
    [`"issuedAt": "${A.issuedAt}"`, `"signature": "${short(A.signature, 12, 6)}"`, `"chainId": ${A.chainId}`].map((l, i) => T(30, 132 + i * 54, l, 31, '', 'm')).join(''), RESP, { cls: 'card', css: 'width:740px;height:296px;', twist: 6, dy: 60 });
  h += tag(t, 1440, 304, 'SIGNED', 56, STAMP, { rot: -6, twist: 30, css: 'box-shadow:0 0 0 5px #fff;' });
  if (t > RCPT) h += pop(t, 1206, 548, `${T(30, 48, 'Receipt', 42)}${EX(196)}<div style="left:0;right:0;top:90px;border-top:4px dashed ${INK}"></div>` +
    [['endpoint', R.endpoint], ['payload hash', short(R.payloadHash, 10, 8)], ['issued', R.issuedAt.replace('.000', '')]].map(([a, b], i) => T(30, 134 + i * 54, a, 31, `color:${MUTE}`, 'm') + T(300, 134 + i * 54, b, 31, '', 'm')).join(''), RCPT, { cls: 'card', css: 'width:740px;height:300px;', twist: -8, rot: -1.5, dy: 160 }) + (t > RCPT + .4 ? check(t, 1530, 452, 27, RCPT + .4) : '');
  return h;
}
function browser(t) {
  if (t < WIN || t > WINE + .16) return '';
  const s = spring(t - WIN), e = 1 - cl(t, WINE, WINE + .16) ** 2, live = t > RUN + .2;
  const k = (W - 10) / 1036, pan = io(cl(t, 8.75, 9.2)) * (601.375 * k - (H - BAR - 10));
  const dn = t >= RUN && t < RUN + .12;
  let body = !live ? `<img src="assets/sandbox.png" style="left:0;top:${-pan}px;width:${W - 10}px">` + (dn ? `<div style="left:${33 * k}px;top:${520.4 * k - pan}px;width:${135 * k}px;height:${48 * k}px;border-radius:99px;background:${INK};opacity:.25"></div>` : '') : t < CHECK ? translate(t) : checks(t);
  const url = live && t >= CHECK ? 'kyroai.xyz' : 'kyroai.xyz/sandbox';
  return `<div class="card" style="left:${X}px;top:${Y}px;width:${W}px;height:${H}px;overflow:visible;transform:rotate(${(1 - s) * 5}deg) scale(${s * e});box-shadow:13px 13px 0 ${INK}">
    <div style="left:0;top:0;right:0;height:${BAR}px;border-bottom:5px solid ${INK};border-radius:16px 16px 0 0;background:${LIME}">
    ${[0, 1, 2].map(i => `<div style="left:${26 + i * 36}px;top:23px;width:25px;height:25px;border-radius:50%;border:4px solid ${INK};background:${i ? '#fff' : INK}"></div>`).join('')}
    <div class="m" style="left:156px;top:11px;width:560px;height:50px;border:4px solid ${INK};border-radius:99px;background:#fff;font-size:27px;line-height:39px;padding-left:24px">${url}</div>
    <div class="m" style="right:22px;top:11px;height:50px;border-radius:99px;background:${INK};color:${LIME};font-weight:700;font-size:27px;line-height:48px;padding:0 24px 0 50px;white-space:pre"><div style="left:24px;top:18px;width:14px;height:14px;border-radius:50%;background:${LIME};opacity:${.7 + .3 * Math.cos(t * 5)}"></div>x402 live</div></div>
    <div style="left:0;top:${BAR}px;width:${W - 10}px;height:${H - BAR - 10}px;overflow:hidden;border-radius:0 0 16px 16px">${body}</div></div>`;
}
const product = t => browser(t) +
  row(t, 104, 26, [['One clean,', 'h', 96, 8.4], ['verified format.', 'tag', 96, 8.62, -1.5]], 14.85) +
  row(t, 104, 26, [['Checked. Signed.', 'h', 84, 15.1], ['Ready for your agent.', 'tag', 84, 15.35, 1.2]], WINE);

// ---- 5. benefits ----
const S5 = 21.05, S5E = 25.0;
const benefits = t => head(t, 960, 270, 'Built for agents.', 168, S5, { t1: S5E }) +
  row(t, 560, 44, [['normalized.', 'card', 104, S5 + .5, -4], ['verified.', 'tag', 112, S5 + .82, 2.5], ['signed.', 'card', 104, S5 + 1.14, -3]], S5E) +
  row(t, 836, 40, [['● x402 live', 'pill', 48, S5 + 1.6, 2], ['Pay per call in USDG', 'pill', 48, S5 + 1.8, -1.5], ['MCP', 'pill', 48, S5 + 2, 3]], S5E);

// ---- 6. close ----
const S6 = 25.2;
const close = t => lockup(t, 960, 380, 4.2, S6) + pill(t, 960, 690, 'kyroai.xyz', 78, S6 + .85, { twist: 8 }) +
  row(t, 858, 34, [['● x402 live', 'pill', 40, S6 + 1.15, -2, `background:${INK};color:${LIME};`], ['MCP', 'pill', 40, S6 + 1.3, 2, `background:${INK};color:${LIME};`]], 99) +
  (t > S6 + 1.5 ? T(960, 1010, 'Independent project. Not affiliated with Robinhood.', 28, `transform:translate(-50%,-50%);font-weight:500;opacity:${cl(t, S6 + 1.5, S6 + 1.8)}`, '') : '');

// ---- cursor ----
const cy = j => Y + BAR + 5 + 72 + j * 114;
const KEYS = [[8.5, 1330, 1000], [8.9, 760, 760], [9.2, 720, 740], [9.68, 330, 928], [9.86, 330, 928], ...SRC.flatMap((_, j) => j ? [[STEP(j) - .06, 470, cy(j) + 14], [STEP(j) + .3, 470, cy(j) + 14]] : []), [15.3, 1000, 1010]];
const CLICKS = [RUN, ...SRC.slice(1).map((_, j) => STEP(j + 1))];
function cursor(t) {
  if (t < 8.5 || t >= 15.3) return '';
  const i = KEYS.findIndex(k => k[0] > t), [a, ax, ay] = KEYS[i - 1], [b, bx, by] = KEYS[i], k = jerk(cl(t, a, b)), x = mix(ax, bx, k), y = mix(ay, by, k);
  const c = CLICKS.find(c => t >= c && t < c + .3), q = c === undefined ? 0 : out(cl(t, c, c + .3)), dn = CLICKS.some(c => t >= c - .03 && t < c + .1);
  return (q ? `<div style="left:${x - 46 * q}px;top:${y - 46 * q}px;width:${92 * q}px;height:${92 * q}px;border:5px solid ${INK};border-radius:50%;opacity:${1 - q}"></div>` : '') +
    `<svg style="left:${x - 4}px;top:${y - 4}px;transform-origin:4px 4px;transform:scale(${dn ? .82 : 1})" width="60" height="80" viewBox="0 0 21 28"><path d="M1.500 1.500v20l4.800-4.400 3.300 7.800 3.700-1.600-3.300-7.600h6.600z" fill="${INK}" stroke="#fff" stroke-width="1.700" stroke-linejoin="round"/></svg>`;
}

function render(t) {
  const html = intro(t) + problem(t) + product(t) + benefits(t) + close(t) + cursor(t);
  if (html === render.last) return false;
  document.getElementById('s').innerHTML = render.last = html;
  return true;
}

// Sound cues: [time, sound, step of the scale]
const EVENTS = [[0, 'pop', 0], [.3, 'pop', 4], [.95, 'soft', 2], [1.5, 'pop', 5], [S2, 'soft', 1], [S2 + .28, 'pop', 0], ...SRC.map((_, i) => [CARDT(i), 'pop', [0, 2, 1, 3, 2, 4][i]]), [7.85, 'whoosh', 0], [WIN, 'pop', 0], [8.62, 'pop', 3],
  ...CLICKS.map(c => [c, 'click', 0]), ...SRC.map((_, i) => [STEP(i) + .12, 'pop', i]), [15.35, 'pop', 1], ...CT.map((c, i) => [c, 'pop', 2 + i]), [RESP, 'soft', 1], [STAMP, 'stamp', 0], [RCPT, 'whoosh', 0], [RCPT + .4, 'pop', 5],
  [S5, 'pop', 0], ...[0, 1, 2].map(i => [S5 + .5 + i * .32, 'pop', 2 + i]), ...[0, 1, 2].map(i => [S5 + 1.6 + i * .2, 'soft', 3 + i]), [S6, 'pop', 0], [S6 + .42, 'pop', 4], [S6 + .85, 'pop', 5], [S6 + 1.15, 'soft', 3], [S6 + 1.3, 'soft', 4]];
if (!location.hash) document.fonts.ready.then(() => { const t0 = performance.now(); requestAnimationFrame(function f(n) { render((n - t0) / 1000 % DUR); requestAnimationFrame(f); }); });
