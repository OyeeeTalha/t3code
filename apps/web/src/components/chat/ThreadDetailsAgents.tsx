import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import type { EnvironmentId, OrchestrationV2Subagent, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";

import { cn } from "../../lib/utils";
import { useTurnItemDetail } from "../../state/queries";

export interface ThreadDetailsAgentsInput {
  readonly agents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly turnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
  readonly onOpenThread: (threadId: ThreadId) => void;
}

const isRunning = (agent: OrchestrationV2Subagent) =>
  agent.status === "pending" || agent.status === "running" || agent.status === "waiting";

export function ThreadDetailsTabs({
  agents,
  tab,
  onTabChange,
}: {
  readonly agents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly tab: "details" | "agents";
  readonly onTabChange: (tab: "details" | "agents") => void;
}) {
  const gt = useGT();
  const running = agents.filter(isRunning).length;
  return (
    <div className="flex gap-1 border-b border-mk-rule px-3.5 pt-2 font-mk text-mk-12">
      {(["details", "agents"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={tab === value}
          onClick={() => onTabChange(value)}
          className={cn(
            "flex h-8 cursor-pointer items-center gap-1.5 border-b-2 px-3 font-medium",
            tab === value ? "border-mk-accent text-mk-fg" : "border-transparent text-mk-muted",
          )}
        >
          {value === "details" ? gt`Details` : gt`Agents`}
          {value === "agents" && agents.length > 0 ? (
            <span className="rounded-full bg-mk-blue/14 px-1.5 py-px text-mk-10 text-mk-blue">
              {running > 0
                ? gt`${{ total: agents.length }} · ${{ running }} running`
                : agents.length}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function ThreadDetailsAgents({
  environmentId,
  threadId,
  horizontal,
  agents,
  turnItems,
  onOpenThread,
}: ThreadDetailsAgentsInput & {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly horizontal: boolean;
}) {
  const gt = useGT();
  return (
    <div
      className={cn(
        "grid items-start gap-2.5 p-3.5 font-mk text-mk-12 text-mk-fg",
        horizontal ? "grid-cols-4" : "grid-cols-[minmax(0,1fr)]",
      )}
    >
      {agents.length === 0 ? (
        <span className="text-mk-muted">{gt`No agents yet`}</span>
      ) : (
        agents.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            item={
              turnItems.find(({ item }) => item.type === "subagent" && item.subagentId === agent.id)
                ?.item
            }
            environmentId={environmentId}
            threadId={threadId}
            onOpenThread={onOpenThread}
          />
        ))
      )}
    </div>
  );
}

function AgentCard({
  agent,
  item,
  environmentId,
  threadId,
  onOpenThread,
}: {
  readonly agent: OrchestrationV2Subagent;
  readonly item: ThreadStructureVisibleTurnItem["item"] | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // The wire trims long prompts, so the full one is fetched when it is asked for.
  const detail = useTurnItemDetail(
    open && agent.promptOmitted === true && item?.type === "subagent"
      ? { environmentId, threadId, itemId: item.id, revision: turnItemDetailRevision(item) }
      : null,
  );
  const prompt = detail.data?.item?.type === "subagent" ? detail.data.item.prompt : agent.prompt;
  const [dot, status] = isRunning(agent)
    ? ["bg-mk-blue", gt({ context: "agent status" })`Running`]
    : agent.status === "completed"
      ? ["bg-mk-green", gt({ context: "agent status" })`Done`]
      : agent.status === "failed"
        ? ["bg-mk-red", gt({ context: "agent status" })`Failed`]
        : ["bg-mk-off", gt({ context: "agent status" })`Stopped`];
  const text = {
    "bg-mk-blue": "text-mk-blue",
    "bg-mk-green": "text-mk-green",
    "bg-mk-red": "text-mk-red",
    "bg-mk-off": "text-mk-muted",
  }[dot];
  const elapsed =
    agent.startedAt && agent.completedAt
      ? DateTime.toEpochMillis(agent.completedAt) - DateTime.toEpochMillis(agent.startedAt)
      : null;
  const button = "h-7 cursor-pointer rounded-mk-7 border border-mk-line-2 px-2.5 text-mk-11";
  return (
    <div className="flex flex-col gap-2 rounded-mk-12 border border-mk-line bg-mk-card p-3">
      <div className="flex items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", dot)} />
        <span className="min-w-0 flex-1 truncate font-semibold">{agent.title ?? prompt}</span>
        <span className={cn("text-mk-11", text)}>{status}</span>
      </div>
      <div className="flex flex-wrap gap-1.5 text-mk-11 text-mk-muted">
        <span className="rounded-mk-5 bg-mk-chip-2 px-1.5 py-px font-mk-mono text-mk-fg-2">
          {agent.driver}
        </span>
        {(agent.executedModel ?? agent.model) ? (
          <span>{agent.executedModel ?? agent.model}</span>
        ) : null}
        {elapsed === null ? null : (
          <span>
            ·{" "}
            {elapsed < 60_000
              ? new Intl.NumberFormat(undefined, {
                  style: "unit",
                  unit: "second",
                  unitDisplay: "narrow",
                }).format(Math.round(elapsed / 1000))
              : formatDuration(elapsed, m)}
          </span>
        )}
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="cursor-pointer self-start text-mk-accent"
      >
        {gt`Instructions`} {open ? "▴" : "▾"}
      </button>
      {open ? (
        <>
          <div className="max-h-60 overflow-y-auto rounded-mk-8 border border-mk-rule bg-mk-code p-2.5 font-mk-mono text-mk-11 whitespace-pre-wrap text-mk-fg-2">
            {prompt}
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              className={button}
              onClick={() => {
                void navigator.clipboard.writeText(prompt).then(() => setCopied(true));
              }}
            >
              {copied ? gt`Copied` : gt`Copy`}
            </button>
            {agent.childThreadId ? (
              <button
                type="button"
                className={button}
                onClick={() => onOpenThread(agent.childThreadId!)}
              >
                {gt`Open agent thread`}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
