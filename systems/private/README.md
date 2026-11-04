# Private sources

Upstream pins private runtime components here through `sources.lock.json` and
`.runtime-sources/`. This checkout carries none of them on purpose: a personal
project should not point at a repository it cannot fetch.

The one entry upstream locks is `live_asr` (`AFK-surf/meetnative`), the native
meeting ASR runtime. It is not part of the public source, so
`SalixMeetNative.ASR.provider/0` logs a warning and returns `nil`: the meet
subsystem runs without live transcription. Everything else — Salix, the Comma
product, Bridge For Teams — builds and runs without this directory.

`systems/Dockerfile` copies `systems/private`, so a checkout that does carry
sources still ships them; an empty directory is valid.
