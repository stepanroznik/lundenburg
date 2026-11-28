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

Added 2026-11-28. The channel logo (`assets/logo/lkp-logo.svg`) and the
interstitial/ident animations (`src/branding/`, `src/intermissions/`) should
look more professional.

Done when: a new logo and matching ident/interstitial set are approved,
rendered and published, and the on-screen logo, EPG branding and web player
use the new design consistently.

## 3. Cover source-channel logos with the LKP logo

Added 2026-11-28. Programmes acquired from other broadcasters still show their
channel logo in the top-left corner. Only the LKP logo should be visible.

- Add LKP logo variants (sizes/backplates) that fully cover each source
  broadcaster's logo position and size.
- Choose the variant per source (show or acquisition source), so each
  programme gets a cover that matches its original logo.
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
