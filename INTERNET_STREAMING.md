# LKP Internet streaming

LKP can send its channel to browsers and Chromecasts as authenticated HLS over
public HTTPS, alongside or instead of DVB-T. This document covers how that path
works, how to install and operate it, and how to troubleshoot lag.

## Architecture

### Output modes

`broadcast.mode` in `config/lkp.yaml` is the only persistent output switch:

| Mode | DVB-T / HackRF | Authenticated HLS |
| --- | --- | --- |
| `dvb` | on | off |
| `internet` | off | on |
| `both` | on | on |

In `both` mode one paced stream feeds both outputs. If either output stops
accepting data, both stall; if either output process exits, playout stops and
systemd restarts `lkp.service`, which also clears the HLS window.

### Media path

```text
lkp.service (playout)                                lkp-internet.service       Tailscale
 FFmpeg per programme ─► pacer ─► FFmpeg HLS relay ─► runtime/internet/hls ─► Node player ─► Funnel ─► viewers
 H.264 + MP2 MPEG-TS              copy H.264,          master.m3u8              127.0.0.1:8080   public HTTPS
                                  MP2 → AAC 128k       stream.m3u8, segments
```

- Playout encodes each programme once to H.264/MP2 MPEG-TS. A long-lived FFmpeg
  relay copies the H.264 video without re-encoding and converts only the audio
  to AAC.
- The relay writes a single-rendition `master.m3u8` that declares codec
  profile/level, resolution and bitrate. Google's Cast HLS player otherwise
  assumes H.264 Main Profile Level 3.0, unlike this channel (see
  [Google's HLS reference](https://developers.google.com/cast/docs/media/streaming_protocols)).
  The master references `stream.m3u8` by relative URI, so signed Cast paths
  stay attached to every request.
- `stream.m3u8` lists 30 four-second segments (two minutes). Another 30 stay on
  disk for slow or retried downloads. Segment numbers are epoch-based, so a
  producer restart never reuses a cached filename. Playlists and segments are
  cleared, by a fixed filename whitelist, when playout starts.
- There is one rendition at broadcast resolution and bitrate, intended for about
  zero to two concurrent viewers. Subtitle streams stay separate inside the
  pipeline, but the web player has no subtitle selector yet.

### Web player and access control

- The Node player listens only on `127.0.0.1:8080`. Tailscale Funnel forwards
  public HTTPS to it, so no router forwarding, domain or public IPv4 is needed.
- HTTP Basic authentication protects the page, scripts, schedule and catalogue
  APIs, playlists and every segment. Only the signed `/cast/TOKEN/...` routes
  (below) work without it.
- A request that throws returns `500 Temporary server error` and logs only the
  error class and message, never the URL, which may contain a Cast capability.
  An error after streaming began closes that response. The server keeps running,
  so active Cast links stay valid.
- Media is served from open file descriptors with socket backpressure, `HEAD`
  and byte ranges. A segment stays readable for the rest of a download even if
  the relay deletes it. Cancelled requests stop disk reads.
- Caching: playlists and signed Cast media are `no-store`; regular segments are
  `private, max-age=20`. Idle HTTP connections are kept for 30 s, longer than
  the four-second request rhythm.

### Browser playback

- Native HLS (Safari, iOS) is preferred where available; elsewhere the page uses
  hls.js. hls.js starts five segments (about 20 s) behind the playlist's live
  edge and keeps up to 45 s buffered.
- Network errors reconnect with backoff (1, 2, 4, then 8 s); media errors try
  in-place recovery first. If the picture does not advance for 12 s while
  playing, the page rebuilds the player.
- The programme card refreshes every 15 s and the timing line every 5 s. Both
  pause while the page is hidden.

### Expected latency and bandwidth

| | Typical value |
| --- | --- |
| Browser with hls.js, behind real time | about 25–30 s (20 s player offset, plus segment production) |
| Safari / iOS native player | about 15–20 s; the player chooses its own offset |
| Chromecast | chosen by Google's receiver; usually similar to native players |
| Per viewer or Chromecast | about 4.1 Mb/s (3.8 Mb/s video, 128 kb/s AAC, TS overhead), about 1.9 GB per hour |
| HLS writes on the Pi | the same 4.1 Mb/s, about 44 GB per day, on the disk holding `runtime/` |

The DVB-T picture therefore leads the Internet stream by tens of seconds; this is
normal. Every viewer downloads separately from the Pi through Funnel, so the Pi's
upstream must carry about 4.5 Mb/s per simultaneous viewer. A Chromecast on the
home network also fetches through the public Funnel URL. Its traffic leaves the
house and comes back, so it counts as a full viewer. Funnel traffic passes
through Tailscale's relay infrastructure, and its throughput is not guaranteed.

## Installation

Install Tailscale from its official Debian repository, then authenticate the
device and enable Funnel for the tailnet. Tailscale prints the browser URLs for
those two owner-authorized steps.

Create the credential file outside the repository with a generated password
(see [Rotate the stream password](#rotate-the-stream-password)).

Install `lkp.service`, `lkp-internet.service` and `lkp-funnel.service` from
`deploy/systemd` (commands in the [README](README.md#systemd)), reload systemd,
and enable all three. `lkp.target` groups them with the weather timer. Funnel's
stable public URL is printed by `tailscale funnel status`.

### Verify an installation

Run these from any machine; replace `HOSTNAME` with the Funnel host name.

```bash
# No credentials: player and stream must both return 401.
curl -s -o /dev/null -w '%{http_code}\n' https://HOSTNAME/
curl -s -o /dev/null -w '%{http_code}\n' https://HOSTNAME/hls/stream.m3u8

# curl prompts for the password, which keeps it out of shell history.
curl -u lkp https://HOSTNAME/hls/stream.m3u8
```

The authenticated playlist must return 200 and list segments. On the Pi:

```bash
systemctl status lkp.service lkp-internet.service lkp-funnel.service
journalctl -u lkp.service -u lkp-internet.service -u lkp-funnel.service --since -10min
```

## Operation

### Rotate the stream password

`/etc/lkp-stream.env` is root-owned, mode 600, and holds `LKP_STREAM_USERNAME`
and `LKP_STREAM_PASSWORD`. The server refuses to start if the password has fewer
than 8 characters; use a random value of at least 20. To generate a new password
without displaying it:

```bash
sudo sh -c 'umask 077; printf "LKP_STREAM_USERNAME=lkp\nLKP_STREAM_PASSWORD=%s\n" "$(openssl rand -base64 30 | tr -d "/+=\n")" > /etc/lkp-stream.env'
sudo systemctl restart lkp-internet.service
```

Then open the file once with `sudoedit /etc/lkp-stream.env` to copy the password
into a password manager. Alternatively, generate it in the password manager and
paste it in with `sudoedit`. Never print it in logs, chat or shared terminals,
and never commit it.

Restarting `lkp-internet.service` does not interrupt playout or HLS production.
Browsers ask for the new password, and every active Chromecast link stops
working (reconnect from the player).

### Updating the web player or relay

- Web player changes (`src/internet*.ts`): run `npm run check` and
  `node --import tsx --test test/internet-*.test.ts`, then restart only
  `lkp-internet.service`.
- Relay options (`internetFfmpegArgs` in `src/playout.ts`, `internet:` in
  `config/lkp.yaml`): restart `lkp.service`. Neither change requires
  rescheduling or touching programme assets.

### Automatic recovery

| Failure | What happens |
| --- | --- |
| A web request throws | `500` for that request; the server keeps running |
| Web server process exits | systemd restarts it in 3 s; Cast links must be renewed |
| Encoder produces nothing for 20 s | Encoder killed, attempt recorded as failed, playout continues |
| Relay, TSDuck or transmitter stops accepting data for 20 s | `lkp.service` exits and systemd restarts it |
| HLS playlist unchanged for 45 s while transport flows | `lkp.service` exits and systemd restarts it |
| Playout process wedged | 90 s systemd watchdog stops and restarts `lkp.service` |

## Chromecast

### Using it

Open the public HTTPS player in a Cast-supported Chrome browser, sign in, and
use **Find Chromecast**. The browser and TV must be on the same local network.
Allow local network access if Chrome asks. Chrome on iOS does not support the
Cast Web Sender SDK. An unavailable browser or a missing device is explained
beside the Cast button; ordinary browser playback continues to work.

**Find Chromecast** stays visible even when background discovery reports no
receivers. It calls `CastContext.requestSession()` directly within the click
gesture, so Chrome can open its device chooser. Picker failures distinguish
cancellation, permission refusal, discovery failure and timeout. On Android,
check **Settings → Apps → Chrome → Permissions → Nearby devices** if no devices
appear. A working YouTube or Netflix app is not a reliable test of web discovery:
those apps use specialized discovery mechanisms (Google's
[discovery troubleshooting guide](https://developers.google.com/cast/docs/discovery)).

### How it works

- The player uses Google's Default Media Receiver, so no receiver registration
  or app ID is needed. It sends the existing H.264/AAC MPEG-TS HLS as a live
  stream.
- Casting is exclusive. Once a TV session starts loading, the browser destroys
  its HLS instance, clears the video source, disables autoplay and controls, and
  stops downloading. It stays suspended through receiver loading, buffering,
  transient unloaded states and load failures. Only ending the Cast session
  restores local playback, at the live edge. **Pause on TV**, **Resume on TV**
  and **Stop casting** control the receiver. Reopening the page can rejoin an
  existing receiver session without restarting its video.
- The sender never seeks, reloads or re-buffers the receiver. Earlier experiments
  with receiver seeks, an automatic reload watchdog and larger MSE-first browser
  buffering (removed after dd3700a) caused device regressions; do not reintroduce
  them without a physical device test.

### Cast access control

A Chromecast does not inherit the browser's HTTP Basic credentials. An
authenticated, same-origin `POST /api/cast` with `X-LKP-Cast: 1` issues a random,
HMAC-signed capability path:

- It lasts six hours and is invalidated by any restart of
  `lkp-internet.service` (the signing key exists only in memory).
- Only `/cast/TOKEN/master.m3u8`, `/cast/TOKEN/stream.m3u8` and
  `/cast/TOKEN/segment-N.ts` accept it. They allow receiver CORS and
  credential-free `GET`/`HEAD`. Everything else still requires the login.
- The issuing endpoint grants no CORS and rejects cross-site requests.
- The password is never embedded in a media URL, sent to the receiver, or stored
  in the page. The player does not persist or log Cast URLs. Treat one as
  private anyway: anyone holding it can watch until it expires.

The content security policy permits Google's SDK on `https://www.gstatic.com` and
the local HLS worker. After Cast changes, also verify authenticated link creation,
unauthenticated signed playlist and segment requests, and unsigned-route
rejection. Device discovery and TV playback still need a physical Chromecast on
the viewer's network.

References: [Google Cast Web Sender integration](https://developers.google.com/cast/docs/web_sender/integrate),
[supported media and CORS](https://developers.google.com/cast/docs/media), and
[supported browsers](https://developers.google.com/cast/docs/web_sender).

## Troubleshooting lag and stalls

### Diagnostics the system records

- **Client reports.** Browsers and Cast senders post waiting, playing and error
  events to authenticated, same-origin `POST /api/playback-health`. The server
  keeps only fixed enums and bounded numbers: media time, seconds buffered ahead,
  live range, media error code and receiver idle reason. URLs, capabilities,
  credentials and device names are discarded. Bodies are capped at 2 KiB and
  ingestion at 120 reports per minute. Receiver reports need the sender page to
  stay open. Logged as `Playback health`.
- **Delivery reports.** The server logs only slow (over 2 s), failed or aborted
  playlist and segment downloads, with category, status and elapsed time, never
  the path or token. Logged as `HLS delivery health`.
- **Playout reports.** `Playout stalled`, `Programme playout failed`,
  `stopped unexpectedly`, `Internet HLS output stalled` and
  `Continuity timing after item` in the `lkp.service` journal.
- **DVB-T reports.** `DVB-T elastic buffer` once a minute from the transmitter,
  with level, inserted/dropped null packets and underruns.

Startup waiting, and cancellations when casting starts or stops, are normal;
neither alone shows a stream fault. Logs use the system journal's retention.

### Step by step

1. **Narrow the scope.** One viewer or everyone? Browser, TV, or also DVB-T? A
   problem on DVB-T and the Internet together points at playout; one on the
   Internet only points at the relay or the network.
2. **Is playout healthy and on time?** On the Pi, in `/home/lundenburg/lundenburg`:

   ```bash
   npm run lkp -- broadcast status
   journalctl -u lkp.service --since -2h | grep -E 'Playout stalled|playout failed|stopped unexpectedly|HLS output stalled'
   ```

3. **Is the relay producing segments?** The newest segment should be at most a
   few seconds old:

   ```bash
   ls -lt --time-style=+%T runtime/internet/hls | head -4
   ```

4. **Did delivery or the client stall?**

   ```bash
   journalctl -u lkp-internet.service --since -2h | grep -E 'HLS delivery health|Playback health|request failed'
   ```

   | Pattern | Likely cause |
   | --- | --- |
   | Slow or aborted segment downloads around the stall | Network path: Pi Wi-Fi, Funnel relay, or the viewer's connection |
   | `waiting` reports with near-zero `bufferAhead`, no slow downloads | Viewer device or browser |
   | Several viewers stall at the same moment | Pi upstream or playout |
   | Playout stall or failure at the same time | Source: media drive, encoder, or CPU contention |

5. **CPU contention or throttling.** Weather rendering and content acquisition
   share CPU cores 0–1 with the live encoder at idle priority. That still costs
   the encoder time through shared caches and memory.

   ```bash
   systemctl list-units 'lkp-*' --state=active
   vcgencmd get_throttled   # 0x0 means no under-voltage or thermal throttling
   vcgencmd measure_temp
   ```

6. **Storage.** HLS writes about 44 GB a day. Check which disk holds the window
   and that it has space. Slow SD-card writes can delay segment publication.

   ```bash
   findmnt -T runtime/internet/hls
   df -h runtime/internet/hls
   ```

7. **Network.**

   ```bash
   nmcli -f IN-USE,SIGNAL,RATE device wifi list
   tailscale netcheck
   tailscale funnel status
   ```

8. **DVB-T only.** Read `DVB-T elastic buffer` lines in the `lkp.service`
   journal. Slowly rising `inserted` or `dropped` counts are normal clock-drift
   compensation. A rising `underruns` count means the transport stream stopped
   arriving (look for playout stalls at that time). If the transmitter itself
   stops, playout reports `HackRF transmitter stopped unexpectedly` and systemd
   restarts the service.
