// SPDX-License-Identifier: Apache-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { createControlIndicator } = require("../lib/control-indicator.cjs");

test("indicator survives native window destruction between timer ticks and stops on teardown", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", callback => {
    assert.equal(tick, undefined);
    tick = callback;
    return 1;
  });
  t.mock.method(global, "clearInterval", () => { tick = undefined; });
  const windows = [];
  class TestWindow {
    constructor() { windows.push(this); }
    isDestroyed() { return Boolean(this.dead); }
    assertAlive() { assert.ok(!this.dead, "accessed a destroyed window"); }
    destroy() { this.assertAlive(); this.dead = true; }
    getPosition() { this.assertAlive(); return this.position || [0, 0]; }
    setPosition(x, y) { this.assertAlive(); this.position = [x, y]; }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    setContentProtection() {}
    async loadURL() {}
    showInactive() { this.assertAlive(); }
  }
  let state = { label: "PC", point: { x: 50, y: 100 }, display: { workArea: { x: 0, y: 0, width: 1000 } } };
  const indicator = createControlIndicator({ BrowserWindow: TestWindow, readState: () => state });
  t.after(() => indicator.close());
  indicator.update();
  const [badge, pointer] = windows;
  pointer.destroy();
  tick();
  assert.equal(windows.length, 3);
  assert.deepEqual(windows[2].position, [30, 80]);
  badge.destroy();
  tick();
  assert.equal(windows.length, 4);
  assert.deepEqual(windows[3].position, [384, 12]);
  windows[2].destroy();
  state.point = null;
  tick();
  assert.equal(windows.length, 4);
  windows[3].destroy();
  state = null;
  tick();
  assert.equal(tick, undefined);
  indicator.close();
  await Promise.resolve();
  assert.ok(windows.every(window => window.isDestroyed()));
});
