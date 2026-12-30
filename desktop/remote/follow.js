// SPDX-License-Identifier: Apache-2.0
// The same inbox is rendered on PC and Link. Only the host changes state.
window.mountFollowUps = function({call,button,remote=false,compose,english=()=>false}) {
  const t=(ja,en)=>english()?en:ja;
  const make=(parent,tag,text="",cls="")=>{
    const el=document.createElement(tag);el.textContent=text;el.className=cls;parent.append(el);return el;
  };
  const dialog=make(document.body,"dialog","","follow-dialog");
  const top=make(dialog,"header"), heading=make(top,"strong");
  const close=make(top,"button","×");close.type="button";close.onclick=()=>dialog.close();
  const error=make(dialog,"p","","follow-error");error.setAttribute("role","status");
  const body=make(dialog,"section");
  let version=0, data, selected="", editing=false, pending="", configOpen=false;
  const time=n=>n?new Date(n).toLocaleString([], {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
  const action=(parent,label,handler)=>{
    const el=make(parent,"button",label);el.type="button";
    el.onclick=async()=>{el.disabled=true;try{await handler()}catch(e){error.textContent=e.message}finally{el.disabled=false}};
    return el;
  };
  function field(parent,label,type,value="") {
    const container=make(parent,"label",label);
    const el=make(container,"input");el.type=type;el.value=value;
    return el;
  }
  function select(parent,label,items,value,change) {
    const el=make(make(parent,"label",label),"select");
    for(const [key,text] of items) make(el,"option",text).value=key;
    el.value=value;
    if(change) el.onchange=()=>change(el.value);
    return el;
  }
  function check(parent,label,key){
    const el=field(parent,label,"checkbox");el.checked=!!data.settings[key];
    el.onchange=()=>refresh({action:"settings",[key]:el.checked});
  }
  const when=()=>[["now",t("すぐ","Now")],["home",t("帰宅したら","At home")],["desk",t("PCで","At desk")]];
  async function refresh(input={action:"list"}) {
    if(editing && input.action==="list") return;
    const serial=++version;
    try{
      const next=await call(input);
      if(serial!==version)return;
      error.textContent="";
      data=next;
      const count=data.entries.filter(r=>r.unread).length;
      heading.textContent=t("頼んだこと","Follow-ups");
      close.setAttribute("aria-label",t("閉じる","Close"));
      button.textContent=heading.textContent+(count?"  "+count:"");
      button.classList.toggle("has-updates",!!count);
      if(remote) document.querySelector("#historyButton")?.classList.toggle("has-updates",!!count);
      if(dialog.open) render();
      if(pending && !document.hidden) {const id=pending;pending="";open(id);}
    } catch(e) {
      if(serial!==version)return;
      error.textContent=e.message;
      if(input.action==="list"){
        data=null;body.replaceChildren();button.textContent=t("頼んだこと","Follow-ups");
        if(dialog.open) action(body,t("もう一度読み込む","Retry"),()=>refresh());
      }
      else setTimeout(()=>refresh(),1600);
    }
  }
  function open(id=""){
    selected=id;editing=false;
    if(!dialog.open) dialog.showModal();
    body.replaceChildren();refresh();
  }
  function navigate(tag){
    if(!/^follow-[a-f0-9-]{36}$/.test(tag)) return;
    pending=tag.slice(7);
    if(!document.hidden){selected=pending;pending="";open(selected);}
  }
  function render(){
    const scroll=body.scrollTop;
    body.replaceChildren();
    const row=make(body,"div","","follow-row");
    action(row,t("＋ 新しい依頼","＋ New"),()=>{editing=true;editor()});
    if(!remote) action(row,data.paused?t("すべて再開","Resume all"):t("一時停止","Pause all"),()=>refresh({action:"settings",paused:!data.paused}));
    if(data.paused)make(body,"p",t("自動確認と通知を一時停止中","Checks and delivery paused"));
    if(!data.entries.length) make(body,"p",t("時刻の指定や、GitHubの新しいリリースの確認を頼めます。","Add a reminder or watch for a new GitHub release."));
    const labels={waiting:t("継続中","Watching"),paused:t("停止中","Paused"),completed:t("完了","Done"),running:t("進行中","Running"),stopping:t("中断中","Stopping"),"needs-input":t("操作待ち","Needs input"),failed:t("失敗","Failed"),interrupted:t("中断","Interrupted"),expired:t("期間終了","Expired")};
    if(selected && !data.entries.some(r=>r.id===selected)) {
      make(body,"p",t("現在のキャラクター・作業先では開けません。","Unavailable in the current character or workspace."));selected="";
    }
    for (const r of data.entries){
      const item=make(body,"article"), expanded=selected===r.id;
      const meta=make(item,"small",(r.unread?t("● 未読　","● New  "):"")+(r.desk?t("PCで続ける","At desk"):labels[r.status])+" · "+time(r.updated));
      if(r.unread)meta.classList.add("fresh");
      const title=action(item,r.title,()=>{selected=expanded?"":r.id;render()});
      title.className="follow-title";title.setAttribute("aria-expanded",String(expanded));
      if(r.error)make(item,"p",r.error,"follow-error");
      if(!expanded)continue;
      const update=(action,patch={})=>refresh({id:r.id,rev:r.rev,action,...patch});
      if(r.repo)make(item,"p",r.repo+"　"+(r.condition||""));
      if(r.result)make(item,"p",r.result,"follow-result");
      if(r.source){
        const link=make(item,"a",t("公開リリースを見る","View release"));
        link.href=r.source;link.target="_blank";link.rel="noreferrer noopener";
      }
      if(r.last)make(item,"small",t("最終確認　","Checked ")+time(r.last));
      if(r.next)make(item,"small",t("次回　","Next ")+time(r.next)+(r.expires?t("　終了 ","  Ends ")+time(r.expires):""));
      if(r.until>Date.now())make(item,"small",t("保留　","Snoozed ")+time(r.until));
      if(r.sent)make(item,"small",t("通知　","Push ")+(r.sent==="accepted"?t("配信サービス受付済み","Accepted"):r.sent==="pending"?t("送信確認中","Pending"):t("未送信。通知の登録を確認してください","Check registration")));
      if(!r.read)select(item,t("知らせる時","When"),when(),r.when,when=>update("when",{when}));
      const buttons=make(item,"div","","follow-row");
      if(r.status==="waiting")action(buttons,t("停止","Pause"),()=>update("pause"));
      if(r.status==="paused")action(buttons,t("再開","Resume"),()=>update("resume"));
      if(r.error && r.status==="waiting")action(buttons,t("再試行","Retry"),()=>update("retry"));
      if(r.result && r.kind!=="test" && ["completed","failed","interrupted"].includes(r.status)){
        action(buttons,t("会話で続ける","Continue in chat"),()=>{
          dialog.close();compose(t("この結果の続きを相談したい。\n","Continue from this result.\n")+JSON.stringify({title:r.title,reference:r.result.slice(0,1200)})+"\n");
        });
        action(buttons,t("1時間後","In an hour"),()=>update("later"));
        if(remote)action(buttons,t("PCで続ける","Continue on PC"),()=>update("desk"));
        if(r.desk && !remote)action(buttons,t("再開済み","Done"),()=>update("read"));
      }
      if(!["running","stopping","needs-input"].includes(r.status)) action(buttons,t("一覧から削除","Remove"),()=>{selected="";return update("delete")});
      if(!r.read && !r.desk && r.unread && r.status!=="needs-input") {
        requestAnimationFrame(()=>{
          if(dialog.open && !document.hidden && item.isConnected && selected===r.id) update("read");
        });
      }
      requestAnimationFrame(()=>{if(item.isConnected)item.scrollIntoView({block:"nearest"});});
    }
    if(!remote && data.settings)settings();
    body.scrollTop=scroll;
  }
  function settings(){
    const d=make(body,"details");
    d.open=configOpen;d.ontoggle=()=>{if(d.isConnected)configOpen=d.open};
    make(d,"summary",t("声かけと通知先","Preferences"));
    const s=data.settings;
    check(d,t("離席から戻ったらPCで声をかける","Speak on return to PC"),"speak");
    check(d,t("目標と作業結果から次の一手を提案","Suggest a next step from goals"),"suggest");
    if(s.suggest){
      if(data.goals.length) {
        const choices=data.goals.map(g=>[g.id,g.content]);
        if(s.goalId && !data.goals.some(g=>g.id===s.goalId)) choices.unshift([s.goalId,t("目標を選び直してください","Choose a goal")]);
        select(d,t("目標","Goal"),choices,s.goalId||data.goals[0].id,goalId=>refresh({action:"settings",goalId}));
      }
      else make(d,"small",t("目標を会話で伝えてください","Tell me a goal in chat"));
    }
    check(d,t("公開リリースの判定に判断アシストを使う","Use Decision Assist for public release notes"),"assist");
    if(s.assist)make(d,"small",t("有効な場合、確認条件とリリースの抜粋を設定済みの判断サービスに送信します。","Sends the condition and release excerpts to the configured provider."));
    const hours=Array.from({length:24},(_,n)=>[n,n+":00"]);
    for(const k of ["from","to"]) select(d,k==="from"?t("静音開始","Quiet from"):t("終了","Until"),hours,s[k],v=>refresh({action:"settings",[k]:Number(v)}));
    select(d,t("PC発の通知先","Push destination"),[["",t("登録が1台なら自動","Auto if only one")],["off",t("送らない","Off")],...data.devices.map(x=>[x.id,x.name+" · "+x.id.slice(-4)])],s.phone,v=>refresh({action:"settings",phone:v}));
    check(d,t("Home Assistant 在宅連携","Home Assistant presence"),"presence");
    if(s.presence){
      make(d,"p",(data.origin?data.origin+"/api/home-signal":t("LinkとTailscale HTTPSを有効にしてください","Enable Link and Tailscale HTTPS")));
      const key=field(d,t("連携用キー","Bearer token"),"password",s.haKey);
      key.readOnly=true;key.onclick=()=>key.select();
    }
  }
  function editor(){
    body.replaceChildren();
    const f=make(body,"form");
    const type=select(f,t("種類","Type"),[["timer",t("日時を指定","Reminder")],["release",t("GitHub 公開リリース","GitHub release")]],"timer");
    const title=field(f,t("頼みたいこと","Title"),"text");title.required=true;title.maxLength=160;
    const at=field(f,t("通知日時","When"),"datetime-local");
    const repo=field(f,"GitHub","text");repo.placeholder="owner/repository";
    const note=make(f,"small",t("PCの起動中、6時間ごとに30日間、次の正式版まで確認します。","Every 6 hours while PC is running, up to 30 days."));
    const condition=remote?null:field(f,t("関連する変更だけ（任意）","Filter changes (optional)"),"text");
    const delivery=select(f,t("知らせる時","Delivery"),when(),"now");
    type.onchange=()=>{
      at.parentElement.hidden=type.value!=="timer";at.required=!at.parentElement.hidden;
      if(condition)condition.parentElement.hidden=at.required;
      note.hidden=repo.parentElement.hidden=at.required;repo.required=!at.required;
    };
    type.onchange();
    const actions=make(f,"div","","follow-row");
    make(actions,"button",t("登録","Save")).type="submit";
    action(actions,t("戻る","Back"),()=>{editing=false;render()});
    f.onsubmit=async e=>{
      e.preventDefault();if(!editing)return;
      editing=false;selected="";
      await refresh({action:"add",kind:type.value,title:title.value,at:at.value?new Date(at.value).toISOString():"",repo:repo.value,condition:condition?.value,when:delivery.value});
      if(f.isConnected)editing=true;
    };
    title.focus();
  }
  button.onclick=()=>open();
  dialog.onclose=()=>{editing=false;selected="";body.replaceChildren()};
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh()});
  return {refresh:()=>refresh(),navigate,open,retry:()=>{if(!data && dialog.open)refresh()}};
};
