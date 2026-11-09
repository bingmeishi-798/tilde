ExUnit.start()

# Tests check out Tilde.Repo connections; do not depend on tilde_core's helper
# having run first in this VM.
Ecto.Adapters.SQL.Sandbox.mode(Tilde.Repo, :manual)
:ok = SystemsRuntime.DbClock.install!(Tilde.Repo)

# One `mix test` VM runs several apps' suites in turn. Hand the next suite the
# Sandbox's initial :auto mode instead of this suite's :manual one.
ExUnit.after_suite(fn _ ->
  for repo <- [Tilde.Repo], SystemsRuntime.Proc.whereis(repo) do
    Ecto.Adapters.SQL.Sandbox.mode(repo, :auto)
  end
end)
