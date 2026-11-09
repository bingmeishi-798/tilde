defmodule Tilde.Accounts.SSHIdentitiesTest do
  use Tilde.DataCase, async: false
  alias Tilde.Accounts.SSHIdentities

  setup do
    Tilde.AuthChallengeStore.Memory.reset!()
    :ok
  end

  test "enrollment binds the verified code to a connection and supports revocation" do
    attrs = %{"email" => "ssh-#{SystemsRuntime.Proc.unique_integer([:positive])}@example.com"}
    {:ok, challenge} = Tilde.AuthChallenges.request_ssh_enrollment(attrs, "connection-a")

    assert {:error, :invalid_verification_code} =
             Tilde.AuthChallenges.verify_ssh_enrollment(
               challenge["challenge_id"],
               challenge["code"],
               "connection-b"
             )

    {:ok, challenge} =
      Tilde.AuthChallenges.request_ssh_enrollment(
        %{"email" => "other-#{SystemsRuntime.Proc.unique_integer([:positive])}@example.com"},
        "connection-a"
      )

    assert {:ok, user} =
             Tilde.AuthChallenges.verify_ssh_enrollment(
               challenge["challenge_id"],
               challenge["code"],
               "connection-a"
             )

    assert {:error, :invalid_verification_code} =
             Tilde.AuthChallenges.verify_ssh_enrollment(
               challenge["challenge_id"],
               challenge["code"],
               "connection-a"
             )

    key = SystemsRuntime.Proc.random_bytes(64)
    assert {:ok, identity} = SSHIdentities.enroll(user, key)
    assert {:ok, token} = SSHIdentities.login(key)
    assert {:ok, _, session} = Tilde.Accounts.resolve_session(token)
    assert session["auth_method"] == "ssh_public_key"
    assert :ok = SSHIdentities.revoke(user["id"], identity.id)
    assert {:error, :revoked} = Tilde.Accounts.resolve_session(token)
    assert {:error, :revoked} = SSHIdentities.login(key)
    assert {:error, :key_conflict} = SSHIdentities.enroll(user, key)
  end

  test "a regular login code cannot enroll a key and one key cannot change accounts" do
    {:ok, challenge} =
      Tilde.AuthChallenges.request_email_login(%{
        "email" => "regular-#{SystemsRuntime.Proc.unique_integer([:positive])}@example.com"
      })

    assert {:error, :invalid_verification_code} =
             Tilde.AuthChallenges.verify_ssh_enrollment(
               challenge["challenge_id"],
               challenge["code"],
               "connection"
             )

    {:ok, a} =
      Tilde.Accounts.get_or_create_user_by_email(
        "a-#{SystemsRuntime.Proc.unique_integer([:positive])}@example.com"
      )

    {:ok, b} =
      Tilde.Accounts.get_or_create_user_by_email(
        "b-#{SystemsRuntime.Proc.unique_integer([:positive])}@example.com"
      )

    key = SystemsRuntime.Proc.random_bytes(64)
    {:ok, identity} = SSHIdentities.enroll(a, key)
    assert {:error, :key_conflict} = SSHIdentities.enroll(b, key)
    assert {:error, :not_found} = SSHIdentities.revoke(b["id"], identity.id)
    assert {:ok, _} = SSHIdentities.login(key)
    assert {:ok, _} = SSHIdentities.enroll(a, SystemsRuntime.Proc.random_bytes(64))
    assert length(SSHIdentities.list(a["id"])) == 2
  end

  test "host key persists as readable PEM and survives reload without extra secrets" do
    key = Tilde.SSHHostKey.load_or_create!()
    row = Tilde.Repo.get!(Tilde.SSHHostKey.Key, "default")
    [entry] = :public_key.pem_decode(row.private_key_pem)
    assert :public_key.pem_entry_decode(entry) == key
    assert Tilde.SSHHostKey.load_or_create!() == key

    row |> Ecto.Changeset.change(private_key_pem: "invalid") |> Tilde.Repo.update!()
    assert_raise RuntimeError, ~r/Cannot decode/, &Tilde.SSHHostKey.load_or_create!/0
    assert Tilde.Repo.get!(Tilde.SSHHostKey.Key, "default").private_key_pem == "invalid"
  end
end
