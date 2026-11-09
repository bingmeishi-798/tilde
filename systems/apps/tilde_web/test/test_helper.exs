Code.require_file("support/repo_sandbox.ex", __DIR__)
Code.require_file("support/convergence.ex", __DIR__)
Code.require_file("support/workers.ex", __DIR__)

ExUnit.start(exclude: [:live_llm])

# Seed the migrated Salix baseline (cutover markers) in this VM's partition
# database. CI can run TildeWeb's files in a VM without any Salix or `tilde`
# suite, and then nothing else seeds it.
SalixStore.RepoTestSetup.ensure!()

# Match the completed online-release state used by the other product suites,
# including when TildeWeb tests run without loading the BFT test helpers or
# after a suite that left other cutover markers behind.
SalixStore.RepoTestSetup.ensure!()
:ok = SalixStore.AgentConfigurationRollout.open()
:ok = SalixStore.AgentConfigurationRollout.complete()

# Tests check out Tilde.Repo connections; do not depend on tilde_core's helper
# having run first in this VM.
Ecto.Adapters.SQL.Sandbox.mode(Tilde.Repo, :manual)
:ok = SystemsRuntime.DbClock.install!(Tilde.Repo)

# One `mix test` VM runs several apps' suites in turn. Hand the next suite the
# Sandbox's initial :auto mode instead of this suite's :manual one.
ExUnit.after_suite(fn _ ->
  for repo <- [Tilde.Repo, BillingCore.Repo], SystemsRuntime.Proc.whereis(repo) do
    Ecto.Adapters.SQL.Sandbox.mode(repo, :auto)
  end
end)
