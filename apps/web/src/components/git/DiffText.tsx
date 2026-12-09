import { cn } from "../../lib/utils";

const lineTone = (line: string) =>
  line.startsWith("@@")
    ? "text-mk-blue"
    : line.startsWith("+")
      ? "bg-mk-green/9 text-mk-add"
      : line.startsWith("-")
        ? "bg-mk-red/9 text-mk-del"
        : "text-mk-fg-3";

/** The hunks of a unified patch, without the file header lines. */
export function DiffText({ patch }: { readonly patch: string }) {
  const start = patch.search(/^@@/m);
  const lines = (start === -1 ? patch : patch.slice(start)).replace(/\n$/, "").split("\n");
  return (
    <div className="overflow-x-auto py-1.5">
      <div className="w-max min-w-full font-mk-mono text-mk-11h leading-5">
        {lines.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a patch's lines never reorder
          <div key={index} className={cn("px-3 whitespace-pre", lineTone(line))}>
            {line || " "}
          </div>
        ))}
      </div>
    </div>
  );
}
