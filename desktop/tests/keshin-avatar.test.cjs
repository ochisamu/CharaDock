// SPDX-License-Identifier: Apache-2.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { keshinAppearances } = require('../lib/keshin-avatar.cjs');
const { Preferences } = require('../lib/preferences.cjs');

test('bundled Keshin2D appearances persist only for their own character and have all layer files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keshin-prefs-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'preferences.json');
  const preferences = new Preferences(file);
  const label = ja => ja;
  const installedKohaku = keshinAppearances('amber-avatar', label).map(item => item.model);
  for (const model of ['kohaku', 'kohaku-toon']) assert.ok(installedKohaku.includes(model));
  for (const owner of ['amber-avatar','bronze-avatar','towa-avatar','sage-avatar']) {
    const root = path.join(__dirname, '../../assets', owner, 'keshin2d');
    const expected = fs.existsSync(root) ? fs.readdirSync(root).filter(model =>
      fs.existsSync(path.join(root, model, 'model.json'))).sort() : [];
    const variants = keshinAppearances(owner, label);
    assert.deepEqual(variants.map(item => item.model).sort(), expected);
    const other = owner === 'sage-avatar' ? 'amber-avatar' : 'sage-avatar';
    for (const {id, model} of variants) {
      preferences.patch({characterAvatarSelections: {[owner]: id, [other]: id}});
      const restored = new Preferences(file).data.characterAvatarSelections;
      assert.equal(restored[owner], id);
      assert.equal(restored[other], undefined);
      const data = JSON.parse(fs.readFileSync(path.join(root, model, 'model.json'), 'utf8'));
      for (const layer of data.layers) assert.ok(fs.statSync(path.join(root, model, 'parts', layer.src)).size > 0);
    }
  }
});

test('retired front editions fall back to the bundled originals after restart', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keshin-front-prefs-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'preferences.json');
  const owners = [['bronze-avatar', 'sepia'], ['towa-avatar', 'towa'], ['sage-avatar', 'sage']];
  const selections = Object.fromEntries(owners.map(([owner, model]) => [owner, 'keshin2d-' + model + '-front']));
  fs.writeFileSync(file, JSON.stringify({characterAvatarSelections: selections}));
  const restored = new Preferences(file).data.characterAvatarSelections;
  for (const [owner, original] of owners) {
    assert.equal(restored[owner], undefined);
    assert.deepEqual(keshinAppearances(owner, ja => ja).map(item => item.model), [original]);
  }
});

test('the original cast has independent brow artwork on both sides for emotion changes', () => {
  for (const [owner, model] of [['amber-avatar','kohaku'], ['bronze-avatar','sepia'], ['towa-avatar','towa'], ['sage-avatar','sage']]) {
    const dir = path.join(__dirname, '../../assets', owner, 'keshin2d', model);
    const {layers} = JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8'));
    const brows = ['眉R', '眉L'].map(name => layers.find(layer => layer.name === name));
    for (const brow of brows) {
      assert.ok(brow && brow.w > 4 && brow.h > 4, model + ' needs movable eyebrow artwork');
      assert.ok(fs.existsSync(path.join(dir, 'parts', brow.src)));
    }
    assert.notEqual(brows[0].src, brows[1].src);
  }
});

test('Sepia’s angled eyelids follow the tracks of the painted blink frames', () => {
  const file = path.join(__dirname, '../../assets/bronze-avatar/keshin2d/sepia/model.json');
  const {curves, layers} = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const side of ['R', 'L']) {
    const eye = curves['eye' + side];
    for (const index of [2, 3, 4]) assert.ok(layers.some(layer => layer.name === '目コマ' + index + side));
    for (const [key, name] of [['blinkLine', '閉じ目'], ['smileLine', '笑い目']]) {
      const track = eye[key];
      const sprite = layers.find(layer => layer.name === name + side);
      assert.ok(Array.isArray(track) && track.length >= 2);
      assert.ok(track.every(y => Number.isFinite(y) && y >= sprite.y && y < sprite.y + sprite.h));
    }
  }
});

test('Towa and Sage keep the facial artwork and neck registered through a head turn', () => {
  for (const id of ['towa', 'sage']) {
    const dir = path.join(__dirname, '../../assets', id + '-avatar', 'keshin2d', id);
    const model = JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8'));
    assert.equal(model.featureSurface, 'skin');
    assert.equal(model.fringeSurface, 'skin');
    const base = model.layers.find(layer => layer.name === '輪郭ベース');
    assert.ok(model.neck.seam.length >= 2 && model.neck.blendLength > 0);
    for (const [index, [x, y]] of model.neck.seam.entries()) {
      assert.ok(!index || x > model.neck.seam[index - 1][0]);
      assert.ok(base.y < y && y + model.neck.blendLength < base.y + base.h);
    }
  }
});

test('Towa and Sage interpolate single eyelids over independent irises and morph all five vowels', () => {
  for (const id of ['towa', 'sage']) {
    const dir = path.join(__dirname, '../../assets', id + '-avatar', 'keshin2d', id);
    const {layers, curves, keyEye, keyMouth, expr} = JSON.parse(fs.readFileSync(path.join(dir, 'model.json')));
    const layer = name => layers.find(entry => entry.name === name);
    for (const side of ['R', 'L']) {
      let previousArea = -1;
      for (const name of ['closed', 'o20', 'o50', 'o70', 'open', 'wide']) {
        const {T, B, L} = keyEye[side][name];
        assert.equal(B.length, curves['eye' + side].U.length);
        assert.equal(T.length, B.length);
        assert.equal(L.length, B.length);
        assert.ok(B.every((y, i) => T[i] <= y && y <= L[i]));
        const area = L.reduce((sum, y, i) => sum + y - B[i], 0);
        assert.ok(area > previousArea);
        previousArea = area;
        assert.notEqual(layer('目キー_' + name + side).src, layer('瞳ベース' + side).src);
      }
    }
    for (const name of ['closed', 'a', 'i', 'u', 'e', 'o', ...Object.keys(expr['困り'].mouth)]) {
      const key = keyMouth.keys[name];
      assert.ok(layer('口キー_' + name));
      assert.ok(key.xb > key.xa && key.U.length === key.Lo.length);
      assert.ok(key.U.every((y, i) => y <= key.Lo[i]));
    }
    if (id === 'sage') {
      const rim = layer('眼鏡の縁');
      assert.equal(rim.path, '頭/顔/輪郭');
      assert.ok(layers.indexOf(rim) > layers.indexOf(layer('目キー_openL')));
      assert.ok(layers.indexOf(rim) < layers.indexOf(layer('前髪1')));
    }
  }
});

test('paired Link clients can load the original and alternate appearances and their artwork', async t => {
  const {RemoteCompanionServer} = require('../lib/remote-server.cjs');
  const server = new RemoteCompanionServer({rootDir: path.join(__dirname, '../remote'),
    address:'127.0.0.1', port:0, allowLoopbackForTests:true, callbacks:{}});
  await server.start();
  t.after(() => server.stop());
  const origin = server.origin();
  const pair = await fetch(origin+'/api/pair', {method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({token:new URLSearchParams(new URL(server.pairingUrl()).hash.slice(1)).get('token')})});
  assert.equal(pair.status, 200);
  const headers = {Cookie:pair.headers.get('set-cookie').split(';')[0]};
  const models = [
    ['amber-avatar','kohaku'], ['amber-avatar','kohaku-toon'],
    ['bronze-avatar','sepia'], ['towa-avatar','towa'], ['sage-avatar','sage'],
  ];
  for (const [owner, model] of models) {
    const url = origin+'/assets/'+owner+'/keshin2d/'+model;
    assert.equal((await fetch(url+'/model.json')).status, 401);
    const response = await fetch(url+'/model.json', {headers});
    assert.equal(response.status, 200);
    const {layers} = await response.json();
    const iris = layers.find(layer => layer.name === '瞳ベースR');
    const texture = await fetch(url+'/parts/'+iris.src, {headers});
    assert.equal(texture.status, 200);
    assert.equal(texture.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await texture.arrayBuffer()).toString('ascii', 1, 4), 'PNG');
  }
});

test('Keshin model.json and wrapped ZIP imports deduplicate, survive restart and stay with the selected character', async t => {
  const { KeshinAvatarStore } = require('../lib/keshin-avatar-store.cjs');
  const AdmZip = require('adm-zip');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'keshin-import-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const source = path.resolve(__dirname, '../../assets/amber-avatar/keshin2d/kohaku');
  const archive = new AdmZip();
  archive.addLocalFolder(source, 'コハク');
  const store = new KeshinAvatarStore(root);
  const [a,b] = await Promise.all([store.import(archive.toBuffer(),'sage-avatar'),store.import(path.join(source,'model.json'),'sage-avatar')]);
  assert.equal(a,b);
  const restored = new KeshinAvatarStore(root);
  assert.equal(restored.list('sage-avatar').length,1);
  assert.equal(restored.descriptor('sage-avatar',a).kind,'keshin2d');
  assert.equal(restored.read('amber-avatar',a,'model.json'),null);
  assert.equal(restored.read('sage-avatar',a,'import.json'),null);
  const manifest = JSON.parse(restored.read('sage-avatar',a,'model.json').body);
  for (const layer of manifest.layers) assert.ok(restored.read('sage-avatar',a,'parts/'+layer.src));
  const broken = new AdmZip();
  broken.addFile('model.json',Buffer.from(JSON.stringify(manifest)));
  await assert.rejects(store.import(broken.toBuffer(),'sage-avatar'),/パーツ/);
  assert.equal(store.list('sage-avatar').length,1);
});

test('speech mouth follows quiet and loud syllables, holds short dropouts and closes at a pause', async () => {
  const { createSpeechMouth } = await import('../../vendor/keshin2d/player.js');
  for (const step of [16, 33]) {
    const sample = createSpeechMouth();
    assert.equal(sample(.012, 'a', 0).opening, 0);
    const quiet = sample(.07, 'i', step);
    const loud = sample(.5, 'i', 2 * step);
    assert.ok(quiet.opening > 0 && loud.opening > quiet.opening && loud.opening < .65);
    assert.equal(sample(.22, '', 3 * step).vowel, 'i');
    assert.equal(sample(.22, 'o', 4 * step).vowel, 'i');
    assert.equal(sample(.22, 'o', 4 * step + 65).vowel, 'o');
    assert.equal(sample(.22, '', 4 * step + 85).vowel, 'o');
    assert.equal(sample(.22, '', 4 * step + 180).vowel, '');
    assert.deepEqual(sample(0, 'a', 4 * step + 220), { opening: 0, vowel: '' });
    assert.equal(sample(.12, 'u', 4 * step + 250).vowel, 'u');
  }
});

test('playback formant estimator ignores silence and separates open and rounded front/back vowels', () => {
  const {vowel} = require('../../vendor/keshin2d/speech.js');
  const rate=22050;
  assert.equal(vowel(new Float32Array(1024),rate),'');
  function spoken(f1,f2) {
    const data=Float32Array.from({length:4096},(_,i)=>i%180===0?1:0);
    for(const [hz,bandwidth] of [[f1,90],[f2,120],[3000,180]]) {
      const r=Math.exp(-Math.PI*bandwidth/rate);
      const a=2*r*Math.cos(2*Math.PI*hz/rate);
      let y1=0,y2=0;
      for(let i=0;i<data.length;i++){
        const y=data[i]+a*y1-r*r*y2;
        data[i]=y;y2=y1;y1=y;
      }
    }
    const peak=Math.max(...data.map(Math.abs));
    return data.subarray(1800,2824).map(value=>value*.7/peak);
  }
  for(const [v,f1,f2] of [['a',820,1420],['i',330,2500],['o',545,950]]) assert.equal(vowel(spoken(f1,f2),rate),v);
});
