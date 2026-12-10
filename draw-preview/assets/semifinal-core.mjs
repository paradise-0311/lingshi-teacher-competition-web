/** One-to-one semifinal preparation and constrained random draw. No dependencies. */
const GROUPS = Object.freeze(['A', 'B', 'C', 'D', 'E']);
export const PERFORMANCE_ORDER_RULE = 'tier-descending-v1';
const MAX_DECIMAL_PLACES = 324;

export class SemifinalError extends Error {
  constructor(code, message, details = {}) {
    super(message); this.name = 'SemifinalError'; this.code = code; this.details = details;
  }
}
function fail(code, message, details) { throw new SemifinalError(code, message, details); }

/** Rejection sampling avoids the modulo bias of a raw uint32 remainder. */
export function secureRandomInt(maxExclusive) {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > 0x100000000) throw new RangeError('Invalid random bound');
  if (!globalThis.crypto?.getRandomValues) fail('CRYPTO_UNAVAILABLE', '浏览器不支持安全随机数，请使用现代浏览器。');
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const value = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % maxExclusive;
}
function randomSource(options) {
  const source = options?.randomInt || secureRandomInt;
  return max => {
    const value = source(max);
    if (!Number.isInteger(value) || value < 0 || value >= max) throw new RangeError('randomInt returned an out-of-range value');
    return value;
  };
}
function shuffled(values, randomInt) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) { const j = randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}
function tierDescending(members, randomInt) {
  const tiers = [...new Set(members.map(member => member.tier))].sort((a,b)=>b-a);
  return tiers.flatMap(tier=>shuffled(members.filter(member=>member.tier===tier),randomInt));
}
function gcd(a, b) { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a; }
function exact(numerator, denominator) {
  const divisor = gcd(numerator, denominator) || 1n;
  return {numerator: String(numerator / divisor), denominator: String(denominator / divisor)};
}
function numeric(numerator, denominator) {
  const n=Number(numerator),d=Number(denominator);
  if(Number.isFinite(n)&&Number.isFinite(d))return n/d;
  if(numerator===0n)return 0;
  const negative=numerator<0n,ns=String(negative?-numerator:numerator),ds=String(denominator);
  const first=ns.slice(0,17),second=ds.slice(0,17);
  const ratio=(Number(first)/10**(first.length-1))/(Number(second)/10**(second.length-1));
  return Number(`${negative?'-':''}${ratio}e${ns.length-ds.length}`);
}
function groupNumber(value) {
  const text = String(value ?? '').trim();
  const match = /^(?:第\s*)?(10|[1-9])\s*(?:组)?$/.exec(text);
  if (!match) fail('INVALID_INITIAL_GROUP', '初赛组别必须为第1—10组。', {value});
  return Number(match[1]);
}
function scoreUnits(value, id) {
  if (typeof value !== 'number' && typeof value !== 'string') fail('MISSING_SCORE', `选手${id}缺少有效初赛成绩。`, {id});
  // Never round an input before comparison. Numeric cells use their original
  // ECMAScript decimal representation; scientific notation expands exactly.
  const text=String(value).trim();
  if(text.length>2048)fail('SCORE_PRECISION_EXCEEDED',`选手${id}的成绩精度超出支持范围，未进行舍入。`,{id});
  const match=/^(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if(!match)fail('INVALID_SCORE',`选手${id}初赛成绩须为0—105之间的数字。`,{id,value});
  const fraction=match[2]||'',exponentText=match[3]||'0';
  if(exponentText.replace(/^[+-]/,'').length>4)fail('SCORE_PRECISION_EXCEEDED',`选手${id}的成绩精度超出支持范围，未进行舍入。`,{id});
  const exponent=Number(exponentText);
  let digits=(match[1]+fraction).replace(/^0+/,'')||'0',places=fraction.length-exponent;
  if(digits==='0')return {coefficient:0n,places:0,text:'0'};
  while(places>0&&digits.endsWith('0')){digits=digits.slice(0,-1);places--;}
  if(places>MAX_DECIMAL_PLACES)fail('SCORE_PRECISION_EXCEEDED',`选手${id}成绩超过${MAX_DECIMAL_PLACES}位小数，未进行舍入。`,{id,decimalPlaces:places});
  if(places<0){if(digits.length-places>3)fail('INVALID_SCORE',`选手${id}初赛成绩超出0—105分范围。`,{id,value});digits+='0'.repeat(-places);places=0;}
  const coefficient=BigInt(digits),denominator=10n**BigInt(places);
  if(coefficient>105n*denominator)fail('INVALID_SCORE',`选手${id}初赛成绩超出0—105分范围。`,{id,value});
  const padded=digits.padStart(places+1,'0'),decimal=places?padded.slice(0,-places)+'.'+padded.slice(-places):digits;
  return {coefficient,places,text:decimal};
}
function cleanRecord(record, index) {
  if (!record || typeof record !== 'object') fail('INVALID_RECORD', `第${index + 1}行不是有效选手记录。`);
  const id = String(record.id ?? '').trim(), name = String(record.name ?? '').trim();
  if (!id || !name) fail('MISSING_ID_OR_NAME', `第${index + 1}行缺少选手编号或姓名。`, {index});
  if (id.length > 200 || name.length > 200 || /[\x00-\x1f]/.test(id + name)) fail('INVALID_ID_OR_NAME', `第${index + 1}行选手编号或姓名无效。`, {index});
  if (record.valid !== undefined && typeof record.valid !== 'boolean') fail('INVALID_VALID_FLAG', `选手${id}的有效参赛标记须为布尔值。`, {id});
  const initialGroup = groupNumber(record.initialGroup), valid = record.valid !== false;
  const metadata = {};
  for (const field of ['number','subject','school']) {
    if (record[field] !== undefined && record[field] !== null) {
      const value = String(record[field]).trim();
      if (value.length > 200 || /[\x00-\x1f]/.test(value)) fail('INVALID_PARTICIPANT_METADATA',`选手${id}的${field}字段无效。`,{id,field});
      metadata[field] = value;
    }
  }
  return {id, name, ...metadata, initialGroup, valid, decimal: valid ? scoreUnits(record.score, id) : null};
}

/** All valid preliminary participants are required, including non-qualifiers. */
export function prepareSemifinal(records, options = {}) {
  if (!Array.isArray(records) || !records.length) fail('NO_RECORDS', '请导入初赛全体参赛选手的成绩。');
  if (records.length > 10000) fail('TOO_MANY_RECORDS', '初赛成绩记录最多10000条。');
  const expectedGroupCount = options.expectedGroupCount ?? 10;
  const advancePerGroup = options.advancePerGroup ?? 3;
  if (!Number.isInteger(expectedGroupCount) || expectedGroupCount < 1 || expectedGroupCount > 10 || advancePerGroup !== 3) fail('INVALID_CONFIGURATION', '本规则要求每组前3名晋级。');
  const randomInt = randomSource(options), cleaned = records.map(cleanRecord), seen = new Set();
  const decimalPlaces=cleaned.reduce((largest,r)=>Math.max(largest,r.decimal?.places||0),0),scale=10n**BigInt(decimalPlaces);
  for(const record of cleaned)record.units=record.valid?record.decimal.coefficient*(10n**BigInt(decimalPlaces-record.decimal.places)):null;
  for (const record of cleaned) {
    if (seen.has(record.id)) fail('DUPLICATE_ID', `选手编号${record.id}重复，无法计算种子积分。`, {id:record.id});
    seen.add(record.id);
    if (record.initialGroup > expectedGroupCount) fail('UNEXPECTED_INITIAL_GROUP', '成绩中包含预期范围外的初赛组别。', {group:record.initialGroup});
  }
  const means = [], allValid = [], qualified = [], excluded = [];
  for (const record of cleaned.filter(r => !r.valid)) excluded.push({id:record.id,name:record.name,initialGroup:record.initialGroup,valid:false});
  for (let group = 1; group <= expectedGroupCount; group++) {
    const members = cleaned.filter(r => r.valid && r.initialGroup === group).sort((a,b) => a.units > b.units ? -1 : a.units < b.units ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (members.length < 3) fail('INSUFFICIENT_GROUP_RESULTS', `初赛第${group}组只有${members.length}名有效选手，无法按前3名晋级规则处理。`, {group,validCount:members.length});
    const count = BigInt(members.length), sum = members.reduce((total, member) => total + member.units, 0n);
    means.push({initialGroup:group,validCount:members.length,mean:numeric(sum,count*scale),meanExact:exact(sum,count*scale)});
    const boundary = members[2].units;
    let rank = 1;
    members.forEach((member,index) => {
      if (index && member.units !== members[index - 1].units) rank = index + 1;
      const numerator = member.units * count - sum;
      const value = {id:member.id,name:member.name,...Object.fromEntries(['number','subject','school'].filter(k=>member[k]!==undefined).map(k=>[k,member[k]])),initialGroup:group,score:numeric(member.units,scale),scoreText:member.decimal.text,scoreExact:exact(member.units,scale),initialRank:rank,groupMean:numeric(sum,count*scale),seedPoints:numeric(numerator,count*scale),seedPointsExact:exact(numerator,count*scale),qualified:member.units >= boundary};
      allValid.push(value);
      if (value.qualified) qualified.push(value);
    });
  }
  qualified.sort((a,b) => {
    const left = BigInt(a.seedPointsExact.numerator)*BigInt(b.seedPointsExact.denominator), right = BigInt(b.seedPointsExact.numerator)*BigInt(a.seedPointsExact.denominator);
    return left > right ? -1 : left < right ? 1 : a.initialRank - b.initialRank;
  });
  const seeds = [], tieBreaks = [];
  for (let start = 0; start < qualified.length;) {
    let end = start + 1;
    while (end < qualified.length && BigInt(qualified[start].seedPointsExact.numerator)*BigInt(qualified[end].seedPointsExact.denominator) === BigInt(qualified[end].seedPointsExact.numerator)*BigInt(qualified[start].seedPointsExact.denominator) && qualified[start].initialRank === qualified[end].initialRank) end++;
    const tied = shuffled(qualified.slice(start,end),randomInt).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN-u-co-pinyin'));
    if (tied.length > 1) tieBreaks.push({seedRanks:[start+1,end],initialRank:tied[0].initialRank,participantIds:tied.map(s=>s.id),method:'name-pinyin-order'});
    for (const seed of tied) seeds.push({...seed,seedRank:seeds.length+1,tier:Math.floor(seeds.length/5)+1});
    start = end;
  }
  const tiers = [];
  for (let start = 0; start < seeds.length; start += 5) tiers.push({tier:tiers.length+1,seeds:seeds.slice(start,start+5).map(s=>s.id),complete:seeds.length-start>=5});
  const sourceRecords=cleaned.map(record=>({id:record.id,name:record.name,...Object.fromEntries(['number','subject','school'].filter(k=>record[k]!==undefined).map(k=>[k,record[k]])),initialGroup:record.initialGroup,valid:record.valid,...record.valid?{score:record.decimal.text}:{}}));
  return {version:1,ruleId:'one-semifinal-seeded-v1',sourceRecords,groupMeans:means,allValid,excluded,qualifiers:seeds.map(s=>({...s})),seeds,tiers,tieBreaks,counts:{records:records.length,valid:allValid.length,excluded:excluded.length,qualifiers:seeds.length,ordinaryQualifiers:expectedGroupCount*3,extraQualifiers:seeds.length-expectedGroupCount*3}};
}

/* Each tier and each five-person origin block is a graph vertex. A proper
 * five-edge-coloring gives every tier one member per group and spreads each
 * preliminary group as evenly as mathematically possible across all groups. */
function candidateGraph(seeds, randomInt) {
  const tierCount = Math.ceil(seeds.length/5), origins = new Map();
  for (const seed of seeds) { if (!origins.has(seed.initialGroup)) origins.set(seed.initialGroup,[]); origins.get(seed.initialGroup).push(seed); }
  const rightOf = new Map(); let rightCount = 0;
  for (const members of origins.values()) {
    const order = shuffled(members,randomInt);
    for (let start = 0; start < order.length; start += 5) { for (const seed of order.slice(start,start+5)) rightOf.set(seed.id,rightCount); rightCount++; }
  }
  const size = Math.max(tierCount,rightCount), leftDegree = Array(size).fill(0), rightDegree = Array(size).fill(0);
  const edges = seeds.map(seed => ({left:seed.tier-1,right:rightOf.get(seed.id),seed,group:-1,used:false}));
  for (const edge of edges) { leftDegree[edge.left]++; rightDegree[edge.right]++; }
  const leftSlots = shuffled(leftDegree.flatMap((degree,index)=>Array(5-degree).fill(index)),randomInt);
  const rightSlots = shuffled(rightDegree.flatMap((degree,index)=>Array(5-degree).fill(index)),randomInt);
  for (let i=0;i<leftSlots.length;i++) edges.push({left:leftSlots[i],right:rightSlots[i],seed:null,group:-1,used:false});
  const adjacency = Array.from({length:size},()=>[]);
  for (const edge of edges) adjacency[edge.left].push(edge);
  const labels = shuffled([0,1,2,3,4],randomInt);
  for (let color = 0;color<5;color++) {
    const matchedRight = Array(size).fill(null), orders = adjacency.map(list=>shuffled(list.filter(e=>!e.used),randomInt));
    function augment(left, seenRight) {
      for (const edge of orders[left]) {
        if (seenRight[edge.right]) continue;
        seenRight[edge.right]=true;
        if (!matchedRight[edge.right] || augment(matchedRight[edge.right].left,seenRight)) { matchedRight[edge.right]=edge;return true; }
      }
      return false;
    }
    for (const left of shuffled(Array.from({length:size},(_,i)=>i),randomInt)) {
      if (!augment(left,Array(size).fill(false))) fail('INTERNAL_MATCHING_FAILURE','约束分组计算失败，请重试。');
    }
    for (const edge of matchedRight) { edge.group=labels[color];edge.used=true; }
  }
  return {edges:edges.filter(e=>e.seed),tierCount,rightCount};
}
function totals(edges) {
  const sums=Array(5).fill(0),counts=Array(5).fill(0);
  for (const edge of edges) { sums[edge.group]+=edge.seed.seedRank;counts[edge.group]++; }
  return {sums,counts};
}
function objective(sums,counts,normal) {
  if (normal) return {numerator:Math.max(...sums)-Math.min(...sums),denominator:1,secondary:sums.reduce((v,s)=>v+(s-93)**2,0)};
  let low=0,high=0;
  for(let i=1;i<5;i++){if(sums[i]*counts[low]<sums[low]*counts[i])low=i;if(sums[i]*counts[high]>sums[high]*counts[i])high=i;}
  const means=sums.map((s,i)=>s/counts[i]),center=means.reduce((v,n)=>v+n,0)/5;
  return {numerator:sums[high]*counts[low]-sums[low]*counts[high],denominator:counts[high]*counts[low],secondary:means.reduce((v,n)=>v+(n-center)**2,0)};
}
function compareObjective(a,b) { const diff=a.numerator*b.denominator-b.numerator*a.denominator;return diff || (Math.abs(a.secondary-b.secondary)>1e-10 ? a.secondary-b.secondary : 0); }
function components(graph,a,b) {
  const adjacency=Array.from({length:graph.tierCount+graph.rightCount},()=>[]),active=graph.edges.filter(e=>e.group===a||e.group===b);
  for(const edge of active){adjacency[edge.left].push(edge);adjacency[graph.tierCount+edge.right].push(edge);}
  const visited=new Set(),result=[];
  for(const edge of active){
    if(visited.has(edge))continue;
    const queue=[edge],part=[];visited.add(edge);
    for(let i=0;i<queue.length;i++){
      const item=queue[i];part.push(item);
      for(const node of [item.left,graph.tierCount+item.right])for(const next of adjacency[node])if(!visited.has(next)){visited.add(next);queue.push(next);}
    }
    result.push(part);
  }
  return result;
}
function improve(graph,normal,randomInt,maxSteps) {
  let {sums,counts}=totals(graph.edges),value=objective(sums,counts,normal);
  for(let step=0;step<maxSteps;step++){
    if(normal&&value.numerator<=10)break;
    let best=null,tieCount=0;
    for(let a=0;a<5;a++)for(let b=a+1;b<5;b++)for(const part of components(graph,a,b)){
      let sumDelta=0,countDelta=0;
      for(const edge of part){const sign=edge.group===a?1:-1;sumDelta+=sign*edge.seed.seedRank;countDelta+=sign;}
      const newSums=[...sums],newCounts=[...counts];newSums[a]-=sumDelta;newSums[b]+=sumDelta;newCounts[a]-=countDelta;newCounts[b]+=countDelta;
      if(!newCounts.every(Boolean)||Math.max(...newCounts)-Math.min(...newCounts)>1)continue;
      const next=objective(newSums,newCounts,normal);
      if(compareObjective(next,value)>=0)continue;
      const cmp=best?compareObjective(next,best.value):-1;
      if(cmp<0){best={a,b,part,sums:newSums,counts:newCounts,value:next};tieCount=1;}
      else if(cmp===0&&randomInt(++tieCount)===0)best={a,b,part,sums:newSums,counts:newCounts,value:next};
    }
    if(!best)break;
    for(const edge of best.part)edge.group=edge.group===best.a?best.b:best.a;
    ({sums,counts,value}=best);
  }
  return {graph,sums,counts,value};
}
function validateSeeds(prepared) {
  if(prepared?.version!==1||prepared.ruleId!=='one-semifinal-seeded-v1'||!Array.isArray(prepared.seeds)||prepared.seeds.length<30)fail('INVALID_PREPARATION','请先完整计算初赛10组的晋级名单和种子积分。');
  if(prepared.seeds.length>1000)fail('TOO_MANY_QUALIFIERS','复赛晋级人数超过1000，请核对有效参赛和成绩标记。');
  const ids=new Set();
  const seeds=[...prepared.seeds].sort((a,b)=>a.seedRank-b.seedRank);
  seeds.forEach((s,i)=>{if(!s.id||ids.has(s.id)||s.seedRank!==i+1||s.tier!==Math.floor(i/5)+1||!Number.isInteger(s.initialGroup)||s.initialGroup<1||s.initialGroup>10)fail('INVALID_SEED_RECORD','种子名单有重复、缺失或组别异常，请重新导入初赛成绩。');ids.add(s.id);});
  return seeds;
}

function same(a,b) {
  if(a===b)return true;
  if(typeof a!==typeof b||a===null||b===null||typeof a!=='object')return false;
  if(Array.isArray(a)!==Array.isArray(b))return false;
  const ka=Object.keys(a).sort(),kb=Object.keys(b).sort();
  return ka.length===kb.length&&ka.every((k,i)=>k===kb[i]&&same(a[k],b[k]));
}
function facts(seed) {const result={...seed};delete result.seedRank;delete result.tier;delete result.drawOrder;return result;}
function seedOrder(a,b){const left=BigInt(a.seedPointsExact.numerator)*BigInt(b.seedPointsExact.denominator),right=BigInt(b.seedPointsExact.numerator)*BigInt(a.seedPointsExact.denominator);return left>right?-1:left<right?1:a.initialRank-b.initialRank;}

/** Validate all source-derived facts. Random order inside exact ties may differ. */
export function validatePrepared(prepared) {
  try {
    const seeds=validateSeeds(prepared);
    if(!Array.isArray(prepared.sourceRecords))fail('INVALID_PREPARATION','备份缺少完整初赛成绩来源，请重新导入。');
    const expected=prepareSemifinal(prepared.sourceRecords,{randomInt:max=>max-1});
    for(const key of ['groupMeans','allValid','excluded','counts'])if(!same(prepared[key],expected[key]))fail('PREPARATION_INCONSISTENT',`备份中的${key}与初赛原始成绩不一致，请重新导入。`);
    if(seeds.length!==expected.seeds.length)fail('PREPARATION_INCONSISTENT','备份晋级人数与初赛边界同分规则不一致。');
    const expectedById=new Map(expected.seeds.map(seed=>[seed.id,seed]));
    for(let i=0;i<seeds.length;i++){
      const seed=seeds[i],reference=expectedById.get(seed.id);
      if(!reference||!same(facts(seed),facts(reference)))fail('PREPARATION_INCONSISTENT','备份种子数据与初赛成绩、组均分或名次不一致。',{id:seed.id});
      if(i&&seedOrder(seeds[i-1],seed)>0)fail('PREPARATION_INCONSISTENT','备份种子顺序不符合积分及初赛组内名次规则。');
    }
    if(!same(prepared.qualifiers,seeds))fail('PREPARATION_INCONSISTENT','备份晋级名单与种子名单不一致。');
    const expectedTiers=[];
    for(let start=0;start<seeds.length;start+=5)expectedTiers.push({tier:expectedTiers.length+1,seeds:seeds.slice(start,start+5).map(s=>s.id),complete:seeds.length-start>=5});
    if(!same(prepared.tiers,expectedTiers))fail('PREPARATION_INCONSISTENT','备份分档不符合每5人一档的规则。');
    return {valid:true,participantCount:seeds.length};
  }catch(error){if(error instanceof SemifinalError)throw error;fail('INVALID_PREPARATION','复赛备份结构无效，请重新导入初赛成绩。');}
}

/** Recompute group constraints independently of the saved audit text. */
export function validateDraw(prepared,result,options={}) {
  validatePrepared(prepared);
  try {
    const seeds=validateSeeds(prepared),byId=new Map(seeds.map(s=>[s.id,s])),seen=new Set();
    if(result?.version!==1||result.ruleId!==prepared.ruleId||typeof result.orderDrawn!=='boolean'||!Array.isArray(result.groups)||result.groups.length!==5)fail('DRAW_INCONSISTENT','复赛备份必须包含A—E五个小组和出场抽签状态。');
    if(result.performanceOrderRule!==undefined&&result.performanceOrderRule!==PERFORMANCE_ORDER_RULE)fail('INVALID_ORDER_RULE','复赛出场规则版本无效。');
    if((options.allowUnordered===false||result.locked===true)&&!result.orderDrawn)fail('ORDER_NOT_DRAWN','分组尚未独立抽取出场顺序，不能锁定或导出评分名册。');
    const labels=new Set(),sizes=[],sums=[],means=[];let duplicateAssignments=0,collisionPairs=0;
    for(const group of result.groups){
      if(!GROUPS.includes(group.label)||labels.has(group.label)||group.index!==GROUPS.indexOf(group.label)+1||!Array.isArray(group.members))fail('DRAW_INCONSISTENT','复赛组别重复或结构无效。');
      labels.add(group.label);const tiers=new Set(),origins=new Map();let sum=0;
      group.members.forEach((member,index)=>{
        const reference=byId.get(member.id);
        if(!reference||seen.has(member.id)||!same({...reference,drawOrder:result.orderDrawn?index+1:null},member))fail('DRAW_INCONSISTENT','复赛选手重复、遗漏或与种子名单不一致。',{id:member.id});
        if(tiers.has(member.tier))fail('DRAW_INCONSISTENT','同一复赛组从一个档位中分配了多名选手。');
        if(result.orderDrawn&&result.performanceOrderRule===PERFORMANCE_ORDER_RULE&&index>0&&group.members[index-1].tier<member.tier)fail('INVALID_TIER_ORDER','复赛出场顺序须按档位倒序，大档位先出场。');
        tiers.add(member.tier);seen.add(member.id);origins.set(member.initialGroup,(origins.get(member.initialGroup)||0)+1);sum+=member.seedRank;
      });
      for(const count of origins.values()){duplicateAssignments+=Math.max(0,count-1);collisionPairs+=count*(count-1)/2;}
      if(!group.members.length||group.seedRankSum!==sum||group.meanSeedRank!==sum/group.members.length)fail('DRAW_INCONSISTENT','复赛组人数或种子序号统计无效。');
      sizes.push(group.members.length);sums.push(sum);means.push(sum/group.members.length);
    }
    if(seen.size!==seeds.length||Math.max(...sizes)-Math.min(...sizes)>1)fail('DRAW_INCONSISTENT','复赛名单有遗漏或各组人数相差超过1人。');
    const sumSpread=Math.max(...sums)-Math.min(...sums);
    if(seeds.length===30&&sumSpread>10)fail('DRAW_INCONSISTENT','30人复赛的种子序号之和极差超过10。');
    const origins=new Map();for(const seed of seeds)origins.set(seed.initialGroup,(origins.get(seed.initialGroup)||0)+1);
    let minimumDuplicates=0,minimumPairs=0;
    for(const count of origins.values()){const q=Math.floor(count/5),r=count%5;minimumDuplicates+=Math.max(0,count-5);minimumPairs+=r*(q+1)*q/2+(5-r)*q*(q-1)/2;}
    if(duplicateAssignments!==minimumDuplicates||collisionPairs!==minimumPairs)fail('DRAW_INCONSISTENT','同初赛组回避未达到可实现的最小重复人数。');
    const sortedGroups=[...result.groups].sort((a,b)=>a.index-b.index),audit={participantCount:seeds.length,groupSizes:sortedGroups.map(g=>g.members.length),seedRankSums:sortedGroups.map(g=>g.seedRankSum),seedRankSumSpread:sumSpread,meanSeedRankSpread:Math.max(...means)-Math.min(...means),duplicateAssignments,collisionPairs,theoreticalMinimumDuplicates:minimumDuplicates,theoreticalMinimumPairs:minimumPairs,strictOriginAvoidance:duplicateAssignments===0,originAvoidanceOptimal:true,seedPointsAffectSemifinalScore:false};
    if(result.audit)for(const [key,value]of Object.entries(audit))if(!same(result.audit[key],value))fail('DRAW_INCONSISTENT',`复赛备份校验统计${key}与实际分组不一致。`);
    if(result.prepared){validatePrepared(result.prepared);if(!same(result.prepared,prepared))fail('DRAW_INCONSISTENT','复赛分组与所属种子准备记录不一致。');}
    return {valid:true,audit};
  }catch(error){if(error instanceof SemifinalError)throw error;fail('DRAW_INCONSISTENT','复赛分组备份结构无效。');}
}

/** Returns randomized feasible groups; this is not a uniform sampler over every feasible partition. */
export function drawSemifinal(prepared,options={}) {
  validatePrepared(prepared);
  const seeds=validateSeeds(prepared),randomInt=randomSource(options),normal=seeds.length===30;
  const attempts=options.attempts??(normal?128:32),maxSteps=options.maxImproveSteps??40;
  if(!Number.isInteger(attempts)||attempts<1||attempts>512||!Number.isInteger(maxSteps)||maxSteps<0||maxSteps>200)fail('INVALID_SEARCH_OPTIONS','分组搜索参数无效。');
  let best=null,ties=0,attemptsUsed=0;
  for(let attempt=0;attempt<attempts;attempt++){
    attemptsUsed++;
    const result=improve(candidateGraph(seeds,randomInt),normal,randomInt,maxSteps);
    if(!best||compareObjective(result.value,best.value)<0){best=result;ties=1;}
    else if(compareObjective(result.value,best.value)===0&&randomInt(++ties)===0)best=result;
    if(normal&&result.value.numerator<=10){best=result;break;}
  }
  if(normal&&best.value.numerator>10)fail('NO_BALANCED_SOLUTION_FOUND','本次未找到满足种子序号之和极差不超过10的方案，未生成分组。请重试。',{attempts:attemptsUsed,bestSpread:best.value.numerator});
  const orderDrawn=options.shuffleOrder!==false;
  const groups=GROUPS.map((label,index)=>{
    const members=best.graph.edges.filter(e=>e.group===index).map(e=>e.seed).sort((a,b)=>a.seedRank-b.seedRank);
    return {label,index:index+1,members:(orderDrawn?tierDescending(members,randomInt):members).map((s,order)=>({...s,drawOrder:orderDrawn?order+1:null})),seedRankSum:best.sums[index],meanSeedRank:best.sums[index]/best.counts[index]};
  });
  const originCounts=new Map();for(const seed of seeds)originCounts.set(seed.initialGroup,(originCounts.get(seed.initialGroup)||0)+1);
  let duplicateAssignments=0,collisionPairs=0,theoreticalMinimumDuplicates=0,theoreticalMinimumPairs=0;
  const unavoidable=[];
  for(const [initialGroup,count]of originCounts){
    const q=Math.floor(count/5),r=count%5;
    theoreticalMinimumDuplicates+=Math.max(0,count-5);
    theoreticalMinimumPairs+=r*(q+1)*q/2+(5-r)*q*(q-1)/2;
    if(count>5)unavoidable.push({initialGroup,qualifiers:count,minRepeatedAssignments:count-5});
  }
  for(const group of groups){const counts=new Map();for(const member of group.members)counts.set(member.initialGroup,(counts.get(member.initialGroup)||0)+1);for(const n of counts.values()){duplicateAssignments+=Math.max(0,n-1);collisionPairs+=n*(n-1)/2;}}
  const audit={normalThirty:normal,participantCount:seeds.length,groupSizes:best.counts,seedRankSums:best.sums,seedRankSumSpread:Math.max(...best.sums)-Math.min(...best.sums),meanSeedRankSpread:Math.max(...groups.map(g=>g.meanSeedRank))-Math.min(...groups.map(g=>g.meanSeedRank)),duplicateAssignments,collisionPairs,theoreticalMinimumDuplicates,theoreticalMinimumPairs,strictOriginAvoidance:duplicateAssignments===0,originAvoidanceOptimal:duplicateAssignments===theoreticalMinimumDuplicates&&collisionPairs===theoreticalMinimumPairs,unavoidable,attemptsUsed,randomMethod:'crypto-rejection-sampling; randomized-bipartite-edge-coloring; feasible-two-color-component-swaps',uniformSamplingGuaranteed:false,expandedBalanceOptimality:'heuristic-search-with-exact-origin-avoidance-minimum',seedPointsAffectSemifinalScore:false};
  if(!audit.originAvoidanceOptimal||Math.max(...best.counts)-Math.min(...best.counts)>1)fail('INTERNAL_VALIDATION_FAILURE','分组结果未通过约束检查，未生成结果。');
  for(const tier of prepared.tiers){const targetGroups=groups.filter(g=>g.members.some(s=>s.tier===tier.tier));if(targetGroups.length!==tier.seeds.length)fail('INTERNAL_VALIDATION_FAILURE','分档落位检查失败，未生成结果。');}
  const result={version:1,ruleId:prepared.ruleId,performanceOrderRule:PERFORMANCE_ORDER_RULE,orderDrawn,groups,audit,prepared};
  validateDraw(prepared,result);
  return result;
}
export function buildSemifinal(records,options={}) { return drawSemifinal(prepareSemifinal(records,options),options); }

/** Separate second step: confirm the partition, then apply descending tiers. */
export function drawPerformanceOrder(result,options={}) {
  validateDraw(result?.prepared,result);
  if(result.locked===true)fail('RESULT_LOCKED','复赛结果已锁定，不能重新抽取出场顺序。');
  if(result.orderDrawn)fail('ORDER_ALREADY_DRAWN','本轮已抽取出场顺序，请保留已确认结果。');
  const randomInt=randomSource(options);
  const ordered={...result,performanceOrderRule:PERFORMANCE_ORDER_RULE,orderDrawn:true,groups:result.groups.map(group=>({...group,members:tierDescending(group.members,randomInt).map((member,index)=>({...member,drawOrder:index+1}))}))};
  validateDraw(ordered.prepared,ordered,{allowUnordered:false});
  return ordered;
}

/** Rosters include the tier needed for performance order, without preliminary scores. */
export function judgeFacingRows(result,groupLabel) {
  validateDraw(result.prepared,result,{allowUnordered:false});
  const selected=result.groups.filter(g=>!groupLabel||g.label===groupLabel);
  if(groupLabel&&!selected.length)fail('INVALID_SEMIFINAL_GROUP','复赛组别必须为A、B、C、D或E。');
  return selected.flatMap(group=>group.members.map(member=>({group:group.label,order:member.drawOrder,tier:member.tier,id:member.id,name:member.name,...Object.fromEntries(['number','subject','school'].filter(k=>member[k]!==undefined).map(k=>[k,member[k]]))})));
}

export const SEMIFINAL_GROUP_LABELS=GROUPS;
