#!/usr/bin/env node
/**
 * Fast parallel job URL pre-checker for job-links & no-login-jobs.
 * Checks liveness, experience requirements, login walls, and maps known ATS URLs
 * directly to their no-login application form URLs without launching a browser.
 *
 * Usage:
 *   node .agents/skills/no-login-jobs/check_jobs.mjs <url1> <url2> ...
 *   node .agents/skills/no-login-jobs/check_jobs.mjs --file urls.txt [--max-exp 3]
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 8000;
const CONCURRENCY = 10;

const LOGIN_URL_PATTERNS = [
  /\/(login|signin|sign-in|signup|sign-up|auth|oauth)\b/i,
  /accounts\.google\.com/i,
  /linkedin\.com\/(uas|login)/i,
  /myworkdayjobs\.com/i,
  /naukri\.com/i,
  /wellfound\.com/i,
  /instahyre\.com/i,
  /cutshort\.io/i,
  /internshala\.com/i,
  /indeed\.com/i,
  /glassdoor\.com/i,
];

const CLOSED_TEXT_PATTERNS = [
  /no longer accepting applications/i,
  /this job (?:is|has) (?:been )?(?:closed|expired|filled)/i,
  /position has been filled/i,
  /job (?:not found|doesn't exist|does not exist)/i,
  /posting (?:has )?expired/i,
];

const LOGIN_TEXT_PATTERNS = [
  /sign in to apply/i,
  /log in to apply/i,
  /login to apply/i,
  /create an account to apply/i,
  /sign in with (?:google|linkedin) to apply/i,
];

function loadConfig() {
  let maxExp = 3;
  let excludeTitleKeywords = ["Senior", "Sr.", "Lead", "Staff", "Principal", "Architect", "Director", "VP", "Head of"];
  try {
    const raw = fs.readFileSync(path.resolve("Data.json"), "utf8");
    const data = JSON.parse(raw);
    if (typeof data?.jobSearch?.maxYearsExperience === "number") {
      maxExp = data.jobSearch.maxYearsExperience;
    }
    if (Array.isArray(data?.jobSearch?.excludeTitleKeywords)) {
      excludeTitleKeywords = data.jobSearch.excludeTitleKeywords;
    }
  } catch {
    // Fallback to defaults if Data.json is missing or invalid
  }
  return { maxExp, excludeTitleKeywords };
}

function loadSeenUrls(seenPath = path.resolve("JobLinks/history/seen_job_links.csv")) {
  const seen = new Set();
  try {
    const content = fs.readFileSync(seenPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/https?:\/\/[^\s,"]+/i);
      if (match) seen.add(normalizeUrl(match[0]));
    }
  } catch {
    // No seen file yet
  }
  return seen;
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    return u.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&#39;|&quot;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(html) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) return stripHtml(h1[1]).slice(0, 120);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) return stripHtml(title[1]).slice(0, 120);
  return "";
}

function checkTitleExclusion(title, excludeKeywords) {
  if (!title) return null;
  for (const kw of excludeKeywords) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\b${escaped}\\b`, "i");
    if (regex.test(title)) return kw;
  }
  return null;
}

function extractMinYearsExperience(text) {
  const matches = [];
  const patterns = [
    /(?:minimum|min\.?|at\s+least|requires?|requiring)\s+(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi,
    /(\d{1,2})\s*\+\s*(?:years?|yrs?)\s+(?:of\s+)?(?:experience|exp|relevant|professional|software|development|engineering|mobile|frontend|backend|full[- ]?stack)/gi,
    /(\d{1,2})\s*(?:-|to|–)\s*\d{1,2}\s*(?:years?|yrs?)\s+(?:of\s+)?(?:experience|exp)/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const yrs = parseInt(m[1], 10);
      if (yrs >= 0 && yrs <= 20) matches.push(yrs);
    }
  }
  if (matches.length === 0) return null;
  return Math.max(...matches);
}

function mapKnownAts(finalUrl, html) {
  const u = new URL(finalUrl);
  const host = u.hostname.toLowerCase();
  const cleanPath = u.pathname.replace(/\/+$/, "");

  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    const hasCaptcha = /g-recaptcha|h-captcha|turnstile/i.test(html);
    return {
      platform: "Greenhouse",
      applyUrl: finalUrl,
      status: "PASS_NO_LOGIN",
      notes: hasCaptcha ? "No login - Greenhouse direct form (CAPTCHA on submit)" : "No login - Greenhouse direct form",
    };
  }
  if (host === "jobs.lever.co") {
    const applyUrl = cleanPath.endsWith("/apply") ? finalUrl : `${u.origin}${cleanPath}/apply`;
    return {
      platform: "Lever",
      applyUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Lever /apply form",
    };
  }
  if (host === "jobs.ashbyhq.com") {
    const applyUrl = cleanPath.endsWith("/application") ? finalUrl : `${u.origin}${cleanPath}/application`;
    return {
      platform: "Ashby",
      applyUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Ashby /application form",
    };
  }
  if (host === "apply.workable.com") {
    const applyUrl = cleanPath.endsWith("/apply") ? `${u.origin}${cleanPath}/` : `${u.origin}${cleanPath}/apply/`;
    return {
      platform: "Workable",
      applyUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Workable /apply form",
    };
  }
  if (host.endsWith(".breezy.hr") && cleanPath.includes("/p/")) {
    const applyUrl = cleanPath.endsWith("/apply") ? finalUrl : `${u.origin}${cleanPath}/apply`;
    return {
      platform: "Breezy HR",
      applyUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Breezy HR /apply form",
    };
  }
  if (host.endsWith(".pinpointhq.com")) {
    return {
      platform: "Pinpoint",
      applyUrl: finalUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Pinpoint direct form",
    };
  }
  if (host.endsWith(".recruitee.com")) {
    const applyUrl = cleanPath.endsWith("/c/new") ? finalUrl : `${u.origin}${cleanPath}/c/new`;
    return {
      platform: "Recruitee",
      applyUrl,
      status: "PASS_NO_LOGIN",
      notes: "No login - Recruitee direct form",
    };
  }
  return null;
}

async function checkOne(rawUrl, { maxExp, excludeTitleKeywords, seenUrls }) {
  if (seenUrls.has(normalizeUrl(rawUrl))) {
    return { url: rawUrl, status: "SKIP_SEEN", notes: "Already in seen_job_links.csv" };
  }

  if (LOGIN_URL_PATTERNS.some((re) => re.test(rawUrl))) {
    return { url: rawUrl, status: "LOGIN_REQUIRED", notes: "Known login-gated platform URL" };
  }

  try {
    const res = await fetch(rawUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    const finalUrl = res.url || rawUrl;
    if (res.status >= 400) {
      return { url: rawUrl, finalUrl, status: "CLOSED", notes: `HTTP ${res.status}` };
    }

    if (LOGIN_URL_PATTERNS.some((re) => re.test(finalUrl))) {
      return { url: rawUrl, finalUrl, status: "LOGIN_REQUIRED", notes: "Redirected to login-gated URL" };
    }

    const html = await res.text();
    const text = stripHtml(html);
    const title = extractTitle(html);

    if (CLOSED_TEXT_PATTERNS.some((re) => re.test(text))) {
      return { url: rawUrl, finalUrl, title, status: "CLOSED", notes: "Job closed or expired" };
    }

    if (LOGIN_TEXT_PATTERNS.some((re) => re.test(text))) {
      return { url: rawUrl, finalUrl, title, status: "LOGIN_REQUIRED", notes: "Page requires sign-in/account" };
    }

    const excludedKw = checkTitleExclusion(title, excludeTitleKeywords);
    const minYearsFound = extractMinYearsExperience(text);
    const experienceFit =
      excludedKw || (minYearsFound !== null && minYearsFound > maxExp) ? "TOO_SENIOR" : "OK";

    if (experienceFit === "TOO_SENIOR") {
      return {
        url: rawUrl,
        finalUrl,
        title,
        status: "FILTERED_EXP",
        experienceFit,
        minYearsFound,
        excludedKeyword: excludedKw,
        notes: excludedKw
          ? `Excluded title keyword: ${excludedKw}`
          : `Requires ${minYearsFound}+ yrs (max ${maxExp})`,
      };
    }

    const ats = mapKnownAts(finalUrl, html);
    if (ats) {
      return {
        url: rawUrl,
        finalUrl,
        title,
        experienceFit,
        minYearsFound,
        ...ats,
      };
    }

    const hasDirectForm = /<form[\s>]/i.test(html) && /(resume|cv|upload|type=["']file["'])/i.test(html);
    return {
      url: rawUrl,
      finalUrl,
      title,
      platform: "Company Career",
      applyUrl: finalUrl,
      experienceFit,
      minYearsFound,
      status: hasDirectForm ? "PASS_NO_LOGIN" : "NEEDS_BROWSER_CHECK",
      notes: hasDirectForm ? "No login - Direct HTML form detected" : "Custom page; verify Apply button in browser",
    };
  } catch (err) {
    return {
      url: rawUrl,
      status: "NEEDS_BROWSER_CHECK",
      notes: `Fetch error (${err.name === "TimeoutError" ? "timeout" : err.message})`,
    };
  }
}

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let idx = 0;
  async function next() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const config = loadConfig();
  let maxExp = config.maxExp;
  let ignoreSeen = false;
  const urls = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--max-exp" && args[i + 1]) {
      maxExp = parseInt(args[++i], 10);
    } else if (args[i] === "--ignore-seen") {
      ignoreSeen = true;
    } else if (args[i] === "--file" && args[i + 1]) {
      const fileUrls = fs.readFileSync(args[++i], "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      urls.push(...fileUrls);
    } else if (args[i].startsWith("http")) {
      urls.push(args[i]);
    }
  }

  if (urls.length === 0) {
    console.error("Usage: node check_jobs.mjs [--max-exp 3] [--ignore-seen] [--file urls.txt] <url1> <url2> ...");
    process.exit(1);
  }

  const seenUrls = ignoreSeen ? new Set() : loadSeenUrls();
  const results = await runPool(
    urls,
    (u) => checkOne(u, { maxExp, excludeTitleKeywords: config.excludeTitleKeywords, seenUrls }),
    CONCURRENCY
  );

  console.log(JSON.stringify(results, null, 2));
}

main();
