# Private sources

Upstream pins private runtime components here through `sources.lock.json` and
`.runtime-sources/`. This checkout carries none of them on purpose: a personal
project should not point at a repository it cannot fetch.

The one entry upstream locks is `live_asr` (`AFK-surf/meetnative`), the native
meeting ASR runtime. It is not part of the public source. A build without it
still has live dictation through the public `tilde_sherpa_asr` provider
(`systems/apps/tilde_sherpa_asr`) and the local sherpa-onnx streaming service.
`SalixMeetNative.ASR.provider/0` falls back to the platform transcription tier
when neither is configured.

`systems/Dockerfile` copies `systems/private`, so a checkout that does carry
sources still ships them; an empty directory is valid.
