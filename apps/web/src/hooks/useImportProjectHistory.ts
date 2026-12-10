import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { agentSessionImport } from "../state/agentSessions";
import { useAtomCommand } from "../state/use-atom-command";

/** Brings a newly added project's Claude Code, Codex and Pi conversations in as threads. */
export function useImportProjectHistory() {
  const gt = useGT();
  const importThreads = useAtomCommand(agentSessionImport, { reportFailure: false });
  return async (environmentId: EnvironmentId, projectId: ProjectId) => {
    const result = await importThreads({ environmentId, input: { projectId } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({ type: "warning", title: gt`Could not import thread history.` });
      }
      return;
    }
    const { importedCount, skippedCount } = result.value;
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
