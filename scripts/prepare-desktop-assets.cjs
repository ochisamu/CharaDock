// SPDX-License-Identifier: Apache-2.0
const { prepare } = require("./prepare-chibi.cjs");
const prepareIrodori = require("./prepare-irodori-cpu.cjs");

module.exports = async function beforePack(context) {
  await prepare();
  await prepareIrodori(context);
  if (context.electronPlatformName === "win32") await require("./prepare-windows-browser.cjs")();
};
