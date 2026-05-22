// ============================================================
// bcf-discussion.js — Panneau discussion d'équipe BCF
// Vanilla JS pur — compatible Rollup, zéro dépendance
//
// RÈGLE ABSOLUE DE CE MODULE :
//   Ce fichier ne touche JAMAIS à la caméra, aux controls,
//   ni à viewer.IFC. Il appelle uniquement state.onNavigate(subject)
//   et lit la caméra en lecture seule pour projeter les labels
//   (via _readCameraMatrix — aucune écriture).
//
// IDENTITÉ UTILISATEUR :
//   L'utilisateur est injecté via options.currentUser depuis
//   la session/authentification (sessionStorage → index.html).
//   Aucune saisie manuelle. L'email est la clé auteur ;
//   le displayName est le nom affiché partout dans l'UI.
//   Appel : initBCFDiscussion(btn, viewer, {
//     currentUser: { email, displayName, role },
//     onNewSubject, onNavigate
//   });
//
// [MODIFIÉ] SÉLECTION 3D → TITRE AUTO :
//   La méthode setSelectedElementName(name) est exposée dans
//   l'objet retourné. viewer.js l'appelle après chaque clic
//   sur un élément IFC pour pré-remplir le titre du formulaire.
//   Le nom courant est stocké dans state.lastSelectedElementName.
//
// [AJOUTÉ] SAISIE VOCALE :
//   Un bouton micro est intégré dans la zone de composition.
//   Utilise l'API Web Speech native (zéro dépendance, zéro serveur).
//   Transcrit la voix directement dans le champ texte en fr-FR.
//   Désactivé silencieusement si le navigateur ne supporte pas l'API.
//
// [AJOUTÉ] WEBSOCKET TEMPS RÉEL + NOTIFICATIONS :
//   Connexion WebSocket vers ws://localhost:3000.
//   Broadcast automatique à la création d'un sujet ou d'un message.
//   Les autres utilisateurs reçoivent un toast de notification
//   avec nom, email, date de l'auteur. Reconnexion automatique.
// ============================================================

// ─────────────────────────────────────────────
// STORAGE HELPERS
// ─────────────────────────────────────────────
const SUBJ_KEY = "ifc_bcf_subjects_v1";
const MSGS_PRE = "ifc_bcf_msgs_v1_";

function loadSubjects()      { try { return JSON.parse(localStorage.getItem(SUBJ_KEY) || "[]"); } catch { return []; } }
function saveSubjects(list)  { try { localStorage.setItem(SUBJ_KEY, JSON.stringify(list)); } catch {} }
function loadMsgs(sid)       { try { return JSON.parse(localStorage.getItem(MSGS_PRE + sid) || "[]"); } catch { return []; } }
function saveMsgs(sid, msgs) { try { localStorage.setItem(MSGS_PRE + sid, JSON.stringify(msgs)); } catch {} }

// ─────────────────────────────────────────────
// CHECKSUMS (polling intelligent)
// ─────────────────────────────────────────────
function _subjectsChecksum(list) {
  if (!list.length) return "empty";
  const last = list[list.length - 1];
  return `${list.length}|${last.id}|${last.createdAt ?? ""}`;
}

function _msgsChecksum(sid, msgs) {
  if (!msgs.length) return `${sid}:0`;
  const last = msgs[msgs.length - 1];
  return `${sid}:${msgs.length}|${last.id}`;
}

// ─────────────────────────────────────────────
// SEED DATA
// ─────────────────────────────────────────────
const SEED_SUBJECTS = [
  { id:"s1", title:"Fenêtre mal positionnée — Façade Nord", type:"Défaillance", priority:"Haute",    status:"En attente", zone:"Zone A", author:"alice@bim.fr", authorDisplay:"Alice Bernard",   createdAt: new Date(Date.now()-172800000).toISOString() },
  { id:"s2", title:"Conflit MEP / Structure niveau R+1",   type:"Problème",    priority:"Critique", status:"Actif",      zone:"Zone B", author:"bob@bim.fr",   authorDisplay:"Bob Martin",      createdAt: new Date(Date.now()-86400000).toISOString()  },
  { id:"s3", title:"Remarque finitions escalier principal", type:"Remarque",   priority:"Normale",  status:"En attente", zone:"Zone C", author:"alice@bim.fr", authorDisplay:"Alice Bernard",   createdAt: new Date(Date.now()-3600000).toISOString()   },
];
const SEED_MSGS = {
  s1:[
    { id:"m1", author:"alice@bim.fr", authorDisplay:"Alice Bernard", text:"La fenêtre EG-Fenster-2 est décalée de 15 cm vers la gauche par rapport aux plans architecte.", replyTo:null, createdAt: new Date(Date.now()-169200000).toISOString() },
    { id:"m2", author:"bob@bim.fr",   authorDisplay:"Bob Martin",    text:"Confirmé côté structure. On attend la mise à jour du modèle IFC.", replyTo:"m1", createdAt: new Date(Date.now()-82800000).toISOString() },
  ],
  s2:[
    { id:"m4", author:"bob@bim.fr",   authorDisplay:"Bob Martin",    text:"Le conduit CVC 200 passe à travers la poutre HEB300 en axe B/4.", replyTo:null, createdAt: new Date(Date.now()-83700000).toISOString() },
    { id:"m5", author:"alice@bim.fr", authorDisplay:"Alice Bernard", text:"Il faut redescendre le conduit ou percer avec manchon. Ingénieur à valider.", replyTo:"m4", createdAt: new Date(Date.now()-3600000).toISOString() },
  ],
  s3:[
    { id:"m6", author:"alice@bim.fr", authorDisplay:"Alice Bernard", text:"Les contremarches présentent des irrégularités de hauteur. Max 2 cm d'écart.", replyTo:null, createdAt: new Date(Date.now()-3000000).toISOString() },
  ],
};

function seedIfEmpty() {
  if (loadSubjects().length) return;
  saveSubjects(SEED_SUBJECTS);
  Object.entries(SEED_MSGS).forEach(function([sid, msgs]) { saveMsgs(sid, msgs); });
}

// ─────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
function timeAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60)  return "à l'instant";
  const m = Math.floor(s / 60);
  if (m < 60)  return "il y a " + m + " min";
  const h = Math.floor(m / 60);
  if (h < 24)  return "il y a " + h + "h";
  return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
}

function displayName(msg) {
  if (msg.authorDisplay && msg.authorDisplay.trim() && msg.authorDisplay !== "utilisateur@local") {
    return msg.authorDisplay;
  }
  if (msg.author && msg.author.includes("@")) {
    return msg.author.split("@")[0];
  }
  return msg.author || "Anonyme";
}

function initials(name) {
  if (!name || name === "Anonyme") return "?";
  const clean = name.includes("@") ? name.split("@")[0] : name;
  const parts = clean.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length-1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

const AVATAR_COLORS = [
  ["#fde68a","#92400e"],["#bfdbfe","#1e40af"],["#bbf7d0","#14532d"],
  ["#fecaca","#991b1b"],["#e9d5ff","#5b21b6"],["#fed7aa","#9a3412"],
  ["#cffafe","#155e75"],["#d1fae5","#065f46"],
];
function avatarColor(name) {
  let h = 0;
  for (let i = 0; i < (name || "").length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
const STATUS_STYLE = {
  "Actif":      "background:#f0fdf4;color:#16a34a",
  "Résolu":     "background:#eff6ff;color:#1d4ed8",
  "En attente": "background:#fffbeb;color:#b45309",
};
const STATUS_DOT = {
  "Actif":"#16a34a","Résolu":"#1d4ed8","En attente":"#b45309",
};
const PRIO_STYLE = {
  "Critique":"background:#fef2f2;color:#dc2626;border:1px solid #fecaca",
  "Haute":   "background:#fff7ed;color:#ea580c;border:1px solid #fed7aa",
  "Normale": "background:#f0fdf4;color:#16a34a;border:1px solid #bbf7d0",
  "Basse":   "background:#f0f9ff;color:#0284c7;border:1px solid #bae6fd",
};
const PRIO_MARKER_COLOR = {
  "Critique": "#dc2626",
  "Haute":    "#ea580c",
  "Normale":  "#2563eb",
  "Basse":    "#0284c7",
};

// ─────────────────────────────────────────────
// DOM HELPER
// ─────────────────────────────────────────────
function el(tag, attrs) {
  attrs = attrs || {};
  const e = document.createElement(tag);
  Object.keys(attrs).forEach(function(k) {
    const v = attrs[k];
    if (k === "style")      e.style.cssText = v;
    else if (k === "class") e.className = v;
    else if (k === "html")  e.innerHTML = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v);
  });
  for (let i = 2; i < arguments.length; i++) {
    const c = arguments[i];
    if (c == null) continue;
    e.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return e;
}

function avatarEl(nameOrEmail, size) {
  size = size || 30;
  const col = avatarColor(nameOrEmail);
  const bg = col[0], color = col[1];
  return el("div", {
    style: "width:"+size+"px;height:"+size+"px;border-radius:50%;background:"+bg+";color:"+color+";" +
           "font-size:"+Math.round(size*0.38)+"px;font-weight:700;display:flex;align-items:center;" +
           "justify-content:center;flex-shrink:0;letter-spacing:0.03em;border:1.5px solid "+color+"22;",
  }, initials(nameOrEmail));
}

function statusBadge(status) {
  const st  = STATUS_STYLE[status]  || STATUS_STYLE["Actif"];
  const dot = STATUS_DOT[status]    || STATUS_DOT["Actif"];
  const w = el("span", { style:"display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:20px;"+st+";font-size:11px;font-weight:600;" });
  w.append(el("span", { style:"width:6px;height:6px;border-radius:50%;background:"+dot+";flex-shrink:0;" }));
  w.append(document.createTextNode(status));
  return w;
}

function prioBadge(prio) {
  const st = PRIO_STYLE[prio] || "background:#f3f4f6;color:#374151;border:1px solid #e5e7eb";
  return el("span", { style:"display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:600;"+st+";" },
    (prio ? "↑ " + prio : "Priorité"));
}

// ─────────────────────────────────────────────
// PANEL OVERLAY ENGINE
// ─────────────────────────────────────────────
const PANEL_WIDTH = 560;
const PANEL_TRANSITION = "transform 0.38s cubic-bezier(.4,0,.2,1), opacity 0.32s ease";

function openOverlayPanel(panelEl) {
  panelEl.style.position   = "fixed";
  panelEl.style.top        = "0";
  panelEl.style.right      = "0";
  panelEl.style.width      = PANEL_WIDTH + "px";
  panelEl.style.height     = "100vh";
  panelEl.style.zIndex     = "9500";
  panelEl.style.display    = "flex";
  panelEl.style.transform  = "translateX(" + PANEL_WIDTH + "px)";
  panelEl.style.opacity    = "0";
  panelEl.style.transition = PANEL_TRANSITION;
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      panelEl.style.transform = "translateX(0)";
      panelEl.style.opacity   = "1";
    });
  });
}

function closeOverlayPanel(panelEl) {
  panelEl.style.transition = PANEL_TRANSITION;
  panelEl.style.transform  = "translateX(" + PANEL_WIDTH + "px)";
  panelEl.style.opacity    = "0";
  setTimeout(function() { panelEl.style.display = "none"; }, 400);
}

// ─────────────────────────────────────────────
// BLOCK GLOBAL SCROLL
// ─────────────────────────────────────────────
function blockGlobalScroll() {
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  document.body.style.height   = "100vh";
  document.documentElement.style.height = "100vh";
}

// ─────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────
const state = {
  subjects:            [],
  messages:            {},
  activeId:            null,
  replyTo:             null,

  username:            "",
  userDisplay:         "",
  userRole:            "",

  search:              "",
  pollTimer:           null,
  viewer:              null,
  onNewSubject:        null,
  onNavigate:          null,

  focusLabelRafId:     null,
  focusLabelSubject:   null,

  viewerVisible:       false,

  markers:             {},
  markerContainer:     null,

  _lastSubjectsChecksum: null,
  _lastMsgChecksums:     {},

  lastSelectedElementName: null,
};
const DOM = {};

// ─────────────────────────────────────────────
// WEBSOCKET TEMPS RÉEL
// ─────────────────────────────────────────────
const WS_URL = "ws://localhost:3000";
let _ws = null;
let _wsReconnectTimer = null;

function _wsConnect() {
  if (_ws && (_ws.readyState === WebSocket.OPEN || _ws.readyState === WebSocket.CONNECTING)) return;

  try {
    _ws = new WebSocket(WS_URL);
  } catch (e) {
    console.warn("[BCF WS] Impossible de créer la connexion WebSocket :", e);
    _wsReconnectTimer = setTimeout(_wsConnect, 4000);
    return;
  }

  _ws.onopen = function() {
    console.log("[BCF WS] ✅ Connecté à", WS_URL);
    if (_wsReconnectTimer) { clearTimeout(_wsReconnectTimer); _wsReconnectTimer = null; }
  };

  _ws.onmessage = function(event) {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    _handleWsMessage(msg);
  };

  _ws.onclose = function() {
    console.log("[BCF WS] Déconnecté — reconnexion dans 4s");
    _ws = null;
    _wsReconnectTimer = setTimeout(_wsConnect, 4000);
  };

  _ws.onerror = function() {
    // onclose sera appelé ensuite — pas besoin de logger ici
  };
}

function _wsSend(type, payload) {
  if (!_ws || _ws.readyState !== WebSocket.OPEN) return;
  try {
    _ws.send(JSON.stringify({
      type,
      payload,
      user: {
        email: state.username    || "inconnu@app.com",
        nom:   state.userDisplay || "Inconnu",
      },
    }));
  } catch (e) {
    console.warn("[BCF WS] Erreur envoi :", e);
  }
}

function _handleWsMessage(msg) {
  if (!msg || !msg.type || !msg.payload) return;

  // Ignorer ses propres messages
  const isSelf = msg.payload.author_email && msg.payload.author_email === state.username;
  if (isSelf) return;

  // ── Nouveau sujet créé par un autre utilisateur ──
  if (msg.type === "new_subject") {
    // Injecter le sujet directement depuis le payload WS
    // (fonctionne même si les users sont sur des machines différentes)
    const incoming = msg.payload.subject;
    if (incoming) {
      const exists = state.subjects.find(function(s) { return s.id === incoming.id; });
      if (!exists) {
        state.subjects.push(incoming);
        saveSubjects(state.subjects);
        state.messages[incoming.id] = [];
        saveMsgs(incoming.id, []);
        state._lastSubjectsChecksum = _subjectsChecksum(state.subjects);
        state._lastMsgChecksums[incoming.id] = _msgsChecksum(incoming.id, []);
        if (state.viewerVisible) _syncMarkerStructure();
        renderSubjectList();
      }
    } else {
      // Fallback : relire le localStorage (même machine)
      const fresh = loadSubjects();
      state.subjects = fresh;
      state._lastSubjectsChecksum = _subjectsChecksum(fresh);
      fresh.forEach(function(s) {
        if (!state.messages[s.id]) state.messages[s.id] = loadMsgs(s.id);
      });
      if (state.viewerVisible) _syncMarkerStructure();
      renderSubjectList();
    }

    _showNotificationToast(
      "📌 Nouveau sujet BCF",
      "<strong>" + _escHtml(msg.payload.author_name || msg.payload.author_email || "Quelqu'un") +
        "</strong> a créé : <em>" + _escHtml(msg.payload.title || "") + "</em>",
      msg.payload.author_email || "",
      msg.payload.author_name  || "",
      msg.payload.timestamp    || new Date().toISOString()
    );
  }

  // ── Nouveau message/commentaire ──
  if (msg.type === "new_message") {
    const sid = msg.payload.subject_id;
    if (!sid) return;

    const incomingMsg = msg.payload.message;
    if (incomingMsg) {
      // Injecter directement depuis le payload WS
      const existing = state.messages[sid] || [];
      const alreadyExists = existing.find(function(m) { return m.id === incomingMsg.id; });
      if (!alreadyExists) {
        existing.push(incomingMsg);
        state.messages[sid] = existing;
        saveMsgs(sid, existing);
        state._lastMsgChecksums[sid] = _msgsChecksum(sid, existing);
      }
    } else {
      // Fallback localStorage
      const fresh = loadMsgs(sid);
      state.messages[sid] = fresh;
      state._lastMsgChecksums[sid] = _msgsChecksum(sid, fresh);
    }

    if (sid === state.activeId) {
      renderMessages();
      renderChatHeader();
      renderSubjectList();
    } else {
      renderSubjectList();
    }

    const subject = state.subjects.find(function(s) { return s.id === sid; });
    const subjectTitle = subject ? subject.title : "un sujet";

    _showNotificationToast(
      "💬 Nouveau commentaire",
      "<strong>" + _escHtml(msg.payload.author_name || msg.payload.author_email || "Quelqu'un") +
        "</strong> sur : <em>" + _escHtml(subjectTitle) + "</em>",
      msg.payload.author_email || "",
      msg.payload.author_name  || "",
      msg.payload.timestamp    || new Date().toISOString()
    );
  }
}

function _escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ─────────────────────────────────────────────
// TOAST NOTIFICATIONS TEMPS RÉEL
// ─────────────────────────────────────────────
let _toastQueue = [];
let _toastBusy  = false;

function _showNotificationToast(title, htmlBody, authorEmail, authorName, timestamp) {
  _toastQueue.push({ title, htmlBody, authorEmail, authorName, timestamp });
  if (!_toastBusy) _processToastQueue();
}

function _processToastQueue() {
  if (!_toastQueue.length) { _toastBusy = false; return; }
  _toastBusy = true;
  const item = _toastQueue.shift();
  _renderToast(item.title, item.htmlBody, item.authorEmail, item.authorName, item.timestamp);
}

function _renderToast(title, htmlBody, authorEmail, authorName, timestamp) {
  // Injecter les keyframes une seule fois
  if (!document.getElementById("bcf-toast-style")) {
    const s = document.createElement("style");
    s.id = "bcf-toast-style";
    s.textContent = [
      "@keyframes bcfToastIn{",
      "  from{opacity:0;transform:translateX(30px) scale(0.93)}",
      "  to  {opacity:1;transform:none}",
      "}",
      "@keyframes bcfToastOut{",
      "  from{opacity:1;transform:none}",
      "  to  {opacity:0;transform:translateX(30px) scale(0.93)}",
      "}",
    ].join("");
    document.head.append(s);
  }

  const existing = document.getElementById("bcf-notif-toast");
  if (existing) {
    clearTimeout(existing._dismissTimer);
    existing.remove();
  }

  const displayStr  = authorName || (authorEmail ? authorEmail.split("@")[0] : "?");
  const col  = avatarColor(authorEmail || authorName || "?");
  const bg   = col[0], fg = col[1];
  const init = initials(displayStr);

  const timeStr = timestamp
    ? new Date(timestamp).toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" })
    : "";

  const toast = el("div", {
    id: "bcf-notif-toast",
    style: [
      "position:fixed",
      "bottom:24px",
      "right:24px",
      "z-index:99999",
      "background:#ffffff",
      "border:1.5px solid #e5e7eb",
      "border-radius:16px",
      "box-shadow:0 10px 40px rgba(0,0,0,0.16),0 2px 8px rgba(0,0,0,0.08)",
      "padding:14px 16px 12px 14px",
      "min-width:290px",
      "max-width:360px",
      "display:flex",
      "align-items:flex-start",
      "gap:12px",
      "font-family:'DM Sans',system-ui,sans-serif",
      "animation:bcfToastIn 0.32s cubic-bezier(.34,1.56,.64,1)",
      "cursor:pointer",
      "user-select:none",
    ].join(";"),
  });

  // Avatar
  const av = el("div", {
    style: [
      "width:38px","height:38px","border-radius:50%",
      "background:"+bg+";color:"+fg,
      "font-size:13px","font-weight:800",
      "display:flex","align-items:center","justify-content:center",
      "flex-shrink:0",
      "border:2px solid "+fg+"22",
      "position:relative",
    ].join(";"),
  }, init);

  // Point vert "online"
  const onlineDot = el("div", {
    style: "position:absolute;bottom:0;right:0;width:10px;height:10px;border-radius:50%;background:#16a34a;border:2px solid #fff;",
  });
  av.style.position = "relative";
  av.append(onlineDot);

  // Contenu texte
  const right = el("div", { style:"flex:1;min-width:0;" });

  // Ligne titre + heure
  const titleRow = el("div", { style:"display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;" });
  titleRow.append(
    el("span", { style:"font-size:12px;font-weight:700;color:#111;" }, title)
  );
  if (timeStr) {
    titleRow.append(
      el("span", { style:"font-size:10px;color:#9ca3af;flex-shrink:0;margin-left:8px;" }, timeStr)
    );
  }
  right.append(titleRow);

  // Corps du message
  const body = el("div", { style:"font-size:12px;color:#374151;line-height:1.55;" });
  body.innerHTML = htmlBody;
  right.append(body);

  // Email auteur
  if (authorEmail) {
    right.append(el("div", {
      style:"font-size:10px;color:#9ca3af;margin-top:4px;display:flex;align-items:center;gap:4px;",
    },
      el("svg", { style:"flex-shrink:0;", html:"<circle cx='7' cy='7' r='7' fill='none' stroke='#9ca3af' stroke-width='1.4'/><path d='M3 6l4 3 4-3' fill='none' stroke='#9ca3af' stroke-width='1.2'/>", width:"14", height:"14", viewBox:"0 0 14 14" }),
      authorEmail
    ));
  }

  // Bouton fermer
  const closeBtn = el("button", {
    style: [
      "background:none","border:none","cursor:pointer",
      "color:#9ca3af","font-size:18px","line-height:1",
      "padding:0 0 0 6px","flex-shrink:0",
      "align-self:flex-start","margin-top:-2px",
      "transition:color 0.15s",
    ].join(";"),
  }, "×");
  closeBtn.addEventListener("mouseenter", function() { closeBtn.style.color="#374151"; });
  closeBtn.addEventListener("mouseleave", function() { closeBtn.style.color="#9ca3af"; });
  closeBtn.addEventListener("click", function(e) {
    e.stopPropagation();
    _dismissToast(toast);
  });

  // Barre de progression
  const progressWrap = el("div", {
    style:"position:absolute;bottom:0;left:0;right:0;height:3px;border-radius:0 0 16px 16px;overflow:hidden;",
  });
  const progressBar = el("div", {
    style:"height:100%;background:linear-gradient(90deg,#2563eb,#60a5fa);border-radius:0 0 16px 16px;width:100%;transition:width linear;",
  });
  progressWrap.append(progressBar);
  toast.style.position = "fixed";
  toast.style.overflow = "hidden";
  toast.append(av, right, closeBtn, progressWrap);

  toast.addEventListener("click", function() { _dismissToast(toast); });

  // Hover pause
  let paused = false;
  toast.addEventListener("mouseenter", function() { paused = true; progressBar.style.transition = "none"; });
  toast.addEventListener("mouseleave", function() {
    paused = false;
    const remaining = parseFloat(progressBar.style.width) / 100 * TOAST_DURATION;
    progressBar.style.transition = "width " + remaining + "ms linear";
    progressBar.style.width = "0%";
  });

  document.body.append(toast);

  const TOAST_DURATION = 5000;

  // Démarrer la barre de progression
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      progressBar.style.transition = "width " + TOAST_DURATION + "ms linear";
      progressBar.style.width = "0%";
    });
  });

  const timer = setTimeout(function() {
    if (!paused) _dismissToast(toast);
  }, TOAST_DURATION);
  toast._dismissTimer = timer;
}

function _dismissToast(toast) {
  if (!toast || !toast.isConnected) { setTimeout(_processToastQueue, 100); return; }
  clearTimeout(toast._dismissTimer);
  toast.style.animation = "bcfToastOut 0.26s ease forwards";
  setTimeout(function() {
    if (toast.isConnected) toast.remove();
    setTimeout(_processToastQueue, 100);
  }, 280);
}

// ─────────────────────────────────────────────
// LECTURE CAMÉRA EN LECTURE SEULE
// ─────────────────────────────────────────────
function _readCameraMatrix() {
  try {
    const v = state.viewer;
    if (!v) return null;
    const ic = v.context.ifcCamera;
    const cam =
      (ic && ic.activeCamera)      ? ic.activeCamera      :
      (ic && ic.perspectiveCamera) ? ic.perspectiveCamera :
      (v.context.getCamera ? v.context.getCamera() : null);
    if (!cam) return null;
    return {
      projectionMatrix:   cam.projectionMatrix,
      matrixWorldInverse: cam.matrixWorldInverse,
    };
  } catch { return null; }
}

function _projectPoint3D(pos3D) {
  const cam = _readCameraMatrix();
  if (!cam) return null;
  try {
    const mvp = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
    const e = mvp.elements;
    const x = pos3D.x, y = pos3D.y, z = pos3D.z;
    const w = e[3]*x + e[7]*y + e[11]*z + e[15];
    if (w <= 0) return null;
    const nx = (e[0]*x + e[4]*y + e[8] *z + e[12]) / w;
    const ny = (e[1]*x + e[5]*y + e[9] *z + e[13]) / w;
    const nz = (e[2]*x + e[6]*y + e[10]*z + e[14]) / w;
    if (nz > 1) return null;
    const viewerEl = document.getElementById("viewer-container");
    if (!viewerEl) return null;
    const rect = viewerEl.getBoundingClientRect();
    return {
      x: ( nx * 0.5 + 0.5) * rect.width  + rect.left,
      y: (-ny * 0.5 + 0.5) * rect.height + rect.top,
      inView: nx > -1 && nx < 1 && ny > -1 && ny < 1,
    };
  } catch { return null; }
}

// ─────────────────────────────────────────────
// VIEWER VISIBILITY
// ─────────────────────────────────────────────
function showViewer() {
  if (state.viewerVisible) return;
  const container = document.getElementById("viewer-container");
  if (!container) return;
  state.viewerVisible = true;
  container.style.visibility = "visible";
  container.style.opacity    = "0";
  container.style.transition = "opacity 0.55s cubic-bezier(.4,0,.2,1)";
  void container.getBoundingClientRect();
  container.style.opacity = "1";
  setTimeout(function() { container.style.transition = ""; }, 600);
}

function hideViewerInitially() {
  if (state.viewerVisible) return;
  const container = document.getElementById("viewer-container");
  if (!container) return;
  container.style.visibility = "hidden";
  container.style.opacity    = "0";
  _showWelcomeScreen();
}

function _showWelcomeScreen() {
  if (document.getElementById("bcf-welcome-screen")) return;

  const screen = el("div", {
    id: "bcf-welcome-screen",
    style: [
      "position:fixed","inset:0",
      "background:linear-gradient(135deg,#f8faff 0%,#eff6ff 50%,#f0fdf4 100%)",
      "display:flex","flex-direction:column",
      "align-items:center","justify-content:center",
      "z-index:9000",
      "font-family:'DM Sans',system-ui,sans-serif",
      "animation:bcfWelcomeFadeIn 0.5s ease",
    ].join(";"),
  });

  const iconWrap = el("div", {
    style: [
      "width:90px","height:90px","border-radius:24px",
      "background:linear-gradient(135deg,#2563eb,#60a5fa)",
      "display:flex","align-items:center","justify-content:center",
      "box-shadow:0 8px 32px rgba(37,99,235,.28)",
      "margin-bottom:28px",
      "animation:bcfWelcomeIconFloat 3s ease-in-out infinite",
    ].join(";"),
  });
  iconWrap.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#fff' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round' width='44' height='44'><path d='M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z'/></svg>";

  const heading = el("h1", {
    style: "font-family:'Syne',sans-serif;font-size:26px;font-weight:800;color:#111;margin:0 0 12px;text-align:center;",
  }, "Bienvenue dans BCF Discussion");

  const sub = el("p", {
    style: "font-size:14px;color:#6b7280;text-align:center;max-width:380px;line-height:1.7;margin:0 0 36px;",
  }, "Créez votre premier sujet BCF pour accéder au viewer 3D et commencer la collaboration d'équipe.");

  const steps = el("div", { style:"display:flex;gap:14px;margin-bottom:40px;flex-wrap:wrap;justify-content:center;" });
  [
    { n:"1", t:"Créer un sujet",           c:"#2563eb" },
    { n:"2", t:"Localiser dans le modèle", c:"#7c3aed" },
    { n:"3", t:"Collaborer en équipe",     c:"#059669" },
  ].forEach(function(s) {
    const step = el("div", {
      style: "display:flex;align-items:center;gap:8px;padding:10px 16px;background:#fff;border-radius:12px;border:1.5px solid "+s.c+"33;box-shadow:0 2px 10px rgba(0,0,0,.06);font-size:12px;font-weight:600;color:#374151;",
    });
    step.append(
      el("div", {
        style: "width:22px;height:22px;border-radius:50%;background:"+s.c+";color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;",
      }, s.n),
      document.createTextNode(s.t)
    );
    steps.append(step);
  });

  const cta = el("button", {
    id: "bcf-welcome-cta",
    style: "display:flex;align-items:center;gap:10px;padding:14px 32px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#fff;border:none;border-radius:14px;font-size:14px;font-weight:700;font-family:'DM Sans',system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 24px rgba(37,99,235,.35);transition:transform 0.15s,box-shadow 0.15s;letter-spacing:0.2px;",
  });
  cta.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#fff' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round' width='18' height='18'><line x1='12' y1='5' x2='12' y2='19'/><line x1='5' y1='12' x2='19' y2='12'/></svg> Créer mon premier sujet";
  cta.addEventListener("mouseenter", function() { cta.style.transform="translateY(-2px)"; cta.style.boxShadow="0 10px 32px rgba(37,99,235,.45)"; });
  cta.addEventListener("mouseleave", function() { cta.style.transform="translateY(0)"; cta.style.boxShadow="0 6px 24px rgba(37,99,235,.35)"; });
  cta.addEventListener("click", function() { openNewSubjectDialog(); });

  screen.append(iconWrap, heading, sub, steps, cta);
  document.body.append(screen);

  if (!document.getElementById("bcf-welcome-style")) {
    const styleEl = document.createElement("style");
    styleEl.id = "bcf-welcome-style";
    styleEl.textContent = "@keyframes bcfWelcomeFadeIn{from{opacity:0;transform:scale(0.97)}to{opacity:1;transform:scale(1)}}@keyframes bcfWelcomeIconFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}";
    document.head.append(styleEl);
  }
}

function _hideWelcomeScreen() {
  const screen = document.getElementById("bcf-welcome-screen");
  if (!screen) return;
  screen.style.transition = "opacity 0.4s ease, transform 0.4s ease";
  screen.style.opacity    = "0";
  screen.style.transform  = "scale(1.02)";
  setTimeout(function() { if (screen.isConnected) screen.remove(); }, 450);
}

// ─────────────────────────────────────────────
// NAVIGATION — délégation totale à viewer.js
// ─────────────────────────────────────────────
function _requestNavigation(subject) {
  if (!subject) return;
  if (typeof state.onNavigate === "function") {
    state.onNavigate(subject);
  }
}

// ─────────────────────────────────────────────
// OVERLAY DE NAVIGATION (cosmétique uniquement)
// ─────────────────────────────────────────────
function showNavOverlay(title, duration) {
  const old = document.getElementById("bcf-nav-overlay");
  if (old) old.remove();

  const overlay = el("div", {
    id: "bcf-nav-overlay",
    style: [
      "position:fixed","bottom:28px","left:50%","transform:translateX(-50%)",
      "background:rgba(12,12,18,0.93)","color:#fff","border-radius:14px",
      "padding:12px 20px 10px","min-width:270px","max-width:380px",
      "box-shadow:0 8px 40px rgba(0,0,0,0.45)",
      "z-index:99999",
      "backdrop-filter:blur(14px)","border:1px solid rgba(255,255,255,0.07)",
      "animation:bcfNavSlideUp 0.28s cubic-bezier(.4,0,.2,1)",
      "font-family:'DM Sans',system-ui,sans-serif",
    ].join(";"),
  });

  const row = el("div", { style:"display:flex;align-items:center;gap:10px;margin-bottom:9px;" });
  const ico = el("div", {
    style: "width:30px;height:30px;border-radius:9px;background:rgba(37,99,235,0.22);border:1px solid rgba(37,99,235,0.45);display:flex;align-items:center;justify-content:center;flex-shrink:0;animation:bcfNavIcoPulse 0.85s ease-in-out infinite alternate;",
  });
  ico.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#60a5fa' stroke-width='1.8' width='15' height='15'><circle cx='12' cy='10' r='3'/><path d='M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z'/></svg>";

  const col = el("div", { style:"flex:1;min-width:0;" });
  col.append(el("div", { style:"font-size:10px;color:#6b7280;font-weight:500;margin-bottom:1px;letter-spacing:0.3px;" }, "VOL VERS LA NOTE…"));
  col.append(el("div", { style:"font-size:12px;font-weight:700;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" }, title));
  row.append(ico, col);
  overlay.append(row);

  const barWrap = el("div", { style:"width:100%;height:3px;background:rgba(255,255,255,0.07);border-radius:10px;overflow:hidden;" });
  const bar     = el("div", { id:"bcf-nav-bar", style:"height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#60a5fa,#a5b4fc);border-radius:10px;" });
  barWrap.append(bar);
  overlay.append(barWrap);
  document.body.append(overlay);

  const t0 = performance.now();
  (function tickBar() {
    const pct = Math.min((performance.now() - t0) / (duration || 900) * 100, 100);
    if (bar.isConnected) {
      bar.style.width = pct + "%";
      if (pct < 100) requestAnimationFrame(tickBar);
    }
  })();
}

function hideNavOverlay() {
  const ov = document.getElementById("bcf-nav-overlay");
  if (!ov) return;
  ov.style.animation = "bcfNavSlideDown 0.32s cubic-bezier(.4,0,.2,1) forwards";
  setTimeout(function() { if (ov.isConnected) ov.remove(); }, 350);
}

// ─────────────────────────────────────────────
// FOCUS LABEL
// ─────────────────────────────────────────────
const LABEL_TRACK_MS = 1400;

function hideFocusLabel() {
  if (state.focusLabelRafId) {
    cancelAnimationFrame(state.focusLabelRafId);
    state.focusLabelRafId = null;
  }
  state.focusLabelSubject = null;
  const old = document.getElementById("bcf-focus-label");
  if (old) {
    old.style.animation = "bcfLabelOut 0.22s cubic-bezier(.4,0,.2,1) forwards";
    setTimeout(function() { if (old.isConnected) old.remove(); }, 240);
  }
}

function showFocusLabel(subject) {
  hideFocusLabel();
  if (!subject) return;
  state.focusLabelSubject = subject;

  const color    = PRIO_MARKER_COLOR[subject.priority] || "#2563eb";
  const authorKey     = subject.author || "";
  const authorName    = subject.authorDisplay || (authorKey.includes("@") ? authorKey.split("@")[0] : authorKey) || "Anonyme";
  const col      = avatarColor(authorKey || authorName);
  const bgAv     = col[0], fgAv = col[1];
  const initStr  = initials(authorName);
  const nameStr  = authorName;
  const emailStr = authorKey.includes("@") ? authorKey : "";
  const titleStr = subject.title && subject.title.length > 28 ? subject.title.slice(0, 28) + "…" : (subject.title || "");

  const label = el("div", {
    id: "bcf-focus-label",
    style: "position:fixed;z-index:99995;pointer-events:auto;font-family:'DM Sans',system-ui,sans-serif;animation:bcfLabelIn 0.28s cubic-bezier(.34,1.56,.64,1);transform-origin:bottom center;will-change:left,top;filter:drop-shadow(0 4px 16px rgba(0,0,0,0.22));",
  });

  const card = el("div", {
    style: "background:rgba(255,255,255,0.97);border:1.5px solid "+color+";border-radius:12px;padding:10px 12px 8px;min-width:190px;max-width:230px;position:relative;",
  });

  const closeBtn = el("button", {
    style: "position:absolute;top:6px;right:7px;background:none;border:none;cursor:pointer;color:#9ca3af;font-size:14px;line-height:1;width:18px;height:18px;display:flex;align-items:center;justify-content:center;border-radius:50%;transition:background 0.15s,color 0.15s;padding:0;",
  }, "×");
  closeBtn.addEventListener("mouseenter", function() { closeBtn.style.background="#f3f4f6"; closeBtn.style.color="#374151"; });
  closeBtn.addEventListener("mouseleave", function() { closeBtn.style.background="none"; closeBtn.style.color="#9ca3af"; });
  closeBtn.addEventListener("click", function(e) { e.stopPropagation(); hideFocusLabel(); });
  card.append(closeBtn);

  const authorRow = el("div", { style:"display:flex;align-items:center;gap:8px;margin-bottom:7px;padding-right:18px;" });
  const av = el("div", {
    style: "width:30px;height:30px;border-radius:50%;background:"+bgAv+";color:"+fgAv+";font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;letter-spacing:0.03em;border:2px solid "+color+"33;",
  }, initStr);
  const authorInfo = el("div", { style:"flex:1;min-width:0;" });
  authorInfo.append(el("div", { style:"font-size:12px;font-weight:700;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" }, nameStr));
  if (emailStr) {
    authorInfo.append(el("div", { style:"font-size:10px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" }, emailStr));
  }
  authorRow.append(av, authorInfo);
  card.append(authorRow);

  card.append(el("div", { style:"height:1px;background:#f0f0f0;margin-bottom:7px;" }));
  card.append(el("div", { style:"font-size:11px;font-weight:600;color:#374151;line-height:1.4;margin-bottom:7px;" }, titleStr));

  const badgeRow = el("div", { style:"display:flex;align-items:center;gap:5px;flex-wrap:wrap;" });
  badgeRow.append(prioBadge(subject.priority));
  badgeRow.append(statusBadge(subject.status));
  card.append(badgeRow);

  // Date de création
  if (subject.createdAt) {
    const dateStr = new Date(subject.createdAt).toLocaleString("fr-FR", {
      day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit"
    });
    card.append(el("div", { style:"font-size:10px;color:#9ca3af;margin-top:6px;" }, "Créé le " + dateStr));
  }

  const spike = el("div", {
    style: "width:0;height:0;margin:0 auto;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid "+color+";",
  });

  label.append(card, spike);
  document.body.append(label);

  function getFallbackPos() {
    const container = document.getElementById("viewer-container");
    if (container) {
      const r = container.getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.38 };
    }
    return { x: window.innerWidth * 0.5, y: window.innerHeight * 0.4 };
  }

  function positionLabel(screenX, screenY) {
    const lw = label.offsetWidth  || 210;
    const lh = label.offsetHeight || 100;
    const left = Math.max(8, Math.min(screenX - lw / 2, window.innerWidth  - lw - 8));
    const top  = Math.max(8, Math.min(screenY - lh - 2, window.innerHeight - lh - 8));
    label.style.left = left + "px";
    label.style.top  = top  + "px";
  }

  const fp = getFallbackPos();
  positionLabel(fp.x, fp.y);

  if (subject.position3D) {
    const trackStart = performance.now();
    const pos3D = subject.position3D;
    function trackTick() {
      if (!label.isConnected || !state.focusLabelSubject) { state.focusLabelRafId = null; return; }
      if (performance.now() - trackStart > LABEL_TRACK_MS) { state.focusLabelRafId = null; return; }
      const screen = _projectPoint3D(pos3D);
      if (screen) {
        label.style.opacity = screen.inView ? "1" : "0";
        positionLabel(screen.x, screen.y);
      }
      state.focusLabelRafId = requestAnimationFrame(trackTick);
    }
    state.focusLabelRafId = requestAnimationFrame(trackTick);
  }
}

// ─────────────────────────────────────────────
// MARKERS 3D (lecture seule caméra)
// ─────────────────────────────────────────────
function ensureMarkerContainer() {
  if (state.markerContainer && state.markerContainer.isConnected) return state.markerContainer;
  const container = document.getElementById("viewer-container") || document.body;
  const wrap = el("div", { id:"bcf-marker-layer", style:"position:absolute;inset:0;pointer-events:none;z-index:200;overflow:hidden;" });
  container.style.position = container.style.position || "relative";
  container.append(wrap);
  state.markerContainer = wrap;
  return wrap;
}

function buildMarkerEl(subject) {
  const color      = PRIO_MARKER_COLOR[subject.priority] || "#2563eb";
  const authorName = subject.authorDisplay || (subject.author && subject.author.includes("@") ? subject.author.split("@")[0] : subject.author) || "?";
  const short      = initials(authorName);
  const titleShort = subject.title && subject.title.length > 22 ? subject.title.slice(0, 22) + "…" : (subject.title || "");

  const wrap = el("div", {
    "data-bcf-sid": subject.id,
    style: "position:absolute;pointer-events:auto;cursor:pointer;transform:translate(-50%,-100%);transition:transform 0.2s,opacity 0.2s;user-select:none;will-change:transform,left,top;display:none;",
  });

  const badge = el("div", {
    "data-bcf-badge": "1",
    style: "display:flex;align-items:center;gap:5px;background:rgba(255,255,255,0.96);border:2px solid "+color+";border-radius:20px;padding:3px 9px 3px 4px;box-shadow:0 2px 10px rgba(0,0,0,0.18);font-family:'DM Sans',system-ui,sans-serif;white-space:nowrap;max-width:180px;transition:box-shadow 0.2s,border-color 0.2s;",
  });

  const disc = el("div", {
    style: "width:20px;height:20px;border-radius:50%;background:"+color+";color:#fff;font-size:8px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;letter-spacing:0.02em;",
  }, short);

  const txt = el("div", { style:"font-size:10px;font-weight:600;color:#111;overflow:hidden;text-overflow:ellipsis;" }, titleShort);
  badge.append(disc, txt);

  const identPill = el("div", {
    "data-bcf-identity": "1",
    style: "display:none;align-items:center;justify-content:center;margin-top:3px;background:"+color+";color:#fff;border-radius:10px;padding:2px 8px;font-size:9px;font-weight:700;font-family:'DM Sans',system-ui,sans-serif;white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;",
  }, authorName);

  const tip = el("div", {
    "data-bcf-tip": "1",
    style: "width:0;height:0;margin:0 auto;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid "+color+";",
  });

  wrap.append(badge, identPill, tip);
  wrap.addEventListener("click", function(e) { e.stopPropagation(); selectSubject(subject.id); });
  return wrap;
}

function _syncMarkerStructure() {
  if (!state.viewerVisible) return;
  const wrap = ensureMarkerContainer();

  const activeIds = new Set(
    state.subjects.filter(function(s) { return !!s.position3D; }).map(function(s) { return s.id; })
  );
  Object.keys(state.markers).forEach(function(sid) {
    if (!activeIds.has(sid)) {
      const info = state.markers[sid];
      if (info && info.el.isConnected) info.el.remove();
      delete state.markers[sid];
    }
  });

  state.subjects.forEach(function(s) {
    if (!s.position3D) return;
    if (state.markers[s.id]) return;
    const markerEl = buildMarkerEl(s);
    wrap.append(markerEl);
    state.markers[s.id] = { el: markerEl, pos3D: s.position3D };
  });
}

function _hideAllMarkers() {
  Object.keys(state.markers).forEach(function(sid) {
    const info = state.markers[sid];
    if (info && info.el) info.el.style.display = "none";
  });
}

function _revealMarkerForSubject(subject) {
  if (!subject || !subject.position3D || !state.viewerVisible) return;
  _syncMarkerStructure();
  const info = state.markers[subject.id];
  if (!info || !info.el) return;
  const markerEl = info.el;
  markerEl.style.display   = "";
  markerEl.style.opacity   = "1";
  markerEl.style.zIndex    = "10";
  markerEl.style.transform = "translate(-50%,-100%) scale(1.12)";
  const identPill = markerEl.querySelector("[data-bcf-identity]");
  if (identPill) identPill.style.display = "flex";
  const badge = markerEl.querySelector("[data-bcf-badge]");
  if (badge) {
    const c = PRIO_MARKER_COLOR[subject.priority] || "#2563eb";
    badge.style.boxShadow   = "0 0 0 3px "+c+"44, 0 3px 14px rgba(0,0,0,0.22)";
    badge.style.borderColor = c;
  }
}

// ─────────────────────────────────────────────
// RENDER FUNCTIONS
// ─────────────────────────────────────────────
function renderSubjectList() {
  const list = DOM.subjectList;
  if (!list) return;

  const subs = state.subjects.filter(function(s) {
    return !state.search || s.title.toLowerCase().indexOf(state.search) >= 0 || (s.zone||"").toLowerCase().indexOf(state.search) >= 0;
  });

  if (!subs.length) {
    list.innerHTML = "";
    list.append(el("div", { style:"padding:24px;text-align:center;color:#aaa;font-size:13px;" },
      state.subjects.length ? "Aucun sujet trouvé" : "Aucun sujet. Cliquez droit sur un élément 3D pour créer un sujet."));
    return;
  }

  const existingCards = new Map();
  list.querySelectorAll("[data-id]").forEach(function(card) { existingCards.set(card.dataset.id, card); });

  const newIds = new Set(subs.map(function(s) { return String(s.id); }));
  existingCards.forEach(function(card, id) { if (!newIds.has(id)) card.remove(); });

  subs.forEach(function(s, idx) {
    const sid    = String(s.id);
    const active = s.id === state.activeId;
    const msgs   = state.messages[s.id] || [];
    let card = existingCards.get(sid);
    if (!card) {
      card = _buildSubjectCard(s, active, msgs);
      const refNode = list.children[idx] || null;
      list.insertBefore(card, refNode);
    } else {
      _updateSubjectCard(card, s, active, msgs);
      const refNode = list.children[idx] || null;
      if (card !== refNode) list.insertBefore(card, refNode);
    }
  });
}

function _buildSubjectCard(s, active, msgs) {
  const card = el("button", { "data-id": s.id, "data-active": active ? "true" : "false", style: _cardStyle(active) });
  _fillCardContent(card, s, active, msgs);
  _attachCardEvents(card, s);
  return card;
}

function _updateSubjectCard(card, s, active, msgs) {
  const wasActive = card.dataset.active === "true";
  const titleEl = card.querySelector("[data-subject-title]");
  if (wasActive === active && titleEl && titleEl.textContent === s.title) return;
  card.dataset.active = active ? "true" : "false";
  card.style.cssText  = _cardStyle(active);
  card.innerHTML      = "";
  _fillCardContent(card, s, active, msgs);
  _attachCardEvents(card, s);
}

function _cardStyle(active) {
  return [
    "display:flex","align-items:flex-start","gap:10px","width:100%",
    "padding:"+(active?"13px 16px":"10px 14px"),
    "background:"+(active?"linear-gradient(135deg,#dbeafe 0%,#eff6ff 100%)":"transparent"),
    "border:none","border-left:3px solid "+(active?"#2563eb":"transparent"),
    "cursor:pointer","text-align:left","border-bottom:1px solid #f3f4f6",
    "transition:all 0.22s cubic-bezier(.4,0,.2,1)",
    "transform:"+(active?"scale(1.012)":"scale(1)"),
    "box-shadow:"+(active?"0 2px 14px rgba(37,99,235,.16)":"none"),
    "position:relative","outline:none",
  ].join(";");
}

function _fillCardContent(card, s, active, msgs) {
  const authorName = s.authorDisplay || (s.author && s.author.includes("@") ? s.author.split("@")[0] : s.author) || "?";
  card.append(avatarEl(authorName, active?38:34));
  const info = el("div", { style:"flex:1;min-width:0;" });
  const titleRow = el("div", { style:"display:flex;align-items:center;gap:6px;margin-bottom:4px;" });
  titleRow.append(el("span", {
    "data-subject-title": "1",
    style: "font-size:"+(active?"13px":"12px")+";font-weight:"+(active?"800":"700")+";color:"+(active?"#1d4ed8":"#111")+";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:155px;",
  }, s.title));
  info.append(titleRow);
  const badges = el("div", { style:"display:flex;gap:5px;align-items:center;flex-wrap:wrap;" });
  badges.append(statusBadge(s.status));
  badges.append(prioBadge(s.priority));
  info.append(badges);
  const meta = el("div", { style:"font-size:10px;color:#aaa;margin-top:3px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;" });
  meta.append(document.createTextNode((s.zone||"") + (s.zone?" — ":"") + authorName));
  if (msgs.length > 0) meta.append(el("span", { style:"color:"+(active?"#2563eb":"#9ca3af")+";font-weight:"+(active?"600":"400")+";" }, " — "+msgs.length+" msg"));
  if (s.position3D)    meta.append(el("span", { style:"color:#2563eb;font-size:10px;font-weight:600;", title:"Position 3D enregistrée" }, " ● GPS"));
  // Date de création
  if (s.createdAt) {
    const dateStr = new Date(s.createdAt).toLocaleString("fr-FR", { day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" });
    meta.append(el("span", { style:"color:#cbd5e1;font-size:10px;" }, " · " + dateStr));
  }
  info.append(meta);
  card.append(info);
}

function _attachCardEvents(card, s) {
  card.addEventListener("click", function() { selectSubject(s.id); });
  card.addEventListener("mouseenter", function() {
    if (s.id !== state.activeId) { card.style.background="#f0f7ff"; card.style.borderLeftColor="#93c5fd"; }
  });
  card.addEventListener("mouseleave", function() {
    if (s.id !== state.activeId) { card.style.background="transparent"; card.style.borderLeftColor="transparent"; }
  });
}

function renderMessages() {
  const wrap = DOM.msgList;
  if (!wrap) return;
  wrap.innerHTML = "";

  const msgs = state.messages[state.activeId] || [];
  if (!msgs.length) {
    wrap.append(el("div", { style:"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#aaa;gap:10px;padding:40px 0;" },
      el("div", { style:"font-size:32px;" }, "💬"),
      el("div", { style:"font-size:14px;font-weight:600;color:#374151;" }, "Aucun message"),
      el("div", { style:"font-size:12px;" }, "Soyez le premier à commenter ce sujet !")
    ));
    return;
  }

  msgs.forEach(function(msg) {
    const parent = msg.replyTo ? msgs.find(function(m) { return m.id === msg.replyTo; }) : null;
    const bubble = el("div", { style:"display:flex;gap:10px;align-items:flex-start;padding:6px 0;" });
    const msgName = displayName(msg);
    bubble.append(avatarEl(msgName, 30));
    const right = el("div", { style:"flex:1;min-width:0;" });

    const hdr = el("div", { style:"display:flex;align-items:baseline;gap:8px;margin-bottom:3px;flex-wrap:wrap;" });
    hdr.append(el("span", { style:"font-size:12px;font-weight:700;color:#111;" }, msgName));
    // Email auteur
    if (msg.author && msg.author.includes("@")) {
      hdr.append(el("span", { style:"font-size:10px;color:#9ca3af;" }, msg.author));
    }
    hdr.append(el("span", { style:"font-size:10px;color:#aaa;" }, timeAgo(msg.createdAt)));
    right.append(hdr);

    if (parent) {
      const parentName = displayName(parent);
      const preview = el("div", { style:"background:#eff6ff;border-left:3px solid #93c5fd;border-radius:0 6px 6px 0;padding:4px 10px;font-size:11px;color:#6b7280;margin-bottom:5px;max-height:40px;overflow:hidden;" });
      preview.append(el("strong", { style:"color:#1d4ed8;" }, parentName));
      preview.append(document.createTextNode(" " + parent.text.slice(0,80) + (parent.text.length>80?"...":"")));
      right.append(preview);
    }

    right.append(el("div", { style:"background:#f8fafc;border:1px solid #e5e7eb;border-radius:4px 12px 12px 12px;padding:8px 12px;font-size:13px;color:#1f2937;line-height:1.5;word-break:break-word;" }, msg.text));

    const replyBtn = el("button", { style:"background:none;border:none;cursor:pointer;font-size:11px;color:#9ca3af;padding:3px 0;margin-top:3px;font-family:inherit;transition:color 0.15s;" }, "Répondre");
    replyBtn.addEventListener("click", function() { setReply(msg); });
    replyBtn.addEventListener("mouseenter", function() { replyBtn.style.color="#2563eb"; });
    replyBtn.addEventListener("mouseleave", function() { replyBtn.style.color="#9ca3af"; });
    right.append(replyBtn);

    bubble.append(right);
    wrap.append(bubble);
  });

  wrap.scrollTop = wrap.scrollHeight;
}

function renderChatHeader() {
  const hdr = DOM.chatHeader;
  if (!hdr) return;
  hdr.innerHTML = "";

  const s = state.subjects.find(function(x) { return x.id === state.activeId; });
  if (!s) {
    hdr.append(el("div", { style:"padding:20px;color:#aaa;font-size:13px;" }, "Sélectionnez un sujet"));
    return;
  }

  const msgs = state.messages[s.id] || [];
  const authors = [];
  msgs.forEach(function(m) { if (authors.indexOf(m.author)<0) authors.push(m.author); });

  const left = el("div", { style:"flex:1;min-width:0;" });
  const titleRow = el("div", { style:"display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;" });
  titleRow.append(el("span", { style:"font-size:14px;font-weight:700;color:#111;" }, s.title));
  titleRow.append(statusBadge(s.status));
  titleRow.append(prioBadge(s.priority));
  left.append(titleRow);

  const authorName = s.authorDisplay || (s.author && s.author.includes("@") ? s.author.split("@")[0] : s.author) || "—";
  const subLine = el("div", { style:"font-size:11px;color:#aaa;display:flex;align-items:center;gap:6px;flex-wrap:wrap;" });

  // Auteur avec email
  const authorText = s.author && s.author.includes("@")
    ? authorName + " (" + s.author + ")"
    : authorName;

  subLine.append(document.createTextNode((s.type||"") + " — " + (s.zone||"—") + " — Créé par " + authorText));

  // Date de création
  if (s.createdAt) {
    const dateStr = new Date(s.createdAt).toLocaleString("fr-FR", { day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" });
    subLine.append(el("span", { style:"color:#cbd5e1;" }, "· " + dateStr));
  }

  subLine.append(el("span", { style:"color:#cbd5e1;" }, "— " + msgs.length + " message" + (msgs.length!==1?"s":"")));

  if (s.position3D || s.expressId) {
    const navBtn = el("button", {
      style: "display:inline-flex;align-items:center;gap:5px;padding:3px 10px;background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe;border-radius:20px;font-size:10px;font-weight:600;cursor:pointer;font-family:inherit;transition:all 0.15s;margin-left:4px;",
    });
    navBtn.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#2563eb' stroke-width='2' width='10' height='10'><circle cx='12' cy='10' r='3'/><path d='M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z'/></svg> Voir dans le modèle";
    navBtn.addEventListener("click", function() {
      const subject = state.subjects.find(function(x) { return x.id === state.activeId; });
      if (!subject) return;
      showNavOverlay(subject.title, 900);
      _requestNavigation(subject);
      setTimeout(hideNavOverlay, 1000);
    });
    navBtn.addEventListener("mouseenter", function() { navBtn.style.background="#dbeafe"; });
    navBtn.addEventListener("mouseleave", function() { navBtn.style.background="#eff6ff"; });
    subLine.append(navBtn);
  }

  left.append(subLine);
  hdr.append(left);

  const avsWrap = el("div", { style:"display:flex;flex-direction:row-reverse;margin-left:8px;" });
  authors.slice(0,5).forEach(function(authorEmail, i) {
    const relatedMsg = msgs.find(function(m) { return m.author === authorEmail; });
    const aName = relatedMsg ? displayName(relatedMsg) : (authorEmail.includes("@") ? authorEmail.split("@")[0] : authorEmail);
    const av = avatarEl(aName, 26);
    av.style.marginLeft = i===0?"0":"-8px";
    av.style.zIndex     = String(5-i);
    av.title            = aName + (authorEmail.includes("@") ? " — " + authorEmail : "");
    avsWrap.append(av);
  });
  hdr.append(avsWrap);
}

function renderReplyBar() {
  const bar = DOM.replyBar;
  if (!bar) return;
  if (!state.replyTo) { bar.style.display="none"; return; }
  bar.style.display = "flex";
  bar.innerHTML = "";
  const replyName = displayName(state.replyTo);
  const txt = el("span", { style:"flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#1d4ed8;" });
  txt.innerHTML = "Réponse à <strong>"+replyName+"</strong> : "+state.replyTo.text.slice(0,60)+"...";
  const x = el("button", { style:"background:none;border:none;cursor:pointer;color:#aaa;font-size:18px;line-height:1;padding:0 2px;" }, "×");
  x.addEventListener("click", function() { state.replyTo=null; renderReplyBar(); });
  bar.append(txt, x);
}

function renderUserFooter() {
  const foot = DOM.userFooter;
  if (!foot) return;
  foot.innerHTML = "";

  const displayStr = state.userDisplay && state.userDisplay !== "utilisateur@local"
    ? state.userDisplay
    : (state.username && state.username.includes("@") ? state.username.split("@")[0] : state.username || "Utilisateur");
  const role = state.userRole || "Collaborateur";

  foot.append(avatarEl(displayStr, 26));

  const info = el("div", { style:"flex:1;min-width:0;" });
  info.append(el("div", {
    style: "font-size:11px;font-weight:600;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
  }, displayStr));
  // Email visible dans le footer
  if (state.username && state.username.includes("@")) {
    info.append(el("div", {
      style: "font-size:10px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
    }, state.username));
  } else {
    info.append(el("div", { style:"font-size:10px;color:#6b7280;" }, role));
  }
  foot.append(info);

  // Indicateur WS
  const wsIndicator = el("div", {
    id: "bcf-ws-indicator",
    style: "width:8px;height:8px;border-radius:50%;background:#e5e7eb;flex-shrink:0;transition:background 0.4s;",
    title: "WebSocket déconnecté",
  });
  foot.append(wsIndicator);
  _updateWsIndicator();
}

function _updateWsIndicator() {
  const dot = document.getElementById("bcf-ws-indicator");
  if (!dot) return;
  const connected = _ws && _ws.readyState === WebSocket.OPEN;
  dot.style.background = connected ? "#16a34a" : "#f59e0b";
  dot.style.boxShadow  = connected ? "0 0 0 2px #dcfce7" : "0 0 0 2px #fef3c7";
  dot.title            = connected ? "Temps réel actif" : "Reconnexion en cours…";
  setTimeout(_updateWsIndicator, 1500);
}

// ─────────────────────────────────────────────
// SELECT SUBJECT
// ─────────────────────────────────────────────
function selectSubject(sid) {
  state.activeId = sid;
  state.replyTo  = null;

  renderSubjectList();
  renderChatHeader();
  renderMessages();
  renderReplyBar();

  const subject = state.subjects.find(function(s) { return s.id === sid; });

  if (subject && state.viewerVisible) {
    showFocusLabel(subject);
    showNavOverlay(subject.title, 900);
    _requestNavigation(subject);
    setTimeout(hideNavOverlay, 1000);
    if (subject.position3D) {
      _syncMarkerStructure();
      _revealMarkerForSubject(subject);
    }
  }

  if (DOM.composeInput) {
    setTimeout(function() { if (DOM.composeInput) DOM.composeInput.focus(); }, 30);
  }

  setTimeout(function() {
    const card = DOM.subjectList && DOM.subjectList.querySelector("[data-active='true']");
    if (card) card.scrollIntoView({ block:"nearest", behavior:"smooth" });
  }, 50);
}

function setReply(msg) {
  state.replyTo = msg;
  renderReplyBar();
  if (DOM.composeInput) DOM.composeInput.focus();
}

// ─────────────────────────────────────────────
// ENVOI DE MESSAGE
// ─────────────────────────────────────────────
function _ensureUsername() {
  if (state.username) return;
  try {
    const raw = sessionStorage.getItem("current_user");
    if (raw) {
      const u = JSON.parse(raw);
      if (u && (u.email || u.nom)) {
        state.username    = u.email || u.nom;
        state.userDisplay = u.nom   || u.email;
        state.userRole    = u.role  || "Collaborateur";
        renderUserFooter();
        return;
      }
    }
  } catch {}
  console.warn("[BCF] state.username vide — profil de secours utilisé.");
  state.username    = "utilisateur@local";
  state.userDisplay = "Utilisateur local";
  state.userRole    = state.userRole || "Collaborateur";
  renderUserFooter();
}

function sendMessage() {
  const input = DOM.composeInput;
  if (!input) return;
  const text = input.value.trim();
  if (!text || !state.activeId) return;

  _ensureUsername();

  const msg = {
    id:            uid(),
    author:        state.username,
    authorDisplay: state.userDisplay || state.username,
    text:          text,
    replyTo:       state.replyTo ? state.replyTo.id : null,
    createdAt:     new Date().toISOString(),
  };

  const updated = loadMsgs(state.activeId).concat([msg]);
  saveMsgs(state.activeId, updated);
  state.messages[state.activeId] = updated;
  state._lastMsgChecksums[state.activeId] = _msgsChecksum(state.activeId, updated);

  // ── Broadcast WebSocket ──
  _wsSend("new_message", {
    subject_id:   state.activeId,
    author_email: msg.author,
    author_name:  msg.authorDisplay,
    text_preview: msg.text.slice(0, 80),
    timestamp:    msg.createdAt,
    message:      msg,   // payload complet pour machines distantes
  });

  state.replyTo  = null;
  input.value    = "";
  input.style.height = "auto";
  if (DOM.sendBtn) {
    DOM.sendBtn.style.background="#e5e7eb";
    const svg = DOM.sendBtn.querySelector("svg");
    if (svg) svg.style.stroke="#aaa";
  }

  renderMessages();
  renderReplyBar();
  renderSubjectList();
  renderChatHeader();
}

// ─────────────────────────────────────────────
// CRÉATION D'UN SUJET
// ─────────────────────────────────────────────
function addSubject(data) {
  _ensureUsername();

  const sub = {
    id:            uid(),
    title:         data.title,
    type:          data.type      || "Problème",
    priority:      data.priority  || "Normale",
    status:        data.status    || "Actif",
    zone:          data.zone      || "",
    author:        state.username,
    authorDisplay: state.userDisplay || state.username,
    createdAt:     new Date().toISOString(),
    position3D:    data.position3D || null,
    expressId:     data.expressId  || null,
    radius:        data.radius     || null,
  };

  const list = loadSubjects();
  list.push(sub);
  saveSubjects(list);
  state.subjects = list;
  state.messages[sub.id] = [];
  saveMsgs(sub.id, []);

  if (data.initialMessage && data.initialMessage.trim()) {
    const msg = {
      id:            uid(),
      author:        sub.author,
      authorDisplay: sub.authorDisplay,
      text:          data.initialMessage.trim(),
      replyTo:       null,
      createdAt:     new Date().toISOString(),
    };
    state.messages[sub.id] = [msg];
    saveMsgs(sub.id, [msg]);
    state._lastMsgChecksums[sub.id] = _msgsChecksum(sub.id, [msg]);
  } else {
    state._lastMsgChecksums[sub.id] = _msgsChecksum(sub.id, []);
  }

  state._lastSubjectsChecksum = _subjectsChecksum(list);

  // ── Broadcast WebSocket ──
  _wsSend("new_subject", {
    title:        sub.title,
    author_email: sub.author,
    author_name:  sub.authorDisplay,
    timestamp:    sub.createdAt,
    subject:      sub,   // payload complet pour machines distantes
  });

  if (typeof state.onNewSubject === "function") state.onNewSubject(sub);

  if (!state.viewerVisible) {
    _hideWelcomeScreen();
    setTimeout(function() {
      showViewer();
      setTimeout(function() {
        state.viewerVisible = true;
        state.activeId = sub.id;
        renderSubjectList();
        renderChatHeader();
        renderMessages();
        renderReplyBar();
        if (sub.position3D) _syncMarkerStructure();
        showFocusLabel(sub);
        _requestNavigation(sub);
      }, 400);
    }, 450);
    return;
  }

  if (sub.position3D) _syncMarkerStructure();
  selectSubject(sub.id);
}

// ─────────────────────────────────────────────
// POLLING INTELLIGENT (fallback si WS indisponible)
// ─────────────────────────────────────────────
function startPolling() {
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  state.pollTimer = setInterval(function() {
    // Si WebSocket actif, le polling ne sert qu'à la synchronisation de secours
    const wsActive = _ws && _ws.readyState === WebSocket.OPEN;

    const freshSubs     = loadSubjects();
    const freshChecksum = _subjectsChecksum(freshSubs);
    if (freshChecksum !== state._lastSubjectsChecksum) {
      state.subjects              = freshSubs;
      state._lastSubjectsChecksum = freshChecksum;
      if (state.viewerVisible) _syncMarkerStructure();
      renderSubjectList();
    }

    if (state.activeId) {
      const freshMsgs     = loadMsgs(state.activeId);
      const freshMsgCheck = _msgsChecksum(state.activeId, freshMsgs);
      if (freshMsgCheck !== (state._lastMsgChecksums[state.activeId] || "")) {
        state.messages[state.activeId]          = freshMsgs;
        state._lastMsgChecksums[state.activeId] = freshMsgCheck;
        renderChatHeader();
        const ml = DOM.msgList;
        const atBottom = ml && (ml.scrollHeight - ml.scrollTop - ml.clientHeight < 80);
        if (atBottom) renderMessages();
      }
    }

    if (!wsActive) {
      // Polling complet des messages seulement si WS inactif
      state.subjects.forEach(function(s) {
        if (s.id === state.activeId) return;
        const freshMsgs     = loadMsgs(s.id);
        const freshMsgCheck = _msgsChecksum(s.id, freshMsgs);
        if (freshMsgCheck !== (state._lastMsgChecksums[s.id] || "")) {
          state.messages[s.id]          = freshMsgs;
          state._lastMsgChecksums[s.id] = freshMsgCheck;
        }
      });
    }
  }, 4000);
}

// ─────────────────────────────────────────────
// CLEANUP
// ─────────────────────────────────────────────
function destroy() {
  if (state.pollTimer)      { clearInterval(state.pollTimer);  state.pollTimer = null; }
  if (_wsReconnectTimer)    { clearTimeout(_wsReconnectTimer); _wsReconnectTimer = null; }
  if (_ws)                  { _ws.close(); _ws = null; }
  hideFocusLabel();
  _hideAllMarkers();
  hideNavOverlay();
}

// ─────────────────────────────────────────────
// MISE À JOUR DU NOM SÉLECTIONNÉ
// ─────────────────────────────────────────────
function setSelectedElementName(name) {
  const cleaned = (name && name.trim() && name !== "Élément IFC") ? name.trim() : null;
  state.lastSelectedElementName = cleaned;

  const titleInput = document.getElementById("bcf-new-subject-title-input");
  if (titleInput && cleaned) {
    if (!titleInput.dataset.userEdited) {
      titleInput.value = cleaned;
      titleInput.style.borderColor = "#2563eb";
      titleInput.style.boxShadow   = "0 0 0 3px rgba(37,99,235,0.15)";
      titleInput.style.background  = "#eff6ff";
      setTimeout(function() {
        if (titleInput.isConnected) {
          titleInput.style.background = "#fff";
          titleInput.style.borderColor = "#e5e7eb";
          titleInput.style.boxShadow   = "none";
        }
      }, 600);
    }
  }
}

// ─────────────────────────────────────────────
// SAISIE VOCALE (Web Speech API)
// ─────────────────────────────────────────────
function initVoiceInput(composeInput, sendBtn) {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) return null;

  let recognition = null;
  let isListening = false;

  const micBtn = el("button", {
    style: [
      "width:32px","height:32px","border-radius:50%",
      "background:transparent","border:none","cursor:pointer",
      "display:flex","align-items:center","justify-content:center",
      "flex-shrink:0","transition:background 0.2s,transform 0.15s",
      "position:relative","outline:none",
    ].join(";"),
    title: "Dicter un message (voix)",
  });

  const iconMic = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    width="16" height="16">
    <rect x="9" y="2" width="6" height="12" rx="3"/>
    <path d="M5 10a7 7 0 0014 0"/>
    <line x1="12" y1="17" x2="12" y2="21"/>
    <line x1="9"  y1="21" x2="15" y2="21"/>
  </svg>`;

  const iconStop = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    width="16" height="16">
    <rect x="6" y="6" width="12" height="12" rx="2"/>
  </svg>`;

  micBtn.innerHTML = iconMic;
  micBtn.style.color = "#9ca3af";

  if (!document.getElementById("bcf-voice-style")) {
    const s = document.createElement("style");
    s.id = "bcf-voice-style";
    s.textContent = [
      "@keyframes bcfMicPulse{",
      "  0%,100%{box-shadow:0 0 0 0 rgba(37,99,235,.45)}",
      "  50%{box-shadow:0 0 0 6px rgba(37,99,235,0)}",
      "}",
      ".bcf-mic-listening{",
      "  animation:bcfMicPulse 1.2s ease-in-out infinite !important;",
      "  background:#eff6ff !important;",
      "  color:#2563eb !important;",
      "}",
    ].join("");
    document.head.append(s);
  }

  function _setListening(active) {
    isListening = active;
    micBtn.classList.toggle("bcf-mic-listening", active);
    micBtn.innerHTML = active ? iconStop : iconMic;
    micBtn.style.color = active ? "#2563eb" : "#9ca3af";
    micBtn.title = active ? "Arrêter l'écoute" : "Dicter un message (voix)";
  }

  function _syncSendBtn() {
    if (!sendBtn) return;
    const has = composeInput.value.trim().length > 0;
    sendBtn.style.background = has ? "#2563eb" : "#e5e7eb";
    const svg = sendBtn.querySelector("svg");
    if (svg) svg.style.stroke = has ? "#fff" : "#aaa";
  }

  function _syncTextareaHeight() {
    composeInput.style.height = "auto";
    composeInput.style.height = Math.min(composeInput.scrollHeight, 100) + "px";
  }

  function start() {
    recognition = new SpeechRecognition();
    recognition.lang            = "fr-FR";
    recognition.continuous      = false;
    recognition.interimResults  = true;

    let baseText = composeInput.value;

    recognition.onstart = function() { _setListening(true); };

    recognition.onresult = function(e) {
      let interim = "";
      let final   = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += t;
        else                       interim += t;
      }
      composeInput.value = baseText + (final || interim);
      _syncTextareaHeight();
      _syncSendBtn();
      if (final) baseText = composeInput.value;
    };

    recognition.onerror = function(e) {
      if (e.error !== "aborted" && e.error !== "no-speech") {
        console.warn("[BCF Voice] Erreur reconnaissance :", e.error);
      }
      _setListening(false);
    };

    recognition.onend = function() { _setListening(false); };

    recognition.start();
  }

  function stop() {
    if (recognition) { recognition.stop(); recognition = null; }
    _setListening(false);
  }

  micBtn.addEventListener("click", function(e) {
    e.preventDefault();
    isListening ? stop() : start();
  });

  micBtn.addEventListener("mouseenter", function() {
    if (!isListening) micBtn.style.background = "#f3f4f6";
  });
  micBtn.addEventListener("mouseleave", function() {
    if (!isListening) micBtn.style.background = "transparent";
  });

  return micBtn;
}

// ─────────────────────────────────────────────
// DIALOG : NOUVEAU SUJET
// ─────────────────────────────────────────────
function openNewSubjectDialog(position3D, expressId, radius) {
  position3D = position3D || null;
  expressId  = expressId  || null;
  radius     = radius     || null;

  const overlay = el("div", { style:"position:fixed;inset:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:100001;backdrop-filter:blur(4px);" });

  const dialog = el("div", { style:"background:#fff;border-radius:18px;width:420px;max-width:96vw;box-shadow:0 24px 80px rgba(0,0,0,0.25);overflow:hidden;max-height:94vh;display:flex;flex-direction:column;" });

  const head = el("div", { style:"padding:22px 24px 16px;border-bottom:1px solid #f0f0f0;flex-shrink:0;background:linear-gradient(135deg,#f8faff,#eff6ff);" });
  const headRow = el("div", { style:"display:flex;align-items:center;gap:12px;margin-bottom:6px;" });
  const headIcon = el("div", { style:"width:38px;height:38px;border-radius:10px;background:linear-gradient(135deg,#2563eb,#60a5fa);display:flex;align-items:center;justify-content:center;flex-shrink:0;" });
  headIcon.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#fff' stroke-width='2' width='18' height='18'><line x1='12' y1='5' x2='12' y2='19'/><line x1='5' y1='12' x2='19' y2='12'/></svg>";

  const headText = el("div", { style:"flex:1;" });
  headText.append(el("div", { style:"font-size:16px;font-weight:800;color:#111;font-family:'Syne',sans-serif;" }, "Nouveau sujet BCF"));

  _ensureUsername();
  const currentDisplay = state.userDisplay && state.userDisplay !== "utilisateur@local"
    ? state.userDisplay
    : (state.username && state.username.includes("@") ? state.username.split("@")[0] : state.username || "Utilisateur local");

  const authorLabel = el("div", { style:"font-size:12px;color:#6b7280;margin-top:2px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;" });
  authorLabel.innerHTML = "Auteur : <strong style='color:#2563eb;'>" + _escHtml(currentDisplay) + "</strong>";
  if (state.username && state.username.includes("@")) {
    authorLabel.innerHTML += " <span style='color:#9ca3af;font-size:11px;'>(" + _escHtml(state.username) + ")</span>";
  }
  headText.append(authorLabel);
  headRow.append(headIcon, headText);

  const closeDialogBtn = el("button", { style:"background:none;border:none;cursor:pointer;color:#9ca3af;font-size:22px;line-height:1;padding:4px;transition:color 0.15s;align-self:flex-start;" }, "×");
  closeDialogBtn.addEventListener("click", function() { overlay.remove(); });
  headRow.append(closeDialogBtn);
  head.append(headRow);

  const selectedName = state.lastSelectedElementName;
  if (selectedName) {
    const elemBadge = el("div", {
      style: "display:inline-flex;align-items:center;gap:6px;padding:5px 12px;background:#dbeafe;border:1.5px solid #93c5fd;border-radius:20px;font-size:11px;font-weight:700;color:#1d4ed8;margin-top:8px;",
    });
    elemBadge.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#2563eb' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round' width='13' height='13'><path d='M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z'/><circle cx='12' cy='10' r='3'/></svg>";
    elemBadge.append(document.createTextNode("Élément sélectionné : " + selectedName));
    head.append(elemBadge);
  }

  if (position3D || expressId) {
    const gpsTag = el("div", { style:"display:inline-flex;align-items:center;gap:5px;padding:4px 10px;background:#dbeafe;border:1px solid #bfdbfe;border-radius:20px;font-size:11px;font-weight:600;color:#2563eb;margin-top:4px;" },
      expressId ? "📍 Objet IFC sélectionné (fly-to activé)" : "📍 Position 3D enregistrée dans le modèle"
    );
    head.append(gpsTag);
  }
  dialog.append(head);

  const body = el("div", { style:"padding:20px 24px;display:flex;flex-direction:column;gap:14px;overflow-y:auto;flex:1;" });

  function fieldLabel(t, required) {
    const lbl = el("div", { style:"font-size:10px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:5px;" });
    lbl.textContent = t;
    if (required) { const star = el("span", { style:"color:#ef4444;margin-left:3px;" }, "*"); lbl.append(star); }
    return lbl;
  }

  function styledSelect(opts, defVal) {
    const sel = el("select", { style:"width:100%;padding:10px 14px;border:1.5px solid #e5e7eb;border-radius:10px;font-size:13px;outline:none;background:#fafafa;font-family:inherit;cursor:pointer;color:#111;appearance:none;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:right 12px center;" });
    opts.forEach(function(o) {
      const opt = el("option", {}, o);
      if (o === defVal) opt.selected = true;
      sel.append(opt);
    });
    sel.addEventListener("keydown", function(e) { e.stopPropagation(); });
    sel.addEventListener("focus", function() { sel.style.borderColor="#2563eb"; sel.style.background="#fff"; });
    sel.addEventListener("blur",  function() { sel.style.borderColor="#e5e7eb"; sel.style.background="#fafafa"; });
    return sel;
  }

  const titleWrap = el("div");
  titleWrap.append(fieldLabel("TITRE DU SUJET", true));

  const titleInputWrapper = el("div", { style:"position:relative;" });

  const titleInp = el("input", {
    id:    "bcf-new-subject-title-input",
    style: "width:100%;padding:10px 14px;border:1.5px solid #e5e7eb;border-radius:10px;font-size:13px;outline:none;font-family:inherit;transition:border-color 0.2s,box-shadow 0.2s,background 0.2s;background:#fafafa;color:#111;",
    placeholder: "ex: Conflit MEP / Structure R+1",
  });

  if (selectedName) {
    titleInp.value = selectedName;
    titleInp.style.borderColor = "#93c5fd";
    titleInp.style.background  = "#eff6ff";
  }

  titleInp.addEventListener("input", function() {
    titleInp.dataset.userEdited = "1";
    titleInp.style.borderColor = "#e5e7eb";
    titleInp.style.background  = "#fafafa";
    const autoTag = titleInputWrapper.querySelector("[data-auto-tag]");
    if (autoTag) {
      autoTag.style.opacity    = "0";
      autoTag.style.transform  = "translateY(-4px)";
      setTimeout(function() { if (autoTag.isConnected) autoTag.remove(); }, 200);
    }
  });

  titleInp.addEventListener("keydown", function(e) { e.stopPropagation(); });
  titleInp.addEventListener("focus",   function() {
    titleInp.style.borderColor = "#2563eb";
    titleInp.style.boxShadow   = "0 0 0 3px rgba(37,99,235,0.1)";
    titleInp.style.background  = "#fff";
  });
  titleInp.addEventListener("blur", function() {
    if (!titleInp.dataset.userEdited && selectedName) {
      titleInp.style.borderColor = "#93c5fd";
      titleInp.style.background  = "#eff6ff";
    } else {
      titleInp.style.borderColor = "#e5e7eb";
      titleInp.style.background  = "#fafafa";
    }
    titleInp.style.boxShadow = "none";
  });

  titleInputWrapper.append(titleInp);

  if (selectedName) {
    const autoTag = el("div", {
      "data-auto-tag": "1",
      style: "display:inline-flex;align-items:center;gap:4px;margin-top:4px;font-size:10px;color:#2563eb;font-weight:600;transition:opacity 0.2s,transform 0.2s;",
    });
    autoTag.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#2563eb' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round' width='10' height='10'><polyline points='20 6 9 17 4 12'/></svg> Pré-rempli depuis la sélection 3D — modifiable";
    titleInputWrapper.append(autoTag);
  }

  titleWrap.append(titleInputWrapper);
  body.append(titleWrap);

  const grid1 = el("div", { style:"display:grid;grid-template-columns:1fr 1fr;gap:12px;" });
  const tW=el("div"); tW.append(fieldLabel("TYPE")); const tS=styledSelect(["Problème","Défaillance","Remarque","Demande"],"Problème"); tW.append(tS); grid1.append(tW);
  const pW=el("div"); pW.append(fieldLabel("PRIORITÉ")); const pS=styledSelect(["Critique","Haute","Normale","Basse"],"Normale"); pW.append(pS); grid1.append(pW);
  body.append(grid1);

  const grid2 = el("div", { style:"display:grid;grid-template-columns:1fr 1fr;gap:12px;" });
  const zW=el("div"); zW.append(fieldLabel("ZONE"));
  const zoneInp = el("input", {
    style:"width:100%;padding:10px 14px;border:1.5px solid #e5e7eb;border-radius:10px;font-size:13px;outline:none;font-family:inherit;transition:border-color 0.15s,box-shadow 0.15s;background:#fafafa;color:#111;",
    placeholder:"Zone A, B...",
  });
  zoneInp.addEventListener("keydown", function(e) { e.stopPropagation(); });
  zoneInp.addEventListener("focus", function() { zoneInp.style.borderColor="#2563eb"; zoneInp.style.boxShadow="0 0 0 3px rgba(37,99,235,0.1)"; zoneInp.style.background="#fff"; });
  zoneInp.addEventListener("blur",  function() { zoneInp.style.borderColor="#e5e7eb"; zoneInp.style.boxShadow="none"; zoneInp.style.background="#fafafa"; });
  zW.append(zoneInp); grid2.append(zW);
  body.append(grid2);

  const sWrap=el("div"); sWrap.append(fieldLabel("STATUT")); const sS=styledSelect(["Actif","En attente","Résolu"],"Actif"); sWrap.append(sS); body.append(sWrap);

  const sep = el("div", { style:"display:flex;align-items:center;gap:10px;margin:2px 0;" });
  sep.append(el("div",{style:"flex:1;height:1px;background:#e5e7eb;"}));
  sep.append(el("span",{style:"font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;"},"Premier message"));
  sep.append(el("div",{style:"flex:1;height:1px;background:#e5e7eb;"}));
  body.append(sep);

  const msgWrap = el("div"); msgWrap.append(fieldLabel("MESSAGE INITIAL"));
  const msgTA = el("textarea", {
    style:"width:100%;padding:10px 14px;border:1.5px solid #e5e7eb;border-radius:10px;font-size:13px;outline:none;font-family:inherit;resize:vertical;min-height:72px;background:#fafafa;color:#111;",
    placeholder:"Décrivez le problème... (optionnel)",
  });
  msgTA.addEventListener("keydown", function(e) { e.stopPropagation(); });
  msgTA.addEventListener("focus", function() { msgTA.style.borderColor="#2563eb"; msgTA.style.background="#fff"; });
  msgTA.addEventListener("blur",  function() { msgTA.style.borderColor="#e5e7eb"; msgTA.style.background="#fafafa"; });
  msgWrap.append(msgTA); body.append(msgWrap);
  dialog.append(body);

  const foot = el("div", { style:"padding:14px 24px 18px;display:flex;gap:10px;justify-content:flex-end;flex-shrink:0;border-top:1px solid #f0f0f0;background:#fafafa;" });
  const cancelBtn = el("button", {
    style:"padding:10px 20px;border-radius:10px;border:1.5px solid #e5e7eb;background:#fff;font-size:13px;font-family:inherit;color:#555;cursor:pointer;",
  }, "Annuler");
  cancelBtn.addEventListener("click", function() { overlay.remove(); });

  const nextBtn = el("button", {
    style:"padding:10px 22px;border-radius:10px;border:none;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#fff;font-size:13px;font-weight:700;font-family:inherit;cursor:pointer;box-shadow:0 4px 14px rgba(37,99,235,.35);display:flex;align-items:center;gap:8px;",
  });
  nextBtn.innerHTML = "Créer le sujet <svg viewBox='0 0 24 24' fill='none' stroke='#fff' stroke-width='2.5' width='13' height='13'><polyline points='9 18 15 12 9 6'/></svg>";
  nextBtn.addEventListener("click", function() {
    if (!titleInp.value.trim()) {
      titleInp.style.borderColor="#ef4444";
      titleInp.style.boxShadow="0 0 0 3px rgba(239,68,68,0.1)";
      titleInp.focus();
      return;
    }
    overlay.remove();
    addSubject({
      title:          titleInp.value.trim(),
      zone:           zoneInp.value.trim(),
      type:           tS.value,
      priority:       pS.value,
      status:         sS.value,
      initialMessage: msgTA.value.trim(),
      position3D:     position3D,
      expressId:      expressId,
      radius:         radius,
    });
  });

  overlay.addEventListener("keydown", function(e) { if (e.key==="Escape") overlay.remove(); });
  foot.append(cancelBtn, nextBtn);
  dialog.append(foot);
  overlay.append(dialog);
  document.body.append(overlay);
  setTimeout(function() { titleInp.focus(); titleInp.select(); }, 60);
}

// ─────────────────────────────────────────────
// BUILD PANEL
// ─────────────────────────────────────────────
function buildPanel() {
  const style = document.createElement("style");
  style.textContent = [
    "html, body { overflow: hidden !important; height: 100vh !important; }",
    "#viewer-container { position: relative !important; overflow: hidden !important; }",
    "#bcf-disc-panel * { box-sizing:border-box; }",
    "#bcf-disc-panel { font-family:'DM Sans',system-ui,sans-serif; }",
    "#bcf-disc-panel .bcf-scrollable { overflow-y: auto; overscroll-behavior: contain; }",
    "#bcf-disc-panel .bcf-scrollable::-webkit-scrollbar { width:4px; }",
    "#bcf-disc-panel .bcf-scrollable::-webkit-scrollbar-thumb { background:#e5e7eb;border-radius:4px; }",
    "@keyframes bcfNavSlideUp   {from{opacity:0;transform:translateX(-50%) translateY(16px)} to{opacity:1;transform:translateX(-50%) translateY(0)}}",
    "@keyframes bcfNavSlideDown {from{opacity:1;transform:translateX(-50%) translateY(0)} to{opacity:0;transform:translateX(-50%) translateY(12px)}}",
    "@keyframes bcfNavIcoPulse  {from{opacity:0.55;transform:scale(0.9)} to{opacity:1;transform:scale(1.1)}}",
    "@keyframes bcfLabelIn { 0%{opacity:0;transform:scale(0.82) translateY(8px)} 60%{opacity:1;transform:scale(1.04) translateY(-2px)} 100%{opacity:1;transform:scale(1) translateY(0)} }",
    "@keyframes bcfLabelOut { 0%{opacity:1;transform:scale(1) translateY(0)} 100%{opacity:0;transform:scale(0.88) translateY(6px)} }",
  ].join("\n");
  document.head.append(style);

  const panel = el("div", {
    id: "bcf-disc-panel",
    style: [
      "position:fixed","top:0","right:0",
      "width:" + PANEL_WIDTH + "px","height:100vh",
      "z-index:9500","display:none","flex-direction:row",
      "background:#fff","border-left:1px solid #e5e7eb",
      "box-shadow:-4px 0 24px rgba(0,0,0,0.10)",
      "overflow:hidden","overscroll-behavior:contain",
    ].join(";"),
  });

  const sidebar = el("div", { style:"width:240px;flex-shrink:0;border-right:1px solid #f0f0f0;display:flex;flex-direction:column;background:#fafafa;height:100%;overflow:hidden;" });

  const sHead = el("div", { style:"padding:16px 14px 12px;border-bottom:1px solid #f0f0f0;background:#fff;flex-shrink:0;" });
  const sRow  = el("div", { style:"display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;" });

  const closePanelBtn = el("button", {
    style: "background:none;border:none;cursor:pointer;color:#9ca3af;font-size:18px;line-height:1;padding:4px 6px;border-radius:6px;transition:background 0.15s,color 0.15s;",
    title: "Fermer le panneau",
  }, "×");
  closePanelBtn.addEventListener("mouseenter", function() { closePanelBtn.style.background="#f3f4f6"; closePanelBtn.style.color="#374151"; });
  closePanelBtn.addEventListener("mouseleave", function() { closePanelBtn.style.background="none"; closePanelBtn.style.color="#9ca3af"; });

  const newBtn = el("button", { style:"background:#111;color:#fff;border:none;border-radius:7px;padding:5px 10px;font-size:11px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:4px;font-family:inherit;transition:background 0.15s;" }, "+ Nouveau");
  newBtn.addEventListener("click", function() { openNewSubjectDialog(); });
  newBtn.addEventListener("mouseenter", function() { newBtn.style.background="#333"; });
  newBtn.addEventListener("mouseleave", function() { newBtn.style.background="#111"; });

  const btnRow = el("div", { style:"display:flex;align-items:center;gap:6px;" });
  btnRow.append(newBtn, closePanelBtn);
  sRow.append(el("span", { style:"font-family:'Syne',sans-serif;font-size:14px;font-weight:800;color:#111;" }, "Sujets BCF"));
  sRow.append(btnRow);
  sHead.append(sRow);

  const searchWrap = el("div", { style:"position:relative;" });
  const searchIco  = el("div", { style:"position:absolute;left:9px;top:50%;transform:translateY(-50%);opacity:0.35;pointer-events:none;" });
  searchIco.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#000' stroke-width='2' width='13' height='13'><circle cx='11' cy='11' r='8'/><line x1='21' y1='21' x2='16.65' y2='16.65'/></svg>";

  const searchInp = el("input", {
    style:"width:100%;padding:7px 10px 7px 28px;border:1px solid #e5e7eb;border-radius:8px;font-size:12px;outline:none;background:#f9fafb;font-family:inherit;transition:border-color 0.15s;color:#111;",
    placeholder:"Rechercher un sujet...",
  });
  searchInp.addEventListener("keydown", function(e) { e.stopPropagation(); });
  searchInp.addEventListener("focus", function() { searchInp.style.borderColor="#2563eb"; });
  searchInp.addEventListener("blur",  function() { searchInp.style.borderColor="#e5e7eb"; });
  searchInp.addEventListener("input", function(e) { state.search = e.target.value.toLowerCase(); renderSubjectList(); });
  searchWrap.append(searchIco, searchInp);
  sHead.append(searchWrap);
  sidebar.append(sHead);

  const subjectList = el("div", { class:"bcf-scrollable", style:"flex:1;overflow-y:auto;overscroll-behavior:contain;" });
  DOM.subjectList = subjectList;
  sidebar.append(subjectList);

  const userFooter = el("div", { style:"padding:10px 14px;border-top:1px solid #f0f0f0;background:#fff;display:flex;align-items:center;gap:9px;min-height:50px;flex-shrink:0;" });
  DOM.userFooter = userFooter;
  sidebar.append(userFooter);
  panel.append(sidebar);

  const chat = el("div", { style:"flex:1;display:flex;flex-direction:column;min-width:0;height:100%;overflow:hidden;" });

  const chatHeader = el("div", { style:"padding:14px 18px;border-bottom:1px solid #f0f0f0;background:#fff;display:flex;align-items:flex-start;gap:12px;flex-shrink:0;min-height:70px;" });
  DOM.chatHeader = chatHeader;
  chat.append(chatHeader);

  const msgList = el("div", { class:"bcf-scrollable", style:"flex:1;overflow-y:auto;padding:14px 18px;display:flex;flex-direction:column;gap:2px;overscroll-behavior:contain;" });
  DOM.msgList = msgList;
  chat.append(msgList);

  const replyBar = el("div", { style:"margin:0 14px;padding:8px 12px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;align-items:center;gap:8px;flex-shrink:0;display:none;" });
  DOM.replyBar = replyBar;
  chat.append(replyBar);

  const compose      = el("div", { style:"padding:10px 14px 12px;border-top:1px solid #f0f0f0;background:#fff;flex-shrink:0;" });
  const composeInner = el("div", { style:"display:flex;gap:8px;align-items:flex-end;background:#f9fafb;border:1.5px solid #e5e7eb;border-radius:12px;padding:7px 9px 7px 13px;transition:border-color 0.2s;" });

  const composeInput = el("textarea", {
    style:"flex:1;border:none;outline:none;resize:none;background:transparent;font-size:13px;color:#111;line-height:1.5;max-height:100px;overflow-y:auto;font-family:inherit;",
    placeholder:"Écrire un message...",
    rows:"1",
  });
  DOM.composeInput = composeInput;
  composeInput.addEventListener("keydown", function(e) {
    e.stopPropagation();
    if (e.key==="Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  composeInput.addEventListener("focus", function() { composeInner.style.borderColor="#2563eb"; });
  composeInput.addEventListener("blur",  function() { composeInner.style.borderColor="#e5e7eb"; });
  composeInput.addEventListener("input", function() {
    composeInput.style.height = "auto";
    composeInput.style.height = Math.min(composeInput.scrollHeight, 100) + "px";
    const has = composeInput.value.trim().length > 0;
    sendBtn.style.background = has ? "#2563eb" : "#e5e7eb";
    const svg = sendBtn.querySelector("svg");
    if (svg) svg.style.stroke = has ? "#fff" : "#aaa";
  });

  const sendBtn = el("button", { style:"width:32px;height:32px;border-radius:50%;background:#e5e7eb;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background 0.2s;" });
  sendBtn.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='#aaa' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' width='13' height='13'><line x1='22' y1='2' x2='11' y2='13'/><polygon points='22 2 15 22 11 13 2 9 22 2'/></svg>";
  sendBtn.addEventListener("click", sendMessage);
  DOM.sendBtn = sendBtn;

  const micBtn = initVoiceInput(composeInput, sendBtn);
  if (micBtn) {
    composeInner.append(composeInput, micBtn, sendBtn);
  } else {
    composeInner.append(composeInput, sendBtn);
  }

  compose.append(composeInner);
  compose.append(el("div", { style:"font-size:10px;color:#bbb;margin-top:4px;padding-left:4px;" }, "Entrée pour envoyer · Shift+Entrée pour la ligne · Actualisation toutes les 4s"));
  chat.append(compose);
  panel.append(chat);

  document.body.append(panel);
  return { panel, closePanelBtn };
}

// ─────────────────────────────────────────────
// EXPORT PRINCIPAL : initBCFDiscussion
// ─────────────────────────────────────────────
export function initBCFDiscussion(toggleButtonEl, viewerInstance, options) {
  viewerInstance = viewerInstance || null;
  options        = options        || {};

  const cu = options.currentUser || {};

  if (!cu.email && !cu.displayName) {
    try {
      const raw = sessionStorage.getItem("current_user");
      if (raw) {
        const u = JSON.parse(raw);
        if (u && (u.email || u.nom)) {
          cu.email       = u.email || u.nom;
          cu.displayName = u.nom   || u.email;
          cu.role        = u.role  || "Collaborateur";
        }
      }
    } catch {}
  }

  state.username    = cu.email       || cu.username || "";
  state.userDisplay = cu.displayName || cu.name     || state.username || "";
  state.userRole    = cu.role        || "";

  if (!state.username) {
    console.warn(
      "[BCF] options.currentUser.email manquant.\n" +
      "Vérifiez que sessionStorage['current_user'] est défini après le login.\n" +
      "Un profil de secours sera utilisé si nécessaire."
    );
  }

  seedIfEmpty();

  state.subjects = loadSubjects();
  state.subjects.forEach(function(s) { state.messages[s.id] = loadMsgs(s.id); });
  state.viewer   = viewerInstance;

  state._lastSubjectsChecksum = _subjectsChecksum(state.subjects);
  state.subjects.forEach(function(s) {
    state._lastMsgChecksums[s.id] = _msgsChecksum(s.id, state.messages[s.id] || []);
  });

  state.onNewSubject = typeof options.onNewSubject === "function" ? options.onNewSubject : null;
  state.onNavigate   = typeof options.onNavigate   === "function" ? options.onNavigate   : null;

  blockGlobalScroll();

  const built = buildPanel();
  const panel = built.panel;
  const closePanelBtn = built.closePanelBtn;

  renderSubjectList();
  renderUserFooter();

  if (state.subjects.length > 0) {
    state.viewerVisible = true;
    renderChatHeader();
    renderMessages();
    renderReplyBar();
    setTimeout(function() { _syncMarkerStructure(); }, 500);
  } else {
    state.viewerVisible = false;
    hideViewerInitially();
  }

  startPolling();

  // ── Connexion WebSocket temps réel ──
  _wsConnect();

  let isOpen = false;

  function open() {
    isOpen = true;
    panel.style.display = "flex";
    openOverlayPanel(panel);
    if (toggleButtonEl) toggleButtonEl.classList.add("active");
    renderSubjectList();
    if (state.viewerVisible) _syncMarkerStructure();
    if (state.activeId) {
      const subject = state.subjects.find(function(s) { return s.id === state.activeId; });
      if (subject && state.viewerVisible) showFocusLabel(subject);
      setTimeout(function() { if (DOM.composeInput) DOM.composeInput.focus(); }, 80);
    }
  }

  function close() {
    isOpen = false;
    closeOverlayPanel(panel);
    if (toggleButtonEl) toggleButtonEl.classList.remove("active");
    hideFocusLabel();
    _hideAllMarkers();
    hideNavOverlay();
  }

  function toggle() { isOpen ? close() : open(); }

  closePanelBtn.addEventListener("click", close);
  if (toggleButtonEl) toggleButtonEl.addEventListener("click", toggle);
  window.addEventListener("keydown", function(e) { if (e.key==="Escape" && isOpen) close(); });

  return {
    toggle,
    open,
    close,
    panel,
    destroy,
    openNewSubjectDialog,
    showFocusLabel,
    hideFocusLabel,
    showNavOverlay,
    hideNavOverlay,
    setSelectedElementName,
  };
}