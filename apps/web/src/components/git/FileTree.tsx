import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { treeRows } from "./treeRows";

/** Files grouped under folders that open and close. `renderFile` fills a file's row. */
export function FileTree<T extends { readonly path: string }>({
  files,
  selected,
  renderFile,
}: {
  readonly files: ReadonlyArray<T>;
  readonly selected: string | undefined;
  readonly renderFile: (file: T, name: string) => ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  return treeRows(files, collapsed).map((row) => {
    const indent = { paddingLeft: `${row.depth * 14 + 6}px` };
    if (row.kind === "file") {
      return (
        <div
          key={row.file.path}
          style={{ paddingLeft: `${row.depth * 14 + 26}px` }}
          className={cn(
            "flex items-center gap-2 rounded-mk-7 py-1.5 pr-2",
            row.file.path === selected && "bg-mk-selected",
          )}
        >
          {renderFile(row.file, row.name)}
        </div>
      );
    }
    const Chevron = row.open ? ChevronDownIcon : ChevronRightIcon;
    return (
      <button
        key={`dir:${row.path}`}
        type="button"
        aria-expanded={row.open}
        onClick={() => toggle(row.path)}
        style={indent}
        className="flex cursor-pointer items-center gap-1.5 rounded-mk-7 py-1.5 pr-2 text-left text-mk-muted"
      >
        <Chevron aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mk-mono text-mk-12">{row.name}</span>
        <span className="font-mk-mono text-mk-11">{row.count}</span>
      </button>
    );
  });
}
