import { describe, expect, it } from "vite-plus/test";

import { groupByThread } from "./usageThreadTitles.ts";

const session = (sessionId: string, outputTokens: number) => ({
  sessionId,
  provider: "claude" as const,
  costUsd: 1,
  totals: {
    uncachedInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens,
    reasoningTokens: 0,
  },
});

describe("groupByThread", () => {
  it("merges the sessions of one thread and ranks by tokens", () => {
    const owner = { threadId: "thread", title: "Billing refactor" };
    const threads = groupByThread(
      [session("a", 5), session("outside", 8), session("b", 5)],
      new Map([
        ["a", owner],
        ["b", owner],
      ]),
    );
    expect(threads.map((thread) => [thread.title, thread.totals.outputTokens])).toEqual([
      ["Billing refactor", 10],
      [undefined, 8],
    ]);
  });
});
