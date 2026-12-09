import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { DiffText } from "./DiffText";

/** What the pull request would change: the files against `base`, and one file's diff. */
export function GitBranchDiff({
  environmentId,
  cwd,
  base,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly base: string;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<string | null>(null);
  const diff = useEnvironmentQuery(
    gitWorkspaceEnvironment.branchDiff({
      environmentId,
      input: { cwd, base, ...(picked ? { path: picked } : {}) },
    }),
  );
  const data = diff.data;
  if (diff.error) return <p className="text-mk-red">{diff.error}</p>;
  if (data && data.files.length === 0) return null;

  return (
    <section
      aria-label={gt`Changes`}
      className="shrink-0 overflow-hidden rounded-mk-12 border border-mk-line-2 bg-mk-bg"
    >
      <h3 className="border-b border-mk-line bg-mk-card px-3 py-2 text-mk-11 font-medium tracking-mk text-mk-muted uppercase">
        {data ? gt`Changes · ${{ count: data.files.length }} files` : gt`Changes`}
      </h3>
      {data ? (
        <div className="flex max-h-120 min-h-0">
          <div className="flex w-64 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-mk-line p-1.5">
            {data.files.slice(0, 200).map((file) => (
              <button
                key={file.path}
                type="button"
                aria-pressed={file.path === data.path}
                onClick={() => setPicked(file.path)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-mk-7 px-2 py-1.5 text-left",
                  file.path === data.path && "bg-mk-selected",
                )}
              >
                <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-12">{file.path}</span>
                <span className="font-mk-mono text-mk-11 text-mk-green">+{file.additions}</span>
                <span className="font-mk-mono text-mk-11 text-mk-red">−{file.deletions}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 flex-1 overflow-auto">
            <div className="truncate border-b border-mk-line bg-mk-card px-3 py-2 font-mk-mono text-mk-11 text-mk-muted">
              {data.path}
            </div>
            {data.patch ? (
              <DiffText patch={data.patch} />
            ) : (
              <p className="p-3 text-mk-muted">{gt`No text changes to show for this file`}</p>
            )}
          </div>
        </div>
      ) : (
        <p className="p-3 text-mk-muted">{gt`Loading changes`}</p>
      )}
    </section>
  );
}
