const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec, execFileSync } = require('child_process');
const tls = require('tls');
const net = require('net');
const dns = require('dns');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');

const app = express();
app.use(express.json({ limit: '15mb' }));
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

// Resolve ClientData / Jobs directories (supports running from outreach-ui or workspace root)
function findDefaultDataDir(folderName) {
  const candidates = [
    path.resolve(__dirname, '..', folderName),
    path.resolve(process.cwd(), folderName),
    path.resolve(__dirname, folderName),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return candidates[0];
}

function findDefaultClientDataDir() {
  return findDefaultDataDir('ClientData');
}

function findDefaultJobsDir() {
  return findDefaultDataDir('Jobs');
}

function findDefaultAppliedJobsDir() {
  return findDefaultDataDir('JobLinks');
}

function findDefaultJobLinksDir() {
  return findDefaultDataDir('JobLinks');
}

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

function getModeDir(cfg, mode) {
  if (mode === 'apply-jobs') return cfg.appliedJobsDir || findDefaultAppliedJobsDir();
  if (mode === 'jobs') return cfg.jobsDir || findDefaultJobsDir();
  return cfg.clientDataDir;
}

function loadResumeInfo() {
  const root = getWorkspaceRoot();
  const dataJsonPath = path.join(root, 'Data.json');
  let ownerName = 'Resume';
  let resumeRel = './resume.pdf';
  if (fs.existsSync(dataJsonPath)) {
    try {
      const d = JSON.parse(fs.readFileSync(dataJsonPath, 'utf8'));
      if (d.owner?.name) ownerName = d.owner.name.trim();
      if (d.jobSearch?.resumePath) resumeRel = d.jobSearch.resumePath;
    } catch {}
  }
  const safeName = ownerName.replace(/[\\/:*?"<>|]+/g, '').trim() || 'Resume';
  const candidates = [
    path.resolve(root, resumeRel),
    path.join(root, 'resume.pdf'),
    path.join(root, 'Resume.pdf'),
  ];
  const foundPath = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile()) || '';
  return {
    exists: Boolean(foundPath),
    path: foundPath,
    filename: `${safeName}.pdf`,
    ownerName: safeName,
  };
}

const LEGACY_CONFIG_PATH = path.join(__dirname, 'config.json');
const APPDATA_DIR = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const CONFIG_PATH = path.join(APPDATA_DIR, 'OutreachUI', 'config.json');

function dpapiEncrypt(plainText) {
  if (!plainText) return '';
  const b64In = Buffer.from(plainText, 'utf8').toString('base64');
  const ps = [
    'Add-Type -AssemblyName System.Security;',
    `$b = [Convert]::FromBase64String('${b64In}');`,
    '$enc = [Security.Cryptography.ProtectedData]::Protect($b, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Convert]::ToBase64String($enc)'
  ].join(' ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).trim();
  return 'dpapi:' + out;
}

function dpapiDecrypt(stored) {
  if (!stored) return '';
  if (!stored.startsWith('dpapi:')) return stored;
  const b64Enc = stored.slice(6);
  const ps = [
    'Add-Type -AssemblyName System.Security;',
    `$b = [Convert]::FromBase64String('${b64Enc}');`,
    '$dec = [Security.Cryptography.ProtectedData]::Unprotect($b, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Text.Encoding]::UTF8.GetString($dec)'
  ].join(' ');
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).trim();
}

function writeConfigFile(cfg) {
  const toDisk = { ...cfg };
  if (toDisk.smtpPass) {
    toDisk.smtpPass = dpapiEncrypt(toDisk.smtpPass);
  }
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(toDisk, null, 2), 'utf8');
}

function loadConfig() {
  let cfg = {
    clientDataDir: findDefaultClientDataDir(),
    jobsDir: findDefaultJobsDir(),
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    senderName: '',
    dryRun: true,
    plainTextOnly: true,
    minDelaySec: 45,
    maxDelaySec: 90,
    dailyCap: 30,
    hideNoEmail: false,
    hideNoPhone: false,
    hideInvalidEmail: false,
  };
  const dataJsonPath = path.resolve(__dirname, '..', 'Data.json');
  if (fs.existsSync(dataJsonPath)) {
    try {
      const d = JSON.parse(fs.readFileSync(dataJsonPath, 'utf8'));
      if (d.owner?.email) cfg.smtpUser = d.owner.email;
      if (d.owner?.name) cfg.senderName = d.owner.name;
    } catch {}
  }
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      cfg = { ...cfg, ...raw };
      if (cfg.appliedJobsDir && path.basename(path.resolve(cfg.appliedJobsDir)).toLowerCase() === 'appliedjobs') {
        delete cfg.appliedJobsDir;
      }
      if (cfg.smtpPass) {
        cfg.smtpPass = dpapiDecrypt(cfg.smtpPass);
      }
    } catch {}
  }
  // Migrate legacy plaintext config.json if present
  if (fs.existsSync(LEGACY_CONFIG_PATH)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_CONFIG_PATH, 'utf8'));
      cfg = { ...cfg, ...legacy };
      writeConfigFile(cfg);
      fs.unlinkSync(LEGACY_CONFIG_PATH);
    } catch {}
  }
  return cfg;
}

function saveConfig(newCfg) {
  const merged = { ...loadConfig(), ...newCfg };
  writeConfigFile(merged);
  return merged;
}

function getHistoryPath(clientDataDir) {
  return path.join(clientDataDir, 'outreach_history.json');
}

function loadHistory(clientDataDir) {
  const hp = getHistoryPath(clientDataDir);
  if (!fs.existsSync(hp)) return {};
  try {
    return JSON.parse(fs.readFileSync(hp, 'utf8'));
  } catch {
    return {};
  }
}

function saveHistory(clientDataDir, history) {
  const hp = getHistoryPath(clientDataDir);
  fs.mkdirSync(path.dirname(hp), { recursive: true });
  fs.writeFileSync(hp, JSON.stringify(history, null, 2), 'utf8');
}

function getVerifyCachePath(dir) {
  return path.join(dir, 'email_verify_cache.json');
}

function loadVerifyCache(dir) {
  const vp = getVerifyCachePath(dir);
  if (!fs.existsSync(vp)) return {};
  try {
    return JSON.parse(fs.readFileSync(vp, 'utf8'));
  } catch {
    return {};
  }
}

function saveVerifyCache(dir, cache) {
  const vp = getVerifyCachePath(dir);
  fs.mkdirSync(path.dirname(vp), { recursive: true });
  fs.writeFileSync(vp, JSON.stringify(cache, null, 2), 'utf8');
}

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

function splitEmailPitch(rawPitch) {
  if (!rawPitch) return { subject: '', body: '' };
  const m = rawPitch.match(/^Subject:\s*(.+?)\r?\n\r?\n([\s\S]*)$/i);
  if (m) return { subject: m[1].trim(), body: m[2].trim() };
  const lines = rawPitch.split(/\r?\n/);
  if (lines[0].toLowerCase().startsWith('subject:')) {
    return {
      subject: lines[0].replace(/^subject:\s*/i, '').trim(),
      body: lines.slice(1).join('\n').trim(),
    };
  }
  return { subject: 'Quick website note', body: rawPitch.trim() };
}

function cleanRecipientEmail(rawEmail) {
  if (!rawEmail) return '';
  return rawEmail.replace(/\s*\[[^\]]+\]\s*$/g, '').trim();
}

function makeProspectKey(row) {
  return `${(row.Name || '').toLowerCase().trim()}|${(row.City || '').toLowerCase().trim()}`;
}

// Auto-discover CSV files under ClientData, Jobs, or JobLinks
app.get('/api/files', (req, res) => {
  const cfg = loadConfig();
  const mode = req.query.mode === 'jobs' ? 'jobs' : (req.query.mode === 'apply-jobs' ? 'apply-jobs' : 'clients');
  const defaultDir = getModeDir(cfg, mode);
  const dirsToScan = req.query.dir
    ? [{ dir: path.resolve(req.query.dir), label: '' }]
    : (mode === 'apply-jobs'
      ? (() => {
          const jl = path.resolve(cfg.jobLinksDir || findDefaultJobLinksDir());
          const aj = path.resolve(defaultDir);
          return jl === aj
            ? [{ dir: jl, label: 'JobLinks' }]
            : [{ dir: jl, label: 'JobLinks' }, { dir: aj, label: path.basename(aj) }];
        })()
      : [{ dir: defaultDir, label: '' }]);

  const skipNames = new Set(['seen_businesses.csv', 'seen_jobs.csv', 'seen_job_links.csv']);
  const files = [];
  let anyExists = false;

  for (const { dir: baseDir, label } of dirsToScan) {
    if (!fs.existsSync(baseDir)) continue;
    anyExists = true;
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (ent.name.toLowerCase() === 'history') continue;
        const sub = path.join(baseDir, ent.name);
        const subFiles = fs.readdirSync(sub, { withFileTypes: true });
        for (const sf of subFiles) {
          if (sf.isFile() && sf.name.toLowerCase().endsWith('.csv') && !skipNames.has(sf.name.toLowerCase())) {
            const full = path.join(sub, sf.name);
            const stat = fs.statSync(full);
            files.push({
              folder: label ? `${label}/${ent.name}` : ent.name,
              name: sf.name,
              path: full,
              mtimeMs: stat.mtimeMs,
            });
          }
        }
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.csv') && !skipNames.has(ent.name.toLowerCase())) {
        const full = path.join(baseDir, ent.name);
        const stat = fs.statSync(full);
        files.push({
          folder: label ? `${label}/(root)` : '(root)',
          name: ent.name,
          path: full,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  addLog('info', `Scanned ${mode} folder(s): found ${files.length} CSV file(s)`);
  res.json({ dir: defaultDir, mode, exists: anyExists, files });
});

app.get('/api/resume', (req, res) => {
  const info = loadResumeInfo();
  const out = { exists: info.exists, filename: info.filename, ownerName: info.ownerName, path: info.path };
  if (req.query.includeContent === '1' && info.exists) {
    out.content = fs.readFileSync(info.path).toString('base64');
  }
  res.json(out);
});

app.post('/api/resume', (req, res) => {
  const { contentBase64 } = req.body || {};
  if (!contentBase64) return res.status(400).json({ error: 'No PDF content provided' });
  const root = getWorkspaceRoot();
  const dest = path.join(root, 'resume.pdf');
  const buf = Buffer.from(String(contentBase64), 'base64');
  fs.writeFileSync(dest, buf);
  const dataJsonPath = path.join(root, 'Data.json');
  if (fs.existsSync(dataJsonPath)) {
    try {
      const d = JSON.parse(fs.readFileSync(dataJsonPath, 'utf8'));
      d.jobSearch = d.jobSearch || {};
      d.jobSearch.resumePath = './resume.pdf';
      fs.writeFileSync(dataJsonPath, JSON.stringify(d, null, 2), 'utf8');
    } catch {}
  }
  const info = loadResumeInfo();
  res.json({ ok: true, exists: info.exists, filename: info.filename, path: info.path });
});

app.get('/api/prospects', (req, res) => {
  const cfg = loadConfig();
  const mode = req.query.mode === 'jobs' ? 'jobs' : 'clients';
  const modeDir = getModeDir(cfg, mode);
  const filePath = req.query.file;
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'CSV file not found' });
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const rows = parseCSV(raw);
  const history = loadHistory(modeDir);
  const verifyCache = loadVerifyCache(modeDir);
  const prospects = rows.map((r, i) => {
    const key = makeProspectKey(r);
    const saved = history[key] || null;
    const { subject, body } = splitEmailPitch(r['Email Pitch'] || '');
    const emailRaw = r.Email || 'not listed';
    const emailClean = cleanRecipientEmail(emailRaw);
    const mxMatch = emailRaw.match(/\[([^\]]+)\]/);
    const mxStatus = mxMatch ? mxMatch[1] : (emailClean && emailClean !== 'not listed' ? 'Unchecked' : 'No Email');
    const firstEmail = emailClean.split(',')[0].trim().toLowerCase();
    const cachedVerify = firstEmail ? verifyCache[firstEmail] : null;
    const emailVerifyStatus = mxStatus === 'Dead MX' ? 'invalid' : (cachedVerify?.status || null);
    return {
      id: i + 1,
      key,
      name: r.Name || '',
      phone: r.Phone || 'not listed',
      emailRaw,
      emailClean: saved?.to !== undefined ? saved.to : (emailClean.toLowerCase() === 'not listed' ? '' : emailClean),
      mxStatus,
      emailVerifyStatus,
      emailVerifyMsg: cachedVerify?.message || '',
      website: r.Website || '',
      niche: r.Niche || '',
      city: r.City || '',
      region: r.Region || '',
      platform: r.Platform || '',
      loadTimeMs: r.Load_Time_Ms || '',
      uiStyleNotes: r.UI_Style_Notes || '',
      issueCase: r.Issue_Case || '',
      score: r.Score || '',
      tier: r.Tier || '',
      whatsappPitch: r['WhatsApp Pitch'] || '',
      subject: saved?.subject !== undefined ? saved.subject : subject,
      body: saved?.body !== undefined ? saved.body : body,
      historyStatus: saved?.status || null,
      historyAt: saved?.at || null,
    };
  });
  addLog('info', `Loaded ${prospects.length} prospect(s) from ${path.basename(filePath)}`);
  res.json({ file: filePath, total: prospects.length, prospects });
});

function buildMailOptions({ cfg, toStr, ccStr, bccStr, subject, body, rawHtml, attachments }) {
  const mailOpts = {
    from: cfg.senderName ? `"${cfg.senderName}" <${cfg.smtpUser}>` : cfg.smtpUser,
    to: toStr,
    subject,
    text: body,
  };
  if (!cfg.plainTextOnly) {
    const escHtml = (s) => (s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fallbackHtml = escHtml(body)
      .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank">$1</a>')
      .replace(/\r?\n/g, '<br>');
    const finalHtml = rawHtml ? rawHtml.replace(/\r?\n/g, '<br>') : fallbackHtml;
    mailOpts.html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;">${finalHtml}</div>`;
  }
  if (ccStr) mailOpts.cc = ccStr;
  if (bccStr) mailOpts.bcc = bccStr;
  if (Array.isArray(attachments) && attachments.length) {
    mailOpts.attachments = attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      encoding: 'base64',
    }));
  }
  return mailOpts;
}

function imapEscape(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function saveGmailDraft({ user, pass, mailOpts }) {
  const rawMime = await new Promise((resolve, reject) => {
    new MailComposer(mailOpts).compile().build((err, msg) => (err ? reject(err) : resolve(msg)));
  });

  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: 'imap.gmail.com', port: 993, servername: 'imap.gmail.com' });
    socket.setTimeout(15000);

    let buffer = '';
    let step = 'greeting';
    let draftsFolder = '[Gmail]/Drafts';
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    socket.on('timeout', () => fail(new Error('IMAP connection to Gmail timed out.')));
    socket.on('error', fail);

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (step === 'greeting' && line.startsWith('* OK')) {
          step = 'login';
          socket.write(`A1 LOGIN "${imapEscape(user)}" "${imapEscape(pass)}"\r\n`);
        } else if (step === 'login' && line.startsWith('A1 ')) {
          if (!line.startsWith('A1 OK')) return fail(new Error(`Gmail IMAP login failed: ${line}`));
          step = 'list';
          socket.write('A2 LIST "" "*"\r\n');
        } else if (step === 'list') {
          if (line.startsWith('* LIST ') && /\\Drafts\b/i.test(line)) {
            const m = line.match(/"([^"]+)"\s*$/) || line.match(/\s(\S+)\s*$/);
            if (m) draftsFolder = m[1];
          } else if (line.startsWith('A2 ')) {
            step = 'append_wait';
            socket.write(`A3 APPEND "${imapEscape(draftsFolder)}" (\\Draft) {${rawMime.length}}\r\n`);
          }
        } else if (step === 'append_wait' && line.startsWith('+')) {
          step = 'append_done';
          socket.write(rawMime);
          socket.write('\r\n');
        } else if (step === 'append_done' && line.startsWith('A3 ')) {
          if (!line.startsWith('A3 OK')) return fail(new Error(`Failed to save Gmail draft: ${line}`));
          step = 'logout';
          socket.write('A4 LOGOUT\r\n');
          if (!settled) {
            settled = true;
            socket.end();
            resolve();
          }
        }
      }
    });
  });
}

function withResumeAttachment(attachments, attachResume, mode) {
  const list = Array.isArray(attachments) ? [...attachments] : [];
  if (attachResume || (mode === 'jobs' && attachResume !== false)) {
    const info = loadResumeInfo();
    if (info.exists && !list.some((a) => (a.filename || '').toLowerCase() === info.filename.toLowerCase())) {
      list.push({
        filename: info.filename,
        content: fs.readFileSync(info.path).toString('base64'),
      });
    }
  }
  return list;
}

function verifyEmailMailbox(email, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const clean = String(email || '').trim();
    const at = clean.lastIndexOf('@');
    if (at < 1) return resolve({ valid: false, code: 400, message: 'Invalid email format' });
    const domain = clean.slice(at + 1);
    dns.resolveMx(domain, (err, mx) => {
      if (err) {
        if (err.code === 'ENODATA' || err.code === 'ENOTFOUND') {
          return resolve({ valid: false, code: 550, message: `No MX record for ${domain}` });
        }
        return resolve({ valid: 'unknown', code: 0, message: `DNS lookup failed (${err.code || 'error'}): ${err.message}` });
      }
      if (!mx || !mx.length) {
        return resolve({ valid: false, code: 550, message: `No MX record for ${domain}` });
      }
      const host = mx.sort((a, b) => a.priority - b.priority)[0].exchange;
      const sock = net.createConnection(25, host);
      let done = false;
      let step = 0;
      let buf = '';
      const finish = (resObj) => {
        if (done) return;
        done = true;
        try { sock.destroy(); } catch {}
        resolve(resObj);
      };
      sock.setTimeout(timeoutMs);
      sock.on('timeout', () => finish({ valid: 'unknown', code: 0, message: 'SMTP check timed out' }));
      sock.on('error', (e) => finish({ valid: 'unknown', code: 0, message: e.message }));
      sock.on('data', (chunk) => {
        buf += chunk.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line || /^\d{3}-/.test(line)) continue; // wait for final line of multi-line SMTP reply
          if (step === 0 && line.startsWith('220')) {
            step = 1;
            sock.write('EHLO check.local\r\n');
          } else if (step === 1 && line.startsWith('250')) {
            step = 2;
            sock.write('MAIL FROM:<verify@check.local>\r\n');
          } else if (step === 2 && line.startsWith('250')) {
            step = 3;
            sock.write(`RCPT TO:<${clean}>\r\n`);
          } else if (step === 3) {
            const code = parseInt(line.slice(0, 3), 10) || 0;
            try { sock.write('QUIT\r\n'); } catch {}
            if (code >= 550 && code <= 559) {
              return finish({ valid: false, code, message: line });
            }
            if (code >= 250 && code <= 259) {
              return finish({ valid: true, code, message: line });
            }
            return finish({ valid: 'unknown', code, message: line });
          } else if (/^[45]\d{2}/.test(line)) {
            return finish({ valid: 'unknown', code: parseInt(line.slice(0, 3), 10), message: line });
          }
        }
      });
    });
  });
}

app.post('/api/verify-email', async (req, res) => {
  const cfg = loadConfig();
  const { email, mode } = req.body || {};
  const modeDir = getModeDir(cfg, mode === 'jobs' ? 'jobs' : 'clients');
  const list = Array.isArray(email) ? email : String(email || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) return res.status(400).json({ error: 'No email provided' });
  const cache = loadVerifyCache(modeDir);
  const results = [];
  for (const e of list) {
    const r = await verifyEmailMailbox(e);
    const status = r.valid === false ? 'invalid' : (r.valid === true ? 'valid' : 'unknown');
    cache[e.toLowerCase()] = { status, code: r.code, message: r.message, at: new Date().toISOString() };
    addLog(status === 'invalid' ? 'warn' : 'info', `Verify ${e} -> ${status} (${r.message})`);
    results.push({ email: e, status, ...r });
  }
  saveVerifyCache(modeDir, cache);
  res.json({ ok: true, results });
});

app.post('/api/send', async (req, res) => {
  const cfg = loadConfig();
  const { key, name, to, cc, bcc, subject, body, htmlBody: rawHtml, attachments, mode, attachResume } = req.body || {};
  const activeMode = mode === 'jobs' ? 'jobs' : 'clients';
  const modeDir = getModeDir(cfg, activeMode);
  const finalAttachments = withResumeAttachment(attachments, attachResume, activeMode);
  const toList = Array.isArray(to) ? to.filter((e) => e && e.includes('@')) : String(to || '').split(',').map((s) => s.trim()).filter((e) => e && e.includes('@'));
  if (!toList.length) {
    addLog('warn', `Send aborted for "${name || key}": no valid recipient email.`);
    return res.status(400).json({ error: 'No valid recipient email address for this prospect.' });
  }
  const toStr = toList.join(', ');
  const ccStr = Array.isArray(cc) ? cc.filter(Boolean).join(', ') : (cc || '');
  const bccStr = Array.isArray(bcc) ? bcc.filter(Boolean).join(', ') : (bcc || '');
  const history = loadHistory(modeDir);

  if (cfg.dryRun) {
    history[key] = { status: 'dry_run_sent', to: toStr, cc: ccStr, bcc: bccStr, subject, name, at: new Date().toISOString() };
    saveHistory(modeDir, history);
    addLog('info', `[DRY RUN] Logged email for ${name || key} -> ${toStr} ("${subject}")`);
    return res.json({ ok: true, dryRun: true, message: `Dry-run logged for ${toStr} (no real email sent).` });
  }

  if (!cfg.smtpUser || !cfg.smtpPass) {
    addLog('error', `Send failed for ${toStr}: SMTP credentials not set.`);
    return res.status(400).json({ error: 'SMTP credentials not set. Open Settings (gear icon) to enter your Gmail + App Password.' });
  }

  if (req.body?.verifyBeforeSend !== false) {
    const cache = loadVerifyCache(modeDir);
    for (const addr of toList) {
      addLog('info', `Verifying mailbox before send: ${addr}`);
      const check = await verifyEmailMailbox(addr);
      const status = check.valid === false ? 'invalid' : (check.valid === true ? 'valid' : 'unknown');
      cache[addr.toLowerCase()] = { status, code: check.code, message: check.message, at: new Date().toISOString() };
      if (check.valid === false) {
        saveVerifyCache(modeDir, cache);
        addLog('error', `Blocked send to ${addr}: Mailbox rejected (${check.code}) - ${check.message}`);
        return res.status(400).json({ error: `Mailbox rejected (${check.code}): ${addr} - ${check.message}`, bouncedEmail: addr });
      }
      if (status === 'unknown') {
        addLog('warn', `Verification inconclusive for ${addr} (${check.message}); proceeding with SMTP send.`);
      }
    }
    saveVerifyCache(modeDir, cache);
  }

  try {
    addLog('info', `Sending email via ${cfg.smtpHost || 'smtp.gmail.com'}:${Number(cfg.smtpPort) || 465} to ${toStr}...`);
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost || 'smtp.gmail.com',
      port: Number(cfg.smtpPort) || 465,
      secure: Number(cfg.smtpPort || 465) === 465,
      auth: {
        user: cfg.smtpUser,
        pass: String(cfg.smtpPass).replace(/\s+/g, ''),
      },
    });
    const mailOpts = buildMailOptions({ cfg, toStr, ccStr, bccStr, subject, body, rawHtml, attachments: finalAttachments });

    const info = await transporter.sendMail(mailOpts);
    history[key] = { status: 'sent', to: toStr, cc: ccStr, bcc: bccStr, subject, name, messageId: info.messageId, at: new Date().toISOString() };
    saveHistory(modeDir, history);
    addLog('success', `Email sent to ${toStr} (Message-ID: ${info.messageId})`);
    res.json({ ok: true, dryRun: false, messageId: info.messageId, message: `Email sent to ${toStr}!` });
  } catch (err) {
    addLog('error', `SMTP send failed for ${toStr}: ${err.message || 'Unknown error'}`);
    res.status(500).json({ error: err.message || 'Failed to send email via Nodemailer.' });
  }
});

app.post('/api/skip', (req, res) => {
  const cfg = loadConfig();
  const { key, name, mode } = req.body || {};
  const modeDir = getModeDir(cfg, mode === 'jobs' ? 'jobs' : 'clients');
  const history = loadHistory(modeDir);
  history[key] = { status: 'dont_send', name, at: new Date().toISOString() };
  saveHistory(modeDir, history);
  addLog('info', `Skipped "${name || key}" (marked Don't send)`);
  res.json({ ok: true });
});

app.post('/api/draft', async (req, res) => {
  const cfg = loadConfig();
  const { key, name, to, cc, bcc, subject, body, htmlBody: rawHtml, attachments, mode, attachResume } = req.body || {};
  const activeMode = mode === 'jobs' ? 'jobs' : 'clients';
  const modeDir = getModeDir(cfg, activeMode);
  const finalAttachments = withResumeAttachment(attachments, attachResume, activeMode);
  const toStr = Array.isArray(to) ? to.join(', ') : (to || '');
  const ccStr = Array.isArray(cc) ? cc.filter(Boolean).join(', ') : (cc || '');
  const bccStr = Array.isArray(bcc) ? bcc.filter(Boolean).join(', ') : (bcc || '');
  const history = loadHistory(modeDir);

  if (!cfg.dryRun) {
    if (!cfg.smtpUser || !cfg.smtpPass) {
      return res.status(400).json({ error: 'Gmail credentials not set. Open Settings to enter your Gmail + App Password.' });
    }
    try {
      const mailOpts = buildMailOptions({ cfg, toStr, ccStr, bccStr, subject, body, rawHtml, attachments: finalAttachments });
      await saveGmailDraft({
        user: cfg.smtpUser,
        pass: String(cfg.smtpPass).replace(/\s+/g, ''),
        mailOpts,
      });
    } catch (err) {
      addLog('error', `Failed to save Gmail draft for ${name}: ${err.message}`);
      return res.status(500).json({ error: err.message || 'Failed to save draft to Gmail.' });
    }
  }

  history[key] = { status: 'draft', name, to: toStr, cc: ccStr, bcc: bccStr, subject, body, at: new Date().toISOString() };
  saveHistory(modeDir, history);
  addLog('info', cfg.dryRun ? `[DRY RUN] Saved local draft for ${name}` : `Saved Gmail draft for ${name}`);
  res.json({
    ok: true,
    message: cfg.dryRun ? `Saved local draft for ${name} (Dry-Run mode)` : `Saved draft in Gmail for ${name}!`,
  });
});

app.post('/api/reset-history', (req, res) => {
  const cfg = loadConfig();
  const { keys, mode } = req.body || {};
  const modeDir = getModeDir(cfg, mode === 'jobs' ? 'jobs' : 'clients');
  const history = loadHistory(modeDir);
  if (Array.isArray(keys)) {
    keys.forEach((k) => delete history[k]);
  }
  saveHistory(modeDir, history);
  res.json({ ok: true });
});

function countSentToday(dirPath) {
  if (!dirPath) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const history = loadHistory(dirPath);
  return Object.values(history).filter(
    (entry) => entry && entry.status === 'sent' && typeof entry.at === 'string' && entry.at.slice(0, 10) === today
  ).length;
}

app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  const sentToday = countSentToday(cfg.clientDataDir) + countSentToday(cfg.jobsDir || findDefaultJobsDir());
  res.json({
    clientDataDir: cfg.clientDataDir,
    jobsDir: cfg.jobsDir || findDefaultJobsDir(),
    appliedJobsDir: cfg.appliedJobsDir || findDefaultAppliedJobsDir(),
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpUser: cfg.smtpUser,
    hasPass: Boolean(cfg.smtpPass),
    senderName: cfg.senderName,
    dryRun: cfg.dryRun,
    plainTextOnly: Boolean(cfg.plainTextOnly),
    minDelaySec: Number(cfg.minDelaySec) >= 0 ? Number(cfg.minDelaySec) : 45,
    maxDelaySec: Number(cfg.maxDelaySec) >= 0 ? Number(cfg.maxDelaySec) : 90,
    dailyCap: Number(cfg.dailyCap) >= 0 ? Number(cfg.dailyCap) : 30,
    sentToday,
    hideNoEmail: Boolean(cfg.hideNoEmail),
    hideNoPhone: Boolean(cfg.hideNoPhone),
    hideInvalidEmail: Boolean(cfg.hideInvalidEmail),
  });
});

app.post('/api/config', (req, res) => {
  const body = req.body || {};
  const update = {};
  if (body.clientDataDir !== undefined) update.clientDataDir = body.clientDataDir;
  if (body.jobsDir !== undefined) update.jobsDir = body.jobsDir;
  if (body.appliedJobsDir !== undefined) {
    const trimmedAj = String(body.appliedJobsDir).trim();
    update.appliedJobsDir = trimmedAj && path.basename(path.resolve(trimmedAj)).toLowerCase() === 'appliedjobs'
      ? findDefaultAppliedJobsDir()
      : body.appliedJobsDir;
  }
  if (body.smtpHost !== undefined) update.smtpHost = body.smtpHost;
  if (body.smtpPort !== undefined) update.smtpPort = Number(body.smtpPort) || 465;
  if (body.smtpUser !== undefined) update.smtpUser = body.smtpUser;
  if (body.smtpPass !== undefined && body.smtpPass !== '') {
    const cleanedPass = String(body.smtpPass).replace(/\s+/g, '');
    if (cleanedPass) update.smtpPass = cleanedPass;
  }
  if (body.senderName !== undefined) update.senderName = body.senderName;
  if (body.dryRun !== undefined) update.dryRun = Boolean(body.dryRun);
  if (body.plainTextOnly !== undefined) update.plainTextOnly = Boolean(body.plainTextOnly);
  if (body.minDelaySec !== undefined) update.minDelaySec = Math.max(0, Number(body.minDelaySec) || 0);
  if (body.maxDelaySec !== undefined) update.maxDelaySec = Math.max(update.minDelaySec ?? 0, Number(body.maxDelaySec) || 0);
  if (body.dailyCap !== undefined) update.dailyCap = Math.max(0, Number(body.dailyCap) || 0);
  if (body.hideNoEmail !== undefined) update.hideNoEmail = Boolean(body.hideNoEmail);
  if (body.hideNoPhone !== undefined) update.hideNoPhone = Boolean(body.hideNoPhone);
  if (body.hideInvalidEmail !== undefined) update.hideInvalidEmail = Boolean(body.hideInvalidEmail);
  const saved = saveConfig(update);
  addLog('info', `Settings updated (dryRun=${saved.dryRun}, plainTextOnly=${Boolean(saved.plainTextOnly)}, dailyCap=${saved.dailyCap}, smtpUser=${saved.smtpUser || 'unset'})`);
  res.json({
    ok: true,
    dryRun: saved.dryRun,
    plainTextOnly: Boolean(saved.plainTextOnly),
    minDelaySec: saved.minDelaySec,
    maxDelaySec: saved.maxDelaySec,
    dailyCap: saved.dailyCap,
    hideNoEmail: Boolean(saved.hideNoEmail),
    hideNoPhone: Boolean(saved.hideNoPhone),
    hideInvalidEmail: Boolean(saved.hideInvalidEmail),
    clientDataDir: saved.clientDataDir,
    hasPass: Boolean(saved.smtpPass),
  });
});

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
      info.website = d.portfolio?.website || '';
      info.linkedin = d.jobSearch?.links?.linkedin || d.jobSearch?.resumeData?.links?.linkedin || '';
      info.github = d.jobSearch?.links?.github || d.jobSearch?.resumeData?.links?.github || '';
      info.noticePeriod = d.jobSearch?.noticePeriod || '';
    } catch {}
  }
  return info;
}

function ensureMasterAppliedCsv(appliedJobsDir) {
  const masterPath = path.join(appliedJobsDir, 'applied_jobs.csv');
  if (!fs.existsSync(masterPath)) {
    fs.mkdirSync(appliedJobsDir, { recursive: true });
    fs.writeFileSync(masterPath, APPLY_JOBS_HEADERS.join(',') + '\n', 'utf8');
  }
  return masterPath;
}

app.get('/api/apply-jobs', (req, res) => {
  const cfg = loadConfig();
  const appliedDir = getModeDir(cfg, 'apply-jobs');
  const masterPath = ensureMasterAppliedCsv(appliedDir);
  const filePath = req.query.file ? path.resolve(req.query.file) : masterPath;
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'ApplyJobs CSV file not found' });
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
  const appliedDir = getModeDir(cfg, 'apply-jobs');
  const masterPath = ensureMasterAppliedCsv(appliedDir);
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

  // Sync Applied / toggled Pending status into applied_jobs.csv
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
  const appliedDir = getModeDir(cfg, 'apply-jobs');
  const masterPath = ensureMasterAppliedCsv(appliedDir);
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
const server = app.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  addLog('success', `Outreach Swipe UI running at ${url}`);
  if (process.env.NO_OPEN !== '1') {
    exec(`start "" "${url}"`);
  }
});
