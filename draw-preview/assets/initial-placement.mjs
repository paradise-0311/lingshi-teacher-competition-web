/**
 * Assign participants to fixed-capacity groups. The objective is lexicographic:
 * first minimize placements outside each participant's preferred groups, then
 * minimize sum(groupSize ** 2). Optional shuffling randomizes equal-cost choices.
 *
 * Participants connect to groups; each group has capacity single-person sink
 * edges costing 1, 3, 5, ... . Their sum is the square of group occupancy.
 * A nonpreferred edge costs more than the largest possible total occupancy cost.
 */
export function minimumOverflowPlan(allowedGroups, {
  groupCount,
  capacity,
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
  const firstGroup = count + 1;
  const sink = firstGroup + groupCount;
  const graph = Array.from({ length: sink + 1 }, () => []);
  const overflowPenalty = groupCount * capacity * capacity + 1;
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
      const arc = edge(person + 1, firstGroup + group,
        allowed[person].has(group + 1) ? 0 : overflowPenalty);
      choices[person].push({ group: group + 1, arc });
    }
  }
  for (const group of shuffle([...groupIndices])) {
    for (let place = 0; place < capacity; place++) {
      edge(firstGroup + group, sink, 2 * place + 1);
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
  return {
    assignments,
    groupSizes,
    overflowCount: assignments.filter((group, person) => !allowed[person].has(group)).length,
    balanceCost: groupSizes.reduce((sum, size) => sum + size * size, 0),
  };
}
