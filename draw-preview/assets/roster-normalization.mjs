const compact = value => String(value ?? '').normalize('NFKC').replace(/[\s\uFEFF\u200B-\u200D]/g, '');
const headerKey = value => compact(value).toLowerCase();

const departments = new Map([
  ['线下托管', '线下托管'], ['线下托管教学部', '线下托管'], ['初中班课', '线下托管'],
  ['初中班课教学部', '线下托管'], ['初中部', '线下托管'], ['班课', '线下托管'],
  ['一对一', '一对一'], ['一对一托管', '一对一'], ['一对一托管教学部', '一对一'],
  ['一对一教学部', '一对一'], ['1v1', '一对一'], ['1对1', '一对一'],
  ['高中', '高中部'], ['高中部', '高中部'], ['高中班课', '高中部'],
  ['高中班课教学部', '高中部'], ['高中教学部', '高中部'],
]);

export function normalizeRosterDepartment(value) {
  return departments.get(headerKey(value)) ?? String(value ?? '').trim();
}

const subjects = new Set(['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理', '政治',
  '思维', '自然科学', '实验科学', '生命科学', '文学', '英美文化', '地球科学', '人文素养', '社会科学', '文综', '理综']);
const subjectGroupPrefix = new RegExp(`^(?:${[...subjects].join('|')})组[-:：/|·]+`);

export function normalizeRosterSubject(value) {
  const original = String(value ?? '').trim();
  if (!compact(value)) return '';
  let subject = compact(value).replace(/[()[\]【】]/g, '').replace(subjectGroupPrefix, '');
  for (;;) {
    const before = subject;
    subject = subject.replace(subjectGroupPrefix, '').replace(/^[-:：/|·_]+|[-:：/|·_]+$/g, '')
      .replace(/^(?:一对一(?:托管)?(?:教学部)?|1v1|1对1|高中(?:班课)?|初中(?:班课)?|小学|高[一二三]|初[一二三]|[一二三四五六七八九]年级)/i, '')
      .replace(/(?:学科组|教研组|教学组|组|1v1|1对1|一对一|高中|初中)$/i, '');
    if (subject === before) break;
  }
  // Do not guess between multiple subjects or turn an unknown label into a known one.
  return subjects.has(subject) ? subject : original;
}

const aliases = {
  name: ['姓名', '选手姓名', '参赛姓名', '教师姓名', 'name'],
  school: ['学校', '学校名称', '所在学校', '单位', 'school'],
  category: ['业务线', '所属部门', '所属业务', '部门', '类别', '所属类别', '学段', '组别', '组别类别', '参赛组别', 'category'],
  number: ['编号', '选手编号', '参赛编号', '报名编号', '教师编号', '序号', 'number', 'id'],
  subject: ['学科', '任教学科', '授课学科', '参赛学科', '授课科目', '科目', 'subject'],
};
const unifiedSubjectHeaders = new Set(['清洗授课科目（统一）', '清洗授课学科（统一）', '统一学科', '标准学科'].map(headerKey));

export function suggestRosterMapping(rows) {
  const headers = (rows[0] || []).map(headerKey);
  const mapping = Object.fromEntries(Object.entries(aliases).map(([field, names]) =>
    [field, headers.findIndex(header => names.map(headerKey).includes(header))]));
  for (const name of ['所属类别', '业务线']) if (headers.includes(name)) mapping.category = headers.indexOf(name);
  const unified = headers.findIndex(header => unifiedSubjectHeaders.has(header));
  if (unified >= 0) mapping.subject = unified;
  const header = mapping.name >= 0;
  return { header, mapping: header ? mapping : { name: 0, school: -1, category: -1, number: -1, subject: -1 } };
}

export function readImportedSubject(row, mapping, headers = []) {
  let selected = row[mapping.subject];
  if (!compact(selected) && unifiedSubjectHeaders.has(headerKey(headers[mapping.subject]))) {
    const rawHeaders = aliases.subject.map(headerKey);
    selected = headers.map((header, index) => rawHeaders.includes(headerKey(header)) ? row[index] : '')
      .find(value => compact(value));
  }
  return normalizeRosterSubject(selected);
}

export function mapRosterRows(rows, mapping, header, defaultCategory, makeId = () => crypto.randomUUID()) {
  const clean = value => String(value ?? '').trim();
  const seen = new Set();
  return rows.slice(header ? 1 : 0).map((row, index) => {
    const person = { id: makeId(), name: clean(row[mapping.name]), school: clean(row[mapping.school]),
      category: normalizeRosterDepartment(clean(row[mapping.category]) || clean(defaultCategory) || '未分类'),
      number: clean(row[mapping.number]), subject: readImportedSubject(row, mapping, header ? rows[0] : []) };
    const key = JSON.stringify([person.name, person.school, person.category, person.number, person.subject]);
    const duplicate = seen.has(key);
    seen.add(key);
    return { ...person, included: !!person.name && !duplicate, source: index + (header ? 2 : 1), duplicate };
  });
}
