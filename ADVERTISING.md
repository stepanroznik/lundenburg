# LKP advertising

LKP plays short German TV spots in natural programme breaks. This document
covers the inventory, seasonal restrictions, downloading, and the animated
bumpers that introduce each break. Break placement policy is configured under
`advertising` in `config/lkp.yaml`.

## Inventory

Advertising commands use the `ads:*` prefix, matching the other `area:action`
npm scripts. List the inventory or add one German TV spot with:

```bash
npm run ads:list
npm run ads:add -- 'https://www.youtube.com/watch?v=VIDEO_ID'
# Optional metadata:
npm run ads:add -- 'https://www.youtube.com/watch?v=VIDEO_ID' --advertiser 'Brand' --language de
# Annual Christmas window, December 1–25 inclusive in Europe/Prague:
npm run ads:add -- 'https://www.youtube.com/watch?v=VIDEO_ID' --tag christmas
# Annual summer window, June 1–August 31 inclusive in Europe/Prague:
npm run ads:add -- 'https://www.youtube.com/watch?v=VIDEO_ID' --tag summer
```

The list includes enabled and disabled spots with IDs, durations, languages and
titles. `npm run add-ad -- URL` remains available as a compatibility alias.
Use `npm run` to see all shortcuts and `npm run ads:add -- --help` for add options.

## Food advertisements

When selecting new food spots, prioritize products sold in at least one of
Czechia, Slovakia, or Austria. Verify local availability and current brand
ownership before approval. Exclude every brand owned by Agrofert, including
brands it owns through subsidiaries. Hold a spot for review if ownership is
unclear.

## Seasonal tags

The `christmas` tag restricts the whole spot to December 1–25 each year; the
`summer` tag restricts it to June 1–August 31. Both embedded ad breaks and
children's programme fillers enforce these windows, including spots that would
cross the seasonal boundary. Plans retain the tag, and playout checks the real
Prague date again before playing a seasonal spot.

## Downloading and ingest

New ads receive verified two-pass EBU R 128 audio at −23 LUFS. The
[loudness report and backfill](BROADCAST-MEDIA.md#loudness) also cover ads already
in the inventory.

`yt-dlp` downloads the source and the ingest service atomically creates a
1920x1080 H.264/yuv420p 25 fps, AAC 48 kHz playout copy under the generated media
root. To ingest the six approved initial spots, use `npm run ads:bootstrap`.
The CLI automatically uses `runtime/tools/yt-dlp/bin/yt-dlp` when present, so the Pi can keep the downloader project-local without a system package installation.

## YouTube attestation and cookies

For YouTube playback attestation and account authentication, use the maintained
ad downloader. It asks yt-dlp's default clients as well as `mweb`/`web_safari`,
because YouTube may offer the latter two only a 360p file. It uses the
upstream-listed BgUtils PO-token provider, bound only to `127.0.0.1:4416`. Tokens
stay in memory and helper output is discarded. Install its isolated dependencies with:

```bash
LKP_DENO=/path/to/deno bash scripts/setup-youtube-ads.sh
npm run ads:add -- 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Once installed, ad ingestion selects this downloader automatically.
`LKP_YT_DLP` remains an explicit override.

The same 360p–1080p selection applies to ad metadata and download, choosing the
highest available resolution before codec preference. Ads may use 360p only when
no higher resolution is available; other acquisition retains its 480p minimum.
A playback token does not supply account login. YouTube OAuth login is no longer supported
by yt-dlp; use a signed-in browser's cookies when sign-in is required.

Follow yt-dlp's [YouTube cookie export procedure](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies):
sign in in one private browser tab, navigate that tab to
`https://www.youtube.com/robots.txt`, export only YouTube cookies in Netscape
format using an extension recommended in the
[cookie FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp),
and close the private window. Save the export locally as
`runtime/youtube/cookies.txt`, mode 600; transfer it to the matching private path
on the Pi over SSH. Never paste cookies into chat, logs or Git. The downloader
automatically uses this file when present. A normal signed-in Brave profile
can also be read directly with yt-dlp's `--cookies-from-browser brave` option;
run the native Windows build for a Windows Brave profile. Private
window cookies cannot be exported that way. See the upstream
[PO-token guide](https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide).

Current Windows Brave uses app-bound (`v20`) cookie encryption, which can prevent
direct yt-dlp export even after the browser is closed. On the Windows/WSL PC,
close Brave and run `python3 scripts/export-brave-youtube.py`. This opens Brave
with a temporary local extension that uses the browser's documented cookie API
to export only `youtube.com` cookies to `runtime/youtube/cookies.txt` (mode 600).
The receiver listens only on localhost, checks a random one-use endpoint and
validates every cookie's domain. Cookie values are never printed, and extension
files are removed when the helper exits. No browser encryption setting changes.
Transfer this file privately to the Pi's matching path; do not commit it.

## Bumpers

The four five-second bumpers use the weather/intermission character rig, cached
alignment-driven lip sync, a held prop for each presenter, original Foley, the
pale weather-stage palette and the animated channel-ident logo. Characters stay
visible throughout. Each break advances the WERBUNG presenter through Knurpsi,
Sisi, Schalinka and Haluschka. The starting presenter changes each Prague day.
For existing schedules, `src/advertising/rotation.ts` selects an equal-length
bumper at playback. Stored times, programmes and spots stay intact.

New ad breaks start with one WERBUNG animation, play the spots consecutively,
and close with the default LKP channel ident before programming resumes.
At a fixed handover, the scheduler may shorten the closing ident to keep the
handover on time. Every spot plays in full.

Review action frames before rendering masters. Speech is
cache-only by default; TTS is only needed if a one-word voice is missing:

```bash
npm run ads:bumpers -- --stills
npm run ads:bumpers
npm run ads:bumpers -- --audio tts
# Back up and retime only future entries when replacing ident masters/durations:
npm run lkp -- schedule replan --refresh-bumpers
```

On the Pi, `bash scripts/finish-ad-bumpers-pi.sh` renders all four cached-voice
masters, validates 1080p30 H.264/AAC, refreshes future plans (with a database
backup), and writes EPG/Excel exports. Review frames are in `bumpers/review-animated-v2`;
superseded static files are removed once no current/future plans reference them. New files and
the published manifest are activated only when every render succeeds.

## Guide and EPG treatment

Ads, bumpers, intermissions, and other `lkp-*` continuity items remain in the
authoritative internal schedule but are folded into the preceding public event
in EPG and XLSX. `lkp-weather` is the explicit visible exception. Embedded ad
blocks remain inside their parent programme event.
