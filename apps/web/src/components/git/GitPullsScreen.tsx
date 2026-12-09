import type {
  EnvironmentId,
  PullRequestDetail,
  PullRequestListEntry,
  PullRequestMergeMethod,
  PullRequestRef,
  PullRequestReviewDecision,
  PullRequestReviewThread,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { pullRequestEnvironment, usePullRequestList } from "../../state/pullRequests";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import {
  type PendingReviewComment,
  pullRequestReviewKey,
  usePendingReviewComments,
  usePullRequestReviewStore,
} from "../pullRequest/pullRequestReviewStore";
import { toastManager } from "../ui/toast";
import { useReviewGuideWriter } from "../pullRequest/guide/useReviewGuideWriter";
import { splitPatch } from "./diffHunks";
import { confirmGitAction, reportGitResult } from "./gitActions";
import { FileTree } from "./FileTree";
import { ReviewDiff } from "./ReviewDiff";
import { GitHeader, type GitScreenProps } from "./GitHeader";
import { useGitContext } from "./useGitContext";

const AGENT_LOGIN = /claude|codex|copilot|cursor|devin|anthropic|openai/i;
const SECTION_TITLE = "text-mk-11 font-medium tracking-wider text-mk-muted uppercase";
const ago = (date: string) => formatRelativeTimeLabel(date).replace(/ ago$/, "");

const CHECK_TONE = {
  success: "bg-mk-green",
  failure: "bg-mk-red",
  cancelled: "bg-mk-red",
  "action-required": "bg-mk-yellow",
  pending: "bg-mk-yellow",
  skipped: "bg-mk-grip",
  neutral: "bg-mk-grip",
} as const;

const failed = (check: PullRequestDetail["checks"][number]) =>
  check.status === "failure" || check.status === "cancelled";

type ListFilter = "open" | "mine" | "agents" | "review";
type Tab = "conversation" | "files" | "comments" | "checks" | "commits";

export function GitPullsScreen({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const { pr } = useSearch({ from: "/_chat/git" });
  const { project, threads } = useGitContext(environmentId, cwd);
  const overview = useEnvironmentQuery(
    gitWorkspaceEnvironment.overview({ environmentId, input: { cwd } }),
  );
  const list = usePullRequestList(
    project ? [{ environmentId, input: { state: "open", projectId: project.id, limit: 50 } }] : [],
  );
  // A list read before the pull request existed, or before GitHub was signed in, would otherwise
  // stay until its cache expires.
  const refreshList = useEffectEvent(() => list.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refetches the pull requests each time the screen opens
  useEffect(() => refreshList(), []);
  const [filter, setFilter] = useState<ListFilter>("open");
  const entries = list.data?.entries ?? [];
  const selected =
    entries.find((entry) => entry.number === pr) ??
    entries.find((entry) => entry.headBranch === overview.data?.branch) ??
    entries[0];
  const agentBranches = new Set(
    threads.flatMap((thread) => (thread.branch ? [thread.branch] : [])),
  );
  const matches = (entry: PullRequestListEntry) =>
    filter === "open" ||
    (filter === "mine" && entry.author?.login === list.data?.viewers[entry.host]) ||
    (filter === "agents" &&
      (AGENT_LOGIN.test(entry.author?.login ?? "") || agentBranches.has(entry.headBranch))) ||
    (filter === "review" && entry.viewerReviewRequested);
  const filterLabel = {
    open: gt`Open`,
    mine: gt`Mine`,
    agents: gt`By agents`,
    review: gt`Needs my review`,
  };

  return (
    <>
      <GitHeader
        environmentId={environmentId}
        cwd={cwd}
        tab="pulls"
        repository={overview.data?.repository ?? ""}
      />
      <div className="flex min-h-0 flex-1 flex-wrap overflow-y-auto">
        <nav
          aria-label={gt`Pull requests`}
          className="flex min-w-0 grow basis-70 flex-col gap-2 border-r border-mk-rule p-3.5"
        >
          <div className="flex flex-wrap gap-1">
            {(["open", "mine", "agents", "review"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={cn(
                  "h-6.5 cursor-pointer rounded-full border px-2.5 text-mk-12",
                  filter === value
                    ? "border-mk-off bg-mk-raised text-mk-fg"
                    : "border-mk-line text-mk-muted",
                )}
              >
                {filterLabel[value]}
              </button>
            ))}
          </div>
          {list.error ? <p className="text-mk-red">{list.error.message}</p> : null}
          {list.data?.errors.map((error) => (
            <p key={error.projectId} className="text-mk-red">
              {error.message}
            </p>
          ))}
          {entries.length === 0 ? (
            <p className="text-mk-muted">
              {!project
                ? gt`Add this folder as a project to see its pull requests.`
                : list.isPending
                  ? gt`Loading pull requests`
                  : gt`No open pull requests.`}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => list.refresh()}
            className="h-6.5 cursor-pointer self-start rounded-full border border-mk-line px-2.5 text-mk-12 text-mk-muted"
          >
            {gt`Refresh`}
          </button>
          {entries.map((entry) => (
            <button
              key={entry.number}
              type="button"
              onClick={() =>
                void navigate({
                  to: "/git",
                  search: { env: environmentId, cwd, tab: "pulls", pr: entry.number },
                  replace: true,
                })
              }
              className={cn(
                "flex cursor-pointer flex-col gap-1.25 rounded-mk-10 border p-2.5 text-left",
                entry.number === selected?.number
                  ? "border-mk-off bg-mk-selected"
                  : "border-mk-rule",
                !matches(entry) && "opacity-30",
              )}
            >
              <span className="flex gap-2">
                <span className="font-mk-mono text-mk-muted">#{entry.number}</span>
                <span className="min-w-0 flex-1 font-medium">{entry.title}</span>
              </span>
              <span className="flex flex-wrap gap-1.5 text-mk-11">
                <StatusPill entry={entry} />
                {entry.checksState ? (
                  <span
                    className={
                      entry.checksState === "passing"
                        ? "text-mk-green"
                        : entry.checksState === "failing"
                          ? "text-mk-red"
                          : "text-mk-yellow"
                    }
                  >
                    {entry.checksState === "passing"
                      ? gt`All checks pass`
                      : entry.checksState === "failing"
                        ? gt`Checks failing`
                        : gt`Checks running`}
                  </span>
                ) : null}
                <span className="text-mk-muted">{entry.author?.login}</span>
              </span>
            </button>
          ))}
        </nav>
        {selected ? (
          <PullReview
            key={selected.number}
            environmentId={environmentId}
            cwd={cwd}
            reviewDecision={selected.reviewDecision ?? null}
            reference={{
              projectId: selected.projectId,
              host: selected.host,
              repository: selected.repository,
              number: selected.number,
            }}
          />
        ) : null}
      </div>
    </>
  );
}

function StatusPill({ entry }: { readonly entry: PullRequestListEntry }) {
  const gt = useGT();
  const [label, tone] = entry.isDraft
    ? [gt`Draft`, "bg-mk-muted/14 text-mk-fg-2"]
    : entry.reviewDecision === "changes-requested"
      ? [gt`Changes requested`, "bg-mk-red/12 text-mk-red"]
      : entry.viewerReviewRequested || entry.reviewDecision === "review-required"
        ? [gt`Review requested`, "bg-mk-yellow/12 text-mk-yellow"]
        : [gt`Ready`, "bg-mk-green/12 text-mk-green"];
  return <span className={cn("rounded-full px-1.75 py-px", tone)}>{label}</span>;
}

function PullReview({
  environmentId,
  cwd,
  reference,
  reviewDecision,
}: GitScreenProps & {
  readonly reference: PullRequestRef;
  readonly reviewDecision: PullRequestReviewDecision | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { threads, askInThread } = useGitContext(environmentId, cwd);
  const target = { environmentId, input: reference };
  const detail = useEnvironmentQuery(pullRequestEnvironment.detail(target));
  const activity = useEnvironmentQuery(pullRequestEnvironment.activity(target));
  const linked = useEnvironmentQuery(pullRequestEnvironment.linkedThreads(target));
  const canAct = useAtomValue(pullRequestEnvironment.runAction.permissionAtom(environmentId));
  const runAction = useAtomCommand(pullRequestEnvironment.runAction, { reportFailure: false });
  const postComment = useAtomCommand(pullRequestEnvironment.comment, { reportFailure: false });
  const canComment = useAtomValue(pullRequestEnvironment.comment.permissionAtom(environmentId));
  const [tab, setTab] = useState<Tab>("conversation");
  const [picked, setPicked] = useState<string | null>(null);
  const pending = usePendingReviewComments(reference);
  const removeDraft = usePullRequestReviewStore((store) => store.removeComment);
  const [busy, setBusy] = useState(false);
  const data = detail.data;

  if (!data) {
    return (
      <main className="min-w-0 grow-999 basis-150 p-5">
        <p className={detail.error ? "text-mk-red" : "text-mk-muted"}>
          {detail.error ?? gt`Loading pull request`}
        </p>
      </main>
    );
  }

  const checks = data.checks.filter((check) => !check.placeholder);
  const failing = checks.filter(failed);
  const passed = checks.filter(
    (check) =>
      check.status === "success" || check.status === "skipped" || check.status === "neutral",
  ).length;
  const commits = activity.data?.commits ?? [];
  const authors = [
    ...new Set(commits.flatMap((commit) => commit.authors?.map((author) => author.login) ?? [])),
  ];
  const agents = authors.filter((login) => AGENT_LOGIN.test(login));
  const comments = activity.data?.comments ?? [];
  const verdict = (login: string) =>
    comments.findLast(
      (comment) =>
        comment.author?.login === login &&
        (comment.reviewState === "APPROVED" || comment.reviewState === "CHANGES_REQUESTED"),
    )?.reviewState;
  const preview = checks.find(
    (check) => /preview|deploy/i.test(check.name) && check.status === "success",
  );
  const closes = [...data.body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #(\d+)/gi)];

  const act = async (title: string, input: Parameters<typeof runAction>[0]["input"]) => {
    setBusy(true);
    reportGitResult(await runAction({ environmentId, input }), title);
    setBusy(false);
    detail.refresh();
  };

  const method: PullRequestMergeMethod | undefined = (["squash", "merge", "rebase"] as const).find(
    (candidate) => data.mergeCapabilities[candidate],
  );
  const blockers = [
    ...(failing.length > 0 ? [gt`${failing.length} checks`] : []),
    ...(data.mergeability === "conflicting" ? [gt`conflicts`] : []),
    ...(reviewDecision === "review-required" ? [gt`approval`] : []),
    ...(reviewDecision === "changes-requested" ? [gt`changes requested`] : []),
  ];
  const mergeLabel = {
    squash: gt`Squash and merge`,
    merge: gt`Merge`,
    rebase: gt`Rebase and merge`,
    "fast-forward": gt`Fast-forward`,
  };
  const readiness: ReadonlyArray<{
    id: string;
    tone: "good" | "warn" | "bad";
    label: string;
    action?: { label: string; run: () => void };
  }> = [
    {
      id: "checks",
      tone: failing.length > 0 ? "bad" : passed < checks.length ? "warn" : "good",
      label: gt`Checks ${passed}/${checks.length}`,
      action: { label: gt`View`, run: () => setTab("checks") },
    },
    {
      id: "review",
      tone:
        reviewDecision === "changes-requested"
          ? "bad"
          : reviewDecision === "review-required"
            ? "warn"
            : "good",
      label:
        reviewDecision === "changes-requested"
          ? gt`Changes requested`
          : reviewDecision === "review-required"
            ? gt`Approval required`
            : reviewDecision === "approved"
              ? gt`Approved`
              : gt`No approval required`,
    },
    {
      id: "conflicts",
      tone:
        data.mergeability === "conflicting"
          ? "bad"
          : data.mergeability === "unknown"
            ? "warn"
            : "good",
      label:
        data.mergeability === "conflicting"
          ? gt`Conflicts with ${data.baseBranch}`
          : data.mergeability === "unknown"
            ? gt`Checking for conflicts`
            : gt`No conflicts`,
    },
    ...(data.behindBy
      ? [
          {
            id: "behind",
            tone: "warn" as const,
            label: gt`${data.behindBy} behind ${data.baseBranch}`,
            ...(canAct && !busy
              ? {
                  action: {
                    label: gt`Update`,
                    run: () =>
                      void act(gt`Could not update the branch`, {
                        ...reference,
                        action: "update-branch",
                      }),
                  },
                }
              : {}),
          },
        ]
      : []),
  ];

  const merge = async () => {
    if (!method) return;
    const question = gt`Merge #${{ number: String(data.number) }} into ${data.baseBranch}?`;
    if (!(await confirmGitAction(question))) return;
    await act(gt`Could not merge`, {
      ...reference,
      action: "merge",
      mergeMethod: method,
      ...(data.headSha ? { expectedHeadSha: data.headSha } : {}),
    });
  };

  const tabs: ReadonlyArray<{ id: Tab; label: string; count: ReactNode; bad?: boolean }> = [
    { id: "conversation", label: gt`Conversation`, count: null },
    { id: "files", label: gt`Files`, count: data.changedFiles },
    {
      id: "comments",
      label: gt`Comments`,
      count: pending.length + (activity.data?.reviewThreads.length ?? 0),
    },
    {
      id: "checks",
      label: gt`Checks`,
      count: failing.length > 0 ? gt`${failing.length} failing` : checks.length,
      bad: failing.length > 0,
    },
    { id: "commits", label: gt`Commits`, count: commits.length },
  ];

  return (
    <>
      <main className="flex min-w-0 grow-999 basis-150 flex-col">
        <div className="flex flex-col gap-2.5 px-5.5 pt-4.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-mk-20 font-semibold">
              {data.title}{" "}
              <a
                href={data.url}
                target="_blank"
                rel="noreferrer"
                className="font-mk-mono font-normal text-mk-muted"
              >
                #{data.number}
              </a>
            </h2>
            <span className="rounded-full bg-mk-muted/14 px-2.25 py-0.5 text-mk-12 text-mk-fg-2">
              {data.state === "merged"
                ? gt`Merged`
                : data.state === "closed"
                  ? gt`Closed`
                  : data.isDraft
                    ? gt`Draft`
                    : gt`Open`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-mk-12 text-mk-muted">
            <span className="rounded-mk-5 border border-mk-accent px-1.75 py-0.5 font-mk-mono text-mk-accent">
              {data.headBranch}
            </span>
            <span>{gt`into`}</span>
            <span className="rounded-mk-5 border border-mk-blue px-1.75 py-0.5 font-mk-mono text-mk-blue">
              {data.baseBranch}
            </span>
            <span>
              ·{" "}
              {gt`${commits.length} commits by ${authors.length - agents.length} people and ${agents.length} agents`}{" "}
              · +{data.additions} −{data.deletions}
            </span>
          </div>
          <div role="tablist" className="mt-1.5 flex gap-1 overflow-x-auto border-b border-mk-rule">
            {tabs.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                onClick={() => setTab(entry.id)}
                className={cn(
                  "h-9 cursor-pointer border-b-2 px-3 text-mk-13 font-medium whitespace-nowrap",
                  tab === entry.id
                    ? "border-mk-accent text-mk-fg"
                    : "border-transparent text-mk-muted",
                )}
              >
                {entry.label}{" "}
                <span className={entry.bad ? "text-mk-red" : "text-mk-muted"}>{entry.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3.5 px-5.5 pt-4.5 pb-7">
          {tab === "conversation" ? (
            <>
              <section className="flex flex-col gap-2.5 rounded-mk-12 border border-mk-line bg-mk-panel p-4">
                <h3 className="text-mk-14 font-semibold">{gt`Merge readiness`}</h3>
                {readiness.map((row) => (
                  <div key={row.id} className="flex min-h-7 items-center gap-2.5">
                    <span
                      className={cn(
                        "flex size-4.5 shrink-0 items-center justify-center rounded-full text-mk-11 font-bold text-mk-on-accent",
                        row.tone === "good"
                          ? "bg-mk-green"
                          : row.tone === "warn"
                            ? "bg-mk-yellow"
                            : "bg-mk-red",
                      )}
                    >
                      {row.tone === "good" ? "✓" : row.tone === "warn" ? "!" : "✕"}
                    </span>
                    <span className="flex-1">{row.label}</span>
                    {row.action ? (
                      <button
                        type="button"
                        onClick={row.action.run}
                        className="h-6.5 cursor-pointer rounded-mk-7 border border-mk-line-2 px-2.5 text-mk-12"
                      >
                        {row.action.label}
                      </button>
                    ) : null}
                  </div>
                ))}
                {data.state === "open" ? (
                  <div className="flex flex-wrap gap-2 border-t border-mk-rule pt-1.5">
                    {data.isDraft ? (
                      <button
                        type="button"
                        disabled={!canAct || busy}
                        onClick={() =>
                          void act(gt`Could not mark it ready`, { ...reference, action: "ready" })
                        }
                        className="h-9 cursor-pointer rounded-mk-9 bg-mk-fg px-4 font-semibold text-mk-bg disabled:opacity-50"
                      >
                        {gt`Ready for review`}
                      </button>
                    ) : method ? (
                      <button
                        type="button"
                        disabled={!canAct || busy || data.mergeability === "conflicting"}
                        onClick={() => void merge()}
                        className="h-9 cursor-pointer rounded-mk-9 bg-mk-green px-4 font-semibold text-mk-on-accent disabled:cursor-default disabled:bg-mk-raised disabled:text-mk-muted"
                      >
                        {mergeLabel[method]}
                      </button>
                    ) : null}
                    {blockers.length > 0 ? (
                      <span className="self-center rounded-full bg-mk-red/12 px-2.25 py-0.75 text-mk-11 text-mk-red">
                        {gt`Blocked`} · {blockers.join(" · ")}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <Summary
                environmentId={environmentId}
                reference={reference}
                title={data.title}
                onFixChecks={
                  askInThread && failing.length > 0
                    ? () =>
                        askInThread(
                          `Fix the failing checks on pull request ${data.url}: ${failing.map((check) => check.name).join(", ")}.`,
                        )
                    : null
                }
                onAddressComments={
                  askInThread && comments.length > 0
                    ? () =>
                        askInThread(`Address the open review comments on pull request ${data.url}.`)
                    : null
                }
              />

              <section className="flex flex-col gap-2.5">
                {activity.error ? <p className="text-mk-red">{activity.error}</p> : null}
                {comments
                  .filter((comment) => comment.body.trim() !== "" || comment.reviewState)
                  .map((comment) => {
                    const login = comment.author?.login ?? gt`unknown`;
                    const agent = AGENT_LOGIN.test(login);
                    return (
                      <div key={comment.id} className="flex gap-2.5">
                        <span
                          className={cn(
                            "flex size-6.5 shrink-0 items-center justify-center rounded-full text-mk-11 font-semibold text-mk-on-accent uppercase",
                            agent ? "bg-mk-purple" : "bg-mk-fg-2",
                          )}
                        >
                          {agent ? "✦" : login.slice(0, 1)}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-mk-10 border border-mk-line px-3 py-2.5">
                          <span className="text-mk-12 text-mk-muted">
                            <span className="font-medium text-mk-fg">{login}</span>{" "}
                            {comment.reviewState === "APPROVED"
                              ? gt`approved`
                              : comment.reviewState === "CHANGES_REQUESTED"
                                ? gt`requested changes`
                                : comment.reviewState
                                  ? gt`reviewed`
                                  : gt`commented`}{" "}
                            · {ago(comment.createdAt)}
                          </span>
                          <span className="line-clamp-6 leading-normal whitespace-pre-wrap text-mk-fg-2">
                            {comment.body.replace(/<!--[\s\S]*?-->/g, "").trim()}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </section>
              <CommentBox
                onPost={
                  canComment
                    ? async (body) => {
                        const posted = reportGitResult(
                          await postComment({ environmentId, input: { ...reference, body } }),
                          gt`Could not post the comment`,
                        );
                        if (posted) activity.refresh();
                        return posted;
                      }
                    : null
                }
              />
            </>
          ) : null}

          {tab === "files" ? (
            <Files
              environmentId={environmentId}
              cwd={cwd}
              reference={reference}
              detail={data}
              reviewThreads={activity.data?.reviewThreads ?? []}
              onAsk={askInThread}
              picked={picked}
              onPick={setPicked}
            />
          ) : null}

          {tab === "comments" ? (
            <CommentsTab
              threads={activity.data?.reviewThreads ?? []}
              pending={pending}
              onRemove={(id) => removeDraft(pullRequestReviewKey(reference), id)}
              onOpen={(path) => {
                setPicked(path);
                setTab("files");
              }}
            />
          ) : null}

          {tab === "checks" ? (
            <>
              <div className="overflow-hidden rounded-mk-12 border border-mk-line">
                {checks.length === 0 ? (
                  <p className="px-3.5 py-2.5 text-mk-muted">{gt`No checks.`}</p>
                ) : null}
                {checks.map((check) => (
                  <a
                    key={`${check.name}:${check.url}`}
                    href={check.url ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2.5 border-b border-mk-row px-3.5 py-2.5 text-mk-fg"
                  >
                    <span className={cn("size-2 rounded-full", CHECK_TONE[check.status])} />
                    <span className="flex-1">{check.name}</span>
                    <span
                      className={cn(
                        "font-mk-mono text-mk-11",
                        failed(check) ? "text-mk-red" : "text-mk-muted",
                      )}
                    >
                      {check.description || check.status}
                    </span>
                  </a>
                ))}
              </div>
              {failing.map((check) => (
                <FailedCheck
                  key={`${check.name}:${check.url}`}
                  environmentId={environmentId}
                  cwd={cwd}
                  check={check}
                  onFix={
                    askInThread
                      ? () =>
                          askInThread(
                            `The check "${check.name}" fails on pull request ${data.url}${check.url ? ` (${check.url})` : ""}. Find out why and fix it.`,
                          )
                      : null
                  }
                />
              ))}
            </>
          ) : null}

          {tab === "commits" ? (
            <div className="overflow-hidden rounded-mk-12 border border-mk-line">
              {commits.map((commit) => {
                const login = commit.authors?.[0]?.login ?? "";
                const agent = commit.authors?.find((author) => AGENT_LOGIN.test(author.login));
                return (
                  <div
                    key={commit.oid}
                    className="flex items-center gap-2.5 border-b border-mk-row px-3.5 py-2.5"
                  >
                    <span
                      className={cn(
                        "flex size-4.5 items-center justify-center rounded-full text-mk-10 font-semibold text-mk-on-accent uppercase",
                        agent ? "bg-mk-purple" : "bg-mk-fg-2",
                      )}
                    >
                      {agent ? "✦" : login.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">{commit.messageHeadline}</span>
                    <span className="text-mk-12 text-mk-muted">{agent?.login ?? login}</span>
                    <span className="font-mk-mono text-mk-11 text-mk-muted">
                      {commit.oid.slice(0, 7)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </main>

      <aside
        aria-label={gt`Pull request details`}
        className="flex min-w-0 grow basis-65 flex-col gap-5 border-l border-mk-rule p-4.5"
      >
        <div className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>{gt`Reviewers`}</h3>
          {data.reviewers.length === 0 ? <p className="text-mk-muted">{gt`None`}</p> : null}
          {data.reviewers.map((reviewer) => {
            const state = verdict(reviewer.login);
            const [label, dot, text] =
              state === "APPROVED"
                ? [gt`Approved`, "bg-mk-green", "text-mk-green"]
                : state === "CHANGES_REQUESTED"
                  ? [gt`Changes`, "bg-mk-red", "text-mk-red"]
                  : [gt`Pending`, "bg-mk-yellow", "text-mk-yellow"];
            return (
              <div key={reviewer.login} className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", dot)} />
                <span className="flex-1 truncate">{reviewer.login}</span>
                <span className={cn("text-mk-12", text)}>{label}</span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>{gt`Agent threads in this PR`}</h3>
          {linked.data?.threads.length === 0 ? <p className="text-mk-muted">{gt`None`}</p> : null}
          {linked.data?.threads.map((thread) => (
            <button
              key={thread.id}
              type="button"
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: thread.id },
                })
              }
              className="flex cursor-pointer flex-col gap-0.5 rounded-mk-8 bg-mk-card p-2 text-left"
            >
              <span className="text-mk-fg">{thread.title}</span>
              <span className="text-mk-11 text-mk-muted">
                {threads.find((shell) => shell.id === thread.id)?.modelSelection.model}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>{gt`Preview and links`}</h3>
          {preview ? (
            <a
              href={preview.url ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="text-mk-fg-3"
            >
              <span className="text-mk-green">●</span> {gt`Preview ready`}
            </a>
          ) : null}
          {closes.map((match) => (
            <span key={match[1]} className="text-mk-fg-3">
              {gt`Closes #${{ number: match[1] ?? "" }}`}
            </span>
          ))}
          <div className="flex flex-wrap gap-1.5">
            {data.labels.map((label) => (
              <span key={label.name} className="rounded-full bg-mk-chip-2 px-2 py-0.5 text-mk-11">
                {label.name}
              </span>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}

function Summary({
  environmentId,
  reference,
  title,
  onFixChecks,
  onAddressComments,
}: {
  readonly environmentId: GitScreenProps["environmentId"];
  readonly reference: PullRequestRef;
  readonly title: string;
  readonly onFixChecks: (() => void) | null;
  readonly onAddressComments: (() => void) | null;
}) {
  const gt = useGT();
  const guide = useReviewGuideWriter({ environmentId, reference, title });
  const stops = guide.data?.guide?.stops ?? [];
  const flagged = stops.filter((stop) => stop.attention !== null);
  const risky = flagged.some((stop) => stop.attention?.kind === "risk");

  return (
    <section className="flex flex-col gap-2.5 rounded-mk-12 border border-mk-accent-line bg-mk-accent/5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-mk-14 font-semibold text-mk-accent-fg">✦ {gt`Summary`}</h3>
        {flagged.length > 0 ? (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-mk-11",
              risky ? "bg-mk-orange/14 text-mk-orange" : "bg-mk-yellow/10 text-mk-yellow",
            )}
          >
            {gt`${flagged.length} to look at`}
          </span>
        ) : null}
      </div>
      {stops.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {stops.map((stop) => (
            <span
              key={stop.title}
              className={cn(
                "rounded-mk-8 px-2.5 py-1 text-mk-12",
                stop.attention ? "bg-mk-yellow/10 text-mk-yellow" : "bg-mk-chip text-mk-fg-2",
              )}
            >
              {stop.title}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {stops.length === 0 ? (
          <button
            type="button"
            disabled={!guide.canWrite || guide.running}
            onClick={() => void guide.write()}
            className="h-7.5 cursor-pointer rounded-mk-8 border border-mk-accent-line px-3 text-mk-accent-fg disabled:opacity-60"
          >
            ✦ {guide.running ? gt`Summarizing` : gt`Summarize`}
          </button>
        ) : null}
        {onFixChecks ? (
          <button
            type="button"
            onClick={onFixChecks}
            className="h-7.5 cursor-pointer rounded-mk-8 bg-mk-accent px-3 font-semibold text-mk-on-accent"
          >
            ✦ {gt`Fix checks`}
          </button>
        ) : null}
        {onAddressComments ? (
          <button
            type="button"
            onClick={onAddressComments}
            className="h-7.5 cursor-pointer rounded-mk-8 border border-mk-accent-line px-3 text-mk-accent-fg"
          >
            ✦ {gt`Address comments`}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Files({
  environmentId,
  cwd,
  reference,
  detail,
  reviewThreads,
  onAsk,
  picked,
  onPick: setPicked,
}: GitScreenProps & {
  readonly reference: PullRequestRef;
  readonly detail: PullRequestDetail;
  readonly reviewThreads: ReadonlyArray<PullRequestReviewThread>;
  readonly onAsk: ((prompt: string) => void) | null;
  readonly picked: string | null;
  readonly onPick: (path: string) => void;
}) {
  const gt = useGT();
  const target = { environmentId, input: reference };
  const diff = useEnvironmentQuery(pullRequestEnvironment.diff(target));
  const viewed = useEnvironmentQuery(pullRequestEnvironment.filesViewed(target));
  const agentFiles = useEnvironmentQuery(
    gitWorkspaceEnvironment.agentFiles({
      environmentId,
      input: { cwd, base: detail.baseBranch, head: detail.headBranch },
    }),
  );
  const canMark = useAtomValue(pullRequestEnvironment.setFilesViewed.permissionAtom(environmentId));
  const setViewed = useAtomCommand(pullRequestEnvironment.setFilesViewed, { reportFailure: false });
  const reply = useAtomCommand(pullRequestEnvironment.replyToThread, { reportFailure: false });
  const canReply = useAtomValue(pullRequestEnvironment.replyToThread.permissionAtom(environmentId));
  const canReview = useAtomValue(pullRequestEnvironment.submitReview.permissionAtom(environmentId));
  const drafts = usePendingReviewComments(reference);
  const addDraft = usePullRequestReviewStore((store) => store.addComment);
  const removeDraft = usePullRequestReviewStore((store) => store.removeComment);
  const reviewKey = pullRequestReviewKey(reference);
  // Presses shown before the host confirms them.
  const [pressed, setPressed] = useState<ReadonlyMap<string, boolean>>(new Map());

  const files = diff.data ? splitPatch(diff.data.patch) : [];
  const selected = files.find((file) => file.path === picked) ?? files[0];
  const isViewed = (path: string) =>
    pressed.get(path) ??
    viewed.data?.files.some((file) => file.path === path && file.state === "viewed") ??
    false;
  const agents = new Set(agentFiles.data?.paths);

  const toggle = async (path: string) => {
    const next = !isViewed(path);
    setPressed((current) => new Map(current).set(path, next));
    const result = await setViewed({
      environmentId,
      input: { ...reference, files: [{ path, viewed: next }] },
    });
    if (!reportGitResult(result, gt`Could not mark the file`)) {
      setPressed((current) => new Map(current).set(path, !next));
    }
  };

  if (!diff.data) {
    return (
      <p className={diff.error ? "text-mk-red" : "text-mk-muted"}>
        {diff.error ?? gt`Loading files`}
      </p>
    );
  }

  return (
    <div className="flex flex-wrap gap-3.5">
      <div className="flex min-w-0 grow basis-55 flex-col gap-0.5 xl:max-w-64">
        <FileTree
          files={files}
          selected={selected?.path}
          renderFile={(file, name) => (
            <>
              <input
                type="checkbox"
                checked={isViewed(file.path)}
                disabled={!canMark}
                onChange={() => void toggle(file.path)}
                aria-label={gt`Mark ${file.path} as viewed`}
                className="accent-mk-green"
              />
              <button
                type="button"
                onClick={() => setPicked(file.path)}
                className={cn(
                  "min-w-0 flex-1 cursor-pointer truncate text-left font-mk-mono text-mk-11h",
                  isViewed(file.path) ? "text-mk-muted" : "text-mk-fg",
                )}
              >
                {name}
              </button>
              {agents.has(file.path) ? (
                <span
                  role="img"
                  aria-label={gt`Changed by an agent`}
                  className="size-1.5 rounded-full bg-mk-purple"
                />
              ) : null}
            </>
          )}
        />
        <div className="flex gap-2 px-2 py-1.5 text-mk-11">
          <span className="font-mk-mono text-mk-muted">
            {gt`${files.filter((file) => isViewed(file.path)).length}/${files.length} viewed`}
          </span>
          {agents.size > 0 ? <span className="text-mk-purple">● {gt`agent`}</span> : null}
        </div>
        {diff.data.truncated || diff.data.nextCursor ? (
          <a
            href={`${detail.url}/files`}
            target="_blank"
            rel="noreferrer"
            className="px-2 text-mk-12"
          >
            {gt`More files on the host`}
          </a>
        ) : null}
      </div>
      {selected ? (
        <div className="min-w-0 grow-999 basis-105 overflow-hidden rounded-mk-10 border border-mk-line">
          <div className="truncate border-b border-mk-line bg-mk-card px-3 py-2 font-mk-mono text-mk-11 text-mk-muted">
            {selected.path}
          </div>
          <ReviewDiff
            path={selected.path}
            patch={selected.patch}
            drafts={drafts}
            onAdd={canReview ? (comment) => addDraft(reviewKey, comment) : null}
            onRemove={(id) => removeDraft(reviewKey, id)}
          />
          {reviewThreads
            .filter((thread) => thread.path === selected.path && !thread.isResolved)
            .map((thread) => (
              <ReviewThread
                key={thread.id}
                thread={thread}
                onReply={
                  canReply
                    ? async (body) =>
                        reportGitResult(
                          await reply({
                            environmentId,
                            input: { ...reference, threadId: thread.id, body },
                          }),
                          gt`Could not reply`,
                        )
                    : null
                }
                onApply={
                  onAsk
                    ? (suggestion) =>
                        onAsk(
                          `Apply this review suggestion to ${selected.path}${thread.line ? ` at line ${thread.line}` : ""} on pull request ${detail.url}:\n\n${suggestion}`,
                        )
                    : null
                }
              />
            ))}
        </div>
      ) : null}
      {canReview && drafts.length > 0 ? (
        <ReviewBar
          environmentId={environmentId}
          reference={reference}
          headSha={detail.headSha}
          drafts={drafts}
        />
      ) : null}
    </div>
  );
}

function ReviewBar({
  environmentId,
  reference,
  headSha,
  drafts,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly headSha: string | undefined;
  readonly drafts: ReadonlyArray<PendingReviewComment>;
}) {
  const gt = useGT();
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, {
    reportFailure: false,
  });
  const reviewKey = pullRequestReviewKey(reference);
  const removeDrafts = usePullRequestReviewStore((store) => store.removeComments);
  const clear = usePullRequestReviewStore((store) => store.clear);
  const [summary, setSummary] = useState("");
  const [sending, setSending] = useState(false);
  const verdicts = [
    { value: "comment", label: gt`Comment` },
    { value: "approve", label: gt`Approve` },
    { value: "request-changes", label: gt`Request changes` },
  ] as const;
  const send = async (verdict: (typeof verdicts)[number]["value"]) => {
    setSending(true);
    const sent = reportGitResult(
      await submitReview({
        environmentId,
        input: {
          ...reference,
          ...(headSha === undefined ? {} : { expectedHeadSha: headSha }),
          verdict,
          body: summary.trim(),
          comments: drafts.map(({ id: _id, ...comment }) => comment),
        },
      }),
      gt`Could not submit the review`,
    );
    setSending(false);
    if (!sent) return;
    removeDrafts(
      reviewKey,
      drafts.map((draft) => draft.id),
    );
    setSummary("");
    toastManager.add({ type: "success", title: gt`Review submitted` });
  };
  return (
    <div className="flex basis-full flex-col gap-2 rounded-mk-10 border border-mk-accent bg-mk-panel p-3">
      <span className="font-medium">{gt`Your review · ${{ count: drafts.length }} comments`}</span>
      <textarea
        aria-label={gt`Review summary`}
        placeholder={gt`Summarize your review (optional)`}
        value={summary}
        onChange={(event) => setSummary(event.target.value)}
        rows={2}
        className="resize-y rounded-mk-8 border border-mk-line-2 bg-mk-code p-2 text-mk-12 text-mk-fg outline-none"
      />
      <div className="flex flex-wrap gap-1.5">
        {verdicts.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            disabled={sending}
            onClick={() => void send(value)}
            className={cn(
              "h-8 cursor-pointer rounded-mk-8 px-3 text-mk-12 font-semibold disabled:cursor-default disabled:opacity-50",
              value === "comment"
                ? "bg-mk-accent text-mk-on-accent"
                : "border border-mk-line-2 text-mk-fg",
            )}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          disabled={sending}
          onClick={() => clear(reviewKey)}
          className="ml-auto h-8 cursor-pointer rounded-mk-8 px-3 text-mk-12 text-mk-muted"
        >
          {gt`Discard`}
        </button>
      </div>
    </div>
  );
}

function ReviewThread({
  thread,
  onReply,
  onApply,
}: {
  readonly thread: PullRequestReviewThread;
  readonly onReply: ((body: string) => Promise<boolean>) | null;
  readonly onApply: ((suggestion: string) => void) | null;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const first = thread.comments[0];
  if (!first) return null;
  const suggestion = /```suggestion\r?\n([\s\S]*?)```/.exec(first.body)?.[1];
  const text = first.body
    .replace(/```suggestion[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();

  return (
    <div className="mx-3 mt-1 mb-3 flex flex-col gap-2 rounded-mk-10 border border-mk-line-2 bg-mk-panel px-3 py-2.5">
      <span className="text-mk-12">
        <span className="font-medium">{first.author?.login}</span>{" "}
        {thread.line ? (
          <span className="text-mk-muted">{gt`on line ${{ line: String(thread.line) }}`}</span>
        ) : null}
      </span>
      <span className="leading-normal whitespace-pre-wrap text-mk-fg-2">{text}</span>
      {thread.comments.slice(1).map((comment) => (
        <span key={comment.id} className="text-mk-12 whitespace-pre-wrap text-mk-fg-3">
          <span className="font-medium">{comment.author?.login}</span> {comment.body}
        </span>
      ))}
      {suggestion !== undefined ? (
        <div className="flex flex-col gap-1.5 border-l-2 border-mk-purple pl-2.5">
          <span className="text-mk-12 text-mk-purple">✦ {gt`Suggested fix`}</span>
          <span className="font-mk-mono text-mk-11h whitespace-pre-wrap text-mk-add">
            {suggestion.replace(/\n$/, "")}
          </span>
        </div>
      ) : null}
      {draft !== null ? (
        <textarea
          aria-label={gt`Reply`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={3}
          className="resize-y rounded-mk-8 border border-mk-line-2 bg-mk-code p-2 text-mk-12 text-mk-fg outline-none"
        />
      ) : null}
      <div className="flex gap-1.5">
        {suggestion !== undefined && onApply ? (
          <button
            type="button"
            onClick={() => onApply(suggestion)}
            className="h-7 cursor-pointer rounded-mk-7 bg-mk-purple px-2.5 text-mk-12 font-semibold text-mk-on-accent"
          >
            {gt`Apply suggestion`}
          </button>
        ) : null}
        {onReply ? (
          <button
            type="button"
            onClick={() => {
              if (draft === null) setDraft("");
              else if (draft.trim()) {
                void onReply(draft.trim()).then((sent) => {
                  if (sent) setDraft(null);
                });
              } else setDraft(null);
            }}
            className="h-7 cursor-pointer rounded-mk-7 border border-mk-line-2 px-2.5 text-mk-12"
          >
            {draft === null ? gt`Reply` : draft.trim() ? gt`Send reply` : gt`Cancel`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function CommentBox({ onPost }: { readonly onPost: ((body: string) => Promise<boolean>) | null }) {
  const gt = useGT();
  const [body, setBody] = useState("");
  const [posting, setPosting] = useState(false);
  if (!onPost) return null;
  const post = async () => {
    setPosting(true);
    if (await onPost(body.trim())) setBody("");
    setPosting(false);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void post();
      }}
      className="flex flex-col gap-2 rounded-mk-10 border border-mk-line-2 bg-mk-panel p-3"
    >
      <textarea
        aria-label={gt`Add a comment`}
        placeholder={gt`Leave a comment`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={3}
        className="resize-y rounded-mk-8 border border-mk-line-2 bg-mk-code p-2 text-mk-12 text-mk-fg outline-none focus-visible:border-mk-accent"
      />
      <button
        type="submit"
        disabled={posting || body.trim() === ""}
        className="h-8 cursor-pointer self-end rounded-mk-8 bg-mk-accent px-3.5 font-semibold text-mk-on-accent disabled:cursor-default disabled:opacity-50"
      >
        {posting ? gt`Posting` : gt`Comment`}
      </button>
    </form>
  );
}

function FailedCheck({
  environmentId,
  cwd,
  check,
  onFix,
}: GitScreenProps & {
  readonly check: PullRequestDetail["checks"][number];
  readonly onFix: (() => void) | null;
}) {
  const gt = useGT();
  const log = useEnvironmentQuery(
    check.url
      ? gitWorkspaceEnvironment.checkLog({ environmentId, input: { cwd, url: check.url } })
      : null,
  );
  return (
    <div className="flex flex-col gap-2 rounded-mk-12 border border-mk-abort-line bg-mk-red/5 p-3.5">
      <span className="font-semibold">{gt`${check.name} failed`}</span>
      {log.data?.log ? (
        <div className="max-h-60 overflow-auto rounded-mk-8 bg-mk-code p-2.5 font-mk-mono text-mk-11h leading-relaxed whitespace-pre-wrap text-mk-del">
          {log.data.log}
        </div>
      ) : null}
      {onFix ? (
        <button
          type="button"
          onClick={onFix}
          className="h-7.5 cursor-pointer self-start rounded-mk-8 bg-mk-accent px-3 font-semibold text-mk-on-accent"
        >
          ✦ {gt`Fix in new thread`}
        </button>
      ) : null}
    </div>
  );
}

function CommentsTab({
  threads,
  pending,
  onRemove,
  onOpen,
}: {
  readonly threads: ReadonlyArray<PullRequestReviewThread>;
  readonly pending: ReadonlyArray<PendingReviewComment>;
  readonly onRemove: (id: string) => void;
  readonly onOpen: (path: string) => void;
}) {
  const gt = useGT();
  const place = (path: string, line: number | null | undefined) =>
    line ? `${path}:${line}` : path;
  const row = "flex flex-col gap-1.5 rounded-mk-10 border border-mk-line bg-mk-panel px-3.5 py-3";
  const head = "flex flex-wrap items-center gap-2 text-mk-12";
  const where =
    "min-w-0 cursor-pointer truncate text-left font-mk-mono text-mk-11h text-mk-muted hover:text-mk-fg";

  if (pending.length === 0 && threads.length === 0) {
    return <p className="text-mk-muted">{gt`No comments on this pull request yet`}</p>;
  }

  return (
    <section aria-label={gt`Comments`} className="flex flex-col gap-2.5">
      {pending.map((draft) => (
        <div key={draft.id} className={row}>
          <span className={head}>
            <span className="rounded-full bg-mk-yellow/12 px-1.75 py-px text-mk-11 text-mk-yellow">
              {gt`Pending`}
            </span>
            <button type="button" onClick={() => onOpen(draft.path)} className={where}>
              {place(
                draft.path,
                draft.position.kind === "deleted" ? draft.position.oldLine : draft.position.newLine,
              )}
            </button>
            <button
              type="button"
              onClick={() => onRemove(draft.id)}
              className="ml-auto cursor-pointer text-mk-11 text-mk-muted"
            >
              {gt`Remove`}
            </button>
          </span>
          <span className="whitespace-pre-wrap text-mk-fg-2">{draft.body}</span>
        </div>
      ))}
      {threads.map((thread) => (
        <div key={thread.id} className={cn(row, thread.isResolved && "opacity-65")}>
          <span className={head}>
            <span className="font-medium">{thread.comments[0]?.author?.login}</span>
            <button type="button" onClick={() => onOpen(thread.path)} className={where}>
              {place(thread.path, thread.line)}
            </button>
            <span className="ml-auto text-mk-11 text-mk-muted">
              {thread.isResolved ? gt`Resolved` : thread.isOutdated ? gt`Outdated` : gt`Open`}
            </span>
          </span>
          {thread.comments.map((comment) => (
            <span key={comment.id} className="text-mk-12 whitespace-pre-wrap text-mk-fg-2">
              {thread.comments.length > 1 ? (
                <span className="font-medium">{comment.author?.login} </span>
              ) : null}
              {comment.body.replace(/<!--[\s\S]*?-->/g, "").trim()}
            </span>
          ))}
        </div>
      ))}
    </section>
  );
}
