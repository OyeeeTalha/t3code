import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createGitWorkspaceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    overview: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:overview",
      tag: WS_METHODS.gitWorkspaceOverview,
      staleTimeMs: 2_000,
    }),
    log: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:log",
      tag: WS_METHODS.gitWorkspaceLog,
      staleTimeMs: 2_000,
    }),
    commit: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:commit",
      tag: WS_METHODS.gitWorkspaceCommit,
      staleTimeMs: 60_000,
    }),
    checks: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:checks",
      tag: WS_METHODS.gitWorkspaceChecks,
      staleTimeMs: 30_000,
    }),
    changes: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:changes",
      tag: WS_METHODS.gitWorkspaceChanges,
      staleTimeMs: 2_000,
    }),
    fileDiff: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:file-diff",
      tag: WS_METHODS.gitWorkspaceFileDiff,
      staleTimeMs: 2_000,
    }),
    conflicts: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:conflicts",
      tag: WS_METHODS.gitWorkspaceConflicts,
      staleTimeMs: 2_000,
    }),
    conflictFile: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:conflict-file",
      tag: WS_METHODS.gitWorkspaceConflictFile,
      staleTimeMs: 2_000,
    }),
    prDraft: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:pr-draft",
      tag: WS_METHODS.gitWorkspacePrDraft,
      staleTimeMs: 10_000,
    }),
    writePr: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:git-workspace:write-pr",
      tag: WS_METHODS.gitWorkspaceWritePr,
    }),
    createPr: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:git-workspace:create-pr",
      tag: WS_METHODS.gitWorkspaceCreatePr,
    }),
    agentFiles: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:agent-files",
      tag: WS_METHODS.gitWorkspaceAgentFiles,
      staleTimeMs: 30_000,
    }),
    checkLog: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:check-log",
      tag: WS_METHODS.gitWorkspaceCheckLog,
      staleTimeMs: 60_000,
    }),
    branchDiff: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:git-workspace:branch-diff",
      tag: WS_METHODS.gitWorkspaceBranchDiff,
      staleTimeMs: 10_000,
    }),
    suggestCommit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:git-workspace:suggest-commit",
      tag: WS_METHODS.gitWorkspaceSuggestCommit,
    }),
    run: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:git-workspace:run",
      tag: WS_METHODS.gitWorkspaceRun,
    }),
  };
}
