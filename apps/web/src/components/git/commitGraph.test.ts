import { describe, expect, it } from "vite-plus/test";

import { layoutCommitGraph } from "./commitGraph";

describe("layoutCommitGraph", () => {
  it("gives a merged branch its own lane and brings it back at the fork point", () => {
    const rows = layoutCommitGraph([
      { sha: "merge", parents: ["main", "side"] },
      { sha: "side", parents: ["base"] },
      { sha: "main", parents: ["base"] },
      { sha: "base", parents: [] },
    ]);
    expect(rows.map((row) => row.lane)).toEqual([0, 1, 0, 0]);
    // Both lanes end at the shared parent, the side one on a curve.
    expect(rows[3]?.segments.map((segment) => segment.d)).toEqual([
      "M12 0V20",
      "M28 0C28 10 12 10 12 20",
    ]);
  });
});
