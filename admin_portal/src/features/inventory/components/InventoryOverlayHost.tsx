import { BatchDrawer } from "@/features/inventory/components/BatchDrawer";
import { ItemDrawer } from "@/features/inventory/components/ItemDrawer";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import { useAccess } from "@/providers/access-context";

/**
 * Renders the batch and item drawers from URL params (?batch=<id>, ?item=<id>), so any
 * page can open them with a link. Mounted once in the admin layout.
 */
export function InventoryOverlayHost() {
  const { batchId, itemId, openBatch, openItem, closeInventoryOverlay } = useInventoryLinks();
  const { can } = useAccess();
  if (!can("inventory.view_inventory")) return null;
  if (batchId)
    return (
      <BatchDrawer
        key={batchId}
        id={batchId}
        onClose={closeInventoryOverlay}
        onOpenItem={openItem}
      />
    );
  if (itemId)
    return (
      <ItemDrawer
        key={itemId}
        id={itemId}
        onClose={closeInventoryOverlay}
        onOpenBatch={openBatch}
      />
    );
  return null;
}
