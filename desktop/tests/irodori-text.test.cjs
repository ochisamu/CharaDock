// SPDX-License-Identifier: Apache-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { IRODORI_CHUNK_LENGTH, IRODORI_CHUNK_OVERFLOW, IRODORI_FIRST_CHUNK_LENGTH, splitIrodoriText } = require("../lib/irodori-text.cjs");
test("Irodori splits long Japanese text at punctuation into short inference chunks", () => {
  const chunks = splitIrodoriText("最初の文章です。次の文章は少し長いので、自然な読点でも区切れるようにします。".repeat(8));
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((chunk) => chunk.length <= IRODORI_CHUNK_LENGTH + IRODORI_CHUNK_OVERFLOW));
  assert.match(chunks[0], /。$/);
});

test("Irodori keeps short sentences in separate inference chunks", () => {
  assert.deepEqual(splitIrodoriText("今日は晴れです。明日は雨です！でも出かけます？"), [
    "今日は晴れです。",
    "明日は雨です！",
    "でも出かけます？",
  ]);
});
