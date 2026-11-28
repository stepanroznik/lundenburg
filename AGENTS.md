# Lundenburg Kids Premium

## Production Pi

Use `ssh lkp-pi` to connect to the Raspberry Pi without a password. The active LKP working copy on the Pi is `/home/lundenburg/lundenburg`.

Never add SSH passwords, API keys, stream passwords, or their values to source control, `AGENTS.md`, skills, logs, shell command output, or chat replies.

## Runtime credentials

The git-ignored, mode-600 credential file is `runtime/weather/credentials.env` in both this repository and the active Pi working copy. It contains `ELEVENLABS_API_KEY` and `OPENAI_API_KEY`.

`src/weather/speech.ts` reads the ElevenLabs key from that file for uncached spoken weather and voiced skits. OpenAI is not used by the current weather/intermission pipeline, but its key is stored there for future LKP work.

The root-owned `/etc/lkp-stream.env` holds Internet-stream credentials for systemd. Do not print it; inspect only variable names and permissions if maintenance requires it.

## Operating rule

Read `README.md` (its documentation table lists the topic files, such as `WEATHER.md`, `ADVERTISING.md` and `INTERNET_STREAMING.md`), `INTERMISSIONS.md`, and the `$lkp-show-production` skill for production work. Do not start, stop, publish, schedule, or render broadcast assets unless the current request explicitly asks for it.

The maintained production skill is `skills/lkp-show-production/SKILL.md`. Before implementation, compare and pull/merge newer features from the PC, Pi checkout, and active acquisition release, preserving dirty work. After implementation, test the merged features and push/synchronize source, tests, policy, and skill changes to both machines before reporting deployment complete. Never overwrite private runtime credentials or media.
