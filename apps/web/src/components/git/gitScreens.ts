import type { ClientSettings } from "@t3tools/contracts";
import { msg } from "gt-react";

/** The workspace's tabs. Each has its own off switch under Settings > Fork features. */
export const GIT_SCREENS = [
  { tab: "history", setting: "gitHistory", label: msg("History") },
  { tab: "changes", setting: "gitChanges", label: msg("Changes") },
  { tab: "conflicts", setting: "gitConflicts", label: msg("Conflicts") },
  { tab: "newPr", setting: "gitCreatePr", label: msg("New PR") },
] as const satisfies ReadonlyArray<{
  tab: string;
  setting: keyof ClientSettings;
  label: string;
}>;

export type GitTab = (typeof GIT_SCREENS)[number]["tab"];

export interface GitSearch {
  readonly env?: string;
  readonly cwd?: string;
  readonly tab?: string;
}

export const enabledGitScreens = (settings: ClientSettings) =>
  GIT_SCREENS.filter((screen) => settings[screen.setting]);
