import { useCallback } from "react";
import { useSearchParams } from "react-router";

const KEYS = ["batch", "item"] as const;

/**
 * URL-driven inventory drawers (rendered once by InventoryOverlayHost in the admin
 * layout), so any page can open a batch or an item with a link:
 *   ?batch=<id>   batch drawer      ?item=<id>   item drawer
 */
export function useInventoryLinks() {
  const [params, setParams] = useSearchParams();

  const open = useCallback(
    (key: (typeof KEYS)[number], id: string) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const k of KEYS) next.delete(k);
        next.set(key, id);
        return next;
      });
    },
    [setParams],
  );

  const close = useCallback(() => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const k of KEYS) next.delete(k);
      return next;
    });
  }, [setParams]);

  return {
    batchId: params.get("batch"),
    itemId: params.get("item"),
    openBatch: useCallback(
      (id: string) => {
        open("batch", id);
      },
      [open],
    ),
    openItem: useCallback(
      (id: string) => {
        open("item", id);
      },
      [open],
    ),
    closeInventoryOverlay: close,
  };
}
