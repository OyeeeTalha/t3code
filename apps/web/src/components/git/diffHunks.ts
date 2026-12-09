export interface DiffLine {
  readonly sign: " " | "+" | "-";
  readonly oldNumber: number | null;
  readonly newNumber: number | null;
  readonly text: string;
}

export interface DiffHunk {
  readonly head: string;
  readonly newStart: number;
  readonly lines: ReadonlyArray<DiffLine>;
  /** A patch holding only this hunk, ready for `git apply`. */
  readonly patch: string;
}

export function parseHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  // Each file section starts at "diff --git"; its lines before the first "@@" head every hunk.
  for (const section of patch.split(/^(?=diff --git )/m)) {
    const [header = "", ...bodies] = section.split(/^(?=@@ )/m);
    for (const body of bodies) {
      const [head = "", ...rest] = body.replace(/\n$/, "").split("\n");
      const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(head);
      if (!range) continue;
      let oldNumber = Number(range[1]);
      let newNumber = Number(range[2]);
      const lines = rest.flatMap((line): DiffLine[] => {
        const sign = line[0];
        if (sign !== " " && sign !== "+" && sign !== "-") return [];
        return [
          {
            sign,
            oldNumber: sign === "+" ? null : oldNumber++,
            newNumber: sign === "-" ? null : newNumber++,
            text: line.slice(1),
          },
        ];
      });
      hunks.push({
        head,
        newStart: Number(range[2]),
        lines,
        patch: `${header}${body.endsWith("\n") ? body : `${body}\n`}`,
      });
    }
  }
  return hunks;
}

/** Side by side rows: a run of removals sits beside the run of additions that replaced it. */
export function splitRows(lines: ReadonlyArray<DiffLine>) {
  const rows: Array<{ left: DiffLine | null; right: DiffLine | null }> = [];
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      rows.push({ left: removed[index] ?? null, right: added[index] ?? null });
    }
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.sign === "-") removed.push(line);
    else if (line.sign === "+") added.push(line);
    else {
      flush();
      rows.push({ left: line, right: line });
    }
  }
  flush();
  return rows;
}

/** One entry per file of a multi-file patch, named by its new path, or its old one if deleted. */
export function splitPatch(patch: string): Array<{ path: string; patch: string }> {
  return patch.split(/^(?=diff --git )/m).flatMap((section) => {
    const path =
      /^\+\+\+ b\/(.*)$/m.exec(section)?.[1] ??
      /^--- a\/(.*)$/m.exec(section)?.[1] ??
      /^diff --git a\/.* b\/(.*)$/m.exec(section)?.[1];
    return path === undefined ? [] : [{ path: path.replace(/\t$/, ""), patch: section }];
  });
}
