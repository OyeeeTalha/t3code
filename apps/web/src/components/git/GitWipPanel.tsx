import { AuthSourceControlWriteScope, type GitWorkspaceAction } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { cn, randomUUID } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useGitStackedAction } from "../../state/sourceControlActions";
import { useAtomCommand } from "../../state/use-atom-command";
import { reportGitResult } from "./gitActions";
import type { GitScreenProps } from "./gitScreens";
import { useGitContext } from "./useGitContext";

/** History's right panel while the uncommitted changes row is selected. */
export function GitWipPanel({
  environmentId,
  cwd,
  onChanged,
}: GitScreenProps & { readonly onChanged: () => void }) {
  const gt = useGT();
  const changes = useEnvironmentQuery(
    gitWorkspaceEnvironment.changes({ environmentId, input: { cwd } }),
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const runAction = useAtomCommand(gitWorkspaceEnvironment.run, { reportFailure: false });
  const suggest = useAtomCommand(gitWorkspaceEnvironment.suggestCommit, { reportFailure: false });
  const push = useGitStackedAction({ environmentId, cwd });
  const { askInThread } = useGitContext(environmentId, cwd);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const staged = changes.data?.staged ?? [];
  const unstaged = changes.data?.unstaged ?? [];
  const files = new Map([...staged, ...unstaged].map((file) => [file.path, file]));
  const paths = [...files.keys()].sort();
  const fullyStaged = (path: string) =>
    staged.some((file) => file.path === path) && !unstaged.some((file) => file.path === path);
  const disabled = !canWrite || busy;
  const [subject = "", ...rest] = message.trim().split("\n");

  const finish = () => {
    setBusy(false);
    changes.refresh();
    onChanged();
  };
  const run = async (title: string, action: GitWorkspaceAction) => {
    setBusy(true);
    const done = reportGitResult(await runAction({ environmentId, input: { cwd, action } }), title);
    finish();
    return done;
  };
  const write = async () => {
    setBusy(true);
    const result = await suggest({ environmentId, input: { cwd, style: "plain" } });
    setBusy(false);
    if (!reportGitResult(result, gt`Could not write a message`)) return;
    if (result._tag === "Success") {
      setMessage([result.value.subject, result.value.body].filter(Boolean).join("\n\n"));
    }
  };
  const commit = async (thenPush: boolean) => {
    const done = await run(gt`Could not commit`, {
      kind: "commit",
      subject,
      body: rest.join("\n").trim(),
      amend: false,
      signoff: false,
    });
    if (!done) return;
    setMessage("");
    if (!thenPush) return;
    setBusy(true);
    reportGitResult(
      await push.run({ actionId: randomUUID(), action: "push" }),
      gt`Committed, but could not push`,
    );
    finish();
  };
  const canCommit = !disabled && subject !== "" && staged.length > 0;

  return (
    <aside
      aria-label={gt`Details`}
      className="flex w-[380px] shrink-0 flex-col gap-4 border-l border-mk-rule p-4.5 max-lg:w-full lg:overflow-y-auto"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-mk-16 font-semibold">{gt`Working changes`}</h2>
        <span className="rounded-full bg-mk-green/12 px-2 py-px font-mk-mono text-mk-11 text-mk-green">
          {gt`${staged.length}/${paths.length} staged`}
        </span>
      </div>
      {changes.error ? <p className="text-mk-red">{changes.error}</p> : null}
      <div className="flex shrink-0 flex-col overflow-hidden rounded-mk-10 border border-mk-line">
        {paths.map((path) => {
          const file = files.get(path)!;
          const checked = fullyStaged(path);
          return (
            <label
              key={path}
              className="flex cursor-pointer items-center gap-2.5 border-b border-mk-row px-3 py-2.25"
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || file.status === "U"}
                ref={(node) => {
                  if (node) {
                    node.indeterminate = !checked && staged.some((entry) => entry.path === path);
                  }
                }}
                onChange={() =>
                  void run(checked ? gt`Could not unstage` : gt`Could not stage`, {
                    kind: checked ? "unstage" : "stage",
                    paths: [path],
                  })
                }
                className="size-3.75 accent-mk-accent"
              />
              <span
                className={cn(
                  "w-3.5 font-mk-mono text-mk-11",
                  file.status === "A"
                    ? "text-mk-green"
                    : file.status === "D" || file.status === "U"
                      ? "text-mk-red"
                      : "text-mk-yellow",
                )}
              >
                {file.status}
              </span>
              <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-12">{path}</span>
              <span className="font-mk-mono text-mk-11 text-mk-green">+{file.additions ?? 0}</span>
              <span className="font-mk-mono text-mk-11 text-mk-red">−{file.deletions ?? 0}</span>
            </label>
          );
        })}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-mk-12 text-mk-muted">{gt`Commit message`}</span>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          rows={5}
          placeholder={gt`Summary of the change`}
          className="resize-y rounded-mk-10 border border-mk-line-2 bg-mk-bg p-2.5 text-mk-13 leading-normal text-mk-fg outline-none focus-visible:border-mk-accent"
        />
      </label>
      <button
        type="button"
        disabled={disabled || staged.length === 0}
        onClick={() => void write()}
        className="h-7.5 cursor-pointer self-start rounded-mk-8 border border-mk-accent-line bg-mk-accent/10 px-3 text-mk-accent-fg disabled:opacity-60"
      >
        ✦ {gt`Write with Claude`}
      </button>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!canCommit}
          onClick={() => void commit(false)}
          className="h-9 flex-1 cursor-pointer rounded-mk-9 bg-mk-fg font-semibold text-mk-bg disabled:opacity-50"
        >
          {gt`Commit ${staged.length} files`}
        </button>
        <button
          type="button"
          disabled={!canCommit}
          onClick={() => void commit(true)}
          className="h-9 flex-1 cursor-pointer rounded-mk-9 border border-mk-line-2 text-mk-fg disabled:opacity-50"
        >
          {gt`Commit and push`}
        </button>
      </div>
      {askInThread ? (
        <button
          type="button"
          onClick={() =>
            askInThread(
              "Split the uncommitted changes into small, logical commits. Show me the plan before committing.",
            )
          }
          className="h-8 cursor-pointer rounded-mk-8 border border-dashed border-mk-off text-mk-fg-3"
        >
          ✦ {gt`Split into commits`}
        </button>
      ) : null}
    </aside>
  );
}
