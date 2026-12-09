import type { ClaudeSettings, ServerProvider } from "@t3tools/contracts";

export const ADVISOR_ALIASES = ["opus", "fable", "sonnet"] as const;
export type AdvisorAlias = (typeof ADVISOR_ALIASES)[number];

/** `on` is null when neither T3 nor the Claude config says, so Claude's own default applies. */
export interface AdvisorState {
  readonly on: boolean | null;
  readonly alias: AdvisorAlias | null;
  /** The saved model when it is not one of the aliases. */
  readonly modelName: string | null;
}

/** A value set in T3 wins; otherwise what the instance's Claude config gives new sessions. */
export function resolveAdvisor(
  t3: ClaudeSettings["advisorModel"],
  saved: ServerProvider["advisor"] | undefined,
): AdvisorState {
  if (t3 === "off") return { on: false, alias: null, modelName: null };
  if (t3 !== "default") return { on: true, alias: t3, modelName: null };
  if (!saved) return { on: null, alias: null, modelName: null };
  if (!saved.enabled) return { on: false, alias: null, modelName: null };
  const model = saved.model?.toLowerCase() ?? "";
  const alias = ADVISOR_ALIASES.find((candidate) => model.includes(candidate)) ?? null;
  return { on: true, alias, modelName: alias ? null : (saved.model ?? null) };
}
