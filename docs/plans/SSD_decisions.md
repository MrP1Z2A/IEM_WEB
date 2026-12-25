# SSD edition: agreed decisions

From the owner's answers in `IEM_SSD_Plan.docx` and the follow-up questions.

| Topic | Decision |
|---|---|
| Features | The SSD column of the 2026–2027 price PDF (same as `ssd` in `src/shared/packages/packages.ts`) |
| Price | 400,000 MMK once (USB dongle included) + flat 20,000 MMK a month |
| Student limit | None |
| Computers | Windows 10 and newer, and Mac |
| Renewal | Owner clicks "+ months" in the Owner console; the app picks it up the next time the PC is online. A short code from the console is the backup for PCs that never go online. |
| Months per payment | Several months at once allowed |
| Grace days | 7 |
| Backup | The dongle itself, plus Google Drive backup to the school's own Google account (encrypted, free, included) |
| Hardware | SanDisk Ultra Flair USB 3.0 stick (genuine, from an official reseller) used as a dongle instead of an SSD. It carries the IEM program and the licence; the app runs only while it is plugged in. |
| Where data lives | Encrypted on the school PC's own drive. The app copies the latest data to the dongle every time it closes, so the dongle is always a fresh backup. If the PC breaks, restore from the dongle onto a new PC. |
| Installation | IEM installs it; a written guide is given too |
| App language | English only |
| Pilot school | Still open |
| Desktop tech | Electron + the existing React/TypeScript screens + PGlite (Postgres) on the PC's drive |

Still needed before stage 1: a test PC (Windows 10+), a Mac if possible, and one SanDisk Ultra Flair USB 3.0 stick (64 GB or 128 GB).
