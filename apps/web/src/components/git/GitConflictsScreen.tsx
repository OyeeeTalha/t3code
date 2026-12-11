import {
  AuthSourceControlWriteScope,
  type GitWorkspaceAction,
  type GitWorkspaceConflictFile,
  type GitWorkspaceConflicts,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, FileIcon } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  chosenLines,
  type ConflictBlock,
  type ConflictChoice,
  type ConflictSegment,
  isConflict,
  mergedContent,
  parseConflicts,
} from "./conflictText";
import { confirmGitAction, copyGitText, reportGitResult, showGitMenu } from "./gitActions";
import { FileTree } from "./FileTree";
import type { GitScreenProps } from "./gitScreens";
import { useGitRefresh } from "./gitVersion";
import { useGitContext } from "./useGitContext";

/** What has been decided about one file while this screen is open. */
interface FileState {
  readonly choices: ReadonlyMap<number, ConflictChoice>;
  /** The conflicts as they were when the file was written, to show and undo them. */
  readonly written: ReadonlyArray<ConflictSegment> | null;
}

const UNTOUCHED: FileState = { choices: new Map(), written: null };

type ConflictAction =
  | "mine"
  | "theirs"
  | "resolved"
  | "unresolved"
  | "everyMine"
  | "everyTheirs"
  | "copy";

export function GitConflictsScreen({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const input = { cwd };
  const conflicts = useEnvironmentQuery(
    gitWorkspaceEnvironment.conflicts({ environmentId, input }),
  );
  const overview = useEnvironmentQuery(gitWorkspaceEnvironment.overview({ environmentId, input }));
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const runAction = useAtomCommand(gitWorkspaceEnvironment.run, { reportFailure: false });
  const { askInThread } = useGitContext(environmentId, cwd);
  const [picked, setPicked] = useState<string | null>(null);
  const [states, setStates] = useState<ReadonlyMap<string, FileState>>(new Map());
  const [busy, setBusy] = useState(false);

  const data = conflicts.data;
  const files = data?.files ?? [];
  const operation = data?.operation ?? null;
  const selected =
    files.find((file) => file.path === picked) ??
    files.find((file) => !file.resolved) ??
    files[0] ??
    null;
  const detail = useEnvironmentQuery(
    selected && !selected.resolved
      ? gitWorkspaceEnvironment.conflictFile({
          environmentId,
          input: { cwd, path: selected.path },
        })
      : null,
  );
  const stateOf = (path: string) => states.get(path) ?? UNTOUCHED;
  const setState = (path: string, next: FileState) =>
    setStates((current) => new Map(current).set(path, next));

  // A file counts one for each conflict in it, or one when it has no text conflicts to count.
  const progress = files.map((file) => {
    const state = stateOf(file.path);
    const total = file.resolved
      ? Math.max(state.written?.filter(isConflict).length ?? 1, 1)
      : Math.max(file.conflicts, 1);
    return { ...file, total, done: file.resolved ? total : Math.min(state.choices.size, total) };
  });
  const total = progress.reduce((sum, file) => sum + file.total, 0);
  const done = progress.reduce((sum, file) => sum + file.done, 0);
  const disabled = !canWrite || busy;

  const refresh = () => {
    conflicts.refresh();
    detail.refresh();
    overview.refresh();
  };
  const bump = useGitRefresh(refresh);
  const run = async (title: string, action: GitWorkspaceAction) => {
    setBusy(true);
    const worked = reportGitResult(
      await runAction({ environmentId, input: { cwd, action } }),
      title,
    );
    setBusy(false);
    bump();
    return worked;
  };

  /** Records choices and, once every conflict in the file has one, writes and stages it. */
  const choose = async (
    path: string,
    content: string,
    choices: ReadonlyMap<number, ConflictChoice>,
  ) => {
    const segments = parseConflicts(content);
    setState(path, { choices, written: null });
    const merged = mergedContent(segments, choices, data?.swapped ?? false);
    if (merged === null) return;
    const worked = await run(gt`Could not save the file`, {
      kind: "resolveFile",
      path,
      expected: content,
      content: merged,
    });
    if (worked) setState(path, { choices, written: segments });
  };

  const undo = async (path: string, index: number | null) => {
    const state = stateOf(path);
    const choices = new Map(state.choices);
    if (index === null) choices.clear();
    else choices.delete(index);
    if (files.find((file) => file.path === path)?.resolved) {
      if (!(await run(gt`Could not undo`, { kind: "reopenFile", path }))) return;
    }
    setState(path, { choices, written: null });
  };

  const openFileMenu = async (path: string, event: ReactMouseEvent) => {
    setPicked(path);
    const file = files.find((entry) => entry.path === path);
    if (!file) return;
    const open = files.filter((entry) => !entry.resolved);
    const action = await showGitMenu<ConflictAction>(event, [
      { id: "mine", label: gt`Resolve using mine`, disabled: disabled || file.resolved },
      { id: "theirs", label: gt`Resolve using theirs`, disabled: disabled || file.resolved },
      file.resolved
        ? { id: "unresolved", label: gt`Mark unresolved`, disabled }
        : { id: "resolved", label: gt`Mark resolved`, disabled },
      {
        id: "everyMine",
        label: gt`Use mine for every unresolved file`,
        disabled: disabled || open.length === 0,
        separatorBefore: true,
      },
      {
        id: "everyTheirs",
        label: gt`Use theirs for every unresolved file`,
        disabled: disabled || open.length === 0,
      },
      { id: "copy", label: gt`Copy path`, separatorBefore: true },
    ]);
    switch (action) {
      case "mine":
      case "theirs":
        await run(gt`Could not save the file`, { kind: "takeSide", path, side: action });
        return;
      case "resolved":
        if (
          file.conflicts > 0 &&
          !(await confirmGitAction(gt`Mark ${{ file: path }} resolved with its conflict markers?`))
        ) {
          return;
        }
        await run(gt`Could not save the file`, { kind: "stage", paths: [path] });
        return;
      case "unresolved":
        await undo(path, null);
        return;
      case "everyMine":
      case "everyTheirs": {
        const side = action === "everyMine" ? "mine" : "theirs";
        const question =
          side === "mine"
            ? gt`Keep your side of all ${{ count: open.length }} unresolved files?`
            : gt`Keep their side of all ${{ count: open.length }} unresolved files?`;
        if (!(await confirmGitAction(question))) return;
        for (const entry of open) {
          if (
            !(await run(gt`Could not save the file`, { kind: "takeSide", path: entry.path, side }))
          ) {
            return;
          }
        }
        return;
      }
      case "copy":
        copyGitText(path, gt`Could not copy`);
    }
  };

  const abort = async () => {
    const message = gt`Abort the ${operation ?? ""}? Every choice made so far is lost.`;
    if (!(await confirmGitAction(message))) return;
    if (await run(gt`Could not abort`, { kind: "abort" })) setStates(new Map());
  };

  const continueLabel = {
    merge: gt`Continue merge`,
    rebase: gt`Continue rebase`,
    "cherry-pick": gt`Continue cherry-pick`,
    revert: gt`Continue revert`,
  };
  const behind = overview.data?.behind ?? 0;
  const idle = data !== undefined && data !== null && !operation && files.length === 0;

  return (
    <>
      {conflicts.error ? <p className="p-5 text-mk-red">{conflicts.error}</p> : null}
      {idle ? (
        <div className="flex flex-col items-start gap-3 p-5">
          <p className="text-mk-muted">{gt`No conflicts.`}</p>
          {behind > 0 ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => void run(gt`Could not pull`, { kind: "mergePull" })}
              className="h-8.5 cursor-pointer rounded-mk-9 border border-mk-line-2 px-3.5"
            >
              {gt`Pull and merge ${behind} commits`}
            </button>
          ) : null}
        </div>
      ) : null}

      {data && !idle ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <section className="flex flex-wrap items-center gap-3.5 border-b border-mk-rule bg-mk-yellow/4 px-5 py-3.5">
            <div className="flex grow basis-90 flex-col gap-2">
              <h2 className="flex flex-wrap items-center gap-2 text-mk-16 font-semibold">
                {gt`Conflicts`}
                {data.source ? (
                  <>
                    <span className="rounded-mk-6 border border-mk-blue px-2 py-0.5 font-mk-mono text-mk-12 font-medium text-mk-blue">
                      {data.source}
                    </span>
                    <span className="text-mk-muted">→</span>
                  </>
                ) : null}
                <span className="rounded-mk-6 border border-mk-accent px-2 py-0.5 font-mk-mono text-mk-12 font-medium text-mk-accent">
                  {data.target || gt`detached`}
                </span>
              </h2>
              <div className="flex items-center gap-2.5">
                <div className="h-1.5 max-w-80 flex-1 overflow-hidden rounded-full bg-mk-track">
                  <div
                    className="h-full rounded-full bg-mk-green"
                    style={{ width: total === 0 ? "100%" : `${(done / total) * 100}%` }}
                  />
                </div>
                <span className="font-mk-mono text-mk-12">
                  {done}/{total}
                </span>
                <span className="rounded-full bg-mk-green/12 px-2 py-px text-mk-11 text-mk-green">
                  {gt`${data.clean} clean`}
                </span>
              </div>
            </div>
            {operation ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void abort()}
                  className="h-8.5 cursor-pointer rounded-mk-9 border border-mk-abort-line px-3.5 text-mk-abort-fg"
                >
                  {gt`Abort`}
                </button>
                <button
                  type="button"
                  disabled={disabled || files.some((file) => !file.resolved)}
                  onClick={() =>
                    void run(gt`Could not continue`, { kind: "continue" }).then((worked) => {
                      if (worked) setStates(new Map());
                    })
                  }
                  className="h-8.5 cursor-pointer rounded-mk-9 bg-mk-green px-3.5 font-semibold text-mk-on-accent disabled:cursor-default disabled:bg-mk-raised disabled:text-mk-muted"
                >
                  {continueLabel[operation]}
                </button>
              </div>
            ) : null}
          </section>

          <div className="flex flex-wrap">
            <ConflictedFiles
              files={progress}
              clean={data.clean}
              selected={selected?.path}
              onPick={setPicked}
              onMenu={(path, event) => void openFileMenu(path, event)}
            />
            <main className="flex min-w-0 grow-999 basis-160 flex-col gap-3.5 px-5 pt-4 pb-7">
              {selected ? (
                <FileConflicts
                  key={selected.path}
                  file={selected}
                  detail={selected.resolved ? null : (detail.data ?? null)}
                  error={detail.error}
                  state={stateOf(selected.path)}
                  swapped={data.swapped}
                  disabled={disabled}
                  onChoose={(content, choices) => void choose(selected.path, content, choices)}
                  onUndo={(index) => void undo(selected.path, index)}
                  onRun={(action) => void run(gt`Could not save the file`, action)}
                  onAsk={
                    askInThread
                      ? (where) =>
                          askInThread(
                            `Resolve the ${operation ?? "merge"} conflict ${where} in ${selected.path}. Keep the intent of both sides, show me the result, and do not continue the ${operation ?? "merge"}.`,
                          )
                      : null
                  }
                />
              ) : (
                <p className="text-mk-muted">
                  {gt`Every conflict is resolved. Continue to finish.`}
                </p>
              )}
            </main>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ConflictedFiles({
  files,
  clean,
  selected,
  onPick,
  onMenu,
}: {
  readonly files: ReadonlyArray<
    GitWorkspaceConflicts["files"][number] & { total: number; done: number }
  >;
  readonly clean: number;
  readonly selected: string | undefined;
  readonly onPick: (path: string) => void;
  readonly onMenu: (path: string, event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  return (
    <nav
      aria-label={gt`Conflicted files`}
      className="flex min-w-0 grow basis-65 flex-col gap-0.5 border-r border-mk-rule p-3.5"
    >
      <h2 className="mb-1.5 text-mk-11 font-medium tracking-wider text-mk-muted uppercase">
        {gt`Conflicted files`}
      </h2>
      <FileTree
        files={files}
        selected={selected}
        renderFile={(file, name) => {
          const left = file.total - file.done;
          return (
            <button
              type="button"
              onClick={() => onPick(file.path)}
              onContextMenu={(event) => onMenu(file.path, event)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.75 text-left"
            >
              <FileIcon
                aria-hidden
                className={cn("size-3.25 shrink-0", left ? "text-mk-yellow" : "text-mk-green")}
              />
              <span
                className={cn(
                  "min-w-0 flex-1 font-mk-mono text-mk-12 break-all",
                  !left && "text-mk-muted",
                )}
              >
                {name}
              </span>
              <span className={cn("text-mk-11", left ? "text-mk-yellow" : "text-mk-green")}>
                {left ? gt`${left} left` : gt`done`}
              </span>
            </button>
          );
        }}
      />
      {clean > 0 ? (
        <div className="flex h-7.5 items-center gap-1.75 pl-1.5">
          <CheckIcon aria-hidden className="size-3.25 text-mk-green" />
          <span className="font-mk-mono text-mk-12 text-mk-muted">
            {gt`Merged cleanly · ${clean} files`}
          </span>
        </div>
      ) : null}
    </nav>
  );
}

const WHOLE_FILE = "h-7.5 cursor-pointer rounded-mk-8 px-3 disabled:opacity-60";
const PICK = "h-7.5 cursor-pointer rounded-mk-8 px-3 disabled:opacity-60";

function FileConflicts({
  file,
  detail,
  error,
  state,
  swapped,
  disabled,
  onChoose,
  onUndo,
  onRun,
  onAsk,
}: {
  readonly file: GitWorkspaceConflicts["files"][number];
  readonly detail: GitWorkspaceConflictFile | null;
  readonly error: string | null;
  readonly state: FileState;
  readonly swapped: boolean;
  readonly disabled: boolean;
  readonly onChoose: (content: string, choices: ReadonlyMap<number, ConflictChoice>) => void;
  readonly onUndo: (index: number | null) => void;
  readonly onRun: (action: GitWorkspaceAction) => void;
  readonly onAsk: ((where: string) => void) | null;
}) {
  const gt = useGT();
  const content = detail?.content ?? null;
  const segments = file.resolved
    ? state.written
    : content === null
      ? null
      : parseConflicts(content);
  const blocks = segments?.filter(isConflict) ?? [];

  const wholeFile = (side: "mine" | "theirs") => {
    if (content !== null && blocks.length > 0) {
      onChoose(content, new Map(blocks.map((block) => [block.index, side])));
    } else {
      onRun({ kind: "takeSide", path: file.path, side });
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="min-w-0 grow basis-65 truncate font-mk-mono text-mk-14 font-medium">
          {file.path}
        </h2>
        {file.resolved ? null : (
          <>
            <span className="text-mk-11 text-mk-muted">{gt`Whole file`}</span>
            <button
              type="button"
              disabled={disabled || !detail}
              onClick={() => wholeFile("mine")}
              className={cn(WHOLE_FILE, "border border-mk-mine-line text-mk-accent-fg")}
            >
              {gt`All mine`}
            </button>
            <button
              type="button"
              disabled={disabled || !detail}
              onClick={() => wholeFile("theirs")}
              className={cn(WHOLE_FILE, "border border-mk-theirs-line text-mk-blue")}
            >
              {gt`All theirs`}
            </button>
            {onAsk ? (
              <button
                type="button"
                onClick={() => onAsk("blocks")}
                className={cn(WHOLE_FILE, "bg-mk-purple/14 text-mk-purple")}
              >
                ✦ {gt`Resolve with Claude`}
              </button>
            ) : null}
          </>
        )}
      </div>
      {error ? <p className="text-mk-red">{error}</p> : null}

      {file.resolved && !state.written ? (
        <div className="flex items-center gap-2.5">
          <span className="text-mk-12 text-mk-green">✓ {gt`Resolved`}</span>
          <UndoButton disabled={disabled} onClick={() => onUndo(null)} />
        </div>
      ) : null}
      {!file.resolved && detail && content === null ? (
        <p className="text-mk-muted">
          {gt`This file cannot be merged line by line. Keep one side with All mine or All theirs.`}
        </p>
      ) : null}
      {!file.resolved && content !== null && blocks.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <p className="text-mk-muted">{gt`No conflict markers left in this file.`}</p>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onRun({ kind: "resolveFile", path: file.path, expected: content, content })
            }
            className={cn(PICK, "border border-mk-line-2")}
          >
            {gt`Mark resolved`}
          </button>
        </div>
      ) : null}

      {blocks.map((block) => (
        <ConflictCard
          key={block.index}
          block={block}
          choice={state.choices.get(block.index)}
          swapped={swapped}
          mine={detail?.mine ?? null}
          theirs={detail?.theirs ?? null}
          disabled={disabled}
          onChoose={(choice) => {
            if (content !== null)
              onChoose(content, new Map(state.choices).set(block.index, choice));
          }}
          onUndo={() => onUndo(block.index)}
          onAsk={onAsk ? () => onAsk(`at lines ${block.startLine}-${block.endLine}`) : null}
        />
      ))}
    </>
  );
}

function UndoButton({
  disabled,
  onClick,
}: {
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="h-6.5 cursor-pointer rounded-mk-7 border border-mk-line-2 px-2.5 text-mk-12"
    >
      {gt`Undo`}
    </button>
  );
}

function SideHeader({
  label,
  commit,
  className,
}: {
  readonly label: string;
  readonly commit: GitWorkspaceConflictFile["mine"];
  readonly className: string;
}) {
  const gt = useGT();
  return (
    <div className={cn("flex items-center gap-2 border-b border-mk-rule px-3.5 py-2", className)}>
      <span className="text-mk-12 font-semibold">{label}</span>
      {commit ? (
        <>
          <span className="font-mk-mono text-mk-11 text-mk-muted">{commit.sha}</span>
          <span
            className={cn(
              "ml-auto truncate rounded-full px-1.75 py-px text-mk-11",
              commit.agent ? "bg-mk-purple/14 text-mk-purple" : "bg-mk-chip-2 text-mk-fg-2",
            )}
          >
            {commit.agent ? `✦ ${commit.agent}` : commit.mine ? gt`You` : commit.author}
          </span>
        </>
      ) : null}
    </div>
  );
}

function CodeLines({
  lines,
  className,
}: {
  readonly lines: ReadonlyArray<string>;
  readonly className: string;
}) {
  return lines.map((line, index) => (
    <div
      // oxlint-disable-next-line react/no-array-index-key -- a side's lines never reorder
      key={index}
      className={cn(
        "overflow-hidden px-3.5 font-mk-mono text-mk-11h leading-5 whitespace-pre",
        className,
      )}
    >
      {line || " "}
    </div>
  ));
}

function ConflictCard({
  block,
  choice,
  swapped,
  mine,
  theirs,
  disabled,
  onChoose,
  onUndo,
  onAsk,
}: {
  readonly block: ConflictBlock;
  readonly choice: ConflictChoice | undefined;
  readonly swapped: boolean;
  readonly mine: GitWorkspaceConflictFile["mine"];
  readonly theirs: GitWorkspaceConflictFile["theirs"];
  readonly disabled: boolean;
  readonly onChoose: (choice: ConflictChoice) => void;
  readonly onUndo: () => void;
  readonly onAsk: (() => void) | null;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const status =
    choice === undefined
      ? gt`Open`
      : choice === "mine"
        ? `✓ ${gt`Mine`}`
        : choice === "theirs"
          ? `✓ ${gt`Theirs`}`
          : choice === "both"
            ? `✓ ${gt`Both`}`
            : `✓ ${gt`Edited`}`;
  const lines = `L${block.startLine}${block.endLine > block.startLine ? `–${block.endLine}` : ""}`;

  return (
    <article
      className={cn(
        "shrink-0 overflow-hidden rounded-mk-12 border bg-mk-bg",
        choice === undefined ? "border-mk-open-line" : "border-mk-line",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-mk-rule px-3.5 py-2.5">
        <span className="flex size-5.5 items-center justify-center rounded-mk-6 bg-mk-chip-2 font-mk-mono text-mk-11 font-semibold">
          {block.index + 1}
        </span>
        <span className="font-mk-mono text-mk-11 text-mk-muted">{lines}</span>
        <span
          className={cn(
            "ml-auto rounded-full px-2.25 py-0.5 text-mk-12",
            choice === undefined
              ? "bg-mk-yellow/12 text-mk-yellow"
              : "bg-mk-green/12 text-mk-green",
          )}
        >
          {status}
        </span>
      </div>

      {choice === undefined ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
            <div className="min-w-0 border-r border-mk-rule">
              <SideHeader
                label={gt`Mine`}
                commit={mine}
                className="bg-mk-accent/7 text-mk-accent-fg"
              />
              <CodeLines
                lines={chosenLines(block, "mine", swapped)}
                className="bg-mk-accent/6 text-mk-mine-fg"
              />
            </div>
            <div className="min-w-0">
              <SideHeader
                label={gt`Theirs`}
                commit={theirs}
                className="bg-mk-blue/7 text-mk-blue"
              />
              <CodeLines
                lines={chosenLines(block, "theirs", swapped)}
                className="bg-mk-blue/5 text-mk-theirs-fg"
              />
            </div>
          </div>
          {draft !== null ? (
            <textarea
              aria-label={gt`Merged lines`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={Math.min(draft.split("\n").length + 1, 20)}
              spellCheck={false}
              className="mx-3.5 mt-3 block w-[calc(100%-28px)] resize-y rounded-mk-10 border border-mk-line-2 bg-mk-code p-2.5 font-mk-mono text-mk-11h leading-5 whitespace-pre text-mk-fg outline-none"
            />
          ) : null}
          <div className="flex flex-wrap gap-1.5 px-3.5 py-3">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChoose("mine")}
              className={cn(PICK, "bg-mk-accent font-semibold text-mk-on-accent")}
            >
              {gt`Mine`}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChoose("theirs")}
              className={cn(PICK, "bg-mk-blue font-semibold text-mk-on-accent")}
            >
              {gt`Theirs`}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChoose("both")}
              className={cn(PICK, "border border-mk-line-2")}
            >
              {gt`Both`}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (draft === null) {
                  setDraft(chosenLines(block, "both", swapped).join("\n").replace(/\r/g, ""));
                } else {
                  onChoose({ text: draft });
                  setDraft(null);
                }
              }}
              className={cn(PICK, "border border-mk-line-2")}
            >
              {draft === null ? gt`Edit` : gt`Use edit`}
            </button>
            {onAsk ? (
              <button
                type="button"
                onClick={onAsk}
                className={cn(PICK, "bg-mk-purple/14 text-mk-purple")}
              >
                ✦ {gt`Ask Claude`}
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="pt-2.5 pb-1">
            <CodeLines lines={chosenLines(block, choice, swapped)} className="text-mk-fg-2" />
          </div>
          <div className="flex items-center gap-2.5 px-3.5 pt-2 pb-3">
            <span className="text-mk-12 text-mk-muted">{status}</span>
            <UndoButton disabled={disabled} onClick={onUndo} />
          </div>
        </>
      )}
    </article>
  );
}
