const API = window.location.hostname === 'localhost' ? 'http://localhost:3001' : '';

/* ── UTILS ── */
function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/* ── AUTH STATE ── */
function getToken()  { return localStorage.getItem('ag_token'); }
function getUser()   { const u = localStorage.getItem('ag_user'); return u ? JSON.parse(u) : null; }
function setAuth(token, user) {
  localStorage.setItem('ag_token', token);
  localStorage.setItem('ag_user', JSON.stringify(user));
}
function clearAuth() {
  localStorage.removeItem('ag_token');
  localStorage.removeItem('ag_user');
}

/* ── SIDEBAR ── */
function initSidebar(activeId) {
  const user = getUser();

  const userBtn = document.getElementById('sidebar-user-btn');
  if (userBtn) {
    if (user) {
      userBtn.querySelector('.user-avatar').textContent = user.email[0].toUpperCase();
      userBtn.querySelector('.user-name').textContent = user.email.split('@')[0];
      userBtn.onclick = () => { clearAuth(); location.reload(); };
    } else {
      userBtn.querySelector('.user-avatar').textContent = '?';
      userBtn.querySelector('.user-name').textContent = 'Accedi';
      userBtn.onclick = () => openModal();
    }
  }

  if (activeId) {
    document.querySelectorAll('.nav-item').forEach(el => {
      if (el.dataset.id === activeId) el.classList.add('active');
    });
  }

  const toggle  = document.getElementById('menu-toggle');
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');

  if (toggle && sidebar && overlay) {
    toggle.onclick = () => {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('open');
    };
    overlay.onclick = () => {
      sidebar.classList.remove('open');
      overlay.classList.remove('open');
    };
  }
}

/* ── SEARCH ── */
function initSearch() {
  const input   = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  if (!input || !results || typeof GUIDES === 'undefined') return;

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { results.style.display = 'none'; return; }

    const matches = GUIDES.filter(g =>
      g.title.toLowerCase().includes(q) ||
      g.tag.toLowerCase().includes(q) ||
      g.desc.toLowerCase().includes(q)
    );

    if (!matches.length) {
      results.innerHTML = '<div class="search-result-item"><span class="sr-title" style="color:var(--muted)">Nessun risultato</span></div>';
    } else {
      results.innerHTML = matches.map(g => `
        <a href="${escHtml(g.file)}" class="search-result-item">
          <span class="sr-tag">${escHtml(g.tag)}</span>
          <span class="sr-title">${escHtml(g.title)}</span>
        </a>`).join('');
    }
    results.style.display = 'block';
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-wrap')) results.style.display = 'none';
  });
}

/* ── COPY BUTTONS ── */
function initCopyButtons() {
  document.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.closest('.code-block').querySelector('pre').innerText;
      navigator.clipboard.writeText(code).then(() => {
        btn.textContent = '✓ Copiato';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copia'; btn.classList.remove('copied'); }, 2000);
      });
    });
  });
}

/* ── READING PROGRESS ── */
function initReadingProgress() {
  const bar = document.getElementById('reading-progress');
  if (!bar) return;
  window.addEventListener('scroll', () => {
    const total = document.body.scrollHeight - window.innerHeight;
    bar.style.width = total > 0 ? (window.scrollY / total * 100) + '%' : '0%';
  });
}

/* ── TOC HIGHLIGHT ── */
function initTOC() {
  const links = document.querySelectorAll('.toc-list a');
  if (!links.length) return;
  const observer = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        links.forEach(l => l.classList.remove('toc-active'));
        const active = document.querySelector(`.toc-list a[href="#${e.target.id}"]`);
        if (active) active.classList.add('toc-active');
      }
    });
  }, { rootMargin: '-20% 0px -70% 0px' });
  document.querySelectorAll('.section[id]').forEach(s => observer.observe(s));
}

/* ── LOGIN MODAL ── */
function openModal(tab = 'login') {
  const overlay = document.getElementById('auth-modal');
  if (!overlay) return;
  overlay.classList.add('open');
  switchTab(tab);
}

function closeModal() {
  document.getElementById('auth-modal')?.classList.remove('open');
}

function switchTab(tab) {
  document.querySelectorAll('.modal-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.modal-panel').forEach(p => p.style.display = p.dataset.panel === tab ? 'block' : 'none');
  const errEl = document.querySelector('.modal-panel[style*="block"] .form-error, .modal-panel:not([style*="none"]) .form-error');
  if (errEl) errEl.textContent = '';
}

async function handleAuth(type) {
  /* Always read from the currently visible panel to avoid duplicate-ID confusion */
  const panel  = document.querySelector(`.modal-panel[data-panel="${type}"]`);
  const email  = panel.querySelector('input[type="email"]').value.trim();
  const pass   = panel.querySelector('input[type="password"]').value;
  const errEl  = panel.querySelector('.form-error');
  const btn    = panel.querySelector('.form-submit');

  if (!email || !pass) { errEl.textContent = 'Compila tutti i campi'; return; }
  btn.disabled = true;
  btn.textContent = '...';

  try {
    const res  = await fetch(`${API}/api/auth/${type}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pass })
    });
    const data = await res.json();

    if (!res.ok) {
      if (data.code === 'UNVERIFIED') {
        errEl.innerHTML = `${escHtml(data.error)} <a href="#" onclick="resendVerification('${escHtml(email)}')" style="color:var(--accent-l)">Invia di nuovo</a>`;
      } else {
        errEl.textContent = data.error || 'Errore';
      }
      return;
    }

    if (data.needsVerification) {
      errEl.style.color = 'var(--green)';
      errEl.textContent = data.message;
      btn.disabled = false;
      btn.textContent = 'Registrati';
      return;
    }

    setAuth(data.token, data.user);
    closeModal();
    location.reload();
  } catch (e) {
    errEl.textContent = 'Errore di rete. Riprova.';
  } finally {
    btn.disabled = false;
    btn.textContent = type === 'login' ? 'Accedi' : 'Registrati';
  }
}

/* ── RESEND VERIFICATION ── */
async function resendVerification(email) {
  try {
    const res  = await fetch(`${API}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    const panel = document.querySelector('.modal-panel[data-panel="login"]');
    const errEl = panel?.querySelector('.form-error');
    if (errEl) { errEl.style.color = 'var(--green)'; errEl.textContent = data.message || 'Link inviato!'; }
  } catch {}
}

/* ── FAVORITES ── */
async function initFavorite(guideId) {
  const btn = document.getElementById('fav-btn');
  if (!btn) return;

  const token = getToken();
  if (!token) { btn.onclick = () => openModal(); return; }

  try {
    const res  = await fetch(`${API}/api/favorites`, { headers: { Authorization: `Bearer ${token}` } });
    const favs = await res.json();
    if (favs.includes(guideId)) btn.classList.add('active');
  } catch {}

  btn.onclick = async () => {
    try {
      const res  = await fetch(`${API}/api/favorites/${guideId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}` }
      });
      const data = await res.json();
      btn.classList.toggle('active', data.saved);
    } catch {}
  };
}

/* ── COMMENTS ── */
async function initComments(guideId) {
  const container = document.getElementById('comments-list');
  const form      = document.getElementById('comment-form');
  if (!container) return;

  async function loadComments() {
    try {
      const res  = await fetch(`${API}/api/comments/${guideId}`);
      const list = await res.json();
      if (!list.length) {
        container.innerHTML = '<p class="no-comments">Nessun commento ancora. Sii il primo!</p>';
        return;
      }
      container.innerHTML = list.map(c => `
        <div class="comment">
          <div class="comment-avatar">${escHtml(c.user_name[0].toUpperCase())}</div>
          <div class="comment-body">
            <div class="comment-header">
              <span class="comment-author">${escHtml(c.user_name)}</span>
              <span class="comment-date">${new Date(c.created_at).toLocaleDateString('it-IT')}</span>
            </div>
            <p class="comment-text">${escHtml(c.content)}</p>
          </div>
        </div>`).join('');
    } catch {
      container.innerHTML = '<p class="no-comments">Errore nel caricamento commenti.</p>';
    }
  }

  await loadComments();

  const noteEl   = document.getElementById('comment-login-note');
  const submitEl = document.getElementById('comment-submit');
  const textarea = document.getElementById('comment-text');
  const token    = getToken();
  const user     = getUser();

  if (!token) {
    if (noteEl)   noteEl.innerHTML = '<a href="#" onclick="openModal()">Accedi</a> per lasciare un commento.';
    if (submitEl) submitEl.disabled = true;
    return;
  }

  if (noteEl) noteEl.textContent = `Commenti come ${user.email.split('@')[0]}`;

  if (form) {
    form.onsubmit = async e => {
      e.preventDefault();
      const text = textarea?.value.trim();
      if (!text || text.length > 1000) return;
      submitEl.disabled = true;
      try {
        await fetch(`${API}/api/comments/${guideId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ content: text })
        });
        textarea.value = '';
        await loadComments();
      } catch {}
      submitEl.disabled = false;
    };
  }
}

/* ── INIT ── */
document.addEventListener('DOMContentLoaded', () => {
  initSearch();
  initCopyButtons();
  initReadingProgress();
  initTOC();
});
