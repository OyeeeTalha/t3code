import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** The fork's Git workspace screens. Every call names the checkout it reads or changes. */

const Sha = Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,64}$/));
const GitWorkspaceCwdFields = { cwd: TrimmedNonEmptyString };
/** Relative to the repository root. Not trimmed: spaces are part of a file name. */
const RepositoryPath = Schema.String.check(Schema.isNonEmpty());
const RepositoryPaths = Schema.Array(RepositoryPath).check(Schema.isNonEmpty());

export const GitWorkspaceInput = Schema.Struct(GitWorkspaceCwdFields);
export type GitWorkspaceInput = typeof GitWorkspaceInput.Type;

export const GitWorkspaceBranch = Schema.Struct({
  name: Schema.String,
  current: Schema.Boolean,
  /** Such as `origin/main`; empty when the branch tracks nothing. */
  upstream: Schema.String,
  ahead: NonNegativeInt,
  behind: NonNegativeInt,
  author: Schema.String,
  subject: Schema.String,
});
export type GitWorkspaceBranch = typeof GitWorkspaceBranch.Type;

export const GitWorkspaceOverview = Schema.Struct({
  repository: Schema.String,
  /** Null on a detached HEAD. */
  branch: Schema.NullOr(Schema.String),
  ahead: NonNegativeInt,
  behind: NonNegativeInt,
  fetchedAt: Schema.NullOr(Schema.String),
  changedFiles: NonNegativeInt,
  branches: Schema.Array(GitWorkspaceBranch),
  /** Remote-tracking branches, such as `origin/main`. */
  remoteBranches: Schema.Array(Schema.String),
  /** Files left unmerged. */
  conflicts: NonNegativeInt,
  worktrees: Schema.Array(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }),
  ),
  stashes: Schema.Array(
    Schema.Struct({ sha: Schema.String, subject: Schema.String, at: Schema.String }),
  ),
  tags: Schema.Array(Schema.String),
});
export type GitWorkspaceOverview = typeof GitWorkspaceOverview.Type;

export const GitWorkspaceLogInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  limit: NonNegativeInt.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  search: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type GitWorkspaceLogInput = typeof GitWorkspaceLogInput.Type;

export const GitWorkspaceCommitSummary = Schema.Struct({
  sha: Sha,
  parents: Schema.Array(Sha),
  /** Decorations as `git log` writes them, such as `HEAD`, `main` or `tag: v1`. */
  refs: Schema.Array(Schema.String),
  author: Schema.String,
  authoredAt: Schema.String,
  subject: Schema.String,
  /** The coding agent named in a co-author trailer. */
  agent: Schema.NullOr(Schema.String),
  mine: Schema.Boolean,
  onBranch: Schema.Boolean,
});
export type GitWorkspaceCommitSummary = typeof GitWorkspaceCommitSummary.Type;

export const GitWorkspaceLog = Schema.Struct({
  commits: Schema.Array(GitWorkspaceCommitSummary),
  hasMore: Schema.Boolean,
});
export type GitWorkspaceLog = typeof GitWorkspaceLog.Type;

export const GitWorkspaceCommitInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  sha: Sha,
  /** The file whose patch to return; the first changed file when omitted. */
  path: Schema.optionalKey(Schema.String),
});
export type GitWorkspaceCommitInput = typeof GitWorkspaceCommitInput.Type;

export const GitWorkspaceFileStat = Schema.Struct({
  path: Schema.String,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
});
export type GitWorkspaceFileStat = typeof GitWorkspaceFileStat.Type;

export const GitWorkspaceCommit = Schema.Struct({
  sha: Sha,
  author: Schema.String,
  authoredAt: Schema.String,
  subject: Schema.String,
  body: Schema.String,
  agent: Schema.NullOr(Schema.String),
  /** Local branches that contain the commit, for finding the thread that wrote it. */
  branches: Schema.Array(Schema.String),
  files: Schema.Array(GitWorkspaceFileStat),
  path: Schema.NullOr(Schema.String),
  patch: Schema.String,
});
export type GitWorkspaceCommit = typeof GitWorkspaceCommit.Type;

export const GitWorkspaceConflictSide = Schema.Literals(["mine", "theirs"]);
export type GitWorkspaceConflictSide = typeof GitWorkspaceConflictSide.Type;

export const GitWorkspaceAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("fetch") }),
  Schema.Struct({ kind: Schema.Literal("checkout"), sha: Sha }),
  Schema.Struct({ kind: Schema.Literal("cherryPick"), sha: Sha }),
  Schema.Struct({ kind: Schema.Literal("revert"), sha: Sha }),
  Schema.Struct({ kind: Schema.Literal("stage"), paths: RepositoryPaths }),
  Schema.Struct({ kind: Schema.Literal("unstage"), paths: RepositoryPaths }),
  /** Takes files back to the last commit; a file the last commit lacks is deleted. */
  Schema.Struct({ kind: Schema.Literal("discard"), paths: RepositoryPaths }),
  /** Deletes files from the working tree, leaving the deletion unstaged. */
  Schema.Struct({ kind: Schema.Literal("deleteFiles"), paths: RepositoryPaths }),
  /** Stashes these files, or every change, untracked files included. */
  Schema.Struct({
    kind: Schema.Literal("stash"),
    message: Schema.String,
    paths: Schema.optionalKey(RepositoryPaths),
  }),
  /** A stash is named by its commit, so a newer stash cannot shift it; `pop` also drops it. */
  Schema.Struct({ kind: Schema.Literal("applyStash"), sha: Sha, pop: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("dropStash"), sha: Sha }),
  Schema.Struct({
    kind: Schema.Literal("reset"),
    sha: Sha,
    mode: Schema.Literals(["soft", "mixed", "hard"]),
  }),
  /** Takes the last commit back into staged changes. */
  Schema.Struct({ kind: Schema.Literal("undoCommit") }),
  /** Creates a branch at `sha`, or at HEAD, and switches to it. */
  Schema.Struct({
    kind: Schema.Literal("createBranch"),
    name: TrimmedNonEmptyString,
    sha: Schema.optionalKey(Sha),
  }),
  /** One hunk of a file's diff, applied to the index or taken out of the working tree. */
  Schema.Struct({
    kind: Schema.Literal("applyPatch"),
    patch: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1_000_000)),
    target: Schema.Literals(["stage", "unstage", "discard"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("commit"),
    subject: TrimmedNonEmptyString,
    body: Schema.String,
    amend: Schema.Boolean,
    signoff: Schema.Boolean,
  }),
  /** Writes the merged text and stages it, unless the file no longer reads `expected`. */
  Schema.Struct({
    kind: Schema.Literal("resolveFile"),
    path: RepositoryPath,
    expected: Schema.String,
    content: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("takeSide"),
    path: RepositoryPath,
    side: GitWorkspaceConflictSide,
  }),
  /** Puts a resolved file back into conflict. */
  Schema.Struct({ kind: Schema.Literal("reopenFile"), path: RepositoryPath }),
  Schema.Struct({ kind: Schema.Literal("continue") }),
  Schema.Struct({ kind: Schema.Literal("abort") }),
  /** A pull that merges, for a branch a fast-forward pull cannot update. */
  Schema.Struct({ kind: Schema.Literal("mergePull") }),
  /** Merges another branch into the checked out one, fetching it first when it is remote. */
  Schema.Struct({
    kind: Schema.Literal("merge"),
    ref: Schema.String.check(Schema.isPattern(/^refs\/(heads|remotes)\/./)),
    rebase: Schema.optionalKey(Schema.Boolean),
    noFastForward: Schema.optionalKey(Schema.Boolean),
    /** Leaves the merge staged for the user to commit. */
    noCommit: Schema.optionalKey(Schema.Boolean),
    /** Lists the merged commits in the merge message. */
    log: Schema.optionalKey(Schema.Boolean),
  }),
  /** `force` also deletes a branch holding commits that are merged nowhere. */
  Schema.Struct({
    kind: Schema.Literal("deleteBranch"),
    name: TrimmedNonEmptyString,
    force: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("deleteRemoteBranch"),
    ref: Schema.String.check(Schema.isPattern(/^refs\/remotes\/[^/]+\/./)),
  }),
  /** Fast-forwards a branch that is not checked out from its upstream. */
  Schema.Struct({ kind: Schema.Literal("updateBranch"), name: TrimmedNonEmptyString }),
]);
export type GitWorkspaceAction = typeof GitWorkspaceAction.Type;

export const GitWorkspaceActionInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  action: GitWorkspaceAction,
});
export type GitWorkspaceActionInput = typeof GitWorkspaceActionInput.Type;

export const GitWorkspaceChecksInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  shas: Schema.Array(Sha).check(Schema.isMaxLength(100)),
});
export type GitWorkspaceChecksInput = typeof GitWorkspaceChecksInput.Type;

export const GitWorkspaceCheck = Schema.Struct({
  name: Schema.String,
  state: Schema.Literals(["success", "failure", "pending"]),
  seconds: Schema.NullOr(NonNegativeInt),
});
export type GitWorkspaceCheck = typeof GitWorkspaceCheck.Type;

/** Commits without CI, and every commit of a repository GitHub does not host, are left out. */
export const GitWorkspaceChecks = Schema.Struct({
  commits: Schema.Array(Schema.Struct({ sha: Sha, checks: Schema.Array(GitWorkspaceCheck) })),
});
export type GitWorkspaceChecks = typeof GitWorkspaceChecks.Type;

export const GitWorkspaceChange = Schema.Struct({
  path: Schema.String,
  /** Git's status letter. `U` is an unresolved conflict. */
  status: Schema.Literals(["M", "A", "D", "T", "U"]),
  untracked: Schema.Boolean,
  /** Null for a binary file or one that was not counted. */
  additions: Schema.NullOr(NonNegativeInt),
  deletions: Schema.NullOr(NonNegativeInt),
});
export type GitWorkspaceChange = typeof GitWorkspaceChange.Type;

export const GitWorkspaceChanges = Schema.Struct({
  repository: Schema.String,
  branch: Schema.NullOr(Schema.String),
  staged: Schema.Array(GitWorkspaceChange),
  unstaged: Schema.Array(GitWorkspaceChange),
  lastCommit: Schema.NullOr(
    Schema.Struct({
      sha: Schema.String,
      subject: Schema.String,
      body: Schema.String,
      authoredAt: Schema.String,
    }),
  ),
});
export type GitWorkspaceChanges = typeof GitWorkspaceChanges.Type;

export const GitWorkspaceFileDiffInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  path: RepositoryPath,
  source: Schema.Literals(["staged", "unstaged", "untracked"]),
});
export type GitWorkspaceFileDiffInput = typeof GitWorkspaceFileDiffInput.Type;

export const GitWorkspaceFileDiff = Schema.Struct({
  patch: Schema.String,
  /** The patch was cut off, so none of its hunks may be applied. */
  truncated: Schema.Boolean,
});
export type GitWorkspaceFileDiff = typeof GitWorkspaceFileDiff.Type;

export const GitWorkspaceCommitStyle = Schema.Literals(["conventional", "plain", "detailed"]);
export type GitWorkspaceCommitStyle = typeof GitWorkspaceCommitStyle.Type;

export const GitWorkspaceSuggestCommitInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  style: GitWorkspaceCommitStyle,
});
export type GitWorkspaceSuggestCommitInput = typeof GitWorkspaceSuggestCommitInput.Type;

export const GitWorkspaceCommitMessage = Schema.Struct({
  subject: Schema.String,
  body: Schema.String,
});
export type GitWorkspaceCommitMessage = typeof GitWorkspaceCommitMessage.Type;

export const GitWorkspaceOperation = Schema.Literals(["merge", "rebase", "cherry-pick", "revert"]);
export type GitWorkspaceOperation = typeof GitWorkspaceOperation.Type;

export const GitWorkspaceConflicts = Schema.Struct({
  repository: Schema.String,
  /** Null when files conflict outside an operation, such as after a stash. */
  operation: Schema.NullOr(GitWorkspaceOperation),
  source: Schema.String,
  target: Schema.String,
  /** True while Git's two sides are the other way round from yours and theirs. */
  swapped: Schema.Boolean,
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      resolved: Schema.Boolean,
      conflicts: NonNegativeInt,
    }),
  ),
  /** Files the operation merged without help. */
  clean: NonNegativeInt,
});
export type GitWorkspaceConflicts = typeof GitWorkspaceConflicts.Type;

export const GitWorkspaceConflictFileInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  path: RepositoryPath,
});
export type GitWorkspaceConflictFileInput = typeof GitWorkspaceConflictFileInput.Type;

const GitWorkspaceSideCommit = Schema.NullOr(
  Schema.Struct({
    sha: Schema.String,
    author: Schema.String,
    mine: Schema.Boolean,
    agent: Schema.NullOr(Schema.String),
  }),
);

export const GitWorkspaceConflictFile = Schema.Struct({
  /** The working file with Git's markers. Null when it cannot be merged as text. */
  content: Schema.NullOr(Schema.String),
  mine: GitWorkspaceSideCommit,
  theirs: GitWorkspaceSideCommit,
});
export type GitWorkspaceConflictFile = typeof GitWorkspaceConflictFile.Type;

export const GitWorkspacePrDraftInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  /** A branch name on the remote. Omit for the repository's default branch. */
  base: Schema.optional(TrimmedNonEmptyString),
});
export type GitWorkspacePrDraftInput = typeof GitWorkspacePrDraftInput.Type;

export const GitWorkspacePrDraft = Schema.Struct({
  repository: Schema.String,
  branch: Schema.NullOr(Schema.String),
  base: Schema.String,
  bases: Schema.Array(Schema.String),
  commits: Schema.Array(Schema.Struct({ sha: Schema.String, subject: Schema.String })),
  files: NonNegativeInt,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
  agents: Schema.Array(Schema.String),
  /** Null when Git could not try the merge. */
  canMerge: Schema.NullOr(Schema.Boolean),
  hasTemplate: Schema.Boolean,
  /** Empty off GitHub or without a signed-in `gh`. */
  reviewers: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.Struct({ name: Schema.String, color: Schema.String })),
});
export type GitWorkspacePrDraft = typeof GitWorkspacePrDraft.Type;

export const GitWorkspacePrSection = Schema.Literals([
  "summary",
  "changes",
  "testing",
  "screenshots",
  "risks",
  "rollout",
  "checklist",
]);
export type GitWorkspacePrSection = typeof GitWorkspacePrSection.Type;

export const GitWorkspaceWritePrInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  base: TrimmedNonEmptyString,
  threadId: Schema.optional(ThreadId),
  sections: Schema.Array(GitWorkspacePrSection).check(Schema.isNonEmpty()),
  length: Schema.Literals(["short", "normal", "detailed"]),
  useCommits: Schema.Boolean,
  useDiff: Schema.Boolean,
  useTemplate: Schema.Boolean,
  /** An issue the description should close. */
  issue: Schema.optional(PositiveInt),
  /** Edit the description already written instead of writing a new one. */
  revise: Schema.optional(
    Schema.Struct({
      title: Schema.String,
      body: Schema.String.check(Schema.isMaxLength(15_000)),
      request: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
    }),
  ),
});
export type GitWorkspaceWritePrInput = typeof GitWorkspaceWritePrInput.Type;

export const GitWorkspacePrContent = Schema.Struct({ title: Schema.String, body: Schema.String });
export type GitWorkspacePrContent = typeof GitWorkspacePrContent.Type;

export const GitWorkspaceCreatePrInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  projectId: ProjectId,
  base: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  body: Schema.String,
  draft: Schema.Boolean,
  labels: Schema.Array(TrimmedNonEmptyString),
  reviewers: Schema.Array(
    TrimmedNonEmptyString.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]*$/)),
  ),
});
export type GitWorkspaceCreatePrInput = typeof GitWorkspaceCreatePrInput.Type;

export const GitWorkspaceCreatedPr = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  number: Schema.NullOr(PositiveInt),
  existing: Schema.Boolean,
  /** What was asked for and could not be done; the pull request is open anyway. */
  missed: Schema.Array(Schema.Literals(["draft", "labels", "reviewers"])),
});
export type GitWorkspaceCreatedPr = typeof GitWorkspaceCreatedPr.Type;

export const GitWorkspaceAgentFilesInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  /** Branch names on the `origin` remote. */
  base: TrimmedNonEmptyString,
  head: TrimmedNonEmptyString,
});
export type GitWorkspaceAgentFilesInput = typeof GitWorkspaceAgentFilesInput.Type;

export const GitWorkspaceAgentFiles = Schema.Struct({ paths: Schema.Array(Schema.String) });
export type GitWorkspaceAgentFiles = typeof GitWorkspaceAgentFiles.Type;

export const GitWorkspaceCheckLogInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  url: TrimmedNonEmptyString,
});
export type GitWorkspaceCheckLogInput = typeof GitWorkspaceCheckLogInput.Type;

/** The end of a failed job's log. Empty when the host does not give one. */
export const GitWorkspaceCheckLog = Schema.Struct({ log: Schema.String });
export type GitWorkspaceCheckLog = typeof GitWorkspaceCheckLog.Type;

export const GitWorkspaceBranchDiffInput = Schema.Struct({
  ...GitWorkspaceCwdFields,
  base: TrimmedNonEmptyString,
  path: Schema.optionalKey(Schema.String),
});
export type GitWorkspaceBranchDiffInput = typeof GitWorkspaceBranchDiffInput.Type;

/** What a pull request from the checked out branch into `base` would change. */
export const GitWorkspaceBranchDiff = Schema.Struct({
  files: Schema.Array(GitWorkspaceFileStat),
  path: Schema.NullOr(Schema.String),
  patch: Schema.String,
});
export type GitWorkspaceBranchDiff = typeof GitWorkspaceBranchDiff.Type;
