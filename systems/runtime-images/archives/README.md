# Staged build archives

The image stages that need third-party sources look here first, so a build can
run without reaching the public download hosts. Each archive is verified
against the digest pinned in [`../runtime-dependencies.lock.json`](../runtime-dependencies.lock.json)
before use; a stale or modified file is rejected, not trusted.

| File | Source |
| --- | --- |
| `silk-v3-decoder.tar.gz` | `silkV3Decoder.tarball` at the pinned revision |

An absent file only means the stage downloads it, so a clean checkout still
builds. Stage one when the network to codeload drops long transfers:

```bash
curl -fL --retry 20 --retry-all-errors --retry-delay 3 \
  -o systems/runtime-images/archives/silk-v3-decoder.tar.gz \
  "$(jq -r .silkV3Decoder.tarball systems/runtime-images/runtime-dependencies.lock.json)"
```

The SILK decoder is what `audio.transcribe` uses for WeChat and QQ voice
messages; ffmpeg has no SILK decoder of its own.