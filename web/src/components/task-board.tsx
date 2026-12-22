"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { BoardSlide } from "@/components/board-slide";
import { MemberChip, RowMeta } from "@/components/data-list";
import { DueDate } from "@/components/due-date";
import { TaskRowActions } from "@/components/entity-row-actions";
import { TaskAssigneeMenu, type MemberOption } from "@/components/task-field-menus";
import { PriorityChip } from "@/components/rows";
import { StatusBadge } from "@/components/status-badge";
import { TaskDetailSheet } from "@/components/task-detail";
import { TaskStatusMenu } from "@/components/task-status-menu";
import { Button } from "@/components/ui/button";
import { TASK_STATUS, type TaskStatus } from "@/lib/constants";
import { ICON } from "@/lib/icons";
import { moveTask } from "@/lib/actions";
import { DEFAULT_LIMIT, serialiseFilters, type Filters } from "@/lib/filters";
import type { BoardColumn, TaskRow } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * The board, with cards draggable between columns.
 *
 * Each card also has a Move menu. Dragging is faster when it works, but on
 * touch it costs a deliberate long press, and on a trackpad it is hard to aim
 * mid-scroll. The menu is the path that always works; the drag is the shortcut.
 *
 * State is optimistic: `moveTask` writes the new column and the order of the
 * destination column, and the layout reverts on failure with a toast. A drag
 * that waited for a round trip before the card moved would feel broken.
 */
export function TaskBoard({
  columns,
  filters,
  milestones,
  members,
  canEdit,
  openTaskFallback,
}: {
  columns: BoardColumn[];
  /** Drives the per-column "Load more", which pages by raising `limit`. */
  filters: Filters;
  milestones: { id: string; title: string }[];
  members: MemberOption[];
  canEdit: boolean;
  /**
   * The task `?task=` names when no loaded column holds it, because it is past
   * the column's limit or hidden by a filter. `null` when there is no such
   * task; leave out when the columns hold it.
   */
  openTaskFallback?: TaskRow | null;
}) {
  const [, startTransition] = useTransition();
  const [dragging, setDragging] = useState<TaskRow | null>(null);
  // The card a drag just carried to another column, so it doesn't slide there again.
  const dropped = useRef<string | null>(null);

  /**
   * `useOptimistic` needs a reducer that produces the whole next board, because
   * a move touches two columns — the one losing the card and the one gaining it.
   */
  const [optimistic, applyMove] = useOptimistic(
    columns,
    (current, move: { taskId: string; to: TaskStatus; index: number }) => {
      const task = current
        .flatMap((column) => column.rows)
        .find((row) => row.id === move.taskId);

      if (!task) return current;

      return current.map((column) => {
        const without = column.rows.filter((row) => row.id !== move.taskId);

        if (column.status !== move.to) {
          return {
            ...column,
            rows: without,
            matched: column.matched - (column.rows.length - without.length),
          };
        }

        const next = [...without];
        next.splice(Math.min(move.index, next.length), 0, { ...task, status: move.to });

        return {
          ...column,
          rows: next,
          matched: column.matched + (next.length - without.length),
        };
      });
    },
  );

  /**
   * Mouse and touch are split on purpose rather than sharing one PointerSensor.
   *
   * A mouse gets a small distance threshold, so clicking the status menu or the
   * overflow button on a card is not read as the beginning of a drag. A finger
   * cannot use the same rule: "moved six pixels" is also exactly how a scroll
   * starts, and columns scroll, so a distance constraint makes the drag and the
   * scroll fight over every swipe. Touch gets a delay instead — hold to drag,
   * swipe to scroll. Moving further than `tolerance` before the delay elapses
   * cancels the pending drag and lets the scroll through untouched.
   */
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /**
   * Which card's detail panel is open, in the query string.
   *
   * It lives in the URL for the same reasons the filters do: a task is the
   * thing people actually paste into Slack, and a bare board link makes the
   * reader hunt for the card being talked about. It also means the back button
   * closes the panel, which is what everyone tries first.
   *
   * The writes go through the History API rather than `router.push`, which
   * Next supports and keeps in sync with `useSearchParams`. A router navigation
   * would re-run the page — three column queries, the members and the
   * milestones — to render a panel out of a row the board is already holding.
   */
  const searchParams = useSearchParams();
  const openTaskId = searchParams.get("task");
  const openTask =
    optimistic.flatMap((column) => column.rows).find((row) => row.id === openTaskId) ??
    (openTaskFallback?.id === openTaskId ? openTaskFallback : null) ??
    null;

  // Whether *this* panel put the entry on the history stack, as opposed to the
  // URL having arrived with `?task=` already on it.
  const pushedHere = useRef(false);

  // The last task the panel showed. A task that disappears after being shown
  // was deleted from the panel, which already said so.
  const shownTaskId = useRef<string | null>(null);

  const closeTask = useCallback(() => {
    if (pushedHere.current) {
      pushedHere.current = false;
      // Unwinds the entry rather than stacking a second one, so the back button
      // does not have to walk back through a panel the user already closed.
      window.history.back();
      return;
    }

    // Opened by a pasted link: there is nothing of ours to go back to, and
    // `back()` would leave the app entirely.
    const params = new URLSearchParams(searchParams.toString());
    params.delete("task");
    const query = params.toString();
    window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
  }, [searchParams]);

  function openTaskPanel(id: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("task", id);
    window.history.pushState(null, "", `?${params.toString()}`);
    pushedHere.current = true;
  }

  useEffect(() => {
    // Reset when the panel closes by any route other than `closeTask` — the
    // browser's own back button, most often.
    if (!openTaskId) pushedHere.current = false;
  }, [openTaskId]);

  useEffect(() => {
    if (openTask) shownTaskId.current = openTask.id;
    if (!openTaskId || openTask) return;

    // The id names a task there is nothing to show for: deleted from the panel
    // itself, or a link outliving the task. Drop the parameter rather than
    // leaving it dangling in the URL, and explain the link that led nowhere.
    if (openTaskFallback === null && shownTaskId.current !== openTaskId) {
      toast.error("That task was deleted, or you can't see it.", { id: "task-missing" });
    }
    closeTask();
  }, [openTaskId, openTask, openTaskFallback, closeTask]);

  const detail = (
    <TaskDetailSheet
      task={openTask}
      milestones={milestones}
      members={members}
      canEdit={canEdit}
      onClose={closeTask}
    />
  );

  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    setDragging(
      optimistic.flatMap((column) => column.rows).find((row) => row.id === id) ?? null,
    );
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setDragging(null);
    if (!over) return;

    const taskId = String(active.id);
    const from = optimistic.find((column) => column.rows.some((row) => row.id === taskId));
    if (!from) return;

    // `over` is either a column (dropped on empty space) or another card.
    const overId = String(over.id);
    const to =
      optimistic.find((column) => column.status === overId) ??
      optimistic.find((column) => column.rows.some((row) => row.id === overId));

    if (!to) return;

    const oldIndex = from.rows.findIndex((row) => row.id === taskId);
    const overIndex = to.rows.findIndex((row) => row.id === overId);
    const newIndex = overIndex === -1 ? to.rows.length : overIndex;

    if (from.status === to.status && oldIndex === newIndex) return;

    const orderedIds =
      from.status === to.status
        ? arrayMove(to.rows, oldIndex, newIndex).map((row) => row.id)
        : [
            ...to.rows.slice(0, newIndex).map((row) => row.id),
            taskId,
            ...to.rows.slice(newIndex).map((row) => row.id),
          ];

    if (from.status !== to.status) dropped.current = taskId;
    startTransition(async () => {
      applyMove({ taskId, to: to.status, index: newIndex });
      const result = await moveTask(taskId, to.status, orderedIds);
      if (result.error) toast.error(result.error);
    });
  }

  // Viewers get the board as it was: no sensors, no drag handles, no overlay.
  // They still get the panel — reading a task is not editing it.
  if (!canEdit) {
    return (
      <>
        <BoardSlide columns={optimistic} dropped={dropped}>
          {optimistic.map((column) => (
            <Column key={column.status} column={column} filters={filters}>
              {column.rows.map((task) => (
                <Card key={task.id} task={task} onOpen={() => openTaskPanel(task.id)} />
              ))}
            </Column>
          ))}
        </BoardSlide>

        {detail}
      </>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      // pointerWithin beats the default rectangle intersection for columns of
      // very different heights — an empty column is otherwise nearly impossible
      // to target, because a tall neighbour overlaps the cursor first.
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <BoardSlide columns={optimistic} dropped={dropped}>
        {optimistic.map((column) => (
          <DroppableColumn key={column.status} column={column} filters={filters}>
            <SortableContext
              items={column.rows.map((row) => row.id)}
              strategy={verticalListSortingStrategy}
            >
              {column.rows.map((task) => (
                <SortableCard
                  key={task.id}
                  task={task}
                  milestones={milestones}
                  members={members}
                  onOpen={() => openTaskPanel(task.id)}
                />
              ))}
            </SortableContext>
          </DroppableColumn>
        ))}
      </BoardSlide>

      {/* Rendered outside the columns so the card being dragged is not clipped
          by a column's own overflow. */}
      <DragOverlay>{dragging ? <Card task={dragging} dragging /> : null}</DragOverlay>

      {detail}
    </DndContext>
  );
}

function DroppableColumn({
  column,
  filters,
  children,
}: {
  column: BoardColumn;
  filters: Filters;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.status });

  return (
    <Column column={column} filters={filters} ref={setNodeRef} isOver={isOver}>
      {children}
    </Column>
  );
}

/**
 * Each column scrolls independently and is capped in height. Without this a
 * single 300-card column pushes the other two off-screen entirely.
 */
function Column({
  column,
  filters,
  ref,
  isOver,
  children,
}: {
  column: BoardColumn;
  filters: Filters;
  ref?: React.Ref<HTMLDivElement>;
  isOver?: boolean;
  children: React.ReactNode;
}) {
  const meta = TASK_STATUS[column.status];
  const hidden = column.matched - column.rows.length;
  // `limit` is per column server-side (`listBoard` applies it to each query),
  // so one step reveals the same number of cards in whichever column you press.
  const step = Math.min(hidden, DEFAULT_LIMIT);
  const nextQuery = serialiseFilters({ ...filters, limit: filters.limit + DEFAULT_LIMIT });

  return (
    <section
      data-slot="board-column"
      data-status={column.status}
      aria-label={meta.label}
      className="well flex min-w-0 flex-col rounded-xl border border-border"
    >
      <header className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
        <StatusBadge state={meta} dot={false} />
        <span data-slot="board-count" className="text-xs text-muted-foreground tabular-nums">
          {column.matched}
        </span>
      </header>

      <div
        ref={ref}
        className={cn(
          // `dvh`, not `vh`: on a phone `vh` is the viewport with the browser
          // bars retracted, so a stacked column capped at 60vh ran under the
          // address bar until the first scroll.
          //
          // `relative` keeps the cards' `sr-only` text inside the scroller.
          // Positioned against the page instead, it stretched the page by the
          // height of every card scrolled out of view.
          "transition-qdit relative flex max-h-[min(60dvh,34rem)] flex-col gap-2 overflow-y-auto p-2",
          isOver && "bg-accent/40",
        )}
      >
        {children}

        {column.matched === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing here</p>
        ) : null}

        {/* Not a label. Cards past the cap were unreachable here — and, because
            they were never rendered, undraggable too. Paging state lives in the
            URL like it does for the lists, so a board opened two pages deep is
            shareable and the back button pages back out of it. */}
        {hidden > 0 ? (
          // 44px under a finger; the mouse keeps the compact button.
          <Button asChild variant="outline" size="sm" className="w-full pointer-coarse:h-11">
            {/* Query-only href keeps the current pathname. */}
            <Link
              href={`?${nextQuery}`}
              scroll={false}
              data-slot="board-more"
              // Three columns each render one of these; without the column
              // name they are three identically-labelled links.
              aria-label={`Load ${step} more ${meta.label} tasks`}
            >
              Load {step} more
            </Link>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function SortableCard({
  task,
  milestones,
  members,
  onOpen,
}: {
  task: TaskRow;
  milestones: { id: string; title: string }[];
  members: MemberOption[];
  onOpen: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    /**
     * dnd-kit defaults a draggable to `role="button"`, which would replace the
     * card's `article` role — the thing that makes a board card a card to a
     * screen reader, and what the board specs select on. Keep the semantic and
     * describe the drag separately; `attributes` still supplies the tabIndex
     * the keyboard sensor needs.
     */
    attributes: { role: "article", roleDescription: "Draggable task card" },
  });

  /**
   * The card is registered as its own activator, not just its node, because the
   * keyboard sensor only refuses a keydown from somewhere else when it knows
   * what the activator is. Without one, a key pressed in the ⋯ menu's edit
   * dialog — portaled out of the card in the DOM, but still inside it in the
   * React tree its events bubble through — started a drag instead of typing
   * (QDIT-64).
   */
  const ref = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node);
      setActivatorNodeRef(node);
    },
    [setNodeRef, setActivatorNodeRef],
  );

  return (
    <Card
      task={task}
      ref={ref}
      onOpen={onOpen}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      // The whole card is the handle. A dedicated grip would be a second thing
      // to hit on a surface whose cards are already only two lines tall.
      handleProps={{ ...attributes, ...listeners }}
      placeholder={isDragging}
      assignee={
        <TaskAssigneeMenu
          taskId={task.id}
          assignee={{
            id: task.assigneeId,
            name: task.assigneeName,
            initials: task.assigneeInitials,
            avatarUrl: task.assigneeAvatarUrl,
          }}
          members={members}
          variant="chip"
        />
      }
      actions={
        <>
          <TaskStatusMenu taskId={task.id} status={task.status} variant="icon" />
          <TaskRowActions
            task={task}
            milestones={milestones}
            members={members}
            canEdit
          />
        </>
      }
    />
  );
}

/**
 * Keeps a press on a control inside a card from reaching the card's own drag
 * activator. It has to cover every event the sensors listen on — `mousedown`
 * for the MouseSensor and `touchstart` for the TouchSensor — because dnd-kit
 * binds those directly, not `pointerdown`. `pointerdown` is stopped too so the
 * guard does not silently lapse if the sensors ever change again.
 */
const stopActivation = {
  onPointerDown: (event: React.SyntheticEvent) => event.stopPropagation(),
  onMouseDown: (event: React.SyntheticEvent) => event.stopPropagation(),
  onTouchStart: (event: React.SyntheticEvent) => event.stopPropagation(),
  // The card itself now opens the detail panel on click, and these controls sit
  // inside it. Without this, changing a status or picking "Delete" would also
  // open the panel behind the menu.
  onClick: (event: React.SyntheticEvent) => event.stopPropagation(),
} as const;

function Card({
  task,
  ref,
  style,
  handleProps,
  placeholder,
  dragging,
  assignee,
  actions,
  onOpen,
}: {
  task: TaskRow;
  ref?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
  handleProps?: React.HTMLAttributes<HTMLElement>;
  /** The gap left behind while this card is being dragged. */
  placeholder?: boolean;
  /** The copy following the cursor. */
  dragging?: boolean;
  /**
   * Replaces the assignee chip with a control: the assignee picker on a card
   * the caller can edit (QDIT-53). A viewer's card keeps the plain chip.
   */
  assignee?: React.ReactNode;
  actions?: React.ReactNode;
  /** Opens the detail panel. Omitted on the drag overlay, which is not a target. */
  onOpen?: () => void;
}) {
  return (
    <article
      ref={ref}
      // Not on the copy under the cursor, which is no card of a column's.
      data-task-id={dragging ? undefined : task.id}
      style={style}
      {...handleProps}
      /**
       * Safe to hang off the card even though the card is also the drag handle:
       * dnd-kit swallows the trailing `click` once a drag has actually started
       * (a capture-phase listener it adds on activation), so only a press that
       * never became a drag reaches this.
       */
      onClick={onOpen}
      className={cn(
        "surface lift group/row rounded-lg border border-border p-2",
        // Same reasoning as `ListRow`: a card that is comfortable under a mouse
        // is a card two fingers wide apart under a thumb.
        "pointer-coarse:p-2.5",
        // `touch-manipulation` rather than `touch-none`: the column has to keep
        // scrolling under a finger, and the TouchSensor's delay is what
        // separates the two. It only drops the double-tap zoom gesture, and
        // with it the tap delay. `select-none` stops a long press raising the
        // text-selection callout on top of the drag it was meant to start.
        handleProps && "cursor-grab touch-manipulation select-none active:cursor-grabbing",
        // A viewer's card does not drag, so nothing else says it is clickable.
        onOpen && !handleProps && "cursor-pointer",
        placeholder && "opacity-40",
        dragging && "rotate-1 cursor-grabbing shadow-lg",
      )}
    >
      {onOpen ? (
        /**
         * The keyboard's way into the panel.
         *
         * The card carries the drag, and dnd-kit's keyboard sensor spends Enter
         * and Space on starting one — so those keys are not free at card level
         * and the title takes the job instead. It stops its own click and those
         * two keys from reaching the card, but deliberately lets `mousedown`
         * through, so the card can still be dragged by the title.
         */
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") event.stopPropagation();
          }}
          // Interactive text is brand on hover, never at rest (spec §Accent).
          className="focus-ring transition-qdit rounded-sm text-left text-sm hover:text-primary"
        >
          {task.title}
        </button>
      ) : (
        <p className="text-sm">{task.title}</p>
      )}

      <div className="mt-1.5 flex items-center gap-2">
        {/* Wraps, so a long milestone or an overdue date gets a line of its own
            instead of pushing the card wider than its column. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          {/* Before the meta line: a card's second line is where the eye
              lands, and priority is the reason to look. */}
          <PriorityChip priority={task.priority} />

          {/*
            A mark, not a badge. Anchor state belongs to the milestone and the
            milestone rows carry the full badge with its hash and explorer link —
            but a tester was opening every milestone one at a time to find out
            which work was on the ledger, and the board was where they were
            standing when the question came up. One glyph answers it.
          */}
          {task.milestoneAnchored ? (
            <ICON.anchor
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-label="Milestone anchored on chain"
            />
          ) : null}

          <RowMeta className="min-w-0" items={[task.milestoneTitle]} />

          {task.dueDate ? (
            <DueDate
              date={task.dueDate}
              done={task.status === "done"}
              className="text-xs text-muted-foreground tabular-nums"
            />
          ) : null}
        </div>

        {/* Guarded like the controls: the chip's name hint (or, on a card
            the caller can edit, the assignee menu) opens on tap, and without
            the guard that same tap would also open the panel or start a drag. */}
        <span {...stopActivation} className="flex">
          {assignee ?? <MemberChip initials={task.assigneeInitials} name={task.assigneeName} />}
        </span>

        {actions ? (
          <span {...stopActivation} className="flex shrink-0 items-center">
            {actions}
          </span>
        ) : null}
      </div>
    </article>
  );
}
