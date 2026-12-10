const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec, execFileSync } = require('child_process');
const nodemailer = require('nodemailer');

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Resolve ClientData directory (supports running from outreach-ui or workspace root)
function findDefaultClientDataDir() {
  const candidates = [
    path.resolve(__dirname, '..', 'ClientData'),
    path.resolve(process.cwd(), 'ClientData'),
    path.resolve(__dirname, 'ClientData'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return candidates[0];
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
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    senderName: '',
    dryRun: true,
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

// Auto-discover CSV files under ClientData
app.get('/api/files', (req, res) => {
  const cfg = loadConfig();
  const baseDir = req.query.dir ? path.resolve(req.query.dir) : cfg.clientDataDir;
  if (!fs.existsSync(baseDir)) {
    return res.json({ dir: baseDir, files: [], exists: false });
  }
  const files = [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.isDirectory()) {
      const sub = path.join(baseDir, ent.name);
      const subFiles = fs.readdirSync(sub, { withFileTypes: true });
      for (const sf of subFiles) {
        if (sf.isFile() && sf.name.toLowerCase().endsWith('.csv') && sf.name !== 'seen_businesses.csv') {
          const full = path.join(sub, sf.name);
          const stat = fs.statSync(full);
          files.push({
            folder: ent.name,
            name: sf.name,
            path: full,
            mtimeMs: stat.mtimeMs,
          });
        }
      }
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.csv') && ent.name !== 'seen_businesses.csv') {
      const full = path.join(baseDir, ent.name);
      const stat = fs.statSync(full);
      files.push({
        folder: '(root)',
        name: ent.name,
        path: full,
        mtimeMs: stat.mtimeMs,
      });
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  res.json({ dir: baseDir, exists: true, files });
});

app.get('/api/prospects', (req, res) => {
  const cfg = loadConfig();
  const filePath = req.query.file;
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'CSV file not found' });
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const rows = parseCSV(raw);
  const history = loadHistory(cfg.clientDataDir);
  const prospects = rows.map((r, i) => {
    const key = makeProspectKey(r);
    const saved = history[key] || null;
    const { subject, body } = splitEmailPitch(r['Email Pitch'] || '');
    const emailRaw = r.Email || 'not listed';
    const emailClean = cleanRecipientEmail(emailRaw);
    const mxMatch = emailRaw.match(/\[([^\]]+)\]/);
    return {
      id: i + 1,
      key,
      name: r.Name || '',
      phone: r.Phone || 'not listed',
      emailRaw,
      emailClean: saved?.to !== undefined ? saved.to : (emailClean.toLowerCase() === 'not listed' ? '' : emailClean),
      mxStatus: mxMatch ? mxMatch[1] : (emailClean && emailClean !== 'not listed' ? 'Unchecked' : 'No Email'),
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
  res.json({ file: filePath, total: prospects.length, prospects });
});

app.post('/api/send', async (req, res) => {
  const cfg = loadConfig();
  const { key, name, to, cc, bcc, subject, body, htmlBody: rawHtml, attachments } = req.body || {};
  const toList = Array.isArray(to) ? to.filter((e) => e && e.includes('@')) : String(to || '').split(',').map((s) => s.trim()).filter((e) => e && e.includes('@'));
  if (!toList.length) {
    return res.status(400).json({ error: 'No valid recipient email address for this prospect.' });
  }
  const toStr = toList.join(', ');
  const ccStr = Array.isArray(cc) ? cc.filter(Boolean).join(', ') : (cc || '');
  const bccStr = Array.isArray(bcc) ? bcc.filter(Boolean).join(', ') : (bcc || '');
  const history = loadHistory(cfg.clientDataDir);

  if (cfg.dryRun) {
    history[key] = { status: 'dry_run_sent', to: toStr, cc: ccStr, bcc: bccStr, subject, name, at: new Date().toISOString() };
    saveHistory(cfg.clientDataDir, history);
    return res.json({ ok: true, dryRun: true, message: `Dry-run logged for ${toStr} (no real email sent).` });
  }

  if (!cfg.smtpUser || !cfg.smtpPass) {
    return res.status(400).json({ error: 'SMTP credentials not set. Open Settings (gear icon) to enter your Gmail + App Password.' });
  }

  try {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost || 'smtp.gmail.com',
      port: Number(cfg.smtpPort) || 465,
      secure: Number(cfg.smtpPort || 465) === 465,
      auth: {
        user: cfg.smtpUser,
        pass: cfg.smtpPass,
      },
    });
    const escHtml = (s) => (s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const fallbackHtml = escHtml(body)
      .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank">$1</a>')
      .replace(/\r?\n/g, '<br>');
    const finalHtml = rawHtml || fallbackHtml;

    const mailOpts = {
      from: cfg.senderName ? `"${cfg.senderName}" <${cfg.smtpUser}>` : cfg.smtpUser,
      to: toStr,
      subject,
      text: body,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;">${finalHtml}</div>`,
    };
    if (ccStr) mailOpts.cc = ccStr;
    if (bccStr) mailOpts.bcc = bccStr;
    if (Array.isArray(attachments) && attachments.length) {
      mailOpts.attachments = attachments.map((a) => ({
        filename: a.filename,
        content: a.content,
        encoding: 'base64',
      }));
    }

    const info = await transporter.sendMail(mailOpts);
    history[key] = { status: 'sent', to: toStr, cc: ccStr, bcc: bccStr, subject, name, messageId: info.messageId, at: new Date().toISOString() };
    saveHistory(cfg.clientDataDir, history);
    res.json({ ok: true, dryRun: false, messageId: info.messageId, message: `Email sent to ${toStr}!` });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to send email via Nodemailer.' });
  }
});

app.post('/api/skip', (req, res) => {
  const cfg = loadConfig();
  const { key, name } = req.body || {};
  const history = loadHistory(cfg.clientDataDir);
  history[key] = { status: 'dont_send', name, at: new Date().toISOString() };
  saveHistory(cfg.clientDataDir, history);
  res.json({ ok: true });
});

app.post('/api/draft', (req, res) => {
  const cfg = loadConfig();
  const { key, name, to, cc, bcc, subject, body } = req.body || {};
  const toStr = Array.isArray(to) ? to.join(', ') : (to || '');
  const history = loadHistory(cfg.clientDataDir);
  history[key] = { status: 'draft', name, to: toStr, cc: cc || '', bcc: bcc || '', subject, body, at: new Date().toISOString() };
  saveHistory(cfg.clientDataDir, history);
  res.json({ ok: true, message: `Saved draft for ${name}` });
});

app.post('/api/reset-history', (req, res) => {
  const cfg = loadConfig();
  const { keys } = req.body || {};
  const history = loadHistory(cfg.clientDataDir);
  if (Array.isArray(keys)) {
    keys.forEach((k) => delete history[k]);
  }
  saveHistory(cfg.clientDataDir, history);
  res.json({ ok: true });
});

app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  res.json({
    clientDataDir: cfg.clientDataDir,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpUser: cfg.smtpUser,
    hasPass: Boolean(cfg.smtpPass),
    senderName: cfg.senderName,
    dryRun: cfg.dryRun,
  });
});

app.post('/api/config', (req, res) => {
  const body = req.body || {};
  const update = {};
  if (body.clientDataDir !== undefined) update.clientDataDir = body.clientDataDir;
  if (body.smtpHost !== undefined) update.smtpHost = body.smtpHost;
  if (body.smtpPort !== undefined) update.smtpPort = Number(body.smtpPort) || 465;
  if (body.smtpUser !== undefined) update.smtpUser = body.smtpUser;
  if (body.smtpPass !== undefined && body.smtpPass !== '') update.smtpPass = body.smtpPass;
  if (body.senderName !== undefined) update.senderName = body.senderName;
  if (body.dryRun !== undefined) update.dryRun = Boolean(body.dryRun);
  const saved = saveConfig(update);
  res.json({ ok: true, dryRun: saved.dryRun, clientDataDir: saved.clientDataDir, hasPass: Boolean(saved.smtpPass) });
});

const PORT = Number(process.env.PORT) || 3456;
const server = app.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`Outreach Swipe UI running at ${url}`);
  if (process.env.NO_OPEN !== '1') {
    exec(`start "" "${url}"`);
  }
});
