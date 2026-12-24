# Finance console (iemsms.com/finance) and Owner console (iemsms.com/owner)

There are two private consoles. Schools never see either.

| Console | Address | Who | What |
|---|---|---|---|
| Finance console | iemsms.com/finance | The owner and finance staff | Packages, bills, invoices, payments, price list (everything below). |
| Owner console | iemsms.com/owner | The owner only | Usage of every school, limits, platform health, and who can use the consoles (see "Owner console" further down). |

The owner can switch between the two with the button at the top; there is no second login.

## Finance console

The Finance console is where the IEM owner manages every school's money side. This is Phase 3 of the build plan. Schools never see it, and prices stay in this console only (decision A).

## What it does

| Area | What you can do |
|---|---|
| Schools | See every school: package, student count, monthly bill, paid-until date and status (Paid, Trial, Grace, Overdue, Suspended). Search by name. |
| One school | Choose edition (cloud or SSD), package and add-ons; set status and paid-until; write notes. |
| Bills | See the bill worked out from the price list (build plan 2.5). Make a monthly invoice, with one-time items such as on-site training, travel or the SSD one-time price. Print it or save it as a PDF. Void a wrong invoice. |
| Payments | Record a payment (KBZPay, WavePay, bank, cash). The invoice becomes paid and paid-until moves forward. If the school was already late, it moves forward from today. |
| Price list | Change any price, add-on, SSD price, training charge or grace days. New bills use the new prices. Old invoices keep the prices they were made with. |

## How bills are worked out

- Students are the school's current students (deleted students are not counted).
- The smallest tier that fits is used, e.g. 250 students → "Up to 300" (question 1).
- Above 1,000: rate × all students, as today. You chose to come back to this (question 2).
- Parent Portal and Student Service are not charged when the package already includes them.
- Extra Students: each block of 50 costs 50 students × the tier's price per student × 50% (question 3).
- SSD edition (Tutor only, question 6): students × 100 MMK per month. Add the 400,000 one-time price to the first invoice with the "+ SSD one-time" button.
- Grace is 7 days after paid-until (question 5); then the school shows as Overdue. This phase does not lock schools yet. That is Phase 4.

Every current school counts as Full School (cloud) until you choose its package, so nothing changes for them.

## Setup (once)

1. In Supabase, open the SQL Editor and run all of `owner_console.sql`.
2. In the same editor, run the STEP 2 statement at the bottom of that file, with your own login email in it. It makes your login the owner.
3. Open https://iemsms.com/finance and sign in with that email and password.
4. For the Owner console, also run all of `owner_ops.sql` (once). Then open https://iemsms.com/owner.

To undo, run `owner_console_rollback.sql`. It deletes the console's saved packages, invoices and payments, but never the schools' own data.

## Safety

- The console tables are locked. The browser cannot read or change them directly.
- Every console action runs in the database and first checks that the login is in `platform_owners`. A school admin who opens /finance or /owner is refused.
- School admins can no longer change their school's `plan` or `status` fields. Only the owner can (build plan, phase 1).

## Owner console

`owner_ops.sql` adds the Owner console. It only reads school data; it never changes or deletes anything in a school.

| Tab | What you see |
|---|---|
| Overview | Totals (schools, students, teachers), portal logins today and this week, database size and file storage against your Supabase plan's limits, a **Needs attention** list, security checks (row security on every table, school lock, private receipts and report cards, old anonymous logins), storage per bucket, and the biggest database tables. |
| Schools | Every school with students against its paid limit, storage against its allowance, teachers, parents and staff, last activity, and red or amber flags. Click a school for messages, attendance and homework in the last 30 days, file count, paid-until and contact. Tick **Only problems** to see just the schools with flags. |
| Team | Who can open the consoles. Add a login as **Finance** (Finance console only) or **Owner** (both). Remove someone. You cannot remove yourself. |

How limits are worked out:

- **Paid students**: the tier on the school's latest bill (for example "Up to 300") plus Extra Students blocks. A school with no bill yet, or on an "Above ..." tier, has no limit.
- **Storage allowed**: the package's included storage (set it in the Finance console's price list; starting values Full School 50 GB, Tuition 20 GB, Language 10 GB, Tutor 5 GB) plus 50 GB for each Extra Storage add-on.
- **Storage used** is an estimate. Each file is matched to a school by who uploaded it or by a school, student or class id in its folder name. Files that match nothing are shown as "not matched to a school".
- Flags: amber at 90% of a limit, red when over. Also: payment overdue or in grace, suspended, and no activity for 30 days.
- Set your Supabase plan (Free or Pro) at the bottom of the Overview, so the database and storage warnings use the right limits.

To add a finance person: in Supabase go to Authentication → Users → Add user → Create new user (tick Auto Confirm User), then add that email in the Team tab as Finance. They sign in at iemsms.com/finance.

To undo, run `owner_ops_rollback.sql`. The Finance console keeps working; finance staff lose access.

## New prices 2026

Setup once, after `finance_update.sql`: run `docs/owner/price_update_2026.sql`
(undo: `price_update_2026_rollback.sql`).

- Package tiers 100 / 300 / 500 / 800 / 1000 and a per-student rate above 1000,
  from "Final Price Amount IEM 2026".
- Extra students: the tier at or below the school's students + each extra
  student at the per-student rate, never more than the next tier
  (Tuition, 110 students = 130,000 + 10 × 700 = 137,000).
- SSD edition: 400,000 once (lifetime) + 15,000 a month; it has its own column
  in the feature table.
- Feature table: Yes / Add on / More Function (Parent Portal, Student Service:
  50,000 each) / No. Add on and No features can be switched on for one school
  at 100 MMK × students each.
- Invoices print like the price list's invoice sample (No, Description, Qty,
  Price, Amount, Total, Tax, Discount, Total Amount). Tax and discount can be a
  % or an amount.

## Discount, tax and feature switches (Finance console)

Setup once: run `docs/owner/finance_update.sql` (undo: `finance_update_rollback.sql`).

- **Make an invoice** has **Discount %** and **Tax %** boxes. The discount comes
  off the whole invoice, tax is added after the discount; both are printed as
  their own lines under a subtotal.
- **What this school sees** lists every feature (homework, attendance, exams,
  report cards, achievements, library, fee payments, ...). Untick to hide it from
  the school's menus, tick to add one the package lacks. Each change from the
  package costs or saves **100 MMK × the school's students per month** (Price
  list → "Feature on/off, per student"). Switching off never takes a bill below 0.
  Parent Portal and Student Service keep their own priced add-on boxes.

## Archive and delete inactive schools (Owner console)

Setup once: run `docs/owner/school_archive.sql` in the Supabase SQL Editor (after
`owner_ops.sql`). Undo: `docs/owner/school_archive_rollback.sql`.

Owner console → Schools → open a school (tick "Inactive 30+ days / archived" to
find them):

| Step | When | What happens |
|---|---|---|
| **Archive school** | no activity for 30 days | The school is locked: nobody can log in (admins, teachers, students, parents) and anyone logged in is signed out. Nothing is deleted. |
| **Restore** | any time before deleting | The school works again exactly as before. |
| **Delete for good** | 30 days after archiving, after typing the school name | Deletes the school's data, logins and files. **Kept:** fee payments (with student names), receipts, cash records, and your Finance console bills. Cannot be undone. |

"Activity" = any new record the school created (attendance, messages, payments…),
a portal login or page view, or an admin sign-in or session still in use.
If anything stops a delete half-way, the database undoes it: nothing is deleted.

## Login log (Owner console → Logins)

Setup once: run `docs/owner/login_log.sql` in the Supabase SQL Editor (after
`owner_console.sql`; run it again after updates, it is safe to repeat). Undo: `docs/owner/login_log_rollback.sql`.

Shows who logged in, newest first, with **date and time, type, name and school**:
students, teachers and student service (LMS), parents (parent app), and school
owners / admins / staff (SMS). Filter by period (today … 180 days), school and type;
the tiles count logins per type and "Different people" counts each person once.

- Only the IEM owner can see it; schools cannot.
- Also counts **opening an app with a saved login** (SMS, LMS, parent app): most
  people stay logged in and never see the login page again. At most once every
  30 minutes per person, so reloading pages does not fill the log.
- Kept for 180 days. The same person logging in again within 2 minutes counts once.
- School admins who log in with the school name + password show as
  "School login (name + password)", because that login has no personal name.
- It starts recording when the SQL is run; LMS / parent sessions already in the
  database are added once as a starting point.

## Package-based menus

Each app shows only what the school's package includes. The rules are in one file, `src/shared/packages/packages.ts`, which follows the Packages Plan (section 3) and the add-ons in "IEM Price Update".

| | Tutor | Language Center | Tuition Center | Full School |
|---|---|---|---|---|
| Students, classes, attendance, homework, fees, notices, messages | Yes | Yes | Yes | Yes |
| Teacher logins and teacher pages | Extra | Yes | Yes | Yes |
| Exams, timetable, class announcements and group chats | Extra | Yes | Yes | Yes |
| Report cards | Extra | Extra | Yes | Yes |
| Parent portal (parent login, parent pages) | Add-on | Add-on | Yes | Yes |
| Student services | Extra | Extra | Add-on | Yes |
| Achievements, activities, events | Extra | Extra | Extra | Yes |
| Cash records, video classes | Extra | Extra | Extra | Yes |
| Live intel, data archive | Extra | Extra | Extra | Yes |

- **Add-on:** a priced add-on. Tick it in the owner console and it is added to the bill.
- **Extra:** not in the package, but you can switch it on for one school under "Extra features for this school only". There is no charge unless you add a line to the invoice yourself.
- Nothing is ever deleted. Switching a feature off only hides it, and switching it back shows all the data again.
- A teacher, parent or student-services login that the package does not include is refused, with a message to ask the school. Someone already signed in is signed out on their next visit.
- Schools without a saved package count as Full School, so nothing changes until you choose a package in the console.

Setup: run `school_plan.sql` once in the Supabase SQL Editor, after `owner_console.sql`.

For now this hides menus and blocks logins in the apps. Locking hidden features inside the database too comes later (Packages Plan step 7).
