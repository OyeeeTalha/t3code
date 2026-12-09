import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type { MessageId } from "@t3tools/contracts";
import { findClaudeArtifact } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { formatRelativeTimeLabel } from "../../timestampFormat";
import { MockBlock } from "./MockBlock";

export interface ThreadDetailsArtifactsInput {
  readonly turnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
  readonly onJumpToMessage: (messageId: MessageId) => void;
}

const TINTS = ["bg-mk-accent", "bg-mk-blue", "bg-mk-purple"];

/** Newest first, one row per artifact, with the message that asked for its latest publish. */
function listThreadArtifacts(turnItems: ThreadDetailsArtifactsInput["turnItems"]) {
  // shortcut: only loaded work is listed; ask the server once older turns need to show up.
  const byUrl = new Map<
    string,
    { url: string; title: string | undefined; at: string; messageId: MessageId | null }
  >();
  let messageId: MessageId | null = null;
  for (const { item } of turnItems) {
    if (item.type === "user_message") messageId = item.messageId;
    if (item.type !== "dynamic_tool") continue;
    const artifact = findClaudeArtifact(item.toolName, item.input, item.output);
    if (!artifact) continue;
    const title = artifact.title ?? byUrl.get(artifact.url)?.title;
    const at = item.completedAt ?? item.startedAt;
    byUrl.delete(artifact.url);
    byUrl.set(artifact.url, {
      url: artifact.url,
      title,
      at: at ? DateTime.formatIso(at) : "",
      messageId,
    });
  }
  return [...byUrl.values()].reverse();
}

export function ThreadDetailsArtifacts({
  turnItems,
  onJumpToMessage,
}: ThreadDetailsArtifactsInput) {
  const gt = useGT();
  const artifacts = listThreadArtifacts(turnItems);
  if (artifacts.length === 0) {
    return (
      <MockBlock title={gt`Artifacts`}>
        <span className="text-mk-muted">{gt`No artifacts in this thread yet`}</span>
      </MockBlock>
    );
  }
  return (
    <MockBlock title={gt`Artifacts · ${{ count: artifacts.length }}`}>
      {artifacts.map((artifact, index) => {
        const title = artifact.title ?? gt`Untitled artifact`;
        return (
          <div key={artifact.url} className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label={gt`Jump to the message for ${{ title }}`}
              disabled={artifact.messageId === null}
              onClick={() => artifact.messageId && onJumpToMessage(artifact.messageId)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
            >
              <span
                className={`h-[34px] w-11 shrink-0 rounded-mk-6 ${TINTS[index % TINTS.length]}`}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium">{title}</span>
                <span className="text-mk-11 text-mk-muted">
                  {formatRelativeTimeLabel(artifact.at)}
                </span>
              </span>
            </button>
            <a
              href={artifact.url}
              target="_blank"
              rel="noreferrer"
              aria-label={gt`Open ${{ title }}`}
              className="flex size-[30px] shrink-0 items-center justify-center rounded-mk-7 border border-mk-line-2 text-mk-fg-3"
            >
              <ExternalLinkIcon className="size-[13px]" />
            </a>
          </div>
        );
      })}
    </MockBlock>
  );
}
