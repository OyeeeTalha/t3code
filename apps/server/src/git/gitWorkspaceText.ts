const AGENT_NAME = /claude|codex|anthropic|openai|copilot|cursor/i;

/** `owner/name` from a remote URL in either its https or scp-like spelling. */
export function repositoryName(remoteUrl: string): string | null {
  const match = /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(remoteUrl.trim());
  return match?.[1] ?? null;
}

/** The first `Co-authored-by` value that names an agent, without its address. */
export function agentFromTrailers(trailers: string): string | null {
  const agent = trailers.split("\x1d").find((trailer) => AGENT_NAME.test(trailer));
  return agent ? agent.replace(/\s*<[^>]*>\s*$/, "").trim() : null;
}
