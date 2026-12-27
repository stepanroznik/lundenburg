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

## 4. Remove sponsor segments from YouTube downloads (SponsorBlock)

Added 2026-11-28. Every video acquired from YouTube should be checked against
[SponsorBlock](https://sponsor.ajay.app/) data, and its `sponsor` and
`selfpromo` segments removed. Other SponsorBlock categories stay as they are.

- Apply to new YouTube downloads (`src/acquisition/adapters.ts`, `source:
  youtube`) and backfill the existing YouTube library.
- yt-dlp supports this (`--sponsorblock-remove sponsor,selfpromo`); check how
  it interacts with the existing quality checks, durations, schedule entries
  and editorial markers before enabling it.
- Trimmed videos get shorter, so future schedule entries that use them must be
  re-planned around the new lengths (not padded). Replace them through the
  guarded media-replacement path, which updates the schedule and EPG safely.

Done when: new YouTube downloads arrive without sponsor and self-promotion
segments, the existing library has been processed, and the schedule has been
re-planned with the trimmed lengths.

## 5. Add Claude Haiku as a second LN curation provider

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

## 6. Normalize loudness across programmes and ads

Added 2026-11-29. Some ads are much louder than the programmes around them.
Everything on air (programmes, ads, bumpers, intermissions, weather) should
play at a similar perceived volume.

- Ads are re-encoded on download (`src/ads.ts`), but their audio is only
  converted (AAC 48 kHz stereo), not loudness-normalized. Playout
  (`src/playout.ts`) also passes audio through unchanged.
- Measure integrated loudness (EBU R 128, ffmpeg `ebur128`/`loudnorm`) and
  normalize to one target, e.g. −23 LUFS with a true-peak limit. Prefer
  two-pass normalization when an asset is prepared or downloaded, so the live
  encoder stays light on the Pi; store the measurement with the asset.
- Backfill existing ads and check the generated assets (weather already has a
  loudness setting in `config/weather.yaml`).

Done when: switching between a programme and an ad no longer changes the
perceived volume noticeably, the existing ad inventory is normalized, and new
downloads are normalized automatically.

## 7. Improve subtitle acquisition

Added 2026-11-29. Many programmes have no subtitles. Today only sidecar `.srt`
files and embedded tracks are used (Czech, German, English, Slovak; see the
README's subtitle section), and the optional subtitle-service adapters are not
used systematically.

- Search free subtitle websites/APIs (e.g. OpenSubtitles' free tier,
  Podnapisi, Titulky.com for Czech) for both the existing library and every
  newly downloaded episode.
- Match by show, season/episode and duration/release, and check that the
  timing fits the actual file (reject or re-sync mismatches).
- Store results as sidecar files and let `npm run subtitles:prepare` render
  them for DVB. Respect each site's rate limits and terms; never contact these
  services from the live broadcaster.

Done when: a backfill has run over the library, new downloads get subtitles
automatically where available, and a report shows which programmes still have
none.

## 8. Teletext

Added 2026-11-29. Add a teletext service to the DVB-T broadcast (currently
there is none; subtitles are DVB bitmap subtitles, not page 888).

- Pages: programme guide for the coming days, now/next, a few fun pages
  (weather, jokes, channel info, characters), and teletext subtitles
  (page 888) as an alternative to the DVB bitmap subtitles.
- Investigate how to insert EBU teletext into the transport stream that
  ffmpeg/GNU Radio produce, and test it on the household TVs.

Done when: the TVs show the teletext pages, the programme pages update
automatically from the schedule, and teletext subtitles work for at least one
subtitled programme.

## 9. Show trailer interstitials

Added 2026-11-29. A short trailer for each show: one LKP character (Knurpsi,
Sisi, Schalinka, Haluschka, …) briefly introduces the show and says when it
runs, in the show's own language, while a clip of the show plays silently
behind them. Each trailer should be about 12 seconds at most.

- Build on the intermission/character pipeline (`src/intermissions/`,
  `src/characters/`) and the cached ElevenLabs voices; take the air times
  from the schedule so the "when it runs" line stays correct (re-render when
  the slot changes).
- Choose the background clip automatically from an episode, avoiding
  spoilers and on-screen text.
- Later: generate a trailer automatically when a new show appears or a new
  season arrives ("New episodes of Bluey!"), reviewed before it is published.

Done when: every regular show has an approved trailer that airs as an
interstitial, and the air-time line matches the current schedule.
