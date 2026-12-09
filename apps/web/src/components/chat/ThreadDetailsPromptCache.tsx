import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId, OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatShortTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const EXPIRING_SECONDS = 120;

const TONE = {
  warm: { text: "text-success-foreground", bar: "bg-success", badge: "success" },
  expiring: { text: "text-warning-foreground", bar: "bg-warning", badge: "warning" },
  cold: { text: "text-destructive-foreground", bar: "bg-destructive", badge: "error" },
} as const;

/** Time left before the provider drops the cached prompt. Only Claude reports an expiry. */
export function ThreadDetailsPromptCache({
  environmentId,
  usage,
}: {
  readonly environmentId: EnvironmentId;
  readonly usage: OrchestrationV2ProviderTurnTokenUsage;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const expiresMs = Date.parse(usage.promptCacheExpiresAt ?? "");
  const ttlMs = usage.promptCacheTtlMs;
  // The expiry is stamped by the server, whose clock can differ from this device's. The snapshot
  // stops changing at zero, so a cold cache never re-renders.
  const readSecondsLeft = () =>
    Math.max(
      0,
      Math.ceil((expiresMs - toServerClock(environmentId, secondTick.getSnapshot())) / 1000),
    );
  const secondsLeft = useSyncExternalStore(secondTick.subscribe, readSecondsLeft, readSecondsLeft);
  if (Number.isNaN(expiresMs) || ttlMs === undefined) return null;

  const state = secondsLeft === 0 ? "cold" : secondsLeft < EXPIRING_SECONDS ? "expiring" : "warm";
  const tone = TONE[state];
  const clock = [Math.floor(secondsLeft / 60), secondsLeft % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  const time = (ms: number) =>
    formatShortTimestamp(new Date(ms).toISOString(), timestampFormat, locale);

  // The TTL is a round 5 minutes or 1 hour.
  const unitMs = ttlMs < 3_600_000 ? 60_000 : 3_600_000;
  const duration = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: unitMs === 60_000 ? "minute" : "hour",
    unitDisplay: "narrow",
  }).format(ttlMs / unitMs);

  return (
    <ThreadDetailsSection headingId="thread-details-prompt-cache-heading" title={gt`Prompt cache`}>
      <div className="flex flex-col gap-2 px-2.5 text-xs">
        <div className="flex items-end justify-between gap-3">
          <div className="flex flex-col items-start gap-1">
            <Badge size="sm" variant={tone.badge}>
              {state === "warm"
                ? gt({ context: "prompt cache state" })`Warm`
                : state === "expiring"
                  ? gt({ context: "prompt cache state" })`Expiring`
                  : gt({ context: "prompt cache state" })`Cold`}
            </Badge>
            <span
              role="timer"
              className={cn("font-mono text-3xl leading-none font-medium tabular-nums", tone.text)}
            >
              {clock}
            </span>
          </div>
          {usage.cachedInputTokens === undefined ? null : (
            <div className="flex flex-col items-end">
              <span className="font-mono text-sm">
                {formatContextWindowTokens(usage.cachedInputTokens, locale)}
              </span>
              <span className="text-muted-foreground">{gt`tokens from cache`}</span>
            </div>
          )}
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className={cn("h-full rounded-full", tone.bar)}
            style={{ width: `${Math.min(100, (secondsLeft * 100_000) / ttlMs)}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge size="sm" variant="secondary">
            {gt`${{ duration }} TTL`}
          </Badge>
          <Badge size="sm" variant="secondary">
            {time(expiresMs - ttlMs)} → {time(expiresMs)}
          </Badge>
        </div>
      </div>
    </ThreadDetailsSection>
  );
}
