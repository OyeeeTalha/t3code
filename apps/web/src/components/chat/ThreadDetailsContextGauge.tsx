import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { formatMockTokens, MockBlock } from "./MockBlock";

// Circumference of the ring's r=46 circle, as the canvas rounds it.
const RING = 289;

const ZONES = [
  {
    from: 0,
    width: "w-[calc(50%-2px)]",
    text: "text-mk-green",
    solid: "bg-mk-green",
    pill: "bg-mk-green/14 text-mk-green",
    tipPill: "bg-mk-green/8 text-mk-green",
  },
  {
    from: 50,
    width: "w-[calc(25%-2px)]",
    text: "text-mk-yellow",
    solid: "bg-mk-yellow",
    pill: "bg-mk-yellow/14 text-mk-yellow",
    tipPill: "bg-mk-yellow/8 text-mk-yellow",
  },
  {
    from: 75,
    width: "w-[calc(15%-2px)]",
    text: "text-mk-orange",
    solid: "bg-mk-orange",
    pill: "bg-mk-orange/14 text-mk-orange",
    tipPill: "bg-mk-orange/8 text-mk-orange",
  },
  {
    from: 90,
    width: "w-[calc(10%-2px)]",
    text: "text-mk-red",
    solid: "bg-mk-red",
    pill: "bg-mk-red/14 text-mk-red",
    tipPill: "bg-mk-red/8 text-mk-red",
  },
] as const;

export interface ContextCompaction {
  /** Null when this thread's provider cannot compact. */
  readonly onCompact: (() => void) | null;
  /** Null when the provider takes no focus instructions. */
  readonly onCompactWithFocus: (() => void) | null;
  readonly disabled: boolean;
  readonly running: boolean;
  /** The compaction nothing has been sent after, for the before and after counts. */
  readonly result: { readonly before: number; readonly after: number } | null;
}

export function ThreadDetailsContextGauge({
  usage,
  used,
  maxTokens,
  compaction,
}: {
  readonly usage: ContextWindowSnapshot;
  /** Whole percent of the window in use. */
  readonly used: number;
  readonly maxTokens: number;
  readonly compaction: ContextCompaction;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokens = (value: number) => formatMockTokens(value, locale);
  const index = ZONES.findLastIndex((zone) => used >= zone.from);
  const zone = ZONES[index]!;
  const threshold = usage.autoCompactThreshold ?? null;
  const tick =
    threshold !== null && threshold > 0 && threshold < maxTokens ? threshold / maxTokens : null;
  const [name, tip] = [
    [gt({ context: "context window fill level" })`Healthy`, gt`All good`],
    [gt({ context: "context window fill level" })`Filling`, gt`Compact before big tasks`],
    [gt({ context: "context window fill level" })`High`, gt`Compact soon`],
    [
      gt({ context: "context window fill level" })`Critical`,
      tick !== null && usage.usedTokens >= threshold!
        ? gt`Auto-compact next turn`
        : gt`Compact now`,
    ],
  ][index]!;
  const rows = [
    [
      gt({ context: "context tokens used" })`Used`,
      `${tokens(usage.usedTokens)} / ${tokens(maxTokens)}`,
    ],
    // Without a threshold, auto-compaction may be off or at the provider's own default.
    ...(tick === null ? [] : [[gt`Auto-compact`, gt`at ${{ tokens: tokens(threshold!) }}`]]),
    [gt`Room left`, tokens(Math.max(0, maxTokens - usage.usedTokens))],
  ];
  const { result, running } = compaction;

  return (
    <MockBlock title={gt`Context window`}>
      <div className="flex items-center gap-4">
        <div className="relative size-28 shrink-0">
          <svg
            width="112"
            height="112"
            viewBox="0 0 112 112"
            role="img"
            aria-label={gt`Context: ${{ used }}% used`}
          >
            <circle
              cx="56"
              cy="56"
              r="46"
              fill="none"
              strokeWidth="9"
              className="stroke-mk-track"
            />
            <circle
              cx="56"
              cy="56"
              r="46"
              fill="none"
              stroke="currentColor"
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={`${(used / 100) * RING} ${RING}`}
              transform="rotate(-90 56 56)"
              className={zone.text}
            />
            {tick === null ? null : (
              <circle
                cx="56"
                cy="56"
                r="46"
                fill="none"
                strokeWidth="13"
                strokeDasharray={`1.6 ${RING}`}
                strokeDashoffset={-tick * RING}
                transform="rotate(-90 56 56)"
                className="stroke-mk-fg"
              />
            )}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className={cn("font-mk-mono text-mk-20 font-medium", zone.text)}>{used}%</span>
            <span className="text-mk-10 text-mk-muted">
              {gt({ context: "caption under a context window percentage" })`used`}
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.75">
          <span
            className={cn(
              "self-start rounded-full px-2 py-0.5 text-mk-11 font-semibold",
              zone.pill,
            )}
          >
            {name}
          </span>
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <span className="truncate text-mk-muted">{label}</span>
              <span className="font-mk-mono whitespace-nowrap">{value}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="relative flex h-1.5 gap-0.5" aria-hidden>
        {ZONES.map((segment, segmentIndex) => (
          <div
            key={segment.from}
            className={cn(
              "h-full rounded-mk-2",
              segment.width,
              segment.solid,
              segmentIndex > index && "opacity-22",
            )}
          />
        ))}
        <div
          className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-mk-fg"
          style={{ left: `calc(${used}% - 1px)` }}
        />
      </div>
      <span className={cn("self-start rounded-full px-2.25 py-0.75 text-mk-11", zone.tipPill)}>
        {tip}
      </span>
      {compaction.onCompact ? (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={compaction.disabled || running || result !== null}
            onClick={compaction.onCompact}
            className={cn(
              "h-8.5 flex-1 cursor-pointer rounded-mk-8 font-semibold text-mk-bg disabled:cursor-default disabled:opacity-60",
              index >= 2 ? zone.solid : "bg-mk-fg",
            )}
          >
            {running ? gt`Compacting…` : result ? gt`Compacted` : gt`Compact now`}
          </button>
          {compaction.onCompactWithFocus ? (
            <button
              type="button"
              onClick={compaction.onCompactWithFocus}
              className="h-8.5 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3"
            >
              {gt`With focus…`}
            </button>
          ) : null}
        </div>
      ) : null}
      {result ? (
        <span className="font-mk-mono text-mk-green">
          {tokens(result.before)} → {tokens(result.after)} ✓
        </span>
      ) : null}
    </MockBlock>
  );
}
