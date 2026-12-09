import { describe, expect, it } from "vite-plus/test";

import { applyMarkdownTool } from "./markdownEdit";

describe("applyMarkdownTool", () => {
  it("prefixes every selected line and wraps inline selections", () => {
    expect(applyMarkdownTool("a\nb\nc", 2, 5, "list").text).toBe("a\n- b\n- c");
    expect(applyMarkdownTool("see docs", 4, 8, "link")).toEqual({
      text: "see [docs](url)",
      start: 5,
      end: 9,
    });
  });
});
