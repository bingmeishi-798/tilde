defmodule TildeSherpaAsr.MixProject do
  use Mix.Project

  def project do
    [
      app: :tilde_sherpa_asr,
      version: "0.1.0",
      build_path: "../../_build",
      config_path: "../../config/config.exs",
      deps_path: "../../deps",
      lockfile: "../../mix.lock",
      elixir: "~> 1.20",
      start_permanent: Mix.env() == :prod,
      deps: deps()
    ]
  end

  def application do
    [extra_applications: [:logger]]
  end

  defp deps do
    [
      {:jason, "~> 1.4"},
      {:salix_meet_native, in_umbrella: true},
      {:websockex, "~> 0.5"}
    ]
  end
end
