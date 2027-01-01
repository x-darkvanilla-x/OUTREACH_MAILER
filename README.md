# Apply Jobs Tracker (`/job-links` & `/no-login-jobs`)

Job discovery and manual application tracker powered by Node.js and Express.

## Setup (One-Time)

1. **Prerequisites:** Node.js (v18+) on Windows.
2. **Create your config:**
   ```powershell
   Copy-Item Data.example.json Data.json
   ```
   Edit [`Data.json`](Data.json) with your `owner` details (`name`, `phone`, `email`) and `jobSearch` preferences (`targetRoles`, `workMode`, `locations`, `noticePeriod`, `expectedSalary`, `excludeCompanies`, `resumeData` & `links`).
3. **Add your resume:**
   Place your `resume.pdf` in the workspace root (matching `jobSearch.resumePath` in `Data.json`).
4. **Install UI dependencies:**
   ```powershell
   cd outreach-ui
   npm install
   ```
   *(Optional)* To rebuild `OutreachUI.exe` from [`outreach-ui/OutreachUILauncher.cs`](outreach-ui/OutreachUILauncher.cs):
   ```powershell
   C:\Windows\Microsoft.NET\Framework64\v4.0.319\csc.exe /nologo /target:exe /optimize /out:OutreachUI.exe outreach-ui\OutreachUILauncher.cs
   ```

## How to Use

### Step 1: Find Jobs
Run one of the skills in chat to generate a ranked CSV under `./JobLinks/`:
- **`/job-links`** — Searches open jobs matching `Data.json` (e.g. `/job-links remote React roles`).
- **`/no-login-jobs`** (or `job links remote no login jobs`) — Filters results to only direct application forms that do **not** require account creation, login, or OAuth.

Already-seen URLs are tracked in `JobLinks/history/seen_job_links.csv` so repeat runs skip duplicates.

### Step 2: Open the Apply Jobs Tracker
Double-click `OutreachUI.exe` (or run `npm start` inside `outreach-ui/`). Your browser opens to `http://127.0.0.1:3456`.

### Step 3: Apply Manually & Track Progress
1. **Pick a CSV** from the **CSV File** dropdown in the left sidebar (newest `JobLinks/` files appear first; click **Rescan** after generating a new CSV).
2. **Filter jobs** using **Pending**, **Applied**, **Skipped**, or **All**.
3. **Use Quick Copy** at the top (`Name`, `Email`, `Phone`, `LinkedIn`, `GitHub`, `Portfolio`, `Resume Path`) to paste your details into forms quickly.
4. Click **Open Apply Link ↗** to open the application page in a new tab and submit your application manually.
5. Add optional notes in the job's text box, then click **✓ Mark Applied** (or **Skip**).
   - Status and notes are saved back to the active CSV **and** synced to `JobLinks/applied_jobs.csv` so you always have one master log of applied jobs.
