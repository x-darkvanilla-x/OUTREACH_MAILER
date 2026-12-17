---
name: find-job
description: Reads candidate profile from Data.json (and optional resume), finds matching open job postings with verified hiring/HR contact emails (excludes postings without email), verifies MX records, and writes tailored application emails compatible with OutreachUI.
---

# Job Finder & Tailored Application Email Generator

## 1. Candidate Data, Resume Check & Preferences (`./Data.json` + `./resume.pdf`)
0. **Validate `./Data.json` & Resume First (Required Before Running):**
   - Check if `./Data.json` exists in the workspace root. If missing, tell the user to copy `./Data.example.json` to `./Data.json` and fill in their details, then stop.
   - Read `./Data.json` and check `owner.name`, `owner.email`, `owner.phone`, and `portfolio.website`. If any still contain example placeholders (`"Your Name"`, `"you@example.com"`, `"+1 000 000 0000"`, `"https://yourportfolio.com"`), **stop and ask the user to update `./Data.json` with their real details before searching for jobs.**
   - **Check for Resume in Root (Required):** Look for `./resume.pdf`, `./Resume.pdf`, `jobSearch.resumePath`, `./resume.md`, or `./resume.txt` in the workspace root. **If no resume file exists in the root, stop and ask the user to add their resume file (e.g., `resume.pdf`) to the workspace root before continuing.**
   - **Extract Resume & Update `./Data.json`:** Read the resume file and compare it with `jobSearch.resumeData` in `./Data.json`. If `jobSearch` / `resumeData` is missing, has empty `experience`/`projects`/`skills`, or the resume has newer details, extract `headline`, `yearsOfExperience`, `skills`, `experience`, `projects`, `education`, `achievements`, and `links` from the resume and update `./Data.json` (including setting `jobSearch.resumePath`) before proceeding. **Never invent experience, employers, or metrics not present in the resume or `Data.json`.**
   - Load from `./Data.json`:
     - `owner`: `name`, `email`, `phone`, `whatsapp`, `role`, `brandName`
     - `portfolio`: `website`, `summary`, `caseStudies`, `services`
     - `signature`: `emailClosing`, `whatsappClosing`
     - `jobSearch`:
       - `targetRoles`: target job titles (e.g., `["Frontend Developer", "Next.js Developer", "Product Manager"]`)
       - `workMode`: `"remote"`, `"hybrid"`, `"onsite"`, or `"any"`
       - `locations`: preferred cities or `"Remote"` (e.g., `["Remote", "Mumbai", "Pune", "Bangalore"]`)
       - `noticePeriod`: availability (e.g., `"Immediate"`, `"30 days"`)
       - `expectedSalary`: optional compensation target
       - `excludeCompanies`: companies to skip
       - `resumePath`: local PDF path (e.g., `"./resume.pdf"`) for reading & attaching to emails
       - `resumeUrl`: optional hosted resume link
       - `resumeData`: structured data extracted from the resume (`headline`, `yearsOfExperience`, `skills`, `experience`, `projects`, `education`, `achievements`, `links`)

## 2. Role & Location Selection
- Use the user's prompt override if provided (e.g., `/find-job Next.js Developer Remote`, `/find-job Product Manager in Pune`).
- Otherwise use `jobSearch.targetRoles` and `jobSearch.locations` from `./Data.json`. If `jobSearch.locations` is omitted, default to `["Remote", "Mumbai", "Pune", "Bangalore", "Hyderabad"]` (or the user's requested region).

## 3. On-Demand Execution Rules
a. **Search Queries (6-8 active queries per run):**
   Run targeted web searches for recent, open job postings (skip expired/closed listings and any company in `jobSearch.excludeCompanies`):
   - `"{role}" "{location}" hiring OR apply`
   - `site:boards.greenhouse.io "{role}" "{location}"`
   - `site:jobs.lever.co "{role}" "{location}"`
   - `site:jobs.ashbyhq.com "{role}"`
   - `site:wellfound.com/jobs "{role}"`
   - `"{role}" "{location}" ("careers@" OR "jobs@" OR "hr@" OR "hiring@")`
   Skip any query that fails and continue.

b. **Extraction & Deep Hiring Contact Lookup:**
   For each relevant job posting, extract:
   - `Company Name`, `Role Title`, `Job Posting URL`, `Location / Work Mode`, `Platform` (e.g., `Greenhouse`, `Lever`, `Ashby`, `Wellfound`, `LinkedIn`, `Company Careers`), `Salary / Type` (if listed), and `Key Requirements`.
   - **Do not stop at the job board, and never guess emails:** Check the company's live `/careers`, `/about`, `/team`, `/contact`, and footer links (via `mailto:` or visible page text) for a real hiring email (`careers@`, `jobs@`, `talent@`, `hr@`, `hiring@`, or a named hiring manager/founder/CTO email) and phone number. **Never include an email address unless it is directly verified on the company's live page or official job post** (avoid unverified search-summary guesses that bounce with `550 5.1.1 User does not exist`).
   - If email is still missing, run a targeted search (`"{company}" "careers@" OR "jobs@" OR "hr@"` or `"{company}" founder OR "hiring manager" email`) and verify the address on the source page. **If no verified email is found, exclude/skip the job posting (never fall back to `"not listed"`).**
   - **Email MX & Activity Flag:** For every extracted email, query its domain's DNS MX records and flag it in brackets:
     - `[Active MX]` if the domain has valid MX records and the address is a hiring/founder/manager/contact email
     - `[Active MX - Role]` if MX is active but the address is a generic non-hiring role (e.g., `info@`, `support@`, `noreply@`)
     - `[Dead MX]` if the domain has no MX records or fails DNS resolution
   - **Email Required (Hard Filter):** Exclude any job posting that does not have a verified email address (prefer `[Active MX]` emails so every saved row is ready to send via `OutreachUI`; never save rows without an email).

c. **Cross-Run Deduplication (`seen_jobs.csv`) & Target Count:**
   - **Store deduplication log in `./Jobs/history/seen_jobs.csv`:** Keep it in `./Jobs/history/` so it stays separate from date-stamped job runs.
   - **Auto-Sync Before & After Every Run:** Rebuild `./Jobs/history/seen_jobs.csv` by scanning all existing `./Jobs/*/*.csv` files. If the user deletes a `Jobs/{Date}` folder or CSV file, its jobs are automatically eligible again on the next run.
   - **Skip Already-Seen Jobs:** Skip any posting whose normalized `Company + Role` or `Job URL` is already in `seen_jobs.csv`.
   - **Target:** Deduplicate within the current run and collect **15-20 fresh, high-fit jobs per run** (or the user's requested count).
   - After saving the new CSV, re-sync `./Jobs/history/seen_jobs.csv`.

d. **Candidate-to-Job Fit Audit & Scoring:**
   Compare the job's requirements against `Data.json` (`owner.role`, `portfolio.summary`, `portfolio.caseStudies`, `jobSearch.resumeData`) and any loaded resume:
   - **Score (`0-100`):** Weight skill/stack overlap, role match, location/remote fit, and whether a direct `[Active MX]` hiring email was found.
   - **Tier:**
     - `Tier 1 - Strong Fit` (`80-100`)
     - `Tier 2 - Good Fit` (`60-79`)
     - `Tier 3 - Stretch` (`<60`)
   - **Issue_Case (Contact Channel):** Classify as `Direct Hiring Email`, `Founder/Manager Email`, or `General Role Email`.
   - **UI_Style_Notes (Fit Summary):** Record matched skills, key requirements, and any gap/note concisely.

e. **Tailored Application Email & Short Message Generation (Warm, Standout Application):**
   Write every application email as a **proper, polished, memorable email** - NOT a dry cold-mail template or generic form letter - so it stands out in a hiring manager's inbox and doesn't go unnoticed (**STRICT: Never use the em-dash character `—` anywhere in subjects, emails, or short messages; use commas, periods, or `-` instead**):
   - **Core Email Rules (Standout, Proper & Tailored):**
     - **Warm, professional, human voice:** Sound like an engaged, capable candidate writing directly to a teammate or hiring lead - confident, polite, and easy to read, with proper email structure.
     - **Lead with fit and real proof:** Connect 1-2 real projects, skills, or metrics from `Data.json` (`portfolio.summary`, `caseStudies`, `jobSearch.resumeData`) directly to the exact stack, product, or problem in their job post. Must pass the **swap test** (wouldn't fit another company if only the company name changed).
     - **Zero generic filler or AI clichés:** Avoid buzzwords like `"synergy"`, `"leverage"`, `"passionate self-starter"`, `"best-in-class"`, `"It's not X, it's Y"`, or robotic openers. Plain text only (at most one portfolio/resume link alongside `portfolio.website`).
   - **Email (`Email Pitch`, formatted for `OutreachUI` `splitEmailPitch`):**
     1. **Catchy, Specific Subject Line:** Write a clear, compelling Title-Case subject line (4-8 words, under 60 chars, no emojis or ALL CAPS) that highlights the role and your strongest hook so it doesn't get lost in the inbox (e.g., `Subject: {Role} at {Company} - {Top Skill/Proof}`, `Subject: Ready to Ship for {Company}'s {Role}`, `Subject: {Years} {Role} Interested in {Company}`).
     2. **Blank line** (`\n\n`)
     3. **Proper Salutation:** `Hi {Hiring Manager Name or Company Team},` (followed by `\n\n`)
     4. **Engaging Opening & Tailored Proof:** Start with a warm, specific 1-2 sentence hook showing why their `{Role}` / product caught your attention, followed by 1-2 concise `- ...` bullets (or 2 crisp sentences) highlighting your closest real achievements/projects from `Data.json` / resume that solve what they're hiring for (followed by `\n\n`).
     5. **Portfolio, Availability & Polite CTA:** Share `portfolio.website` (and `jobSearch.resumeUrl` if provided), mention availability (`jobSearch.noticePeriod` if relevant), and close with a polite, clear call-to-action (e.g., `"I'd love to share more or hop on a quick 15-minute intro call this week if the role is still open."`) (followed by `\n\n`).
     6. **Proper Regards & Signature:** Always end with a warm, professional sign-off such as `Best regards,` or `Warm regards,` (prepend it if `signature.emailClosing` doesn't already include one), followed on the next lines by `signature.emailClosing` from `./Data.json`.
   - **Short DM / WhatsApp / LinkedIn Note (`WhatsApp Pitch`):**
     2-3 short, warm, conversational lines mentioning the `{Role}`, your single strongest matching proof point, `portfolio.website`, and `signature.whatsappClosing` from `./Data.json`. Never print `"pending"` placeholders.

## 4. Output Folder & File Layout (`./Jobs/DD-MM-YYYY/`)
Create a date-stamped folder under `./Jobs/` using **`DD-MM-YYYY`** (for example, `./Jobs/10-12-2026/`) and save **two files** inside it:

1. **Jobs CSV (`OutreachUI`-Compatible):** `./Jobs/DD-MM-YYYY/HH-MM-SS.csv`
   - Exact columns expected by `OutreachUI`:
     `Name,Phone,Email,Website,Niche,City,Region,Platform,Load_Time_Ms,UI_Style_Notes,Issue_Case,Score,Tier,WhatsApp Pitch,Email Pitch`
   - Field mapping:
     - `Name`: `{Company Name} - {Role}`
     - `Phone`: Hiring/company phone or `"not listed"`
     - `Email`: Extracted email with `[Active MX]` / `[Active MX - Role]` / `[Dead MX]` tag (required; exclude postings without an email)
     - `Website`: Job Posting URL (or company careers URL)
     - `Niche`: `{Role Title}`
     - `City`: Job city or `"Remote"`
     - `Region`: Country / Region
     - `Platform`: Job board/source (e.g., `Greenhouse`, `Wellfound`, `Company Careers`)
     - `Load_Time_Ms`: Compensation / Work Mode (e.g., `Remote | Full-time` or `"N/A"`)
     - `UI_Style_Notes`: Matched skills & fit summary
     - `Issue_Case`: Contact channel (`Direct Hiring Email`, `Founder/Manager Email`, `General Role Email`)
     - `Score`: `0-100`
     - `Tier`: `Tier 1 - Strong Fit` / `Tier 2 - Good Fit` / `Tier 3 - Stretch`
     - `WhatsApp Pitch`: Short LinkedIn/WhatsApp outreach note
     - `Email Pitch`: Full email starting with `Subject: ...` followed by `\n\n` and the email body
2. **Application Emails TXT:** `./Jobs/DD-MM-YYYY/HH-MM-SS.txt`
   - Dedicated file containing quick-copy `Copy Email:`, `Job URL:`, `Fit Notes:`, ready-to-send email copy, and short DM for every job.

## 5. Spam Check & Auto-Rewrite (Run After Writing CSV + TXT)

After saving both files, run the spam scorer on the CSV (preferred — has clean `Name`/`Email` columns):

```bash
python3 ${CLAUDE_SKILL_DIR}/../spam-check/scripts/spam_score.py ./Jobs/DD-MM-YYYY/HH-MM-SS.csv
```

`${CLAUDE_SKILL_DIR}` is this skill's folder; resolve `../spam-check/scripts/spam_score.py` to the absolute path before running.

**Rewrite rule:** For every row with a score of **26 or above (HIGH / VERY HIGH RISK)**, or any row with a `[Dead MX]` tag:
- **Dead MX row:** drop it from the CSV and TXT entirely (the email will never deliver).
- **HIGH/VERY HIGH score:** rewrite the `Email Pitch` (and the matching block in the TXT) in-place. Keep the same 4-5 block structure, the tailored proof points, and the CTA. Only fix what was flagged: remove trigger words, replace AI cliches, drop ALL-CAPS words, add a proper closing if missing, shorten the subject to under 60 chars, remove HTML tags, reduce links to max 2, and replace any em-dash. Do not change the overall angle or proof points.
- After rewriting, re-run `spam_score.py` on the CSV. All remaining rows should score **≤ 25**. If any row still exceeds 25 after one rewrite pass, flag it in the run summary instead of looping.

**Run summary (append to the chat, not to the file):**
```
Spam check: N emails scanned
  - Rewritten: X (list names)
  - Dropped (Dead MX): Y (list names)
  - Remaining HIGH-risk: Z (list names, if any)
```

## 6. Activity Log
- If `./brand/assets.md` exists, append one line:
  `jobs refreshed YYYY-MM-DD - role=X, location=Y, rows=W`
