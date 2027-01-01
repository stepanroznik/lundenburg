# Broadcast audio and teletext

## Loudness

LKP prepares the first on-air audio track in stereo at 48 kHz. FFmpeg measures
it and applies two-pass EBU R 128 normalization to −23 LUFS, with a −2 dBTP
processing ceiling. The encoded result is measured again and accepted within
±1 LU and below −1 dBTP. The extra headroom accommodates the broadcast MP2 and
Internet AAC encodes. The measured gain preserves programme dynamics, with
oversampled peak limiting for transients that would exceed the ceiling.
Sources already within 0.5 LU of the target and beneath the peak ceiling keep
their source audio. Audio below the loudness meter’s absolute gate remains
quiet. Assets without audio use silence once they have been indexed by the
loudness job.

The audio cache and its input/output measurements live below
`.generated/lkp-loudness/` on the media drive. A record is bound to the asset’s
path, size, and modification time. Playout seeks the prepared audio at the
same source offset as the picture. It uses the original audio while a cache is
unavailable. The cache keeps source video, audio tracks, caption tracks, time
ranges, and programme durations intact. The status report identifies assets
still awaiting normalization.

New acquisitions and advertisements prepare the cache before publication.
New weather editions, intermissions, ad bumpers, and Nacht presentation masters
prepare audio during their offline render. The maintenance job prioritizes ads,
published generated masters, and upcoming programmes before the rest of the
catalogue. It checks the media mount, storage reserve, and playout protection
throughout processing. It operates independently of the continuous encoder.

```bash
npm run lkp -- media loudness --report
npm run lkp -- media loudness --report --ads-only
npm run lkp -- media loudness --ads-only --minutes 20
npm run lkp -- media loudness --generated-only --minutes 20

# Production Pi, with the usual repo and media mount paths
install -D -m 0644 deploy/systemd/lkp-loudness.service ~/.config/systemd/user/lkp-loudness.service
install -D -m 0644 deploy/systemd/lkp-loudness.timer ~/.config/systemd/user/lkp-loudness.timer
systemctl --user daemon-reload
systemctl --user enable --now lkp-loudness.timer
journalctl --user -u lkp-loudness.service
```

Run manual backfills at idle CPU and I/O priority, on cores 0–1 on the Pi.
The user timer applies these settings and bounds each batch. Run the report
after backfill and compare an actual programme and ad transition on the receiver
at a fixed volume.

## DVB-T teletext

LKP can add an EBU System B carousel to the existing transport multiplex. The
PMT carries the DVB teletext descriptor and the private PES stream on
PID `0x130`. The pacer substitutes only null packets, keeping the configured
mux bitrate, video and audio PIDs, and programme timing. The HLS relay maps
audio and video. Internet-only mode omits the teletext stream.

| Page | Contents |
| --- | --- |
| 100 | Index, with a front of its own while Lundenburg Nacht is on |
| 101 | Now and next |
| 200 | Seven-day guide index, with listings from 210, 220, through 270 |
| 300 | Current published LKP forecast for the four weather cities |
| 400–402 | Daily joke, cast, and channel information |
| 411–415 | One page for each character, with a picture |
| 881, 882, 883, 884 | Subtitles in Czech, German, English and Slovak |
| 888 | Subtitles in the first of these languages that the programme has |

The subtitle pages are opened by their numbers. The program table doesn't announce
them, because TVs would list them a second time beside the bitmap subtitles.
Every subtitle page is always sent, empty when there is no text in its language.

The guide refreshes from the authoritative SQLite schedule every ten seconds.
Guide times use Prague civil time. Page 300 uses the latest valid published
weather data and indicates when it is unavailable. The broadcaster makes no
weather or subtitle provider requests.

The subtitle pages use cached text cues. Bitmap DVB
subtitle streams stay selectable separately. Caption timing follows the actual
source seek and the content ranges in the playback plan. The pages clear at
gaps and piece boundaries. Captions are wrapped to fit Level 1 teletext. Letters
outside the national character set (ň, ď, ó, Č) are sent in packets X/26; a TV
that doesn't read those shows the plain letter.

The pictures are drawn in `scripts/teletext-art/pictures.ts`. After a change, run
`npx tsx scripts/teletext-art/make.ts`, which writes `src/teletext-art.ts`.

Prepare text cues with the normal subtitle workflow.

```bash
npm run subtitles:prepare -- --id MEDIA_ID
npm run subtitles:prepare -- --weather-only
```

For file tests, use a throwaway copy of the app configuration with
`teletext.enabled: true`, a scratch database/runtime, and the dry-run
broadcaster. Inspect the result on a machine with FFmpeg’s libzvbi decoder.

```bash
tsp -I file preview.ts -P tables --pid 0x1000 --max-tables 1 -O drop
ffprobe -v error -show_streams preview.ts
ffmpeg -txt_page 100 -txt_format text -i preview.ts -map 0:s:0 -f srt -
ffmpeg -txt_page 888 -txt_format text -i preview.ts -map 0:s:0 -f srt -
```

`teletext.enabled` in the station configuration has been `true` since 31 December
2026; a change takes effect at the next playout start. All pages come round in
about 10 seconds, and page 100 about every 2 seconds. On the household TVs, check
the index, now/next, guide refresh, and page 888 during a subtitled programme and
across a break. A TV that was on the channel before teletext was switched on may
need to change channel once, or search for channels again.

Standards and processing references

- [ETSI EN 300 472 transport encapsulation](https://www.etsi.org/deliver/etsi_en/300400_300499/300472/01.04.01_60/en_300472v010401p.pdf)
- [ETSI EN 300 706 Level 1 pages](https://www.etsi.org/deliver/etsi_en/300700_300799/300706/01.02.01_60/en_300706v010201p.pdf)
- [ETSI EN 300 468 DVB teletext descriptor](https://www.etsi.org/deliver/etsi_en/300400_300499/300468/01.17.01_60/en_300468v011701p.pdf)
- [FFmpeg loudnorm](https://ffmpeg.org/ffmpeg-filters.html#loudnorm)
