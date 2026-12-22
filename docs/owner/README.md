# Owner console (iemsms.com/owner)

A private page where the IEM owner manages every school. This is Phase 3 of the build plan. Schools never see it, and prices stay in this console only (decision A).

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
3. Open https://iemsms.com/owner and sign in with that email and password.

To undo, run `owner_console_rollback.sql`. It deletes the console's saved packages, invoices and payments, but never the schools' own data.

## Safety

- The console tables are locked. The browser cannot read or change them directly.
- Every console action runs in the database and first checks that the login is in `platform_owners`. A school admin who opens /owner is refused.
- School admins can no longer change their school's `plan` or `status` fields. Only the owner can (build plan, phase 1).
