---
name: job-links
description: Searches for live, open job postings matching your expectations from Data.json (roles, stack, work mode, locations, salary, experience) and returns a ranked list of direct, verified job links.
---

# Job Links Finder (`/job-links`)

Finds active, open job postings across the web and job boards tailored to your expectations, saves them with direct **Apply Links** and `Pending` status to CSV, and lets you review, open links manually, and toggle **Applied / Pending** in `OutreachUI.exe` (**Apply Jobs** tab). (Does not require hiring emails or auto-apply in the browser.)

## 1. Load Expectations (`./Data.json` + Prompt Overrides)

1. **Read `./Data.json`:**
   - Load `jobSearch` preferences:
     - `targetRoles` (e.g., Full Stack Developer, Frontend Developer, Next.js Developer, React Developer, React Native Developer, Product Manager)
     - `workMode` (`"remote"`, `"hybrid"`, `"onsite"`, or `"any"`)
     - `maxYearsExperience` (hard cap on required years of experience, e.g., `3` for ~2–2.5 yrs experience)
     - `excludeTitleKeywords` (e.g., `["Senior", "Sr.", "Lead", "Staff", "Principal", "Architect", "Director", "VP", "Head of"]`)
     - `locations` (e.g., `["Remote", "Mumbai", "Thane", "Pune", "Bangalore", "Hyderabad"]`)
     - `expectedSalary`, `expectedSalaryUSD`, `expectedSalaryINR`
     - `noticePeriod`, `workAuthorization`, `visaSponsorship`, `relocation`, `timezoneOverlap`
     - `excludeCompanies`
     - `resumeData` (`headline`, `yearsOfExperience`, `skills`, `experience`, `projects`)
   - If `./Data.json` is missing or `jobSearch` is empty, check `./resume.pdf` (if present) or ask the user for their target roles, locations/work mode, and key skills.
2. **Apply Prompt Overrides:**
   - Any criteria in the user's message override `Data.json` for that run (e.g., `/job-links remote Next.js roles`, `/job-links 15 React Native jobs in India`, `/job-links Product Manager Mumbai paying 12+ LPA`).
   - **No-Login Modifier:** If the prompt includes `no login`, `no-login`, `without login`, `no account`, or `direct form` (e.g., `job links remote no login jobs`), activate **`no-login-jobs`** mode (`./.agents/skills/no-login-jobs/SKILL.md`): prioritize direct ATS boards/company career pages, gather extra candidates (`15-20`), and verify every `Apply_Link` reaches a directly fillable form without login before returning results.
   - Default target count: **10-15 fresh job links per run** (or the user's requested count).

## 2. Search for Live Open Postings (Web + Job Boards)

Run targeted web searches across general web results, company career pages, direct ATS boards, and tech/remote job boards (skip `jobSearch.excludeCompanies`).

**Query Filtering Rules (Accuracy + Speed):**
- Always append negative title/experience operators when `maxYearsExperience <= 4`: `-Senior -Lead -Staff -Principal -"5+ years" -"6+ years" -"7+ years"`
- When helpful, include junior/mid-level terms: `("Junior" OR "Associate" OR "1-3 years" OR "2+ years")`
- **Pre-filter search snippets immediately:** Discard any snippet whose title contains `excludeTitleKeywords` or whose URL is already in `./JobLinks/history/seen_job_links.csv` *before* checking pages.

1. **General Web & Company Career Pages (like `/find-business` & `/find-job`):**
   - `"{role}" "{location}" ("apply" OR "careers" OR "hiring") -Senior -Lead -Staff`
   - `"{role}" "{location}" (inurl:careers OR inurl:jobs OR intitle:"careers") -Senior -Lead`
   - `"{role}" {top_skill} "{location}" "apply now" -Senior -"5+ years"`
2. **Direct ATS Boards (cleanest direct apply links, fastest to verify):**
   - `site:boards.greenhouse.io "{role}" "{location}" -Senior -Lead -Staff`
   - `site:jobs.lever.co "{role}" "{location}" -Senior -Lead -Staff`
   - `site:jobs.ashbyhq.com "{role}" "{location}" -Senior -Lead -Staff`
   - `site:apply.workable.com "{role}" "{location}" -Senior -Lead -Staff`
3. **Remote & Startup Tech Boards:**
   - `site:wellfound.com/jobs "{role}" "{location}"`
   - `site:workatastartup.com "{role}"`
   - `site:himalayas.app/jobs "{role}"`
   - `site:remoteok.com "{role}"`
4. **India / Regional Boards (when targeting India):**
   - `site:cutshort.io "{role}" "{location}"`
   - `site:instahyre.com "{role}" "{location}"`
   - `site:naukri.com "{role}" "{location}"` or `site:internshala.com "{role}"` (if relevant to experience level)

## 3. Verify & Filter Against Expectations (Fast Batch Check)

First, run the parallel pre-checker script on all candidate URLs to check liveness, `seen_job_links.csv` duplicates, experience caps, and known ATS forms in one fast pass:
```powershell
node .agents/skills/no-login-jobs/check_jobs.mjs <url1> <url2> ...
```

For each candidate posting:
1. **Verify Live & Open:** Confirm the URL resolves to an active, open job posting (skip `CLOSED`, 404s, "no longer accepting applications", or generic search/category pages).
2. **Check Expectation Fit:**
   - **Role & Stack:** Matches `targetRoles` and `resumeData.skills`.
   - **Experience Level (Hard Filter):** Must be `<= maxYearsExperience` (e.g., `<= 3` years) and must NOT match `excludeTitleKeywords` (`Senior`, `Lead`, `Staff`, `Principal`, etc.). **Hard-reject** postings requiring 4+/5+ years—do NOT include them as stretch roles unless the user explicitly asks for senior/stretch roles.
   - **Work Mode, Location & Timezone:** Matches `workMode`, `locations`, `workAuthorization`, and `relocation` preferences (e.g., skip US-only remote roles that require US work authorization).
   - **Compensation:** If salary is listed, check alignment with `expectedSalary` / `expectedSalaryUSD` / `expectedSalaryINR`.
3. **Deduplicate Across Runs (`./JobLinks/history/seen_job_links.csv`):**
   - Maintain `./JobLinks/history/seen_job_links.csv` (columns: `Date,Company,Role,Job_URL`).
   - Skip any posting whose normalized `Company + Role` or `Job_URL` was already returned in a previous run (unless the user asks to include previously seen links or deletes the CSV).
4. **No-Login Form Check (when No-Login Mode is active):**
   - Follow the **`no-login-jobs`** skill (`./.agents/skills/no-login-jobs/SKILL.md`), using `check_jobs.mjs` results for known ATS platforms and only opening `NEEDS_BROWSER_CHECK` URLs in the `browser` subagent.

## 4. Score & Rank Results

Score each verified job (`0-100`) based on:
- Role & tech stack overlap
- Experience level fit
- Work mode, location & work authorization match
- Compensation alignment (if stated)

Sort highest score first and group into:
- **Strong Fit (`80-100`)**
- **Good Fit (`60-79`)**
- **Stretch (`<60`)** (only include if needed to reach the target count)

## 5. Save & Present Job Links

1. **Save Run CSV (for `OutreachUI.exe` Apply Jobs Tracker):**
   - Write `./JobLinks/DD-MM-YYYY/job_links_HH-MM-SS.csv` with headers:
     `Date,Company,Role,Location,Work_Mode,Salary,Platform,Fit_Score,Match_Notes,Apply_Link,Status,Notes`
   - Set `Apply_Link` to the direct, verified application URL, `Status` to `Pending`, and `Notes` to `""`.
   - Append newly returned jobs to `./JobLinks/history/seen_job_links.csv` (columns: `Date,Company,Role,Job_URL`).
   - Always save under `./JobLinks/` (never create or write to `./AppliedJobs/`).
2. **Reply in Chat:**
   - Present a clean, scannable list or table of the ranked jobs with:
     - **Company & Role**
     - **Location / Work Mode & Salary** (if listed)
     - **Fit Score & Why It Matches** (1 short line noting matched skills or any caveat like timezone/experience)
     - **Apply Link** (clickable URL)
   - Include the saved CSV path at the end and remind the user they can open `OutreachUI.exe` -> **Apply Jobs** to view Pending vs Applied jobs, click links to apply manually, and toggle **Applied**.
