import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { agentSessionImport, agentSessionScan } from "../state/agentSessions";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";

/** Brings the Claude Code, Codex and Pi conversations of one project or group in as threads. */
export function useImportProjectHistory() {
  const gt = useGT();
  const importThreads = useAtomCommand(agentSessionImport, { reportFailure: false });
  const rescan = useAtomQueryRunner(agentSessionScan, { refresh: true, reportFailure: false });
  return async (
    members: ReadonlyArray<{ environmentId: EnvironmentId; id: ProjectId }>,
    /** Set when the user asked for the import, so finding nothing still gets an answer. */
    { announceNone = false } = {},
  ) => {
    let imported = 0;
    // A flag, not a count: checkouts can share a chat, so their skip counts would double up.
    let failed = false;
    for (const environmentId of new Set(members.map((member) => member.environmentId))) {
      // The server imports from its last scan, which can predate the newest sessions.
      const scan = await rescan({ environmentId, input: {} });
      // Any failure, an interrupted one too, may have left chats unimported or partly imported.
      if (scan._tag === "Failure") {
        failed = true;
        continue;
      }
      // The scan lists a linked worktree's chats under its main checkout; importing listed
      // checkouts first puts new shared chats there.
      const listed = new Set(scan.value.candidates.map((candidate) => candidate.projectId));
      const checkouts = members
        .filter((member) => member.environmentId === environmentId)
        .toSorted((a, b) => Number(listed.has(b.id)) - Number(listed.has(a.id)));
      // Only the checkout that owns a deleted chat can bring it back, so one that ran earlier
      // skips it. Ask checkouts that skipped once more after the others have run.
      let pending = checkouts.map((member) => member.id);
      for (let pass = 0; pass < (checkouts.length > 1 ? 2 : 1) && pending.length > 0; pass++) {
        const skipped = [];
        for (const projectId of pending) {
          const result = await importThreads({ environmentId, input: { projectId } });
          if (result._tag === "Failure") {
            failed = true;
            continue;
          }
          imported += result.value.importedCount;
          if (result.value.skippedCount > 0) skipped.push(projectId);
        }
        pending = skipped;
      }
      if (pending.length > 0) failed = true;
    }

    if (imported > 0) {
      toastManager.add({
        type: failed ? "warning" : "success",
        title: failed
          ? gt`${plural(
              { count: imported },
              {
                one: part`Imported ${{ count: imported }} thread. Some thread history could not be imported.`,
                other: part`Imported ${{ count: imported }} threads. Some thread history could not be imported.`,
              },
            )}`
          : gt`${plural(
              { count: imported },
              {
                one: part`Imported ${{ count: imported }} thread`,
                other: part`Imported ${{ count: imported }} threads`,
              },
            )}`,
      });
    } else if (failed) {
      toastManager.add({ type: "warning", title: gt`Could not import thread history.` });
    } else if (announceNone) {
      toastManager.add({ type: "success", title: gt`No new chats to import` });
    }
  };
}
