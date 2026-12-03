// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const roster = [
  ["amber-avatar", "コハク", "Kohaku", "kohaku"],
  ["bronze-avatar", "セピア", "Sepia", "sepia"],
  ["towa-avatar", "トワ", "Towa", "towa"],
  ["sage-avatar", "セージ", "Sage", "sage"],
];
const catalog = new Map();
for (const [characterId, ja, en, original] of roster) {
  const variants = [[original, "原画版", "Original"]];
  if (original === "kohaku") variants.push(["kohaku-toon", "カートゥーン版", "Cartoon"]);
  const available = variants.filter(([model]) =>
    fs.existsSync(path.join(__dirname, "../../assets", characterId, "keshin2d", model, "model.json")));
  catalog.set(characterId, available.map(([model, style, englishStyle]) => ({
    id: "keshin2d-" + model, characterId, model,
    ja: `Keshin2D · ${ja}（${style}）`, en: `Keshin2D · ${en} (${englishStyle})`,
  })));
}

function keshinAppearances(characterId, label) {
  return (catalog.get(characterId) || []).map(({ja, en, ...descriptor}) => ({
    ...descriptor, label: label(ja, en),
  }));
}

function isKeshinSelection(characterId, selection) {
  return catalog.get(characterId)?.some(({id}) => id === selection) || false;
}

module.exports = { keshinAppearances, isKeshinSelection };
