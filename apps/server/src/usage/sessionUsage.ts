import type { UsageSession, UsageTokenTotals } from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";

import { parseClaudeLine } from "../provider/Drivers/claudeUsage.ts";

const RECENT_TURNS = 16;

type Line = {
  readonly type?: unknown;
  readonly isMeta?: unknown;
  readonly isSidechain?: unknown;
  readonly message?: { readonly content?: unknown };
};

function blocks(line: Line): ReadonlyArray<{ type?: unknown; id?: unknown }> {
  return Array.isArray(line.message?.content) ? line.message.content : [];
}

/** A line the user wrote, not a tool result or an injected note. */
function startsTurn(line: Line): boolean {
  if (line.type !== "user" || line.isMeta === true || line.isSidechain === true) return false;
  return (
    typeof line.message?.content === "string" ||
    blocks(line).some((block) => block.type !== "tool_result")
  );
}

const contextTokens = (totals: UsageTokenTotals) =>
  totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;

/** `main` is the session transcript; `subagents` are the transcripts it spawned. */
export function summarizeClaudeSession(
  main: string,
  subagents: ReadonlyArray<string>,
  price: (record: UsageRecord) => number | null,
): UsageSession {
  const records = new Map<string, UsageRecord>();
  const toolCalls = new Set<unknown>();
  const turnContext: number[] = [];
  let turns = 0;
  let unkeyed = 0;
  for (const [file, text] of [main, ...subagents].entries()) {
    for (const raw of text.split("\n")) {
      if (raw.trim() === "") continue;
      let line: Line;
      try {
        line = JSON.parse(raw) as Line;
      } catch {
        continue;
      }
      if (file === 0 && startsTurn(line)) {
        turns += 1;
        turnContext.push(0);
      }
      for (const block of blocks(line)) if (block.type === "tool_use") toolCalls.add(block.id);
      for (const [index, record] of parseClaudeLine(raw).entries()) {
        const key = record.dedupeKey ?? `unkeyed:${unkeyed++}`;
        // Claude repeats a message once per content block, with usage still growing.
        const seen = records.get(key);
        records.set(
          key,
          seen ? { ...record, totals: maxTotals(seen.totals, record.totals) } : record,
        );
        if (file === 0 && index === 0 && turns > 0) {
          turnContext[turnContext.length - 1] = contextTokens(record.totals);
        }
      }
    }
  }
  let totals: UsageTokenTotals = {
    uncachedInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  };
  let costUsd = 0;
  let unpricedRecords = 0;
  for (const record of records.values()) {
    totals = combine(totals, record.totals, (a, b) => a + b);
    const cost = price(record);
    if (cost === null) unpricedRecords += 1;
    else costUsd += cost;
  }
  return {
    totals,
    costUsd,
    unpricedRecords,
    turns,
    toolCalls: toolCalls.size,
    turnContextTokens: turnContext.filter((tokens) => tokens > 0).slice(-RECENT_TURNS),
  };
}

function combine(
  a: UsageTokenTotals,
  b: UsageTokenTotals,
  merge: (left: number, right: number) => number,
): UsageTokenTotals {
  return {
    uncachedInputTokens: merge(a.uncachedInputTokens, b.uncachedInputTokens),
    cachedInputTokens: merge(a.cachedInputTokens, b.cachedInputTokens),
    cacheCreationTokens: merge(a.cacheCreationTokens, b.cacheCreationTokens),
    outputTokens: merge(a.outputTokens, b.outputTokens),
    reasoningTokens: merge(a.reasoningTokens, b.reasoningTokens),
  };
}

const maxTotals = (a: UsageTokenTotals, b: UsageTokenTotals) => combine(a, b, Math.max);
