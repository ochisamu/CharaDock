// SPDX-License-Identifier: Apache-2.0
const { randomUUID } = require("node:crypto");

// Serialized into each browser backend. Track focus and all scroll containers, including
// move-away-and-back transitions, without reading field values or page text.
function browserViewState(win = window) {
  const { document, innerWidth, innerHeight, performance, scrollX, scrollY, devicePixelRatio, visualViewport } = win;
  const key = Symbol.for("charadock.manual.view.v1");
  if (!win[key]) {
    const state = { revision: 0, ids: new WeakMap(), next: 0 };
    Object.defineProperty(win, key, { value: state });
    const changed = () => { state.revision++; };
    for (const event of ["focusin", "focusout", "scroll", "resize"]) win.addEventListener(event, changed, true);
  }
  const state = win[key];
  const elementId = element => {
    if (!element) return 0;
    if (!state.ids.has(element)) state.ids.set(element, ++state.next);
    return state.ids.get(element);
  };
  let focus = document.activeElement;
  while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
  const controls = Array.from(document.querySelectorAll("input, textarea, button, select, a[href], [role], iframe, dialog, [contenteditable=true]"));
  const bounds = controls.map(el => {
    const r = el.getBoundingClientRect();
    return r.bottom >= 0 && r.right >= 0 && r.top < innerHeight && r.left < innerWidth
      ? [elementId(el), r.x, r.y, r.width, r.height, el.disabled === true] : null;
  }).filter(Boolean);
  const children = Array.from(document.querySelectorAll("iframe,frame")).map(frame => {
    try { return frame.contentDocument ? browserViewState(frame.contentWindow) : null; }
    catch { return null; }
  });
  return JSON.stringify([performance.timeOrigin, state.revision, elementId(focus), innerWidth, innerHeight,
    scrollX, scrollY, devicePixelRatio, visualViewport?.scale, bounds, children]);
}

function frameAcceptsKeys() {
  let element = document.activeElement;
  while (element) {
    if (element.shadowRoot?.activeElement) { element = element.shadowRoot.activeElement; continue; }
    if (!["IFRAME", "FRAME"].includes(element.tagName)) return true;
    if (!element.contentDocument) return false;
    element = element.contentDocument.activeElement;
  }
  return true;
}

function insertFrameText(value, expected, view, acceptsKeys) {
  if (view() !== expected || !acceptsKeys()) throw Error("Browser page changed. Refresh the view.");
  let doc = document;
  while (doc.activeElement?.contentDocument) doc = doc.activeElement.contentDocument;
  if (!doc.execCommand("insertText", false, value)) throw Error("Select an editable field and refresh the view.");
  return true;
}

function frameTextScript(value, identity) {
  const expected = JSON.parse(identity).at(-1);
  return "(" + insertFrameText.toString() + ")(" + JSON.stringify(value) + "," + JSON.stringify(expected) +
    "," + browserViewState.toString() + "," + frameAcceptsKeys.toString() + ")";
}

// Only the paired viewer that obtained a rendered frame can act on it once.
async function useManualBrowser(session, body, owner, target, current) {
  const valid = () => current() === session && session?.handoffReady && !session.active &&
    session.handoff?.id === body.id && (session.authorizationExpiresAt == null || session.authorizationExpiresAt > Date.now());
  if (!valid() || !owner || (session.manualOwner && session.manualOwner !== owner) || !target) throw Error("Browser handoff is unavailable.");
  const lane = session.manualViewer ??= { owner, busy: false };
  if (lane.owner !== owner || lane.busy) throw Error("Browser handoff is in use.");
  lane.busy = true;
  try {
    if (target.prepare) {
      if (body.action !== "view") throw Error("Refresh the control view.");
      target = await target.prepare();
      if (!valid() || !target) throw Error("The control view is unavailable.");
    }
    if (body.action !== "view") {
      if (!lane.frame || body.frame !== lane.frame.token) throw Error("Refresh the browser view.");
      const frame = lane.frame;
      lane.frame = null;
      if (await target.identity() !== frame.identity || !valid()) throw Error("Browser page changed. Refresh the view.");
      if ((body.action === "key" || body.action === "text") && target.checkEditableFrame) await target.checkEditableFrame();
      if (body.action === "click" && [body.x, body.y].every(v => Number.isFinite(v) && v >= 0 && v < 1)) {
        await target.click(Math.floor(body.x * frame.width), Math.floor(body.y * frame.height));
      } else if (body.action === "text" && typeof body.text === "string" && body.text.length > 0 && body.text.length <= 2000) {
        await target.text(body.text, frame.identity);
      } else if (body.action === "key" && ["Tab", "Enter", "Escape", "Backspace", "PageDown", "PageUp"].includes(body.key)) {
        await target.key(body.key);
      } else throw Error("Unsupported browser input.");
    }
    const identity = await target.identity();
    const { image, width, height, host } = await target.capture();
    if (!valid() || identity !== await target.identity()) throw Error("Browser view changed.");
    const token = randomUUID();
    lane.frame = { token, identity, width, height };
    return { image, host, frame: token };
  } finally { lane.busy = false; }
}
function manualWindowTarget(session) {
  const target = session.manualWindow;
  if (!target?.pid || !/^w-\d+$/.test(target.id)) return null;
  const { windowCommand, runWindowsInput } = require("./windows-input.cjs");
  const base = { windowId: target.id, pid: target.pid };
  const signal = session.inputAbort?.signal;
  let observed;
  return {
    async identity() {
      if (target.process_instance) {
        const windows = await session.nativeDesktop.command(["list-windows"]);
        if (!windows.some(w => w.id === target.id && w.pid === target.pid && w.process_instance === target.process_instance)) throw Error("The selected window closed.");
      }
      observed = await windowCommand({ ...base, action: "state" }, signal);
      if (target.identity && !observed.baseIdentity.startsWith(target.identity + "/")) throw Error("The observed window closed.");
      return [observed.identity, observed.focus, observed.frontHwnd].join("|");
    },
    async capture() {
      return { ...await windowCommand({ ...base, action: "capture" }, signal), host: target.title || "Windows" };
    },
    click: (x, y) => windowCommand({ ...base, action: "click", x: observed.x + x, y: observed.y + y, button: "left", clicks: 1, expected: observed }, signal),
    key: key => runWindowsInput("key", { keys: [key === "Escape" ? "ESC" : key] }, observed, signal),
    text: text => runWindowsInput("type", { text }, observed, signal),
  };
}
module.exports = { useManualBrowser, manualWindowTarget, browserViewState, frameAcceptsKeys, frameTextScript };
