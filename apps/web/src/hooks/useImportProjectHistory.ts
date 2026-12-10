import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { agentSessionImport, agentSessionScan } from "../state/agentSessions";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";

/** Brings a newly added project's Claude Code, Codex and Pi conversations in as threads. */
export function useImportProjectHistory() {
  const gt = useGT();
  const importThreads = useAtomCommand(agentSessionImport, { reportFailure: false });
  const rescan = useAtomQueryRunner(agentSessionScan, { refresh: true, reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    projectId: ProjectId,
    /** Set when the user asked for the import, so finding nothing still gets an answer. */
    { announceNone = false } = {},
  ) => {
    // The server imports from its last scan, which can predate the newest sessions.
    await rescan({ environmentId, input: {} });
    const result = await importThreads({ environmentId, input: { projectId } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({ type: "warning", title: gt`Could not import thread history.` });
      }
      return;
    }
    const { importedCount, skippedCount } = result.value;
    if (announceNone && importedCount === 0 && skippedCount === 0) {
      toastManager.add({ type: "success", title: gt`No new chats to import` });
    }
    if (importedCount > 0) {
      toastManager.add({
        type: "success",
        title: gt`${plural(
          { count: importedCount },
          {
            one: part`Imported ${{ count: importedCount }} thread`,
            other: part`Imported ${{ count: importedCount }} threads`,
          },
        )}`,
      });
    }
    if (skippedCount > 0) {
      toastManager.add({
        type: "warning",
        title: gt`${plural(
          { count: skippedCount },
          {
            one: part`${{ count: skippedCount }} thread could not be imported.`,
            other: part`${{ count: skippedCount }} threads could not be imported.`,
          },
        )}`,
      });
    }
  };
}
