import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthSourceControlWriteScope,
  type GitWorkspaceCheck,
  type GitWorkspaceActionInput,
  type GitWorkspaceCommitSummary,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BookIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { useDeferredValue, useEffect, useEffectEvent, useState } from "react";

import { cn, randomUUID } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useGitStackedAction, useVcsPullAction } from "../../state/sourceControlActions";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { GitWipPanel } from "./GitWipPanel";
import { layoutCommitGraph, type GraphRow } from "./commitGraph";
import { DiffText } from "./DiffText";
import { confirmGitAction, reportGitResult } from "./gitActions";
import { GitHeader, type GitScreenProps } from "./GitHeader";
import { useGitContext } from "./useGitContext";

const PAGE = 100;
const WIP = "wip";
const LANE_STROKE = ["stroke-mk-accent", "stroke-mk-blue", "stroke-mk-purple"];
const LANE_FILL = ["fill-mk-accent", "fill-mk-blue", "fill-mk-purple"];
const TOOL = "h-7.5 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3 disabled:opacity-50";
const SECTION_TITLE = "mb-1 text-mk-11 font-medium tracking-mk text-mk-muted uppercase";
const FILTERS = ["all", "branch", "mine", "agents"] as const;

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
  const status = useEnvironmentQuery(vcsEnvironment.status({ environmentId, input }));
  // The pull request behind "Open PR" may have been opened after this was last read.
  const refreshStatus = useEffectEvent(() => status.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refetches the pull request each time the screen opens
  useEffect(() => refreshStatus(), []);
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
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const pull = useVcsPullAction({ environmentId, cwd });
  const push = useGitStackedAction({ environmentId, cwd });
  const [busy, setBusy] = useState(false);
  const { threads } = useGitContext(environmentId, cwd);
  const threadsOnBranch = (name: string) => threads.find((thread) => thread.branch === name);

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

  const refresh = () => {
    overview.refresh();
    log.refresh();
  };
  const act = async (title: string, work: () => Promise<Parameters<typeof reportGitResult>[0]>) => {
    setBusy(true);
    reportGitResult(await work(), title);
    setBusy(false);
    refresh();
  };
  const filterLabel = {
    all: gt`All`,
    branch: gt`This branch`,
    mine: gt`Mine`,
    agents: gt`Agents`,
  };
  const pr = status.data?.pr;

  return (
    <>
      <GitHeader
        environmentId={environmentId}
        cwd={cwd}
        tab="history"
        repository={overview.data?.repository ?? ""}
      >
        <BookIcon aria-hidden className="order-first size-4 text-mk-muted" />
        <Menu>
          <MenuTrigger
            disabled={!canWrite || busy}
            render={
              <button
                type="button"
                className="flex h-7.5 cursor-pointer items-center gap-1.5 rounded-mk-8 border border-mk-line-2 bg-mk-card px-2.5"
              />
            }
          >
            <span className="size-2 rounded-full bg-mk-accent" />
            <span className="font-mk-mono text-mk-12">{branch ?? gt`detached`}</span>
            <ChevronDownIcon className="size-3" />
          </MenuTrigger>
          <MenuPopup align="start">
            {overview.data?.branches.map((entry) => (
              <MenuItem
                key={entry.name}
                disabled={entry.current}
                onClick={() =>
                  void act(gt`Could not switch branch`, () =>
                    switchRef({ environmentId, input: { cwd, refName: entry.name } }),
                  )
                }
              >
                <MenuItemLabel>{entry.name}</MenuItemLabel>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <span className="font-mk-mono text-mk-12 text-mk-muted">
          ↑{overview.data?.ahead ?? 0} ↓{overview.data?.behind ?? 0}
          {overview.data?.fetchedAt
            ? ` · ${gt`fetched ${{ time: formatRelativeTimeLabel(overview.data.fetchedAt) }}`}`
            : ""}
        </span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!canWrite || busy}
            className={TOOL}
            onClick={() =>
              void act(gt`Could not fetch`, () =>
                runAction({ environmentId, input: { cwd, action: { kind: "fetch" } } }),
              )
            }
          >
            {gt`Fetch`}
          </button>
          <button
            type="button"
            disabled={!canWrite || busy || !overview.data?.behind}
            className={TOOL}
            onClick={() => void act(gt`Could not pull`, () => pull.run())}
          >
            {gt`Pull ${{ count: overview.data?.behind ?? 0 }}`}
          </button>
          <button
            type="button"
            disabled={!canWrite || busy || !overview.data?.ahead}
            className="h-7.5 cursor-pointer rounded-mk-8 bg-mk-fg px-3 font-semibold text-mk-bg disabled:opacity-50"
            onClick={async () => {
              if (!(await confirmGitAction(gt`Push ${{ branch: branch ?? "HEAD" }}?`))) return;
              void act(gt`Could not push`, () =>
                push.run({ actionId: randomUUID(), action: "push" }),
              );
            }}
          >
            {gt`Push ${{ count: overview.data?.ahead ?? 0 }}`}
          </button>
          {pr ? (
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="flex h-7.5 items-center rounded-mk-8 bg-mk-accent px-3 font-semibold text-mk-on-accent"
            >
              {gt`Open PR #${{ number: String(pr.number) }}`}
            </a>
          ) : null}
        </div>
      </GitHeader>

      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <nav
          aria-label={gt`Repository`}
          className="flex w-[220px] shrink-0 flex-col gap-4.5 border-r border-mk-rule p-4 max-lg:w-full lg:overflow-y-auto"
        >
          <div className="flex flex-col gap-1">
            <h2 className={SECTION_TITLE}>{gt`Branches`}</h2>
            {overview.data?.branches.slice(0, 8).map((entry) => {
              const owner = threadsOnBranch(entry.name);
              return (
                <div
                  key={entry.name}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-mk-8 px-2 py-1.75",
                    entry.current && "bg-mk-selected",
                  )}
                >
                  <div className="flex items-center gap-1.75">
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        entry.current ? "bg-mk-accent" : owner ? "bg-mk-purple" : "bg-mk-muted",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-12">
                      {entry.name}
                    </span>
                    <span className="font-mk-mono text-mk-11 text-mk-muted">
                      {[entry.ahead && `↑${entry.ahead}`, entry.behind && `↓${entry.behind}`]
                        .filter(Boolean)
                        .join(" ")}
                    </span>
                  </div>
                  <span className="truncate pl-3.75 text-mk-11 text-mk-muted">
                    {owner ? owner.title : `${entry.author} · ${entry.subject}`}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="flex flex-col gap-1">
            <h2 className={SECTION_TITLE}>{gt`Agent worktrees`}</h2>
            {overview.data?.worktrees.map((worktree) => (
              <div key={worktree.path} className="flex flex-col gap-0.5 px-2 py-1.5">
                <span className="truncate font-mk-mono text-mk-12">
                  {worktree.path.split(/[\\/]/).slice(-2).join("/")}
                </span>
                <span className="truncate text-mk-11 text-mk-muted">{worktree.branch}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            <h2 className={cn(SECTION_TITLE, "mb-0")}>{gt`Stashes · Tags`}</h2>
            {overview.data?.stashes.map((stash) => (
              <span key={stash.at} className="truncate text-mk-fg-3">
                {stash.subject} · {formatRelativeTimeLabel(stash.at)}
              </span>
            ))}
            <span className="font-mk-mono text-mk-12 text-mk-fg-3">
              {overview.data?.tags.join(" · ")}
            </span>
          </div>
        </nav>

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
            <div className="min-w-[640px]">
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
                    className={cn(
                      "grid h-10 w-full cursor-pointer grid-cols-[56px_minmax(0,1fr)_190px_18px_44px_64px] items-center gap-2.5 border-b border-mk-row pr-4 pl-2 text-left",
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
          <GitWipPanel environmentId={environmentId} cwd={cwd} onChanged={refresh} />
        ) : selectedSha ? (
          <CommitDetails
            key={selectedSha}
            environmentId={environmentId}
            cwd={cwd}
            sha={selectedSha}
            checks={checksBySha.get(selectedSha)}
            canWrite={canWrite && !busy}
            onAction={act}
            runAction={runAction}
          />
        ) : null}
      </div>
    </>
  );
}

function CommitDetails({
  environmentId,
  cwd,
  sha,
  checks,
  canWrite,
  onAction,
  runAction,
}: GitScreenProps & {
  readonly sha: string;
  readonly checks: ReadonlyArray<GitWorkspaceCheck> | undefined;
  readonly canWrite: boolean;
  readonly onAction: (
    title: string,
    work: () => Promise<Parameters<typeof reportGitResult>[0]>,
  ) => Promise<void>;
  readonly runAction: (value: {
    environmentId: GitScreenProps["environmentId"];
    input: GitWorkspaceActionInput;
  }) => Promise<Parameters<typeof reportGitResult>[0]>;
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
  const mutate = async (
    kind: "checkout" | "cherryPick" | "revert",
    question: string,
    title: string,
  ) => {
    if (!(await confirmGitAction(question))) return;
    await onAction(title, () =>
      runAction({ environmentId, input: { cwd, action: { kind, sha } } }),
    );
  };
  const short = sha.slice(0, 7);
  const secondaryButton =
    "h-7.5 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3 disabled:opacity-50";

  return (
    <aside
      aria-label={gt`Details`}
      className="flex w-[380px] shrink-0 flex-col gap-4 border-l border-mk-rule p-4.5 max-lg:w-full lg:overflow-y-auto"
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
              onClick={() =>
                void mutate(
                  "checkout",
                  gt`Check out ${{ short }}? HEAD will be detached.`,
                  gt`Could not check out`,
                )
              }
            >
              {gt`Checkout`}
            </button>
            <button
              type="button"
              disabled={!canWrite}
              className={secondaryButton}
              onClick={() =>
                void mutate(
                  "cherryPick",
                  gt`Cherry-pick ${{ short }} onto the current branch?`,
                  gt`Could not cherry-pick`,
                )
              }
            >
              {gt`Cherry-pick`}
            </button>
            <button
              type="button"
              disabled={!canWrite}
              className={secondaryButton}
              onClick={() =>
                void mutate(
                  "revert",
                  gt`Revert ${{ short }} with a new commit?`,
                  gt`Could not revert`,
                )
              }
            >
              {gt`Revert`}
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
