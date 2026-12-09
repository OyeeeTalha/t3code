import {
  type GitWorkspaceActionInput,
  type GitWorkspaceCheck,
  type GitWorkspaceChecksInput,
  type GitWorkspaceCommitInput,
  type GitWorkspaceInput,
  type GitWorkspaceLogInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

const MAX_PATCH_BYTES = 200_000;
const AGENT_NAME = /claude|codex|anthropic|openai|copilot|cursor/i;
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

/** `owner/name` from a remote URL in either its https or scp-like spelling. */
export function repositoryName(remoteUrl: string): string | null {
  const match = /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(remoteUrl.trim());
  return match?.[1] ?? null;
}

export function agentFromTrailers(trailers: string): string | null {
  const agent = trailers.split("\x1d").find((trailer) => AGENT_NAME.test(trailer));
  return agent ? agent.replace(/\s*<[^>]*>\s*$/, "").trim() : null;
}

const parseTrack = (track: string) => ({
  ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
  behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
});

export const overview = Effect.fn("GitWorkspace.overview")(function* ({ cwd }: GitWorkspaceInput) {
  const read = (args: ReadonlyArray<string>) => run("GitWorkspace.overview", cwd, args);
  const fs = yield* FileSystem.FileSystem;
  const [root, remote, refs, worktreeList, stashList, tagList, status, fetchHead] =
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
          "--format=%(HEAD)%1f%(refname:short)%1f%(upstream:track,nobracket)%1f%(authorname)%1f%(contents:subject)",
          "refs/heads",
        ]),
        read(["worktree", "list", "--porcelain"]),
        read(["stash", "list", "--max-count=5", "--format=%gs%x1f%cI"]),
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
    const [head, name = "", track = "", author = "", subject = ""] = line.split(FIELD);
    return { name, current: head === "*", author, subject, ...parseTrack(track) };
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
    worktrees: worktreeList
      .split("\n\n")
      .filter(Boolean)
      .map((block) => ({
        path: /^worktree (.*)$/m.exec(block)?.[1] ?? "",
        branch: /^branch refs\/heads\/(.*)$/m.exec(block)?.[1] ?? null,
      })),
    stashes: lines(stashList).map((line) => {
      const [subject = "", at = ""] = line.split(FIELD);
      return { subject, at };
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

export const runAction = Effect.fn("GitWorkspace.runAction")(function* ({
  cwd,
  action,
}: GitWorkspaceActionInput) {
  const write = (args: ReadonlyArray<string>) =>
    run(`GitWorkspace.${action.kind}`, cwd, args, { timeoutMs: 120_000 });
  switch (action.kind) {
    case "fetch":
      yield* write(["fetch", "--all", "--prune"]);
      return;
    case "checkout":
      yield* write(["checkout", "--detach", action.sha]);
      return;
    case "cherryPick":
      yield* write(["cherry-pick", action.sha]);
      return;
    case "revert":
      yield* write(["revert", "--no-edit", action.sha]);
      return;
  }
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

export function checkFromNode(node: CheckNode): GitWorkspaceCheck {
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
