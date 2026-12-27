# IEM desktop app (offline / SSD edition)

The IEM admin app (SMS) for one school on one PC, without internet.
It uses the **same screens as the website**; only the place where data is kept changes.

```
IEM window (Electron)
   └─ http://127.0.0.1:47321          the same screens as iemsms.com (web/)
        ├─ /supabase/rest/v1   ->  PostgREST  ->  Postgres (on this PC)
        ├─ /supabase/auth/v1   ->  src/auth.cjs     (school login, sessions)
        ├─ /supabase/storage/v1 -> src/storage.cjs  (files in data/files)
        └─ /supabase/realtime  ->  src/realtime.cjs (answers "subscribe")
```

* **First start needs Wi-Fi once.** The school logs in with its usual name, short name and
  password; IEM checks them online (the same School Login as iemsms.com, through
  `https://iemsms.com/supabase`) and sets the school up on the PC with the same id, name,
  password and package. Schools are created by the owner in Supabase, as before.
  After that, IEM works without internet.
* The data lives in the PC user's app folder (`%APPDATA%\IEM School Management\data` on
  Windows, `~/Library/Application Support/IEM School Management/data` on Mac).
* Each time IEM closes, it saves an **encrypted backup** on the IEM USB
  (`IEM/backups/*.iembak`, newest 5 kept). The key comes from the school password.
* Restoring (first start, or *IEM → Restore from a backup*) needs the school password.
* **The IEM USB is the key.** IEM opens only while the school's registered IEM USB is
  plugged in (`IEM/dongle.json` plus, where the computer tells us, the stick's hardware
  serial). Taking it out locks the window until it is back. A new stick is registered
  once with the school password (needs internet); the old one then stops working.
* **Licence** (`src/licence.cjs`, needs `docs/ssd/stage2_licence.sql` in Supabase):
  the owner adds months in the Owner console (school → *Offline (SSD) licence*). The PC
  picks up the new "Paid until" whenever it has internet (at start and every 6 hours),
  or the school types the 12-letter code shown in the console. Both are signed with the
  school's own key, so they cannot be made up or edited. An amber bar shows in the last
  7 days and during the 7 grace days; after that IEM is **read-only** (everything can be
  looked at and printed, nothing can be changed) until it is renewed. Setting the PC
  clock back does not help (IEM remembers the latest time it has seen).
  *IEM → Licence...* shows the dates and has "Check online" and the code box.
* Design files, icons and fonts are bundled; ui-avatars, QR codes and sample photos are
  made locally, so nothing needs the internet.

## The table layout (`db/schema.sql`)

The offline database must have the same tables, rules and functions as the live one.

1. In Supabase → SQL Editor, run `docs/ssd/export_schema.sql` (read-only; no school data).
2. Export → Download CSV.
3. `npm run schema -- path/to/export.csv` writes `db/schema.sql`.

Run it again whenever the live database changes, before building a new version.

## Developing

```bash
cd desktop
npm install
npm run fetch-bin      # PostgREST for this computer
npm run build-web      # the screens -> web/
npm run serve -- .data --school "Test School" test-school   # no window; open http://127.0.0.1:47321
npm start              # the desktop app
```

## Installers

GitHub → Actions → **Desktop app** → Run workflow. It builds a Windows installer (`.exe`)
and Mac disk images (`.dmg`, Apple Silicon and Intel). Download them from the run's
*Artifacts*. They are not code-signed yet, so Windows shows "Windows protected your PC"
(More info → Run anyway) and Mac needs right-click → Open the first time.

Honest limit: the program files on the PC are not encrypted, so a skilled programmer with
the PC could get around the USB and licence checks. That is true of all offline programs;
the checks stop normal copying and casual changes.

## Not done yet

* Google Drive backup: needs a Google Cloud sign-in setup from the owner.
* Moving an SSD school to the cloud: stage 3.
