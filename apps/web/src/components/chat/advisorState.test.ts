import { describe, expect, it } from "vite-plus/test";

import { resolveAdvisor } from "./advisorState";

describe("resolveAdvisor", () => {
  it.each([
    ["off", { enabled: true, model: "opus" }, { on: false, alias: null }],
    ["fable", undefined, { on: true, alias: "fable" }],
    ["default", { enabled: true, model: "claude-opus-5-5" }, { on: true, alias: "opus" }],
    ["default", { enabled: true, model: "haiku" }, { on: true, alias: null, modelName: "haiku" }],
    ["default", { enabled: false }, { on: false, alias: null }],
    ["default", undefined, { on: null, alias: null }],
  ] as const)("%s over saved %o", (t3, saved, expected) => {
    expect(resolveAdvisor(t3, saved)).toMatchObject(expected);
  });
});
