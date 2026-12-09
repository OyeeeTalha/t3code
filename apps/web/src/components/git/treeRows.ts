export type TreeRow<T> =
  | {
      readonly kind: "dir";
      readonly path: string;
      readonly name: string;
      readonly depth: number;
      readonly open: boolean;
      readonly count: number;
    }
  | { readonly kind: "file"; readonly file: T; readonly name: string; readonly depth: number };

interface Folder<T> {
  name: string;
  path: string;
  folders: Map<string, Folder<T>>;
  files: Array<{ name: string; file: T }>;
  count: number;
}

const folder = <T>(name: string, path: string): Folder<T> => ({
  name,
  path,
  folders: new Map(),
  files: [],
  count: 0,
});

/** Files as an indented tree, folders first. A folder holding only one folder joins it: `a/b/c`. */
export function treeRows<T extends { readonly path: string }>(
  files: ReadonlyArray<T>,
  collapsed: ReadonlySet<string>,
): TreeRow<T>[] {
  const root = folder<T>("", "");
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts.pop() ?? file.path;
    let at = root;
    at.count += 1;
    for (const part of parts) {
      const path = at.path === "" ? part : `${at.path}/${part}`;
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = folder<T>(part, path)));
      next.count += 1;
      at = next;
    }
    at.files.push({ name, file });
  }

  const rows: TreeRow<T>[] = [];
  const walk = (parent: Folder<T>, depth: number) => {
    for (const child of [...parent.folders.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      let shown = child;
      let name = child.name;
      while (shown.files.length === 0 && shown.folders.size === 1) {
        shown = shown.folders.values().next().value!;
        name = `${name}/${shown.name}`;
      }
      const open = !collapsed.has(shown.path);
      rows.push({ kind: "dir", path: shown.path, name, depth, open, count: shown.count });
      if (open) walk(shown, depth + 1);
    }
    for (const { name, file } of [...parent.files].sort((a, b) => a.name.localeCompare(b.name))) {
      rows.push({ kind: "file", file, name, depth });
    }
  };
  walk(root, 0);
  return rows;
}
