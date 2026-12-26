// SPDX-License-Identifier: Apache-2.0
const { splitNaturalSpeechText } = require("./natural-speech-chunks.cjs");

// BudouX still chooses an earlier clause/sentence boundary when available;
// this is only the upper bound for a single inference chunk.
const IRODORI_CHUNK_LENGTH = 40;
const IRODORI_FIRST_CHUNK_LENGTH = 40;
const IRODORI_CHUNK_OVERFLOW = 4;
const IRODORI_MAX_CHUNKS = 128;
function splitIrodoriText(value) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim().slice(0, IRODORI_CHUNK_LENGTH * IRODORI_MAX_CHUNKS);
  if (!normalized) return [];
  const sentences = [];
  let start = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    if (!/[。！？!?]/u.test(normalized[index])) continue;
    let end = index + 1;
    while (end < normalized.length && /[。！？!?]/u.test(normalized[end])) end += 1;
    while (end < normalized.length && /[」』】）)\]"'”’]/u.test(normalized[end])) end += 1;
    const sentence = normalized.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = end;
    index = end - 1;
  }
  const remainder = normalized.slice(start).trim();
  if (remainder) sentences.push(remainder);

  const chunks = [];
  for (const sentence of sentences) {
    if (chunks.length >= IRODORI_MAX_CHUNKS) break;
    if (!chunks.length && sentence.length > IRODORI_FIRST_CHUNK_LENGTH) {
      const first = splitNaturalSpeechText(sentence, IRODORI_FIRST_CHUNK_LENGTH, IRODORI_MAX_CHUNKS, { maxOverflow: IRODORI_CHUNK_OVERFLOW })[0];
      if (first) chunks.push(first);
      const remainder = sentence.slice(first?.length || 0).trim();
      if (remainder) chunks.push(...splitNaturalSpeechText(remainder, IRODORI_CHUNK_LENGTH, IRODORI_MAX_CHUNKS - chunks.length, { maxOverflow: IRODORI_CHUNK_OVERFLOW }));
    } else {
      chunks.push(...splitNaturalSpeechText(sentence, IRODORI_CHUNK_LENGTH, IRODORI_MAX_CHUNKS - chunks.length, { maxOverflow: IRODORI_CHUNK_OVERFLOW }));
    }
  }
  return chunks.slice(0, IRODORI_MAX_CHUNKS);
}

module.exports = { IRODORI_CHUNK_LENGTH, IRODORI_FIRST_CHUNK_LENGTH, IRODORI_CHUNK_OVERFLOW, splitIrodoriText };
