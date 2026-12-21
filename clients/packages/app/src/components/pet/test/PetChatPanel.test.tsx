import type { ChatAssistantDraft, ChatMessage } from "@tilde/chat-contract";
import { fireEvent, render, screen } from "@tilde/test-utils/render";
import { expect, it, vi } from "vitest";
import { PetChatPanel } from "../PetChatPanel";
import type { PetVoiceState } from "../usePetVoice";

const voice: PetVoiceState = {
  audioLevel: 0,
  error: null,
  mood: "idle",
  phase: "off",
  start: () => undefined,
  stop: () => undefined,
  transcript: "",
};

const message = (id: string, role: "user" | "assistant", text: string) =>
  ({ messageId: id, role, text, source: "server" }) as ChatMessage;

const replyDraft: ChatAssistantDraft = {
  conversationId: "router",
  draftId: "draft",
  responseKey: "reply",
  sourceMessageIds: ["m1"],
  status: "streaming",
  text: "正在回答",
};

it("sends typed words on Enter and shows the reply draft", () => {
  const onSend = vi.fn();
  render(
    <PetChatPanel
      draft={replyDraft}
      error={null}
      loading={false}
      messages={[
        message("m1", "user", "你好"),
        message("m2", "assistant", "**在呢** 🐷\n\n- 第一项\n- 第二项"),
      ]}
      name="小猪"
      onClose={() => undefined}
      onSend={onSend}
      onStartVoice={() => undefined}
      onStopVoice={() => undefined}
      responsePhase="replying"
      voice={voice}
    />
  );
  fireEvent.change(screen.getByLabelText("Say something…"), {
    target: { value: "陪我聊聊" },
  });
  fireEvent.keyDown(screen.getByLabelText("Say something…"), {
    key: "Enter",
    isComposing: true,
  });
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText("Say something…"), {
    key: "Enter",
    shiftKey: false,
  });
  expect(onSend).toHaveBeenCalledWith("陪我聊聊");
  expect(screen.getByText("正在回答")).toBeTruthy();
  expect(screen.getByText("Router is replying…")).toBeTruthy();
  expect(screen.getByText("在呢").closest("strong")).toBeTruthy();
  expect(screen.getByText("🐷")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it("keeps the completed draft visible until the canonical reply takes its place", () => {
  const props = {
    error: null,
    loading: false,
    name: "小猪",
    onClose: () => undefined,
    onSend: () => undefined,
    onStartVoice: () => undefined,
    onStopVoice: () => undefined,
    voice,
  };
  const { rerender } = render(
    <PetChatPanel
      {...props}
      draft={{ ...replyDraft, status: "completed" }}
      messages={[]}
    />
  );
  expect(screen.getByText(replyDraft.text)).toBeTruthy();
  rerender(
    <PetChatPanel
      {...props}
      draft={undefined}
      messages={[message("m2", "assistant", replyDraft.text)]}
    />
  );
  expect(screen.getAllByText(replyDraft.text)).toHaveLength(1);
});

it("tells the reader the pet is listening", () => {
  render(
    <PetChatPanel
      draft={undefined}
      error={null}
      loading={false}
      messages={[]}
      name="小猪"
      onClose={() => undefined}
      onSend={() => undefined}
      onStartVoice={() => undefined}
      onStopVoice={() => undefined}
      voice={{ ...voice, phase: "listening" }}
    />
  );
  expect(screen.getByText("Listening…")).toBeTruthy();
});

it("keeps the typed reply in the composer if the send is refused", async () => {
  render(
    <PetChatPanel
      draft={undefined}
      error={null}
      loading={false}
      messages={[]}
      name="小猪"
      onClose={() => undefined}
      onSend={() => Promise.reject(new Error("Send rejected"))}
      onStartVoice={() => undefined}
      onStopVoice={() => undefined}
      voice={voice}
    />
  );
  const composer = screen.getByRole<HTMLTextAreaElement>("textbox");
  fireEvent.change(composer, { target: { value: "你好" } });
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(await screen.findByText("Send rejected")).toBeTruthy();
  expect(composer.value).toBe("你好");
});
