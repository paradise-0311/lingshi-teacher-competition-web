const nowIso = () => new Date().toISOString();

export function hasDrawnOrder(round) {
  if (!Array.isArray(round?.groups) || !round.groups.length) return false;
  // An absent flag is a historical single-step result, even without a date.
  return round.orderDrawn === undefined || round.orderDrawn === true;
}

export function normalizeTwoStageRound(round) {
  if (!round || typeof round !== 'object') return round;
  return { ...round, orderDrawn: round.orderDrawn === undefined ? hasDrawnOrder(round) : round.orderDrawn };
}

export function validateTwoStageRound(round) {
  const errors = [];
  if (round?.orderDrawn !== undefined && typeof round.orderDrawn !== 'boolean') {
    errors.push('出场顺序状态无效。');
  }
  const grouped = Array.isArray(round?.groups) && round.groups.length > 0;
  if (round?.orderDrawn === true && !grouped) errors.push('已抽出场顺序的轮次缺少分组。');
  if (round?.locked && !hasDrawnOrder(round)) errors.push('请先抽出场顺序，再锁定名单。');
  if (round?.groupedAt !== undefined && typeof round.groupedAt !== 'string') errors.push('分组时间格式无效。');
  return errors;
}

export function assertOrderReady(round) {
  const errors = validateTwoStageRound(round);
  if (errors.length) throw new Error(errors.join('；'));
  if (!hasDrawnOrder(round)) throw new Error('请先完成分组并抽出场顺序。');
}

function assertUnlocked(round) {
  if (round?.locked) throw new Error('结果已锁定，请先解锁。');
}

function assertCompleteMembership(round, groups) {
  if (!Array.isArray(groups) || !groups.length || !Array.isArray(round?.people) || !round.people.length) {
    throw new Error('请先完成分组，再抽出场顺序。');
  }
  const expected = new Set(round.people.map(person => person.id));
  const seen = new Set();
  if (expected.size !== round.people.length) throw new Error('参赛名单存在重复标识。');
  for (const group of groups) {
    if (!Array.isArray(group.members)) throw new Error('分组成员格式无效。');
    for (const id of group.members) {
      if (!expected.has(id) || seen.has(id)) throw new Error('分组存在重复或未知选手。');
      seen.add(id);
    }
  }
  if (seen.size !== expected.size) throw new Error('分组遗漏选手。');
}

export function groupMembershipOnly(round, groups) {
  assertCompleteMembership(round, groups);
  const sourcePosition = new Map(round.people.map((person, index) => [person.id, index]));
  return groups.map(group => ({
    ...group,
    // This canonical storage order is not a performance order. The UI shows
    // 待抽 until the explicit second stage has completed.
    members: [...group.members].sort((a, b) => sourcePosition.get(a) - sourcePosition.get(b)),
  }));
}

export function prepareGroupedRound(round, groups, now = nowIso()) {
  assertUnlocked(round);
  return {
    ...round,
    groups: groupMembershipOnly(round, groups),
    orderDrawn: false,
    groupedAt: now,
    drawnAt: '',
    revision: round.revision + 1,
  };
}

export function drawWithinGroupOrder(round, shuffle, now = nowIso(), { allowRedraw = false } = {}) {
  assertUnlocked(round);
  assertCompleteMembership(round, round.groups);
  if (hasDrawnOrder(round) && !allowRedraw) throw new Error('已经抽出场顺序；重新抽取前请确认。');
  if (typeof shuffle !== 'function') throw new Error('缺少出场顺序抽签方法。');
  const groups = round.groups.map(group => {
    const members = shuffle([...group.members]);
    if (!Array.isArray(members) || members.length !== group.members.length ||
        new Set(members).size !== members.length || members.some(id => !group.members.includes(id))) {
      throw new Error('出场顺序抽签改变了分组成员。');
    }
    return { ...group, members: [...members] };
  });
  return { ...round, groups, orderDrawn: true, drawnAt: now, revision: round.revision + 1 };
}

function groupMembershipSignature(round) {
  return JSON.stringify((round.groups || []).map(group => ({
    id: group.id, index: group.index, category: group.category, members: [...group.members].sort(),
  })).sort((a, b) => String(a.id).localeCompare(String(b.id))));
}

export function invalidateOrderAfterPositionChange(before, after) {
  if (groupMembershipSignature(before) === groupMembershipSignature(after)) {
    // Deliberate edits of an already confirmed position inside the same group,
    // or metadata-only edits, preserve that confirmed order. A pending round
    // cannot become ordered through any manual edit.
    return { ...after, orderDrawn: hasDrawnOrder(before) };
  }
  return {
    ...after,
    groups: after.groups.length ? groupMembershipOnly(after, after.groups) : [],
    orderDrawn: false,
    drawnAt: '',
  };
}
