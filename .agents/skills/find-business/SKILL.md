---
name: find-business
description: International multi-region prospect generator - excludes pharmacies/clinics and prospects without email, focuses on email/phone + website issues
---

# International Multi-Region Prospect & Pitch Generator

## 1. Niches (Configurable via `./Data.json`)
Read `niches` from `./Data.json` so the user can target only the industries they want (for example, `["cafe", "gym"]`).
If `niches` is empty or omitted, fall back to the default list (Pharmacy/Clinics excluded):
- gym, restaurant, lawyer, coffee shop, retail store, beauty salon, tour operator, event venue, accounting firm, IT service provider, hospital, real estate agency, coaching center, pet grooming

## 2. Cities per Region
- **Maharashtra:** Mumbai, Pune, Nagpur, Thane, Nashik, Pimpri-Chinchwad, Aurangabad, Solapur, Kolhapur, Amravati
- **India (outside Maharashtra):** Delhi, Bangalore, Chennai, Kolkata, Hyderabad, Ahmedabad, Jaipur, Lucknow, Coimbatore, Chandigarh
- **US/UK:** New York, Los Angeles, Chicago, London, Manchester, Birmingham, Toronto, Sydney, Melbourne, Dublin

## 3. On-Demand Execution Rules (Run Manually Whenever Needed)
0. **Validate `./Data.json` First (Required Before Running):**
   - Check if `./Data.json` exists in the workspace root. If missing, tell the user to copy `./Data.example.json` to `./Data.json` and fill in their details, then stop.
   - Read `./Data.json` and check `owner.name`, `owner.email`, `owner.phone`, and `portfolio.website`. If any still contain example placeholders (`"Your Name"`, `"you@example.com"`, `"+1 000 000 0000"`, `"https://yourportfolio.com"`), **stop and ask the user to update `./Data.json` with their real brand/portfolio details before generating pitches.**
   - Load `owner`, `portfolio` (`website`, `caseStudies`, `services`, `freeOffer`), `niches`, and `signature` (`emailClosing`, `whatsappClosing`).
a. **Fixed Region Order:** `[Maharashtra, India, US/UK]` (`region_index` = `0, 1, 2`). Record all three regions (or use the user's region/city override).
b. **Niche Selection:** Use the user's niche override if provided; otherwise pick from `Data.json -> niches` using `day_of_year % len(niches)`.
c. **City Selection:** For each region, pick a starting city from its region list using `(day_of_year + region_index) % len(cities)` (or use a specific city if requested).
d. **Search Queries (6-8 per region):**
   - `"{niche} {city}"`
   - `"best {niche} {city}"`
   - `"{niche} in {city}"`
   - `"top {niche} {city}"`
   - `"affordable {niche} {city}"` (if applicable)
   - `"{niche} contact {city}"`
   Skip any query that fails and continue.
e. **Extraction & Deep Contact Lookup:** Extract Name, Website URL, Phone, and Email.
   - Do **not** stop at the homepage: also check `/contact`, `/contact-us`, `/about`, `/locations`, and footer links, extracting both `tel:`/`mailto:` links and plain-text phone numbers/emails.
   - If Phone or Email is still missing, run a targeted search (`"{name} {city}" phone email`). If Phone is still missing, fall back to `"not listed"`. **If Email is still missing, exclude/skip the prospect (never fall back to `"not listed"` for Email).**
   - **Email MX & Activity Flag:** For every extracted email, query its domain's DNS MX records and flag it in brackets:
     - `[Active MX]` if the domain has valid MX records
     - `[Active MX - Role]` if MX is active but the address is a non-outreach role (e.g., `press@`, `noreply@`)
     - `[Dead MX]` if the domain has no MX records or fails DNS resolution
   - **Email Required (Hard Filter):** Exclude any prospect that does not have an extracted email address (do not save `"not listed"` or empty email rows). Keep active entries (not "permanently closed"). **Exclude pharmacies and clinics.**
f. **Cross-Run Deduplication (`seen_businesses.csv`) & 30-Client Target:**
   - **Auto-Sync Before & After Every Run:** Rebuild `./ClientData/seen_businesses.csv` by scanning all existing `./ClientData/*/*.csv` files. If the user deletes any `ClientData/{Date}` folder or CSV file, its businesses are automatically removed from `seen_businesses.csv` on the next run.
   - **Skip Already-Seen Businesses:** Skip any prospect whose normalized `Name + City` or `Domain` is already in `seen_businesses.csv`.
   - **30-Client Target:** Deduplicate within the current run by `Name + City`. **Always collect 10 unique fresh prospects per region (30 clients total per run)** (or 30 total across the user's requested regions/cities).
   - After saving the new CSV, re-sync `./ClientData/seen_businesses.csv` so the new 30 prospects are recorded.
g. **UI, Style & First-Screen Audit:** Strip `<script>`, `<style>`, `<svg>`, and `<noscript>` tags, then inspect the homepage for:
   - **First-Screen Visibility:** `tel:` link / phone number, `mailto:` / email, contact CTA, and menu / booking / order button in the `<header>` and hero section.
   - **UI & Mobile Readiness:** `<meta name="viewport">`, sticky/fixed header or CTA, primary hero CTA button, and page load time (ms).
   - **Style & Platform:** Website platform/builder (WordPress, Shopify, Squarespace, Wix, Webflow, Toast/Square, or Custom), font/theme cues (e.g., Google Fonts, dark/light styling), and SEO basics (missing meta description, generic `<title>` like "Home", missing `<h1>`).
   - **Trust & Conversion Signals:** Social links (Instagram/Facebook), third-party ordering/booking (OpenTable, Resy, Toast, Square, Deliveroo), and review/heritage mentions.
   Record these into `Platform`, `UI_Style_Notes`, and `Load_Time_Ms` so every prospect has concrete UI/style context.
h. **Website Issue Classification:** Combine first-screen contact checks with UI/style findings to classify the primary conversion gap:
   - **Case A: Phone/Email not on first screen** (exists on site, missing above the fold)
   - **Case B: No clear contact method prominent** (no phone/email/contact CTA on first screen)
   - **Case C: Online booking/menu/hero CTA hard to find**
   - **Case D: Website has clear contact info on first screen**
i. **Pitch Generation (Email & WhatsApp - Warm, Standout Outreach):**
   Write every email as a **proper, polished, high-response email** - NOT a dry or generic cold-mail blast - so it stands out in a crowded inbox and doesn't go unnoticed (**STRICT: Never use the em-dash character `—` anywhere in subjects, emails, or WhatsApp messages; use commas, periods, or `-` instead**):
   - **Core Email Rules (Standout, Human & Proper):**
     - **Warm, confident, human tone:** Sound like a thoughtful specialist reaching out with something genuinely useful for their business, not an automated cold-email template. Write in clear, natural sentences with proper email etiquette.
     - **Specific to their business (Pass the Swap Test):** Reference real details from their site (`<h1>`, `<title>`, `Platform`, `Load_Time_Ms`, or booking/contact flow) and explain the real-world customer impact (e.g., mobile visitors leaving before calling or booking).
     - **Zero spam triggers or AI clichés:** Avoid buzzwords like `"synergy"`, `"leverage"`, `"unlock"`, `"take it to the next level"`, `"complimentary audit"`, `"It's not X, it's Y"`, or pushy sales hype. Plain text only (no HTML, images, or multiple links; **0-1 link total across the entire email including signature**, never repeat the portfolio URL in both the body and signature).
     - **Varied phrasing (avoid template fingerprinting):** Do NOT reuse the exact same opening (`"I came across..."`) or closing (`"quick 2-minute walkthrough"`) across every prospect. Vary sentence structure, transitions, and CTA wording across the batch while keeping emails concise (3-5 short sentences).
   - **Email with Subject, Proper Body & Regards (`Email Pitch`):** (~4-5 clean blocks separated by blank lines `\n\n` for readability and `OutreachUI` compatibility, using `./Data.json` values)
     1. **Non-Salesy, Conversational Subject Line (`Subject: ...`):** Write a natural, lowercase or sentence-case subject line (3-6 words, under 50 chars, no emojis, ALL CAPS, or salesy hype like `"Capture More Leads"` or `"Mobile Contact Gap"`). Examples: `Subject: quick question about {Name}`, `Subject: {Name} mobile site`, `Subject: question about {Name}'s site`, `Subject: {Name} on mobile`.
     2. **Proper Salutation** (followed by `\n\n`): `Hi {Name} team,` (or owner's first name if known).
     3. **Direct, Specific Observation:** Open naturally with a real detail from their `{Platform}` site in 2-3 crisp sentences - e.g., exact slow load time (`Load_Time_Ms >= 1000`, e.g., `2.8s`), `Case A/B/C` first-screen tap-to-call/booking gap, missing sticky Call/Book CTA, or missing `<h1>`/meta description (for `Case D`, note 1-2 concrete mobile hero/sticky CTA uplifts). Never use generic boilerplate.
     4. **Low-Friction CTA (0-1 link total):** Ask a simple, varied yes/no question without repeating the signature link (e.g., *"Want me to send over the 2-3 quick fixes I spotted?"*, *"Happy to share a short note on what to tweak if you're interested."*, or *"Would you like me to send a quick 2-line breakdown?"*). Do not paste `portfolio.website` in the body if it is already in `signature.emailClosing`.
     5. **Quick-Copy Contact Block (in TXT, outside message body):** Always show `Copy Email: {email}` and `Copy Phone: {phone}` at the top of each prospect block in the `HH-MM-SS.txt` pitch file for 1-click copying. Never print `"pending"` inside the sendable email or WhatsApp text.
     6. **Proper Regards & Signature (multi-line):** Always end with a warm, professional sign-off such as `Best regards,` or `Warm regards,` (prepend it if `signature.emailClosing` doesn't already include one), followed on the next lines by `signature.emailClosing` from `./Data.json`.
   - **WhatsApp Message (`WhatsApp Pitch`):** (~2-3 short lines, warm and conversational, zero AI tells) Mention the top 1-2 specific issues found on their site (e.g., load time, hidden tap-to-call/booking CTA, or missing SEO tags) with a polite reply ask and `signature.whatsappClosing` from `./Data.json`. Never print `"pending"` placeholders.

## 4. Output Folder & File Layout (`./ClientData/`)
Create a date-stamped folder under `./ClientData/` using **`DD-MM-YYYY`** (for example, `./ClientData/09-12-2026/`) and save **two files** inside it:

1. **Prospect Data CSV:** `./ClientData/DD-MM-YYYY/HH-MM-SS.csv`
   - Columns: `Name,Phone,Email,Website,Niche,City,Region,Platform,Load_Time_Ms,UI_Style_Notes,Issue_Case,Score,Tier,WhatsApp Pitch,Email Pitch`
2. **Pitch Data File:** `./ClientData/DD-MM-YYYY/HH-MM-SS.txt`
   - Dedicated file containing every prospect's quick-copy contact info and ready-to-send outreach copy.

## 5. Spam Check & Auto-Rewrite (Run After Writing CSV + TXT)

After saving both files, run the spam scorer on the CSV (preferred — has clean `Name`/`Email` columns):

```bash
python3 ${CLAUDE_SKILL_DIR}/../spam-check/scripts/spam_score.py ./ClientData/DD-MM-YYYY/HH-MM-SS.csv
```

`${CLAUDE_SKILL_DIR}` is this skill's folder; resolve `../spam-check/scripts/spam_score.py` to the absolute path before running.

**Rewrite rule:** For every row with a score of **26 or above (HIGH / VERY HIGH RISK)**, or any row with a `[Dead MX]` tag:
- **Dead MX row:** drop it from the CSV and TXT entirely (the email will never deliver).
- **HIGH/VERY HIGH score:** rewrite the `Email Pitch` (and the matching block in the TXT) in-place. Keep the same 4-5 block structure, the specific audit insight, and the CTA. Only fix what was flagged: remove trigger words, replace AI cliches, drop ALL-CAPS words, add a proper closing if missing, shorten the subject to under 50 chars, remove HTML tags, reduce links to max 1 (never repeat the URL in body + signature), and replace any em-dash. Do not change the overall angle or proof points.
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
  `multi-region prospects refreshed YYYY-MM-DD - region=X, niche=Y, city=Z, rows=W`
