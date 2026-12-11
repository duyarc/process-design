import JSZip from 'jszip';
import type { MergeChipAttrs } from '../components/contracts/tiptap/ContractEditorContext';
import { formatStandardFooterCode } from './contractUtils';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const FOOTER_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer';
const FOOTER_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml';
const STD_FOOTER_PART_TARGET = 'footer_std.xml';
const STD_FOOTER_ZIP_PATH = `word/${STD_FOOTER_PART_TARGET}`;
const STD_FOOTER_PART_NAME = `/${STD_FOOTER_ZIP_PATH}`;

export interface StandardDocxFooterConfig {
  templateId: string;
  version?: string;
}

export interface DocxPatchOptions {
  originalBuffer: ArrayBuffer;
  contentJson: Record<string, any>;
  resolveChip: (attrs: MergeChipAttrs) => { text: string; isMissing?: boolean };
  standardFooter?: StandardDocxFooterConfig | null;
}

export { formatStandardFooterCode };

function escapeXmlText(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildStandardFooterXml(codeLabel: string): string {
  const rPr = '<w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>';
  const pPrLeft = '<w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>';
  const pPrRight = '<w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="right"/></w:pPr>';
  const escapedCode = escapeXmlText(codeLabel);

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<w:ftr xmlns:w="${W_NS}" xmlns:r="${R_NS}">`,
    '<w:tbl>',
    '<w:tblPr>',
    '<w:tblW w:w="5000" w:type="pct"/>',
    '<w:tblBorders>',
    '<w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
    '<w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/>',
    '<w:insideH w:val="none"/><w:insideV w:val="none"/>',
    '</w:tblBorders>',
    '<w:tblCellMar>',
    '<w:top w:w="60" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/>',
    '</w:tblCellMar>',
    '<w:tblLayout w:type="fixed"/>',
    '</w:tblPr>',
    '<w:tblGrid><w:gridCol w:w="5400"/><w:gridCol w:w="3600"/></w:tblGrid>',
    '<w:tr>',
    '<w:tc><w:tcPr><w:tcW w:w="3500" w:type="pct"/></w:tcPr>',
    `<w:p>${pPrLeft}<w:r>${rPr}<w:t xml:space="preserve">${escapedCode}</w:t></w:r></w:p>`,
    '</w:tc>',
    '<w:tc><w:tcPr><w:tcW w:w="1500" w:type="pct"/></w:tcPr>',
    `<w:p>${pPrRight}`,
    `<w:fldSimple w:instr="PAGE"><w:r>${rPr}<w:t>1</w:t></w:r></w:fldSimple>`,
    `<w:r>${rPr}<w:t xml:space="preserve"> / </w:t></w:r>`,
    `<w:fldSimple w:instr="NUMPAGES"><w:r>${rPr}<w:t>1</w:t></w:r></w:fldSimple>`,
    '</w:p>',
    '</w:tc>',
    '</w:tr>',
    '</w:tbl>',
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>',
    '</w:ftr>'
  ].join('');
}

async function applyStandardDocxFooter(
  zip: JSZip,
  xmlDoc: Document,
  cfg: StandardDocxFooterConfig
): Promise<void> {
  const codeLabel = formatStandardFooterCode(cfg.templateId, cfg.version);
  zip.file(STD_FOOTER_ZIP_PATH, buildStandardFooterXml(codeLabel));

  // 1. Register part content type in [Content_Types].xml
  const ctFile = zip.file('[Content_Types].xml');
  if (ctFile) {
    const ctDoc = new DOMParser().parseFromString(await ctFile.async('string'), 'application/xml');
    const typesRoot = ctDoc.documentElement;
    if (typesRoot) {
      const overrides = Array.from(typesRoot.children).filter(el => el.localName === 'Override');
      const hasOverride = overrides.some(el => el.getAttribute('PartName') === STD_FOOTER_PART_NAME);
      if (!hasOverride) {
        const ov = ctDoc.createElementNS(typesRoot.namespaceURI || CT_NS, 'Override');
        ov.setAttribute('PartName', STD_FOOTER_PART_NAME);
        ov.setAttribute('ContentType', FOOTER_CONTENT_TYPE);
        typesRoot.appendChild(ov);
        zip.file('[Content_Types].xml', new XMLSerializer().serializeToString(ctDoc));
      }
    }
  }

  // 2. Register relationship in word/_rels/document.xml.rels
  const relsPath = 'word/_rels/document.xml.rels';
  const existingRelsStr = await zip.file(relsPath)?.async('string');
  const relsDoc = existingRelsStr
    ? new DOMParser().parseFromString(existingRelsStr, 'application/xml')
    : new DOMParser().parseFromString(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}"/>`,
        'application/xml'
      );
  const relsRoot = relsDoc.documentElement;
  let footerRId = '';
  if (relsRoot) {
    const relChildren = Array.from(relsRoot.children).filter(el => el.localName === 'Relationship');
    const usedIds = new Set(relChildren.map(el => el.getAttribute('Id') || '').filter(Boolean));
    const existingRel = relChildren.find(
      el => el.getAttribute('Target') === STD_FOOTER_PART_TARGET && el.getAttribute('Type') === FOOTER_REL_TYPE
    );
    if (existingRel?.getAttribute('Id')) {
      footerRId = existingRel.getAttribute('Id')!;
    } else {
      let candidate = 'rIdStdFooter';
      let suffix = 1;
      while (usedIds.has(candidate)) {
        candidate = `rIdStdFooter${suffix++}`;
      }
      footerRId = candidate;
      const relEl = relsDoc.createElementNS(relsRoot.namespaceURI || RELS_NS, 'Relationship');
      relEl.setAttribute('Id', footerRId);
      relEl.setAttribute('Type', FOOTER_REL_TYPE);
      relEl.setAttribute('Target', STD_FOOTER_PART_TARGET);
      relsRoot.appendChild(relEl);
      zip.file(relsPath, new XMLSerializer().serializeToString(relsDoc));
    }
  }
  if (!footerRId) return;

  // 3. Inspect word/settings.xml for evenAndOddHeaders and request field update on open
  let hasEvenAndOddHeaders = false;
  const settingsFile = zip.file('word/settings.xml');
  if (settingsFile) {
    const settingsDoc = new DOMParser().parseFromString(await settingsFile.async('string'), 'application/xml');
    const settingsRoot = settingsDoc.documentElement;
    if (settingsRoot) {
      const evenEl = firstChildW(settingsRoot, 'evenAndOddHeaders');
      if (evenEl) {
        const val = (evenEl.getAttributeNS(W_NS, 'val') ?? evenEl.getAttribute('w:val') ?? 'true').toLowerCase();
        hasEvenAndOddHeaders = val !== '0' && val !== 'false';
      }
      let updateFieldsEl = firstChildW(settingsRoot, 'updateFields');
      if (!updateFieldsEl) {
        updateFieldsEl = settingsDoc.createElementNS(W_NS, 'w:updateFields');
        updateFieldsEl.setAttributeNS(W_NS, 'w:val', 'true');
        const anchorNames = new Set([
          'footnotePr', 'endnotePr', 'compat', 'docVars', 'rsids',
          'mathPr', 'themeFontLang', 'clrSchemeMapping', 'compatSetting'
        ]);
        const anchor = Array.from(settingsRoot.children).find(ch => anchorNames.has(ch.localName));
        settingsRoot.insertBefore(updateFieldsEl, anchor || null);
        zip.file('word/settings.xml', new XMLSerializer().serializeToString(settingsDoc));
      } else {
        const curVal = (updateFieldsEl.getAttributeNS(W_NS, 'val') ?? updateFieldsEl.getAttribute('w:val') ?? '').toLowerCase();
        if (curVal !== 'true' && curVal !== '1') {
          updateFieldsEl.setAttributeNS(W_NS, 'w:val', 'true');
          zip.file('word/settings.xml', new XMLSerializer().serializeToString(settingsDoc));
        }
      }
    }
  }

  // 4. Overwrite <w:footerReference> across every <w:sectPr> while keeping all <w:headerReference> and <w:titlePg> intact
  const docRoot = xmlDoc.documentElement;
  if (docRoot && !docRoot.getAttribute('xmlns:r')) {
    docRoot.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:r', R_NS);
  }

  const sectPrList = Array.from(xmlDoc.getElementsByTagNameNS(W_NS, 'sectPr'));
  for (const sectPr of sectPrList) {
    removeChildW(sectPr, ['footerReference']);

    const titlePgEl = firstChildW(sectPr, 'titlePg');
    let hasDifferentFirstPage = false;
    if (titlePgEl) {
      const val = (titlePgEl.getAttributeNS(W_NS, 'val') ?? titlePgEl.getAttribute('w:val') ?? 'true').toLowerCase();
      hasDifferentFirstPage = val !== '0' && val !== 'false';
    }

    const typesToAttach: Array<'default' | 'first' | 'even'> = ['default'];
    if (hasDifferentFirstPage) typesToAttach.push('first');
    if (hasEvenAndOddHeaders) typesToAttach.push('even');

    // Insert footerReference inside EG_HdrFtrReferences immediately after headerReference elements
    const insertAnchor = Array.from(sectPr.children).find(
      ch => ch.localName !== 'headerReference' && ch.localName !== 'footerReference'
    ) || null;

    for (const fType of typesToAttach) {
      const refEl = xmlDoc.createElementNS(W_NS, 'w:footerReference');
      refEl.setAttributeNS(W_NS, 'w:type', fType);
      refEl.setAttributeNS(R_NS, 'r:id', footerRId);
      sectPr.insertBefore(refEl, insertAnchor);
    }
  }
}

interface TiptapMark {
  type: string;
  attrs?: Record<string, any>;
}

interface FlattenedInline {
  kind: 'text' | 'mergeField' | 'hardBreak' | 'tab';
  text?: string;
  attrs?: MergeChipAttrs;
  marks: TiptapMark[];
}

function firstChildW(parent: Element | null | undefined, localName: string): Element | null {
  if (!parent) return null;
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i].localName === localName) return parent.children[i];
  }
  return null;
}

function removeChildW(parent: Element, localNames: string[]) {
  const toRemove: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    if (localNames.includes(parent.children[i].localName)) {
      toRemove.push(parent.children[i]);
    }
  }
  for (const el of toRemove) parent.removeChild(el);
}

function extractOriginalParagraphPlainText(pEl: Element): string {
  let out = '';
  const walk = (el: Element) => {
    for (let i = 0; i < el.children.length; i++) {
      const ch = el.children[i];
      if (ch.localName === 'r') {
        for (let k = 0; k < ch.children.length; k++) {
          const rn = ch.children[k];
          if (rn.localName === 't') out += rn.textContent || '';
          else if (rn.localName === 'tab') out += '\t';
          else if (rn.localName === 'br') {
            const brType = rn.getAttributeNS(W_NS, 'type') ?? rn.getAttribute('w:type') ?? '';
            if (brType.toLowerCase() !== 'page') out += '\n';
          }
        }
      } else if (ch.localName === 'sdt') {
        const sdtContent = firstChildW(ch, 'sdtContent');
        walk(sdtContent || ch);
      } else if (ch.localName === 'hyperlink' || ch.localName === 'ins' || ch.localName === 'smartTag') {
        walk(ch);
      }
    }
  };
  walk(pEl);
  return out;
}

function findFirstRunPr(pEl: Element): Element | null {
  const walk = (el: Element): Element | null => {
    for (let i = 0; i < el.children.length; i++) {
      const ch = el.children[i];
      if (ch.localName === 'r') {
        const rPr = firstChildW(ch, 'rPr');
        if (rPr) return rPr;
      } else if (ch.localName === 'sdt') {
        const found = walk(firstChildW(ch, 'sdtContent') || ch);
        if (found) return found;
      } else if (ch.localName === 'hyperlink' || ch.localName === 'ins' || ch.localName === 'smartTag') {
        const found = walk(ch);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(pEl);
}

function collectParagraphNodesByPId(contentJson: Record<string, any>): Map<number, any[]> {
  const map = new Map<number, any[]>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (
      (node.type === 'paragraph' || node.type === 'heading') &&
      typeof node.attrs?.docxPId === 'number' &&
      node.attrs.docxPId >= 0
    ) {
      const pid = node.attrs.docxPId;
      const list = map.get(pid) || [];
      list.push(node);
      map.set(pid, list);
      return;
    }
    if (Array.isArray(node.content)) {
      for (const ch of node.content) walk(ch);
    }
  };
  walk(contentJson);
  return map;
}

function flattenParagraphContent(nodes: any[]): FlattenedInline[] {
  const items: FlattenedInline[] = [];
  nodes.forEach((pNode, pIdx) => {
    if (pIdx > 0) {
      items.push({ kind: 'hardBreak', marks: [] });
    }
    const content = Array.isArray(pNode.content) ? pNode.content : [];
    for (const child of content) {
      if (!child || typeof child !== 'object') continue;
      const marks: TiptapMark[] = Array.isArray(child.marks) ? child.marks : [];
      if (child.type === 'text') {
        items.push({ kind: 'text', text: String(child.text || ''), marks });
      } else if (child.type === 'hardBreak') {
        items.push({ kind: 'hardBreak', marks });
      } else if (child.type === 'docxTab') {
        items.push({ kind: 'tab', marks });
      } else if (child.type === 'mergeField' && child.attrs) {
        items.push({
          kind: 'mergeField',
          attrs: {
            chipId: String(child.attrs.chipId || ''),
            source: child.attrs.source || 'field',
            slotId: child.attrs.slotId || undefined,
            fieldKey: String(child.attrs.fieldKey || ''),
            label: String(child.attrs.label || child.attrs.fieldKey || 'Field'),
            textTransform: child.attrs.textTransform || 'normal',
            dateFormat: child.attrs.dateFormat || 'dd/mm/yyyy'
          },
          marks
        });
      }
    }
  });
  return items;
}

/**
 * Checks whether an OOXML paragraph uses a hanging outdent (hanging > left) paired with
 * a leading <w:tab/> that was stripped for web display and must be restored on DOCX export.
 */
function needsRestoredLeadingTab(pEl: Element, inlines: FlattenedInline[]): boolean {
  if (inlines[0]?.kind === 'tab') return false;
  const pPr = firstChildW(pEl, 'pPr');
  const ind = firstChildW(pPr, 'ind');
  if (!ind) return false;
  const leftRaw =
    ind.getAttributeNS(W_NS, 'left') ??
    ind.getAttribute('w:left') ??
    ind.getAttributeNS(W_NS, 'start') ??
    ind.getAttribute('w:start');
  const hangRaw = ind.getAttributeNS(W_NS, 'hanging') ?? ind.getAttribute('w:hanging');
  const left = Number(leftRaw || '0') || 0;
  const hanging = Number(hangRaw || '0') || 0;
  if (hanging <= left) return false;

  const inspectContainer = (container: Element): boolean | null => {
    for (let i = 0; i < container.children.length; i++) {
      const ch = container.children[i];
      if (ch.localName === 'pPr' || ch.localName === 'del') continue;
      if (ch.localName === 'r') {
        for (let k = 0; k < ch.children.length; k++) {
          const rn = ch.children[k];
          if (rn.localName === 'tab') return true;
          if (rn.localName === 't' && (rn.textContent || '').length > 0) return false;
          if (rn.localName === 'br') return false;
        }
      } else if (ch.localName === 'sdt') {
        const res = inspectContainer(firstChildW(ch, 'sdtContent') || ch);
        if (res !== null) return res;
      } else if (ch.localName === 'hyperlink' || ch.localName === 'ins' || ch.localName === 'smartTag') {
        const res = inspectContainer(ch);
        if (res !== null) return res;
      }
    }
    return null;
  };
  return inspectContainer(pEl) === true;
}

/**
 * Patches the original .docx ZIP package in place using docxPId anchors so untouched paragraphs,
 * headers, footers, embedded fonts, numbering, and table structures remain 100% faithful to Word.
 */
export async function patchOriginalDocx(options: DocxPatchOptions): Promise<Blob> {
  const { originalBuffer, contentJson, resolveChip } = options;
  const zip = await JSZip.loadAsync(originalBuffer);
  const docXmlStr = await zip.file('word/document.xml')?.async('string');
  if (!docXmlStr) {
    throw new Error('Original .docx does not contain word/document.xml');
  }

  const xmlDoc = new DOMParser().parseFromString(docXmlStr, 'application/xml');
  const allParagraphs = Array.from(xmlDoc.getElementsByTagNameNS(W_NS, 'p'));
  const byPId = collectParagraphNodesByPId(contentJson);

  for (const [pid, tiptapNodes] of byPId.entries()) {
    const pEl = allParagraphs[pid];
    if (!pEl) continue;

    const inlines = flattenParagraphContent(tiptapNodes);
    const hasChip = inlines.some(it => it.kind === 'mergeField');
    const hasStyleMod = tiptapNodes.some(n => Boolean(n?.attrs?.styleModified));

    const resolvedParts = inlines.map(it => {
      if (it.kind === 'hardBreak') return { ...it, resolvedText: '\n' };
      if (it.kind === 'tab') return { ...it, resolvedText: '\t' };
      if (it.kind === 'mergeField' && it.attrs) {
        return { ...it, resolvedText: resolveChip(it.attrs).text };
      }
      return { ...it, resolvedText: it.text || '' };
    });

    const newPlainText = resolvedParts.map(p => p.resolvedText).join('');
    const origPlainText = extractOriginalParagraphPlainText(pEl);

    // Leave untouched paragraphs 100% byte-identical
    if (!hasChip && !hasStyleMod && newPlainText.replace(/[\t ]+/g, ' ').trim() === origPlainText.replace(/[\t ]+/g, ' ').trim()) {
      continue;
    }

    const restoreLeadingTab = needsRestoredLeadingTab(pEl, inlines);
    const baseRPr = findFirstRunPr(pEl);

    // Preserve any run that solely carries a hard page break (<w:br w:type="page"/>)
    const preservedPageBreakRuns: Element[] = [];
    const nodesToRemove: Element[] = [];
    for (let i = 0; i < pEl.children.length; i++) {
      const ch = pEl.children[i];
      if (ch.localName === 'del') {
        nodesToRemove.push(ch);
      } else if (
        ch.localName === 'r' ||
        ch.localName === 'hyperlink' ||
        ch.localName === 'sdt' ||
        ch.localName === 'ins' ||
        ch.localName === 'smartTag'
      ) {
        const hasPageBr = Array.from(ch.getElementsByTagNameNS(W_NS, 'br')).some(br => {
          const t = br.getAttributeNS(W_NS, 'type') ?? br.getAttribute('w:type') ?? '';
          return t.toLowerCase() === 'page';
        });
        if (hasPageBr && !(ch.textContent || '').trim()) {
          preservedPageBreakRuns.push(ch);
        } else {
          nodesToRemove.push(ch);
        }
      }
    }
    for (const rem of nodesToRemove) pEl.removeChild(rem);
    for (const pb of preservedPageBreakRuns) pEl.removeChild(pb);

    if (restoreLeadingTab) {
      const tabRun = xmlDoc.createElementNS(W_NS, 'w:r');
      tabRun.appendChild(xmlDoc.createElementNS(W_NS, 'w:tab'));
      pEl.appendChild(tabRun);
    }

    for (const part of resolvedParts) {
      if (part.kind === 'hardBreak') {
        const r = xmlDoc.createElementNS(W_NS, 'w:r');
        r.appendChild(xmlDoc.createElementNS(W_NS, 'w:br'));
        pEl.appendChild(r);
        continue;
      }
      if (part.kind === 'tab') {
        const r = xmlDoc.createElementNS(W_NS, 'w:r');
        r.appendChild(xmlDoc.createElementNS(W_NS, 'w:tab'));
        pEl.appendChild(r);
        continue;
      }

      const txt = part.resolvedText;
      if (!txt) continue;

      const r = xmlDoc.createElementNS(W_NS, 'w:r');
      const rPr = baseRPr
        ? (baseRPr.cloneNode(true) as Element)
        : xmlDoc.createElementNS(W_NS, 'w:rPr');

      const hadBaseBold = Boolean(firstChildW(rPr, 'b'));
      const hadBaseItalic = Boolean(firstChildW(rPr, 'i'));
      const hadBaseUnderline = Boolean(firstChildW(rPr, 'u'));
      removeChildW(rPr, ['b', 'bCs', 'i', 'iCs', 'u']);
      if (part.kind === 'mergeField') {
        // Strip residual placeholder yellow marker highlight once replaced with a merge field
        removeChildW(rPr, ['highlight', 'shd']);
      }

      const hasBold = part.marks.some(m => m.type === 'bold');
      const hasItalic = part.marks.some(m => m.type === 'italic');
      const hasUnderline = part.marks.some(m => m.type === 'underline');
      const textStyleMark = part.marks.find(m => m.type === 'docxTextStyle');

      if (hasBold) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:b'));
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:bCs'));
      } else if (hadBaseBold) {
        const noB = xmlDoc.createElementNS(W_NS, 'w:b');
        noB.setAttributeNS(W_NS, 'w:val', '0');
        rPr.appendChild(noB);
      }

      if (hasItalic) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:i'));
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:iCs'));
      } else if (hadBaseItalic) {
        const noI = xmlDoc.createElementNS(W_NS, 'w:i');
        noI.setAttributeNS(W_NS, 'w:val', '0');
        rPr.appendChild(noI);
      }

      if (hasUnderline) {
        const uEl = xmlDoc.createElementNS(W_NS, 'w:u');
        uEl.setAttributeNS(W_NS, 'w:val', 'single');
        rPr.appendChild(uEl);
      } else if (hadBaseUnderline) {
        const noU = xmlDoc.createElementNS(W_NS, 'w:u');
        noU.setAttributeNS(W_NS, 'w:val', 'none');
        rPr.appendChild(noU);
      }

      if (textStyleMark?.attrs) {
        if (textStyleMark.attrs.fontSize) {
          const pt = parseFloat(String(textStyleMark.attrs.fontSize).replace(/pt$/i, ''));
          if (!isNaN(pt) && pt > 0) {
            removeChildW(rPr, ['sz', 'szCs']);
            const halfPt = String(Math.round(pt * 2));
            const sz = xmlDoc.createElementNS(W_NS, 'w:sz');
            sz.setAttributeNS(W_NS, 'w:val', halfPt);
            const szCs = xmlDoc.createElementNS(W_NS, 'w:szCs');
            szCs.setAttributeNS(W_NS, 'w:val', halfPt);
            rPr.appendChild(sz);
            rPr.appendChild(szCs);
          }
        }
        if (textStyleMark.attrs.fontFamily) {
          const cleanFont = String(textStyleMark.attrs.fontFamily).split(',')[0].replace(/['"]/g, '').trim();
          if (cleanFont) {
            removeChildW(rPr, ['rFonts']);
            const rf = xmlDoc.createElementNS(W_NS, 'w:rFonts');
            rf.setAttributeNS(W_NS, 'w:ascii', cleanFont);
            rf.setAttributeNS(W_NS, 'w:hAnsi', cleanFont);
            rf.setAttributeNS(W_NS, 'w:eastAsia', cleanFont);
            rf.setAttributeNS(W_NS, 'w:cs', cleanFont);
            rPr.appendChild(rf);
          }
        }
        if (textStyleMark.attrs.color) {
          const hex = String(textStyleMark.attrs.color).replace('#', '').toUpperCase();
          if (/^[0-9A-F]{6}$/.test(hex)) {
            removeChildW(rPr, ['color']);
            const col = xmlDoc.createElementNS(W_NS, 'w:color');
            col.setAttributeNS(W_NS, 'w:val', hex);
            rPr.appendChild(col);
          }
        }
      }

      if (rPr.children.length > 0) {
        r.appendChild(rPr);
      }

      const tEl = xmlDoc.createElementNS(W_NS, 'w:t');
      tEl.setAttributeNS(XML_NS, 'xml:space', 'preserve');
      tEl.textContent = txt;
      r.appendChild(tEl);
      pEl.appendChild(r);
    }

    for (const pb of preservedPageBreakRuns) {
      pEl.appendChild(pb);
    }
  }

  const { standardFooter } = options;
  if (standardFooter && (standardFooter.templateId || standardFooter.version)) {
    await applyStandardDocxFooter(zip, xmlDoc, standardFooter);
  }

  const serialized = new XMLSerializer().serializeToString(xmlDoc);
  zip.file('word/document.xml', serialized);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
}
