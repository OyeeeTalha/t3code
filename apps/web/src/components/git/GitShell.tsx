import {
  AuthSourceControlWriteScope,
  type GitWorkspaceAction,
  type GitWorkspaceOverview,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { BookIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn, randomUUID } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useGitStackedAction } from "../../state/sourceControlActions";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { AppRouteModalClose } from "../AppRouteModal";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { confirmGitAction, reportGitResult } from "./gitActions";
import { DeleteBranchDialog, type PullChoice, PullDialog, TextDialog } from "./GitDialogs";
import { enabledGitScreens, type GitScreenProps, type GitTab } from "./gitScreens";
import { useGitRefresh } from "./gitVersion";
import { useGitContext } from "./useGitContext";

type Branch = GitWorkspaceOverview["branches"][number];

const TOOL =
  "h-7.5 cursor-pointer rounded-mk-8 border border-mk-line-2 px-3 disabled:cursor-default disabled:opacity-50";

/** The checkout's branches and the things that can be done with them. */
function useRepository({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const overview = useEnvironmentQuery(
    gitWorkspaceEnvironment.overview({ environmentId, input: { cwd } }),
  );
  const bump = useGitRefresh(overview.refresh);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const runAction = useAtomCommand(gitWorkspaceEnvironment.run, { reportFailure: false });
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const branch = overview.data?.branch ?? null;
  const navigate = useNavigate();
  const merged = useRef(false);
  const conflicts = overview.data?.conflicts ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a merge only reports its conflicts through the re-read repository
  useEffect(() => {
    if (!merged.current || conflicts === 0) return;
    merged.current = false;
    void navigate({ to: "/git", search: { env: environmentId, cwd, tab: "conflicts" } });
  }, [conflicts, environmentId, cwd, navigate]);

  const act = async (title: string, work: () => Promise<Parameters<typeof reportGitResult>[0]>) => {
    setBusy(true);
    const done = reportGitResult(await work(), title);
    setBusy(false);
    bump();
    return done;
  };
  const run = (title: string, action: GitWorkspaceAction) =>
    act(title, () => runAction({ environmentId, input: { cwd, action } }));

  return {
    data: overview.data,
    error: overview.error,
    branch,
    disabled: !canWrite || busy,
    act,
    run,
    checkout: (refName: string) =>
      void act(gt`Could not switch branch`, () =>
        switchRef({ environmentId, input: { cwd, refName } }),
      ),
    merge: async (name: string, ref: string) => {
      const target = branch ?? "HEAD";
      if (!(await confirmGitAction(gt`Merge ${name} into ${target}?`))) return;
      await run(gt`Could not merge`, { kind: "merge", ref });
      merged.current = true;
    },
    pull: async ({ from, ...options }: PullChoice) => {
      const ref = `refs/remotes/${from}`;
      const done = await run(gt`Could not pull`, { kind: "merge", ref, ...options });
      merged.current = true;
      // An uncommitted merge waits on the Changes screen.
      if (done && options.noCommit && !options.rebase) {
        void navigate({ to: "/git", search: { env: environmentId, cwd, tab: "changes" } });
      }
    },
    stash: (message: string) => run(gt`Could not stash`, { kind: "stash", message }),
    createBranch: (name: string) =>
      run(gt`Could not create the branch`, { kind: "createBranch", name }),
    deleteRemote: (name: string) =>
      run(gt`Could not delete the remote branch`, {
        kind: "deleteRemoteBranch",
        ref: `refs/remotes/${name}`,
      }),
  };
}

type Repository = ReturnType<typeof useRepository>;

/** What a branch's menu offers, in the toolbar and the sidebar alike. */
function BranchItems({
  repository,
  name,
  branch,
  onDelete,
}: {
  readonly repository: Repository;
  readonly name: string;
  /** Absent for a remote-tracking branch. */
  readonly branch?: Branch;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const target = repository.branch ?? "HEAD";
  const ref = branch ? `refs/heads/${name}` : `refs/remotes/${name}`;
  return (
    <>
      <MenuItem onClick={() => repository.checkout(name)}>
        <MenuItemLabel>{gt`Checkout`}</MenuItemLabel>
      </MenuItem>
      <MenuItem onClick={() => void repository.merge(name, ref)}>
        <MenuItemLabel>{gt`Merge into ${target}`}</MenuItemLabel>
      </MenuItem>
      {branch && branch.behind > 0 ? (
        <MenuItem
          onClick={() => void repository.run(gt`Could not pull`, { kind: "updateBranch", name })}
        >
          <MenuItemLabel>{gt`Pull ${{ count: branch.behind }}`}</MenuItemLabel>
        </MenuItem>
      ) : null}
      <MenuItem variant="destructive" onClick={onDelete}>
        <MenuItemLabel>{gt`Delete…`}</MenuItemLabel>
      </MenuItem>
    </>
  );
}

export function GitToolbar({ environmentId, cwd }: GitScreenProps) {
  const gt = useGT();
  const repository = useRepository({ environmentId, cwd });
  const { data, branch, disabled, act } = repository;
  const [pulling, setPulling] = useState(false);
  const [asking, setAsking] = useState<"stash" | "branch" | null>(null);
  const push = useGitStackedAction({ environmentId, cwd });
  const status = useEnvironmentQuery(vcsEnvironment.status({ environmentId, input: { cwd } }));
  // The pull request behind "Open PR" may have been opened after this was last read.
  const refreshStatus = useEffectEvent(() => status.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refetches the pull request each time the workspace opens
  useEffect(() => refreshStatus(), []);
  const pr = status.data?.pr;

  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-mk-rule px-3 py-2.5">
      <BookIcon aria-hidden className="size-4 text-mk-muted" />
      <h1 className="text-mk-13 font-semibold">{data?.repository}</h1>
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={
            <button
              type="button"
              className="flex h-7.5 max-w-80 cursor-pointer items-center gap-1.5 rounded-mk-8 border border-mk-line-2 bg-mk-card px-2.5"
            />
          }
        >
          <span className="size-2 shrink-0 rounded-full bg-mk-accent" />
          <span className="truncate font-mk-mono text-mk-12">{branch ?? gt`detached`}</span>
          <ChevronDownIcon className="size-3 shrink-0" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuItem onClick={() => setAsking("branch")}>
            <MenuItemLabel>{gt`New branch…`}</MenuItemLabel>
          </MenuItem>
          <MenuGroup>
            <MenuGroupLabel>{gt`Branches`}</MenuGroupLabel>
            {data?.branches.map((entry) => (
              <MenuItem
                key={entry.name}
                disabled={entry.current}
                onClick={() => repository.checkout(entry.name)}
              >
                <MenuItemLabel>{entry.name}</MenuItemLabel>
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuGroup>
            <MenuGroupLabel>{gt`Remotes`}</MenuGroupLabel>
            {data?.remoteBranches.map((name) => (
              <MenuItem key={name} onClick={() => repository.checkout(name)}>
                <MenuItemLabel>{name}</MenuItemLabel>
              </MenuItem>
            ))}
          </MenuGroup>
        </MenuPopup>
      </Menu>
      <span className="font-mk-mono text-mk-12 text-mk-muted">
        ↑{data?.ahead ?? 0} ↓{data?.behind ?? 0}
        {data?.fetchedAt
          ? ` · ${gt`fetched ${{ time: formatRelativeTimeLabel(data.fetchedAt) }}`}`
          : ""}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          className={TOOL}
          onClick={() => void repository.run(gt`Could not fetch`, { kind: "fetch" })}
        >
          {gt`Fetch`}
        </button>
        <button
          type="button"
          disabled={disabled || !data?.changedFiles}
          className={TOOL}
          onClick={() => setAsking("stash")}
        >
          {gt`Stash`}
        </button>
        <button
          type="button"
          // Not gated on `behind`: that count is only as fresh as the last fetch.
          disabled={disabled || !branch || !data?.remoteBranches.length}
          className={TOOL}
          onClick={() => setPulling(true)}
        >
          {gt`Pull ${{ count: data?.behind ?? 0 }}`}
        </button>
        <button
          type="button"
          disabled={disabled || !data?.ahead}
          className="h-7.5 cursor-pointer rounded-mk-8 bg-mk-fg px-3 font-semibold text-mk-bg disabled:cursor-default disabled:opacity-50"
          onClick={async () => {
            if (!(await confirmGitAction(gt`Push ${{ branch: branch ?? "HEAD" }}?`))) return;
            void act(gt`Could not push`, () =>
              push.run({ actionId: randomUUID(), action: "push" }),
            );
          }}
        >
          {gt`Push ${{ count: data?.ahead ?? 0 }}`}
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
        <AppRouteModalClose />
      </div>
      {pulling && data && branch ? (
        <PullDialog
          branch={branch}
          upstream={data.branches.find((entry) => entry.current)?.upstream ?? ""}
          remoteBranches={data.remoteBranches}
          onClose={() => setPulling(false)}
          onPull={(choice) => void repository.pull(choice)}
        />
      ) : null}
      {asking === "stash" ? (
        <TextDialog
          title={gt`Stash changes`}
          description={gt`Every change goes into the stash, untracked files included.`}
          label={gt`Message (optional)`}
          action={gt`Stash`}
          required={false}
          onClose={() => setAsking(null)}
          onSubmit={(message) => void repository.stash(message)}
        />
      ) : asking === "branch" ? (
        <TextDialog
          title={gt`New branch`}
          description={gt`Starts at the current commit and switches to it. Uncommitted changes come along.`}
          label={gt`Branch name`}
          action={gt`Create branch`}
          required
          onClose={() => setAsking(null)}
          onSubmit={(name) => void repository.createBranch(name)}
        />
      ) : null}
    </header>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <details open className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-mk-7 py-1 text-mk-11 font-medium tracking-mk text-mk-muted uppercase [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-3 shrink-0 group-open:rotate-90" />
        {title}
      </summary>
      <div className="flex flex-col">{children}</div>
    </details>
  );
}

const REF_ROW = "flex w-full items-start gap-1.5 rounded-mk-7 py-1 pr-1.5 pl-2 text-left";
const REF_NAME = "min-w-0 flex-1 font-mk-mono text-mk-12 break-all";

export function GitSidebar({ environmentId, cwd, tab }: GitScreenProps & { readonly tab: GitTab }) {
  const gt = useGT();
  const m = useMessages();
  const screens = useClientSettings(enabledGitScreens);
  const repository = useRepository({ environmentId, cwd });
  const { data, disabled } = repository;
  /** The branch awaiting a yes to its deletion; `branch` is absent for a remote one. */
  const [doomed, setDoomed] = useState<{ name: string; branch?: Branch } | null>(null);
  const { threads } = useGitContext(environmentId, cwd);
  const counts: Partial<Record<GitTab, number | undefined>> = {
    changes: data?.changedFiles,
    conflicts: data?.conflicts,
  };

  return (
    <nav
      aria-label={gt`Repository`}
      className="flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-r border-mk-rule p-2.5 max-sm:max-h-48 max-sm:w-full max-sm:border-r-0 max-sm:border-b"
    >
      <div className="flex flex-col gap-px">
        {screens.map((screen) => (
          <Link
            key={screen.tab}
            to="/git"
            search={{ env: environmentId, cwd, tab: screen.tab }}
            replace
            aria-current={screen.tab === tab ? "page" : undefined}
            className={cn(
              "flex h-7 items-center gap-2 rounded-mk-7 px-2",
              screen.tab === tab ? "bg-mk-selected text-mk-fg" : "text-mk-fg-3",
            )}
          >
            <span className="min-w-0 flex-1 truncate">{m(screen.label)}</span>
            {counts[screen.tab] ? (
              <span
                className={cn(
                  "font-mk-mono text-mk-11",
                  screen.tab === "conflicts" ? "text-mk-red" : "text-mk-muted",
                )}
              >
                {counts[screen.tab]}
              </span>
            ) : null}
          </Link>
        ))}
      </div>
      {repository.error ? <p className="text-mk-red">{repository.error}</p> : null}
      <Section title={gt`Branches`}>
        {data?.branches.map((entry) => {
          const owner = threads.find((thread) => thread.branch === entry.name);
          const content = (
            <>
              <span
                aria-hidden
                className={cn(
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  entry.current ? "bg-mk-accent" : owner ? "bg-mk-purple" : "bg-mk-muted",
                )}
              />
              <span className={cn(REF_NAME, entry.current && "font-semibold")}>
                {entry.name}
                {owner ? (
                  <span className="block font-mk text-mk-11 font-normal text-mk-purple">
                    {owner.title}
                  </span>
                ) : null}
              </span>
              <span className="font-mk-mono text-mk-11 text-mk-muted">
                {[entry.ahead && `↑${entry.ahead}`, entry.behind && `↓${entry.behind}`]
                  .filter(Boolean)
                  .join(" ")}
              </span>
            </>
          );
          return entry.current ? (
            <div key={entry.name} className={cn(REF_ROW, "bg-mk-chip")}>
              {content}
            </div>
          ) : (
            <Menu key={entry.name}>
              <MenuTrigger
                disabled={disabled}
                render={
                  <button
                    type="button"
                    className={cn(REF_ROW, "cursor-pointer hover:bg-mk-chip")}
                  />
                }
              >
                {content}
              </MenuTrigger>
              <MenuPopup align="start">
                <BranchItems
                  repository={repository}
                  name={entry.name}
                  branch={entry}
                  onDelete={() => setDoomed({ name: entry.name, branch: entry })}
                />
              </MenuPopup>
            </Menu>
          );
        })}
      </Section>
      {data?.remoteBranches.length ? (
        <Section title={gt`Remotes`}>
          {data.remoteBranches.map((name) => (
            <Menu key={name}>
              <MenuTrigger
                disabled={disabled}
                render={
                  <button
                    type="button"
                    className={cn(REF_ROW, "cursor-pointer text-mk-fg-3 hover:bg-mk-chip")}
                  />
                }
              >
                <span className={REF_NAME}>{name}</span>
              </MenuTrigger>
              <MenuPopup align="start">
                <BranchItems
                  repository={repository}
                  name={name}
                  onDelete={() => setDoomed({ name })}
                />
              </MenuPopup>
            </Menu>
          ))}
        </Section>
      ) : null}
      {data && data.worktrees.length > 1 ? (
        <Section title={gt`Agent worktrees`}>
          {data.worktrees.map((worktree) => (
            <div key={worktree.path} className="flex flex-col py-1 pl-5">
              <span className="font-mk-mono text-mk-12 break-all">
                {worktree.path.split(/[\\/]/).pop()}
              </span>
              <span className="text-mk-11 break-all text-mk-muted">{worktree.branch}</span>
            </div>
          ))}
        </Section>
      ) : null}
      {data?.stashes.length ? (
        <Section title={gt`Stashes`}>
          {data.stashes.map((stash) => (
            <Menu key={stash.sha}>
              <MenuTrigger
                disabled={disabled}
                render={
                  <button
                    type="button"
                    className={cn(
                      REF_ROW,
                      "cursor-pointer pl-5 text-mk-12 text-mk-fg-3 hover:bg-mk-chip",
                    )}
                  />
                }
              >
                <span className="min-w-0 flex-1 break-words">
                  {stash.subject} · {formatRelativeTimeLabel(stash.at)}
                </span>
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem
                  onClick={() =>
                    void repository.run(gt`Could not apply the stash`, {
                      kind: "applyStash",
                      sha: stash.sha,
                      pop: true,
                    })
                  }
                >
                  <MenuItemLabel>{gt`Pop (apply and delete)`}</MenuItemLabel>
                </MenuItem>
                <MenuItem
                  onClick={() =>
                    void repository.run(gt`Could not apply the stash`, {
                      kind: "applyStash",
                      sha: stash.sha,
                      pop: false,
                    })
                  }
                >
                  <MenuItemLabel>{gt`Apply`}</MenuItemLabel>
                </MenuItem>
                <MenuItem
                  variant="destructive"
                  onClick={async () => {
                    if (!(await confirmGitAction(gt`Delete this stash? It cannot be recovered.`))) {
                      return;
                    }
                    void repository.run(gt`Could not delete the stash`, {
                      kind: "dropStash",
                      sha: stash.sha,
                    });
                  }}
                >
                  <MenuItemLabel>{gt`Delete…`}</MenuItemLabel>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ))}
        </Section>
      ) : null}
      {data?.tags.length ? (
        <Section title={gt`Tags`}>
          {data.tags.map((tag) => (
            <span key={tag} className="py-1 pl-5 font-mk-mono text-mk-12 break-all text-mk-fg-3">
              {tag}
            </span>
          ))}
        </Section>
      ) : null}
      {doomed ? (
        <DeleteBranchDialog
          name={doomed.name}
          remote={!doomed.branch}
          upstream={
            data?.remoteBranches.includes(doomed.branch?.upstream ?? "")
              ? (doomed.branch?.upstream ?? "")
              : ""
          }
          onClose={() => setDoomed(null)}
          onDelete={async ({ force, withUpstream }) => {
            if (!doomed.branch) {
              void repository.deleteRemote(doomed.name);
              return;
            }
            const { upstream } = doomed.branch;
            const done = await repository.run(gt`Could not delete the branch`, {
              kind: "deleteBranch",
              name: doomed.name,
              force,
            });
            if (done && withUpstream) await repository.deleteRemote(upstream);
          }}
        />
      ) : null}
    </nav>
  );
}
