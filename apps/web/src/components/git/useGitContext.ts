import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjects, useThreadShells } from "../../state/entities";

/** The project and threads behind the checkout the workspace shows. */
export function useGitContext(environmentId: EnvironmentId, cwd: string) {
  const projects = useProjects();
  const threads = useThreadShells().filter((thread) => thread.environmentId === environmentId);
  const newThread = useNewThreadHandler();
  const worktreeThread = threads.find((thread) => thread.worktreePath === cwd);
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === environmentId &&
      (candidate.workspaceRoot === cwd || candidate.id === worktreeThread?.projectId),
  );
  return {
    threads,
    project,
    /** Opens a new thread on this checkout with the request typed in, ready to send. */
    askInThread: project
      ? (prompt: string) =>
          void newThread(scopeProjectRef(environmentId, project.id), {
            prompt,
            ...(project.workspaceRoot === cwd
              ? {}
              : { worktreePath: cwd, envMode: "worktree" as const }),
          })
      : null,
  };
}
