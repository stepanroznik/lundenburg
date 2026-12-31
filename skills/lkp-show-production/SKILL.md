---
name: lkp-show-production
description: Design, script, voice, animate, review, render, or extend Lundenburg Kids Premium weather programmes, intermission skits, channel idents, reusable character scenes, or Lundenburg Nacht branding and bumpers in the existing TypeScript/Remotion production pipeline. Use for LKP character dialogue, multilingual ElevenLabs speech, silent seasonal shorts, branded graphics, maps, props, foley, storyboards, contact-sheet review, or render preparation. Also use when changing or diagnosing LKP playout, DVB-T transmission, the HLS web player, Tailscale Funnel or Chromecast delivery.
---

# LKP Show Production

Create short, warm, legible LKP programmes that feel made by the same small cast and production team. Preserve the existing TypeScript/Remotion stack and shared character rig unless a concrete limitation requires a change.

## Synchronize the PC and Pi before and after implementation

For every LKP production change, first compare the PC checkout at
`/home/roznik/repositories/lundenburg`, the Pi checkout at
`/home/lundenburg/lundenburg` (`ssh lkp-pi`), and the active isolated release
resolved from `/home/lundenburg/lkp-content/current` when acquisition is involved.
Check Git revisions, dirty/untracked source, release manifests, relevant code,
configuration and tests. A matching Git revision does not prove matching features.
Pull newer features from either machine before implementation; preserve and merge
uncommitted changes. Do not blindly overwrite either checkout or deploy an older
local acquisition policy over the active one. If production-only changes exist in
compiled JavaScript, recover them into maintained, reviewed source and regression
tests before replacing that release.

After implementation, run the required checks against the merged feature set.
When deployment is authorized, back up affected code and SQLite, prepare and
validate a complete immutable release, then activate it through the existing
release workflow. Push/synchronize the merged source, tests, policy and relevant
skill changes to both the PC and Pi; verify matching feature/file manifests and
service health. Use configured Git remotes where appropriate, preserving dirty
work and keeping credentials, private runtime state, generated media and database
contents out of Git and code synchronization. Do not leave fixes only in a
compiled release or only on one machine. Report any synchronization/deployment
step that remains incomplete. Synchronization does not authorize unrelated
rendering, scheduling, or starting/stopping playout.

The isolated weather copy must receive matching `package.json` and lockfile
alongside shared source updates. Run `node scripts/verify-weather-installation.mjs`
inside that installation before considering a repair complete; it checks installed
dependency versions and loads the weather command without rendering or scheduling.
Use `scripts/repair-weather-pi.sh` for an existing installation, preserving its
credentials, speech cache and generated media.
When render verification is requested, `scripts/verify-weather-render.mjs`
can render a short `.preview.mp4` from an existing timeline with cached speech.
Run it with `node --import tsx` from the isolated weather installation and apply
the normal resource limits. Its report explicitly marks the archived forecast,
zero new speech requests and lack of publication; it is not a fresh broadcast
edition. Verify the latest real systemd invocation separately.

## Children’s scheduling

Read [CHILDREN-SCHEDULING.md](../../CHILDREN-SCHEDULING.md) before changing LKP
ratings, programme slots, assemblies or weather publication. Audience ranges in
`config/children.yaml` are editorial estimates; apply tolerance once and preserve
independent developmental ceilings. Rachel and Josi must remain excluded after
age 5. Use short shows, explicitly child-suitable ads with a WERBUNG ident, or
published intermissions between programmes. Never place two LKP intermissions
back to back; use curated enabled ads in WERBUNG pods for residual time, including
legacy ads without an optional age label. Preserve explicit suitability and
seasonal restrictions. Keep the isolated weather installation’s station/children
policies and reserved-window selection synchronized with the broadcaster, and
align its timer with forecast expiry; never schedule looping daytime
holding screens. Programme anchors may drift by five seconds. Preserve hard
profile handovers and every Nacht event during age changes. Explicit full-station
repairs may rebuild Nacht using `scripts/rebuild-station.mjs --apply`; validate the
whole preview and back up SQLite first. Static cards must never exceed five
seconds, including playback recovery. Protect pinned programmes during filler
backtracking. Check daily episode/ad repeats, whole-source durations, seasonal
ads, weather reservations, weekly show coverage and language balance. Reuse
operation counters and metadata; do not rescan the full year for each choice.
Detach long commands with persistent progress and failure reports, verify startup
once and return to the user without polling. Keep the original morning/evening handover animations and audio intact;
remove adjacent static logo padding rather than replacing or shortening the films. Generate review schedules
with the read-only preview script; activating source does not authorize changing
the live schedule. Do not generate continuation voiceovers or masters as a side
effect of scheduling work.

## Start from the current production sources

Inspect the repository before editing. Treat these files as the current source of truth when present:

- `src/characters/registry.ts` and `src/characters/types.ts` for identities, personalities, languages, voices, speeds, colours, and processing profiles.
- `src/characters/Character.tsx` for the reusable articulated SVG rig.
- `src/weather/speech.ts` for speech spelling, caching, loudness, and alignment.
- `src/weather/narration.ts`, `model.ts`, and `display.ts` for weather facts and wording.
- `src/intermissions/catalogue.ts` for skit scripts and scene metadata.
- `src/intermissions/prepare.ts` for cue timing and speech preparation.
- `src/intermissions/video/` for reusable motion, props, scenery, logo, and scene components.
- `src/branding/flow/` for the shared LKP artwork. Prewarm both variants off air with `node --import tsx scripts/prepare-logo.ts` before deployment. The 92×102 px rainbow L uses transparent crossings and unwraps for 9.3 s at about a quarter of eligible starts, and wherever two episodes touch without an ident between them. Cold starts use a still. Keep soft light confined to repaired marks. `ident.js` is the five-second ident (one slide, bonk at 2.447 s, ribbon already reads Premium). `master.ts` holds the yellow-ended 6F ribbon. Keep solid backgrounds out of the corner logo. Repair known source marks in the outgoing picture before compositing, and check coverage on the padded output using `src/logo-cover.ts`.
- `src/advertising/rotation.ts` for the daily presenter rotation of WERBUNG bumpers. Keep equal-duration rebinding of scheduled bumpers and their times intact.
- `src/intermissions/audio.ts` for deterministic foley.
- `scripts/review-intermissions.tsx` for frame sheets and visual review.

Read [characters-and-voices.md](references/characters-and-voices.md) before writing dialogue or generating speech. Read [animation-and-sound.md](references/animation-and-sound.md) before building or revising a scene. Use [production-workflow.md](references/production-workflow.md) for implementation, review, rendering, and delivery.

For Lundenburg Nacht identity, idents, programme intros/outros, or transition work,
read the repository's [NACHT-DESIGN.md](../../NACHT-DESIGN.md) first. Use the
shared palette and reusable components in `src/branding/`; keep LN's adult public-
television tone, DejaVu typography, and original foley separate from LKP's Fredoka
wordmark and character rig. Preview motion at broadcast size, preserve the full
screen transition timing at the wall-clock profile boundary, and render large
masters to the external media drive instead of Git.
Read [NACHT.md](../../NACHT.md) for profile hours, age policy, acquisition and
asset validation. The Pi configuration may already enable profiles; inspect the
current configuration and runtime manifest rather than assuming LN is inactive.
Source synchronization does not activate assets or regenerate the schedule.
The read-only `npm run schedule:pdf -- --week YYYY-MM-DD` command creates an A3
weekly magazine PDF, HTML and PNG review from the existing schedule. It extracts
only seven stills from existing media, uses short cast-free print descriptions,
and does not render, publish or schedule any broadcast assets. Preserve the
configured civil-time handovers and the full public programme list when changing
this exporter; review the PDF for overflow and keep LKP visually dominant.
Keep text white on coloured headings and highlighted rows. Print catalogue
episode numbers (including all assembly sources) and a boxed UT marker when
the scheduled programme has subtitles; never invent episode numbers for films.
Group adjacent public airings of the same show consistently in the print view,
combining assembly and ordinary episode numbers in playback order. Preserve
every source event, profile/day boundaries, first block time and exact daily
feature time; flag groups with subtitles on only some airings as UT*.
Repository document links here are relative to the maintained skill under
`skills/lkp-show-production/`; when using an installed copy, open those documents
from the active repository root.

## Preserve the programme's purpose

Weather shows explain real local weather to children through familiar presenters. Intermissions create a brief playful reset between programmes and strengthen the channel identity. Keep the premise understandable without exposition, give each character a reason to be present, and finish every skit with the LKP logo. Use the basic ident frequently in playout.

Build humour from personality, local knowledge, or a clear visual event. If a factual story is remarkable, tell its useful substance in the scene; do not relegate the point to a tiny footnote. Verify time-sensitive or historical claims before scripting them.

## Apply these non-negotiable rules

- Keep each character in their established language unless the brief explicitly changes it.
- Preserve user-supplied dialogue exactly in the script and subtitles. Apply pronunciation spellings only at the TTS boundary.
- Silent skits must not instantiate ElevenLabs or any other speech provider. They may use locally generated foley.
- Never put credentials, tokens, or generated passwords in source control or skill files.
- Use one normalized fact model for narration, displayed values, icons, wardrobe, and map state. Do not let generated prose invent or contradict facts.
- Prefer shared characters, props, scenery, motion helpers, logo components, and speech caches over one-off copies.
- Make every physical action causal: reach, contact, grip, carry, release, impact, and reaction must happen in that order.
- Keep actors visible through occlusion when they hide behind objects; avoid unexplained disappearance, floating, or clipping through the ground.
- Animate the whole pose. Head, eyes, torso, legs, and both arms should support the action. Avoid repeated one-arm gestures and silhouettes resembling a salute.
- Let quiet beats last long enough to read. Place reactions after the triggering word or event, never before it.
- Review exact action frames before a full render. Check hands, feet, props, foreground layers, facial intent, text contrast, and the final logo.
- Separate creation from playout. Do not schedule, publish, start a broadcast, or replace a reviewed master unless the user asks for that operation.

## Acquisition quality

Keep acquisition live independently of scheduling. Scheduled workers use a
separate heartbeat supervisor; a stalled event loop must not retain the queue
indefinitely. Never steal an expired lease from a live process, including during
release activation. Run guarded schedule publication off the download event
loop, with bounded progress/total time and deferred retries. Routine acquisition
refreshes a rolling seven-day window and preserves the distant timetable at a
station handover; never compile the entire year for each import. Detect filler
backtracking cycles. Preserve CPU/I/O, memory, disk-reserve and playout guards;
reuse inventory and queue snapshots rather than repeatedly reading all media.
Temporary broadcaster unavailability is automatic monitoring, not a manual task
or editorial rejection. Rediscovery must requeue playable episodes (including
future ČT rebroadcasts); retain capped backoff without a terminal attempt limit.
Do not repeatedly ingest ORF's short placeholder streams as full-length episodes;
keep existing staged media and monitor until a complete stream is available.
Keep actual editorial exclusions and genuinely manual sources distinct.

Prefer 1080p whenever available, with resolution taking priority over codec.
Never acquire programmes below 480p. Advertisements have an explicit exception:
prefer the highest available resolution up to 1080p, accepting 360p only when
no higher resolution is available. Never acquire ads below 360p.
For future food ads, prioritize products sold in Czechia, Slovakia, or Austria.
Check current ownership and exclude all Agrofert-owned brands, including those
owned through subsidiaries. Follow [the advertising policy](../../ADVERTISING.md).
Validate actual dimensions before ingest. Metadata
estimates and downloads must share the same selection policy. Keep original
assets until a replacement is validated and explicitly authorized. Authorized
quality repairs use `scripts/redownload-quality.mjs --replace`, preserve existing
paths/IDs and schedules, defer protected playout assets, and delete old/staged
copies only after the atomic file/database swap commits. Reserve space for both
separate download streams and their merged output; never abort a normal merge
using a one-file size estimate. Recover completed streams locally after interruption.

## Christmas intermissions

Jeschischek is a Czech-only seasonal visitor in the shared character registry and SVG rig; keep weather's four city presenters separate from the full `CharacterId` cast. Keep the approved A2 side profile in `Hedgehog.tsx` with its cream face, bright eye highlight and slim brown quills sweeping down to the heel. The red cape has one gold snowflake, a cream edge and a round clasp at the fur collar. Keep the coat plain green and the wing rooted beneath the cape at the shoulder. Preserve the approved head/ear proportions and shared parcel attachment points. Reuse his cached speech and vector gifts/wings. Christmas films carry annual `availability: christmas`, enforced by the shared Prague whole-asset availability helper in scheduling and at playout. Use the ordinary intermission mix with preference for the Christmas collection; the user explicitly replaced the original fixed daily-slot proposal. Do not add Christmas clock slots or a second scheduler. Preserve normal idents, hard programme/profile anchors and persistent restart seeks. Selected `intermissions:publish --id ...` retains previously reviewed masters, avoiding regeneration of the older collection. Canon: Jeschischek is Ježíšek (Ježiško in Slovakia) and the only one; never write him as standing in for another Ježíšek. Other countries' gift-bringers are his colleagues. The Tió remains a domestic gift-pooping log; coordinated international deliveries are LKP fiction. See INTERMISSIONS.md for scripts, durations, preview and rendering commands. The explicit `scripts/finish-christmas.ts` background workflow records tests, render QC, backups, source synchronization, acquisition activation and publication separately; do not expose the new seasonal library to older workers still in flight.

## Broadcast and Internet streaming

Read [INTERNET_STREAMING.md](../../INTERNET_STREAMING.md) and the README's
playout and systemd sections before touching delivery. The essentials:

- Services: `lkp.service` runs playout (FFmpeg per piece, pacer, TSDuck and the
  HackRF transmitter in DVB modes, the HLS relay in Internet modes).
  `lkp-internet.service` is the authenticated web player on `127.0.0.1:8080`.
  `lkp-funnel.service` publishes it through Tailscale Funnel.
  `broadcast.mode` in `config/lkp.yaml` (`dvb`, `internet`, `both`) selects outputs.
- Restart scope: web player changes need only `lkp-internet.service`; relay,
  pacer, transmitter or playout changes need `lkp.service`. Restarting the web
  player invalidates every Chromecast link. Restarting playout interrupts the
  channel and clears the HLS window. Never start, stop or restart any of these
  unless the request explicitly asks for it.
- Credentials: `/etc/lkp-stream.env` is root-owned. Inspect only variable names
  and permissions; never print, log or commit its values.
- Liveness: playout ends a piece whose encoder is silent for 20 s, exits for
  systemd when outputs stop accepting data or the HLS playlist stops updating,
  and feeds a 90 s systemd watchdog (needs `NotifyAccess=all` in the installed
  unit). The transmitter's elastic buffer absorbs Pi/HackRF clock drift and logs
  `DVB-T elastic buffer` every minute. `scripts/transmit.py` imports
  `scripts/elastic_ts.py`; deploy them together. Python GNU Radio blocks must
  stay referenced from the top block (`self.source`), or they are
  garbage-collected and the flowgraph crashes; run
  `test/test_elastic_ts_gnuradio.py` on the Pi (null sink, no HackRF) before
  deploying transmitter changes.
- Conformed media: `lkp-conform` (systemd user unit, `scripts/install-conform-timer.sh`)
  re-encodes non-native sources to 1080p30 on cores 2–3 at idle priority and
  swaps each verified file in at the same path/ID (README, "Conforming media to
  the broadcast raster"). Never bypass its verification or on-air guard; a file
  whose catalogue `technical.conform` is set has already been replaced.
- DVB-T freezes without skipping are usually the live encoder missing real time:
  its cores (0, 1 and 3) are saturated or slowed by background jobs. GNU Radio
  is pinned to cores 2 and 3. Check per-core load and feed stalls
  into `tsp` before blaming RF.
- Diagnosing lag: follow the troubleshooting steps in INTERNET_STREAMING.md
  (playout status, segment freshness, `HLS delivery health` and
  `Playback health` journal lines, CPU contention, storage, network) before
  changing code.
- Tests: `node --import tsx --test test/internet-*.test.ts test/playout-watchdog.test.ts test/transport.test.ts`
  and `python3 -m unittest discover -s test -p 'test_*.py'`. GNU Radio and the
  HackRF exist only on the Pi, so transmitter changes need a supervised RF check
  there.

## Work economically

Read [BROADCAST-MEDIA.md](../../BROADCAST-MEDIA.md) for audio and teletext
changes. Prepare and verify EBU R 128 audio off-air before publishing new
masters. Keep the source timeline and original audio available. Deploy and
test native DVB teletext as a file before enabling it for a supervised receiver
check. Both teletext cues and bitmap subtitles are prepared offline.

Advertisements tagged `christmas` may run only on December 1–25 inclusive each
year in Europe/Prague. Preserve the tag in saved ad segments and enforce the
whole-spot window in both scheduling paths and at playout, including midnight
crossings. Do not use the broader winter season for Christmas-only spots.
Advertisements tagged `summer` may run only June 1–August 31 inclusive in
Europe/Prague. Preserve that tag and enforce the whole-spot window in both
scheduling paths and at playout, including seasonal boundary crossings.

Lock scripts and pronunciation before paid TTS. Reuse cached speech and alignment whenever the full cache identity matches. Render stills or contact sheets first, then short previews, then masters. Write masters atomically so a failed render cannot overwrite the last good file.

When the user requests background rendering, detach it with a persistent log and PID or job identifier. Report the tracking location. Chat-sized preview copies must remain separate from broadcast masters.

## Judge the result as animation

Do not accept a scene because the code technically moves an object. Scrub the important frames and ask whether a child would understand what touched what, who caused the event, and how each character feels. Fix spatial relationships and pose mechanics before adding decorative motion.
