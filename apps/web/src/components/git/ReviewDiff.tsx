import type { PullRequestReviewCommentDraft, PullRequestReviewPosition } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Fragment, useState } from "react";

import { cn } from "../../lib/utils";
import {
  nextPendingReviewCommentId,
  type PendingReviewComment,
} from "../pullRequest/pullRequestReviewStore";
import { type DiffLine, parseHunks } from "./diffHunks";

const lineTone = (sign: DiffLine["sign"]) =>
  sign === "+"
    ? "bg-mk-green/9 text-mk-add"
    : sign === "-"
      ? "bg-mk-red/9 text-mk-del"
      : "text-mk-fg-3";

const positionOf = (line: DiffLine): PullRequestReviewPosition =>
  line.sign === "+"
    ? { kind: "added", newLine: line.newNumber! }
    : line.sign === "-"
      ? { kind: "deleted", oldLine: line.oldNumber! }
      : { kind: "context", oldLine: line.oldNumber!, newLine: line.newNumber!, side: "right" };

const sameLine = (position: PullRequestReviewPosition, line: DiffLine) =>
  position.kind === "added"
    ? line.sign === "+" && line.newNumber === position.newLine
    : position.kind === "deleted"
      ? line.sign === "-" && line.oldNumber === position.oldLine
      : line.sign === " " && line.newNumber === position.newLine;

/** One file's patch with line numbers. A `+` beside a line writes a comment for the review. */
export function ReviewDiff({
  path,
  patch,
  drafts,
  onAdd,
  onRemove,
}: {
  readonly path: string;
  readonly patch: string;
  readonly drafts: ReadonlyArray<PendingReviewComment>;
  /** Null when the viewer cannot review. */
  readonly onAdd: ((comment: PendingReviewComment) => void) | null;
  readonly onRemove: (id: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const hunks = parseHunks(patch);
  const mine = drafts.filter((draft) => draft.path === path);
  const close = () => {
    setOpen(null);
    setBody("");
  };

  return (
    <div className="@container overflow-x-auto py-1.5">
      <div className="w-max min-w-full font-mk-mono text-mk-11h leading-5">
        {hunks.map((hunk, hunkIndex) => (
          // oxlint-disable-next-line react/no-array-index-key -- a patch's hunks never reorder
          <Fragment key={hunkIndex}>
            <div className="px-3 whitespace-pre text-mk-blue">{hunk.head}</div>
            {hunk.lines.map((line, lineIndex) => {
              const key = `${hunkIndex}:${lineIndex}`;
              return (
                <Fragment key={key}>
                  <div className={cn("group/line relative flex", lineTone(line.sign))}>
                    {onAdd ? (
                      <button
                        type="button"
                        aria-label={gt`Comment on this line`}
                        onClick={() => {
                          setOpen(key);
                          setBody("");
                        }}
                        className="absolute top-0.5 left-1 flex size-4 cursor-pointer items-center justify-center rounded-mk-5 bg-mk-accent font-sans font-bold text-mk-on-accent opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100"
                      >
                        +
                      </button>
                    ) : null}
                    <span className="w-14 shrink-0 pr-2 text-right text-mk-muted select-none">
                      {line.oldNumber}
                    </span>
                    <span className="w-10 shrink-0 pr-2 text-right text-mk-muted select-none">
                      {line.newNumber}
                    </span>
                    <span className="pr-3 whitespace-pre">
                      {line.sign}
                      {line.text}
                    </span>
                  </div>
                  {mine
                    .filter((draft) => sameLine(draft.position, line))
                    .map((draft) => (
                      <div
                        key={draft.id}
                        className="sticky left-0 my-1 ml-14 flex w-[min(36rem,calc(100cqw-4rem))] flex-col gap-1 rounded-mk-10 border border-mk-line-2 bg-mk-panel px-3 py-2 font-sans text-mk-12 text-mk-fg"
                      >
                        <span className="flex items-center gap-2 text-mk-11 text-mk-muted">
                          <span className="rounded-full bg-mk-yellow/12 px-1.75 py-px text-mk-yellow">
                            {gt`Pending`}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemove(draft.id)}
                            className="ml-auto cursor-pointer text-mk-muted"
                          >
                            {gt`Remove`}
                          </button>
                        </span>
                        <span className="whitespace-pre-wrap">{draft.body}</span>
                      </div>
                    ))}
                  {onAdd && open === key ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const text = body.trim();
                        if (text === "") return;
                        const comment: PullRequestReviewCommentDraft = {
                          path,
                          position: positionOf(line),
                          body: text,
                        };
                        onAdd({ ...comment, id: nextPendingReviewCommentId() });
                        close();
                      }}
                      className="sticky left-0 my-1 ml-14 flex w-[min(36rem,calc(100cqw-4rem))] flex-col gap-2 rounded-mk-10 border border-mk-accent bg-mk-panel p-2.5 font-sans"
                    >
                      <textarea
                        aria-label={gt`Comment on this line`}
                        autoFocus
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        rows={3}
                        className="resize-y rounded-mk-8 border border-mk-line-2 bg-mk-code p-2 text-mk-12 text-mk-fg outline-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={close}
                          className="h-7 cursor-pointer rounded-mk-7 border border-mk-line-2 px-2.5 text-mk-12"
                        >
                          {gt`Cancel`}
                        </button>
                        <button
                          type="submit"
                          disabled={body.trim() === ""}
                          className="h-7 cursor-pointer rounded-mk-7 bg-mk-accent px-2.5 text-mk-12 font-semibold text-mk-on-accent disabled:cursor-default disabled:opacity-50"
                        >
                          {gt`Add to review`}
                        </button>
                      </div>
                    </form>
                  ) : null}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
