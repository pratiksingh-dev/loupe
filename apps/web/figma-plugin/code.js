// Loupe plugin for Figma: send a section's screens to Loupe, in the order they sit on the canvas.
// Runs in Figma's plugin sandbox (main thread); the network calls happen in ui.html.

var SCREEN_TYPES = ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"];
var CONTAINER_TYPES = ["SECTION", "GROUP"];
var AUTH_KEY = "loupe-auth";

figma.showUI(__html__, { width: 360, height: 560, themeColors: true });

function box(n) {
  return n.absoluteBoundingBox || { x: n.x || 0, y: n.y || 0, width: n.width || 1, height: n.height || 1 };
}

// Rows top to bottom (a frame joins a row when it starts above the bottom of every frame
// already in it), left to right within a row. Same rule as Loupe's Figma import.
function readingOrder(nodes) {
  var byTop = nodes.slice().sort(function (a, b) {
    return box(a).y - box(b).y || box(a).x - box(b).x;
  });
  var rows = [];
  var rowBottom = -Infinity;
  byTop.forEach(function (n) {
    var b = box(n);
    if (rows.length && b.y < rowBottom) {
      rows[rows.length - 1].push(n);
      rowBottom = Math.min(rowBottom, b.y + Math.max(b.height, 1));
    } else {
      rows.push([n]);
      rowBottom = b.y + Math.max(b.height, 1);
    }
  });
  var out = [];
  rows.forEach(function (r) {
    r.sort(function (a, b) {
      return box(a).x - box(b).x;
    }).forEach(function (n) {
      out.push(n);
    });
  });
  return out;
}

function collect(nodes, out) {
  readingOrder(nodes.filter(function (n) { return n.visible !== false; })).forEach(function (n) {
    if (SCREEN_TYPES.indexOf(n.type) >= 0) out.push(n);
    else if (CONTAINER_TYPES.indexOf(n.type) >= 0 && n.children) collect(n.children, out);
  });
  return out;
}

function sectionOf(node) {
  var p = node.parent;
  while (p && p.type !== "PAGE") {
    if (p.type === "SECTION") return p;
    p = p.parent;
  }
  return null;
}

// The screens to send: a selected section's screens, or the selected frames. One selected
// frame that holds several screens (a board) counts as its screens.
function current() {
  var sel = figma.currentPage.selection.slice();
  if (sel.length === 1 && sel[0].type === "FRAME" && sel[0].children) {
    var inner = sel[0].children.filter(function (c) { return SCREEN_TYPES.indexOf(c.type) >= 0; });
    if (inner.length >= 2) return { screens: readingOrder(inner), sectionName: sel[0].name };
  }
  var screens = collect(sel, []);
  var sectionName = null;
  if (sel.length === 1 && sel[0].type === "SECTION") sectionName = sel[0].name;
  else if (screens.length) {
    var s = sectionOf(screens[0]);
    if (s && screens.every(function (n) { return sectionOf(n) === s; })) sectionName = s.name;
  }
  return { screens: screens, sectionName: sectionName };
}

function describe() {
  var c = current();
  figma.ui.postMessage({
    type: "selection",
    count: c.screens.length,
    sectionName: c.sectionName,
    pageName: figma.currentPage.name,
    fileName: figma.root.name,
    names: c.screens.slice(0, 40).map(function (n) { return n.name; }),
  });
}

async function send(target) {
  var c = current();
  if (!c.screens.length) {
    figma.ui.postMessage({ type: "error", message: "Select a section or some frames first." });
    return;
  }
  var screens = [];
  for (var i = 0; i < c.screens.length && i < 80; i++) {
    var n = c.screens[i];
    figma.ui.postMessage({ type: "progress", done: i, total: Math.min(c.screens.length, 80) });
    var image = null;
    try {
      var bytes = await n.exportAsync({ format: "JPG", constraint: { type: "WIDTH", value: 320 } });
      image = figma.base64Encode(bytes);
    } catch (e) {
      image = null; // a screen without a picture is still sent
    }
    screens.push({ id: n.id, name: n.name, image: image, imageType: "jpeg" });
  }
  figma.ui.postMessage({
    type: "payload",
    payload: {
      fileKey: figma.fileKey || null,
      fileName: figma.root.name,
      pageName: figma.currentPage.name,
      sectionName: c.sectionName,
      screens: screens,
      target: target,
    },
  });
}

figma.on("selectionchange", describe);
figma.on("currentpagechange", describe);

figma.ui.onmessage = async function (msg) {
  if (msg.type === "ready") {
    figma.ui.postMessage({ type: "auth", auth: (await figma.clientStorage.getAsync(AUTH_KEY)) || null });
    describe();
  } else if (msg.type === "save-auth") {
    await figma.clientStorage.setAsync(AUTH_KEY, msg.auth);
  } else if (msg.type === "clear-auth") {
    await figma.clientStorage.deleteAsync(AUTH_KEY);
  } else if (msg.type === "open") {
    figma.openExternal(msg.url);
  } else if (msg.type === "send") {
    await send(msg.target);
  } else if (msg.type === "notify") {
    figma.notify(msg.message);
  }
};
