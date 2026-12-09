import {
  closestCenter,
  DndContext,
  DragOverlay,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  restrictToFirstScrollableAncestor,
  restrictToHorizontalAxis,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import { SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, GripVerticalIcon } from "lucide-react";
import { memo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS } from "./threadDetailsPanelStyles";
import {
  moveThreadDetailsBlock,
  THREAD_DETAILS_BLOCKS,
  type ThreadDetailsBlockId,
} from "./threadDetailsItems";

type Block = (typeof THREAD_DETAILS_BLOCKS)[number];

// A new items array re-renders every grip through the sortable context, and the card renders
// often, so each list of ids is reused while it stays the same.
const idsByKey = new Map<string, string[]>();
function sameIdsAsBefore(ids: string[]) {
  const key = ids.join(",");
  const known = idsByKey.get(key);
  if (known) return known;
  if (idsByKey.size > 64) idsByKey.clear();
  idsByKey.set(key, ids);
  return ids;
}

/** Renders the card's blocks in the saved order; each one drags by the grip in its left gutter. */
export function ThreadDetailsBlocks(props: {
  readonly order: ReadonlyArray<ThreadDetailsBlockId>;
  readonly blocks: Readonly<Record<ThreadDetailsBlockId, ReactNode>>;
  readonly density: "full" | "compact" | "essential";
  /** Titled blocks with a visible grip and arrows. */
  readonly headers: boolean;
  /** Blocks side by side, each in its own box. */
  readonly horizontal: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const [hiddenWhileDragging, setHiddenWhileDragging] = useState<ReadonlySet<string>>(new Set());
  const [dragged, setDragged] = useState<Block | null>(null);
  const shown = props.order
    .filter((id) => props.blocks[id] !== null)
    .map((id) => THREAD_DETAILS_BLOCKS.find((block) => block.id === id)!);
  // Neighbors of one group share a section, as the card laid them out before blocks could move.
  const runs: Block[][] = [];
  for (const block of shown) {
    const last = runs.at(-1);
    if (last && block.group !== null && last[0]!.group === block.group) last.push(block);
    else runs.push([block]);
  }
  // A block that renders nothing is hidden by CSS. Left in the list, its zero-size box throws
  // its neighbors' drag offsets off the card, so a drag skips it. Content can come and go mid-drag.
  const syncHiddenBlocks = () => {
    const blocks = listRef.current?.querySelectorAll<HTMLElement>("[data-thread-details-block-id]");
    const hidden = [...(blocks ?? [])]
      .filter((block) => block.getClientRects().length === 0)
      .map((block) => block.dataset.threadDetailsBlockId!);
    setHiddenWhileDragging((current) =>
      current.size === hidden.length && hidden.every((id) => current.has(id))
        ? current
        : new Set(hidden),
    );
  };
  const handleDragEnd = (event: DragEndEvent) => {
    setHiddenWhileDragging(new Set());
    setDragged(null);
    if (event.over === null || event.active.id === event.over.id) return;
    updateClientSettings({
      threadDetailsOrder: moveThreadDetailsBlock(
        props.order,
        event.active.id as ThreadDetailsBlockId,
        event.over.id as ThreadDetailsBlockId,
      ),
    });
  };
  const groupTitles = { workspace: gt`Workspace`, versionControl: gt`Version Control` };
  const sortableIds = sameIdsAsBefore(
    shown.map((block) => block.id).filter((id) => !hiddenWhileDragging.has(id)),
  );
  const move = (id: ThreadDetailsBlockId, target: ThreadDetailsBlockId) =>
    updateClientSettings({
      threadDetailsOrder: moveThreadDetailsBlock(props.order, id, target),
    });
  const axis = props.horizontal ? restrictToHorizontalAxis : restrictToVerticalAxis;
  const blockName = (id: string | number) => {
    const block = THREAD_DETAILS_BLOCKS.find((candidate) => candidate.id === id);
    return block ? m(block.label) : String(id);
  };

  return (
    <DndContext
      sensors={sensors}
      accessibility={{
        screenReaderInstructions: {
          draggable: gt`To pick up a block, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, and Escape to cancel.`,
        },
        announcements: {
          onDragStart: ({ active }) => gt`Picked up ${{ item: blockName(active.id) }}.`,
          // dnd-kit calls this only when the target changes, so moving within one stays quiet.
          onDragOver: ({ active, over }) =>
            over === null
              ? undefined
              : over.id === active.id
                ? gt`${{ item: blockName(active.id) }} is back in its place.`
                : gt`${{ item: blockName(active.id) }} is over ${{ target: blockName(over.id) }}.`,
          onDragMove: () => undefined,
          onDragEnd: ({ active, over }) =>
            over === null || over.id === active.id
              ? gt`Put ${{ item: blockName(active.id) }} back.`
              : gt`Dropped ${{ item: blockName(active.id) }} at ${{ target: blockName(over.id) }}.`,
          onDragCancel: ({ active }) => gt`Put ${{ item: blockName(active.id) }} back.`,
        },
      }}
      collisionDetection={closestCenter}
      modifiers={[axis, restrictToFirstScrollableAncestor]}
      onDragStart={(event) => {
        syncHiddenBlocks();
        setDragged(THREAD_DETAILS_BLOCKS.find((block) => block.id === event.active.id) ?? null);
      }}
      onDragMove={syncHiddenBlocks}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setHiddenWhileDragging(new Set());
        setDragged(null);
      }}
    >
      <SortableContext
        items={sortableIds}
        // Blocks stay put while dragging: sections, padding and dividers regroup on drop, which
        // shifting blocks across sections cannot show. A line marks where the block lands.
        strategy={() => null}
      >
        <div
          ref={listRef}
          data-mk-headers={props.headers || undefined}
          className={props.horizontal ? "flex items-start gap-3 overflow-x-auto p-3.5" : "contents"}
        >
          {runs.map((run, index) => {
            const group = run[0]!.group;
            const rows = run.map((block) => (
              // Plain DOM around the block: a wrapper component would re-render with every card render,
              // since the block's content is a new element each time. Only the grip uses the drag state.
              <div
                key={block.id}
                data-thread-details-block-id={block.id}
                className="group/block relative has-[>div:last-child:empty]:hidden has-[>button[data-dragging]]:opacity-40"
              >
                <BlockGrip
                  block={block}
                  inset={group !== null ? "row" : props.headers ? "header" : "section"}
                  disabled={hiddenWhileDragging.has(block.id)}
                  horizontal={props.horizontal}
                />
                {props.headers && group === null ? (
                  <BlockHeader
                    name={m(block.label)}
                    horizontal={props.horizontal}
                    previous={shown[shown.indexOf(block) - 1]?.id}
                    next={shown[shown.indexOf(block) + 1]?.id}
                    onMove={(target) => move(block.id, target)}
                  />
                ) : null}
                <div data-thread-details-block>{props.blocks[block.id]}</div>
              </div>
            ));
            return (
              <div
                // Stable while blocks move within a run, so the section keeps its children's state.
                key={
                  group === null
                    ? run[0]!.id
                    : `${group}-${runs.slice(0, index).filter((other) => other[0]!.group === group).length}`
                }
                data-thread-details-unit
                // A unit hides when its blocks render nothing; a divider follows only a unit that shows.
                className={cn(
                  "not-has-[[data-thread-details-block]:not(:empty)]:hidden",
                  props.horizontal
                    ? "w-[316px] shrink-0 rounded-mk-12 border border-mk-line bg-mk-card"
                    : (group !== "versionControl" || props.density === "full") &&
                        "border-border/65 [[data-thread-details-unit]:has([data-thread-details-block]:not(:empty))~&]:border-t",
                )}
              >
                {group === null ? (
                  rows
                ) : (
                  <ThreadDetailsSection
                    headingId={`thread-details-${run[0]!.id}-group-heading`}
                    title={groupTitles[group]}
                    showHeading={false}
                    separated={false}
                  >
                    <div className="flex flex-col">{rows}</div>
                  </ThreadDetailsSection>
                )}
              </div>
            );
          })}
        </div>
      </SortableContext>
      {/* The popover positions with a transform, which would offset a fixed overlay inside it. */}
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={100} modifiers={[axis]}>
          {dragged ? (
            <div
              className={cn(
                THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
                "flex w-fit items-center border-border/65 bg-popover shadow-md",
              )}
            >
              <GripVerticalIcon className="size-3 text-muted-foreground" aria-hidden />
              {m(dragged.label)}
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

// Memoized: grips are built in a loop, where the compiler cannot cache their elements.
const BlockGrip = memo(function BlockGrip(props: {
  readonly block: Block;
  readonly inset: "section" | "row" | "header";
  readonly disabled: boolean;
  readonly horizontal: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    isDragging,
    isOver,
    index,
    activeIndex,
  } = useSortable({
    id: props.block.id,
    disabled: { draggable: props.disabled, droppable: props.disabled },
  });
  return (
    <>
      {isOver && !isDragging ? (
        <div
          data-thread-details-drop-line
          aria-hidden
          // A block moved down lands after its target, and one moved up lands before it.
          className={cn(
            "pointer-events-none absolute z-10 rounded-full bg-primary",
            props.horizontal
              ? ["inset-y-2 w-0.5", activeIndex < index ? "-right-px" : "-left-px"]
              : ["inset-x-2 h-0.5", activeIndex < index ? "-bottom-px" : "-top-px"],
          )}
        />
      ) : null}
      <button
        type="button"
        ref={(node) => {
          setActivatorNodeRef(node);
          // The block moves as a whole, so the sortable node is the block around the grip.
          setNodeRef(node?.parentElement ?? null);
        }}
        data-dragging={isDragging || undefined}
        // Inline: the grip must stay out of flow even without styles, or it skews the card's measured height.
        style={{ position: "absolute" }}
        {...attributes}
        {...listeners}
        aria-label={gt`Move ${{ name: m(props.block.label) }}`}
        className={cn(
          "z-10 flex h-8 w-2.5 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/70 opacity-0 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/block:opacity-100 active:cursor-grabbing pointer-coarse:hidden",
          // A section's grip centers on its first row, which is 24px tall in compact sections.
          props.inset === "header"
            ? "start-2.5 top-2 h-6 text-mk-grip opacity-100"
            : props.inset === "section"
              ? "start-0 top-2 group-has-[[data-thread-details-compact-rows]]/block:h-6"
              : "-start-2 top-0",
          isDragging && "opacity-100",
        )}
      >
        <GripVerticalIcon className="size-3" aria-hidden />
      </button>
    </>
  );
});

function BlockHeader(props: {
  readonly name: string;
  readonly horizontal: boolean;
  readonly previous: ThreadDetailsBlockId | undefined;
  readonly next: ThreadDetailsBlockId | undefined;
  readonly onMove: (target: ThreadDetailsBlockId) => void;
}) {
  const gt = useGT();
  const arrows = [
    {
      label: gt`Move ${{ name: props.name }} earlier`,
      target: props.previous,
      Icon: ChevronUpIcon,
    },
    { label: gt`Move ${{ name: props.name }} later`, target: props.next, Icon: ChevronDownIcon },
  ];
  return (
    <div className="flex items-center gap-1.5 pt-2 pr-3.5 pl-7 font-mk text-mk-muted">
      <h3 className="truncate text-mk-11 font-medium tracking-mk uppercase">{props.name}</h3>
      <div className="ml-auto flex gap-0.5">
        {arrows.map(({ label, target, Icon }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            disabled={target === undefined}
            onClick={() => target && props.onMove(target)}
            className="flex size-6 cursor-pointer items-center justify-center rounded-mk-6 disabled:cursor-default disabled:opacity-30"
          >
            <Icon className={cn("size-3", props.horizontal && "-rotate-90")} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}
