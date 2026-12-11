import {
  AuthSourceControlWriteScope,
  type GitWorkspaceAction,
  type GitWorkspaceChange,
  type GitWorkspaceCommitStyle,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { type MouseEvent as ReactMouseEvent, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn, randomUUID } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useGitStackedAction } from "../../state/sourceControlActions";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { type DiffHunk, type DiffLine, parseHunks, splitRows } from "./diffHunks";
import { confirmGitAction, copyGitText, reportGitResult, showGitMenu } from "./gitActions";
import { TextDialog } from "./GitDialogs";
import { FileTree } from "./FileTree";
import type { GitScreenProps } from "./gitScreens";
import { useGitRefresh } from "./gitVersion";
import { treeRows } from "./treeRows";

const SUMMARY_LIMIT = 72;
const BAR_BUTTON =
  "h-6 cursor-pointer rounded-mk-6 border border-mk-line-2 px-2 text-mk-12 disabled:cursor-default disabled:opacity-50";

type FileAction = "stage" | "unstage" | "discard" | "stash" | "delete" | "copy";

const STATUS_TONE = {
  M: "bg-mk-yellow/14 text-mk-yellow",
  T: "bg-mk-yellow/14 text-mk-yellow",
  A: "bg-mk-green/14 text-mk-green",
  D: "bg-mk-red/14 text-mk-red",
  U: "bg-mk-red/14 text-mk-red",
} as const;

const LINE_TONE = {
  " ": "text-mk-fg-3",
  "+": "bg-mk-green/9 text-mk-add",
  "-": "bg-mk-red/9 text-mk-del",
} as const;

export function GitChangesScreen({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const changes = useEnvironmentQuery(
    gitWorkspaceEnvironment.changes({ environmentId, input: { cwd } }),
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const runAction = useAtomCommand(gitWorkspaceEnvironment.run, { reportFailure: false });
  const suggest = useAtomCommand(gitWorkspaceEnvironment.suggestCommit, { reportFailure: false });
  const push = useGitStackedAction({ environmentId, cwd });
  const [picked, setPicked] = useState<string | null>(null);
  /** Files picked with Cmd/Ctrl- or Shift-click; empty means just the open file. */
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [stashing, setStashing] = useState<ReadonlyArray<string> | null>(null);
  const [split, setSplit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [wrote, setWrote] = useState(false);
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [amend, setAmend] = useState(false);
  const [signoff, setSignoff] = useLocalStorage("t3.gitSignoff", false, Schema.Boolean);
  const [style, setStyle] = useState<GitWorkspaceCommitStyle>("conventional");

  const staged = changes.data?.staged ?? [];
  const unstaged = changes.data?.unstaged ?? [];
  const paths = [...unstaged, ...staged].map((change) => change.path);
  const selected = picked !== null && paths.includes(picked) ? picked : (paths.sort()[0] ?? null);
  const stagedEntry = staged.find((change) => change.path === selected);
  const unstagedEntry = unstaged.find((change) => change.path === selected);
  const stagedDiff = useEnvironmentQuery(
    selected !== null && stagedEntry
      ? gitWorkspaceEnvironment.fileDiff({
          environmentId,
          input: { cwd, path: selected, source: "staged" },
        })
      : null,
  );
  const unstagedDiff = useEnvironmentQuery(
    selected !== null && unstagedEntry
      ? gitWorkspaceEnvironment.fileDiff({
          environmentId,
          input: {
            cwd,
            path: selected,
            source: unstagedEntry.untracked ? "untracked" : "unstaged",
          },
        })
      : null,
  );

  const refresh = () => {
    changes.refresh();
    stagedDiff.refresh();
    unstagedDiff.refresh();
  };
  const bump = useGitRefresh(refresh);
  const disabled = !canWrite || busy;
  const run = async (title: string, action: GitWorkspaceAction) => {
    setBusy(true);
    const done = reportGitResult(await runAction({ environmentId, input: { cwd, action } }), title);
    setBusy(false);
    bump();
    return done;
  };
  const stage = (files: ReadonlyArray<string>) => {
    if (files.length > 0) void run(gt`Could not stage`, { kind: "stage", paths: [...files] });
  };
  const unstage = (files: ReadonlyArray<string>) => {
    if (files.length > 0) void run(gt`Could not unstage`, { kind: "unstage", paths: [...files] });
  };
  // Staging a file with conflict markers would call it resolved.
  const stageable = unstaged.filter((change) => change.status !== "U").map((change) => change.path);
  const conflicted = new Set(unstaged.filter((change) => change.status === "U").map((c) => c.path));

  // The order the lists show, so Shift-click takes the files between two clicks.
  const order = [staged, unstaged].flatMap((files) =>
    treeRows(files, new Set()).flatMap((row) => (row.kind === "file" ? [row.file.path] : [])),
  );
  const kept = [...chosen].filter((path) => paths.includes(path));
  const selection = kept.length > 0 ? kept : selected === null ? [] : [selected];
  const selectionSet = new Set(selection);
  const choose = (path: string, event: ReactMouseEvent) => {
    if (event.shiftKey && selected !== null) {
      const [from = 0, to = 0] = [order.indexOf(selected), order.indexOf(path)].toSorted(
        (left, right) => left - right,
      );
      setChosen(new Set(order.slice(from, to + 1)));
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(selection);
      if (!next.delete(path)) next.add(path);
      setChosen(next);
      if (next.has(path)) setPicked(path);
      return;
    }
    setChosen(new Set([path]));
    setPicked(path);
  };

  const fileName = (path: string) => path.split("/").pop() ?? path;
  const forget = (done: boolean) => {
    if (done) setChosen(new Set());
  };
  const perform = async (action: FileAction, files: ReadonlyArray<string>) => {
    // A file in conflict is settled on the Conflicts screen.
    const settled = files.filter((path) => !conflicted.has(path));
    const [only] = settled;
    switch (action) {
      case "stage":
        stage(settled.filter((path) => unstaged.some((change) => change.path === path)));
        return;
      case "unstage":
        unstage(files.filter((path) => staged.some((change) => change.path === path)));
        return;
      case "discard": {
        if (settled.length === 0) return;
        const question =
          settled.length === 1 && only
            ? gt`Discard changes to ${{ file: fileName(only) }}? This cannot be undone.`
            : gt`Discard changes to ${{ count: settled.length }} files? This cannot be undone.`;
        if (!(await confirmGitAction(question))) return;
        forget(await run(gt`Could not discard`, { kind: "discard", paths: [...settled] }));
        return;
      }
      case "delete": {
        if (settled.length === 0) return;
        const question =
          settled.length === 1 && only
            ? gt`Delete ${{ file: fileName(only) }} from disk?`
            : gt`Delete ${{ count: settled.length }} files from disk?`;
        if (!(await confirmGitAction(question))) return;
        forget(await run(gt`Could not delete`, { kind: "deleteFiles", paths: [...settled] }));
        return;
      }
      case "stash":
        if (settled.length > 0) setStashing(settled);
        return;
      case "copy":
        copyGitText(files.join("\n"), gt`Could not copy`);
    }
  };
  const openFileMenu = async (path: string, event: ReactMouseEvent) => {
    const inSelection = selectionSet.has(path);
    const files = inSelection ? selection : [path];
    if (!inSelection) {
      setChosen(new Set([path]));
      setPicked(path);
    }
    const settled = files.filter((file) => !conflicted.has(file));
    const action = await showGitMenu<FileAction>(event, [
      {
        id: "stage",
        label: gt`Stage`,
        disabled: disabled || !settled.some((file) => stageable.includes(file)),
      },
      {
        id: "unstage",
        label: gt`Unstage`,
        disabled: disabled || !files.some((file) => staged.some((change) => change.path === file)),
      },
      {
        id: "discard",
        label: gt`Discard changes…`,
        disabled: disabled || settled.length === 0,
        separatorBefore: true,
      },
      { id: "stash", label: gt`Stash…`, disabled: disabled || settled.length === 0 },
      {
        id: "delete",
        label: gt`Delete from disk…`,
        destructive: true,
        disabled: disabled || settled.length === 0,
      },
      {
        id: "copy",
        label: files.length === 1 ? gt`Copy path` : gt`Copy paths`,
        separatorBefore: true,
      },
    ]);
    if (action) await perform(action, files);
  };
  const barLabel = {
    stage: gt`Stage`,
    unstage: gt`Unstage`,
    stash: gt`Stash`,
    discard: gt`Discard`,
    delete: gt`Delete`,
  };
  const undoCommit = async () => {
    if (!(await confirmGitAction(gt`Undo the last commit? Its changes go back to staged.`))) return;
    await run(gt`Could not undo the commit`, { kind: "undoCommit" });
  };

  const hunks = [
    ...(stagedEntry && stagedDiff.data
      ? parseHunks(stagedDiff.data.patch).map((hunk) => ({ hunk, staged: true }))
      : []),
    ...(unstagedEntry && unstagedDiff.data
      ? parseHunks(unstagedDiff.data.patch).map((hunk) => ({ hunk, staged: false }))
      : []),
  ].sort((left, right) => left.hunk.newStart - right.hunk.newStart);
  const truncated = Boolean(stagedDiff.data?.truncated || unstagedDiff.data?.truncated);

  const toggleHunk = (hunk: DiffHunk, isStaged: boolean) =>
    void run(isStaged ? gt`Could not unstage` : gt`Could not stage`, {
      kind: "applyPatch",
      patch: hunk.patch,
      target: isStaged ? "unstage" : "stage",
    });
  const discardHunk = async (hunk: DiffHunk) => {
    if (!(await confirmGitAction(gt`Discard this hunk? The edit cannot be recovered.`))) return;
    await run(gt`Could not discard`, {
      kind: "applyPatch",
      patch: hunk.patch,
      target: "discard",
    });
  };

  const write = async (nextStyle: GitWorkspaceCommitStyle) => {
    setWriting(true);
    const result = await suggest({ environmentId, input: { cwd, style: nextStyle } });
    setWriting(false);
    if (!reportGitResult(result, gt`Could not write a message`)) return;
    if (result._tag === "Success") {
      setSummary(result.value.subject);
      setBody(result.value.body);
      setWrote(true);
    }
  };

  const toggleAmend = () => {
    const last = changes.data?.lastCommit;
    if (!amend && last && summary === "" && body === "") {
      setSummary(last.subject);
      setBody(last.body);
    }
    setAmend(!amend);
  };

  const canCommit = !disabled && summary.trim() !== "" && (amend || staged.length > 0);
  const commit = async (thenPush: boolean) => {
    if (amend && !(await confirmGitAction(gt`Amend the last commit? This rewrites it.`))) {
      return;
    }
    const done = await run(gt`Could not commit`, {
      kind: "commit",
      subject: summary.trim(),
      body,
      amend,
      signoff,
    });
    if (!done) return;
    setSummary("");
    setBody("");
    setAmend(false);
    setWrote(false);
    if (thenPush) {
      setBusy(true);
      reportGitResult(
        await push.run({ actionId: randomUUID(), action: "push" }),
        gt`Committed, but could not push`,
      );
      setBusy(false);
      bump();
    }
  };

  const section = (title: string, isStaged: boolean, files: ReadonlyArray<GitWorkspaceChange>) => (
    <div className="flex flex-col gap-px">
      <div className="flex items-center gap-2 px-1 pb-1.5">
        <h2 className="text-mk-11 font-medium tracking-wider text-mk-muted uppercase">{title}</h2>
        <span
          className={cn(
            "rounded-full px-1.5 font-mk-mono text-mk-11",
            isStaged ? "bg-mk-green/14 text-mk-green" : "bg-mk-chip-2 text-mk-fg-3",
          )}
        >
          {files.length}
        </span>
        <button
          type="button"
          disabled={disabled}
          aria-label={isStaged ? gt`Unstage all` : gt`Stage all`}
          onClick={() => (isStaged ? unstage(files.map((file) => file.path)) : stage(stageable))}
          className="ml-auto size-6 cursor-pointer rounded-mk-6 border border-mk-line-2 text-mk-14 leading-none text-mk-fg-3"
        >
          {isStaged ? "−" : "+"}
        </button>
      </div>
      <FileTree
        files={files}
        selected={selectionSet}
        renderFile={(change, name) => (
          <>
            <button
              type="button"
              onClick={(event) => choose(change.path, event)}
              onContextMenu={(event) => void openFileMenu(change.path, event)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.75 text-left select-none"
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-mk-3 font-mk-mono text-mk-10 font-semibold",
                  STATUS_TONE[change.status],
                )}
              >
                {change.status}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 font-mk-mono text-mk-12 break-words",
                  change.status === "D" && "line-through",
                )}
              >
                {name}
              </span>
              <span className="font-mk-mono text-mk-10h text-mk-green">
                {change.additions ? `+${change.additions}` : ""}
              </span>
              <span className="font-mk-mono text-mk-10h text-mk-red">
                {change.deletions ? `−${change.deletions}` : ""}
              </span>
            </button>
            {change.status === "U" ? null : (
              <button
                type="button"
                disabled={disabled}
                aria-label={isStaged ? gt`Unstage ${name}` : gt`Stage ${name}`}
                onClick={() => (isStaged ? unstage([change.path]) : stage([change.path]))}
                className="size-5.5 shrink-0 cursor-pointer rounded-mk-6 bg-mk-chip-2 text-mk-13 leading-none text-mk-fg-3"
              >
                {isStaged ? "−" : "+"}
              </button>
            )}
          </>
        )}
      />
    </div>
  );

  const fileStaged = unstagedEntry === undefined;
  const added = (stagedEntry?.additions ?? 0) + (unstagedEntry?.additions ?? 0);
  const removed = (stagedEntry?.deletions ?? 0) + (unstagedEntry?.deletions ?? 0);
  const styleLabel = { conventional: gt`Conventional`, plain: gt`Plain`, detailed: gt`Detailed` };
  const last = changes.data?.lastCommit;

  return (
    <>
      <div className="flex min-h-0 flex-1 max-md:flex-col max-md:overflow-y-auto">
        <nav
          aria-label={gt`Changed files`}
          className="flex w-80 shrink-0 flex-col gap-3.5 overflow-y-auto border-r border-mk-rule p-2.5 max-md:w-full max-md:overflow-visible"
        >
          {changes.error ? <p className="text-mk-red">{changes.error}</p> : null}
          {selection.length > 1 ? (
            <div className="flex flex-col gap-1.5 rounded-mk-8 bg-mk-chip p-1.5">
              <div className="flex items-center">
                <span className="grow px-1 text-mk-12 font-medium">
                  {gt`${{ count: selection.length }} selected`}
                </span>
                <button
                  type="button"
                  aria-label={gt`Clear selection`}
                  className={BAR_BUTTON}
                  onClick={() => setChosen(new Set())}
                >
                  ×
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {(["stage", "unstage", "stash", "discard", "delete"] as const).map((action) => (
                  <button
                    key={action}
                    type="button"
                    disabled={disabled}
                    className={cn(
                      BAR_BUTTON,
                      (action === "discard" || action === "delete") && "text-mk-red",
                    )}
                    onClick={() => void perform(action, selection)}
                  >
                    {barLabel[action]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {section(gt`Staged`, true, staged)}
          {section(gt`Changes`, false, unstaged)}
        </nav>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col max-md:shrink-0">
          {selected === null ? (
            <p className="flex-1 p-4 text-mk-muted">
              {changes.isPending ? gt`Loading changes` : gt`Nothing to commit.`}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2.5 border-b border-mk-rule px-4 py-2.5">
                <span className="min-w-0 grow basis-60 truncate font-mk-mono text-mk-12">
                  {selected}
                </span>
                <span className="font-mk-mono text-mk-11 text-mk-green">+{added}</span>
                <span className="font-mk-mono text-mk-11 text-mk-red">−{removed}</span>
                <div className="flex gap-0.5 rounded-mk-8 bg-mk-chip p-0.75">
                  {[false, true].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      aria-pressed={split === value}
                      onClick={() => setSplit(value)}
                      className={cn(
                        "h-6 cursor-pointer rounded-mk-6 px-2.5 text-mk-12",
                        split === value ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
                      )}
                    >
                      {value ? gt`Split` : gt`Unified`}
                    </button>
                  ))}
                </div>
                {unstagedEntry?.status === "U" ? null : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => (fileStaged ? unstage([selected]) : stage([selected]))}
                    className={cn(
                      "h-7 cursor-pointer rounded-mk-7 px-3 text-mk-12 font-semibold",
                      fileStaged ? "bg-mk-chip-2 text-mk-fg" : "bg-mk-fg text-mk-bg",
                    )}
                  >
                    {fileStaged ? gt`Unstage file` : gt`Stage file`}
                  </button>
                )}
                {unstagedEntry?.status === "U" ? null : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void perform("discard", [selected])}
                    className="h-7 cursor-pointer rounded-mk-7 border border-mk-red-line px-3 text-mk-12 text-mk-red disabled:opacity-50"
                  >
                    {gt`Discard file`}
                  </button>
                )}
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pt-3 pb-6 max-md:flex-none">
                {truncated ? (
                  <p className="text-mk-muted">
                    {gt`This diff is too large to stage by hunk. Stage the whole file.`}
                  </p>
                ) : null}
                {(unstagedDiff.error ?? stagedDiff.error) ? (
                  <p className="text-mk-red">{unstagedDiff.error ?? stagedDiff.error}</p>
                ) : null}
                {hunks.length === 0 && !unstagedDiff.isPending && !stagedDiff.isPending ? (
                  <p className="text-mk-muted">{gt`No text diff to show.`}</p>
                ) : null}
                {hunks.map(({ hunk, staged: isStaged }) => (
                  <div
                    key={`${isStaged}:${hunk.head}`}
                    className="min-w-130 shrink-0 overflow-hidden rounded-mk-10 border border-mk-line"
                  >
                    <div className="flex items-center gap-2 border-b border-mk-line bg-mk-card px-2.5 py-1.5">
                      <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-11 text-mk-blue">
                        {hunk.head}
                      </span>
                      {truncated || unstagedEntry?.untracked ? null : (
                        <>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => toggleHunk(hunk, isStaged)}
                            className={cn(
                              "h-6 cursor-pointer rounded-mk-6 px-2.25 text-mk-11",
                              isStaged ? "bg-mk-green/14 text-mk-green" : "bg-mk-fg text-mk-bg",
                            )}
                          >
                            {isStaged ? `✓ ${gt`Staged`}` : gt`Stage hunk`}
                          </button>
                          {isStaged ? null : (
                            <button
                              type="button"
                              disabled={disabled}
                              aria-label={gt`Discard hunk`}
                              onClick={() => void discardHunk(hunk)}
                              className="size-6 cursor-pointer rounded-mk-6 border border-mk-red-line text-mk-red"
                            >
                              ×
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    {split ? <SplitLines hunk={hunk} /> : <UnifiedLines hunk={hunk} />}
                  </div>
                ))}
              </div>
            </>
          )}
          <section
            aria-label={gt`Commit`}
            className="flex shrink-0 flex-col gap-2 border-t border-mk-rule p-3"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                aria-label={gt`Summary`}
                placeholder={gt`What changed`}
                className="h-8 min-w-0 flex-1 rounded-mk-8 border border-mk-line-2 bg-mk-bg px-2.5 text-mk-13 text-mk-fg outline-none focus-visible:border-mk-accent"
              />
              <span
                className={cn(
                  "font-mk-mono text-mk-11",
                  summary.length > SUMMARY_LIMIT ? "text-mk-red" : "text-mk-muted",
                )}
              >
                {summary.length}/{SUMMARY_LIMIT}
              </span>
            </div>
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={2}
              aria-label={gt`Description`}
              placeholder={gt`Description`}
              className="resize-y rounded-mk-8 border border-mk-line-2 bg-mk-bg p-2.5 text-mk-12h leading-normal text-mk-fg outline-none focus-visible:border-mk-accent"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={disabled || writing || staged.length === 0}
                onClick={() => void write(style)}
                className="h-8 cursor-pointer rounded-mk-8 border border-mk-purple-line bg-mk-purple/10 px-3 font-semibold text-mk-purple-fg disabled:cursor-default disabled:opacity-60"
              >
                ✦ {writing ? gt`Writing` : wrote ? gt`Rewrite with Claude` : gt`Write with Claude`}
              </button>
              <select
                value={style}
                disabled={writing}
                aria-label={gt`Message style`}
                onChange={(event) => {
                  const next = event.target.value as GitWorkspaceCommitStyle;
                  setStyle(next);
                  if (wrote) void write(next);
                }}
                className="h-8 cursor-pointer rounded-mk-8 border border-mk-line-2 bg-mk-card px-1.5 text-mk-12"
              >
                {(["conventional", "plain", "detailed"] as const).map((value) => (
                  <option key={value} value={value}>
                    {styleLabel[value]}
                  </option>
                ))}
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 text-mk-12">
                <input type="checkbox" checked={amend} onChange={toggleAmend} />
                {gt`Amend last commit`}
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-mk-12">
                <input type="checkbox" checked={signoff} onChange={() => setSignoff(!signoff)} />
                {gt`Sign off`}
              </label>
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  // An amended commit may need a force push, which this button never does.
                  disabled={!canCommit || amend}
                  onClick={() => void commit(true)}
                  className="h-8 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3 text-mk-fg disabled:cursor-default disabled:opacity-50"
                >
                  {gt`Commit and push`}
                </button>
                <button
                  type="button"
                  disabled={!canCommit}
                  onClick={() => void commit(false)}
                  className="h-8 cursor-pointer rounded-mk-8 bg-mk-fg px-3 font-semibold text-mk-bg disabled:cursor-default disabled:opacity-50"
                >
                  {amend
                    ? gt`Amend with ${staged.length} files`
                    : gt`Commit ${staged.length} files`}
                </button>
              </div>
            </div>
            {last ? (
              <div className="flex items-center gap-2 text-mk-12 text-mk-muted">
                <span className="font-mk-mono">{last.sha.slice(0, 7)}</span>
                <span className="min-w-0 flex-1 truncate">{last.subject}</span>
                <span>{formatRelativeTimeLabel(last.authoredAt).replace(/ ago$/, "")}</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void undoCommit()}
                  className="h-6 cursor-pointer rounded-mk-6 border border-mk-line-2 px-2 text-mk-fg-3 disabled:opacity-50"
                >
                  {gt`Undo`}
                </button>
              </div>
            ) : null}
          </section>
        </main>
      </div>
      {stashing ? (
        <TextDialog
          title={
            stashing.length === 1
              ? gt`Stash ${{ file: fileName(stashing[0] ?? "") }}`
              : gt`Stash ${{ count: stashing.length }} files`
          }
          label={gt`Message (optional)`}
          action={gt`Stash`}
          required={false}
          onClose={() => setStashing(null)}
          onSubmit={(message) =>
            void run(gt`Could not stash`, { kind: "stash", message, paths: [...stashing] }).then(
              forget,
            )
          }
        />
      ) : null}
    </>
  );
}

const gutter = "pr-2 text-right text-mk-gutter select-none";

function UnifiedLines({ hunk }: { readonly hunk: DiffHunk }) {
  return hunk.lines.map((line) => (
    <div
      key={`${line.oldNumber}:${line.newNumber}`}
      className={cn(
        "grid grid-cols-[40px_40px_16px_minmax(0,1fr)] font-mk-mono text-mk-11h leading-5",
        LINE_TONE[line.sign],
      )}
    >
      <span className={gutter}>{line.oldNumber}</span>
      <span className={gutter}>{line.newNumber}</span>
      <span>{line.sign.trim()}</span>
      <span className="overflow-hidden whitespace-pre">{line.text}</span>
    </div>
  ));
}

function SplitSide({
  line,
  number,
  className,
}: {
  readonly line: DiffLine | null;
  readonly number: number | null;
  readonly className?: string;
}) {
  const tone = line ? LINE_TONE[line.sign] : "bg-mk-code";
  return (
    <>
      <span className={cn(gutter, "pr-1.5", tone, "text-mk-gutter")}>{number}</span>
      <span className={cn("overflow-hidden whitespace-pre", tone, className)}>{line?.text}</span>
    </>
  );
}

function SplitLines({ hunk }: { readonly hunk: DiffHunk }) {
  return splitRows(hunk.lines).map(({ left, right }) => (
    <div
      key={`${left?.oldNumber}:${right?.newNumber}`}
      className="grid grid-cols-[36px_minmax(0,1fr)_36px_minmax(0,1fr)] font-mk-mono text-mk-11h leading-5"
    >
      <SplitSide line={left} number={left?.oldNumber ?? null} className="border-r border-mk-rule" />
      <SplitSide line={right} number={right?.newNumber ?? null} />
    </div>
  ));
}
