// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const { unzip } = require("../../vendor/livliv-player/package-reader.cjs");
const { readPackage } = require("./keshin-avatar-store.cjs");
const { PNG } = require("pngjs");
const { createHash } = require("node:crypto");
const { RLCD42_FILES, validateRlcd42PortraitSet } = require("./generated-character-store.cjs");

const devicePoses = ["open", "closed"].flatMap(eyes =>
  ["closed", "half", "open"].map(mouth => `eyes-${eyes}-mouth-${mouth}.png`));

async function prepareKeshinStudio(jobDirectory) {
  const archive = fs.readFileSync(path.join(__dirname, "../avatar-studio/keshin-workflow.zip"));
  const files = await unzip(new Blob([archive]));
  for (const [name, contents] of files) {
    const target = path.join(jobDirectory, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(await contents.arrayBuffer()));
  }
}

async function readStudioModel(output) {
  const pack = await readPackage(path.join(output, "keshin2d"));
  const model = JSON.parse(pack.files.get("model.json"));
  const layers = new Map(model.layers.map(layer => [layer.name, layer]));
  for (const side of ["R", "L"]) {
    const keys = model.keyEye?.[side];
    if (!["open", "o50", "closed", "smileClosed"].every(key => keys?.[key]?.T?.length > 1) ||
        !layers.has("瞳ベース" + side)) throw Error("左右の目の開閉・笑顔のキー形状と独立した瞳を確認してください。");
  }
  if (!["closed", "a", "i", "u", "e", "o"].every(key => model.keyMouth?.keys?.[key]?.U?.length > 1)) {
    throw Error("閉じ口と5母音のキー形状を確認してください。");
  }
  const metadata = JSON.parse(fs.readFileSync(path.join(output, "character.json"), "utf8"));
  if (metadata.schemaVersion !== 1 || !metadata.name || !metadata.personality || !metadata.director) {
    throw Error("キャラクターの名前・性格・director設定を確認してください。");
  }
  const poses = new Set();
  let size;
  for (const file of devicePoses) {
    const filename = path.join(output, file);
    if (fs.statSync(filename).size > 32 * 1024 * 1024) throw Error("カラー端末用の画像が大きすぎます。");
    const bytes = fs.readFileSync(filename);
    if (bytes.length < 33 || bytes.toString("ascii", 12, 16) !== "IHDR") throw Error("カラー端末用のPNGを確認してください。");
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    const dimensions = width + "x" + height;
    if ((size && size !== dimensions) || [width, height].some(n => n < 512 || n > 4096)) {
      throw Error("カラー端末用ポーズのキャンバスを統一してください。");
    }
    size = dimensions;
    const image = PNG.sync.read(bytes);
    let transparent = false, opaque = false;
    for (let i = 3; i < image.data.length && !(transparent && opaque); i += 4) {
      transparent ||= image.data[i] === 0;
      opaque ||= image.data[i] >= 240;
    }
    if (!transparent || !opaque) throw Error("背景を透過し、キャラクターを含むポーズを描画してください。");
    poses.add(createHash("sha256").update(image.data).digest("hex"));
  }
  if (poses.size !== devicePoses.length) throw Error("目と口を別々に動かしてカラー端末用ポーズを描画してください。");
  const mono = Object.fromEntries(Object.entries(RLCD42_FILES).map(([key, file]) =>
    [key, fs.readFileSync(path.join(output, file))]));
  validateRlcd42PortraitSet(mono, {required: true});
  return pack;
}

function checkStudioPrerequisites(jobDirectory) {
  const file = path.join(jobDirectory, "prerequisite-error.json");
  if (!fs.existsSync(file)) return;
  const {tool, message} = JSON.parse(fs.readFileSync(file, "utf8"));
  throw new Error([tool, message].filter(value => typeof value === "string")
    .join(" — ").slice(0, 600) || "Keshin2Dの制作環境を準備できませんでした。");
}

module.exports = {prepareKeshinStudio, readStudioModel, checkStudioPrerequisites, devicePoses};
