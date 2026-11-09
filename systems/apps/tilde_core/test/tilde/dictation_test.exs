defmodule Tilde.DictationTest do
  use SystemsClock.Case, async: false

  setup do
    Tilde.AuthChallengeStore.Memory.reset!()
    :ok
  end

  test "a dictation ticket opens one socket for the member it was issued to" do
    assert {:ok, %{"ticket" => ticket, "expires_at" => _}} =
             Tilde.Dictation.ticket(%{"id" => "user-dictating"})

    assert {:ok, %{user_id: "user-dictating"}} = Tilde.Dictation.redeem(ticket)
    assert {:error, :invalid_ticket} = Tilde.Dictation.redeem(ticket)
  end

  test "a ticket of another purpose, or no ticket, opens nothing" do
    {:ok, grant} =
      Tilde.Auth.OneTimeCredentials.issue(
        "station_relay",
        %{"user_id" => "user-dictating"},
        60,
        "user-dictating"
      )

    assert {:error, :invalid_ticket} = Tilde.Dictation.redeem(grant.id <> "." <> grant.secret)
    assert {:error, :invalid_ticket} = Tilde.Dictation.redeem("not-a-ticket")
    assert {:error, :invalid_ticket} = Tilde.Dictation.redeem(nil)
  end
end
