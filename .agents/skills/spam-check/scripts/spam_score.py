#!/usr/bin/env python3
"""
spam_score.py — Score outreach emails for spam risk.

Usage:
  python3 spam_score.py <file1.csv> [file2.txt] ...
  python3 spam_score.py --csv ./ClientData/09-12-2026/HH-MM-SS.csv --txt ./ClientData/09-12-2026/HH-MM-SS.txt
  python3 spam_score.py ./Jobs/10-12-2026/HH-MM-SS.csv ./Jobs/10-12-2026/HH-MM-SS.txt

Output: per-email spam risk score (0-100) with flagged issues, then a summary.
"""

import csv
import os
import re
import sys
import argparse
from dataclasses import dataclass, field
from typing import List, Optional


# ── Spam trigger word lists ──────────────────────────────────────────────────

SPAM_TRIGGER_WORDS = [
    "free", "urgent", "act now", "click here", "limited", "no spam",
    "buy now", "special offer", "act today", "last chance", "win now",
    "you won", "claim your", "$10000", "guaranteed results", "risk free",
]

AI_CLICHE_PHRASES = [
    "synergy", "leverage", "unlock", "take it to the next level",
    "it's not x, it's y", "best in class", "passionate self starter",
    "game changer", "game changer", "cutting edge", "state of the art",
    "world class", "next level", "seamless integration",
]

SUBJECT_SPAM_WORDS = [
    "free", "urgent", "act now", "limited", "click", "no spam",
    "you won", "claim", "special offer", "last chance", "win",
    "100% free", "risk free",
]

EMOJI_PATTERN = re.compile(
    "["
    "\U0001F600-\U0001F64F"
    "\U0001F300-\U0001F5FF"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F780-\U0001F7FF"
    "\U0001F800-\U0001F8FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA00-\U0001FA6F"
    "\U0001FA70-\U0001FAFF"
    "]", flags=re.UNICODE,
)

HTML_TAG_RE = re.compile(r"<\s*(?:p|div|br|img|span|table|tr|td|h[1-6]|a|ul|ol|li|b|i|em|strong|font|center)\b", re.I)
URL_RE = re.compile(r"https?://[^\s]+", re.I)


# ── Data model ────────────────────────────────────────────────────────────────

@dataclass
class EmailIssue:
    category: str
    message: str
    points: int

    def __str__(self):
        return f"  [{self.points:+3d} pts] {self.category}: {self.message}"


@dataclass
class EmailResult:
    index: int
    name: str
    email_addr: str
    mx_tag: str
    subject: str
    body: str
    issues: List[EmailIssue] = field(default_factory=list)
    total_points: int = 0
    risk_label: str = ""
    inbox_likelihood: str = ""

    def add_issue(self, category: str, message: str, points: int):
        if points == 0:
            return
        self.issues.append(EmailIssue(category, message, points))
        self.total_points += points


# ── Scoring helpers ──────────────────────────────────────────────────────────

def split_subject_body(pitch_text: str):
    """Return (subject, body) from a pitch string that may or may not start with 'Subject:'."""
    text = pitch_text.strip()
    if text.lower().startswith("subject:"):
        # Find the first blank-line-separated block (subject) vs rest
        lines = text.split("\n")
        subject = re.sub(r"^subject:\s*", "", lines[0], flags=re.I).strip()
        # Body is everything after the first blank line or the subject line
        i = 1
        while i < len(lines) and lines[i].strip() == "":
            i += 1
        body = "\n".join(lines[i:])
        return subject, body
    # No explicit subject line — treat first line as subject if short
    lines = text.split("\n")
    if len(lines) > 1 and len(lines[0]) < 80 and not lines[0].startswith(("Hi", "Hello", "Dear")):
        subject = lines[0].strip()
        i = 1
        while i < len(lines) and lines[i].strip() == "":
            i += 1
        body = "\n".join(lines[i:])
        return subject, body
    return "", text


def extract_mx_tag(email_field: str) -> str:
    """Extract the MX tag like '[Active MX]' from an email field such as 'info@x.com [Active MX]'."""
    m = re.search(r"\[([^\]]+)\]\s*$", email_field.strip())
    return m.group(1) if m else "Untagged"


def check_subject(res: EmailResult):
    subject = res.subject
    if not subject:
        res.add_issue("Structure", "Missing or empty subject line", 10)
        return
    s_upper = subject.upper()
    s_len = len(subject)
    if s_len > 60:
        res.add_issue("Subject", f"Subject is {s_len} chars (recommended < 60)", 5)
    # ALL CAPS check
    alpha_chars = [c for c in subject if c.isalpha()]
    if alpha_chars:
        caps_ratio = sum(1 for c in alpha_chars if c.isupper()) / len(alpha_chars)
        if caps_ratio > 0.5:
            res.add_issue("Subject", "Subject contains mostly ALL CAPS words", 5)
    # Spam trigger words
    s_lower = subject.lower()
    found = [w for w in SUBJECT_SPAM_WORDS if w in s_lower]
    if found:
        res.add_issue("Subject", f"Spam trigger word(s) in subject: {', '.join(found)}", 5)
    # Emojis
    if EMOJI_PATTERN.search(subject):
        res.add_issue("Subject", "Emoji in subject line", 3)


def check_body(res: EmailResult):
    body = res.body.lower()
    body_raw = res.body

    # Spam trigger word density
    found_triggers = []
    for w in SPAM_TRIGGER_WORDS:
        if w in body:
            found_triggers.append(w)
    if found_triggers:
        res.add_issue("Body", f"Spam trigger word(s): {', '.join(found_triggers[:5])}", 5)

    # AI cliché phrases
    found_cliches = []
    for p in AI_CLICHE_PHRASES:
        if p in body:
            found_cliches.append(p)
    if found_cliches:
        res.add_issue("Body", f"AI cliché phrase(s): {', '.join(found_cliches[:4])}", 5)

    # Excessive exclamation marks
    excl_count = body_raw.count("!")
    if excl_count > 3:
        res.add_issue("Body", f"Excessive exclamation marks ({excl_count} found)", 5)

    # ALL CAPS ratio in body
    alpha_chars = [c for c in body_raw if c.isalpha()]
    if alpha_chars:
        caps_ratio = sum(1 for c in alpha_chars if c.isupper()) / len(alpha_chars)
        if caps_ratio > 0.10:
            res.add_issue("Body", f"ALL CAPS ratio {caps_ratio:.0%} (recommended < 10%)", 10)

    # Placeholder / incomplete markers
    for marker in ("pending", "not listed", "tbd", "todo"):
        if marker in body:
            res.add_issue("Body", f"Placeholder text '{marker}' found", 5)
            break

    # Multiple external URLs
    urls = URL_RE.findall(body_raw)
    if len(urls) > 2:
        res.add_issue("Body", f"{len(urls)} external links (keep to 1-2)", 5)

    # HTML tags in plain-text email
    if HTML_TAG_RE.search(body_raw):
        res.add_issue("Body", "HTML markup detected in plain-text email", 5)

    # Emojis in body
    emoji_count = len(EMOJI_PATTERN.findall(body_raw))
    if emoji_count > 2:
        res.add_issue("Body", f"{emoji_count} emoji in body (reduce to 0-2)", 3)


def check_structure(res: EmailResult):
    body = res.body

    # Salutation
    salutation_re = re.compile(r"^\s*(Hi|Hello|Dear|Hey)\s", re.M)
    if not salutation_re.search(body):
        res.add_issue("Structure", "No salutation (Hi / Hello / Dear) found in body", 5)

    # Signature / closing
    closing_re = re.compile(r"(Best regards|Warm regards|Sincerely|Thank you|Thanks|Cheers|Best|Regards)\b", re.I)
    if not closing_re.search(body):
        res.add_issue("Structure", "No professional closing (Best regards, etc.) found", 5)

    # Em dash check (from skill rules)
    if "—" in body:
        res.add_issue("Style", "Em-dash character found (use comma, period, or '-')", 2)


def check_deliverability(res: EmailResult):
    mx = res.mx_tag
    if "dead" in mx.lower():
        res.add_issue("Deliverability", f"Email tagged [{mx}] - domain has no MX records, mail will bounce", 15)
    elif "role" in mx.lower():
        res.add_issue("Deliverability", f"Email tagged [{mx}] - non-outreach role address, low response expected", 8)
    # Untagged - flag but don't penalise heavily
    elif mx == "Untagged":
        res.add_issue("Deliverability", "Email has no MX tag - run MX check before sending", 5)


def risk_label(score: int) -> str:
    if score <= 10:
        return "LOW RISK"
    elif score <= 25:
        return "MEDIUM RISK"
    elif score <= 45:
        return "HIGH RISK"
    else:
        return "VERY HIGH RISK"


def inbox_likelihood(score: int) -> str:
    if score <= 10:
        return "Likely inbox"
    elif score <= 25:
        return "Might reach inbox, check triggers"
    elif score <= 45:
        return "High chance of spam folder"
    else:
        return "Almost certain spam folder or bounce"


def score_single(res: EmailResult):
    check_subject(res)
    check_body(res)
    check_structure(res)
    check_deliverability(res)
    res.total_points = min(res.total_points, 100)
    res.risk_label = risk_label(res.total_points)
    res.inbox_likelihood = inbox_likelihood(res.total_points)
    return res


# ── File parsing ──────────────────────────────────────────────────────────────

def parse_csv(filepath: str) -> List[EmailResult]:
    results = []
    with open(filepath, "r", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or []
        name_col = next((c for c in ("Name", "Company", "Prospect") if c in fieldnames), None)
        email_col = next((c for c in ("Email",) if c in fieldnames), None)
        pitch_col = next((c for c in ("Email Pitch", "email_pitch") if c in fieldnames), None)
        if pitch_col is None:
            print(f"Warning: no 'Email Pitch' column found in {filepath}; columns: {fieldnames}")
            return results

        idx = 0
        for row in reader:
            idx += 1
            name = (row.get(name_col) or f"Row {idx}").strip()
            email_field = (row.get(email_col) or "").strip()
            pitch = (row.get(pitch_col) or "").strip()
            if not pitch:
                continue
            subject, body = split_subject_body(pitch)
            res = EmailResult(
                index=idx,
                name=name,
                email_addr=email_field,
                mx_tag=extract_mx_tag(email_field),
                subject=subject,
                body=body,
            )
            results.append(res)
    return results


def parse_txt(filepath: str) -> List[EmailResult]:
    """
    Parse the pitch TXT file. Each block starts with 'Copy Email:' and contains
    the ready-to-send email and DM. We look for the email body between the
    'Copy Email:' line and the next 'Copy Email:' / 'Copy Phone:' / block boundary.
    """
    results = []
    with open(filepath, "r", encoding="utf-8-sig") as f:
        content = f.read()

    # Split on blocks: find all email bodies — look for text between salutation and next block marker
    # Blocks are separated by multiple blank lines or "Copy Email:" lines
    blocks = re.split(r"(?=Copy\s+Email:)", content)
    idx = 0
    for block in blocks:
        if "Copy Email:" not in block:
            continue
        idx += 1

        # Extract the email address
        m = re.search(r"Copy\s+Email:\s*(.+)", block, re.I)
        email_field = m.group(1).strip() if m else ""

        # Find the email body: after the quick-copy header lines, before "Short DM" or next block
        # The email typically starts with "Subject:" or "Hi"
        email_body_match = re.search(
            r"(?:Subject:\s*.+?\n\n)?((?:Hi|Hello|Dear|Hey).+?)(?=\n*(?:Short DM|LinkedIn DM|Copy Email|Copy Phone|\Z))",
            block,
            re.DOTALL,
        )
        if email_body_match:
            email_text = email_body_match.group(1).strip()
        else:
            # Fallback: take everything after the header lines
            header_end = block.find("\n\n")
            email_text = block[header_end + 2:].strip() if header_end != -1 else block

        # Try to find subject from the block or the email text
        subj_m = re.search(r"Subject:\s*(.+)", block, re.I)
        subject = subj_m.group(1).strip() if subj_m else ""

        body = email_text
        # Strip the subject line from body if it's included
        if subject and body.startswith("Subject:"):
            lines = body.split("\n")
            i = 1
            while i < len(lines) and lines[i].strip() == "":
                i += 1
            body = "\n".join(lines[i:]).strip()

        name_m = re.search(r"Copy\s+Name:\s*(.+)", block, re.I)
        name = name_m.group(1).strip() if name_m else f"Block {idx}"

        if not body:
            continue

        res = EmailResult(
            index=idx,
            name=name,
            email_addr=email_field,
            mx_tag=extract_mx_tag(email_field),
            subject=subject,
            body=body,
        )
        results.append(res)

    return results


# ── Output ────────────────────────────────────────────────────────────────────

def print_result(res: EmailResult, separator: str = "-" * 60):
    print()
    print(separator)
    print(f"  #{res.index}  {res.name}  ->  {res.email_addr}")
    print(f"  Subject: {res.subject or '(none)'}")
    print(f"  Score:    {res.total_points}/100   {res.risk_label}   {res.inbox_likelihood}")
    if res.issues:
        print("  Issues:")
        for issue in res.issues:
            print(f"    {issue}")
    else:
        print("  No issues found. Clean email.")
    print(separator)


def print_summary(results: List[EmailResult]):
    if not results:
        print("\nNo email pitches found to score.")
        return

    total = sum(r.total_points for r in results)
    avg = total / len(results)
    low = sum(1 for r in results if r.total_points <= 10)
    med = sum(1 for r in results if 10 < r.total_points <= 25)
    high = sum(1 for r in results if 25 < r.total_points <= 45)
    very_high = sum(1 for r in results if r.total_points > 45)
    dead_mx = [r for r in results if "dead" in r.mx_tag.lower()]
    role_mx = [r for r in results if "role" in r.mx_tag.lower()]

    print()
    print("=" * 60)
    print(f"  SPAM RISK SUMMARY  ({len(results)} emails)")
    print("=" * 60)
    print(f"  Average score:    {avg:.1f}/100")
    print(f"  LOW      (0-10):  {low}")
    print(f"  MEDIUM   (11-25): {med}")
    print(f"  HIGH     (26-45): {high}")
    print(f"  V. HIGH  (46+):   {very_high}")
    if dead_mx:
        print(f"\n  ! {len(dead_mx)} email(s) with DEAD MX - mail will not deliver:")
        for r in dead_mx:
            print(f"      - #{r.index} {r.email_addr}")
    if role_mx:
        print(f"\n  ! {len(role_mx)} email(s) with ROLE MX - low response expected:")
        for r in role_mx:
            print(f"      - #{r.index} {r.email_addr}")
    print("=" * 60)


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Score outreach emails for spam risk")
    parser.add_argument("files", nargs="*", help="CSV and/or TXT pitch files")
    args = parser.parse_args()

    if not args.files:
        parser.print_help()
        sys.exit(1)

    all_results: List[EmailResult] = []
    for filepath in args.files:
        if not os.path.isfile(filepath):
            print(f"Warning: {filepath} not found, skipping.")
            continue
        if filepath.lower().endswith(".csv"):
            parsed = parse_csv(filepath)
        elif filepath.lower().endswith(".txt"):
            parsed = parse_txt(filepath)
        else:
            # Try CSV first, fall back to TXT
            parsed = parse_csv(filepath)
            if not parsed:
                parsed = parse_txt(filepath)
        for res in parsed:
            all_results.append(res)

    if not all_results:
        print("No email pitches found in the provided file(s).")
        sys.exit(0)

    for res in all_results:
        score_single(res)
        print_result(res)

    print_summary(all_results)


if __name__ == "__main__":
    main()
