import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { gitWorkspaceEnvironment } from "../../state/gitWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { DiffText } from "./DiffText";
import { FileTree } from "./FileTree";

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
  // Picking a file reads its patch. Keeping the last answer on screen stops the page from
  // shrinking, which would throw the scroll position to the top.
  const [last, setLast] = useState(diff.data);
  if (diff.data && diff.data !== last) setLast(diff.data);
  const data = diff.data ?? last;
  const reading = picked !== null && diff.data?.path !== picked;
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
          <div className="flex w-72 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-mk-line p-1.5">
            <FileTree
              files={data.files}
              selected={picked ?? data.path ?? undefined}
              renderFile={(file, name) => (
                <>
                  <button
                    type="button"
                    aria-pressed={file.path === (picked ?? data.path)}
                    onClick={() => setPicked(file.path)}
                    className="min-w-0 flex-1 cursor-pointer break-all text-left font-mk-mono text-mk-12"
                  >
                    {name}
                  </button>
                  <span className="font-mk-mono text-mk-11 text-mk-green">+{file.additions}</span>
                  <span className="font-mk-mono text-mk-11 text-mk-red">−{file.deletions}</span>
                </>
              )}
            />
          </div>
          <div className={cn("min-w-0 flex-1 overflow-auto", reading && "opacity-50")}>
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
