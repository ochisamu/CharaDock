// SPDX-License-Identifier: Apache-2.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { keshinAppearances } = require('../lib/keshin-avatar.cjs');
const { Preferences } = require('../lib/preferences.cjs');

test('both native Keshin2D selections retain their own model and persist only for Kohaku', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keshin-prefs-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'preferences.json');
  const preferences = new Preferences(file);
  const label = ja => ja;
  const variants = keshinAppearances('amber-avatar', label);
  assert.deepEqual(variants.map(item => item.model), ['kohaku', 'kohaku-toon']);
  assert.deepEqual(keshinAppearances('sage-avatar', label), []);
  for (const { id, model } of variants) {
    preferences.patch({characterAvatarSelections: {'amber-avatar': id, 'sage-avatar': id}});
    const restored = new Preferences(file).data.characterAvatarSelections;
    assert.equal(restored['amber-avatar'], id);
    assert.equal(restored['sage-avatar'], undefined);
    const root = path.join(__dirname, '../../assets/amber-avatar/keshin2d', model);
    const data = JSON.parse(fs.readFileSync(path.join(root, 'model.json'), 'utf8'));
    for (const layer of data.layers) assert.ok(fs.statSync(path.join(root, 'parts', layer.src)).size > 0);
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
