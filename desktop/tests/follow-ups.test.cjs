// SPDX-License-Identifier: Apache-2.0
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {FollowUps,delivery}=require("../lib/follow-ups.cjs");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const scope={character:"k",workspace:"house",allowWork:true};
const h=3600000;
function setup(t,extra={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"cd-follow-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const sent=[];
  let time=new Date(2026,10,6,12).getTime();
  const opts={file:path.join(root,"follow.json"),now:()=>time,
    send:async(owner,notice)=>{sent.push({owner,notice});return "accepted";},...extra};
  const db=new FollowUps(opts);
  const run={characterId:"k",workspaceKey:"house",request:"今日の測定を比較して",id:"w",status:"completed",result:"平均値だけ測った"};
  const update=(r,action,device="phone")=>db.action({action,id:r.id,rev:r.rev},scope,device);
  return {db,run,sent,advance:ms=>time+=ms,update,load:()=>new FollowUps(opts)};
}
test("帰宅の報告は一度だけ。通知は出ず再起動しても既読が残る",async t=>{
  const {db,run,sent,load,update}=setup(t);
  db.track({...run,request:"結果は家に帰ってから聞きたい"},"phone");
  db.finish(run);
  await db.tick(scope);
  assert.equal(sent.length,0);
  assert.match(db.offer(scope,"home"),/終わった/);
  assert.equal(load().offer(scope,"home"),"");
  const item=db.view(scope,"phone").entries[0];
  assert.ok(item.unread);
  update(item,"read");
  assert.equal(load().view(scope,"phone").entries[0].unread,false);
  assert.throws(()=>update(item,"delete"));
});
test("本人の端末とPCだけが確認でき、未読の通知から情報が漏れない",async t=>{
  const {db,run,sent,load,update}=setup(t);
  db.track(run,"phone");db.finish(run);
  await Promise.all([db.tick(scope),db.tick(scope)]);
  await load().tick(scope);
  assert.equal(sent.length,1);assert.equal(sent[0].owner,"phone");
  assert(!JSON.stringify(sent).includes("平均"));
  for(const other of [{...scope,character:"a"},{...scope,workspace:"office"},{...scope,allowWork:false}])
    assert.equal(db.view(other,"phone").entries.length,0);
  assert.equal(db.view(scope,"other").entries.length,0);
  const r=db.forRun("w");
  assert.throws(()=>update(r,"read","other"));
  update(r,"read");assert.equal(db.offer(scope,"home"),"");
  update(db.forRun("w"),"desk");
  assert.equal(db.offer(scope,"home"),"");
  db.action({action:"settings",speak:true},scope);
  assert.match(db.offer(scope,"desktop"),/続けたい/);
});
test("操作待ちの後に完了。古い既読リクエストは新しい結果を消さない",async t=>{
  const {db,run,sent,update}=setup(t);
  db.track(run,"phone");db.finish({...run,status:"needs-input"});
  await db.tick(scope);
  const r=db.forRun("w");
  db.finish({...run,status:"running"});db.finish(run);
  await db.tick(scope);
  assert.deepEqual(sent.map(s=>s.notice.kind),["attention","follow"]);
  assert.throws(()=>update(r,"read"));
});
test("休止中の時刻指定は復帰時に一度。夜間とスヌーズ中は送らない",async t=>{
  const {db,advance,sent,load,update}=setup(t);
  const r=db.add({kind:"timer",at:new Date(db.now()+h).toISOString(),title:"テスト"},scope,"phone","once");
  update(r,"pause");advance(11*h);await db.tick(scope);
  update(db.find(r.id),"resume");await db.tick(scope);
  assert.equal(sent.length,0);
  update(db.find(r.id),"later");
  advance(30*60000);await db.tick(scope);
  assert.equal(sent.length,0);
  advance(10*h);await load().tick(scope);await load().tick(scope);
  assert.equal(sent.length,1);
});
test("在宅初期値、短い外出、PC復帰だけで自動帰宅としない",t=>{
  const {db,advance}=setup(t);
  db.action({action:"settings",presence:true,speak:true},scope);
  const signal=s=>db.homeSignal(s,db.now());
  signal("home");advance(h);assert.equal(db.arrived(),false);
  signal("away");advance(5000);signal("home");advance(h);assert.equal(db.arrived(),false);
  signal("away");advance(h);signal("home");assert(!db.arrived());
  advance(91000);assert(db.arrived());advance(h);assert(!db.arrived());
  assert.equal(delivery("結果はPCで続ける"),"desk");
});
test("リリースは基準、未変更、根拠照合、新版1回で終了",async t=>{
  let rows=[{id:1,published_at:"2024-01-01",tag_name:"old"}],calls=0;
  const {db,sent,advance}=setup(t,{check:async()=>({rows}),judge:async()=>{calls++;return {match:true,quote:"Windows"}}});
  const r=db.add({kind:"release",repo:"x/y",condition:"Windows",title:"更新"},scope,"phone");
  await db.tick(scope);advance(6*h);await db.tick(scope);
  assert.equal(calls,0);
  rows=[{id:2,name:"Windows support",tag_name:"v2"},...rows];
  advance(18*h);await db.tick(scope);advance(h);await db.tick(scope);
  assert.equal(calls,1);assert.match(db.find(r.id).result,/Windows/);assert.equal(sent.length,1);
  assert.throws(()=>db.add({kind:"release",repo:"https://evil.invalid",title:"no"},scope));
});
test("外部取得中の削除後に遅れて結果を作らない",async t=>{
  let resolve;
  const {db,update}=setup(t,{check:()=>new Promise(r=>resolve=r)});
  const r=db.add({kind:"release",repo:"a/b",title:"check"},scope,"phone");
  const later=db.tick(scope);update(r,"delete");resolve({rows:[]});await later;
  assert.equal(db.find(r.id),undefined);
});
test("目標と報告の照合、提案の重複抑止、目標削除時の取り消し",async t=>{
  let calls=0;
  const {db,run}=setup(t,{judge:async()=>{calls++;return {match:true,quote:"平均値だけ",idea:"初回も測ろう"}}});
  const s={...scope,goals:[{id:"g",content:"起動時間を改善したい",updatedAt:"v1"}]};
  db.track(run,"phone");db.finish(run);
  await db.tick(s);assert.equal(calls,0);db.action({action:"settings",suggest:true},s);
  await db.tick(s);await db.tick(s);assert.equal(calls,1);
  assert(db.view(s).entries.some(r=>r.kind==="idea"));
  assert(!db.view(scope).entries.some(r=>r.kind==="idea"));
});
test("別キャラとWork無効時は通知を保留し、閲覧できるときだけ届ける",async t=>{
  const {db,run,sent,update}=setup(t);
  db.track(run,"phone");
  assert.throws(()=>update(db.forRun(run.id),"delete"));
  db.finish(run);
  await db.tick({...scope,character:"other"});
  await db.tick({...scope,allowWork:false});
  assert.equal(sent.length,0);
  await db.tick(scope);
  assert.equal(sent.length,1);
});
test("期間満了は失敗通知を出さず、履歴の保持期限で消える",async t=>{
  const {db,advance,sent}=setup(t,{check:async()=>({rows:[]})});
  const r=db.add({kind:"release",repo:"a/b",title:"更新"},scope,"phone");
  await db.tick(scope);
  advance(31*24*h);
  await db.tick(scope);
  assert.equal(db.find(r.id).status,"expired");
  assert.equal(sent.length,0);
  advance(31*24*h);
  await db.tick(scope);
  assert(!db.find(r.id));
});
