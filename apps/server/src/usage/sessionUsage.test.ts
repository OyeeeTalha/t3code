import { describe, expect, it } from "vite-plus/test";

import { summarizeClaudeSession } from "./sessionUsage.ts";

const assistant = (id: string, output: number, content: unknown[] = []) =>
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-01-01T00:00:00Z",
    requestId: id,
    sessionId: "s",
    message: {
      id,
      model: "claude-test",
      content,
      usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: output },
    },
  });
const user = (content: unknown) => JSON.stringify({ type: "user", message: { content } });

describe("summarizeClaudeSession", () => {
  it("counts each request once, across turns and subagents", () => {
    const session = summarizeClaudeSession(
      [
        user("go"),
        assistant("a", 1),
        assistant("a", 5, [{ type: "tool_use", id: "t1" }]),
        user([{ type: "tool_result" }]),
        assistant("b", 7),
        "not json",
      ].join("\n"),
      [assistant("c", 2)],
      () => 0.5,
    );
    expect(session).toMatchObject({
      turns: 1,
      toolCalls: 1,
      costUsd: 1.5,
      turnContextTokens: [100],
      totals: { uncachedInputTokens: 30, cachedInputTokens: 270, outputTokens: 14 },
    });
  });
});
