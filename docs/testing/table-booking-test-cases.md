# Table booking: manual test cases

Hands-on checks for the table reservation workflow across the **customer website** and the **admin portal**.
Each case has steps and the expected result. Tick the box when it passes; note the reservation reference
(e.g. `R-7K3QX`) when one is created, because later cases use it.

The same scenarios are also covered by automated tests (§6). This sheet is for seeing them work in the real UI.

---

## 1. Before you start

| What | Where |
|---|---|
| Customer website | http://localhost:3000 → **Reserve a Table** (home page section, or the header button) |
| Admin portal | http://localhost:5173: sign in with **nalaadmin@gmail.com / 123** |
| API docs | http://localhost:8000/api/docs/ |

1. The Docker stack must be running: `docker compose ps` in `nala-admin-portal` shows `backend`, `db` and `redis`
   healthy.
2. The website dev server must be running: `npm run dev` in `nala-font-end`.
3. The local website is the **Redhill** site: each branch has its own website, built with its branch id
   (`NEXT_PUBLIC_RMS_BRANCH_ID` in `nala-font-end/.env.local`), so guests never choose a restaurant. In the
   admin portal, select **Redhill** in the branch selector. All cases below use Redhill.
4. Use **two browsers** (e.g. Chrome and Edge, or one normal and one private window) whenever a case says
   "Guest A" and "Guest B". They act as two different customers.

**Start from clean data** (optional; wipes dining data and recreates the sample bookings):
```powershell
cd C:\Users\hp\Desktop\nala\nala-admin-portal
docker compose exec backend python manage.py seed_dining --reset --with-reservations
```

### Redhill test data

| Table | Area | Seats | Online? |
|---|---|---|---|
| T1, T2 | Indoor | 1–2 | yes |
| T3, T4 | Indoor | 2–4 | yes |
| T5, T6 | Indoor | 4–6 | yes |
| O1, O2 | Outdoor terrace | 1–4 | yes |
| F1 | Family area | 4–8 | yes |
| F2 | Family area | 2–4 | yes |
| **P1** | Private dining | 6–12 | **no, staff only** |

Joined tables: T1 + T2 (up to 4), T3 + T4 (up to 8), T5 + T6 (up to 12).

Settings: 15-minute slots, default stay 1 h (30 min to 2 h allowed), 5-minute cleaning buffer, online bookings at
least **60 minutes ahead**, up to **6 guests online**, no-show allowed **30 minutes** after the start.

> **Tip: pick a future date with few bookings** (e.g. 5 days ahead) for the website cases, so earlier test bookings
> don't get in the way. Use **today** only for the walk-in and no-show cases.

---

## 2. Customer website

- [ ] **W1. Only real availability is offered**
  1. Choose a date 5 days ahead, 2 guests.
  2. **Expect:** times appear within a second or two. Times outside opening hours are not shown, and fully booked
     times are struck through and can't be clicked.

- [ ] **W2. Stay length changes the times**
  1. Same date and guests; switch **How long will you stay?** from *1 h* to *2 h*.
  2. **Expect:** the chosen time is cleared and the list refreshes. Late-evening times disappear, because a 2-hour
     stay must end by closing time.

- [ ] **W3. Tables for the chosen time**
  1. Pick a time, e.g. 19:00.
  2. **Expect:** step **Table** appears with *Best available* (e.g. "We'd seat you at T1") plus every table that fits 2
     guests (T1, T2, T3, T4, O1, O2, F2), each showing its area and seats. T5/T6/F1 are not listed (too big for 2), and
     **P1 never appears** (staff only).

- [ ] **W4. Book "Best available"**
  1. Leave *Best available*, fill name, phone and email, then **Reserve**.
  2. **Expect:** the confirmation page shows **Table booked**, a reference `R-…`, the restaurant, date, time range,
     guests and the table it chose. Note the reference: **Ref W4 = ______**.

- [ ] **W5. Book a specific table**
  1. New booking: same date, 2 guests, 19:00, choose **Table O1**, then Reserve.
  2. **Expect:** the confirmation says **Table O1** (not the smaller T-table "best available" would pick).
     **Ref W5 = ______**

- [ ] **W6. A booked table is no longer offered**
  1. As Guest B, choose the same date, 2 guests, 19:00.
  2. **Expect:** **O1** and the W4 table are struck through with "Not available at this time"; the others are
     selectable.
  3. Choose 19:30: O1 is still unavailable (W5 runs 19:00–20:00 plus 5 minutes of cleaning).
  4. Choose 20:15: O1 is available again.

- [ ] **W7. Two guests, same table, same moment** (scenario 1)
  1. Guest A and Guest B both choose the same date, 2 guests, 20:00, **Table T3**, and fill in their details.
  2. Click **Reserve** in both browsers as close together as you can.
  3. **Expect:** exactly **one** confirmation page. The other browser stays on the form with "Sorry, that table has
     just been booked by someone else…", T3 is struck through and their details are kept. They can choose another
     table and book.

- [ ] **W8. Overlapping times on one table**
  1. Book **Table T4** for 2 guests at 21:00 for **2 h**.
  2. As Guest B, choose 22:00 (1 h).
  3. **Expect:** T4 is unavailable at 22:00 (the first booking runs until 23:00). Other tables are offered.

- [ ] **W9. Joined tables for a larger party**
  1. 6 guests, any free time.
  2. **Expect:** T5, T6 and F1 (and P1 never) are listed, plus joined **Tables T3 + T4** and **Tables T5 + T6**.
     Choose **Tables T3 + T4** → the confirmation shows "Table T3 + T4".

- [ ] **W10. Large party**
  1. Choose **7+** guests.
  2. **Expect:** "For 7 or more guests, please call us…"; no times shown; **Reserve** is disabled.

- [ ] **W11. Too soon to book online**
  1. Choose **today**, 2 guests.
  2. **Expect:** times starting within the next 60 minutes are not bookable.

- [ ] **W12. Form validation**
  1. Click Reserve with nothing filled → "Choose a date / time", and the name, phone and email messages.
  2. Enter phone `abc` and email `x@` → clear messages, nothing submitted.

- [ ] **W14. One website per branch**
  1. **Expect:** the form starts at **01 Date**; there is no restaurant choice.
  2. Stop the website, set `NEXT_PUBLIC_RMS_BRANCH_ID` in `.env.local` to the **Gloucestershire** id (listed at
     http://localhost:8000/api/v1/public/branches/), then start it again with `npm run dev`.
  3. **Expect:** the same form now offers Gloucestershire's tables (A1–A5, R1–R3, V1–V2) and no Redhill ones. A
     booking made there appears in the admin portal only when **Gloucestershire** is selected in the branch
     selector.
  4. Put the Redhill id back afterwards.

- [ ] **W13. Mobile**
  1. Open the site on a phone, or the browser's device view at 390 px wide, and make a booking.
  2. **Expect:** no sideways scrolling; the table cards stack.

---

## 3. Admin portal: seeing website bookings

- [ ] **A1. Website booking appears for staff**
  1. Admin → **Dining & Reservations → All Reservations**; filter to the W-case date.
  2. **Expect:** Ref W4 and W5 are listed, source **Customer website**, status **Confirmed**, with the tables shown.
     Open Ref W5: guest name, phone, email, notes, duration and table **O1**.

- [ ] **A2. Timeline**
  1. **Reservation Timeline** for the W-case date.
  2. **Expect:** bookings on the right table lanes at the right times, with the cleaning buffer after each.

- [ ] **A3. Tables view at a time**
  1. **Table Management → All Tables**, set the time to the W-case date 19:15.
  2. **Expect:** O1 shows **Reserved** for that time; free tables show **Available** with "free until …".

---

## 4. Admin portal: reservation lifecycle

- [ ] **A4. Reschedule 19:00 → 20:00** (scenario 4)
  1. Open Ref W5 → **Reschedule** → 20:00, same duration → save.
  2. **Expect:** the time changes and it keeps **O1** if free. The website now shows O1 **available at 19:00** and
     unavailable at 20:00.
  3. Reschedule it into a time when O1 is taken (book O1 at 21:00 on the website first, then move W5 to 21:00).
     **Expect:** the system moves it to another suitable table automatically, or refuses with a clear reason. Never
     a double booking.

- [ ] **A5. Change party size and duration**
  1. Open a booking → Reschedule → guests 4, duration 1 h 30 → save.
  2. **Expect:** a table that fits 4 is assigned if needed; the end time updates.

- [ ] **A6. Reassign tables**
  1. Open a booking → **Reassign tables** → choose another free table → save.
  2. **Expect:** the old table becomes available on the website for that time and the new one shows as taken.

- [ ] **A7. Cancel** (scenario 7)
  1. Open Ref W4 → **Cancel** with a reason.
  2. **Expect:** status **Cancelled** with the reason; its table is immediately offered again on the website for
     that time (refresh the website's table step).

- [ ] **A8. Create a phone booking manually**
  1. **All Reservations → New reservation** (phone), 4 guests, a free time; let it choose automatically.
  2. **Expect:** confirmed with a table; the website no longer offers that table at that time.

- [ ] **A9. Staff can book a staff-only table**
  1. New reservation, 8 guests, choose **P1** manually.
  2. **Expect:** booked on P1. The website never offers P1, and asks 8 guests to call.

---

## 5. Admin portal: on the day (use **today**, during opening hours)

- [ ] **A10. Walk-in, automatic table** (scenarios 3 and 9)
  1. **Walk-in & Phone Bookings → Walk-in**: 2 guests, today, the **current** time slot, guest details left empty,
     **Confirm & seat guests**.
  2. **Expect:** status **Checked in**, shown as "Walk-in Guest"; the table shows **Occupied** on All Tables.

- [ ] **A11. Walk-in, staff choose the table** (scenario 9)
  1. Walk-in for 2 guests, current slot, choose **T4** manually, Confirm & seat.
  2. **Expect:** seated at **T4**, not the smaller table automatic allocation would pick.

- [ ] **A12. Walk-in vs a later reservation** (scenario 3)
  1. Create a phone booking on **F2** starting in about 1 hour.
  2. Walk-in now for 2 guests on **F2** for **2 h** → **Expect:** refused, because F2 is needed for the later
     booking; the table list explains why.
  3. Same walk-in for **30 min** on F2 → **Expect:** accepted, because it finishes (plus cleaning) before the
     booking.

- [ ] **A13. Guest doesn't arrive → table given to a walk-in** (scenario 2)

  *To test without waiting 30 minutes:* **Booking Settings → No-show after (minutes) = 0** and save. Set it back
  to 30 afterwards.
  1. Walk-in for 2 guests, **current** slot, table **O2**, but click **Confirm booking** (not seat) → status
     **Confirmed**, O2 **Reserved**.
  2. Try a second walk-in on **O2** now → **Expect:** refused, because O2 is reserved.
  3. Open the first booking → **No-show** → confirm.
     **Expect:** status **No-show**; O2 is **Available** immediately.
  4. Walk-in now on **O2**, Confirm & seat → **Expect:** seated; O2 **Occupied**.
  5. With the setting back at 30: **No-show** on a booking that started less than 30 minutes ago → **Expect:** refused
     with "A no-show can be recorded once the guest is 30 minutes late."

- [ ] **A14. Guests arrive early → check-in**
  1. Create a phone booking for a table starting in about 45 minutes; open it → **Check in** now.
  2. **Expect:** checked in; the table is **Occupied** from now, if it was free until then. If another booking is on
     that table in between, check-in is refused with a clear message; use **Reassign tables**.

- [ ] **A15. Guests finish early → cleaning → release** (scenario 5)
  1. On a checked-in booking (A10 or A11) click **Complete (guests left)**.
  2. **Expect:** the table shows **Cleaning** (5-minute buffer).
  3. Click **Mark cleaning done** → **Expect:** the table is **Available** at once and offered on the website for that
     time.

- [ ] **A16. Guests stay too long** (scenario 6)
  1. Walk-in, 2 guests, current slot, **30 min**, Confirm & seat. Wait until the 30 minutes have passed.
  2. **Expect:** the table still shows **Occupied**, with an "overdue" warning on the booking, and is **not** offered
     for the next few minutes, either online or to staff. It is not freed just because the time ran out.
  3. **Extend** by 30 minutes → the end time moves (refused if another booking needs the table).
  4. **Complete** → the table frees after cleaning.

- [ ] **A17. Maintenance / out of service** (scenario 10)
  1. **Table Blocks → Block a table**: T3, today 18:00–22:00, reason *Maintenance*.
  2. **Expect:** T3 shows **Maintenance / blocked**; the website shows T3 "Not available at this time" for those
     times; staff can't book it either.
  3. If T3 already had a booking in that window, the block is **refused**, listing that booking (bookings are never
     cancelled automatically).
  4. **Table Management → T3 → Deactivate** (with no upcoming bookings) → status **Unavailable**; T3 disappears from
     the website's table list.

- [ ] **A18. Instant sync**
  1. Keep the website's table step open for a time; in the admin portal, book one of the listed free tables for that
     time.
  2. **Expect:** within a minute (or when you switch back to the website tab) that table becomes struck through. If
     the guest clicks Reserve first, they get the "just been booked" message rather than a double booking.

---

## 6. Automated tests (same scenarios, repeatable)

```powershell
cd C:\Users\hp\Desktop\nala\nala-admin-portal

# The 10 scenarios + customer table choice (about 30 s)
docker compose exec backend pytest apps/dining/tests/test_booking_scenarios.py -v

# Real simultaneous bookings with threads (6 guests racing for one table → exactly 1)
docker compose exec backend pytest apps/dining/tests/test_concurrency.py -v

# Everything: backend (about 3 min) and admin portal
docker compose exec backend pytest -q
docker compose exec admin-portal npx vitest run --maxWorkers=3
```

| Scenario in the brief | Automated test |
|---|---|
| 1 Same table, overlapping times | `test_1_second_customer_cannot_take_a_table_already_booked`, `test_customers_choosing_the_same_table_at_once_get_exactly_one` |
| 2 No-show, table released | `test_2_no_show_releases_table_for_a_walk_in` |
| 3 Walk-in vs existing reservation | `test_3_walk_in_fits_before_a_reservation_or_goes_elsewhere` |
| 4 19:00 → 20:00 | `test_4_moving_a_booking_frees_the_old_time_and_reallocates_if_needed` |
| 5 Early finish | `test_5_early_finish_frees_the_table_after_cleaning` |
| 6 Overstay | `test_6_overstaying_party_keeps_the_table_until_completed`, `test_6_overstay_is_hidden_from_customers` |
| 7 Cancellation | `test_7_cancelling_releases_the_table_immediately` |
| 8 Simultaneous bookings, different tables | `test_customers_choosing_different_tables_at_once_all_succeed` |
| 9 Staff assign a walk-in table | `test_9_staff_assign_a_specific_table_to_a_walk_in` |
| 10 Maintenance / unavailable | `test_10_maintenance_block_and_deactivation_remove_a_table` |

---

## 7. Recording problems

For anything that doesn't match **Expect**, note: the case ID, the reference (`R-…`), the date and time used, which
browser, and a screenshot. In the admin portal, the reservation drawer's history shows every status change, with who
made it and when, which helps explain what happened.
