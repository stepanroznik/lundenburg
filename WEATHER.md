# LKP weather show

## Overview

The weather module prepares standalone 1080p30 H.264/AAC MP4 programmes. It
does not start DVB or RF. Four layered SVG presenters share a recurring studio
with a real OpenStreetMap railway/river map and a **Lundenburg** label.

The initial voiced render has been reviewed. The revised atlas, character details
and explicitly future-tense narration need a new complete render. The commands
below can take several minutes.

## First episode

Use Node 24 for this checkout (its existing SQLite addon was compiled for Node
24), or rebuild `better-sqlite3` when switching Node major versions. FFmpeg, ffprobe and a
Chromium browser are required. Set `WEATHER_BROWSER` to an existing executable
if it is not `/usr/bin/google-chrome`; otherwise Remotion may download its own
browser. Store `ELEVENLABS_API_KEY` in the environment or in the ignored,
owner-only `runtime/weather/credentials.env` file. Only TTS access is needed:
the code never requests voice lists, voice metadata or account information.

```bash
# Once: download real geographic features, cached for offline rendering.
npm run weather:map

# Real weather, automatically fetched; no fixture option:
npm run weather:generate -- --render

# Deliberately fictional mixed weather ONLY for clothing/graphics review:
npm run weather:generate -- --edition evening --fixture mixed --render

# No API charges: visual-only timeline, then render one representative frame.
npm run weather:preview -- --edition evening
npm run weather:render -- \
  --episode /mnt/lkp-media/LKP/.generated/lkp-wetterfreunde/episodes/YYYY-MM-DD/evening-preview --still 150

# Re-render cached speech without regenerating any narration:
npm run weather:render -- \
  --episode /mnt/lkp-media/LKP/.generated/lkp-wetterfreunde/episodes/YYYY-MM-DD/evening-preview
```

The generation command prints the exact episode directory. Do not run the
silent preview command over a voiced preview you want to preserve: it replaces
that edition's preview timeline (the permanent speech cache remains intact).
For quick visual work, `--presenter sisi`, `--scale 0.5` and `--frames 90-180`
are available on generation/render commands as appropriate. `--audio cache`
uses only existing speech; `--audio silent` produces clearly marked previews.
The fixture label appears on the opening card, not throughout the forecast.
`mixed` includes snow at -2°C in Bratislava by design. It is never live weather.
Fixtures: `sunny`, `rainy`, `storm`, `snow`, `heatwave`, `windy`, `mixed`.
Mock/silent/single-presenter/partial renders cannot be published.

## Voices and cached audio

| Presenter | Language | Voice ID | Speed | Processing |
| --- | --- | --- | --- | --- |
| Knurpsi | German | `eerdi6005Xy1VVWpejx6` | 0.84 | Warm, clear |
| Sisi | German | `AAiTaAHdZuRZAfYWRq5V` | 0.82 | Slightly brighter EQ |
| Schalinka | Czech | `6Aa0226VrdZ4mFzZjj82` | 0.90 | Balanced EQ |
| Haluschka | Slovak | `AAiTaAHdZuRZAfYWRq5V` | 0.88 | Slightly warmer EQ |

Sisi and Haluschka intentionally share a raw voice. No pitch shift is applied.
All four voices receive measured two-pass loudness normalization to -18 LUFS
with a -2 dBTP target, including Schalinka. The content hash includes text,
language, voice ID, model, speed, voice settings, processing profile, actual EQ,
loudness targets, output format and lip-sync version. Completed speech and
analysis are retained indefinitely. Failed processing can reuse its saved raw
TTS response. A failed provider request stops generation; there are no automatic
paid retries or substitute voices. Existing scheduled programmes are unaffected.

Mouth shapes use actual character timestamps from ElevenLabs, with six mouth
states and silence/rest handling. This is a lightweight grapheme-to-mouth
approximation, not phoneme recognition; judge German/Czech/Slovak alignment in
the first render before deciding whether to add Rhubarb. Speech is generated
at natural sentence boundaries, never spliced from isolated words.

`npm run weather:usage` shows local daily/monthly requested characters and cache
hits by presenter. This is diagnostic accounting, not the provider's invoice.
Locks record process identity and boot ID: a new run recovers locks left by a
killed process or Pi reboot. A lock still owned by a running process is respected.
Empty legacy locks from older versions require manual inspection/removal.

## Fresh weather and scheduling

`config/weather.yaml` defines Prague edition windows, generation lead time,
maximum forecast age, voice model/settings, loudness and render concurrency.
Morning covers now/afternoon/evening/tomorrow; afternoon covers
now/evening/tomorrow; evening covers now/tomorrow. Open-Meteo is fetched once for
all four cities for each generation. Hourly data is normalized deterministically;
future-period icons summarize the most significant condition and temperature
labels show that period's maximum. Recent cached source data is allowed only
within the configured age and only if it covers every required forecast hour.
Unavailable/expired weather stops generation instead of inventing a forecast.
Current-period conditions use present tense; future periods use explicit future
tense in all three languages, including German temperature sentences. Changes
generate only the newly required sentence atoms; no outdated present-tense atom
is substituted for a future forecast. The large map heading/date and every city's
card all show the same period. Tomorrow advances the date in Prague local time.

```bash
# Supply the intended future broadcast time (Prague local time if no offset):
npm run weather:generate -- \
  --edition afternoon --at 'YYYY-MM-DDT14:15:00+02:00' --render

# Explicitly insert the completed edition into the authoritative schedule:
npm run weather:publish -- \
  --episode /mnt/lkp-media/LKP/.generated/lkp-wetterfreunde/episodes/YYYY-MM-DD/afternoon

# Or prepare, render and publish the due edition near a future boundary:
npm run weather:auto
```

**With the children’s clock enabled, publishing replaces ordinary programming
inside a reserved weather window and preserves all later programme times.**
Legacy installations without the station clock insert at a future programme
boundary and shift later programmes by the edition duration. It keeps programmes whole and changes no past or
currently playing event. The operation is transactional, rejects duplicate or
expired editions, and refreshes EPG. Normal append-only schedule generation is
unchanged. Weather stays outside the weighted catalogue so it cannot repeat a
year later. Publishing also checks that shifted weather remains valid. These
commands must access the same SQLite schedule and media filesystem as playout.

The user timer `lkp-weather-afternoon.timer` starts generation at **04:15, 13:15 and 16:30 Europe/Prague**, before the reserved 06:05, 15:00 and 18:30 weather slots. The isolated weather
worker shares the station and audience policies; generation and publication
select the same reserved window. It fetches fresh data on each run and selects
a future programme boundary from the existing schedule. If preparation finishes
late, publication uses the next safe boundary within validity; if none exists,
ordinary programming continues. When changing the window/lead settings, adjust
`OnCalendar` in the timer to match. Install the user timer
with `bash scripts/install-weather-afternoon-timer.sh` on the Pi; it needs no
root. The system timer `lkp-weather.timer` starts later and is a second chance:
it leaves an edition alone that is scheduled or still being made. A failed
forecast request is tried again for several minutes. `Persistent=true` checks a missed activation
after reboot. No weather is inserted until the entire render succeeds.

## Listed like any other show

The TV guide, teletext, weekly guide, "coming up" strip and web page name "Die
Wetterfreunde" in all three daily slots from the start (`announceWeather` in
`src/listing.ts`), as five minutes until the edition is made. The schedule itself
holds stand-in programmes there. If an edition isn't ready a minute before its
slot, the listings name the stand-ins, which then air. Idents and ad breaks follow
the weather by the same rules as any show. It gets no trailers and is never the
weekly guide's "Tagestipp".

## Independent Pi service

Full weather renders prepare broadcast loudness and release their temporary
Remotion bundle after rendering. Published editions also prepare text cues for
[DVB-T teletext](BROADCAST-MEDIA.md#dvb-t-teletext).

From the development workstation in this repository—not from an SSH shell on the
Pi—run the following deployer (package installation and copying cached speech can
exceed 30 seconds):

```bash
bash scripts/deploy-weather.sh
```

It creates `/home/lundenburg/lkp-weather` on the Pi as a **separate installation**,
copies the geographic snapshot and permanent speech cache, installs Chromium and
the renderer dependencies, and enables `lkp-weather.timer`. It does not restart
or replace the existing playout installation. Its generated `config/lkp.yaml`
points to the broadcaster's existing SQLite database and EPG output, respecting
the paths in `/etc/lkp.env`. The supplied credentials file is transferred with
owner-only permissions. No API key is embedded in the service or repository.
The installer reuses an existing browser when possible. Otherwise it prefers the
minimal Debian Chromium package rather than depending on Raspberry Pi's package
mirror, and retries transient package downloads.

Rendering uses one worker, idle CPU scheduling on cores 0–1 (the playout cores),
a one-core CPU quota, idle I/O, a 768 MB soft memory limit and a 1 GB hard limit, with
swap disabled. Radio cores 2–3 are excluded. These controls prioritize playout;
Pi render duration and broadcast stability still need to be measured together.
Do not infer a throughput guarantee from workstation timings. If rendering is
killed or a provider is unavailable, the existing schedule continues unchanged.

The cached 2200×1520 atlas replaces per-frame processing of thousands of OSM paths
without lowering output resolution. Fully opaque intro/outro scenes skip drawing
the hidden studio. Measurements on the current workstation showed that two workers
were faster than eight, so the checked-in default remains two.
`WEATHER_RENDER_CONCURRENCY` overrides this, and the Pi service always uses one.
`render-timing.json` records setup, frame rendering, encoding,
worker count and the slowest frames, so a full render can be compared without
generating any more speech. Short previews write `preview-render-timing.json`.
Programme output remains 1080p30 at the same encoding settings. Optional
`lkp.target` groups the existing broadcaster and weather timer for a single boot
target; the installer does not start that target or start RF transmission.

```bash
# On the Pi:
systemctl list-timers lkp-weather.timer
journalctl -u lkp-weather.service -n 50
# Manual generation uses the same protected resource limits:
sudo systemctl start lkp-weather.service
```

Each episode directory archives the raw source, normalized forecast, script,
timeline, original-language VTT, per-language SRT, MP4, programme metadata,
generation report and (after publication) schedule entry. Subtitles remain text
sidecars. When the optional DVB converter is installed, weather generation also
prepares selectable bitmap caption tracks as described in the DVB subtitle section. The
soundtrack has an original quiet opening/closing sting; continuous background
music and extra effects are deliberately deferred until voice intelligibility
has been reviewed.

The first version needs no OpenAI key. `WeatherCopyGenerator` can optionally
choose among approved character reactions; failures/invalid choices use the
deterministic fallback. Unrestricted LLM rewrites and an OpenAI adapter are not
enabled. Weather facts, temperatures and temporal wording remain deterministic.

Implementation: `src/weather/{forecast,narration,speech,episode,render,publish}.ts`,
the CLI in `src/weather/cli.ts`, and SVG studio/characters in
`src/weather/video`. The map data licence and attribution are documented in
`assets/weather/README.md`. The maintained
[production skill](skills/lkp-show-production/SKILL.md) covers weather,
intermissions and Nacht branding.

Christmas intermissions introduce Jeschischek, the Czech-speaking Christmas hedgehog. Four pre-rendered films join the existing preferred seasonal rotation each December 1–25 in Europe/Prague, without fixed Christmas clock slots. See [INTERMISSIONS.md](INTERMISSIONS.md#christmas-jeschischek) for the films, preview gallery, captions and production commands.

## Variation and sounds

The temperature line follows the value said just before it: rising, steady (one
degree either way) or falling. Each presenter has a second handover line and one
personal comment per weather state (`src/weather/comments.ts`); each episode picks
at random, and a repeated state never gets the same line twice in a row.
`npm run weather:record` records the lines that don't depend on numbers; cached
ones cost nothing. Each presenter stands in front of their own place (`video/Backdrop.tsx`), with a plain cut between them, and the sky behind them shows the weather being talked about (`video/Sky.tsx`). Music and the soft rain, wind and thunder are in `src/weather/sounds.ts`.
