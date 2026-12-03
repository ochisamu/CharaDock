// SPDX-License-Identifier: Apache-2.0
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { unzip } = require('../../vendor/livliv-player/package-reader.cjs');

const MB = 1024 * 1024;
const ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const FILE = /^(?:model\.json|parts\/\d{1,3}\.png)$/;
const requiredLayers = ['輪郭ベース','白目R','白目L','口内','舌','下唇線','リップ'];
function check(ok, message) { if (!ok) throw Error(message); }
function validateModel(bytes) {
  const m = JSON.parse(bytes, (key, value) => {
    check(!['__proto__','constructor','prototype'].includes(key), '無効なモデル設定です。');
    if (typeof value === 'number') check(Number.isFinite(value) && Math.abs(value) <= 1e7, 'モデルの数値が範囲外です。');
    if (Array.isArray(value)) check(value.length <= 32768, 'モデルの配列が大きすぎます。');
    return value;
  });
  check(Array.isArray(m?.layers) && m.layers.length && m.layers.length <= 512, 'Keshin2Dのmodel.jsonを選んでください。');
  const curve = a => Array.isArray(a) && a.length >= 2 && a.every(Number.isFinite);
  const c = m.curves;
  check(curve(c?.face?.R) && Math.max(...c.face.R)>0 && Number.isFinite(c.face.cx) && Number.isFinite(c.face.y0) &&
    curve(c?.mouth?.Y) && c.mouth.xb > c.mouth.xa, '顔または口の曲線がありません。');
  for (const side of ['R','L']) {
    const eye = c['eye'+side];
    check(curve(eye?.U) && curve(eye.L) && eye.L.length===eye.U.length && eye.xb>eye.xa && curve(eye.iris) &&
      curve(eye.lash?.Y) && curve(c['brow'+side]), '目または眉の曲線がありません。');
  }
  if (m.keyMouth?.keys) {
    const keys = Object.values(m.keyMouth.keys);
    const n = m.keyMouth.keys.closed?.U?.length;
    check(n >= 2 && keys.every(k => curve(k.U) && curve(k.Lo) && k.U.length === n && k.Lo.length === n && k.xb > k.xa), '口のキー形状を確認してください。');
  }
  for (const side of ['R','L']) {
    const eyeKeys = Object.values(m.keyEye?.[side] || {}).filter(k => k?.T);
    const n = c['eye'+side].U.length;
    check(eyeKeys.every(k => [k.T,k.B,k.L].every(a => curve(a) && a.length === n)), '目のキー形状を確認してください。');
  }
  let pixels = 0;
  for (const l of m.layers) {
    check(typeof l?.name === 'string' && !Object.hasOwn(Object.prototype,l.name) && typeof l.path === 'string' &&
      typeof l.src === 'string' && /^[^/\\:\x00-\x1f<>|"*?]{1,180}\.png$/iu.test(l.src) &&
      Number.isFinite(l.x) && Number.isFinite(l.y) &&
      [l.w,l.h].every(n => Number.isInteger(n) && n>0 && n<=8192), 'パーツの名前・範囲・PNGを確認してください。');
    pixels += l.w*l.h;
  }
  check(pixels <= 64*1024*1024 && requiredLayers.every(n=>m.layers.some(l=>l.name===n)), '必要な顔パーツが不足しているか、モデルが大きすぎます。');
  return m;
}

async function readPackage(input, fileName) {
  let read, label;
  const fromDisk = typeof input === 'string';
  const info = fromDisk ? fs.statSync(input) : null;
  if (info?.isDirectory() || (fromDisk && path.basename(input)==='model.json')) {
    const root = fs.realpathSync(info.isDirectory() ? input : path.dirname(input));
    label = path.basename(root);
    read = (file, limit) => {
      const target = fs.realpathSync(path.join(root,file));
      const stat = fs.statSync(target);
      check(target.startsWith(root+path.sep) && stat.isFile() && stat.size<=limit, 'モデル内のファイルを確認してください。');
      return fs.readFileSync(target);
    };
  } else {
    check((info?.size ?? input.length) <= 80*MB, 'ZIPは80MB以下にしてください。');
    const archive = await unzip(new Blob([fromDisk ? fs.readFileSync(input) : input]));
    const models = [...archive.keys()].filter(f=>/(^|\/)model\.json$/.test(f));
    check(models.length===1, 'model.json と parts/ を含むモデルを1つだけZIPに入れてください。');
    const prefix = models[0].slice(0,-10);
    label = path.posix.basename(prefix) || path.parse(fromDisk ? input : fileName || 'Keshin2D.zip').name;
    read = async (file, limit) => {
      const blob = archive.get(prefix+file);
      check(blob && blob.size<=limit, 'パーツが見つからないか、大きすぎます: '+file);
      return Buffer.from(await blob.arrayBuffer());
    };
  }
  const model = validateModel(await read('model.json',4*MB));
  const files = new Map(), names = new Map();
  let total = 0;
  const { PNG } = require('pngjs');
  for (const layer of model.layers) {
    if (!names.has(layer.src)) {
      const png = await read('parts/'+layer.src,32*MB);
      check(png.length>=33 && png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
        png.toString('ascii',12,16)==='IHDR', 'PNGを読み込めません: '+layer.src);
      check(png.readUInt32BE(16)===layer.w && png.readUInt32BE(20)===layer.h, 'PNGのサイズとレイヤー設定が一致しません。');
      await new Promise((resolve,reject) => new PNG().parse(png,error => error ? reject(Error('破損したPNGです: '+layer.src)) : resolve()));
      total += png.length;
      check(total<=128*MB,'画像の合計は128MB以下にしてください。');
      const name = names.size+'.png';
      files.set('parts/'+name,png);
      names.set(layer.src,name);
    }
    layer.src = names.get(layer.src);
    const png = files.get('parts/'+layer.src);
    check(png.readUInt32BE(16)===layer.w && png.readUInt32BE(20)===layer.h,'パーツ画像の大きさがモデル設定と一致しません。');
  }
  files.set('model.json',Buffer.from(JSON.stringify(model)));
  const hash = createHash('sha256');
  for (const [name, body] of files) hash.update(name).update(createHash('sha256').update(body).digest());
  return {files, label:String(model.name || label).slice(0,80), version:hash.digest('hex')};
}

class KeshinAvatarStore {
  constructor(root) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root,{recursive:true});
    this.records = new Map();
    for (const id of fs.readdirSync(this.root).filter(name=>ID.test(name))) {
      try {
        const record = JSON.parse(fs.readFileSync(path.join(this.root,id,'import.json'),'utf8'));
        if (record.id===id && Array.isArray(record.files) && record.files.every(f=>FILE.test(f)) &&
            record.files.includes('model.json') && typeof record.label==='string') this.records.set(id,record);
      } catch {}
    }
  }
  list(characterId) {
    return [...this.records.values()].filter(r=>r.characterId===characterId).map(r=>({id:r.id,label:'Keshin2D · '+r.label}));
  }
  async import(input,characterId,fileName) {
    return this.install(await readPackage(input,fileName),characterId);
  }
  install(pack,characterId) {
    check(/^[\w-]{1,100}$/.test(characterId), 'キャラクターを選んでください。');
    const existing = [...this.records.values()].find(r=>r.characterId===characterId && r.version===pack.version);
    if (existing) return existing.id;
    check(this.list(characterId).length<20, 'Keshin2Dモデルはキャラクターごとに20個までです。');
    const id = randomUUID(), dir = path.join(this.root,id);
    const record = {id,characterId,label:pack.label,version:pack.version,files:[...pack.files.keys()]};
    fs.mkdirSync(dir);
    try {
      fs.mkdirSync(path.join(dir,'parts'));
      for (const [name,body] of pack.files) fs.writeFileSync(path.join(dir,name),body);
      fs.writeFileSync(path.join(dir,'import.json'),JSON.stringify(record));
      this.records.set(id,record);
    } catch (error) { fs.rmSync(dir,{recursive:true,force:true}); throw error; }
    return id;
  }
  descriptor(characterId,id) {
    const r=this.records.get(id);
    return r?.characterId===characterId ? {id,characterId,version:r.version,kind:'keshin2d'} : null;
  }
  removeCharacter(characterId) {
    for (const {id} of this.list(characterId)) {
      fs.rmSync(path.join(this.root, id), {recursive:true, force:true});
      this.records.delete(id);
    }
  }
  read(characterId,id,file) {
    const r=this.records.get(id);
    if (!r || r.characterId!==characterId || !r.files.includes(file) || !FILE.test(file)) return null;
    const base=path.join(this.root,id), target=fs.realpathSync(path.join(base,file));
    if (!target.startsWith(base+path.sep)) return null;
    return {body:fs.readFileSync(target),contentType:file.endsWith('.png')?'image/png':'application/json'};
  }
}
module.exports = {KeshinAvatarStore,readPackage};
