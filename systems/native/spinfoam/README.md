# spinfoam runtime pin

`SPINFOAM_VERSION` pins the [spinfoam](https://github.com/AFK-surf/spinfoam)
release that runs Agent background Loops. `SHA256SUMS` is that release's
digest list. `fetch.sh` downloads the release package for the current
platform, verifies it against `SHA256SUMS`, and installs the binary into
`apps/salix_agent/priv/spinfoam`. `mix compile`, CI and the release image all
run the same script. Nothing is compiled from source.

To update, change both files, refetch, and run the `:spinfoam` tagged tests.

The C compiler is embedded, so fetching or running spinfoam needs no
toolchain, sandbox or privilege. Releases ship Linux (x86_64, aarch64, glibc
2.31 or newer) and macOS (x86_64, arm64) packages.

## Offline builds

`fetch.sh` uses an archive staged next to itself when one exists, and only
falls back to the GitHub release URL otherwise. `docker compose build` depends
on this: the release host (`release-assets.githubusercontent.com`) drops long
downloads on some networks, and a failed fetch aborts a build that already
spent hours on the Elixir stage.

The staged file must keep the release's file name, because `fetch.sh` looks it
up in `SHA256SUMS` and verifies the digest before installing it:

```
systems/native/spinfoam/spinfoam-x86_64-unknown-linux-gnu.tar.gz
```

`LOCAL_ARCHIVE=/path/to/archive` overrides the staged location. A stale or
modified archive is rejected by the digest check rather than silently used.
