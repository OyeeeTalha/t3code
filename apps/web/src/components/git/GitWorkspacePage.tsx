import { useSearch } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { GitChangesScreen } from "./GitChangesScreen";
import { GitConflictsScreen } from "./GitConflictsScreen";
import { GitCreatePrScreen } from "./GitCreatePrScreen";
import { GitHistoryScreen } from "./GitHistoryScreen";
import { GitPullsScreen } from "./GitPullsScreen";
import { enabledGitScreens, type GitScreenProps, type GitTab } from "./gitScreens";
import { GitSidebar, GitToolbar } from "./GitShell";

const SCREENS: Record<GitTab, (props: GitScreenProps) => ReactNode> = {
  history: GitHistoryScreen,
  changes: GitChangesScreen,
  conflicts: GitConflictsScreen,
  pulls: GitPullsScreen,
  newPr: GitCreatePrScreen,
};

export function GitWorkspacePage() {
  const gt = useGT();
  const { env, cwd, tab } = useSearch({ from: "/_chat/git" });
  const screens = useClientSettings(enabledGitScreens);
  const screen = screens.find((candidate) => candidate.tab === tab) ?? screens[0];
  const Screen = screen ? SCREENS[screen.tab] : null;
  return (
    <AppRouteModal label={gt`Git`}>
      <div className="flex min-h-0 flex-1 flex-col bg-mk-code font-mk text-mk-13 leading-[normal] text-mk-fg">
        {screen && Screen && env && cwd ? (
          <div key={`${env}:${cwd}`} className="flex min-h-0 flex-1 flex-col">
            <GitToolbar environmentId={env as EnvironmentId} cwd={cwd} />
            <div className="flex min-h-0 flex-1 max-sm:flex-col">
              <GitSidebar environmentId={env as EnvironmentId} cwd={cwd} tab={screen.tab} />
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <Screen environmentId={env as EnvironmentId} cwd={cwd} />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 p-5">
            <p className="text-mk-muted">
              {screen
                ? gt`Open a thread in a Git project, then open the workspace from the command palette.`
                : gt`The Git workspace is turned off in Settings.`}
            </p>
            <AppRouteModalClose />
          </div>
        )}
      </div>
    </AppRouteModal>
  );
}
