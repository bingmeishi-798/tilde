import { useTildeMessages } from "@tilde/i18n/react";
import type {
  LocalDevelopmentLaunchInput,
  LocalDevelopmentLaunchOutput,
  LocalDevelopmentStatus,
  getNativeBridge,
} from "@tilde/native-bridge";
import { Button } from "@tilde/ui/components/Button";
import { Checkbox } from "@tilde/ui/components/checkbox";
import { Dialog } from "@tilde/ui/components/dialog";
import { InputField } from "@tilde/ui/components/input";
import { useEffect, useRef, useState } from "react";

type Agent = LocalDevelopmentLaunchInput["agents"][number];
const agents = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude Code" },
] as const;

export function LocalDevelopmentDialog({
  bridge,
  open,
  onClose,
  onLaunched,
}: {
  bridge: ReturnType<typeof getNativeBridge>["localDevelopment"];
  open: boolean;
  onClose: () => void;
  onLaunched: (runs: LocalDevelopmentLaunchOutput["runs"]) => void;
}) {
  const messages = useTildeMessages();
  const [status, setStatus] = useState<LocalDevelopmentStatus | "unreachable">();
  const [check, setCheck] = useState(0);
  const [path, setPath] = useState("");
  const [base, setBase] = useState("");
  const [prompt, setPrompt] = useState("");
  const [selected, setSelected] = useState<Agent[]>(["codex"]);
  const [busy, setBusy] = useState<"pick" | "launch">();
  const operation = useRef(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let current = true;
    setStatus(undefined);
    void bridge.status().then(
      (result) => {
        if (current) {
          setStatus(result);
          setSelected((currentSelection) => {
            const present = currentSelection.filter((agent) =>
              result.agents.includes(agent)
            );
            return present.length ? present : result.agents.slice(0, 1);
          });
        }
      },
      () => {
        if (current) setStatus("unreachable");
      }
    );
    return () => {
      current = false;
    };
  }, [bridge, check, open]);

  const ready =
    status !== undefined &&
    status !== "unreachable" &&
    status.gitReady &&
    status.agents.length > 0;
  const canLaunch =
    ready &&
    !status.runs.some((run) => run.state === "running") &&
    !!path &&
    !!prompt.trim() &&
    !base.trim().startsWith("-") &&
    selected.length > 0;

  async function perform(kind: NonNullable<typeof busy>, action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(kind);
    setError("");
    try {
      await action();
    } catch (reason) {
      const code = (reason as { bridgeError?: { code?: string } } | null)?.bridgeError
        ?.code;
      if (code === "LOCAL_DEVELOPMENT_NO_COMMITS")
        setError(messages.tasks_local_dev_no_commits());
      else if (code === "LOCAL_DEVELOPMENT_BASE_MISSING")
        setError(messages.tasks_local_dev_base_missing());
      else setError(messages.tasks_local_dev_failed());
    } finally {
      operation.current = false;
      setBusy(undefined);
    }
  }

  return (
    <Dialog
      actions={[
        {
          label: messages.common_close(),
          hierarchy: "secondary-gray",
          disabled: !!busy,
          onPress: onClose,
        },
        {
          label: messages.tasks_local_dev_start(),
          hierarchy: "primary",
          disabled: !!busy || !canLaunch,
          onPress: () => {
            if (!canLaunch) return;
            void perform("launch", async () => {
              const result = await bridge.launch({
                path,
                ...(base.trim() ? { base: base.trim() } : {}),
                agents: selected,
                prompt: prompt.trim(),
              });
              setPrompt("");
              onLaunched(result.runs);
            });
          },
        },
      ]}
      description={messages.tasks_local_dev_description()}
      isDismissable={!busy}
      isOpen={open}
      onOpenChange={(next) => {
        if (!next && !operation.current) onClose();
      }}
      title={messages.tasks_local_dev_title()}
    >
      <div className="flex flex-col gap-md">
        {!ready ? (
          <>
            <output className="text-sm text-secondary">
              {status === undefined
                ? messages.tasks_local_dev_checking()
                : status === "unreachable"
                  ? messages.tasks_local_dev_unreachable()
                  : status.gitReady
                    ? messages.tasks_local_dev_missing_agents()
                    : messages.tasks_local_dev_missing()}
            </output>
            {status && (
              <Button
                hierarchy="secondary-gray"
                onPress={() => setCheck((value) => value + 1)}
                size="sm"
              >
                {messages.common_retry()}
              </Button>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-col gap-xs">
              <Button
                hierarchy="secondary-gray"
                isDisabled={!!busy}
                onPress={() =>
                  void perform("pick", async () => {
                    const picked = await bridge.pickRepository();
                    if (picked.path) {
                      setPath(picked.path);
                      setBase("");
                    }
                  })
                }
                size="sm"
              >
                {messages.tasks_local_dev_choose()}
              </Button>
              {path && (
                <p className="break-all text-sm text-secondary">
                  {messages.tasks_local_dev_repository()} · {path}
                </p>
              )}
            </div>
            <InputField
              disabled={!!busy}
              hint={messages.tasks_local_dev_base_hint()}
              label={messages.tasks_local_dev_base()}
              maxLength={240}
              onChange={(event) => setBase(event.target.value)}
              value={base}
            />
            <label className="flex flex-col gap-xs text-sm text-primary">
              {messages.tasks_local_dev_prompt()}
              <textarea
                className="w-full resize-y rounded-md border border-border-primary bg-primary px-sm py-xs focus-visible:shadow-focus-gray"
                disabled={!!busy}
                maxLength={4000}
                onChange={(event) => setPrompt(event.target.value)}
                rows={3}
                value={prompt}
              />
            </label>
            <fieldset className="flex flex-wrap gap-md">
              <legend className="pb-xs text-sm text-primary">
                {messages.tasks_local_dev_agents()}
              </legend>
              {agents.map(({ id, name }) => (
                <Checkbox
                  checked={selected.includes(id)}
                  disabled={!!busy || !status.agents.includes(id)}
                  key={id}
                  label={name}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, id]
                        : current.filter((agent) => agent !== id)
                    )
                  }
                />
              ))}
            </fieldset>
          </>
        )}
        {busy === "launch" && (
          <output className="text-sm text-secondary">
            {messages.tasks_local_dev_starting()}
          </output>
        )}
        {error && (
          <p role="alert" className="text-sm text-error-primary">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
