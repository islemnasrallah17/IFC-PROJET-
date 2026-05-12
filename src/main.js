import { CameraProjections, IfcViewerAPI } from "web-ifc-viewer";
import { createSideMenuButton } from "./utils/gui-creator";
import { initBCFDiscussion } from './bcf-discussion.js';
import {
  IFCSPACE,
  IFCOPENINGELEMENT,
  IFCFURNISHINGELEMENT,
  IFCWALL,
  IFCWINDOW,
  IFCCURTAINWALL,
  IFCMEMBER,
  IFCPLATE,
} from "web-ifc";
import {
  MeshBasicMaterial,
  LineBasicMaterial,
  Color,
  Vector2,
  Vector3,
  Box3,
  DepthTexture,
  WebGLRenderTarget,
  Material,
  BufferGeometry,
  BufferAttribute,
  Mesh,
} from "three";

import { ClippingEdges } from "web-ifc-viewer/dist/components/display/clipping-planes/clipping-edges";
import Stats from "stats.js/src/Stats";

// ============================================================
// ===== PARAMÈTRES FLY-TO =====
// Si vous modifiez SMOOTH_TIME ici, mettez à jour NAV_OVERLAY_DURATION
// dans bcf-discussion.js en conséquence : SMOOTH_TIME × 1000 + 200
// ============================================================

const NAV = {
  FIXED_VIEW_DIST : 8.0,
  MIN_DIST        : 1.5,
  MAX_DIST        : 120,
  ELEV_ANGLE      : 28,
  SMOOTH_TIME     : 0.65,   // secondes — synchronisé avec bcf-discussion.js NAV_OVERLAY_DURATION
  BBOX_MARGIN     : 2.4,
};

// ============================================================
// ===== INITIALISATION DU VIEWER IFC =====
// ============================================================

const container = document.getElementById("viewer-container");

const viewer = new IfcViewerAPI({
  container,
  backgroundColor: new Color(126, 126, 126),
});

viewer.axes.setAxes();
viewer.grid.setGrid();
viewer.shadowDropper.darkness = 0;

const manager = viewer.IFC.loader.ifcManager;
viewer.IFC.setWasmPath("files/");

viewer.IFC.loader.ifcManager.applyWebIfcConfig({
  USE_FAST_BOOLS    : true,
  COORDINATE_TO_ORIGIN: true,
});

viewer.context.renderer.postProduction.active = false;

// ============================================================
// ===== MATÉRIAUX DE SÉLECTION =====
// ============================================================

viewer.IFC.selector.selection.material = new MeshBasicMaterial({
  color      : new Color(0x00BFFF),
  transparent: true,
  opacity    : 0.55,
  depthTest  : false,
});

viewer.IFC.selector.preselection.material = new MeshBasicMaterial({
  color      : new Color(0xff1493),
  transparent: true,
  opacity    : 0.3,
  depthTest  : false,
});

let first = true;
let model;

// ============================================================
// ===== RÉSOLUTION CAMÉRA / CONTROLS (sans cache) =====
// ============================================================

function _getCamera() {
  try {
    const ic = viewer.context.ifcCamera;
    return (
      ic?.activeCamera      ??
      ic?.perspectiveCamera ??
      viewer.context.getCamera?.()   ??
      null
    );
  } catch { return null; }
}

function _getControls() {
  try {
    const ic = viewer.context.ifcCamera;
    return ic?.cameraControls ?? viewer.context.controls ?? null;
  } catch { return null; }
}

function _getControlsTarget(controls) {
  try {
    if (typeof controls.getTarget === "function") {
      const t = new Vector3();
      controls.getTarget(t);
      return t;
    }
    if (controls.target instanceof Vector3) return controls.target.clone();
  } catch {}
  return new Vector3();
}

function _setControlsTarget(controls, targetVec) {
  try {
    if (typeof controls.setTarget === "function") {
      controls.setTarget(targetVec.x, targetVec.y, targetVec.z, false);
      return;
    }
    if (controls.target instanceof Vector3) {
      controls.target.copy(targetVec);
    }
  } catch {}
}

// ============================================================
// ===== SYNCHRONISATION DU PIVOT APRÈS FLY-TO =====
// ============================================================

function _syncPivotAfterFly(controls, targetPoint) {
  if (!controls || !targetPoint) return;
  try {
    _setControlsTarget(controls, targetPoint);
    if (typeof controls.update === "function") controls.update(0);
  } catch (e) {
    console.debug("_syncPivotAfterFly:", e);
  }
}

// ============================================================
// ===== LIBÉRATION CAMÉRA APRÈS FLY-TO =====
// [MODIFIÉ] Guard "déjà libéré" : si controls.enabled est déjà true,
//           on sort immédiatement pour éviter le double appel
//           (scheduleRelease + _cancelCurrentFly simultanés).
// ============================================================

function _releaseFly(controls, targetPoint) {
  if (!controls) return;
  // [MODIFIÉ] Guard : si les controls sont déjà libérés, ne rien faire
  if (controls.enabled) return;
  try {
    controls.enabled = true;

    if (typeof controls.saveState === "function") {
      controls.saveState();
    }

    _syncPivotAfterFly(controls, targetPoint);

    if (typeof controls.update === "function") controls.update(0);
    if (typeof controls.stop   === "function") controls.stop();

    const cam = _getCamera();
    if (cam) {
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix?.();
    }
  } catch (e) {
    console.debug("_releaseFly:", e);
  }
}

// ============================================================
// ===== ÉTAT DE VOL UNIFIÉ =====
// ============================================================

const _flyState = {
  rafId      : null,
  cancelTk   : 0,
  releaseTimer: null,
  controls   : null,
  targetPoint: null,
};

function _cancelCurrentFly() {
  _flyState.cancelTk++;

  if (_flyState.rafId) {
    cancelAnimationFrame(_flyState.rafId);
    _flyState.rafId = null;
  }
  if (_flyState.releaseTimer) {
    clearTimeout(_flyState.releaseTimer);
    _flyState.releaseTimer = null;
  }

  if (_flyState.controls) {
    _releaseFly(_flyState.controls, _flyState.targetPoint);
    _flyState.controls    = null;
    _flyState.targetPoint = null;
  }
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ============================================================
// ===== FLY-TO CAMÉRA =====
// ============================================================

function flyToPoint(targetPoint, dist) {
  _cancelCurrentFly();
  const myToken = _flyState.cancelTk;

  const controls = _getControls();
  const cam      = _getCamera();
  if (!cam || !controls) return;

  _flyState.controls    = controls;
  _flyState.targetPoint = targetPoint.clone();
  controls.enabled      = false;

  const viewDist = Math.max(
    NAV.MIN_DIST,
    Math.min(NAV.MAX_DIST, dist ?? NAV.FIXED_VIEW_DIST)
  );

  const camPos   = cam.position.clone();
  const toTarget = new Vector3().subVectors(targetPoint, camPos);

  const azimuth = toTarget.lengthSq() > 0.01
    ? Math.atan2(toTarget.x, toTarget.z)
    : Math.atan2(camPos.x - targetPoint.x, camPos.z - targetPoint.z);

  const elevRad = (NAV.ELEV_ANGLE * Math.PI) / 180;
  const endCam  = new Vector3(
    targetPoint.x + viewDist * Math.sin(azimuth) * Math.cos(elevRad),
    targetPoint.y + viewDist * Math.sin(elevRad),
    targetPoint.z + viewDist * Math.cos(azimuth) * Math.cos(elevRad)
  );

  function scheduleRelease(delayMs) {
    if (_flyState.releaseTimer) clearTimeout(_flyState.releaseTimer);
    _flyState.releaseTimer = setTimeout(function() {
      _flyState.releaseTimer = null;
      _releaseFly(controls, targetPoint);
      if (_flyState.controls === controls) {
        _flyState.controls    = null;
        _flyState.targetPoint = null;
      }
    }, delayMs);
  }

  if (typeof controls.setLookAt === "function") {
    try {
      if (typeof controls.smoothTime !== "undefined") {
        controls.smoothTime = NAV.SMOOTH_TIME;
      }
      controls.setLookAt(
        endCam.x,      endCam.y,      endCam.z,
        targetPoint.x, targetPoint.y, targetPoint.z,
        true
      );
      scheduleRelease((NAV.SMOOTH_TIME * 1000) + 120);
      return;
    } catch (e) {
      console.debug("flyToPoint — setLookAt a échoué, fallback RAF:", e);
    }
  }

  const startCam    = camPos.clone();
  const startTarget = _getControlsTarget(controls);
  const endTarget   = targetPoint.clone();

  const travelDist = startCam.distanceTo(endCam);
  const lift       = travelDist > 0.5 ? travelDist * 0.12 : 0;
  const midCam = new Vector3(
    (startCam.x + endCam.x) * 0.5,
    Math.max(startCam.y, endCam.y) + lift,
    (startCam.z + endCam.z) * 0.5
  );
  const midTarget = new Vector3(
    (startTarget.x + endTarget.x) * 0.5,
    (startTarget.y + endTarget.y) * 0.5,
    (startTarget.z + endTarget.z) * 0.5
  );

  const duration  = NAV.SMOOTH_TIME * 1000;
  const startTime = performance.now();

  function tick(ts) {
    if (myToken !== _flyState.cancelTk) {
      _releaseFly(controls, targetPoint);
      _flyState.rafId = null;
      return;
    }

    const raw = Math.min((ts - startTime) / duration, 1);
    const t   = easeInOutCubic(raw);
    const u   = 1 - t;

    const camNow = new Vector3(
      u*u*startCam.x    + 2*u*t*midCam.x    + t*t*endCam.x,
      u*u*startCam.y    + 2*u*t*midCam.y    + t*t*endCam.y,
      u*u*startCam.z    + 2*u*t*midCam.z    + t*t*endCam.z
    );
    const lookNow = new Vector3(
      u*u*startTarget.x + 2*u*t*midTarget.x + t*t*endTarget.x,
      u*u*startTarget.y + 2*u*t*midTarget.y + t*t*endTarget.y,
      u*u*startTarget.z + 2*u*t*midTarget.z + t*t*endTarget.z
    );

    const c  = _getCamera();
    const ct = _getControls();
    if (c && ct) {
      if (typeof ct.setLookAt === "function") {
        ct.setLookAt(camNow.x, camNow.y, camNow.z, lookNow.x, lookNow.y, lookNow.z, false);
      } else {
        c.position.copy(camNow);
        c.lookAt(lookNow);
        _setControlsTarget(ct, lookNow);
        if (typeof ct.update === "function") ct.update();
      }
    }

    if (raw < 1) {
      _flyState.rafId = requestAnimationFrame(tick);
    } else {
      const cf  = _getCamera();
      const ctf = _getControls();
      if (cf && ctf) {
        if (typeof ctf.setLookAt === "function") {
          ctf.setLookAt(endCam.x, endCam.y, endCam.z, endTarget.x, endTarget.y, endTarget.z, false);
        } else {
          cf.position.copy(endCam);
          cf.lookAt(endTarget);
          _setControlsTarget(ctf, endTarget);
        }
      }
      _flyState.rafId = null;
      scheduleRelease(60);
    }
  }

  _flyState.rafId = requestAnimationFrame(tick);
}

// ============================================================
// ===== CACHE BOUNDING-BOX par expressID =====
// ============================================================

const _bboxCache = new Map();

function _invalidateBBoxCache() { _bboxCache.clear(); }

function _computeBBoxForExpressId(modelID, expressID) {
  const cacheKey = `${modelID}_${expressID}`;
  if (_bboxCache.has(cacheKey)) return _bboxCache.get(cacheKey);

  const merged = new Box3();
  let   found  = false;

  const scene = viewer.context.getScene();
  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const uid = obj.userData?.expressID ?? obj.userData?.id;
    if (uid !== expressID) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    const worldBox = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld);
    merged.union(worldBox);
    found = true;
  });

  if (!found) return null;

  const center  = new Vector3();
  const size    = new Vector3();
  merged.getCenter(center);
  merged.getSize(size);
  const maxSize = Math.max(size.x, size.y, size.z);

  const result = { center, maxSize, box: merged };
  _bboxCache.set(cacheKey, result);
  return result;
}

async function flyToExpressId(modelID, expressID) {
  try {
    const bbox = _computeBBoxForExpressId(modelID, expressID);
    if (bbox) {
      const adaptDist = Math.max(
        NAV.MIN_DIST,
        Math.min(NAV.MAX_DIST, bbox.maxSize * NAV.BBOX_MARGIN)
      );
      flyToPoint(bbox.center, adaptDist);
    }
  } catch (err) {
    console.debug("flyToExpressId — impossible de calculer la bbox :", err);
  }
}

function flyToPosition3D(pos3D) {
  if (!pos3D) return;
  flyToPoint(new Vector3(pos3D.x, pos3D.y, pos3D.z), NAV.FIXED_VIEW_DIST);
}

// ============================================================
// ===== HIGHLIGHT UNIQUE =====
// ============================================================

let _highlightedInfo = null;

async function setUniqueHighlight(modelID, expressID, fitCamera = false) {
  if (
    _highlightedInfo &&
    (_highlightedInfo.modelID !== modelID || _highlightedInfo.expressID !== expressID)
  ) {
    try { viewer.IFC.selector.unHighlightIfcItems(); } catch {}
  }

  try {
    await viewer.IFC.selector.pickIfcItemsByID(modelID, [expressID], true, true);
    _highlightedInfo = { modelID, expressID };
  } catch (err) {
    console.debug("setUniqueHighlight:", err);
  }

  if (fitCamera) {
    await flyToExpressId(modelID, expressID);
  }
}

function clearUniqueHighlight() {
  try { viewer.IFC.selector.unHighlightIfcItems(); } catch {}
  _highlightedInfo = null;
}

// ============================================================
// ===== LABELS DYNAMIQUES =====
// ============================================================

let _activeLabelInfo = null;
let _labelTrackRafId = null;
const LABEL_TRACK_MS = 1400;

function projectToScreen(pos3D) {
  try {
    const cam = _getCamera();
    if (!cam) return null;
    const vec = pos3D.clone();
    vec.project(cam);
    if (vec.z > 1) return null;
    const rect = container.getBoundingClientRect();
    return {
      x: ( vec.x * 0.5 + 0.5) * rect.width  + rect.left,
      y: (-vec.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  } catch { return null; }
}

function showSubjectLabel(subject, pos3D) {
  hideSubjectLabel();

  const labelEl = document.createElement("div");
  labelEl.className = "bim-subject-label";
  labelEl.style.cssText = [
    "position:fixed",
    "z-index:9800",
    "pointer-events:none",
    "transform:translate(-50%,-100%)",
    "transition:opacity .2s",
    "font-family:'DM Sans',system-ui,sans-serif",
    "animation:bimLabelIn .28s cubic-bezier(.34,1.56,.64,1)",
  ].join(";");

  labelEl.innerHTML = `
    <div style="
      background:#0d1117;
      border:1px solid #00d4ff;
      border-radius:7px;
      padding:7px 13px;
      min-width:130px;
      box-shadow:0 0 18px rgba(0,212,255,.35);
      white-space:nowrap;
    ">
      <div style="color:#00d4ff;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;">
        ${subject.title || "Sujet BCF"}
      </div>
      ${subject.id
        ? `<div style="color:#3a8abf;font-size:9px;margin-top:2px;">${subject.id}${subject.expressId ? ' · ' + subject.expressId : ''}</div>`
        : ''}
      ${subject.description
        ? `<div style="color:#8892a4;font-size:10px;margin-top:3px;max-width:180px;overflow:hidden;text-overflow:ellipsis;">${subject.description}</div>`
        : ''}
    </div>
    <div style="width:1px;height:14px;background:linear-gradient(to bottom,#00d4ff,transparent);margin:0 auto;"></div>
  `;

  document.body.appendChild(labelEl);
  _activeLabelInfo = { el: labelEl, pos3D: pos3D.clone() };

  const trackStart = performance.now();

  function _labelTrackLoop(ts) {
    if (!_activeLabelInfo || !_activeLabelInfo.el.isConnected) {
      _labelTrackRafId = null;
      return;
    }
    if (ts - trackStart > LABEL_TRACK_MS) {
      _labelTrackRafId = null;
      return;
    }
    const screen = projectToScreen(_activeLabelInfo.pos3D);
    if (screen) {
      const lw    = _activeLabelInfo.el.offsetWidth  || 150;
      const lh    = _activeLabelInfo.el.offsetHeight || 60;
      const safeX = Math.max(lw / 2 + 8, Math.min(screen.x, window.innerWidth  - lw / 2 - 8));
      const safeY = Math.max(lh + 8,      Math.min(screen.y, window.innerHeight - 8));
      _activeLabelInfo.el.style.left    = safeX + "px";
      _activeLabelInfo.el.style.top     = (safeY - 6) + "px";
      _activeLabelInfo.el.style.opacity = "1";
    } else {
      _activeLabelInfo.el.style.opacity = "0";
    }
    _labelTrackRafId = requestAnimationFrame(_labelTrackLoop);
  }

  _labelTrackRafId = requestAnimationFrame(_labelTrackLoop);
}

function hideSubjectLabel() {
  if (_labelTrackRafId) { cancelAnimationFrame(_labelTrackRafId); _labelTrackRafId = null; }
  if (_activeLabelInfo) {
    const labelEl = _activeLabelInfo.el;
    labelEl.style.transition = "opacity .18s ease";
    labelEl.style.opacity    = "0";
    setTimeout(() => { if (labelEl.isConnected) labelEl.remove(); }, 200);
    _activeLabelInfo = null;
  }
}

;(function _injectLabelStyles() {
  if (document.getElementById("bim-label-styles")) return;
  const s = document.createElement("style");
  s.id = "bim-label-styles";
  s.textContent = `
    @keyframes bimLabelIn {
      0%   { opacity:0; transform:translate(-50%,-100%) scale(.82) }
      60%  { opacity:1; transform:translate(-50%,-100%) scale(1.04) }
      100% { opacity:1; transform:translate(-50%,-100%) scale(1) }
    }
  `;
  document.head.appendChild(s);
})();

// ============================================================
// ===== NAVIGATION BCF ↔ VIEWER =====
// [MODIFIÉ] _cancelCurrentFly() ajouté en tête pour éviter les vols
//           simultanés quand l'utilisateur change de sujet rapidement.
// ============================================================

let _navToken = 0;

async function navigateToSubject(subject) {
  if (!subject) return;

  // [MODIFIÉ] Annule tout vol en cours avant d'en démarrer un nouveau
  _cancelCurrentFly();

  _navToken++;
  const myNavToken = _navToken;

  if (subject.expressId && model) {
    try {
      await setUniqueHighlight(model.modelID, Number(subject.expressId), false);
    } catch (err) {
      console.debug("navigateToSubject — highlight échoué:", err);
    }
  }

  if (myNavToken !== _navToken) return;

  let labelPos = null;

  if (subject.expressId && model) {
    const bbox = _computeBBoxForExpressId(model.modelID, Number(subject.expressId));
    if (bbox) {
      labelPos = bbox.center.clone();
      const adaptDist = Math.max(
        NAV.MIN_DIST,
        Math.min(NAV.MAX_DIST, bbox.maxSize * NAV.BBOX_MARGIN)
      );
      flyToPoint(bbox.center, adaptDist);
    }
  }

  if (!labelPos && subject.position3D) {
    const p = subject.position3D;
    labelPos = new Vector3(p.x, p.y, p.z);
    flyToPoint(labelPos, NAV.FIXED_VIEW_DIST);
  }

  if (labelPos) {
    showSubjectLabel(subject, labelPos);
  }
}

// ============================================================
// ===== SYSTÈME DE SAUVEGARDE DES MESURES =====
// ============================================================

const MEASURES_STORAGE_KEY = "ifc_viewer_measures_v1";

function loadMeasuresFromStorage() {
  try {
    const raw = localStorage.getItem(MEASURES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn("Impossible de charger les mesures :", e);
    return [];
  }
}

function saveMeasuresToStorage(measuresArray) {
  try {
    localStorage.setItem(MEASURES_STORAGE_KEY, JSON.stringify(measuresArray));
  } catch (e) {
    console.warn("Impossible de sauvegarder les mesures :", e);
  }
}

function formatDate() {
  return new Date().toLocaleString("fr-FR", {
    day: "2-digit", month: "2-digit", year: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });
}

function addMeasureToStorage(label, value, unit = "m") {
  const measures   = loadMeasuresFromStorage();
  const newMeasure = { id: Date.now(), label, value, unit, date: formatDate() };
  measures.push(newMeasure);
  saveMeasuresToStorage(measures);
  renderMeasuresPanel();
  showMeasureToast(`Mesure sauvegardée : ${value} ${unit}`);
  return newMeasure;
}

function deleteMeasureFromStorage(id) {
  let measures = loadMeasuresFromStorage();
  measures = measures.filter((m) => m.id !== id);
  saveMeasuresToStorage(measures);
  renderMeasuresPanel();
}

function clearAllMeasures() {
  if (confirm("Effacer toutes les mesures sauvegardées ? Cette action est irréversible.")) {
    saveMeasuresToStorage([]);
    renderMeasuresPanel();
    viewer.dimensions.deleteAll?.();
    showMeasureToast("Toutes les mesures effacées");
  }
}

function exportMeasuresCSV() {
  const measures = loadMeasuresFromStorage();
  if (!measures.length) { showMeasureToast("Aucune mesure à exporter"); return; }
  let csv = "Label,Valeur,Unité,Date\n";
  measures.forEach((m) => { csv += `"${m.label}","${m.value}","${m.unit}","${m.date}"\n`; });
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url; a.download = "mesures_ifc.csv"; a.click();
  URL.revokeObjectURL(url);
  showMeasureToast("Export CSV téléchargé");
}

function showMeasureToast(message) {
  const toast = document.getElementById("measure-toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toast._timeout);
  toast._timeout = setTimeout(() => toast.classList.remove("visible"), 2500);
}

// ============================================================
// ===== RENDU DU PANNEAU DES MESURES =====
// ============================================================

function renderMeasuresPanel() {
  const list       = document.getElementById("measures-list");
  const countBadge = document.getElementById("measures-count");
  if (!list || !countBadge) return;

  const measures = loadMeasuresFromStorage();
  countBadge.textContent = measures.length;

  if (!measures.length) {
    list.innerHTML = `
      <div class="measures-empty">
        <span class="measures-empty-icon">📐</span>
        <p>Aucune mesure enregistrée.</p>
        <p>Activez l'outil ⬌ puis cliquez sur le modèle.</p>
      </div>`;
    return;
  }

  list.innerHTML = measures.map((m) => `
    <div class="measure-item" data-id="${m.id}">
      <div class="measure-item-header">
        <span class="measure-label">${m.label}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="measure-value">${m.value} <span class="measure-unit">${m.unit}</span></span>
          <button class="measure-delete-btn" data-del="${m.id}" title="Supprimer">×</button>
        </div>
      </div>
      <div class="measure-date">${m.date}</div>
    </div>`
  ).join("");

  list.querySelectorAll(".measure-delete-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteMeasureFromStorage(parseInt(btn.dataset.del));
      showMeasureToast("Mesure supprimée");
    });
  });
}

// ============================================================
// ===== INTERCEPTION DES MESURES =====
// ============================================================

let measureAutoCounter = loadMeasuresFromStorage().length + 1;
const _trackedDimNodes = new WeakSet();

function watchDimensions() {
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (!node.classList.contains("ifcjs-dimension-label")) continue;
        if (_trackedDimNodes.has(node)) continue;
        _trackedDimNodes.add(node);

        let lastValue   = "";
        let stableCount = 0;

        const checkStable = () => {
          if (!node.isConnected) return;
          const text = node.textContent?.trim() ?? "";
          if (text === lastValue && text !== "") {
            stableCount++;
            if (stableCount >= 3) {
              const match = text.match(/([\d.]+)\s*([a-zA-Z]*)/);
              const value = match ? match[1] : text;
              const unit  = match?.[2] || "m";
              addMeasureToStorage(`Mesure ${measureAutoCounter++}`, value, unit);
              return;
            }
          } else {
            stableCount = 0;
          }
          lastValue = text;
          setTimeout(checkStable, 120);
        };
        setTimeout(checkStable, 120);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

watchDimensions();

// ============================================================
// ===== CAPTURE MINIATURE =====
// ============================================================

function captureViewerThumbnail() {
  try {
    const canvas = container.querySelector("canvas");
    if (!canvas) return null;
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = 160; thumbCanvas.height = 90;
    const ctx = thumbCanvas.getContext("2d");
    ctx.drawImage(canvas, 0, 0, 160, 90);
    return thumbCanvas.toDataURL("image/jpeg", 0.60);
  } catch (e) {
    console.warn("Impossible de capturer la miniature :", e);
    return null;
  }
}

// ============================================================
// ===== CHARGEMENT IFC =====
// ============================================================

const loadIfc = async (event) => {
  const selectedFile = event.target.files[0];
  if (!selectedFile) return;

  const overlay      = document.getElementById('loading-overlay');
  const progressText = document.getElementById('loading-progress');

  overlay.classList.remove('hidden');
  progressText.innerText = `Loading`;

  viewer.IFC.loader.ifcManager.setOnProgress((event) => {
    const percentage = Math.floor((event.loaded * 100) / event.total);
    progressText.innerText = `Loaded ${percentage}%`;
  });

  viewer.IFC.loader.ifcManager.parser.setupOptionalCategories({
    [IFCSPACE]         : false,
    [IFCOPENINGELEMENT]: false,
  });

  model = await viewer.IFC.loadIfc(selectedFile, false);

  if (first) first = false;
  else { ClippingEdges.forceStyleUpdate = true; }

  _invalidateBBoxCache();

  overlay.classList.add('hidden');
  if (isExplorerOpen) buildExplorerTree();
};

const inputElement = document.createElement("input");
inputElement.setAttribute("type", "file");
inputElement.classList.add("hidden");
inputElement.addEventListener("change", loadIfc, false);

// ============================================================
// ===== UTILITAIRE CHAMP ACTIF =====
// ============================================================

function isTypingInField() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || active.isContentEditable;
}

// ============================================================
// ===== RACCOURCIS CLAVIER =====
// ============================================================

const handleKeyDown = async (event) => {
  if (isTypingInField()) return;
  if (event.code === "Delete") { viewer.clipper.deletePlane(); viewer.dimensions.delete(); }
  if (event.code === "Escape") { clearUniqueHighlight(); hideSubjectLabel(); }
  if (event.code === "KeyC") {
    viewer.context.ifcCamera.toggleProjection();
  }
  if (event.code === "KeyD") { viewer.IFC.removeIfcModel(0); }
};

const floatingInfo = document.getElementById("floating-info");

window.onmousemove = () => { if (!isTypingInField()) viewer.IFC.selector.prePickIfcItem(); };
window.onkeydown   = handleKeyDown;

// ============================================================
// ===== DOUBLE-CLIC : PROPRIÉTÉS + FLY-TO =====
// ============================================================

window.ondblclick = async () => {
  if (isTypingInField()) return;
  if (viewer.clipper.active) { viewer.clipper.createPlane(); return; }

  const result = await viewer.IFC.selector.highlightIfcItem(true);
  if (!result) {
    clearUniqueHighlight();
    floatingInfo.classList.add("hidden");
    return;
  }

  const { modelID, id } = result;
  _highlightedInfo = { modelID, expressID: id };

  await flyToExpressId(modelID, id);

  const props = await viewer.IFC.getProperties(modelID, id, true, false);

  floatingInfo.innerHTML = "";
  const header = document.createElement("div");
  header.className = "info-header";
  header.innerHTML = `<h3>${props.Name?.value || "Élément IFC"}</h3><span>ID: ${id} &nbsp;|&nbsp; Modèle: ${modelID}</span>`;
  floatingInfo.appendChild(header);

  floatingInfo.appendChild(buildTable("Général", {
    "Type"       : props.type               || "—",
    "Description": props.Description?.value || "—",
    "Tag"        : props.Tag?.value         || "—",
  }));

  if (props.psets) {
    for (const pset of props.psets) {
      const psetData = {};
      if (pset.HasProperties) {
        for (const p of pset.HasProperties) {
          psetData[p.Name?.value ?? "?"] = p.NominalValue?.value ?? "—";
        }
      }
      floatingInfo.appendChild(buildTable(pset.Name?.value || "Pset", psetData));
    }
  }

  floatingInfo.classList.remove("hidden");
};

function buildTable(title, data) {
  const fragment = document.createDocumentFragment();
  const titleDiv = document.createElement("div");
  titleDiv.className  = "pset-title";
  titleDiv.textContent = title;
  fragment.appendChild(titleDiv);
  const table = document.createElement("table");
  table.className = "info-table";
  for (const [key, value] of Object.entries(data)) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${key}</td><td>${value}</td>`;
    table.appendChild(tr);
  }
  fragment.appendChild(table);
  return fragment;
}

// ============================================================
// ===== BOUTONS BARRE LATÉRALE =====
// ============================================================

const loadButton = createSideMenuButton("./resources/folder-icon.svg");
loadButton.addEventListener("click", () => { loadButton.blur(); inputElement.click(); });

const exportButton = createSideMenuButton("./resources/dropbox-icon.svg");
exportButton.title = "Export propriétés en JSON";
exportButton.addEventListener("click", async () => {
  exportButton.blur();
  if (!model) { alert("Veuillez d'abord charger un fichier IFC."); return; }
  try {
    const modelID  = model.modelID;
    const rawIDs   = await manager.getAllItemsOfType(modelID, IFCWALL, false);
    const allIDs   = Array.from(rawIDs);
    if (allIDs.length === 0) { alert("Un fichier IFC est déjà chargé"); return; }
    const allProps = [];
    for (const id of allIDs) {
      const props = await viewer.IFC.getProperties(modelID, id, true, false);
      allProps.push(props);
    }
    const blob = new Blob([JSON.stringify(allProps, null, 2)], { type: "application/json" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = "ifc-walls.json"; a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error("Erreur export JSON :", err);
    alert("Erreur lors de l'export JSON : " + err.message);
  }
});

const measureButton = createSideMenuButton("./resources/measure.svg");
measureButton.title = "Mesurer la distance entre deux points";
let isMeasuring = false;

measureButton.addEventListener("click", () => {
  measureButton.blur();
  isMeasuring = !isMeasuring;
  if (isMeasuring) {
    measureButton.classList.add("active");
    viewer.dimensions.active        = true;
    viewer.dimensions.previewActive = true;
    const panel = document.getElementById("measures-panel");
    if (panel) panel.classList.remove("hidden");
    showMeasureToast("Mode mesure activé — cliquez pour mesurer");
  } else {
    measureButton.classList.remove("active");
    viewer.dimensions.active        = false;
    viewer.dimensions.previewActive = false;
    showMeasureToast("Mode mesure désactivé");
  }
});

// ============================================================
// ===== MODEL EXPLORER =====
// ============================================================

const explorerButton = createSideMenuButton("./resources/wireframe-cube.svg");
explorerButton.title = "Model Explorer — Arborescence IFC";
explorerButton.addEventListener("click", () => { explorerButton.blur(); toggleModelExplorer(); });

let isExplorerOpen = false;

function toggleModelExplorer() {
  const panel = document.getElementById("model-explorer-panel");
  if (!panel) return;
  isExplorerOpen = !isExplorerOpen;
  panel.classList.toggle("visible", isExplorerOpen);
  explorerButton.classList.toggle("active", isExplorerOpen);
  if (isExplorerOpen) buildExplorerTree();
}

function createExplorerPanel() {
  const panel = document.createElement("div");
  panel.id    = "model-explorer-panel";
  panel.innerHTML = `
    <div class="explorer-header">
      <span>Model Explorer</span>
      <button class="explorer-close-btn" id="explorer-close" title="Fermer">×</button>
    </div>
    <div class="explorer-tree" id="explorer-tree">
      <div class="explorer-empty-msg">Chargez un fichier IFC<br>pour explorer le modèle</div>
    </div>
  `;
  document.body.appendChild(panel);
  document.getElementById("explorer-close").addEventListener("click", () => {
    isExplorerOpen = false;
    panel.classList.remove("visible");
    explorerButton.classList.remove("active");
  });
  panel.addEventListener("keydown", (e) => e.stopPropagation());
}

async function buildExplorerTree() {
  const treeEl = document.getElementById("explorer-tree");
  if (!treeEl) return;
  if (!model) {
    treeEl.innerHTML = `<div class="explorer-empty-msg">Chargez un fichier IFC<br>pour explorer le modèle</div>`;
    return;
  }
  treeEl.innerHTML = `<div class="explorer-empty-msg">Chargement de l'arborescence…</div>`;
  try {
    const modelID = model.modelID;
    const spatial = await viewer.IFC.getSpatialStructure(modelID);
    treeEl.innerHTML = "";
    renderTreeNode(treeEl, spatial, 0, modelID);
  } catch (err) {
    console.error("Erreur buildExplorerTree:", err);
    treeEl.innerHTML = `<div class="explorer-empty-msg" style="color:#e07070;">Erreur lors du chargement.</div>`;
  }
}

const ICON_MAP = {
  IFCPROJECT:"🏗️", IFCSITE:"🌍", IFCBUILDING:"🏢", IFCBUILDINGSTOREY:"🏠",
  IFCSPACE:"⬜", IFCWALL:"🧱", IFCWALLSTANDARDCASE:"🧱", IFCSLAB:"⬛",
  IFCCOLUMN:"🔲", IFCBEAM:"━", IFCWINDOW:"🪟", IFCDOOR:"🚪",
  IFCSTAIR:"🪜", IFCROOF:"🏠", IFCFURNISHINGELEMENT:"🪑", DEFAULT:"📦",
};
function getIcon(type) {
  if (!type) return ICON_MAP.DEFAULT;
  return ICON_MAP[type.toUpperCase()] || ICON_MAP.DEFAULT;
}

function renderTreeNode(container, node, depth, modelID) {
  if (!node) return;
  const hasChildren = node.children && node.children.length > 0;
  const type        = node.type || "";
  const name        = node.Name?.value || node.name || type || "Élément";

  const wrapper = document.createElement("div");
  const nodeEl  = document.createElement("div");
  nodeEl.className = "tree-node";
  nodeEl.style.setProperty("--depth", depth);

  const toggleEl = document.createElement("span");
  toggleEl.className   = "tree-toggle";
  toggleEl.textContent = hasChildren ? "▶" : " ";

  const iconEl = document.createElement("span");
  iconEl.className   = "tree-icon";
  iconEl.textContent = getIcon(type);

  const labelEl = document.createElement("span");
  labelEl.className   = "tree-label";
  labelEl.textContent = name;
  labelEl.title       = name;

  nodeEl.appendChild(toggleEl);
  nodeEl.appendChild(iconEl);
  nodeEl.appendChild(labelEl);
  wrapper.appendChild(nodeEl);

  const childrenEl = document.createElement("div");
  childrenEl.className = "tree-children";

  if (hasChildren) {
    node.children.forEach(child => renderTreeNode(childrenEl, child, depth + 1, modelID));
    toggleEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = childrenEl.classList.toggle("open");
      toggleEl.classList.toggle("open", isOpen);
    });
    if (depth < 2) { childrenEl.classList.add("open"); toggleEl.classList.add("open"); }
  }

  nodeEl.addEventListener("click", async () => {
    document.querySelectorAll(".tree-node.selected").forEach(n => n.classList.remove("selected"));
    nodeEl.classList.add("selected");

    if (node.expressID !== undefined && node.expressID !== null) {
      try {
        await setUniqueHighlight(modelID, node.expressID, true);
        const props = await viewer.IFC.getProperties(modelID, node.expressID, true, false);
        showFloatingInfoFromProps(props, node.expressID, modelID);

        // Met à jour le titre BCF depuis l'arbre
        const elemName = props?.Name?.value || props?.LongName?.value || name || null;
        if (elemName && bcfDiscussion) {
          bcfDiscussion.setSelectedElementName(elemName);
        }
      } catch (err) {
        console.debug("Impossible de sélectionner l'élément:", err);
      }
    }
  });

  wrapper.appendChild(childrenEl);
  container.appendChild(wrapper);
}

function showFloatingInfoFromProps(props, id, modelID) {
  if (!floatingInfo) return;
  floatingInfo.innerHTML = "";
  const header = document.createElement("div");
  header.className = "info-header";
  header.innerHTML = `<h3>${props.Name?.value || "Élément IFC"}</h3><span>ID: ${id} &nbsp;|&nbsp; Modèle: ${modelID}</span>`;
  floatingInfo.appendChild(header);
  floatingInfo.appendChild(buildTable("Général", {
    "Type"       : props.type               || "—",
    "Description": props.Description?.value || "—",
    "Tag"        : props.Tag?.value         || "—",
  }));
  if (props.psets) {
    for (const pset of props.psets) {
      const psetData = {};
      if (pset.HasProperties) {
        for (const p of pset.HasProperties) {
          psetData[p.Name?.value ?? "?"] = p.NominalValue?.value ?? "—";
        }
      }
      floatingInfo.appendChild(buildTable(pset.Name?.value || "Pset", psetData));
    }
  }
  floatingInfo.classList.remove("hidden");
}

createExplorerPanel();

// ============================================================
// ===== RÉSOLUTION DE L'IDENTITÉ UTILISATEUR =====
// ============================================================

function _resolveCurrentUser() {
  // Priorité 1 : sessionStorage (défini par index.html après login)
  try {
    const raw = sessionStorage.getItem("current_user");
    if (raw) {
      const u = JSON.parse(raw);
      if (u && (u.email || u.nom)) {
        return {
          email:       u.email       || u.nom   || "utilisateur@local",
          displayName: u.nom         || u.email || "Utilisateur",
          role:        u.role        || "Collaborateur",
        };
      }
    }
  } catch (e) {
    console.warn("[BCF] Erreur lecture sessionStorage current_user :", e);
  }

  // Priorité 2 : variable globale injectée par le back-end
  const session = window.__SESSION__?.user ?? window.__CURRENT_USER__ ?? null;
  if (session && (session.email || session.username)) {
    return {
      email:       session.email       ?? session.username ?? "",
      displayName: session.displayName ?? session.name     ?? session.email ?? "Utilisateur",
      role:        session.role        ?? session.title    ?? "Collaborateur",
    };
  }

  // Priorité 3 : localStorage (login manuel antérieur)
  try {
    const stored = localStorage.getItem("bim_current_user");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && (parsed.email || parsed.username)) {
        return {
          email:       parsed.email       ?? parsed.username ?? "",
          displayName: parsed.displayName ?? parsed.name     ?? parsed.email ?? "Utilisateur",
          role:        parsed.role        ?? "Collaborateur",
        };
      }
    }
  } catch {}

  // Priorité 4 : fallback
  console.warn("[BCF] Aucune session utilisateur détectée. Utilisation d'un profil temporaire.");
  return {
    email:       "utilisateur@local",
    displayName: "Utilisateur local",
    role:        "Collaborateur",
  };
}

// ============================================================
// ===== BOUTON ANNOTATION + INIT BCF DISCUSSION =====
// ============================================================

const annotationButton = createSideMenuButton("./resources/annotation.svg");
annotationButton.title = "Discussion d'équipe BCF";

const notifBadge = createNotificationBadge(annotationButton);
updateNotificationBadge(notifBadge, loadUnreadCount());

const bcfDiscussion = initBCFDiscussion(annotationButton, viewer, {
  currentUser: _resolveCurrentUser(),
  onNewSubject: (subject) => {
    incrementUnread(notifBadge);
  },
  onNavigate: (subject) => {
    navigateToSubject(subject);
  },
});

let isAnnotating = false;

annotationButton.addEventListener("click", () => {
  setTimeout(() => {
    const panelVisible = document.getElementById("bcf-disc-panel")?.style.display !== "none";
    if (panelVisible) resetUnread(notifBadge);
  }, 50);
});

// ============================================================
// ===== CLIC SIMPLE : SÉLECTION + NOM → BCF =====
// ============================================================

window.addEventListener("click", async (event) => {
  if (event.target.closest(".side-menu"))            return;
  if (event.target.closest("#measures-panel"))        return;
  if (event.target.closest("#annotation-dialog"))     return;
  if (event.target.closest("#model-explorer-panel"))  return;
  if (event.target.closest("#bcf-disc-panel"))        return;
  if (event.target.closest("#bcf-welcome-screen"))    return;
  if (event.target.closest("#bcf-focus-label"))       return;
  if (isAnnotating) return;
  if (isTypingInField()) return;

  if (isMeasuring) { viewer.dimensions.create(); return; }

  const result = await viewer.IFC.selector.pickIfcItem(false);
  if (!result) {
    viewer.IFC.selector.unpickIfcItems();
    clearUniqueHighlight();
    hideSubjectLabel();
    floatingInfo.classList.add("hidden");

    // Aucun élément sélectionné — efface le nom mémorisé
    if (bcfDiscussion) bcfDiscussion.setSelectedElementName(null);

  } else {
    _highlightedInfo = { modelID: result.modelID, expressID: result.id };

    if (!_flyState.rafId && !_flyState.releaseTimer) {
      const controls = _getControls();
      if (controls) {
        const bbox = _computeBBoxForExpressId(result.modelID, result.id);
        if (bbox) {
          _setControlsTarget(controls, bbox.center);
        }
      }
    }

    // Récupère le nom IFC et notifie bcfDiscussion
    if (model && bcfDiscussion) {
      (async () => {
        try {
          const props = await viewer.IFC.getProperties(result.modelID, result.id, false, false);
          const name =
            props?.Name?.value         ||
            props?.LongName?.value     ||
            props?.type                ||
            null;
          bcfDiscussion.setSelectedElementName(name);
        } catch (err) {
          console.debug("[BCF] Impossible de lire le nom IFC pour le titre:", err);
          bcfDiscussion.setSelectedElementName(null);
        }
      })();
    }
  }
});

window.addEventListener("keydown", (event) => {
  if (isTypingInField()) return;
  if (event.code === "Escape") {
    if (isMeasuring) {
      isMeasuring = false;
      measureButton.classList.remove("active");
      viewer.dimensions.active        = false;
      viewer.dimensions.previewActive = false;
      showMeasureToast("Mode mesure désactivé");
    }
    if (isAnnotating) {
      isAnnotating = false;
      annotationButton.classList.remove("active");
      container.style.cursor = "";
      showMeasureToast("Mode annotation désactivé");
    }
    clearUniqueHighlight();
    hideSubjectLabel();
  }
  if (event.code === "Delete" || event.code === "Backspace") {
    if (isMeasuring) viewer.dimensions.delete();
    viewer.clipper.deletePlane();
  }
});

// ============================================================
// ===== MENU CONTEXTUEL =====
// ============================================================

let lastContextMenuPosition3D  = null;
let lastContextMenuElementName = null;
let ctxMenu = null;

function removeContextMenu() { if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; } }

function createContextMenu(x, y) {
  removeContextMenu();
  ctxMenu = document.createElement("div");
  ctxMenu.className = "context-menu";

  const items = [
    {
      icon: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>`,
      label: "Afficher les propriétés",
      action: () => window.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))
    },
    {
      icon: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`,
      label: "Ajouter un sujet BCF",
      action: () => bcfDiscussion.openNewSubjectDialog(
        lastContextMenuPosition3D
          ? { x: lastContextMenuPosition3D.x, y: lastContextMenuPosition3D.y, z: lastContextMenuPosition3D.z }
          : null,
        _highlightedInfo ? _highlightedInfo.expressID : null,
        null,
        lastContextMenuElementName
      )
    },
    { separator: true },
    {
      icon: `<svg viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
      label: "Masquer la sélection",
      action: () => { clearUniqueHighlight(); showMeasureToast("Sélection masquée"); }
    },
    {
      icon: `<svg viewBox="0 0 24 24"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>`,
      label: "Isoler la sélection",
      action: () => showMeasureToast("Fonctionnalité : isoler la sélection")
    },
    {
      icon: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>`,
      label: "Ajuster le modèle",
      action: () => { viewer.context.ifcCamera.cameraControls.fitToSphere?.(model, true); showMeasureToast("Vue ajustée"); }
    },
    {
      icon: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/></svg>`,
      label: "Réinitialiser les filtres",
      action: () => { clearUniqueHighlight(); showMeasureToast("Filtres réinitialisés"); }
    },
    { separator: true },
    {
      icon: `<svg viewBox="0 0 24 24"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>`,
      label: "Tout sélectionner",
      action: () => showMeasureToast("Tout sélectionné")
    },
    {
      icon: `<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`,
      label: "Effacer la sélection",
      action: () => { clearUniqueHighlight(); hideSubjectLabel(); showMeasureToast("Sélection effacée"); }
    }
  ];

  items.forEach((item) => {
    if (item.separator) {
      const sep = document.createElement("div");
      sep.className = "context-menu-separator";
      ctxMenu.appendChild(sep);
      return;
    }
    const btn = document.createElement("button");
    btn.className = "context-menu-item";
    btn.innerHTML = item.icon + `<span>${item.label}</span>`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); removeContextMenu(); item.action(); });
    ctxMenu.appendChild(btn);
  });

  document.body.appendChild(ctxMenu);
  const rect = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.min(x, window.innerWidth  - rect.width  - 8) + "px";
  ctxMenu.style.top  = Math.min(y, window.innerHeight - rect.height - 8) + "px";
}

document.addEventListener("click",   (e) => { if (ctxMenu && !ctxMenu.contains(e.target)) removeContextMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") removeContextMenu(); });

container.addEventListener("contextmenu", async (e) => {
  e.preventDefault();
  lastContextMenuElementName = null;
  try {
    const result = await viewer.IFC.selector.highlightIfcItem(true);
    if (result) {
      const raycaster = viewer.context.castRay();
      if (raycaster?.point) {
        lastContextMenuPosition3D = raycaster.point.clone();
      }
      _highlightedInfo = { modelID: result.modelID, expressID: result.id };

      try {
        const props = await viewer.IFC.getProperties(result.modelID, result.id, false, false);
        lastContextMenuElementName = props?.Name?.value || props?.LongName?.value || null;

        // Met aussi à jour le nom BCF depuis le clic droit
        if (lastContextMenuElementName && bcfDiscussion) {
          bcfDiscussion.setSelectedElementName(lastContextMenuElementName);
        }
      } catch (propErr) {
        console.debug("Impossible de lire le nom IFC :", propErr);
      }
    }
  } catch (err) {
    console.debug("Pas d'élément IFC sous le curseur :", err);
  }
  createContextMenu(e.clientX, e.clientY);
});

// ============================================================
// ===== BADGE NOTIFICATION BCF =====
// ============================================================

const BCF_UNREAD_KEY = "ifc_bcf_unread_v1";

function loadUnreadCount()      { try { return parseInt(localStorage.getItem(BCF_UNREAD_KEY)||"0",10); } catch { return 0; } }
function saveUnreadCount(count) { try { localStorage.setItem(BCF_UNREAD_KEY, String(Math.max(0,count))); } catch {} }

function createNotificationBadge(button) {
  button.style.position = "relative";
  const badge = document.createElement("div");
  badge.id = "bcf-notif-badge";
  badge.style.cssText = `
    position:absolute; top:2px; right:2px;
    min-width:16px; height:16px;
    background:#FF6B00; color:#fff;
    font-size:10px; font-weight:700;
    border-radius:8px; display:none;
    align-items:center; justify-content:center;
    padding:0 4px; line-height:1;
    z-index:10; pointer-events:none;
    border:1.5px solid #1e1e1e;
    font-family:'DM Sans',sans-serif;
    transition:transform 0.2s ease, opacity 0.2s ease;
  `;
  button.appendChild(badge);
  return badge;
}

function updateNotificationBadge(badge, count) {
  if (!badge) return;
  if (count > 0) {
    badge.style.display   = "flex";
    badge.textContent     = count > 99 ? "99+" : String(count);
    badge.style.transform = "scale(1.3)";
    setTimeout(() => { badge.style.transform = "scale(1)"; }, 180);
  } else {
    badge.style.display   = "none";
    badge.textContent     = "0";
  }
}

function incrementUnread(badge) {
  const newCount = loadUnreadCount() + 1;
  saveUnreadCount(newCount);
  updateNotificationBadge(badge, newCount);
}

function resetUnread(badge) {
  saveUnreadCount(0);
  updateNotificationBadge(badge, 0);
}

// ============================================================
// ===== PANNEAU MESURES : BOUTONS FOOTER =====
// ============================================================

document.addEventListener("DOMContentLoaded", () => {
  renderMeasuresPanel();

  const closePanelBtn = document.getElementById("close-measures-panel");
  if (closePanelBtn) closePanelBtn.addEventListener("click", () => {
    const panel = document.getElementById("measures-panel");
    if (panel) panel.classList.add("hidden");
  });

  const exportCsvBtn = document.getElementById("measures-export-csv");
  if (exportCsvBtn) exportCsvBtn.addEventListener("click", exportMeasuresCSV);

  const clearAllBtn = document.getElementById("measures-clear-all");
  if (clearAllBtn) clearAllBtn.addEventListener("click", clearAllMeasures);
});