defmodule Comma.Auth.GoogleEmailAuthorityTest do
  use SystemsClock.Case, async: true

  alias Comma.Auth.{GoogleClaims, GoogleEmailAuthority}

  test "only verified Gmail, Googlemail, or exact Workspace hd is authoritative" do
    for {email, hd} <- [
          {"user@gmail.com", nil},
          {"user@googlemail.com", nil},
          {"user@example.com", "example.com"}
        ] do
      assert :authoritative ==
               GoogleEmailAuthority.classify(claims(email, true, hd))
    end
  end

  test "all uncertain or non-authoritative branches fail closed to OTP" do
    cases = [
      claims("user@gmail.com", false, nil),
      claims("user@gmail.com", :invalid, nil),
      claims("user@example.com", true, nil),
      claims("user@example.com", true, "other.example"),
      claims("user@example.com", true, "login.example.com"),
      claims("user@login.example.com", true, "example.com"),
      claims("user@example.com", true, :invalid),
      claims(nil, true, "example.com"),
      %GoogleClaims{
        issuer: "https://accounts.google.com",
        subject: "subject",
        email: "user@gmail.com.evil.test",
        email_verified: true,
        hosted_domain: nil
      },
      %{},
      nil
    ]

    assert Enum.all?(cases, &(GoogleEmailAuthority.classify(&1) == :requires_otp))
  end

  defp claims(email, verified, hosted_domain) do
    %GoogleClaims{
      issuer: "https://accounts.google.com",
      subject: "subject",
      email: email,
      email_verified: verified,
      hosted_domain: hosted_domain
    }
  end
end
