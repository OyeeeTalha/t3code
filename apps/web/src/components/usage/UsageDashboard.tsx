import { useAtomValue } from "@effect/atom-react";
import { sourceIdentity } from "@t3tools/shared/usageMerge";
import type { UsageThread } from "@t3tools/contracts";
import {
  enumerateDays,
  formatDayShort,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useGT, useLocale, useMessages } from "gt-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { environmentPresentations } from "../../state/presentation";
import { useUsage } from "../../state/usage";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";
import { resolveUsageShortcut, WINDOW_OPTIONS } from "./usageShortcuts";

const RANGES = [7, 30, 90] as const;
const MODEL_COLORS = ["bg-mk-accent", "bg-mk-blue", "bg-mk-purple", "bg-mk-muted"];
const PANEL = "rounded-mk-14 border border-mk-rule bg-mk-panel";
const SECTION = cn(PANEL, "flex min-w-0 flex-col p-4.5");
const HEADING = "text-mk-14 font-semibold";

const inputTokens = (totals: UsageThread["totals"]) =>
  totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;

export function UsageDashboard({ onClassicView }: { readonly onClassicView: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const modalActionsRef = useRef<DialogPrimitive.Root.Actions | null>(null);
  const [selection, setSelection] = useState(() => {
    const saved = readUsagePagePreferences().windowDays;
    const days = saved === 1 ? 7 : saved;
    return { days, window: makeWindow(days) };
  });
  const [now] = useState(() => Date.now());
  const selectRange = (days: (typeof RANGES)[number]) => {
    saveUsagePagePreferences({ ...readUsagePagePreferences(), windowDays: days });
    setSelection({ days, window: makeWindow(days) });
  };
  const usage = useUsage(selection.window);
  const merged = usage.shown?.merged ?? usage.merged;
  const shownWindow = usage.shown?.window ?? selection.window;
  const environments = usage.shown?.environments ?? usage.selectedEnvironments;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || isCommandPaletteOpen())
      return;
    const command = resolveUsageShortcut(event, keybindings);
    const period = WINDOW_OPTIONS.find((option) => option.command === command);
    if (command !== "usage.open" && !period) return;
    event.preventDefault();
    event.stopPropagation();
    if (!period) modalActionsRef.current?.close();
    else if (period.days !== 1) selectRange(period.days);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window capture keydown listener for usage period and close shortcuts
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const input = merged.uncachedInputTokens + merged.cachedInputTokens + merged.cacheCreationTokens;
  const hitRate = input === 0 ? 0 : merged.cachedInputTokens / input;
  const saved = merged.costQuality.cacheSavingsUsd;
  const loaded = environments.some((environment) => environment.summary !== null);

  // Two environments on one machine report the same sessions.
  const sourceKey = sourceIdentity(
    environments.flatMap(
      (environment) => environment.summary?.sources.map((source) => source.fingerprint) ?? [],
    ),
  );
  const threads = new Map<string, UsageThread>();
  const restarts = new Map<string, number>();
  for (const { summary } of environments) {
    if (!summary) continue;
    for (const thread of summary.topThreads ?? []) {
      if (!threads.has(thread.sessionId) || thread.title) threads.set(thread.sessionId, thread);
    }
    restarts.set(
      summary.sources.map((source) => sourceKey(source.fingerprint)).join(),
      summary.coldRestarts ?? 0,
    );
  }
  const topThreads = [...threads.values()]
    .sort(
      (a, b) =>
        inputTokens(b.totals) +
        b.totals.outputTokens -
        (inputTokens(a.totals) + a.totals.outputTokens),
    )
    .slice(0, 5);
  const coldRestarts = [...restarts.values()].reduce((sum, count) => sum + count, 0);

  const weekly = [...presentations.values()]
    .flatMap((presentation) => presentation.serverConfig?.providers ?? [])
    .filter((provider) => provider.driver === "claudeAgent")
    .flatMap((provider) => provider.usageLimits?.windows ?? [])
    .find((window) => window.kind === "weekly" && !window.modelIds);

  const days = enumerateDays(shownWindow.sinceDay, shownWindow.untilDay);
  const byDay = new Map(merged.daily.map((day) => [day.day, day]));
  const peak = Math.max(1, ...merged.daily.map((day) => day.totalTokens));
  const series = [
    { key: "outputTokens", label: gt`Output`, color: "bg-mk-accent" },
    { key: "uncachedInputTokens", label: gt`Fresh input`, color: "bg-mk-blue" },
    { key: "cacheCreationTokens", label: gt`Cache write`, color: "bg-mk-amber" },
    { key: "cachedInputTokens", label: gt`Cache read`, color: "bg-mk-green" },
  ] as const;

  const cards: ReadonlyArray<{ label: string; value: string; sub: string; color?: string }> = [
    {
      label: gt`Tokens`,
      value: formatTokens(merged.totalTokens, locale),
      sub: gt`${{ count: merged.sessions }} threads`,
    },
    { label: gt`Est. spend`, value: formatUsd(merged.costUsd, locale), sub: gt`list price` },
    {
      label: gt`Cache saved`,
      value: formatUsd(saved, locale),
      sub: gt`${{ share: formatPercent(hitRate, 0, locale) }} cached`,
      color: "text-mk-green",
    },
    {
      label: gt`Weekly left`,
      value: weekly ? formatPercent((100 - weekly.usedPercent) / 100, 0, locale) : "–",
      sub: weekly?.resetsAt
        ? gt`resets ${{ time: formatDuration(Date.parse(weekly.resetsAt) - now, m) }}`
        : gt`no limit data`,
      color: "text-mk-amber",
    },
  ];
  const needsAccess = environments.some((environment) => environment.accessRequests.length > 0);

  return (
    <AppRouteModal label={gt`Usage`} actionsRef={modalActionsRef}>
      <div className="flex min-h-0 flex-1 flex-col bg-mk-code font-mk text-mk-13 leading-[normal] text-mk-fg">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-mk-rule px-7 py-4">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="text-mk-18 font-semibold">{gt`Usage`}</h1>
            <span className="truncate text-mk-muted">
              {merged.providers
                .map((provider) => PROVIDER_PRESENTATION[provider.provider].label)
                .concat(gt`all projects`)
                .join(" · ")}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClassicView} className="cursor-pointer text-mk-muted">
              {gt`Classic view`}
            </button>
            <div className="flex gap-1 rounded-mk-9 bg-mk-chip p-0.75">
              {RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={selection.days === range}
                  onClick={() => selectRange(range)}
                  className={cn(
                    "h-[30px] cursor-pointer rounded-mk-7 px-3.5 text-mk-12 font-medium",
                    selection.days === range ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
                  )}
                >
                  {gt`${{ range }} days`}
                </button>
              ))}
            </div>
            <AppRouteModalClose />
          </div>
        </header>
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <main className="mx-auto flex max-w-[1240px] flex-col gap-5 px-7 pt-6 pb-10">
            {needsAccess ? (
              <button
                type="button"
                onClick={onClassicView}
                className="cursor-pointer self-start rounded-full bg-mk-amber/12 px-2.5 py-1 text-mk-11 text-mk-amber"
              >
                {gt`Some usage is not allowed yet · allow it in the classic view`}
              </button>
            ) : null}
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
              {cards.map((card) => (
                <div key={card.label} className={cn(PANEL, "flex flex-col gap-2 p-4")}>
                  <span className="text-mk-muted">{card.label}</span>
                  <span className={cn("font-mk-mono text-mk-28 font-medium", card.color)}>
                    {loaded ? card.value : "–"}
                  </span>
                  <span className="text-mk-12 text-mk-muted">{card.sub}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3">
              <section className={cn(SECTION, "flex-[999_1_560px] gap-3.5")}>
                <div className="flex flex-wrap justify-between gap-2">
                  <h2 className={HEADING}>{gt`Tokens per day`}</h2>
                  <div className="flex flex-wrap gap-3.5 text-mk-12 text-mk-muted">
                    {series.toReversed().map((entry) => (
                      <span key={entry.key} className="flex items-center gap-1.5">
                        <span className={cn("size-2 rounded-mk-2", entry.color)} />
                        {entry.label}
                      </span>
                    ))}
                  </div>
                </div>
                <div
                  className={cn(
                    "flex h-[220px] items-end border-b border-mk-raised",
                    days.length > 40 ? "gap-px" : "gap-1.5",
                  )}
                >
                  {days.map((day) => {
                    const totals = byDay.get(day)?.tokens;
                    return (
                      <div
                        key={day}
                        aria-label={`${formatDayShort(day, locale)}: ${formatTokens(byDay.get(day)?.totalTokens ?? 0, locale)}`}
                        className="flex h-full min-w-0 flex-1 flex-col justify-end"
                      >
                        {series.map((entry, index) => (
                          <div
                            key={entry.key}
                            className={cn(entry.color, index === 0 && "rounded-t-mk-3")}
                            style={{ height: `${((totals?.[entry.key] ?? 0) / peak) * 100}%` }}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between text-mk-11 text-mk-muted">
                  <span>{formatDayShort(shownWindow.sinceDay, locale)}</span>
                  <span>{formatDayShort(days[Math.floor(days.length / 2)] ?? "", locale)}</span>
                  <span>{gt`Today`}</span>
                </div>
              </section>

              <section className={cn(SECTION, "flex-[1_1_300px] gap-3.5")}>
                <h2 className={HEADING}>{gt`Cache efficiency`}</h2>
                <div className="flex items-center gap-4.5">
                  <div className="relative size-[132px] shrink-0">
                    <svg
                      width="132"
                      height="132"
                      viewBox="0 0 132 132"
                      role="img"
                      aria-label={gt`${{ share: formatPercent(hitRate, 0, locale) }} of input served from cache`}
                      fill="none"
                      strokeWidth="12"
                      className="-rotate-90"
                    >
                      <circle cx="66" cy="66" r="54" className="stroke-mk-track" />
                      {hitRate > 0 ? (
                        <circle
                          cx="66"
                          cy="66"
                          r="54"
                          strokeLinecap="round"
                          strokeDasharray={`${hitRate * 339.3} 339.3`}
                          className="stroke-mk-green"
                        />
                      ) : null}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="font-mk-mono text-mk-26 font-medium">
                        {formatPercent(hitRate, 0, locale)}
                      </span>
                      <span className="text-mk-11 text-mk-muted">{gt`hit rate`}</span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    <Figure label={gt`Saved by cache`}>
                      <span className="text-mk-green">{formatUsd(saved, locale)}</span>
                    </Figure>
                    <Figure label={gt`Cold restarts`}>{coldRestarts}</Figure>
                  </div>
                </div>
                <span className="self-start rounded-full bg-mk-amber/12 px-2.25 py-0.75 text-mk-11 text-mk-amber">
                  {gt`Tip · compact before breaks`}
                </span>
              </section>
            </div>

            <div className="flex flex-wrap gap-3">
              <section className={cn(SECTION, "flex-[1_1_360px] gap-3.5")}>
                <h2 className={HEADING}>{gt`By model`}</h2>
                {merged.models.map((model, index) => {
                  const color = MODEL_COLORS[Math.min(index, MODEL_COLORS.length - 1)];
                  return (
                    <div key={`${model.provider} ${model.model}`} className="flex flex-col gap-1.5">
                      <div className="flex justify-between gap-2">
                        <span className="truncate">{model.model}</span>
                        <span className="shrink-0 font-mk-mono text-mk-muted">
                          {formatUsd(model.costUsd, locale)} ·{" "}
                          {formatPercent(model.costShare, 0, locale)}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-mk-track">
                        <div
                          className={cn("h-full rounded-full", color)}
                          style={{ width: `${model.costShare * 100}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </section>

              <section className={cn(SECTION, "flex-[999_1_520px] gap-2.5")}>
                <h2 className={HEADING}>{gt`Top threads`}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px] border-collapse text-mk-12">
                    <thead>
                      <tr className="text-left text-mk-muted">
                        {[gt`Thread`, gt`Tokens`, gt`Cache hit`, gt`Est. cost`].map(
                          (heading, index) => (
                            <th
                              key={heading}
                              className={cn(
                                "border-b border-mk-line py-2 font-medium",
                                index > 0 && "text-right",
                              )}
                            >
                              {heading}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {topThreads.map((thread) => {
                        const read = inputTokens(thread.totals);
                        const hit = read === 0 ? 0 : thread.totals.cachedInputTokens / read;
                        const cell = "border-b border-mk-row py-2.25 text-right font-mk-mono";
                        return (
                          <tr key={thread.sessionId}>
                            <td className="border-b border-mk-row py-2.25">
                              {thread.title ??
                                gt`Outside T3 Code · ${{ id: thread.sessionId.slice(0, 8) }}`}
                            </td>
                            <td className={cell}>
                              {formatTokens(read + thread.totals.outputTokens, locale)}
                            </td>
                            <td className={cn(cell, hit < 0.7 && "text-mk-amber")}>
                              {formatPercent(hit, 0, locale)}
                            </td>
                            <td className={cell}>{formatUsd(thread.costUsd, locale)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </main>
        </div>
      </div>
    </AppRouteModal>
  );
}

function Figure({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <span className="text-mk-12 text-mk-muted">{label}</span>
      <span className="font-mk-mono text-mk-20">{children}</span>
    </div>
  );
}
