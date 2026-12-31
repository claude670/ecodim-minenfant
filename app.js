/* ============================================================
 * ECODIM, Paroisse de Limete — ECC 3e CBCA
 * Application PWA — Étape 5 (v2.6.0)
 * Inscription, Présences, Alertes, Suivi & Fusion des Doublons
 * ============================================================ */

const API_URL = 'https://script.google.com/macros/s/AKfycbw_KaAokN-XCRA8_Hdri_Wxh-WMgHo0ZHV1IDkOpFAmYUwnHTKB2z1KnedZLPjaM9szyQ/exec';
const DB_NAME = 'ecodim_minenfant_db';
const DB_VERSION = 1;
const PWA_VERSION = '2.6.0';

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
  mergeDraft: null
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
  const [sessRec, lastRec, cfgRec, syncRec, verRec, ignRec, enfants, presences, suivis, fusions, outbox] = await Promise.all([
    dbGet('meta', 'session'),
    dbGet('meta', 'lastAccount'),
    dbGet('meta', 'config'),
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
        if (res.pins) await dbPut('meta', { key: 'pins', value: res.pins });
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
        if (res.pins) await dbPut('meta', { key: 'pins', value: res.pins });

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
  await dbDelete('meta', 'session');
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
  } else if (!state.alertClassFilter) {
    state.alertClassFilter = 'ALL';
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
    case 'reports': renderSimpleView('Bilans & Statistiques', 'Les bilans par culte, par classe et par période seront disponibles prochainement.'); break;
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
  return { g, f };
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

function renderAdminView() {
  if (!state.session || state.session.role !== 'RESPONSABLE') {
    return renderHome();
  }
  const erroredOps = state.outbox.filter((op) => op.lastError);
  const outboxWarningHtml = erroredOps.length > 0
    ? `<div class="alert-box alert-warn" style="margin-top:14px;">
         <strong>${erroredOps.length} opération(s) en attente avec erreur :</strong><br>
         ${erroredOps.slice(0, 3).map((op) => esc(op.type + ' : ' + op.lastError)).join('<br>')}
       </div>`
    : '';

  $('view-container').innerHTML = `
    <div class="card card-centered">
      <h3>Administration</h3>
      <p class="card-subtitle" style="margin-bottom:0;">
        Les seuils d’alerte actifs sont actuellement configurés à <strong>${getAlertThresholds().orange}</strong> dimanches (Orange) et <strong>${getAlertThresholds().rouge}</strong> dimanches (Rouge). La gestion des codes PIN, des seuils et du passage de classe sera intégrée prochainement.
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
