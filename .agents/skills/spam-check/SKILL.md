---
name: spam-check
description: Score outreach emails (from find-business CSV/TXT or find-job CSV/TXT) for spam risk and inbox deliverability. Flags trigger words, AI cliches, ALL CAPS, missing structure, MX issues, and more. Run after generating pitches, before sending.
when_to_use: spam check, will this email go to spam, inbox score, deliverability check, spam risk, email audit, check my pitches, are my emails safe, spam score
argument-hint: "[file or folder to check], e.g. ./ClientData/09-12-2026/ or ./Jobs/10-12-2026/"
---

# Spam & Deliverability Check

Score every outreach email before sending so you don't land in the spam folder.

## Inputs

This skill accepts any file or folder produced by `find-business` or `find-job`:

| Source | Files to check |
|---|---|
| `find-business` | `./ClientData/DD-MM-YYYY/HH-MM-SS.csv` and `HH-MM-SS.txt` |
| `find-job` | `./Jobs/DD-MM-YYYY/HH-MM-SS.csv` and `HH-MM-SS.txt` |
| Any CSV with an `Email Pitch` column | Pass the CSV path |
| Any TXT with `Copy Email:` blocks | Pass the TXT path |

If the user passes a folder, auto-detect the `.csv` and `.txt` files inside. If no argument is given, use the most recent date-stamped folder found under `./ClientData/` or `./Jobs/`.

## How to Run

**Always run the scoring script first** — it does the mechanical checks (trigger words, ALL CAPS ratio, missing salutation, HTML in plain-text, excessive links, em-dash, MX tags, subject length). It is deterministic and fast.

```bash
python3 ${CLAUDE_SKILL_DIR}/scripts/spam_score.py <file1> [file2] ...
```

Examples:
```bash
# Check a specific run
python3 ${CLAUDE_SKILL_DIR}/scripts/spam_score.py \
  ./ClientData/09-12-2026/HH-MM-SS.csv \
  ./ClientData/09-12-2026/HH-MM-SS.txt

# Check a job run
python3 ${CLAUDE_SKILL_DIR}/scripts/spam_score.py \
  ./Jobs/10-12-2026/HH-MM-SS.csv \
  ./Jobs/10-12-2026/HH-MM-SS.txt

# Check just the TXT file (contains both CSV email pitches and DMs)
python3 ${CLAUDE_SKILL_DIR}/scripts/spam_score.py ./ClientData/09-12-2026/HH-MM-SS.txt
```

`${CLAUDE_SKILL_DIR}` is this skill's folder. Outside Claude Code, use the absolute path to `.agents/skills/spam-check`.

## What the Script Scores (per email, 0-100 total)

| Category | What it checks | Points |
|---|---|---|
| **Subject** | Empty/missing, length >60, ALL CAPS ratio, spam trigger words, emoji | 3-15 |
| **Body — triggers** | Spam words ("free", "urgent", "act now", etc.), AI cliches ("synergy", "leverage", "unlock", etc.) | 5 |
| **Body — style** | Excessive exclamation marks (>3), ALL CAPS ratio (>10%), placeholder text ("pending", "TBD") | 3-10 |
| **Body — structure** | HTML markup in plain-text email, >2 external links, >2 emoji | 3-5 |
| **Structure** | Missing salutation, missing closing/signature | 5 each |
| **Style** | Em-dash character `—` (forbidden in all pitches) | 2 |
| **Deliverability** | `[Dead MX]` (mail will bounce), `[Active MX - Role]` (low response), no MX tag | 5-15 |

**Risk bands:** 0-10 LOW · 11-25 MEDIUM · 26-45 HIGH · 46+ VERY HIGH

## What to Do With the Results

After the script output, present to the user:

1. **Summary table** — one row per email: name, email, score, risk band, top issue.
2. **Dead-MX warnings** — call these out explicitly. These emails will never be delivered. Advise removing them before sending.
3. **Common patterns** — if the same trigger word or structural gap appears across many emails, flag it once with the affected count.
4. **Quick fixes** — for each HIGH/VERY HIGH email, list the specific change needed (e.g., "remove 'urgent' from subject", "add closing signature").

### When to fix in-place

If the user asks to fix the issues, edit the CSV and TXT files in-place. The email body is stored in the `Email Pitch` CSV column and in the TXT block. Make targeted edits — don't rewrite the whole email. Preserve the 4-5 block structure and `\n\n` separators that `OutreachUI` expects.

## Edge Cases

- **CSV has no `Email Pitch` column** — the script warns and skips that file. Tell the user and point them to `find-business` / `find-job` to regenerate.
- **TXT file has no `Copy Email:` blocks** — the script treats it as free-text and scores whatever it finds. If nothing is found, it exits cleanly.
- **Both CSV and TXT present in the same run** — the TXT file's email bodies mirror the CSV's `Email Pitch` column, so scoring both will double-count. Pick one. Prefer the CSV (it has the `Name` and `Email` fields that map cleanly to results).
- **`./Data.json` not validated** — the MX tags in the CSV come from the `find-business` / `find-job` runs. If the tags are missing (Untagged), the script flags them but does not re-run the MX check.
