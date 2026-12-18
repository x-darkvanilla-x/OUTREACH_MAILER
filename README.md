# Outreach Mailer, `/find-business` & `/find-job`

Prospect discovery, job application outreach, MX/UI audits, and a desktop compose UI powered by Node.js, Express, and Nodemailer.

## Features

- **`/find-business` Skill (`.agents/skills/find-business/SKILL.md`):**
  - Searches 30 unique active businesses per run (customizable niches via `Data.json`).
  - Crawls homepages + `/contact`, `/about`, and `/locations` pages for phone numbers and emails.
  - Verifies email domains via DNS MX lookup (`[Active MX]`, `[Active MX - Role]`, `[Dead MX]`).
  - Audits UI, platform (Shopify, WordPress, Squarespace, Wix, Webflow, Custom), mobile viewport, hero CTA, and load time.
  - Auto-syncs `ClientData/seen_businesses.csv` so already-fetched businesses are skipped (deleting a CSV makes them eligible again).

- **`/find-job` Skill (`.agents/skills/find-job/SKILL.md`):**
  - Reads your candidate profile from `Data.json` and your resume (`resume.pdf` in the workspace root) and syncs extracted details into `jobSearch.resumeData`.
  - Searches open job postings across job boards and company career pages, then checks `/careers`, `/about`, `/team`, and `/contact` for verified hiring/HR/founder emails.
  - Verifies email domains via DNS MX lookup (`[Active MX]`, `[Active MX - Role]`, `[Dead MX]`) and skips unverified addresses.
  - Scores candidate-to-job fit (`0-100`) into tiers (`Tier 1 - Strong Fit`, `Tier 2 - Good Fit`, `Tier 3 - Stretch`) and writes tailored application emails compatible with `OutreachUI`.
  - Auto-syncs `Jobs/history/seen_jobs.csv` across `Jobs/*/jobs_*.csv` runs for cross-run deduplication.

- **`/job-links` Skill (`.agents/skills/job-links/SKILL.md`):**
  - Reads your expectations from `Data.json` (target roles, stack, work mode, locations, salary, experience, excluded companies) plus any prompt overrides.
  - Searches live ATS boards, startup/remote job boards, and company career pages, verifies each posting is open and fits your expectations, and returns a ranked list of direct job links saved to `./JobLinks/`.
  - Supports the **`no login`** modifier (e.g. `job links remote no login jobs`), which automatically runs `/no-login-jobs` to keep only directly fillable forms.

- **`/no-login-jobs` Skill (`.agents/skills/no-login-jobs/SKILL.md`):**
  - Depends on `/job-links` (reads your latest `JobLinks/` CSV, user-provided URLs, or runs a fresh `job-links` search).
  - Follows each `Apply_Link` through any "Apply" button or redirect to the actual application form and excludes postings that require login, account creation, or OAuth.
  - Saves verified no-login direct form links to `./JobLinks/` (compatible with `OutreachUI.exe` **Apply Jobs**).

- **Outreach Mailer UI (`OutreachUI.exe` / `outreach-ui/`):**
  - **Clients & Jobs Modes:** Switch between **Clients** (`ClientData/`) and **Jobs** (`Jobs/`) with automatic CSV discovery.
  - **Auto-Attach Resume (`Jobs` Mode):** Detects `resume.pdf` in the workspace root (or lets you upload a PDF from the UI) and attaches it to job application emails.
  - **Email Verification:** Verifies recipient mailboxes and caches results per mode.
  - **Rich-Text Compose Window:** Clickable links, **To / Cc / Bcc** multi-recipient chips, attachments, bold, and link tools.
  - **Workflow & History:** **`<- Prev`**, **`Next ->`**, **`Don't send`**, **`Draft`**, and **`Send`** actions saved to `outreach_history.json` (with history reset support).
  - **Dry-Run Mode:** Enabled by default for safe testing before sending live emails.
  - **Secure Credentials:** Gmail App Password is encrypted with **Windows DPAPI** (`CurrentUser` scope) and stored in `%APPDATA%\OutreachUI\config.json` (never inside the repo).

## Setup

1. **Copy the config template:**
   ```powershell
   Copy-Item Data.example.json Data.json
   ```
   Edit `Data.json` with your `owner` details, `portfolio` info, `signature`, target `niches` (for `/find-business`), and `jobSearch` preferences (for `/find-job`).

2. **Add your resume (for `/find-job` & Jobs mode):**
   Place your `resume.pdf` in the workspace root (or upload it via the **Upload PDF** button in **Jobs** mode).

3. **Install UI dependencies:**
   ```powershell
   cd outreach-ui
   npm install
   ```

4. **Launch the Mailer UI:**
   Double-click `OutreachUI.exe` (or run `npm start` inside `outreach-ui/`), then open **Settings** in the UI to enter your Gmail address and 16-character Google App Password.

   To verify or rebuild `OutreachUI.exe` from [outreach-ui/OutreachUILauncher.cs](outreach-ui/OutreachUILauncher.cs) on Windows:
   ```powershell
   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:exe /optimize /out:OutreachUI.exe outreach-ui\OutreachUILauncher.cs
   ```

5. **Generate Leads or Job Applications:**
   - Run `/find-business` (or `/find-business Cafe in London`) for client outreach.
   - Run `/find-job` (or `/find-job Frontend Developer Remote`) for job application emails.
   - Run `/job-links` (or `job links remote no login jobs` / `/no-login-jobs`) for direct job links and no-login application forms.

## Roadmap

Contributions are welcome! Here are a few areas we'd love help with:

- [ ] Cross-platform credential storage fallback (macOS / Linux support alongside Windows DPAPI)
- [ ] Custom SMTP provider presets (Outlook, Zoho, Resend, SendGrid)
- [x] Sample CSVs for instant Dry-Run testing (`examples/`)
- [ ] Unit & API tests in `outreach-ui/` + GitHub Actions CI
- [ ] Campaign stats & follow-up tracking
- [ ] Keyboard shortcuts (`J`/`K` navigation, `Ctrl+Enter` send) and dark mode
- [ ] Additional `/find-*` skills (e.g. sponsors, podcasts, agencies)

## Contributing & License

- See [CONTRIBUTING.md](CONTRIBUTING.md) for local development setup, the expected CSV schema, and how to add new skills.
- See [SECURITY.md](SECURITY.md) for credential handling and vulnerability reporting.
- Licensed under the [MIT License](LICENSE).

