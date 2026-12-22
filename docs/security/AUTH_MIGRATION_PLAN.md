# Moving login to the server: plan

**Status (December 2026):**

| Step | State |
|------|-------|
| Read-only check (`check_rls_readonly.sql`) | Done. Confirmed anon could read **and change** `temp_password`, and every core table was open. |
| Emergency lockdown (`emergency_lockdown.sql`) | Done and live. School/delete password hashes hidden; `set_admin_delete_password` blocked. |
| **Phase 1: passwords leave the browser** (`phase1_portal_login.sql` + app code) | Ready for testing. See "Phase 1 as built" below. |
| Phase 2: parent email codes | Skipped for now at the owner's request (built in commit 727d442, reverted). Parents still sign in with email only. |
| **Phase 3a: real sessions for students, teachers, parents** (`phase3a_portal_sessions.sql` + app code) | Done: merged and live; SQL run. |
| **Phase 3b: lock every table to "own school only"** (`phase3b_school_lock.sql`, `phase3b_storage_lock.sql`, `phase3b_rollback.sql` + app code) | Done: merged; table lock run live, all apps checked. File lock: run a few days later. |
| **Phase 3c: within a school** (`phase3c_within_school.sql`, `phase3c_rollback.sql` + app code) | Done: merged; SQL run live, all apps checked. |
| **Phase 3d: private receipts and report cards** (`phase3d_private_files.sql`, `phase3d_rollback.sql` + app code) | Ready for testing. See "Phase 3d as built". Homework files later (they share a bucket with course materials). |

### Phase 3d as built

* `payment_receipts` and `report_cards` become **private buckets**, so a
  stored link no longer opens a file on its own. The app makes a signed link
  that lasts six hours each time it shows one (`src/shared/storage/signedFiles.ts`):
  * parent report card and school QR code: `parent/services/smsService.ts`;
  * the parent's receipt preview: `PaymentCheckout.tsx`;
  * the student's report cards: `lms/App.tsx`;
  * the admin's receipt viewer and QR code: `PaymentFinanceHub.tsx`.

  Admin report cards already use authenticated downloads. Signed links also
  work while the buckets are public, so the app can go live first. If signing
  fails, the old link is kept.
* Who can open a file, worked out from the folder in its path:
  * report cards (`<student>/<file>`): staff, teachers, the student and their
    parents;
  * receipts (`<school>/<student>/<file>`): staff, the student and their
    parents, the uploader, and older receipts that a visible payment points to;
  * the school QR code (`school_qrs/<school>_...`): everyone in that school.
* Uploads:
  * staff can upload anywhere;
  * teachers can upload report cards;
  * a parent can upload only into their own child's receipt folder;
  * replacing and deleting are for staff and the uploader only.
* Rollback: `phase3d_rollback.sql` makes both buckets public again.

Tests: 16 local checks covering every role, uploads, deleting, a stranger,
visitors, the rollback and a second run. 9 unit checks for the signing helper.
3 browser checks (parent report card link and QR signed) plus all earlier
browser suites.

### Phase 3c as built

A second layer of "restrictive" rules, checked together with the 3b school
rule, so it can only narrow access:

| | Reads | Changes |
|---|---|---|
| Admin / owner / staff / student-service | everything in the school | everything |
| Teacher | teaching records, students, grades, attendance, homework, groups; **no** payments, receipts or cash book | teaching records only (classes, courses, exams, grades, attendance, homework, announcements) |
| Student | notices, classes, exams, homework; **own** grades, attendance, report cards, payments, submissions, profile | own homework hand-ins; own picture |
| Parent | the same, for **their children** | attach a receipt to a child's payment; send a question |

* **Messages:** you read only your own direct messages and groups you belong
  to. Admins, owners and staff still read everything (Messages Oversight).
  Teachers keep the list of groups and members, because one-click class chats
  need it.
* **Column guard** (`zzz_guard_columns`): a student can change only `avatar`
  on their own record, and a parent only the receipt columns on a payment
  (status only to `pending_verification`). Students can't change the grade on
  their own homework. Changes made inside database functions, such as deleting
  a student, are not affected.
* **Safe student list** (`school_student_directory`): students get classmates'
  names, emails and pictures for contacts and class pages, but no birthdays,
  phone numbers, addresses or parent details.
* **App:** a student's contacts and class pages use the safe list, falling back
  to the old way until the SQL is run. LMS profiles now load by record id
  instead of a string-built `.or()` filter.
* **Rollback:** `phase3c_rollback.sql` removes only the 3c rules and leaves
  the 3b lock on.

Tests: about 45 local database checks covering admin, student-service,
teacher, student and parent: reads, writes, the column guard, messages,
groups, the rollback and a second run of the script. 6 new browser checks pass,
and all Phase 3a and 3b browser checks still pass.

### Phase 3b as built

Pre-check (`phase3b_precheck.sql`, run live): no rows without a school and no
rows with an unknown school in any table, so nothing is hidden by the lock.

What the SQL does:

* `phase3b_school_lock.sql`: on 30 school tables, plus `message_group_members`
  (through its group) and `profiles` (read only), it replaces every policy with
  a single one: *signed in, and the row's `school_id` is the caller's school*
  (`app_school_id()`: the profile for admins, `portal_sessions` for
  everyone else). The visitor role loses all access. New rows without a
  `school_id` get the caller's school (trigger `aa_fill_school_id`).
  `school_lock_active()` tells the app that the lock is on.
* `phase3b_storage_lock.sql`: uploading, replacing, deleting and listing files
  need a signed-in caller with a school. Opening a file by its public link is
  unchanged.
* `phase3b_rollback.sql`: puts the old open rules back. Part 1 covers tables,
  part 2 covers storage.

What the app does:

* **Before the lock** nothing changes. If a throw-away session can't be
  created, login falls back to the old way as before.
* **After the lock**, anyone who logged in the old way (or whose session ended)
  is sent to the login screen once, with "For your security, please log in
  again." A login that can't create a session shows "Could not start a secure
  session. Please wait a minute and try again." instead of logging in to empty
  pages.
* Student-service staff, who use the SMS screens, now find their school from
  their session, as the LMS already does.

Order of steps (owner):

1. Merge the PR and wait for Netlify to publish it.
2. **Supabase -> Authentication -> Rate Limits: raise "anonymous sign-ins"
   (default 30 per hour per IP address) to 1000.** Every student, teacher and
   parent login creates one throw-away session. A school computer room or
   phone network shares one IP address, so 30 an hour is far too few.
3. Log in once as a student and once as a parent on iemsms.com, then run
   `select person_kind, count(*) from public.portal_sessions group by 1;`.
   Both kinds must appear.
4. Run `phase3b_school_lock.sql`. Its last result must show `locked = true`
   on every row. Try the admin, LMS and parent apps.
5. A day or two later, run `phase3b_storage_lock.sql`.
6. If anything breaks, run `phase3b_rollback.sql` and tell me what you saw.

Tests: 29 local database checks. A visitor gets nothing; an admin, a student
and a parent see only their own school; another school's rows cannot be read,
changed or written into; a stranger with a throw-away session sees nothing; a
student's access stops at logout; and the rollback and a second run of the
lock both work. 13 new browser checks plus the 14 Phase 3a ones also pass.

### Phase 3a as built

Students, teachers and parents never had a Supabase session, so the database saw
them as "anyone" and no table could be locked without breaking the LMS and the
parent app. Now every login also:

1. starts a throw-away **anonymous** Supabase session (needs "Allow anonymous
   sign-ins", which school onboarding already uses), and
2. calls `portal_start_session(identifier, password)` (the password is checked
   again in the database) or `parent_start_session(email)`. That records in
   `portal_sessions` which person and school the session belongs to.

`app_school_id()` and `app_person()` answer "which school / who is calling?" for
admins (from `profiles`) and portal users (from `portal_sessions`). The 3b and 3c
policies will use them. Logout calls `portal_end_session()` and signs out.

If anonymous sign-ins are off, rate-limited, or the SQL isn't installed yet, the
login falls back to the Phase 1 behaviour, so it never fails because of this.

**Limitation (Phase 2 skipped):** a parent session is still created from the email
alone, so 3c can limit a parent to *their* children, but can't prove the person
is the parent.
| Phase 4: remove the old path | Not started. |

### Phase 1 as built (differs from the first draft below)

The first draft used an Edge Function. That needs the `service_role` key and the
Supabase CLI. Phase 1 now uses **database functions** instead, which give the
same protection with nothing new to deploy or keep secret:

- `portal_credentials`: a locked table (no browser access at all) holding bcrypt
  hashes. The password an admin handed out is kept only until the user changes it,
  so the SMS "View" button still works.
- All existing `temp_password` values are moved there, and the columns are emptied.
- A trigger catches passwords the SMS writes (new student, bulk import, edit) and
  moves them into the locked table. Only an owner/admin/staff of the same school
  can replace an existing password.
- `portal_login(identifier, password)`: the login check. It never returns a password.
  Ten wrong passwords lock that account for 15 minutes.
- `portal_change_password(...)`: the LMS "Change password" form.
- `admin_get_issued_password(...)`: the SMS "View" button (same-school admins only).
- The app calls these through `src/shared/auth/portalLogin.ts`. While the SQL is
  not installed yet, it falls back to the old lookup (with safe `.eq()` filters
  instead of the string-built `.or()`), so **deploy the code first, then run the SQL**.
  That fallback is the "feature flag": no Netlify variable is needed.

Still open after Phase 1 (handled in Phase 3): the tables themselves are still
readable by anyone (names, emails, parent details), and "logged in" is still a
note in the browser. Phase 1 removes the passwords from that picture.

---

## 1. What is wrong today (plain-language version)

Today the website itself decides whether you are logged in. That is like a
shop asking each customer whether they paid and believing the answer.

| # | Problem | Where | Why it matters |
|---|---------|-------|----------------|
| A | Students, teachers and student-service staff log in by asking the database for a row "where name/email = X **and** `temp_password` = Y". | `src/App.tsx` `handleLoginSubmit`, and the same code again in `src/lms/components/Login.tsx` | That only works if **anyone on the internet** can read the `temp_password` column. The key the site uses (the "anon"/publishable key) is public by design: it ships inside the website. So anyone can ask for every password. |
| B | Passwords are stored as plain text. | `students.temp_password`, `teachers.temp_password`, `student_services.temp_password`. Admins can also see them in `StudentDirectory.tsx`. | If they leak, they leak readable. People often reuse passwords elsewhere. |
| C | The typed name/email is pasted straight into the `.or(...)` filter text. | `.or(\`name.eq.${identifier},email.eq.${identifier}\`)` (also the parent email filter) | Typing commas or brackets can change what the filter means ("filter injection"). |
| D | Parents log in with **only an email**, no password. | `isParentLogin = !password.trim()` | Anyone who knows (or guesses) a parent's email sees that parent's children's data. |
| E | "Logged in" is just a note in the browser (`iem_logged_in`, `iem_user`, `iem_parent_session` in localStorage). | `src/App.tsx`, `src/lms/App.tsx`, `src/parent/App.tsx` | The database cannot tell who you are, so it has to let *everybody* read and write. Anyone can type that note into their own browser. |
| F | Changing your password in the LMS reads the old password from the table and writes the new one, as an anonymous user. | `src/lms/App.tsx` (around line 1470) | Proves anon can also **update** passwords, i.e. take over accounts. |

### What the repo's SQL tells us (step 0, done from the code only)

`src/sms/supabase/sql/full_program_setup.sql` defines `apply_open_rls(...)`, which
creates policies `for select/insert/update/delete to anon, authenticated using (true)`
and applies them to `students`, `teachers`, `parents`, `profiles`, grades,
payments, report cards and others. "Using (true) to anon" means **any visitor
can read and change those rows**.

`tenant_scope_core_tables.sql` would replace those with
`to authenticated using (school_id = current_school_id())`, which is much better.
But students, teachers and parents never sign in to Supabase Auth today, so if that
file were in force their logins would fail. **Logins work on iemsms.com, so the
open (anon) policies are almost certainly what is live.** Also, the login query
filters on `temp_password`, and PostgreSQL only allows that if the caller can
read the column. So a working student login shows that anon can read the passwords.

To confirm this without reading any real data, run
[`check_rls_readonly.sql`](./check_rls_readonly.sql) in the Supabase dashboard
(SQL Editor). It only reads policy and permission settings, never table rows.

### Other things found along the way

- `verify_admin_delete_password()` compares the typed text with
  `password_hash` using `=`, so the "hash" is really plain text. It can also be
  called by anon. It should use `crypt()` (pgcrypto) and only be callable by
  `authenticated` users.
- Admin enrolment calls `supabase.auth.signUp(...)` **in the admin's browser**
  (`src/sms/services/authService.ts`). Depending on project settings this can
  replace the admin's session with the new student's. Creating users belongs in a
  server function that uses the Admin API.
- The anon key hard-coded in `src/sms/supabaseClient.ts` is not a secret, and
  it does not need to be removed. What protects data is RLS, not hiding that key.
  (The **service_role** key must never be in the website; it is not there today.)

---

## 2. The target design

1. **Supabase Auth does the login.** It stores hashed passwords and gives the browser a
   signed session token (JWT). The database then knows who is asking (`auth.uid()`).
2. **Every person row is linked to an Auth user** through the existing
   `auth_user_id` column (`students`, `teachers`, `student_services`; parents get one
   too).
3. **RLS policies use `auth.uid()`**, for example:
   - a student reads only their own row and their own grades/attendance;
   - a teacher reads students in their own classes/school;
   - a parent reads only students where `parent_email` / `secondary_parent_email`
     equals their signed-in email (`auth.jwt() ->> 'email'`);
   - admins/staff use the existing `current_school_id()` tenant policies.
4. **Nobody but the server can read password columns.** `temp_password` is
   emptied and then dropped.
5. **Parents sign in with an email code or magic link** (`signInWithOtp`). They
   don't need a password: the code proves they own the inbox.
6. **Server-side work runs in Supabase Edge Functions** (or Netlify Functions),
   which hold the service_role key as a secret. That covers creating users,
   resetting passwords and the one-time migration login.

---

## 3. How we get there without locking out the ~100 users

The trick is **migrating each user the first time they log in**. Users keep typing the
same name/email and password they use today. Behind the scenes we move them to
real Auth accounts.

### Phase 0: Prepare (no user-visible change)
1. Run `check_rls_readonly.sql` and share the output (it contains no personal data).
2. Back up the database (Dashboard → Database → Backups, or `pg_dump`).
3. Set up **custom SMTP** for Auth emails (e.g. Resend, Brevo, or the school's mail
   provider). Supabase's built-in mailer only sends a handful of emails per hour.
   That is not enough for parent codes.
4. In Auth → URL Configuration, add the Netlify deploy-preview URLs
   (`https://deploy-preview-*--<your-site>.netlify.app/**`) and `https://iemsms.com/**`
   as redirect URLs.

### Phase 1: Stop the password leak (small, quick)
1. Add an Edge Function **`legacy-login`**:
   - input: `{ identifier, password }`
   - looks up `students` → `teachers` → `student_services` using the service_role
     key, with **separate `.eq('email', …)` / `.eq('name', …)` queries** (no
     string-built `.or()`, which fixes problem C);
   - if the password matches, makes sure an Auth user exists for that person
     (creates it, or sets its password, with `auth.admin`) and saves `auth_user_id`;
   - returns only `{ ok, email, role }`, **never** any password column.
2. The login page calls `legacy-login`, then `supabase.auth.signInWithPassword(email, password)`.
   Now the user has a real session.
3. Users who have no email (name-only logins) get an internal address such as
   `<student-id>@students.iemsms.invalid` so Auth can store them. They keep typing
   their name.
4. **Revoke anon access to password columns:**
   ```sql
   revoke select, update on public.students, public.teachers, public.student_services from anon;
   grant select (id, name, email, school_id /* …all non-secret columns… */) on public.students to anon; -- only if still needed during the transition
   ```
   (The exact column list is written once we know which screens still run as anon.)
5. Replace the LMS "change password" form with `supabase.auth.updateUser({ password })`.
6. Replace "show temp_password" in the admin directory with a **"Reset password"**
   button that calls an Edge Function.

Effect: passwords are no longer downloadable, and logins look the same to users.

### Phase 2: Give parents a real credential
1. The parent tab asks for email → `supabase.auth.signInWithOtp({ email })` → the parent
   types the 6-digit code (or clicks the link).
2. Remove the "email only" path and the "parent typed a password" fallback.
3. Add RLS so a signed-in parent sees only their own children.

### Phase 3: Lock the database to signed-in users
1. Replace every `apply_open_rls` (anon) policy with `authenticated` policies
   scoped by `auth.uid()` / `current_school_id()`. Go table by table, testing each
   screen on a deploy preview.
2. Stop trusting `iem_logged_in` / `iem_user` / `iem_parent_session`. The app reads
   who you are from `supabase.auth.getSession()` (localStorage may still cache the
   display name, but it no longer controls access).
3. Move admin "create student/teacher/staff" to an Edge Function using
   `auth.admin.createUser`, instead of `signUp` in the admin's browser.
4. Fix `verify_admin_delete_password` to compare hashes and revoke it from anon.

### Phase 4: Remove the old path
1. After a set date (e.g. 3–4 weeks, or once the "not migrated yet" list is
   empty), send password-reset emails to anyone who never logged in.
2. `update … set temp_password = null`, then drop the `temp_password` columns.
3. Delete `legacy-login` and the `VITE_LEGACY_LOGIN` flag.

### Feature flag
A Netlify environment variable `VITE_LEGACY_LOGIN` (`true`/`false`) chooses the
old or new login screen. Deploy previews get `false` (new flow) first. Production
switches only after testing. Switching back is a one-click redeploy.

---

## 4. How each change is tested

1. Every change goes in a branch → pull request → **Netlify deploy preview**.
2. Test accounts: one student, one teacher, one student-service user and one parent
   in a **test school**, not real people.
3. Checklist on the preview:
   - each role can log in, log out and refresh the page while staying logged in;
   - the wrong password is rejected; a name with commas/brackets does not break the query;
   - a parent gets a code by email and sees only their own children;
   - with DevTools → Application → Local Storage cleared or edited, you can't see
     another user's data;
   - an anonymous request for `temp_password` is refused (see the check file).
4. Only then merge to `main` and watch the first real logins on iemsms.com.

> Note: deploy previews talk to the **same Supabase database** as the live site
> (`netlify.toml` proxies `/supabase/*` to the one project). Database changes
> (SQL, policies) therefore affect the live site immediately, even when tested
> from a preview. For that reason, SQL changes in each phase are written to be
> additive first (new function, new policies) and restrictive last (revokes), and
> each comes with an "undo" SQL snippet. A separate Supabase **branch/staging
> project** is recommended if you want fully isolated testing.

---

## 5. What I need from you (the owner)

1. Run `docs/security/check_rls_readonly.sql` in the Supabase SQL Editor and paste the result.
2. Confirm: OK to set up custom SMTP for parent emails? Which provider?
3. Confirm: may name-only students get an internal placeholder email (they still
   type their name to log in)?
4. Approve Phase 1. I will then open a pull request with the Edge Function, the
   login changes and the SQL, and test it on a deploy preview before anything
   reaches iemsms.com.
