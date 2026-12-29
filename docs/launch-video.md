# Kyro launch video: 30-second production package

**Format:** 30 s, 1920×1080 (16:9) master, 60 fps so cursor motion looks like a screen capture. 1080×1080 cut from the same master.
**Platform:** X, in a mobile feed, muted by default.
**Tagline:** The universal data oracle for Robinhood Chain agents.

> **Before you edit:** all data here is demo data. Items in `[BRACKETS]` must be replaced with real product values. Tool names, response fields and Kyro screens are proposed, so match them to the shipped product. If any shot isn't a real capture, keep the **"Simulated demo"** tag on screen (section 9).

> **Built version:** the rendered video is in `video/final/`, with source in `video/`. It differs from this plan in four ways: screen zoom is used only in Shot 2, there is no voiceover, the end card types "Point your agent at Kyro" instead of a URL, and it ends on the end card rather than an empty desktop.

---

## 1. Concept

One desktop, one take, one line. An agent chokes on feeds that don't agree, so the operator opens Kyro. Its window is split by a single horizontal divider: **the Line**. Above it, raw data sits crooked, in mismatched type. The cursor grabs the Line and drags it up through the mess, and everything it passes snaps into one clean JSON object below. The clean data is still black at that point, because **blue has to be earned**: a value turns Kyro blue only after its checks pass. By the last frame the desktop has gone from crooked and rust-colored to straight and blue, so the story works with no sound and no explanation.

---

## 2. Script

| Time | On the computer screen | Cursor / typing | On-screen text | Voiceover (optional) | Sound (optional) |
|---|---|---|---|---|---|
| **0:00–0:02.5** <br>Shot 1 | Agent console is already running. Four raw windows pop open over it, slightly crooked: `earnings.csv`, `news.xml`, `quote API`, `DEX pool`. | Cursor moves toward the console, then stops as windows cover it. | **This agent just read<br>4 broken feeds.** | This agent just read four feeds. | Four dry window pops |
| **0:02.5–0:05** <br>Shot 2 | Console jumps to front. Three lines land: `ERR csv: bad delimiter`, `ERR price 101.20 vs 101350000`, `ERR quote stale: 47m`. Then `HALT: no trade`. | Cursor clicks the console and circles `101350000` once. | **Wrong decimals. Stale price.<br>Agent stopped.** | None of them agree. So it stops. | Three low ticks, then the room tone cuts out |
| **0:05–0:08** <br>Shot 3 | Kyro window opens. Raw tiles dock above the Line in two groups: **Web2** (CSV, XML, quote API) on the left, **Robinhood Chain** (stock token, DEX pool, wallet) on the right. | Types `kyro normalize DEMO` and presses Enter. | **Kyro reads all of it.<br>Web2 + onchain.** | Now Kyro reads them. | Soft keystrokes, one Enter |
| **0:08–0:12** <br>Shot 4, **hero** | The Line sweeps up through the tiles. Each value it touches straightens, changes to the clean typeface and drops into its JSON row. Six rows, all black. | Grabs the Line and drags it up in one steady 2.5 s pull. Releases at 0:11. | **Messy in.<br>One schema out.** | Files, APIs, pools, wallets: one schema. | Six clicks in sequence, then one solid snap |
| **0:12–0:18** <br>Shot 5 | Three check rows run. **Decimals** passes. **Staleness** fails at `47m`, refetches, then passes at `2s`; the quote changes `101.20` → `101.32`. **Schema** passes. JSON turns blue row by row. | Hovers the failed Staleness row while it refetches, then moves away. | 0:12 **Checked before<br>your agent acts.**<br>0:15 **Decimals. Staleness.<br>Schema. Verified.** | It checks decimals, freshness and structure before the agent acts. | Click, low tick, click, click |
| **0:18–0:21** <br>Shot 6 | Agent console returns. The agent makes its own MCP call: `kyro.snapshot("DEMO")` → `402 Payment Required` → `pay [PRICE] USDG` → `signed`. | Operator clicks **Resume agent**, then leaves the mouse still. The agent types. | **Pay per call.<br>x402 + MCP.** | The agent pays for one call, | One button click, quick machine keystrokes |
| **0:21–0:24** <br>Shot 7 | `200 OK` lands with the blue JSON, `issued_at`, `signature` and `receipt`. A receipt panel slides out beside it. | Cursor clicks the `receipt` hash. | **Signed. Timestamped.<br>Onchain receipt.** | and gets back signed, timestamped data with an onchain receipt. | Paper-like slide, one click |
| **0:24–0:27** <br>Shot 8 | Kyro dashboard. One new row enters the call feed at the top, with the same receipt hash as Shot 7. Metric tiles are placeholders. | Switches window, then hovers the new row. | **Every paid call.<br>On the record.** | *(pause)* | Window switch, one tick |
| **0:27–0:30** <br>Shot 9 | Windows minimize. Only the Line stays, blue, across a clean desktop. Text sits on it. | Types the URL into a plain field. Caret blinks. | **Web2 + Robinhood Chain.<br>One verified language.**<br>Kyro · `[URL]` | Kyro. Web2 and Robinhood Chain, in one verified language. | Short typing, final snap, silence |

**Loop:** end with 6 frames of the empty desktop, matching the desktop behind Shot 1, so the replay feels continuous.

**Why a preview, then a paid call:** in x402, payment comes *before* the data is delivered. Shots 3–5 are therefore the operator previewing in Kyro, and Shots 6–7 are the agent's own paid call. If Kyro has no preview mode, title the Shot 3–5 window `call trace (replay)`.

---

## 3. Screen design

### Desktop layout (1920×1080)

Everything essential sits in the center 1080 px, so both crops come from one recording.

| Zone | Position | Contents |
|---|---|---|
| Menu bar | y 0–44, full width | `Kyro desk` on the left, clock on the right, "Simulated demo" tag at center if needed |
| Main stage | x 440–1480, y 64–830 | Active window: agent console, Kyro, receipt or dashboard |
| The Line | x 440–1480, 6 px thick | Starts at y 820, dragged up to y 420 |
| Caption bar | x 440–1480, y 850–1030 | On-screen text, styled as a docked notes window |
| Side gutters | x 24–420 and 1500–1896 | Low-priority detail: file list on the left, event log on the right |

- **1:1 crop:** crop x 420–1500 at full height. Side gutters disappear and no story content is lost. No reframing or resizing is needed.
- **X player controls:** they can cover the bottom edge, so keep the last 50 px empty.
- **Zoom:** the only camera move is the operating system's own screen zoom (100% → 140%, following the cursor). Use it in Shots 2, 5 and 7.

### Windows

- Square corners, 2 px ink outline, no shadows, no blur, no traffic-light buttons. A small filled square marks the focused window.
- **Raw windows** are rotated 1–3° and overlap. **Kyro windows** are always straight and aligned to a 40 px grid.
- Use generic text labels for sources (`DEX pool`, `stock token`). No third-party logos.

### Color

| Role | Hex | Rule |
|---|---|---|
| Desktop | `#E9E7DF` | Warm paper. Stands out from the usual dark crypto demo |
| Window | `#FBFAF6` | All windows |
| Ink | `#15161A` | Text and outlines, and clean data that hasn't been checked |
| Raw rust | `#8F4A14` | Unprocessed data only |
| Error red | `#C4261D` | Failed checks, always with the word `ERR` or `STALE` |
| **Kyro blue** | `#2B3BFF` | **Verified data, the Line, and nothing else** |

**No green anywhere.** This keeps clear of Robinhood's look, and rust versus blue is easier to tell apart with red-green color blindness. Always pair blue with the word `VERIFIED`, so color never carries the meaning alone.

### Typography

- **Captions and UI labels:** Space Grotesk Bold, 68 px. Two lines maximum, about 27 characters each.
- **Clean data and terminal:** JetBrains Mono, 44 px for anything that must be read, 24 px for background texture.
- **Raw data:** each source gets its own mismatched face (Courier, Times, Arial). It looks inconsistent because it is.
- On a phone about 390 pt wide, 68 px reads at roughly 14 pt and 44 px at roughly 9 pt.

### How messy data becomes clean JSON

| Source | Raw (above the Line) | Problem | Clean (below the Line) |
|---|---|---|---|
| Stock token | `sym: demo_tkn` | Different name | `"asset": "DEMO"` |
| Quote API | `"px": "101.20"`, 47 min old | Stale, unlabeled unit | `"quote_usd": "101.20"` |
| DEX pool | `101350000` | 6-decimal integer | `"pool_usdg": "101.35"` |
| Wallet | `2500000000000000000` | 18-decimal integer | `"wallet_units": "2.5"` |
| Filing CSV | `DEMO;Q3;"1.204,50"` | Semicolons, EU decimals | `"revenue_musd": "1204.50"` |
| News XML | `29 Dec 26 14:02 EST` | Local date format | `"news_at": "2026-12-29T19:02:00Z"` |

`DEMO` is a made-up ticker. The sources are messy but complete, because no tool can honestly restore missing data.

**Snap timing, per value (about 400 ms):**
1. The Line touches the value, which freezes for 2 frames.
2. Rotation goes to 0° and the typeface switches to JetBrains Mono (120 ms).
3. Extra characters fall away: `101350000` becomes `101.35` (120 ms).
4. The value drops into its JSON row with a hard stop and no bounce (120 ms). Color goes rust → ink.
5. In Shot 5, ink → blue once its checks pass.

---

## 4. On-screen text

| Time | Line 1 | Line 2 |
|---|---|---|
| 0:00–0:02.5 | This agent just read | 4 broken feeds. |
| 0:02.5–0:05 | Wrong decimals. Stale price. | Agent stopped. |
| 0:05–0:08 | Kyro reads all of it. | Web2 + onchain. |
| 0:08–0:12 | Messy in. | One schema out. |
| 0:12–0:15 | Checked before | your agent acts. |
| 0:15–0:18 | Decimals. Staleness. | Schema. Verified. |
| 0:18–0:21 | Pay per call. | x402 + MCP. |
| 0:21–0:24 | Signed. Timestamped. | Onchain receipt. |
| 0:24–0:27 | Every paid call. | On the record. |
| 0:27–0:30 | Web2 + Robinhood Chain. | One verified language. |

**End card, smaller text:** `Kyro` · `Point your agent at [URL]` · `Not affiliated with or endorsed by Robinhood.`

Captions cut in on the first frame of each shot. No typing effect on captions; it costs reading time.

---

## 5. Voiceover and muted version

### Optional voiceover (58 words)

> This agent just read four feeds. None of them agree. So it stops.
>
> Now Kyro reads them. Files, APIs, pools, wallets: one schema.
>
> It checks decimals, freshness and structure before the agent acts.
>
> The agent pays for one call, and gets back signed, timestamped data with an onchain receipt.
>
> Kyro. Web2 and Robinhood Chain, in one verified language.

**Delivery:** calm and close to the mic, like someone narrating their own screen. No trailer voice.

### Muted-first version (default upload)

Use the section 4 captions alone, with these three changes:

1. Hold the `HALT: no trade` line for a full second with nothing else moving.
2. During the Line drag, dim everything outside the Kyro window to 60%.
3. In Shot 5, show the words `STALE` → `REFETCH` → `VERIFIED` at 44 px or larger.

**Test:** watch once on a phone at arm's length with the sound off. The viewer should be able to say what broke, what Kyro did, and how the agent paid.

---

## 6. AI video prompts

**Recommended workflow:** AI video tools often garble small text. Use the clips for window motion and cursor feel, then overlay real UI and captions in the editor. For Shots 4, 5, 7 and 8, real screen capture or a motion-design build is the better choice. If your tool's shortest clip is longer than the shot, generate that and trim.

### Style prefix: paste before every prompt

```text
Direct screen recording of a computer desktop, flat and front-on, filling the whole frame, 16:9, 60 fps. No monitor, no room, no person. Custom minimal desktop: warm paper background #E9E7DF, off-white windows with square corners and thin black outlines, no shadows. Real-time pace, natural mouse movement with small pauses. Key action stays in the center square of the frame. Leave the bottom fifth empty for captions. Only the quoted text is legible; all other text is simple plain bars.
```

### Avoid list: paste into the negative prompt

```text
logos, brand marks, feathers, green interface, real company names, human faces, hands, monitor bezel, desk, camera shake, 3D perspective, depth of field, lens flare, glow, neon, holograms, particles, coins, rockets, price charts going up, garbled text, misspelled words, flickering text, morphing windows
```

### Shot 1: messy sources (2.5 s)

```text
Subject: an agent console window in the center of the desktop, lines scrolling. Four small data windows pop open over it one after another, each tilted by one to three degrees and overlapping, with rust-brown contents in mismatched typefaces. Window titles: "earnings.csv", "news.xml", "quote API", "DEX pool". Camera: locked. UI motion: windows appear instantly, about 0.4 seconds apart; the cursor heads for the console and stops when it gets covered. Duration: 2.5 seconds.
```

### Shot 2: agent error (2.5 s)

```text
Subject: the agent console jumps in front of the messy windows. Three red error lines appear one by one, then a final bold line: "HALT: no trade". One large number, "101350000", is visible in the middle line. Camera: smooth operating-system screen zoom from 100 to 140 percent toward the console. UI motion: the cursor clicks the window, circles the number once, then everything freezes. Duration: 2.5 seconds.
```

### Shot 3: calling Kyro (3 s)

```text
Subject: a wide, perfectly straight window titled "Kyro" opens in the center. A command, "kyro normalize DEMO", is typed at human speed and entered. Six tilted rust-brown tiles fly in and dock in the upper area in two groups labeled "Web2" on the left and "Robinhood Chain" on the right. A thick horizontal blue divider #2B3BFF rests at the bottom of the window. Camera: locked. UI motion: typing, then tiles docking in quick sequence. Duration: 3 seconds.
```

### Shot 4: the Line, hero shot (4 s)

```text
Subject: the Kyro window with six tilted rust-brown data tiles above a thick horizontal blue divider. The mouse cursor grabs the divider and drags it steadily upward through the tiles. Each tile it touches straightens instantly, turns black, and drops into a neat, evenly spaced row in a clean JSON panel below the divider. Ends with six aligned black rows and no tiles left. Camera: locked. UI motion: one continuous 2.5-second drag, sharp mechanical snaps with no bounce, then a one-second hold. Duration: 4 seconds.
```

### Shot 5: validation (6 s)

```text
Subject: a clean JSON panel of six black rows with a three-row checklist above it: "Decimals", "Staleness", "Schema". Decimals changes to "VERIFIED" in blue #2B3BFF. Staleness turns red and reads "STALE", then "REFETCH", then "VERIFIED" in blue. Schema changes to "VERIFIED" in blue. The JSON rows then turn blue from top to bottom. Camera: gentle screen zoom to 140 percent on the checklist, back to 100 percent for the last second. UI motion: the cursor hovers over the Staleness row while it refetches. Duration: 6 seconds.
```

### Shot 6: x402 payment over MCP (3 s)

```text
Subject: the agent console in the center, clean and straight. The cursor clicks a square button, "Resume agent". The console then types by itself, faster than a human, adding four lines in sequence: "kyro.snapshot", "402 Payment Required", "pay USDG", "signed". Camera: locked. UI motion: after the click the cursor stays completely still while lines appear. Duration: 3 seconds.
```

### Shot 7: signed response and receipt (3 s)

```text
Subject: the agent console shows "200 OK" and a compact block of blue #2B3BFF JSON rows. Below are three labeled rows: "issued_at", "signature", "receipt". The cursor clicks the receipt row and a narrow panel titled "Receipt" slides out from the right edge of the console, straight and aligned. Camera: slight screen zoom following the cursor. UI motion: one click, one quick linear slide. Duration: 3 seconds.
```

### Shot 8: dashboard (3 s)

```text
Subject: a simple dashboard window titled "Kyro". Three metric tiles at the top contain only the word "PLACEHOLDER". Below is a table of calls drawn as plain bars. One new row, highlighted in blue #2B3BFF, enters at the top and pushes the others down one step. Camera: locked. UI motion: the window comes to the front, the new row arrives, the cursor hovers over it. No charts, no numbers. Duration: 3 seconds.
```

### Shot 9: end card (3 s)

```text
Subject: all windows minimize at once, leaving an empty warm paper desktop with one thin horizontal blue line #2B3BFF across the center. A plain text field with a blinking caret sits just below the line. Large empty space above the line for a title added later. Camera: locked. UI motion: fast minimize in the first half second, then stillness except the caret. Duration: 3 seconds.
```

---

## 7. Sound direction

Sound is an extra. Nothing in the story depends on it.

- **Bed:** very quiet room tone, like a real desk recording. No music, no risers, no bass drops.
- **Human input:** soft, low-profile keyboard and a dry mouse click.
- **Agent input:** the same keys, faster and perfectly even, so you can hear who is typing.
- **Errors:** a short, low wooden tick. No alarm.
- **Signature sound:** one solid snap, like a drawer closing. Use it exactly twice: when the Line finishes (0:11) and on the end card (about 0:29).
- **Silence:** cut the room tone for half a second at `HALT: no trade`.
- **Mix:** voiceover on top, UI sounds about 12 dB below it, bed barely audible. With no voiceover, leave the UI sounds at the same level.
- **Sync:** place every sound on the exact frame of its visual event.

---

## 8. X post captions

**Main**

```text
AI agents don't break on strategy. They break on data.

Meet Kyro: CSVs, filings, APIs, DEX pools and wallets in. One clean, checked schema out.

Pay per call over x402 and MCP. Signed responses, onchain receipts.

[URL]
```

**Alternate 1: the bug**

```text
101.20 or 101350000?

Same stock token. Two feeds. One very confused agent.

Kyro turns Web2 and Robinhood Chain data into one verified format before your agent acts on it.

[URL]
```

**Alternate 2: for builders**

```text
Stop writing parsers for your trading agent.

One Kyro call: Web2 feeds + Robinhood Chain state, normalized, checked for decimals and staleness, signed and timestamped.

No subscription. Pay per call with x402.

[URL]
```

**First reply**

```text
What "verified" means: decimals, staleness and schema passed Kyro's checks. It is not a price guarantee or trading advice.

Independent project. Not affiliated with or endorsed by Robinhood.
```

**Alt text**

```text
Screen recording of a desktop. An agent stops on mismatched data. Kyro converts the feeds into one JSON schema, checks it, and the agent pays for a signed response with an onchain receipt.
```

---

## 9. Accuracy rules

### Never show or say

- Invented user counts, call volume, revenue, uptime, latency or accuracy figures.
- Invented partners, integrations, customers or audits.
- Token price, returns, yield, or buybacks presented as a benefit to holders. **This cut leaves out the token entirely**, including staking and buybacks. Cover those in a separate post.
- Trading profit, or a trade that "wins". The agent only resumes work.
- Robinhood's logo, feather, green, app screens, or any wording that suggests endorsement. Use "Robinhood Chain" only as the network's name.

### Placeholders to replace with real footage

| Placeholder | Shot | Replace with |
|---|---|---|
| Tool names and commands | 3, 6 | Exact names from the shipped API and MCP server |
| JSON field names | 4, 5, 7 | The real canonical schema |
| Refetch on stale data | 5 | Real behavior. If Kyro rejects stale data instead, show `STALE → REJECTED` and change the ending |
| `[PRICE]` in USDG | 6 | The real price and the payment asset actually supported |
| Signature, timestamp, receipt hash | 7, 8 | One real call, with the same hash in both shots |
| Dashboard metrics | 8 | Live values, or leave them reading `PLACEHOLDER` |
| `[URL]` | 9, posts | Final public link |

### Wording checks

- **"Verified"** means the data passed decimals, staleness and schema checks. It doesn't mean the source was right.
- **"Onchain receipt"** proves whatever the transaction records. If it only records payment, don't imply it proves the data. Claim that only if a hash of the response is stored onchain.
- **"Live"** may be used only once the API, MCP server and dashboard are publicly reachable.
- **"No subscription"** (Alternate 2) must match real pricing.
- **DEX names:** name a DEX in the post or video only if that adapter works at launch.
- **Simulated footage:** if any shot is AI-generated or mocked up, show "Simulated demo" for that whole shot. Don't call the video a live recording.

### Technical details used here

- x402 v2 uses the `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE` and `PAYMENT-RESPONSE` headers ([specification](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md)). Use these if headers are visible.
- Robinhood Chain mainnet is chain ID 4663 ([Bitquery docs](https://docs.bitquery.io/docs/blockchain/robinhood/robinhood-chain-rpc-chain-id/)).
- USDG is reported to use 6 decimals on Robinhood Chain ([vendor guide](https://agent402.tools/guides/usdg-payments-robinhood-chain)). Confirm on the token contract.
- The wallet example assumes an 18-decimal token. Read `decimals()` on the real stock token before filming.

### Final check before posting

- [ ] Every placeholder is replaced, or clearly labeled
- [ ] The receipt hash opens on a public block explorer
- [ ] The story is clear on a phone with the sound off
- [ ] The 1:1 crop loses no essential text
- [ ] No green, no third-party logos, no personal wallet details or API keys on screen
