import {JUDGE_PANELS,RULE_VERSION} from './judge-panels.mjs?v=20261202-r4';
import {validateDraw} from './semifinal-core.mjs?v=20261210-tier-desc-r1';

export const IMPORT_HEADERS=['选手编号','姓名','初赛组别','初赛成绩','成绩状态','学科'];
const aliases={
  id:['选手编号','参赛编号','编号','id'], name:['姓名','选手姓名','参赛教师','教师姓名','name'],
  initialGroup:['初赛组别','初赛小组','初赛组','所在初赛小组','比赛组别','组别','initialgroup'],
  score:['初赛最终成绩','初赛成绩','初赛平均分','最终成绩','最终平均分','平均分','成绩','score'],
  valid:['评分状态','成绩状态','有效状态','状态','是否有效','有效','valid'], subject:['学科','任教学科','科目','subject'],
  business:['业务线','所属类别','所属部门','类别','部门','category','business'],
  school:['学校','所在学校','校区','学校名称','school'],
  stage:['比赛轮次','轮次','比赛阶段','stage'], expected:['应收评分数'],received:['实收有效评分数','有效评分份数'],duplicates:['重复评分数'],
};
const text=v=>String(v??'').trim();
const header=v=>text(v).normalize('NFKC').replace(/\s+/g,'').toLowerCase();
const FINAL_HEADERS=new Set(['初赛最终成绩','初赛成绩','初赛平均分','最终成绩','最终平均分']);
const RAW_HEADER=/评委(?:编号|总分|姓名)|评分记录|基础评分|满分\d+分|AI应用与教学实效/;
const RAW_IDENTITY_HEADERS=new Set(['评委编号','本组评委编号','初赛本组评委','评分记录','记录状态','同评委记录数']);
function columns(rows){
  const headers=(rows[0]||[]).map(header);
  const positions=Object.fromEntries(Object.entries(aliases).map(([key,names])=>[key,names.map(name=>headers.indexOf(header(name))).find(index=>index>=0)??-1]));
  const feishu=headers.includes('最终成绩')&&headers.includes('比赛组别')&&(headers.includes('比赛轮次')||headers.includes('业务线'));
  if(feishu)positions.score=headers.indexOf('最终成绩');
  for(const [field,index]of Object.entries(positions))if(index>=0&&headers.indexOf(headers[index],index+1)>=0)throw Error(`表头“${rows[0][index]}”重复，请保留一列${field==='score'?'最终初赛成绩':'对应信息'}。`);
  return {headers,positions,feishu};
}
function oneBusiness(value){return /^(?:一对一(?:托管)?|1v1)$/i.test(text(value).normalize('NFKC').replace(/\s+/g,''));}
function initialGroup(value,row){
  const compact=text(value).normalize('NFKC').replace(/\s+/g,'');
  const match=/^(?:(?:一对一(?:托管)?|1v1)[·・:：/\-]?)?(?:第)?(10|0?[1-9])(?:组)?$/i.exec(compact);
  if(!match)throw Error(`第${row}行初赛组别“${text(value)}”无效。须为一对一第1—10组，可使用“一对一·第1组”。`);
  return Number(match[1]);
}
export function parseDelimited(input){
  const source=String(input).replace(/^\uFEFF/,'');
  const candidates=['\t',',','，',';'],counts=new Map(candidates.map(c=>[c,0]));
  let inQuotedHeader=false;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==='"'){if(inQuotedHeader&&source[i+1]==='"'){i++;continue;}inQuotedHeader=!inQuotedHeader;}
    else if(!inQuotedHeader&&(c==='\r'||c==='\n'))break;
    else if(!inQuotedHeader&&counts.has(c))counts.set(c,counts.get(c)+1);
  }
  const delimiter=candidates.reduce((best,c)=>counts.get(c)>counts.get(best)?c:best,candidates[0]);
  const rows=[];let row=[],value='',quoted=false,closed=false;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(closed&&!quoted&&c!==delimiter&&c!=='\r'&&c!=='\n'){if(c===' ')continue;throw Error('引号闭合后出现额外字符，请检查 CSV 格式。');}
    if(c==='"'){
      if(quoted&&source[i+1]==='"'){value+='"';i++;}
      else if(quoted){quoted=false;closed=true;}
      else if(value==='')quoted=true;
      else throw Error('未加引号的字段中出现双引号，请检查 CSV 格式。');
    }
    else if(c===delimiter&&!quoted){row.push(value);value='';closed=false;}
    else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&source[i+1]==='\n')i++;row.push(value);rows.push(row);row=[];value='';closed=false;}
    else value+=c;
  }
  if(quoted)throw Error('引号未闭合，请检查粘贴内容或 CSV。');
  row.push(value);rows.push(row);return rows.filter(r=>r.some(v=>text(v)));
}
export function recordsFromRows(rows,{rosterRows=[],allowEmpty=false}={}){
  if(!Array.isArray(rows)||rows.length<2)throw Error('请提供表头和完整的初赛成绩，每名选手一行。');
  const {headers,positions,feishu}=columns(rows);
  if(headers.some(h=>RAW_IDENTITY_HEADERS.has(h)))throw Error('这是逐评委的个人评分明细，不能作为最终成绩汇总。请导出每名选手一行的“成绩汇总”。');
  if(headers.some(h=>RAW_HEADER.test(h))&&!FINAL_HEADERS.has(headers[positions.score]))throw Error('这是个人评分或评分明细，不能把评委总分或单项分作为初赛成绩。请导出“成绩汇总”的最终成绩。');
  for(const field of ['name','initialGroup','score'])if(positions[field]<0)throw Error(`缺少“${{name:'姓名',initialGroup:'初赛组别',score:'初赛成绩'}[field]}”列。请使用完整初赛最终成绩汇总。`);
  if(feishu)for(const field of ['valid','expected','received','duplicates'])if(positions[field]<0)throw Error(`飞书成绩汇总缺少“${{valid:'评分状态',expected:'应收评分数',received:'实收有效评分数',duplicates:'重复评分数'}[field]}”列。请导出完整成绩汇总视图。`);
  if(feishu&&positions.id<0)throw Error('飞书成绩汇总缺少“选手编号”，不能自动生成编号替代真实参赛编号。');
  const invalid=new Set(['无效','缺席','缺赛','缺考','未参赛','未出场','弃赛','退赛','作废','取消资格','不计成绩','不计入','否','false','0']);
  const valid=new Set(['','有效','正常','已确认','已完成','已收齐','成绩完整','正式成绩','有效成绩','已复核','已审核','是','true','1','有效参赛']);
  const records=rows.slice(1).map((row,index)=>({row,index})).filter(({row})=>row.some(v=>text(v))).filter(({row,index})=>{
    if(positions.stage>=0){const stage=text(row[positions.stage]);if(!['初赛','复赛','决赛'].includes(stage))throw Error(`第${index+2}行比赛轮次缺失或无效。`);if(stage!=='初赛'){if(feishu)return false;throw Error(`第${index+2}行不属于初赛。`);}}
    if(feishu&&positions.business>=0&&!oneBusiness(row[positions.business])){if(!['线下托管','初中班课','初中部','高中部'].includes(text(row[positions.business])))throw Error(`第${index+2}行业务线缺失或无效。`);return false;}
    return true;
  }).map(({row,index})=>{
    const status=text(row[positions.valid]).toLowerCase();
    if(!invalid.has(status)&&!valid.has(status))throw Error(`第${index+2}行成绩状态“${status}”尚未确认。有效成绩填“有效”，不计入的填“无效”。`);
    const name=text(row[positions.name]), group=initialGroup(row[positions.initialGroup],index+2);
    if(!name)throw Error(`第${index+2}行缺少选手姓名。`);
    if(positions.business>=0&&!oneBusiness(row[positions.business]))throw Error(`第${index+2}行业务线“${text(row[positions.business])}”不属于一对一，请导出一对一初赛完整成绩。`);
    if(!invalid.has(status))for(const [field,wanted]of [['expected',3],['received',3],['duplicates',0]])if(positions[field]>=0){const raw=text(row[positions[field]]),value=Number(raw);if(raw===''||!Number.isInteger(value)||value!==wanted)throw Error(`第${index+2}行评分未收齐、重复或人数异常；须本组3位评委各1份有效评分。`);}
    if(feishu&&status!=='已收齐'&&!invalid.has(status))throw Error(`第${index+2}行评分状态“${status}”尚未收齐，不能作为最终初赛成绩。`);
    if(!invalid.has(status)&&text(row[positions.score])==='')throw Error(`第${index+2}行有效选手缺少初赛成绩；0分请填数字0。`);
    if(feishu&&!text(row[positions.id]))throw Error(`第${index+2}行缺少真实选手编号，不能自动生成编号。`);
    const id=text(row[positions.id])||`G${group}-${name}`;
    return {id,number:id,name,initialGroup:group,score:row[positions.score]??'',valid:!invalid.has(status),subject:text(row[positions.subject]),...positions.school>=0?{school:text(row[positions.school])}:{},sourceRow:index+2};
  });
  if(!records.length&&!allowEmpty)throw Error('没有可导入的一对一初赛成绩；当前可能尚未评分。');
  if(rosterRows.length){
    const roster=rosterMap(rosterRows);
    for(const record of records){const person=roster.get(record.id);if(!person)throw Error(`选手${record.id}在初赛一对一参赛名单中未找到。`);if(person.name!==record.name||person.initialGroup!==record.initialGroup)throw Error(`选手${record.id}的姓名或组别与参赛名单不一致。`);if(record.subject&&person.subject&&record.subject!==person.subject)throw Error(`选手${record.id}的学科与参赛名单不一致。`);record.subject ||= person.subject;}
    const included=new Set(records.map(r=>r.id));
    if([...roster.keys()].some(id=>!included.has(id)))throw Error('成绩汇总遗漏参赛名单中的选手。请导出全部初赛选手，不能只导出晋级名单。');
  }
  return records;
}
function rosterMap(rows){
  const {positions:p}=columns(rows),result=new Map();
  for(const row of rows.slice(1).filter(r=>r.some(v=>text(v)))){
    if(p.stage>=0&&text(row[p.stage])!=='初赛')continue;
    if(p.business>=0&&!oneBusiness(row[p.business]))continue;
    const id=text(row[p.id]);if(!id||!text(row[p.name]))throw Error('参赛名单缺少选手编号或姓名。');
    if(result.has(id))throw Error(`参赛名单选手编号${id}重复。`);
    result.set(id,{name:text(row[p.name]),subject:text(row[p.subject]),initialGroup:initialGroup(row[p.initialGroup],'名单')});
  }
  return result;
}
export function recordsFromSheets(sheets){
  if(!Array.isArray(sheets)||!sheets.length)throw Error('文件中没有成绩工作表。');
  const usable=sheets.filter(s=>Array.isArray(s.rows)&&s.rows.length>1);
  const scoreSheets=usable.filter(s=>{const {positions:p}=columns(s.rows);return p.name>=0&&p.initialGroup>=0&&p.score>=0;});
  const explicit=scoreSheets.filter(s=>FINAL_HEADERS.has(columns(s.rows).headers[columns(s.rows).positions.score]));
  const chosen=explicit.length?explicit:scoreSheets;
  if(!chosen.length)throw Error('未找到最终初赛成绩汇总。参赛名单或个人评分明细不能直接用于复赛分组。');
  const rosterSheets=usable.filter(s=>{const {positions:p}=columns(s.rows);return p.id>=0&&p.name>=0&&p.initialGroup>=0&&p.score<0&&p.subject>=0&&!s.rows[0].some(h=>RAW_HEADER.test(header(h)));});
  // Each sheet keeps its own header; merge normalized records rather than assuming equal column order.
  let records=chosen.flatMap(s=>recordsFromRows(s.rows,{allowEmpty:true}));
  if(!records.length)throw Error('没有可导入的一对一初赛成绩；当前可能尚未评分。');
  if(new Set(records.map(r=>r.id)).size!==records.length)throw Error('成绩汇总出现重复选手编号，可能包含重复视图或逐评委明细；请使用每人一行的完整汇总。');
  if(rosterSheets.length){
    const roster=new Map();for(const sheet of rosterSheets)for(const [id,person]of rosterMap(sheet.rows)){if(roster.has(id))throw Error(`参赛名单选手编号${id}重复。`);roster.set(id,person);}
    for(const record of records){const person=roster.get(record.id);if(!person||person.name!==record.name||person.initialGroup!==record.initialGroup)throw Error(`选手${record.id}与参赛名单缺失或不一致。`);if(record.subject&&person.subject&&record.subject!==person.subject)throw Error(`选手${record.id}的学科与参赛名单不一致。`);record.subject ||= person.subject;}
    const included=new Set(records.map(r=>r.id));if([...roster.keys()].some(id=>!included.has(id)))throw Error('成绩汇总遗漏参赛名单中的选手。请导出全部初赛选手，不能只导出晋级名单。');
  }
  const groups=new Set(records.filter(r=>r.valid).map(r=>r.initialGroup));
  if(Array.from({length:10},(_,i)=>i+1).some(g=>!groups.has(g)))throw Error('请导入一对一初赛全部10组有效选手的完整成绩。');
  return {records,summarySheets:chosen.map(s=>s.name),rosterSheets:rosterSheets.map(s=>s.name),filteredRows:chosen.reduce((n,s)=>n+s.rows.slice(1).filter(r=>r.some(v=>text(v))).length,0)-records.length};
}
export async function readFile(file){
  if(file.size>10*1024*1024)throw Error('文件超过10 MB，请仅导出初赛成绩。');
  if(/\.xlsx$/i.test(file.name)){
    const {readWorkbook}=await import('./legacy-draw-20261202-semifinal.js?v=20261202-r4');
    return readWorkbook(file);
  }
  if(/\.(csv|tsv|txt)$/i.test(file.name)){
    let content=await file.text();
    if(content.includes('\uFFFD'))content=new TextDecoder('gb18030').decode(await file.arrayBuffer());
    return [{name:file.name,rows:parseDelimited(content)}];
  }
  if(/\.json$/i.test(file.name)){
    const pkg=JSON.parse(await file.text());
    if(pkg?.schema!=='teacher-initial-scores-v1'||pkg.stage!=='初赛'||pkg.business!=='一对一'||!Array.isArray(pkg.rows))throw Error('这不是一对一初赛完整成绩导出包。');
    return [{name:file.name,rows:pkg.rows}];
  }
  throw Error('请使用 .xlsx、.csv、.tsv、.txt 或完整成绩 .json 文件。');
}
const csvValue=value=>'"'+String(typeof value==='string'&&(/^[\s\uFEFF]*[=+@\-]/u.test(value)||/^[\t\r\n]/.test(value))?"'"+value:value??'').replaceAll('"','""')+'"';
export const toCsv=rows=>'\uFEFF'+rows.map(r=>r.map(csvValue).join(',')).join('\r\n');
export function download(name,content,type='application/json;charset=utf-8'){
  const blob=content instanceof Blob?content:new Blob([content],{type});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function publicRows(draw,onlyGroup){
  exportReady(draw);
  if(onlyGroup&&!Object.hasOwn(JUDGE_PANELS,onlyGroup))throw Error('复赛组别必须为A、B、C、D或E。');
  const head=['轮次','复赛组别','出场顺序','档位','选手编号','姓名','学科','评委1编号','评委1姓名','评委2编号','评委2姓名','评委3编号','评委3姓名'];
  return [head,...draw.groups.filter(g=>!onlyGroup||g.label===onlyGroup).flatMap(g=>g.members.map((p,index)=>['一对一复赛',`${g.label}组`,index+1,p.tier,p.number||p.id,p.name,p.subject||'',...JUDGE_PANELS[g.label].flatMap(j=>[j.id,j.name])]))];
}
export function scoringPackage(draw){
  exportReady(draw);
  return {schema:'teacher-semifinal-scoring-roster-v1',ruleVersion:RULE_VERSION,performanceOrderRule:draw.performanceOrderRule||'legacy-random',stage:'复赛',business:'一对一',generatedAt:new Date().toISOString(),groups:draw.groups.map(g=>({group:g.label,judges:JUDGE_PANELS[g.label].map(j=>({id:j.id,name:j.name,subject:j.subject})),participants:g.members.map((p,index)=>({id:p.id,number:p.number||p.id,name:p.name,subject:p.subject||'',tier:p.tier,order:index+1}))}))};
}
function exportReady(draw){
  validateDraw(draw?.prepared,draw,{allowUnordered:false});
  if(draw.locked!==true)throw Error('请先确认并锁定复赛结果，再导出正式评分名单。');
}
export async function downloadXlsx(draw){
  const {default:ExcelJS}=await import('./exceljs-20261202-semifinal.js?v=20261202-r4');
  const book=new ExcelJS.Workbook();book.creator='领世研习所';
  const sheet=book.addWorksheet('复赛分组与顺序');const rows=publicRows(draw);rows.forEach(r=>sheet.addRow(r));
  sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];
  sheet.columns=rows[0].map(label=>({width:label==='姓名'?18:label==='档位'?10:label==='复赛组别'?14:16}));
  const buffer=await book.xlsx.writeBuffer();download('一对一复赛分组与出场顺序.xlsx',new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
