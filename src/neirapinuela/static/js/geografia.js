/* global html2canvas */
const GeoApp = (() => {
  const SELECTION_STORAGE_KEY = 'neirapinuela.geografia.selection.v1';

  const state = {
    config: null,
    currentMapKey: 'europe',
    currentSetKey: 'puntos',
    items: [],          // [{id, num, name, type, solution: {xPct,yPct, tol}}]
    placed: {},         // id -> { xPct, yPct, markerEl }
    mapSvgRaw: '',      // SVG string
    overlay: null,
    markersLayer: null,
    linksLayer: null,
    solutionsLayer: null,
    stageEl: null,
    mapContentEl: null, // Wrapper for zoom/pan
    svgHolder: null,
    itemsListEl: null,
    score: { correct: 0, total: 0 },
    selectedItemId: null,
    inputMode: 'drag',
    questionMarkers: {},
    focusedQuestionId: null,
    typingSolutionsSnapshot: null,
    solutionButtonDefaultText: '',
    transform: { k: 1, x: 0, y: 0 } // Zoom/Pan state
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function init(config) {
    state.config = config;
    state.overlay = $('#overlay');
    state.markersLayer = $('#markers');
    state.linksLayer = $('#links');
    state.solutionsLayer = $('#solutions');
    state.stageEl = $('#map-stage');
    state.mapContentEl = $('#map-content');
    state.svgHolder = $('#svg-holder');
    state.itemsListEl = $('#items-list');
    state.deleteMarkerTarget = $('#delete-marker-target');
    state.solutionButtonDefaultText = $('#btn-show-sol').textContent;
    $('#delete-marker-hint').hidden = state.inputMode !== 'drag';

    // UI listeners
    $('#map-select').addEventListener('change', (e) => {
      state.currentMapKey = e.target.value;
      populateSetOptions();
      saveSelection();
      loadMapAndData();
    });
    $('#set-select').addEventListener('change', (e) => {
      state.currentSetKey = e.target.value;
      saveSelection();
      loadMapAndData();
    });
    $('#interaction-mode').addEventListener('change', (e) => {
      state.inputMode = e.target.value;
      $('#delete-marker-hint').hidden = state.inputMode !== 'drag';
      clearPlaced();
      state.selectedItemId = null;
      state.markersLayer.innerHTML = '';
      state.solutionsLayer.innerHTML = '';
      state.questionMarkers = {};
      state.focusedQuestionId = null;
      solutionsVisible = false;
      renderItems();
    });
    $('#btn-reset').addEventListener('click', resetAll);
    $('#btn-clear-placed').addEventListener('click', clearPlaced);
    $('#btn-check').addEventListener('click', checkAnswers);
    $('#btn-show-sol').addEventListener('click', toggleSolutions);
    $('#btn-download').addEventListener('click', downloadPNG);

    // Zoom controls
    setupZoomPan();

    // Stage: drag-drop y modo autor (Shift+click para capturar coords)
    setupDragAndDrop();
    setupAuthoringAid();

    restoreSelection();
    populateSetOptions();
    loadMapAndData();
  }

  function restoreSelection() {
    try {
      const saved = JSON.parse(localStorage.getItem(SELECTION_STORAGE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return;

      const mapSelect = $('#map-select');
      const visibleMaps = Array.from(mapSelect.options, option => option.value);
      const savedMap = visibleMaps.includes(saved.map)
        && state.config.dataByMapAndSet[saved.map]
        && state.config.maps[saved.map];

      if (!savedMap) return;

      state.currentMapKey = saved.map;
      mapSelect.value = saved.map;

      const availableSets = state.config.dataByMapAndSet[saved.map] || {};
      if (Object.prototype.hasOwnProperty.call(availableSets, saved.set)) {
        state.currentSetKey = saved.set;
      }
    } catch (error) {
      // Si el almacenamiento del navegador no está disponible, usar los valores por defecto.
    }
  }

  function saveSelection() {
    try {
      localStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify({
        map: state.currentMapKey,
        set: state.currentSetKey
      }));
    } catch (error) {
      // La aplicación sigue funcionando aunque no se pueda guardar la selección.
    }
  }

  function populateSetOptions() {
    const select = $('#set-select');
    const availableSets = state.config.dataByMapAndSet[state.currentMapKey] || {};
    const setKeys = Object.keys(availableSets);
    const selectedSet = setKeys.includes(state.currentSetKey) ? state.currentSetKey : setKeys[0];

    select.innerHTML = '';
    setKeys.forEach((setKey) => {
      const option = document.createElement('option');
      option.value = setKey;
      option.textContent = state.config.setLabels?.[state.currentMapKey]?.[setKey] || setKey;
      select.appendChild(option);
    });

    state.currentSetKey = selectedSet || '';
    select.value = state.currentSetKey;
  }

  async function loadMapAndData() {
    clearVisuals();
    const usesReferenceMap = state.currentMapKey === 'europe'
      && ['countries_2eso', 'capitals_2eso'].includes(state.currentSetKey);
    $('#map-attribution').hidden = !usesReferenceMap;

    const mapConfig = state.config.maps[state.currentMapKey];
    const mapUrl = typeof mapConfig === 'string'
      ? mapConfig
      : mapConfig?.[state.currentSetKey];
    const dataUrl = state.config.dataByMapAndSet[state.currentMapKey]?.[state.currentSetKey];
    if (!mapUrl || !dataUrl) {
      state.items = [];
      state.score.total = 0;
      $('#score-total').textContent = '0';
      renderItems();
      return;
    }

    // Determine if it's an image or an SVG based on extension
    const isImage = /\.(jpg|jpeg|png)$/i.test(mapUrl);

    if (isImage) {
      // Load image to get dimensions
      const dim = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ w: 1000, h: 625 }); // Fallback
        img.src = mapUrl;
      });

      // Construct SVG wrapper
      const svg = `
        <svg viewBox="0 0 ${dim.w} ${dim.h}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
          <image href="${mapUrl}" width="${dim.w}" height="${dim.h}" />
        </svg>
      `;
      state.mapSvgRaw = svg;
      state.svgHolder.innerHTML = svg;

      // Set aspect ratio
      const aspectRatio = dim.w / dim.h;
      state.stageEl.style.aspectRatio = aspectRatio.toString();

    } else {
      // Existing SVG text logic
      // Cargar mapa (SVG)
      try {
        const svgText = await fetch(mapUrl).then(r => r.text());
        state.mapSvgRaw = svgText;
        state.svgHolder.innerHTML = svgText;

        // Ajustar aspect ratio del contenedor según el viewBox del SVG
        const svgEl = state.svgHolder.querySelector('svg');
        if (svgEl) {
          const viewBox = svgEl.getAttribute('viewBox');
          if (viewBox) {
            const [vbX, vbY, vbW, vbH] = viewBox.split(/\s+/).map(Number);
            // Calcular y aplicar aspect ratio real del mapa
            const aspectRatio = vbW / vbH;
            state.stageEl.style.aspectRatio = aspectRatio.toString();
          }
        }
      } catch (e) {
        console.error("Error loading SVG map:", e);
      }
    }

    syncOverlayViewBox();    // Cargar datos
    try {
      const data = await fetch(dataUrl).then(r => r.json());
      state.items = data.items || [];
    } catch (e) {
      console.warn('No se pudo cargar el dataset. Usando vacío.', e);
      state.items = [];
    }
    state.score.total = state.items.length;
    $('#score-total').textContent = state.score.total.toString();
    $('#score-correct').textContent = '0';

    // Reset zoom on map change
    state.transform = { k: 1, x: 0, y: 0 };
    updateTransform();

    renderItems();
  }

  function syncOverlayViewBox() {
    // Si el <svg> del mapa tiene viewBox, úsalo para el overlay
    const mapSvg = state.svgHolder.querySelector('svg');
    if (mapSvg && mapSvg.getAttribute('viewBox')) {
      state.overlay.setAttribute('viewBox', mapSvg.getAttribute('viewBox'));
      state.overlay.setAttribute('preserveAspectRatio', mapSvg.getAttribute('preserveAspectRatio') || 'xMidYMid meet');
    } else {
      // Fallback: usar viewBox estándar 1000x625
      state.overlay.setAttribute('viewBox', '0 0 1000 625');
      state.overlay.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }
  }


  function clearVisuals() {
    state.markersLayer.innerHTML = '';
    state.linksLayer.innerHTML = '';
    state.solutionsLayer.innerHTML = '';
    setDeleteTargetState(false);
    state.questionMarkers = {};
    state.focusedQuestionId = null;
    state.typingSolutionsSnapshot = null;
    $('#btn-show-sol').textContent = state.solutionButtonDefaultText;
    $('#btn-check').disabled = false;
    state.placed = {};
    state.selectedItemId = null;
    solutionsVisible = false;
    state.score.correct = 0;
    $('#score-correct').textContent = '0';
    // Quitar clases "placed" en labels si existían
    $$('#items-list .draggable-label').forEach(el => el.classList.remove('placed'));
  }

  function renderItems() {
    state.itemsListEl.innerHTML = '';
    state.stageEl.classList.toggle('many-items', state.items.length > 30);
    state.items.forEach((it, idx) => {
      const num = it.num ?? (idx + 1);
      it.num = num;

      if (state.inputMode === 'typing') {
        const row = document.createElement('div');
        row.className = 'typing-row d-flex align-items-center mb-2';

        const number = document.createElement('span');
        number.className = 'draggable-label me-2';
        number.textContent = num;
        number.setAttribute('aria-hidden', 'true');

      const answer = document.createElement('input');
        answer.type = 'text';
        answer.className = 'form-control form-control-sm typing-answer';
        answer.dataset.answerId = it.id;
        answer.placeholder = window.translations.typeAnswer;
        answer.autocomplete = 'off';
        answer.setAttribute('aria-label', `${window.translations.typeAnswer} ${num}`);
        answer.addEventListener('focus', () => setQuestionMarkerFocus(it.id, true));
        answer.addEventListener('blur', () => setQuestionMarkerFocus(it.id, false));

        row.append(number, answer);
        state.itemsListEl.appendChild(row);
        return;
      }

      // Etiqueta arrastrable
      const label = document.createElement('div');
      label.className = 'draggable-label';
      label.setAttribute('draggable', 'true');
      label.dataset.id = it.id;
      label.dataset.num = num;
      label.textContent = num;

      // Contenedor flex para número + nombre
      const wrap = document.createElement('div');
      wrap.className = 'd-flex align-items-center me-2 mb-2';

      wrap.appendChild(label);

      const name = document.createElement('span');
      name.className = 'item-name';

      // Handle localized names
      let displayName = it.name;
      if (typeof it.name === 'object' && it.name !== null) {
        const lang = getCurrentLanguage();
        displayName = it.name[lang] || it.name['es'] || '';
      }

      name.textContent = displayName;
      wrap.appendChild(name);
      state.itemsListEl.appendChild(wrap);

      // Click para seleccionar (mejor para touch)
      label.addEventListener('click', () => {
        if (state.selectedItemId === it.id) {
          state.selectedItemId = null;
          label.classList.remove('selected');
        } else {
          // Deseleccionar anterior
          if (state.selectedItemId) {
            const prev = state.itemsListEl.querySelector(`.draggable-label[data-id="${state.selectedItemId}"]`);
            if (prev) prev.classList.remove('selected');
          }
          state.selectedItemId = it.id;
          label.classList.add('selected');
        }
      });

      // dragstart - Personalizar imagen de arrastre
      label.addEventListener('dragstart', (ev) => {
        ev.dataTransfer.setData('text/plain', JSON.stringify({ id: it.id, num }));

        // Crear una imagen de arrastre personalizada (círculo semi-transparente)
        const dragImg = document.createElement('div');
        dragImg.style.position = 'absolute';
        dragImg.style.top = '-1000px'; // Fuera de la vista
        dragImg.style.width = '44px';
        dragImg.style.height = '44px';
        dragImg.style.borderRadius = '50%';
        dragImg.style.background = 'rgba(13, 110, 253, 0.5)'; // Azul semi-transparente
        dragImg.style.color = '#fff';
        dragImg.style.display = 'flex';
        dragImg.style.alignItems = 'center';
        dragImg.style.justifyContent = 'center';
        dragImg.style.fontWeight = '700';
        dragImg.style.fontSize = '14px';
        dragImg.textContent = num;

        document.body.appendChild(dragImg);

        // Usar como imagen de arrastre
        ev.dataTransfer.setDragImage(dragImg, 22, 22); // Centrado en el cursor

        // Limpiar después del arrastre
        setTimeout(() => dragImg.remove(), 0);
      });
    });

    if (state.inputMode === 'typing') renderQuestionMarkers();
  }

  function renderQuestionMarkers() {
    state.markersLayer.innerHTML = '';
    state.questionMarkers = {};
    state.focusedQuestionId = null;
    const vb = state.overlay.viewBox.baseVal;

    state.items.forEach((it) => {
      const solution = Array.isArray(it.solution) ? it.solution[0] : it.solution;
      if (!solution) return;

      const x = vb.x + (solution.xPct / 100) * vb.width;
      const y = vb.y + (solution.yPct / 100) * vb.height;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.classList.add('marker', 'question-marker');
      g.dataset.id = it.id;
      g.style.pointerEvents = 'none';

      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', x);
      circle.setAttribute('cy', y);
      const compact = state.items.length > 20;
      const baseRadius = compact ? 13 : 20;
      circle.setAttribute('r', baseRadius);
      g.dataset.baseRadius = baseRadius;

      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', x);
      text.setAttribute('y', y + 1);
      const baseFontSize = compact ? 13 : 22;
      text.style.fontSize = `${baseFontSize}px`;
      g.dataset.baseFontSize = baseFontSize;
      text.textContent = it.num ?? '?';

      g.append(circle, text);
      state.markersLayer.appendChild(g);
      state.questionMarkers[it.id] = g;
    });
  }

  function setQuestionMarkerFocus(id, focused) {
    const marker = state.questionMarkers[id];
    if (!marker) return;

    if (focused) {
      if (state.focusedQuestionId && state.focusedQuestionId !== id) {
        resetQuestionMarker(state.focusedQuestionId);
      }

      state.focusedQuestionId = id;
      marker.classList.add('focused');
      marker.querySelector('circle').setAttribute('r', state.items.length > 20 ? 22 : 30);
      marker.querySelector('text').style.fontSize = '26px';
      state.markersLayer.appendChild(marker);
      return;
    }

    if (state.focusedQuestionId === id) resetQuestionMarker(id);
  }

  function resetQuestionMarker(id) {
    const marker = state.questionMarkers[id];
    if (!marker) return;

    marker.classList.remove('focused');
    marker.querySelector('circle').setAttribute('r', marker.dataset.baseRadius);
    marker.querySelector('text').style.fontSize = `${marker.dataset.baseFontSize}px`;
    if (state.focusedQuestionId === id) state.focusedQuestionId = null;
  }

  function setupDragAndDrop() {
    // Permitir soltar en stage
    state.stageEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
    });
    state.stageEl.addEventListener('drop', (ev) => {
      ev.preventDefault();
      if (state.inputMode !== 'drag') return;
      if (ev.target.closest?.('.zoom-controls')) return;
      const dt = ev.dataTransfer.getData('text/plain');
      if (!dt) return;
      const { id, num } = JSON.parse(dt);

      const pt = clientToSvg(ev.clientX, ev.clientY);
      if (!isSvgPointOnMap(pt.x, pt.y)) return;
      const vb = state.overlay.viewBox.baseVal;
      const xPct = ((pt.x - vb.x) / vb.width) * 100;
      const yPct = ((pt.y - vb.y) / vb.height) * 100;

      placeMarker({ id, num, xPct, yPct });
    });

    // Click para colocar elemento seleccionado (Touch support)
    state.stageEl.addEventListener('click', (ev) => {
      // Si estamos arrastrando el mapa o un marcador, no colocar
      if (state.isInteracting || state.inputMode !== 'drag'
        || ev.target.closest?.('.zoom-controls')) return;

      if (state.selectedItemId) {
        const item = state.items.find(it => it.id === state.selectedItemId);
        if (item) {
          const pt = clientToSvg(ev.clientX, ev.clientY);
          if (!isSvgPointOnMap(pt.x, pt.y)) return;
          const vb = state.overlay.viewBox.baseVal;
          const xPct = ((pt.x - vb.x) / vb.width) * 100;
          const yPct = ((pt.y - vb.y) / vb.height) * 100;
          placeMarker({ id: item.id, num: item.num, xPct, yPct });

          // Deseleccionar
          const label = state.itemsListEl.querySelector(`.draggable-label[data-id="${state.selectedItemId}"]`);
          if (label) label.classList.remove('selected');
          state.selectedItemId = null;
        }
      }
    });
  }

  function placeMarker({ id, num, xPct, yPct }) {
    // Si ya existe, reemplazar
    if (state.placed[id]?.markerEl) {
      state.placed[id].markerEl.remove();
    }

    const vb = state.overlay.viewBox.baseVal;
    // CAMBIO: Convertir porcentaje considerando el offset del viewBox
    const x = vb.x + (xPct / 100) * vb.width;
    const y = vb.y + (yPct / 100) * vb.height;

    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.classList.add('marker');
    g.dataset.id = id;

    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', x);
    circle.setAttribute('cy', y);
    const compact = state.items.length > 30;
    circle.setAttribute('r', compact ? 13 : 22);

    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', x);
    text.setAttribute('y', y + 1);
    if (compact) text.style.fontSize = '13px';
    text.textContent = num;

    g.appendChild(circle);
    g.appendChild(text);

    // Permitir mover el marcador con arrastrar simple
    let dragging = false;
    let offset = { x: 0, y: 0 };
    let startPosition = { x: 0, y: 0 };

    const onPointerDown = (e) => {
      e.preventDefault();
      dragging = true;
      startPosition = {
        x: parseFloat(circle.getAttribute('cx')),
        y: parseFloat(circle.getAttribute('cy'))
      };
      const pt = clientToSvg(e.clientX, e.clientY);
      offset.x = pt.x - startPosition.x;
      offset.y = pt.y - startPosition.y;
      g.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e) => {
      if (!dragging) return;
      const overItemsList = isPointInsideElement(e.clientX, e.clientY, state.itemsListEl);
      setDeleteTargetState(true, overItemsList);
      if (overItemsList || !isPointInsideElement(e.clientX, e.clientY, state.stageEl)) return;

      const pt = clientToSvg(e.clientX, e.clientY);
      if (!isSvgPointOnMap(pt.x, pt.y)) return;

      const vb = state.overlay.viewBox.baseVal;
      const radius = parseFloat(circle.getAttribute('r')) || 0;
      const nx = Math.max(vb.x + radius, Math.min(vb.x + vb.width - radius, pt.x - offset.x));
      const ny = Math.max(vb.y + radius, Math.min(vb.y + vb.height - radius, pt.y - offset.y));
      circle.setAttribute('cx', nx);
      circle.setAttribute('cy', ny);
      text.setAttribute('x', nx);
      text.setAttribute('y', ny + 1);
    };
    const onPointerUp = (e) => {
      if (!dragging) return;
      dragging = false;
      const overItemsList = isPointInsideElement(e.clientX, e.clientY, state.itemsListEl);
      setDeleteTargetState(false);
      if (overItemsList) {
        removePlacedMarker(id);
        return;
      }

      // CAMBIO: Actualizar % considerando el offset del viewBox
      const vb = state.overlay.viewBox.baseVal;
      const nx = parseFloat(circle.getAttribute('cx'));
      const ny = parseFloat(circle.getAttribute('cy'));
      const newXPct = ((nx - vb.x) / vb.width) * 100;
      const newYPct = ((ny - vb.y) / vb.height) * 100;
      state.placed[id] = { xPct: newXPct, yPct: newYPct, markerEl: g };
      // Limpiar estilo previo
      g.classList.remove('correct', 'wrong');
    };
    const onPointerCancel = () => {
      dragging = false;
      setDeleteTargetState(false);
      circle.setAttribute('cx', startPosition.x);
      circle.setAttribute('cy', startPosition.y);
      text.setAttribute('x', startPosition.x);
      text.setAttribute('y', startPosition.y + 1);
    };

    g.addEventListener('pointerdown', onPointerDown);
    g.addEventListener('pointermove', onPointerMove);
    g.addEventListener('pointerup', onPointerUp);
    g.addEventListener('pointercancel', onPointerCancel);

    state.markersLayer.appendChild(g);
    state.placed[id] = { xPct, yPct, markerEl: g };

    // Marcar etiqueta como colocada
    const lab = state.itemsListEl.querySelector(`.draggable-label[data-id="${id}"]`);
    if (lab) lab.classList.add('placed');
  }

  function removePlacedMarker(id) {
    const placed = state.placed[id];
    if (!placed) return;

    placed.markerEl?.remove();
    delete state.placed[id];

    const label = state.itemsListEl.querySelector(`.draggable-label[data-id="${id}"]`);
    label?.classList.remove('placed', 'selected');
    if (state.selectedItemId === id) state.selectedItemId = null;

    state.linksLayer.innerHTML = '';
    $$('#markers .marker').forEach(marker => marker.classList.remove('correct', 'wrong'));
    state.score.correct = 0;
    $('#score-correct').textContent = '0';
  }

  function isPointInsideElement(clientX, clientY, element) {
    const rect = element.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right
      && clientY >= rect.top && clientY <= rect.bottom;
  }

  function isSvgPointOnMap(x, y) {
    const vb = state.overlay.viewBox.baseVal;
    return x >= vb.x && x <= vb.x + vb.width
      && y >= vb.y && y <= vb.y + vb.height;
  }

  function setDeleteTargetState(visible, over = false) {
    state.deleteMarkerTarget.classList.toggle('visible', visible);
    state.deleteMarkerTarget.classList.toggle('over', visible && over);
  }

  function clientToSvg(clientX, clientY) {
    // 1. Get mouse position relative to the stage viewport
    const rect = state.stageEl.getBoundingClientRect();
    const rx = clientX - rect.left;
    const ry = clientY - rect.top;

    // 2. Remove Pan & Zoom (Inverse CSS transform)
    // visual_x = (content_x * k) + transform_x
    // content_x = (visual_x - transform_x) / k
    const { x: tx, y: ty, k } = state.transform;
    const cx = (rx - tx) / k;
    const cy = (ry - ty) / k;

    // 3. Map content-pixels to SVG ViewBox coordinates
    // We must emulate 'preserveAspectRatio="xMidYMid meet"' calculation
    const vb = state.overlay.viewBox.baseVal;

    // The viewport for the SVG is the full size of the content wrapper (unzoomed stage size)
    const vpW = rect.width;
    const vpH = rect.height;

    // Calculate scales
    const scaleX = vpW / vb.width;
    const scaleY = vpH / vb.height;

    // 'meet' uses the smaller scale to fit the image
    const scale = Math.min(scaleX, scaleY);

    // Calculate the dimensions of the drawn SVG within the viewport
    const drawW = vb.width * scale;
    const drawH = vb.height * scale;

    // Calculate offsets (centering)
    const offX = (vpW - drawW) / 2;
    const offY = (vpH - drawH) / 2;

    // 4. Final mapping: (content_coord - offset) / scale + viewBox_origin
    const svgX = vb.x + (cx - offX) / scale;
    const svgY = vb.y + (cy - offY) / scale;

    return { x: svgX, y: svgY };
  }

  function clearPlaced() {
    state.typingSolutionsSnapshot = null;
    $('#btn-show-sol').textContent = state.solutionButtonDefaultText;
    $('#btn-check').disabled = false;
    setDeleteTargetState(false);
    Object.values(state.placed).forEach(p => p.markerEl?.remove());
    state.placed = {};
    state.selectedItemId = null;
    state.linksLayer.innerHTML = '';
    $$('#items-list .typing-answer').forEach(input => {
      input.value = '';
      input.readOnly = false;
      input.classList.remove('is-valid', 'is-invalid');
    });
    $$('#items-list .draggable-label').forEach(el => el.classList.remove('placed'));
    $$('#markers .marker').forEach(el => el.classList.remove('correct', 'wrong'));
    state.score.correct = 0;
    $('#score-correct').textContent = '0';
  }

  function resetAll() {
    clearPlaced();
    state.solutionsLayer.innerHTML = '';
    // Reset zoom
    state.transform = { k: 1, x: 0, y: 0 };
    updateTransform();
  }

  function distancePct(a, b) {
    const dx = a.xPct - b.xPct;
    const dy = a.yPct - b.yPct;
    return Math.sqrt(dx * dx + dy * dy);
  }


  function isNearAnySolution(placed, solutions, tol) {
    // Si solutions es un objeto (punto único), convertir a array
    const solutionArray = Array.isArray(solutions) ? solutions : [solutions];

    // Verificar si está cerca de alguno de los puntos de solución
    return solutionArray.some(sol => distancePct(placed, sol) <= tol);
  }

  function isPointInsideMappedRegion(item, placed) {
    const isMappedRegionSet = (state.currentMapKey === 'iberia'
      && ['provincias', 'comunidades'].includes(state.currentSetKey))
      || (state.currentMapKey === 'europe'
        && ['countries', 'countries_2eso'].includes(state.currentSetKey));
    if (!isMappedRegionSet || typeof DOMPoint === 'undefined') return null;

    const mapSvg = state.svgHolder.querySelector('svg');
    const region = mapSvg?.querySelector(`#${item.id}`);
    if (!region || typeof region.isPointInFill !== 'function') return null;

    const vb = state.overlay.viewBox.baseVal;
    const point = new DOMPoint(
      vb.x + (placed.xPct / 100) * vb.width,
      vb.y + (placed.yPct / 100) * vb.height
    );

    try {
      return region.isPointInFill(point);
    } catch (error) {
      return null;
    }
  }

  function checkAnswers() {
    let correct = 0;
    state.linksLayer.innerHTML = '';

    if (state.inputMode === 'typing') {
      state.items.forEach((it) => {
        const input = state.itemsListEl.querySelector(`[data-answer-id="${it.id}"]`);
        const expectedName = getItemName(it);
        const isCorrect = Boolean(input) && input.value === expectedName;

        input?.classList.toggle('is-valid', isCorrect);
        input?.classList.toggle('is-invalid', !isCorrect);
        state.questionMarkers[it.id]?.classList.toggle('correct', isCorrect);
        state.questionMarkers[it.id]?.classList.toggle('wrong', !isCorrect);
        if (isCorrect) correct++;
      });

      state.score.correct = correct;
      $('#score-correct').textContent = String(correct);
      return;
    }

    state.items.forEach(it => {
      const placed = state.placed[it.id];
      const g = placed?.markerEl;
      if (!placed || !g) return;

      const tol = it.solution?.tol ?? it.tol ?? 3.0;

      // Soportar tanto solución única como múltiple
      const solutions = Array.isArray(it.solution) ? it.solution : [it.solution];
      const isInsideRegion = isPointInsideMappedRegion(it, placed);
      const isCorrect = isInsideRegion ?? isNearAnySolution(placed, solutions, tol);

      g.classList.toggle('correct', isCorrect);
      g.classList.toggle('wrong', !isCorrect);
      if (isCorrect) correct++;

      // Dibujar líneas hacia TODAS las soluciones
      const vb = state.overlay.viewBox.baseVal;
      const x1 = vb.x + (placed.xPct / 100) * vb.width;
      const y1 = vb.y + (placed.yPct / 100) * vb.height;

      solutions.forEach(sol => {
        const x2 = vb.x + (sol.xPct / 100) * vb.width;
        const y2 = vb.y + (sol.yPct / 100) * vb.height;

        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', x1); line.setAttribute('y1', y1);
        line.setAttribute('x2', x2); line.setAttribute('y2', y2);
        line.setAttribute('class', 'link-line');
        state.linksLayer.appendChild(line);
      });
    });

    state.score.correct = correct;
    $('#score-correct').textContent = String(correct);
  }

  function getCurrentLanguage() {
    return String(window.currentLanguage || document.documentElement.lang || 'es')
      .split(/[-_]/, 1)[0]
      .toLowerCase();
  }

  function getItemName(item) {
    if (typeof item.name !== 'object' || item.name === null) return item.name || '';
    const lang = getCurrentLanguage();
    return item.name[lang] || item.name.es || '';
  }

  function toggleSolutions() {
    if (state.inputMode === 'typing') {
      toggleTypingSolutions();
      return;
    }

    solutionsVisible = !solutionsVisible;
    state.solutionsLayer.innerHTML = '';
    if (!solutionsVisible) return;

    const vb = state.overlay.viewBox.baseVal;
    state.items.forEach(it => {
      if (!it.solution) return;

      // Soportar tanto solución única como múltiple
      const solutions = Array.isArray(it.solution) ? it.solution : [it.solution];

      solutions.forEach((sol, idx) => {
        const x = vb.x + (sol.xPct / 100) * vb.width;
        const y = vb.y + (sol.yPct / 100) * vb.height;

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('class', 'marker solution');

        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', x);
        c.setAttribute('cy', y);
        c.setAttribute('r', state.items.length > 30 ? 8 : 14);

        const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        t.setAttribute('x', x);
        t.setAttribute('y', y + 1);
        if (state.items.length > 30) t.style.fontSize = '10px';
        // Si hay múltiples puntos, mostrar número con sufijo
        // t.textContent = solutions.length > 1 ? `${it.num}.${idx + 1}` : (it.num ?? '?');
        t.textContent = (it.num ?? '?');

        g.appendChild(c);
        g.appendChild(t);
        state.solutionsLayer.appendChild(g);
      });
    });
  }

  function toggleTypingSolutions() {
    if (state.typingSolutionsSnapshot) {
      state.typingSolutionsSnapshot.answers.forEach((savedAnswer) => {
        const input = state.itemsListEl.querySelector(`[data-answer-id="${savedAnswer.id}"]`);
        if (input) {
          input.value = savedAnswer.value;
          input.className = savedAnswer.className;
          input.readOnly = savedAnswer.readOnly;
        }

        const marker = state.questionMarkers[savedAnswer.id];
        if (marker) marker.setAttribute('class', savedAnswer.markerClass);
      });

      state.score.correct = state.typingSolutionsSnapshot.scoreCorrect;
      $('#score-correct').textContent = state.typingSolutionsSnapshot.scoreText;
      $('#btn-check').disabled = state.typingSolutionsSnapshot.checkDisabled;
      state.focusedQuestionId = state.typingSolutionsSnapshot.focusedQuestionId;
      state.typingSolutionsSnapshot = null;
      $('#btn-show-sol').textContent = state.solutionButtonDefaultText;
      return;
    }

    state.typingSolutionsSnapshot = {
      answers: state.items.map((item) => {
        const input = state.itemsListEl.querySelector(`[data-answer-id="${item.id}"]`);
        const marker = state.questionMarkers[item.id];

        return {
          id: item.id,
          value: input?.value ?? '',
          className: input?.className ?? '',
          readOnly: input?.readOnly ?? false,
          markerClass: marker?.getAttribute('class') ?? 'marker question-marker'
        };
      }),
      scoreCorrect: state.score.correct,
      scoreText: $('#score-correct').textContent,
      checkDisabled: $('#btn-check').disabled,
      focusedQuestionId: state.focusedQuestionId
    };

    state.items.forEach((item) => {
      const input = state.itemsListEl.querySelector(`[data-answer-id="${item.id}"]`);
      if (!input) return;

      const isCorrect = input.value === getItemName(item);
      if (!isCorrect) input.value = getItemName(item);
      input.classList.remove('is-invalid');
      input.classList.add('is-valid');
      input.readOnly = true;

      const marker = state.questionMarkers[item.id];
      marker?.classList.remove('wrong');
      marker?.classList.add('correct');
    });

    $('#btn-show-sol').textContent = window.translations.returnToExercise;
    $('#btn-check').disabled = true;
  }

  let solutionsVisible = false;

  async function downloadPNG() {
    const node = state.stageEl;
    const canvas = await html2canvas(node, { backgroundColor: '#ffffff', scale: 2 });
    const link = document.createElement('a');
    link.download = `geografia_${state.currentMapKey}_${state.currentSetKey}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function setupZoomPan() {
    // Zoom Buttons
    $('#btn-zoom-in').addEventListener('click', () => zoomBy(1.2));
    $('#btn-zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
    $('#btn-zoom-reset').addEventListener('click', () => {
      state.transform = { k: 1, x: 0, y: 0 };
      updateTransform();
    });

    // Mouse Wheel Zoom
    state.stageEl.addEventListener('wheel', (e) => {
      if (e.target.closest?.('.zoom-controls')) return;
      e.preventDefault();
      const rect = state.stageEl.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      const newK = Math.max(0.5, Math.min(5, state.transform.k * factor));

      // Zoom towards mouse pointer
      // x' = x - (dx/k - dx/newK) * newK? No, standar formula:
      // Translate to origin (dx, dy), scale, translate back
      // Easier: x_new = x_old + (dx - x_old) * (1 - factor)

      const k = state.transform.k;
      state.transform.x -= (dx - state.transform.x) * (newK / k - 1);
      state.transform.y -= (dy - state.transform.y) * (newK / k - 1);
      state.transform.k = newK;

      updateTransform();
    }, { passive: false });

    // Pan (Drag)
    let isPanning = false;
    let start = { x: 0, y: 0 };
    let startTrans = { x: 0, y: 0 };

    state.stageEl.addEventListener('pointerdown', (e) => {
      // Avoid capturing pointer events from controls, labels, and markers.
      if (e.target.closest?.('.zoom-controls, button, select, input, .draggable-label, .marker')) return;

      isPanning = true;
      state.isInteracting = false; // Reset interaction flag
      state.stageEl.style.cursor = 'grabbing';
      start = { x: e.clientX, y: e.clientY };
      startTrans = { ...state.transform };
      state.stageEl.setPointerCapture(e.pointerId);
    });

    state.stageEl.addEventListener('pointermove', (e) => {
      if (!isPanning) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;

      // Si hay movimiento real, marcar como interacción para evitar "clics" accidentales
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        state.isInteracting = true;
      }

      state.transform.x = startTrans.x + dx;
      state.transform.y = startTrans.y + dy;
      updateTransform();
    });

    state.stageEl.addEventListener('pointerup', (e) => {
      if (isPanning) {
        isPanning = false;
        state.stageEl.style.cursor = '';
        state.stageEl.releasePointerCapture(e.pointerId);
        // Delay resetting isInteracting to allow 'click' event to see it
        setTimeout(() => { state.isInteracting = false; }, 50);
      }
    });
  }

  function zoomBy(factor) {
    const rect = state.stageEl.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;

    const newK = Math.max(0.5, Math.min(5, state.transform.k * factor));
    const k = state.transform.k;

    state.transform.x -= (cx - state.transform.x) * (newK / k - 1);
    state.transform.y -= (cy - state.transform.y) * (newK / k - 1);
    state.transform.k = newK;
    updateTransform();
  }

  function updateTransform() {
    const { x, y, k } = state.transform;
    state.mapContentEl.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  }

  function setupAuthoringAid() {
    let multiPointMode = [];

    state.stageEl.addEventListener('click', (e) => {
      if (e.target.closest?.('.zoom-controls')) return;
      if (!e.shiftKey) return;

      const pt = clientToSvg(e.clientX, e.clientY);
      const vb = state.overlay.viewBox.baseVal;
      const xPct = ((pt.x - vb.x) / vb.width) * 100;
      const yPct = ((pt.y - vb.y) / vb.height) * 100;

      const coord = { xPct: +xPct.toFixed(2), yPct: +yPct.toFixed(2) };

      // Detectar Ctrl (Windows/Linux) o Command (Mac)
      const isMultiPoint = e.ctrlKey || e.metaKey;

      if (isMultiPoint) {
        // Acumular puntos
        multiPointMode.push(coord);
        const text = `"solution": ${JSON.stringify(multiPointMode)}, "tol": 3.0`;
        navigator.clipboard?.writeText(text).catch(() => { });

        // Feedback visual
        const toast = document.createElement('div');
        toast.textContent = `${window.translations.pointAdded} ${multiPointMode.length}. ${window.translations.total}: ${multiPointMode.length}`;
        toast.style.position = 'absolute';
        const rect = state.stageEl.getBoundingClientRect();
        toast.style.left = `${e.clientX - rect.left}px`;
        toast.style.top = `${e.clientY - rect.top - 20}px`;
        toast.style.background = 'rgba(40,167,69,.9)';
        toast.style.color = '#fff';
        toast.style.padding = '4px 8px';
        toast.style.borderRadius = '4px';
        toast.style.fontSize = '12px';
        toast.style.pointerEvents = 'none';
        state.stageEl.appendChild(toast);
        setTimeout(() => toast.remove(), 1200);
      } else {
        // Shift solo: resetear y capturar punto único
        multiPointMode = [];
        const text = `"solution": ${JSON.stringify(coord)}, "tol": 3.0`;
        navigator.clipboard?.writeText(text).catch(() => { });

        // Feedback visual
        const toast = document.createElement('div');
        toast.textContent = `${window.translations.copied}: ${text}`;
        toast.style.position = 'absolute';
        const rect = state.stageEl.getBoundingClientRect();
        toast.style.left = `${e.clientX - rect.left}px`;
        toast.style.top = `${e.clientY - rect.top - 20}px`;
        toast.style.background = 'rgba(0,0,0,.7)';
        toast.style.color = '#fff';
        toast.style.padding = '4px 8px';
        toast.style.borderRadius = '4px';
        toast.style.fontSize = '12px';
        toast.style.pointerEvents = 'none';
        state.stageEl.appendChild(toast);
        setTimeout(() => toast.remove(), 1200);
      }
    });
  }
  return { init };
})();
