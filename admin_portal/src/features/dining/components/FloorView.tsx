import { Move, RotateCw } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { TABLE_STATE_STYLE } from "@/features/dining/statusStyles";
import type { TableWithState } from "@/features/dining/types";
import { cn } from "@/utils/cn";

export interface Position {
  x: number;
  y: number;
  rotation: number;
}

const UNITS = 1000;

function nodeSize(table: TableWithState) {
  const base = 56 + Math.min(10, table.max_capacity) * 6;
  const wide = table.shape === "rectangle" || table.shape === "booth" || table.shape === "oval";
  return { w: wide ? base * 1.5 : base, h: base };
}

/**
 * Floor plan. Positions are stored on tables (0–1000 grid) and set by staff in the editor;
 * tables without a position are listed separately, never auto-arranged into a fake plan.
 */
export function FloorView({
  tables,
  positions,
  editable = false,
  selectedId,
  onSelect,
  onMove,
}: {
  tables: TableWithState[];
  positions: Record<string, Position>;
  editable?: boolean;
  selectedId?: string | null;
  onSelect: (id: string) => void;
  onMove?: (id: string, position: Position) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const placed = tables.filter((t) => positions[t.id]);

  const toUnits = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: Math.round(Math.min(UNITS, Math.max(0, ((clientX - rect.left) / rect.width) * UNITS))),
      y: Math.round(Math.min(UNITS, Math.max(0, ((clientY - rect.top) / rect.height) * UNITS))),
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !onMove) return;
    const units = toUnits(e.clientX, e.clientY);
    const current = positions[dragging];
    if (units && current) onMove(dragging, { ...current, ...units });
  };

  const onKey = (table: TableWithState, e: KeyboardEvent<HTMLButtonElement>) => {
    if (!editable || !onMove) return;
    const pos = positions[table.id];
    if (!pos) return;
    const step = e.shiftKey ? 50 : 10;
    const moves: Record<string, Partial<Position>> = {
      ArrowLeft: { x: Math.max(0, pos.x - step) },
      ArrowRight: { x: Math.min(UNITS, pos.x + step) },
      ArrowUp: { y: Math.max(0, pos.y - step) },
      ArrowDown: { y: Math.min(UNITS, pos.y + step) },
      r: { rotation: ((pos.rotation + 45 + 180) % 360) - 180 },
    };
    const change = moves[e.key];
    if (change) {
      e.preventDefault();
      onMove(table.id, { ...pos, ...change });
    }
  };

  return (
    <div
      ref={canvasRef}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        setDragging(null);
      }}
      onPointerLeave={() => {
        setDragging(null);
      }}
      className={cn(
        "border-line relative w-full overflow-hidden rounded-xl border bg-[radial-gradient(circle,rgb(29_98_72/0.12)_1px,transparent_1px)] [background-size:24px_24px]",
        editable ? "touch-none" : "",
      )}
      style={{ aspectRatio: "10 / 7" }}
      role="group"
      aria-label={
        editable
          ? "Floor plan editor. Select a table and use arrow keys to move it, R to rotate."
          : "Floor plan"
      }
    >
      {placed.map((t) => {
        const pos = positions[t.id];
        if (!pos) return null;
        const { w, h } = nodeSize(t);
        const style = TABLE_STATE_STYLE[t.state];
        const Icon = style.icon;
        const round = t.shape === "round" || t.shape === "oval";
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              onSelect(t.id);
            }}
            onKeyDown={(e) => {
              onKey(t, e);
            }}
            onPointerDown={(e) => {
              if (!editable) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(t.id);
              onSelect(t.id);
            }}
            onPointerUp={(e) => {
              if (editable) e.currentTarget.releasePointerCapture(e.pointerId);
              setDragging(null);
            }}
            aria-label={`Table ${t.code}, ${String(t.max_capacity)} seats, ${style.label}`}
            aria-pressed={selectedId === t.id}
            className={cn(
              "absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center border-2 text-center shadow-sm transition-shadow select-none hover:shadow-md",
              style.card,
              round ? "rounded-full" : t.shape === "booth" ? "rounded-2xl" : "rounded-lg",
              editable && "cursor-grab active:cursor-grabbing",
              selectedId === t.id && "ring-brand-700 ring-4 ring-offset-1",
            )}
            style={{
              left: `${String(pos.x / 10)}%`,
              top: `${String(pos.y / 10)}%`,
              width: w,
              height: h,
              transform: `translate(-50%, -50%) rotate(${String(pos.rotation)}deg)`,
            }}
          >
            <span className="text-ink text-sm leading-none font-extrabold">{t.code}</span>
            <span className="text-ink-soft mt-0.5 flex items-center gap-0.5 text-[0.62rem] font-semibold">
              <Icon className="size-3" aria-hidden="true" />
              {t.max_capacity}
            </span>
          </button>
        );
      })}
      {placed.length === 0 && (
        <p className="text-muted absolute inset-0 grid place-items-center p-6 text-center text-sm">
          No floor layout yet. Arrange tables in the Floor Plan editor to see them here.
        </p>
      )}
      {editable && (
        <p className="text-muted absolute right-2 bottom-2 flex items-center gap-2 rounded-md bg-white/90 px-2 py-1 text-[0.68rem]">
          <Move className="size-3" aria-hidden="true" /> drag or arrow keys
          <RotateCw className="size-3" aria-hidden="true" /> R to rotate
        </p>
      )}
    </div>
  );
}
