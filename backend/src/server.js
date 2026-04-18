require('dotenv').config();
const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const Database  = require('better-sqlite3');
const path      = require('path');

const app  = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET === 'changeme-secret') {
  console.error('[FATAL] Set JWT_SECRET in .env — do not use the default!');
  if (process.env.NODE_ENV === 'production') process.exit(1);
}

const secret = JWT_SECRET || 'dev-only-secret-change-in-prod';

/* ── SECURITY MIDDLEWARE ── */
app.use(helmet({
  contentSecurityPolicy: false, // served via Nginx which adds its own headers
}));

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

/* ── DB SETUP ── */
const db = new Database(path.join(__dirname, '../data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER,
    guide_id TEXT,
    PRIMARY KEY (user_id, guide_id)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guide_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

/* ── AUTH MIDDLEWARE ── */
function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  if (!token) return res.status(401).json({ error: 'Token mancante' });
  try {
    req.user = jwt.verify(token, secret);
    next();
  } catch {
    res.status(401).json({ error: 'Token non valido' });
  }
}

/* ── AUTH ROUTES ── */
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
    const hash   = await bcrypt.hash(password, 12);
    const stmt   = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)');
    const result = stmt.run(normalizedEmail, hash);
    const token  = jwt.sign({ id: result.lastInsertRowid, email: normalizedEmail }, secret, { expiresIn: '30d' });
    res.status(201).json({ token, user: { id: result.lastInsertRowid, email: normalizedEmail } });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Email già registrata' });
    res.status(500).json({ error: 'Errore registrazione' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || typeof email !== 'string' || !password || typeof password !== 'string')
    return res.status(400).json({ error: 'Credenziali mancanti' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({ error: 'Credenziali non valide' });

  const token = jwt.sign({ id: user.id, email: user.email }, secret, { expiresIn: '30d' });
  res.json({ token, user: { id: user.id, email: user.email } });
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

  const rows = db.prepare(
    'SELECT id, user_name, content, created_at FROM comments WHERE guide_id = ? ORDER BY created_at ASC'
  ).all(guideId);
  res.json(rows);
});

const commentLimiter = rateLimit({ windowMs: 60 * 1000, max: 5, message: { error: 'Rallenta! Max 5 commenti al minuto.' } });

app.post('/api/comments/:guideId', auth, commentLimiter, (req, res) => {
  const guideId = req.params.guideId.substring(0, 64);
  if (!/^[a-z0-9_-]+$/.test(guideId)) return res.status(400).json({ error: 'ID guida non valido' });

  const { content } = req.body;
  if (!content || typeof content !== 'string' || !content.trim())
    return res.status(400).json({ error: 'Commento vuoto' });

  const userName = req.user.email.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').substring(0, 30) || 'utente';
  const stmt = db.prepare('INSERT INTO comments (guide_id, user_id, user_name, content) VALUES (?, ?, ?, ?)');
  stmt.run(guideId, req.user.id, userName, content.trim().substring(0, 1000));
  res.status(201).json({ ok: true });
});

/* ── HEALTH ── */
app.get('/health', (_, res) => res.json({ status: 'ok' }));

app.listen(PORT, '127.0.0.1', () => console.log(`Backend porta ${PORT}`));
