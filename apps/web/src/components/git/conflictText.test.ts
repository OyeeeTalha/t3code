import { describe, expect, it } from "vite-plus/test";

import { mergedContent, parseConflicts } from "./conflictText";

const content = [
  "start",
  "<<<<<<< HEAD",
  "ours",
  "||||||| base",
  "old",
  "=======",
  "theirs",
  ">>>>>>> main",
  "=======",
  "end",
  "",
].join("\n");

describe("conflict text", () => {
  it("writes the chosen side back and drops the markers and ancestor", () => {
    const segments = parseConflicts(content);

    expect(mergedContent(segments, new Map(), false)).toBeNull();
    expect(mergedContent(segments, new Map([[0, "both"]]), false)).toBe(
      "start\nours\ntheirs\n=======\nend\n",
    );
    // During a rebase "mine" is the lower block.
    expect(mergedContent(segments, new Map([[0, "mine"]]), true)).toBe(
      "start\ntheirs\n=======\nend\n",
    );
  });
});
