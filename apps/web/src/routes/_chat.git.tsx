import { createFileRoute } from "@tanstack/react-router";

import { GitWorkspacePage } from "../components/git/GitWorkspacePage";
import type { GitSearch } from "../components/git/gitScreens";

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export const Route = createFileRoute("/_chat/git")({
  validateSearch: (search: Record<string, unknown>): GitSearch => {
    const env = text(search.env);
    const cwd = text(search.cwd);
    const tab = text(search.tab);
    return { ...(env ? { env } : {}), ...(cwd ? { cwd } : {}), ...(tab ? { tab } : {}) };
  },
  component: GitWorkspacePage,
});
