import {prepareSemifinal,validatePrepared,validateDraw,drawPerformanceOrder} from './semifinal-core.mjs?v=20261210-tier-desc-r1';
import {JUDGE_PANELS,RULE_VERSION} from './judge-panels.mjs?v=20261202-r4';
import {IMPORT_HEADERS,parseDelimited,recordsFromRows,recordsFromSheets,readFile,toCsv,download,publicRows,scoringPackage,downloadXlsx} from './semifinal-io.mjs?v=20261210-tier-desc-r1';

const STORAGE_KEY='lingshi-one-semifinal-seeded-v1';
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const num=v=>Number(v).toLocaleString('zh-CN',{maximumFractionDigits:6});
const icons={import:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M12 18v-6m-3 3 3-3 3 3"/>',shuffle:'<path d="m18 14 4 4-4 4m0-20 4 4-4 4M2 18h2.5c6 0 9-12 15-12H22M2 6h2.5c2.1 0 3.8 1.4 5.3 3.4M14.2 14.6c1.5 2 3.2 3.4 5.3 3.4H22"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',close:'<path d="m18 6-12 12M6 6l12 12"/>',download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',check:'<path d="m5 12 4 4L19 6"/>'};
const icon=name=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const table=(head,rows,label,extra='')=>`<div class="sf-table-wrap ${extra}"><table aria-label="${esc(label)}"><thead><tr>${head.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const blank=()=>({schema:RULE_VERSION,records:[],prepared:null,draw:null,locked:false,orderDrawn:false,completeConfirmed:false,history:[],revision:0});

function verify(state){
  if(!state||state.schema!==RULE_VERSION||!Array.isArray(state.records)||state.records.length>10000||typeof state.locked!=='boolean')throw Error('这不是有效的一对一复赛备份。');
  if(state.prepared){validatePrepared(state.prepared);if(JSON.stringify(state.records)!==JSON.stringify(state.prepared.sourceRecords))throw Error('备份的初赛成绩与种子记录不一致。');}
  if(typeof state.orderDrawn!=='boolean'||typeof state.completeConfirmed!=='boolean')throw Error('备份状态无效。');
  if(state.orderDrawn&&!state.draw)throw Error('备份缺少已抽取的出场顺序。');
  if(state.prepared&&!state.completeConfirmed)throw Error('备份尚未确认完整初赛成绩。');
  if(state.draw){if(!state.prepared)throw Error('备份缺少种子记录。');validateDraw(state.prepared,state.draw);if(state.orderDrawn!==state.draw.orderDrawn||state.locked!==!!state.draw.locked)throw Error('备份中的锁定或出场抽签状态不一致。');}
  if(state.locked&&(!state.draw||!state.orderDrawn))throw Error('锁定备份缺少正式分组或出场顺序。');
  return {...blank(),...state};
}

export async function mountSemifinal(host){
  let state=blank(),draft='',reasonDraft='',message='',problem='',busy=false,worker=null,disposed=false,invalidRaw='';
  let dialog=null,pendingImport=null,judgesOpen=false,returnFocus=null;
  try{const saved=localStorage.getItem(STORAGE_KEY);if(saved){invalidRaw=saved;state=verify(JSON.parse(saved));invalidRaw='';}}
  catch(error){problem=`已有复赛暂存未通过校验，未覆盖原数据。${error.message} 可从更多菜单下载原暂存后重新导入。`;}

  function save(){
    if(invalidRaw&&!confirm('已有复赛暂存未通过校验。可先下载原暂存备份；确认用当前工作区替换它？'))throw Error('原暂存已保留，可使用“下载原暂存”另存后再继续。');
    state.savedAt=new Date().toISOString();
    try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));invalidRaw='';}catch{throw Error('浏览器暂存空间不足。请立即下载备份，当前页面中的结果仍然保留。');}
  }
  function mutable(){if(state.locked)throw Error('结果已锁定。请先下载备份，再从更多菜单解锁。');}
  function archive(reason){if(state.draw)state.history=[{at:new Date().toISOString(),reason,prepared:state.prepared,draw:state.draw,orderDrawn:state.orderDrawn},...(state.history||[])].slice(0,10);}
  function acceptRecords(records,reason=''){
    mutable();if(state.draw&&!reason.trim())throw Error('请填写更换成绩的原因。');
    archive(reason.trim());state={...blank(),history:state.history,records,revision:state.revision+1};save();
    message=`已导入${records.length}条初赛成绩。`;pendingImport=null;dialog=null;reasonDraft='';
  }
  function stageRecords(records){
    mutable();
    if(state.draw){pendingImport=records;reasonDraft='';dialog='replace';}
    else acceptRecords(records);
  }
  function groupCounts(){return Array.from({length:10},(_,i)=>{const group=i+1,rows=state.records.filter(r=>Number(r.initialGroup)===group);return {group,total:rows.length,valid:rows.filter(r=>r.valid!==false).length};});}
  function menuItem(action,label,disabled=false){return `<button type="button" data-action="${action}" ${disabled?'disabled':''}>${label}</button>`;}
  function moreMenu(){
    return `<details class="sf-more" id="sf-more"><summary aria-label="更多操作" title="更多操作">${icon('more')}</summary><div class="sf-more-items">
      ${menuItem('paste','粘贴成绩',state.locked||busy)}${menuItem('template','下载导入模板')}
      ${menuItem('review','核对初赛成绩',!state.records.length)}${menuItem('seeds','查看种子明细',!state.prepared)}${menuItem('rules','分组与评分规则')}
      <hr>${menuItem('csv','导出全部名单 CSV',!state.locked)}${menuItem('xlsx','导出名单 Excel',!state.locked)}${menuItem('scoring','下载评分名单同步包',!state.locked)}${menuItem('print','打印评委用名单',!state.locked)}
      <hr>${menuItem('backup','下载复赛备份',!state.records.length)}${invalidRaw?menuItem('backup-invalid','下载原暂存'):''}${menuItem('choose-restore','恢复复赛备份')}${menuItem('history','查看抽签历史',!state.history?.length)}
      ${state.locked?menuItem('unlock','解锁修改'):menuItem('redraw','重新生成分组',!state.draw)}${menuItem('new','新建复赛抽签',!state.records.length)}
    </div></details>`;
  }
  function judgeTable(){
    return `<details class="sf-judges-disclosure" id="sf-judges" ${judgesOpen?'open':''}><summary>评委 <span>5组</span></summary><div class="sf-table-wrap"><table class="sf-judges-table" aria-label="一对一复赛固定评委"><thead><tr><th scope="col">组别</th><th scope="col">评委1</th><th scope="col">评委2</th><th scope="col">评委3</th></tr></thead><tbody>${Object.entries(JUDGE_PANELS).map(([group,judges])=>`<tr><th scope="row">${group}组</th>${judges.map(j=>`<td>${esc(j.name)}（${esc(j.subject)}）<span class="sf-judge-id">${esc(j.id)}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  }
  function resultView(){
    const d=state.draw;
    if(d)return `<section class="sf-results" aria-label="复赛分组与出场顺序"><div class="sf-results-head"><p>${state.locked?'已锁定':state.orderDrawn?'出场顺序已生成，请核对后锁定。':'分组已生成，确认后按档位倒序生成出场顺序。'}</p><button type="button" class="sf-text-button" data-action="draw-check">分组核对</button></div><div class="sf-groups">${d.groups.map(g=>`<article class="sf-group"><div class="sf-group-head"><h2>${esc(g.label)}组 <span>${g.members.length}人</span></h2><button type="button" class="sf-icon-button" data-action="group-csv" data-group="${g.label}" aria-label="导出${g.label}组评委用名单" title="导出${g.label}组名单" ${!state.locked?'disabled':''}>${icon('download')}</button></div>${table(['出场顺序','档位','编号','姓名','学科'],(state.orderDrawn?g.members:[...g.members].sort((a,b)=>b.tier-a.tier)).map(s=>[state.orderDrawn?s.drawOrder:'待确认',`第${s.tier}档`,s.number||s.id,s.name,s.subject||'']),`${g.label}组复赛名单`,'sf-members')}</article>`).join('')}</div></section>`;
    if(state.prepared)return `<section class="sf-results" aria-label="复赛选手与档位"><div class="sf-results-head"><p>${state.prepared.counts.qualifiers}名复赛选手，按档位倒序出场：大档位先出场，第1档最后。</p><button type="button" class="sf-text-button" data-action="review">核对成绩</button></div>${table(['档位','编号','姓名','学科'],[...state.prepared.seeds].sort((a,b)=>b.tier-a.tier||a.seedRank-b.seedRank).map(s=>[`第${s.tier}档`,s.number||s.id,s.name,s.subject||'']),'复赛选手档位名单','sf-qualified')}</section>`;
    if(!state.records.length)return '<section class="sf-results" aria-label="初赛成绩"><p class="sf-empty">暂无成绩</p></section>';
    const valid=state.records.filter(r=>r.valid!==false).length,groups=new Set(state.records.filter(r=>r.valid!==false).map(r=>r.initialGroup)).size;
    return `<section class="sf-results" aria-label="已导入选手"><div class="sf-results-head"><p>${valid}份有效成绩 · ${groups}个初赛组${valid<state.records.length?` · ${state.records.length-valid}份无效成绩`:''}</p><button type="button" class="sf-text-button" data-action="review">核对成绩</button></div>${table(['编号','姓名','学科','初赛组别','状态'],state.records.slice(0,300).map(r=>[r.number||r.id,r.name,r.subject||'',`第${r.initialGroup}组`,r.valid===false?'无效':'有效']),'已导入初赛选手名单','sf-roster')}${state.records.length>300?'<p class="sf-help">显示前300条；抽签计算包含全部记录，可在备份中查看完整成绩。</p>':''}</section>`;
  }
  function reviewBody(){
    const p=state.prepared,counts=groupCounts();
    return `<p class="sf-help">须包含10组全部有效参赛成绩，包括未晋级选手。缺席、弃赛或无效成绩不计入小组均分。</p>
      ${table(['初赛组','总人数','有效成绩',...(p?['小组均分','晋级人数']:[])],counts.map(g=>[`第${g.group}组`,g.total,g.valid,...(p?[num(p.groupMeans.find(m=>m.initialGroup===g.group)?.mean),p.qualifiers.filter(s=>s.initialGroup===g.group).length]:[])]),'全部10组初赛成绩核对')}
      <details class="sf-detail"><summary>查看每位选手成绩 <span>${state.records.length}人</span></summary>${table(['编号','姓名','初赛组','成绩','状态','学科'],state.records.slice(0,300).map(r=>[r.number||r.id,r.name,r.initialGroup,r.score,r.valid===false?'无效':'有效',r.subject]),'初赛成绩明细','sf-score-preview')}${state.records.length>300?'<p class="sf-help">预览前300条，计算包含全部记录。</p>':''}</details>
      ${!p?`<label class="sf-confirm"><input id="sf-complete" type="checkbox" ${state.completeConfirmed?'checked':''} ${busy?'disabled':''}>已核对：包含10个初赛小组的全部有效成绩，包含未晋级选手。</label>`:'<p class="sf-help">已完成完整成绩确认，种子积分仅用于分组。</p>'}`;
  }
  function dialogView(){
    if(!dialog)return '';
    let title='',body='',actions='',wide=false;
    if(dialog==='review'||dialog==='confirm'){
      title='核对初赛成绩';wide=true;body=reviewBody();
      actions=`<button type="button" data-action="close-dialog">${dialog==='confirm'?'取消':'关闭'}</button>${!state.draw?`<button type="button" class="primary" data-action="confirm-draw" ${state.locked||busy?'disabled':''}>${state.prepared?'分组抽签':'确认并分组'}</button>`:''}`;
    }
    if(dialog==='paste'){
      title='粘贴初赛成绩';wide=true;body=`<p class="sf-help">从飞书成绩汇总复制表头及完整成绩，也可使用导入模板的列顺序。</p><label class="sf-field" for="sf-paste">成绩内容</label><textarea id="sf-paste" rows="9" placeholder="选手编号&#9;姓名&#9;初赛组别&#9;初赛成绩&#9;成绩状态&#9;学科">${esc(draft)}</textarea>`;
      actions='<button type="button" data-action="close-dialog">取消</button><button type="button" class="primary" data-action="read-paste">读取成绩</button>';
    }
    if(dialog==='redraw'||dialog==='replace'){
      title=dialog==='redraw'?'重新生成分组':'更换初赛成绩';
      body=`<p class="sf-help">原分组和出场顺序会保留在复赛备份的历史中。</p><label class="sf-field" for="sf-redraw-reason">修改原因</label><input id="sf-redraw-reason" maxlength="200" value="${esc(reasonDraft)}" placeholder="填写本次修改原因">`;
      actions=`<button type="button" data-action="close-dialog">取消</button><button type="button" class="primary" data-action="${dialog==='redraw'?'confirm-redraw':'confirm-replace'}">${dialog==='redraw'?'重新分组':'确认更换'}</button>`;
    }
    if(dialog==='seeds'){
      title='主办方种子明细';wide=true;const p=state.prepared;
      body=`<p class="sf-help">${p.counts.qualifiers}人晋级${p.counts.extraQualifiers?`，同分扩额${p.counts.extraQualifiers}人`:''}，${p.tiers.length}个档位。此明细仅供主办方核对，不向评委分发。</p>${table(['种子编号','档位','编号','姓名','初赛组','初赛成绩','组内名次','种子积分'],p.seeds.map(s=>[s.seedRank,s.tier,s.number||s.id,s.name,s.initialGroup,s.score,s.initialRank,num(s.seedPoints)]),'主办方种子分档明细')}`;
      actions='<button type="button" data-action="audit">下载种子核对表</button><button type="button" data-action="close-dialog">关闭</button>';
    }
    if(dialog==='draw-check'){
      title='分组核对';const a=state.draw.audit;
      body=`<p>${a.strictOriginAvoidance?'同一初赛组的晋级选手已分散到不同复赛组。':`同组回避无法全部实现，已按最少重复人数分散：${a.duplicateAssignments}人。`}</p><p>${a.normalThirty?`五组种子序号和极差为${a.seedRankSumSpread}，符合不超过10的要求。`:`各组人数相差不超过1人，平均种子序号差为${num(a.meanSeedRankSpread)}。`}</p><p class="sf-help">分组随机确定，出场按档位倒序生成，种子积分不计入复赛评分。</p>`;
    }
    if(dialog==='history'){
      title='抽签历史';wide=true;body=`<p class="sf-help">保留最近10次更换前的结果。完整历史与名单可随复赛备份下载。</p>${table(['时间','修改原因','人数','出场顺序'],(state.history||[]).map(h=>[new Date(h.at).toLocaleString('zh-CN'),h.reason,h.draw?.groups?.reduce((n,g)=>n+g.members.length,0)||'',h.orderDrawn?'已抽取':'未抽取']),'复赛抽签历史')}`;
      actions='<button type="button" data-action="backup">下载复赛备份</button><button type="button" data-action="close-dialog">关闭</button>';
    }
    if(dialog==='rules'){
      title='一对一复赛规则';wide=true;
      body='<div class="sf-rule-copy"><p>初赛10组，每组前3名晋级；晋级边界出现同分时，同分选手全部晋级。</p><p>种子积分＝初赛成绩－所在初赛小组全体有效参赛选手的平均成绩。积分降序排列；同分先比较初赛组内名次，仍同分按姓名拼音顺序定序。种子积分仅用于分组，不计入复赛成绩。</p><p>每5名种子为一档，常规30人共六档。固定A、B、C、D、E五组，每个完整档位向各组各分配1人；同一初赛组的选手尽量回避。30人时，各组种子序号和的极差不超过10。</p><p>同分扩额时继续每5人一档，各组人数差不超过1，并尽可能缩小平均种子序号差距。在满足约束的方案中随机确定分组，各组出场按档位倒序：大档位先出场，第1档最后。31人产生第7档，所在组由第7档先出场。</p><p>复赛取本组3位评委本轮含AI加分总分的平均。初赛成绩和种子积分不带入复赛评分。评委用名单与评分同步包显示档位，不包含初赛成绩或种子积分。</p></div>';
    }
    return `<dialog class="sf-dialog ${wide?'sf-dialog-wide':''}" aria-labelledby="sf-dialog-title"><div class="sf-dialog-head"><h2 id="sf-dialog-title">${title}</h2><button type="button" class="sf-icon-button" data-action="close-dialog" aria-label="关闭对话框">${icon('close')}</button></div>${problem?`<div class="sf-alert sf-error" role="alert">${esc(problem)}</div>`:''}${body}<div class="sf-dialog-actions">${actions||'<button type="button" data-action="close-dialog">关闭</button>'}</div></dialog>`;
  }
  function render(){
    if(disposed)return;
    const d=state.draw,actionLabel=state.locked?'已锁定':state.orderDrawn?'锁定结果':d?'生成出场顺序':'分组抽签';
    const count=state.prepared?`${state.prepared.counts.qualifiers}人晋级`:`${state.records.length}人`;
    host.innerHTML=`<header class="sf-site-head"><img src="./lingshi-logo.png" alt="领世研习所" width="172" height="40"></header><main class="sf-app" aria-busy="${busy}">
      <div class="sf-heading"><h1>教师技能大赛抽签</h1><span class="sf-round-count">${count}</span></div>
      <div class="sf-toolbar"><div class="sf-round-field" aria-label="当前轮次">复赛·一对一</div><button type="button" data-action="choose-import" class="primary" ${state.locked||busy?'disabled':''}>${icon('import')}导入成绩</button><button type="button" data-action="advance" ${!state.records.length||state.locked||busy?'disabled':''}>${icon(state.orderDrawn?'check':'shuffle')}${actionLabel}</button>${moreMenu()}</div>
      <input id="sf-import" type="file" accept=".xlsx,.csv,.tsv,.txt,.json" aria-label="导入一对一初赛完整成绩" hidden ${state.locked||busy?'disabled':''}><input id="sf-restore" type="file" accept=".json" aria-label="恢复一对一复赛备份" hidden ${busy?'disabled':''}>
      ${problem&&!dialog?`<div class="sf-alert sf-error" role="alert">${esc(problem)}</div>`:''}${message?`<div class="sf-notice" role="status">${esc(message)}<button type="button" class="sf-icon-button" data-action="dismiss-message" aria-label="关闭提示">${icon('close')}</button></div>`:''}
      ${busy?'<div class="sf-processing" role="status">正在处理，请稍候…</div>':''}${resultView()}${judgeTable()}${dialogView()}</main>`;
    if(dialog){const modal=host.querySelector('.sf-dialog');modal.showModal();modal.addEventListener('cancel',event=>{event.preventDefault();closeDialog();},{once:true});}
  }
  function closeDialog(){dialog=null;pendingImport=null;problem='';render();if(returnFocus)host.querySelector(`[data-action="${returnFocus}"]`)?.focus();returnFocus=null;}
  async function drawInWorker(prepared){
    return new Promise((resolve,reject)=>{
      worker=new Worker(new URL('./semifinal-worker.mjs?v=20261210-tier-desc-r1',import.meta.url),{type:'module'});
      const timer=setTimeout(()=>{worker?.terminate();worker=null;reject(Error('本次分组计算超时，未生成结果。请检查成绩后重试。'));},45000);
      worker.onmessage=e=>{clearTimeout(timer);worker.terminate();worker=null;e.data.ok?resolve(e.data.result):reject(Error(e.data.error));};
      worker.onerror=()=>{clearTimeout(timer);worker.terminate();worker=null;reject(Error('分组计算未能完成，请刷新后重试。'));};
      worker.postMessage({prepared});
    });
  }
  async function generate(reason=''){
    mutable();
    if(state.draw&&!reason.trim())throw Error('请填写重新抽签的原因。');
    if(!state.prepared){
      if(!state.completeConfirmed)throw Error('请先确认包含全部10组初赛有效成绩，不能只导入晋级名单。');
      const prepared=prepareSemifinal(state.records);state.prepared=prepared;state.records=prepared.sourceRecords;state.revision++;save();
    }
    const prepared=state.prepared,revision=state.revision;dialog=null;busy=true;render();
    const result=await drawInWorker(prepared);
    if(disposed||state.prepared!==prepared||state.revision!==revision)throw Error('成绩记录已改变，本次分组未保存。');
    archive(reason.trim());state.draw=result;state.orderDrawn=false;state.revision++;save();reasonDraft='';
    message='已生成分组，请核对后按档位倒序生成出场顺序。';
  }
  async function action(event){
    const button=event.target.closest('[data-action]');if(!button||button.disabled||busy)return;
    const type=button.dataset.action;
    // Keep the input in the DOM until its native picker emits change.
    if(type==='choose-import'||type==='choose-restore'){
      try{if(type==='choose-import')mutable();host.querySelector('#sf-more')?.removeAttribute('open');host.querySelector(type==='choose-import'?'#sf-import':'#sf-restore').click();}catch(error){problem=error.message;render();}return;
    }
    if(type==='close-dialog'){closeDialog();return;}
    problem='';message='';if(!dialog)returnFocus=type;
    try{
      if(type==='dismiss-message')message='';
      if(['paste','review','seeds','rules','history','draw-check'].includes(type)){
        if(type==='paste')mutable();if(type==='review'&&!state.records.length)throw Error('请先导入初赛成绩。');if(type==='seeds'&&!state.prepared)throw Error('尚未计算种子。');if(type==='draw-check'&&!state.draw)throw Error('尚未生成分组。');dialog=type;
      }
      if(type==='template')download('一对一初赛完整成绩导入模板.csv',toCsv([IMPORT_HEADERS]),'text/csv;charset=utf-8');
      if(type==='backup')download('一对一复赛抽签备份.json',JSON.stringify(state,null,2));
      if(type==='backup-invalid')download('一对一复赛未通过校验的原暂存.json',invalidRaw);
      if(type==='new'){
        if(state.records.length&&!confirm('新建将清空当前复赛工作区。请先下载备份，确认继续？'))return;
        state=blank();draft='';dialog=null;pendingImport=null;save();message='已新建复赛抽签。';
      }
      if(type==='read-paste'){mutable();draft=host.querySelector('#sf-paste').value;stageRecords(recordsFromRows(parseDelimited(draft)));}
      if(type==='confirm-replace'){mutable();if(!pendingImport)throw Error('待导入成绩已失效，请重新选择文件。');acceptRecords(pendingImport,reasonDraft);}
      if(type==='advance'){
        mutable();
        if(!state.draw){if(!state.prepared)dialog='confirm';else await generate();}
        else if(!state.orderDrawn){state.draw=drawPerformanceOrder(state.draw);state.orderDrawn=true;state.revision++;save();message='已按档位倒序生成出场顺序，请核对后锁定。';}
        else {validateDraw(state.prepared,state.draw,{allowUnordered:false});state.draw.locked=true;state.locked=true;save();message='结果已锁定，可从更多菜单导出名单或下载评分同步包。';}
      }
      if(type==='confirm-draw'){mutable();if(!state.prepared&&!state.completeConfirmed)throw Error('请先勾选确认已包含全部10组有效成绩，包含未晋级选手。');await generate();}
      if(type==='redraw'){mutable();if(!state.draw)throw Error('尚未生成分组。');reasonDraft='';dialog='redraw';}
      if(type==='confirm-redraw')await generate(reasonDraft);
      if(type==='unlock'){
        if(!confirm('解锁后可修改复赛结果，请先下载备份。确认解锁？'))return;
        state.draw.locked=false;state.locked=false;save();message='已解锁；重新分组或更换成绩时需填写原因。';
      }
      if(['csv','group-csv','xlsx','scoring','print'].includes(type)&&!state.locked)throw Error('请先确认并锁定复赛结果。');
      if(type==='csv'||type==='group-csv')download(`一对一复赛${button.dataset.group||'全部分组'}评委用名单.csv`,toCsv(publicRows(state.draw,button.dataset.group)),'text/csv;charset=utf-8');
      if(type==='xlsx')await downloadXlsx(state.draw);
      if(type==='scoring')download('一对一复赛评分名单同步包.json',JSON.stringify(scoringPackage(state.draw),null,2));
      if(type==='print'){host.classList.add('sf-print');try{window.print();}finally{host.classList.remove('sf-print');}}
      if(type==='audit')download('主办方专用_初赛种子核对.csv',toCsv([['种子编号','档位','编号','姓名','初赛组','初赛成绩','组内名次','小组均分','种子积分'],...state.prepared.seeds.map(s=>[s.seedRank,s.tier,s.number||s.id,s.name,s.initialGroup,s.score,s.initialRank,s.groupMean,s.seedPoints])]),'text/csv;charset=utf-8');
    }catch(error){problem=error.message;}finally{busy=false;render();}
  }
  async function change(event){
    if(!['sf-import','sf-restore','sf-complete'].includes(event.target.id))return;
    if(busy){problem='正在处理，请完成后再更换或恢复名单。';render();return;}
    if(event.target.id==='sf-complete'){
      if(state.prepared||state.locked){problem='成绩已确认，不能直接修改确认状态。';render();}
      else state.completeConfirmed=event.target.checked;
      return;
    }
    try{
      const file=event.target.files?.[0];if(!file)return;
      if(event.target.id==='sf-import'){
        mutable();const revision=state.revision;busy=true;problem='';message='';render();
        const sheets=await readFile(file);if(disposed||state.revision!==revision)return;
        const imported=recordsFromSheets(sheets);stageRecords(imported.records);
        if(imported.filteredRows)message+=` 已排除${imported.filteredRows}条其他业务或轮次记录。`;
      }
      if(event.target.id==='sf-restore'){
        if(file.size>15*1024*1024)throw Error('备份超过15 MB。');
        const revision=state.revision;busy=true;render();const restored=verify(JSON.parse(await file.text()));if(disposed||state.revision!==revision)return;
        if(state.records.length&&!confirm('恢复将替换当前复赛工作区，请先下载当前备份。确认恢复？'))return;
        state=restored;dialog=null;pendingImport=null;save();message='复赛备份已校验并恢复。';problem='';
      }
    }catch(error){problem=error.message;}finally{busy=false;render();}
  }
  function input(event){if(event.target.id==='sf-paste')draft=event.target.value;if(event.target.id==='sf-redraw-reason')reasonDraft=event.target.value;}
  function toggle(event){if(event.target.id==='sf-judges')judgesOpen=event.target.open;}
  function outsideClick(event){if(!host.contains(event.target)||!event.target.closest('#sf-more'))host.querySelector('#sf-more')?.removeAttribute('open');}
  host.addEventListener('click',action);host.addEventListener('change',change);host.addEventListener('input',input);host.addEventListener('toggle',toggle,true);document.addEventListener('click',outsideClick);render();
  return ()=>{disposed=true;worker?.terminate();host.removeEventListener('click',action);host.removeEventListener('change',change);host.removeEventListener('input',input);host.removeEventListener('toggle',toggle,true);document.removeEventListener('click',outsideClick);};
}
