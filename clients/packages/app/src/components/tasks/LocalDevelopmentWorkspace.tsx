import { useTildeMessages } from "@tilde/i18n/react";
import type { LocalDevelopmentHistory, getNativeBridge } from "@tilde/native-bridge";
import { Button } from "@tilde/ui/components/Button";
import { ContentHeader } from "@tilde/ui/components/content-header";
import { ScrollArea } from "@tilde/ui/components/scroll-area";
import { useEffect, useRef, useState } from "react";
import { DiffBlock } from "../chat/tasks/CodingSession";
import { LocalDevelopmentDialog } from "./LocalDevelopmentDialog";

const agentName = (agent: "codex" | "claude") =>
  agent === "codex" ? "Codex" : "Claude Code";

export function LocalDevelopmentWorkspace({
  bridge,
  onBack,
  onAskTilde,
}: {
  bridge: ReturnType<typeof getNativeBridge>["localDevelopment"];
  onBack: () => void;
  onAskTilde: (file: string, diff: string) => Promise<void>;
}) {
  const messages = useTildeMessages();
  const [runs, setRuns] = useState<LocalDevelopmentHistory["runs"]>([]);
  const [loaded, setLoaded] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<{
    id: string;
    files: string[];
    file?: string;
    diff: string;
    truncated: boolean;
    loading: boolean;
    error: boolean;
  }>();
  const request = useRef(0);

  useEffect(() => {
    let current = true;
    let received = false;
    const unsubscribe = bridge.history.subscribe((history) => {
      received = true;
      setRuns(history.runs);
      setLoaded(true);
      setHistoryError(false);
    });
    void bridge.history.get().then(
      (history) => {
        if (!current || received) return;
        setRuns(history.runs);
        setLoaded(true);
      },
      () => {
        if (current && !received) setHistoryError(true);
      }
    );
    return () => {
      current = false;
      unsubscribe();
    };
  }, [bridge]);

  const run = runs.find((entry) => entry.id === selected) ?? runs[0];
  const currentReview = review?.id === run?.id ? review : undefined;
  const labels = {
    running: messages.tasks_local_dev_running(),
    done: messages.tasks_local_dev_done(),
    failed: messages.tasks_local_dev_agent_failed(),
    setup_failed: messages.tasks_local_dev_setup_failed(),
    interrupted: messages.tasks_local_dev_interrupted(),
  };

  async function viewChanges(id: string, file?: string) {
    const revision = ++request.current;
    let files = file && review?.id === id ? review.files : [];
    let truncated = file && review?.id === id ? review.truncated : false;
    setReview({ id, files, diff: "", truncated, loading: true, error: false });
    try {
      if (!file) {
        const listing = await bridge.readChanges({ id, list: true });
        if (revision !== request.current) return;
        files = listing.files ?? [];
        truncated = listing.truncated ?? false;
        file = files[0];
      }
      const { diff } = file ? await bridge.readChanges({ id, file }) : { diff: "" };
      if (revision !== request.current) return;
      setReview({
        id,
        files,
        ...(file ? { file } : {}),
        diff,
        truncated,
        loading: false,
        error: false,
      });
    } catch {
      if (revision !== request.current) return;
      setReview({
        id,
        files,
        ...(file ? { file } : {}),
        diff: "",
        truncated,
        loading: false,
        error: true,
      });
    }
  }

  function closeReview() {
    request.current++;
    setReview(undefined);
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ContentHeader>
        <Button hierarchy="secondary-gray" size="sm" onPress={onBack}>
          {messages.tasks_local_dev_back()}
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-medium">
          {messages.tasks_local_dev_title()}
        </h1>
        <Button size="sm" onPress={() => setCreating(true)}>
          {messages.tasks_local_dev_new()}
        </Button>
      </ContentHeader>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
        <ScrollArea className="min-h-0 min-w-0 border-r border-border-primary">
          <ul
            aria-label={messages.tasks_local_dev_history()}
            className="flex flex-col gap-xs p-md"
          >
            {runs.map((entry) => (
              <li key={entry.id}>
                <Button
                  aria-pressed={entry.id === run?.id}
                  className="h-auto w-full min-w-0 justify-start whitespace-normal text-left"
                  hierarchy={entry.id === run?.id ? "secondary-gray" : "tertiary-gray"}
                  onPress={() => {
                    setSelected(entry.id);
                    closeReview();
                  }}
                  size="sm"
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="line-clamp-2 break-words">
                      {entry.prompt || entry.branch || agentName(entry.agent)}
                    </span>
                    <span className="text-xs text-secondary">
                      {agentName(entry.agent)} · {labels[entry.state]}
                    </span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </ScrollArea>
        <ScrollArea className="min-h-0 min-w-0">
          <div className="flex min-w-0 flex-col gap-md p-lg">
            {historyError && (
              <p role="alert">{messages.tasks_local_dev_history_error()}</p>
            )}
            {!historyError && !run && (
              <p className="text-secondary">
                {loaded ? messages.tasks_local_dev_empty() : messages.common_loading()}
              </p>
            )}
            {run && (
              <>
                <h2 className="break-words text-lg font-medium">
                  {run.prompt || run.branch || agentName(run.agent)}
                </h2>
                <p className="text-sm text-secondary">
                  {agentName(run.agent)} · {labels[run.state]}
                </p>
                {run.repository && (
                  <p className="break-all text-sm text-secondary">{run.repository}</p>
                )}
                {run.path && (
                  <p className="break-all text-sm text-secondary">
                    {run.branch} · {run.path}
                  </p>
                )}
                <div className="flex flex-wrap gap-sm">
                  <Button
                    aria-pressed={!currentReview}
                    hierarchy="secondary-gray"
                    size="sm"
                    onPress={closeReview}
                  >
                    {messages.tasks_local_dev_output()}
                  </Button>
                  {run.path && (
                    <Button
                      aria-pressed={!!currentReview}
                      hierarchy="secondary-gray"
                      size="sm"
                      onPress={() => void viewChanges(run.id)}
                    >
                      {messages.tasks_local_dev_changes()}
                    </Button>
                  )}
                </div>
                {currentReview ? (
                  <>
                    {currentReview.files.length > 0 && (
                      <ul
                        aria-label={messages.tasks_local_dev_changes()}
                        className="flex max-h-48 flex-col gap-xs overflow-auto"
                      >
                        {currentReview.files.map((file) => (
                          <li key={file}>
                            <Button
                              aria-pressed={file === currentReview.file}
                              hierarchy="tertiary-gray"
                              size="sm"
                              className="h-auto whitespace-normal break-all text-left"
                              onPress={() => void viewChanges(run.id, file)}
                            >
                              {file}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {currentReview.truncated && (
                      <p className="text-sm text-secondary">
                        {messages.tasks_local_dev_files_truncated()}
                      </p>
                    )}
                    {currentReview.file &&
                      currentReview.diff.length > 0 &&
                      currentReview.diff.length <= 6000 && (
                        <Button
                          hierarchy="secondary-gray"
                          size="sm"
                          onPress={() => {
                            if (currentReview.file)
                              void onAskTilde(currentReview.file, currentReview.diff);
                          }}
                        >
                          {messages.tasks_local_dev_review_in_chat()}
                        </Button>
                      )}
                    {currentReview.error ? (
                      <p role="alert">{messages.tasks_local_dev_changes_failed()}</p>
                    ) : currentReview.loading ? (
                      <p>{messages.common_loading()}</p>
                    ) : currentReview.diff ? (
                      <DiffBlock diff={currentReview.diff} wrap />
                    ) : (
                      <p>{messages.tasks_local_dev_no_changes()}</p>
                    )}
                  </>
                ) : (
                  <pre
                    aria-label={messages.tasks_local_dev_output()}
                    className="whitespace-pre-wrap break-words rounded-md bg-quaternary p-md text-sm"
                  >
                    {run.output || messages.tasks_local_dev_empty_output()}
                  </pre>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </div>
      {creating && (
        <LocalDevelopmentDialog
          bridge={bridge}
          open
          onClose={() => setCreating(false)}
          onLaunched={(newRuns) => {
            setSelected(newRuns[0]?.id);
            setRuns((old) => [
              ...newRuns,
              ...old.filter((entry) => !newRuns.some((next) => next.id === entry.id)),
            ]);
            closeReview();
            setCreating(false);
          }}
        />
      )}
    </section>
  );
}
