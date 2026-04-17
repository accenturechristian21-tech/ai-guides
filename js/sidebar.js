/* Sidebar HTML iniettato dinamicamente in ogni pagina */
function renderSidebar(activeId) {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  sidebar.innerHTML = `
    <a href="index.html" class="sidebar-logo">
      <div class="logo-icon">⚡</div>
      <div class="logo-text">AI <span>Guide</span></div>
    </a>

    <div class="sidebar-search">
      <div class="search-wrap" style="position:relative">
        <span class="search-icon">🔍</span>
        <input id="search-input" type="text" placeholder="Cerca guide..." autocomplete="off">
        <div id="search-results"></div>
      </div>
    </div>

    <nav class="sidebar-nav">
      <div class="nav-section">
        <div class="nav-section-title">Navigazione</div>
        <a href="index.html" class="nav-item" data-id="home">
          <span class="nav-icon">🏠</span> Home
        </a>
        <a href="archive.html" class="nav-item" data-id="archive">
          <span class="nav-icon">📚</span> Tutte le guide
        </a>
      </div>

      <div class="nav-section">
        <div class="nav-section-title">Guide recenti</div>
        <a href="guida-intro.html" class="nav-item" data-id="intro">
          <span class="nav-icon">🧬</span> Cos'è l'AI e gli LLM
        </a>
        <a href="guida-tools.html" class="nav-item" data-id="tools">
          <span class="nav-icon">🛠️</span> I migliori tool AI
        </a>
        <a href="guida-agente.html" class="nav-item" data-id="agente">
          <span class="nav-icon">🤖</span> Creare un Agente AI
        </a>
        <a href="archive.html" class="nav-item" data-id="archive-more" style="color:var(--muted);font-size:.8rem;padding:.35rem 1.4rem">
          <span class="nav-icon">···</span> Altre 2 guide →
        </a>
      </div>

      <div class="nav-section" id="nav-favorites" style="display:none">
        <div class="nav-section-title">I miei preferiti</div>
        <div id="favorites-list"></div>
      </div>
    </nav>

    <div class="sidebar-user">
      <button class="user-btn" id="sidebar-user-btn">
        <div class="user-avatar">?</div>
        <span class="user-name">Accedi</span>
        <span class="user-caret">▾</span>
      </button>
    </div>
  `;

  initSidebar(activeId);
  initSearch();
  loadFavoritesSidebar();
}

async function loadFavoritesSidebar() {
  const token = getToken();
  if (!token) return;

  try {
    const res  = await fetch(`${API}/api/favorites`, { headers: { Authorization: `Bearer ${token}` } });
    const favs = await res.json();
    if (!favs.length) return;

    const section = document.getElementById('nav-favorites');
    const list    = document.getElementById('favorites-list');
    section.style.display = 'block';

    const guides = typeof GUIDES !== 'undefined' ? GUIDES : [];
    list.innerHTML = favs.map(id => {
      const g = guides.find(x => x.id === id);
      return g ? `<a href="${g.file}" class="nav-item"><span class="nav-icon">⭐</span>${g.title}</a>` : '';
    }).join('');
  } catch {}
}
