# The :multinode tests require BEAM distribution (epmd + a peer node) plus a
# real connector subprocess; exclude them from the default run and opt in with
# `mix test --include multinode`. The :tilde_voice_cli test builds the Go
# `tilde-voice` CLI; opt in with `mix test --include tilde_voice_cli`.
ExUnit.start(exclude: [:multinode, :tilde_voice_cli, :voice_swift_http])

# Tenant API keys are Postgres-backed (docs/storage-search.md);
# bring up the shared test repo before the suite boots the apps.
SalixStore.RepoTestSetup.ensure!()
