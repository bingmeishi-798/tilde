# Vendored: CLIProxyAPI (pinned fork base)

`systems/account-proxy` is the Salix subscription worker. It is a Go module that
depends on `github.com/router-for-me/CLIProxyAPI/v8` through a `replace`
directive pointing at `.upstream/`, a Git checkout that `../bootstrap.sh`
materializes.

Upstream publishes CLIProxyAPI only as a Git repository: there is no module
proxy release to resolve, so a build has to obtain the sources over Git from
github.com. This archive removes that requirement for offline checkouts and for
the Docker image build.

| Field | Value |
| --- | --- |
| Upstream | https://github.com/router-for-me/CLIProxyAPI |
| Commit | `d33f63f8e3d98428440ebca5a5b6a981a61ff71e` |
| Archive | `CLIProxyAPI-d33f63f8.tar.gz` (extracts to `.upstream/`) |
| License | see `.upstream/LICENSE` after unpacking |

`bootstrap.sh` applies `../patches/embedded-sdk.patch` on top of this archive,
exactly as it does for a Git fetch, so the vendored and networked paths produce
the same tree.

## Updating

1. `cd systems/account-proxy && rm -rf .upstream`
2. Edit `commit` in `bootstrap.sh` to the new upstream commit.
3. Run `./bootstrap.sh` (needs GitHub access) and confirm the patch still applies.
4. Rebuild the archive so every other checkout and the image build stay offline:
   `tar -czf upstream/CLIProxyAPI-$(echo $COMMIT | cut -c1-12).tar.gz --exclude=.git -C .. .upstream`
5. Keep the archive name referenced by `bootstrap.sh` (`upstream/*.tar.gz`) in sync.
6. Run `go build ./...` in `systems/account-proxy`, then the worker's Go tests.

The archive is the full upstream tree minus `.git` (about 8.7 MB compressed).
It is checked in because the image build has no second source: without it,
`docker compose build` fails on any host that cannot reach github.com over Git.