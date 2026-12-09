import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId, OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { formatMockTokens, MockBlock } from "./MockBlock";

const EXPIRING_SECONDS = 120;

const TONE = {
  warm: { text: "text-mk-green", pill: "bg-mk-green/12 text-mk-green", bar: "bg-mk-green" },
  expiring: { text: "text-mk-amber", pill: "bg-mk-amber/14 text-mk-amber", bar: "bg-mk-amber" },
  cold: { text: "text-mk-red", pill: "bg-mk-red/14 text-mk-red", bar: "bg-mk-red" },
} as const;

const CHIP = "rounded-full bg-mk-chip px-2 py-0.5 text-mk-fg-3";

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

  const state = secondsLeft === 0 ? "cold" : secondsLeft <= EXPIRING_SECONDS ? "expiring" : "warm";
  const tone = TONE[state];
  const [label, tip] = {
    warm: [gt({ context: "prompt cache state" })`Warm`, gt`Send now · ~90% cheaper`],
    expiring: [gt({ context: "prompt cache state" })`Expiring`, gt`Send now to keep it`],
    cold: [gt({ context: "prompt cache state" })`Cold`, gt`Expired · compact first`],
  }[state];
  const clock = [Math.floor(secondsLeft / 60), secondsLeft % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  // The TTL is a round 5 minutes or 1 hour.
  const unitMs = ttlMs < 3_600_000 ? 60_000 : 3_600_000;
  const duration = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: unitMs === 60_000 ? "minute" : "hour",
    unitDisplay: "narrow",
  }).format(ttlMs / unitMs);

  return (
    <MockBlock title={gt`Prompt cache`}>
      <div className="flex items-end justify-between">
        <div className="flex flex-col items-start gap-1">
          <span className={cn("rounded-full px-2 py-0.5 text-mk-11 font-medium", tone.pill)}>
            {label}
          </span>
          <span
            role="timer"
            className={cn(
              "font-mk-mono text-mk-34 leading-none font-medium tabular-nums",
              tone.text,
            )}
          >
            {clock}
          </span>
        </div>
        {usage.cachedInputTokens === undefined ? null : (
          <div className="flex flex-col items-end gap-0.5">
            <span className="font-mk-mono text-mk-15">
              {formatMockTokens(usage.cachedInputTokens, locale)}
            </span>
            <span className="text-mk-muted">{gt`tokens cached`}</span>
          </div>
        )}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-mk-track" aria-hidden>
        <div
          className={cn("h-full rounded-full", tone.bar)}
          style={{ width: `${Math.min(100, (secondsLeft * 100_000) / ttlMs)}%` }}
        />
      </div>
      <div className="flex flex-wrap gap-1.5 text-mk-11">
        <span className={CHIP}>{gt`${{ duration }} TTL`}</span>
        <span className={cn(CHIP, "font-mk-mono")}>
          {time.format(expiresMs - ttlMs)} → {time.format(expiresMs)}
        </span>
        <span className={cn("rounded-full px-2 py-0.5", tone.pill)}>{tip}</span>
      </div>
    </MockBlock>
  );
}
