import { normalizeRosterDepartment, normalizeRosterSubject } from './roster-normalization.mjs?v=20261207-registration-import-r1';

export const INITIAL_ROUTING_PRESETS = Object.freeze([
  Object.freeze({ id: 'initial-care', name: '初中班课', category: '线下托管' }),
  Object.freeze({ id: 'initial-high', name: '高中部', category: '高中部' }),
  Object.freeze({ id: 'initial-one', name: '一对一', category: '一对一' }),
]);
const byPreset = new Map(INITIAL_ROUTING_PRESETS.map(preset => [preset.id, preset]));
const clean = value => String(value ?? '').trim();
const unique = values => [...new Set(values)];
export const isInitialRoutingPreset = presetId => byPreset.has(presetId);

export function normalizeInitialDepartment(value) {
  const department = normalizeRosterDepartment(value);
  let presetId;
  if (['初中班课', '初中部', '班课', '线下托管'].includes(department)) presetId = 'initial-care';
  else if (['高中', '高中部', '高中班课'].includes(department)) presetId = 'initial-high';
  else if (/^(?:一对一|一对一托管|1v1)$/i.test(department)) presetId = 'initial-one';
  else return null;
  return { presetId, category: byPreset.get(presetId).category };
}

const sourceLine = (row, index) => Number.isInteger(row?.source) && row.source > 0 ? row.source : index + 2;
function callbackMessages(messages, rows, prefix = '') {
  return (messages || []).map(message => prefix + String(message).replace(/第\s*(\d+)\s*行/g,
    (match, number) => rows[Number(number) - 1] ? `第${sourceLine(rows[Number(number) - 1], Number(number) - 1)}行` : match));
}
function resultOf(callback, ...args) {
  return typeof callback === 'function' ? callback(...args) || {} : {};
}
function fail(errors) {
  const error = new Error(unique(errors).join('；'));
  error.errors = unique(errors);
  throw error;
}

export function analyzeInitialRoster(candidates, { validatePeople, validatePreset } = {}) {
  const errors = [], warnings = [];
  const partitions = Object.fromEntries(INITIAL_ROUTING_PRESETS.map(preset => [preset.id, []]));
  const normalizedRows = [];
  const seenIds = new Map(), seenNumbers = new Map(), seenNames = new Map();
  const selected = Array.isArray(candidates) ? candidates.filter(row => row?.included !== false) : [];
  if (!selected.length) errors.push('至少勾选1名参赛教师。');
  selected.forEach((candidate, index) => {
    const line = sourceLine(candidate, index);
    const row = { ...candidate, name: clean(candidate?.name), number: clean(candidate?.number), school: clean(candidate?.school), subject: normalizeRosterSubject(candidate?.subject), category: clean(candidate?.category) };
    const department = normalizeInitialDepartment(row.category);
    if (!row.name) errors.push(`第${line}行缺少姓名。`);
    if (!department) {
      const detail = !row.category || row.category === '未分类' ? '缺少部门/业务线' : `部门/业务线“${row.category}”无法识别`;
      errors.push(`第${line}行${row.name ? `（${row.name}）` : ''}${detail}，请更正或取消勾选该行。`);
    } else {
      row.category = department.category;
      partitions[department.presetId].push(row);
      const nameKey = `${department.presetId}\0${row.name}\0${row.school}`;
      if (row.name && seenNames.has(nameKey)) warnings.push(`第${seenNames.get(nameKey)}、${line}行的姓名、学校和业务线相同，请用编号和学科核对是否同一人。`);
      else seenNames.set(nameKey, line);
    }
    if (!row.id || seenIds.has(row.id)) errors.push(`第${line}行标识缺失或重复。`);
    else seenIds.set(row.id, line);
    if (row.number && seenNumbers.has(row.number)) errors.push(`第${seenNumbers.get(row.number)}、${line}行选手编号${row.number}重复。`);
    else if (row.number) seenNumbers.set(row.number, line);
    normalizedRows.push(row);
  });
  const allValidation = resultOf(validatePeople, normalizedRows);
  errors.push(...callbackMessages(allValidation.errors, normalizedRows));
  warnings.push(...callbackMessages(allValidation.warnings, normalizedRows));
  for (const preset of INITIAL_ROUTING_PRESETS) {
    const rows = partitions[preset.id];
    if (!rows.length) continue;
    const peopleValidation = resultOf(validatePeople, rows);
    const presetValidation = resultOf(validatePreset, rows, preset.id);
    errors.push(...callbackMessages(peopleValidation.errors, rows, `${preset.name}：`), ...callbackMessages(presetValidation.errors, rows, `${preset.name}：`));
    warnings.push(...callbackMessages(peopleValidation.warnings, rows, `${preset.name}：`), ...callbackMessages(presetValidation.warnings, rows, `${preset.name}：`));
  }
  const counts = Object.fromEntries(INITIAL_ROUTING_PRESETS.map(preset => [preset.id, partitions[preset.id].length]));
  return { errors: unique(errors), warnings: unique(warnings), partitions, counts,
    targetPresetIds: INITIAL_ROUTING_PRESETS.filter(preset => counts[preset.id]).map(preset => preset.id), normalizedRows };
}

export function inspectInitialRosterTargets(state, targetPresetIds) {
  const errors = [], targets = {}, requiresReplacement = [];
  if (!state || !Array.isArray(state.rounds)) return { errors: ['当前抽签数据无效，请先恢复有效备份。'], targets, requiresReplacement };
  for (const presetId of targetPresetIds) {
    const preset = byPreset.get(presetId);
    if (!preset) { errors.push('导入目标不是本届初赛。'); continue; }
    const matches = state.rounds.filter(round => round.presetId === presetId);
    if (matches.length > 1) {
      errors.push(`${preset.name}存在${matches.length}个同类轮次，无法自动确定替换目标；请先整理或恢复正确备份。`);
      continue;
    }
    const round = matches[0] || null;
    targets[presetId] = round;
    if (round?.locked) errors.push(`${preset.name}名单已锁定，请先解锁后重新导入；本次所有部门均未导入。`);
    if (round && ((round.people?.length || 0) || (round.groups?.length || 0))) {
      requiresReplacement.push({ presetId, roundId: round.id, name: preset.name,
        peopleCount: round.people?.length || 0, hasGroups: !!round.groups?.length, hasOrder: round.orderDrawn === true || round.orderDrawn === undefined && !!round.groups?.length });
    }
  }
  return { errors, targets, requiresReplacement };
}

function untouchedInitialNumbers(state, targetPresetIds) {
  const numbers = new Map();
  for (const round of state.rounds || []) {
    if (!isInitialRoutingPreset(round.presetId) || targetPresetIds.includes(round.presetId)) continue;
    for (const person of round.people || []) {
      const number = clean(person.number);
      if (number) numbers.set(number, byPreset.get(round.presetId).name);
    }
  }
  return numbers;
}

export function previewInitialRosterImport(state, candidates, callbacks = {}) {
  const analysis = analyzeInitialRoster(candidates, callbacks);
  const inspection = inspectInitialRosterTargets(state, analysis.targetPresetIds);
  const untouched = untouchedInitialNumbers(state || {}, analysis.targetPresetIds);
  const errors = [...analysis.errors, ...inspection.errors];
  analysis.normalizedRows.forEach((row, index) => {
    if (row.number && untouched.has(row.number)) errors.push(`第${sourceLine(row, index)}行编号${row.number}与未包含的${untouched.get(row.number)}原名单重复；请更正编号。`);
  });
  return { ...analysis, ...inspection, errors: unique(errors) };
}

export function planInitialRosterImport(state, candidates, { validatePeople, validatePreset, createRound, finalizePeople } = {}) {
  const preview = previewInitialRosterImport(state, candidates, { validatePeople, validatePreset });
  if (preview.errors.length) fail(preview.errors);
  if (preview.targetPresetIds.some(presetId => !preview.targets[presetId]) && typeof createRound !== 'function') fail(['缺少新建初赛轮次的方法。']);

  // Generate blank numbers once for the whole import, including reservations
  // from initial departments the file did not contain. Other stages may reuse IDs.
  const reserved = new Set(untouchedInitialNumbers(state, preview.targetPresetIds).keys());
  preview.normalizedRows.forEach(row => { if (row.number) reserved.add(row.number); });
  let sequence = 1;
  const numbered = preview.normalizedRows.map(row => {
    let number = row.number;
    if (!number) {
      do { number = `T${String(sequence++).padStart(4, '0')}`; } while (reserved.has(number));
      reserved.add(number);
    }
    return { ...row, number };
  });
  const finalized = typeof finalizePeople === 'function' ? finalizePeople(numbered) : numbered.map(({ id, name, number, school, subject, category }) => ({ id, name, number, school, subject, category }));
  if (!Array.isArray(finalized) || finalized.length !== numbered.length) fail(['名单生成不完整，本次所有部门均未导入。']);
  const expected = new Map(numbered.map(row => [row.id, row]));
  const finalizedIds = new Set();
  for (const person of finalized) {
    const original = expected.get(person.id);
    if (!original || finalizedIds.has(person.id) || person.category !== original.category) fail(['名单生成改变了选手标识或业务线，本次所有部门均未导入。']);
    finalizedIds.add(person.id);
  }
  const finalCheck = analyzeInitialRoster(finalized.map(person => ({ ...person, included: true })), { validatePeople, validatePreset });
  if (finalCheck.errors.length) fail(finalCheck.errors);
  const finalizedById = new Map(finalized.map(person => [person.id, person]));

  const updates = {}, baseSnapshots = {}, targetRoundIds = {};
  const allRoundIds = new Set(state.rounds.map(round => round.id));
  for (const presetId of preview.targetPresetIds) {
    const previous = preview.targets[presetId];
    const initial = previous || createRound(presetId);
    if (!initial || initial.presetId !== presetId || !initial.id || !previous && allRoundIds.has(initial.id)) fail(['新轮次标识或类型无效，本次所有部门均未导入。']);
    allRoundIds.add(initial.id);
    const update = { ...initial, people: finalCheck.partitions[presetId].map(person => finalizedById.get(person.id)), groups: [], orderDrawn: false,
      groupedAt: '', drawnAt: '', revision: initial.revision + 1 };
    updates[presetId] = update;
    targetRoundIds[presetId] = update.id;
    baseSnapshots[presetId] = previous ? JSON.stringify(previous) : null;
  }
  const plan = { kind: 'initial-roster-routing-plan', targetPresetIds: [...preview.targetPresetIds], counts: preview.counts,
    requiresReplacement: preview.requiresReplacement, updates, baseSnapshots, targetRoundIds,
    warnings: preview.warnings };
  return { ...plan, nextState: applyInitialRosterPlan(state, plan) };
}

export function applyInitialRosterPlan(state, plan) {
  if (plan?.kind !== 'initial-roster-routing-plan') fail(['报名导入计划无效。']);
  const inspection = inspectInitialRosterTargets(state, plan.targetPresetIds);
  if (inspection.errors.length) fail(inspection.errors);
  for (const presetId of plan.targetPresetIds) {
    const current = inspection.targets[presetId];
    if ((current ? JSON.stringify(current) : null) !== plan.baseSnapshots[presetId]) {
      fail([`${byPreset.get(presetId).name}名单在预览后发生变化，请取消当前预览并重新导入。`]);
    }
  }
  const untouched = untouchedInitialNumbers(state, plan.targetPresetIds);
  for (const presetId of plan.targetPresetIds) {
    for (const person of plan.updates[presetId].people) {
      if (untouched.has(person.number)) fail([`编号${person.number}与未包含的${untouched.get(person.number)}原名单重复，请重新导入。`]);
    }
  }
  const present = new Set();
  const rounds = state.rounds.map(round => {
    if (!plan.targetPresetIds.includes(round.presetId)) return round;
    present.add(round.presetId);
    return plan.updates[round.presetId];
  });
  for (const presetId of plan.targetPresetIds) if (!present.has(presetId)) rounds.push(plan.updates[presetId]);
  const current = rounds.find(round => round.id === state.currentId);
  const currentId = current && plan.targetPresetIds.includes(current.presetId) ? current.id : plan.targetRoundIds[plan.targetPresetIds[0]];
  return { ...state, rounds, currentId };
}
