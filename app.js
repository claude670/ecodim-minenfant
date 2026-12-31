/* ============================================================
 * ECODIM MINENFANT, Paroisse de Limete — ECC 3e CBCA
 * Socle PWA / Thème beige & chocolat (v2.2.0)
 * IndexedDB + Service Worker + Connexion Option B
 * Aucun code PIN n'est stocké en clair dans ce dépôt public.
 * ============================================================ */

const API_URL = 'https://script.google.com/macros/s/AKfycbw_KaAokN-XCRA8_Hdri_Wxh-WMgHo0ZHV1IDkOpFAmYUwnHTKB2z1KnedZLPjaM9szyQ/exec';
const DB_NAME = 'ecodim_minenfant_db';
const DB_VERSION = 1;
const PWA_VERSION = '2.2.0';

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
  const pendingText = state.outbox.length + ' en attente';
  const pendingEl = $('top-pending-pill');
  if (pendingEl) pendingEl.textContent = pendingText;
  const heroPendingEl = $('hero-pending-pill');
  if (heroPendingEl) heroPendingEl.textContent = pendingText;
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

  const moniteur = $('login-moniteur').value.trim();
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
          showToast('Serveur inaccessible : ouverture en mode hors ligne.');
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
  showToast('Déconnecté. Vos données locales restent sauvegardées.');
}

async function handlePingTest() {
  const box = $('ping-result');
  box.className = 'alert-box alert-info';
  box.textContent = 'Test en cours...';
  box.classList.remove('hidden');

  if (!navigator.onLine) {
    box.className = 'alert-box alert-error';
    box.textContent = 'Appareil hors ligne : impossible de contacter le serveur pour le moment.';
    return;
  }

  try {
    const data = await apiPing();
    if (data && data.ok) {
      state.serverVersion = data.version || null;
      await dbPut('meta', { key: 'serverVersion', value: state.serverVersion });
      box.className = 'alert-box alert-ok';
      box.textContent = 'Serveur OK — ' + data.app + ' v' + data.version +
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

/* ---------- Synchronisation lecture ---------- */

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
    apiPing().then((p) => {
      if (p && p.ok && p.version) {
        state.serverVersion = p.version;
        dbPut('meta', { key: 'serverVersion', value: p.version });
        if (state.currentView === 'home') renderHome();
      }
    }).catch(() => {});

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

    if (!silent) showToast('Synchronisé avec ECODIM_APP_V2 !');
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
    ? 'ECC 3ᵉ CBCA • Responsable (Toutes classes)'
    : 'ECC 3ᵉ CBCA • ' + classeLabel(state.session.classeScope);

  if ($('top-pwa-ver')) $('top-pwa-ver').textContent = 'v' + PWA_VERSION;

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
    case 'classes': renderClassesPreview(); break;
    case 'alerts': renderPreview('Alertes d’absence', 'Étape 5', 'Suivi automatique des absences (Orange = ' + state.config.seuilOrange + ' dimanches, Rouge = ' + state.config.seuilRouge + '+ dimanches), boutons Appeler / WhatsApp pré-rempli et journal des motifs.'); break;
    case 'duplicates': renderPreview('Fusion des doublons', 'Étape 5', 'Outil ouvert à TOUS les moniteurs pour détecter et fusionner deux fiches identiques sans perdre les présences. Chaque fusion reste traçable et annulable en 1 clic par le Responsable.'); break;
    case 'reports': renderPreview('Bilans & Graphiques', 'Étape 6', 'Comparatif 1er vs 2e culte (dimanche / mois / année), courbe d’évolution annuelle, répartition Filles / Garçons, quartiers, anniversaires et exports Excel / PDF imprimable.'); break;
    case 'admin': renderPreview('Administration & Paramètres', 'Étape 6', 'Réservé au Responsable : modification des 6 codes PIN (Option B), nom affiché de l’ECODIM, seuils d’alerte, passage de classe groupé de fin d’année, archivage/restauration et annulation des fusions.'); break;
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

function renderHome() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classesToShow = isAdmin ? ['1', '2', '3', '4', '5'] : [String(state.session.classeScope)];
  const enfantsCount = getScopedEnfants().length;
  const presencesCount = getScopedPresences().length;

  const installBlock = isStandalone()
    ? '<div class="install-box">Application déjà installée sur cet appareil (mode plein écran).</div>'
    : (state.deferredInstallPrompt
        ? '<div class="install-box">Installez <strong>ECODIM</strong> sur votre écran d’accueil pour l’ouvrir comme une vraie application, même sans internet.<br><button id="btn-install-pwa" type="button" class="btn btn-accent btn-sm" style="margin-top:8px;">Installer l’application</button></div>'
        : '<div class="install-box"><strong>Installer sur téléphone :</strong><br>• <strong>Android (Chrome) :</strong> menu <strong>⋮</strong> → <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.<br>• <strong>iPhone (Safari) :</strong> bouton <strong>Partager</strong> → <strong>Sur l’écran d’accueil</strong>.</div>');

  const classCards = classesToShow.map((c) => {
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
          <span class="chip chip-gen">Générale (noms inclus)</span>
        </div>
      </div>`;
  }).join('');

  $('view-container').innerHTML = `
    <div class="hero-card">
      <div class="hero-bg" aria-hidden="true"></div>
      <div class="hero-overlay" aria-hidden="true"></div>
      <div class="hero-content">
        <div>
          <h2>Bienvenue, ${esc(state.session.moniteur)}</h2>
          <p>${isAdmin
            ? 'Responsable • Toutes les classes (1re à 5e)'
            : esc(classeLabel(state.session.classeScope)) + ' • Dimanche en cours'}</p>
        </div>
        <span id="hero-pending-pill" class="pill pill-hero">${state.outbox.length} en attente</span>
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

    <div class="card">
      <h3>État de la connexion</h3>
      <div class="status-list">
        <div class="status-row">
          <span>Version interface PWA</span>
          <strong>v${esc(PWA_VERSION)}</strong>
        </div>
        <div class="status-row">
          <span>Version serveur</span>
          <strong>${state.serverVersion ? 'v' + esc(state.serverVersion) : 'Local'}</strong>
        </div>
        <div class="status-row">
          <span>Mode hors ligne (Service Worker)</span>
          <strong style="color:${state.swActive ? '#3D5A3E' : '#8A5A1E'};">${state.swActive ? 'Actif' : 'Initialisation...'}</strong>
        </div>
        <div class="status-row">
          <span>Base locale (IndexedDB)</span>
          <strong style="color:#3D5A3E;">Prête</strong>
        </div>
        <div class="status-row">
          <span>Dernière synchronisation</span>
          <strong>${esc(formatDateTime(state.lastSync))}</strong>
        </div>
      </div>
      ${installBlock}
    </div>

    <div class="card">
      <h3>${isAdmin ? 'Les 5 classes accessibles' : 'Votre classe déverrouillée (Option B)'}</h3>
      <div class="class-grid">${classCards}</div>
      ${isAdmin ? '' : '<p style="margin:12px 0 0;font-size:0.82rem;color:#6E5443;">Les autres classes sont protégées par leurs propres codes PIN. La fusion des doublons reste ouverte à tous les moniteurs (disponible à l’Étape 5).</p>'}
    </div>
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

function renderClassesPreview() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classesToShow = isAdmin ? ['1', '2', '3', '4', '5'] : [String(state.session.classeScope)];
  $('view-container').innerHTML = `
    <div class="card">
      <span class="sprint-badge">Prévu à l’Étape 3</span>
      <h3 style="margin-top:10px;">Inscription, Présences &amp; Classes générales</h3>
      <p style="font-size:0.9rem;color:#6E5443;line-height:1.55;margin:0 0 14px;">
        Chaque classe affichera les 3 onglets <strong>1er culte</strong> | <strong>2e culte</strong> | <strong>Générale</strong>
        avec les noms complets des enfants, les badges <strong>1er</strong>, <strong>2e</strong> ou <strong>1er &amp; 2e</strong>,
        ainsi que le bouton <strong>+ Enregistrer &amp; Marquer présent</strong> (avec date de naissance optionnelle).
      </p>
      <div class="class-grid">
        ${classesToShow.map((c) => `
          <div class="class-card">
            <div class="class-card-title">${esc(classeLabel(c))}</div>
            <div class="chip-row" style="margin-top:8px;">
              <span class="chip">1er culte</span>
              <span class="chip">2e culte</span>
              <span class="chip chip-gen">Générale</span>
            </div>
          </div>`).join('')}
      </div>
    </div>
  `;
}

function renderPreview(title, step, description) {
  $('view-container').innerHTML = `
    <div class="card">
      <span class="sprint-badge">Prévu à l’${esc(step)}</span>
      <h3 style="margin-top:10px;">${esc(title)}</h3>
      <p style="font-size:0.92rem;color:#6E5443;line-height:1.55;margin:0;">${esc(description)}</p>
    </div>
  `;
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
        if (state.session && state.currentView === 'home') renderHome();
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

  if ($('login-pwa-ver')) $('login-pwa-ver').textContent = 'v' + PWA_VERSION;

  $('login-form').addEventListener('submit', handleLoginSubmit);
  $('toggle-pin-btn').addEventListener('click', () => {
    const inp = $('login-pin');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    $('toggle-pin-btn').textContent = isPwd ? 'Cacher' : 'Voir';
  });
  $('ping-test-btn').addEventListener('click', handlePingTest);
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
    showToast('Mode hors ligne activé : l’application reste utilisable.');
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
