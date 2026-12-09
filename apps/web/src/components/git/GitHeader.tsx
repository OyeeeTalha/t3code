import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { AppRouteModalClose } from "../AppRouteModal";
import { enabledGitScreens, type GitTab } from "./gitScreens";

export interface GitScreenProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export function GitHeader({
  environmentId,
  cwd,
  tab,
  repository,
  badge,
  children,
}: GitScreenProps & {
  readonly tab: GitTab;
  readonly repository: string;
  /** Extra text beside a tab, such as the number of conflicts left. */
  readonly badge?: ReactNode;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const settings = useClientSettings();
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-mk-rule px-5 py-3">
      <h1 className="text-mk-13 font-semibold">{repository}</h1>
      <nav aria-label={gt`Git sections`} className="flex gap-0.5 rounded-mk-9 bg-mk-chip p-0.75">
        {enabledGitScreens(settings).map((screen) => (
          <Link
            key={screen.tab}
            to="/git"
            search={{ env: environmentId, cwd, tab: screen.tab }}
            replace
            aria-current={screen.tab === tab ? "page" : undefined}
            className={cn(
              "flex h-6.5 items-center gap-1.5 rounded-mk-7 px-3",
              screen.tab === tab ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
            )}
          >
            {m(screen.label)}
            {screen.tab === tab ? badge : null}
          </Link>
        ))}
      </nav>
      {children}
      <span className="ml-auto">
        <AppRouteModalClose />
      </span>
    </header>
  );
}
