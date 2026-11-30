// SPDX-License-Identifier: Apache-2.0
/* global chrome, connection, allowsBrowserSite */
importScripts("connection.js", "browser-sites.js");

// Runs in the extension's isolated world in one top-level document.
function useDocument(command) {
  if (location.href !== command.url) throw Error("The tab navigated. List tabs again.");
  const state = globalThis.charaDockFields ??= new Map();
  const allowed = el => el?.isConnected && !el.disabled && el.checkVisibility() &&
    !el.matches('input[type=password],input[type=file],[autocomplete*=password],[autocomplete=one-time-code]');
  if (command.action !== "read") {
    const el = state.get(command.ref);
    state.clear();
    if (!allowed(el)) throw Error("This field changed. Read the tab again.");
    if (command.action === "click") el.click();
    else if (command.action === "fill" && el.matches("textarea,input:not([type]),input[type=text],input[type=search],input[type=email],input[type=tel],input[type=url]") && !el.readOnly) {
      const prototype = el.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(el, command.text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else throw Error("This control does not accept text.");
  }
  state.clear();
  const controls = [];
  for (const el of document.querySelectorAll("input,textarea,button,a[href],[role=button]")) {
    if (!allowed(el) || controls.length >= 200) continue;
    const ref = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join("-");
    state.set(ref, el);
    const name = el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.innerText || el.placeholder || el.name || "";
    controls.push({ ref, role: el.getAttribute("role") || el.tagName.toLowerCase(), name: name.slice(0, 160) });
  }
  return { title: document.title.slice(0, 240), text: document.body.innerText.slice(0, 12000), controls };
}

async function perform(command) {
  if (command.action === "list") {
    const [tabs, lastWindow] = await Promise.all([chrome.tabs.query({}), chrome.windows.getLastFocused()]);
    return tabs.filter(tab => {
      return !tab.incognito && allowsBrowserSite(command.hosts, tab.url);
    }).slice(0, 100).map(({ id, title, url, windowId, active }) => ({ id, title: title?.slice(0, 240), url, selected:active, current:active && windowId === lastWindow.id }));
  }
  if (!["read", "click", "fill"].includes(command.action)) throw Error("Unknown action.");
  const tab = await chrome.tabs.get(command.id);
  if (tab.incognito || tab.url !== command.url || !allowsBrowserSite(command.hosts, tab.url)) throw Error("Tab changed. List tabs again.");
  const target = command.action === "read" ? { tabId: tab.id, frameIds: [0] } : { tabId: tab.id, documentIds: [command.documentId] };
  const [entry] = await chrome.scripting.executeScript({ target, func: useDocument, args: [command] });
  if (!entry?.result) throw Error("Page changed or input was unavailable. Read the tab again.");
  return { documentId: entry.documentId, ...entry.result };
}

let socket;
async function connect() {
  if (socket && socket.readyState <= 1) return;
  const ws = socket = new WebSocket("ws://127.0.0.1:" + connection.port);
  const hello = crypto.randomUUID();
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(connection.key.match(/../g), s => parseInt(s, 16)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sign = async text => Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text))), b => b.toString(16).padStart(2, "0")).join("");
  let verified = false, heartbeat;
  const greet = () => ws.send(JSON.stringify({ hello }));
  ws.onopen = greet;
  if (ws.readyState === WebSocket.OPEN) greet();
  ws.onclose = () => clearInterval(heartbeat);
  ws.onmessage = async ({ data }) => {
    try {
      const m = JSON.parse(data);
      if (!verified) {
        if (!m.nonce || m.proof !== await sign("server/" + hello + "/" + m.nonce)) return ws.close();
        verified = true;
        ws.send(JSON.stringify({ auth: await sign("client/" + m.nonce) }));
      } else if (m.ready) {
        heartbeat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send("{}"); }, 20000);
      } else if (m.command) {
        let reply;
        try { reply = { result: await perform(m.command) }; }
        catch (error) { reply = { error: error.message }; }
        ws.send(JSON.stringify({ id: m.id, ...reply }));
      }
    } catch { ws.close(); }
  };
}
chrome.alarms.onAlarm.addListener(() => connect());
chrome.alarms.create("reconnect", { periodInMinutes: 1 });
connect();
