'use client';

import * as React from 'react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from '~/lib/utils';

/**
 * A vertical list reordered by dragging a handle (pointer or keyboard: focus
 * the handle, Space, arrows, Space). Used for a test case's steps and the
 * Definition of Done (test-plan spec §8.1).
 */
export function ReorderableList<T extends { key: string }>({
  items,
  onReorder,
  label,
  renderItem,
  className,
}: {
  items: T[];
  onReorder: (items: T[]) => void;
  /** What one row is, for the handle's name: "step", "entry". */
  label: (item: T, index: number) => string;
  renderItem: (item: T, index: number, handle: React.ReactNode) => React.ReactNode;
  className?: string;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const [dragging, setDragging] = React.useState(false);
  // Escape cancels the move, not the sheet or dialog around the list: a dialog's Escape listener runs
  // first (capture, on the document), so the key is marked handled before it gets there (on the window).
  React.useEffect(() => {
    if (!dragging) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [dragging]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(false);
    if (!over || active.id === over.id) return;
    const from = items.findIndex((i) => i.key === active.id);
    const to = items.findIndex((i) => i.key === over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(items, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => setDragging(true)} onDragEnd={onDragEnd} onDragCancel={() => setDragging(false)}>
      <SortableContext items={items.map((i) => i.key)} strategy={verticalListSortingStrategy}>
        <ol className={cn('relative flex flex-col gap-2', className)}>
          {items.map((item, index) => (
            <Row key={item.key} id={item.key} name={label(item, index)} disabled={items.length < 2}>
              {(handle) => renderItem(item, index, handle)}
            </Row>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function Row({ id, name, disabled, children }: { id: string; name: string; disabled: boolean; children: (handle: React.ReactNode) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handle = (
    <button
      type="button"
      aria-label={`Move ${name}`}
      disabled={disabled}
      className="shrink-0 cursor-grab touch-none rounded px-1 py-1.5 text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-40"
      {...attributes}
      {...listeners}
    >
      <span aria-hidden className="grid grid-cols-2 gap-0.5">
        {Array.from({ length: 6 }).map((_, n) => (
          <span key={n} className="size-[3px] rounded-full bg-current" />
        ))}
      </span>
    </button>
  );
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('relative', isDragging && 'z-10 opacity-80')}>
      {children(handle)}
    </li>
  );
}
