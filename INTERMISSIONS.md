# LKP intermissions — Set 1

Nineteen reusable 1080p30 shorts, including four Christmas films: the five-second channel ident, six dialogue skits, and two silent animations for each season, plus the Christmas collection. Characters share the weather show's SVG rig and established ElevenLabs voice profiles. Knurpsi and Sisi speak German, Schalinka Czech, and Haluschka Slovak. The ident's brand words are the explicitly requested exception. Sisi has white fur and blue irises.

## The films

| ID | Film | Season | Audio |
| --- | --- | --- | --- |
| 01 | Channel ident | All | Three established voices + original sting |
| 02 | Mýdlo | All | Exact supplied dialogue |
| 03 | Stavební povolení | All | German |
| 04 | Eine echte Wienerin | All | German |
| 05 | Brněnský drak | All | Czech / Slovak |
| 06 | Gerecht geteilt | All | German; the biscuit quality inspector |
| 07 | Soutěž v tichu | All | Czech / Slovak; a very short silence contest |
| 08 | Jarní kaluže | Spring | CC0 recordings and a closing melody (`foley.ts`) |
| 09 | Malá zahrádka | Spring | CC0 recordings and a closing melody (`foley.ts`) |
| 10 | Koupaliště Břeclav | Summer | CC0 recordings and a closing melody (`foley.ts`) |
| 11 | Míč na útěku | Summer | CC0 recordings and a closing melody (`foley.ts`) |
| 12 | Hromada listí | Autumn | CC0 recordings and a closing melody (`foley.ts`) |
| 13 | Papírový drak | Autumn | CC0 recordings and a closing melody (`foley.ts`) |
| 14 | Koulovačka | Winter | CC0 recordings and a closing melody (`foley.ts`) |
| 15 | Sněhulák | Winter | CC0 recordings and a closing melody (`foley.ts`) |

Dialogue timing comes from actual generated speech, including breathing room, comic pauses and the final logo hold. Longer dialogue therefore runs longer than the rough requested estimates. The soap lines are preserved verbatim in source, speech requests and subtitles. Silent films are 10–12 seconds and never instantiate a speech provider, even when preparing the entire set with `--audio tts`.

## Generate and review

The existing Node dependencies, Chromium/headless shell, FFmpeg and bundled Fredoka font are reused. Run from the repository root:

```bash
npm run intermissions:list
npm run intermissions:list -- --today

# Uses existing cached voice recordings; never spends credits.
npm run intermissions:prepare

# Explicitly allow ElevenLabs only for uncached voiced lines.
npm run intermissions:prepare -- --audio tts

# One skit, without paying for speech (marked as a preview):
npm run intermissions:prepare -- --audio silent --id 02-mydlo
npm run intermissions:render -- --preview --id 02-mydlo

# Check story beats, then render broadcast-size MP4s.
npm run intermissions:stills

# On the Pi, this is the one intentional final-render command. It renders,
# validates, publishes, refreshes the gallery and inserts intermissions.
npm run intermissions:finish
```

`INTERMISSION_BROWSER` selects the installed browser executable. The renderer
also checks installed Chromium/Chrome and the workstation's cached Playwright
headless shell. The Pi uses its installed Chromium.
`INTERMISSION_CONCURRENCY` defaults to 2; set it to 1 on the Pi unless measured
capacity supports more, as described in the
[production skill](skills/lkp-show-production/SKILL.md).

Final outputs are under
`/mnt/lkp-media/LKP/.generated/lkp-pausenfilme/` on the mounted media drive.
Preparation manifests and the permanent speech cache remain in the installation's
local runtime directory:

- `index.html`: browsable gallery, seasonal filters, downloads, optional original-language captions.
- `videos/*.mp4`: H.264, yuv420p, 1920×1080, 30 fps, AAC stereo at 48 kHz.
- `videos/*.json`: durations, cast, language, season and source notes.
- `videos/*.srt` / `*.vtt`: optional original-language subtitles; no burned-in captions.
- `catalogue.json`: machine-readable media inventory with meteorological season tags.
- `manifests/*.json`: precise speech timing, lip-sync cues and animation input.
- `brand/lkp-premium.svg`: outlined 6F signature with a yellow ribbon tip and transparent Premium lettering. No font installation is required.
- `brand/channel-icon.svg`: the selected 01 rainbow L at rest. The corner animation lives in `src/branding/flow/corner.js`. The five-second ident in `src/branding/flow/ident.js` starts with a single slide. The spoken ident reveals the name at the three voice cues (0, 1.14 and 1.745 seconds), and the ribbon taps the s at 2.447 seconds. Its jingle is composed in `src/intermissions/ident-music.ts` from modelled kalimba, marimba, celesta and bass, with every accent on a visible landing. Keep noise effects out of the ident. Skits and trailers end over their own last picture: `SceneEnding` in `src/intermissions/video/Logo.tsx` softens the frozen scene within eight frames, while the whole name stands on a cream outline from the first one. Full-screen signatures fill about 73% of the picture width. WERBUNG cards keep their larger inset.
- `stills/`: three story frames and the ending of every short.
- `SCRIPTS.md`: final dialogue and factual references.

On the Pi the self-contained generation project is `/home/lundenburg/lkp-intermissions`. It reuses `/home/lundenburg/lkp-weather/node_modules` and the existing `runtime/weather` credentials and permanent speech cache through symlinks. Credentials are read only by the speech provider, never copied into the output pack.

The library includes `seasonAt` / `eligibleSkits`, using `Europe/Prague` dates. Spring = March–May, summer = June–August, autumn = September–November, winter = December–February. After final films pass the publish checks, schedule generation inserts one after about 80% of ordinary programme boundaries. The weighted mix is 70% channel ident, 20% seasonal silent films and 10% voiced films. Insertions are deterministic, idempotent, preserve whole programmes and avoid the weather validity margin. No intermission is scheduled until the final published manifest exists.

Publication checks every film against the current source revision and rejects
missing, preview or outdated renders. When a reviewed source change requires new
masters, run `npm run intermissions:finish` on the Pi as an explicit production
operation. Code synchronization does not render or publish films.

## Shared characters and adding a skit

`src/characters/registry.ts` is the common identity, personality, language and voice registry. `src/characters/Character.tsx` is the common SVG rig with outfits, gaze, expressions, walking, held props and independently controlled arms. The old `src/weather/video/Character.tsx` entry point is a compatibility wrapper, preserving weather-state outfit and prop selection.

Add a typed entry to `src/intermissions/catalogue.ts`, animate its scene in `video/Silent.tsx` or `video/Voiced.tsx`, and add its sounds to `skitScore` in `foley.ts` (the Christmas films keep theirs in `audio.ts`). The shared actor uses ElevenLabs character alignment for lip sync. Scene action follows the actual cue timestamps, so changing a line does not require hand-rebuilding all speech timing. Speech is cached using the established weather voice settings and cache keys; rendering and Foley never call ElevenLabs.

The final film is rendered to a temporary `.partial.mp4` and renamed only when encoding completes. Missing speech, credentials, or API errors stop generation; there are no automatic paid retries. Preview manifests and movies are separately named and excluded from the gallery.

## Factual edits

The expanded Brdy skit now tells the story in the dialogue: while authorities were resolving plans and land ownership, beavers dammed the water, restored the wetland and saved the state roughly 30 million Kč. The permit punchline remains. The dams developed over several years, so the dialogue avoids the misleading viral claim that the whole restoration happened overnight. References: [Nature Conservation Agency of the Czech Republic](https://brdy.aopk.gov.cz/web/en/-/beavers-save-governments-money?redirect=/web/en), [Česká televize / CHKO Brdy interview](https://ct24.ceskatelevize.cz/clanek/regiony/bobr-v-brdech-vytvoril-mokrad-usetril-statu-miliony-357585), [AOPK account quoted by iDNES](https://www.idnes.cz/plzen/zpravy/brdy-padrtsky-rybnik-bobr-hraz-projekt.A250305_841392_plzen-zpravy_vb).

Sisi's breed history, blue eyes, Wilhelm Mucke's railway employment and the 1907 first exhibition are supported by [Arche Austria](https://www.arche-austria.at/index.php?id=83). The Brno crocodile setting follows the [City of Brno legend](https://www.brno.cz/w/o-brnenskem-drakovi) and [Brno's municipal magazine, January 2013](https://cosedeje.brno.cz/documents/317111/790956/BM_1301.pdf/6d3720aa-9912-180f-ee3d-59d35fde5d73?t=1671363847174). The pool scene now reflects its Veslařská setting beside the indoor swimming hall, residential streets, planted grounds and yellow water slide; it remains a stylized illustration rather than an architectural reproduction.

## Checks

```bash
npm run check
npm test
```

Tests cover the exact soap dialogue, immutable character languages, no network use by silent films, Prague seasonal boundaries, complete casting, and real prepared speech timing. Existing weather and playout regression tests also remain applicable. The set is visually checked at multiple frames per film and the finished MP4 streams are probed after rendering.

## Christmas: Jeschischek

Jeschischek (Ježíšek, der Weihnachtsigel) is the fifth recurring cast member: a warm-brown hedgehog with a rounded cream face, a short snout, cream-and-gold wings, a red cape over a green coat and colourful parcels. He is kind, hardworking and a little clumsy. He speaks Czech only; the other four retain German, Czech and Slovak. His own voice is ElevenLabs' default voice Eric on `eleven_v3` (set per character in the registry), chosen from a six-voice audition on 2026-12-20. ElevenLabs retires default voices on 2026-12-31, so every Jeschischek line has to be in the speech cache before then; a new line after that needs a new voice. Weather retains exactly its original four city presenters.

| ID | Film | Master duration | Audio |
| --- | --- | --- | --- |
| 16-christmas-presents | Jeschischek und ein Geschenk zu viel | approved v3 | Procedural Foley |
| 17-christmas-fireplace | Weihnachten am Kamin | approved v5 | Procedural fire/wood ambience |
| 18-christmas-letters | Briefe an Jeschischek | approved v9, about 82 s | de / cs / sk |
| 19-christmas-map | Wer bringt die Weihnachtsgeschenke? | approved v3, about 150 s | de / cs / sk |

All four were approved by Steve on 2026-12-30/31. House rules from that review: one fixed camera angle (no cuts or point-of-view inserts), no on-screen UI, drawn characters are still crayon drawings, no duplicate or floating props, calm two-arm movement, no Christmas stockings. The map film is a darkened projector room: crayon slides on a pull-down screen, Ježíšek points with a rákoska, taps the projected Tió, and his navigation star finds his scarf in the wardrobe. Its line 3 uses `cutAfter` to play the cached take only up to "To jsem já!" (the full take stays cached).

The Christmas films use the **normal intermission library**, with annual `availability: christmas`, not the broader winter season. The shared station availability helper enforces December 1–25 inclusive in Europe/Prague, including the whole film at midnight. Scheduling, embedded breaks, recovery choices and saved-segment playout all enforce eligibility. Real-date playout checks also protect an old saved plan or a delayed event. Paid creation remains separate from the broadcaster.

There are **no fixed Christmas clock slots**. The children’s compiler prefers an unseen Christmas film at an ordinary programme boundary when it fits before the next anchor; the initial pass spaces these preferences by at least two hours using its existing persistent history. The ordinary residual filler path remains available. The general rotation prefers eligible Christmas films within the selected kind while retaining frequent idents. This is preferred seasonal rotation, not a promise of exactly four fixed daily airings. The original daily-slot proposal was superseded by the user’s request to use the normal interstitial mix.

**Canon:** Jeschischek *is* Ježíšek, the Christmas hedgehog. There is no other Ježíšek in LKP: in Czechia he brings the presents himself, and in Slovakia, where he is called Ježiško, too. Never write him as a hedgehog standing in for, helping or representing a different Ježíšek. Other countries' gift-bringers (Christkind, Weihnachtsmann, Joulupukki, the Polish bringers) are his friends and colleagues. The map film states customs plainly, without on-screen disclaimers. Tió de Nadal stays at home: children feed and cover the log, sing and tap it, and it **poops small gifts or sweets** beneath the blanket. The dialogue explains the joke directly. Sources are attached to the catalogue entry and exported scripts. Country outlines use public-domain Natural Earth data; a local marker identifies Catalonia rather than treating all Spain as one tradition.

The approved A2 design in `src/characters/Hedgehog.tsx` keeps Ježíšek in profile with a small cream face, a single eye with a bright highlight, and a slim back with swept brown quills down to his heel. His cream-and-gold wing emerges at the shoulder of a red cape with one gold snowflake. A round clasp closes the fur collar over his plain green coat. Gift attachment points are shared by the rig and packing scene. Preserve these proportions when extending the animation.

Beat sheets: presents float from a packing table onto the spines with a visible magic trail, followed by failed wingbeats, removal of the tiny parcel and sudden takeoff. Presents plays at Christmas Eve dusk (tinted winter set, first stars, moon, lit cottage) with no title text. The fireplace is an evening room lit by the fire: the four friends share a blanket on the sofa, Jeschischek sits on a cushion by the hearth, five stockings hang on the mantel, snow falls past the window and cocoa steams on the low table; the camera pushes in slowly, a log throws sparks at about 5 s, Haluschka dozes off against Schalinka from about 9 s, and at 13 s Jeschischek's wing sends a few sparkles to the tree star, which then glows. Letters use one room, four illustrated wishes without caption words, the "Milý Ježíšku…" letter and an envelope/drawing reveal; the fireplace sits at the right edge so Jeschischek no longer stands in front of its opening. The map is a framed parchment map beside a story panel with one caption per chapter (the gift-bringer's name); chapters and action beats are found by line text (`christmasMapMarks` in `src/intermissions/christmas-timing.ts`), not by cue index. It uses static gift-bringer illustrations, region highlights (Czechia, then Czechia and Slovakia together), a domestic Tió demonstration with three timed stick contacts and gifts emerging beneath its blanket, and a navigation star that points into a visible wardrobe. Foley follows the same locked cue timings as the action.

Prepare only missing speech, review stills, then render only missing masters:

```bash
npm run intermissions:prepare -- --audio cache --id 16-christmas-presents 17-christmas-fireplace 18-christmas-letters 19-christmas-map
node --import tsx scripts/review-intermissions.tsx 16- 17- 18- 19-
npm run intermissions:render -- --skip-existing --id 16-christmas-presents 17-christmas-fireplace 18-christmas-letters 19-christmas-map
# Publish the selected validated films while retaining existing reviewed masters:
npm run intermissions:publish -- --id 16-christmas-presents 17-christmas-fireplace 18-christmas-letters 19-christmas-map
npm run intermissions:gallery
# Re-measure the lengths of the already published masters (no render, no text change):
npm run intermissions:publish -- --remeasure
```

Published lengths drive schedule planning, and playout ends each film at its
planned end. A selected publication therefore re-measures every master it
carries over instead of trusting the stored length. Before 2026-11-29 it did
not: four films re-rendered in September kept their older lengths, so the
schedule cut off "Soutěž v mlčení" and "Stavební povolení" and over-booked the
channel ident. After re-rendering a master without publishing it, run
`--remeasure`, then re-plan the future schedule.

Final MP4s, SRT/VTT captions and the gallery are on the external media drive under `/mnt/lkp-media/LKP/.generated/lkp-pausenfilme/`. Original multilingual captions use the existing browser/gallery track infrastructure; these intermissions do not advertise prepared DVB subtitle streams. The broadcaster never generates voices or frames. Selected publication does not regenerate or invalidate the older fifteen broadcast masters. Failed encodes are checked before replacing a master; `--skip-existing` skips audio generation and bundling entirely when all selected masters match.

For an explicitly authorized background finish on the Pi, run `node --import tsx scripts/finish-christmas.ts` detached under `nice`/`ionice`. It runs the full tests first, prepares only cached speech, renders one worker at a time, exports the gallery, preserves and synchronizes the isolated Pi source copies, and activates the existing acquisition release workflow before publishing the four seasonal entries. It waits for an older in-flight worker to finish before exposing the new library. It does not start playout or rebuild the live timetable. Source changes during the job stop publication. `runtime/christmas-production/latest.json` records the PID, stage, outputs, failures, and any remaining PC/remote synchronization requirements; each job has separate test and render logs. Re-running skips current masters.

## Schedule-matched show trailers

A show that appears in the schedule for the first time, or with a new season,
gets an announcement trailer for two weeks ("Neu bei uns: …" or "Neue Folgen
von …"), placed ahead of the ordinary ones and reviewed the same way. New
season footage comes from that season. The history is in `trailers/seen.json`
next to the review folder. `refresh --publish` or `--render-limit` writes it,
and the first such run records the whole library as already known, so only
later arrivals are announced. Until an announcement is approved, an approved
ordinary trailer for the show keeps airing.

`npm run trailers -- plan` reads the next seven days of SQLite and, for each day,
proposes at most one placement per scheduled regular LKP show and spoken
language, and at most four approved trailers in all. A placement is a whole,
hidden intermission of nine to twelve seconds or, when none fits, the last
advertisement of a break if it runs about 10, 15 or 20 seconds (10 before 15
before 20). The trailer takes that advertisement's place. What is left never airs as a second ident
next to the closing one: a silent film of about ten seconds replaces both,
else the filler airs before the trailer. If neither fits, the advertisement
stays. The break keeps its length and programme times do not move. Placements
are at least 30 minutes apart and land between five minutes and three hours
before the announced same-day programme. The report lists shows without eligible airings
or slots. Each variant is keyed by the programme, title, language, presenter,
Prague clock time and frame length. The same approved variant can be used again
on another date if those details match.

Each line gives the title, one sentence about the show and the time. The
sentences live in `src/intermissions/trailers/intros.ts`; add one with every new
show, or its trailer has only the title and time. Slots shorter than nine
seconds are not used. Footage is cropped once to 16:9, which removes side bars
and the broadcaster's logo. The show
plays on a framed screen beside a large presenter on the cream channel
background. Trailers end on the plain logo card. The sentence and the time are
separate recordings; Czech and Slovak times are spoken in words.

The renderer uses the shared character rig, lip sync, Fredoka and end logo.
Each show has its own presenter, chosen by personality in `intros.ts`, with the
four about equally busy. Everyone keeps their language: Knurpsi and Sisi German,
Schalinka Czech and Haluschka Slovak. German, Czech and Slovak shows get a
presenter of that language. English and wordless shows can go to anyone, as
nobody speaks English. Candidate footage comes from early
episodes and is limited to the first third. The selector excludes known
intro, recap and credits regions, tests motion and black/white frames, and
rejects text found by Tesseract. These checks guide selection. Review each
shot for spoilers, legibility, source logos and any text the OCR missed.
Programme audio is discarded. Every final master is 1080p30 with stereo
48 kHz AAC and runs for no more than 12 seconds.

Install the freely available `tesseract-ocr` package for the renderer.
`tesseract-ocr-deu`, `tesseract-ocr-ces` and `tesseract-ocr-slk` improve scans
in those languages. English OCR data is the fallback. Chromium, FFmpeg and the
existing speech cache are shared with regular intermissions.

A reviewed clip kept as `trailers/footage/<showId>.mp4`, with its source and
SHA-256 in `<showId>.json`, is used again when only the time changes. It needs no
text check, so Tesseract is only needed for a show without a saved clip.

```bash
npm run trailers -- plan
npm run trailers -- render TRAILER_ID
# Review trailer.mp4, the four PNG stills and the metadata in the reported directory.
npm run trailers -- approve TRAILER_ID --sha256 REVIEWED_DIGEST
npm run trailers -- refresh --publish
```

Default rendering and the timer use the exact cached line and make zero
speech API calls. When an operator has verified available ElevenLabs allowance,
`render TRAILER_ID --audio tts` can prepare one line through the existing
cache. No API is called until usable footage has been selected. If a
recording exceeds the slot even after modestly tightening delivery, staging
stops and leaves the intermission as scheduled.

Artwork awaiting review lives in
`.generated/lkp-pausenfilme/trailers/review/TRAILER_ID/`. Approval binds the
reviewed MP4 digest and prepares its broadcast loudness. Publishing registers
reviewed assets against the live timetable. Playout checks both the exact
intermission and the advertised programme again at the actual handoff. If the
programme moved, the asset changed, or no approval matches, the original
intermission plays. Programme times and EPG entries stay as scheduled.

Every schedule generation (the content worker's update, the `schedule` commands
and the rebuild scripts) books approved trailers itself and warns about coming
days with fewer than two.

The optional Pi user units `lkp-trailers.service` and `lkp-trailers.timer`
refresh placements four times daily, publish approved matches and make missing
trailers (`--produce 3`), all on the Pi. Automatic ones air without review, so
only the time may be new: the show needs its recorded sentence and a saved clip
in `trailers/footage/` from a reviewed trailer. They cover today and the next two
days, up to four a day. New time recordings are limited to 120 characters a day
and 2,000 in 30 days (`trailers/recordings.json`). New shows still need a
reviewed render. A changed programme time or slot length needs a new master.
Missing cache entries and the reason a show cannot be placed are included in
the unit's journal report. Enable the units
only on the production checkout with access to the existing speech cache.
