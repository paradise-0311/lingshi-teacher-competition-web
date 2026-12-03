/**
 * Assign participants to fixed-capacity groups. The objective is lexicographic:
 * first minimize placements outside each participant's preferred groups, then
 * minimize sum(groupSize ** 2), then (when subjects are supplied) minimize the
 * number of same-subject pairs sharing a group. Shuffling randomizes ties.
 *
 * Participants connect to groups; each group has capacity single-person sink
 * edges costing 1, 3, 5, ... . Their sum is the square of group occupancy.
 * A nonpreferred edge costs more than the largest possible total occupancy cost.
 */
export function minimumOverflowPlan(allowedGroups, {
  groupCount,
  capacity,
  subjects,
  shuffle = values => values,
} = {}) {
  if (!Array.isArray(allowedGroups) || !Number.isInteger(groupCount) || groupCount < 1 ||
      !Number.isInteger(capacity) || capacity < 1) {
    throw new Error('分组范围或容量无效。');
  }
  if (allowedGroups.length > groupCount * capacity) {
    throw new Error(`固定${groupCount}组、每组最多${capacity}人，无法容纳当前名单。`);
  }
  const allowed = allowedGroups.map(groups => {
    if (!Array.isArray(groups) || !groups.length || groups.some(group =>
      !Number.isInteger(group) || group < 1 || group > groupCount)) {
      throw new Error('存在未确定可抽范围的选手，请先补齐学科。');
    }
    return new Set(groups);
  });
  const count = allowed.length;
  if (subjects !== undefined && (!Array.isArray(subjects) || subjects.length !== count ||
      subjects.some(subject => typeof subject !== 'string' || !subject.trim()))) {
    throw new Error('学科名单与参赛人数不一致，或存在未填写的学科。');
  }
  // Use the same subject normalization as the existing draw rules. Prefixes
  // such as 初中/高中 and whitespace must not create separate subject buckets.
  const subjectKeys = subjects?.map(subject => subject.trim().replace(/\s+/g, '')
    .replace(/^(?:高中|初中|小学|高[一二三]|初[一二三])/, ''));
  if (subjectKeys?.some(subject => !subject)) throw new Error('请先补齐学科。');
  const subjectCounts = new Map();
  subjectKeys?.forEach(subject => subjectCounts.set(subject, (subjectCounts.get(subject) || 0) + 1));
  const subjectIndexes = new Map([...subjectCounts.keys()].map((subject, index) => [subject, index]));
  const firstSubjectGroup = count + 1;
  const firstGroup = firstSubjectGroup + subjectCounts.size * groupCount;
  const sink = firstGroup + groupCount;
  const graph = Array.from({ length: sink + 1 }, () => []);
  const dispersionBound = subjects === undefined ? 0 : count * (count - 1) / 2;
  const balanceWeight = dispersionBound + 1;
  // One improvement in the primary or secondary objective outweighs every
  // possible change in lower-priority objectives. Dispersion can never cause
  // avoidable overflow or worse group-size balance.
  const overflowPenalty = groupCount * capacity * capacity * balanceWeight + dispersionBound + 1;
  function edge(from, to, cost) {
    const forward = { to, reverse: graph[to].length, capacity: 1, cost };
    const reverse = { to: from, reverse: graph[from].length, capacity: 0, cost: -cost };
    graph[from].push(forward);
    graph[to].push(reverse);
    return forward;
  }
  const choices = Array.from({ length: count }, () => []);
  const groupIndices = Array.from({ length: groupCount }, (_, index) => index);
  for (const person of shuffle(Array.from({ length: count }, (_, index) => index))) {
    edge(0, person + 1, 0);
    for (const group of shuffle([...groupIndices])) {
      const target = subjectKeys ? firstSubjectGroup + subjectIndexes.get(subjectKeys[person]) * groupCount + group
        : firstGroup + group;
      const arc = edge(person + 1, target,
        allowed[person].has(group + 1) ? 0 : overflowPenalty);
      choices[person].push({ group: group + 1, arc });
    }
  }
  for (const [subject, subjectCount] of subjectCounts) {
    const subjectIndex = subjectIndexes.get(subject);
    for (const group of shuffle([...groupIndices])) {
      for (let place = 0; place < Math.min(subjectCount, capacity); place++) {
        // The costs 0 + 1 + ... + (n - 1) sum to C(n, 2).
        edge(firstSubjectGroup + subjectIndex * groupCount + group, firstGroup + group, place);
      }
    }
  }
  for (const group of shuffle([...groupIndices])) {
    for (let place = 0; place < capacity; place++) {
      edge(firstGroup + group, sink, (2 * place + 1) * balanceWeight);
    }
  }
  // Successive shortest augmenting paths also follow reverse edges, so a later
  // participant can displace earlier choices instead of causing greedy overflow.
  for (let flow = 0; flow < count; flow++) {
    const distance = Array(graph.length).fill(Infinity);
    const previousNode = Array(graph.length).fill(-1);
    const previousEdge = Array(graph.length).fill(-1);
    const queued = Array(graph.length).fill(false);
    const queue = [0];
    distance[0] = 0;
    queued[0] = true;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const node = queue[cursor];
      queued[node] = false;
      for (let index = 0; index < graph[node].length; index++) {
        const arc = graph[node][index];
        if (!arc.capacity || distance[arc.to] <= distance[node] + arc.cost) continue;
        distance[arc.to] = distance[node] + arc.cost;
        previousNode[arc.to] = node;
        previousEdge[arc.to] = index;
        if (!queued[arc.to]) {
          queued[arc.to] = true;
          queue.push(arc.to);
        }
      }
    }
    if (!Number.isFinite(distance[sink])) throw new Error('无法在固定容量内完成抽签。');
    for (let node = sink; node !== 0; node = previousNode[node]) {
      const arc = graph[previousNode[node]][previousEdge[node]];
      arc.capacity--;
      graph[node][arc.reverse].capacity++;
    }
  }
  const assignments = choices.map(options => {
    const selected = options.find(({ arc }) => arc.capacity === 0);
    if (!selected) throw new Error('抽签结果缺少选手。');
    return selected.group;
  });
  const groupSizes = Array(groupCount).fill(0);
  assignments.forEach(group => { groupSizes[group - 1]++; });
  const subjectGroupCounts = new Map();
  if (subjectKeys) assignments.forEach((group, person) => {
    const subject = subjectKeys[person];
    if (!subjectGroupCounts.has(subject)) subjectGroupCounts.set(subject, Array(groupCount).fill(0));
    subjectGroupCounts.get(subject)[group - 1]++;
  });
  return {
    assignments,
    groupSizes,
    overflowCount: assignments.filter((group, person) => !allowed[person].has(group)).length,
    balanceCost: groupSizes.reduce((sum, size) => sum + size * size, 0),
    ...(subjectKeys ? { dispersionCost: [...subjectGroupCounts.values()].flat()
      .reduce((sum, size) => sum + size * (size - 1) / 2, 0) } : {}),
  };
}
