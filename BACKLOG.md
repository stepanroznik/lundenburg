# Backlog

Requested features that are not scheduled yet. Each entry says what is wanted
and what "done" means. Read the linked docs and the
[production skill](skills/lkp-show-production/SKILL.md) before starting one.

## 1. Finish the Christmas collection (Jeschischek)

Added 2026-11-28. The four Christmas films are on main and published for
December 1–25, but they are not finished. See
[INTERMISSIONS.md](INTERMISSIONS.md#christmas-jeschischek).

- **New voice for Jeschischek.** He currently reuses Knurpsi's raw ElevenLabs
  voice with a separate processing profile
  ([characters-and-voices.md](skills/lkp-show-production/references/characters-and-voices.md)).
  In Czech it sounds like an over-eager, pushy salesman with a noticeable
  foreign accent. He needs his own voice: calmer, wiser and slightly
  higher-pitched, with natural native-sounding Czech. It must be a voice available on
  the free ElevenLabs plan, which may limit the choice; audition several
  candidates on the same Czech lines before choosing.
- **Character design review.** Review Jeschischek's hedgehog design (shared SVG
  rig, `src/characters/Hedgehog.tsx`, `src/characters/ChristmasProps.tsx`).
- **Scene redesign.** Redesign all four films (`src/intermissions/video/Christmas.tsx`)
  to carry less unnecessary on-screen text and look better visually. The
  fireplace scene (`christmas-fireplace`) needs it most.

Done when: the new voice is cached for all his lines, the redesigned films are
re-rendered, reviewed in the gallery and republished, ideally before December 1
of the year they air.

## 2. Redesign the LKP logo and interstitial animations

2026-12-27 — The selected 01 rainbow L with transparent crossings and the yellow-ended 6F ribbon are implemented in source, and masters are rendered. Check the published picture, readability and motion on a physical receiver before closing.

Added 2026-11-28. The channel logo (`assets/logo/lkp-logo.svg`) and the
interstitial/ident animations (`src/branding/`, `src/intermissions/`) should
look more professional.

Done when: a new logo and matching ident/interstitial set are approved,
rendered and published, and the on-screen logo, EPG branding and web player
use the new design consistently.

## 3. Cover source-channel logos with the LKP logo

2026-12-27 — The off-air version uses source-specific picture repair behind the transparent LKP logo. Reviewed 26 sample corners and checked the two ČT mark styles at two points in all 64 current episodes. Check other copies, moving detail and receiver output before closing.

Added 2026-11-28. Programmes acquired from other broadcasters still show their
channel logo in the top-left corner. Only the LKP logo should be visible.

- Keep the selected 01 rainbow L transparent with its normal corner animation.
- Match the repair region to the source mark and skip known clean copies.
- Check that the cover stays in place for the whole programme, including
  credits, and doesn't affect sources that have no logo.

Done when: no other broadcaster's logo is visible on air for any acquired
programme, and the choice is covered by tests.

## 4. Add Claude Haiku as a second LN curation provider

Added 2026-11-29. LN curation (the automatic suitability check for Lundenburg
Nacht candidates, `src/acquisition/nacht-classification.ts`) currently uses
only the ChatGPT sign-in. Add Claude Haiku (`claude-haiku-5-5`) as a second
provider: each request picks OpenAI or Claude at random and, if the chosen one
is out of usage, falls back to the other.

Checked 2026-11-29; it fits the existing design:

- The classifier already goes through one provider interface
  (`NachtClassifierProvider.decide`, built in `configuredNachtProvider`), so a
  Claude provider and a random-with-fallback wrapper slot in there without
  touching the acquisition logic.
- "Out of usage" is already a distinct error: `AiError` kind `allowance`
  (`src/ai/errors.ts`). Fall back on `allowance`, `rate-limit` and `service`;
  don't fall back on `configuration` or `output`.
- No extra cost: Claude runs through the Claude Code CLI installed on the Pi
  and signed in with the existing Claude subscription (no API key, no
  pay-per-use). Call it headless, e.g. `claude -p --model haiku
  --output-format json --json-schema <nachtSchema>` with all tools disabled,
  the prompt on stdin, and a timeout. Requests count against the
  subscription's usage limits, shared with interactive use; keep the shared
  daily request cap.
- Map the CLI's "usage limit reached" result to `allowance` and a signed-out
  CLI to `authentication`, so the fallback to ChatGPT works. Keep the Ajv
  validation (`validateNachtClassification`) as the final check for both
  providers.
- The Pi is aarch64 and has no Claude Code yet; install it with the native
  installer for the `lundenburg` user and sign in once (browser sign-in,
  done by the user).
- Record which provider decided in the cached classification and the
  acquisition history.
- `npm run acquisition` should show whether each provider is available.

Done when: LN candidates are classified by either provider at random, an
exhausted provider falls back to the other automatically, both paths are
covered by tests with mocked providers, and it runs on the Pi with Claude Code
signed in.

## 5. Teletext (in progress)

Added 2026-11-29. Add a teletext service to the DVB-T broadcast, alongside the
DVB bitmap subtitles.

Implemented 2026-12-12 and documented in
[BROADCAST-MEDIA.md](BROADCAST-MEDIA.md#dvb-t-teletext): an EBU teletext
carousel in the transport stream (PID `0x130`) with index, now/next, a seven-day
guide that refreshes from the schedule, weather, joke, cast and channel pages,
and page 888 subtitles from the prepared text cues. File tests pass.

Still to do:

- Run the supervised receiver trial: set `teletext.enabled: true` in
  `config/lkp.yaml` (it is `false` until then) and check the index, now/next,
  guide refresh and page 888 during a subtitled programme and across a break
  on the household TVs.
- Fix whatever the TVs show up, then leave teletext enabled.

Done when: the TVs show the teletext pages, the programme pages update
automatically from the schedule, and teletext subtitles work for at least one
subtitled programme.

## 6. Show trailer interstitials (in progress)

Added 2026-11-29. A short trailer for each show: one LKP character briefly
introduces the show and says when it runs, in the show's own language, while a
clip of the show plays silently behind them. At most 12 seconds each.

Implemented 2026-12-12 and documented in
[INTERMISSIONS.md](INTERMISSIONS.md#schedule-matched-show-trailers):
`npm run trailers -- plan | render | approve | refresh --publish` plans
placements from the next seven days of the schedule, picks footage
automatically (OCR and motion checks, first third of early episodes), renders
from the speech cache, and publishes only reviewed, approved masters. Playout
falls back to the original intermission if the programme moved. The optional
`lkp-trailers` timer refreshes placements four times a day and never renders.

Still to do:

- Enable the `lkp-trailers` timer on the production checkout.
- Masters are rendered on the PC. When programmes move to a new time, prepare
  the new time recording and master there without manual steps.
- Fill missing speech-cache lines (`render TRAILER_ID --audio tts`, within the
  free ElevenLabs allowance), then review and approve a trailer for every
  regular show. Check each shot for spoilers, source logos and text the OCR
  missed.
- Later: announce new shows and new seasons ("New episodes of Bluey!"), still
  reviewed before publishing. The planner does not do this yet.

Done when: every regular show has an approved trailer that airs as an
interstitial, and the air-time line matches the current schedule.
