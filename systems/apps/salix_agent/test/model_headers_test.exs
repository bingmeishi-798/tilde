defmodule SalixAgent.ModelHeadersTest do
  use ExUnit.Case, async: true
  alias SalixAgent.ModelHeaders

  test "keeps ordinary headers and reports their names in order" do
    assert {:ok, headers} =
             ModelHeaders.normalize(%{"X-Title" => "Tilde", "x-custom" => "yes"})

    assert headers == %{"X-Title" => "Tilde", "x-custom" => "yes"}
    assert ModelHeaders.names(headers) == ["X-Title", "x-custom"]

    assert ModelHeaders.tuples(headers) |> Enum.sort() == [
             {"X-Title", "Tilde"},
             {"x-custom", "yes"}
           ]
  end

  test "refuses headers that replace the request's identity or framing" do
    for name <- [
          "Authorization",
          "x-api-key",
          "content-type",
          "host",
          "x-opencode-session",
          "Content-Length"
        ] do
      assert {:error, :invalid_input} = ModelHeaders.normalize(%{name => "value"})
    end
  end

  test "refuses control characters, malformed names, and too many headers" do
    assert {:error, :invalid_input} = ModelHeaders.normalize(%{"X-Test" => "a\r\nb"})
    assert {:error, :invalid_input} = ModelHeaders.normalize(%{"Bad Name" => "value"})
    assert {:error, :invalid_input} = ModelHeaders.normalize(%{"X-Test" => 1})

    too_many = Map.new(1..33, fn index -> {"X-Test-#{index}", "value"} end)
    assert {:error, :invalid_input} = ModelHeaders.normalize(too_many)
  end

  test "an absent map means no headers" do
    assert {:ok, headers} = ModelHeaders.normalize(nil)
    assert headers == %{}
    assert ModelHeaders.names(headers) == []
    assert ModelHeaders.tuples(headers) == []
  end
end
