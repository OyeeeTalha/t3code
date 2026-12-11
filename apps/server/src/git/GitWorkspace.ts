import {
  type GitWorkspaceActionInput,
  type GitWorkspaceAgentFilesInput,
  type GitWorkspaceBranchDiffInput,
  type GitWorkspaceChange,
  type GitWorkspaceFileDiffInput,
  GitCommandError,
  type GitWorkspaceCheck,
  type GitWorkspaceCheckLogInput,
  type GitWorkspaceChecksInput,
  type GitWorkspaceCommitInput,
  type GitWorkspaceCreatePrInput,
  GitManagerError,
  type GitWorkspaceInput,
  type GitWorkspaceLogInput,
  type GitWorkspacePrDraftInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitConflicts from "./GitConflicts.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import { agentFromTrailers, repositoryName } from "./gitWorkspaceText.ts";
import { withGitCheckoutLease } from "../workspace/workspaceLease.ts";

const MAX_PATCH_BYTES = 200_000;
const MAX_LIST_BYTES = 4_000_000;
const MAX_COUNTED_UNTRACKED = 50;
const COMMIT_TIMEOUT_MS = 10 * 60_000;
const DIFF_FLAGS = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];
const FIELD = "\x1f";
const RECORD = "\x1e";

const run = Effect.fnUntraced(function* (
  operation: string,
  cwd: string,
  args: ReadonlyArray<string>,
  options?: Partial<GitVcsDriver.ExecuteGitInput>,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const result = yield* git.execute({ operation, cwd, args, ...options });
  return result.stdout;
});

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

const parseTrack = (track: string) => ({
  ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
  behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
});

export const overview = Effect.fn("GitWorkspace.overview")(function* ({ cwd }: GitWorkspaceInput) {
  const read = (args: ReadonlyArray<string>) => run("GitWorkspace.overview", cwd, args);
  const fs = yield* FileSystem.FileSystem;
  const [root, remote, refs, remoteRefs, worktreeList, stashList, tagList, status, fetchHead] =
    yield* Effect.all(
      [
        read(["rev-parse", "--show-toplevel"]),
        run("GitWorkspace.overview", cwd, ["remote", "get-url", "origin"], {
          allowNonZeroExit: true,
        }),
        read([
          "for-each-ref",
          "--count=40",
          "--sort=-committerdate",
          "--format=%(HEAD)%1f%(refname:short)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(authorname)%1f%(contents:subject)",
          "refs/heads",
        ]),
        read([
          "for-each-ref",
          "--count=100",
          "--sort=-committerdate",
          // `origin/HEAD` is a pointer to another branch in this list, not a branch.
          "--format=%(if)%(symref)%(then)%(else)%(refname:lstrip=2)%(end)",
          "refs/remotes",
        ]),
        read(["worktree", "list", "--porcelain"]),
        read(["stash", "list", "--max-count=20", "--format=%H%x1f%gs%x1f%cI"]),
        read([
          "for-each-ref",
          "--count=4",
          "--sort=-creatordate",
          "--format=%(refname:short)",
          "refs/tags",
        ]),
        read(["status", "--porcelain", "--untracked-files=all"]),
        read(["rev-parse", "--path-format=absolute", "--git-path", "FETCH_HEAD"]),
      ],
      { concurrency: 4 },
    );
  const branches = lines(refs).map((line) => {
    const [head, name = "", upstream = "", track = "", author = "", subject = ""] =
      line.split(FIELD);
    return { name, current: head === "*", upstream, author, subject, ...parseTrack(track) };
  });
  const current = branches.find((branch) => branch.current);
  const fetched = yield* fs.stat(fetchHead.trim()).pipe(
    Effect.map((info) => Option.getOrNull(info.mtime)),
    Effect.orElseSucceed(() => null),
  );
  return {
    repository: repositoryName(remote) ?? root.trim().split(/[\\/]/).pop() ?? cwd,
    branch: current?.name ?? null,
    ahead: current?.ahead ?? 0,
    behind: current?.behind ?? 0,
    fetchedAt: fetched ? DateTime.formatIso(DateTime.fromDateUnsafe(fetched)) : null,
    changedFiles: lines(status).length,
    branches,
    remoteBranches: lines(remoteRefs),
    conflicts: lines(status).filter((line) => /^(DD|AA|U.|.U) /.test(line)).length,
    worktrees: worktreeList
      .split("\n\n")
      .filter(Boolean)
      .map((block) => ({
        path: /^worktree (.*)$/m.exec(block)?.[1] ?? "",
        branch: /^branch refs\/heads\/(.*)$/m.exec(block)?.[1] ?? null,
      })),
    stashes: lines(stashList).map((line) => {
      const [sha = "", subject = "", at = ""] = line.split(FIELD);
      return { sha, subject, at };
    }),
    tags: lines(tagList),
  };
});

const LOG_FORMAT = `--format=%x1e%H%x1f%P%x1f%D%x1f%an%x1f%ae%x1f%aI%x1f%(trailers:key=Co-Authored-By,valueonly,separator=%x1d)%x1f%s`;

export const log = Effect.fn("GitWorkspace.log")(function* ({
  cwd,
  limit,
  search,
}: GitWorkspaceLogInput) {
  const read = (args: ReadonlyArray<string>, allowNonZeroExit = false) =>
    run("GitWorkspace.log", cwd, args, { allowNonZeroExit });
  const base = [
    "log",
    "--topo-order",
    "--decorate=short",
    `--max-count=${limit + 1}`,
    LOG_FORMAT,
    "--branches",
    "--remotes",
    "--tags",
    "HEAD",
  ];
  const term = search?.trim();
  let output = yield* read(
    term ? [...base, "--regexp-ignore-case", "--fixed-strings", `--grep=${term}`] : base,
  );
  // No message matched, so the term may name a file.
  if (term && output === "") {
    output = yield* read([...base, "--", `:(icase,glob)**/*${term.replace(/[*?[\\]/g, "?")}*`]);
  }
  const [email, head] = yield* Effect.all([
    read(["config", "user.email"], true),
    read(["rev-list", "--max-count=5000", "HEAD"]),
  ]);
  const onBranch = new Set(lines(head));
  const records = output.split(RECORD).filter(Boolean);
  return {
    hasMore: records.length > limit,
    commits: records.slice(0, limit).map((record) => {
      const [
        sha = "",
        parents = "",
        refs = "",
        author = "",
        authorEmail,
        at = "",
        trailers = "",
        ...s
      ] = record.replace(/\n+$/, "").split(FIELD);
      return {
        sha,
        parents: parents.split(" ").filter(Boolean),
        refs: refs
          .split(", ")
          .map((ref) => ref.replace(/^HEAD -> /, "HEAD, "))
          .flatMap((ref) => ref.split(", "))
          .filter((ref) => ref !== "" && !ref.endsWith("/HEAD")),
        author,
        authoredAt: at,
        subject: s.join(FIELD),
        agent: agentFromTrailers(trailers),
        mine: authorEmail === email.trim(),
        onBranch: onBranch.has(sha),
      };
    }),
  };
});

export const commit = Effect.fn("GitWorkspace.commit")(function* ({
  cwd,
  sha,
  path,
}: GitWorkspaceCommitInput) {
  const read = (args: ReadonlyArray<string>) => run("GitWorkspace.commit", cwd, args);
  // A merge is shown against its first parent: what it brought into the branch.
  const show = ["show", "--diff-merges=first-parent", "--no-renames", "--no-color"];
  const [meta, numstat, branches] = yield* Effect.all(
    [
      read([
        "show",
        "--no-patch",
        "--format=%H%x1f%an%x1f%aI%x1f%(trailers:key=Co-Authored-By,valueonly,separator=%x1d)%x1f%s%x1f%b",
        sha,
      ]),
      read([...show, "--format=", "--numstat", "-z", sha]),
      read([
        "for-each-ref",
        "--count=20",
        `--contains=${sha}`,
        "--format=%(refname:short)",
        "refs/heads",
      ]),
    ],
    { concurrency: 3 },
  );
  const [full = sha, author = "", at = "", trailers = "", subject = "", body = ""] =
    meta.split(FIELD);
  const files = numstat
    .split("\0")
    .filter((entry) => entry.includes("\t"))
    .map((entry) => {
      const [additions, deletions, ...name] = entry.replace(/^\n/, "").split("\t");
      return {
        path: name.join("\t"),
        // Git writes "-" for binary files.
        additions: Number(additions) || 0,
        deletions: Number(deletions) || 0,
      };
    });
  const shown = path ?? files[0]?.path ?? null;
  const patch =
    shown === null
      ? ""
      : yield* run(
          "GitWorkspace.commit",
          cwd,
          [...show, "--format=", "--patch", "--no-ext-diff", sha, "--", `:(literal)${shown}`],
          { maxOutputBytes: MAX_PATCH_BYTES, appendTruncationMarker: true },
        );
  return {
    sha: full,
    author,
    authoredAt: at,
    subject,
    body: body.replace(/^Co-Authored-By:.*$/gim, "").trim(),
    agent: agentFromTrailers(trailers),
    branches: lines(branches),
    files,
    path: shown,
    patch,
  };
});

const repositoryRoot = Effect.fnUntraced(function* (cwd: string) {
  return (yield* run("GitWorkspace.root", cwd, ["rev-parse", "--show-toplevel"])).trim();
});

const CONFLICT_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

type ChangeStatus = GitWorkspaceChange["status"];
const changeStatus = (letter: string): ChangeStatus =>
  letter === "A" || letter === "D" || letter === "T" ? letter : "M";

/** `git status --porcelain=v1 -z --no-renames`, split into the index and the working tree. */
function parseStatus(output: string) {
  const staged: Array<{ path: string; status: ChangeStatus; untracked: boolean }> = [];
  const unstaged: typeof staged = [];
  for (const entry of output.split("\0")) {
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code === "??") unstaged.push({ path, status: "A", untracked: true });
    else if (CONFLICT_CODES.has(code)) unstaged.push({ path, status: "U", untracked: false });
    else {
      if (code[0] !== " ") {
        staged.push({ path, status: changeStatus(code[0]!), untracked: false });
      }
      if (code[1] !== " ") {
        unstaged.push({ path, status: changeStatus(code[1]!), untracked: false });
      }
    }
  }
  return { staged, unstaged };
}

const parseNumstat = (output: string) => {
  const counts = new Map<string, { additions: number | null; deletions: number | null }>();
  for (const entry of output.split("\0")) {
    const [additions, deletions, ...path] = entry.split("\t");
    if (additions === undefined || deletions === undefined) continue;
    counts.set(path.join("\t"), {
      additions: additions === "-" ? null : Number(additions),
      deletions: deletions === "-" ? null : Number(deletions),
    });
  }
  return counts;
};

export const changes = Effect.fn("GitWorkspace.changes")(function* ({ cwd }: GitWorkspaceInput) {
  const root = yield* repositoryRoot(cwd);
  const read = (args: ReadonlyArray<string>, options?: Partial<GitVcsDriver.ExecuteGitInput>) =>
    run("GitWorkspace.changes", root, args, {
      maxOutputBytes: MAX_LIST_BYTES,
      appendTruncationMarker: true,
      ...options,
    });
  const [status, stagedStat, unstagedStat, branch, remote, last] = yield* Effect.all(
    [
      read(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
      read(["diff", "--cached", "--numstat", "-z", "--no-renames"]),
      read(["diff", "--numstat", "-z", "--no-renames"]),
      read(["symbolic-ref", "--quiet", "--short", "HEAD"], { allowNonZeroExit: true }),
      read(["remote", "get-url", "origin"], { allowNonZeroExit: true }),
      read(["log", "-1", `--format=%H${FIELD}%aI${FIELD}%s${FIELD}%b`], {
        allowNonZeroExit: true,
      }),
    ],
    { concurrency: "unbounded" },
  );
  const parsed = parseStatus(status);
  const stagedCounts = parseNumstat(stagedStat);
  const unstagedCounts = parseNumstat(unstagedStat);
  const uncounted = { additions: null, deletions: null };
  const unstaged = yield* Effect.forEach(
    parsed.unstaged,
    (change, index) =>
      change.untracked && index < MAX_COUNTED_UNTRACKED
        ? read(["diff", "--no-index", "--numstat", "--", "/dev/null", change.path], {
            allowNonZeroExit: true,
          }).pipe(
            Effect.map((output) => {
              const [additions] = output.split("\t");
              return additions === "-" || additions === ""
                ? { ...change, ...uncounted }
                : { ...change, additions: Number(additions), deletions: 0 };
            }),
          )
        : Effect.succeed({ ...change, ...(unstagedCounts.get(change.path) ?? uncounted) }),
    { concurrency: 8 },
  );
  const [sha, authoredAt, subject, body] = last.split(FIELD);
  return {
    repository: repositoryName(remote) ?? root.split(/[/\\]/).at(-1) ?? root,
    branch: branch.trim() || null,
    staged: parsed.staged.map((change) => ({
      ...change,
      ...(stagedCounts.get(change.path) ?? uncounted),
    })),
    unstaged,
    lastCommit:
      sha && authoredAt
        ? { sha, authoredAt, subject: subject ?? "", body: (body ?? "").trim() }
        : null,
  };
});

export const fileDiff = Effect.fn("GitWorkspace.fileDiff")(function* ({
  cwd,
  path,
  source,
}: GitWorkspaceFileDiffInput) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const root = yield* repositoryRoot(cwd);
  // `--no-index` reads any file on the host, so only a file Git lists as untracked may use it.
  if (source === "untracked") {
    const listed = yield* run("GitWorkspace.fileDiff", root, [
      "--literal-pathspecs",
      "ls-files",
      "--others",
      "--exclude-standard",
      "--",
      path,
    ]);
    if (listed === "") return { patch: "", truncated: false };
  }
  const result = yield* git.execute({
    operation: "GitWorkspace.fileDiff",
    cwd: root,
    args:
      source === "untracked"
        ? ["diff", "--no-index", ...DIFF_FLAGS, "--", "/dev/null", path]
        : [
            "--literal-pathspecs",
            "diff",
            ...(source === "staged" ? ["--cached"] : []),
            ...DIFF_FLAGS,
            "--",
            path,
          ],
    allowNonZeroExit: source === "untracked",
    maxOutputBytes: MAX_PATCH_BYTES,
    appendTruncationMarker: true,
  });
  return { patch: result.stdout, truncated: result.stdoutTruncated };
});

const APPLY_ARGS = {
  stage: ["apply", "--cached"],
  unstage: ["apply", "--cached", "--reverse"],
  discard: ["apply", "--reverse"],
} as const;

export const rewritesCheckout = (action: GitWorkspaceActionInput["action"]) =>
  action.kind === "checkout" ||
  action.kind === "cherryPick" ||
  action.kind === "revert" ||
  action.kind === "resolveFile" ||
  action.kind === "takeSide" ||
  action.kind === "reopenFile" ||
  action.kind === "continue" ||
  action.kind === "abort" ||
  action.kind === "mergePull" ||
  action.kind === "merge" ||
  action.kind === "discard" ||
  action.kind === "deleteFiles" ||
  action.kind === "stash" ||
  action.kind === "applyStash" ||
  action.kind === "reset" ||
  action.kind === "undoCommit" ||
  action.kind === "createBranch" ||
  (action.kind === "applyPatch" && action.target === "discard");

const performAction = Effect.fnUntraced(function* (
  { cwd, action }: GitWorkspaceActionInput,
  root: string,
) {
  const write = (args: ReadonlyArray<string>) =>
    run(`GitWorkspace.${action.kind}`, cwd, args, { timeoutMs: 120_000 });
  switch (action.kind) {
    case "resolveFile":
    case "takeSide":
    case "reopenFile":
    case "continue":
    case "abort":
    case "mergePull":
    case "merge":
      yield* GitConflicts.runConflictAction(root, action);
      return;
    case "fetch":
      yield* write(["fetch", "--all", "--prune"]);
      return;
    case "deleteBranch": {
      // `git branch -d` also accepts a branch merged only into its upstream, which may go next.
      if (!action.force) {
        const git = yield* GitVcsDriver.GitVcsDriver;
        const merged = yield* git.execute({
          operation: "GitWorkspace.deleteBranch",
          cwd,
          args: ["merge-base", "--is-ancestor", `refs/heads/${action.name}`, "HEAD"],
          allowNonZeroExit: true,
        });
        if (merged.exitCode !== 0) {
          return yield* new GitCommandError({
            operation: "GitWorkspace.deleteBranch",
            command: "git branch -d",
            cwd,
            detail: `${action.name} has commits that the current branch does not. Tick Force delete to delete it anyway.`,
          });
        }
      }
      yield* write(["branch", "-D", "--end-of-options", action.name]);
      return;
    }
    case "deleteRemoteBranch": {
      const [, , remote = "", ...branch] = action.ref.split("/");
      yield* write(["push", "--end-of-options", remote, `:refs/heads/${branch.join("/")}`]);
      return;
    }
    case "updateBranch": {
      const upstream = yield* write([
        "for-each-ref",
        "--format=%(upstream:remotename)%1f%(upstream:remoteref)",
        `refs/heads/${action.name}`,
      ]);
      const [remote = "", remoteRef = ""] = upstream.trim().split(FIELD);
      if (remote === "" || remoteRef === "") {
        return yield* new GitCommandError({
          operation: "GitWorkspace.updateBranch",
          command: "git fetch",
          cwd,
          detail: `${action.name} does not track a remote branch.`,
        });
      }
      // Without a leading `+`, git refuses anything but a fast-forward.
      yield* write(["fetch", "--end-of-options", remote, `${remoteRef}:refs/heads/${action.name}`]);
      return;
    }
    case "checkout":
      yield* write(["checkout", "--detach", action.sha]);
      return;
    case "cherryPick":
      yield* write(["cherry-pick", action.sha]);
      return;
    case "revert":
      yield* write(["revert", "--no-edit", action.sha]);
      return;
    case "stage":
    case "unstage": {
      const command = action.kind === "stage" ? ["add", "-A"] : ["reset", "-q"];
      yield* run(`GitWorkspace.${action.kind}`, root, [
        "--literal-pathspecs",
        ...command,
        "--",
        ...action.paths,
      ]);
      return;
    }
    case "discard":
    case "deleteFiles": {
      const at = (args: ReadonlyArray<string>) =>
        run(`GitWorkspace.${action.kind}`, root, ["--literal-pathspecs", ...args]);
      // Unstaging first turns a newly added file back into an untracked one.
      if (action.kind === "discard") yield* at(["reset", "-q", "--", ...action.paths]);
      const tracked = new Set(
        (yield* at(["ls-files", "-z", "--", ...action.paths])).split("\0").filter(Boolean),
      );
      const untracked = action.paths.filter((path) => !tracked.has(path));
      if (tracked.size > 0) {
        if (action.kind === "discard") {
          yield* at(["checkout", "-q", "--", ...tracked]);
        } else {
          // `rm` stages the deletion; resetting the index leaves it as an unstaged one.
          yield* at(["rm", "-q", "-f", "--", ...tracked]);
          yield* at(["reset", "-q", "--", ...tracked]);
        }
      }
      if (untracked.length > 0) yield* at(["clean", "-f", "-q", "--", ...untracked]);
      return;
    }
    case "stash":
      // Without paths `--literal-pathspecs` stops git stashing untracked files.
      yield* run("GitWorkspace.stash", root, [
        ...(action.paths ? ["--literal-pathspecs"] : []),
        "stash",
        "push",
        "--include-untracked",
        ...(action.message.trim() ? ["-m", action.message.trim()] : []),
        ...(action.paths ? ["--", ...action.paths] : []),
      ]);
      return;
    case "applyStash":
    case "dropStash": {
      const shas = lines(yield* write(["stash", "list", "--format=%H"]));
      const index = shas.findIndex((sha) => sha.startsWith(action.sha));
      if (index === -1) {
        return yield* new GitCommandError({
          operation: `GitWorkspace.${action.kind}`,
          command: "git stash",
          cwd,
          detail: "That stash no longer exists.",
        });
      }
      const verb = action.kind === "dropStash" ? "drop" : action.pop ? "pop" : "apply";
      yield* write(["stash", verb, `stash@{${index}}`]);
      return;
    }
    case "reset":
      yield* write(["reset", `--${action.mode}`, action.sha]);
      return;
    case "undoCommit":
      yield* write(["reset", "--soft", "HEAD~1"]);
      return;
    case "createBranch":
      yield* write(["switch", "-c", action.name, ...(action.sha ? [action.sha] : [])]);
      return;
    case "applyPatch":
      // From a subdirectory `git apply` silently skips the files outside it.
      yield* run(
        "GitWorkspace.applyPatch",
        root,
        [...APPLY_ARGS[action.target], "--whitespace=nowarn", "-"],
        { stdin: action.patch },
      );
      return;
    case "commit": {
      const git = yield* GitVcsDriver.GitVcsDriver;
      yield* git
        .commit(cwd, action.subject, action.body, {
          amend: action.amend,
          signoff: action.signoff,
          timeoutMs: COMMIT_TIMEOUT_MS,
        })
        .pipe(
          Effect.catchTags({
            GitNothingToCommitError: () =>
              Effect.fail(
                new GitCommandError({
                  operation: "GitWorkspace.commit",
                  command: "git commit",
                  cwd,
                  detail: "Nothing is staged.",
                }),
              ),
          }),
        );
      return;
    }
  }
});

export const runAction = Effect.fn("GitWorkspace.runAction")(function* (
  input: GitWorkspaceActionInput,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* repositoryRoot(input.cwd);
  const realRoot = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => root));
  return yield* withGitCheckoutLease(realRoot, performAction(input, root));
});

type CheckNode = {
  readonly name?: string;
  readonly context?: string;
  readonly status?: string;
  readonly conclusion?: string | null;
  readonly state?: string;
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
};

function checkFromNode(node: CheckNode): GitWorkspaceCheck {
  const result = (node.conclusion ?? node.state ?? "").toUpperCase();
  const seconds =
    node.startedAt && node.completedAt
      ? Math.max(0, Math.round((Date.parse(node.completedAt) - Date.parse(node.startedAt)) / 1000))
      : null;
  return {
    name: node.name ?? node.context ?? "check",
    state: ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result)
      ? "success"
      : result === "" || result === "PENDING" || result === "EXPECTED"
        ? "pending"
        : "failure",
    seconds,
  };
}

const decodeChecks = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({ repository: Schema.Record(Schema.String, Schema.Unknown) }),
    }),
  ),
);

const gh = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const vcs = yield* VcsProcess.VcsProcess;
  // GitHub extras are optional: without a signed-in `gh` the screen still works.
  return yield* vcs
    .run({ operation: "GitWorkspace.gh", command: "gh", cwd, args, timeoutMs: 20_000 })
    .pipe(
      Effect.map((output) => output.stdout),
      Effect.orElseSucceed(() => ""),
    );
});

export const prDraft = Effect.fn("GitWorkspace.prDraft")(function* ({
  cwd,
  base: requested,
}: GitWorkspacePrDraftInput) {
  const read = (args: ReadonlyArray<string>) =>
    run("GitWorkspace.prDraft", cwd, args, {
      allowNonZeroExit: true,
      maxOutputBytes: MAX_LIST_BYTES,
      appendTruncationMarker: true,
    }).pipe(Effect.map((output) => output.trim()));
  const [branch, remote, remoteHead, remoteBranches] = yield* Effect.all(
    [
      read(["symbolic-ref", "--quiet", "--short", "HEAD"]),
      read(["remote", "get-url", "origin"]),
      read(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]),
      read(["for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin"]),
    ],
    { concurrency: "unbounded" },
  );
  const bases = lines(remoteBranches).filter((name) => name !== "HEAD" && name !== branch);
  const base =
    requested ??
    (remoteHead.replace(/^origin\//, "") ||
      (bases.includes("master") && !bases.includes("main") ? "master" : "main"));
  const baseRef = bases.includes(base) ? `origin/${base}` : base;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const [log, numstat, merge, tree] = yield* Effect.all(
    [
      read([
        "log",
        "--max-count=250",
        `--format=%H${FIELD}%s${FIELD}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)`,
        `${baseRef}..HEAD`,
        "--",
      ]),
      read(["diff", "--numstat", "--no-renames", `${baseRef}...HEAD`, "--"]),
      git.execute({
        operation: "GitWorkspace.prDraft",
        cwd,
        args: ["merge-tree", "--write-tree", "--no-messages", baseRef, "HEAD"],
        allowNonZeroExit: true,
      }),
      read(["ls-tree", "-r", "--name-only", baseRef]),
    ],
    { concurrency: "unbounded" },
  );
  const commits = lines(log).map((line) => {
    const [sha = "", subject = "", trailers = ""] = line.split(FIELD);
    return { sha, subject, agent: agentFromTrailers(trailers) };
  });
  const stats = lines(numstat).map((line) => line.split("\t"));
  const repository = repositoryName(remote);
  const [assignees, labels] =
    repository && remote.includes("github.com")
      ? yield* Effect.all(
          [
            gh(cwd, ["api", `repos/${repository}/assignees?per_page=100`, "--jq", ".[].login"]),
            gh(cwd, [
              "api",
              `repos/${repository}/labels?per_page=100`,
              "--jq",
              ".[] | [.name, .color] | @tsv",
            ]),
          ],
          { concurrency: 2 },
        )
      : ["", ""];
  return {
    repository: repository ?? "",
    branch: branch || null,
    base,
    bases,
    commits: commits.map(({ sha, subject }) => ({ sha, subject })),
    files: stats.length,
    additions: stats.reduce((sum, [added]) => sum + (Number(added) || 0), 0),
    deletions: stats.reduce((sum, [, removed]) => sum + (Number(removed) || 0), 0),
    agents: [...new Set(commits.flatMap((commit) => commit.agent ?? []))],
    canMerge: merge.exitCode === 0 ? true : merge.exitCode === 1 ? false : null,
    hasTemplate: /(^|\/)pull_request_template(\.md|\/)/im.test(tree),
    reviewers: lines(assignees),
    labels: lines(labels).map((line) => {
      const [name = "", color = ""] = line.split("\t");
      return { name, color };
    }),
  };
});

/** True when GitHub took the request. */
const requestReviewers = Effect.fn("GitWorkspace.requestReviewers")(function* (
  cwd: string,
  url: string,
  reviewers: ReadonlyArray<string>,
) {
  const vcs = yield* VcsProcess.VcsProcess;
  return yield* vcs
    .run({
      operation: "GitWorkspace.requestReviewers",
      command: "gh",
      cwd,
      args: ["pr", "edit", url, "--add-reviewer", reviewers.join(",")],
      timeoutMs: 30_000,
    })
    .pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
});

export const createPullRequest = Effect.fn("GitWorkspace.createPullRequest")(function* (
  input: GitWorkspaceCreatePrInput,
) {
  const workflow = yield* GitWorkflowService.GitWorkflowService;
  const created = yield* workflow
    .createPullRequest({
      cwd: input.cwd,
      projectId: input.projectId,
      title: input.title,
      body: input.body,
      baseBranch: input.base,
      draft: input.draft,
      ...(input.labels.length > 0 ? { labels: input.labels } : {}),
    })
    .pipe(
      Effect.catchTags({
        // Only raised for callers that ask for approved hooks, which this one does not.
        GitPushHooksUnapprovedError: (error) => Effect.die(error),
        GitPullRequestNotOpenedError: (error) =>
          Effect.fail(
            new GitManagerError({
              operation: "createPullRequest",
              cwd: input.cwd,
              detail: `${error.message} ${error.cause.message}`,
              cause: error,
            }),
          ),
      }),
    );
  const reviewed =
    input.reviewers.length === 0 ||
    (created.url !== undefined &&
      (yield* requestReviewers(input.cwd, created.url, input.reviewers)));
  return {
    url: created.url ?? null,
    number: created.number ?? null,
    existing: created.status === "opened_existing",
    missed: [
      ...(created.notDrafted === undefined ? [] : ["draft" as const]),
      ...(created.labelsAdded === false ? ["labels" as const] : []),
      ...(reviewed ? [] : ["reviewers" as const]),
    ],
  };
});

export const agentFiles = Effect.fn("GitWorkspace.agentFiles")(function* ({
  cwd,
  base,
  head,
}: GitWorkspaceAgentFilesInput) {
  // A fork's head is not on origin, which leaves the list empty rather than wrong.
  const output = yield* run(
    "GitWorkspace.agentFiles",
    cwd,
    [
      "log",
      "--max-count=250",
      "--no-renames",
      "--name-only",
      `--format=${RECORD}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)`,
      `refs/remotes/origin/${base}..refs/remotes/origin/${head}`,
      "--",
    ],
    { allowNonZeroExit: true, maxOutputBytes: MAX_LIST_BYTES, appendTruncationMarker: true },
  );
  const paths = output.split(RECORD).flatMap((commit) => {
    const [trailers = "", ...files] = commit.split("\n");
    return agentFromTrailers(trailers) ? files.filter((file) => file !== "") : [];
  });
  return { paths: [...new Set(paths)] };
});

export const branchDiff = Effect.fn("GitWorkspace.branchDiff")(function* ({
  cwd,
  base,
  path,
}: GitWorkspaceBranchDiffInput) {
  const read = (args: ReadonlyArray<string>, options?: Partial<GitVcsDriver.ExecuteGitInput>) =>
    run("GitWorkspace.branchDiff", cwd, args, {
      allowNonZeroExit: true,
      maxOutputBytes: MAX_LIST_BYTES,
      appendTruncationMarker: true,
      ...options,
    });
  // Full ref names, so a base that looks like an option is never read as one.
  const known = new Set(
    lines(
      yield* read([
        "for-each-ref",
        "--format=%(refname)",
        `refs/remotes/origin/${base}`,
        `refs/heads/${base}`,
      ]),
    ),
  );
  const baseRef = [`refs/remotes/origin/${base}`, `refs/heads/${base}`].find((ref) =>
    known.has(ref),
  );
  if (baseRef === undefined) return { files: [], path: null, patch: "" };
  const numstat = yield* read([
    "diff",
    "--numstat",
    "-z",
    "--no-renames",
    `${baseRef}...HEAD`,
    "--",
  ]);
  const files = numstat
    .split("\0")
    .filter((entry) => entry.includes("\t"))
    .map((entry) => {
      const [additions, deletions, ...name] = entry.replace(/^\n/, "").split("\t");
      return {
        path: name.join("\t"),
        // Git writes "-" for binary files.
        additions: Number(additions) || 0,
        deletions: Number(deletions) || 0,
      };
    });
  const shown = path ?? files[0]?.path ?? null;
  const patch =
    shown === null
      ? ""
      : yield* read(["diff", ...DIFF_FLAGS, `${baseRef}...HEAD`, "--", `:(literal)${shown}`], {
          maxOutputBytes: MAX_PATCH_BYTES,
        });
  return { files, path: shown, patch };
});

const JOB_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/\d+\/job\/(\d+)/;
const LOG_LINES = 40;

/** `gh run view --log` prefixes each line with the job, the step and a timestamp. */
const logTail = (log: string) =>
  lines(log)
    .slice(-LOG_LINES)
    .map((line) => line.replace(/^[^\t]*\t[^\t]*\t\uFEFF?(?:\d{4}-\d\d-\d\dT[\d:.]+Z ?)?/, ""))
    .join("\n");

export const checkLog = Effect.fn("GitWorkspace.checkLog")(function* ({
  cwd,
  url,
}: GitWorkspaceCheckLogInput) {
  const [, repository, job] = JOB_URL.exec(url) ?? [];
  const remotes = yield* run("GitWorkspace.checkLog", cwd, ["remote", "-v"]);
  // The host's `gh` can read other repositories; a client may only ask about this checkout's.
  const known = lines(remotes).some(
    (line) => repositoryName(line.split(/\s+/)[1] ?? "") === repository,
  );
  if (!repository || !job || !known) return { log: "" };
  return {
    log: logTail(
      yield* gh(cwd, ["run", "view", "--repo", repository, "--job", job, "--log-failed"]),
    ),
  };
});

export const checks = Effect.fn("GitWorkspace.checks")(function* ({
  cwd,
  shas,
}: GitWorkspaceChecksInput) {
  const none = { commits: [] };
  const remote = yield* run("GitWorkspace.checks", cwd, ["remote", "get-url", "origin"], {
    allowNonZeroExit: true,
  });
  const [owner, name] = repositoryName(remote)?.split("/") ?? [];
  if (!remote.includes("github.com") || !owner || !name || shas.length === 0) return none;
  // Safe to inline: the contract admits hexadecimal object names only.
  const fields = shas.map(
    (sha, index) =>
      `c${index}: object(oid: "${sha}") { ... on Commit { statusCheckRollup { contexts(first: 30) { nodes { ... on CheckRun { name status conclusion startedAt completedAt } ... on StatusContext { context state } } } } } }`,
  );
  const vcs = yield* VcsProcess.VcsProcess;
  // CI dots are extra: without a signed-in `gh` the history still loads.
  const stdout = yield* vcs
    .run({
      operation: "GitWorkspace.checks",
      command: "gh",
      cwd,
      args: [
        "api",
        "graphql",
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        "-f",
        `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`,
      ],
      timeoutMs: 20_000,
    })
    .pipe(
      Effect.map((output) => output.stdout),
      Effect.orElseSucceed(() => ""),
    );
  const repository = Option.getOrNull(decodeChecks(stdout))?.data.repository;
  if (!repository) return none;
  return {
    commits: shas.flatMap((sha, index) => {
      const object = repository[`c${index}`] as {
        statusCheckRollup?: { contexts?: { nodes?: ReadonlyArray<CheckNode> } } | null;
      } | null;
      const nodes = object?.statusCheckRollup?.contexts?.nodes;
      return nodes?.length ? [{ sha, checks: nodes.map(checkFromNode) }] : [];
    }),
  };
});
