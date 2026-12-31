# Lundenburg Kids Premium

LKP uses its SQLite schedule as the reference television timeline. A cold start at 18:31 during an event scheduled for 18:24:30 seeks 6:30 into that event. During continuous playout, EOF advances to the next piece without replaying or freezing the ending. Early running is carried forward and recovered with suitable longer or shorter published intermissions; the stored schedule remains unchanged.

The application is TypeScript. FFmpeg/ffprobe handle media. The same encoded H.264/MP2 transport stream can feed TSDuck/GNU Radio for DVB-T, a lightweight HLS relay for Internet viewing, or both. RF is never used by tests and requires an explicit acknowledgement. The configured and transmitter-level default gain is **16 dB**.

The default Raspberry Pi 5 playout profile is 1920×1080 at 30 fps and 3.8 Mb/s. FFmpeg uses the `ultrafast` x264 preset and is pinned to CPU cores 0, 1 and 3 (`video.cpuAffinity`). GNU Radio is pinned to cores 2 and 3 (`broadcast.cpuAffinity`); it cannot wait, so the encoder runs at a lower priority (`video.nice`). Everything else belongs on core 0, where the broadcast has priority: weather rendering, content acquisition, SSH logins, builds and tests. `sudo bash scripts/install-broadcast-cores.sh` makes the kernel enforce that through `broadcast.slice`; `--undo` turns it off. The same script installs the rewind: `scripts/rewind.sh "2026-12-29 18:50"` plays the schedule from that time and `scripts/rewind.sh off` returns to the live one, both without a password. The logo remains a live overlay, but LKP rasterizes the committed SVG once into a size- and opacity-specific transparent PNG cache before playout; it never renders the SVG for every programme frame.

## Documentation

| Document | Covers |
| --- | --- |
| This README | Installation, media library, catalogue and schedule, export, playout, systemd, verification |
| [INTERNET_STREAMING.md](INTERNET_STREAMING.md) | Authenticated HLS player, Tailscale Funnel, Chromecast, password rotation, lag troubleshooting |
| [WIFI_RECOVERY.md](WIFI_RECOVERY.md) | Pi Wi-Fi watchdog |
| [CHILDREN-SCHEDULING.md](CHILDREN-SCHEDULING.md) | Age-aware daytime programming |
| [NACHT.md](NACHT.md), [NACHT-DESIGN.md](NACHT-DESIGN.md) | Lundenburg Nacht evening profile and its visual language |
| [INTERMISSIONS.md](INTERMISSIONS.md) | Intermission films, seasonal continuity and the December 1–25 Christmas collection with Jeschischek |
| [ADVERTISING.md](ADVERTISING.md) | Ad inventory, seasonal tags, downloading, bumpers |
| [BROADCAST-MEDIA.md](BROADCAST-MEDIA.md) | Offline loudness normalization and DVB-T teletext |
| [WEATHER.md](WEATHER.md) | Weather programme, voices, scheduling, isolated Pi service |
| [ACQUISITION.md](ACQUISITION.md) | Automated content acquisition worker |
| [AI.md](AI.md) | ChatGPT-plan AI integration |
| [`skills/lkp-show-production`](skills/lkp-show-production/SKILL.md) | Maintained production workflow for agents and operators |
| [`docs/`](docs/) | Dated audits and reviews (historical records, not instructions) |
| [BACKLOG.md](BACKLOG.md) | Requested features not yet scheduled |

## What is implemented

- recursive media discovery with ffprobe-derived duration and stream metadata;
- `show.yaml` and episode YAML metadata with filename inference;
- persistent SQLite catalogue, schedule, and actual playout log;
- deterministic weighted scheduling, episode order, no gaps/overlaps, no adjacent repeat when another show exists, and append-only extension;
- exact current-event lookup and cold-start seek;
- live 1080p30 logo overlay, with the 01 rainbow L corner animation only at real programme transitions;
- stable service/TS/ONID and elementary-stream PID configuration;
- rolling TSDuck EIT input containing full event times and descriptions;
- sidecar and embedded subtitle discovery (`cs`, `de`, `en`), with pass-through of genuine DVB bitmap inputs;
- XLSX worksheets for Schedule, Playback Log, and Comparison;
- dry-run MPEG-TS output, diagnostics, systemd units, and automated tests;
- configurable `dvb`, `internet`, and `both` output modes from one playout source;
- an authenticated HLS player exposed through Tailscale Funnel HTTPS;
- playout stall detection with a systemd watchdog, and an elastic DVB-T buffer
  that absorbs clock drift between the Pi and the HackRF;
- configurable Lundenburg Nacht and daytime profiles sharing the catalogue,
  schedule, EPG, and continuous broadcast pipeline. See [NACHT.md](NACHT.md) and its
  [design language](NACHT-DESIGN.md).

## Installation on the Pi

Debian 13 packages supply Node.js 20, npm, FFmpeg 7, GNU Radio, and HackRF tools. TSDuck provides an official Debian 13 arm64 package from its [binary downloads](https://tsduck.io/tsduck-binaries/).

```bash
sudo apt update
sudo apt install nodejs npm ffmpeg python3-gnuradio gnuradio-dev gr-soapy hackrf

cd /home/lundenburg/lundenburg
npm ci
npm run build
npm test
```

The runtime needs `tsp` only for RF/EIT output. Catalogue, schedule, export, tests, and file-only dry runs work independently.

## Children’s age and programme clock

[Age-aware scheduling](CHILDREN-SCHEDULING.md) documents the full catalogue’s editorial age ranges, recurring programme anchors with a five-second tolerance, short-episode assemblies, next-day repeats and safe persistent age changes. Initial target age: 3; tolerance: 1 year. Rachel and Josi have a strict target-age ceiling of 5.

## Media library

Media stays outside Git on the mounted USB hard drive. The Pi default is
`/mnt/lkp-media/LKP`; override it with `LKP_MEDIA_ROOT` or `media.root` in
[config/lkp.yaml](config/lkp.yaml). The configured `mountPoint` makes diagnostics
fail closed if the drive is absent, preventing accidental writes to the Pi's SD
card. Generated programmes live below `.generated` on the same drive.

```text
/mnt/lkp-media/LKP/
  a-show/
    show.yaml
    S01E01 - Episode title.mp4
    S01E01 - Episode title.yaml
    S01E01 - Episode title.cs.srt
    S01E01 - Episode title.de.ass
```

Place one `show.yaml` at the root of each show. Nested season or download folders
inherit that metadata, so they do not become separate shows. Hidden directories,
including `.generated`, are excluded from the ordinary weighted catalogue.

Supported video containers are MKV, MP4, and MOV. `show.yaml` supports `id`, `title`, `description`, `language`, `weight`, and `enabled`. Episode YAML supports `id`, `title`, `description`, `season`, `episode`, and `enabled`. Obvious season, episode, and title data are parsed from `S01E03 - Title.mp4`; YAML only supplies or overrides what cannot be inferred. See [examples/media-library](examples/media-library) for the live catalogue’s metadata.

Add `kind: movie` to a film's `show.yaml` to exclude season/episode numbering.
Series retain source episode numbers or receive stable local catalogue numbers;
seasons remain optional. Scanning and acquisition share title cleanup and numbering
rules. `npm run lkp -- media normalize` previews existing metadata changes without
probing videos; `--write` backs up SQLite and sidecars, then updates the catalogue, episode YAML and future listing metadata without changing programme times or event IDs.
See [ACQUISITION.md](ACQUISITION.md) for numbering provenance and scheduling boundaries.

Sidecars must be UTF-8 and use the exact video stem plus `.cs.srt`, `.de.srt`, `.en.srt` (ASS is also indexed). Source files are never rewritten by the scanner.

### Ingest and editorial metadata

A source file remains immutable. Ingest now persists separate show, episode,
media-asset, subtitle-track and editorial-marker records while keeping the old
`media_items` compatibility view for existing installations. SQLite migration is
additive; it does not clear the catalogue or schedule. Episode YAML can add:

```yaml
externalIds: { imdb: tt1234567, tmdb: '12345', tvdb: '67890' }
creditsPolicy: shorten # full, shorten, skip
markers:
  - { kind: credits, startMs: 3120000, endMs: 3240000, source: manual, confidence: 1 }
breakpoints:
  - 1482400
  - { atMs: 3118700, enabled: true, reason: [manual act boundary] }
```

Embedded chapters are retained and scored during `media:scan`. Uncertain credits
are never cut automatically; provider failures become QC warnings. Inspect one
asset or the whole ingest summary with:

```bash
npm run lkp -- media show MEDIA_ID
npm run lkp -- media report
```

Optional TheIntroDB/ChaptersDB/subtitle services plug into independent ingest
adapters; the live broadcaster never contacts them. Only Czech, German and
English subtitle tracks are considered by ordinary library ingest.

### Important DVB subtitle boundary

SRT, ASS, and MP4 `mov_text` are text; DVB subtitles are bitmap display sets.
LKP prepares text tracks offline with libass and FFmpeg's native DVB encoder,
then decodes and validates the bitmap payload before publishing its cache.
Captions are never burned in.
Prepared tracks live under `/mnt/lkp-media/LKP/.generated/lkp-subtitles` and
are mapped as separate, selectable DVB streams during playout. Czech, German,
English and Slovak have stable PIDs and explicit language descriptors.
The program table lists the languages of the current programme
(`src/subtitle-track.ts`). Pieces without captions keep the list of the piece
before, with empty pages, and every set of languages has its own table version:
a TV may ignore a changed table whose version stays the same.
HD display sets advertise DVB subtitling type `0x14` (HDTV), with matching
composition/ancillary page IDs; software decoding alone is not a receiver test.
Caption regions use 16-colour/4-bit encoding for receiver compatibility, with
white glyphs, black outlines and transparency validated after decoding. The 16
entries are shades of the outline and letter edges, so that text looks smooth.
Each block of text is one region. EN 300 743 forbids regions that share a scan
line, and TVs may drop such a region, which once hid second lines. A display set
stays well below the 64 KiB PES limit; preparation fails if one does not.
All captions share one font (`assets/subtitles/fonts`, not an installed one), size
and position (`src/subtitle-style.ts`), whatever
the source file asks for. Words, line breaks, italics, times and top/bottom placement
are kept; effects and drawings are not. Original subtitle files remain unchanged.
Missing or unfinished caches do not appear on air. Caption display sets repeat once per
second, unchanged and with the same version, to support tuning and cold-start seeks. A tiny
"nothing changed" page fills the time between, blank stretches included, every
250 ms: FFmpeg holds back live picture and sound until the next subtitle packet.
Editorial content ranges seek
the original subtitle timeline, while ads/intermissions have no inherited captions.

```bash
# Build locally without replacing system packages (Pi / FFmpeg 7.1).
bash scripts/build-subtitle-renderer.sh
# Prepare available captions; sources and programme timing are unchanged.
npm run subtitles:prepare
npm run subtitles:prepare -- --id MEDIA_ID
npm run subtitles:prepare -- --weather-only
# After a renderer change: reuse text the earlier renderer already extracted,
# instead of reading every film again. Keep a copy of the old binary for this.
npm run subtitles:prepare -- --days 3 --earlier-renderer /path/to/old/render
# Before switching renderers (redeploy the content worker with them): exits 1 and lists what is still missing.
npx tsx src/subtitles-cli.ts check --days 3
```

Run preparation after new library ingest. Weather generation automatically
prepares its original-language text cues and also renders bitmap captions when
the optional converter is installed. The [DVB-T teletext workflow](BROADCAST-MEDIA.md#dvb-t-teletext)
uses the same offline preparation command for page 888. Internet HLS currently
carries video/audio only.

### Conforming media to the broadcast raster

Playout decodes, scales, frame-rate converts and re-encodes every programme
live on cores 0, 1 and 3. Upscaled sources (720p, SD) and 50/60 fps sources can starve
that encoder; the DVB-T feed then stalls and the picture freezes. The conform
job removes that work once, off-air: it re-encodes the programme video to the
channel raster (1920×1080, 30 fps, yuv420p H.264, `-tune fastdecode`) with the
same scale/pad/fps chain playout uses, so playout's own filters become
pass-through. Audio, embedded captions, cover art, chapters and metadata are
copied unchanged and keep their stream indices.

Each file is verified before anything is replaced: stream layout and codecs,
duration (±0.25 s), a full decode without errors, exact packet counts for every
copied stream, the expected frame count, and SSIM against the original at five
points. Only then is it swapped in atomically at the same path and catalogue ID
(backup link, rename and catalogue update in one SQLite transaction, with a
journal that repairs or rolls back an interrupted swap). Schedules and sidecars
are untouched; rendered DVB captions are carried to the new file identity before
the swap. A failed file keeps its original and is retried only if it changes.
1080p sources at 29.97/30 fps are already native and are skipped.
The conform job also skips downloads identified as YouTube content in the
catalogue or acquisition records. This applies to manual conform runs too.

The job runs as a systemd user unit on cores 2–3 at idle CPU and I/O priority,
pauses while the SoC is above 76 °C or playout is behind, never swaps an asset
on air or inside a 15-minute window around it, and keeps 40 GB free on the media
drive. The default queue targets 23.976, 24 and 25 fps sources with at least 720 lines of video. Eligible Bluey
files go first, then other eligible files. Within each group, files are ordered
by conversion class and next airing. Progress: `runtime/conform/status.json`; results:
`runtime/conform/history.jsonl`; log: `journalctl --user -u lkp-conform`.

```bash
npm run lkp -- media conform --dry-run           # list pending files in order
npm run lkp -- media conform --only bluey --limit 1   # one file, keep the original
bash scripts/install-conform-timer.sh            # install/enable the job (no sudo)
```

Without `--delete-originals`, replaced originals are kept under
`.generated/lkp-conform/originals/<media-id>/`. The installed job deletes each
original once its replacement is verified and installed.

## Logo

The [LKP mark](assets/logo/lkp-logo.svg) is shared by the player, printed guide and live overlay. The selected variant is 01, the rainbow L with transparent crossings. Its 92×102 px corner occasionally unwraps over 9.3 seconds at about a quarter of eligible starts, and wherever two episodes touch without an ident between them. Cold starts and mid-programme resumes are static, and LN uses a still. Full-screen intermissions and breaks suppress the live overlay.

The corner and ident share the pen in `src/branding/flow/pen.js`. In the five-second ident, Lundenburg slides into place in one motion. The ribbon arrives with Premium already printed on it and taps the s in Kids at 2.447 seconds. The final pose uses the outlined 6F artwork from `src/branding/flow/master.ts`. Short endings show that complete signature immediately, over the blurred last scene of the film.

Prewarm the overlay off air with `node --import tsx scripts/prepare-logo.ts`. Use `LKP_LOGO_BROWSER` to select a local Chromium executable. On a cache miss, playout immediately uses the static SVG. The live encoder never starts Chromium. The script checks both transparent sequences and the exact return to rest.

Off-air preparation caches a finite PNG sequence in `runtime/graphics` for the configured width, opacity and frame rate. Custom artwork stays static. The encoder reads the sequence only at programme changes and holds its final frame. The position and size in `config/lkp.yaml` are the defaults for clean pictures.

For sampled ČT, NDR, ORF, SWR and 3sat programmes, `src/logo-cover.ts` selects the original mark by catalogue ID, acquisition metadata and show. FFmpeg’s `delogo` interpolates the affected pixels from nearby picture edges after scaling and padding. The repaired area then melts into the picture through one round patch around the logo and the source mark: a light blur fades out over 46 px and a strong one sits towards the middle. A long mark makes the patch taller as well as wider. Where a file carries black bars, the bar is painted black again and the logo's light ends at the picture edge. A mark that sat on the bar moves the LKP logo fully into the picture. A faint light in the shape of the logo is applied only behind the repaired marks. The normal transparent station logo then sits over the repaired area at its configured size and opacity. This runs on the outgoing picture only and can soften fine detail. Clean overrides, unknown sources and full-screen breaks skip the repair.

Measure new marks in the padded 1920×1080 frame during the programme and credits. Check for different editions within a series. Use separate regions for separated elements, allow clear edge samples and verify pillarbox boundaries. Add a selection test and inspect the output at rest and during motion.

## Lundenburg Nacht

The imported Pi configuration enables both profiles. LN shares the station's
persistent clock schedule and MPEG-TS pipeline. Its Europe/Prague handovers are
wall-clock based, while separate age policies keep
unknown catalogue items on LKP by default. The dark navy and champagne identity,
Remotion source, pre-rendered transitions, acquisition subscriptions and guarded
activation are documented in [NACHT.md](NACHT.md).

## Catalogue and schedule

### Coming up strip

Programmes longer than 16 editorial minutes receive a live German programme
strip near their ending. Five unequal panels in the logo's red, orange, yellow,
green and blue slide in as a stack, unfold in sequence, hold for reading, fold
back together and slide left off screen. The full-width strip sits above the
bottom safe margin; programme audio continues unchanged.

The first panel shows **JETZT**, followed by **GLEICH**, **DANACH**, **SPÄTER** and
**ANSCHLIESSEND**. Titles come from the catalogue, with German season/episode
labels. The four upcoming public programmes follow the authoritative schedule,
skipping ads and hidden continuity (weather remains visible). The strip is
omitted when fewer than four future public programmes exist.

`comingUp` in `config/lkp.yaml` controls enablement, the strict duration threshold,
lead and display duration. Defaults are 16 minutes, 60 seconds before the end,
and 20 seconds on screen. Eligibility excludes embedded ads/intermissions.
For segmented programmes the strip stays in the final content/credits run; if
necessary it starts later, or is omitted when that run is too short. Restarts
resume the correct animation phase; an already finished strip is not replayed.
Text is drawn once per encoder into five finite colour sources, then moved by
the existing FFmpeg compositor. No extra media assets or schedule rows are needed.

An interactive preview with sample German titles can be created locally:

```bash
npm run coming-up:preview
# Open runtime/coming-up-preview/index.html in a browser.
```

This only writes a standalone preview page; it does not access the schedule or
start playout. Deploying the code/config and restarting production are separate
operations.

Future events may contain an immutable playout plan: content ranges, shortened
credits, WERBUNG bumper, one or two ads, an LKP intermission, and resumed content.
Only programmes longer than 35 editorial minutes qualify, and only every other
ordinary programme is eligible. Enabled low-confidence markers are accepted; timed fallback points are used
when preferred editorial markers are missing. A ready ad and a rendered bumper
are required before inserting any ad block. Existing future rows are migrated
only by an explicit backup-first operation:

```bash
npm run lkp -- schedule replan
```

```bash
npm run media:scan
npm run schedule:generate
npm run schedule:show

# Ask what is on, including seek offset:
npm run lkp -- schedule show --at '2026-12-24T18:35:00'

# Safely append to a two-year horizon:
npm run schedule:generate -- --days 730

# Destructive, deterministic rebuild (normally avoid):
npm run schedule:generate -- --force --from 2026-10-01
```

Times entered without an offset are interpreted in `Europe/Prague`. SQLite stores unambiguous UTC epoch milliseconds. Existing entries never move during normal extension; the configured seed affects only deterministic selection.

The default horizon is 365 days and DVB EPG window is seven days. Generate/inspect EIT source with:

```bash
npm run lkp -- epg generate
less runtime/epg.xml
```

TSDuck `eitinject` reorganizes those events into actual present/following and schedule EIT at runtime. EPG strings are bounded by DVB encoded-byte limits; longer descriptions are split across numbered extended-event descriptors. Validate the actual feed with `tstabcomp runtime/epg.xml -o /tmp/lkp-epg.bin`. A running older broadcaster can retain an invalid generator until it exits; `npm run lkp -- epg watch --until-pid BROADCAST_PID` keeps its feed valid without restarting video or RF and exits with that process.

## Automated content acquisition

The independent acquisition worker shares the authoritative catalogue, indexes
existing media first, applies bounded toddler-programme subscriptions, and ingests
manual incoming files without prompts. It uses low-priority resource limits and
regenerates only safe future scheduling without restarting playout. See
[ACQUISITION.md](ACQUISITION.md) for policy, deployment, commands and limitations.

## Advertising

Advertising inventory, seasonal tags, YouTube download setup and the animated
bumpers are documented in [ADVERTISING.md](ADVERTISING.md).

## Export

```bash
npm run schedule:export
npm run schedule:export -- --from 2026-10-01 --to 2026-10-31 --output runtime/october.xlsx
```

Excel dates/times are real cells displayed in Prague civil time. Headers are frozen and filtered.

For a printable television magazine, export a seven-day **A3 portrait PDF**:

```bash
npm run schedule:pdf
npm run schedule:pdf -- --week 2026-10-26 --output runtime/lkp-week-44.pdf
```

`--week` selects the Monday–Sunday week containing that date, in Europe/Prague.
Each column runs from the configured morning handover (normally 06:00) to the
following morning; `+` marks times after midnight. Seven coloured day columns
give LKP the main space, with a separate navy-and-champagne LN heading and compact
night listings below. Every public programme is included; ads and continuity
are omitted just as in the Excel guide. Minute times are displayed without
changing the authoritative schedule.

Coloured headings and highlighted programme rows use white text throughout.
Compact `(season/episode)` or `(episode)` labels show the stored catalogue
numbers, including every episode in an assembled block. Consecutive episodes
are compressed to ranges; nonconsecutive episodes stay in playback order.
Films have no episode label. A small boxed **UT** icon marks programmes with
listed subtitles; the legend is printed at the foot of the page. The bundled
DejaVu Sans Condensed keeps the numbered listings readable on the same page.
Consecutive airings of the same show are consistently grouped into one row,
using the first start time and all episode numbers in playback order, whether
the underlying schedule uses assembled blocks or individual events. Other shows,
gaps and profile/day boundaries separate groups. A `UT*` marker means subtitles
are listed for only part of that group. Daily picture highlights retain their
exact scheduled start time. Grouping changes the printed guide only.

Each day highlights a scheduled children's show, choosing different shows across
the week whenever the catalogue allows. Feature pictures are extracted from the
actual programme videos with FFmpeg and cached under `runtime/weekly-guide`.
Short descriptions omit cast and crew. Optional `--artwork /path/to/pictures`
uses `show-id.jpg` or `show-id.png` instead. Unavailable pictures produce a title
card and a warning. Missing days are labelled as unpublished.

The command opens SQLite **read-only**, needs FFmpeg and Chromium, and makes no
network or speech-provider requests. Set `LKP_GUIDE_BROWSER` or pass `--browser`
to select a browser. It writes a self-contained HTML preview and a PNG alongside
the PDF, checks that all rows fit before replacing a previous PDF, and never
starts playout or changes the schedule. Print on A3 at 100% for readable text.

## Playout and diagnostics

Select the output without changing code in `config/lkp.yaml`:

```yaml
broadcast:
  mode: internet # dvb, internet, or both
```

All modes use one programme clock and one H.264 encoder. Internet output copies
that video bitstream and converts only the small MP2 audio stream to browser-safe
AAC. `dvb` and `both` require the RF acknowledgement; `internet` does not.

In `both` mode the two outputs are coupled: one paced stream feeds both, so if
either output stops accepting data, both stall, and if either output process
exits, playout stops and systemd restarts the whole service (which also clears
the HLS window). Choose `dvb` or `internet` when only one is needed.

Run diagnostics first:

```bash
npm run doctor
npm run doctor -- --rf
```

File-only preview (no RF):

```bash
npm run broadcast:start -- --dry-run --max-seconds 15 --output runtime/preview.ts
ffprobe runtime/preview.ts
```

Long-running dry-run omits `--once`.

### How continuous playout behaves

- **Cold start.** The service finds the stored current event, seeks by
  `now - startsAt`, and shows a static logo. Later scheduled boundaries get the
  logo transition animation.
- **Pacing.** Transport leaves the process at the configured mux rate in every
  mode, including dry runs.
- **Preparation.** The next programme or editorial segment starts encoding as
  soon as the current piece starts, held in a bounded memory buffer until the
  switch. Prepared transport timestamps are shifted at acquisition to match the
  actual handoff time, and transport continuity counters stay continuous across
  encoders.
- **End of file.** A clean EOF advances immediately, without holding the final
  frame or reopening the same item.
- **Timing recovery.** The order of the schedule leads, not the clock. A late
  programme plays to its end, and the next one starts at its beginning with the
  encoder that is already waiting. Early running can replace an upcoming short
  intermission with a whole, season-appropriate longer published clip; late
  running can use a shorter one, shorten a gap, or leave out an ident that is no
  longer than the delay. Programmes, ads and trailers are never cut for timing. If
  nothing fits, the difference carries forward, also over the change between LKP
  and LN (`src/continuity.ts`). Only from 60 seconds late does playout leave out
  whole breaks, and if that is not enough, join the schedule at the clock, as it
  does after a restart. A piece that still runs 60 seconds after its planned end,
  or 10 seconds after the change of channel, is stopped.
- **Stall detection.** If no transport leaves the process for 20 seconds, playout
  decides which side is stuck. A silent encoder (for example a read blocked on
  the media drive) is killed and recorded as a failed attempt, and playout
  continues as after any encoder failure. Outputs that stop accepting data
  (TSDuck, the HackRF transmitter or the HLS relay) cannot be fixed in place, so
  the service exits and systemd restarts it. In Internet modes the HLS playlist
  must also keep updating while transport flows (45 s limit).
- **systemd watchdog.** Once transport first flows, playout arms a 90-second
  systemd watchdog (`LKP_WATCHDOG_SECONDS` in `/etc/lkp.env`; `0` disables it)
  and feeds it only while output keeps flowing. A wedged process is therefore
  restarted even if the in-process checks cannot run. Startup work is never
  judged by it, and it is inactive outside systemd.
- **DVB-T clock drift.** The Pi paces the stream on its own clock, while the
  HackRF consumes it on its crystal, which can differ by tens of ppm. The
  transmitter reads the FIFO into an elastic buffer, about 3 s by default
  (`--elastic-target-ms`), that the HackRF clock pulls from. It inserts null
  packets when the backlog runs low and removes input null packets when it
  grows, at most two a second. Programme packets are never removed or rewritten.
  The buffer also hides pauses of playout: after one, playout sends up to 5 s
  at 1.2 times real time, also into the next piece, and that refills the reserve.
  If a pause is longer than the reserve, null packets keep a valid carrier on air
  and content resumes once 0.25 s is buffered. Ten seconds after a start it drops
  what piled up while the HackRF was opening (`settledPackets`). `lowestMs` is
  the smallest reserve since the last report. Once a minute the transmitter logs `DVB-T elastic buffer` with its
  level and counters; an `underruns` increase is logged as a warning.

### Status and logs

- Live signed timing (positive lead means ahead), the current piece and
  next-piece readiness update once per second in `runtime/playout-status.json`.
  Read them with `npm run lkp -- broadcast status --watch`, the authenticated
  player's timing line, or `/api/playout` (JSON). Stale status is reported
  explicitly. Dry runs use a separate preview status file.
- Each actual attempt, its initial seek and its result are stored in
  `playback_log`, including stall failures.

For debugging, shift the broadcast clock into the past. Hours and minutes may be used separately or together; the stored schedule is not changed. Programme boundaries remain aligned with real playback time. A dry-run leaves the live EPG on its normal clock; an RF run shifts its generated EPG to match the replay:

```bash
npm run broadcast:start -- --dry-run --past-hours 2 --past-minutes 30 --max-seconds 15 --output runtime/past-preview.ts
```

RF is regulated spectrum. Only after checking local rules, load, transport analysis, and a shielded/short-range setup:

```bash
npm run broadcast:start -- --rf --i-understand-rf
```

Override the configured HackRF TX gain for one run (valid range: 0–30 dB):

```bash
npm run broadcast:start -- --rf --i-understand-rf --gain 18
```

The command above starts the continuous TSDuck/GNU Radio pipeline with an explicit **18 dB** override; without `--gain`, the configured default is **16 dB** (14 dB visibly degraded the farthest receiver in the November 2026 test). Stop with Ctrl-C. The unit keeps stable IDs and PIDs while child FFmpeg processes change at authoritative boundaries.

## systemd

The supplied units supervise playout (`lkp.service`), the authenticated local
player (`lkp-internet.service`), and public HTTPS ingress (`lkp-funnel.service`).
Generate the stream password on the host and keep it out of Git (see
[password rotation](INTERNET_STREAMING.md#rotate-the-stream-password)):

```bash
sudo cp deploy/lkp.env.example /etc/lkp.env
sudo cp deploy/lkp-stream.env.example /etc/lkp-stream.env
sudo chmod 600 /etc/lkp-stream.env
sudo cp deploy/systemd/lkp.service /etc/systemd/system/lkp.service
sudo cp deploy/systemd/lkp-internet.service /etc/systemd/system/lkp-internet.service
sudo cp deploy/systemd/lkp-funnel.service /etc/systemd/system/lkp-funnel.service
sudo install -D -m 644 deploy/systemd/lkp.service.d/media-mount.conf /etc/systemd/system/lkp.service.d/media-mount.conf
sudo cp deploy/systemd/lkp.target /etc/systemd/system/lkp.target
sudo systemctl daemon-reload
sudo systemctl enable --now lkp-internet.service lkp.service lkp-funnel.service lkp.target

journalctl -u lkp.service -u lkp-internet.service -u lkp-funnel.service -f
```

The player binds only to `127.0.0.1`; Tailscale Funnel is the public TLS
boundary. HTTP Basic authentication is enforced before the HTML, schedule API,
HLS playlist, and every media segment. Review `/etc/lkp.env`, especially the RF
acknowledgement and 16 dB gain, before enabling a mode containing DVB-T. Services
restart after failure and terminate supervised children cleanly on stop.
Enabled units start on boot, so playout resumes after a power cut; the
`media-mount.conf` drop-in orders playout after the media drive's mount and its
NTFS repair (see [ACQUISITION.md](ACQUISITION.md)).
`lkp.service` sets `NotifyAccess=all` for the playout watchdog described above;
reinstall the unit and run `sudo systemctl daemon-reload` after updating it. The
transmitter, TSDuck and FFmpeg run as children of `lkp.service` and log to its
journal. See [`INTERNET_STREAMING.md`](INTERNET_STREAMING.md) for installation,
checks and troubleshooting.

## Verification

```bash
npm run check
npm test
python3 -m unittest discover -s test -p 'test_*.py'
ffprobe runtime/preview.ts
tsp -I file runtime/preview.ts -P analyze -O drop
tsp -I file runtime/preview.ts -P eit --summary --epg-dump -O drop
```

Automated coverage includes determinism, persistence, extension, episode order, no gaps/overlaps, exact programme boundaries, cold-start seek inputs, Prague DST transitions, EPG values, filename parsing, logo animation endpoints, encoder stall recovery, the systemd watchdog, web-player error handling, and the DVB-T elastic buffer under simulated clock drift. Where GNU Radio is installed (the Pi), `test/test_elastic_ts_gnuradio.py` also runs the elastic block and the full modulator chain in real flowgraphs with a null sink instead of the HackRF. RF output itself still needs a HackRF.

Real-TV verification remains mandatory before unattended RF operation: tune persistence, H.264 decode/load, logo animation, p/f and future EPG, descriptions, prepared bitmap subtitles, restart seeking, and programme transitions all need observation on the target set.

## Layout

Broadcast path:

- `src/playout.ts` — wall-clock supervisor, encoder queue, FFmpeg/TSDuck/HLS orchestration, stall detection
- `src/playout-watchdog.ts` — output heartbeat and systemd watchdog
- `src/playout-status.ts` — `runtime/playout-status.json` writer and reader
- `src/transport.ts` — constant-rate MPEG-TS pacer and continuity counters
- `src/continuity.ts` — timing-recovery intermissions and transport clock shifting
- `src/runtime-recovery.ts` — playable fallback content after failures
- `src/logo.ts`, `src/coming-up.ts`, `src/subtitles.ts` — overlays and subtitle tracks
- `src/epg.ts`, `src/epg-refresh.ts` — rolling TSDuck EIT event XML
- `scripts/transmit.py` — GNU Radio/HackRF DVB-T transmitter
- `scripts/elastic_ts.py` — elastic transport buffer between the playout FIFO and the modulator

Internet player:

- `src/internet.ts` — authenticated loopback web server (entry point of `lkp-internet.service`)
- `src/internet-guard.ts` — turns request errors into 500 responses instead of crashes
- `src/internet-hls.ts` — playlist and segment delivery with ranges and backpressure
- `src/internet-cast.ts`, `src/internet-cast-player.ts` — signed Chromecast capabilities and sender
- `src/internet-player.ts`, `src/internet-health.ts` — browser player and playback diagnostics

Catalogue and schedule:

- `src/media.ts` — discovery, metadata, ffprobe, subtitles
- `src/database.ts` — SQLite persistence boundary
- `src/schedule.ts`, `src/children-schedule.ts`, `src/channel-schedule.ts` — scheduling
- `src/export.ts`, `src/weekly-guide.ts` — XLSX and printed guide export
- `src/doctor.ts`, `src/cli.ts` — diagnostics and command line

Elsewhere:

- `deploy/systemd` — production service, timer and target definitions
- `deploy/*.env.example` — templates for root-owned environment files
- `data` and `runtime` — ignored mutable state

## Weather show

The weather programme, its voices, scheduling and isolated Pi service are
documented in [WEATHER.md](WEATHER.md).
