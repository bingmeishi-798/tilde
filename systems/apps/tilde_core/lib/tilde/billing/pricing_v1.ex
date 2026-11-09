defmodule Tilde.Billing.PricingV1 do
  @moduledoc "First Tilde billing catalog shipped with the 2026-06 billing launch."

  @effective_at ~U[2026-06-01 00:00:00Z]
  @annual_effective_at ~U[2026-09-01 00:00:00Z]
  @pro_plus_effective_at ~U[2026-09-30 00:00:00Z]
  @policy %{"llm_models" => %{"mode" => "unrestricted", "models" => []}}

  @spec catalog() :: map()
  def catalog do
    %{
      name: "tilde_pricing_v1",
      provider: "stripe",
      packages: [
        package("tilde_value", "Tilde Value", "Tilde subscription for regular personal usage."),
        package("tilde_pro", "Tilde Pro", "Tilde subscription for heavier personal usage."),
        package(
          "tilde_pro_plus",
          "Tilde Pro Plus",
          "Tilde subscription with 80M credits per month."
        ),
        package("tilde_max", "Tilde Max", "Tilde subscription for high-volume personal usage."),
        package(
          "tilde_addon_4m",
          "Tilde 4M Credit Pack",
          "One-time Tilde credits until the end of the UTC month in which payment completes."
        ),
        package(
          "tilde_addon_8m",
          "Tilde 8M Credit Pack",
          "One-time Tilde credits until the end of the UTC month in which payment completes."
        ),
        package(
          "tilde_addon_20m",
          "Tilde 20M Credit Pack",
          "One-time Tilde credits until the end of the UTC month in which payment completes."
        )
      ],
      versions: [
        version(
          "tilde_value",
          "Tilde Value",
          lookup_key("value_v1"),
          "subscription",
          "month",
          20_000_000,
          "current_period",
          2_000,
          "Tilde Value monthly plan: 20M credits per month."
        ),
        version(
          "tilde_pro",
          "Tilde Pro",
          lookup_key("pro_v1"),
          "subscription",
          "month",
          60_000_000,
          "current_period",
          6_000,
          "Tilde Pro monthly plan: 60M credits per month."
        ),
        version(
          "tilde_pro_plus",
          "Tilde Pro Plus",
          lookup_key("pro_plus_v1"),
          "subscription",
          "month",
          80_000_000,
          "current_period",
          8_000,
          "Tilde Pro Plus monthly plan: 80M credits per month."
        )
        |> Map.merge(%{version: "2026-09-30", effective_at: @pro_plus_effective_at}),
        version(
          "tilde_max",
          "Tilde Max",
          lookup_key("max_v1"),
          "subscription",
          "month",
          500_000_000,
          "current_period",
          20_000,
          "Tilde Max monthly plan: 500M credits per month."
        ),
        version(
          "tilde_value",
          "Tilde Value",
          lookup_key("value_annual_v1"),
          "subscription",
          "year",
          20_000_000,
          "current_period",
          20_000,
          "Tilde Value annual plan: billed yearly with 20M credits granted per month."
        )
        |> annual_version(),
        version(
          "tilde_pro",
          "Tilde Pro",
          lookup_key("pro_annual_v1"),
          "subscription",
          "year",
          60_000_000,
          "current_period",
          60_000,
          "Tilde Pro annual plan: billed yearly with 60M credits granted per month."
        )
        |> annual_version(),
        version(
          "tilde_pro_plus",
          "Tilde Pro Plus",
          lookup_key("pro_plus_annual_v1"),
          "subscription",
          "year",
          80_000_000,
          "current_period",
          80_000,
          "Tilde Pro Plus annual plan: billed yearly with 80M credits granted per month."
        )
        |> Map.merge(%{version: "2026-09-30-annual", effective_at: @pro_plus_effective_at}),
        version(
          "tilde_max",
          "Tilde Max",
          lookup_key("max_annual_v1"),
          "subscription",
          "year",
          500_000_000,
          "current_period",
          200_000,
          "Tilde Max annual plan: billed yearly with 500M credits granted per month."
        )
        |> annual_version(),
        version(
          "tilde_addon_4m",
          "Tilde 4M Credit Pack",
          lookup_key("addon_4m_v1"),
          "one_time",
          "once",
          4_000_000,
          "current_month",
          499,
          "Tilde 4M one-time credit pack until the end of the UTC month in which payment completes."
        ),
        version(
          "tilde_addon_8m",
          "Tilde 8M Credit Pack",
          lookup_key("addon_8m_v1"),
          "one_time",
          "once",
          8_000_000,
          "current_month",
          999,
          "Tilde 8M one-time credit pack until the end of the UTC month in which payment completes."
        ),
        version(
          "tilde_addon_20m",
          "Tilde 20M Credit Pack",
          lookup_key("addon_20m_v1"),
          "one_time",
          "once",
          20_000_000,
          "current_month",
          1_999,
          "Tilde 20M one-time credit pack until the end of the UTC month in which payment completes."
        )
      ]
    }
  end

  # Stripe price lookup keys are provider-registered names. The prefix is
  # deploy-time configuration (`:tilde_core, :stripe_lookup_key_prefix`).
  defp lookup_key(suffix) do
    prefix = SystemsRuntime.get_env(:tilde_core, :stripe_lookup_key_prefix, "tilde")
    prefix <> "_" <> suffix
  end

  defp package(code, name, description) do
    %{
      code: code,
      surface: "tilde",
      name: name,
      status: "active",
      metadata: %{"description" => description}
    }
  end

  defp annual_version(version) do
    %{version | version: "2026-09-annual", effective_at: @annual_effective_at}
  end

  defp version(
         package_code,
         name,
         lookup_key,
         kind,
         billing_period,
         credits,
         grant_period,
         amount,
         description
       ) do
    %{
      package_code: package_code,
      name: name,
      version: "2026-06",
      surface: "tilde",
      kind: kind,
      billing_period: billing_period,
      grant_credits: credits,
      grant_period: grant_period,
      currency: "usd",
      amount_minor: amount,
      usage_policy:
        Map.merge(@policy, %{"stripe_lookup_key" => lookup_key, "description" => description}),
      effective_at: @effective_at,
      status: "active",
      provider_lookup_key: lookup_key
    }
  end
end
