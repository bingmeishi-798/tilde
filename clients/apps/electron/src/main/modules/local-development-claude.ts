import { z } from "zod";

const maxLine = 128 * 1024;
const eventSchema = z.object({
  type: z.string(),
  message: z
    .object({
      content: z
        .array(
          z.object({
            type: z.string(),
            text: z.string().optional(),
            name: z.string().optional(),
          })
        )
        .optional(),
    })
    .optional(),
  result: z.string().optional(),
});

/** Projects the CLI's JSONL stream to user-visible text and tool names. */
export function claudeProgress(output: (text: string) => void) {
  let remainder = "";
  let discarding = false;
  let lastText: string | undefined;

  return (chunk: string) => {
    const lines = chunk.split("\n");
    const tail = lines.pop() ?? "";
    for (const line of lines) {
      if (!discarding && remainder.length + line.length <= maxLine) {
        let raw: unknown;
        try {
          raw = JSON.parse(remainder + line);
        } catch {
          raw = undefined;
        }
        const event = eventSchema.safeParse(raw);
        if (event.success) {
          const { type, message, result } = event.data;
          if (type === "assistant") {
            for (const block of message?.content ?? []) {
              if (block.type === "text" && block.text) {
                lastText = block.text;
                output(`${block.text}\n`);
              } else if (block.type === "tool_use" && block.name) {
                output(`[${block.name.slice(0, 80)}]\n`);
              }
            }
          } else if (type === "result" && result && result !== lastText) {
            output(`${result}\n`);
          }
        }
      }
      remainder = "";
      discarding = false;
    }
    if (remainder.length + tail.length > maxLine) {
      remainder = "";
      discarding = true;
    } else if (!discarding) {
      remainder += tail;
    }
  };
}
