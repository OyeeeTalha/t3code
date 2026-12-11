import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ContextMenuItem } from "@t3tools/contracts";
import type { MouseEvent as ReactMouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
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

/** Opens a menu where the pointer is, for a right-click or a "more" button. */
export async function showGitMenu<T extends string>(
  event: ReactMouseEvent,
  items: ReadonlyArray<ContextMenuItem<T>>,
): Promise<T | null> {
  const api = readLocalApi();
  if (!api) return null;
  event.preventDefault();
  return api.contextMenu.show(
    items,
    { x: event.clientX, y: event.clientY },
    contextMenuSourceOf(event),
  );
}

export function copyGitText(text: string, failedTitle: string) {
  writeTextToClipboard(text).then(undefined, () =>
    toastManager.add({ type: "error", title: failedTitle }),
  );
}
