import JSZip from 'jszip';
import type { MergeChipAttrs } from '../components/contracts/tiptap/ContractEditorContext';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export interface DocxPatchOptions {
  originalBuffer: ArrayBuffer;
  contentJson: Record<string, any>;
  resolveChip: (attrs: MergeChipAttrs) => { text: string; isMissing?: boolean };
}

interface TiptapMark {
  type: string;
  attrs?: Record<string, any>;
}

interface FlattenedInline {
  kind: 'text' | 'mergeField' | 'hardBreak';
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
          else if (rn.localName === 'tab') out += '    ';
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

    const resolvedParts = inlines.map(it => {
      if (it.kind === 'hardBreak') return { ...it, resolvedText: '\n' };
      if (it.kind === 'mergeField' && it.attrs) {
        return { ...it, resolvedText: resolveChip(it.attrs).text };
      }
      return { ...it, resolvedText: it.text || '' };
    });

    const newPlainText = resolvedParts.map(p => p.resolvedText).join('');
    const origPlainText = extractOriginalParagraphPlainText(pEl);

    // Leave untouched paragraphs 100% byte-identical
    if (!hasChip && newPlainText === origPlainText) {
      continue;
    }

    const baseRPr = findFirstRunPr(pEl);

    // Preserve any run that solely carries a hard page break (<w:br w:type="page"/>)
    const preservedPageBreakRuns: Element[] = [];
    const nodesToRemove: Element[] = [];
    for (let i = 0; i < pEl.children.length; i++) {
      const ch = pEl.children[i];
      if (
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

    for (const part of resolvedParts) {
      if (part.kind === 'hardBreak') {
        const r = xmlDoc.createElementNS(W_NS, 'w:r');
        r.appendChild(xmlDoc.createElementNS(W_NS, 'w:br'));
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

  const serialized = new XMLSerializer().serializeToString(xmlDoc);
  zip.file('word/document.xml', serialized);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
}
