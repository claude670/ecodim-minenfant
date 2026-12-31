/* ============================================================
 * ECODIM, Paroisse de Limete — ECC 3e CBCA
 * Application PWA — Étape 6 (v2.7.2)
 * Inscription, Présences, Alertes, Doublons, Bilans & Admin
 * ============================================================ */

const API_URL = 'https://script.google.com/macros/s/AKfycbw_KaAokN-XCRA8_Hdri_Wxh-WMgHo0ZHV1IDkOpFAmYUwnHTKB2z1KnedZLPjaM9szyQ/exec';
const DB_NAME = 'ecodim_minenfant_db';
const DB_VERSION = 1;
const PWA_VERSION = '2.7.2';

const state = {
  db: null,
  session: null,
  lastAccount: null,
  config: { nomEcodim: 'ECODIM, Paroisse de Limete', seuilOrange: 2, seuilRouge: 3 },
  enfants: [],
  presences: [],
  suivis: [],
  outbox: [],
  lastSync: null,
  serverVersion: null,
  currentView: 'home',
  swActive: false,
  deferredInstallPrompt: null,
  syncing: false,
  syncTimer: null,
  // État de l'onglet Classes (Étape 3)
  selectedClass: '1',
  selectedDate: getMostRecentSunday(),
  selectedSubTab: '1er culte', // '1er culte' | '2e culte' | 'generale'
  searchQuery: '',
  culteFilter: 'habituels',    // 'habituels' | 'tous' | 'presents' | 'non_pointes'
  generaleFilter: 'presents',  // 'presents' | 'inscrits'
  modalDupConfirmed: false,
  // État de l'onglet Alertes (Étape 4)
  alertsSubTab: 'contacter',     // 'contacter' | 'historique'
  alertClassFilter: 'ALL',       // 'ALL' | '1' | '2' | '3' | '4' | '5'
  alertLevelFilter: 'alertes',   // 'alertes' | 'rouge' | 'orange' | 'un' | 'tous'
  alertOnlyUncontacted: false,
  alertCalcMode: 'pointes',      // 'pointes' | 'calendrier'
  alertSearchQuery: '',
  historySearchQuery: '',
  historyReasonFilter: 'ALL',
  // État de l'onglet Doublons (Étape 5)
  fusions: [],
  ignoredDupPairs: {},
  dupSubTab: 'auto',             // 'auto' | 'manual' | 'journal'
  dupSearchQuery: '',
  dupManualSearchA: '',
  dupManualSearchB: '',
  dupManualA: '',
  dupManualB: '',
  mergeDraft: null,
  // État des PINs & Administration (Étape 6)
  pins: null,
  adminSubTab: 'params',         // 'params' | 'promote' | 'archives' | 'system'
  adminShowPins: false,
  promoteSourceClass: '1',
  promoteTargetClass: '2',
  promoteSearchQuery: '',
  promoteSelectedIds: {},
  archiveStatusFilter: 'Archive',// 'Archive' | 'Supprime' | 'Actif' | 'ALL'
  archiveClassFilter: 'ALL',
  archiveSearchQuery: '',
  // État de l'onglet Bilans (Étape 6)
  reportPeriod: 'mois',          // 'dimanche' | 'mois' | 'annee'
  reportDate: getMostRecentSunday(),
  reportMonth: toLocalYMD(new Date()).slice(0, 7),
  reportYear: String(new Date().getFullYear()),
  reportClassFilter: 'ALL'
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

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeClasse(val) {
  const m = String(val || '').match(/[1-5]/);
  return m ? m[0] : '';
}

function normalizeSexe(val) {
  const s = normalizeText(val);
  if (s === 'm' || s === 'g' || s.startsWith('garc') || s.startsWith('masc')) return 'M';
  if (s === 'f' || s.startsWith('fill') || s.startsWith('fem')) return 'F';
  return '';
}

function normalizeCulte(val) {
  const s = normalizeText(val);
  if (!s) return '';
  if (s === '1' || s.startsWith('1')) return '1er culte';
  if (s === '2' || s.startsWith('2')) return '2e culte';
  return '';
}

function normalizeDateStr(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const fr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (fr) return fr[3] + '-' + fr[2] + '-' + fr[1];
  return s;
}

function toLocalYMD(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function parseLocalYMD(ymd) {
  const parts = String(ymd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return new Date();
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
}

function getMostRecentSunday(refDate) {
  const d = refDate ? new Date(refDate.getTime()) : new Date();
  d.setHours(12, 0, 0, 0);
  const day = d.getDay(); // 0 = Dimanche
  d.setDate(d.getDate() - day);
  return toLocalYMD(d);
}

function shiftDays(ymd, deltaDays) {
  const d = parseLocalYMD(ymd);
  d.setDate(d.getDate() + deltaDays);
  return toLocalYMD(d);
}

function formatDateFR(ymd) {
  if (!ymd) return '';
  const d = parseLocalYMD(ymd);
  const txt = d.toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function formatShortDateFR(ymd) {
  if (!ymd) return '';
  const d = parseLocalYMD(ymd);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function classeLabel(c) {
  const n = normalizeClasse(c) || String(c);
  return n === '1' ? '1re Classe' : n + 'e Classe';
}

function fullName(e) {
  return [e.Nom, e.Postnom, e.Prenom].map((x) => String(x || '').trim()).filter(Boolean).join(' ') || 'Sans nom';
}

function getInitials(e) {
  const parts = [e.Nom, e.Prenom || e.Postnom].map((x) => String(x || '').trim()).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function genId(prefix) {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return prefix + '-' + window.crypto.randomUUID().slice(0, 12).toUpperCase();
  }
  return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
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

function sanitizeEnfant(raw) {
  const e = Object.assign({}, raw);
  e.ID = String(e.ID || '').trim();
  e.Nom = String(e.Nom || '').trim();
  e.Postnom = String(e.Postnom || '').trim();
  e.Prenom = String(e.Prenom || '').trim();
  e.Sexe = normalizeSexe(e.Sexe) || String(e.Sexe || '').trim();
  e.Classe = normalizeClasse(e.Classe) || String(e.Classe || '').trim();
  e.Culte_Habituel = normalizeCulte(e.Culte_Habituel) || '1er culte';
  e.Statut = String(e.Statut || 'Actif').trim() || 'Actif';
  e.Date_Naissance = normalizeDateStr(e.Date_Naissance);
  return e;
}

function sanitizePresence(raw) {
  const p = Object.assign({}, raw);
  p.Presence_ID = String(p.Presence_ID || '').trim();
  p.Date_Dimanche = normalizeDateStr(p.Date_Dimanche);
  p.ID_Enfant = String(p.ID_Enfant || '').trim();
  p.Culte_Reel = normalizeCulte(p.Culte_Reel) || String(p.Culte_Reel || '').trim();
  p.Classe_Reelle = normalizeClasse(p.Classe_Reelle) || String(p.Classe_Reelle || '').trim();
  p.Annule = String(p.Annule || 'NON').toUpperCase() === 'OUI' ? 'OUI' : 'NON';
  return p;
}

function sanitizeSuivi(raw) {
  const s = Object.assign({}, raw);
  s.Suivi_ID = String(s.Suivi_ID || '').trim();
  s.ID_Enfant = String(s.ID_Enfant || '').trim();
  s.Date_Appel = normalizeDateStr(s.Date_Appel);
  s.Moniteur = String(s.Moniteur || '').trim();
  s.Raison = String(s.Raison || '').trim();
  s.Commentaire = String(s.Commentaire || '').trim();
  s.Prochaine_Action = String(s.Prochaine_Action || '').trim();
  s.Horodatage_Sync = String(s.Horodatage_Sync || '').trim();
  return s;
}

function getAlertThresholds() {
  const cfg = state.config || {};
  const rawO = cfg.seuilOrange !== undefined ? cfg.seuilOrange : cfg.SEUIL_ALERTE_ORANGE;
  const rawR = cfg.seuilRouge !== undefined ? cfg.seuilRouge : cfg.SEUIL_ALERTE_ROUGE;
  const orange = Math.max(1, parseInt(rawO, 10) || 2);
  const rouge = Math.max(orange, parseInt(rawR, 10) || 3);
  return { orange, rouge };
}

function normalizePhoneRDC(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  // Si plusieurs numéros séparés par / , ; on prend le premier exploitable
  const first = txt.split(/[\/,;]+/)[0] || '';
  const hasPlus = first.trim().startsWith('+');
  let digits = first.replace(/\D/g, '');
  if (digits.length < 8) return null;

  if (digits.startsWith('00243') && digits.length >= 13) {
    digits = digits.slice(2);
  } else if (digits.startsWith('243') && digits.length >= 12) {
    // déjà au format international RDC
  } else if (digits.startsWith('0') && digits.length === 10) {
    digits = '243' + digits.slice(1);
  } else if (!hasPlus && digits.length === 9) {
    digits = '243' + digits;
  }

  return {
    display: first.trim(),
    tel: '+' + digits,
    wa: digits
  };
}

function getBestChildPhone(enfant) {
  if (!enfant) return null;
  const pTuteur = normalizePhoneRDC(enfant.Tel_Tuteur);
  if (pTuteur) return Object.assign({}, pTuteur, { source: 'Parent / tuteur' });
  const pEnfant = normalizePhoneRDC(enfant.Tel_Enfant);
  if (pEnfant) return Object.assign({}, pEnfant, { source: 'Enfant' });
  return null;
}

function buildWhatsAppUrl(enfant, phoneInfo, absencesCount) {
  if (!phoneInfo) return '';
  const tuteur = String(enfant.Noms_Tuteur || '').trim();
  const salutation = tuteur ? 'Bonjour ' + tuteur + ',' : 'Bonjour cher parent,';
  const moniteur = formatName((state.session && state.session.moniteur) || 'l’équipe');
  const childLabel = String(enfant.Prenom || enfant.Nom || 'votre enfant').trim();
  const classe = classeLabel(enfant.Classe);
  let absenceText;
  if (absencesCount >= 2) {
    absenceText = 'Nous n’avons pas vu ' + childLabel + ' lors des ' + absencesCount + ' derniers dimanches à la ' + classe;
  } else if (absencesCount === 1) {
    absenceText = 'Nous n’avons pas vu ' + childLabel + ' dimanche dernier à la ' + classe;
  } else {
    absenceText = 'Nous prenons des nouvelles de ' + childLabel + ' (' + classe + ')';
  }
  const nomEcodim = state.config.nomEcodim || 'ECODIM, Paroisse de Limete';
  const msg = salutation + ' ici ' + moniteur + ' de l’' + nomEcodim + ' (ECC 3ᵉ CBCA). ' +
    absenceText + ' et nous voulions prendre de ses nouvelles. Que Dieu vous bénisse !';
  return 'https://wa.me/' + phoneInfo.wa + '?text=' + encodeURIComponent(msg);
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

/* ---------- État local, Outbox & Synchronisation ---------- */

function updateNetworkUI() {
  const online = navigator.onLine;
  const label = online ? 'En ligne' : 'Hors ligne';
  ['login-net-pill', 'top-net-pill'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.classList.remove('pill-online', 'pill-offline');
    el.classList.add(online ? 'pill-online' : 'pill-offline');
    el.title = label;
    el.setAttribute('aria-label', label);
    el.innerHTML = '<span class="pill-dot"></span><span class="pill-label">' + label + '</span>';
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
  updateAlertsNavBadge();
  updateDuplicatesNavBadge();
}

async function loadLocalState() {
  const [sessRec, lastRec, cfgRec, pinsRec, syncRec, verRec, ignRec, enfants, presences, suivis, fusions, outbox] = await Promise.all([
    dbGet('meta', 'session'),
    dbGet('meta', 'lastAccount'),
    dbGet('meta', 'config'),
    dbGet('meta', 'pins'),
    dbGet('meta', 'lastSync'),
    dbGet('meta', 'serverVersion'),
    dbGet('meta', 'ignoredDupPairs'),
    dbGetAll('enfants'),
    dbGetAll('presences'),
    dbGetAll('suivis'),
    dbGetAll('fusions'),
    dbGetAll('outbox')
  ]);
  state.session = sessRec ? sessRec.value : null;
  state.lastAccount = lastRec ? lastRec.value : null;
  if (cfgRec && cfgRec.value) {
    state.config = cfgRec.value;
    if (state.config.nomEcodim && /minenfant/i.test(state.config.nomEcodim)) {
      state.config.nomEcodim = state.config.nomEcodim.replace(/\s*minenfant/ig, '').replace(/\s+,/g, ',').trim();
    }
  }
  state.pins = (pinsRec && pinsRec.value && typeof pinsRec.value === 'object') ? pinsRec.value : null;
  state.lastSync = syncRec ? syncRec.value : null;
  state.serverVersion = verRec ? verRec.value : null;
  state.ignoredDupPairs = (ignRec && ignRec.value && typeof ignRec.value === 'object') ? ignRec.value : {};
  state.enfants = enfants.map(sanitizeEnfant);
  state.presences = presences.map(sanitizePresence);
  state.suivis = (suivis || []).map(sanitizeSuivi);
  state.fusions = (fusions || []).map(sanitizeFusion);
  state.outbox = outbox.sort((a, b) => (a.seq || 0) - (b.seq || 0));
}

async function queueOperation(type, payload) {
  const op = {
    opId: genId('OP'),
    seq: Date.now() * 100 + Math.floor(Math.random() * 100),
    createdAt: new Date().toISOString(),
    type,
    payload,
    lastError: ''
  };
  state.outbox.push(op);
  await dbPut('outbox', op);
  updateNetworkUI();
  scheduleBackgroundSync();
  return op;
}

function scheduleBackgroundSync() {
  clearTimeout(state.syncTimer);
  if (!navigator.onLine || !state.session) return;
  state.syncTimer = setTimeout(() => {
    syncAll(true);
  }, 1200);
}

async function applyIdMapLocally(idMap) {
  if (!idMap || Object.keys(idMap).length === 0) return;

  for (let i = 0; i < state.enfants.length; i++) {
    const e = state.enfants[i];
    if (idMap[e.ID]) {
      const oldId = e.ID;
      e.ID = idMap[oldId];
      await dbDelete('enfants', oldId);
      await dbPut('enfants', e);
    }
  }

  for (let i = 0; i < state.presences.length; i++) {
    const p = state.presences[i];
    if (idMap[p.ID_Enfant]) {
      p.ID_Enfant = idMap[p.ID_Enfant];
      await dbPut('presences', p);
    }
  }

  for (let i = 0; i < state.suivis.length; i++) {
    const s = state.suivis[i];
    if (idMap[s.ID_Enfant]) {
      s.ID_Enfant = idMap[s.ID_Enfant];
      await dbPut('suivis', s);
    }
  }

  for (let i = 0; i < state.outbox.length; i++) {
    const op = state.outbox[i];
    let changed = false;
    if (op.payload && op.payload.ID && idMap[op.payload.ID]) {
      op.payload.ID = idMap[op.payload.ID];
      changed = true;
    }
    if (op.payload && op.payload.ID_Enfant && idMap[op.payload.ID_Enfant]) {
      op.payload.ID_Enfant = idMap[op.payload.ID_Enfant];
      changed = true;
    }
    if (changed) await dbPut('outbox', op);
  }
}

async function syncAll(silent) {
  if (!state.session || state.syncing) return;
  if (!navigator.onLine) {
    if (!silent) showToast('Mode hors ligne : vos saisies sont enregistrées localement.');
    return;
  }

  state.syncing = true;
  const syncBtn = $('btn-sync');
  if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = '↻ ...'; }

  try {
    // 1. Envoyer d'abord les opérations en attente (outbox)
    let pushedCount = 0;
    if (state.outbox.length > 0) {
      const snapshot = state.outbox.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
      const batchRes = await apiPost({
        action: 'syncBatch',
        pin: state.session.pin,
        moniteur: state.session.moniteur,
        operations: snapshot.map((op) => ({
          opId: op.opId,
          type: op.type,
          payload: op.payload
        }))
      });

      if (!batchRes.ok) {
        if (batchRes.error === 'PIN_INVALIDE') {
          showToast('Votre code PIN a changé. Veuillez vous reconnecter.', 4500);
          return;
        }
        if (!silent) showToast(batchRes.message || 'Erreur lors de l’envoi.');
        return;
      }

      const okIds = new Set((batchRes.results || []).filter((r) => r.ok).map((r) => r.opId));
      const errMap = {};
      (batchRes.errors || []).forEach((er) => { errMap[er.opId] = er.message; });

      for (const opId of okIds) {
        await dbDelete('outbox', opId);
        pushedCount++;
      }
      state.outbox = state.outbox.filter((op) => !okIds.has(op.opId));

      for (const op of state.outbox) {
        if (errMap[op.opId]) {
          op.lastError = errMap[op.opId];
          await dbPut('outbox', op);
        }
      }

      if (batchRes.idMap) {
        await applyIdMapLocally(batchRes.idMap);
      }

      if (batchRes.errors && batchRes.errors.length > 0) {
        showToast('Attention : ' + batchRes.errors[0].message, 4500);
      }
      updateNetworkUI();
    }

    // 2. Récupérer les données fraîches si la file est vide (évite d'écraser des saisies non envoyées)
    if (state.outbox.length === 0) {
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

      // Vérifier qu'aucune nouvelle saisie locale n'a été ajoutée pendant l'appel réseau
      if (state.outbox.length === 0) {
        state.enfants = (res.enfants || []).map(sanitizeEnfant);
        state.presences = (res.presences || []).map(sanitizePresence);
        state.suivis = (res.suivis || []).map(sanitizeSuivi);
        if (res.config) { state.config = res.config; updateHeaderBranding(); }
        state.lastSync = new Date().toISOString();

        await Promise.all([
          dbReplaceAll('enfants', state.enfants),
          dbReplaceAll('presences', state.presences),
          dbReplaceAll('suivis', state.suivis),
          dbPut('meta', { key: 'config', value: state.config }),
          dbPut('meta', { key: 'lastSync', value: state.lastSync })
        ]);
        if (res.pins) { state.pins = res.pins; await dbPut('meta', { key: 'pins', value: res.pins }); }
        if (Array.isArray(res.journalFusions)) {
          state.fusions = res.journalFusions.map(sanitizeFusion);
          await dbReplaceAll('fusions', state.fusions);
        }
      }

      if (!silent) {
        showToast(pushedCount > 0 ? pushedCount + ' saisie(s) synchronisée(s).' : 'Données à jour.');
      }
      renderCurrentView();
    } else {
      renderCurrentView();
    }
  } catch (err) {
    if (!silent) showToast('Connexion lente ou coupée : données locales conservées.');
  } finally {
    state.syncing = false;
    if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = '↻ Sync'; }
    updateNetworkUI();
  }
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
        if (res.pins) { state.pins = res.pins; await dbPut('meta', { key: 'pins', value: res.pins }); }

        enterApp();
        showToast('Bienvenue, ' + moniteur + ' !');
        await syncAll(true);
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
  state.pins = null;
  await dbDelete('meta', 'session');
  await dbDelete('meta', 'pins');
  $('login-pin').value = '';
  if (state.lastAccount && state.lastAccount.moniteur) {
    $('login-moniteur').value = state.lastAccount.moniteur;
  }
  clearLoginError();
  ['nav-alerts-badge-top', 'nav-alerts-badge-bot', 'nav-dups-badge-top', 'nav-dups-badge-bot'].forEach((id) => {
    const el = $(id);
    if (el) el.classList.add('hidden');
  });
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

/* ---------- Données métier (Classes & Présences) ---------- */

function getActiveEnfants(classeOpt) {
  return state.enfants
    .filter((e) => e.Statut !== 'FUSIONNE' && e.Statut !== 'Archive' && e.Statut !== 'Supprime')
    .filter((e) => {
      if (classeOpt) return String(e.Classe) === String(classeOpt);
      if (state.session.role === 'RESPONSABLE') return true;
      return String(e.Classe) === String(state.session.classeScope);
    })
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'fr', { sensitivity: 'base' }));
}

function getPresenceMapForDate(dateYmd, classeOpt) {
  // Retourne { byChild: { [childId]: { c1: presenceObj|null, c2: presenceObj|null } }, count1, count2, uniqueIds }
  const activeEnfantMap = {};
  getActiveEnfants(classeOpt).forEach((e) => { activeEnfantMap[e.ID] = e; });

  const byChild = {};
  const set1 = new Set();
  const set2 = new Set();
  const setUnique = new Set();

  state.presences.forEach((p) => {
    if (p.Date_Dimanche !== dateYmd) return;
    if (p.Annule === 'OUI') return;
    if (classeOpt && String(p.Classe_Reelle) !== String(classeOpt) && !activeEnfantMap[p.ID_Enfant]) return;
    if (!classeOpt && state.session.role !== 'RESPONSABLE' && String(p.Classe_Reelle) !== String(state.session.classeScope)) return;

    const cid = p.ID_Enfant;
    if (!byChild[cid]) byChild[cid] = { c1: null, c2: null };
    if (p.Culte_Reel === '1er culte') {
      byChild[cid].c1 = p;
      set1.add(cid);
      setUnique.add(cid);
    } else if (p.Culte_Reel === '2e culte') {
      byChild[cid].c2 = p;
      set2.add(cid);
      setUnique.add(cid);
    }
  });

  return {
    byChild,
    set1,
    set2,
    setUnique,
    count1: set1.size,
    count2: set2.size,
    countUnique: setUnique.size
  };
}

async function togglePresence(childId, culte) {
  const child = state.enfants.find((e) => e.ID === childId);
  if (!child) return;

  const dateDim = state.selectedDate;
  const classeReelle = state.session.role === 'RESPONSABLE'
    ? (normalizeClasse(child.Classe) || state.selectedClass)
    : String(state.session.classeScope);

  // Chercher une présence existante (même annulée) pour éviter tout doublon de ligne
  let existing = state.presences.find((p) =>
    p.ID_Enfant === childId &&
    p.Date_Dimanche === dateDim &&
    p.Culte_Reel === culte
  );

  const nowIso = new Date().toISOString();
  let newAnnule = 'NON';

  if (existing) {
    newAnnule = existing.Annule === 'OUI' ? 'NON' : 'OUI';
    existing.Annule = newAnnule;
    existing.Classe_Reelle = classeReelle;
    existing.Moniteur = state.session.moniteur;
    existing.Horodatage_Saisie = nowIso;
    await dbPut('presences', existing);
  } else {
    existing = sanitizePresence({
      Presence_ID: genId('PRS'),
      Date_Dimanche: dateDim,
      ID_Enfant: childId,
      Culte_Reel: culte,
      Classe_Reelle: classeReelle,
      Sexe: child.Sexe,
      Moniteur: state.session.moniteur,
      Horodatage_Saisie: nowIso,
      Horodatage_Sync: '',
      Source_Temp_ID: childId.startsWith('TEMP-') ? childId : '',
      Annule: 'NON'
    });
    state.presences.push(existing);
    await dbPut('presences', existing);
  }

  await queueOperation('MARK_PRESENCE', {
    Presence_ID: existing.Presence_ID,
    Date_Dimanche: existing.Date_Dimanche,
    ID_Enfant: existing.ID_Enfant,
    Culte_Reel: existing.Culte_Reel,
    Classe_Reelle: existing.Classe_Reelle,
    Moniteur: state.session.moniteur,
    Horodatage_Saisie: existing.Horodatage_Saisie,
    Annule: existing.Annule
  });

  showToast(newAnnule === 'NON'
    ? fullName(child) + ' pointé(e) (' + culte + ')'
    : 'Présence annulée pour ' + fullName(child));

  renderCurrentView();
}

/* ---------- Modale Enfant (Création & Édition) ---------- */

function openChildModal(options) {
  const opts = options || {};
  const editChild = opts.child || null;
  const isAdmin = state.session.role === 'RESPONSABLE';
  const defaultClass = isAdmin
    ? (editChild ? normalizeClasse(editChild.Classe) : state.selectedClass)
    : String(state.session.classeScope);
  const activeCulte = opts.culte || (state.selectedSubTab === '2e culte' ? '2e culte' : '1er culte');

  state.modalDupConfirmed = false;
  $('cf-dup-warning').classList.add('hidden');
  $('cf-error').classList.add('hidden');

  if (editChild) {
    $('child-modal-title').textContent = 'Modifier la fiche';
    $('child-modal-sub').textContent = (editChild.ID.startsWith('TEMP-') ? 'En attente de synchronisation' : 'Fiche ' + editChild.ID) +
      (editChild.Date_Inscription ? ' • Inscrit(e) le ' + formatShortDateFR(editChild.Date_Inscription) : '');
    $('cf-id').value = editChild.ID;
    $('cf-nom').value = editChild.Nom || '';
    $('cf-postnom').value = editChild.Postnom || '';
    $('cf-prenom').value = editChild.Prenom || '';
    $('cf-sexe').value = normalizeSexe(editChild.Sexe) || '';
    $('cf-classe').value = defaultClass || '1';
    $('cf-classe').disabled = !isAdmin;
    $('cf-culte').value = normalizeCulte(editChild.Culte_Habituel) || '1er culte';
    $('cf-date-naiss').value = normalizeDateStr(editChild.Date_Naissance) || '';
    $('cf-annee-naiss').value = editChild.Annee_Naissance || '';
    $('cf-tuteur').value = editChild.Noms_Tuteur || '';
    $('cf-tel-tuteur').value = editChild.Tel_Tuteur || '';
    $('cf-quartier').value = editChild.Quartier || '';
    $('cf-tel-enfant').value = editChild.Tel_Enfant || '';
    $('cf-adresse').value = editChild.Adresse || '';
    $('cf-famille').value = editChild.Famille || '';
    $('cf-mark-present-wrap').classList.add('hidden');
    $('cf-suivi-btn').classList.remove('hidden');
    $('cf-submit-btn').textContent = 'Enregistrer les modifications';
  } else {
    $('child-modal-title').textContent = 'Enregistrer un enfant';
    $('child-modal-sub').textContent = classeLabel(defaultClass) + ' • ' + formatDateFR(state.selectedDate);
    $('child-form').reset();
    $('cf-id').value = '';
    $('cf-classe').value = defaultClass || '1';
    $('cf-classe').disabled = !isAdmin;
    $('cf-culte').value = activeCulte;
    $('cf-mark-present').checked = true;
    $('cf-mark-culte').value = activeCulte;
    $('cf-mark-present-text').textContent = 'Marquer présent(e) le ' + formatShortDateFR(state.selectedDate);
    $('cf-mark-present-wrap').classList.remove('hidden');
    $('cf-suivi-btn').classList.add('hidden');
    $('cf-submit-btn').textContent = 'Enregistrer & Marquer présent';
  }

  $('child-modal').classList.remove('hidden');
  setTimeout(() => $('cf-nom').focus(), 40);
}

function closeChildModal() {
  $('child-modal').classList.add('hidden');
  state.modalDupConfirmed = false;
}

function findPotentialDuplicates(nom, prenom, classe, excludeId) {
  const nNom = normalizeText(nom);
  const nPre = normalizeText(prenom);
  if (!nNom) return [];
  return getActiveEnfants(classe).filter((e) => {
    if (excludeId && e.ID === excludeId) return false;
    const eNom = normalizeText(e.Nom);
    const ePre = normalizeText(e.Prenom);
    if (eNom === nNom && (!nPre || !ePre || ePre === nPre)) return true;
    if (nNom && nPre && normalizeText(e.Nom + ' ' + e.Prenom) === (nNom + ' ' + nPre)) return true;
    return false;
  });
}

async function handleChildFormSubmit(e) {
  e.preventDefault();
  const errBox = $('cf-error');
  const dupBox = $('cf-dup-warning');
  errBox.classList.add('hidden');

  const editId = $('cf-id').value.trim();
  const nom = $('cf-nom').value.trim().toUpperCase();
  const postnom = $('cf-postnom').value.trim().toUpperCase();
  const prenom = formatName($('cf-prenom').value);
  const sexe = normalizeSexe($('cf-sexe').value);
  const classe = state.session.role === 'RESPONSABLE'
    ? normalizeClasse($('cf-classe').value)
    : String(state.session.classeScope);
  const culteHabituel = normalizeCulte($('cf-culte').value);
  const dateNaiss = normalizeDateStr($('cf-date-naiss').value);
  let anneeNaiss = $('cf-annee-naiss').value.trim();
  if (!anneeNaiss && dateNaiss && /^\d{4}-/.test(dateNaiss)) {
    anneeNaiss = dateNaiss.slice(0, 4);
  }
  const tuteur = $('cf-tuteur').value.trim();
  const telTuteur = $('cf-tel-tuteur').value.trim();
  const quartier = $('cf-quartier').value.trim();
  const telEnfant = $('cf-tel-enfant').value.trim();
  const adresse = $('cf-adresse').value.trim();
  const famille = $('cf-famille').value.trim();

  if (!nom && !prenom) {
    errBox.textContent = 'Veuillez saisir au moins le nom ou le prénom de l’enfant.';
    errBox.classList.remove('hidden');
    return;
  }
  if (!sexe) {
    errBox.textContent = 'Veuillez sélectionner le sexe (Fille ou Garçon).';
    errBox.classList.remove('hidden');
    return;
  }
  if (!culteHabituel) {
    errBox.textContent = 'Veuillez sélectionner le culte habituel.';
    errBox.classList.remove('hidden');
    return;
  }

  // Vérification douce d'un éventuel doublon lors d'une nouvelle inscription
  if (!editId && !state.modalDupConfirmed) {
    const dups = findPotentialDuplicates(nom, prenom, classe, null);
    if (dups.length > 0) {
      const names = dups.slice(0, 3).map((d) => fullName(d)).join(', ');
      dupBox.innerHTML = '<strong>Vérification :</strong> un enfant portant un nom proche existe déjà dans cette classe (' + esc(names) + '). Clique à nouveau sur le bouton ci-dessous pour confirmer quand même cette inscription.';
      dupBox.classList.remove('hidden');
      state.modalDupConfirmed = true;
      return;
    }
  }

  const nowIso = new Date().toISOString();
  const todayYmd = toLocalYMD(new Date());

  if (editId) {
    const rec = state.enfants.find((x) => x.ID === editId);
    if (!rec) {
      closeChildModal();
      return;
    }
    const updatedFields = {
      Nom: nom,
      Postnom: postnom,
      Prenom: prenom,
      Tel_Enfant: telEnfant,
      Noms_Tuteur: tuteur,
      Tel_Tuteur: telTuteur,
      Adresse: adresse,
      Famille: famille,
      Sexe: sexe,
      Culte_Habituel: culteHabituel,
      Quartier: quartier,
      Date_Naissance: dateNaiss,
      Annee_Naissance: anneeNaiss
    };
    if (state.session.role === 'RESPONSABLE') {
      updatedFields.Classe = classe;
    }

    Object.assign(rec, updatedFields, { Maj_Le: nowIso });
    await dbPut('enfants', rec);

    await queueOperation('UPDATE_ENFANT', Object.assign({ ID: editId }, updatedFields));
    closeChildModal();
    showToast('Fiche mise à jour : ' + fullName(rec));
    renderCurrentView();
  } else {
    const tempId = genId('TEMP');
    const newChild = sanitizeEnfant({
      ID: tempId,
      Nom: nom,
      Postnom: postnom,
      Prenom: prenom,
      Tel_Enfant: telEnfant,
      Noms_Tuteur: tuteur,
      Tel_Tuteur: telTuteur,
      Adresse: adresse,
      Famille: famille,
      Sexe: sexe,
      Culte_Habituel: culteHabituel,
      Classe: classe,
      Quartier: quartier,
      Date_Naissance: dateNaiss,
      Annee_Naissance: anneeNaiss,
      Date_Inscription: todayYmd,
      Statut: 'Actif',
      Fusionne_Vers: '',
      Cree_Par: state.session.moniteur,
      Maj_Le: nowIso,
      Temp_ID: tempId
    });

    state.enfants.push(newChild);
    await dbPut('enfants', newChild);

    await queueOperation('CREATE_ENFANT', {
      Temp_ID: tempId,
      Nom: newChild.Nom,
      Postnom: newChild.Postnom,
      Prenom: newChild.Prenom,
      Tel_Enfant: newChild.Tel_Enfant,
      Noms_Tuteur: newChild.Noms_Tuteur,
      Tel_Tuteur: newChild.Tel_Tuteur,
      Adresse: newChild.Adresse,
      Famille: newChild.Famille,
      Sexe: newChild.Sexe,
      Culte_Habituel: newChild.Culte_Habituel,
      Classe: newChild.Classe,
      Quartier: newChild.Quartier,
      Date_Naissance: newChild.Date_Naissance,
      Annee_Naissance: newChild.Annee_Naissance,
      Date_Inscription: newChild.Date_Inscription,
      Cree_Par: state.session.moniteur
    });

    const markPresent = $('cf-mark-present').checked;
    if (markPresent) {
      const markCulte = normalizeCulte($('cf-mark-culte').value) || culteHabituel;
      const pres = sanitizePresence({
        Presence_ID: genId('PRS'),
        Date_Dimanche: state.selectedDate,
        ID_Enfant: tempId,
        Culte_Reel: markCulte,
        Classe_Reelle: classe,
        Sexe: newChild.Sexe,
        Moniteur: state.session.moniteur,
        Horodatage_Saisie: nowIso,
        Horodatage_Sync: '',
        Source_Temp_ID: tempId,
        Annule: 'NON'
      });
      state.presences.push(pres);
      await dbPut('presences', pres);

      await queueOperation('MARK_PRESENCE', {
        Presence_ID: pres.Presence_ID,
        Date_Dimanche: pres.Date_Dimanche,
        ID_Enfant: tempId,
        Culte_Reel: pres.Culte_Reel,
        Classe_Reelle: pres.Classe_Reelle,
        Moniteur: state.session.moniteur,
        Horodatage_Saisie: pres.Horodatage_Saisie,
        Annule: 'NON'
      });
    }

    state.selectedClass = classe;
    closeChildModal();
    showToast(markPresent
      ? fullName(newChild) + ' inscrit(e) et marqué(e) présent(e) !'
      : fullName(newChild) + ' inscrit(e) !');
    renderCurrentView();
  }
}

/* ---------- Données métier : Alertes d'absences & Suivis (Étape 4) ---------- */

function getScopedSuivis(classeOpt) {
  const activeIds = new Set(getActiveEnfants(classeOpt).map((e) => e.ID));
  return state.suivis
    .filter((s) => activeIds.has(s.ID_Enfant))
    .sort((a, b) => {
      const dc = String(b.Date_Appel || '').localeCompare(String(a.Date_Appel || ''));
      if (dc !== 0) return dc;
      return String(b.Suivi_ID || '').localeCompare(String(a.Suivi_ID || ''));
    });
}

function getPendingSuiviIds() {
  const set = new Set();
  state.outbox.forEach((op) => {
    if (op.type === 'ADD_SUIVI' && op.payload && op.payload.Suivi_ID) {
      set.add(String(op.payload.Suivi_ID));
    }
  });
  return set;
}

function computeCalendarSundaysDesc(startYmd, endYmd) {
  const dates = [];
  if (!startYmd || !endYmd || startYmd > endYmd) return dates;
  let cursor = endYmd;
  let guard = 0;
  while (cursor >= startYmd && guard < 120) {
    dates.push(cursor);
    cursor = shiftDays(cursor, -7);
    guard++;
  }
  return dates;
}

function computeAbsenceRecords(classeOpt) {
  const thresholds = getAlertThresholds();
  const refSunday = getMostRecentSunday();
  const mode = state.alertCalcMode === 'calendrier' ? 'calendrier' : 'pointes';
  const activeEnfants = getActiveEnfants(classeOpt);

  // Présences actives par enfant (toutes classes confondues pour éviter une fausse absence)
  // et dimanches pointés par classe
  const presentDatesByChild = {};
  const pointedByClass = { '1': new Set(), '2': new Set(), '3': new Set(), '4': new Set(), '5': new Set() };
  let earliestGlobalDate = '';

  state.presences.forEach((p) => {
    if (p.Annule === 'OUI') return;
    const d = normalizeDateStr(p.Date_Dimanche);
    if (!d) return;
    if (!earliestGlobalDate || d < earliestGlobalDate) earliestGlobalDate = d;
    if (!presentDatesByChild[p.ID_Enfant]) presentDatesByChild[p.ID_Enfant] = new Set();
    presentDatesByChild[p.ID_Enfant].add(d);
    if (d <= refSunday && pointedByClass[p.Classe_Reelle]) {
      pointedByClass[p.Classe_Reelle].add(d);
    }
  });

  // Suivis groupés par enfant, triés du plus récent au plus ancien
  const suivisByChild = {};
  state.suivis.forEach((s) => {
    if (!suivisByChild[s.ID_Enfant]) suivisByChild[s.ID_Enfant] = [];
    suivisByChild[s.ID_Enfant].push(s);
  });
  Object.keys(suivisByChild).forEach((cid) => {
    suivisByChild[cid].sort((a, b) => {
      const dc = String(b.Date_Appel || '').localeCompare(String(a.Date_Appel || ''));
      if (dc !== 0) return dc;
      return String(b.Suivi_ID || '').localeCompare(String(a.Suivi_ID || ''));
    });
  });

  const sortedPointed = {};
  ['1', '2', '3', '4', '5'].forEach((c) => {
    sortedPointed[c] = Array.from(pointedByClass[c]).sort((a, b) => b.localeCompare(a));
  });

  const defaultCalStart = earliestGlobalDate
    ? getMostRecentSunday(parseLocalYMD(earliestGlobalDate))
    : shiftDays(refSunday, -84);
  const hardCalFloor = shiftDays(refSunday, -364);

  const records = activeEnfants.map((enfant) => {
    const pSet = presentDatesByChild[enfant.ID] || new Set();
    const sortedPresent = Array.from(pSet).sort((a, b) => b.localeCompare(a));
    const lastPresentDate = sortedPresent[0] || '';
    const inscritDate = normalizeDateStr(enfant.Date_Inscription);

    let candidateSundays = [];
    if (mode === 'pointes') {
      const classDates = sortedPointed[enfant.Classe] || [];
      candidateSundays = inscritDate
        ? classDates.filter((d) => d >= inscritDate)
        : classDates;
    } else {
      let startBound = inscritDate || defaultCalStart;
      if (startBound < hardCalFloor) startBound = hardCalFloor;
      // Aligner sur le dimanche >= startBound si inscrit en semaine
      const sd = parseLocalYMD(startBound);
      if (sd.getDay() !== 0) {
        startBound = shiftDays(getMostRecentSunday(sd), 7);
      }
      candidateSundays = computeCalendarSundaysDesc(startBound, refSunday);
    }

    const missedDates = [];
    for (let i = 0; i < candidateSundays.length; i++) {
      const d = candidateSundays[i];
      if (pSet.has(d)) break;
      missedDates.push(d);
    }

    const absences = missedDates.length;
    let level = 'ok';
    if (absences >= thresholds.rouge) level = 'rouge';
    else if (absences >= thresholds.orange) level = 'orange';
    else if (absences === 1) level = 'un';

    const childSuivis = suivisByChild[enfant.ID] || [];
    const lastSuivi = childSuivis[0] || null;
    const latestMissed = missedDates[0] || '';
    const oldestMissed = missedDates[missedDates.length - 1] || '';

    let contactState = 'none'; // 'none' | 'contacted' | 'recontact'
    if (absences > 0 && lastSuivi && lastSuivi.Date_Appel) {
      if (latestMissed && lastSuivi.Date_Appel >= latestMissed) {
        contactState = 'contacted';
      } else if (oldestMissed && lastSuivi.Date_Appel >= oldestMissed) {
        contactState = 'recontact';
      }
    }

    return {
      enfant,
      absences,
      level,
      missedDates,
      lastPresentDate,
      suivis: childSuivis,
      lastSuivi,
      contactState,
      isPendingCall: (level === 'rouge' || level === 'orange') && contactState !== 'contacted',
      totalSundaysEvaluated: candidateSundays.length
    };
  });

  const levelRank = { rouge: 3, orange: 2, un: 1, ok: 0 };
  records.sort((a, b) => {
    const ap = a.isPendingCall ? 1 : 0;
    const bp = b.isPendingCall ? 1 : 0;
    if (ap !== bp) return bp - ap;
    if (levelRank[a.level] !== levelRank[b.level]) return levelRank[b.level] - levelRank[a.level];
    if (a.absences !== b.absences) return b.absences - a.absences;
    return fullName(a.enfant).localeCompare(fullName(b.enfant), 'fr', { sensitivity: 'base' });
  });

  const stats = {
    rouge: 0,
    orange: 0,
    un: 0,
    pendingAlerts: 0,
    totalAlerts: 0
  };
  records.forEach((r) => {
    if (r.level === 'rouge') { stats.rouge++; stats.totalAlerts++; }
    else if (r.level === 'orange') { stats.orange++; stats.totalAlerts++; }
    else if (r.level === 'un') { stats.un++; }
    if (r.isPendingCall) stats.pendingAlerts++;
  });

  return { records, stats, thresholds, refSunday, mode };
}

function updateAlertsNavBadge() {
  if (!state.session) return;
  const { stats } = computeAbsenceRecords(null);
  const n = stats.pendingAlerts;
  const topEl = $('nav-alerts-badge-top');
  const botEl = $('nav-alerts-badge-bot');
  if (topEl) {
    topEl.textContent = n > 99 ? '99+' : String(n);
    topEl.classList.toggle('hidden', n === 0);
  }
  if (botEl) {
    botEl.textContent = n > 99 ? '99+' : String(n);
    botEl.classList.toggle('hidden', n === 0);
  }
}

/* ---------- Modale Suivi des appels ---------- */

function openSuiviModal(childId) {
  const child = state.enfants.find((e) => e.ID === childId);
  if (!child) return;

  const { records } = computeAbsenceRecords(null);
  const rec = records.find((r) => r.enfant.ID === childId) || {
    enfant: child,
    absences: 0,
    missedDates: [],
    lastPresentDate: '',
    suivis: state.suivis.filter((s) => s.ID_Enfant === childId)
  };

  $('suivi-modal-title').textContent = fullName(child);
  const subParts = [classeLabel(child.Classe)];
  if (rec.absences > 0) subParts.push(rec.absences + ' dim. absent');
  else subParts.push('Régulier');
  if (rec.lastPresentDate) subParts.push('Dernière présence : ' + formatShortDateFR(rec.lastPresentDate));
  $('suivi-modal-sub').textContent = subParts.join(' • ');

  $('sf-child-id').value = child.ID;
  $('sf-date').value = toLocalYMD(new Date());
  $('sf-date').max = toLocalYMD(new Date());
  $('sf-raison').value = '';
  $('sf-action').value = 'Attendu dimanche prochain';
  $('sf-commentaire').value = '';
  $('sf-error').classList.add('hidden');

  // Carte de contact rapide
  const phoneInfo = getBestChildPhone(child);
  const tuteurLabel = String(child.Noms_Tuteur || '').trim() || 'Parent / tuteur non renseigné';
  const contactCard = $('suivi-contact-card');

  if (phoneInfo) {
    const waUrl = buildWhatsAppUrl(child, phoneInfo, rec.absences);
    contactCard.innerHTML = `
      <div class="contact-card-info">
        <strong>${esc(tuteurLabel)}</strong>
        <span>${esc(phoneInfo.source)} : ${esc(phoneInfo.tel)}${child.Quartier ? ' • ' + esc(child.Quartier) : ''}</span>
      </div>
      <div class="contact-card-actions">
        <a href="tel:${esc(phoneInfo.tel)}" class="btn btn-tel btn-sm">Appeler</a>
        <a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-wa btn-sm">WhatsApp</a>
        <button id="suivi-copy-phone-btn" type="button" class="btn btn-outline btn-sm" data-copy-phone="${esc(phoneInfo.tel)}">Copier n°</button>
      </div>`;
    const copyBtn = $('suivi-copy-phone-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => copyPhoneToClipboard(phoneInfo.tel));
    }
  } else {
    contactCard.innerHTML = `
      <div class="contact-card-info">
        <strong>${esc(tuteurLabel)}</strong>
        <span>Aucun numéro de téléphone enregistré pour cet enfant.</span>
      </div>
      <div class="contact-card-actions">
        <button id="suivi-edit-child-btn" type="button" class="btn btn-outline btn-sm">Ajouter un numéro</button>
      </div>`;
    const editBtn = $('suivi-edit-child-btn');
    if (editBtn) {
      editBtn.addEventListener('click', () => {
        closeSuiviModal();
        openChildModal({ child });
      });
    }
  }

  renderSuiviChildHistory(child.ID);
  $('suivi-modal').classList.remove('hidden');
}

function closeSuiviModal() {
  $('suivi-modal').classList.add('hidden');
}

function renderSuiviChildHistory(childId) {
  const pendingIds = getPendingSuiviIds();
  const list = state.suivis
    .filter((s) => s.ID_Enfant === childId)
    .sort((a, b) => {
      const dc = String(b.Date_Appel || '').localeCompare(String(a.Date_Appel || ''));
      if (dc !== 0) return dc;
      return String(b.Suivi_ID || '').localeCompare(String(a.Suivi_ID || ''));
    });

  const container = $('suivi-child-history');
  if (list.length === 0) {
    container.innerHTML = '<p class="thresholds-hint" style="margin:0;">Aucun appel enregistré pour cet enfant pour le moment.</p>';
    return;
  }

  container.innerHTML = '<div class="suivi-mini-list">' + list.map((s) => {
    const isPending = pendingIds.has(s.Suivi_ID);
    return `
      <div class="suivi-mini-item">
        <div class="suivi-mini-head">
          <span>${esc(formatShortDateFR(s.Date_Appel))} • ${esc(s.Raison || 'Suivi')}</span>
          <span class="suivi-mini-sub">${esc(s.Moniteur || 'Moniteur')}${isPending ? ' • En attente' : ''}</span>
        </div>
        ${s.Prochaine_Action ? '<div class="suivi-mini-sub">Prochaine action : ' + esc(s.Prochaine_Action) + '</div>' : ''}
        ${s.Commentaire ? '<div class="suivi-comment">' + esc(s.Commentaire) + '</div>' : ''}
      </div>`;
  }).join('') + '</div>';
}

async function copyPhoneToClipboard(phone) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(phone);
      showToast('Numéro copié : ' + phone);
      return;
    }
  } catch (err) {}
  showToast('Numéro : ' + phone, 4000);
}

async function handleSuiviFormSubmit(e) {
  e.preventDefault();
  const errBox = $('sf-error');
  errBox.classList.add('hidden');

  const childId = $('sf-child-id').value.trim();
  const dateAppel = normalizeDateStr($('sf-date').value) || toLocalYMD(new Date());
  const raison = $('sf-raison').value.trim();
  const prochaineAction = $('sf-action').value.trim();
  const commentaire = $('sf-commentaire').value.trim();

  if (!childId) return;
  if (!raison) {
    errBox.textContent = 'Veuillez sélectionner une raison d’absence.';
    errBox.classList.remove('hidden');
    return;
  }

  const child = state.enfants.find((x) => x.ID === childId);
  const suiviObj = sanitizeSuivi({
    Suivi_ID: genId('SUV'),
    ID_Enfant: childId,
    Date_Appel: dateAppel,
    Moniteur: state.session.moniteur,
    Raison: raison,
    Commentaire: commentaire,
    Prochaine_Action: prochaineAction,
    Horodatage_Sync: ''
  });

  state.suivis.push(suiviObj);
  await dbPut('suivis', suiviObj);

  await queueOperation('ADD_SUIVI', {
    Suivi_ID: suiviObj.Suivi_ID,
    ID_Enfant: suiviObj.ID_Enfant,
    Date_Appel: suiviObj.Date_Appel,
    Moniteur: suiviObj.Moniteur,
    Raison: suiviObj.Raison,
    Commentaire: suiviObj.Commentaire,
    Prochaine_Action: suiviObj.Prochaine_Action
  });

  closeSuiviModal();
  updateAlertsNavBadge();
  showToast('Suivi enregistré' + (child ? ' pour ' + fullName(child) : '') + ' !');
  renderCurrentView();
}

/* ---------- Vue Alertes & Suivi des appels ---------- */

function renderAlertsView() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classFilter = isAdmin ? (state.alertClassFilter || 'ALL') : String(state.session.classeScope);
  const scopedClass = classFilter === 'ALL' ? null : classFilter;

  const { records, stats, thresholds, mode } = computeAbsenceRecords(scopedClass);
  const scopedSuivis = getScopedSuivis(scopedClass);

  // Sélecteur de classe
  const classSelectorHtml = isAdmin
    ? `<div class="class-selector">
         <button type="button" class="class-pill-btn ${classFilter === 'ALL' ? 'active' : ''}" data-alert-class="ALL">Toutes</button>
         ${['1', '2', '3', '4', '5'].map((c) => `
           <button type="button" class="class-pill-btn ${classFilter === c ? 'active' : ''}" data-alert-class="${c}">
             ${esc(classeLabel(c))}
           </button>`).join('')}
       </div>`
    : `<div class="class-selector">
         <span class="class-pill-btn active" style="cursor:default;">${esc(classeLabel(classFilter))}</span>
       </div>`;

  // Barre de mode de calcul & seuils
  const metaBarHtml = `
    <div class="alerts-meta-bar">
      <div class="summary-stats">
        <span class="stat-chip stat-chip-danger">Rouge (${thresholds.rouge}+) : ${stats.rouge}</span>
        <span class="stat-chip stat-chip-warn">Orange (${thresholds.orange}) : ${stats.orange}</span>
        <span class="stat-chip">1 absence : ${stats.un}</span>
        <span class="stat-chip">Appels : ${scopedSuivis.length}</span>
      </div>
      <div class="mode-switch" role="group" aria-label="Mode de calcul des absences">
        <button type="button" class="mode-btn ${mode === 'pointes' ? 'active' : ''}" data-alert-mode="pointes" title="Ne compte que les dimanches où la classe a été pointée">Dimanches pointés</button>
        <button type="button" class="mode-btn ${mode === 'calendrier' ? 'active' : ''}" data-alert-mode="calendrier" title="Compte tous les dimanches depuis l’inscription">Tous les dimanches</button>
      </div>
    </div>`;

  // 2 sous-onglets
  const subtabsHtml = `
    <div class="subtabs-bar alerts-subtabs" role="tablist">
      <button type="button" class="subtab-btn ${state.alertsSubTab === 'contacter' ? 'active' : ''}" data-alert-subtab="contacter">
        <span>À contacter</span><span class="subtab-count">${stats.pendingAlerts}</span>
      </button>
      <button type="button" class="subtab-btn ${state.alertsSubTab === 'historique' ? 'active' : ''}" data-alert-subtab="historique">
        <span>Historique des appels</span><span class="subtab-count">${scopedSuivis.length}</span>
      </button>
    </div>`;

  const bodyHtml = state.alertsSubTab === 'historique'
    ? buildAlertsHistoryHtml(scopedSuivis, isAdmin && classFilter === 'ALL')
    : buildAlertsListHtml(records, thresholds, isAdmin && classFilter === 'ALL', mode);

  $('view-container').innerHTML = `
    ${classSelectorHtml}
    ${metaBarHtml}
    ${subtabsHtml}
    <div class="card">
      ${bodyHtml}
    </div>`;

  bindAlertsEvents();
}

function buildAlertsListHtml(records, thresholds, showClassTag, mode) {
  const normQ = normalizeText(state.alertSearchQuery);
  const filtered = records.filter((r) => {
    if (normQ && !matchesSearch(r.enfant, normQ)) return false;
    if (state.alertOnlyUncontacted && r.contactState === 'contacted') return false;
    switch (state.alertLevelFilter) {
      case 'alertes': return r.level === 'rouge' || r.level === 'orange';
      case 'rouge': return r.level === 'rouge';
      case 'orange': return r.level === 'orange';
      case 'un': return r.level === 'un';
      case 'tous': return true;
      default: return r.level === 'rouge' || r.level === 'orange';
    }
  });

  const modeHint = mode === 'pointes'
    ? 'Mode <strong>Dimanches pointés</strong> : seules les séances où la classe a au moins une présence sont comptées, afin d’éviter les fausses alertes au démarrage.'
    : 'Mode <strong>Tous les dimanches</strong> : chaque dimanche écoulé depuis l’inscription de l’enfant est compté.';

  const emptyMessage = state.alertLevelFilter === 'alertes' && !normQ
    ? 'Aucune alerte d’absence pour le moment ! Tous les enfants sont suivis ou réguliers.'
    : 'Aucun enfant ne correspond à ce filtre.';

  const listHtml = filtered.length === 0
    ? `<div class="empty-state">
         <p>${emptyMessage}</p>
         ${state.alertLevelFilter !== 'tous' ? '<button type="button" class="btn btn-outline btn-sm" data-alert-filter="tous">Voir tous les enfants inscrits</button>' : ''}
       </div>`
    : `<div class="alert-list">
         ${filtered.map((r) => {
           const e = r.enfant;
           const phoneInfo = getBestChildPhone(e);
           const waUrl = phoneInfo ? buildWhatsAppUrl(e, phoneInfo, r.absences) : '';

           let absBadge = '<span class="tag tag-both">Régulier</span>';
           if (r.level === 'rouge') absBadge = '<span class="tag tag-danger">' + r.absences + ' dim. absent</span>';
           else if (r.level === 'orange') absBadge = '<span class="tag tag-warn">' + r.absences + ' dim. absent</span>';
           else if (r.level === 'un') absBadge = '<span class="tag tag-soft">1 dim. absent</span>';

           let contactBadge = '';
           if (r.contactState === 'contacted' && r.lastSuivi) {
             contactBadge = '<span class="tag tag-contacted">Appelé le ' + esc(formatShortDateFR(r.lastSuivi.Date_Appel)) + '</span>';
           } else if (r.contactState === 'recontact' && r.lastSuivi) {
             contactBadge = '<span class="tag tag-warn">À relancer (' + esc(formatShortDateFR(r.lastSuivi.Date_Appel)) + ')</span>';
           }

           const tuteurTxt = String(e.Noms_Tuteur || '').trim();
           const missedShort = r.missedDates.slice(0, 4).map((d) => formatShortDateFR(d).slice(0, 5)).join(', ') +
             (r.missedDates.length > 4 ? '…' : '');
           const lastPresTxt = r.lastPresentDate
             ? 'Dernière présence : <strong>' + esc(formatShortDateFR(r.lastPresentDate)) + '</strong>'
             : 'Aucune présence enregistrée';

           const lastNoteTxt = r.lastSuivi
             ? '<br>Dernier suivi (' + esc(formatShortDateFR(r.lastSuivi.Date_Appel)) + ') : ' + esc(r.lastSuivi.Raison || 'Appel') +
               (r.lastSuivi.Moniteur ? ' — ' + esc(r.lastSuivi.Moniteur) : '')
             : '';

           return `
             <div class="alert-row level-${esc(r.level)}">
               <div class="alert-row-top">
                 <div class="child-left">
                   <div class="child-avatar ${e.Sexe === 'F' ? 'sex-f' : 'sex-m'}">${esc(getInitials(e))}</div>
                   <div class="child-info">
                     <div class="child-name">${esc(fullName(e))}</div>
                     <div class="child-meta">
                       ${showClassTag ? '<span class="tag tag-soft">' + esc(classeLabel(e.Classe)) + '</span>' : ''}
                       ${tuteurTxt ? '<span>Parent : ' + esc(tuteurTxt) + '</span>' : ''}
                       ${phoneInfo ? '<span>' + esc(phoneInfo.tel) + '</span>' : '<span>Pas de numéro</span>'}
                     </div>
                   </div>
                 </div>
                 <div class="alert-badges">
                   ${absBadge}
                   ${contactBadge}
                 </div>
               </div>

               <div class="alert-row-details">
                 <div class="alert-row-info">
                   ${lastPresTxt}${missedShort ? ' • Manqué : ' + esc(missedShort) : ''}${lastNoteTxt}
                 </div>
                 <div class="alert-row-actions">
                   ${phoneInfo ? '<a href="tel:' + esc(phoneInfo.tel) + '" class="btn btn-tel btn-sm">Appeler</a>' : ''}
                   ${phoneInfo ? '<a href="' + esc(waUrl) + '" target="_blank" rel="noopener" class="btn btn-wa btn-sm">WhatsApp</a>' : ''}
                   <button type="button" class="btn btn-accent btn-sm" data-open-suivi="${esc(e.ID)}">+ Suivi</button>
                   <button type="button" class="edit-btn" title="Modifier la fiche / numéro" data-alert-edit="${esc(e.ID)}">✎</button>
                 </div>
               </div>
             </div>`;
         }).join('')}
       </div>`;

  return `
    <div class="toolbar">
      <input id="alerts-search-input" type="search" class="search-input" placeholder="Rechercher un enfant, un parent ou un numéro..." value="${esc(state.alertSearchQuery)}">
    </div>
    <div class="toolbar" style="margin-top:-4px;">
      <div class="filter-pills">
        <button type="button" class="filter-pill ${state.alertLevelFilter === 'alertes' ? 'active' : ''}" data-alert-filter="alertes">Alertes (${thresholds.orange}+)</button>
        <button type="button" class="filter-pill ${state.alertLevelFilter === 'rouge' ? 'active' : ''}" data-alert-filter="rouge">Rouge (${thresholds.rouge}+)</button>
        <button type="button" class="filter-pill ${state.alertLevelFilter === 'orange' ? 'active' : ''}" data-alert-filter="orange">Orange (${thresholds.orange})</button>
        <button type="button" class="filter-pill ${state.alertLevelFilter === 'un' ? 'active' : ''}" data-alert-filter="un">1 absence</button>
        <button type="button" class="filter-pill ${state.alertLevelFilter === 'tous' ? 'active' : ''}" data-alert-filter="tous">Tous</button>
      </div>
      <button type="button" class="filter-pill filter-pill-toggle ${state.alertOnlyUncontacted ? 'active' : ''}" id="btn-toggle-uncontacted">
        ${state.alertOnlyUncontacted ? 'Non contactés ✓' : 'Non contactés seuls'}
      </button>
    </div>

    ${listHtml}

    <p class="thresholds-hint" style="margin:14px 2px 0;">${modeHint}</p>
  `;
}

function buildAlertsHistoryHtml(scopedSuivis, showClassTag) {
  const enfantMap = {};
  state.enfants.forEach((e) => { enfantMap[e.ID] = e; });
  const pendingIds = getPendingSuiviIds();

  const reasons = Array.from(new Set(scopedSuivis.map((s) => s.Raison).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  const normQ = normalizeText(state.historySearchQuery);

  const filtered = scopedSuivis.filter((s) => {
    if (state.historyReasonFilter !== 'ALL' && s.Raison !== state.historyReasonFilter) return false;
    if (!normQ) return true;
    const child = enfantMap[s.ID_Enfant];
    const hay = normalizeText([
      child ? fullName(child) : s.ID_Enfant,
      s.Moniteur, s.Raison, s.Commentaire, s.Prochaine_Action, s.Date_Appel
    ].join(' '));
    return hay.includes(normQ);
  });

  const listHtml = filtered.length === 0
    ? `<div class="empty-state">
         <p style="margin-bottom:0;">${scopedSuivis.length === 0
           ? 'Aucun appel n’a encore été enregistré.'
           : 'Aucun suivi ne correspond à cette recherche.'}</p>
       </div>`
    : `<div class="alert-list">
         ${filtered.map((s) => {
           const child = enfantMap[s.ID_Enfant];
           const isPending = pendingIds.has(s.Suivi_ID);
           return `
             <div class="suivi-card">
               <div class="suivi-card-head">
                 <button type="button" class="suivi-card-title" data-open-suivi="${esc(s.ID_Enfant)}">
                   ${esc(child ? fullName(child) : s.ID_Enfant)}
                 </button>
                 <div class="alert-badges">
                   ${showClassTag && child ? '<span class="tag tag-soft">' + esc(classeLabel(child.Classe)) + '</span>' : ''}
                   <span class="tag tag-1er">${esc(s.Raison || 'Suivi')}</span>
                   ${isPending ? '<span class="tag tag-warn">En attente de sync</span>' : ''}
                 </div>
               </div>
               <div class="suivi-card-meta">
                 <span><strong>${esc(formatShortDateFR(s.Date_Appel))}</strong></span>
                 <span>• Par ${esc(s.Moniteur || 'Moniteur')}</span>
                 ${s.Prochaine_Action ? '<span>• Action : ' + esc(s.Prochaine_Action) + '</span>' : ''}
               </div>
               ${s.Commentaire ? '<p class="suivi-comment">' + esc(s.Commentaire) + '</p>' : ''}
             </div>`;
         }).join('')}
       </div>`;

  const reasonOptions = '<option value="ALL">Toutes les raisons</option>' +
    reasons.map((rs) => '<option value="' + esc(rs) + '"' + (state.historyReasonFilter === rs ? ' selected' : '') + '>' + esc(rs) + '</option>').join('');

  return `
    <div class="toolbar">
      <input id="history-search-input" type="search" class="search-input" placeholder="Rechercher par enfant, moniteur ou commentaire..." value="${esc(state.historySearchQuery)}">
      <select id="history-reason-select" class="inline-select" style="padding:10px 12px;border-color:var(--border-strong);">
        ${reasonOptions}
      </select>
    </div>
    ${listHtml}
  `;
}

function bindAlertsEvents() {
  const root = $('view-container');

  root.querySelectorAll('[data-alert-class]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertClassFilter = btn.dataset.alertClass;
      renderAlertsView();
    });
  });

  root.querySelectorAll('[data-alert-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertCalcMode = btn.dataset.alertMode;
      updateAlertsNavBadge();
      renderAlertsView();
    });
  });

  root.querySelectorAll('[data-alert-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertsSubTab = btn.dataset.alertSubtab;
      renderAlertsView();
    });
  });

  root.querySelectorAll('[data-alert-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertLevelFilter = btn.dataset.alertFilter;
      renderAlertsView();
    });
  });

  const uncontBtn = $('btn-toggle-uncontacted');
  if (uncontBtn) {
    uncontBtn.addEventListener('click', () => {
      state.alertOnlyUncontacted = !state.alertOnlyUncontacted;
      renderAlertsView();
    });
  }

  const searchInp = $('alerts-search-input');
  if (searchInp) {
    searchInp.addEventListener('input', (e) => {
      state.alertSearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderAlertsView();
      const restored = $('alerts-search-input');
      if (restored) {
        restored.focus();
        try { restored.setSelectionRange(pos, pos); } catch (err) {}
      }
    });
  }

  const histSearch = $('history-search-input');
  if (histSearch) {
    histSearch.addEventListener('input', (e) => {
      state.historySearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderAlertsView();
      const restored = $('history-search-input');
      if (restored) {
        restored.focus();
        try { restored.setSelectionRange(pos, pos); } catch (err) {}
      }
    });
  }

  const reasonSel = $('history-reason-select');
  if (reasonSel) {
    reasonSel.addEventListener('change', (e) => {
      state.historyReasonFilter = e.target.value;
      renderAlertsView();
    });
  }

  root.querySelectorAll('[data-open-suivi]').forEach((btn) => {
    btn.addEventListener('click', () => openSuiviModal(btn.dataset.openSuivi));
  });

  root.querySelectorAll('[data-alert-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const child = state.enfants.find((e) => e.ID === btn.dataset.alertEdit);
      if (child) openChildModal({ child });
    });
  });
}

/* ---------- Navigation & Affichage ---------- */

function updateHeaderBranding() {
  const brandTitle = state.config.nomEcodim || 'ECODIM, Paroisse de Limete';
  const titleEl = $('top-brand-title');
  if (titleEl) titleEl.textContent = brandTitle;
  document.title = brandTitle;
}

function enterApp() {
  $('login-screen').classList.add('hidden');
  $('app-screen').classList.remove('hidden');

  const isAdmin = state.session.role === 'RESPONSABLE';
  state.selectedClass = isAdmin
    ? (normalizeClasse(state.selectedClass) || '1')
    : String(state.session.classeScope);
  if (!isAdmin) {
    state.alertClassFilter = String(state.session.classeScope);
    state.reportClassFilter = String(state.session.classeScope);
  } else {
    if (!state.alertClassFilter) state.alertClassFilter = 'ALL';
    if (!state.reportClassFilter) state.reportClassFilter = 'ALL';
  }

  updateHeaderBranding();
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

function openClassShortcut(classe, subTab) {
  if (state.session.role === 'RESPONSABLE') {
    state.selectedClass = String(classe);
  } else {
    state.selectedClass = String(state.session.classeScope);
  }
  if (subTab) state.selectedSubTab = subTab;
  state.searchQuery = '';
  setView('classes');
}

function updateNavHighlight() {
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.currentView);
  });
}

function renderCurrentView() {
  updateAlertsNavBadge();
  updateDuplicatesNavBadge();
  switch (state.currentView) {
    case 'home': renderHome(); break;
    case 'classes': renderClassesView(); break;
    case 'alerts': renderAlertsView(); break;
    case 'duplicates': renderDuplicatesView(); break;
    case 'reports': renderReportsView(); break;
    case 'admin': renderAdminView(); break;
    default: renderHome();
  }
}

/* ---------- Vue Accueil ---------- */

function buildClassCardsHtml(classesToShow) {
  const singleClass = classesToShow.length === 1 ? ' single-class' : '';
  const items = classesToShow.map((c) => {
    const nb = getActiveEnfants(c).length;
    const pStats = getPresenceMapForDate(state.selectedDate, c);
    return `
      <div class="class-card">
        <div class="class-card-head" data-open-class="${esc(c)}" data-open-tab="1er culte">
          <span class="class-card-title">${esc(classeLabel(c))}</span>
          <span class="pill pill-neutral">${nb} inscrit${nb > 1 ? 's' : ''}</span>
          <span class="class-card-meta">${pStats.countUnique} présent${pStats.countUnique > 1 ? 's' : ''} le ${esc(formatShortDateFR(state.selectedDate))}</span>
        </div>
        <div class="chip-row">
          <button type="button" class="chip-btn" data-open-class="${esc(c)}" data-open-tab="1er culte">1er culte (${pStats.count1})</button>
          <button type="button" class="chip-btn" data-open-class="${esc(c)}" data-open-tab="2e culte">2e culte (${pStats.count2})</button>
          <button type="button" class="chip-btn chip-gen" data-open-class="${esc(c)}" data-open-tab="generale">Générale (${pStats.countUnique})</button>
        </div>
      </div>`;
  }).join('');
  return `<div class="class-grid${singleClass}">${items}</div>`;
}

function renderHome() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const classesToShow = isAdmin ? ['1', '2', '3', '4', '5'] : [String(state.session.classeScope)];
  const enfantsCount = getActiveEnfants(null).length;
  const pSummary = getPresenceMapForDate(state.selectedDate, null);
  const alertSummary = computeAbsenceRecords(null).stats;
  const alertCardClass = alertSummary.rouge > 0 ? 'kpi-card-alert' : (alertSummary.orange > 0 ? 'kpi-card-warn' : 'kpi-card-ok');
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
            ? 'Toutes les classes • ' + esc(formatDateFR(state.selectedDate))
            : esc(classeLabel(state.session.classeScope)) + ' • ' + esc(formatDateFR(state.selectedDate))}</p>
        </div>
        <span id="hero-pending-pill" class="pill pill-hero">${state.outbox.length > 0 ? state.outbox.length + ' en attente' : 'À jour'}</span>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Enfants inscrits</div>
        <div class="kpi-value">${enfantsCount}</div>
        <div class="kpi-sub">${isAdmin ? 'Sur les 5 classes' : esc(classeLabel(state.session.classeScope))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Présents du dimanche</div>
        <div class="kpi-value">${pSummary.countUnique}</div>
        <div class="kpi-sub">1er culte : ${pSummary.count1} • 2e culte : ${pSummary.count2}</div>
      </div>
      <div id="kpi-alerts-card" class="kpi-card kpi-card-clickable ${alertCardClass}" role="button" tabindex="0" title="Ouvrir le suivi des absences">
        <div class="kpi-label">Alertes d’absences</div>
        <div class="kpi-value">${alertSummary.pendingAlerts}</div>
        <div class="kpi-sub">${alertSummary.totalAlerts > 0
          ? alertSummary.rouge + ' rouge • ' + alertSummary.orange + ' orange'
          : 'Aucune alerte active'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Synchronisation</div>
        <div class="kpi-value">${state.outbox.length}</div>
        <div class="kpi-sub">${state.outbox.length > 0 ? 'En attente d’envoi' : 'Tout est synchronisé'}</div>
      </div>
    </div>

    <div class="card card-centered">
      <h3>${isAdmin ? 'Les 5 classes' : 'Votre classe déverrouillée'}</h3>
      ${buildClassCardsHtml(classesToShow)}
    </div>

    ${installBlock}
  `;

  const kpiAlertCard = $('kpi-alerts-card');
  if (kpiAlertCard) {
    kpiAlertCard.addEventListener('click', () => {
      state.alertsSubTab = 'contacter';
      setView('alerts');
    });
    kpiAlertCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        state.alertsSubTab = 'contacter';
        setView('alerts');
      }
    });
  }

  $('view-container').querySelectorAll('[data-open-class]').forEach((el) => {
    el.addEventListener('click', () => {
      openClassShortcut(el.dataset.openClass, el.dataset.openTab);
    });
  });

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

/* ---------- Vue Classes (Étape 3) ---------- */

function renderClassesView() {
  const isAdmin = state.session.role === 'RESPONSABLE';
  const currentClass = isAdmin ? (normalizeClasse(state.selectedClass) || '1') : String(state.session.classeScope);
  state.selectedClass = currentClass;

  const classEnfants = getActiveEnfants(currentClass);
  const pStats = getPresenceMapForDate(state.selectedDate, currentClass);
  const todaySunday = getMostRecentSunday();
  const isCurrentSunday = state.selectedDate === todaySunday;
  const canGoNext = shiftDays(state.selectedDate, 7) <= toLocalYMD(new Date());

  // Sélecteur des 5 classes pour le Responsable
  const classSelectorHtml = isAdmin
    ? `<div class="class-selector">
         ${['1', '2', '3', '4', '5'].map((c) => `
           <button type="button" class="class-pill-btn ${c === currentClass ? 'active' : ''}" data-select-class="${c}">
             ${esc(classeLabel(c))}
           </button>`).join('')}
       </div>`
    : `<div class="class-selector">
         <span class="class-pill-btn active" style="cursor:default;">${esc(classeLabel(currentClass))}</span>
       </div>`;

  // Barre de sélection du dimanche
  const sundayBarHtml = `
    <div class="sunday-bar">
      <button id="btn-prev-sunday" type="button" class="sunday-nav-btn" title="Dimanche précédent">‹</button>
      <div class="sunday-center">
        <div class="sunday-title">
          <span>${esc(formatDateFR(state.selectedDate))}</span>
          ${isCurrentSunday ? '<span class="pill pill-online">Ce dimanche</span>' : ''}
        </div>
        <div class="sunday-actions">
          <label class="date-picker-label">
            Choisir une autre date
            <input id="sunday-date-input" type="date" class="date-picker-hidden" value="${esc(state.selectedDate)}" max="${esc(toLocalYMD(new Date()))}">
          </label>
          ${!isCurrentSunday ? '<button id="btn-today-sunday" type="button" class="link-btn" style="font-size:0.76rem;padding:0;">Revenir à ce dimanche</button>' : ''}
        </div>
      </div>
      <button id="btn-next-sunday" type="button" class="sunday-nav-btn" title="Dimanche suivant" ${canGoNext ? '' : 'disabled'}>›</button>
    </div>
  `;

  // 3 sous-onglets : 1er culte | 2e culte | Générale
  const subtabsHtml = `
    <div class="subtabs-bar" role="tablist">
      <button type="button" class="subtab-btn ${state.selectedSubTab === '1er culte' ? 'active' : ''}" data-subtab="1er culte">
        <span>1er culte</span><span class="subtab-count">${pStats.count1}</span>
      </button>
      <button type="button" class="subtab-btn ${state.selectedSubTab === '2e culte' ? 'active' : ''}" data-subtab="2e culte">
        <span>2e culte</span><span class="subtab-count">${pStats.count2}</span>
      </button>
      <button type="button" class="subtab-btn ${state.selectedSubTab === 'generale' ? 'active' : ''}" data-subtab="generale">
        <span>Générale</span><span class="subtab-count">${pStats.countUnique}</span>
      </button>
    </div>
  `;

  const bodyHtml = state.selectedSubTab === 'generale'
    ? buildGeneraleContentHtml(classEnfants, pStats)
    : buildCulteContentHtml(classEnfants, pStats, state.selectedSubTab);

  $('view-container').innerHTML = `
    ${classSelectorHtml}
    ${sundayBarHtml}
    ${subtabsHtml}
    <div class="card">
      ${bodyHtml}
    </div>
  `;

  bindClassesEvents();
}

function countGender(enfantsList) {
  let g = 0, f = 0;
  enfantsList.forEach((e) => {
    if (e.Sexe === 'M') g++;
    else if (e.Sexe === 'F') f++;
  });
  return { g, f, garcons: g, filles: f };
}

function matchesSearch(enfant, normQuery) {
  if (!normQuery) return true;
  const hay = normalizeText([
    enfant.Nom, enfant.Postnom, enfant.Prenom,
    enfant.Noms_Tuteur, enfant.Tel_Tuteur, enfant.Quartier, enfant.ID
  ].join(' '));
  return hay.includes(normQuery);
}

function buildCulteContentHtml(classEnfants, pStats, culte) {
  const otherCulte = culte === '1er culte' ? '2e culte' : '1er culte';
  const presentSet = culte === '1er culte' ? pStats.set1 : pStats.set2;
  const otherSet = culte === '1er culte' ? pStats.set2 : pStats.set1;
  const presentChildren = classEnfants.filter((e) => presentSet.has(e.ID));
  const gf = countGender(presentChildren);

  const normQ = normalizeText(state.searchQuery);
  let filtered = classEnfants.filter((e) => {
    if (normQ) return matchesSearch(e, normQ);
    if (state.culteFilter === 'habituels') {
      return e.Culte_Habituel === culte || presentSet.has(e.ID);
    }
    if (state.culteFilter === 'presents') return presentSet.has(e.ID);
    if (state.culteFilter === 'non_pointes') return !presentSet.has(e.ID) && e.Culte_Habituel === culte;
    return true; // 'tous'
  });

  // Mettre les présents ou habituels dans un ordre alphabétique propre
  const listHtml = filtered.length === 0
    ? `<div class="empty-state">
         <p>${classEnfants.length === 0
           ? 'Aucun enfant n’est encore inscrit dans cette classe.'
           : 'Aucun enfant ne correspond à ce filtre.'}</p>
         <button type="button" class="btn btn-accent btn-sm" data-action="open-create">+ Enregistrer &amp; Marquer présent</button>
       </div>`
    : `<div class="child-list">
         ${filtered.map((e) => {
           const isPres = presentSet.has(e.ID);
           const isOtherPres = otherSet.has(e.ID);
           const isVisitor = e.Culte_Habituel !== culte;
           const metaParts = [];
           if (e.Sexe) metaParts.push(e.Sexe === 'F' ? 'Fille' : 'Garçon');
           if (e.Annee_Naissance) metaParts.push('Né(e) ' + esc(e.Annee_Naissance));
           if (e.Noms_Tuteur) metaParts.push(esc(e.Noms_Tuteur));
           if (e.Quartier) metaParts.push(esc(e.Quartier));

           return `
             <div class="child-row ${isPres ? 'is-present' : ''}">
               <div class="child-left">
                 <div class="child-avatar ${e.Sexe === 'F' ? 'sex-f' : 'sex-m'}">${esc(getInitials(e))}</div>
                 <div class="child-info">
                   <div class="child-name">${esc(fullName(e))}</div>
                   <div class="child-meta">
                     ${metaParts.length ? '<span>' + metaParts.join(' • ') + '</span>' : ''}
                     ${isVisitor ? '<span class="tag tag-other">Habituel : ' + esc(e.Culte_Habituel) + '</span>' : ''}
                     ${isOtherPres ? '<span class="tag tag-both">Déjà au ' + (otherCulte === '1er culte' ? '1er' : '2e') + '</span>' : ''}
                   </div>
                 </div>
               </div>
               <div class="child-actions">
                 <button type="button" class="present-btn ${isPres ? 'active' : ''}" data-toggle-presence="${esc(e.ID)}" data-culte="${esc(culte)}">
                   ${isPres ? 'Présent ✓' : 'Pointer'}
                 </button>
                 <button type="button" class="edit-btn" title="Voir / modifier la fiche" data-edit-child="${esc(e.ID)}">✎</button>
               </div>
             </div>`;
         }).join('')}
       </div>`;

  return `
    <div class="summary-strip">
      <div class="summary-stats">
        <span class="stat-chip stat-chip-strong">Présents (${esc(culte)}) : ${presentSet.size}</span>
        <span class="stat-chip">Garçons : ${gf.g}</span>
        <span class="stat-chip">Filles : ${gf.f}</span>
      </div>
      <button type="button" class="btn btn-accent btn-sm" data-action="open-create">+ Enregistrer &amp; Marquer présent</button>
    </div>

    <div class="toolbar">
      <input id="class-search-input" type="search" class="search-input" placeholder="Rechercher un enfant (toute la classe)..." value="${esc(state.searchQuery)}">
      <div class="filter-pills">
        <button type="button" class="filter-pill ${state.culteFilter === 'habituels' ? 'active' : ''}" data-culte-filter="habituels">Habituels</button>
        <button type="button" class="filter-pill ${state.culteFilter === 'tous' ? 'active' : ''}" data-culte-filter="tous">Toute la classe</button>
        <button type="button" class="filter-pill ${state.culteFilter === 'presents' ? 'active' : ''}" data-culte-filter="presents">Présents</button>
        <button type="button" class="filter-pill ${state.culteFilter === 'non_pointes' ? 'active' : ''}" data-culte-filter="non_pointes">Non pointés</button>
      </div>
    </div>

    ${listHtml}
  `;
}

function buildGeneraleContentHtml(classEnfants, pStats) {
  const uniqueChildren = classEnfants.filter((e) => pStats.setUnique.has(e.ID));
  const gf = countGender(uniqueChildren);
  const normQ = normalizeText(state.searchQuery);

  const sourceList = state.generaleFilter === 'inscrits' ? classEnfants : uniqueChildren;
  const filtered = sourceList.filter((e) => matchesSearch(e, normQ));

  const listHtml = filtered.length === 0
    ? `<div class="empty-state">
         <p>${state.generaleFilter === 'presents'
           ? 'Aucun enfant n’a encore été pointé présent pour ce dimanche.'
           : 'Aucun enfant trouvé.'}</p>
         <button type="button" class="btn btn-accent btn-sm" data-action="open-create">+ Enregistrer &amp; Marquer présent</button>
       </div>`
    : `<div class="child-list">
         ${filtered.map((e) => {
           const has1 = pStats.set1.has(e.ID);
           const has2 = pStats.set2.has(e.ID);
           let badgeHtml = '<span class="tag tag-absent">Absent</span>';
           if (has1 && has2) badgeHtml = '<span class="tag tag-both">1er &amp; 2e</span>';
           else if (has1) badgeHtml = '<span class="tag tag-1er">1er</span>';
           else if (has2) badgeHtml = '<span class="tag tag-2e">2e</span>';

           const metaParts = [];
           if (e.Sexe) metaParts.push(e.Sexe === 'F' ? 'Fille' : 'Garçon');
           if (e.Annee_Naissance) metaParts.push('Né(e) ' + esc(e.Annee_Naissance));
           if (e.Noms_Tuteur) metaParts.push(esc(e.Noms_Tuteur));
           if (e.Tel_Tuteur) metaParts.push(esc(e.Tel_Tuteur));

           return `
             <div class="child-row ${(has1 || has2) ? 'is-present' : ''}">
               <div class="child-left">
                 <div class="child-avatar ${e.Sexe === 'F' ? 'sex-f' : 'sex-m'}">${esc(getInitials(e))}</div>
                 <div class="child-info">
                   <div class="child-name">${esc(fullName(e))}</div>
                   <div class="child-meta">
                     ${metaParts.length ? '<span>' + metaParts.join(' • ') + '</span>' : ''}
                   </div>
                 </div>
               </div>
               <div class="child-actions">
                 ${badgeHtml}
                 <button type="button" class="edit-btn" title="Voir / modifier la fiche" data-edit-child="${esc(e.ID)}">✎</button>
               </div>
             </div>`;
         }).join('')}
       </div>`;

  return `
    <div class="summary-strip">
      <div class="summary-stats">
        <span class="stat-chip stat-chip-strong">Total uniques : ${pStats.countUnique}</span>
        <span class="stat-chip">1er culte : ${pStats.count1}</span>
        <span class="stat-chip">2e culte : ${pStats.count2}</span>
        <span class="stat-chip">G : ${gf.g} • F : ${gf.f}</span>
      </div>
      <button type="button" class="btn btn-accent btn-sm" data-action="open-create">+ Enregistrer &amp; Marquer présent</button>
    </div>

    <div class="toolbar">
      <input id="class-search-input" type="search" class="search-input" placeholder="Rechercher un nom dans la classe..." value="${esc(state.searchQuery)}">
      <div class="filter-pills">
        <button type="button" class="filter-pill ${state.generaleFilter === 'presents' ? 'active' : ''}" data-gen-filter="presents">Présents du dimanche (${pStats.countUnique})</button>
        <button type="button" class="filter-pill ${state.generaleFilter === 'inscrits' ? 'active' : ''}" data-gen-filter="inscrits">Tous les inscrits (${classEnfants.length})</button>
      </div>
    </div>

    ${listHtml}
  `;
}

function bindClassesEvents() {
  const root = $('view-container');

  root.querySelectorAll('[data-select-class]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedClass = btn.dataset.selectClass;
      state.searchQuery = '';
      renderClassesView();
    });
  });

  const prevBtn = $('btn-prev-sunday');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      state.selectedDate = shiftDays(state.selectedDate, -7);
      renderClassesView();
    });
  }

  const nextBtn = $('btn-next-sunday');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      const next = shiftDays(state.selectedDate, 7);
      if (next <= toLocalYMD(new Date())) {
        state.selectedDate = next;
        renderClassesView();
      }
    });
  }

  const todayBtn = $('btn-today-sunday');
  if (todayBtn) {
    todayBtn.addEventListener('click', () => {
      state.selectedDate = getMostRecentSunday();
      renderClassesView();
    });
  }

  const dateInput = $('sunday-date-input');
  if (dateInput) {
    dateInput.addEventListener('change', (e) => {
      const val = normalizeDateStr(e.target.value);
      if (!val) return;
      const d = parseLocalYMD(val);
      if (d.getDay() !== 0) {
        const snapped = getMostRecentSunday(d);
        state.selectedDate = snapped;
        showToast('Positionné sur le dimanche ' + formatShortDateFR(snapped));
      } else {
        state.selectedDate = val;
      }
      renderClassesView();
    });
  }

  root.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSubTab = btn.dataset.subtab;
      renderClassesView();
    });
  });

  root.querySelectorAll('[data-culte-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.culteFilter = btn.dataset.culteFilter;
      renderClassesView();
    });
  });

  root.querySelectorAll('[data-gen-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.generaleFilter = btn.dataset.genFilter;
      renderClassesView();
    });
  });

  const searchInp = $('class-search-input');
  if (searchInp) {
    searchInp.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderClassesView();
      const restored = $('class-search-input');
      if (restored) {
        restored.focus();
        try { restored.setSelectionRange(pos, pos); } catch (err) {}
      }
    });
  }

  root.querySelectorAll('[data-action="open-create"]').forEach((btn) => {
    btn.addEventListener('click', () => openChildModal());
  });

  root.querySelectorAll('[data-toggle-presence]').forEach((btn) => {
    btn.addEventListener('click', () => {
      togglePresence(btn.dataset.togglePresence, btn.dataset.culte);
    });
  });

  root.querySelectorAll('[data-edit-child]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const child = state.enfants.find((e) => e.ID === btn.dataset.editChild);
      if (child) openChildModal({ child });
    });
  });
}

/* ---------- Autres vues ---------- */

function renderSimpleView(title, description) {
  $('view-container').innerHTML = `
    <div class="card card-centered">
      <h3>${esc(title)}</h3>
      <p class="card-subtitle" style="margin-bottom:0;">${esc(description)}</p>
    </div>
  `;
}

/* ---------- Module Bilans & Exports (Étape 6) ---------- */

const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
];

function formatMonthLabelFR(ym) {
  const parts = String(ym || '').split('-');
  if (parts.length !== 2) return ym || '';
  const mIdx = parseInt(parts[1], 10) - 1;
  return (MONTHS_FR[mIdx] || parts[1]) + ' ' + parts[0];
}

function shiftMonthYM(ym, delta) {
  const parts = String(ym || '').split('-');
  const y = parseInt(parts[0], 10) || new Date().getFullYear();
  const m = (parseInt(parts[1], 10) || 1) - 1;
  const d = new Date(y, m + delta, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

function getEffectiveReportClassFilter() {
  if (!state.session) return 'ALL';
  if (state.session.role !== 'RESPONSABLE') return String(state.session.classeScope);
  return state.reportClassFilter || 'ALL';
}

function getReportPeriodLabel() {
  if (state.reportPeriod === 'dimanche') {
    return 'Dimanche ' + formatDateFR(state.reportDate);
  }
  if (state.reportPeriod === 'mois') {
    return formatMonthLabelFR(state.reportMonth);
  }
  return 'Année ' + state.reportYear;
}

function getReportActiveMonthNumber() {
  if (state.reportPeriod === 'mois') {
    return parseInt(String(state.reportMonth || '').split('-')[1], 10) || (new Date().getMonth() + 1);
  }
  if (state.reportPeriod === 'dimanche') {
    return parseInt(String(state.reportDate || '').split('-')[1], 10) || (new Date().getMonth() + 1);
  }
  return new Date().getMonth() + 1;
}

function getReportReferenceYear() {
  if (state.reportPeriod === 'annee') return parseInt(state.reportYear, 10) || new Date().getFullYear();
  if (state.reportPeriod === 'mois') return parseInt(String(state.reportMonth || '').slice(0, 4), 10) || new Date().getFullYear();
  return parseInt(String(state.reportDate || '').slice(0, 4), 10) || new Date().getFullYear();
}

function computeReportData() {
  const isAdmin = state.session && state.session.role === 'RESPONSABLE';
  const classFilter = getEffectiveReportClassFilter();
  const classesList = (classFilter === 'ALL') ? ['1', '2', '3', '4', '5'] : [String(classFilter)];

  const childMap = {};
  state.enfants.forEach((e) => { childMap[e.ID] = e; });

  const activeEnfants = state.enfants.filter((e) => {
    if (e.Statut === 'FUSIONNE' || e.Statut === 'Archive' || e.Statut === 'Supprime') return false;
    return classFilter === 'ALL' ? true : String(e.Classe) === String(classFilter);
  });

  const validPresencesAllScope = state.presences.filter((p) => {
    if (String(p.Annule || '').toUpperCase() === 'OUI') return false;
    if (!p.Date_Dimanche) return false;
    return classFilter === 'ALL' ? true : String(p.Classe_Reelle) === String(classFilter);
  });

  const periodPresences = validPresencesAllScope.filter((p) => {
    if (state.reportPeriod === 'dimanche') return p.Date_Dimanche === state.reportDate;
    if (state.reportPeriod === 'mois') return p.Date_Dimanche.startsWith(state.reportMonth);
    return p.Date_Dimanche.startsWith(state.reportYear + '-');
  });

  // Dates distinctes dans la période
  const datesSet = new Set(periodPresences.map((p) => p.Date_Dimanche));
  const datesAsc = Array.from(datesSet).sort();
  const datesDesc = datesAsc.slice().reverse();

  // Stats par dimanche
  const bySundayMap = {};
  datesAsc.forEach((d) => {
    bySundayMap[d] = {
      date: d,
      c1Set: new Set(),
      c2Set: new Set(),
      uniqueSet: new Set(),
      fillesSet: new Set(),
      garconsSet: new Set()
    };
  });

  const globalC1Passages = [];
  const globalC2Passages = [];
  const globalUniqueChildren = new Set();

  periodPresences.forEach((p) => {
    const cid = p.ID_Enfant;
    const rec = bySundayMap[p.Date_Dimanche];
    if (!rec) return;
    if (p.Culte_Reel === '1er culte') {
      rec.c1Set.add(cid);
      globalC1Passages.push(p);
    } else if (p.Culte_Reel === '2e culte') {
      rec.c2Set.add(cid);
      globalC2Passages.push(p);
    }
    rec.uniqueSet.add(cid);
    globalUniqueChildren.add(cid);
    const ch = childMap[cid];
    const sx = ch ? ch.Sexe : normalizeSexe(p.Sexe);
    if (sx === 'F') rec.fillesSet.add(cid);
    else if (sx === 'M') rec.garconsSet.add(cid);
  });

  const sundayRowsAsc = datesAsc.map((d) => {
    const r = bySundayMap[d];
    const unique = r.uniqueSet.size;
    const rate = activeEnfants.length > 0 ? Math.round((unique / activeEnfants.length) * 100) : 0;
    return {
      date: d,
      c1: r.c1Set.size,
      c2: r.c2Set.size,
      unique,
      filles: r.fillesSet.size,
      garcons: r.garconsSet.size,
      rate
    };
  });

  const sundayCount = sundayRowsAsc.length;
  const sumDailyUnique = sundayRowsAsc.reduce((acc, r) => acc + r.unique, 0);
  const avgPerSunday = sundayCount > 0 ? Math.round((sumDailyUnique / sundayCount) * 10) / 10 : 0;
  const avgRate = activeEnfants.length > 0 && sundayCount > 0
    ? Math.round((avgPerSunday / activeEnfants.length) * 100)
    : 0;

  // Stats par classe
  const classRows = classesList.map((c) => {
    const cEnfants = activeEnfants.filter((e) => String(e.Classe) === c);
    const gender = countGender(cEnfants);
    const cPres = periodPresences.filter((p) => String(p.Classe_Reelle) === c);
    const cDates = new Set(cPres.map((p) => p.Date_Dimanche));
    const cUniquePeriod = new Set();
    let c1Total = 0;
    let c2Total = 0;
    const perDateUniq = {};

    cPres.forEach((p) => {
      cUniquePeriod.add(p.ID_Enfant);
      if (!perDateUniq[p.Date_Dimanche]) perDateUniq[p.Date_Dimanche] = { c1: new Set(), c2: new Set(), u: new Set() };
      if (p.Culte_Reel === '1er culte') perDateUniq[p.Date_Dimanche].c1.add(p.ID_Enfant);
      else if (p.Culte_Reel === '2e culte') perDateUniq[p.Date_Dimanche].c2.add(p.ID_Enfant);
      perDateUniq[p.Date_Dimanche].u.add(p.ID_Enfant);
    });

    let sumU = 0;
    Object.keys(perDateUniq).forEach((d) => {
      c1Total += perDateUniq[d].c1.size;
      c2Total += perDateUniq[d].c2.size;
      sumU += perDateUniq[d].u.size;
    });

    const denomSundays = state.reportPeriod === 'dimanche' ? 1 : (sundayCount || cDates.size || 0);
    const avgU = denomSundays > 0 ? Math.round((sumU / denomSundays) * 10) / 10 : 0;
    const rate = cEnfants.length > 0 && denomSundays > 0 ? Math.round((avgU / cEnfants.length) * 100) : 0;

    return {
      classe: c,
      inscrits: cEnfants.length,
      filles: gender.filles,
      garcons: gender.garcons,
      c1Total,
      c2Total,
      uniquePeriod: cUniquePeriod.size,
      avgUnique: avgU,
      rate
    };
  });

  // Série tendance pour le graphique d'évolution
  let trendSeries = sundayRowsAsc;
  if (state.reportPeriod === 'dimanche') {
    const allDatesUpTo = Array.from(new Set(
      validPresencesAllScope.filter((p) => p.Date_Dimanche <= state.reportDate).map((p) => p.Date_Dimanche)
    )).sort().slice(-8);
    trendSeries = allDatesUpTo.map((d) => {
      const u = new Set();
      const c1 = new Set();
      const c2 = new Set();
      validPresencesAllScope.forEach((p) => {
        if (p.Date_Dimanche !== d) return;
        u.add(p.ID_Enfant);
        if (p.Culte_Reel === '1er culte') c1.add(p.ID_Enfant);
        else if (p.Culte_Reel === '2e culte') c2.add(p.ID_Enfant);
      });
      return { date: d, c1: c1.size, c2: c2.size, unique: u.size };
    });
  } else if (trendSeries.length > 14) {
    trendSeries = trendSeries.slice(-14);
  }

  // Répartition par quartier (insensible à la casse et aux accents)
  const quartierBuckets = {};
  activeEnfants.forEach((e) => {
    const rawQ = (e.Quartier || '').trim();
    const key = rawQ ? normalizeText(rawQ) : '__NONE__';
    if (!quartierBuckets[key]) {
      quartierBuckets[key] = {
        name: rawQ ? formatName(rawQ) : 'Non renseigné',
        count: 0,
        isNone: !rawQ
      };
    }
    quartierBuckets[key].count++;
  });
  const quartierRows = Object.keys(quartierBuckets)
    .map((k) => {
      const b = quartierBuckets[k];
      return {
        name: b.name,
        count: b.count,
        isNone: b.isNone,
        pct: activeEnfants.length > 0 ? Math.round((b.count / activeEnfants.length) * 100) : 0
      };
    })
    .sort((a, b) => {
      if (a.isNone) return 1;
      if (b.isNone) return -1;
      return b.count - a.count || a.name.localeCompare(b.name, 'fr');
    });

  // Anniversaires du mois
  const targetMonth = getReportActiveMonthNumber();
  const refYear = getReportReferenceYear();
  const birthdays = activeEnfants
    .filter((e) => {
      if (!e.Date_Naissance || !/^\d{4}-\d{2}-\d{2}$/.test(e.Date_Naissance)) return false;
      return parseInt(e.Date_Naissance.slice(5, 7), 10) === targetMonth;
    })
    .map((e) => {
      const birthYear = parseInt(e.Date_Naissance.slice(0, 4), 10);
      const day = parseInt(e.Date_Naissance.slice(8, 10), 10);
      return {
        enfant: e,
        day,
        age: birthYear > 1990 ? (refYear - birthYear) : null
      };
    })
    .sort((a, b) => a.day - b.day || fullName(a.enfant).localeCompare(fullName(b.enfant), 'fr'));

  // Années disponibles pour le sélecteur
  const curY = new Date().getFullYear();
  const yearsSet = new Set([String(curY - 1), String(curY), String(curY + 1), String(state.reportYear)]);
  state.presences.forEach((p) => {
    if (p.Date_Dimanche && /^\d{4}-/.test(p.Date_Dimanche)) yearsSet.add(p.Date_Dimanche.slice(0, 4));
  });
  const availableYears = Array.from(yearsSet).sort().reverse();

  return {
    isAdmin,
    classFilter,
    classesList,
    activeEnfants,
    gender: countGender(activeEnfants),
    periodPresences,
    datesAsc,
    datesDesc,
    sundayRowsAsc,
    sundayRowsDesc: sundayRowsAsc.slice().reverse(),
    sundayCount,
    totalC1: sundayRowsAsc.reduce((a, r) => a + r.c1, 0),
    totalC2: sundayRowsAsc.reduce((a, r) => a + r.c2, 0),
    uniqueChildrenPeriod: globalUniqueChildren.size,
    avgPerSunday,
    avgRate,
    classRows,
    trendSeries,
    quartierRows,
    birthdays,
    birthdayMonthName: MONTHS_FR[targetMonth - 1] || '',
    availableYears,
    childMap
  };
}

function buildCulteComparisonSvg(data) {
  let items = [];
  if (data.classFilter === 'ALL' && data.classRows.length > 1) {
    items = data.classRows.map((r) => ({
      label: r.classe === '1' ? '1re Cl.' : r.classe + 'e Cl.',
      v1: r.c1Total,
      v2: r.c2Total
    }));
  } else {
    const src = data.trendSeries.slice(-6);
    items = src.map((r) => ({
      label: formatShortDateFR(r.date),
      v1: r.c1,
      v2: r.c2
    }));
  }

  if (items.length === 0 || items.every((it) => it.v1 === 0 && it.v2 === 0)) {
    return '<div class="chart-empty">Aucune présence enregistrée pour cette période.</div>';
  }

  const maxVal = Math.max(1, ...items.map((it) => Math.max(it.v1, it.v2)));
  const W = 560;
  const H = 220;
  const padL = 34;
  const padR = 16;
  const padT = 24;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const groupW = plotW / items.length;
  const barW = Math.min(24, Math.max(10, groupW * 0.28));
  const gap = 4;

  const gridLines = [0, 0.5, 1].map((t) => {
    const y = padT + plotH * (1 - t);
    const val = Math.round(maxVal * t);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E6DACB" stroke-width="1" stroke-dasharray="${t === 0 ? '' : '3,3'}" />
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#8C7362">${val}</text>
    `;
  }).join('');

  const bars = items.map((it, idx) => {
    const cx = padL + groupW * idx + groupW / 2;
    const h1 = (it.v1 / maxVal) * plotH;
    const h2 = (it.v2 / maxVal) * plotH;
    const x1 = cx - barW - gap / 2;
    const x2 = cx + gap / 2;
    const y1 = padT + plotH - h1;
    const y2 = padT + plotH - h2;
    return `
      <g>
        <rect x="${x1.toFixed(1)}" y="${y1.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h1).toFixed(1)}" rx="4" fill="#4A2E1F" />
        ${it.v1 > 0 ? `<text x="${(x1 + barW / 2).toFixed(1)}" y="${(y1 - 5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#3B2316">${it.v1}</text>` : ''}
        <rect x="${x2.toFixed(1)}" y="${y2.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h2).toFixed(1)}" rx="4" fill="#B88346" />
        ${it.v2 > 0 ? `<text x="${(x2 + barW / 2).toFixed(1)}" y="${(y2 - 5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#8A5A1E">${it.v2}</text>` : ''}
        <text x="${cx.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="11" font-weight="600" fill="#6E5443">${esc(it.label)}</text>
      </g>
    `;
  }).join('');

  return `
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="report-svg" role="img" aria-label="Comparatif 1er culte et 2e culte">
        ${gridLines}
        ${bars}
      </svg>
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:#4A2E1F;"></i>1er culte</span>
        <span><i class="legend-dot" style="background:#B88346;"></i>2e culte</span>
      </div>
    </div>
  `;
}

function buildTrendSvg(data) {
  const series = data.trendSeries || [];
  if (series.length === 0) {
    return '<div class="chart-empty">Pas encore d’historique de présence à tracer.</div>';
  }

  const maxVal = Math.max(1, ...series.map((s) => s.unique));
  const W = 560;
  const H = 220;
  const padL = 34;
  const padR = 20;
  const padT = 26;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const gridLines = [0, 0.5, 1].map((t) => {
    const y = padT + plotH * (1 - t);
    const val = Math.round(maxVal * t);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E6DACB" stroke-width="1" stroke-dasharray="${t === 0 ? '' : '3,3'}" />
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#8C7362">${val}</text>
    `;
  }).join('');

  const pts = series.map((s, idx) => {
    const x = series.length === 1
      ? padL + plotW / 2
      : padL + (plotW * idx) / (series.length - 1);
    const y = padT + plotH - (s.unique / maxVal) * plotH;
    return { x, y, val: s.unique, label: formatShortDateFR(s.date) };
  });

  const linePath = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  const areaPath = pts.length > 1
    ? linePath + ` L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
    : '';

  const showEvery = pts.length > 8 ? 2 : 1;
  const dotsAndLabels = pts.map((p, idx) => {
    const showLabel = (idx % showEvery === 0) || (idx === pts.length - 1);
    return `
      <g>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#FCF9F4" stroke="#3D5A3E" stroke-width="2.5" />
        <text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#3B2316">${p.val}</text>
        ${showLabel ? `<text x="${p.x.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="10" font-weight="600" fill="#6E5443">${esc(p.label)}</text>` : ''}
      </g>
    `;
  }).join('');

  return `
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="report-svg" role="img" aria-label="Évolution de la fréquentation">
        ${gridLines}
        ${areaPath ? `<path d="${areaPath}" fill="rgba(61, 90, 62, 0.14)" />` : ''}
        ${pts.length > 1 ? `<path d="${linePath}" fill="none" stroke="#3D5A3E" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />` : ''}
        ${dotsAndLabels}
      </svg>
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:#3D5A3E;"></i>Présents uniques par dimanche</span>
      </div>
    </div>
  `;
}

function escapeCsvCell(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[;"\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function downloadCsvFile(filename, headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((r) => r.map(escapeCsvCell).join(';'))
  ];
  const content = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function getExportSlug() {
  const cf = getEffectiveReportClassFilter();
  const scope = cf === 'ALL' ? 'toutes-classes' : ('classe-' + cf);
  const per = state.reportPeriod === 'dimanche'
    ? state.reportDate
    : (state.reportPeriod === 'mois' ? state.reportMonth : state.reportYear);
  return scope + '_' + per;
}

function exportInscritsCsv(data) {
  const headers = [
    'ID', 'Nom', 'Postnom', 'Prenom', 'Sexe', 'Classe', 'Culte_Habituel',
    'Date_Naissance', 'Annee_Naissance', 'Noms_Tuteur', 'Tel_Tuteur',
    'Tel_Enfant', 'Quartier', 'Adresse', 'Famille', 'Statut'
  ];
  const sorted = data.activeEnfants.slice().sort((a, b) =>
    String(a.Classe).localeCompare(String(b.Classe)) || fullName(a).localeCompare(fullName(b), 'fr')
  );
  const rows = sorted.map((e) => [
    e.ID, e.Nom, e.Postnom, e.Prenom, e.Sexe, classeLabel(e.Classe), e.Culte_Habituel,
    e.Date_Naissance, e.Annee_Naissance, e.Noms_Tuteur, e.Tel_Tuteur,
    e.Tel_Enfant, e.Quartier, e.Adresse, e.Famille, e.Statut
  ]);
  downloadCsvFile('ecodim-inscrits_' + getExportSlug() + '.csv', headers, rows);
  showToast('Export CSV des inscrits téléchargé (' + rows.length + ' lignes).');
}

function exportPresencesCsv(data) {
  const headers = [
    'Date_Dimanche', 'Culte_Reel', 'Classe_Reelle', 'ID_Enfant', 'Nom_Complet', 'Sexe', 'Horodatage_Saisie', 'Moniteur'
  ];
  const sorted = data.periodPresences.slice().sort((a, b) =>
    a.Date.localeCompare(b.Date) || String(a.Classe_Reelle).localeCompare(String(b.Classe_Reelle)) || a.Culte_Reel.localeCompare(b.Culte_Reel)
  );
  const rows = sorted.map((p) => {
    const ch = data.childMap[p.ID_Enfant];
    return [
      p.Date_Dimanche,
      p.Culte_Reel,
      classeLabel(p.Classe_Reelle),
      p.ID_Enfant,
      ch ? fullName(ch) : p.ID_Enfant,
      ch ? ch.Sexe : '',
      p.Horodatage_Saisie || '',
      p.Moniteur || ''
    ];
  });
  downloadCsvFile('ecodim-presences_' + getExportSlug() + '.csv', headers, rows);
  showToast('Export CSV des présences téléchargé (' + rows.length + ' lignes).');
}

function exportRecapCsv(data) {
  const perLabel = getReportPeriodLabel();
  const headers = [
    'Periode', 'Classe', 'Inscrits_Actifs', 'Filles', 'Garcons',
    'Total_1er_Culte', 'Total_2e_Culte', 'Enfants_Uniques_Periode', 'Moyenne_Par_Dimanche', 'Taux_Moyen_Pct'
  ];
  const rows = data.classRows.map((r) => [
    perLabel,
    classeLabel(r.classe),
    r.inscrits,
    r.filles,
    r.garcons,
    r.c1Total,
    r.c2Total,
    r.uniquePeriod,
    r.avgUnique,
    r.rate + '%'
  ]);
  if (data.classRows.length > 1) {
    rows.push([
      perLabel,
      'TOTAL ECODIM',
      data.activeEnfants.length,
      data.gender.filles,
      data.gender.garcons,
      data.totalC1,
      data.totalC2,
      data.uniqueChildrenPeriod,
      data.avgPerSunday,
      data.avgRate + '%'
    ]);
  }
  downloadCsvFile('ecodim-bilan_' + getExportSlug() + '.csv', headers, rows);
  showToast('Export CSV du bilan récapitulatif téléchargé.');
}

function renderReportsView() {
  const data = computeReportData();
  const perLabel = getReportPeriodLabel();
  const scopeLabel = data.classFilter === 'ALL' ? 'Toutes les classes (1re à 5e)' : classeLabel(data.classFilter);
  const brandTitle = state.config.nomEcodim || 'ECODIM, Paroisse de Limete';
  const todayLabel = formatDateFR(toLocalYMD(new Date()));

  // Contrôle de période selon mode
  let periodPickerHtml = '';
  if (state.reportPeriod === 'dimanche') {
    periodPickerHtml = `
      <div class="date-controls">
        <button id="rep-prev-btn" type="button" class="btn-icon-sq" title="Dimanche précédent">◀</button>
        <input id="rep-date-input" type="date" class="date-input" value="${esc(state.reportDate)}">
        <button id="rep-next-btn" type="button" class="btn-icon-sq" title="Dimanche suivant">▶</button>
      </div>
    `;
  } else if (state.reportPeriod === 'mois') {
    periodPickerHtml = `
      <div class="date-controls">
        <button id="rep-prev-btn" type="button" class="btn-icon-sq" title="Mois précédent">◀</button>
        <input id="rep-month-input" type="month" class="date-input" value="${esc(state.reportMonth)}">
        <button id="rep-next-btn" type="button" class="btn-icon-sq" title="Mois suivant">▶</button>
      </div>
    `;
  } else {
    const yearOpts = data.availableYears.map((y) =>
      `<option value="${esc(y)}" ${y === state.reportYear ? 'selected' : ''}>${esc(y)}</option>`
    ).join('');
    periodPickerHtml = `
      <div class="date-controls">
        <button id="rep-prev-btn" type="button" class="btn-icon-sq" title="Année précédente">◀</button>
        <select id="rep-year-select" class="date-input">${yearOpts}</select>
        <button id="rep-next-btn" type="button" class="btn-icon-sq" title="Année suivante">▶</button>
      </div>
    `;
  }

  const classFilterHtml = data.isAdmin
    ? `
      <div class="class-pills report-class-pills">
        <button type="button" class="class-pill ${data.classFilter === 'ALL' ? 'active' : ''}" data-rep-class="ALL">Toutes</button>
        ${['1', '2', '3', '4', '5'].map((c) => `
          <button type="button" class="class-pill ${data.classFilter === c ? 'active' : ''}" data-rep-class="${c}">${c === '1' ? '1re' : c + 'e'}</button>
        `).join('')}
      </div>
    `
    : `<span class="badge-scope">${esc(classeLabel(data.classFilter))}</span>`;

  // KPIs
  const totalPassages = data.totalC1 + data.totalC2;
  const pctC1 = totalPassages > 0 ? Math.round((data.totalC1 / totalPassages) * 100) : 0;
  const pctC2 = totalPassages > 0 ? (100 - pctC1) : 0;
  const kpi2Value = state.reportPeriod === 'dimanche'
    ? String(data.sundayRowsAsc[0] ? data.sundayRowsAsc[0].unique : 0)
    : String(data.avgPerSunday).replace('.', ',');
  const kpi2Label = state.reportPeriod === 'dimanche' ? 'Présents uniques' : 'Moyenne / dimanche';
  const kpi2Sub = state.reportPeriod === 'dimanche'
    ? (data.sundayCount > 0 ? 'sur ce dimanche' : 'Aucun pointage')
    : (data.uniqueChildrenPeriod + ' uniques • ' + data.sundayCount + ' dim.');

  // Tableau récapitulatif par classe
  const colUniqueLabel = state.reportPeriod === 'dimanche' ? 'Uniques' : 'Moy./dim.';
  const classTableRowsHtml = data.classRows.map((r) => `
    <tr>
      <td><strong>${esc(classeLabel(r.classe))}</strong></td>
      <td>${r.inscrits} <span class="td-sub">(${r.filles}F / ${r.garcons}G)</span></td>
      <td>${r.c1Total}</td>
      <td>${r.c2Total}</td>
      <td><strong>${state.reportPeriod === 'dimanche' ? r.uniquePeriod : String(r.avgUnique).replace('.', ',')}</strong></td>
      <td><span class="rate-chip">${r.rate}%</span></td>
    </tr>
  `).join('');

  const totalRowHtml = data.classRows.length > 1
    ? `
      <tr class="table-total-row">
        <td><strong>Total ECODIM</strong></td>
        <td><strong>${data.activeEnfants.length}</strong> <span class="td-sub">(${data.gender.filles}F / ${data.gender.garcons}G)</span></td>
        <td><strong>${data.totalC1}</strong></td>
        <td><strong>${data.totalC2}</strong></td>
        <td><strong>${state.reportPeriod === 'dimanche' ? data.uniqueChildrenPeriod : String(data.avgPerSunday).replace('.', ',')}</strong></td>
        <td><strong>${data.avgRate}%</strong></td>
      </tr>
    `
    : '';

  // Détail par dimanche
  const sundayTableHtml = data.sundayRowsDesc.length === 0
    ? '<div class="empty-state">Aucun pointage enregistré pour cette période.</div>'
    : `
      <div class="table-scroll">
        <table class="report-table">
          <thead>
            <tr>
              <th>Dimanche</th>
              <th>1er culte</th>
              <th>2e culte</th>
              <th>Uniques</th>
              <th>F / G</th>
              <th>Taux</th>
            </tr>
          </thead>
          <tbody>
            ${data.sundayRowsDesc.map((r) => `
              <tr>
                <td><strong>${esc(formatDateFR(r.date))}</strong></td>
                <td>${r.c1}</td>
                <td>${r.c2}</td>
                <td><strong>${r.unique}</strong></td>
                <td>${r.filles}F / ${r.garcons}G</td>
                <td><span class="rate-chip">${r.rate}%</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

  // Répartition Filles / Garçons
  const totalGender = data.gender.filles + data.gender.garcons;
  const pctF = totalGender > 0 ? Math.round((data.gender.filles / totalGender) * 100) : 0;
  const pctG = totalGender > 0 ? (100 - pctF) : 0;

  // Répartition par quartier (Top 8 + Autres)
  let topQuartiers = data.quartierRows.slice(0, 8);
  if (data.quartierRows.length > 8) {
    const restCount = data.quartierRows.slice(8).reduce((acc, q) => acc + q.count, 0);
    const restPct = data.activeEnfants.length > 0 ? Math.round((restCount / data.activeEnfants.length) * 100) : 0;
    topQuartiers.push({ name: 'Autres quartiers', count: restCount, pct: restPct });
  }
  const maxQ = Math.max(1, ...topQuartiers.map((q) => q.count));
  const quartiersHtml = topQuartiers.length === 0
    ? '<div class="empty-state">Aucun enfant inscrit dans ce périmètre.</div>'
    : `<div class="hbar-list">
        ${topQuartiers.map((q) => `
          <div class="hbar-row">
            <div class="hbar-head">
              <span class="hbar-name">${esc(q.name)}</span>
              <span class="hbar-val"><strong>${q.count}</strong> (${q.pct}%)</span>
            </div>
            <div class="hbar-track">
              <div class="hbar-fill" style="width:${Math.max(4, Math.round((q.count / maxQ) * 100))}%;"></div>
            </div>
          </div>
        `).join('')}
      </div>`;

  // Anniversaires du mois
  const birthdaysHtml = data.birthdays.length === 0
    ? `<div class="empty-state">Aucun anniversaire renseigné pour le mois de ${esc(data.birthdayMonthName)}.</div>`
    : `<div class="birthday-list">
        ${data.birthdays.map((b) => {
          const e = b.enfant;
          const dayStr = String(b.day).padStart(2, '0');
          const ageTxt = b.age && b.age > 0 && b.age < 30 ? (b.age + ' ans') : '';
          return `
            <div class="birthday-row">
              <div class="birthday-date-pill">${esc(dayStr)} ${esc(data.birthdayMonthName.slice(0, 4))}.</div>
              <div class="birthday-info">
                <div class="birthday-name">${esc(fullName(e))}</div>
                <div class="birthday-meta">${esc(classeLabel(e.Classe))}${ageTxt ? ' • ' + esc(ageTxt) : ''}${e.Quartier ? ' • ' + esc(e.Quartier) : ''}</div>
              </div>
              <button type="button" class="btn btn-outline btn-xs no-print" data-rep-edit-child="${esc(e.ID)}">Fiche</button>
            </div>
          `;
        }).join('')}
      </div>`;

  $('view-container').innerHTML = `
    <!-- En-tête réservé à l'impression / PDF -->
    <div class="print-report-header">
      <div class="print-header-brand">
        <strong>${esc(brandTitle)}</strong>
        <span>ECC 3ᵉ CBCA — École de Dimanche</span>
      </div>
      <div class="print-header-meta">
        <div><strong>Bilan de fréquentation :</strong> ${esc(perLabel)}</div>
        <div><strong>Périmètre :</strong> ${esc(scopeLabel)}</div>
        <div>Édité le ${esc(todayLabel)} par ${esc(state.session.moniteur)}</div>
      </div>
    </div>

    <div class="card report-toolbar-card no-print">
      <div class="report-header-row">
        <div>
          <h3 style="margin:0;">Bilans &amp; Statistiques</h3>
          <p class="card-subtitle" style="margin:4px 0 0;">${esc(perLabel)} • ${esc(scopeLabel)}</p>
        </div>
        <div class="report-actions-row">
          <button id="rep-print-btn" type="button" class="btn btn-accent btn-sm">Imprimer / PDF</button>
        </div>
      </div>

      <div class="report-filters-bar">
        <div class="sub-tabs report-period-tabs" role="tablist">
          <button type="button" class="sub-tab ${state.reportPeriod === 'dimanche' ? 'active' : ''}" data-rep-period="dimanche">Ce dimanche</button>
          <button type="button" class="sub-tab ${state.reportPeriod === 'mois' ? 'active' : ''}" data-rep-period="mois">Ce mois</button>
          <button type="button" class="sub-tab ${state.reportPeriod === 'annee' ? 'active' : ''}" data-rep-period="annee">Cette année</button>
        </div>
        ${periodPickerHtml}
      </div>

      <div class="report-secondary-bar">
        ${classFilterHtml}
        <div class="export-btn-group">
          <button id="rep-csv-inscrits" type="button" class="btn btn-outline btn-xs">CSV Inscrits</button>
          <button id="rep-csv-presences" type="button" class="btn btn-outline btn-xs">CSV Présences</button>
          <button id="rep-csv-recap" type="button" class="btn btn-outline btn-xs">CSV Bilan</button>
        </div>
      </div>
    </div>

    <div class="kpi-grid report-kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Enfants inscrits</div>
        <div class="kpi-value">${data.activeEnfants.length}</div>
        <div class="kpi-sub">${data.gender.filles} filles • ${data.gender.garcons} garçons</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(kpi2Label)}</div>
        <div class="kpi-value">${esc(kpi2Value)}</div>
        <div class="kpi-sub">${esc(kpi2Sub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">1er / 2e culte</div>
        <div class="kpi-value">${data.totalC1} / ${data.totalC2}</div>
        <div class="kpi-sub">${totalPassages > 0 ? pctC1 + '% (1er) • ' + pctC2 + '% (2e)' : 'Aucun passage'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Taux moyen</div>
        <div class="kpi-value">${data.avgRate}%</div>
        <div class="kpi-sub">${totalPassages} passage(s) pointé(s)</div>
      </div>
    </div>

    <div class="card report-section">
      <h3>Récapitulatif par classe</h3>
      <div class="table-scroll">
        <table class="report-table">
          <thead>
            <tr>
              <th>Classe</th>
              <th>Inscrits (F / G)</th>
              <th>1er culte</th>
              <th>2e culte</th>
              <th>${esc(colUniqueLabel)}</th>
              <th>Taux</th>
            </tr>
          </thead>
          <tbody>
            ${classTableRowsHtml}
            ${totalRowHtml}
          </tbody>
        </table>
      </div>
    </div>

    <div class="report-charts-grid">
      <div class="card report-section">
        <h3>Comparatif 1er culte / 2e culte</h3>
        <p class="card-subtitle">${data.classFilter === 'ALL' ? 'Passages cumulés par classe sur la période.' : 'Passages par dimanche pour ' + esc(classeLabel(data.classFilter)) + '.'}</p>
        ${buildCulteComparisonSvg(data)}
      </div>
      <div class="card report-section">
        <h3>Évolution de la fréquentation</h3>
        <p class="card-subtitle">${state.reportPeriod === 'dimanche' ? 'Tendance sur les 8 derniers dimanches pointés.' : 'Présents uniques par dimanche sur la période.'}</p>
        ${buildTrendSvg(data)}
      </div>
    </div>

    <div class="card report-section">
      <h3>Détail par dimanche</h3>
      ${sundayTableHtml}
    </div>

    <div class="report-two-col">
      <div class="card report-section">
        <h3>Répartition Filles / Garçons &amp; Quartiers</h3>
        <div class="gender-bar-box">
          <div class="gender-bar-head">
            <span>Filles : <strong>${data.gender.filles}</strong> (${pctF}%)</span>
            <span>Garçons : <strong>${data.gender.garcons}</strong> (${pctG}%)</span>
          </div>
          <div class="gender-bar-track">
            <div class="gender-bar-f" style="width:${pctF}%;"></div>
            <div class="gender-bar-g" style="width:${pctG}%;"></div>
          </div>
        </div>
        <h4 class="report-subhead">Quartiers des enfants actifs</h4>
        ${quartiersHtml}
      </div>

      <div class="card report-section">
        <h3>Anniversaires — ${esc(data.birthdayMonthName)}</h3>
        <p class="card-subtitle">${data.birthdays.length} enfant(s) avec date de naissance enregistrée ce mois-ci.</p>
        ${birthdaysHtml}
      </div>
    </div>
  `;

  bindReportsEvents(data);
}

function bindReportsEvents(data) {
  document.querySelectorAll('[data-rep-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.reportPeriod = btn.dataset.repPeriod;
      renderReportsView();
    });
  });

  document.querySelectorAll('[data-rep-class]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.reportClassFilter = btn.dataset.repClass;
      renderReportsView();
    });
  });

  const prevBtn = $('rep-prev-btn');
  const nextBtn = $('rep-next-btn');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (state.reportPeriod === 'dimanche') state.reportDate = shiftDays(state.reportDate, -7);
      else if (state.reportPeriod === 'mois') state.reportMonth = shiftMonthYM(state.reportMonth, -1);
      else state.reportYear = String((parseInt(state.reportYear, 10) || new Date().getFullYear()) - 1);
      renderReportsView();
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (state.reportPeriod === 'dimanche') state.reportDate = shiftDays(state.reportDate, 7);
      else if (state.reportPeriod === 'mois') state.reportMonth = shiftMonthYM(state.reportMonth, 1);
      else state.reportYear = String((parseInt(state.reportYear, 10) || new Date().getFullYear()) + 1);
      renderReportsView();
    });
  }

  const dateInp = $('rep-date-input');
  if (dateInp) {
    dateInp.addEventListener('change', () => {
      if (dateInp.value) {
        state.reportDate = dateInp.value;
        renderReportsView();
      }
    });
  }
  const monthInp = $('rep-month-input');
  if (monthInp) {
    monthInp.addEventListener('change', () => {
      if (monthInp.value) {
        state.reportMonth = monthInp.value;
        renderReportsView();
      }
    });
  }
  const yearSel = $('rep-year-select');
  if (yearSel) {
    yearSel.addEventListener('change', () => {
      if (yearSel.value) {
        state.reportYear = yearSel.value;
        renderReportsView();
      }
    });
  }

  const printBtn = $('rep-print-btn');
  if (printBtn) printBtn.addEventListener('click', () => window.print());

  const csvIns = $('rep-csv-inscrits');
  if (csvIns) csvIns.addEventListener('click', () => exportInscritsCsv(data));
  const csvPre = $('rep-csv-presences');
  if (csvPre) csvPre.addEventListener('click', () => exportPresencesCsv(data));
  const csvRec = $('rep-csv-recap');
  if (csvRec) csvRec.addEventListener('click', () => exportRecapCsv(data));

  document.querySelectorAll('[data-rep-edit-child]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openChildModal({ childId: btn.dataset.repEditChild });
    });
  });
}

/* ---------- Module Administration complète (Étape 6) ---------- */

const ADMIN_PIN_META = [
  { key: 'PIN_RESPONSABLE', label: 'Responsable (Accès complet)' },
  { key: 'PIN_CLASSE_1', label: 'Moniteurs — 1re Classe' },
  { key: 'PIN_CLASSE_2', label: 'Moniteurs — 2e Classe' },
  { key: 'PIN_CLASSE_3', label: 'Moniteurs — 3e Classe' },
  { key: 'PIN_CLASSE_4', label: 'Moniteurs — 4e Classe' },
  { key: 'PIN_CLASSE_5', label: 'Moniteurs — 5e Classe' }
];

function renderAdminView() {
  if (!state.session || state.session.role !== 'RESPONSABLE') {
    return renderHome();
  }

  let bodyHtml = '';
  if (state.adminSubTab === 'params') bodyHtml = buildAdminParamsHtml();
  else if (state.adminSubTab === 'promote') bodyHtml = buildAdminPromoteHtml();
  else if (state.adminSubTab === 'archives') bodyHtml = buildAdminArchivesHtml();
  else bodyHtml = buildAdminSystemHtml();

  $('view-container').innerHTML = `
    <div class="card">
      <div class="admin-head-row">
        <div>
          <h3 style="margin:0;">Administration</h3>
          <p class="card-subtitle" style="margin:4px 0 0;">Réservé au Responsable — paramètres, codes PIN, passage de classe et archives.</p>
        </div>
      </div>
      <div class="sub-tabs admin-sub-tabs" role="tablist">
        <button type="button" class="sub-tab ${state.adminSubTab === 'params' ? 'active' : ''}" data-admin-tab="params">Paramètres &amp; PINs</button>
        <button type="button" class="sub-tab ${state.adminSubTab === 'promote' ? 'active' : ''}" data-admin-tab="promote">Passage de classe</button>
        <button type="button" class="sub-tab ${state.adminSubTab === 'archives' ? 'active' : ''}" data-admin-tab="archives">Archives &amp; Fiches</button>
        <button type="button" class="sub-tab ${state.adminSubTab === 'system' ? 'active' : ''}" data-admin-tab="system">Système</button>
      </div>
    </div>

    ${bodyHtml}
  `;

  bindAdminEvents();
}

function buildAdminParamsHtml() {
  const th = getAlertThresholds();
  const nomEcodim = state.config.nomEcodim || 'ECODIM, Paroisse de Limete';
  const pins = state.pins || {};
  const hasPins = Object.keys(pins).length > 0;
  const inputType = state.adminShowPins ? 'text' : 'password';

  const offlineNotice = !navigator.onLine
    ? '<div class="alert-box alert-warn" style="margin-bottom:14px;">Vous êtes hors ligne. Une connexion internet est requise pour enregistrer les paramètres sur le serveur.</div>'
    : '';

  const loadPinsNotice = !hasPins
    ? `<div class="alert-box alert-warn" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
         <span>Les codes PIN actuels ne sont pas encore chargés localement.</span>
         <button id="admin-load-pins-btn" type="button" class="btn btn-outline btn-xs">Charger depuis le serveur</button>
       </div>`
    : '';

  const pinInputsHtml = ADMIN_PIN_META.map((pm) => {
    const val = pins[pm.key] !== undefined ? String(pins[pm.key]) : '';
    return `
      <div class="form-group">
        <label for="cfg-${pm.key}">${esc(pm.label)}</label>
        <input id="cfg-${pm.key}" name="${pm.key}" type="${inputType}" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" value="${esc(val)}" placeholder="4 à 8 chiffres" ${hasPins ? 'required' : ''}>
      </div>
    `;
  }).join('');

  return `
    <div class="card">
      ${offlineNotice}
      ${loadPinsNotice}
      <form id="admin-config-form" autocomplete="off">
        <h4 class="admin-section-title">Identité &amp; Seuils d’alerte</h4>
        <div class="form-group">
          <label for="cfg-NOM_ECODIM">Nom de l’ECODIM (en-tête &amp; messages)</label>
          <input id="cfg-NOM_ECODIM" type="text" value="${esc(nomEcodim)}" required>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="cfg-SEUIL_ALERTE_ORANGE">Seuil Alerte Orange (dimanches d’absence)</label>
            <input id="cfg-SEUIL_ALERTE_ORANGE" type="number" min="1" max="10" value="${th.orange}" required>
          </div>
          <div class="form-group">
            <label for="cfg-SEUIL_ALERTE_ROUGE">Seuil Alerte Rouge (dimanches d’absence)</label>
            <input id="cfg-SEUIL_ALERTE_ROUGE" type="number" min="2" max="15" value="${th.rouge}" required>
          </div>
        </div>

        <hr class="admin-divider">

        <div class="admin-pin-header">
          <div>
            <h4 class="admin-section-title" style="margin:0;">Codes PIN d’accès</h4>
            <p class="card-subtitle" style="margin:3px 0 0;">4 à 8 chiffres par accès. Chaque classe et le Responsable doivent avoir un PIN distinct.</p>
          </div>
          <button id="admin-toggle-pins-btn" type="button" class="btn btn-outline btn-xs">${state.adminShowPins ? 'Masquer les PINs' : 'Afficher les PINs'}</button>
        </div>

        <div class="admin-pins-grid">
          ${pinInputsHtml}
        </div>

        <div id="admin-config-msg" class="alert-box hidden"></div>

        <div class="admin-form-footer">
          <button id="admin-save-config-btn" type="submit" class="btn btn-accent">Enregistrer les paramètres</button>
        </div>
      </form>
    </div>
  `;
}

function buildAdminPromoteHtml() {
  const srcClass = String(state.promoteSourceClass || '1');
  const tgtClass = String(state.promoteTargetClass || (srcClass === '5' ? '5' : String(Number(srcClass) + 1)));
  const q = normalizeText(state.promoteSearchQuery || '');

  const classEnfants = getActiveEnfants(srcClass)
    .filter((e) => !q || matchesSearch(e, q))
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'fr'));

  const selectedCount = classEnfants.filter((e) => state.promoteSelectedIds[e.ID]).length;

  // Comptage global pour montée fin d'année (1->2, 2->3, 3->4, 4->5)
  const c1 = getActiveEnfants('1').length;
  const c2 = getActiveEnfants('2').length;
  const c3 = getActiveEnfants('3').length;
  const c4 = getActiveEnfants('4').length;
  const c5 = getActiveEnfants('5').length;
  const totalAutoPromote = c1 + c2 + c3 + c4;

  const fifthClassNotice = srcClass === '5'
    ? `<div class="alert-box alert-warn" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
         <span>La 5e classe est la dernière classe de l’ECODIM. Pour les grands qui quittent l’ECODIM, utilisez l’archivage afin de conserver leur historique.</span>
         <button id="admin-goto-archive-c5" type="button" class="btn btn-outline btn-xs">Archiver des élèves de 5e</button>
       </div>`
    : '';

  const listHtml = classEnfants.length === 0
    ? '<div class="empty-state">Aucun enfant actif trouvé dans cette classe.</div>'
    : `<div class="promote-list">
        ${classEnfants.map((e) => {
          const checked = Boolean(state.promoteSelectedIds[e.ID]);
          const ageInfo = e.Annee_Naissance ? ('Né(e) en ' + e.Annee_Naissance) : '';
          return `
            <label class="promote-item ${checked ? 'is-checked' : ''}">
              <input type="checkbox" class="promote-cb" data-promote-id="${esc(e.ID)}" ${checked ? 'checked' : ''}>
              <div class="promote-item-body">
                <div class="promote-item-name">${esc(fullName(e))}</div>
                <div class="promote-item-meta">${esc(e.Sexe === 'F' ? 'Fille' : 'Garçon')}${ageInfo ? ' • ' + esc(ageInfo) : ''} • ${esc(e.Culte_Habituel || '1er culte')}</div>
              </div>
              <span class="promote-arrow-tag">${esc(classeLabel(srcClass))} → ${esc(classeLabel(tgtClass))}</span>
            </label>
          `;
        }).join('')}
      </div>`;

  return `
    <div class="card">
      <div class="promote-bulk-banner">
        <div>
          <h4 class="admin-section-title" style="margin:0;">Passage groupé de fin d’année</h4>
          <p class="card-subtitle" style="margin:4px 0 0;">
            Fait monter automatiquement tous les enfants actifs d’une classe :
            1re→2e (<strong>${c1}</strong>), 2e→3e (<strong>${c2}</strong>), 3e→4e (<strong>${c3}</strong>), 4e→5e (<strong>${c4}</strong>).
            Les <strong>${c5}</strong> enfant(s) de 5e classe ne sont pas modifiés.
          </p>
        </div>
        <button id="admin-auto-promote-btn" type="button" class="btn btn-accent btn-sm" ${totalAutoPromote === 0 ? 'disabled' : ''}>
          Faire monter ${totalAutoPromote} enfant(s) (+1 classe)
        </button>
      </div>
    </div>

    <div class="card">
      <h4 class="admin-section-title">Transfert individuel ou par classe</h4>
      <p class="card-subtitle">Sélectionnez une classe source, cochez les enfants concernés et choisissez la classe de destination. Tout l’historique de présences est conservé.</p>
      ${fifthClassNotice}

      <div class="form-row">
        <div class="form-group">
          <label for="promote-source-sel">Classe actuelle</label>
          <select id="promote-source-sel">
            ${['1', '2', '3', '4', '5'].map((c) => `<option value="${c}" ${c === srcClass ? 'selected' : ''}>${esc(classeLabel(c))} (${getActiveEnfants(c).length})</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="promote-target-sel">Nouvelle classe</label>
          <select id="promote-target-sel">
            ${['1', '2', '3', '4', '5'].map((c) => `<option value="${c}" ${c === tgtClass ? 'selected' : ''}>${esc(classeLabel(c))}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="promote-controls-bar">
        <input id="promote-search" type="search" class="search-input" placeholder="Filtrer par nom..." value="${esc(state.promoteSearchQuery || '')}">
        <div class="promote-select-btns">
          <button id="promote-select-all" type="button" class="btn btn-outline btn-xs">Tout cocher</button>
          <button id="promote-select-none" type="button" class="btn btn-outline btn-xs">Tout décocher</button>
        </div>
      </div>

      ${listHtml}

      <div id="admin-promote-msg" class="alert-box hidden"></div>

      <div class="admin-form-footer" style="margin-top:14px;">
        <button id="promote-apply-btn" type="button" class="btn btn-accent" ${selectedCount === 0 || srcClass === tgtClass ? 'disabled' : ''}>
          Transférer ${selectedCount} enfant(s) vers ${esc(classeLabel(tgtClass))}
        </button>
      </div>
    </div>
  `;
}

function buildAdminArchivesHtml() {
  const actifsCount = state.enfants.filter((e) => e.Statut === 'Actif' || (!e.Statut && e.Statut !== 'FUSIONNE')).length;
  const archivesCount = state.enfants.filter((e) => e.Statut === 'Archive').length;
  const supprimesCount = state.enfants.filter((e) => e.Statut === 'Supprime').length;
  const fusionnesCount = state.enfants.filter((e) => e.Statut === 'FUSIONNE').length;

  const stFilter = state.archiveStatusFilter || 'Archive';
  const clFilter = state.archiveClassFilter || 'ALL';
  const q = normalizeText(state.archiveSearchQuery || '');

  const filtered = state.enfants
    .filter((e) => {
      if (e.Statut === 'FUSIONNE') return false;
      if (stFilter !== 'ALL' && e.Statut !== stFilter) return false;
      if (clFilter !== 'ALL' && String(e.Classe) !== String(clFilter)) return false;
      if (q && !matchesSearch(e, q)) return false;
      return true;
    })
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'fr'));

  const listHtml = filtered.length === 0
    ? '<div class="empty-state">Aucune fiche trouvée pour ces filtres.</div>'
    : `<div class="archive-list">
        ${filtered.slice(0, 120).map((e) => {
          const presCount = countChildPresences(e.ID);
          let badgeClass = 'status-badge-actif';
          let badgeLabel = 'Actif';
          if (e.Statut === 'Archive') { badgeClass = 'status-badge-archive'; badgeLabel = 'Archivé'; }
          else if (e.Statut === 'Supprime') { badgeClass = 'status-badge-supprime'; badgeLabel = 'Supprimé'; }

          let actionsHtml = '';
          if (e.Statut === 'Actif') {
            actionsHtml = `
              <button type="button" class="btn btn-outline btn-xs" data-archive-action="Archive" data-child-id="${esc(e.ID)}">Archiver</button>
              <button type="button" class="btn btn-danger-outline btn-xs" data-archive-action="Supprime" data-child-id="${esc(e.ID)}">Supprimer</button>
            `;
          } else if (e.Statut === 'Archive') {
            actionsHtml = `
              <button type="button" class="btn btn-accent btn-xs" data-archive-action="Actif" data-child-id="${esc(e.ID)}">Restaurer</button>
              <button type="button" class="btn btn-danger-outline btn-xs" data-archive-action="Supprime" data-child-id="${esc(e.ID)}">Supprimer</button>
            `;
          } else {
            actionsHtml = `
              <button type="button" class="btn btn-accent btn-xs" data-archive-action="Actif" data-child-id="${esc(e.ID)}">Restaurer</button>
              <button type="button" class="btn btn-outline btn-xs" data-archive-action="Archive" data-child-id="${esc(e.ID)}">Archiver</button>
            `;
          }

          return `
            <div class="archive-row">
              <div class="archive-row-main">
                <div class="archive-row-title">
                  <strong>${esc(fullName(e))}</strong>
                  <span class="archive-status-badge ${badgeClass}">${badgeLabel}</span>
                </div>
                <div class="archive-row-meta">
                  ${esc(classeLabel(e.Classe))} • ${presCount} présence(s)${e.Noms_Tuteur ? ' • Tuteur : ' + esc(e.Noms_Tuteur) : ''}${e.Tel_Tuteur ? ' (' + esc(e.Tel_Tuteur) + ')' : ''}
                </div>
              </div>
              <div class="archive-row-actions">
                ${actionsHtml}
              </div>
            </div>
          `;
        }).join('')}
        ${filtered.length > 120 ? `<div class="card-subtitle" style="text-align:center;margin-top:8px;">Affichage limité aux 120 premières fiches (${filtered.length} résultats). Utilisez la recherche pour affiner.</div>` : ''}
      </div>`;

  return `
    <div class="kpi-grid report-kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Fiches actives</div>
        <div class="kpi-value">${actifsCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Archivées</div>
        <div class="kpi-value">${archivesCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Supprimées</div>
        <div class="kpi-value">${supprimesCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Fusionnées</div>
        <div class="kpi-value">${fusionnesCount}</div>
      </div>
    </div>

    <div class="card">
      <h4 class="admin-section-title">Gestion des archives et fiches inactives</h4>
      <p class="card-subtitle">L’archivage et la suppression sont réversibles : aucune donnée n’est effacée définitivement de Google Sheets.</p>

      <div class="archive-filters-bar">
        <div class="filter-chips">
          <button type="button" class="filter-chip ${stFilter === 'Archive' ? 'active' : ''}" data-arch-status="Archive">Archivés (${archivesCount})</button>
          <button type="button" class="filter-chip ${stFilter === 'Supprime' ? 'active' : ''}" data-arch-status="Supprime">Supprimés (${supprimesCount})</button>
          <button type="button" class="filter-chip ${stFilter === 'Actif' ? 'active' : ''}" data-arch-status="Actif">Actifs (${actifsCount})</button>
          <button type="button" class="filter-chip ${stFilter === 'ALL' ? 'active' : ''}" data-arch-status="ALL">Tous</button>
        </div>

        <div class="archive-search-row">
          <select id="arch-class-sel" class="date-input">
            <option value="ALL" ${clFilter === 'ALL' ? 'selected' : ''}>Toutes classes</option>
            ${['1', '2', '3', '4', '5'].map((c) => `<option value="${c}" ${clFilter === c ? 'selected' : ''}>${esc(classeLabel(c))}</option>`).join('')}
          </select>
          <input id="arch-search-input" type="search" class="search-input" placeholder="Rechercher un enfant..." value="${esc(state.archiveSearchQuery || '')}">
        </div>
      </div>

      ${listHtml}
    </div>
  `;
}

function buildAdminSystemHtml() {
  const erroredOps = state.outbox.filter((op) => op.lastError);
  const outboxWarningHtml = erroredOps.length > 0
    ? `<div class="alert-box alert-warn" style="margin-top:14px;">
         <strong>${erroredOps.length} opération(s) en attente avec erreur :</strong><br>
         ${erroredOps.slice(0, 3).map((op) => esc(op.type + ' : ' + op.lastError)).join('<br>')}
       </div>`
    : '';

  const activeCount = getAllActiveEnfants().length;
  const activePresCount = state.presences.filter((p) => String(p.Annule || '').toUpperCase() !== 'OUI').length;

  return `
    <div class="card">
      <h4 class="admin-section-title">État du système</h4>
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
          <span>Base locale</span>
          <strong>${activeCount} enfants actifs • ${activePresCount} présences • ${state.suivis.length} suivis</strong>
        </div>
        <div class="status-row">
          <span>Saisies en attente</span>
          <strong>${state.outbox.length}</strong>
        </div>
        <div class="status-row">
          <span>Dernière synchronisation</span>
          <strong>${esc(formatDateTime(state.lastSync))}</strong>
        </div>
      </div>
      ${outboxWarningHtml}
      <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:8px;">
        <button id="admin-ping-btn" type="button" class="btn btn-outline btn-sm">Tester la connexion au serveur</button>
        <button id="admin-sync-btn" type="button" class="btn btn-accent btn-sm">Forcer la synchronisation</button>
      </div>
      <div id="admin-ping-result" class="alert-box hidden"></div>
    </div>
  `;
}

async function handleAdminConfigSubmit(e) {
  e.preventDefault();
  const msgEl = $('admin-config-msg');
  const setMsg = (txt, isErr) => {
    if (!msgEl) return;
    msgEl.textContent = txt;
    msgEl.className = 'alert-box ' + (isErr ? 'alert-error' : 'alert-ok');
  };

  if (!navigator.onLine) {
    return setMsg('Connexion internet requise pour enregistrer les paramètres.', true);
  }

  const nomEcodim = ($('cfg-NOM_ECODIM').value || '').trim();
  const orange = parseInt($('cfg-SEUIL_ALERTE_ORANGE').value, 10);
  const rouge = parseInt($('cfg-SEUIL_ALERTE_ROUGE').value, 10);

  if (!nomEcodim) return setMsg('Le nom de l’ECODIM est obligatoire.', true);
  if (!orange || orange < 1 || orange > 10) return setMsg('Le seuil Orange doit être compris entre 1 et 10.', true);
  if (!rouge || rouge <= orange || rouge > 15) return setMsg('Le seuil Rouge doit être strictement supérieur au seuil Orange (max 15).', true);

  const updates = {
    NOM_ECODIM: nomEcodim,
    SEUIL_ALERTE_ORANGE: String(orange),
    SEUIL_ALERTE_ROUGE: String(rouge)
  };

  const seenPins = {};
  for (const pm of ADMIN_PIN_META) {
    const inp = $('cfg-' + pm.key);
    const val = inp ? inp.value.trim() : '';
    if (val !== '' || (state.pins && state.pins[pm.key])) {
      if (!/^\d{4,8}$/.test(val)) {
        return setMsg('Le code ' + pm.label + ' doit contenir entre 4 et 8 chiffres.', true);
      }
      if (seenPins[val]) {
        return setMsg('Deux accès ne peuvent pas partager le même code PIN (' + val + ').', true);
      }
      seenPins[val] = pm.key;
      updates[pm.key] = val;
    }
  }

  const saveBtn = $('admin-save-config-btn');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Enregistrement...';

  try {
    const res = await apiPost({
      action: 'updateConfig',
      pin: state.session.pin,
      moniteur: state.session.moniteur,
      updates
    });
    if (!res || !res.ok) {
      setMsg((res && res.message) ? res.message : 'Erreur lors de la mise à jour.', true);
      return;
    }

    if (res.config) {
      state.config = res.config;
      await dbPut('meta', { key: 'config', value: state.config });
      updateHeaderBranding();
    }
    if (res.pins) {
      state.pins = res.pins;
      await dbPut('meta', { key: 'pins', value: state.pins });
      const newRespPin = String(res.pins.PIN_RESPONSABLE || '').trim();
      if (newRespPin && newRespPin !== state.session.pin) {
        const newHash = await hashPin(newRespPin);
        state.session.pin = newRespPin;
        state.session.pinHash = newHash;
        state.lastAccount = Object.assign({}, state.session);
        await dbPut('meta', { key: 'session', value: state.session });
        await dbPut('meta', { key: 'lastAccount', value: state.lastAccount });
      }
    }
    updateAlertsNavBadge();
    setMsg('Paramètres et codes PIN enregistrés avec succès.', false);
    showToast('Paramètres mis à jour.');
  } catch (err) {
    setMsg('Impossible de joindre le serveur : ' + err.message, true);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Enregistrer les paramètres';
  }
}

async function executePromoteClasses(mappings, triggerBtn) {
  if (!navigator.onLine) {
    showToast('Connexion internet requise pour transférer des classes.');
    return;
  }
  if (!mappings || mappings.length === 0) return;

  const origText = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Transfert en cours...';
  }

  try {
    const res = await apiPost({
      action: 'promoteClasses',
      pin: state.session.pin,
      moniteur: state.session.moniteur,
      mappings
    });
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Erreur lors du transfert.', 4500);
      return;
    }

    const mapById = {};
    mappings.forEach((m) => { mapById[m.id] = String(m.nouvelleClasse); });
    const nowIso = new Date().toISOString();
    for (const e of state.enfants) {
      if (mapById[e.ID]) {
        e.Classe = mapById[e.ID];
        e.Maj_Le = nowIso;
        await dbPut('enfants', e);
      }
    }

    state.promoteSelectedIds = {};
    showToast((res.updated || mappings.length) + ' enfant(s) transféré(s) avec succès.');
    renderAdminView();
    syncAll(true);
  } catch (err) {
    showToast('Erreur réseau : ' + err.message, 4500);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText;
    }
  }
}

async function executeArchiveEnfant(childId, newStatut, triggerBtn) {
  if (!navigator.onLine) {
    showToast('Connexion internet requise pour modifier le statut d’une fiche.');
    return;
  }
  const child = state.enfants.find((e) => e.ID === childId);
  const childLabel = child ? fullName(child) : childId;

  if (newStatut === 'Supprime') {
    const ok = window.confirm('Marquer la fiche de « ' + childLabel + ' » comme supprimée ? (Vous pourrez toujours la restaurer plus tard.)');
    if (!ok) return;
  }

  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await apiPost({
      action: 'archiveEnfant',
      pin: state.session.pin,
      moniteur: state.session.moniteur,
      id: childId,
      statut: newStatut
    });
    if (!res || !res.ok) {
      showToast((res && res.message) ? res.message : 'Impossible de modifier le statut.', 4500);
      return;
    }
    if (child) {
      child.Statut = newStatut;
      child.Maj_Le = new Date().toISOString();
      await dbPut('enfants', child);
    }
    updateAlertsNavBadge();
    updateDuplicatesNavBadge();
    const labelMap = { Actif: 'restaurée', Archive: 'archivée', Supprime: 'supprimée' };
    showToast('Fiche de ' + childLabel + ' ' + (labelMap[newStatut] || 'mise à jour') + '.');
    renderAdminView();
    syncAll(true);
  } catch (err) {
    showToast('Erreur réseau : ' + err.message, 4500);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function bindAdminEvents() {
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.adminSubTab = btn.dataset.adminTab;
      renderAdminView();
    });
  });

  // --- Onglet Paramètres & PINs ---
  const cfgForm = $('admin-config-form');
  if (cfgForm) cfgForm.addEventListener('submit', handleAdminConfigSubmit);

  const togglePinsBtn = $('admin-toggle-pins-btn');
  if (togglePinsBtn) {
    togglePinsBtn.addEventListener('click', () => {
      state.adminShowPins = !state.adminShowPins;
      ADMIN_PIN_META.forEach((pm) => {
        const inp = $('cfg-' + pm.key);
        if (inp) inp.type = state.adminShowPins ? 'text' : 'password';
      });
      togglePinsBtn.textContent = state.adminShowPins ? 'Masquer les PINs' : 'Afficher les PINs';
    });
  }

  const loadPinsBtn = $('admin-load-pins-btn');
  if (loadPinsBtn) {
    loadPinsBtn.addEventListener('click', async () => {
      await syncAll(false);
      renderAdminView();
    });
  }

  // --- Onglet Passage de classe ---
  const autoPromoteBtn = $('admin-auto-promote-btn');
  if (autoPromoteBtn) {
    autoPromoteBtn.addEventListener('click', () => {
      const mappings = [];
      ['1', '2', '3', '4'].forEach((c) => {
        const nextC = String(Number(c) + 1);
        getActiveEnfants(c).forEach((e) => {
          mappings.push({ id: e.ID, nouvelleClasse: nextC });
        });
      });
      if (mappings.length === 0) return;
      const ok = window.confirm(
        'Confirmer le passage groupé de fin d’année pour ' + mappings.length + ' enfant(s) (1re→2e, 2e→3e, 3e→4e, 4e→5e) ?\n\nLes élèves de 5e classe ne seront pas modifiés.'
      );
      if (ok) executePromoteClasses(mappings, autoPromoteBtn);
    });
  }

  const gotoC5Btn = $('admin-goto-archive-c5');
  if (gotoC5Btn) {
    gotoC5Btn.addEventListener('click', () => {
      state.adminSubTab = 'archives';
      state.archiveStatusFilter = 'Actif';
      state.archiveClassFilter = '5';
      state.archiveSearchQuery = '';
      renderAdminView();
    });
  }

  const srcSel = $('promote-source-sel');
  if (srcSel) {
    srcSel.addEventListener('change', () => {
      state.promoteSourceClass = srcSel.value;
      const num = Number(srcSel.value);
      state.promoteTargetClass = num < 5 ? String(num + 1) : '5';
      state.promoteSelectedIds = {};
      renderAdminView();
    });
  }

  const tgtSel = $('promote-target-sel');
  if (tgtSel) {
    tgtSel.addEventListener('change', () => {
      state.promoteTargetClass = tgtSel.value;
      renderAdminView();
    });
  }

  const promSearch = $('promote-search');
  if (promSearch) {
    promSearch.addEventListener('input', () => {
      state.promoteSearchQuery = promSearch.value;
      const pos = promSearch.selectionStart;
      renderAdminView();
      const el = $('promote-search');
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (_) {} }
    });
  }

  const selAllBtn = $('promote-select-all');
  if (selAllBtn) {
    selAllBtn.addEventListener('click', () => {
      const q = normalizeText(state.promoteSearchQuery || '');
      getActiveEnfants(state.promoteSourceClass)
        .filter((e) => !q || matchesSearch(e, q))
        .forEach((e) => { state.promoteSelectedIds[e.ID] = true; });
      renderAdminView();
    });
  }

  const selNoneBtn = $('promote-select-none');
  if (selNoneBtn) {
    selNoneBtn.addEventListener('click', () => {
      state.promoteSelectedIds = {};
      renderAdminView();
    });
  }

  document.querySelectorAll('.promote-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.promoteId;
      if (cb.checked) state.promoteSelectedIds[id] = true;
      else delete state.promoteSelectedIds[id];
      renderAdminView();
    });
  });

  const applyPromBtn = $('promote-apply-btn');
  if (applyPromBtn) {
    applyPromBtn.addEventListener('click', () => {
      const ids = Object.keys(state.promoteSelectedIds).filter((id) => state.promoteSelectedIds[id]);
      if (ids.length === 0) return;
      const tgt = state.promoteTargetClass;
      if (tgt === state.promoteSourceClass) {
        showToast('Choisissez une classe de destination différente.');
        return;
      }
      const ok = window.confirm('Transférer ' + ids.length + ' enfant(s) vers la ' + classeLabel(tgt) + ' ?');
      if (!ok) return;
      const mappings = ids.map((id) => ({ id, nouvelleClasse: tgt }));
      executePromoteClasses(mappings, applyPromBtn);
    });
  }

  // --- Onglet Archives & Fiches ---
  document.querySelectorAll('[data-arch-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.archiveStatusFilter = btn.dataset.archStatus;
      renderAdminView();
    });
  });

  const archClassSel = $('arch-class-sel');
  if (archClassSel) {
    archClassSel.addEventListener('change', () => {
      state.archiveClassFilter = archClassSel.value;
      renderAdminView();
    });
  }

  const archSearch = $('arch-search-input');
  if (archSearch) {
    archSearch.addEventListener('input', () => {
      state.archiveSearchQuery = archSearch.value;
      const pos = archSearch.selectionStart;
      renderAdminView();
      const el = $('arch-search-input');
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (_) {} }
    });
  }

  document.querySelectorAll('[data-archive-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      executeArchiveEnfant(btn.dataset.childId, btn.dataset.archiveAction, btn);
    });
  });

  // --- Onglet Système ---
  const pingBtn = $('admin-ping-btn');
  if (pingBtn) pingBtn.addEventListener('click', handleAdminPingTest);
  const syncBtn = $('admin-sync-btn');
  if (syncBtn) syncBtn.addEventListener('click', () => syncAll(false));
}

/* ---------- Module Doublons & Fusions (Étape 5) ---------- */

const MERGE_FIELDS_META = [
  { key: 'Nom', label: 'Nom', type: 'text' },
  { key: 'Postnom', label: 'Postnom', type: 'text' },
  { key: 'Prenom', label: 'Prénom', type: 'text' },
  { key: 'Sexe', label: 'Sexe', type: 'select', options: [{ v: 'F', l: 'Fille (F)' }, { v: 'M', l: 'Garçon (M)' }] },
  { key: 'Classe', label: 'Classe', type: 'select', options: [
    { v: '1', l: '1re Classe' }, { v: '2', l: '2e Classe' }, { v: '3', l: '3e Classe' },
    { v: '4', l: '4e Classe' }, { v: '5', l: '5e Classe' }
  ] },
  { key: 'Culte_Habituel', label: 'Culte habituel', type: 'select', options: [
    { v: '1er culte', l: '1er culte' }, { v: '2e culte', l: '2e culte' }
  ] },
  { key: 'Date_Naissance', label: 'Date de naissance', type: 'date' },
  { key: 'Annee_Naissance', label: 'Année de naissance', type: 'text' },
  { key: 'Noms_Tuteur', label: 'Parent / Tuteur', type: 'text' },
  { key: 'Tel_Tuteur', label: 'Tél. parent / tuteur', type: 'tel' },
  { key: 'Tel_Enfant', label: 'Tél. enfant', type: 'tel' },
  { key: 'Quartier', label: 'Quartier', type: 'text' },
  { key: 'Adresse', label: 'Adresse', type: 'text' },
  { key: 'Famille', label: 'Famille / Fratrie', type: 'text' }
];

function sanitizeFusion(raw) {
  const f = Object.assign({}, raw);
  f.Fusion_ID = String(f.Fusion_ID || '').trim();
  f.Date_Fusion = String(f.Date_Fusion || '').trim();
  f.Moniteur = String(f.Moniteur || '').trim();
  f.ID_Conserve = String(f.ID_Conserve || '').trim();
  f.ID_Fusionne = String(f.ID_Fusionne || '').trim();
  f.Statut = String(f.Statut || 'ACTIF').trim().toUpperCase();
  f.Annule_Le = String(f.Annule_Le || '').trim();
  f.Annule_Par = String(f.Annule_Par || '').trim();
  return f;
}

function getAllActiveEnfants() {
  return state.enfants
    .filter((e) => e.Statut !== 'FUSIONNE' && e.Statut !== 'Archive' && e.Statut !== 'Supprime')
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'fr', { sensitivity: 'base' }));
}

function dupPairKey(idA, idB) {
  return [String(idA || ''), String(idB || '')].sort().join('__');
}

function extractPhoneTail(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length < 8) return '';
  return digits.slice(-9);
}

function levenshteinDist(a, b) {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function strSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return Math.max(0, 1 - levenshteinDist(a, b) / maxLen);
}

function nameTokens(e) {
  const raw = [e.Nom, e.Postnom, e.Prenom].map(normalizeText).join(' ');
  return raw.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
}

function detectDuplicatePairs() {
  const list = getAllActiveEnfants();
  const pairs = [];
  const meta = list.map((e) => ({
    e,
    full: normalizeText([e.Nom, e.Postnom, e.Prenom].filter(Boolean).join(' ')),
    nom: normalizeText(e.Nom),
    prenom: normalizeText(e.Prenom),
    tokens: nameTokens(e),
    telT: extractPhoneTail(e.Tel_Tuteur),
    telE: extractPhoneTail(e.Tel_Enfant)
  }));

  for (let i = 0; i < meta.length; i++) {
    const a = meta[i];
    for (let j = i + 1; j < meta.length; j++) {
      const b = meta[j];
      const key = dupPairKey(a.e.ID, b.e.ID);
      if (state.ignoredDupPairs && state.ignoredDupPairs[key]) continue;

      let score = 0;
      const reasons = [];

      if (a.full && b.full && a.full === b.full) {
        score += 75;
        reasons.push('Nom complet identique');
      } else {
        let matchedTokens = 0;
        const used = new Set();
        a.tokens.forEach((ta) => {
          for (let k = 0; k < b.tokens.length; k++) {
            if (used.has(k)) continue;
            const tb = b.tokens[k];
            if (ta === tb || (ta.length >= 4 && tb.length >= 4 && levenshteinDist(ta, tb) <= 1)) {
              matchedTokens++;
              used.add(k);
              break;
            }
          }
        });

        const minTok = Math.min(a.tokens.length, b.tokens.length);
        if (minTok >= 2 && matchedTokens >= 2) {
          score += matchedTokens === Math.max(a.tokens.length, b.tokens.length) ? 65 : 50;
          reasons.push('Noms/prénoms très proches (ou inversés)');
        } else {
          const fullSim = strSimilarity(a.full, b.full);
          if (fullSim >= 0.82) {
            score += 55;
            reasons.push('Orthographe très proche');
          } else if (a.nom && b.nom && (a.nom === b.nom || (a.nom.length >= 5 && levenshteinDist(a.nom, b.nom) <= 1))) {
            if (a.prenom && b.prenom && strSimilarity(a.prenom, b.prenom) >= 0.72) {
              score += 50;
              reasons.push('Même nom + prénom proche');
            }
          }
        }
      }

      const sameTelTuteur = a.telT && b.telT && a.telT === b.telT;
      const sameTelEnfant = a.telE && b.telE && a.telE === b.telE;
      if (sameTelEnfant) {
        score += 45;
        reasons.push('Même tél. enfant');
      } else if (sameTelTuteur) {
        if (score >= 30 || (a.prenom && b.prenom && strSimilarity(a.prenom, b.prenom) >= 0.7)) {
          score += 30;
          reasons.push('Même tél. parent');
        }
      }

      if (score >= 45) {
        if (a.e.Classe && a.e.Classe === b.e.Classe) {
          score += 10;
          reasons.push('Même classe');
        }
        if (a.e.Sexe && b.e.Sexe && a.e.Sexe === b.e.Sexe) {
          score += 5;
        }
        pairs.push({
          key,
          a: a.e,
          b: b.e,
          score: Math.min(99, score),
          reasons
        });
      }
    }
  }

  return pairs.sort((x, y) => y.score - x.score);
}

function updateDuplicatesNavBadge() {
  if (!state.session) return;
  const n = detectDuplicatePairs().length;
  const topEl = $('nav-dups-badge-top');
  const botEl = $('nav-dups-badge-bot');
  if (topEl) {
    topEl.textContent = n > 99 ? '99+' : String(n);
    topEl.classList.toggle('hidden', n === 0);
  }
  if (botEl) {
    botEl.textContent = n > 99 ? '99+' : String(n);
    botEl.classList.toggle('hidden', n === 0);
  }
}

function countChildPresences(childId) {
  return state.presences.filter((p) => p.ID_Enfant === childId && p.Annule !== 'OUI').length;
}

function countChildSuivis(childId) {
  return state.suivis.filter((s) => s.ID_Enfant === childId).length;
}

function previewMergeStats(idKeep, idDrop) {
  const keepPres = state.presences.filter((p) => p.ID_Enfant === idKeep && p.Annule !== 'OUI');
  const dropPres = state.presences.filter((p) => p.ID_Enfant === idDrop && p.Annule !== 'OUI');
  const keepKeys = new Set(keepPres.map((p) => p.Date_Dimanche + '|' + p.Culte_Reel));

  let addedPres = 0;
  let dedupPres = 0;
  dropPres.forEach((p) => {
    const k = p.Date_Dimanche + '|' + p.Culte_Reel;
    if (keepKeys.has(k)) {
      dedupPres++;
    } else {
      keepKeys.add(k);
      addedPres++;
    }
  });

  const keepSuivis = countChildSuivis(idKeep);
  const dropSuivis = countChildSuivis(idDrop);
  return {
    keepPres: keepPres.length,
    addedPres,
    dedupPres,
    totalPres: keepPres.length + addedPres,
    dropSuivis,
    totalSuivis: keepSuivis + dropSuivis
  };
}

async function ignoreDuplicatePair(idA, idB) {
  const key = dupPairKey(idA, idB);
  state.ignoredDupPairs[key] = new Date().toISOString();
  await dbPut('meta', { key: 'ignoredDupPairs', value: state.ignoredDupPairs });
  updateDuplicatesNavBadge();
  renderDuplicatesView();
  showToast('Paire marquée comme distincte (masquée sur cet appareil).');
}

async function resetIgnoredDuplicatePairs() {
  state.ignoredDupPairs = {};
  await dbPut('meta', { key: 'ignoredDupPairs', value: {} });
  updateDuplicatesNavBadge();
  renderDuplicatesView();
  showToast('Toutes les paires ignorées ont été réaffichées.');
}

async function mergeDuplicatesRemote(idConserve, idFusionne, mergedFields) {
  if (!navigator.onLine) {
    return { ok: false, message: 'Connexion internet requise pour fusionner deux fiches.' };
  }
  if ((state.outbox || []).length > 0) {
    return { ok: false, message: 'Veuillez d’abord synchroniser les saisies en attente (↻ Sync).' };
  }
  if (/^TMP_/i.test(idConserve) || /^TMP_/i.test(idFusionne)) {
    return { ok: false, message: 'L’une des fiches n’est pas encore synchronisée. Appuyez sur ↻ Sync d’abord.' };
  }
  const res = await apiPost({
    action: 'mergeDuplicates',
    pin: state.session.pin,
    moniteur: state.session.moniteur,
    idConserve,
    idFusionne,
    mergedFields
  });
  if (res && res.ok) {
    await syncAll(true);
  }
  return res;
}

async function undoFusionRemote(fusionId) {
  if (!navigator.onLine) {
    return { ok: false, message: 'Connexion internet requise pour annuler une fusion.' };
  }
  if ((state.outbox || []).length > 0) {
    return { ok: false, message: 'Veuillez d’abord synchroniser les saisies en attente (↻ Sync).' };
  }
  const res = await apiPost({
    action: 'undoFusion',
    pin: state.session.pin,
    moniteur: state.session.moniteur,
    fusionId
  });
  if (res && res.ok) {
    await syncAll(true);
  }
  return res;
}

function openMergeModal(idA, idB) {
  const childA = state.enfants.find((e) => e.ID === idA);
  const childB = state.enfants.find((e) => e.ID === idB);
  if (!childA || !childB || childA.ID === childB.ID) {
    showToast('Sélectionnez deux fiches distinctes.');
    return;
  }

  const pA = countChildPresences(childA.ID);
  const pB = countChildPresences(childB.ID);
  const keepId = pB > pA ? childB.ID : childA.ID;
  const values = {};
  MERGE_FIELDS_META.forEach((f) => {
    const keepObj = keepId === childA.ID ? childA : childB;
    const dropObj = keepId === childA.ID ? childB : childA;
    values[f.key] = String(keepObj[f.key] || dropObj[f.key] || '').trim();
  });

  state.mergeDraft = { a: childA, b: childB, keepId, values };
  $('merge-error').classList.add('hidden');
  $('merge-modal').classList.remove('hidden');
  renderMergeModalBody();
}

function closeMergeModal() {
  $('merge-modal').classList.add('hidden');
  state.mergeDraft = null;
}

function renderMergeModalBody() {
  const d = state.mergeDraft;
  if (!d) return;
  const keep = d.keepId === d.a.ID ? d.a : d.b;
  const drop = d.keepId === d.a.ID ? d.b : d.a;
  const stats = previewMergeStats(keep.ID, drop.ID);

  $('merge-keep-selector').innerHTML = [d.a, d.b].map((c, idx) => {
    const isKeep = c.ID === d.keepId;
    const nbP = countChildPresences(c.ID);
    const nbS = countChildSuivis(c.ID);
    return `
      <label class="merge-keep-card ${isKeep ? 'is-keep' : ''}">
        <input type="radio" name="merge-keep-id" value="${esc(c.ID)}" ${isKeep ? 'checked' : ''}>
        <div>
          <span class="merge-keep-badge">${isKeep ? 'Fiche conservée' : 'Fiche fusionnée'}</span>
          <div class="dup-side-name">${esc(fullName(c))}</div>
          <div class="dup-side-meta">
            Fiche ${idx === 0 ? 'A' : 'B'} • ID ${esc(c.ID)}<br>
            ${esc(classeLabel(c.Classe))} • ${esc(c.Culte_Habituel || '—')}<br>
            ${nbP} présence${nbP > 1 ? 's' : ''} • ${nbS} suivi${nbS > 1 ? 's' : ''}
          </div>
        </div>
      </label>
    `;
  }).join('');

  $('merge-stats-preview').innerHTML = `
    <strong>Aperçu de la fusion :</strong> la fiche <strong>${esc(keep.ID)}</strong> sera conservée avec
    <strong>${stats.totalPres} présence(s)</strong> (+${stats.addedPres} transférée(s)${stats.dedupPres > 0 ? ', ' + stats.dedupPres + ' doublon(s) neutralisé(s)' : ''})
    et <strong>${stats.totalSuivis} suivi(s)</strong>. La fiche <strong>${esc(drop.ID)}</strong> passera au statut <em>FUSIONNE</em> (annulable par le Responsable).
  `;

  $('merge-fields-list').innerHTML = MERGE_FIELDS_META.map((f) => {
    const valA = String(d.a[f.key] || '').trim();
    const valB = String(d.b[f.key] || '').trim();
    const curVal = String(d.values[f.key] || '');
    const hasDiff = valA !== valB;

    let inputHtml = '';
    if (f.type === 'select') {
      inputHtml = `
        <select class="merge-field-input" data-merge-input="${esc(f.key)}">
          <option value="">— Vide —</option>
          ${f.options.map((o) => `<option value="${esc(o.v)}" ${curVal === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}
        </select>
      `;
    } else {
      inputHtml = `<input class="merge-field-input" type="${esc(f.type)}" data-merge-input="${esc(f.key)}" value="${esc(curVal)}" placeholder="Valeur finale...">`;
    }

    return `
      <div class="merge-field-row ${hasDiff ? 'has-diff' : ''}">
        <div class="merge-field-label">
          <span>${esc(f.label)}</span>
          ${hasDiff ? '<span class="dup-reason-tag">Différent</span>' : ''}
        </div>
        <div class="merge-field-choices">
          <label class="merge-choice-btn">
            <input type="radio" name="mf-${esc(f.key)}" data-merge-pick="${esc(f.key)}" value="${esc(valA)}" ${curVal === valA ? 'checked' : ''}>
            <span><strong>A :</strong> ${esc(valA || '—')}</span>
          </label>
          <label class="merge-choice-btn">
            <input type="radio" name="mf-${esc(f.key)}" data-merge-pick="${esc(f.key)}" value="${esc(valB)}" ${curVal === valB && valA !== valB ? 'checked' : ''}>
            <span><strong>B :</strong> ${esc(valB || '—')}</span>
          </label>
        </div>
        ${inputHtml}
      </div>
    `;
  }).join('');

  $('merge-keep-selector').querySelectorAll('input[name="merge-keep-id"]').forEach((r) => {
    r.addEventListener('change', () => {
      d.keepId = r.value;
      renderMergeModalBody();
    });
  });

  $('merge-fields-list').querySelectorAll('[data-merge-pick]').forEach((r) => {
    r.addEventListener('change', () => {
      const k = r.dataset.mergePick;
      d.values[k] = r.value;
      const inp = $('merge-fields-list').querySelector('[data-merge-input="' + k + '"]');
      if (inp) inp.value = r.value;
    });
  });

  $('merge-fields-list').querySelectorAll('[data-merge-input]').forEach((inp) => {
    const onChange = () => { d.values[inp.dataset.mergeInput] = inp.value; };
    inp.addEventListener('input', onChange);
    inp.addEventListener('change', onChange);
  });
}

async function handleMergeFormSubmit(e) {
  e.preventDefault();
  const d = state.mergeDraft;
  if (!d) return;

  const errBox = $('merge-error');
  const submitBtn = $('merge-submit-btn');
  errBox.classList.add('hidden');

  const idConserve = d.keepId;
  const idFusionne = idConserve === d.a.ID ? d.b.ID : d.a.ID;
  const mergedFields = {};
  MERGE_FIELDS_META.forEach((f) => {
    const v = String(d.values[f.key] || '').trim();
    if (v !== '') mergedFields[f.key] = v;
  });

  submitBtn.disabled = true;
  submitBtn.textContent = 'Fusion en cours...';

  try {
    const res = await mergeDuplicatesRemote(idConserve, idFusionne, mergedFields);
    if (!res || !res.ok) {
      errBox.textContent = (res && res.message) || 'Impossible de fusionner ces fiches.';
      errBox.classList.remove('hidden');
      return;
    }
    state.dupManualA = '';
    state.dupManualB = '';
    closeMergeModal();
    showToast('Fiches fusionnées avec succès !');
    renderCurrentView();
  } catch (err) {
    errBox.textContent = 'Erreur réseau pendant la fusion : ' + err.message;
    errBox.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Confirmer la fusion';
  }
}

function parseSnapshotName(snapJson, fallbackId) {
  try {
    const obj = typeof snapJson === 'string' ? JSON.parse(snapJson) : snapJson;
    if (obj && (obj.Nom || obj.Prenom)) {
      return [obj.Nom, obj.Postnom, obj.Prenom].filter(Boolean).join(' ');
    }
  } catch (e) {}
  return fallbackId || '—';
}

function parseJsonCount(raw) {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(arr) ? arr.length : 0;
  } catch (e) {
    return 0;
  }
}

function renderDuplicatesView() {
  const isAdmin = state.session && state.session.role === 'RESPONSABLE';
  if (!isAdmin && state.dupSubTab === 'journal') state.dupSubTab = 'auto';

  const pairs = detectDuplicatePairs();
  const ignoredCount = Object.keys(state.ignoredDupPairs || {}).length;
  const pendingOutbox = (state.outbox || []).length;

  let bodyHtml = '';

  if (state.dupSubTab === 'auto') {
    const q = normalizeText(state.dupSearchQuery);
    const filtered = pairs.filter((p) => {
      if (!q) return true;
      const hay = normalizeText(fullName(p.a) + ' ' + fullName(p.b) + ' ' + p.a.Tel_Tuteur + ' ' + p.b.Tel_Tuteur);
      return hay.includes(q);
    });

    bodyHtml = `
      <div class="dup-search-row">
        <input id="dup-auto-search" type="search" class="search-input" placeholder="Filtrer les doublons détectés (nom, téléphone...)" value="${esc(state.dupSearchQuery)}">
        ${ignoredCount > 0 ? `<button id="dup-reset-ignored" type="button" class="btn btn-outline btn-sm">Réafficher ignorés (${ignoredCount})</button>` : ''}
      </div>

      ${filtered.length === 0 ? `
        <div class="empty-state" style="margin-top:12px;">
          <strong>Aucun doublon probable détecté.</strong>
          <p>Utilisez l’onglet <em>Comparaison manuelle</em> si vous souhaitez fusionner deux fiches précises.</p>
        </div>
      ` : `
        <div class="dup-pair-list">
          ${filtered.map((p) => {
            const pA = countChildPresences(p.a.ID);
            const pB = countChildPresences(p.b.ID);
            const scoreCls = p.score >= 80 ? 'dup-score-high' : 'dup-score-mid';
            return `
              <div class="dup-card">
                <div class="dup-card-head">
                  <span class="dup-score ${scoreCls}">Ressemblance ${p.score} %</span>
                  <div class="dup-reasons">
                    ${p.reasons.map((r) => `<span class="dup-reason-tag">${esc(r)}</span>`).join('')}
                  </div>
                </div>
                <div class="dup-compare-grid">
                  <div class="dup-side">
                    <div class="dup-side-name">${esc(fullName(p.a))}</div>
                    <div class="dup-side-meta">
                      ${esc(classeLabel(p.a.Classe))} • ${esc(p.a.Culte_Habituel || '—')} • ${esc(p.a.Sexe || '—')}<br>
                      Tuteur : ${esc(p.a.Noms_Tuteur || '—')} (${esc(p.a.Tel_Tuteur || 'sans tél.')})<br>
                      ID : ${esc(p.a.ID)} • ${pA} présence${pA > 1 ? 's' : ''}
                    </div>
                  </div>
                  <div class="dup-side">
                    <div class="dup-side-name">${esc(fullName(p.b))}</div>
                    <div class="dup-side-meta">
                      ${esc(classeLabel(p.b.Classe))} • ${esc(p.b.Culte_Habituel || '—')} • ${esc(p.b.Sexe || '—')}<br>
                      Tuteur : ${esc(p.b.Noms_Tuteur || '—')} (${esc(p.b.Tel_Tuteur || 'sans tél.')})<br>
                      ID : ${esc(p.b.ID)} • ${pB} présence${pB > 1 ? 's' : ''}
                    </div>
                  </div>
                </div>
                <div class="dup-card-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-ignore-a="${esc(p.a.ID)}" data-ignore-b="${esc(p.b.ID)}">Pas un doublon</button>
                  <button type="button" class="btn btn-accent btn-sm" data-compare-a="${esc(p.a.ID)}" data-compare-b="${esc(p.b.ID)}">Comparer &amp; Fusionner</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  } else if (state.dupSubTab === 'manual') {
    const allKids = getAllActiveEnfants();
    const filterKids = (query) => {
      const q = normalizeText(query);
      const res = q
        ? allKids.filter((e) => normalizeText(fullName(e) + ' ' + e.ID + ' ' + e.Tel_Tuteur + ' ' + e.Noms_Tuteur).includes(q))
        : allKids;
      return res.slice(0, 40);
    };
    const listA = filterKids(state.dupManualSearchA);
    const listB = filterKids(state.dupManualSearchB);
    const canCompare = state.dupManualA && state.dupManualB && state.dupManualA !== state.dupManualB;

    bodyHtml = `
      <div class="dup-manual-grid">
        <div class="dup-picker-box">
          <h4>Fiche A (toutes classes &amp; cultes)</h4>
          <input id="dup-manual-search-a" type="search" class="search-input" placeholder="Rechercher le 1er enfant..." value="${esc(state.dupManualSearchA)}">
          <div class="dup-picker-list">
            ${listA.map((e) => `
              <button type="button" class="dup-picker-item ${state.dupManualA === e.ID ? 'selected' : ''}" data-pick-a="${esc(e.ID)}">
                <div class="dup-picker-item-name">${esc(fullName(e))}</div>
                <div class="dup-picker-item-meta">${esc(classeLabel(e.Classe))} • ${esc(e.Culte_Habituel || '—')} • ID ${esc(e.ID)}</div>
              </button>
            `).join('') || '<div class="dup-side-meta">Aucun résultat</div>'}
          </div>
        </div>

        <div class="dup-picker-box">
          <h4>Fiche B (toutes classes &amp; cultes)</h4>
          <input id="dup-manual-search-b" type="search" class="search-input" placeholder="Rechercher le 2e enfant..." value="${esc(state.dupManualSearchB)}">
          <div class="dup-picker-list">
            ${listB.map((e) => `
              <button type="button" class="dup-picker-item ${state.dupManualB === e.ID ? 'selected' : ''}" data-pick-b="${esc(e.ID)}">
                <div class="dup-picker-item-name">${esc(fullName(e))}</div>
                <div class="dup-picker-item-meta">${esc(classeLabel(e.Classe))} • ${esc(e.Culte_Habituel || '—')} • ID ${esc(e.ID)}</div>
              </button>
            `).join('') || '<div class="dup-side-meta">Aucun résultat</div>'}
          </div>
        </div>
      </div>

      <div class="dup-manual-footer">
        <button id="dup-manual-compare-btn" type="button" class="btn btn-accent" ${canCompare ? '' : 'disabled'}>
          Comparer &amp; Fusionner ces 2 fiches
        </button>
      </div>
    `;
  } else if (state.dupSubTab === 'journal' && isAdmin) {
    const logs = (state.fusions || []).slice().reverse();
    bodyHtml = logs.length === 0 ? `
      <div class="empty-state" style="margin-top:12px;">
        <strong>Aucune fusion enregistrée.</strong>
        <p>Toutes les fusions réalisées par les moniteurs apparaîtront ici avec possibilité d’annulation en 1 clic.</p>
      </div>
    ` : `
      <div class="fusion-log-list">
        ${logs.map((f) => {
          const isActive = f.Statut !== 'ANNULE';
          const keepName = parseSnapshotName(f.Snapshot_Enfant_Conserve, f.ID_Conserve);
          const dropName = parseSnapshotName(f.Snapshot_Enfant_Fusionne, f.ID_Fusionne);
          const nbPres = parseJsonCount(f.Presence_IDs_Deplaces);
          const nbSuivis = parseJsonCount(f.Suivi_IDs_Deplaces);
          return `
            <div class="fusion-card">
              <div class="fusion-card-head">
                <strong>${esc(f.Fusion_ID)}</strong>
                <span class="fusion-status-pill ${isActive ? 'fusion-status-actif' : 'fusion-status-annule'}">
                  ${isActive ? 'ACTIVE' : 'ANNULÉE'}
                </span>
              </div>
              <div class="dup-side-meta" style="margin-bottom:10px;">
                <div><strong>Conservée :</strong> ${esc(keepName)} (${esc(f.ID_Conserve)})</div>
                <div><strong>Fusionnée :</strong> ${esc(dropName)} (${esc(f.ID_Fusionne)})</div>
                <div><strong>Par :</strong> ${esc(f.Moniteur || '—')} • <strong>Le :</strong> ${esc(f.Date_Fusion || '—')}</div>
                <div><strong>Déplacés :</strong> ${nbPres} présence(s) • ${nbSuivis} suivi(s)</div>
                ${!isActive ? `<div><strong>Annulée le :</strong> ${esc(f.Annule_Le || '—')} par ${esc(f.Annule_Par || '—')}</div>` : ''}
              </div>
              ${isActive ? `
                <div class="fusion-card-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-undo-fusion="${esc(f.Fusion_ID)}">Annuler cette fusion</button>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  $('view-container').innerHTML = `
    <div class="card">
      <div class="dup-header">
        <div>
          <h2>Gestion des doublons</h2>
          <p class="dup-sub">Détectez et fusionnez les fiches en double sans perdre aucune présence ni aucun suivi.</p>
        </div>
      </div>

      ${!navigator.onLine ? '<div class="alert-box alert-warn" style="margin-bottom:10px;">Connexion internet requise pour exécuter ou annuler une fusion.</div>' : ''}
      ${pendingOutbox > 0 ? `<div class="alert-box alert-warn" style="margin-bottom:10px;">${pendingOutbox} saisie(s) en attente : appuyez sur <strong>↻ Sync</strong> avant de fusionner.</div>` : ''}

      <div class="subtabs-bar" role="tablist">
        <button type="button" class="subtab-btn ${state.dupSubTab === 'auto' ? 'active' : ''}" data-dup-tab="auto">
          <span>Détection auto</span><span class="subtab-count">${pairs.length}</span>
        </button>
        <button type="button" class="subtab-btn ${state.dupSubTab === 'manual' ? 'active' : ''}" data-dup-tab="manual">
          <span>Comparaison manuelle</span>
        </button>
        ${isAdmin ? `
          <button type="button" class="subtab-btn ${state.dupSubTab === 'journal' ? 'active' : ''}" data-dup-tab="journal">
            <span>Journal</span><span class="subtab-count">${(state.fusions || []).length}</span>
          </button>
        ` : ''}
      </div>

      ${bodyHtml}
    </div>
  `;

  $('view-container').querySelectorAll('[data-dup-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dupSubTab = btn.dataset.dupTab;
      renderDuplicatesView();
    });
  });

  const autoSearch = $('dup-auto-search');
  if (autoSearch) {
    autoSearch.addEventListener('input', (e) => {
      state.dupSearchQuery = e.target.value;
      renderDuplicatesView();
      const el = $('dup-auto-search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }

  const resetIgn = $('dup-reset-ignored');
  if (resetIgn) resetIgn.addEventListener('click', resetIgnoredDuplicatePairs);

  $('view-container').querySelectorAll('[data-compare-a]').forEach((btn) => {
    btn.addEventListener('click', () => openMergeModal(btn.dataset.compareA, btn.dataset.compareB));
  });

  $('view-container').querySelectorAll('[data-ignore-a]').forEach((btn) => {
    btn.addEventListener('click', () => ignoreDuplicatePair(btn.dataset.ignoreA, btn.dataset.ignoreB));
  });

  const searchA = $('dup-manual-search-a');
  if (searchA) {
    searchA.addEventListener('input', (e) => {
      state.dupManualSearchA = e.target.value;
      renderDuplicatesView();
      const el = $('dup-manual-search-a');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }
  const searchB = $('dup-manual-search-b');
  if (searchB) {
    searchB.addEventListener('input', (e) => {
      state.dupManualSearchB = e.target.value;
      renderDuplicatesView();
      const el = $('dup-manual-search-b');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }

  $('view-container').querySelectorAll('[data-pick-a]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dupManualA = btn.dataset.pickA;
      renderDuplicatesView();
    });
  });
  $('view-container').querySelectorAll('[data-pick-b]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dupManualB = btn.dataset.pickB;
      renderDuplicatesView();
    });
  });

  const manualBtn = $('dup-manual-compare-btn');
  if (manualBtn) {
    manualBtn.addEventListener('click', () => {
      if (state.dupManualA && state.dupManualB && state.dupManualA !== state.dupManualB) {
        openMergeModal(state.dupManualA, state.dupManualB);
      }
    });
  }

  $('view-container').querySelectorAll('[data-undo-fusion]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fid = btn.dataset.undoFusion;
      if (!window.confirm('Annuler la fusion ' + fid + ' et restaurer la fiche d’origine ?')) return;
      btn.disabled = true;
      btn.textContent = 'Annulation...';
      try {
        const res = await undoFusionRemote(fid);
        if (res && res.ok) {
          showToast('Fusion annulée et fiche restaurée.');
          renderCurrentView();
        } else {
          showToast((res && res.message) || 'Impossible d’annuler cette fusion.');
          btn.disabled = false;
          btn.textContent = 'Annuler cette fusion';
        }
      } catch (err) {
        showToast('Erreur réseau : ' + err.message);
        btn.disabled = false;
        btn.textContent = 'Annuler cette fusion';
      }
    });
  });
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
  $('btn-sync').addEventListener('click', () => syncAll(false));

  // Modale enfant
  $('child-form').addEventListener('submit', handleChildFormSubmit);
  $('child-modal-close').addEventListener('click', closeChildModal);
  $('cf-cancel-btn').addEventListener('click', closeChildModal);
  $('child-modal').addEventListener('click', (e) => {
    if (e.target === $('child-modal')) closeChildModal();
  });
  $('cf-date-naiss').addEventListener('change', (e) => {
    const val = e.target.value;
    if (val && /^\d{4}-/.test(val)) {
      $('cf-annee-naiss').value = val.slice(0, 4);
    }
  });
  $('cf-mark-present').addEventListener('change', (e) => {
    const checked = e.target.checked;
    $('cf-mark-culte').disabled = !checked;
    $('cf-submit-btn').textContent = checked ? 'Enregistrer & Marquer présent' : 'Enregistrer l’enfant';
  });
  $('cf-culte').addEventListener('change', (e) => {
    if (!$('cf-id').value) {
      $('cf-mark-culte').value = e.target.value;
    }
  });
  $('cf-suivi-btn').addEventListener('click', () => {
    const cid = $('cf-id').value.trim();
    if (cid) {
      closeChildModal();
      openSuiviModal(cid);
    }
  });

  // Modale suivi des appels
  $('suivi-form').addEventListener('submit', handleSuiviFormSubmit);
  $('suivi-modal-close').addEventListener('click', closeSuiviModal);
  $('sf-cancel-btn').addEventListener('click', closeSuiviModal);
  $('suivi-modal').addEventListener('click', (e) => {
    if (e.target === $('suivi-modal')) closeSuiviModal();
  });

  // Modale fusion des doublons (Étape 5)
  $('merge-form').addEventListener('submit', handleMergeFormSubmit);
  $('merge-modal-close').addEventListener('click', closeMergeModal);
  $('merge-cancel-btn').addEventListener('click', closeMergeModal);
  $('merge-modal').addEventListener('click', (e) => {
    if (e.target === $('merge-modal')) closeMergeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('merge-modal').classList.contains('hidden')) closeMergeModal();
      else if (!$('suivi-modal').classList.contains('hidden')) closeSuiviModal();
      else if (!$('child-modal').classList.contains('hidden')) closeChildModal();
    }
  });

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
    if (state.session) syncAll(true);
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
    if (navigator.onLine) syncAll(true);
  } else if (state.lastAccount && state.lastAccount.moniteur) {
    $('login-moniteur').value = state.lastAccount.moniteur;
  }
}

init();
