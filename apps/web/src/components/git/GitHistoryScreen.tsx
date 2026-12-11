import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthSourceControlWriteScope,
  type GitWorkspaceCheck,
  type GitWorkspaceAction,
  type GitWorkspaceCommitSummary,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { SearchIcon } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useDeferredValue, useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { GitWipPanel } from "./GitWipPanel";
import { layoutCommitGraph, type GraphRow } from "./commitGraph";
import { DiffText } from "./DiffText";
import { confirmGitAction, copyGitText, reportGitResult, showGitMenu } from "./gitActions";
import { TextDialog } from "./GitDialogs";
import type { GitScreenProps } from "./gitScreens";
import { useGitRefresh } from "./gitVersion";
import { useGitContext } from "./useGitContext";

const PAGE = 100;
const WIP = "wip";
const LANE_STROKE = ["stroke-mk-accent", "stroke-mk-blue", "stroke-mk-purple"];
const LANE_FILL = ["fill-mk-accent", "fill-mk-blue", "fill-mk-purple"];
const SECTION_TITLE = "mb-1 text-mk-11 font-medium tracking-mk text-mk-muted uppercase";
const FILTERS = ["all", "branch", "mine", "agents"] as const;

type CommitAction =
  | "checkout"
  | "branch"
  | "cherryPick"
  | "revert"
  | "reset"
  | "soft"
  | "mixed"
  | "hard"
  | "copy";

const overall = (checks: ReadonlyArray<GitWorkspaceCheck> | undefined) =>
  !checks
    ? null
    : checks.some((check) => check.state === "failure")
      ? "failure"
      : checks.some((check) => check.state === "pending")
        ? "pending"
        : "success";

const CHECK_DOT = {
  success: "bg-mk-green",
  failure: "bg-mk-red",
  pending: "bg-mk-yellow",
};

function refTone(ref: string, branch: string | null) {
  if (ref === "HEAD") return "border-mk-fg text-mk-fg";
  if (ref === branch) return "border-mk-accent text-mk-accent";
  if (ref.startsWith("tag: ")) return "border-mk-muted text-mk-muted";
  if (/(^|\/)(main|master)$/.test(ref)) return "border-mk-blue text-mk-blue";
  return "border-mk-purple text-mk-purple";
}

function Graph({ row, hollow }: { readonly row: GraphRow; readonly hollow: boolean }) {
  return (
    <svg width="56" height="40" viewBox="0 0 56 40" aria-hidden fill="none" strokeWidth="2">
      {row.segments.map((segment) => (
        <path key={segment.d} d={segment.d} className={LANE_STROKE[segment.lane]} />
      ))}
      <circle
        cx={row.x}
        cy="20"
        r="5"
        strokeDasharray={hollow ? "3 2" : undefined}
        className={cn(LANE_STROKE[row.lane], hollow ? "fill-mk-code" : LANE_FILL[row.lane])}
      />
    </svg>
  );
}

export function GitHistoryScreen({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim());
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<string | null>(null);
  const input = { cwd };
  const overview = useEnvironmentQuery(gitWorkspaceEnvironment.overview({ environmentId, input }));
  const log = useEnvironmentQuery(
    gitWorkspaceEnvironment.log({
      environmentId,
      input: { cwd, limit, ...(term ? { search: term } : {}) },
    }),
  );
  const commits = log.data?.commits ?? [];
  const checks = useEnvironmentQuery(
    commits.length > 0
      ? gitWorkspaceEnvironment.checks({
          environmentId,
          input: { cwd, shas: commits.slice(0, 50).map((commit) => commit.sha) },
        })
      : null,
  );
  const checksBySha = new Map(checks.data?.commits.map((entry) => [entry.sha, entry.checks]));
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const runAction = useAtomCommand(gitWorkspaceEnvironment.run, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  /** The commit a new branch is being named for. */
  const [branching, setBranching] = useState<string | null>(null);
  const branch = overview.data?.branch ?? null;
  const head = commits.find((commit) => commit.refs.includes("HEAD"));
  const changed = overview.data?.changedFiles ?? 0;
  const showWip = changed > 0 && head !== undefined && !term;
  const rows = layoutCommitGraph(
    showWip ? [{ sha: WIP, parents: [head.sha] }, ...commits] : commits,
  );
  const wipSelected = showWip && picked === WIP;
  const selectedSha = wipSelected
    ? null
    : commits.some((commit) => commit.sha === picked)
      ? picked
      : (commits[0]?.sha ?? null);
  const matches = (commit: GitWorkspaceCommitSummary) =>
    filter === "all" ||
    (filter === "branch" && commit.onBranch) ||
    (filter === "mine" && commit.mine) ||
    (filter === "agents" && commit.agent !== null);

  const bump = useGitRefresh(() => log.refresh());
  const act = async (title: string, work: () => Promise<Parameters<typeof reportGitResult>[0]>) => {
    setBusy(true);
    reportGitResult(await work(), title);
    setBusy(false);
    bump();
  };
  const writable = canWrite && !busy;
  const runCommit = (title: string, action: GitWorkspaceAction) =>
    act(title, () => runAction({ environmentId, input: { cwd, action } }));
  const commitAction = async (action: CommitAction, sha: string) => {
    const short = sha.slice(0, 7);
    const target = branch ?? "HEAD";
    switch (action) {
      case "copy":
        copyGitText(sha, gt`Could not copy`);
        return;
      case "branch":
        setBranching(sha);
        return;
      case "reset":
        return;
      case "checkout":
        if (!(await confirmGitAction(gt`Check out ${{ short }}? HEAD will be detached.`))) return;
        await runCommit(gt`Could not check out`, { kind: "checkout", sha });
        return;
      case "cherryPick":
        if (!(await confirmGitAction(gt`Cherry-pick ${{ short }} onto the current branch?`))) {
          return;
        }
        await runCommit(gt`Could not cherry-pick`, { kind: "cherryPick", sha });
        return;
      case "revert":
        if (!(await confirmGitAction(gt`Revert ${{ short }} with a new commit?`))) return;
        await runCommit(gt`Could not revert`, { kind: "revert", sha });
        return;
      default: {
        const question =
          action === "soft"
            ? gt`Move ${{ branch: target }} to ${{ short }}? The later commits' changes stay staged.`
            : action === "mixed"
              ? gt`Move ${{ branch: target }} to ${{ short }}? The later commits' changes stay as unstaged edits.`
              : gt`Reset ${{ branch: target }} to ${{ short }}? The later commits and every uncommitted change are lost.`;
        if (!(await confirmGitAction(question))) return;
        await runCommit(gt`Could not reset`, { kind: "reset", sha, mode: action });
      }
    }
  };
  const openCommitMenu = async (sha: string, event: ReactMouseEvent) => {
    setPicked(sha);
    const action = await showGitMenu<CommitAction>(event, [
      { id: "checkout", label: gt`Check out`, disabled: !writable },
      { id: "branch", label: gt`New branch here…`, disabled: !writable },
      { id: "cherryPick", label: gt`Cherry-pick`, disabled: !writable, separatorBefore: true },
      { id: "revert", label: gt`Revert`, disabled: !writable },
      {
        id: "reset",
        label: gt`Reset ${{ branch: branch ?? "HEAD" }} to here`,
        disabled: !writable,
        children: [
          { id: "soft", label: gt`Soft: keep changes staged` },
          { id: "mixed", label: gt`Mixed: keep changes unstaged` },
          { id: "hard", label: gt`Hard: discard all changes`, destructive: true },
        ],
      },
      { id: "copy", label: gt`Copy SHA`, separatorBefore: true },
    ]);
    if (action) await commitAction(action, sha);
  };
  const filterLabel = {
    all: gt`All`,
    branch: gt`This branch`,
    mine: gt`Mine`,
    agents: gt`Agents`,
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <main className="flex min-w-0 flex-1 flex-col lg:min-h-0">
          <div className="flex flex-wrap items-center gap-2.5 border-b border-mk-rule px-4 py-3">
            <label className="flex h-8 flex-[1_1_220px] items-center gap-2 rounded-mk-8 border border-mk-line-2 bg-mk-bg px-2.5">
              <SearchIcon aria-hidden className="size-[13px] text-mk-muted" />
              <input
                type="search"
                aria-label={gt`Search commits`}
                placeholder={gt`Search commits and files`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-mk-12 outline-none"
              />
            </label>
            <div className="flex gap-0.5 rounded-mk-9 bg-mk-chip p-0.75">
              {FILTERS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={cn(
                    "h-6.5 cursor-pointer rounded-mk-7 px-2.5 text-mk-12",
                    filter === value ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
                  )}
                >
                  {filterLabel[value]}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-auto lg:min-h-0 lg:flex-1">
            <div className="min-w-[520px]">
              {log.error ? <p className="p-4 text-mk-red">{log.error}</p> : null}
              {showWip && rows[0] ? (
                <button
                  type="button"
                  aria-pressed={wipSelected}
                  onClick={() => setPicked(WIP)}
                  className={cn(
                    "grid h-10 w-full cursor-pointer grid-cols-[56px_minmax(0,1fr)] items-center gap-2.5 border-b border-mk-row pr-4 pl-2 text-left",
                    wipSelected && "bg-mk-selected",
                  )}
                >
                  <Graph row={rows[0]} hollow />
                  <span className="font-semibold">
                    {gt`Uncommitted changes · ${{ count: changed }} files`}
                  </span>
                </button>
              ) : null}
              {commits.map((commit, index) => {
                const row = rows[index + (showWip ? 1 : 0)];
                const state = overall(checksBySha.get(commit.sha));
                return (
                  <button
                    key={commit.sha}
                    type="button"
                    aria-pressed={commit.sha === selectedSha}
                    onClick={() => setPicked(commit.sha)}
                    onContextMenu={(event) => void openCommitMenu(commit.sha, event)}
                    className={cn(
                      "grid h-10 w-full cursor-pointer grid-cols-[56px_minmax(0,1fr)_110px_14px_40px_60px] items-center gap-2.5 border-b border-mk-row pr-4 pl-2 text-left",
                      commit.sha === selectedSha && "bg-mk-selected",
                      !matches(commit) && "opacity-30",
                    )}
                  >
                    {row ? <Graph row={row} hollow={false} /> : <span />}
                    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                      {commit.refs.slice(0, 2).map((ref) => (
                        <span
                          key={ref}
                          className={cn(
                            "max-w-36 shrink-0 truncate rounded-mk-5 border px-1.5 py-px font-mk-mono text-mk-10h",
                            refTone(ref, branch),
                          )}
                        >
                          {ref.replace(/^tag: /, "")}
                        </span>
                      ))}
                      {commit.refs.length > 2 ? (
                        <span className="shrink-0 font-mk-mono text-mk-10h text-mk-muted">
                          +{commit.refs.length - 2}
                        </span>
                      ) : null}
                      <span className="min-w-12 flex-1 truncate">{commit.subject}</span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-mk-12 text-mk-muted">
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-4.5 shrink-0 items-center justify-center rounded-full text-mk-10 font-semibold text-mk-on-accent",
                          commit.agent ? "bg-mk-purple" : commit.mine ? "bg-mk-fg-2" : "bg-mk-grip",
                        )}
                      >
                        {commit.agent ? "✦" : commit.author.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="truncate">{commit.agent ?? commit.author}</span>
                    </span>
                    <span
                      role={state ? "img" : undefined}
                      aria-label={
                        state === "failure"
                          ? gt`Checks failed`
                          : state === "success"
                            ? gt`Checks passed`
                            : state
                              ? gt`Checks running`
                              : undefined
                      }
                      className={cn(
                        "size-2 justify-self-center rounded-full",
                        state && CHECK_DOT[state],
                      )}
                    />
                    <span className="text-right font-mk-mono text-mk-11 text-mk-muted">
                      {formatRelativeTimeLabel(commit.authoredAt).replace(/ ago$/, "")}
                    </span>
                    <span className="text-right font-mk-mono text-mk-11 text-mk-muted">
                      {commit.sha.slice(0, 7)}
                    </span>
                  </button>
                );
              })}
              {log.data?.hasMore && limit < 500 ? (
                <button
                  type="button"
                  onClick={() => setLimit(limit + PAGE)}
                  className="h-10 w-full cursor-pointer text-mk-12 text-mk-accent"
                >
                  {gt`Load more`}
                </button>
              ) : null}
            </div>
          </div>
        </main>

        {wipSelected ? (
          <GitWipPanel environmentId={environmentId} cwd={cwd} onChanged={bump} />
        ) : selectedSha ? (
          <CommitDetails
            key={selectedSha}
            environmentId={environmentId}
            cwd={cwd}
            sha={selectedSha}
            checks={checksBySha.get(selectedSha)}
            canWrite={writable}
            onCommitAction={commitAction}
            onMenu={openCommitMenu}
          />
        ) : null}
      </div>
      {branching ? (
        <TextDialog
          title={gt`New branch at ${{ short: branching.slice(0, 7) }}`}
          description={gt`Creates the branch and switches to it.`}
          label={gt`Branch name`}
          action={gt`Create branch`}
          required
          onClose={() => setBranching(null)}
          onSubmit={(name) =>
            void runCommit(gt`Could not create the branch`, {
              kind: "createBranch",
              name,
              sha: branching,
            })
          }
        />
      ) : null}
    </>
  );
}

function CommitDetails({
  environmentId,
  cwd,
  sha,
  checks,
  canWrite,
  onCommitAction,
  onMenu,
}: GitScreenProps & {
  readonly sha: string;
  readonly checks: ReadonlyArray<GitWorkspaceCheck> | undefined;
  readonly canWrite: boolean;
  readonly onCommitAction: (action: CommitAction, sha: string) => Promise<void>;
  readonly onMenu: (sha: string, event: ReactMouseEvent) => Promise<void>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [path, setPath] = useState<string | null>(null);
  const commit = useEnvironmentQuery(
    gitWorkspaceEnvironment.commit({
      environmentId,
      input: { cwd, sha, ...(path ? { path } : {}) },
    }),
  );
  const { threads, askInThread } = useGitContext(environmentId, cwd);
  const data = commit.data;
  const thread = data?.agent
    ? threads.find(
        (candidate) =>
          candidate.branch !== null &&
          !/^(main|master)$/.test(candidate.branch) &&
          data.branches.includes(candidate.branch),
      )
    : undefined;
  const failed = checks?.some((check) => check.state === "failure") ?? false;
  const short = sha.slice(0, 7);
  const secondaryButton =
    "h-7.5 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3 disabled:opacity-50";

  return (
    <aside
      aria-label={gt`Details`}
      className="flex w-[320px] shrink-0 flex-col gap-4 border-l border-mk-rule p-4.5 max-lg:w-full lg:overflow-y-auto"
    >
      {commit.error ? <p className="text-mk-red">{commit.error}</p> : null}
      {data ? (
        <>
          <div className="flex flex-col gap-1.5">
            <h2 className="text-mk-16 leading-snug font-semibold">{data.subject}</h2>
            <p className="leading-normal whitespace-pre-wrap text-mk-fg-3">
              {data.body || gt`No description.`}
            </p>
            <span className="font-mk-mono text-mk-11 text-mk-muted">
              {short} · {data.agent ?? data.author} · {formatRelativeTimeLabel(data.authoredAt)}
            </span>
          </div>
          {thread ? (
            <div className="flex flex-col gap-1.5 rounded-mk-10 border border-mk-purple/20 bg-mk-purple/6 p-3">
              <span className="font-medium">✦ {thread.title}</span>
              <span className="text-mk-12 text-mk-muted">{data.agent}</span>
              <button
                type="button"
                onClick={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(scopeThreadRef(environmentId, thread.id)),
                  })
                }
                className="h-6.5 cursor-pointer self-start rounded-mk-7 border border-mk-purple/20 px-2.5 text-mk-12 text-mk-purple"
              >
                {gt`Thread`}
              </button>
            </div>
          ) : null}
          {checks ? (
            <div className="flex flex-col gap-1.5">
              <h3 className={cn(SECTION_TITLE, "mb-0")}>{gt`Checks`}</h3>
              {checks.map((check) => (
                <div key={check.name} className="flex items-center gap-2">
                  <span className={cn("size-2 rounded-full", CHECK_DOT[check.state])} />
                  <span className="min-w-0 flex-1 truncate">{check.name}</span>
                  <span
                    className={cn(
                      "font-mk-mono text-mk-11",
                      check.state === "failure" ? "text-mk-red" : "text-mk-muted",
                    )}
                  >
                    {check.state === "failure"
                      ? gt`failed`
                      : check.seconds === null
                        ? gt`running`
                        : check.seconds < 60
                          ? `${check.seconds}s`
                          : `${Math.floor(check.seconds / 60)}m ${check.seconds % 60}s`}
                  </span>
                </div>
              ))}
              {failed && askInThread ? (
                <button
                  type="button"
                  onClick={() =>
                    askInThread(
                      `Checks failed on commit ${short} (${data.subject}): ${checks
                        .filter((check) => check.state === "failure")
                        .map((check) => check.name)
                        .join(", ")}. Find out why and fix them.`,
                    )
                  }
                  className="h-7 cursor-pointer self-start rounded-mk-7 bg-mk-red px-2.5 text-mk-12 font-semibold text-mk-on-accent"
                >
                  ✦ {gt`Fix checks`}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-col gap-0.5">
            <h3 className={SECTION_TITLE}>{gt`Files · ${{ count: data.files.length }}`}</h3>
            {data.files.slice(0, 100).map((file) => (
              <button
                key={file.path}
                type="button"
                onClick={() => setPath(file.path)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-mk-7 px-2 py-1.5 text-left",
                  file.path === data.path && "bg-mk-selected",
                )}
              >
                <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-12">{file.path}</span>
                <span className="font-mk-mono text-mk-11 text-mk-green">+{file.additions}</span>
                <span className="font-mk-mono text-mk-11 text-mk-red">−{file.deletions}</span>
              </button>
            ))}
          </div>
          {data.path ? (
            <div className="shrink-0 overflow-hidden rounded-mk-10 border border-mk-line">
              <div className="truncate border-b border-mk-line bg-mk-card px-3 py-2 font-mk-mono text-mk-11 text-mk-muted">
                {data.path}
              </div>
              <DiffText patch={data.patch} />
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={!canWrite}
              className={secondaryButton}
              onClick={() => void onCommitAction("checkout", sha)}
            >
              {gt`Checkout`}
            </button>
            <button
              type="button"
              disabled={!canWrite}
              className={secondaryButton}
              onClick={() => void onCommitAction("cherryPick", sha)}
            >
              {gt`Cherry-pick`}
            </button>
            <button
              type="button"
              disabled={!canWrite}
              className={secondaryButton}
              onClick={() => void onCommitAction("revert", sha)}
            >
              {gt`Revert`}
            </button>
            <button
              type="button"
              disabled={!canWrite}
              aria-label={gt`More commit actions`}
              className={secondaryButton}
              onClick={(event) => void onMenu(sha, event)}
            >
              ⋯
            </button>
            {askInThread ? (
              <button
                type="button"
                onClick={() =>
                  askInThread(`Explain what commit ${short} (${data.subject}) changes and why.`)
                }
                className="h-7.5 cursor-pointer rounded-mk-8 bg-mk-accent/14 px-3 text-mk-accent-fg"
              >
                ✦ {gt`Explain`}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </aside>
  );
}
