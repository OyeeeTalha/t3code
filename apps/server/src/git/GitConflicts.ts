import {
  GitCommandError,
  type GitWorkspaceAction,
  type GitWorkspaceConflictFileInput,
  type GitWorkspaceConflictSide,
  type GitWorkspaceInput,
  type GitWorkspaceOperation,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { agentFromTrailers, repositoryName } from "./gitWorkspaceText.ts";

const MAX_FILE_BYTES = 1_000_000;
const CONTINUE_TIMEOUT_MS = 10 * 60_000;
const FIELD = "\x1f";
/** A marker Git wrote, as opposed to a line of `=` in a document. */
const OPEN_MARKER = /^<<<<<<<( |\r?$)/gm;
const LEFTOVER_MARKER = /^(<<<<<<<|>>>>>>>)( |\r?$)/m;

export type ConflictAction = Extract<
  GitWorkspaceAction,
  {
    kind: "resolveFile" | "takeSide" | "reopenFile" | "continue" | "abort" | "mergePull" | "merge";
  }
>;

const execute = Effect.fnUntraced(function* (
  cwd: string,
  args: ReadonlyArray<string>,
  options?: Partial<GitVcsDriver.ExecuteGitInput>,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  return yield* git.execute({ operation: "GitConflicts", cwd, args, ...options });
});
const read = (cwd: string, args: ReadonlyArray<string>) =>
  execute(cwd, args, {
    allowNonZeroExit: true,
    maxOutputBytes: MAX_FILE_BYTES,
    appendTruncationMarker: true,
  }).pipe(Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : "")));

const fail = (cwd: string, detail: string) =>
  new GitCommandError({ operation: "GitConflicts", command: "git", cwd, detail });

const repositoryRoot = (cwd: string) =>
  execute(cwd, ["rev-parse", "--show-toplevel"]).pipe(Effect.map((result) => result.stdout.trim()));

const currentOperation = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const directory of ["rebase-merge", "rebase-apply"]) {
    const gitPath = yield* read(root, ["rev-parse", "--git-path", directory]);
    if (yield* fs.exists(path.resolve(root, gitPath)).pipe(Effect.orElseSucceed(() => false))) {
      return "rebase" as const;
    }
  }
  for (const [ref, operation] of [
    ["MERGE_HEAD", "merge"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
  ] as const) {
    if (yield* read(root, ["rev-parse", "-q", "--verify", ref])) return operation;
  }
  return null;
});

/** Paths still unmerged, each with the index stages it has (1 base, 2 ours, 3 theirs). */
const unmergedStages = Effect.fnUntraced(function* (root: string) {
  const output = yield* read(root, ["ls-files", "--unmerged", "-z"]);
  const stages = new Map<string, Set<string>>();
  for (const entry of output.split("\0")) {
    const [meta, path] = entry.split("\t");
    const stage = meta?.split(" ")[2];
    if (!path || !stage) continue;
    stages.set(path, (stages.get(path) ?? new Set()).add(stage));
  }
  return stages;
});

const resolvedPaths = Effect.fnUntraced(function* (root: string) {
  const output = yield* read(root, ["ls-files", "--resolve-undo", "-z"]);
  return new Set(output.split("\0").flatMap((entry) => entry.split("\t")[1] ?? []));
});

/** Null when the file cannot be edited as text: missing, a link, binary or very large. */
const readText = Effect.fnUntraced(function* (root: string, file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.join(root, file);
  // Writing through a link could change a file outside the repository.
  const isLink = yield* fs.readLink(target).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (isLink) return null;
  const size = yield* fs.stat(target).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => null),
  );
  if (size === null || size > MAX_FILE_BYTES) return null;
  const content = yield* fs.readFileString(target).pipe(Effect.orElseSucceed(() => null));
  // Bytes that are not UTF-8 would not survive being written back.
  return content === null || content.includes("\0") || content.includes("�") ? null : content;
});

const refName = Effect.fnUntraced(function* (root: string, ref: string) {
  const name = yield* read(root, [
    "name-rev",
    "--name-only",
    "--no-undefined",
    "--refs=refs/heads/*",
    "--refs=refs/remotes/*",
    ref,
  ]);
  return name.replace(/^remotes\//, "") || (yield* read(root, ["rev-parse", "--short", ref]));
});

const operationLabels = Effect.fnUntraced(function* (
  root: string,
  operation: GitWorkspaceOperation | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const branch = yield* read(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (operation === "rebase") {
    let head = "";
    for (const directory of ["rebase-merge", "rebase-apply"]) {
      const gitPath = yield* read(root, ["rev-parse", "--git-path", `${directory}/head-name`]);
      head ||= yield* fs
        .readFileString(path.resolve(root, gitPath))
        .pipe(Effect.orElseSucceed(() => ""));
    }
    return {
      source: yield* refName(root, "HEAD"),
      target: head.trim().replace(/^refs\/heads\//, ""),
    };
  }
  const incoming = {
    merge: "MERGE_HEAD",
    "cherry-pick": "CHERRY_PICK_HEAD",
    revert: "REVERT_HEAD",
  } as const;
  return {
    source: operation ? yield* refName(root, incoming[operation]) : "",
    target: branch,
  };
});

export const conflicts = Effect.fn("GitConflicts.conflicts")(function* ({
  cwd,
}: GitWorkspaceInput) {
  const root = yield* repositoryRoot(cwd);
  const operation = yield* currentOperation(root);
  const unmerged = yield* unmergedStages(root);
  const resolved = operation ? yield* resolvedPaths(root) : new Set<string>();
  const staged = (yield* read(root, ["diff", "--cached", "--name-only", "--no-renames", "-z"]))
    .split("\0")
    .filter((file) => file !== "" && !unmerged.has(file) && !resolved.has(file));
  const open = yield* Effect.forEach(
    unmerged.keys(),
    (file) =>
      readText(root, file).pipe(
        Effect.map((content) => ({
          path: file,
          resolved: false,
          conflicts: content?.match(OPEN_MARKER)?.length ?? 0,
        })),
      ),
    { concurrency: 8 },
  );
  const remote = yield* read(root, ["remote", "get-url", "origin"]);
  return {
    repository: repositoryName(remote) ?? root.split(/[/\\]/).at(-1) ?? root,
    operation,
    ...(yield* operationLabels(root, operation)),
    // A rebase replays your commits onto theirs, so Git's "ours" is the other side.
    swapped: operation === "rebase",
    files: [
      ...open,
      ...[...resolved]
        .filter((file) => !unmerged.has(file))
        .map((file) => ({ path: file, resolved: true, conflicts: 0 })),
    ].sort((left, right) => left.path.localeCompare(right.path)),
    clean: operation ? staged.length : 0,
  };
});

const sideCommit = Effect.fnUntraced(function* (root: string, ref: string, file: string) {
  const output = yield* read(root, [
    "--literal-pathspecs",
    "log",
    "-1",
    `--format=%h${FIELD}%an${FIELD}%ae${FIELD}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)`,
    ref,
    "--",
    file,
  ]);
  const [sha, author, email, trailers] = output.split(FIELD);
  if (!sha || !author) return null;
  const mine = email === (yield* read(root, ["config", "user.email"]));
  return { sha, author, mine, agent: agentFromTrailers(trailers ?? "") };
});

export const conflictFile = Effect.fn("GitConflicts.conflictFile")(function* ({
  cwd,
  path: file,
}: GitWorkspaceConflictFileInput) {
  const root = yield* repositoryRoot(cwd);
  // Only a path Git itself lists may be read.
  if (!(yield* unmergedStages(root)).has(file)) {
    return { content: null, mine: null, theirs: null };
  }
  const operation = yield* currentOperation(root);
  const incoming = {
    merge: "MERGE_HEAD",
    rebase: "REBASE_HEAD",
    "cherry-pick": "CHERRY_PICK_HEAD",
    revert: "REVERT_HEAD",
  } as const;
  const ours = yield* sideCommit(root, "HEAD", file);
  const theirs = operation ? yield* sideCommit(root, incoming[operation], file) : null;
  return {
    content: yield* readText(root, file),
    mine: operation === "rebase" ? theirs : ours,
    theirs: operation === "rebase" ? ours : theirs,
  };
});

const requireUnmerged = Effect.fnUntraced(function* (root: string, file: string) {
  const stages = (yield* unmergedStages(root)).get(file);
  if (!stages) return yield* fail(root, `${file} has no conflict left.`);
  return stages;
});

const stageNumber = (side: GitWorkspaceConflictSide, swapped: boolean) =>
  (side === "mine") === swapped ? "3" : "2";

const run = Effect.fnUntraced(function* (root: string, args: ReadonlyArray<string>) {
  yield* execute(root, ["--literal-pathspecs", ...args]);
});

export const runConflictAction = Effect.fn("GitConflicts.runConflictAction")(function* (
  root: string,
  action: ConflictAction,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const operation = yield* currentOperation(root);
  switch (action.kind) {
    case "resolveFile": {
      yield* requireUnmerged(root, action.path);
      if (LEFTOVER_MARKER.test(action.content)) {
        return yield* fail(root, "Conflict markers are still in the file.");
      }
      if ((yield* readText(root, action.path)) !== action.expected) {
        return yield* fail(root, "The file changed on disk. Reload and choose again.");
      }
      yield* fs
        .writeFileString(path.join(root, action.path), action.content)
        .pipe(Effect.mapError(() => fail(root, `Could not write ${action.path}.`)));
      yield* run(root, ["add", "--", action.path]);
      return;
    }
    case "takeSide": {
      const stages = yield* requireUnmerged(root, action.path);
      const stage = stageNumber(action.side, operation === "rebase");
      // A side without the file deleted it.
      if (!stages.has(stage)) {
        yield* run(root, ["rm", "-f", "-q", "--", action.path]);
        return;
      }
      yield* run(root, ["checkout", stage === "2" ? "--ours" : "--theirs", "--", action.path]);
      yield* run(root, ["add", "--", action.path]);
      return;
    }
    case "reopenFile": {
      const merged = yield* execute(
        root,
        ["--literal-pathspecs", "checkout", "-m", "--", action.path],
        { allowNonZeroExit: true },
      );
      if (merged.exitCode === 0) return;
      // One side deleted the file, so there are no markers to rebuild: restore the index entries
      // and put back the version that survived.
      yield* run(root, ["update-index", "--unresolve", "--", action.path]);
      const stages = yield* requireUnmerged(root, action.path);
      yield* run(root, ["checkout", stages.has("2") ? "--ours" : "--theirs", "--", action.path]);
      return;
    }
    case "mergePull": {
      const result = yield* execute(root, ["pull", "--no-rebase", "--no-edit"], {
        allowNonZeroExit: true,
        timeoutMs: CONTINUE_TIMEOUT_MS,
      });
      if (result.exitCode !== 0 && (yield* unmergedStages(root)).size === 0) {
        return yield* fail(root, result.stderr.trim() || "Could not pull.");
      }
      return;
    }
    case "merge": {
      const remoteRef = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(action.ref);
      if (remoteRef) {
        yield* run(root, ["fetch", "--end-of-options", remoteRef[1]!, remoteRef[2]!]);
      }
      const args = action.rebase
        ? ["rebase", action.ref]
        : [
            "merge",
            // `--no-commit` alone would still fast-forward, leaving nothing to commit.
            ...(action.noCommit ? ["--no-commit", "--no-ff"] : ["--no-edit"]),
            ...(action.noFastForward && !action.noCommit ? ["--no-ff"] : []),
            ...(action.log ? ["--log"] : []),
            "--end-of-options",
            action.ref,
          ];
      const result = yield* execute(root, args, {
        allowNonZeroExit: true,
        timeoutMs: CONTINUE_TIMEOUT_MS,
      });
      // Stopping on conflicts is not a failure: the Conflicts screen takes it from here.
      if (result.exitCode !== 0 && (yield* unmergedStages(root)).size === 0) {
        return yield* fail(root, result.stderr.trim() || "Could not merge.");
      }
      return;
    }
    case "abort":
      if (!operation) return yield* fail(root, "Nothing to abort.");
      yield* run(root, [operation, "--abort"]);
      return;
    case "continue": {
      if (!operation) return yield* fail(root, "Nothing to continue.");
      if ((yield* unmergedStages(root)).size > 0) {
        return yield* fail(root, "Resolve every file first.");
      }
      const check = yield* execute(root, ["diff", "--cached", "--check"], {
        allowNonZeroExit: true,
        maxOutputBytes: MAX_FILE_BYTES,
        appendTruncationMarker: true,
      });
      if (check.stdout.includes("leftover conflict marker")) {
        return yield* fail(root, "A staged file still holds conflict markers.");
      }
      const result = yield* execute(
        root,
        operation === "merge" ? ["commit", "--no-edit"] : [operation, "--continue"],
        {
          env: { GIT_EDITOR: "true" },
          allowNonZeroExit: true,
          timeoutMs: CONTINUE_TIMEOUT_MS,
        },
      );
      // A rebase stops again at the next commit that conflicts, which is not a failure.
      if (result.exitCode !== 0 && (yield* unmergedStages(root)).size === 0) {
        return yield* fail(root, result.stderr.trim() || `Could not continue the ${operation}.`);
      }
      return;
    }
  }
});
