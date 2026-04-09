/***********************************************************************
 * Global Variables
 ***********************************************************************/
window.canvas = new fabric.Canvas('c', {
  preserveObjectStacking: true,
  selection: false
});

const canvas = window.canvas;

console.log("✅ Fabric canvas created");

canvas.upperCanvasEl.addEventListener('contextmenu', e => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    isSpacePanning = true;
    canvas.defaultCursor = 'grab';
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    isSpacePanning = false;
    canvas.defaultCursor = 'default';
  }
});

canvas.on('mouse:down', (e) => {
  if (isSpacePanning) {
    lastPanPosition = { x: e.e.clientX, y: e.e.clientY };
    canvas.defaultCursor = 'grabbing';
  }
});

canvas.on('mouse:move', (e) => {
  if (isSpacePanning && lastPanPosition) {
    const dx = e.e.clientX - lastPanPosition.x;
    const dy = e.e.clientY - lastPanPosition.y;

    canvas.viewportTransform[4] += dx;
    canvas.viewportTransform[5] += dy;
    canvas.requestRenderAll();

    lastPanPosition = { x: e.e.clientX, y: e.e.clientY };
  }
});

canvas.on('mouse:up', () => {
  lastPanPosition = null;
  if (isSpacePanning) {
    canvas.defaultCursor = 'grab';
  }
});

const modal = document.getElementById('modal');
const modalBody = document.getElementById('modal-body');
const closeModal = document.getElementById('close-modal');
const dropdown = document.getElementById('dropdown');
const hamburgerMenu = document.getElementById('hamburger-menu');
const deleteButton = document.getElementById('delete-button');
const scaleMinusBtn = document.getElementById('scale-minus');
const scalePlusBtn = document.getElementById('scale-plus');
const scaleValueEl = document.getElementById('scale-value');
let deferredPrompt;
let installBtn;

/***********************************************************************
 * Virtual Canvas Resolution Constants (for Cross-Device Consistency)
 ***********************************************************************/
const INITIAL_WIDTH = window.innerWidth;
const INITIAL_HEIGHT = document.documentElement.clientHeight;
let VIRTUAL_WIDTH = INITIAL_WIDTH;
let VIRTUAL_HEIGHT = INITIAL_HEIGHT;

let lastClickTime = 0;
const DOUBLE_CLICK_THRESHOLD_MS = 300;

// Zoom & Pan
const zoomFactor = 1.1;
const minZoom = 0.5;
const maxZoom = 5;
let panInterval = null;

// Canvas / Background image tracking
let originalCanvasWidth = null;
let originalCanvasHeight = null;
let isBackgroundImageLoaded = false;
let originalBackgroundImage = null;

// Object tracking
let isPanning = false;
let isSpacePanning = false;
let lastPanPosition = null;
let lastPointer = null;
let currentAction = null;  // "addImage" or "addPanorama"
let objectSource = null;   // base64 or Blob URL
let currentlyActiveObject = null;
let lastTouchCenter = null;
let placingModeActive = false;
let placingType = null;
let placingSrc = null;
let importedProjectOriginalResolution = null;
let floorPlanReady = false;

function generateUniqueId() {
  return `obj-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

// Global scale control
let globalObjectsScale = 1.0; // Default starting scale
const scaleStep = 0.1;
const minGlobalScale = 0.1;
const maxGlobalScale = 3.0;

//Global panorama rotational control values
let currentPanoramaObject = null;
let currentPanoramaSliders = null;

// Project Data
let projectData = {
  floorPlan: null,
  floorPlanBounds: null,
  deviceResolution: null,
  objects: [],
  globalScale: 1.0
};

// Cache
let imagesInMemory = {};

// Update initial scale label
scaleValueEl.textContent = globalObjectsScale.toFixed(1);

function hideStartupBackground() {
  const bg = document.getElementById("startup-bg");
  if (bg) {
    bg.style.opacity = "0";
    console.log("🌘 Background fade-out triggered.");
    setTimeout(() => {
      bg.style.display = "none"; // 💡 prevent layout interference
      console.log("✅ Background fully hidden.");
    }, 1000);
  }
}

function onFloorPlanLoaded() {
  hideStartupBackground();

  // ✅ Ensure canvas is fully interactive again
  const c = document.getElementById('c');
  c.style.pointerEvents = 'auto'; // critical if anything blocked it
  c.style.zIndex = '11'; // higher than bg, lower than UI

  canvas.upperCanvasEl.style.pointerEvents = 'auto';
  canvas.upperCanvasEl.style.zIndex = '11';

  // ✅ Re-render canvas to refresh event handlers
  canvas.renderAll();

  console.log("🎯 Floor plan loaded, canvas interactive.");
}

/***********************************************************************
 * Correct Global Scaling Application (Real Width/Height/Radius)
 ***********************************************************************/

function applyGlobalScale() {
  const activeObject = canvas.getActiveObject();

  canvas.getObjects().forEach(obj => {
    if (!obj.baseSize) return;

    if (obj.type === 'circle') {
      obj.radius = obj.baseSize * globalObjectsScale;
    } else if (typeof obj.baseSize.width === "number" && typeof obj.baseSize.height === "number") {
      obj.width = obj.baseSize.width * globalObjectsScale;
      obj.height = obj.baseSize.height * globalObjectsScale;
    }

    obj.dirty = true;
    obj.setCoords();
  });

  if (activeObject) {
    canvas.setActiveObject(activeObject);
  }

  canvas.requestRenderAll();
}

/***********************************************************************
 * Corrected Scale Buttons
 ***********************************************************************/
 scaleMinusBtn.addEventListener('click', () => {
  if (globalObjectsScale > minGlobalScale) {
    globalObjectsScale -= scaleStep;
    scaleValueEl.textContent = globalObjectsScale.toFixed(1);
    applyGlobalScale(); // 🔥 Force apply scaling immediately
    updateAllProjectData(); // 🔥 Update internal project object positions
  }
});

scalePlusBtn.addEventListener('click', () => {
  if (globalObjectsScale < maxGlobalScale) {
    globalObjectsScale += scaleStep;
    scaleValueEl.textContent = globalObjectsScale.toFixed(1);
    applyGlobalScale(); // 🔥 Force apply scaling immediately
    updateAllProjectData(); // 🔥 Update internal project object positions
  }
});

/***********************************************************************
 * Object Creation and Management (CORRECTED)
 ***********************************************************************/

function getCanvasPointer(event) {
  if (!canvas) {
    console.warn("⚠️ Canvas not initialized.");
    return { x: 0, y: 0 };
  }
  return canvas.getPointer(event.e || event);
}

 function createFabricObject(projectType, x, y, src, rotation = 0, id) {
  const transform = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
  const zoom = transform[0];
  const baseScale = globalObjectsScale;
  const adaptedScale = window._adaptedScaleRatio || 1.0;

  if (projectType === "image") {
    const desiredPixelWidth = 20;
    const desiredPixelHeight = 30;
    const baseWidth = desiredPixelWidth * adaptedScale;
    const baseHeight = desiredPixelHeight * adaptedScale;
    const width = baseWidth * baseScale;
    const height = baseHeight * baseScale;

    const tri = new fabric.Triangle({
      left: x,
      top: y,
      width,
      height,
      scaleX: 1,
      scaleY: 1,
      fill: "yellow",
      stroke: "red",
      strokeWidth: 1,
      angle: rotation,
      originX: "center",
      originY: "center",
      selectable: true,
      evented: true,
      hasControls: true,
      hasBorders: false,
      lockMovementX: false,
      lockMovementY: false,
      lockRotation: false,
      lockScalingX: false,
      lockScalingY: false,
      lockUniScaling: false,
      id,
      type: "triangle",
      src
    });

    tri.setControlsVisibility({
      mt: false, mb: false, ml: false, mr: false,
      tl: false, tr: false, bl: false, br: false,
      mtr: true
    });

    tri.baseSize = { width: baseWidth, height: baseHeight };
    tri.annotations = [];
    tri.setCoords();

    console.log("🟨 New Triangle Added");
    console.log("Zoom:", zoom);
    console.log("BaseScale:", baseScale);
    console.log("Visual Width (px):", width * zoom);
    return tri;
  }

  if (projectType === "panorama") {
    const desiredPixelRadius = 15;
    const baseRadius = desiredPixelRadius * adaptedScale;
    const radius = baseRadius * baseScale;

    const circ = new fabric.Circle({
      left: x,
      top: y,
      radius,
      scaleX: 1,
      scaleY: 1,
      fill: "yellow",
      stroke: "red",
      strokeWidth: 1,
      angle: rotation,
      originX: "center",
      originY: "center",
      selectable: true,
      evented: true,
      hasControls: true,
      hasBorders: false,
      lockMovementX: false,
      lockMovementY: false,
      lockRotation: true,
      lockScalingX: false,
      lockScalingY: false,
      lockUniScaling: false,
      id,
      type: "circle",
      src
    });

    circ.setControlsVisibility({
      mt: false, mb: false, ml: false, mr: false,
      tl: false, tr: false, bl: false, br: false,
      mtr: false
    });

    circ.baseSize = baseRadius;
    circ.annotations = [];
    circ.setCoords();

    console.log("🟡 New Circle Added");
    console.log("Zoom:", zoom);
    console.log("BaseScale:", baseScale);
    console.log("Visual Diameter (px):", radius * 2 * zoom);
    return circ;
  }

  console.error("❌ Unsupported project type:", projectType);
  return null;
}

/**
 * Add Object to Canvas
 */
function _addObject(projectType, screenX, screenY, src, rotation = 0, id = `${projectType}-${Date.now()}`) {
  const pointer = canvas.getPointer({ x: screenX, y: screenY });
  const fabObj = createFabricObject(projectType, pointer.x, pointer.y, src, rotation, id);
  if (!fabObj) return;

  canvas.add(fabObj);
  canvas.setActiveObject(fabObj);

  applyGlobalScale(); // Apply global scale immediately
}

/**
 * External addObject interface
 */
function addObject(...args) {
  _addObject(...args);
}

/***********************************************************************
 * Project Data Handling
 ***********************************************************************/

/**
 * Update a single object's data in projectData
 */
 function updateProjectData(fabObj) {
  const idx = projectData.objects.findIndex(o => o.id === fabObj.id);
  if (idx >= 0) {
    projectData.objects[idx].x = fabObj.left; // Save the updated position
    projectData.objects[idx].y = fabObj.top;
    projectData.objects[idx].rotation = fabObj.angle || 0;
    projectData.objects[idx].pitch = fabObj.pitch || 0;  // Preserve pitch
    projectData.objects[idx].yaw = fabObj.yaw || 0;      // Preserve yaw
    projectData.objects[idx].roll = fabObj.roll || 0;    // Preserve roll
  }
}

/***********************************************************************
 * Corrected updateAllProjectData Function
 ***********************************************************************/

function updateAllProjectData() {
  projectData.objects = []; // Clear previous objects
  projectData.globalScale = globalObjectsScale;

  canvas.getObjects().forEach(obj => {
    if (!obj.id || !obj.src) return;

    let baseSize;

    // ✅ Use stored baseSize if available (most accurate)
    if (obj.baseSize) {
      baseSize = obj.baseSize;
    } else {
      // 🛠️ Fallback for legacy objects
      baseSize =
        obj.type === "circle"
          ? (obj.radius || 0.5) / globalObjectsScale
          : {
              width: obj.width / globalObjectsScale,
              height: obj.height / globalObjectsScale
            };
    }

    const newObj = {
      id: obj.id,
      type: obj.type,
      x: obj.left,
      y: obj.top,
      rotation: obj.angle || 0,
      pitch: obj.pitch || 0,
      yaw: obj.yaw || 0,
      roll: obj.roll || 0,
      src: obj.src,
      baseSize
    };

    // 🔄 Sync annotations from memory if available
    if (obj.type === "triangle") {
      const annos = imageAnnotations[obj.id] || [];

      newObj.annotations = annos.map(a => ({
        x: a.rect.left * 100,
        y: a.rect.top * 100,
        width: a.rect.width * 100,
        height: a.rect.height * 100,
        notes: (a.comments || []).map(comment =>
          typeof comment === "string" ? { text: comment } : comment
        )
      }));
    }

    projectData.objects.push(newObj);
  });
}

function scaleAndDeferCenter(img, callback) {
  console.log("🕐 Waiting for stable window size...");

  const waitForStableWindow = (tries = 10, lastVW = 0, lastVH = 0) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if ((vw !== lastVW || vh !== lastVH) && tries > 0) {
      return requestAnimationFrame(() => waitForStableWindow(tries - 1, vw, vh));
    }

    scaleAndCenterFloorPlan(img, 1);

    // Wait for one more layout frame
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        //centerFloorPlan();
        console.log("✅ Final centerFloorPlan confirmed after resize stabilization.");
        if (typeof callback === "function") callback();
      });
    });
  };

  waitForStableWindow();
}

function debugCentering(label = "centerFloorPlan") {
  const floor = canvas.getObjects().find(o => o.isFloorPlan);
  const bounds = floor?.getBoundingRect(true);
  const vp = canvas.viewportTransform;

  console.log(`🧭 [${label}] Viewport:`, vp);
  console.log(`📐 [${label}] Floor Bounds:`, bounds);
  console.log(`📏 [${label}] Window:`, window.innerWidth, window.innerHeight);
}

function forceCenterAfterLayout(callback) {

  debugCentering("post-center");
  if (typeof callback === "function") callback();

  requestAnimationFrame(() => {
    const _ = document.body.offsetHeight; // force layout flush

    requestAnimationFrame(() => {
      //centerFloorPlan();
      if (typeof callback === "function") callback();
    });
  });
}

document.getElementById("export-project").addEventListener("click", async () => {
  const floorPlan = canvas.getObjects().find(obj => obj.isFloorPlan);
  if (!floorPlan) return alert("No floor plan to export!");

  const bounds = getFloorPlanBounds(floorPlan);
  const fabricObjects = canvas.getObjects();

  projectData.virtualCanvasSize = {
    width: VIRTUAL_WIDTH,
    height: VIRTUAL_HEIGHT
  };

  projectData.globalScale = globalObjectsScale;

  const zip = new JSZip();
  const imagesFolder = zip.folder("Images");

  // 🗂️ Floor plan image
  if (projectData._floorPlanBlob) {
    imagesFolder.file("floorplan.png", projectData._floorPlanBlob);
  } else {
    const fallbackBlob = await fetch(projectData.floorPlan).then(r => r.blob());
    imagesFolder.file("floorplan.png", fallbackBlob);
  }
  projectData.floorPlan = "floorplan.png";

  // 📦 Export objects
  const exportObjects = await Promise.all(
    fabricObjects
      .filter(obj => obj.id && !obj.isFloorPlan)
      .map(async (obj, i) => {
        const filename = obj.type === "triangle" ? `img_${i}.png` : `pano_${i}.png`;

        // 🔍 Use stored blob or fallback to fetch
        let blob;
        if (obj._importedBlob instanceof Blob) {
          blob = obj._importedBlob;
        } else {
          try {
            blob = await fetch(obj.src).then(r => r.blob());
          } catch (err) {
            console.warn(`⚠️ Could not fetch blob for ${obj.id}`, err);
            blob = new Blob(); // empty placeholder to avoid breaking zip
          }
        }

        imagesFolder.file(filename, blob);

        return {
          id: obj.id,
          type: obj.type,
          src: filename,
          angle: obj.angle,
          scaleX: obj.scaleX,
          scaleY: obj.scaleY,
          relScaleX: obj.scaleX / (floorPlan.scaleX || 1),
          relScaleY: obj.scaleY / (floorPlan.scaleY || 1),
          originX: obj.originX || 'center',
          originY: obj.originY || 'center',
          selectable: obj.selectable,
          evented: obj.evented,
          baseSize: obj.baseSize || null,
          pitch: obj.pitch || 0,
          yaw: obj.yaw || 0,
          roll: obj.roll || 0,
          relX: (obj.left - bounds.left) / bounds.width,
          relY: (obj.top - bounds.top) / bounds.height,
          annotations: obj.annotations || []
        };
      })
  );

  // 📝 Add project metadata
  zip.file("project.json", JSON.stringify({
    floorPlan: projectData.floorPlan,
    virtualCanvasSize: projectData.virtualCanvasSize,
    globalScale: projectData.globalScale,
    objects: exportObjects,
    annotations: imageAnnotations
  }, null, 2));

  // 💾 Trigger download
  const content = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = "project.zip";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
});

document.getElementById("load-project-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  canvas.clear();
  imageAnnotations = {};
  currentlyActiveObject = null;
  disableNonEssentialUI();
  hideStartupBackground();

  const isZip = file.name.endsWith(".zip");

  const loadProjectData = async (projectDataLoaded, getImageBlob) => {
    projectData = projectDataLoaded;
    imageAnnotations = projectData.annotations || {};
    importedProjectOriginalResolution = projectData.virtualCanvasSize || {
      width: window.innerWidth,
      height: window.innerHeight
    };

    const adaptToCurrentResolution = document.getElementById("adapt-resolution-checkbox")?.checked;
    const originalWidth = importedProjectOriginalResolution.width;
    const originalHeight = importedProjectOriginalResolution.height;

    // Determine scaled canvas dimensions
    VIRTUAL_WIDTH = adaptToCurrentResolution ? window.innerWidth : originalWidth;
    VIRTUAL_HEIGHT = adaptToCurrentResolution ? document.documentElement.clientHeight : originalHeight;

    console.log(adaptToCurrentResolution
      ? "📱 Canvas adapted to current screen resolution:"
      : "📂 Restored original saved resolution:",
      VIRTUAL_WIDTH, VIRTUAL_HEIGHT);

    // Calculate average scale ratio for adaptive resize
    const scaleRatioX = VIRTUAL_WIDTH / originalWidth;
    const scaleRatioY = VIRTUAL_HEIGHT / originalHeight;
    const averageScaleRatio = (scaleRatioX + scaleRatioY) / 2;
    // Store scale ratio globally for use in new object creation
    window._adaptedScaleRatio = adaptToCurrentResolution ? averageScaleRatio : 1.0;

    // Scale baseSize only — DO NOT mutate original baseSize
    if (adaptToCurrentResolution) {
      for (const obj of projectData.objects || []) {
        if (obj.type === "circle" && typeof obj.baseSize === "number") {
          obj.adaptedBaseSize = obj.baseSize * averageScaleRatio;
        } else if (obj.baseSize?.width && obj.baseSize?.height) {
          obj.adaptedBaseSize = {
            width: obj.baseSize.width * averageScaleRatio,
            height: obj.baseSize.height * averageScaleRatio
          };
        } else {
          obj.adaptedBaseSize = obj.baseSize;
        }
      }
    }

    // Delay setting of globalObjectsScale
    let pendingGlobalScale = projectData.globalScale || 1.0;
    if (adaptToCurrentResolution) {
      pendingGlobalScale *= averageScaleRatio;
    }

    resetCanvas();

    const floorBlob = await getImageBlob(projectData.floorPlan);
    const floorUrl = URL.createObjectURL(floorBlob);

    await new Promise((resolve) => {
      fabric.Image.fromURL(floorUrl, async (img) => {
        img.isFloorPlan = true;
        img.src = floorUrl;
        projectData._floorPlanBlob = floorBlob;

        // Wait for layout stabilization
        await new Promise(r => scaleAndDeferCenter(img, r));

        // ✅ Apply pending global scale *after* layout stabilization
        globalObjectsScale = pendingGlobalScale;
        scaleValueEl.textContent = globalObjectsScale.toFixed(1);

        // ⛳️ Reset globalObjectsScale back to 1.0 for consistency
        // and adjust all imported object baseSizes accordingly
        if (adaptToCurrentResolution) {
          canvas.getObjects().forEach(obj => {
            if (!obj.baseSize) return;

            if (obj.type === 'circle') {
              obj.baseSize = obj.radius; // current radius already includes global scale
            } else if (obj.baseSize.width && obj.baseSize.height) {
              obj.baseSize = {
                width: obj.width,
                height: obj.height
              };
            }
          });

          globalObjectsScale = 1.0;
          scaleValueEl.textContent = "1.0";
        }

        const floorPlan = canvas.getObjects().find(o => o.isFloorPlan);
        const bounds = getFloorPlanBounds(floorPlan);

        const objectPromises = (projectData.objects || []).map(async (obj) => {
          const blob = await getImageBlob(obj.src);
          const imgUrl = URL.createObjectURL(blob);
          const left = bounds.left + (obj.relX || 0.5) * bounds.width;
          const top = bounds.top + (obj.relY || 0.5) * bounds.height;

          const naturalImg = new Image();
          naturalImg.src = imgUrl;
          await new Promise((res, rej) => {
            naturalImg.onload = res;
            naturalImg.onerror = rej;
          });

          const fabricObj = createFabricObject(
            obj.type === "triangle" ? "image" : "panorama",
            left,
            top,
            imgUrl,
            obj.angle,
            obj.id
          );

          Object.assign(fabricObj, {
            _importedBlob: blob,
            src: imgUrl,
            naturalWidth: naturalImg.naturalWidth,
            naturalHeight: naturalImg.naturalHeight,
            originX: obj.originX,
            originY: obj.originY,
            selectable: obj.selectable,
            evented: obj.evented,
            baseSize: obj.adaptedBaseSize || obj.baseSize,
            pitch: obj.pitch || 0,
            yaw: obj.yaw || 0,
            roll: obj.roll || 0,
            annotations: obj.annotations || []
          });

          // Normalize and visually apply scale
          fabricObj.scaleX = 1;
          fabricObj.scaleY = 1;

          if (fabricObj.type === "circle" && typeof fabricObj.baseSize === "number") {
            fabricObj.radius = fabricObj.baseSize * globalObjectsScale;
          } else if (fabricObj.baseSize?.width && fabricObj.baseSize?.height) {
            fabricObj.width = fabricObj.baseSize.width * globalObjectsScale;
            fabricObj.height = fabricObj.baseSize.height * globalObjectsScale;
          }

          fabricObj.setCoords();

          // 🔥 Normalize baseSize only if NOT adapting resolution
          if (!adaptToCurrentResolution) {
            if (fabricObj.type === "circle") {
              fabricObj.baseSize = fabricObj.radius / globalObjectsScale;
            } else {
              fabricObj.baseSize = {
                width: fabricObj.width / globalObjectsScale,
                height: fabricObj.height / globalObjectsScale
              };
            }
          }

          if (projectData.annotations?.[obj.id]) {
            fabricObj.annotations = projectData.annotations[obj.id].map(a => ({
              x: a.rect.left * 100,
              y: a.rect.top * 100,
              width: a.rect.width * 100,
              height: a.rect.height * 100,
              notes: a.comments || []
            }));
          }

          canvas.add(fabricObj);
        });

        await Promise.all(objectPromises);

        applyGlobalScale(); // ✅ Apply sizes AFTER all objects are added
        canvas.renderAll();
        enableEssentialUI();
        floorPlanReady = true; // ✅ Set flag AFTER full render
        resolve();
      });
    });

    toggleObjectButtons(true);
    enableZoomAndPanControls();
    console.log("🧹 Floor plan image rendered — activating input handlers...");
    onFloorPlanLoaded();
  };

  if (isZip) {
    const zip = await JSZip.loadAsync(file);
    const projectJsonText = await zip.file("project.json").async("string");
    const projectDataLoaded = JSON.parse(projectJsonText);

    await loadProjectData(projectDataLoaded, async (path) => {
      return await zip.file(`Images/${path}`).async("blob");
    });

  } else {
    const reader = new FileReader();
    reader.onload = async (evt) => {
      const data = JSON.parse(evt.target.result);
      if (!data.floorPlan) return alert("Invalid JSON. Missing floor plan.");

      await loadProjectData(data, async (path) => {
        return await fetch(path).then(r => r.blob());
      });
    };
    reader.readAsText(file);
  }
});

/***********************************************************************
 * Reset Canvas (Preserve Virtual Resolution & Fit to Screen)
 ***********************************************************************/
function resetCanvas() {
  if (!canvas) return;

  canvas.setWidth(VIRTUAL_WIDTH);
  canvas.setHeight(VIRTUAL_HEIGHT);

  const screenW = window.innerWidth;
  const screenH = window.innerHeight;

  const zoom = Math.min(screenW / VIRTUAL_WIDTH, screenH / VIRTUAL_HEIGHT);
  const dx = (screenW - VIRTUAL_WIDTH * zoom) / 2;
  const dy = (screenH - VIRTUAL_HEIGHT * zoom) / 2;

  const transform = [zoom, 0, 0, zoom, dx, dy];
  canvas.setViewportTransform(transform);
  canvas.setZoom(zoom);

  console.log("== Canvas Reset Debug ==");
  console.log("Virtual Width / Height:", VIRTUAL_WIDTH, VIRTUAL_HEIGHT);
  console.log("Client Width / Height:", screenW, screenH);
  console.log("Zoom factor:", zoom.toFixed(3));
  console.log("dx / dy:", dx.toFixed(1), dy.toFixed(1));

  setDeleteButtonEnabled(false);

  const center = canvas.getCenter();
  console.log("Canvas logical center point:", center);

  // ✅ Center the floor plan if it's off
  const floor = canvas.getObjects().find(o => o.isFloorPlan);
  if (floor) {
    const dx = center.left - floor.left;
    const dy = center.top - floor.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      floor.left += dx;
      floor.top += dy;
      floor.setCoords();
      console.log("📌 Floor plan moved to canvas center.");
    }
  }
}

function enableZoomAndPanControls() {
  document.getElementById('zoom-in').classList.remove('button-disabled');
  document.getElementById('zoom-out').classList.remove('button-disabled');
  document.getElementById('pan-up').classList.remove('button-disabled');
  document.getElementById('pan-down').classList.remove('button-disabled');
  document.getElementById('pan-left').classList.remove('button-disabled');
  document.getElementById('pan-right').classList.remove('button-disabled');
}

/***********************************************************************
 * Zoom and Pan Controls
 ***********************************************************************/
 function zoomCanvas(factor, center) {
  const zoom = canvas.getZoom();
  const newZoom = Math.min(maxZoom, Math.max(minZoom, zoom * factor));
  if (newZoom !== zoom) {
    const pt = center || new fabric.Point(canvas.getWidth() / 2, canvas.getHeight() / 2);
    canvas.zoomToPoint(pt, newZoom);
    canvas.renderAll();
  }
}

function attachPanningListeners(buttonId, dx, dy) {
  const button = document.getElementById(buttonId);
  button.addEventListener('mousedown', () => {
    panInterval = setInterval(() => {
      canvas.viewportTransform[4] -= dx;
      canvas.viewportTransform[5] -= dy;
      canvas.renderAll();
    }, 16);
  });
  button.addEventListener('mouseup', () => clearInterval(panInterval));
  button.addEventListener('mouseleave', () => clearInterval(panInterval));

  button.addEventListener('touchstart', (e) => {
    e.preventDefault();
    panInterval = setInterval(() => {
      canvas.viewportTransform[4] -= dx;
      canvas.viewportTransform[5] -= dy;
      canvas.renderAll();
    }, 16);
  });
  button.addEventListener('touchend', () => clearInterval(panInterval));
  button.addEventListener('touchcancel', () => clearInterval(panInterval));
}

/***********************************************************************
 * Mouse Wheel Zoom + Touch Pinch + Pan Support
 ***********************************************************************/

// Mouse wheel zoom
canvas.on('mouse:wheel', (opt) => {
  opt.e.preventDefault();
  opt.e.stopPropagation();
  const delta = opt.e.deltaY;
  const zoom = canvas.getZoom();
  const zoomFactor = delta > 0 ? 0.9 : 1.1;
  const newZoom = Math.max(minZoom, Math.min(maxZoom, zoom * zoomFactor));
  const pointer = canvas.getPointer(opt.e);
  canvas.zoomToPoint(new fabric.Point(pointer.x, pointer.y), newZoom);
  canvas.requestRenderAll();
});

let activePointers = new Map();
let initialPinchDistance = null;
let initialZoom = null;
let lastPanMidpoint = null;
let panX = 0;
let panY = 0;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 40;

const getDistance = (p1, p2) =>
  Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);

const getMidpoint = (p1, p2) => ({
  x: (p1.clientX + p2.clientX) / 2,
  y: (p1.clientY + p2.clientY) / 2
});

canvas.upperCanvasEl.addEventListener("pointerdown", (e) => {
  activePointers.set(e.pointerId, e);
  canvas.upperCanvasEl.setPointerCapture(e.pointerId);

  if (activePointers.size === 2) {
    const [p1, p2] = Array.from(activePointers.values());
    initialPinchDistance = getDistance(p1, p2);
    initialZoom = canvas.getZoom();
    lastPanMidpoint = getMidpoint(p1, p2);
  }
}, { passive: false });

canvas.upperCanvasEl.addEventListener("pointermove", (e) => {
  if (!activePointers.has(e.pointerId)) return;

  activePointers.set(e.pointerId, e);

  if (activePointers.size === 2) {
    const [p1, p2] = Array.from(activePointers.values());
    const newDistance = getDistance(p1, p2);
    const newMidpoint = getMidpoint(p1, p2);

    // Pinch Zoom
    if (initialPinchDistance && initialZoom) {
      const scaleFactor = newDistance / initialPinchDistance;
      const newZoom = initialZoom * scaleFactor;
      const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom));

      const zoomPoint = new fabric.Point(newMidpoint.x, newMidpoint.y);
      canvas.zoomToPoint(zoomPoint, clampedZoom);
    }

    // Pan
    if (lastPanMidpoint) {
      const dx = newMidpoint.x - lastPanMidpoint.x;
      const dy = newMidpoint.y - lastPanMidpoint.y;

      const transform = canvas.viewportTransform;
      transform[4] += dx;
      transform[5] += dy;
      canvas.setViewportTransform(transform);
    }

    lastPanMidpoint = newMidpoint;
  }
}, { passive: false });

["pointerup", "pointercancel", "pointerleave"].forEach(evt => {
  canvas.upperCanvasEl.addEventListener(evt, (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      initialPinchDistance = null;
      initialZoom = null;
      lastPanMidpoint = null;
    }
  });
});

/***********************************************************************
 * Corrected Manual Scaling — Real Width/Height/Radius Adjustment
 ***********************************************************************/
 canvas.on("object:scaling", (e) => {
  const obj = e.target;
  if (!obj) return;

  const floorPlan = canvas.getObjects().find(o => o.isFloorPlan);
  const refScale = floorPlan ? (floorPlan.scaleX + floorPlan.scaleY) / 2 : 1;
  const globalScale = globalObjectsScale || 1;
  const effectiveScale = refScale * globalScale;

  // 🛡️ Initialize baseSize if missing
  if (!obj.baseSize) {
    if (obj.type === "circle") {
      obj.baseSize = obj.radius / effectiveScale;
    } else if (obj.type === "triangle") {
      obj.baseSize = {
        width: obj.width / effectiveScale,
        height: obj.height / effectiveScale
      };
    }
  }

  if (obj.type === "circle") {
    const newRadius = obj.baseSize * obj.scaleX;
    obj.radius = newRadius;
    obj.baseSize = newRadius / effectiveScale;
  } else if (obj.type === "triangle") {
    const avgScale = (obj.scaleX + obj.scaleY) / 2;

    const newWidth = obj.baseSize.width * avgScale;
    const newHeight = obj.baseSize.height * avgScale;

    obj.width = newWidth;
    obj.height = newHeight;

    obj.baseSize = {
      width: newWidth / effectiveScale,
      height: newHeight / effectiveScale
    };
  }

  obj.scaleX = 1;
  obj.scaleY = 1;
  obj.setCoords();
  canvas.renderAll();
});

/***********************************************************************
 * Active Object Selection and Deletion
 ***********************************************************************/

function createFabricObjectFromEvent(event, projectType, src, rotation = 0, id) {
  const pointer = getCanvasPointer(event); // uses canvas.getPointer(event.e)
  return createFabricObject(projectType, pointer.x, pointer.y, src, rotation, id);
}

canvas.on("mouse:down", (event) => {
  // ✅ Placement mode: insert new object at pointer location
  if (placingModeActive) {
    const newObj = createFabricObjectFromEvent(
      event,
      placingType,   // e.g., "image" or "panorama"
      placingSrc,    // the src path (set earlier from user input)
      0,
      generateUniqueId()
    );

    canvas.add(newObj);
    canvas.setActiveObject(newObj);
    canvas.renderAll();

    placingModeActive = false;  // ✅ Exit placement mode
    return;  // 🛑 Skip object selection logic
  }

  // ✅ Normal behavior: object selection
  const clickedObject = canvas.findTarget(event.e);

  if (!clickedObject) {
    if (currentlyActiveObject) {
      setActiveObject(null);
    }
  } else {
    if (clickedObject !== currentlyActiveObject) {
      setActiveObject(clickedObject);
    }
  }
});

function setActiveObject(newActive) {
  if (currentlyActiveObject && currentlyActiveObject !== newActive) {
    currentlyActiveObject.set("fill", "yellow");
  }

  if (newActive) {
    newActive.set("fill", "orange");
    currentlyActiveObject = newActive;
    setDeleteButtonEnabled(true);
  } else {
    currentlyActiveObject = null;
    setDeleteButtonEnabled(false);
  }

  canvas.renderAll();
}

// Delete selected object
deleteButton.addEventListener("click", () => {
  if (!currentlyActiveObject) return;
  projectData.objects = projectData.objects.filter(
    (o) => o.id !== currentlyActiveObject.id
  );
  canvas.remove(currentlyActiveObject);
  currentlyActiveObject = null;
  setDeleteButtonEnabled(false);
  canvas.renderAll();
});

/***********************************************************************
 * Hamburger Menu Toggle
 ***********************************************************************/

 hamburgerMenu.onclick = () => {
  const wasOpen = dropdown.style.display === 'block';
  dropdown.style.display = wasOpen ? 'none' : 'block';

  if (!wasOpen && deferredPrompt && installBtn) {
    installBtn.style.display = "block";
  }
};

document.getElementById('new-project-btn').addEventListener('click', () => {
  const confirmReset = confirm("Are you sure you would like to start a new project? Doing so will erase existing content from memory.");
  if (!confirmReset) return;

  // 🧼 Clear project data
  projectData = {
    floorPlan: null,
    floorPlanBounds: null,
    deviceResolution: null,
    objects: [],
    annotations: {},
    globalScale: 1.0,
    virtualCanvasSize: {
      width: VIRTUAL_WIDTH,
      height: VIRTUAL_HEIGHT
    }
  };

  // 🧼 Reset annotation state
  imageAnnotations = {};
  currentlyActiveObject = null;

  // 🧼 Reset canvas and UI state
  canvas.clear();
  toggleObjectButtons(false);
  setDeleteButtonEnabled(false);
  resetCanvas();
  disableNonEssentialUI();

  // 🧼 Clear file inputs to allow re-selecting same files
  document.getElementById("floorplan-input").value = '';
  document.getElementById("load-project-input").value = '';

  // 🧼 Hide annotation modal if open
  const modal = document.getElementById("modal");
  if (modal) modal.classList.add("hidden");

  // 🌄 Restore startup background with fade-in
  const bg = document.getElementById("startup-bg");
  bg.style.display = "block";
  bg.style.opacity = "0";

  setTimeout(() => {
    bg.src = "Images/SiteSnap_BackgroundImage.png";
    bg.style.transition = "opacity 1.2s ease-in-out";
    bg.style.opacity = "1";
  }, 50);
});

function disableNonEssentialUI() {
  const selectors = [
    '#zoom-in', '#zoom-out',
    '#pan-up', '#pan-down', '#pan-left', '#pan-right',
    '#delete-button',
    'label[for="image-input"]',
    'label[for="panorama-input"]'
  ];

  selectors.forEach(selector => {
    const el = document.querySelector(selector);
    if (el) {
      el.classList.add('button-disabled');
      el.setAttribute('disabled', 'true');
      el.style.pointerEvents = 'none';  // for <label>s
      el.style.opacity = '0.5';         // for visual feedback
    }
  });
}

function enableEssentialUI() {
  const selectors = [
    '#zoom-in', '#zoom-out',
    '#pan-up', '#pan-down', '#pan-left', '#pan-right',
    '#delete-button',
    'label[for="image-input"]',
    'label[for="panorama-input"]'
  ];

  selectors.forEach(selector => {
    const el = document.querySelector(selector);
    if (el) {
      el.classList.remove('button-disabled');
      if (el.tagName !== 'LABEL') {
        el.removeAttribute('disabled');
      }
      el.style.pointerEvents = '';
      el.style.opacity = '';
    }
  });
}

/***********************************************************************
 * Fixed Floor Plan Scaling (Aligned with Virtual Canvas)
 ***********************************************************************/

function scaleAndCenterFloorPlan(imgFabric, scaleFactor = 1) {
  const imgW = imgFabric.width;
  const imgH = imgFabric.height;

  const virtualW = VIRTUAL_WIDTH;
  const virtualH = VIRTUAL_HEIGHT;

  const imageAspect = imgW / imgH;
  const canvasAspect = virtualW / virtualH;

  // 🔁 Base scale to fit within virtual canvas
  const baseScale = canvasAspect > imageAspect
    ? virtualH / imgH
    : virtualW / imgW;

  const finalScale = baseScale * scaleFactor;

  imgFabric.set({
    originX: 'center',
    originY: 'center',
    left: virtualW / 2,
    top: virtualH / 2,
    scaleX: finalScale,
    scaleY: finalScale,
    selectable: false,
    evented: false
  });

  imgFabric.isFloorPlan = true;
  imgFabric.baseScale = baseScale;

  // 🔄 Remove any previous floor plan
  canvas.getObjects('image').forEach(obj => {
    if (obj.isFloorPlan) canvas.remove(obj);
  });

  canvas.add(imgFabric);
  canvas.sendToBack(imgFabric);
  canvas.renderAll();

  // 🧠 Save bounds info
  const scaledWidth = imgW * finalScale;
  const scaledHeight = imgH * finalScale;

  projectData.floorPlan = imgFabric.src;
  projectData.floorPlanBounds = {
    width: scaledWidth,
    height: scaledHeight,
    left: imgFabric.left - scaledWidth / 2,
    top: imgFabric.top - scaledHeight / 2
  };

  console.log(`🎯 scaleAndCenterFloorPlan applied. Final scale: ${finalScale.toFixed(3)}`);
}

/***********************************************************************
 * Enable/Disable Toolbar Buttons
 ***********************************************************************/
function toggleObjectButtons(enable) {
  const buttons = document.querySelectorAll(".button-disabled");
  buttons.forEach((btn) => {
    if (enable) {
      btn.classList.remove("button-disabled");
      btn.removeAttribute("disabled");
    } else {
      btn.classList.add("button-disabled");
      btn.setAttribute("disabled", "true");
    }
  });
}

function setDeleteButtonEnabled(enable) {
  if (enable) {
    deleteButton.classList.remove("button-disabled");
    deleteButton.removeAttribute("disabled");
  } else {
    deleteButton.classList.add("button-disabled");
    deleteButton.setAttribute("disabled", "true");
  }
}

function recenterViewport() {
  const zoom = canvas.getZoom();
  const dx = window.innerWidth / 2 - (canvas.getWidth() / 2) * zoom;
  const dy = window.innerHeight / 2 - (canvas.getHeight() / 2) * zoom;
  canvas.setViewportTransform([zoom, 0, 0, zoom, dx, dy]);
}

/***********************************************************************
 * PWA Install Button Setup (outside window load)
 ***********************************************************************/

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  console.log("📦 Install prompt ready.");
});

/***********************************************************************
 * Window Load — Setup Virtual Canvas & Zoom to Fit Screen
 ***********************************************************************/

window.addEventListener("load", () => {

  const bg = document.getElementById("startup-bg");
  installBtn = document.getElementById("install-btn");

  const adaptCheckbox = document.getElementById('adapt-resolution-checkbox');
  const adaptStatus = document.getElementById('adapt-resolution-status');

  if (adaptCheckbox && adaptStatus) {
    adaptCheckbox.addEventListener('change', (e) => {
      const status = e.target.checked ? '🟢 ON' : '⚪ OFF';
      adaptStatus.textContent = status;
    });

    // Initialize status display
    const initStatus = adaptCheckbox.checked ? '🟢 ON' : '⚪ OFF';
    adaptStatus.textContent = initStatus;
  }

  if (!bg) {
    console.warn("🚫 #startup-bg element not found in DOM.");
  } else {
    console.log("✅ #startup-bg element found in DOM.");

    // Confirm image load event
    bg.addEventListener('load', () => {
      console.log("🖼️ Background image loaded successfully.");
    });

    // Force fade-in trigger after a frame
    requestAnimationFrame(() => {
      bg.style.opacity = "1";
      console.log("🎬 Background image fade-in triggered.");
    });

    // Check final style
    setTimeout(() => {
      const style = window.getComputedStyle(bg);
      console.log("📋 Final style on #startup-bg:", {
        opacity: style.opacity,
        display: style.display,
        zIndex: style.zIndex,
        position: style.position,
      });
    }, 1200);
  }

  // Ensure canvas is globally accessible
  window.canvas = canvas;

  // Fully reset canvas size, zoom, and position
  resetCanvas();  // NOTE: this may re-enable some buttons

  canvas.upperCanvasEl.style.touchAction = "none";

   // 👇 INSERT THIS BLOCK HERE, before the final });
  ['gesturestart', 'touchstart'].forEach(evt => {
    canvas.upperCanvasEl.addEventListener(evt, e => {
      if (e.touches?.length > 1) {
        e.preventDefault();
      }
    }, { passive: false });
  });

  // Prevent right-click context menu on canvas
  canvas.upperCanvasEl.addEventListener('contextmenu', e => e.preventDefault());

  // Debug info
  console.log("Viewport Transform:", canvas.viewportTransform);
  console.log("Canvas Center:", canvas.getCenter());

  // Override resetCanvas re-enabling by explicitly disabling non-essential UI buttons
  toggleObjectButtons(false);
  setDeleteButtonEnabled(false);

  // Explicitly disable all non-floorplan/hamburger buttons
  const buttonsToDisable = [
    '#zoom-in', '#zoom-out',
    '#pan-up', '#pan-down', '#pan-left', '#pan-right',
    '#delete-button',
    'label[for="image-input"]',
    'label[for="panorama-input"]'
  ];

  buttonsToDisable.forEach(selector => {
    const el = document.querySelector(selector);
    if (el) {
      el.classList.add('button-disabled');
      el.setAttribute('disabled', 'true');  // Doesn't affect <label>, but safe
    }
  });

  // Attach pan controls (they won't run unless enabled later)
  attachPanningListeners('pan-up', 0, -10);
  attachPanningListeners('pan-down', 0, 10);
  attachPanningListeners('pan-left', -10, 0);
  attachPanningListeners('pan-right', 10, 0);

  // Attach zoom controls
  const zoomFactor = 1.1;

  document.getElementById('zoom-in').addEventListener('click', (e) => {
    e.preventDefault();
    zoomCanvas(zoomFactor, canvas.getCenterPoint());
  });

  document.getElementById('zoom-out').addEventListener('click', (e) => {
    e.preventDefault();
    zoomCanvas(1 / zoomFactor, canvas.getCenterPoint());
  });

if (installBtn) {
  // 👁️ Hide button if previously installed
  if (localStorage.getItem("napco-installed") === "true") {
    installBtn.style.display = "none";
  }

  installBtn.addEventListener("click", () => {
    console.log("🟢 Install label clicked");
    if (!deferredPrompt) {
      console.warn("🚫 Install prompt not ready.");
      return;
    }

    deferredPrompt.prompt();

    deferredPrompt.userChoice.then((choice) => {
      if (choice.outcome === "accepted") {
        console.log("✅ User accepted the install prompt");
        installBtn.textContent = "✅ Installed";
        installBtn.style.pointerEvents = "none";
        installBtn.style.opacity = "0.5";

        // ✅ Persist install status
        localStorage.setItem("napco-installed", "true");
        installBtn.style.display = "none";
      } else {
        console.log("❌ User dismissed the install prompt");
      }

      deferredPrompt = null;
    });
  });
}

});

/***********************************************************************
 * Corrected Modal Close Handling
 ***********************************************************************/
  closeModal.onclick = () => {

  modal.classList.add("hidden");
  modalBody.innerHTML = "";

  if (canvas) {
    canvas.renderAll();
    const active = canvas.getActiveObject();
    if (active) {
      active.setCoords();
    }
  }

  const toolbar = document.getElementById('annotation-toolbar');
  if (toolbar) toolbar.remove();

  // ✅ Store slider values in the Fabric object
  if (currentPanoramaObject && currentPanoramaSliders) {
    const { pitchInput, yawInput, rollInput } = currentPanoramaSliders;
    currentPanoramaObject.pitch = parseFloat(pitchInput.value);
    currentPanoramaObject.yaw = parseFloat(yawInput.value);
    currentPanoramaObject.roll = parseFloat(rollInput.value);

    updateProjectData(currentPanoramaObject);
  }

  currentPanoramaObject = null;
  currentPanoramaSliders = null;

   if (annotationCanvas) {
    annotationCanvas.dispose();
    annotationCanvas = null;
  }

  // 🔁 Sync imageAnnotations into projectData.objects for triangle objects
  updateAllProjectData();

  console.log("🧩 Synced annotations:", projectData.objects.filter(o => o.type === "triangle").map(o => ({ id: o.id, annotations: o.annotations })));

};

function centerFloorPlan() {
  const floorPlan = canvas.getObjects().find(o => o.isFloorPlan);
  if (!floorPlan) return;

  const bounds = floorPlan.getBoundingRect(true);

  const zoom = Math.min(
    window.innerWidth / bounds.width,
    window.innerHeight / bounds.height
  );

  const dx = window.innerWidth / 2 - (bounds.left + bounds.width / 2) * zoom;
  const dy = window.innerHeight / 2 - (bounds.top + bounds.height / 2) * zoom;

  canvas.setViewportTransform([zoom, 0, 0, zoom, dx, dy]);
  canvas.renderAll();

  console.log(`🎯 Floor plan scaled and centered. Final scale: ${zoom.toFixed(3)}`);
}

/***********************************************************************
 * Floor Plan Upload
 ***********************************************************************/

const floorPlanInput = document.getElementById('floorplan-input');

document.getElementById('floorplan-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  // ✅ Allow re-selection of same file
  floorPlanInput.value = '';

  hideStartupBackground();

  const reader = new FileReader();
  reader.onload = function (event) {
    const imageUrl = event.target.result;

    fabric.Image.fromURL(imageUrl, function (imgFabric) {
      if (!imgFabric) {
        console.error("Error loading floor plan image.");
        return;
      }

      imgFabric.isFloorPlan = true;
      imgFabric.src = imageUrl;

      projectData.floorPlan = imageUrl;
      projectData._floorPlanBlob = file;

      resetCanvas(); // 🧼 Clear canvas BEFORE scaling

      scaleAndDeferCenter(imgFabric, () => {
        // Optional: only if you have existing overlay objects to re-attach
        // restoreObjects(); ← only use if you know you’re restoring something
      });

      onFloorPlanLoaded();
      toggleObjectButtons(true);
      enableZoomAndPanControls();
      enableEssentialUI();

      console.log("📌 Floor plan added and centered.");
    });
  };

  reader.readAsDataURL(file);
});

/***********************************************************************
 * Image Upload
 ***********************************************************************/
const imageInput = document.getElementById('image-input');

imageInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    objectSource = event.target.result;
    currentAction = "addImage";

    // ✅ Inject this:
    placingModeActive = true;
    placingType = "image";
    placingSrc = objectSource;
  };
  reader.readAsDataURL(file);
});

/***********************************************************************
 * Panorama Upload
 ***********************************************************************/
const panoramaInput = document.getElementById('panorama-input');

panoramaInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    objectSource = event.target.result;
    currentAction = "addPanorama";

    // ✅ Inject this:
    placingModeActive = true;
    placingType = "panorama";
    placingSrc = objectSource;
  };
  reader.readAsDataURL(file);
});

/***********************************************************************
 * Modal Display for Images and Panoramas
 ***********************************************************************/

let lastTapTime = 0;

canvas.on('mouse:up', function (opt) {
  const now = Date.now();
  const target = canvas.findTarget(opt.e);

  if (!target || !(target.type === "triangle" || target.type === "circle")) return;

  if (now - lastTapTime < 300) {
    modalBody.innerHTML = ''; // Clear previous content
    modal.classList.remove("hidden");

    // 🧱 Shared wrapper for canvas (image will be Fabric background)
    const wrapper = document.createElement('div');
    wrapper.className = 'annotatable-wrapper';
    wrapper.style.position = 'relative';
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = 'center';
    wrapper.style.margin = '0 auto';
    wrapper.style.width = 'fit-content';
    modalBody.appendChild(wrapper);

    // 🖼️ Load image before initializing canvas
    const img = new Image();
    img.src = target.src;
    img.onload = () => {
      // Create and append image element
      const imageEl = document.createElement('img');
      imageEl.src = img.src;
      imageEl.className = 'annotatable-image';
      wrapper.appendChild(imageEl);

      // Annotation Controls
      const controls = document.createElement('div');
      controls.id = 'annotation-controls';
      controls.innerHTML = `
        <div id="annotation-toolbar">
          <button id="draw-rect">Draw Rectangle</button>
          <button id="annotate-rect">Annotate Rectangle</button>
          <button id="delete-rect">Delete Rectangle</button>
        </div>
        <button id="annotation-list-toggle">Show/Hide Annotations</button>
      `;
      wrapper.appendChild(controls);

      // Annotation List
      const list = document.createElement('div');
      list.id = 'annotation-list';
      wrapper.appendChild(list);

      // ✅ Wire up button actions after elements exist
      document.getElementById("draw-rect").onclick = () => startDrawing();
      document.getElementById("annotate-rect").onclick = () => annotateSelection();
      document.getElementById("delete-rect").onclick = () => deleteSelected();

      document.getElementById("annotation-list-toggle").onclick = () => {
        const list = document.getElementById("annotation-list");
        if (list) {
          list.style.display = (list.style.display === "none") ? "block" : "none";
        }
      };

      // 🧠 Initialize annotation canvas or panorama viewer last
      requestAnimationFrame(() => {
        if (target.type === "triangle") {
          initializeAnnotationCanvas(img, target);
        } else if (target.type === "circle") {
          initializePanoramaViewer(target.src);
        }
      });
    };

    lastTapTime = 0; // Reset
  } else {
    lastTapTime = now;
  }
});

/***********************************************************************
 * Panorama Viewer Initialization with OrbitControls
 ***********************************************************************/
 // Fallback function for converting degrees to radians
function degToRad(degrees) {
  return degrees * (Math.PI / 180);
}

function initializePanoramaViewer(src) {
  modalBody.innerHTML = ''; // Clear existing content
  const container = document.createElement('div');
  container.style.width = "100%";
  container.style.height = "50vh"; // 50% of viewport height
  if (window.innerHeight < 600) {
  container.style.height = "40vh";
}
  container.style.maxHeight = "60vh";
  modalBody.appendChild(container);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 1, 1100);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);

  // Add resize handling
  window.addEventListener('resize', () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  });

  const geometry = new THREE.SphereGeometry(500, 60, 40);
  geometry.scale(-1, 1, 1); // Flip the geometry so it is viewed from inside

  const texture = new THREE.TextureLoader().load(src);
  const material = new THREE.MeshBasicMaterial({ map: texture });
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.rotateSpeed = 0.5;
  controls.autoRotate = false;

  camera.position.set(0, 0, 0.1); // Slightly offset the camera

  function animate() {
    requestAnimationFrame(animate);
    controls.update(); // Update the controls
    renderer.render(scene, camera);
  }
  animate();

  // Add pitch, yaw, and roll sliders for controlling orientation
  currentPanoramaObject = currentlyActiveObject;
  currentPanoramaSliders = addOrientationSliders(camera, renderer, scene, mesh);
}

let annotationMode = null;
let annotationCanvas = null;
let selectedRect = null;
let imageAnnotations = {}; // id: [{ rectData, text, url }]

function saveAnnotationRect(targetObj, rectObj) {
  const img = document.querySelector('.annotatable-image');
  if (!img) return;

  const imgWidth = annotationCanvas.getWidth();
  const imgHeight = annotationCanvas.getHeight();

  if (imgWidth < 10 || imgHeight < 10) {
    console.warn("🛑 Image size not ready, skipping annotation save.");
    return;
  }

  const normRect = {
    left: rectObj.left / imgWidth,
    top: rectObj.top / imgHeight,
    width: rectObj.width / imgWidth,
    height: rectObj.height / imgHeight
  };

  const list = imageAnnotations[targetObj.id] || [];

  const tolerance = 0.01;
  const duplicate = list.some(a => {
    const dx = Math.abs(a.rect.left - normRect.left);
    const dy = Math.abs(a.rect.top - normRect.top);
    return dx < tolerance && dy < tolerance;
  });

  if (duplicate) {
    alert("A similar rectangle already exists.");
    return;
  }

  const entry = {
    rect: normRect,
    comments: [],
    timestamp: Date.now()
  };

  list.push(entry);
  imageAnnotations[targetObj.id] = list;
}

function restoreRectangles(targetObj, imageWidth, imageHeight) {
  if (!annotationCanvas || !targetObj || !imageAnnotations[targetObj.id]) return;

  annotationCanvas.clear();

  // 🧠 Sync canvas to image dimensions before drawing
  annotationCanvas.setWidth(imageWidth);
  annotationCanvas.setHeight(imageHeight);
  annotationCanvas.calcOffset();

  const list = imageAnnotations[targetObj.id] || [];

  list.forEach(a => {
    const rect = new fabric.Rect({
      left: a.rect.left * imageWidth,
      top: a.rect.top * imageHeight,
      width: a.rect.width * imageWidth,
      height: a.rect.height * imageHeight,
      fill: 'rgba(255,0,0,0.3)',
      stroke: 'red',
      strokeWidth: 2,
      selectable: true,
      hasControls: true,
      lockRotation: true,
      data: {
        original: a.rect,
        comments: a.comments || [],
        timestamp: a.timestamp || Date.now()
      }
    });

    annotationCanvas.add(rect);
    a._fabricRect = rect;
  });

  annotationCanvas.renderAll();
}

function saveAnnotationMeta(targetObj, rect, text, url) {
  const img = document.querySelector('.annotatable-image');
  if (!img || !targetObj || !rect) return;

  const imgWidth = img.clientWidth;
  const imgHeight = img.clientHeight;

  const normLeft = rect.left / imgWidth;
  const normTop = rect.top / imgHeight;

  const entries = imageAnnotations[targetObj.id];
  if (!entries) return;

  const match = entries.find(a => {
    const dx = Math.abs(a.rect.left - normLeft);
    const dy = Math.abs(a.rect.top - normTop);
    return dx < 0.01 && dy < 0.01;
  });

  if (match) {
    match.comments = match.comments || [];
    match.comments.push({
      text,
      url,
      timestamp: Date.now()
    });
  }
}

function updateAnnotationList(targetObj) {
  const container = targetObj._annotationListContainer;
  if (!container) return;

  const entries = imageAnnotations[targetObj.id] || [];
  container.innerHTML = `<strong>Annotations:</strong><br>`;

  entries.forEach((a, i) => {
    const row = document.createElement('div');
    row.style.cssText = `
      margin-bottom: 12px;
      border-left: 3px solid red;
      padding: 8px 12px;
      background: #f8f9fa;
      border-radius: 6px;
    `;

    const header = document.createElement('div');
    header.innerHTML = `🟥 <strong>Region ${i + 1}</strong>`;
    header.style.marginBottom = '6px';
    row.appendChild(header);

    // Iterate over all threaded comments
    (a.comments || []).forEach((comment, j) => {
      const commentBlock = document.createElement('div');
      commentBlock.style.cssText = `margin-bottom: 6px;`;

      const text = document.createElement('div');
      text.innerHTML = `💬 ${comment.text}`;
      text.style.fontWeight = 'normal';

      const timestamp = new Date(comment.timestamp).toLocaleString();
      const time = document.createElement('div');
      time.style.fontSize = '11px';
      time.style.color = '#666';
      time.textContent = `🕒 ${timestamp}`;

      if (comment.url) {
        const link = document.createElement('a');
        link.href = comment.url;
        link.target = "_blank";
        link.textContent = `🔗 Visit`;
        link.style.cssText = `display:inline-block; margin-top: 4px; color: #007bff; text-decoration: underline;`;
        commentBlock.appendChild(link);
      }

      commentBlock.appendChild(text);
      commentBlock.appendChild(time);
      row.appendChild(commentBlock);
    });

    // Actions
    const controls = document.createElement('div');
    controls.style.cssText = 'display: flex; gap: 8px; margin-top: 8px;';

    const btnFocus = document.createElement('button');
    btnFocus.textContent = '🔍 Focus';
    btnFocus.onclick = () => {
      const rect = annotationCanvas.getObjects('rect')[i];
      if (rect) {
        annotationCanvas.setActiveObject(rect);
        rect.set('stroke', 'blue');
        rect.set('strokeWidth', 4);
        annotationCanvas.renderAll();
        setTimeout(() => {
          rect.set('stroke', 'red');
          rect.set('strokeWidth', 2);
          annotationCanvas.renderAll();
        }, 1000);
      }
    };

    const btnDelete = document.createElement('button');
    btnDelete.textContent = '🗑 Delete Region';
    btnDelete.onclick = () => {
      if (confirm("Delete this region and all associated comments?")) {
        const rect = annotationCanvas.getObjects('rect')[i];
        if (rect) annotationCanvas.remove(rect);
        imageAnnotations[targetObj.id].splice(i, 1);
        updateAnnotationList(targetObj);
      }
    };

    controls.appendChild(btnFocus);
    controls.appendChild(btnDelete);
    row.appendChild(controls);

    container.appendChild(row);
  });

  container.scrollTop = container.scrollHeight;
}

function initializeAnnotationCanvas(imageElement, targetObj) {
  requestAnimationFrame(() => {
    const width = imageElement.clientWidth || imageElement.naturalWidth || 400;
    const height = imageElement.clientHeight || imageElement.naturalHeight || 300;

    if (width < 10 || height < 10) {
      console.warn("🛑 Image dimensions not ready for annotation.");
      return;
    }

    // 🧱 Wrapper for everything
    const wrapper = document.createElement('div');
    wrapper.className = 'annotatable-wrapper';
    wrapper.style.position = 'relative';
    wrapper.style.width = '100%';
    wrapper.style.maxWidth = width + 'px'; // original image width
    wrapper.style.position = 'relative';
    wrapper.style.aspectRatio = `${width} / ${height}`;
    wrapper.style.margin = '0 auto';

    // 📷 Add cloned image
    const newImage = imageElement.cloneNode(true);
    newImage.classList.add('annotatable-image');
    Object.assign(newImage.style, {
      display: 'block',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      position: 'absolute',
      objectFit: 'contain',
      top: 0,
      left: 0,
      zIndex: 0
      //aspectRatio: width + '/' + height
    });
    wrapper.appendChild(newImage);

    // 🧵 Overlay canvas
    const overlay = document.createElement('canvas');
    overlay.className = 'annotation-overlay';
    overlay.width = width;
    overlay.height = height;
    Object.assign(overlay.style, {
      position: 'absolute',
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      pointerEvents: 'auto',
      zIndex: 1,
      cursor: 'default',
      touchAction: 'none'
      //aspectRatio: width + '/' + height
    });
    wrapper.appendChild(overlay);

    // ✅ Red toolbar
    const toolbar = document.createElement('div');
    toolbar.id = 'annotation-toolbar';
    toolbar.style.cssText = `
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: center;
      z-index: 2040;
      width: 100%;
      touch-action: manipulation;
    `;
    toolbar.innerHTML = `
      <button id="draw-rect-btn">Draw Rectangle</button>
      <button id="annotate-rect-btn">Annotate Rectangle</button>
      <button id="delete-rect-btn">Delete Rectangle</button>
    `;

    // ✅ Blue toggle
    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'annotation-list-toggle';
    toggleBtn.textContent = '⏬ Show/Hide Annotations';
    toggleBtn.style.cssText = `
      display: block;
      width: 100%;
      max-width: 400px;
      margin: 10px auto 0;
      padding: 12px 16px;
      font-size: 16px;
      font-weight: bold;
      background-color: #007bff;
      color: white;
      border: none;
      border-radius: 8px;
      cursor: pointer;
      touch-action: manipulation;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
    `;

    // ✅ Annotation list container
    const listContainer = document.createElement('div');
    listContainer.id = 'annotation-list';
    listContainer.style.cssText = `
      margin-top: 10px;
      padding: 10px;
      max-height: 150px;
      overflow-y: auto;
      background-color: #f9f9f9;
      border-top: 1px solid #ccc;
      font-size: 14px;
      line-height: 1.4;
      border-radius: 6px;
      box-shadow: 0 2px 5px rgba(0,0,0,0.1);
      display: none;
    `;

    toggleBtn.onclick = () => {
      listContainer.style.display = listContainer.style.display === 'none' ? 'block' : 'none';
    };

    // ✅ Wrap red + blue together
    const controlWrapper = document.createElement('div');
    controlWrapper.id = 'annotation-controls';
    controlWrapper.appendChild(toolbar);
    controlWrapper.appendChild(toggleBtn);

    // Add everything in correct order
    modalBody.innerHTML = ''; // Clean modal
    modalBody.appendChild(wrapper);
    modalBody.appendChild(controlWrapper);
    modalBody.appendChild(listContainer);

    // 🔧 Annotation setup
    annotationCanvas = new fabric.Canvas(overlay, {
      selection: false,
      preserveObjectStacking: true
    });
    annotationCanvas.setWidth(width);
    annotationCanvas.setHeight(height);
    annotationCanvas.calcOffset();

    let drawStart = null;
    let selectedRect = null;
    annotationMode = null;
    annotationCanvas.defaultCursor = 'default';

    targetObj._annotationListContainer = listContainer;
    updateAnnotationList(targetObj);

    // 🔘 Tool events (hooked after DOM created)
    document.getElementById("draw-rect-btn").onclick = () => {
      annotationMode = 'draw';
      overlay.style.cursor = annotationCanvas.defaultCursor = 'crosshair';
    };
    document.getElementById("annotate-rect-btn").onclick = () => {
      annotationMode = 'annotate';
      overlay.style.cursor = annotationCanvas.defaultCursor = 'pointer';
    };
    document.getElementById("delete-rect-btn").onclick = () => {
      annotationMode = 'delete';
      overlay.style.cursor = annotationCanvas.defaultCursor = 'not-allowed';
    };

    annotationCanvas.on('mouse:down', function (opt) {
      const pointer = annotationCanvas.getPointer(opt.e);

      if (annotationMode === 'draw') {
        if (!drawStart && !selectedRect) {
          drawStart = pointer;
          selectedRect = new fabric.Rect({
            left: pointer.x,
            top: pointer.y,
            width: 1,
            height: 1,
            fill: 'rgba(255,0,0,0.3)',
            stroke: 'red',
            strokeWidth: 2,
            selectable: false,
            hasControls: false,
            lockRotation: true
          });
          annotationCanvas.add(selectedRect);
        } else if (drawStart && selectedRect) {
          const end = pointer;
          selectedRect.set({
            left: Math.min(drawStart.x, end.x),
            top: Math.min(drawStart.y, end.y),
            width: Math.abs(end.x - drawStart.x),
            height: Math.abs(end.y - drawStart.y),
            selectable: true,
            hasControls: true
          });
          selectedRect.setCoords();
          annotationCanvas.discardActiveObject();
          annotationCanvas.renderAll();

          saveAnnotationRect(targetObj, selectedRect);
          updateAnnotationList(targetObj);

          drawStart = null;
          selectedRect = null;
          annotationMode = null;
          annotationCanvas.defaultCursor = 'default';
        }
        return;
      }

      const obj = annotationCanvas.findTarget(opt.e);
      if (obj?.type === 'rect') {
        if (annotationMode === 'annotate') {
          const text = prompt("Enter annotation:");
          const url = prompt("Enter optional URL:");
          if (text) {
            saveAnnotationMeta(targetObj, obj, text, url);
            updateAnnotationList(targetObj);
            annotationCanvas.discardActiveObject();
            annotationCanvas.renderAll();
            annotationMode = null;
            annotationCanvas.defaultCursor = 'default';
          }
        } else if (annotationMode === 'delete') {
          if (confirm("Delete this annotation and rectangle?")) {
            annotationCanvas.remove(obj);
            deleteAnnotation(targetObj, obj);
            updateAnnotationList(targetObj);
          }
        }
      }
    });

    annotationCanvas.on('mouse:move', function (opt) {
      if (annotationMode === 'draw' && drawStart && selectedRect) {
        const pointer = annotationCanvas.getPointer(opt.e);
        selectedRect.set({
          left: Math.min(drawStart.x, pointer.x),
          top: Math.min(drawStart.y, pointer.y),
          width: Math.abs(pointer.x - drawStart.x),
          height: Math.abs(pointer.y - drawStart.y)
        });
        selectedRect.setCoords();
        annotationCanvas.renderAll();
      }
    });

    annotationCanvas.on('mouse:up', function () {
      if (annotationMode === 'draw' && selectedRect) {
        saveAnnotationRect(targetObj, selectedRect);
        selectedRect.set({
          selectable: false,
          hasControls: false,
          lockRotation: true
        });
        annotationCanvas.discardActiveObject();
        annotationMode = null;
        drawStart = null;
        selectedRect = null;
        annotationCanvas.defaultCursor = 'default';
        annotationCanvas.renderAll();
        updateAnnotationList(targetObj);
      }
    });

    annotationCanvas.on('object:modified', function (e) {
      if (e.target?.type === 'rect') {
        const index = annotationCanvas.getObjects('rect').indexOf(e.target);
        const list = imageAnnotations[targetObj.id] || [];
        const canvasW = annotationCanvas.getWidth();
        const canvasH = annotationCanvas.getHeight();

        if (list[index]) {
          list[index].rect = {
            left: e.target.left / canvasW,
            top: e.target.top / canvasH,
            width: e.target.width / canvasW,
            height: e.target.height / canvasH
          };
          updateAnnotationList(targetObj);
        }
      }
    });

    annotationCanvas.renderAll();
    restoreRectangles(targetObj, width, height);

    // 🧠 Keep annotation rectangles in sync with scaling
    const baseWidth = width;
    const baseHeight = height;

    const resizeObserver = new ResizeObserver(() => {

      if (!annotationCanvas || !overlay || !wrapper?.clientWidth) return;

      const newWidth = wrapper.clientWidth;
      const newHeight = newWidth / (baseWidth / baseHeight); // maintain aspect

      overlay.width = newWidth;
      overlay.height = newHeight;
      annotationCanvas.setWidth(newWidth);
      annotationCanvas.setHeight(newHeight);
      annotationCanvas.calcOffset();

      // 🧠 Rescale annotations proportionally
      /* const scaleX = newWidth / baseWidth;
      const scaleY = newHeight / baseHeight; */

      const annotations = imageAnnotations[targetObj.id] || [];

      annotationCanvas.getObjects('rect').forEach((rect, i) => {
        const ann = annotations[i];
        if (ann?.rect) {
          rect.left = ann.rect.left * newWidth;
          rect.top = ann.rect.top * newHeight;
          rect.width = ann.rect.width * newWidth;
          rect.height = ann.rect.height * newHeight;
          rect.setCoords();
        }
      });

      annotationCanvas.renderAll();
    });
    resizeObserver.observe(wrapper);
  });
}

let lastKnownOrientation = window.orientation;
let resizeTimeout;

function safeResizeOrReflow() {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    const isModalOpen = !modal.classList.contains("hidden");
    const img = document.querySelector('.annotatable-image');
    const targetObj = currentlyActiveObject;
    const overlay = document.querySelector('.annotation-overlay');

    if (isModalOpen && img && targetObj && overlay && annotationCanvas) {
      const width = img.clientWidth || img.naturalWidth;
      const height = img.clientHeight || img.naturalHeight;

      // Abort if image not yet rendered
      if (width < 10 || height < 10) {
        console.warn("🛑 Skipping resize — image not rendered yet.");
        return;
      }

      overlay.width = width;
      overlay.height = height;
      overlay.style.width = width + 'px';
      overlay.style.height = height + 'px';

      annotationCanvas.setWidth(width);
      annotationCanvas.setHeight(height);
      annotationCanvas.calcOffset();

      restoreRectangles(targetObj, width, height);
      annotationCanvas.renderAll();
    }
  }, 300); // give layout time to settle
}

// Listen for both
window.addEventListener("resize", safeResizeOrReflow);
window.addEventListener("orientationchange", () => {
  console.log("📱 Orientation changed");
  lastKnownOrientation = window.orientation;
  safeResizeOrReflow();
});

function deleteAnnotation(targetObj, rect) {
  const entries = imageAnnotations[targetObj.id];
  imageAnnotations[targetObj.id] = entries.filter(a => a.rect.left !== rect.left || a.rect.top !== rect.top);
}

function addOrientationSliders(camera, renderer, scene, mesh) {
  const container = document.createElement('div');
  container.classList.add('slider-container');
  modalBody.appendChild(container);

  const createLabeledSlider = (labelText) => {
    const wrapper = document.createElement('div');
    wrapper.classList.add('slider-wrapper');

    const label = document.createElement('div');
    label.textContent = labelText;
    label.classList.add('slider-label');

    const input = document.createElement('input');
    input.type = 'range';
    input.min = -180;
    input.max = 180;
    input.value = 0;
    input.classList.add('slider-input');

    wrapper.appendChild(label);
    wrapper.appendChild(input);
    container.appendChild(wrapper);

    return input;
  };

  // Create the sliders
  const pitchInput = createLabeledSlider("Pitch");
  const yawInput = createLabeledSlider("Yaw");
  const rollInput = createLabeledSlider("Roll");

  // ✅ Restore previously saved values if present
  if (currentPanoramaObject) {
    pitchInput.value = currentPanoramaObject.pitch || 0;
    yawInput.value = currentPanoramaObject.yaw || 0;
    rollInput.value = currentPanoramaObject.roll || 0;
  }

  // Update the mesh (sphere) rotation when sliders change
  function updateMeshRotation() {
    const pitch = degToRad(parseFloat(pitchInput.value));
    const yaw = degToRad(parseFloat(yawInput.value));
    const roll = degToRad(parseFloat(rollInput.value));

    mesh.rotation.set(pitch, yaw, roll);
    renderer.render(scene, camera);
  }

  [pitchInput, yawInput, rollInput].forEach(input => {
    input.addEventListener('input', updateMeshRotation);
  });

  updateMeshRotation(); // Initial update
  return { pitchInput, yawInput, rollInput };
}

function getFloorPlanBounds(floorPlan) {
  if (!floorPlan) return { left: 0, top: 0, width: 1, height: 1 };

  const width = floorPlan.width * floorPlan.scaleX;
  const height = floorPlan.height * floorPlan.scaleY;

  return {
    left: floorPlan.left - width / 2,
    top: floorPlan.top - height / 2,
    width,
    height
  };
}

window.addEventListener("resize", () => {
  if (!floorPlanReady || !modal.classList.contains("hidden")) return;

  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    console.log("🔁 Resizing window and restoring floor plan + objects...");

    const preservedGlobalScale = globalObjectsScale; // ✅ 1. Preserve it

    const allObjects = canvas.getObjects();
    const floorPlanObj = allObjects.find(obj => obj.isFloorPlan);
    const floorPlanSrc = projectData._floorPlanBlob
      ? URL.createObjectURL(projectData._floorPlanBlob)
      : (floorPlanObj?.src || projectData.floorPlan);

    if (!floorPlanObj || !floorPlanSrc) {
      console.warn("⚠️ No floor plan found for resize.");
      return;
    }

    const bounds = getFloorPlanBounds(floorPlanObj);
    const objectData = allObjects
      .filter(obj => obj.id && !obj.isFloorPlan)
      .map(obj => ({
        id: obj.id,
        type: obj.type,
        src: obj.src,
        relX: (obj.left - bounds.left) / bounds.width,
        relY: (obj.top - bounds.top) / bounds.height,
        angle: obj.angle,
        originX: obj.originX || 'center',
        originY: obj.originY || 'center',
        selectable: obj.selectable,
        evented: obj.evented,
        baseSize: obj.baseSize,
        pitch: obj.pitch || 0,
        yaw: obj.yaw || 0,
        roll: obj.roll || 0
      }));

    canvas.clear();
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);

    fabric.Image.fromURL(floorPlanSrc, (img) => {
      img.isFloorPlan = true;
      img.src = floorPlanSrc;

      scaleAndDeferCenter(img, () => {
        const floorPlan = canvas.getObjects().find(o => o.isFloorPlan);
        const newBounds = getFloorPlanBounds(floorPlan);

        objectData.forEach(obj => {
          const left = newBounds.left + obj.relX * newBounds.width;
          const top = newBounds.top + obj.relY * newBounds.height;

          const fabricObj = createFabricObject(
            obj.type === "triangle" ? "image" : "panorama",
            left,
            top,
            obj.src,
            obj.angle,
            obj.id
          );

          Object.assign(fabricObj, {
            originX: obj.originX,
            originY: obj.originY,
            selectable: obj.selectable,
            evented: obj.evented,
            baseSize: obj.baseSize,
            pitch: obj.pitch,
            yaw: obj.yaw,
            roll: obj.roll
          });

          fabricObj.scaleX = 1;
          fabricObj.scaleY = 1;
          fabricObj.setCoords();
          canvas.add(fabricObj);
        });

        globalObjectsScale = preservedGlobalScale; // ✅ 2. Reapply preserved scale
        scaleValueEl.textContent = globalObjectsScale.toFixed(1);
        applyGlobalScale(); // ✅ 3. Let this apply sizes
        canvas.renderAll();

        console.log("✅ Floor plan and objects restored after resize.");
      });
    });
  }, 350);
});

// ======================== PDF Report Generator ========================
async function generatePDFReport() {
  console.log("📄 Starting Two-Pass PDF Generation...");

  const doc = new jsPDF('p', 'mm', 'a4');
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12.7;
  const spacing = 6;
  const iconSize = 4;

  const canvasWidthPx = canvas.getWidth();
  const canvasHeightPx = canvas.getHeight();
  const scaleW = (pageWidth - margin * 2) / canvasWidthPx;
  const scaleH = (pageHeight - margin * 2) / canvasHeightPx;
  const scale = Math.min(scaleW, scaleH);
  const imgW = canvasWidthPx * scale;
  const imgH = canvasHeightPx * scale;
  const imgX = (pageWidth - imgW) / 2;
  const imgY = margin + 15;

  const icon = new Image();
  icon.src = "Images/link-icon.png";
  await new Promise((res, rej) => {
    icon.onload = res;
    icon.onerror = rej;
  });
  const iconData = await safeImageToBase64(icon);

  const canvasEl = canvas.lowerCanvasEl;
  const snapshot = await html2canvas(canvasEl, {
    backgroundColor: null,
    useCORS: true,
    scale: 1
  });
  const canvasDataUrl = snapshot.toDataURL("image/png");

  // === HEADER ===
  doc.setFontSize(18);
  doc.text("Floor Plan Report", pageWidth / 2, 10, { align: "center" });
  doc.setFontSize(10);
  doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth / 2, 15, { align: "center" });

  // === FLOOR PLAN IMAGE WITH OBJECTS ===
  doc.addImage(canvasDataUrl, 'PNG', imgX, imgY, imgW, imgH);

  const linkBoxes = [];
  const pageRefs = {};
  const objects = canvas.getObjects().filter(o => o.id && !o.isFloorPlan);

  // === ADD GREEN RECT + LINK ICON ===
  const transform = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
  const zoom = transform[0];
  const dx = transform[4];
  const dy = transform[5];

  objects.forEach((obj, i) => {
    let bboxWidth = 10, bboxHeight = 5;

    if (obj.type === "circle") {
      const radius = obj.baseSize * globalObjectsScale;
      bboxWidth = radius * 8;
      bboxHeight = radius * 8;
    } else if (obj.type === "triangle") {
      bboxWidth = obj.baseSize.width * globalObjectsScale + 20;
      bboxHeight = obj.baseSize.height * globalObjectsScale + 10;
    }

    // Canvas-based (virtual) top-left
    const leftOnCanvas = obj.left - bboxWidth / 2;
    const topOnCanvas = obj.top - bboxHeight / 2;

    // Convert to screen coords with transform
    const screenLeft = leftOnCanvas * zoom + dx;
    const screenTop = topOnCanvas * zoom + dy;
    const screenWidth = bboxWidth * zoom;
    const screenHeight = bboxHeight * zoom;

    // Normalize to relative screen coords
    const relX = screenLeft / canvasWidthPx;
    const relY = screenTop / canvasHeightPx;
    const relW = screenWidth / canvasWidthPx;
    const relH = screenHeight / canvasHeightPx;

    const x = imgX + relX * imgW;
    const y = imgY + relY * imgH;
    const w = relW * imgW;
    const h = relH * imgH;

    const iconX = x + w / 2 - iconSize / 2;
    const iconY = y + h / 2 - iconSize / 2;

    doc.addImage(iconData, "PNG", iconX, iconY, iconSize, iconSize);
    linkBoxes.push({
      id: obj.id,
      link: { x: iconX, y: iconY, w: iconSize, h: iconSize }
    });
  });

 // === INDIVIDUAL OBJECT PAGES ===
  for (let i = 0; i < objects.length; i++) {
    doc.addPage();
    const obj = objects[i];
    const pageNum = doc.getNumberOfPages();
    pageRefs[obj.id] = pageNum;

    doc.setFontSize(14);
    doc.setTextColor(0, 0, 0);
    doc.text(`Object ID: ${obj.id}`, 10, 20);

    const typeLabel = obj.type === "triangle" ? "Image" : obj.type === "circle" ? "Panorama" : "Unknown";
    doc.setFontSize(12);
    doc.setTextColor(...(typeLabel === "Image" ? [0, 100, 0] : [0, 0, 150]));
    doc.text(`Type: ${typeLabel}`, 10, 30);

    doc.setFontSize(10);
    doc.setTextColor(0, 100, 0);
    doc.text("Pose:", 10, 40);
    doc.setTextColor(0, 0, 0);
    doc.text(`X: ${Math.round(obj.left)} Y: ${Math.round(obj.top)} Rot: ${Math.round(obj.angle || 0)} Pitch: ${obj.pitch || 0} Yaw: ${obj.yaw || 0} Roll: ${obj.roll || 0}`, 25, 40);

    try {
      let base64 = null;
      let img = new Image();

      if (obj._importedBlob instanceof Blob) {
        const url = URL.createObjectURL(obj._importedBlob);
        img.crossOrigin = "anonymous";
        img.src = url;
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });

        const buffer = await obj._importedBlob.arrayBuffer();
        const binary = new Uint8Array(buffer);
        const mime = obj._importedBlob.type || "image/png";
        const base64Data = btoa([...binary].map(b => String.fromCharCode(b)).join(""));
        base64 = `data:${mime};base64,${base64Data}`;
        URL.revokeObjectURL(url);  // ✅ cleanup
      } else {
        img.crossOrigin = "anonymous";
        img.src = obj.src;
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
        base64 = await safeImageToBase64(img);
      }

      const displayW = 140;
      const displayH = displayW * (img.height / img.width);  // ✅ fix
      const imgX = (pageWidth - displayW) / 2;
      const imgY = 50;

      doc.addImage(base64, 'PNG', imgX, imgY, displayW, displayH);

      // 🔍 Render annotations (if available)
      let annotations = [];

      if (obj.type === "triangle" && imageAnnotations[obj.id]) {
        annotations = imageAnnotations[obj.id].map(a => ({
          x: a.rect.left * 100,
          y: a.rect.top * 100,
          width: a.rect.width * 100,
          height: a.rect.height * 100,
          notes: a.comments || []
        }));
      } else if (Array.isArray(obj.annotations)) {
        annotations = obj.annotations;
      }

      annotations.forEach((anno, index) => {
        const rx = imgX + (anno.x / 100) * displayW;
        const ry = imgY + (anno.y / 100) * displayH;
        const rw = (anno.width / 100) * displayW;
        const rh = (anno.height / 100) * displayH;

        doc.setDrawColor(255, 0, 0);
        doc.setLineWidth(0.5);
        doc.rect(rx, ry, rw, rh, 'D');
        doc.setFontSize(8);
        doc.setTextColor(255, 0, 0);
        doc.text(`R${index + 1}`, rx + 2, ry - 1);
      });

      let noteY = imgY + displayH + 10;
      doc.setFontSize(10);
      annotations.forEach((anno, index) => {
        doc.setFont(undefined, "bold");
        doc.setTextColor(0, 100, 0);
        doc.text(`R${index + 1}:`, 10, noteY);
        noteY += 5;
        doc.setFont(undefined, "normal");
        doc.setTextColor(0, 0, 0);
        anno.notes.forEach(note => {
          const label = note.text || "Note";
          if (note.url) {
            doc.setTextColor(0, 0, 255);
            doc.textWithLink(label, 15, noteY, { url: note.url });
            doc.setTextColor(0, 0, 0);
          } else {
            doc.text(label, 15, noteY);
          }
          noteY += 5;
        });
        noteY += 5;
      });

    } catch (err) {
      doc.setFontSize(10);
      doc.setTextColor(255, 0, 0);
      doc.text("⚠️ Could not load object image", 10, 90);
      console.warn(`PDF Image Error: ${obj.id}`, err);
    }

    doc.setFontSize(10);
    doc.setTextColor(0, 0, 255);
    doc.textWithLink("← Return to Home Page", pageWidth / 2, pageHeight - 10, {
      align: "center",
      pageNumber: 1
    });
  }

  // === APPLY INTERNAL LINKS ===
  doc.setPage(1);
  linkBoxes.forEach(entry => {
    const page = pageRefs[entry.id];
    if (page && entry.link) {
      doc.link(entry.link.x, entry.link.y, entry.link.w, entry.link.h, { pageNumber: page });
    }
  });

  doc.save("FloorPlan_Report.pdf");
}

// ===================== Page Numbers and Base64 Image Helper =====================
function addPageNumber(doc, pageNumber, pageWidth, pageHeight) {
  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.text(`Page ${pageNumber}`, pageWidth - 15, pageHeight - 10, { align: "right" });
}

async function safeImageToBase64(img, maxDimension = 1000) {
  return new Promise((resolve) => {
    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    resolve(canvas.toDataURL("image/png", 0.92));
  });
}
// ===================== Link the button =====================
document.getElementById("generate-report").addEventListener("click", generatePDFReport);