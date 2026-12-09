import { describe, expect, it } from "vite-plus/test";

import { parseHunks, splitRows } from "./diffHunks";

const header = "diff --git a/a.txt b/a.txt\nindex 1..2 100644\n--- a/a.txt\n+++ b/a.txt\n";
const second = "@@ -9,2 +10,2 @@ end\n-old\n+new\n same\n\\ No newline at end of file\n";

describe("parseHunks", () => {
  it("cuts each hunk into its own applicable patch with line numbers", () => {
    const hunks = parseHunks(`${header}@@ -1,1 +1,2 @@\n a\n+b\n${second}`);

    expect(hunks.map((hunk) => hunk.patch)).toEqual([
      `${header}@@ -1,1 +1,2 @@\n a\n+b\n`,
      `${header}${second}`,
    ]);
    expect(splitRows(hunks[1]!.lines)).toEqual([
      {
        left: { sign: "-", oldNumber: 9, newNumber: null, text: "old" },
        right: { sign: "+", oldNumber: null, newNumber: 10, text: "new" },
      },
      {
        left: { sign: " ", oldNumber: 10, newNumber: 11, text: "same" },
        right: { sign: " ", oldNumber: 10, newNumber: 11, text: "same" },
      },
    ]);
  });
});
