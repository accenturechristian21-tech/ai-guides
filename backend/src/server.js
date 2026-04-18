require('dotenv').config();
const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const crypto    = require('crypto');
const Database  = require('better-sqlite3');
const path      = require('path');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');

const app  = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;
const SES_FROM   = process.env.SES_FROM || 'christian.brando1993@gmail.com';
const SITE_URL   = process.env.SITE_URL || 'https://51.118.58.80';

if (!JWT_SECRET || JWT_SECRET === 'changeme-secret') {
  console.error('[FATAL] Set JWT_SECRET in .env');
  if (process.env.NODE_ENV === 'production') process.exit(1);
}

const secret = JWT_SECRET || 'dev-only-secret-change-in-prod';
const ses    = new SESClient({ region: 'eu-west-1' });

/* ── EMAIL ── */
async function sendVerificationEmail(email, token) {
  const url  = `${SITE_URL}/verify.html?token=${token}`;
  const html = `<!DOCTYPE html><html><body style="font-family:Inter,system-ui,sans-serif;background:#060c1c;margin:0;padding:40px 20px">
<div style="max-width:480px;margin:0 auto;background:#0b1528;border:1px solid #1e2f50;border-radius:12px;padding:32px">
  <div style="text-align:center;margin-bottom:24px">
    <span style="background:linear-gradient(135deg,#6366f1,#a5b4fc);padding:8px 20px;border-radius:8px;font-weight:700;color:#fff;font-size:16px">⚡ AI Guide</span>
  </div>
  <h2 style="color:#e8edf8;margin:0 0 12px;font-size:20px">Verifica il tuo account</h2>
  <p style="color:#7986a8;line-height:1.65;margin:0 0 24px">Clicca il bottone qui sotto per completare la registrazione su AI Guide. Il link scade in <strong style="color:#a5b4fc">24 ore</strong>.</p>
  <div style="text-align:center;margin-bottom:28px">
    <a href="${url}" style="background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:600;font-size:15px;display:inline-block">Verifica email →</a>
  </div>
  <p style="color:#3d4e72;font-size:12px;margin:0 0 8px">Se il bottone non funziona, copia questo link nel browser:</p>
  <p style="color:#3d4e72;font-size:11px;word-break:break-all;margin:0 0 20px">${url}</p>
  <hr style="border:none;border-top:1px solid #1e2f50;margin:20px 0">
  <p style="color:#3d4e72;font-size:12px;margin:0;text-align:center">Se non hai richiesto questa email, puoi ignorarla.</p>
</div></body></html>`;

  await ses.send(new SendEmailCommand({
    Source:      `AI Guide <${SES_FROM}>`,
    Destination: { ToAddresses: [email] },
    Message: {
      Subject: { Data: 'Verifica il tuo account — AI Guide', Charset: 'UTF-8' },
      Body: {
        Html: { Data: html, Charset: 'UTF-8' },
        Text: { Data: `Verifica il tuo account AI Guide: ${url}`, Charset: 'UTF-8' },
      },
    },
  }));
}

/* ── SECURITY ── */
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN || true,
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '16kb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Troppi tentativi. Riprova tra 15 minuti.' },
});

/* ── DB ── */
const db = new Database(path.join(__dirname, '../data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    verified INTEGER DEFAULT 0,
    verify_token TEXT,
    verify_token_expires TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER, guide_id TEXT, PRIMARY KEY (user_id, guide_id)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guide_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL, content TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

/* Migrazione sicura per utenti esistenti */
['verified INTEGER DEFAULT 0', 'verify_token TEXT', 'verify_token_expires TEXT'].forEach(col => {
  try { db.exec(`ALTER TABLE users ADD COLUMN ${col}`); } catch {}
});
/* Utenti già registrati prima della verifica: li marca come verificati */
db.prepare("UPDATE users SET verified = 1 WHERE verified IS NULL OR verified = 0 AND verify_token IS NULL").run();

/* ── AUTH MIDDLEWARE ── */
function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  if (!token) return res.status(401).json({ error: 'Token mancante' });
  try { req.user = jwt.verify(token, secret); next(); }
  catch { res.status(401).json({ error: 'Token non valido' }); }
}

/* ── REGISTER ── */
app.post('/api/auth/register', authLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || typeof email !== 'string' || !password || typeof password !== 'string')
    return res.status(400).json({ error: 'Parametri non validi' });
  if (password.length < 8 || password.length > 128)
    return res.status(400).json({ error: 'Password deve essere tra 8 e 128 caratteri' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.status(400).json({ error: 'Email non valida' });

  const normalizedEmail = email.toLowerCase().trim().substring(0, 254);

  try {
    const hash    = await bcrypt.hash(password, 12);
    const vToken  = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare('INSERT INTO users (email, password_hash, verified, verify_token, verify_token_expires) VALUES (?, ?, 0, ?, ?)')
      .run(normalizedEmail, hash, vToken, expires);

    await sendVerificationEmail(normalizedEmail, vToken);

    res.status(201).json({
      message: 'Registrazione completata! Controlla la tua email e clicca il link di verifica.',
      needsVerification: true,
    });
  } catch (e) {
    if (e.message?.includes('UNIQUE')) return res.status(409).json({ error: 'Email già registrata' });
    console.error('Register error:', e.message);
    res.status(500).json({ error: 'Errore registrazione. Riprova.' });
  }
});

/* ── LOGIN ── */
app.post('/api/auth/login', authLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || typeof email !== 'string' || !password || typeof password !== 'string')
    return res.status(400).json({ error: 'Credenziali mancanti' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({ error: 'Credenziali non valide' });

  if (!user.verified)
    return res.status(403).json({ error: 'Verifica prima la tua email. Controlla la casella di posta.', code: 'UNVERIFIED' });

  const token = jwt.sign({ id: user.id, email: user.email }, secret, { expiresIn: '30d' });
  res.json({ token, user: { id: user.id, email: user.email } });
});

/* ── VERIFY EMAIL ── */
app.get('/api/auth/verify/:token', (req, res) => {
  const vToken = req.params.token;
  if (!/^[a-f0-9]{64}$/.test(vToken))
    return res.status(400).json({ error: 'Token non valido.' });

  const user = db.prepare('SELECT * FROM users WHERE verify_token = ?').get(vToken);
  if (!user)
    return res.status(400).json({ error: 'Link non valido o già utilizzato.' });
  if (new Date(user.verify_token_expires) < new Date())
    return res.status(400).json({ error: 'Link scaduto. Richiedi un nuovo link di verifica.', code: 'EXPIRED' });

  db.prepare('UPDATE users SET verified = 1, verify_token = NULL, verify_token_expires = NULL WHERE id = ?').run(user.id);

  const token = jwt.sign({ id: user.id, email: user.email }, secret, { expiresIn: '30d' });
  res.json({ token, user: { id: user.id, email: user.email } });
});

/* ── RESEND VERIFICATION ── */
app.post('/api/auth/resend-verification', authLimiter, async (req, res) => {
  const { email } = req.body;
  if (!email || typeof email !== 'string') return res.status(400).json({ error: 'Email richiesta' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!user || user.verified)
    return res.json({ message: 'Se l\'account esiste e non è ancora verificato, riceverai un nuovo link.' });

  const vToken  = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare('UPDATE users SET verify_token = ?, verify_token_expires = ? WHERE id = ?').run(vToken, expires, user.id);

  try {
    await sendVerificationEmail(user.email, vToken);
  } catch (e) {
    console.error('Resend error:', e.message);
  }

  res.json({ message: 'Nuovo link di verifica inviato. Controlla la casella di posta.' });
});

/* ── FAVORITES ── */
app.get('/api/favorites', auth, (req, res) => {
  const rows = db.prepare('SELECT guide_id FROM favorites WHERE user_id = ?').all(req.user.id);
  res.json(rows.map(r => r.guide_id));
});

app.post('/api/favorites/:guideId', auth, (req, res) => {
  const guideId = req.params.guideId.substring(0, 64);
  if (!/^[a-z0-9_-]+$/.test(guideId)) return res.status(400).json({ error: 'ID guida non valido' });
  const exists = db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND guide_id = ?').get(req.user.id, guideId);
  if (exists) {
    db.prepare('DELETE FROM favorites WHERE user_id = ? AND guide_id = ?').run(req.user.id, guideId);
    res.json({ saved: false });
  } else {
    db.prepare('INSERT INTO favorites (user_id, guide_id) VALUES (?, ?)').run(req.user.id, guideId);
    res.json({ saved: true });
  }
});

/* ── COMMENTS ── */
app.get('/api/comments/:guideId', (req, res) => {
  const guideId = req.params.guideId.substring(0, 64);
  if (!/^[a-z0-9_-]+$/.test(guideId)) return res.status(400).json({ error: 'ID guida non valido' });
  const rows = db.prepare('SELECT id, user_name, content, created_at FROM comments WHERE guide_id = ? ORDER BY created_at ASC').all(guideId);
  res.json(rows);
});

const commentLimiter = rateLimit({ windowMs: 60 * 1000, max: 5, message: { error: 'Max 5 commenti al minuto.' } });

app.post('/api/comments/:guideId', auth, commentLimiter, (req, res) => {
  const guideId = req.params.guideId.substring(0, 64);
  if (!/^[a-z0-9_-]+$/.test(guideId)) return res.status(400).json({ error: 'ID guida non valido' });
  const { content } = req.body;
  if (!content || typeof content !== 'string' || !content.trim()) return res.status(400).json({ error: 'Commento vuoto' });
  const userName = req.user.email.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').substring(0, 30) || 'utente';
  db.prepare('INSERT INTO comments (guide_id, user_id, user_name, content) VALUES (?, ?, ?, ?)').run(guideId, req.user.id, userName, content.trim().substring(0, 1000));
  res.status(201).json({ ok: true });
});

/* ── HEALTH ── */
app.get('/health', (_, res) => res.json({ status: 'ok' }));

app.listen(PORT, '127.0.0.1', () => console.log(`Backend porta ${PORT}`));
