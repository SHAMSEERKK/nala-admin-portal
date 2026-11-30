import type { Position } from "@/features/dining/components/FloorView";
import type { TableWithState } from "@/features/dining/types";

/** Saved floor positions keyed by table id (tables never placed are omitted). */
export function positionsFrom(tables: TableWithState[]): Record<string, Position> {
  const map: Record<string, Position> = {};
  for (const t of tables) {
    if (t.pos_x !== null && t.pos_y !== null)
      map[t.id] = { x: t.pos_x, y: t.pos_y, rotation: t.rotation };
  }
  return map;
}
