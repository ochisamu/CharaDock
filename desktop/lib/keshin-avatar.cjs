// SPDX-License-Identifier: Apache-2.0
const variants = [
  { model: "kohaku", ja: "原画版", en: "Original" },
  { model: "kohaku-toon", ja: "カートゥーン版", en: "Cartoon" },
];

function keshinAppearances(characterId, label) {
  if (characterId !== "amber-avatar") return [];
  return variants.map(({ model, ja, en }) => ({
    id: "keshin2d-" + model,
    model,
    label: label("Keshin2D · コハク（" + ja + "）", "Keshin2D · Kohaku (" + en + ")"),
  }));
}

function isKeshinSelection(characterId, selection) {
  return characterId === "amber-avatar" && variants.some(({ model }) => selection === "keshin2d-" + model);
}

module.exports = { keshinAppearances, isKeshinSelection };
