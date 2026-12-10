# Contributing to Outreach Mailer

Thank you for your interest in contributing! Whether you want to improve the desktop compose UI, add email provider presets, or create new `/find-*` skills, all contributions are welcome.

## Project Structure

- `outreach-ui/server.js` — Express backend (CSV discovery, mailbox verification, Nodemailer SMTP, Gmail IMAP Drafts, DPAPI credential storage).
- `outreach-ui/public/index.html` — Single-page frontend (Clients & Jobs modes, rich-text composer, resume attachment).
- `.agents/skills/` — AI agent skills (`find-business`, `find-job`, etc.).
- `Data.example.json` — Template for user profile, portfolio, niches, and job-search settings.

## Local Development

1. **Fork & clone** the repository.
2. **Create your local config** (never commit `Data.json` or `resume.pdf`):
   ```powershell
   Copy-Item Data.example.json Data.json
   ```
3. **Install dependencies and start the server:**
   ```powershell
   cd outreach-ui
   npm install
   npm start
   ```
4. Open `http://localhost:3000` (or the port printed in the console). Keep **Dry-Run Mode** enabled while testing.

## CSV Schema for `OutreachUI`

Any skill or script that outputs CSVs into `ClientData/` or `Jobs/` will work with `OutreachUI` if it includes these headers:

| Column | Required | Notes |
| --- | --- | --- |
| `Name` | Yes | Business name or company/role label |
| `Email` | Yes | Email address, optionally suffixed with `[Active MX]`, `[Active MX - Role]`, or `[Dead MX]` (or `not listed`) |
| `Email Pitch` | Yes | Starts with `Subject: ...` followed by a blank line and the email body |
| `Phone` | Optional | Phone number or `not listed` |
| `Website` | Optional | Business URL or job posting URL |
| `Niche` | Optional | Category, niche, or role |
| `City` / `Region` | Optional | Location metadata |
| `Platform` | Optional | Tech stack, CMS, or job board |
| `Load_Time_Ms` | Optional | Page load time in ms |
| `UI_Style_Notes` | Optional | Audit or fit summary |
| `Issue_Case` | Optional | Primary issue or contact channel |
| `Score` / `Tier` | Optional | Fit/priority score (`0-100`) and tier label |
| `WhatsApp Pitch` | Optional | Short pitch variant |

## Adding a New Skill

1. Create a folder under `.agents/skills/<skill-name>/SKILL.md`.
2. Read `Data.json` for user configuration and validate against placeholder values before running.
3. Output CSVs following the schema above into a dedicated folder (e.g., `ClientData/` or `Jobs/`) and maintain a deduplication log (e.g., `seen_*.csv`).
4. Document the new skill in `README.md`.

## Pull Request Guidelines

- Keep PRs focused on a single feature or bug fix.
- Never commit personal data (`Data.json`, `resume.pdf`, `ClientData/`, `Jobs/`, `config.json`, or `.env`).
- Test your changes in **Dry-Run Mode** before opening a PR.
- Update `README.md` if you add new features, endpoints, or configuration fields.
