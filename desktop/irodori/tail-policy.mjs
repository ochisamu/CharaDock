// SPDX-License-Identifier: MIT
// Copyright (c) 2026 NOGUCHI Shoji
export { findTrailingUtteranceCutoff } from "./speech-tail.mjs";
const SIMPLE_REPLACEMENTS = [
  ["\t", ""], ["[n]", ""], ["\\[n\\]", ""], ["　", ""], ["？", "?"], ["！", "!"],
  ["♥", "♡"], ["●", "○"], ["◯", "○"], ["〇", "○"],
];

function stripOuterBrackets(text) {
  const pairs = { "「": "」", "『": "』", "（": "）", "【": "】", "(": ")" };
  while (text.length >= 2) {
    const start = text[0];
    const end = text[text.length - 1];
    if (pairs[start] !== end) break;
    let depth = 0;
    let surroundsWholeString = true;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === start) depth++;
      else if (text[i] === end) depth--;
      if (depth === 0 && i < text.length - 1) {
        surroundsWholeString = false;
        break;
      }
    }
    if (!surroundsWholeString || depth !== 0) break;
    text = text.slice(1, -1);
  }
  return text;
}

export function normalizeText(value) {
  let text = String(value ?? "");
  for (const [from, to] of SIMPLE_REPLACEMENTS) text = text.split(from).join(to);
  text = text.replace(/[;▼♀♂《》≪≫①②③④⑤⑥]/g, "");
  text = text.replace(/[˗‐-―⁃−⎯⏤─━⸺⸻]/g, "");
  text = text.replace(/[～〜]/g, "ー");
  text = text.replace(/…{3,}/g, "……");
  text = stripOuterBrackets(text).normalize("NFKC");
  return text.split("...").join("…").split("..").join("…");
}
export function shouldTrimTrailingUtterance(textValue) {
  const normalized = normalizeText(textValue).trim();
  // Never confuse a normal pause between clauses/sentences with invented speech.
  const phrase = normalized.replace(/[。．.!！?？]+$/u, "");
  if (/[、,，。．.!！?？\r\n]/u.test(phrase)) return false;
  if (!normalized || /[；;：:…（）()［］\[\]「」『』]/u.test(normalized)) return false;
  const spokenCharacters = [...normalized.replace(/[\s。．.!！?？"'“”‘’]/gu, "")].length;
  return spokenCharacters > 0;
}
