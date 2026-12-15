import { Plus, RotateCcw, Save } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { fetchTables, saveLayout } from "@/features/dining/api/diningApi";
import { FloorView, type Position } from "@/features/dining/components/FloorView";
import { positionsFrom } from "@/features/dining/floorLayout";
import { TableStateBadge } from "@/features/dining/components/StatusBadges";
import { TableDrawer } from "@/features/dining/components/TableDrawer";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { TableWithState } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";

export function FloorPlanPage() {
  const { activeBranch } = useBranch();
  const query = useDiningQuery(["tables", "floor"], () => fetchTables({ page_size: 100 }), {
    refetchInterval: 30_000,
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, Position> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);

  const tables: TableWithState[] = query.data?.results ?? [];
  const saved = positionsFrom(tables);
  const positions = draft ?? saved;
  const unplaced = tables.filter((t) => !positions[t.id]);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

  const save = useDiningMutation(
    () =>
      saveLayout(
        Object.entries(positions).map(([table, p]) => ({
          table,
          pos_x: p.x,
          pos_y: p.y,
          rotation: p.rotation,
        })),
      ),
    {
      success: "Floor layout saved.",
      onSuccess: () => {
        setDraft(null);
        setEditing(false);
      },
    },
  );

  const move = (id: string, position: Position) => {
    setDraft((d) => ({ ...(d ?? saved), [id]: position }));
  };

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Floor plan"
        description={`Arrange ${activeBranch.name}'s tables to match the real dining room. Status colours update live.`}
        actions={
          editing ? (
            <>
              <Button
                variant="secondary"
                icon={<RotateCcw className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setDraft(null);
                  setEditing(false);
                }}
              >
                Discard
              </Button>
              <Button
                icon={<Save className="size-4" aria-hidden="true" />}
                loading={save.isPending}
                disabled={!dirty}
                onClick={() => {
                  save.mutate(undefined);
                }}
              >
                Save layout
              </Button>
            </>
          ) : (
            <Button
              allow="dining.manage_tables"
              onClick={() => {
                setEditing(true);
              }}
              disabled={tables.length === 0}
            >
              Edit layout
            </Button>
          )
        }
      />

      {query.isPending ? (
        <Skeleton className="aspect-[10/7] w-full" />
      ) : query.isError ? (
        <ErrorState message="Couldn't load tables." onRetry={() => void query.refetch()} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_280px]">
          <FloorView
            tables={tables}
            positions={positions}
            editable={editing}
            selectedId={selected}
            onSelect={(id) => {
              setSelected(id);
              if (!editing) setDrawerId(id);
            }}
            onMove={move}
          />
          <Card>
            <CardHeader
              title={editing ? "Not on the floor yet" : "Unplaced tables"}
              description={
                editing
                  ? "Add a table, then drag it into position."
                  : "Use Edit layout to place them."
              }
            />
            <ul className="space-y-2 p-5">
              {unplaced.length === 0 && (
                <li className="text-muted text-sm">All tables are placed.</li>
              )}
              {unplaced.map((t) => (
                <li
                  key={t.id}
                  className="border-line flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                >
                  <span className="min-w-0">
                    <span className="text-ink block text-sm font-bold">{t.code}</span>
                    <span className="text-muted text-xs">
                      {t.max_capacity} seats · {t.section.name}
                    </span>
                  </span>
                  {editing ? (
                    <Button
                      variant="secondary"
                      icon={<Plus className="size-4" aria-hidden="true" />}
                      onClick={() => {
                        move(t.id, { x: 500, y: 500, rotation: 0 });
                        setSelected(t.id);
                      }}
                    >
                      Place
                    </Button>
                  ) : (
                    <TableStateBadge state={t.state} />
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {drawerId && (
        <TableDrawer
          id={drawerId}
          onClose={() => {
            setDrawerId(null);
          }}
        />
      )}
    </>
  );
}
