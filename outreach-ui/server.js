const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const LOG_LIMIT = 300;
const logBuffer = [];
const sseClients = new Set();

function addLog(level, message) {
  const entry = {
    ts: new Date().toISOString(),
    level: level || 'info',
    message: String(message || ''),
  };
  logBuffer.push(entry);
  if (logBuffer.length > LOG_LIMIT) logBuffer.shift();
  const timeStr = new Date(entry.ts).toLocaleTimeString('en-GB', { hour12: false });
  const line = `[${timeStr}] [${entry.level.toUpperCase()}] ${entry.message}`;
  if (entry.level === 'error') console.error(line);
  else console.log(line);
  const payload = `data: ${JSON.stringify(entry)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

app.get('/api/logs', (req, res) => {
  res.json({ logs: logBuffer });
});

app.get('/api/logs/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(`event: init\ndata: ${JSON.stringify(logBuffer)}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function getWorkspaceRoot() {
  const candidates = [
    path.resolve(__dirname, '..'),
    process.cwd(),
    __dirname,
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'Data.json'))) return dir;
  }
  return candidates[0];
}

function findDefaultJobLinksDir() {
  const candidates = [
    path.resolve(__dirname, '..', 'JobLinks'),
    path.resolve(process.cwd(), 'JobLinks'),
    path.resolve(__dirname, 'JobLinks'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return candidates[0];
}

function loadResumeInfo() {
  const root = getWorkspaceRoot();
  const dataJsonPath = path.join(root, 'Data.json');
  let resumeRel = './resume.pdf';
  if (fs.existsSync(dataJsonPath)) {
    try {
      const d = JSON.parse(fs.readFileSync(dataJsonPath, 'utf8'));
      if (d.jobSearch?.resumePath) resumeRel = d.jobSearch.resumePath;
    } catch {}
  }
  const candidates = [
    path.resolve(root, resumeRel),
    path.join(root, 'resume.pdf'),
    path.join(root, 'Resume.pdf'),
  ];
  const foundPath = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile()) || '';
  return { exists: Boolean(foundPath), path: foundPath };
}

const APPDATA_DIR = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const CONFIG_PATH = path.join(APPDATA_DIR, 'OutreachUI', 'config.json');

function loadConfig() {
  let cfg = { jobLinksDir: findDefaultJobLinksDir() };
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (raw.jobLinksDir) cfg.jobLinksDir = raw.jobLinksDir;
      else if (raw.appliedJobsDir && path.basename(path.resolve(raw.appliedJobsDir)).toLowerCase() !== 'appliedjobs') {
        cfg.jobLinksDir = raw.appliedJobsDir;
      }
    } catch {}
  }
  return cfg;
}

function saveConfig(newCfg) {
  const merged = { ...loadConfig(), ...newCfg };
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({ jobLinksDir: merged.jobLinksDir }, null, 2), 'utf8');
  return merged;
}

app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  res.json({ jobLinksDir: cfg.jobLinksDir || findDefaultJobLinksDir() });
});

app.post('/api/config', (req, res) => {
  const body = req.body || {};
  const trimmed = String(body.jobLinksDir ?? '').trim();
  const saved = saveConfig({ jobLinksDir: trimmed || findDefaultJobLinksDir() });
  addLog('info', `Folder updated: ${saved.jobLinksDir}`);
  res.json({ ok: true, jobLinksDir: saved.jobLinksDir });
});

// RFC-4180 CSV parser handling multiline quoted fields and escaped quotes
function parseCSV(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cur);
        cur = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).filter((r) => r.some((c) => c.trim() !== '')).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (r[idx] ?? '').trim();
    });
    return obj;
  });
}

const APPLY_JOBS_HEADERS = ['Date', 'Company', 'Role', 'Location', 'Platform', 'Job_URL', 'Status', 'Notes'];

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function serializeCSV(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => csvEscape(r[h] ?? '')).join(','));
  }
  return lines.join('\n') + '\n';
}

function normalizeJobUrl(u) {
  return String(u || '').trim().replace(/\/+$/, '').toLowerCase();
}

function getJobUrlFromRow(r) {
  return r.Apply_Link || r['Apply Link'] || r.Job_URL || '';
}

function getCsvHeadersForRows(rows, fallbackHeaders) {
  const seen = new Set();
  const headers = [];
  for (const r of rows) {
    for (const k of Object.keys(r || {})) {
      if (k && !seen.has(k)) {
        seen.add(k);
        headers.push(k);
      }
    }
  }
  if (!headers.length) return [...fallbackHeaders];
  for (const reqCol of ['Status', 'Notes']) {
    if (!seen.has(reqCol)) {
      seen.add(reqCol);
      headers.push(reqCol);
    }
  }
  return headers;
}

function loadCandidateQuickInfo() {
  const root = getWorkspaceRoot();
  const dataJsonPath = path.join(root, 'Data.json');
  const resumeInfo = loadResumeInfo();
  const info = {
    name: '',
    email: '',
    phone: '',
    website: '',
    linkedin: '',
    github: '',
    noticePeriod: '',
    resumePath: resumeInfo.path || '',
  };
  if (fs.existsSync(dataJsonPath)) {
    try {
      const d = JSON.parse(fs.readFileSync(dataJsonPath, 'utf8'));
      info.name = d.owner?.name || '';
      info.email = d.owner?.email || '';
      info.phone = d.owner?.phone || '';
      info.website = d.jobSearch?.links?.portfolio || d.jobSearch?.resumeData?.links?.portfolio || d.portfolio?.website || '';
      info.linkedin = d.jobSearch?.links?.linkedin || d.jobSearch?.resumeData?.links?.linkedin || '';
      info.github = d.jobSearch?.links?.github || d.jobSearch?.resumeData?.links?.github || '';
      info.noticePeriod = d.jobSearch?.noticePeriod || '';
    } catch {}
  }
  return info;
}

function ensureMasterAppliedCsv(jobLinksDir) {
  const masterPath = path.join(jobLinksDir, 'applied_jobs.csv');
  if (!fs.existsSync(masterPath)) {
    fs.mkdirSync(jobLinksDir, { recursive: true });
    fs.writeFileSync(masterPath, APPLY_JOBS_HEADERS.join(',') + '\n', 'utf8');
  }
  return masterPath;
}

app.get('/api/files', (req, res) => {
  const cfg = loadConfig();
  const baseDir = path.resolve(req.query.dir || cfg.jobLinksDir || findDefaultJobLinksDir());
  if (!fs.existsSync(baseDir)) {
    return res.json({ dir: baseDir, exists: false, files: [] });
  }

  const skipNames = new Set(['seen_job_links.csv']);
  const files = [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.isDirectory()) {
      if (ent.name.toLowerCase() === 'history') continue;
      const sub = path.join(baseDir, ent.name);
      for (const sf of fs.readdirSync(sub, { withFileTypes: true })) {
        if (sf.isFile() && sf.name.toLowerCase().endsWith('.csv') && !skipNames.has(sf.name.toLowerCase())) {
          const full = path.join(sub, sf.name);
          files.push({
            folder: ent.name,
            name: sf.name,
            path: full,
            mtimeMs: fs.statSync(full).mtimeMs,
          });
        }
      }
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.csv') && !skipNames.has(ent.name.toLowerCase())) {
      const full = path.join(baseDir, ent.name);
      files.push({
        folder: '(root)',
        name: ent.name,
        path: full,
        mtimeMs: fs.statSync(full).mtimeMs,
      });
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  res.json({ dir: baseDir, exists: true, files });
});

app.get('/api/apply-jobs', (req, res) => {
  const cfg = loadConfig();
  const jobLinksDir = cfg.jobLinksDir || findDefaultJobLinksDir();
  const masterPath = ensureMasterAppliedCsv(jobLinksDir);
  const filePath = req.query.file ? path.resolve(req.query.file) : masterPath;
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'JobLinks CSV file not found' });
  }
  const rows = parseCSV(fs.readFileSync(filePath, 'utf8'));
  const masterRows = parseCSV(fs.readFileSync(masterPath, 'utf8'));
  const appliedUrls = new Set(
    masterRows
      .filter((r) => (r.Status || '').toLowerCase() === 'applied')
      .map((r) => normalizeJobUrl(getJobUrlFromRow(r)))
      .filter(Boolean)
  );
  const jobs = rows.map((r, index) => {
    const applyLink = getJobUrlFromRow(r);
    return {
      index,
      Date: r.Date || '',
      Company: r.Company || '',
      Role: r.Role || '',
      Location: r.Location || '',
      Work_Mode: r.Work_Mode || '',
      Salary: r.Salary || '',
      Platform: r.Platform || '',
      Fit_Score: r.Fit_Score || '',
      Match_Notes: r.Match_Notes || '',
      Apply_Link: applyLink,
      Job_URL: applyLink,
      Status: r.Status || 'Pending',
      Notes: r.Notes || '',
      inMasterApplied: appliedUrls.has(normalizeJobUrl(applyLink)),
    };
  });
  res.json({
    file: filePath,
    masterPath,
    isMaster: path.resolve(filePath) === path.resolve(masterPath),
    jobs,
    candidate: loadCandidateQuickInfo(),
  });
});

app.post('/api/apply-jobs/status', (req, res) => {
  const cfg = loadConfig();
  const jobLinksDir = cfg.jobLinksDir || findDefaultJobLinksDir();
  const masterPath = ensureMasterAppliedCsv(jobLinksDir);
  const { file, index, jobUrl, status, notes } = req.body || {};
  const targetFile = file ? path.resolve(file) : masterPath;
  if (!fs.existsSync(targetFile)) {
    return res.status(404).json({ error: 'CSV file not found' });
  }
  const rows = parseCSV(fs.readFileSync(targetFile, 'utf8'));
  let rowIdx = -1;
  if (typeof index === 'number' && rows[index]) {
    if (!jobUrl || normalizeJobUrl(getJobUrlFromRow(rows[index])) === normalizeJobUrl(jobUrl)) {
      rowIdx = index;
    }
  }
  if (rowIdx === -1 && jobUrl) {
    rowIdx = rows.findIndex((r) => normalizeJobUrl(getJobUrlFromRow(r)) === normalizeJobUrl(jobUrl));
  }
  if (rowIdx === -1) {
    return res.status(404).json({ error: 'Job row not found in CSV' });
  }

  const nextStatus = String(status || rows[rowIdx].Status || 'Pending').trim();
  const nextNotes = notes !== undefined ? String(notes) : (rows[rowIdx].Notes || '');
  rows[rowIdx].Status = nextStatus;
  rows[rowIdx].Notes = nextNotes;
  if (nextStatus === 'Applied' && !rows[rowIdx].Date) {
    rows[rowIdx].Date = new Date().toISOString().slice(0, 10);
  }
  const targetHeaders = getCsvHeadersForRows(rows, APPLY_JOBS_HEADERS);
  fs.writeFileSync(targetFile, serializeCSV(targetHeaders, rows), 'utf8');

  if (path.resolve(targetFile) !== path.resolve(masterPath)) {
    const masterRows = parseCSV(fs.readFileSync(masterPath, 'utf8'));
    const rowUrl = getJobUrlFromRow(rows[rowIdx]);
    const normUrl = normalizeJobUrl(rowUrl);
    const existingIdx = masterRows.findIndex((r) => normUrl && normalizeJobUrl(getJobUrlFromRow(r)) === normUrl);
    if (nextStatus.toLowerCase() === 'applied') {
      const record = {
        Date: new Date().toISOString().slice(0, 10),
        Company: rows[rowIdx].Company || '',
        Role: rows[rowIdx].Role || '',
        Location: rows[rowIdx].Location || '',
        Platform: rows[rowIdx].Platform || '',
        Job_URL: rowUrl,
        Status: 'Applied',
        Notes: nextNotes,
      };
      if (existingIdx >= 0) {
        masterRows[existingIdx] = record;
      } else {
        masterRows.push(record);
      }
      fs.writeFileSync(masterPath, serializeCSV(APPLY_JOBS_HEADERS, masterRows), 'utf8');
    } else if (existingIdx >= 0) {
      masterRows[existingIdx].Status = nextStatus;
      masterRows[existingIdx].Notes = nextNotes;
      fs.writeFileSync(masterPath, serializeCSV(APPLY_JOBS_HEADERS, masterRows), 'utf8');
    }
  }

  addLog('success', `Apply Jobs: marked "${rows[rowIdx].Company} - ${rows[rowIdx].Role}" as ${nextStatus}`);
  res.json({ ok: true, job: rows[rowIdx] });
});

app.post('/api/apply-jobs/add', (req, res) => {
  const cfg = loadConfig();
  const jobLinksDir = cfg.jobLinksDir || findDefaultJobLinksDir();
  const masterPath = ensureMasterAppliedCsv(jobLinksDir);
  const { file, Company, Role, Location, Platform, Job_URL, Status, Notes } = req.body || {};
  if (!Company || !Role || !Job_URL) {
    return res.status(400).json({ error: 'Company, Role, and Job_URL are required' });
  }
  const targetFile = file ? path.resolve(file) : masterPath;
  const rows = fs.existsSync(targetFile) ? parseCSV(fs.readFileSync(targetFile, 'utf8')) : [];
  const newRow = {
    Date: new Date().toISOString().slice(0, 10),
    Company: String(Company).trim(),
    Role: String(Role).trim(),
    Location: String(Location || '').trim(),
    Platform: String(Platform || 'Direct').trim(),
    Job_URL: String(Job_URL).trim(),
    Status: String(Status || 'Pending').trim(),
    Notes: String(Notes || '').trim(),
  };
  rows.unshift(newRow);
  fs.writeFileSync(targetFile, serializeCSV(APPLY_JOBS_HEADERS, rows), 'utf8');

  if (newRow.Status.toLowerCase() === 'applied' && path.resolve(targetFile) !== path.resolve(masterPath)) {
    const masterRows = parseCSV(fs.readFileSync(masterPath, 'utf8'));
    masterRows.push(newRow);
    fs.writeFileSync(masterPath, serializeCSV(APPLY_JOBS_HEADERS, masterRows), 'utf8');
  }
  addLog('info', `Apply Jobs: added "${newRow.Company} - ${newRow.Role}"`);
  res.json({ ok: true, job: newRow });
});

const PORT = Number(process.env.PORT) || 3456;
app.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  addLog('success', `Apply Jobs Tracker running at ${url}`);
  if (process.env.NO_OPEN !== '1') {
    exec(`start "" "${url}"`);
  }
});
