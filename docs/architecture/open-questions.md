# RMS — Requirement Conflicts & Open Questions

These came up while analysing the four reference sources in `my docs/`. Items still open have not been resolved in code or schema, and each needs a decision from the business owner.

## Decisions (2026-11-26)

| ID | Decision |
|----|----------|
| Q1 | Slots are **60 minutes**. The value is a global setting editable in Admin → Settings, with an optional per-branch override. |
| Q2 | The group threshold (`max_online_party_size`) is **set dynamically in Admin → Settings** (global default, optional per-branch override). Placeholder default is 6. |
| Q3 | Parties above the threshold are **routed to a phone call** (Call-to-Book). The V2 approval + deposit + menu pre-selection workflow is dropped. |
| Q7 | Payment gateway **will be decided later**. The schema is gateway-agnostic in the meantime. |
| — | Branches (2026-11-28): **Gloucestershire** and **Redhill** (Surrey), both in the UK, so GBP and Europe/London. The INR/India assumptions from the prototypes no longer apply. A UK-capable gateway is needed for Q7. |
| — | Web booking: the customer **chooses a date (today or a future date)** and then sees that date's slots. The Web prototype currently shows only today's slots and will be redesigned. How far ahead customers can book is the `days_bookable_ahead` setting (placeholder 30). |

Abbreviations: **V2** = *Restaurant Management System – Functional Specification (V2).pdf*, **DB** = *Dining Booking Functional Specification.pdf*, **Admin** = `rms_admin_panel.html`, **Web** = `Nala Restaurant v2/index.html`.

## Conflicts

| ID | Topic | What the sources say | Decision needed |
|----|-------|----------------------|-----------------|
| ~~Q1~~ ✅ | Reservation slot duration | **DB:** fixed **60-minute** slots (`SLOT_DURATION` default 60) and "1-hour time blocks". **V2:** slot grid example "12:00, 12:30, 1:00" (**30 minutes**). **Web:** "Pick a **30-min** window". **Admin:** editable "Reservation slot duration" setting. | Default duration? Is it set per branch, globally, or both? (DB lists the scope as "Global System / Branch" in one place and "system global configuration" in another.) |
| ~~Q2~~ ✅ | Maximum online party size | **DB:** `MAX_ONLINE_PARTY_SIZE` = **6**, per branch. **V2:** party size picker **1 to 20+**, group workflow for **>10**. **Web:** `MAX_ONLINE = 6`. **Admin:** "Maximum online party size" setting. | Default value. Can parties of 7–10 book online under V2 rules? |
| ~~Q3~~ ✅ | Group booking workflow | **DB:** parties above the limit **bypass online booking** and see a Click-to-Call to the branch manager. **V2:** a **"Group Request" form** with **manager approval, deposit payment link and custom menu pre-selection**. **Admin:** has a "Group Request" label. | Phone-only, online request with approval, or both (e.g. a request form plus a call button)? This decides whether `group_booking_request` and deposit payments exist. |
| **Q4** | Hold timeout configuration | **DB:** `HOLD_LOCK_TIMEOUT` is set "via environment variables (default 300 s)". **Admin:** "Temporary booking hold" is an editable setting. | Env-only, or admin-editable? The proposed order is env, then DB setting, then default. |
| **Q5** | Slot overlap & buffer | **DB:** slots are **non-overlapping independent buckets**, and `BUFFER_TIME_MINS` is described as turnaround "between slots". | Does the buffer shrink each slot, or only block the physical table for the next slot? |
| **Q6** | Seating area vs availability | **V2:** the guest picks a seating preference (Indoor, Booth, Outdoor, Private). **DB:** availability uses **total seats per slot** with no area dimension. | Is seating area a hard availability filter (inventory per area) or only a soft preference note? |
| **Q7** ⏳ (decide later) | Payment gateway | **V2:** Stripe or PayPal, Apple Pay, Google Pay. **Web:** UPI (**GPay, PhonePe, Paytm**), cards, COD, all priced in ₹. **Admin:** INR, `Asia/Kolkata`. | Which gateway? For India this usually means Razorpay, Cashfree or Stripe India. Does this need multi-currency? |
| **Q8** | Order status names | **V2 tracking:** Received, Preparing, Assigned to Driver, On the Way, Delivered. **V2 admin pipeline:** Accept/Reject, Preparing, Ready for Pickup, Out for Delivery, Delivered. **Web:** Order placed, Preparing, Picked up, On the way, Delivered. | Confirm the reconciled state machine in `database.md` §3.6. |
| **Q9** | Delivery zones | **V2:** "delivery zones" and "delivery radiuses", no further detail. | Radius from the branch, postcode/pincode list, or drawn polygons? Polygons need PostGIS. |
| **Q10** | Dine-in / POS orders | **Admin** shows "Dine-in · T04" orders and table QR codes. **V2** only specifies online ordering. | Is in-restaurant ordering (POS or QR) in scope? |
| **Q11** | Roles | **V2** lists 5 roles plus a "Regional Manager". **Admin** also shows **Accountant**. | Confirm the final role list and each role's permissions. |
| **Q12** | Recipes / bill of materials | **V2** requires "Consumption vs Sales Variance" and refunds that push returned items back into inventory, but never defines how menu items map to inventory ingredients. | Are recipes in scope? Without them, variance can't be calculated automatically. |

## Sample-data differences (no decision needed; noted for seed data)

- Branch names differ: **Web** uses Indiranagar, Koramangala and Whitefield (Bengaluru). **Admin** uses Downtown, Marina, City Centre, Airport, and shows Kochi and Thrissur.
- Opening hours differ: **Web** lists dinner as 7–11 pm. **DB** gives dinner as 6–10 pm as its example.

## Modules present in Admin but not specified in V2

Customers & Feedback, Financial Management (expenses, ledger export), Marketing & Promotions (campaigns, promo codes), Table Management (QR codes) and Settings (notification channels, business name). The schema reserves tables for these, but their detailed rules will come in later phases.

## Missing requirements

- Data retention and PII anonymisation policy.
- Cancellation policy: cut-off times, no-show penalties, and whether deposits are refunded.
- Default value for `days_bookable_ahead` (now a setting; placeholder 30).
- Tip handling, and service charge on delivery orders.
- Stock transfers between branches.
- SMS, email and WhatsApp provider selection.
