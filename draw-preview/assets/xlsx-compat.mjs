const compatibleNamespaces = new Set([
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  'http://schemas.openxmlformats.org/package/2006/relationships',
  'http://schemas.openxmlformats.org/package/2006/content-types',
]);
const xmlnsNamespace = 'http://www.w3.org/2000/xmlns/';

export function normalizeSpreadsheetXml(xml, partName = '') {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('Excel内部XML格式无效。');
  let needsNormalization = Array.from(document.getElementsByTagName('*')).some(element =>
    element.prefix && compatibleNamespaces.has(element.namespaceURI));
  if (partName.endsWith('.rels')) {
    const sourcePart = partName.replace(/(^|\/)\_rels\//, '$1').replace(/\.rels$/, '');
    const sourceFolder = sourcePart.split('/').slice(0, -1).filter(Boolean);
    for (const relationship of Array.from(document.getElementsByTagNameNS('http://schemas.openxmlformats.org/package/2006/relationships', 'Relationship'))) {
      const target = relationship.getAttribute('Target');
      if (!target?.startsWith('/') || relationship.getAttribute('TargetMode') === 'External') continue;
      const destination = target.slice(1).split('/');
      let common = 0;
      while (common < sourceFolder.length && sourceFolder[common] === destination[common]) common++;
      relationship.setAttribute('Target', '../'.repeat(sourceFolder.length - common) + destination.slice(common).join('/'));
      needsNormalization = true;
    }
  }
  if (!needsNormalization) return null;

  function copyElement(element) {
    const name = compatibleNamespaces.has(element.namespaceURI) ? element.localName : element.nodeName;
    const result = document.createElementNS(element.namespaceURI, name);
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI === xmlnsNamespace && compatibleNamespaces.has(attribute.value)) continue;
      result.setAttributeNS(attribute.namespaceURI, attribute.nodeName, attribute.value);
    }
    for (const child of Array.from(element.childNodes)) {
      result.appendChild(child.nodeType === 1 ? copyElement(child) : child.cloneNode(true));
    }
    return result;
  }
  return new XMLSerializer().serializeToString(copyElement(document.documentElement));
}

export async function normalizeXlsxNamespaces(data) {
  const { default: JSZip } = await import('./xlsx-zip.mjs?v=20261207-xlsx-compat-r1');
  const archive = await JSZip.loadAsync(data);
  let changed = false;
  for (const entry of Object.values(archive.files)) {
    if (entry.dir || !/\.(?:xml|rels)$/i.test(entry.name)) continue;
    const xml = await entry.async('string');
    const normalized = normalizeSpreadsheetXml(xml, entry.name);
    if (normalized !== null) {
      archive.file(entry.name, normalized);
      changed = true;
    }
  }
  return changed ? archive.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }) : null;
}

export async function loadCompatibleWorkbook(data, createWorkbook) {
  try {
    // A prefixed worksheet can be silently read as empty by ExcelJS, so
    // normalize before parsing rather than retrying only thrown exceptions.
    const normalized = await normalizeXlsxNamespaces(data);
    const workbook = createWorkbook();
    await workbook.xlsx.load(normalized ?? data);
    return workbook;
  } catch (error) {
    throw new Error('无法读取这份Excel。请确认文件是未加密的.xlsx文件，且能在Excel中正常打开。', { cause: error });
  }
}
