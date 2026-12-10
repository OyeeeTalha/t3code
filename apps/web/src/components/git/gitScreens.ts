import type { ClientSettings, EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";

export interface GitScreenProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

/** The workspace's screens. Each has its own off switch under Settings > Fork features. */
const GIT_SCREENS = [
  { tab: "history", setting: "gitHistory", label: msg("History") },
  { tab: "changes", setting: "gitChanges", label: msg("Changes") },
  { tab: "conflicts", setting: "gitConflicts", label: msg("Conflicts") },
  { tab: "pulls", setting: "gitPullRequests", label: msg("Pull requests") },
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
  /** The pull request the review tab opens on. */
  readonly pr?: number;
}

export const enabledGitScreens = (settings: ClientSettings) =>
  GIT_SCREENS.filter((screen) => settings[screen.setting]);
