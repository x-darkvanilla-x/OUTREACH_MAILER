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
   - **Auto-Sync Before & After Every Run:** Rebuild `./ClientData/seen_businesses.csv` by scanning all existing `./ClientData/*/multi_region_prospects_*.csv` files. If the user deletes any `ClientData/{Date}` folder or CSV file, its businesses are automatically removed from `seen_businesses.csv` on the next run.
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
i. **Pitch Generation (Email & WhatsApp — using the `cold-email` skill):**
   Read and apply `./.agents/skills/cold-email/SKILL.md` when writing all outreach copy (**STRICT: Never use the em-dash character `—` anywhere in subjects, emails, or WhatsApp messages; use commas, periods, or `-` instead**):
   - **Core `cold-email` Rules for Every Email:**
     - **Peer voice, ruthlessly short:** Sound like a sharp colleague sharing a real observation, not a vendor pitching. Use contractions. Cut every sentence that doesn't move them toward replying.
     - **Lead with their world:** "You/your" should dominate over "I/we." Never open with `"I came across..."`, `"I hope this email finds you well"`, or `"My name is..."`.
     - **Personalization connected to the problem:** Tie the specific detail from their site (`<h1>`, `<title>`, `Platform`, `Load_Time_Ms`, or booking flow) directly to the conversion/SEO issue you spotted. Must pass the **swap test** (wouldn't make sense if pasted onto another business).
     - **Zero AI tells or jargon:** No `"synergy"`, `"leverage"`, `"unlock"`, `"take it to the next level"`, `"It's not X, it's Y"` contrast reveals, `"no X, no Y, no Z"` lists, self-answered questions, or colon reveals. Plain text only (no HTML, images, or multiple links; at most one portfolio link from `./Data.json`).
   - **Email with Subject & Closing (`Email Pitch`):** (~3-4 short blocks separated by blank lines `\n\n` for clean readability and `OutreachUI` compatibility, using `./Data.json` values)
     1. **Subject line (`Subject: ...`):** Short, boring, internal-looking — **2-4 words, lowercase, no punctuation tricks, no emojis, no prospect/city pitch** (e.g., `Subject: mobile tap to call`, `Subject: slow mobile load`, `Subject: booking link on mobile`).
     2. **Salutation** (followed by `\n\n`): `Hi {Name} team,` (or owner's first name if known).
     3. **Observation -> Problem (connected to their real audit findings):** In 2-3 tight lines (or 2 concise `- ...` bullets max), call out the **highest-impact real faults** detected on their `{Platform}` site — e.g., missing mobile viewport, exact slow load time (`Load_Time_Ms >= 1000`, e.g., `2.8s`), `Case A/B/C` first-screen tap-to-call/booking gap, missing sticky Call/Book CTA, or missing `<h1>`/meta description (for `Case D`, note 1-2 concrete mobile hero/sticky CTA uplifts). Never use generic boilerplate.
     4. **Low-friction ask & proof:** Offer one concrete, low-friction next step — e.g., a soft done-for-you offer (`portfolio.freeOffer` + `portfolio.website` from `./Data.json`), an interest CTA (`"Want me to send over the 2-minute breakdown?"`), or a 1/2/3 numbered menu.
     5. **Quick-Copy Contact Block (in TXT, outside message body):** Always show `Copy Email: {email}` and `Copy Phone: {phone}` at the top of each prospect block in `pitches_*.txt` for 1-click copying. Never print `"pending"` inside the sendable email or WhatsApp text.
     6. **Professional closing (multi-line):** Use `signature.emailClosing` from `./Data.json`.
   - **WhatsApp Message (`WhatsApp Pitch`):** (~2-3 short lines, conversational, zero AI tells) Mention the top 1-2 specific issues found on their site (e.g., load time, hidden tap-to-call/booking CTA, or missing SEO tags) with a simple reply ask and `signature.whatsappClosing` from `./Data.json`. Never print `"pending"` placeholders.

## 4. Output Folder & File Layout (`./ClientData/`)
Create a date-stamped folder under `./ClientData/` using **`DD-MM-YYYY`** (for example, `./ClientData/09-12-2026/`) and save **two files** inside it:

1. **Prospect Data CSV:** `./ClientData/DD-MM-YYYY/multi_region_prospects_YYYYMMDD_HHMMSS.csv`
   - Columns: `Name,Phone,Email,Website,Niche,City,Region,Platform,Load_Time_Ms,UI_Style_Notes,Issue_Case,Score,Tier,WhatsApp Pitch,Email Pitch`
2. **Pitch Data File:** `./ClientData/DD-MM-YYYY/pitches_YYYYMMDD_HHMMSS.txt`
   - Dedicated file containing every prospect's quick-copy contact info and ready-to-send outreach copy.

## 5. Activity Log
- If `./brand/assets.md` exists, append one line:
  `multi-region prospects refreshed YYYY-MM-DD - region=X, niche=Y, city=Z, rows=W`
