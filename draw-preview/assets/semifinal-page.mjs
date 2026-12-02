import {prepareSemifinal,validatePrepared,validateDraw,drawPerformanceOrder} from './semifinal-core.mjs';
import {JUDGE_PANELS,RULE_VERSION} from './judge-panels.mjs';
import {IMPORT_HEADERS,parseDelimited,recordsFromRows,readFile,toCsv,download,publicRows,scoringPackage,downloadXlsx} from './semifinal-io.mjs';

const STORAGE_KEY='lingshi-one-semifinal-seeded-v1';
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const num=v=>Number(v).toLocaleString('zh-CN',{maximumFractionDigits:6});
const table=(head,rows,label)=>`<div class="sf-table-wrap"><table aria-label="${esc(label)}"><thead><tr>${head.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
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
  let state=blank(),draft='',message='',problem='',busy=false,worksheets=[],selectedSheet=0,worker=null,disposed=false,invalidRaw='';
  try{const saved=localStorage.getItem(STORAGE_KEY);if(saved){invalidRaw=saved;state=verify(JSON.parse(saved));invalidRaw='';}}
  catch(error){problem=`已有复赛暂存未通过校验，未覆盖原数据。${error.message} 可先备份原暂存再重新导入。`;}
  function save(){if(invalidRaw&&!confirm('已有复赛暂存未通过校验。可先下载原暂存备份；确认用当前工作区替换它？'))throw Error('原暂存已保留，可使用“下载原暂存”另存后再继续。');state.savedAt=new Date().toISOString();try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));invalidRaw='';}catch{throw Error('浏览器暂存空间不足。请立即下载备份，当前页面中的结果仍然保留。');}}
  const hasResult=()=>!!state.draw;
  function archive(reason){if(state.draw)state.history=[{at:new Date().toISOString(),reason,prepared:state.prepared,draw:state.draw,orderDrawn:state.orderDrawn},...(state.history||[])].slice(0,10);}
  function mutable(){if(state.locked)throw Error('结果已锁定。请先下载备份，再确认解锁。');}
  function reasonForChange(){if(!hasResult())return '';const reason=host.querySelector('#sf-redraw-reason')?.value.trim();if(!reason)throw Error('请先填写重新抽签或更换成绩的原因。');return reason;}
  function inputRows(rows){mutable();const records=recordsFromRows(rows);const reason=reasonForChange();archive(reason);state={...blank(),history:state.history,records,revision:state.revision+1};save();message=`已读取${records.length}名初赛参赛选手，请核对有效状态和成绩。`;worksheets=[];}
  function controls(){return `<div class="sf-toolbar"><button data-action="template">下载成绩模板</button><button data-action="backup" ${!state.records.length?'disabled':''}>下载复赛备份</button>${invalidRaw?'<button data-action="backup-invalid">下载原暂存</button>':''}<label class="sf-file-button">恢复复赛备份<input id="sf-restore" type="file" accept=".json" aria-label="恢复一对一复赛备份" ${busy?'disabled':''}></label><button data-action="new" ${!state.records.length?'disabled':''}>新建复赛抽签</button></div>`;}
  function render(){
    if(disposed)return;
    const p=state.prepared,d=state.draw,locked=state.locked;
    const groupRows=p?.groupMeans.map(g=>[`第${g.initialGroup}组`,g.validCount,num(g.mean),p.qualifiers.filter(s=>s.initialGroup===g.initialGroup).length])||[];
    host.innerHTML=`<main class="sf-app" aria-busy="${busy}">
      <header class="sf-header"><div><h1>一对一复赛分档抽签</h1><p>完整初赛成绩计算种子积分，分档落位 A–E 组，再独立抽取组内出场顺序。</p></div><img src="./lingshi-logo.png" alt="领世研习所" width="104" height="56"></header>
      ${controls()}
      ${problem?`<div class="sf-alert sf-error" role="alert">${esc(problem)}</div>`:''}${message?`<div class="sf-alert sf-success" role="status">${esc(message)}</div>`:''}
      ${busy?'<div class="sf-processing" role="status">正在查找符合约束的分组方案，请稍候…</div>':''}
      <ol class="sf-steps" aria-label="复赛抽签流程"><li class="${!p?'sf-current':''}">录入初赛成绩</li><li class="${p&&!d?'sf-current':''}">核对种子分档</li><li class="${d?'sf-current':''}">分组与出场顺序</li></ol>
      <section class="sf-section"><div class="sf-section-head"><h2>完整初赛成绩</h2><span>${state.records.length?`${state.records.length}条记录${p?`，${p.counts.valid}份有效成绩`:''}`:'尚未导入'}</span></div>
        <p class="sf-help">每名选手一行，须包含10组的全部有效参赛成绩，包含未晋级选手。缺席、弃赛或无效成绩标记为“无效”，不计入小组均分。</p>
        <div class="sf-input-grid"><div><label class="sf-file-zone">导入 Excel / CSV<input id="sf-import" type="file" accept=".xlsx,.csv,.tsv,.txt" ${locked||busy?'disabled':''} aria-label="导入完整初赛成绩"></label>
        ${worksheets.length?`<label class="sf-field">选择成绩工作表<select id="sf-sheet">${worksheets.map((s,i)=>`<option value="${i}" ${i===selectedSheet?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label><button data-action="read-sheet" class="primary">读取此表</button>`:''}
        <p class="sf-help">必需列：姓名、初赛组别、初赛成绩。推荐保留选手编号、成绩状态和学科。</p></div>
        <div><label class="sf-field" for="sf-paste">或从表格复制后粘贴</label><textarea id="sf-paste" rows="5" placeholder="选手编号&#9;姓名&#9;初赛组别&#9;初赛成绩&#9;成绩状态&#9;学科" ${locked||busy?'disabled':''}>${esc(draft)}</textarea><button data-action="read-paste" ${locked||busy?'disabled':''}>读取粘贴内容</button></div></div>
        ${d&&!locked?'<label class="sf-field">重新抽签或更换成绩的原因<input id="sf-redraw-reason" maxlength="200" placeholder="填写原因后，原结果会保留在复赛备份中"></label>':''}
        ${state.records.length?`<details ${!p?'open':''}><summary>已读取的初赛成绩</summary>${table(['编号','姓名','初赛组别','成绩','状态','学科'],state.records.slice(0,300).map(r=>[r.number||r.id,r.name,r.initialGroup,r.score,r.valid?'有效':'无效',r.subject]),'完整初赛成绩预览')}${state.records.length>300?'<p>预览前300条，计算包含全部记录。</p>':''}</details>
        <label class="sf-confirm"><input id="sf-complete" type="checkbox" ${state.completeConfirmed?'checked':''} ${locked||busy||p?'disabled':''}>已核对：这包含10个初赛小组的全部有效成绩，包含未晋级选手。</label>
        <button data-action="prepare" class="primary" ${locked||busy?'disabled':''}>核对成绩并计算种子</button>`:''}
      </section>
      ${p?`<section class="sf-section"><div class="sf-section-head"><h2>种子分档核对</h2><span>${p.counts.qualifiers}人晋级${p.counts.extraQualifiers?`，同分扩额${p.counts.extraQualifiers}人`:''}，${p.tiers.length}个档位</span></div>
      <p class="sf-help">种子积分＝初赛成绩－所在初赛组全部有效选手的平均成绩。积分相同先比较组内名次，仍相同则随机确定种子顺序。种子积分不计入复赛成绩。</p>
      ${table(['初赛小组','有效人数','组平均成绩','晋级人数'],groupRows,'初赛小组均分与晋级核对')}
      <details><summary>主办方种子明细（不向评委分发）</summary>${table(['种子编号','档位','姓名','初赛组','初赛成绩','组内名次','种子积分'],p.seeds.map(s=>[s.seedRank,`第${s.tier}档`,s.name,`第${s.initialGroup}组`,num(s.score),s.initialRank,num(s.seedPoints)]),'主办方种子分档明细')}<button data-action="audit">下载主办方种子核对表</button></details>
      <div class="sf-actions"><button data-action="draw" class="primary" ${locked||busy?'disabled':''}>${d?'重新生成分组':'生成 A–E 组分组方案'}</button><span class="sf-help">每个完整档位每组1人；30人时种子序号和极差不超过10。</span></div></section>`:''}
      ${d?`<section class="sf-section"><div class="sf-section-head"><h2>复赛分组${state.orderDrawn?'与出场顺序':''}</h2><strong class="sf-state">${locked?'已锁定':state.orderDrawn?'顺序已抽取，待锁定':'分组待确认'}</strong></div>
        <p class="sf-help">${d.audit.strictOriginAvoidance?'已实现同一初赛组晋级选手分散到不同复赛组。':`同组回避无法全部实现，已按最少重复人数分散：${d.audit.duplicateAssignments}人。`}${d.audit.normalThirty?` 五组种子序号和极差为${d.audit.seedRankSumSpread}。`:` 各组人数相差不超过1人，平均种子序号差为${num(d.audit.meanSeedRankSpread)}。`}</p>
        ${!state.orderDrawn?`<div class="sf-actions"><button data-action="order" class="primary" ${busy?'disabled':''}>确认分组并抽取各组出场顺序</button><span class="sf-help">五组分别独立抽签，分组成员保持不变。</span></div>`:''}
        <div class="sf-groups">${d.groups.map(g=>`<article class="sf-group"><div class="sf-section-head"><h3>${esc(g.label)}组</h3><span>${g.members.length}人</span></div><p class="sf-judges">${JUDGE_PANELS[g.label].map(j=>`${esc(j.name)}·${esc(j.subject)} <span>${esc(j.id)}</span>`).join('<br>')}</p>${table([state.orderDrawn?'出场顺序':'状态','编号','姓名','学科'],g.members.map((s,i)=>[state.orderDrawn?i+1:'待抽',s.number||s.id,s.name,s.subject||'']),`${g.label}组复赛名单`)}${state.orderDrawn?`<button data-action="group-csv" data-group="${g.label}" ${!locked?'disabled':''}>导出${g.label}组评委用名单</button>`:''}</article>`).join('')}</div>
        ${state.orderDrawn?`<div class="sf-actions"><button data-action="lock" class="primary" ${locked?'disabled':''}>确认并锁定结果</button>${locked?'<button data-action="unlock">解锁修改</button>':''}<button data-action="csv" ${!locked?'disabled':''}>导出全部分组 CSV</button><button data-action="xlsx" ${!locked?'disabled':''}>导出 Excel</button><button data-action="scoring" ${!locked?'disabled':''}>下载评分名单同步包</button><button data-action="print" ${!locked?'disabled':''}>打印评委用名单</button></div><p class="sf-help">评委用导出和评分名单同步包仅包含复赛名单、顺序与评委，不含初赛成绩、组内名次或种子信息。</p>`:''}
      </section>`:''}
      <details class="sf-rules"><summary>查看本轮分组规则</summary><p>初赛10组，每组前3名及晋级边界全部同分选手晋级。每5名种子为一档，固定A–E五组；各完整档每组1人，不完整档分散落位。同初赛组尽量回避，优先做到零重复；不能全部回避时使用最少重复分配。30人时，各组种子序号和极差不超过10；扩额后各组人数差不超过1，并尽可能缩小平均种子序号差距。在符合条件的方案中随机确定分组，然后五组独立抽出场顺序。</p><p>复赛成绩单独计算，取本组3位评委本轮含AI加分总分的平均。初赛成绩和种子积分不带入复赛评分。</p></details>
    </main>`;
  }
  async function drawInWorker(prepared){
    return new Promise((resolve,reject)=>{
      worker=new Worker(new URL('./semifinal-worker.mjs',import.meta.url),{type:'module'});
      const timer=setTimeout(()=>{worker?.terminate();worker=null;reject(Error('本次分组计算超时，未生成结果。请检查成绩后重试。'));},45000);
      worker.onmessage=e=>{clearTimeout(timer);worker.terminate();worker=null;e.data.ok?resolve(e.data.result):reject(Error(e.data.error));};
      worker.onerror=()=>{clearTimeout(timer);worker.terminate();worker=null;reject(Error('分组计算未能完成，请刷新后重试。'));};
      worker.postMessage({prepared});
    });
  }
  async function action(event){
    const button=event.target.closest('[data-action]');if(!button||button.disabled||busy)return;
    const type=button.dataset.action;problem='';message='';
    try{
      if(type==='template')download('一对一初赛完整成绩导入模板.csv',toCsv([IMPORT_HEADERS]),'text/csv;charset=utf-8');
      if(type==='backup')download('一对一复赛抽签备份.json',JSON.stringify(state,null,2));
      if(type==='backup-invalid')download('一对一复赛未通过校验的原暂存.json',invalidRaw);
      if(type==='new'){if(state.records.length&&!confirm('新建将清空当前复赛工作区。请先下载备份，确认继续？'))return;state=blank();draft='';worksheets=[];save();message='已新建独立复赛抽签。';}
      if(type==='read-paste'){draft=host.querySelector('#sf-paste').value;inputRows(parseDelimited(draft));}
      if(type==='read-sheet')inputRows(worksheets[selectedSheet].rows);
      if(type==='prepare'){
        mutable();if(!host.querySelector('#sf-complete').checked)throw Error('请先确认已包含全部初赛有效成绩，而非仅晋级名单。');
        const reason=reasonForChange();archive(reason);state.prepared=prepareSemifinal(state.records);state.records=state.prepared.sourceRecords;state.draw=null;state.orderDrawn=false;state.completeConfirmed=true;state.revision++;save();message='种子积分和晋级边界已核对，种子同分顺序已记录。';
      }
      if(type==='draw'){
        mutable();const reason=reasonForChange(),prepared=state.prepared,revision=state.revision;busy=true;render();const result=await drawInWorker(prepared);if(disposed||state.prepared!==prepared||state.revision!==revision)throw Error('成绩记录已改变，本次分组未保存。');archive(reason);state.draw=result;state.orderDrawn=false;state.revision++;save();message='已生成符合约束的分组。请确认分组后独立抽取各组出场顺序。';
      }
      if(type==='order'){mutable();state.draw=drawPerformanceOrder(state.draw);state.orderDrawn=true;state.revision++;save();message='五组出场顺序已分别抽取，请核对并锁定。';}
      if(type==='lock'){validateDraw(state.prepared,state.draw,{allowUnordered:false});state.draw.locked=true;state.locked=true;save();message='本轮结果已锁定，可以导出评委用名单和评分名单同步包。';}
      if(type==='unlock'){if(!confirm('解锁后可修改复赛结果，请先下载备份。确认解锁？'))return;state.draw.locked=false;state.locked=false;save();message='已解锁；再次抽签或更换成绩需填写原因。';}
      if(['csv','group-csv','xlsx','scoring','print'].includes(type)&&!state.locked)throw Error('请先确认并锁定复赛结果。');
      if(type==='csv'||type==='group-csv')download(`一对一复赛${button.dataset.group||'全部分组'}评委用名单.csv`,toCsv(publicRows(state.draw,button.dataset.group)),'text/csv;charset=utf-8');
      if(type==='xlsx')await downloadXlsx(state.draw);
      if(type==='scoring')download('一对一复赛评分名单同步包.json',JSON.stringify(scoringPackage(state.draw),null,2));
      if(type==='print'){host.classList.add('sf-print');window.print();host.classList.remove('sf-print');}
      if(type==='audit')download('主办方专用_初赛种子核对.csv',toCsv([['种子编号','档位','编号','姓名','初赛组','初赛成绩','组内名次','小组均分','种子积分'],...state.prepared.seeds.map(s=>[s.seedRank,s.tier,s.number||s.id,s.name,s.initialGroup,s.score,s.initialRank,s.groupMean,s.seedPoints])]),'text/csv;charset=utf-8');
    }catch(error){problem=error.message;}finally{busy=false;render();}
  }
  async function change(event){
    try{
      if(busy)throw Error('正在计算分组，请完成后再更换或恢复名单。');
      if(event.target.id==='sf-sheet'){selectedSheet=Number(event.target.value);return;}
      if(event.target.id==='sf-complete'){state.completeConfirmed=event.target.checked;return;}
      if(event.target.id==='sf-import'&&event.target.files[0]){mutable();worksheets=await readFile(event.target.files[0]);selectedSheet=Math.max(0,worksheets.findIndex(s=>/初赛.*成绩|成绩汇总/.test(s.name)));message='请选择完整初赛最终成绩所在的工作表。';problem='';render();}
      if(event.target.id==='sf-restore'&&event.target.files[0]){const file=event.target.files[0];if(file.size>15*1024*1024)throw Error('备份超过15 MB。');const restored=verify(JSON.parse(await file.text()));if(state.records.length&&!confirm('恢复将替换当前复赛工作区，请先下载当前备份。确认恢复？'))return;state=restored;save();message='复赛备份已校验并恢复。';problem='';render();}
    }catch(error){problem=error.message;render();}
  }
  function input(event){if(event.target.id==='sf-paste')draft=event.target.value;}
  host.addEventListener('click',action);host.addEventListener('change',change);host.addEventListener('input',input);render();
  return ()=>{disposed=true;worker?.terminate();host.removeEventListener('click',action);host.removeEventListener('change',change);host.removeEventListener('input',input);};
}
