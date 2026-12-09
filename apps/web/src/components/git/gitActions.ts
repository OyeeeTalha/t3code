import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import { readLocalApi } from "../../localApi";
import { toastManager } from "../ui/toast";

/** True when the command worked; otherwise says why under `title`. */
export function reportGitResult(result: AtomCommandResult<unknown, unknown>, title: string) {
  if (result._tag !== "Failure") return true;
  if (!isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title,
      description: error instanceof Error ? error.message : String(error),
    });
  }
  return false;
}

export async function confirmGitAction(message: string): Promise<boolean> {
  const api = readLocalApi();
  return api ? api.dialogs.confirm(message) : window.confirm(message);
}
