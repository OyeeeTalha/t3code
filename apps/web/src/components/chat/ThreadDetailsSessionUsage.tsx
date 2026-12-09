import type { EnvironmentId, UsageSessionInput } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { formatMockTokens, MockBlock } from "./MockBlock";

export interface ClaudeSessionRef extends UsageSessionInput {
  /** Changes when a turn settles, so the totals are read again. */
  readonly revision: number;
}

export function ThreadDetailsSessionUsage({
  environmentId,
  session: { revision, ...input },
}: {
  readonly environmentId: EnvironmentId;
  readonly session: ClaudeSessionRef;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { data, refresh } = useEnvironmentQuery(
    serverEnvironment.sessionUsage({ environmentId, input }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rereads server transcript files when a turn settles
  useEffect(() => {
    if (revision > 0) refresh();
  }, [revision, refresh]);
  if (!data) return null;

  const { totals } = data;
  const inputTokens =
    totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
  const share = (tokens: number) => (inputTokens > 0 ? (tokens * 100) / inputTokens : 0);
  const tokens = (value: number) =>
    value >= 1_000_000
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / 1_000_000)}M`
      : formatMockTokens(value, locale);
  const count = new Intl.NumberFormat(locale);
  const peak = Math.max(1, ...data.turnContextTokens);
  const tiles = [
    [gt({ context: "tokens sent to the model" })`Input`, tokens(inputTokens)],
    [gt({ context: "tokens the model wrote" })`Output`, tokens(totals.outputTokens)],
    [gt({ context: "number of turns" })`Turns`, count.format(data.turns)],
    [gt`Tool calls`, count.format(data.toolCalls)],
  ];

  return (
    <MockBlock title={gt`Session usage`}>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1 rounded-mk-10 bg-mk-chip p-2.5">
            <span className="text-mk-muted">{label}</span>
            <span className="font-mk-mono text-mk-17 font-medium">{value}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex justify-between">
          <span className="text-mk-muted">{gt`Cache hit rate`}</span>
          <span className="font-mk-mono text-mk-green">
            {Math.round(share(totals.cachedInputTokens))}%
          </span>
        </div>
        <div className="flex h-1.5 overflow-hidden rounded-full bg-mk-track" aria-hidden>
          <div className="bg-mk-green" style={{ width: `${share(totals.cachedInputTokens)}%` }} />
          <div className="bg-mk-amber" style={{ width: `${share(totals.cacheCreationTokens)}%` }} />
        </div>
      </div>
      <div className="flex h-10 items-end gap-0.75" aria-hidden>
        {data.turnContextTokens.map((turn, index) => (
          <div
            // Bars have no identity beyond their position.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            className={cn(
              "flex-1 rounded-mk-2",
              index === data.turnContextTokens.length - 1 ? "bg-mk-accent" : "bg-mk-off",
            )}
            style={{ height: `${(turn * 100) / peak}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between">
        <span className="text-mk-muted">
          {gt`Est. cost`}{" "}
          <span className="font-mk-mono text-mk-fg">
            {new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(
              data.costUsd,
            )}
            {/* Some models have no known price, so the total is a floor. */}
            {data.unpricedRecords > 0 ? "+" : ""}
          </span>
        </span>
        <Link to="/usage" className="text-mk-accent">
          {gt`Open usage →`}
        </Link>
      </div>
    </MockBlock>
  );
}
