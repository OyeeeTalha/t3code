import type { EnvironmentId, UsageSessionInput } from "@t3tools/contracts";
import {
  paceOf,
  paceRemainingPercent,
  type LimitPace,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { MockBlock } from "./MockBlock";
import { limitTone, PACE_LABEL, type ThreadDetailsUsageInput } from "./ThreadDetailsUsage";
import { nextPoolReset, resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

export interface ClaudeSessionRef extends UsageSessionInput {
  /** Changes when a turn settles, so the totals are read again. */
  readonly revision: number;
}

interface LimitCard {
  readonly kind: "session" | "weekly";
  readonly used: number;
  /** Share of the window already gone, for the pace marker. */
  readonly elapsed: number | null;
  readonly pace: LimitPace | null;
  readonly resetsAt: string | null;
  readonly resetsInMs: number | null;
}

/** The 5-hour and weekly windows of the thread's provider; other windows live on the usage page. */
function limitCards(usage: ThreadDetailsUsageInput, now: number): LimitCard[] {
  const resolved = resolveThreadDetailsLimits(
    usage.providerInstanceId,
    usage.model,
    usage.providers,
    usage.sources,
    now,
  );
  if (!resolved) return [];
  const cards = (["session", "weekly"] as const).flatMap((kind) => {
    if (resolved.kind === "pool") {
      const window = resolved.windows.find((entry) => entry.kind === kind);
      if (!window) return [];
      const next = nextPoolReset(window, now);
      return [
        {
          kind,
          used: 100 - window.remainingPercent,
          elapsed: window.paceRemainingPercent === null ? null : 100 - window.paceRemainingPercent,
          pace: window.pace,
          resetsAt: next?.member.window.resetsAt ?? null,
          resetsInMs: next ? next.at - now : null,
        },
      ];
    }
    const window = resolved.limits.windows.find((entry) => entry.kind === kind);
    if (!window) return [];
    const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
    const timeLeft = paceRemainingPercent(window, now);
    return [
      {
        kind,
        used: 100 - remainingPercent(window),
        elapsed: timeLeft === null ? null : 100 - timeLeft,
        pace: paceOf(window, now),
        resetsAt: window.resetsAt && resetsAt > now ? window.resetsAt : null,
        resetsInMs: window.resetsAt && resetsAt > now ? resetsAt - now : null,
      },
    ];
  });
  return cards;
}

/** The 5-hour and weekly limits first; this session's spend and turns are a footnote. */
export function ThreadDetailsSessionUsage({
  environmentId,
  usage,
}: {
  readonly environmentId: EnvironmentId;
  readonly usage: ThreadDetailsUsageInput;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const cards = limitCards(usage, now);
  if (cards.length === 0 && !usage.claudeSession) return null;

  return (
    <MockBlock title={gt`Session usage`}>
      {cards.map((card) => (
        <LimitGauge key={card.kind} card={card} now={now} />
      ))}
      <div className="flex items-center justify-between gap-2">
        {usage.claudeSession ? (
          <SessionTotals environmentId={environmentId} session={usage.claudeSession} />
        ) : (
          <span />
        )}
        <Link to="/usage" className="shrink-0 text-mk-accent">
          {gt`Open usage →`}
        </Link>
      </div>
    </MockBlock>
  );
}

function LimitGauge({ card, now }: { readonly card: LimitCard; readonly now: number }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const tone = limitTone(100 - card.used);
  const reset =
    card.resetsAt !== null && card.resetsInMs !== null
      ? gt`Resets in ${{ duration: formatDuration(card.resetsInMs, m) }} · ${{ time: formatUpcomingTimestamp(card.resetsAt, timestampFormat, now, undefined, m) }}`
      : null;
  return (
    <div
      role="group"
      aria-label={card.kind === "session" ? gt`5-hour limit` : gt`Weekly limit`}
      className="flex flex-col gap-2 rounded-mk-10 bg-mk-chip p-3"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-mk-muted">
          {card.kind === "session" ? gt`5-hour limit` : gt`Weekly limit`}
        </span>
        <span
          className={cn(
            "font-mk-mono text-mk-17 font-medium",
            tone === "error" ? "text-mk-red" : tone === "warning" ? "text-mk-amber" : "text-mk-fg",
          )}
        >
          {card.used}%{" "}
          <span className="font-mk text-mk-11 font-normal text-mk-muted">{gt`used`}</span>
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-mk-track" aria-hidden>
        {card.used > 0 ? (
          <div
            className={cn(
              "absolute inset-y-0 left-0 rounded-full",
              tone === "error" ? "bg-mk-red" : tone === "warning" ? "bg-mk-amber" : "bg-mk-accent",
            )}
            style={{ width: `max(${card.used}%, 6px)` }}
          />
        ) : null}
        {card.elapsed !== null ? (
          <div
            className="absolute -top-0.75 h-3 w-px -translate-x-1/2 bg-mk-fg/70"
            style={{ left: `clamp(0.5px, ${card.elapsed}%, calc(100% - 0.5px))` }}
          />
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 text-mk-11 text-mk-muted">
        <span>{reset}</span>
        {card.pace ? (
          <span className={card.pace === "ahead" ? "text-mk-amber" : undefined}>
            {m(PACE_LABEL[card.pace])}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function SessionTotals({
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
  if (!data) return <span />;
  return (
    <span className="min-w-0 truncate text-mk-muted">
      {gt`Est. cost`}{" "}
      <span className="font-mk-mono text-mk-fg">
        {new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(data.costUsd)}
        {/* Some models have no known price, so the total is a floor. */}
        {data.unpricedRecords > 0 ? "+" : ""}
      </span>
      {" · "}
      {gt`Turns`}{" "}
      <span className="font-mk-mono text-mk-fg">
        {new Intl.NumberFormat(locale).format(data.turns)}
      </span>
    </span>
  );
}
