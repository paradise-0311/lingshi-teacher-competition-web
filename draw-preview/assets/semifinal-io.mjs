import {JUDGE_PANELS,RULE_VERSION} from './judge-panels.mjs';
import {validateDraw} from './semifinal-core.mjs';

export const IMPORT_HEADERS=['选手编号','姓名','初赛组别','初赛成绩','成绩状态','学科'];
const aliases={
  id:['选手编号','参赛编号','编号','id'], name:['姓名','选手姓名','参赛教师','教师姓名','name'],
  initialGroup:['初赛组别','初赛小组','初赛组','所在初赛小组','组别','initialgroup'],
  score:['初赛成绩','初赛最终成绩','初赛平均分','最终成绩','平均分','成绩','score'],
  valid:['成绩状态','有效状态','状态','是否有效','有效','valid'], subject:['学科','任教学科','科目','subject'],
  business:['业务线','所属类别','所属部门','类别','部门','category','business'],
  school:['学校','所在学校','校区','学校名称','school'],
};
const text=v=>String(v??'').trim();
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
export function recordsFromRows(rows){
  if(!Array.isArray(rows)||rows.length<2)throw Error('请提供表头和完整的初赛成绩，每名选手一行。');
  const headers=rows[0].map(v=>text(v).toLowerCase());
  const positions=Object.fromEntries(Object.entries(aliases).map(([key,names])=>[key,names.map(name=>headers.indexOf(name)).find(index=>index>=0)??-1]));
  for(const field of ['name','initialGroup','score'])if(positions[field]<0)throw Error(`缺少“${{name:'姓名',initialGroup:'初赛组别',score:'初赛成绩'}[field]}”列。请使用完整初赛最终成绩汇总。`);
  for(const [field,index]of Object.entries(positions))if(index>=0&&headers.indexOf(headers[index],index+1)>=0)throw Error(`表头“${rows[0][index]}”重复，请保留一列${field==='score'?'最终初赛成绩':'对应信息'}。`);
  const invalid=new Set(['无效','缺席','缺赛','缺考','未参赛','未出场','弃赛','退赛','作废','取消资格','不计成绩','不计入','否','false','0']);
  const valid=new Set(['','有效','正常','已确认','已完成','已收齐','成绩完整','正式成绩','有效成绩','已复核','已审核','是','true','1','有效参赛']);
  return rows.slice(1).filter(r=>r.some(v=>text(v))).map((row,index)=>{
    const status=text(row[positions.valid]).toLowerCase();
    if(!invalid.has(status)&&!valid.has(status))throw Error(`第${index+2}行成绩状态“${status}”尚未确认。有效成绩填“有效”，不计入的填“无效”。`);
    const name=text(row[positions.name]), group=initialGroup(row[positions.initialGroup],index+2);
    if(!name)throw Error(`第${index+2}行缺少选手姓名。`);
    if(positions.business>=0&&!oneBusiness(row[positions.business]))throw Error(`第${index+2}行业务线“${text(row[positions.business])}”不属于一对一，请导出一对一初赛完整成绩。`);
    if(!invalid.has(status)&&text(row[positions.score])==='')throw Error(`第${index+2}行有效选手缺少初赛成绩；0分请填数字0。`);
    const id=text(row[positions.id])||`G${group}-${name}`;
    return {id,number:id,name,initialGroup:group,score:row[positions.score]??'',valid:!invalid.has(status),subject:text(row[positions.subject]),...positions.school>=0?{school:text(row[positions.school])}:{},sourceRow:index+2};
  });
}
export async function readFile(file){
  if(file.size>10*1024*1024)throw Error('文件超过10 MB，请仅导出初赛成绩。');
  if(/\.xlsx$/i.test(file.name)){
    const {readWorkbook}=await import('./legacy-draw-20261202-semifinal.js');
    return readWorkbook(file);
  }
  if(/\.(csv|tsv|txt)$/i.test(file.name)){
    let content=await file.text();
    if(content.includes('\uFFFD'))content=new TextDecoder('gb18030').decode(await file.arrayBuffer());
    return [{name:file.name,rows:parseDelimited(content)}];
  }
  throw Error('请使用 .xlsx、.csv、.tsv 或 .txt 文件。');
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
  const head=['轮次','复赛组别','出场顺序','选手编号','姓名','学科','评委1编号','评委1姓名','评委2编号','评委2姓名','评委3编号','评委3姓名'];
  return [head,...draw.groups.filter(g=>!onlyGroup||g.label===onlyGroup).flatMap(g=>g.members.map((p,index)=>['一对一复赛',`${g.label}组`,index+1,p.number||p.id,p.name,p.subject||'',...JUDGE_PANELS[g.label].flatMap(j=>[j.id,j.name])]))];
}
export function scoringPackage(draw){
  exportReady(draw);
  return {schema:'teacher-semifinal-scoring-roster-v1',ruleVersion:RULE_VERSION,stage:'复赛',business:'一对一',generatedAt:new Date().toISOString(),groups:draw.groups.map(g=>({group:g.label,judges:JUDGE_PANELS[g.label].map(j=>({id:j.id,name:j.name,subject:j.subject})),participants:g.members.map((p,index)=>({id:p.id,number:p.number||p.id,name:p.name,subject:p.subject||'',order:index+1}))}))};
}
function exportReady(draw){
  validateDraw(draw?.prepared,draw,{allowUnordered:false});
  if(draw.locked!==true)throw Error('请先确认并锁定复赛结果，再导出正式评分名单。');
}
export async function downloadXlsx(draw){
  const {default:ExcelJS}=await import('./exceljs-20261202-semifinal.js');
  const book=new ExcelJS.Workbook();book.creator='领世研习所';
  const sheet=book.addWorksheet('复赛分组与顺序');const rows=publicRows(draw);rows.forEach(r=>sheet.addRow(r));
  sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];
  sheet.columns=rows[0].map((label,index)=>({width:index===4?18:index===1?14:16}));
  const buffer=await book.xlsx.writeBuffer();download('一对一复赛分组与出场顺序.xlsx',new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
