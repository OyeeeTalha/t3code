export type MarkdownTool = "heading" | "bold" | "code" | "list" | "task" | "link" | "image";

const PREFIX = { heading: "## ", list: "- ", task: "- [ ] " } as const;

/** Applies a toolbar button to the selected text, returning the text and what to select after. */
export function applyMarkdownTool(
  text: string,
  start: number,
  end: number,
  tool: MarkdownTool,
): { text: string; start: number; end: number } {
  if (tool === "heading" || tool === "list" || tool === "task") {
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const prefix = PREFIX[tool];
    const selected = text.slice(lineStart, end);
    const prefixed = selected.replace(/^/gm, prefix);
    return {
      text: `${text.slice(0, lineStart)}${prefixed}${text.slice(end)}`,
      start: start + prefix.length,
      end: end + prefixed.length - selected.length,
    };
  }
  const [open, close] = {
    bold: ["**", "**"],
    code: ["`", "`"],
    link: ["[", "](url)"],
    image: ["![", "](url)"],
  }[tool] as [string, string];
  return {
    text: `${text.slice(0, start)}${open}${text.slice(start, end)}${close}${text.slice(end)}`,
    start: start + open.length,
    end: end + open.length,
  };
}
