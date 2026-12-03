// SPDX-License-Identifier: Apache-2.0

// These windows are owned by CharaDock. Page scripts cannot dismiss the status
// or intercept a click, and the indicator never becomes the foreground app.
function createControlIndicator({ BrowserWindow, readState, answer }) {
  let badge;
  let pointer;
  let timer;
  let lastLabel = "";

  function surface(width, height, body, card) {
    const window = new BrowserWindow({
      width, height, show: false, frame: false, transparent: true, focusable: Boolean(card && !card.takeover),
      resizable: false, skipTaskbar: true, hasShadow: false, backgroundColor: "#00000000",
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    window.setAlwaysOnTop(true, "pop-up-menu");
    window.setIgnoreMouseEvents(!card);
    if (card) {
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event, url) => {
        event.preventDefault();
        for (const action of card.takeover ? ["takeover"] : ["approve", "deny"]) {
          if (url === "https://charadock.invalid/" + card.id + "/" + action) {
            Promise.resolve(answer(card.id, action)).catch(error => console.warn("Control handoff:", error.message));
          }
        }
      });
    }
    window.setContentProtection(true);
    const html = `<!doctype html>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <style>
        * { box-sizing: border-box }
        body { margin: 0; overflow: hidden; font: 600 14px system-ui; color: #fff }
        .badge {
          display: flex; align-items: center; justify-content: center; gap: 10px;
          height: 40px; border: 2px solid #65e1c3; border-radius: 20px; background: #172533;
        }
        .badge::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: #65e1c3 }
        .badge a { color: #aef5e5 }
        .pending { background: #382b18; border-color: #ffd173 }
        .pending::before {
          content: '!'; width: 17px; height: 17px; color: #312300;
          line-height: 17px; text-align: center; background: #ffd173;
        }
        .ring {
          margin: 3px; width: 34px; height: 34px; border: 3px solid #60ffda;
          border-radius: 50%; box-shadow: 0 0 0 2px #172533, inset 0 0 0 1px #172533;
        }
        .card { border: 2px solid #ffd173; background: #28231e; border-radius: 16px; padding: 12px 16px; }
        .card strong { color: #ffdc91; font-size: 16px; }
        .card p { font-weight: 500; line-height: 1.5; margin: 6px 0 12px; max-height: 92px; overflow: auto; overflow-wrap: anywhere; }
        .card a { display: inline-block; padding: 6px 14px; background: #ffdc91; color: #302711; border-radius: 8px; text-decoration: none; }
        .card a + a { margin-left: 10px; background: #494138; color: white; }
      </style>${body}`;
    window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).then(async () => {
      if (card && !card.takeover && !window.isDestroyed()) {
        const height = await window.webContents.executeJavaScript("Math.ceil(document.querySelector('.card').getBoundingClientRect().height)");
        if (!window.isDestroyed()) window.setSize(width, height);
      }
      if (!window.isDestroyed()) window.showInactive();
    }).catch(() => {});
    return window;
  }

  function destroySurface(window) {
    if (window && !window.isDestroyed()) window.destroy();
  }

  function close() {
    clearInterval(timer);
    timer = null;
    destroySurface(badge);
    destroySurface(pointer);
    badge = pointer = null;
    lastLabel = "";
  }

  function place(window, x, y) {
    const [previousX, previousY] = window.getPosition();
    if (x !== previousX || y !== previousY) window.setPosition(x, y);
  }

  function update() {
    const state = readState();
    if (!state) return close();
    const { workArea } = state.display;
    const key = (state.card?.id || state.takeoverId || "") + state.label;
    const width = state.card ? Math.min(424, workArea.width) : 232;
    if (!badge || badge.isDestroyed() || lastLabel !== key) {
      destroySurface(badge);
      lastLabel = key;
      // Labels are fixed application strings, never browser or model text.
      if (state.card) {
        const escape = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const base = "https://charadock.invalid/" + state.card.id;
        const resume = state.card.reason === "failure"
          ? (state.english ? "Retry" : "再試行")
          : (state.english ? "Resume" : "再開");
        const stop = state.english ? "Stop" : "中止";
        const html = [
          '<section class="card" role="alert"><strong>' + escape(state.label) + '</strong>',
          '<p>' + escape(state.card.question) + '</p>',
          '<a href="' + base + '/approve">' + resume + '</a>',
          '<a href="' + base + '/deny">' + stop + '</a></section>',
        ].join("");
        badge = surface(width, 200, html, state.card);
      } else if (state.takeoverId) {
        const link = '<a href="https://charadock.invalid/' + state.takeoverId + '/takeover">' + (state.english ? "Take over" : "自分で操作") + '</a>';
        badge = surface(width, 40, '<div class="badge">' + state.label + link + '</div>', { id: state.takeoverId, takeover: true });
      } else badge = surface(232, 40, `<div class="badge ${state.pending ? "pending" : ""}">${state.label}</div>`);
    }
    place(badge, workArea.x + Math.round((workArea.width - width) / 2), workArea.y + 12);
    const point = state.point;
    if (point) {
      if (!pointer || pointer.isDestroyed()) pointer = surface(40, 40, '<div class="ring"></div>');
      place(pointer, Math.round(point.x) - 20, Math.round(point.y) - 20);
    } else if (pointer) {
      destroySurface(pointer);
      pointer = null;
    }
    timer ??= setInterval(update, 100);
  }

  return { update, close };
}

module.exports = { createControlIndicator };
