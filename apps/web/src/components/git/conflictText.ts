export interface ConflictBlock {
  /** Position among the file's conflicts. */
  readonly index: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly top: ReadonlyArray<string>;
  readonly bottom: ReadonlyArray<string>;
}

export type ConflictSegment = ReadonlyArray<string> | ConflictBlock;

export const isConflict = (segment: ConflictSegment): segment is ConflictBlock =>
  !Array.isArray(segment);

const isMarker = (line: string, marker: string) =>
  line.startsWith(marker) && (line.length === 7 || line[7] === " " || line[7] === "\r");

/** Splits a file at Git's conflict markers. Lines keep their `\r` so they can be written back. */
export function parseConflicts(content: string): ConflictSegment[] {
  const lines = content.split("\n");
  const segments: ConflictSegment[] = [];
  let text: string[] = [];
  let index = 0;
  for (let start = 0; start < lines.length; start++) {
    const line = lines[start]!;
    if (!isMarker(line, "<<<<<<<")) {
      text.push(line);
      continue;
    }
    const top: string[] = [];
    const bottom: string[] = [];
    let side: "top" | "base" | "bottom" = "top";
    let end = -1;
    for (let next = start + 1; next < lines.length; next++) {
      const current = lines[next]!;
      if (side === "bottom" && isMarker(current, ">>>>>>>")) {
        end = next;
        break;
      }
      // The diff3 style puts the common ancestor between the sides; neither side wants it.
      if (side === "top" && isMarker(current, "|||||||")) side = "base";
      else if (side !== "bottom" && isMarker(current, "=======")) side = "bottom";
      else if (side === "top") top.push(current);
      else if (side === "bottom") bottom.push(current);
    }
    if (end === -1) {
      text.push(line);
      continue;
    }
    segments.push(text, { index: index++, startLine: start + 1, endLine: end + 1, top, bottom });
    text = [];
    start = end;
  }
  segments.push(text);
  return segments;
}

export type ConflictChoice = "mine" | "theirs" | "both" | { readonly text: string };

export function chosenLines(
  block: ConflictBlock,
  choice: ConflictChoice,
  swapped: boolean,
): ReadonlyArray<string> {
  const mine = swapped ? block.bottom : block.top;
  const theirs = swapped ? block.top : block.bottom;
  if (choice === "mine") return mine;
  if (choice === "theirs") return theirs;
  if (choice === "both") return [...mine, ...theirs];
  if (choice.text === "") return [];
  const crlf = [...block.top, ...block.bottom].some((line) => line.endsWith("\r"));
  return choice.text.split("\n").map((line) => (crlf ? `${line.replace(/\r$/, "")}\r` : line));
}

/** The merged file, or null while any conflict is still undecided. */
export function mergedContent(
  segments: ReadonlyArray<ConflictSegment>,
  choices: ReadonlyMap<number, ConflictChoice>,
  swapped: boolean,
): string | null {
  const lines: string[] = [];
  for (const segment of segments) {
    if (!isConflict(segment)) {
      lines.push(...segment);
      continue;
    }
    const choice = choices.get(segment.index);
    if (choice === undefined) return null;
    lines.push(...chosenLines(segment, choice, swapped));
  }
  return lines.join("\n");
}
