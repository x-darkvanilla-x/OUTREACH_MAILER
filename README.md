# Outreach Mailer & `/find-business` Skill

Local prospect discovery, first-screen UI/MX audit, and a clean desktop compose UI powered by Node.js, Express, and Nodemailer.

## Features

- **`/find-business` Skill (`.agents/skills/find-business/SKILL.md`):**
  - Searches 30 unique active businesses per run (customizable niches via `Data.json`).
  - Crawls homepages + `/contact`, `/about`, and `/locations` pages for phone numbers and emails.
  - Verifies email domains via DNS MX lookup (`[Active MX]`, `[Active MX - Role]`, `[Dead MX]`).
  - Audits UI, platform (Shopify, WordPress, Squarespace, Wix, Webflow, Custom), mobile viewport, hero CTA, and load time.
  - Auto-syncs `ClientData/seen_businesses.csv` so already-fetched businesses are skipped (deleting a CSV removes them from the seen log).
- **Outreach Mailer UI (`OutreachUI.exe` / `outreach-ui/`):**
  - 30/70 desktop layout with CSV auto-discovery from `ClientData/`.
  - Rich-text compose window with clickable links, **To / Cc / Bcc** multi-recipient chips, attachments, bold, and link tools.
  - **`<- Prev`**, **`Next ->`**, **`Don't send`**, **`Draft`**, and **`Send`** actions saved to `ClientData/outreach_history.json`.
  - **Dry-Run Mode** enabled by default for safe testing.
  - Gmail App Password is encrypted with **Windows DPAPI** (`CurrentUser` scope) and stored in `%APPDATA%\OutreachUI\config.json` (never inside the repo).

## Setup

1. **Copy the config template:**
   ```powershell
   Copy-Item Data.example.json Data.json
   ```
   Edit `Data.json` with your name, phone, email, portfolio URL, signature, and target `niches` (e.g., `["cafe", "gym"]`).

2. **Install UI dependencies:**
   ```powershell
   cd outreach-ui
   npm install
   ```

3. **Launch the Mailer UI:**
   Double-click `OutreachUI.exe` (or run `npm start` inside `outreach-ui/`), then open **Settings** in the UI to enter your Gmail address and 16-character Google App Password.

4. **Generate Prospects:**
   Run `/find-business` (or `/find-business Cafe in London`) in your AI coding editor.
