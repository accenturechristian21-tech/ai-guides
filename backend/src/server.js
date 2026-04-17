require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const Database = require('better-sqlite3');
const path    = require('path');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'changeme-secret';

app.use(cors());
app.use(express.json());

// ── DB SETUP ──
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

// ── AUTH MIDDLEWARE ──
function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Token mancante' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token non valido' });
  }
}

// ── AUTH ROUTES ──
app.post('/api/auth/register', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password || password.length < 8)
    return res.status(400).json({ error: 'Email e password (min 8 caratteri) richiesti' });

  try {
    const hash = await bcrypt.hash(password, 12);
    const stmt = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)');
    const result = stmt.run(email.toLowerCase(), hash);
    const token = jwt.sign({ id: result.lastInsertRowid, email }, JWT_SECRET, { expiresIn: '30d' });
    res.status(201).json({ token, user: { id: result.lastInsertRowid, email } });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Email già registrata' });
    res.status(500).json({ error: 'Errore registrazione' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Credenziali mancanti' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    return res.status(401).json({ error: 'Credenziali non valide' });

  const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: { id: user.id, email: user.email } });
});

// ── FAVORITES ──
app.get('/api/favorites', auth, (req, res) => {
  const rows = db.prepare('SELECT guide_id FROM favorites WHERE user_id = ?').all(req.user.id);
  res.json(rows.map(r => r.guide_id));
});

app.post('/api/favorites/:guideId', auth, (req, res) => {
  const { guideId } = req.params;
  const exists = db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND guide_id = ?').get(req.user.id, guideId);
  if (exists) {
    db.prepare('DELETE FROM favorites WHERE user_id = ? AND guide_id = ?').run(req.user.id, guideId);
    res.json({ saved: false });
  } else {
    db.prepare('INSERT INTO favorites (user_id, guide_id) VALUES (?, ?)').run(req.user.id, guideId);
    res.json({ saved: true });
  }
});

// ── COMMENTS ──
app.get('/api/comments/:guideId', (req, res) => {
  const rows = db.prepare(
    'SELECT id, user_name, content, created_at FROM comments WHERE guide_id = ? ORDER BY created_at ASC'
  ).all(req.params.guideId);
  res.json(rows);
});

app.post('/api/comments/:guideId', auth, (req, res) => {
  const { content } = req.body;
  if (!content?.trim()) return res.status(400).json({ error: 'Commento vuoto' });

  const userName = req.user.email.split('@')[0];
  const stmt = db.prepare('INSERT INTO comments (guide_id, user_id, user_name, content) VALUES (?, ?, ?, ?)');
  stmt.run(req.params.guideId, req.user.id, userName, content.trim().substring(0, 1000));
  res.status(201).json({ ok: true });
});

// ── HEALTH ──
app.get('/health', (_, res) => res.json({ status: 'ok' }));

app.listen(PORT, () => console.log(`Backend porta ${PORT}`));
