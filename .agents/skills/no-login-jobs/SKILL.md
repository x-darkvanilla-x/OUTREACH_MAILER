---
name: no-login-jobs
description: Depends on job-links. Checks candidate job application URLs to verify whether the application form can be filled out directly with no login or account creation required, returning only verified no-login direct form links.
---

# No-Login Job Form Finder (`/no-login-jobs`)

Depends on **`job-links`** (`./.agents/skills/job-links/SKILL.md`). Takes job postings from `job-links` (either an existing `JobLinks` CSV or a fresh `job-links` run), follows each `Apply_Link` all the way to the actual application form, and filters out any posting that requires creating an account or signing in—returning only **no-login, directly fillable application form links**.

## 1. Gather Candidate Job Links (via `job-links`)

Choose the input source based on the user's request:

1. **Existing `job-links` CSV / User-Provided Links:**
   - If the user points to a specific CSV or says "check my latest job links", read the latest `./JobLinks/*/job_links_*.csv` (filtering to `Status == Pending` unless asked otherwise).
   - If the user pastes URLs directly, use those as the candidate list.
2. **Fresh Search (Default when no recent CSV or user specifies search criteria):**
   - Run the **`job-links`** skill workflow first (read `./Data.json` + prompt overrides, search web & ATS boards, verify live postings, filter against expectations, deduplicate against `./JobLinks/history/seen_job_links.csv`, and score).
   - **Tip for higher pass rate:** When `job-links` searches for candidates for `/no-login-jobs`, prioritize direct ATS boards (`boards.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`, `apply.workable.com`, `breezy.hr`, `recruitee.com`, `pinpointhq.com`) and direct company career pages over login-gated job portals (`wellfound.com`, `naukri.com`, `instahyre.com`, `cutshort.io`, `internshala.com`, `myworkdayjobs.com`).
   - Target enough candidates (e.g., **15–20 candidates** to yield **10+ verified no-login links**, or match the user's requested count).

## 2. Verify Each Application URL for No-Login Form Access (Fast Parallel Check First)

1. **Run the Fast Parallel Pre-Checker (`check_jobs.mjs`):**
   - Pass all candidate `Apply_Link` URLs in one batch:
     ```powershell
     node .agents/skills/no-login-jobs/check_jobs.mjs <url1> <url2> ...
     ```
   - This checks all URLs concurrently (~2–5 seconds total), filters out `SKIP_SEEN`, `CLOSED`, `LOGIN_REQUIRED`, and `FILTERED_EXP` (roles exceeding `maxYearsExperience` or matching `excludeTitleKeywords`), and automatically maps known no-login ATS boards (`Greenhouse`, `Lever`, `Ashby`, `Workable`, `Breezy HR`, `Pinpoint`, `Recruitee`) to their direct `applyUrl`.
   - **Accept `PASS_NO_LOGIN` directly**—do **NOT** open these in the `browser` subagent.
2. **Use `browser` Subagent ONLY for `NEEDS_BROWSER_CHECK`:**
   - Only open custom company career pages flagged as `NEEDS_BROWSER_CHECK` in the `browser` subagent to click **"Apply"** / **"Apply Now"** and verify whether a fillable form appears without login.
   - If the button redirects to an external ATS or `/apply` URL, follow the redirect and record the final direct form URL.
3. **Classify the Application Gate:**
   - **PASS (`No Login`):**
     - The page displays fillable form fields directly (`Name`, `Email`, `Phone`, `Resume/CV` file upload, `LinkedIn/GitHub`, `Submit` button) **without** requiring login, sign-up, or OAuth.
     - Typical examples: Greenhouse (`boards.greenhouse.io` / `job-boards.greenhouse.io`), Lever (`jobs.lever.co/*/apply`), Ashby (`jobs.ashbyhq.com`), Workable (`apply.workable.com`), Breezy, Recruitee, JazzHR, Pinpoint, Rippling, and direct company career forms.
   - **FAIL (`Login Required` — Exclude from final list):**
     - Redirects to `/login`, `/signin`, `/signup`, `/auth`, or OAuth ("Sign in with Google/LinkedIn to apply").
     - Shows "Create an account", "Log in to apply", or "Sign in to continue" before revealing form fields.
     - Requires platform membership/login before applying (e.g., Workday account creation, LinkedIn Easy Apply, Naukri, Wellfound, Instahyre, Cutshort, Internshala, Indeed, Glassdoor, iCIMS/Taleo account walls).
   - **FAIL (`Closed / Broken` — Exclude from final list):**
     - 404, expired, or "no longer accepting applications".
4. **Safety & Compliance:**
   - **Never** submit an application, fill in personal data, create accounts, or bypass/solve CAPTCHAs. Only inspect up to the visible form state.
   - If a form is directly fillable without login *but* has a standard anti-bot CAPTCHA on the submit button, still mark it `PASS` and note `"CAPTCHA on submit"` in `Notes`.

## 3. Save & Present Verified No-Login Links

1. **Save Filtered CSV (compatible with `OutreachUI.exe` -> Apply Jobs):**
   - Write `./JobLinks/DD-MM-YYYY/no_login_jobs_HH-MM-SS.csv` using the standard `job-links` schema:
     `Date,Company,Role,Location,Work_Mode,Salary,Platform,Fit_Score,Match_Notes,Apply_Link,Status,Notes`
   - Always save under `./JobLinks/` (never create or write to `./AppliedJobs/`).
   - Set `Apply_Link` to the **direct form URL** (the final URL where the fillable form appears).
   - Set `Status` to `Pending`.
   - Set `Notes` to a short form summary (e.g., `No login - Greenhouse direct form`, `No login - Lever /apply form`, `No login - Company career form`).
   - Update `./JobLinks/history/seen_job_links.csv` if new jobs were discovered in this run.
2. **Reply in Chat:**
   - **Ready to Apply (No Login Required):** Present the ranked list (sorted by `Fit_Score` descending) with:
     - **Company & Role**
     - **Location / Work Mode & Salary** (if listed)
     - **Fit Score & Form Type** (e.g., `90/100 · Direct Greenhouse form (No login)`)
     - **Direct Form Link** (clickable URL)
   - **Skipped Summary:** Briefly list how many links were excluded and why (e.g., `Skipped 4: 2 Workday login required, 1 Wellfound sign-in wall, 1 closed`).
   - Include the saved CSV path and remind the user they can open `OutreachUI.exe` -> **Apply Jobs** to track and toggle **Pending / Applied**.
