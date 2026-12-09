import type { UsageSummary, UsageThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const TOP_THREADS = 5;

/** Names each session after the thread that ran it, merging the sessions of one thread. */
export function groupByThread(
  sessions: ReadonlyArray<UsageThread>,
  owners: ReadonlyMap<string, { readonly threadId: string; readonly title: string }>,
): UsageThread[] {
  const threads = new Map<string, UsageThread>();
  for (const session of sessions) {
    const owner = owners.get(session.sessionId);
    const key = owner?.threadId ?? session.sessionId;
    const held = threads.get(key);
    const title = owner?.title.trim();
    threads.set(
      key,
      held
        ? {
            ...held,
            costUsd: held.costUsd + session.costUsd,
            totals: {
              uncachedInputTokens:
                held.totals.uncachedInputTokens + session.totals.uncachedInputTokens,
              cachedInputTokens: held.totals.cachedInputTokens + session.totals.cachedInputTokens,
              cacheCreationTokens:
                held.totals.cacheCreationTokens + session.totals.cacheCreationTokens,
              outputTokens: held.totals.outputTokens + session.totals.outputTokens,
              reasoningTokens: held.totals.reasoningTokens + session.totals.reasoningTokens,
            },
          }
        : { ...session, ...(title ? { title } : {}) },
    );
  }
  const tokens = ({ totals }: UsageThread) =>
    totals.uncachedInputTokens +
    totals.cachedInputTokens +
    totals.cacheCreationTokens +
    totals.outputTokens;
  return [...threads.values()].sort((a, b) => tokens(b) - tokens(a)).slice(0, TOP_THREADS);
}

export const withThreadTitles = Effect.fn("Usage.withThreadTitles")(function* (
  summary: UsageSummary,
) {
  const sessions = summary.topThreads;
  if (!sessions || sessions.length === 0) return summary;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ nativeId: string; threadId: string; title: string }>`
    SELECT
      json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS "nativeId",
      t.thread_id AS "threadId",
      t.title AS "title"
    FROM orchestration_v2_projection_provider_threads p
    JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
    WHERE json_extract(p.payload_json, '$.nativeThreadRef.nativeId')
      IN ${sql.in(sessions.map((session) => session.sessionId))}
  `.pipe(
    // Numbers without names beat no usage at all.
    Effect.catch((cause) =>
      Effect.logWarning("failed to name usage threads", { cause }).pipe(Effect.as([])),
    ),
  );
  return {
    ...summary,
    topThreads: groupByThread(sessions, new Map(rows.map((row) => [row.nativeId, row]))),
  };
});
