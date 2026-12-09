import { describe, expect, it } from "vite-plus/test";

import { treeRows } from "./treeRows";

const files = ["a/b/c/one.ts", "a/b/c/two.ts", "a/b/x.ts", "README.md", "z/only.ts"].map(
  (path) => ({
    path,
  }),
);
const shape = (rows: ReturnType<typeof treeRows<{ path: string }>>) =>
  rows.map((row) => `${row.depth}${row.kind === "dir" ? " dir " : " file "}${row.name}`);

describe("treeRows", () => {
  it("lists folders first and joins a folder that holds only a folder", () => {
    expect(shape(treeRows(files, new Set()))).toEqual([
      "0 dir a/b",
      "1 dir c",
      "2 file one.ts",
      "2 file two.ts",
      "1 file x.ts",
      "0 dir z",
      "1 file only.ts",
      "0 file README.md",
    ]);
  });

  it("hides what is under a collapsed folder", () => {
    expect(shape(treeRows(files, new Set(["a/b"])))).toEqual([
      "0 dir a/b",
      "0 dir z",
      "1 file only.ts",
      "0 file README.md",
    ]);
  });
});
