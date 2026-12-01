# Inventory, expiry tracking & wastage

Status: implemented (V2 spec §2C). Backend app `apps.inventory`; admin portal `features/inventory`.

## 1. Concepts

| Concept | What it is | Scope |
|---|---|---|
| **Item** | A catalogue entry: name, category, measurement unit, default supplier, purchase price, default validity (shelf life) in days. Example: *Tomato, kg, £1.50, 3 days*. | Shared by all branches |
| **Category / Supplier** | Catalogue lookups. Archived, never deleted. | Shared |
| **Branch levels** | Reorder level ("low stock" at or below) and par level (target after a delivery; suggested order = par − on hand). | Per branch |
| **Batch** | One delivery received at one branch: quantity, unit price, **total = qty × unit price**, received date, **expiry date = received date + validity days**, status. Tomatoes bought on two days are two batches with two expiry dates. | Per branch |
| **Transaction** | One staff action that took stock out or corrected it: usage, waste or adjustment. Carries the reason, business date (e.g. waste date), remarks and void status. | Per branch |
| **Movement** | The append-only stock ledger. Every quantity change on a batch writes one movement priced at that batch's unit cost. | Per branch |
| **Stocktake** | An end-of-shift count sheet with optional waste per line. | Per branch |

Purchase orders (⚠ not specified) and stock transfers between branches (listed under missing requirements) are not built.

**Menu (owner decision, 2026-12-02):** Batch Management, Stock Movements, Stocktake, Purchase Orders and Stock Transfers are hidden from the sidebar for now (`hidden` flag in `admin_portal/src/config/navigation.ts`). The Batch Management and Stock Movements pages are built and still open by URL; batches stay reachable everywhere through the batch drawer (Inventory Items, Stock In, Expiry Alerts, Wastage Logs). Remove the flag to show an entry again.

## 2. Batch status

| Status | Meaning |
|---|---|
| **Active** (+ "Expiring soon" within the branch's alert window, default 2 days) | In date, quantity left |
| **Waste** | Expired (the remaining stock was written off automatically), or the last of it was thrown away |
| **Used up** | The last of it was used or adjusted away |
| **Voided** | Receipt entered by mistake and cancelled before any use |

### Expiry dates

`expires_on = received_on + validity_days`. With a 2-day validity from 1 Dec, the stock is usable on 1 and 2 Dec and expires at the start of 3 Dec **in the branch's time zone**. Items without a validity (salt, sugar) never expire.

## 3. Automatic expiry write-off (owner requirement, 2026-12-02)

When a batch expires, **whatever is left is written off automatically as waste** (reason Expired, source "Expired automatically"), at the batch's unit price and dated the expiry day. The batch becomes **Waste**; no manual review is needed.

- 10 kg bought at 100/kg, none used: **10 kg waste = 1,000**.
- 7 kg recorded as used before expiry, 3 kg left: **3 kg waste = 300**.
- Runs from Celery beat every 15 minutes (`apps.inventory.tasks.expire_batches`) **and** at the start of every inventory API request for that branch, so screens and reports never show stale stock. Idempotent; `SKIP LOCKED`. Manual run: `python manage.py expire_inventory`.
- Expired stock is never usable: any stock action that meets an expired batch writes it off first.

## 4. Used quantity and waste

- **Update used quantity** (`POST batches/<id>/update-usage/` with the **total** used so far):
  - Before expiry, the increase is recorded as usage.
  - After expiry, it comes out of the automatic write-off: "10 kg written off, actually 7 kg was used" becomes 7 kg used ("Used, not logged", dated the last usable day) and 3 kg waste (300).
  - It can't go below what is already recorded; void the usage entry to correct that.
- **Wastage logging any time** (`POST waste/`): spoiled, overcooked, dropped, damaged or other (remarks required for Other). Taken first-expired-first-out unless a batch is chosen.
- **Loss** is always quantity × the batch's unit price.
- **Voids** (`POST transactions/<id>/void/`, reason required) return stock to the same batches, dated like the original so reports net to zero. Stock returned to an expired batch is written off again. The automatic write-off itself can't be voided; use Update used quantity. Entries posted by a stocktake can't be voided.
- **Correcting a wrong expiry date** (`PATCH batches/<id>/`): moving the date later undoes the write-off and the stock comes back; moving it to today or earlier writes the stock off immediately.

## 5. Usage, adjustments and receipts

- **Usage** (`POST usage/`): FEFO (first expired, first out) across usable batches, or a chosen batch. Reasons: kitchen production, staff meal, complimentary, other. Refused with 422 `insufficient_stock` (and the available quantity) when there isn't enough in-date stock.
- **Adjustment** (`POST batches/<id>/adjust/`): ± on one batch (count correction, data entry error, found, missing, other).
- **Editing a receipt** (`PATCH batches/<id>/`): supplier, invoice, code, notes and expiry can always change (correcting the expiry date reactivates a wrongly expired batch). Quantity, unit price and received date change only while nothing has left the batch; the old receipt is reversed and the corrected one posted.
- **Voiding a receipt** (`POST batches/<id>/void/`): only while untouched.
- Every stock POST accepts an `idempotency_key`; a retried request returns the original result.

## 6. Stocktake (end of shift)

1. Start: shift (morning, afternoon, evening, closing), date (today or yesterday), optional category. The sheet lists items this branch stocks.
2. Count: staff enter the usable quantity counted and any waste thrown out at the end of the shift (with reason). Expired stock has already been written off and is not counted.
3. Complete, under the item's batch locks: `expected` = usable stock now; line waste is posted first; `variance = counted − (expected − waste)`. A shortfall is recorded as usage "Used, not logged"; a surplus is a stocktake gain added to the newest usable batch (or a new stocktake batch at the last known price). A purchase is never invented.

## 7. Valuation and reports

- Stock value = sum of movement values on usable batches (the ledger book value). The movement that empties a batch takes exactly its remaining book value, so an empty batch is worth exactly £0.00 and rounding pennies never accumulate.
- **Inventory report** (`GET reports/batches/?from=&to=&item=&status=`, by received date, max one year, default month to date):
  - one row per purchase: received date, item, batch, supplier, purchased quantity, unit price, purchase cost, used quantity, remaining quantity, waste quantity, waste cost, validity, expiry date and status;
  - totals: purchase cost = used cost + waste cost + remaining value, and waste as a percentage of purchase cost;
  - `&export=csv` downloads the full report as an Excel-friendly CSV (UTF-8 BOM, title block, totals) named `inventory-report-<branch>-<from>-to-<to>.csv`.
- `GET reports/summary/?from=&to=` (used by the Wastage Report screen) returns:
  - opening value, purchases, usage, waste, adjustments and closing value, which reconcile exactly;
  - waste as a percentage of purchases;
  - waste by reason, by item (top 10) and by day;
  - purchases by supplier;
  - a per-item movement table (opening, purchased, used, wasted, adjusted, closing: quantity and value);
- **Consumption vs sales variance** needs recipes linking menu items to ingredients plus the orders module (open question Q12). The report says so instead of inventing a figure.
- Dashboard "Inventory alerts" = low or out-of-stock items + batches expiring soon.

## 8. Concurrency and integrity

- Batch rows are locked (`SELECT … FOR UPDATE`, ascending id) before their quantity changes. Tested with 8 real threads racing for 5 kg: exactly 5 succeed and stock never goes negative.
- Database constraints:
  - quantity received > 0; remaining ≥ 0; non-negative costs;
  - expiry after receipt; waste always has a reason;
  - idempotency keys unique per branch; batch codes unique per branch;
  - catalogue names unique (case-insensitive) among non-archived rows.
- Nothing is deleted: catalogue rows are archived, and an item can't be archived while any branch holds stock of it.

## 9. API (`/api/v1/admin/inventory/`, branch-scoped via `X-Branch-ID`)

| Endpoint | Methods |
|---|---|
| `overview/`, `alerts/` | GET |
| `settings/` | GET, PATCH (`expiry_alert_days`, 0–60) |
| `categories/`, `categories/<id>/` | GET, POST / PATCH, DELETE (archive) |
| `suppliers/`, `suppliers/<id>/` | GET, POST / PATCH, DELETE (archive) |
| `items/`, `items/options/`, `items/<id>/` | GET, POST / GET / GET, PATCH, DELETE (archive) |
| `batches/`, `batches/<id>/` | GET, POST (receive) / GET, PATCH |
| `batches/<id>/void/`, `…/update-usage/`, `…/adjust/` | POST |
| `usage/`, `waste/` | POST |
| `transactions/`, `transactions/<id>/void/` | GET / POST |
| `movements/` | GET |
| `stocktakes/`, `stocktakes/<id>/`, `…/complete/`, `…/cancel/` | GET, POST / GET, PATCH / POST |
| `reports/summary/`, `reports/batches/` (`&export=csv`) | GET |

Errors follow `apps.core.exceptions`: 400 field errors, 422 business rules (`{"detail", "code", "field"}`), 409 state conflicts.

## 10. Permissions

`inventory.view_inventory`, `manage_catalogue`, `receive_stock`, `record_usage`, `record_waste`, `adjust_stock`, `manage_stocktakes`, `view_inventory_reports`, `manage_inventory_settings`. Superusers hold all of them; Roles & Permissions will grant them to staff groups.

## 11. Operations

- `python manage.py seed_inventory [--reset]`: development data (refuses to run in production).
- `python manage.py expire_inventory`: run the expiry check now.
- Every catalogue change, receipt, edit, void, used-quantity update, automatic expiry write-off, adjustment and stocktake completion writes `core.AuditLog`.

## 12. Decisions and limitations

- One unit per item. Purchases are entered in the item's unit; buying in other units (cases, grams for a kg item) is not converted yet.
- No approval step on stocktakes or large adjustments until roles exist.
- No email or SMS expiry alerts until a notification provider is chosen; alerts appear in the portal and the dashboard.
- Refund stock reversal and recipe-based consumption arrive with the orders and menu modules.

## 13. Simplified forms (owner request, 2026-12-02)

- Add item: name, measurement unit, category, default supplier, purchase price, validity period. Stock code, description and par level were removed from the UI. The reorder level is set per branch from Edit item.
- Add stock: item, quantity, unit price (auto total), received date, validity (auto expiry date), supplier, invoice number. The read-only unit box, batch code (generated automatically) and notes were removed.
- Record usage: no reason picker (recorded as kitchen production).
- Inventory Items table: no suggested-order column. Stock In shows used, left and waste per purchase with an "Update used" action.
