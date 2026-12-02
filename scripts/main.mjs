/**
 * Classic Measurement Tools
 *
 * Restores the pre-v14 "Measurement Controls" scene control group. The tools draw Regions using core's
 * Region "template mode", which gives them the user's color, measurement labels, a move restriction, and
 * highlightMode "coverage" (the covered grid spaces are highlighted, like the old Measured Templates).
 *
 * The group shares the Regions canvas layer. Core forces the scene controls back to the "regions" group
 * whenever that layer is activated, so RegionLayer#activate is wrapped to keep this group selected.
 *
 * Like v13 Measured Templates, template Regions show a control icon at their origin while this group is active.
 * The icon is the only interactive part of a template, so it can be clicked/dragged with any drawing tool while
 * click-dragging anywhere else draws a new template.
 *
 * Drawing and rotating follow v13 too (core, or pf2e's v13 rules on square grids): drag sizing and snapping, Alt to
 * create a hidden template, and Ctrl/Shift + mouse wheel to rotate a hovered template.
 */

const MODULE_ID = "classic-measurement-tools";
const GROUP = "measure";
const FLAG = "template";

/** The Region layer's template mode before this group was activated, restored on leaving the group. */
let savedTemplateMode = null;

/** Is this module's control group the active one? */
function isMeasureActive() {
  return ui.controls?.control?.name === GROUP;
}

/** Make sure the Region layer is in template mode (the layer can be re-initialized on canvas redraw). */
function ensureTemplateMode(layer) {
  if ( !layer.templateMode ) layer.templateMode = true;
}

/**
 * Is this Region a measured template? Either drawn with this module, or shaped like one: a Region with covered
 * grid space highlighting, measurements, and no behaviors (what core template mode and the v13 migration create).
 * @param {RegionDocument} document
 */
function isTemplateRegion(document) {
  if ( document.getFlag(MODULE_ID, FLAG) ) return true;
  return (document.highlightMode === "coverage") && document.displayMeasurements && !document.behaviors.size
    && (document.shapes.length === 1);
}

/**
 * Is this template hidden from other players (the v13 "hidden" state)? True when it isn't visible to everyone.
 * @param {RegionDocument} document
 */
function isHiddenTemplate(document) {
  return document.hidden || (document.visibility !== CONST.REGION_VISIBILITY.ALWAYS);
}

/** Does this Region currently use the template control icon for interaction? */
function usesTemplateIcon(region) {
  return !!region._cmtIcon && !region._cmtIcon.destroyed && isMeasureActive() && region.layer.active;
}

/** The size of the template control icon, as in v13. */
function iconSize() {
  return 60 * canvas.dimensions.uiScale;
}

/** Core's highlight alpha for every Region (set once in Region#_draw). */
const HIGHLIGHT_ALPHA = 0.5;

/**
 * Draw hidden templates at half opacity, as v13 did (its fill, grid highlight, and ruler text went to 0.5 alpha while
 * the control icon stayed opaque). The highlight mesh lives in the layer's highlight container, not in the Region.
 * @param {Region} region
 * @param {boolean} hidden
 */
function dimHiddenTemplate(region, hidden) {
  const factor = hidden ? 0.5 : 1;
  const mesh = region.layer._highlights?.children.find(m => m.region === region);
  if ( mesh ) mesh.alpha = HIGHLIGHT_ALPHA * factor;
  if ( region._measurementLines ) region._measurementLines.alpha = factor;
  if ( region._measurementLabels ) region._measurementLabels.alpha = factor;
}

/**
 * Position and show/hide the template control icon, and limit the Region's hit area to the icon while the
 * Measurement Controls are active so the rest of the canvas stays free for drawing.
 * @param {Region} region
 */
function refreshTemplateIcon(region) {
  const icon = region._cmtIcon;
  if ( !icon || icon.destroyed ) return;
  const hidden = isHiddenTemplate(region.document);
  dimHiddenTemplate(region, hidden);
  const shape = region.document.shapes[0];
  if ( !shape ) {
    icon.visible = false;
    return;
  }
  const {x, y} = shape.origin;
  icon.position.set(x, y);
  const active = usesTemplateIcon(region);
  const visible = active && region.visible && region.document.isOwner;
  if ( icon.visible !== visible ) icon.visible = visible;
  icon.icon.tint = hidden ? 0xFF3300 : 0xFFFFFF;
  icon.border.tint = hidden ? 0xFF3300 : 0xFF5500;
  icon.border.visible = region.hover || region.controlled || region.layer.highlightObjects;
  const size = iconSize();
  region.hitArea = active ? new PIXI.Rectangle(x - (size / 2), y - (size / 2), size, size) : null;
}

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "coneAngle", {
    name: "Cone Angle",
    hint: "The angle in degrees of cones drawn with the Measurement Controls. The v13 core default was 53.13; "
      + "Pathfinder 2e cones are 90 degrees.",
    scope: "world",
    config: true,
    type: new foundry.data.fields.NumberField({min: 1, max: 360, initial: game.system.id === "pf2e" ? 90 : 53.13}),
    onChange: () => ui.controls?.render({reset: true})
  });
});

/* -------------------------------------------- */
/*  Region Layer Patches                        */
/* -------------------------------------------- */

Hooks.once("setup", () => {
  const proto = CONFIG.Canvas.layers.regions.layerClass.prototype;

  // Keep the Measurement Controls group selected when the Region layer is (re)activated while it's active.
  const originalActivate = proto.activate;
  proto.activate = function(options={}) {
    if ( !isMeasureActive() ) return originalActivate.call(this, options);
    ensureTemplateMode(this);
    const controls = ui.controls;
    const hadOwn = Object.hasOwn(controls, "activate");
    const ownActivate = controls.activate;
    controls.activate = function(opts={}) {
      if ( opts.control === "regions" ) {
        opts = {...opts, control: GROUP};
        if ( opts.tool && !(opts.tool in (this.controls[GROUP]?.tools ?? {})) ) delete opts.tool;
      }
      return ownActivate.call(this, opts);
    };
    try {
      return originalActivate.call(this, options);
    } finally {
      if ( hadOwn ) controls.activate = ownActivate;
      else delete controls.activate;
    }
  };

  // Name and flag the Regions drawn with this group's tools.
  const originalCreateData = proto._createDragPreviewData;
  proto._createDragPreviewData = function(event) {
    const measuring = isMeasureActive();
    if ( measuring ) ensureTemplateMode(this);
    const data = originalCreateData.call(this, event);
    if ( !measuring ) return data;
    const label = ui.controls.tool?.templateLabel;
    if ( label ) {
      data.name = game.i18n.format("CMT.TemplateName", {shape: game.i18n.localize(label)});
      if ( !game.user.isGM ) data.name += ` [${game.user.name}]`;
    }
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.${FLAG}`, true);

    // As in v13, holding Alt when starting the drag creates the template hidden
    if ( event.altKey ) data.visibility = CONST.REGION_VISIBILITY.OBSERVER;
    return data;
  };

  // Drawing on the canvas always starts a new template. Without this, a controlled template would get the drawn
  // shape added to it (core Region behavior for creation tools).
  const originalCanDragLeftStart = proto._canDragLeftStart;
  proto._canDragLeftStart = function(user, event) {
    if ( isMeasureActive() && this.controlled.length ) this.releaseAll();
    return originalCanDragLeftStart.call(this, user, event);
  };

  // Size templates while dragging as v13 did. Alt is not passed on: in v13 it only hid the template, while core v14
  // uses it to force rectangles square.
  const originalDragLeftMove = proto._onDragLeftMove;
  proto._onDragLeftMove = function(event) {
    if ( !isMeasureActive() ) return originalDragLeftMove.call(this, event);
    const altKey = event.altKey;
    event.altKey = false;
    try {
      originalDragLeftMove.call(this, event);
    } finally {
      event.altKey = altKey;
    }
    if ( applyV13DragSize(event) ) this._updateDragPreview(event);
  };

  // Ctrl/Shift + mouse wheel rotates the hovered template, as in v13. Core v14 only rotates a Region's shape through
  // its shape controls, which template mode hides.
  const originalMouseWheel = proto._onMouseWheel;
  proto._onMouseWheel = function(event) {
    const region = this.hover;
    if ( this._placementContext || this._mouseWheelContext || !region || !usesTemplateIcon(region) ) {
      return originalMouseWheel.call(this, event);
    }
    if ( this.preview.children.length ) return;
    return rotateTemplate(region, event);
  };

  patchRegionObject(CONFIG.Region.objectClass.prototype);
});

/** Use the Pathfinder 2e template rules of v13 (which applied to square grids only)? */
function usePF2eRules() {
  return (game.system.id === "pf2e") && canvas.grid.isSquare;
}

/**
 * Resize the circle, cone, or ray being drawn the way v13 did, from the drag origin to the pointer.
 * - pf2e (square grids): the pointer snaps to the template type's snapping points, the size rounds up to whole grid
 *   spaces (at least one), and cones point in 45 degree steps (MeasuredTemplatePF2e / TemplateLayerPF2e).
 * - Otherwise (core): the pointer snaps to the grid unless Shift is held, and the size and direction are exact.
 * Rectangles are left to core, which v13 pf2e did as well.
 * @param {PIXI.FederatedEvent} event
 * @returns {boolean}    Was the shape changed?
 */
function applyV13DragSize(event) {
  const {shape, origin} = event.interactionData;
  if ( !shape || !["circle", "cone", "line"].includes(shape.type) || !origin ) return false;
  const grid = canvas.grid;
  const {distance: gridDistance, distancePixels} = canvas.dimensions;
  const M = CONST.GRID_SNAPPING_MODES;
  let destination = event.interactionData.destination;
  let distance;
  let angle;
  if ( usePF2eRules() ) {
    const mode = {cone: M.CENTER | M.VERTEX | M.EDGE_MIDPOINT, line: M.EDGE_MIDPOINT | M.VERTEX}[shape.type]
      ?? (M.CENTER | M.VERTEX);
    destination = grid.getSnappedPoint(destination, {mode});
    const ray = new foundry.canvas.geometry.Ray(origin, destination);
    distance = Math.ceil(Math.max(ray.distance / distancePixels, gridDistance) / gridDistance) * gridDistance;
    angle = ray.angle;
    if ( shape.type === "cone" ) angle = Math.floor((angle + (Math.PI * 0.125)) / (Math.PI / 4)) * (Math.PI / 4);
  } else {
    if ( !event.shiftKey ) {
      destination = grid.getSnappedPoint(destination, {
        mode: grid.isHexagonal ? M.CENTER | M.VERTEX | M.EDGE_MIDPOINT : M.CENTER | M.VERTEX | M.CORNER | M.SIDE_MIDPOINT,
        resolution: 1
      });
    }
    const ray = new foundry.canvas.geometry.Ray(origin, destination);
    distance = ray.distance / distancePixels;
    angle = ray.angle;
  }
  const size = distance * distancePixels;
  const rotation = Math.normalizeDegrees(Math.toDegrees(angle));
  if ( shape.type === "circle" ) shape.updateSource({radius: size});
  else if ( shape.type === "cone" ) shape.updateSource({radius: size, rotation});
  else shape.updateSource({length: size, rotation});
  return true;
}

/**
 * Rotate a template with the mouse wheel, as v13 did: 5 degrees, or 15 with Shift. With pf2e on square grids the
 * steps were 15 degrees (5 for templates over 30 feet without Shift), tripled for cones.
 * @param {Region} region
 * @param {WheelEvent} event
 */
function rotateTemplate(region, event) {
  const document = region.document;
  const shape = document.shapes[0];
  if ( !shape?.schema.has("rotation") || shape.hasRotationalSymmetry ) return;
  if ( document.locked || !document.canUserModify(game.user, "update") ) return;
  if ( game.paused && !game.user.isGM ) {
    ui.notifications.warn("GAME.PausedWarning", {localize: true});
    return;
  }
  let snap = event.shiftKey ? 15 : 5;
  if ( usePF2eRules() ) {
    const length = shape.radius ?? shape.length ?? Math.hypot(shape.width, shape.height);
    const distance = length / canvas.dimensions.distancePixels;
    snap = (event.shiftKey || (distance <= 30)) ? 15 : 5;
    if ( shape.type === "cone" ) snap *= 3;
  }
  const rotation = Math.normalizeDegrees((shape.rotation + (snap * Math.sign(event.delta))).toNearest(snap));
  return document.update({shapes: [{...shape.toObject(), rotation}]});
}

/**
 * Give template Regions the v13 control icon: while the Measurement Controls are active, the icon can be hovered,
 * clicked to select, dragged to move, and double-clicked to configure, with any drawing tool selected.
 * @param {Region} proto    The Region placeable prototype
 */
function patchRegionObject(proto) {
  const originalDraw = proto._draw;
  proto._draw = async function(options) {
    this._cmtIcon = null;
    this.hitArea = null;
    await originalDraw.call(this, options);
    if ( !isTemplateRegion(this.document) ) return;
    const icon = new foundry.canvas.containers.ControlIcon({texture: CONFIG.controlIcons.template, size: iconSize()});
    icon.visible = false;
    this._cmtIcon = this.addChild(icon);
    await icon.draw();
    refreshTemplateIcon(this);
  };

  // As in v13, hovering a template's control icon highlights only the icon (its border), not the whole template.
  // Core's Region#_refreshState turns off the hatching and shows the Region border while hovered, so the hover
  // state is hidden from it for templates using the icon. A controlled template is still highlighted as usual.
  const originalRefreshState = proto._refreshState;
  proto._refreshState = function() {
    if ( !this.hover || this.controlled || !usesTemplateIcon(this) ) return originalRefreshState.call(this);
    this.hover = false;
    try {
      originalRefreshState.call(this);
    } finally {
      this.hover = true;
    }
    if ( !this.isPreview ) this.zIndex = 1;
  };

  const originalApplyRenderFlags = proto._applyRenderFlags;
  proto._applyRenderFlags = function(flags) {
    originalApplyRenderFlags.call(this, flags);
    if ( flags.refreshState || flags.refreshShapes || flags.refreshVisibility ) refreshTemplateIcon(this);
  };

  // Templates are interactable with any Measurement Controls tool, not only with a select tool.
  let owner = proto;
  let descriptor;
  while ( owner && !(descriptor = Object.getOwnPropertyDescriptor(owner, "isInteractable")) ) {
    owner = Object.getPrototypeOf(owner);
  }
  Object.defineProperty(proto, "isInteractable", {
    configurable: true,
    get() {
      if ( usesTemplateIcon(this) ) return !this.isPreview && !this.document.locked && this.document.isOwner;
      return descriptor.get.call(this);
    }
  });

  const originalCanControl = proto._canControl;
  proto._canControl = function(user, event) {
    if ( usesTemplateIcon(this) ) return this.document.canUserModify(user, "update");
    return originalCanControl.call(this, user, event);
  };

  // Right-click the icon to hide the template from other players, as in v13. A hidden v13 template stayed visible
  // to its author and GMs; the v14 equivalent (and what core's template migration uses) is Observer visibility.
  // Region#hidden is not used: it hides the Region from every non-GM, including the template's own author.
  const originalCanHUD = proto._canHUD;
  proto._canHUD = function(user, event) {
    if ( usesTemplateIcon(this) ) return this.document.canUserModify(user, "update");
    return originalCanHUD.call(this, user, event);
  };

  const originalOnClickRight = proto._onClickRight;
  proto._onClickRight = function(event) {
    if ( !usesTemplateIcon(this) ) return originalOnClickRight.call(this, event);
    const V = CONST.REGION_VISIBILITY;
    this.document.update({visibility: isHiddenTemplate(this.document) ? V.ALWAYS : V.OBSERVER});
    if ( !this._propagateRightClick(event) ) event.stopPropagation();
  };

  // Redraw when a Region becomes or stops being a template, so the icon is added or removed.
  const originalOnUpdate = proto._onUpdate;
  proto._onUpdate = function(changed, options, userId) {
    originalOnUpdate.call(this, changed, options, userId);
    if ( !!this._cmtIcon !== isTemplateRegion(this.document) ) this.renderFlags.set({redraw: true});
  };
}

/* -------------------------------------------- */
/*  Scene Controls                              */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", controls => {
  const regions = controls.regions;
  const regionTools = regions?.tools ?? {};
  const grid = canvas?.grid ?? foundry.documents.BaseScene.defaultGrid;

  // Reuse core's shape data (including any system tweaks) where it exists
  const shapeData = (name, fallback) => foundry.utils.deepClone(regionTools[name]?.shapeData ?? fallback);
  const cone = shapeData("cone", {type: "cone", x: 0, y: 0, radius: 0, angle: 60});
  cone.angle = game.settings.get(MODULE_ID, "coneAngle");

  const creationTool = (name, order, title, icon, data, templateLabel) => ({
    name, order, title, icon, templateLabel,
    control: false,
    creation: true,
    shapeData: data
  });

  controls[GROUP] = {
    name: GROUP,
    order: (controls.tokens?.order ?? 1) + 0.5,
    title: "CMT.Group",
    icon: "fa-solid fa-ruler-combined",
    layer: "regions",
    visible: regions ? regions.visible !== false : game.user.can("REGION_CREATE"),
    onChange: (event, active) => {
      if ( !canvas.ready ) return;
      const layer = canvas.regions;
      if ( active ) {
        savedTemplateMode ??= layer.templateMode;
        ensureTemplateMode(layer);
        layer.activate();
      }
      else if ( savedTemplateMode !== null ) {
        const restore = savedTemplateMode;
        savedTemplateMode = null;
        layer.templateMode = restore;
      }
    },
    onToolChange: (event, tool, active) => {
      if ( !canvas.ready ) return;
      canvas.regions.setAllRenderFlags({refreshState: true});
    },
    // Same names, order, and icons as the v13 TemplateLayer controls
    tools: {
      circle: creationTool("circle", 1, "CMT.Circle", "fa-regular fa-circle",
        shapeData("circle", {type: "circle", x: 0, y: 0, radius: 0}), "CMT.Shape.Circle"),
      cone: creationTool("cone", 2, "CMT.Cone", "fa-solid fa-angle-left", cone, "CMT.Shape.Cone"),
      rect: creationTool("rect", 3, "CMT.Rect", "fa-regular fa-square",
        shapeData("rectangle", {type: "rectangle", x: 0, y: 0, width: 0, height: 0}), "CMT.Shape.Rect"),
      ray: creationTool("ray", 4, "CMT.Ray", "fa-solid fa-up-down",
        shapeData("line", {type: "line", x: 0, y: 0, length: 0, width: grid.size}), "CMT.Shape.Ray"),
      clear: {
        name: "clear",
        order: 5,
        title: "CMT.Clear",
        icon: "fa-solid fa-trash",
        visible: game.user.isGM,
        button: true,
        onChange: () => clearTemplates()
      }
    },
    activeTool: "circle"
  };
});

/* -------------------------------------------- */
/*  Clear Templates                             */
/* -------------------------------------------- */

/**
 * Delete every template on the current scene (GM only, as in v13). Regions with behaviors are never templates, so
 * hand-built Regions are left alone.
 */
async function clearTemplates() {
  const scene = canvas.scene;
  if ( !scene || !game.user.isGM ) return;
  const ids = scene.regions.filter(r => isTemplateRegion(r)).map(r => r.id);
  if ( !ids.length ) {
    ui.notifications.info("CMT.ClearNone", {localize: true});
    return;
  }
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: {title: "CMT.ClearTitle"},
    content: `<p>${game.i18n.format("CMT.ClearContent", {count: ids.length})}</p>`
  });
  if ( confirmed ) await scene.deleteEmbeddedDocuments("Region", ids);
}
