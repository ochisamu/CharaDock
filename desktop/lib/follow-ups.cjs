// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const hour = 3600000, day = 24 * hour;
const done = ["completed", "failed", "interrupted"];
const retained = [...done, "expired"];
const clean = (s, size = 160) => String(s ?? "").trim().slice(0,size);
const validRepo = value => /^[a-z0-9][a-z0-9_.-]{0,99}\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i.test(value);
const current = (r, scope) => r.character === scope.character && (!r.workspace || r.workspace === scope.workspace);
function delivery(text) {
  if (/(?:帰宅|家に戻|家に帰|帰っ)(?:り|って|った|た|て|後|時|した|し|する|る|まで)|when i get home/i.test(text)) return "home";
  if (/(?:パソコン|PC|机)(?:を開|に戻|で続|で再開|で教)|back at my desk/i.test(text)) return "desk";
  return "now";
}
function safeText(s, size) {
  return clean(s,size).replace(/(?:Bearer\s+|sk-|gh[pousr]_|github_pat_)[\w.-]{8,}|(?:password|api[_ -]?key|パスワード|暗証番号)\s*[:=：]\s*\S+/gi,"[非表示]");
}
function quiet(now, settings) {
  const h = new Date(now).getHours(), { from, to } = settings;
  return from < to ? h >= from && h < to : from !== to && (h >= from || h < to);
}
function ready(r, now) {
  return (done.includes(r.status) || r.status === "needs-input") && (!r.read || r.desk)
    && (!r.until || now >= r.until) && (!r.validUntil || now < r.validUntil);
}

class FollowUps {
  constructor({file, now = Date.now, changed = () => {}, send, check = releases, judge, busy = () => false}) {
    Object.assign(this,{file, now, changed, send, check, judge, busy});
    this.data = { entries:[], settings:{ from:22, to:8, speak:false, suggest:false, paused:false, phone:"", presence:false } };
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file,"utf8"));
      if (!Array.isArray(parsed.entries) || !parsed.settings) throw Error("Invalid follow-up store");
      this.data = parsed;
    }
    this.byRepo = new Map();
  }
  commit(edit) {
    const before = this.data;
    this.data = structuredClone(before);
    try {
      edit(this.data);
      this.data.entries = this.data.entries.filter(r => !retained.includes(r.status) ||
        this.now() - (r.read || r.updated) < (r.read && !r.desk ? 7 : 30)*day);
      fs.writeFileSync(this.file+".tmp",JSON.stringify(this.data),{mode:0o600});
      fs.renameSync(this.file+".tmp",this.file);
    } catch(e) { this.data = before; throw e; }
    this.changed();
  }
  find(id) { return this.data.entries.find(r=>r.id===id); }
  get settings() { return this.data.settings; }
  canSee(r, scope, device) {
    if ((r.validUntil && r.validUntil<=this.now()) || !current(r,scope) || (device && (device !== r.owner || (["work","idea"].includes(r.kind) && !scope.allowWork)))) return false;
    if (r.kind==="idea" && (!this.settings.suggest || !scope.goals?.some(g=>g.id===r.goal && g.updatedAt===r.goalVersion))) return false;
    return true;
  }
  view(scope,device="") {
    const now=this.now();
    const entries=this.data.entries.filter(r=>this.canSee(r,scope,device)).map(r=>{
      const {id,rev,title,kind,status,when,repo,next,expires,updated,last,error,read,desk,until,sent,source,goal,condition}=r;
      return {id,rev,title,kind,status,when,repo,next,expires,updated,last,error,read,desk,until,sent,source,goal,condition,
        unread:ready(r,now), result:r.result||"", run:r.run};
    });
    entries.sort((a,b)=>Number(b.status==="needs-input")-Number(a.status==="needs-input") ||
      Number(b.unread)-Number(a.unread) || b.updated-a.updated);
    return { entries, paused:this.settings.paused, ...(device?{}:{settings:this.settings}) };
  }
  add(input,scope,owner,origin="") {
    const now=this.now(), repo=clean(input.repo), kind=input.kind;
    const title=safeText(input.title,160), when=["home","desk"].includes(input.when)?input.when:"now";
    if (!title || !["release","timer"].includes(kind)) throw Error("依頼内容を確認してください。");
    if (kind==="release" && !validRepo(repo)) throw Error("GitHub の owner/repo を指定してください。");
    const next=kind==="timer"?Date.parse(input.at):now;
    if (!Number.isFinite(next)||next<now||next-now>366*day) throw Error("1年以内の未来の日時を指定してください。");
    const existing=origin && this.data.entries.find(r=>r.origin===origin);
    if (existing) return existing;
    if (this.data.entries.filter(r=>r.status==="waiting"||r.status==="paused").length>=32) throw Error("継続中の依頼は32件までです。");
    const r={id:randomUUID(),rev:1,character:scope.character, workspace:scope.workspace,owner,origin,kind,title,when,next,updated:now,
      status:"waiting", ...(kind==="release"?{repo,condition:safeText(input.condition,150),expires:now+30*day,created:now}:{})};
    this.commit(d=>d.entries.push(r));
    return r;
  }
  test(scope,owner) {
    const now=this.now(),id=randomUUID();
    this.commit(d=>{
      d.entries=d.entries.filter(r=>r.kind!=="test" || r.owner!==owner);
      d.entries.push({id,rev:1,owner,character:scope.character,workspace:scope.workspace,kind:"test",
        status:"completed",updated:now,when:"now",title:"Linkのテスト通知",sent:"pending",spoken:now,
        result:"この画面が開けば、通知からの移動は成功です。PCでも既読になります。"});
    });
    return id;
  }
  updateRequest(run) {
    const r=this.forRun(run.id);
    if(!r || r.status!=="running")return;
    this.commit(()=>Object.assign(this.find(r.id),{title:safeText(run.request),when:delivery(run.request),rev:r.rev+1}));
  }
  track(run,owner) {
    if (this.forRun(run.id)) return;
    const now=this.now();
    this.commit(d=>d.entries.push({id:randomUUID(),rev:1,run:run.id,kind:"work",status:"running",
      title:safeText(run.request),owner,character:run.characterId,workspace:run.workspaceKey,
      updated:now,when:delivery(run.request)}));
  }
  forRun(id) { return id && this.data.entries.find(r=>r.run===id); }
  finish(run) {
    const r=this.forRun(run.id);
    if(!r || r.status===run.status || r.status==="cancelled") return;
    this.commit(()=>{
      const item=this.find(r.id);
      Object.assign(item,{rev:item.rev+1,status:run.status,updated:this.now(),result:safeText(run.result,6000),
        read:0,desk:false,until:0,spoken:0,sent:"",next:0});
    });
  }
  action(input,scope,device="") {
    const {action,id,rev}=input;
    if(action==="list") return;
    if(!device && action==="settings") {
      this.commit(d=>{
        for(const k of ["paused","speak","suggest","presence","assist"]) if(typeof input[k]==="boolean") d.settings[k]=input[k];
        for(const k of ["from","to"]) if(Number.isInteger(input[k]) && input[k]>=0 && input[k]<24) d.settings[k]=input[k];
        if(typeof input.goalId==="string") d.settings.goalId=input.goalId;
        if(typeof input.phone==="string") d.settings.phone=input.phone;
        if(!d.settings.suggest || input.goalId!==undefined) d.entries=d.entries.filter(r=>r.kind!=="idea");
        if(!d.settings.presence) delete d.settings.haKey;
        else d.settings.haKey ||= randomUUID();
      });
      this.presence=null;
      return;
    }
    const r=this.find(id);
    if(!r || !this.canSee(r,scope,device) || r.rev!==rev) throw Error("内容が変わりました。一覧を更新してください。");
    const now=this.now();
    this.commit(d=>{
      const item=this.find(id);
      item.rev++;
      if(action==="delete" && !["running","stopping","needs-input"].includes(r.status)) d.entries=d.entries.filter(e=>e.id!==id);
      else if(action==="pause" && r.status==="waiting") item.status="paused";
      else if(action==="resume" && r.status==="paused") item.status="waiting";
      else if(action==="retry" && r.status==="waiting" && r.kind==="release") item.next=now;
      else if(action==="when" && ["now","home","desk"].includes(input.when)) item.when=input.when;
      else if(action==="read" && ready(r,now)) Object.assign(item,{read:now,desk:false,until:0});
      else if(action==="desk" && done.includes(r.status)) Object.assign(item,{desk:true,when:"desk",read:now,spoken:0,until:0});
      else if(action==="later" && done.includes(r.status)) Object.assign(item,{until:now+hour,read:0,spoken:0,sent:""});
      else throw Error("この操作は現在利用できません。");
    });
  }
  homeSignal(state,time) {
    if(!this.settings.presence || !["home","away","unknown"].includes(state) || !Number.isFinite(time) ||
      Math.abs(this.now()-time)>120000 || this.presence?.last>=time) return;
    const prev=this.presence;
    this.presence={state,last:time,since:prev?.state===state?prev.since:time,
      arrival:state==="home" && (prev?.state==="home"?prev.arrival:prev?.state==="away" && time-prev.since>=600000)};
  }
  arrived() {
    const p=this.presence, elapsed=this.now()-p?.since;
    return !!(this.settings.presence && p?.arrival && elapsed>=90000 && elapsed<=900000);
  }
  offer(scope,event,device="") {
    const now=this.now();
    if(this.settings.paused || (event==="desktop" && (!this.settings.speak || quiet(now,this.settings)))) return "";
    const item=this.view(scope,device).entries.find(r=>r.unread && !this.find(r.id).spoken &&
      (event==="asked" || (r.when==="home" ? event==="home" || this.arrived() : r.when==="desk" ? event==="desktop" : true)));
    if (!item) return "";
    this.commit(()=>{this.find(item.id).spoken=now;});
    if(item.status==="needs-input") return "確認を待ってることがあるよ。画面を見てね。";
    if(item.status!=="completed") return "うまく進まなかった作業があるよ。画面で確認できるよ。";
    return item.desk ? "ここで続けたいことがあったね。リストに残してあるよ。" :
      item.kind==="work"?"頼まれていた作業が終わったよ。結果は画面で見られるよ。":
      item.kind==="release"?"気にしていた更新があったよ。":
      item.kind==="idea"?"次に試せそうなことが一つあるよ。":"頼まれていた時間になったよ。";
  }
  async tick(scope) {
    if(this.running || this.settings.paused) return;
    this.running=true;
    try {
      const now=this.now();
      const expired=this.data.entries.filter(r=> (retained.includes(r.status) && now-(r.read||r.updated)>=(r.read && !r.desk?7:30)*day)
        || (r.kind==="idea" && current(r,scope) && !this.canSee(r,scope,"")));
      if(expired.length) this.commit(d=>{d.entries=d.entries.filter(r=>!expired.some(e=>e.id===r.id));});
      for(const r of this.data.entries) {
        if(this.settings.paused) break;
        if(r.status!=="waiting" || !this.valid(r) || (r.next>now && !(r.expires<=now))) continue;
        if(r.kind==="timer") this.resolve(r,{result:r.title});
        else if(r.expires<=now) this.resolve(r,{status:"expired",result:"確認期間が終了しました。"});
        else if(!this.busy()) await this.poll(r);
      }
      for(const r of this.data.entries) {
        if(!this.valid(r) || !ready(r,now) || !this.canSee(r,scope,r.owner) || !r.owner || r.owner==="off" || r.sent || !this.send || r.desk ||
          (r.status!=="needs-input" && (r.when!=="now" || quiet(now,this.settings)))) continue;
        // Claim first. Unknown delivery after a crash must never replay a completed action.
        this.commit(()=>{this.find(r.id).sent="pending";});
        const result=await this.send(r.owner,{kind:r.status==="completed"?"follow":"attention", tag:"follow-"+r.id}).catch(()=>"failed");
        if(this.find(r.id)?.sent==="pending") this.commit(()=>{this.find(r.id).sent=result;});
      }
      if(this.settings.suggest && !this.settings.paused && !this.busy() && scope.goals?.length && this.judge)
        await this.suggest(scope);
    } finally {this.running=false;}
  }
  valid(r) { return !this.settings.paused && this.find(r.id)?.rev===r.rev; }
  resolve(r,patch) {
    if(!this.valid(r)) return;
    this.commit(()=>Object.assign(this.find(r.id),{status:"completed",updated:this.now(),rev:r.rev+1,next:0,error:""},patch));
  }
  async evaluate(input) {
    const now=this.now(), date=new Date(now).toDateString();
    if(!this.judge || this.busy() || (this.data.budget?.date===date && this.data.budget.used>=5)) return null;
    this.commit(d=>{d.budget={date,used:d.budget?.date===date?d.budget.used+1:1};});
    return this.judge(input).catch(()=>null);
  }
  async suggest(scope) {
    const now=this.now();
    if(this.data.lastIdea && now-this.data.lastIdea<day) return;
    const r=this.data.entries.findLast(r=>r.kind==="work" && current(r,scope) && r.status==="completed" &&
      r.result && !r.considered && now-r.updated<day);
    if(!r) return;
    const goal=this.settings.goalId ? scope.goals.find(g=>g.id===this.settings.goalId) : scope.goals[0];
    if(!goal) return;
    const selected=this.settings.goalId;
    const result=await this.evaluate({goal:goal.content,report:r.result.slice(0,1400)});
    if(!result || !this.valid(r) || !this.settings.suggest || selected!==this.settings.goalId) return;
    this.commit(d=>{
      this.find(r.id).considered=true;
      if(!result.match || !result.quote || !r.result.includes(result.quote) || !result.idea) return;
      d.lastIdea=now;
      d.entries.push({kind:"idea",id:randomUUID(),rev:1,goal:goal.id,goalVersion:goal.updatedAt,character:r.character,workspace:r.workspace,
        updated:now,owner:r.owner,status:"completed",when:"desk",validUntil:now+day,title:"次の一手",result:
        safeText(result.idea,220)+"\n\n目標　"+goal.content+"\n根拠　"+safeText(result.quote,220)});
    });
  }
  async poll(r) {
    const now=this.now();
    try {
      const key=JSON.stringify([r.repo,r.etag,r.baseline]);
      const cache=this.byRepo.get(key);
      const response=cache && now-cache.at<30000 ? cache.value : await this.check(r);
      if(!this.valid(r)) return;
      if(this.byRepo.size>32) this.byRepo.clear();
      this.byRepo.set(key,{at:now,value:response});
      const wait={status:"waiting",last:now,next:now+6*hour,failures:0};
      if(response.unchanged) return this.resolve(r,wait);
      const rows=response.rows;
      const changes=rows.filter(x=>r.baseline ? !r.baseline.includes(x.id) : Date.parse(x.published_at)>r.created);
      if(!rows.length && !r.baseline) return this.resolve(r,{...wait,error:"正式リリースはまだありません。",etag:response.etag||"",baseline:[]});
      const patch={...wait,etag:response.etag||"",baseline:rows.map(x=>x.id)};
      if(!changes.length) return this.resolve(r,patch);
      const matches=[];
      for(const x of changes) {
        let proof="";
        if(r.condition) {
          if(r.ignored?.includes(x.id)) continue;
          const notes=clean(x.name+"\n"+(x.body||""),3200);
          const verdict=await this.evaluate({condition:r.condition,notes});
          if(!this.valid(r)) return;
          if(!verdict || (verdict.match && (!verdict.quote || !notes.includes(verdict.quote)))) {
            return this.resolve(r,{...wait,error:"関連性は未確認。後で再確認します。",source:releaseURL(r.repo,x.tag_name)});
          }
          if(!verdict.match) {
            this.commit(()=>{const item=this.find(r.id);item.ignored=[...(item.ignored||[]),x.id].slice(-500);});
            continue;
          }
          proof="　"+safeText(verdict.quote,220);
        }
        matches.push({text:clean(x.tag_name,120)+proof,url:releaseURL(r.repo,x.tag_name)});
      }
      if(!matches.length) return this.resolve(r,{...patch,ignored:[]});
      this.resolve(r,{last:now,result:r.repo+" の公開リリース\n"+matches.map(m=>m.text).join("\n"),source:matches[0].url});
    } catch(e) {
      this.resolve(r,{status:"waiting",error:r.last?"確認できませんでした":"初回確認待ち",
        failures:(r.failures||0)+1,next:now+Math.max(e.wait||0,[300000,1800000,2*hour][Math.min(2,r.failures||0)])});
    }
  }
}
const releaseURL=(repo,tag)=>"https://github.com/"+repo+"/releases/tag/"+encodeURIComponent(tag);
async function releases(r) {
  if(!validRepo(r.repo)) throw Error("Invalid repository");
  const rows=[];
  let etag="";
  for(let page=1;page<=5;page++){
    const res=await fetch("https://api.github.com/repos/"+r.repo+"/releases?per_page=100&page="+page,
      {redirect:"error",signal:AbortSignal.timeout(12000),headers:{"User-Agent":"CharaDock-Link",
        ...(page===1 && r.etag?{"If-None-Match":r.etag}:{})}});
    if(res.status===304 && page===1) return {unchanged:true};
    if(!res.ok) throw Object.assign(Error("GitHub unavailable"),{wait:Math.max(0,Number(res.headers.get("retry-after"))*1000,
      res.headers.get("x-ratelimit-remaining")==="0"?Number(res.headers.get("x-ratelimit-reset"))*1000-Date.now():0)});
    if(page===1) etag=res.headers.get("etag")||"";
    const list=await res.json();
    rows.push(...list.filter(x=>x.published_at && !x.prerelease && !x.draft));
    if(list.length<100 || rows.some(x=>r.baseline?.includes(x.id) || Date.parse(x.published_at)<r.created))
      return {rows,etag};
  }
  throw Error("Incomplete release history");
}
module.exports={FollowUps,delivery,quiet,releases};
