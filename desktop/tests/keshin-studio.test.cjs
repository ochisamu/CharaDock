const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {prepareKeshinStudio, readStudioModel} = require('../lib/keshin-studio.cjs');

test('a fresh generation job includes the upstream tools, preview engine and illustration examples', async t => {
  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'avatar-studio-'));
  t.after(() => fs.rmSync(job, {recursive:true,force:true}));
  await prepareKeshinStudio(job);
  for (const file of ['partsgen/MASTER_PROMPT.md', 'partsgen/WORKFLOW.md', 'partsgen/tools/keyshape.py',
    'partsgen/tools/studio_image.py', 'partsgen/chars/chiwa/char.json', 'tools/requirements.txt', 'js/avatar.js']) {
    assert.ok(fs.statSync(path.join(job,file)).size > 0, file);
  }
  for (const file of ['pipeline.py','hairdraw.py']) {
    const source = fs.readFileSync(path.join(job,'partsgen/tools',file),'utf8');
    assert.match(source,/--ephemeral/);
    assert.match(source,/job_images\(job\)/);
  }
});

test('generation rejects models missing the requested expressive keys before installation', async t => {
  const job = fs.mkdtempSync(path.join(os.tmpdir(),'avatar-studio-'));
  t.after(() => fs.rmSync(job,{recursive:true,force:true}));
  fs.cpSync(path.resolve(__dirname,'../../assets/amber-avatar/keshin2d/kohaku'),path.join(job,'keshin2d'),{recursive:true});
  const manifest = path.join(job,'keshin2d/model.json');
  const model = JSON.parse(fs.readFileSync(manifest,'utf8'));
  delete model.keyEye;
  fs.writeFileSync(manifest,JSON.stringify(model));
  await assert.rejects(readStudioModel(job),/目の開閉/);
});
