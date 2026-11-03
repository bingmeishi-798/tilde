# Vendored: status-indicator

`clients/packages/ui` renders the `<status-indicator>` web component that the
task status switcher loads lazily. Upstream publishes it only as a Git
repository, so `package.json` used a `github:` dependency that pnpm resolves
over Git. That means every install, and every Docker image build, needs a
working `git`/SSH path to github.com before it can resolve a single 26 KB file.

This directory carries the same file so the repository installs with no Git
transport to GitHub.

| Field | Value |
| --- | --- |
| Upstream | https://github.com/zanwei/status-indicator-web-component |
| Commit | `5dc7d9db6d04fee85b9376e2fb6575fdc079e5e9` |
| Version | 0.1.0 |
| License | MIT (see `LICENSE`) |
| Files | `status-indicator.js` copied verbatim |

`clients/packages/ui/package.json` depends on it through `link:`.

## Updating

1. Fetch the new commit from codeload,
   `https://codeload.github.com/zanwei/status-indicator-web-component/tar.gz/<commit>`.
2. Replace `status-indicator.js`, `LICENSE` and `UPSTREAM-README.md`; update the
   commit above.
3. Run `pnpm install` at the repository root to refresh the lockfile.
4. Run the `@comma/ui` status-indicator tests and the `status-indicator` e2e
   spec before committing.

Do not edit `status-indicator.js`: it is upstream source, and the status
switcher's behaviour (spring animation, drag, shortcuts) is defined there.