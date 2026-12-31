/* ============================================================
 * ECODIM MINENFANT, Paroisse de Limete — ECC 3e CBCA
 * Application PWA (v2.3.0)
 * ============================================================ */

const API_URL = 'https://script.google.com/macros/s/AKfycbw_KaAokN-XCRA8_Hdri_Wxh-WMgHo0ZHV1IDkOpFAmYUwnHTKB2z1KnedZLPjaM9szyQ/exec';
const DB_NAME = 'ecodim_minenfant_db';
const DB_VERSION = 1;
const PWA_VERSION = '2.3.0';

const state = {
  db: null,
  session: null,
  lastAccount: null,
  config: { nomEcodim: 'ECODIM MINENFANT, Paroisse de Limete', seuilOrange: 2, seuilRouge: 3 },
  enfants: [],
  presences: [],
  suivis: [],
  outbox: [],
  lastSync: null,
  serverVersion: null,
  currentView: 'home',
  swActive: false,
  deferredInstallPrompt: null,
  syncing: false
};

/* ---------- Utilitaires ---------- */

function $(id) { return document.getElementById(id); }

function esc(str) {
  return String(str === undefined || str === null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatName(name) {
  const s = String(name || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function classeLabel(c) {
  const n = String(c);
  return n === '1' ? '1re Classe' : n + 'e Classe';
}

function formatDateTime(iso) {
  if (!iso) return 'Jamais';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  } catch (e) {
    return String(iso);
  }
}

let toastTimer = null;
function showToast(msg, duration) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration || 3200);
}

async function hashPin(pin) {
  const text = 'ECODIM-CBCA-2026:' + String(pin).trim();
  if (window.crypto && window.crypto.subtle && window.TextEncoder) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'fb-' + (h >>> 0).toString(16);
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

/* ---------- IndexedDB ---------- */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('enfants')) db.createObjectStore('enfants', { keyPath: 'ID' });
      if (!db.objectStoreNames.contains('presences')) db.createObjectStore('presences', { keyPath: 'Presence_ID' });
      if (!db.objectStoreNames.contains('suivis')) db.createObjectStore('suivis', { keyPath: 'Suivi_ID' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'opId' });
      if (!db.objectStoreNames.contains('fusions')) db.createObjectStore('fusions', { keyPath: 'Fusion_ID' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbGet(storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ? req.result : null);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbDelete(storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbGetAll(storeName) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function dbReplaceAll(storeName, items) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    (items || []).forEach((it) => store.put(it));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- API Google Apps Script ---------- */

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 25000);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function apiPing() {
  const res = await fetchWithTimeout(API_URL + '?action=ping', { method: 'GET', redirect: 'follow' }, 15000);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.json();
}

async function apiPost(payload) {
  const res = await fetchWithTimeout(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow'
  }, 25000);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.json();
}

/* ---------- État local & réseau ---------- */

function updateNetworkUI() {
  const online = navigator.onLine;
  ['login-net-pill', 'top-net-pill'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.classList.remove('pill-online', 'pill-offline');
    el.classList.add(online ? 'pill-online' : 'pill-offline');
    el.innerHTML = '<span class="pill-dot"></span><span>' + (online ? 'En ligne' : 'Hors ligne') + '</span>';
  });

  const count = state.outbox.length;
  const pendingEl = $('top-pending-pill');
  if (pendingEl) {
    pendingEl.textContent = count + ' en attente';
    pendingEl.classList.toggle('hidden', count === 0);
  }
  const heroPendingEl = $('hero-pending-pill');
  if (heroPendingEl) {
    heroPendingEl.textContent = count > 0 ? count + ' en attente' : 'À jour';
  }
}

async function loadLocalState() {
  const [sessRec, lastRec, cfgRec, syncRec, verRec, enfants, presences, suivis, outbox] = await Promise.all([
    dbGet('meta', 'session'),
    dbGet('meta', 'lastAccount'),
    dbGet('meta', 'config'),
    dbGet('meta', 'lastSync'),
    dbGet('meta', 'serverVersion'),
    dbGetAll('enfants'),
    dbGetAll('presences'),
    dbGetAll('suivis'),
    dbGetAll('outbox')
  ]);
  state.session = sessRec ? sessRec.value : null;
  state.lastAccount = lastRec ? lastRec.value : null;
  if (cfgRec && cfgRec.value) state.config = cfgRec.value;
  state.lastSync = syncRec ? syncRec.value : null;
  state.serverVersion = verRec ? verRec.value : null;
  state.enfants = enfants;
  state.presences = presences;
  state.suivis = suivis;
  state.outbox = outbox;
}

/* ---------- Connexion / Déconnexion ---------- */

function showLoginError(msg) {
  const el = $('login-error');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function clearLoginError() {
  $('login-error').classList.add('hidden');
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  clearLoginError();

  const moniteur = formatName($('login-moniteur').value);
  const pin = $('login-pin').value.trim();
  if (!moniteur) return showLoginError('Veuillez saisir votre prénom.');
  if (!/^\d{4,8}$/.test(pin)) return showLoginError('Le code PIN doit contenir entre 4 et 8 chiffres.');

  const btn = $('login-btn');
  btn.disabled = true;
  btn.textContent = 'Vérification...';

  try {
    const pinHash = await hashPin(pin);

    if (navigator.onLine) {
      try {
        const res = await apiPost({ action: 'login', pin, moniteur });
        if (!res.ok) {
          return showLoginError(res.message || 'Code PIN incorrect.');
        }

        const session = {
          moniteur,
          role: res.role,
          classeScope: String(res.classeScope),
          pin,
          pinHash,
          loggedAt: new Date().toISOString()
        };
        state.session = session;
        state.lastAccount = session;
        if (res.config) state.config = res.config;

        await dbPut('meta', { key: 'session', value: session });
        await dbPut('meta', { key: 'lastAccount', value: session });
        await dbPut('meta', { key: 'config', value: state.config });
        if (res.pins) await dbPut('meta', { key: 'pins', value: res.pins });

        enterApp();
        showToast('Bienvenue, ' + moniteur + ' !');
        await syncFromServer(true);
        return;
      } catch (netErr) {
        if (state.lastAccount && state.lastAccount.pinHash === pinHash) {
          const offlineSession = Object.assign({}, state.lastAccount, { moniteur, loggedAt: new Date().toISOString() });
          state.session = offlineSession;
          await dbPut('meta', { key: 'session', value: offlineSession });
          enterApp();
          showToast('Ouverture en mode hors ligne.');
          return;
        }
        return showLoginError('Impossible de joindre le serveur. Vérifiez votre connexion internet.');
      }
    } else {
      if (state.lastAccount && state.lastAccount.pinHash === pinHash) {
        const offlineSession = Object.assign({}, state.lastAccount, { moniteur, loggedAt: new Date().toISOString() });
        state.session = offlineSession;
        await dbPut('meta', { key: 'session', value: offlineSession });
        enterApp();
        showToast('Ouvert en mode hors ligne.');
      } else {
        showLoginError('Vous êtes hors ligne : internet est requis pour une première connexion ou un autre code PIN.');
      }
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Se connecter';
  }
}

async function handleLogout() {
  state.session = null;
  await dbDelete('meta', 'session');
  $('login-pin').value = '';
  if (state.lastAccount && state.lastAccount.moniteur) {
    $('login-moniteur').value = state.lastAccount.moniteur;
  }
  clearLoginError();
  $('app-screen').classList.add('hidden');
  $('login-screen').classList.remove('hidden');
  showToast('Déconnecté.');
}

async function handleAdminPingTest() {
  const box = $('admin-ping-result');
  if (!box) return;
  box.className = 'alert-box alert-info';
  box.textContent = 'Vérification en cours...';
  box.classList.remove('hidden');

  if (!navigator.onLine) {
    box.className = 'alert-box alert-error';
    box.textContent = 'Appareil hors ligne.';
    return;
  }

  try {
    const data = await apiPing();
    if (data && data.ok) {
      state.serverVersion = data.version || null;
      await dbPut('meta', { key: 'serverVersion', value: state.serverVersion });
      box.className = 'alert-box alert-ok';
      box.textContent = 'Serveur opérationnel (v' + data.version + ')' +
        ' • Enfants : ' + (data.counts ? data.counts.Enfants : 0) +
        ' • Présences : ' + (data.counts ? data.counts.Presences : 0);
    } else {
      box.className = 'alert-box alert-error';
      box.textContent = 'Réponse inattendue du serveur.';
    }
  } catch (err) {
    box.className = 'alert-box alert-error';
    box.textContent = 'Erreur de connexion : ' + err.message;
  }
}

/* ---------- Synchronisation ---------- */

async function syncFromServer(silent) {
  if (!state.session || state.syncing) return;
  if (!navigator.onLine) {
    if (!silent) showToast('Mode hors ligne : données locales affichées.');
    return;
  }

  state.syncing = true;
  const syncBtn = $('btn-sync');
  if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = '↻ ...'; }

  try {
    if (state.session.role === 'RESPONSABLE') {
      apiPing().then((p) => {
        if (p && p.ok && p.version) {
          state.serverVersion = p.version;
          dbPut('meta', { key: 'serverVersion', value: p.version });
          if (state.currentView === 'admin') renderAdminView();
        }
      }).catch(() => {});
    }

    const res = await apiPost({
      action: 'getData',
      pin: state.session.pin,
      moniteur: state.session.moniteur
    });

    if (!res.ok) {
      if (res.error === 'PIN_INVALIDE') {
        showToast('Votre code PIN a changé. Veuillez vous reconnecter.', 4500);
        return;
      }
      if (!silent) showToast(res.message || 'Erreur de synchronisation.');
      return;
    }

    state.enfants = res.enfants || [];
    state.presences = res.presences || [];
    state.suivis = res.suivis || [];
    if (res.config) state.config = res.config;
    state.lastSync = new Date().toISOString();

    await Promise.all([
      dbReplaceAll('enfants', state.enfants),
      dbReplaceAll('presences', state.presences),
      dbReplaceAll('suivis', state.suivis),
      dbPut('meta', { key: 'config', value: state.config }),
      dbPut('meta', { key: 'lastSync', value: state.lastSync })
    ]);
    if (res.pins) await dbPut('meta', { key: 'pins', value: res.pins });
    if (res.journalFusions) await dbReplaceAll('fusions', res.journalFusions);

    if (!silent) showToast('Données synchronisées.');
    renderCurrentView();
  } catch (err) {
    if (!silent) showToast('Connexion lente ou coupée : données locales conservées.');
  } finally {
    state.syncing = false;
    if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = '↻ Sync'; }
  }
}

/* ---------- Navigation & Affichage ---------- */

function enterApp() {
  $('login-screen').classList.add('hidden');
  $('app-screen').classList.remove('hidden');

  const isAdmin = state.session.role === 'RESPONSABLE';
  const brandTitle = state.config.nomEcodim || 'ECODIM MINENFANT, Paroisse de Limete';
  $('top-brand-title').textContent = brandTitle;
  document.title = brandTitle;
  $('top-brand-sub').textContent = isAdmin
    ? 'ECC 3ᵉ CBCA • Responsable'
    : 'ECC 3ᵉ CBCA • ' + classeLabel(state.session.classeScope);

  document.querySelectorAll('[data-admin-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', !isAdmin);
  });

  if (state.currentView === 'admin' && !isAdmin) {
    state.currentView = 'home';
  }
  updateNetworkUI();
  updateNavHighlight();
  renderCurrentView();
}

function setView(viewName) {
  if (viewName === 'admin' && (!state.session || state.session.role !== 'RESPONSABLE')) return;
  state.currentView = viewName;
  updateNavHighlight();
  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function updateNavHighlight() {
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.currentView);
  });
}

function renderCurrentView() {
  switch (state.currentView) {
    case 'home': renderHome(); break;
    case 'classes': renderClassesView(); break;
    case 'alerts': renderSimpleView('Suivi des absences', 'La liste des enfants à contacter après plusieurs absences sera disponible prochainement.'); break;
    case 'duplicates': renderSimpleView('Gestion des doublons', 'L’outil de vérification et de fusion des fiches en double sera disponible prochainement.'); break;
    case 'reports': renderSimpleView('Bilans & Statistiques', 'Les bilans par culte, par classe et par période seront disponibles prochainement.'); break;
    case 'admin': renderAdminView(); break;
    default: renderHome();
  }
}

function getScopedEnfants() {
  const actifs = state.enfants.filter((e) => e.Statut !== 'FUSIONNE' && e.Statut !== 'Archive' && e.Statut !== 'Supprime');
  if (state.session.role === 'RESPONSABLE') return actifs;
  return actifs.filter((e) => String(e.Classe) === String(state.session.classeScope));
}

function getScopedPresences() {
  const active = state.presences.filter((p) => String(p.Annule || '').toUpperCase() !== 'OUI');
  if (state.session.role === 'RESPONSABLE') return active;
  return active.filter((p) => String(p.Classe_Reelle) === String(state.session.classeScope));
}

function buildClassCardsHtml(classesToShow) {
  const singleClass = classesToShow.length === 1 ? ' single-class' : '';
  const items = classesToShow.map((c) => {
    const nb = state.enfants.filter((e) => String(e.Classe) === c && e.Statut === 'Actif').length;
    return `
      <div class="class-card">
        <div class="class-card-head">
          <span class="class-card-title">${esc(classeLabel(c))}</span>
          <span class="pill pill-neutral">${nb} inscrit${nb > 1 ? 's' : ''}</span>
        </div>
        <div class="chip-row">
          <span class="chip">1er culte</span>
          <span class="chip">2e culte</span>
          <span class="chip chip-gen">Générale</span>
        </div>
      </div>`;
  }).join('');
  return `<div class="class-grid${singleClass}">${items}</div>`;
}

function renderHome() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classesToShow = isAdmin ? ['1', '2', '3', '4', '5'] : [String(state.session.classeScope)];
  const enfantsCount = getScopedEnfants().length;
  const presencesCount = getScopedPresences().length;
  const displayName = formatName(state.session.moniteur);

  const installBlock = (!isStandalone() && state.deferredInstallPrompt)
    ? `<div class="install-banner">
         <span>Installer <strong>ECODIM</strong> sur votre écran d’accueil pour un accès rapide.</span>
         <button id="btn-install-pwa" type="button" class="btn btn-accent btn-sm">Installer</button>
       </div>`
    : '';

  $('view-container').innerHTML = `
    <div class="hero-card">
      <div class="hero-bg" aria-hidden="true"></div>
      <div class="hero-overlay" aria-hidden="true"></div>
      <div class="hero-content">
        <div>
          <h2>Bienvenue, ${esc(displayName)}</h2>
          <p>${isAdmin
            ? 'Toutes les classes • Dimanche en cours'
            : esc(classeLabel(state.session.classeScope)) + ' • Dimanche en cours'}</p>
        </div>
        <span id="hero-pending-pill" class="pill pill-hero">${state.outbox.length > 0 ? state.outbox.length + ' en attente' : 'À jour'}</span>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Enfants inscrits</div>
        <div class="kpi-value">${enfantsCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Présents (1er &amp; 2e culte)</div>
        <div class="kpi-value">${presencesCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">En attente de synchronisation</div>
        <div class="kpi-value">${state.outbox.length}</div>
      </div>
    </div>

    <div class="card card-centered">
      <h3>${isAdmin ? 'Les 5 classes' : 'Votre classe déverrouillée'}</h3>
      ${buildClassCardsHtml(classesToShow)}
    </div>

    ${installBlock}
  `;

  const installBtn = $('btn-install-pwa');
  if (installBtn && state.deferredInstallPrompt) {
    installBtn.addEventListener('click', async () => {
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      renderHome();
    });
  }
}

function renderClassesView() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classesToShow = isAdmin ? ['1', '2', '3', '4', '5'] : [String(state.session.classeScope)];
  $('view-container').innerHTML = `
    <div class="card card-centered">
      <h3>${isAdmin ? 'Les 5 classes' : 'Votre classe déverrouillée'}</h3>
      <p class="card-subtitle">
        La liste des enfants, l’inscription rapide et l’appel par culte (1er culte, 2e culte et Générale) seront disponibles ici prochainement.
      </p>
      ${buildClassCardsHtml(classesToShow)}
    </div>
  `;
}

function renderSimpleView(title, description) {
  $('view-container').innerHTML = `
    <div class="card card-centered">
      <h3>${esc(title)}</h3>
      <p class="card-subtitle" style="margin-bottom:0;">${esc(description)}</p>
    </div>
  `;
}

function renderAdminView() {
  if (!state.session || state.session.role !== 'RESPONSABLE') {
    return renderHome();
  }
  $('view-container').innerHTML = `
    <div class="card card-centered">
      <h3>Administration</h3>
      <p class="card-subtitle" style="margin-bottom:0;">
        La gestion des codes PIN, des seuils d’absence, du passage de classe et de l’historique des fusions sera disponible ici prochainement.
      </p>
    </div>

    <div class="card">
      <h3>État du système</h3>
      <div class="status-list">
        <div class="status-row">
          <span>Version application</span>
          <strong>v${esc(PWA_VERSION)}</strong>
        </div>
        <div class="status-row">
          <span>Version serveur</span>
          <strong>${state.serverVersion ? 'v' + esc(state.serverVersion) : 'Non vérifiée'}</strong>
        </div>
        <div class="status-row">
          <span>Mode hors ligne</span>
          <strong style="color:${state.swActive ? '#3D5A3E' : '#8A5A1E'};">${state.swActive ? 'Actif' : 'Initialisation...'}</strong>
        </div>
        <div class="status-row">
          <span>Dernière synchronisation</span>
          <strong>${esc(formatDateTime(state.lastSync))}</strong>
        </div>
      </div>
      <div style="margin-top:14px;">
        <button id="admin-ping-btn" type="button" class="btn btn-outline btn-sm">Tester la connexion au serveur</button>
        <div id="admin-ping-result" class="alert-box hidden"></div>
      </div>
    </div>
  `;

  const pingBtn = $('admin-ping-btn');
  if (pingBtn) {
    pingBtn.addEventListener('click', handleAdminPingTest);
  }
}

/* ---------- Initialisation ---------- */

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    state.swActive = Boolean(reg.active || reg.installing || reg.waiting);
    if (reg.waiting || reg.installing) {
      navigator.serviceWorker.ready.then(() => {
        state.swActive = true;
        if (state.session && state.currentView === 'admin') renderAdminView();
      });
    }
  } catch (err) {
    state.swActive = false;
  }
}

async function init() {
  state.db = await openDB();
  await loadLocalState();
  await registerSW();

  $('login-form').addEventListener('submit', handleLoginSubmit);
  $('toggle-pin-btn').addEventListener('click', () => {
    const inp = $('login-pin');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    $('toggle-pin-btn').textContent = isPwd ? 'Cacher' : 'Voir';
  });
  $('btn-logout').addEventListener('click', handleLogout);
  $('btn-sync').addEventListener('click', () => syncFromServer(false));

  [$('top-nav'), $('bottom-nav')].forEach((nav) => {
    if (!nav) return;
    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view]');
      if (btn) setView(btn.dataset.view);
    });
  });

  window.addEventListener('online', () => {
    updateNetworkUI();
    showToast('Connexion rétablie.');
    if (state.session) syncFromServer(true);
  });
  window.addEventListener('offline', () => {
    updateNetworkUI();
    showToast('Mode hors ligne activé.');
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    if (state.session && state.currentView === 'home') renderHome();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    showToast('ECODIM est maintenant installé !');
    if (state.session && state.currentView === 'home') renderHome();
  });

  updateNetworkUI();

  if (state.session) {
    enterApp();
    if (navigator.onLine) syncFromServer(true);
  } else if (state.lastAccount && state.lastAccount.moniteur) {
    $('login-moniteur').value = state.lastAccount.moniteur;
  }
}

init();
