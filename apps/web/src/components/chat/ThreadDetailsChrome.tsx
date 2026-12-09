import { useGT } from "gt-react";
import { Columns2Icon, GripVerticalIcon, Rows2Icon } from "lucide-react";

import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";

/** The card's title bar: the model in use and the vertical or horizontal switch. */
export function ThreadDetailsCardHeader({
  model,
  horizontal,
}: {
  readonly model: string | null;
  readonly horizontal: boolean;
}) {
  const gt = useGT();
  const layouts = [
    { value: "vertical", label: gt`Vertical`, Icon: Rows2Icon, active: !horizontal },
    { value: "horizontal", label: gt`Horizontal`, Icon: Columns2Icon, active: horizontal },
  ] as const;
  return (
    <div className="flex items-center justify-between gap-2 border-b border-mk-rule px-3.5 py-3 font-mk text-mk-fg">
      <h2 className="text-mk-13 font-semibold">{gt`Thread details`}</h2>
      <div className="flex items-center gap-2.5">
        {model ? <span className="text-mk-11 text-mk-muted">{model}</span> : null}
        <div className="flex gap-0.5 rounded-mk-8 bg-mk-chip p-0.5">
          {layouts.map(({ value, label, Icon, active }) => (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              aria-label={label}
              onClick={() => updateClientSettings({ threadDetailsLayout: value })}
              className={cn(
                "flex h-6 w-7 cursor-pointer items-center justify-center rounded-mk-6",
                active ? "bg-mk-raised text-mk-fg" : "text-mk-muted",
              )}
            >
              <Icon className="size-3.5" aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ThreadDetailsCardFooter() {
  const gt = useGT();
  return (
    <div className="flex items-center gap-1.5 border-t border-mk-rule px-3.5 py-2.5 font-mk text-mk-11 text-mk-muted">
      <GripVerticalIcon className="size-3 text-mk-grip" aria-hidden />
      {gt`Drag to reorder`}
    </div>
  );
}
