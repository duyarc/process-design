import { Extension, Mark, Node, mergeAttributes, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import PageBreakNodeView from './PageBreakNodeView';
import type { HardPageBreakLayout } from './ContractEditorContext';
import { formatStandardFooterCode } from '../../../utils/contractUtils';

export const DOCX_PX_PER_MM = 96 / 25.4;

/**
 * Strips potentially unsafe tags/handlers from parsed OOXML header/footer fragments while keeping safe image data URIs.
 */
export function sanitizeHeaderFooterHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, style, link, meta').forEach(el => el.remove());
  doc.querySelectorAll('*').forEach(el => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'src') {
        const lower = val.toLowerCase();
        if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || (lower.startsWith('data:') && !lower.startsWith('data:image/'))) {
          el.removeAttribute(attr.name);
        }
      }
    }
  });
  return doc.body.innerHTML;
}

/**
 * Substitutes Word dynamic PAGE / NUMPAGES / SECTIONPAGES field tokens inside rendered header/footer HTML.
 */
export function resolveHeaderFooterTokens(
  html: string,
  pageNum: number,
  numPages: number,
  sectionPages: number
): string {
  if (!html) return '';
  return html.replace(
    /<span([^>]*?)data-hf-token=["'](page|numpages|sectionpages)["']([^>]*)>[\s\S]*?<\/span>/gi,
    (_full, before, token, after) => {
      const key = String(token).toLowerCase();
      const val = key === 'numpages' ? numPages : key === 'sectionpages' ? sectionPages : pageNum;
      return `<span${before}data-hf-token="${key}"${after}>${val}</span>`;
    }
  );
}

export interface StandardFooterOverride {
  html: string;
  key: string;
}

/**
 * Builds clean 2-column HTML matching the standardized `.docx` OOXML footer
 * (`<templateId> · v<version>` on left, dynamic `PAGE / NUMPAGES` on right).
 */
export function buildStandardFooterHtml(templateId: string, version?: string): string {
  const code = formatStandardFooterCode(templateId, version)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return [
    '<div style="display:flex;align-items:center;justify-content:space-between;width:100%;border-top:0.5pt solid #cbd5e1;padding-top:4px;font-size:9pt;line-height:1.3;color:#64748b;">',
    `<span>${code}</span>`,
    '<span style="font-variant-numeric:tabular-nums;"><span data-hf-token="page">1</span> / <span data-hf-token="numpages">1</span></span>',
    '</div>'
  ].join('');
}

function hashHfString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return h;
}

/**
 * Top-level ProseMirror document node constraining body content into ordered section sheets (`docSection+`).
 */
export const ContractDocumentExtension = Node.create({
  name: 'doc',
  topNode: true,
  content: 'docSection+'
});

function parseNumericAttr(el: HTMLElement, attr: string, fallback: number): number {
  const raw = el.getAttribute(attr);
  if (!raw) return fallback;
  const num = parseFloat(raw);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Section sheet node holding OOXML page geometry (portrait/landscape, dimensions, margins) and header/footer fragments.
 */
export const DocSectionExtension = Node.create({
  name: 'docSection',
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      orientation: {
        default: 'portrait',
        parseHTML: el => (el.getAttribute('data-orientation') === 'landscape' ? 'landscape' : 'portrait'),
        renderHTML: attrs => ({ 'data-orientation': attrs.orientation || 'portrait' })
      },
      widthMm: {
        default: 210,
        parseHTML: el => parseNumericAttr(el, 'data-w-mm', 210),
        renderHTML: attrs => ({ 'data-w-mm': String(attrs.widthMm ?? 210) })
      },
      heightMm: {
        default: 297,
        parseHTML: el => parseNumericAttr(el, 'data-h-mm', 297),
        renderHTML: attrs => ({ 'data-h-mm': String(attrs.heightMm ?? 297) })
      },
      marginTopMm: {
        default: 20,
        parseHTML: el => parseNumericAttr(el, 'data-mt-mm', 20),
        renderHTML: attrs => ({ 'data-mt-mm': String(attrs.marginTopMm ?? 20) })
      },
      marginBottomMm: {
        default: 20,
        parseHTML: el => parseNumericAttr(el, 'data-mb-mm', 20),
        renderHTML: attrs => ({ 'data-mb-mm': String(attrs.marginBottomMm ?? 20) })
      },
      marginLeftMm: {
        default: 20,
        parseHTML: el => parseNumericAttr(el, 'data-ml-mm', 20),
        renderHTML: attrs => ({ 'data-ml-mm': String(attrs.marginLeftMm ?? 20) })
      },
      marginRightMm: {
        default: 20,
        parseHTML: el => parseNumericAttr(el, 'data-mr-mm', 20),
        renderHTML: attrs => ({ 'data-mr-mm': String(attrs.marginRightMm ?? 20) })
      },
      headerMm: {
        default: 12.7,
        parseHTML: el => parseNumericAttr(el, 'data-hdr-mm', 12.7),
        renderHTML: attrs => ({ 'data-hdr-mm': String(attrs.headerMm ?? 12.7) })
      },
      footerMm: {
        default: 12.7,
        parseHTML: el => parseNumericAttr(el, 'data-ftr-mm', 12.7),
        renderHTML: attrs => ({ 'data-ftr-mm': String(attrs.footerMm ?? 12.7) })
      },
      breakType: {
        default: 'nextPage',
        parseHTML: el => el.getAttribute('data-break-type') || 'nextPage',
        renderHTML: attrs => ({ 'data-break-type': attrs.breakType || 'nextPage' })
      },
      differentFirstPage: {
        default: false,
        parseHTML: el => el.getAttribute('data-title-pg') === 'true',
        renderHTML: attrs => (attrs.differentFirstPage ? { 'data-title-pg': 'true' } : {})
      },
      pageNumberStart: {
        default: null,
        parseHTML: el => {
          const raw = el.getAttribute('data-pg-start');
          if (!raw) return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : null;
        },
        renderHTML: attrs => (typeof attrs.pageNumberStart === 'number' ? { 'data-pg-start': String(attrs.pageNumberStart) } : {})
      },
      headerDefaultHtml: {
        default: '',
        parseHTML: el => el.getAttribute('data-hdr-default') || '',
        renderHTML: attrs => (attrs.headerDefaultHtml ? { 'data-hdr-default': attrs.headerDefaultHtml } : {})
      },
      headerFirstHtml: {
        default: '',
        parseHTML: el => el.getAttribute('data-hdr-first') || '',
        renderHTML: attrs => (attrs.headerFirstHtml ? { 'data-hdr-first': attrs.headerFirstHtml } : {})
      },
      footerDefaultHtml: {
        default: '',
        parseHTML: el => el.getAttribute('data-ftr-default') || '',
        renderHTML: attrs => (attrs.footerDefaultHtml ? { 'data-ftr-default': attrs.footerDefaultHtml } : {})
      },
      footerFirstHtml: {
        default: '',
        parseHTML: el => el.getAttribute('data-ftr-first') || '',
        renderHTML: attrs => (attrs.footerFirstHtml ? { 'data-ftr-first': attrs.footerFirstHtml } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'section[data-docx-section]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const wMm = Number(node.attrs.widthMm) || 210;
    const mt = Number(node.attrs.marginTopMm) || 20;
    const mb = Number(node.attrs.marginBottomMm) || 20;
    const ml = Number(node.attrs.marginLeftMm) || 20;
    const mr = Number(node.attrs.marginRightMm) || 20;
    const hdrMm = Number(node.attrs.headerMm) || 12.7;
    const ftrMm = Number(node.attrs.footerMm) || 12.7;
    const widthPx = Math.max(420, Math.round(wMm * DOCX_PX_PER_MM));

    return [
      'section',
      mergeAttributes(HTMLAttributes, {
        class: 'contract-doc-section',
        'data-docx-section': 'true',
        style: [
          `width:${widthPx}px`,
          `max-width:none`,
          `--sec-pad-top:${mt}mm`,
          `--sec-pad-bottom:${mb}mm`,
          `--sec-pad-left:${ml}mm`,
          `--sec-pad-right:${mr}mm`,
          `--sec-header-mm:${hdrMm}mm`,
          `--sec-footer-mm:${ftrMm}mm`
        ].join(';')
      }),
      0
    ];
  }
});

/**
 * Adds OOXML fidelity attributes (docxPId anchor, paragraph spacing, lineHeight, indentation,
 * and CSS-only legal list prefix) onto Tiptap's paragraph and heading nodes.
 */
export const DocxBlockAttributesExtension = Extension.create({
  name: 'docxBlockAttrs',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          docxPId: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-docx-pid');
              if (raw === null || raw === '') return null;
              const n = parseInt(raw, 10);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs => (typeof attrs.docxPId === 'number' ? { 'data-docx-pid': String(attrs.docxPId) } : {})
          },
          marginTopPt: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-mt');
              if (!raw) return null;
              const n = parseFloat(raw);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs =>
              typeof attrs.marginTopPt === 'number' && attrs.marginTopPt > 0
                ? { 'data-mt': String(attrs.marginTopPt), style: `margin-top: ${attrs.marginTopPt}pt` }
                : {}
          },
          marginBottomPt: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-mb');
              if (raw === null || raw === '') return null;
              const n = parseFloat(raw);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs =>
              typeof attrs.marginBottomPt === 'number'
                ? { 'data-mb': String(attrs.marginBottomPt), style: `margin-bottom: ${attrs.marginBottomPt}pt` }
                : {}
          },
          lineHeight: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-lh');
              if (!raw) return null;
              const n = parseFloat(raw);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs =>
              typeof attrs.lineHeight === 'number'
                ? { 'data-lh': String(attrs.lineHeight), style: `line-height: ${attrs.lineHeight}` }
                : {}
          },
          indentLeftPt: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-il');
              if (!raw) return null;
              const n = parseFloat(raw);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs =>
              typeof attrs.indentLeftPt === 'number' && attrs.indentLeftPt > 0
                ? { 'data-il': String(attrs.indentLeftPt), style: `padding-left: ${attrs.indentLeftPt}pt` }
                : {}
          },
          firstLinePt: {
            default: null,
            parseHTML: el => {
              const raw = el.getAttribute('data-fi');
              if (!raw) return null;
              const n = parseFloat(raw);
              return isNaN(n) ? null : n;
            },
            renderHTML: attrs => {
              if (typeof attrs.firstLinePt !== 'number' || attrs.firstLinePt === 0) return {};
              const il = typeof attrs.indentLeftPt === 'number' && attrs.indentLeftPt > 0 ? attrs.indentLeftPt : 0;
              const clampedFi = attrs.firstLinePt < -il ? -il : attrs.firstLinePt;
              if (clampedFi === 0) return {};
              return { 'data-fi': String(clampedFi), style: `text-indent: ${clampedFi}pt` };
            }
          },
          listPrefix: {
            default: null,
            parseHTML: el => el.getAttribute('data-docx-num') || null,
            renderHTML: attrs => (attrs.listPrefix ? { 'data-docx-num': attrs.listPrefix } : {})
          },
          styleModified: {
            default: false,
            parseHTML: el => el.getAttribute('data-style-modified') === 'true',
            renderHTML: attrs => (attrs.styleModified ? { 'data-style-modified': 'true' } : {})
          }
        }
      }
    ];
  }
});

/**
 * Inline mark preserving non-default Word font size, font family, and text color.
 */
export const DocxTextStyleMark = Mark.create({
  name: 'docxTextStyle',

  addAttributes() {
    return {
      fontSize: {
        default: null,
        parseHTML: el => el.style.fontSize || null,
        renderHTML: attrs => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {})
      },
      fontFamily: {
        default: null,
        parseHTML: el => el.style.fontFamily || null,
        renderHTML: attrs => (attrs.fontFamily ? { style: `font-family: ${attrs.fontFamily}` } : {})
      },
      color: {
        default: null,
        parseHTML: el => el.style.color || null,
        renderHTML: attrs => (attrs.color ? { style: `color: ${attrs.color}` } : {})
      },
      backgroundColor: {
        default: null,
        parseHTML: el => el.style.backgroundColor || null,
        renderHTML: attrs => (attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-docx-style]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-docx-style': 'true' }, HTMLAttributes), 0];
  }
});

/**
 * Extends Tiptap Table with an explicit Word border flag (`data-bordered="true"|"false"`).
 */
export const DocxTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      bordered: {
        default: true,
        parseHTML: el => el.getAttribute('data-bordered') !== 'false',
        renderHTML: attrs => ({ 'data-bordered': attrs.bordered === false ? 'false' : 'true' })
      }
    };
  }
});

function cellExtraAttributes(parentAttrs: Record<string, any> | undefined) {
  return {
    ...(parentAttrs || {}),
    backgroundColor: {
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-bg') || null,
      renderHTML: (attrs: Record<string, any>) =>
        attrs.backgroundColor
          ? { 'data-bg': attrs.backgroundColor, style: `background-color: ${attrs.backgroundColor}` }
          : {}
    },
    darkBg: {
      default: false,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-dark-bg') === 'true',
      renderHTML: (attrs: Record<string, any>) => (attrs.darkBg ? { 'data-dark-bg': 'true' } : {})
    },
    verticalAlign: {
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-valign') || null,
      renderHTML: (attrs: Record<string, any>) =>
        attrs.verticalAlign
          ? {
              'data-valign': attrs.verticalAlign,
              style: `vertical-align: ${attrs.verticalAlign === 'center' ? 'middle' : attrs.verticalAlign}`
            }
          : {}
    }
  };
}

export const DocxTableCell = TableCell.extend({
  addAttributes() {
    return cellExtraAttributes(this.parent?.());
  }
});

export const DocxTableHeader = TableHeader.extend({
  addAttributes() {
    return cellExtraAttributes(this.parent?.());
  }
});

/**
 * Hard Word page break block node (`<w:br w:type="page"/>` / `<w:pageBreakBefore/>`).
 */
export const PageBreakExtension = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'div[data-page-break]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': 'true' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PageBreakNodeView);
  }
});

export interface A4SoftBreakSpec {
  pos: number;
  remainingBottomPx: number;
  pageNum: number;
  prevFooterHtml: string;
  nextHeaderHtml: string;
}

export interface PaginationDecorationSpec {
  sectionHeaders: Array<{ pos: number; html: string }>;
  sectionFooters: Array<{ pos: number; remainingBottomPx: number; html: string }>;
  softBreaks: A4SoftBreakSpec[];
}

export const a4PaginationPluginKey = new PluginKey<DecorationSet>('a4Pagination');

function createMarginBandEl(kind: 'header' | 'footer', html: string): HTMLElement {
  const band = document.createElement('div');
  band.className = 'contract-hf-band contract-hf-content';
  const pad =
    kind === 'header'
      ? 'var(--sec-header-mm, 12.7mm) var(--sec-pad-right, 20mm) 4px var(--sec-pad-left, 20mm)'
      : '4px var(--sec-pad-right, 20mm) var(--sec-footer-mm, 12.7mm) var(--sec-pad-left, 20mm)';
  const minH = kind === 'header' ? 'var(--sec-pad-top, 20mm)' : 'var(--sec-pad-bottom, 20mm)';
  const justify = kind === 'header' ? 'flex-start' : 'flex-end';
  band.style.cssText = [
    `min-height:${minH}`,
    `padding:${pad}`,
    'box-sizing:border-box',
    'font-size:9pt',
    'color:#374151',
    'overflow:hidden',
    'display:flex',
    'flex-direction:column',
    `justify-content:${justify}`
  ].join(';');
  if (html) {
    band.innerHTML = sanitizeHeaderFooterHtml(html);
  }
  return band;
}

function createSectionHeaderWidget(html: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'contract-sec-header-widget';
  wrap.setAttribute('contenteditable', 'false');
  wrap.style.cssText =
    'position:relative;margin:0 calc(-1 * var(--sec-pad-right, 20mm)) 0 calc(-1 * var(--sec-pad-left, 20mm));user-select:none;pointer-events:none;';
  wrap.appendChild(createMarginBandEl('header', html));
  return wrap;
}

function createSectionFooterWidget(remainingBottomPx: number, html: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'contract-sec-footer-widget';
  wrap.setAttribute('contenteditable', 'false');
  wrap.style.cssText = [
    'position:relative',
    'margin:0 calc(-1 * var(--sec-pad-right, 20mm)) 0 calc(-1 * var(--sec-pad-left, 20mm))',
    `padding-top:${Math.max(0, Math.round(remainingBottomPx))}px`,
    'user-select:none',
    'pointer-events:none'
  ].join(';');
  wrap.appendChild(createMarginBandEl('footer', html));
  return wrap;
}

function createSoftPageBreakWidget(spec: A4SoftBreakSpec): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'contract-soft-page-break';
  wrap.setAttribute('contenteditable', 'false');
  wrap.style.cssText =
    'position:relative;margin:0 calc(-1 * var(--sec-pad-right, 20mm) - 1px) 0 calc(-1 * var(--sec-pad-left, 20mm) - 1px);user-select:none;pointer-events:none;';

  const prevBottom = document.createElement('div');
  prevBottom.style.cssText = [
    `padding-top:${Math.max(0, Math.round(spec.remainingBottomPx))}px`,
    'background:#ffffff',
    'border-left:1px solid var(--neutral-border)',
    'border-right:1px solid var(--neutral-border)',
    'border-bottom:1px solid #cbd5e1',
    'border-bottom-left-radius:6px',
    'border-bottom-right-radius:6px',
    'box-shadow:0 3px 6px rgba(15, 23, 42, 0.06)'
  ].join(';');
  prevBottom.appendChild(createMarginBandEl('footer', spec.prevFooterHtml));

  const gap = document.createElement('div');
  gap.style.cssText = 'height:22px;background:var(--neutral-bg);';

  const nextTop = document.createElement('div');
  nextTop.style.cssText = [
    'position:relative',
    'background:#ffffff',
    'border-top:1px solid #cbd5e1',
    'border-left:1px solid var(--neutral-border)',
    'border-right:1px solid var(--neutral-border)',
    'border-top-left-radius:6px',
    'border-top-right-radius:6px',
    'box-shadow:0 -2px 4px rgba(15, 23, 42, 0.03)'
  ].join(';');
  nextTop.appendChild(createMarginBandEl('header', spec.nextHeaderHtml));

  wrap.appendChild(prevBottom);
  wrap.appendChild(gap);
  wrap.appendChild(nextTop);
  return wrap;
}

/**
 * Renders per-section headers/footers and multi-page separators without splitting the ProseMirror document.
 */
export const A4PaginationExtension = Extension.create({
  name: 'a4Pagination',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: a4PaginationPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, prev) {
            const payload = tr.getMeta(a4PaginationPluginKey) as PaginationDecorationSpec | undefined;
            if (payload && Array.isArray(payload.softBreaks)) {
              const docSize = tr.doc.content.size;
              const decos: Decoration[] = [];

              for (const hdr of payload.sectionHeaders || []) {
                if (hdr.pos >= 0 && hdr.pos <= docSize) {
                  decos.push(
                    Decoration.widget(hdr.pos, () => createSectionHeaderWidget(hdr.html), {
                      side: -1,
                      ignoreSelection: true,
                      key: `sechdr_${hdr.pos}_${hdr.html.length}`
                    })
                  );
                }
              }

              for (const sb of payload.softBreaks) {
                if (sb.pos >= 0 && sb.pos <= docSize) {
                  decos.push(
                    Decoration.widget(sb.pos, () => createSoftPageBreakWidget(sb), {
                      side: -1,
                      ignoreSelection: true,
                      key: `a4pb_${sb.pos}_${Math.round(sb.remainingBottomPx / 4)}_${hashHfString(sb.prevFooterHtml)}_${sb.nextHeaderHtml.length}`
                    })
                  );
                }
              }

              for (const ftr of payload.sectionFooters || []) {
                if (ftr.pos >= 0 && ftr.pos <= docSize) {
                  decos.push(
                    Decoration.widget(ftr.pos, () => createSectionFooterWidget(ftr.remainingBottomPx, ftr.html), {
                      side: 1,
                      ignoreSelection: true,
                      key: `secftr_${ftr.pos}_${Math.round(ftr.remainingBottomPx / 4)}_${hashHfString(ftr.html)}`
                    })
                  );
                }
              }

              return DecorationSet.create(tr.doc, decos);
            }
            if (tr.docChanged) {
              return prev.map(tr.mapping, tr.doc);
            }
            return prev;
          }
        },
        props: {
          decorations(state) {
            return a4PaginationPluginKey.getState(state);
          }
        }
      })
    ];
  }
});

const docxTabAlignPluginKey = new PluginKey('docxTabAlign');
const DOCX_PT_TO_PX = 96 / 72;

/**
 * Inline Word tab-stop node that measures paragraph tab stops in DOM coordinates
 * so label/colon columns align cleanly without collapsing to single spaces.
 */
export const DocxTabExtension = Node.create({
  name: 'docxTab',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      stops: {
        default: '',
        parseHTML: el => el.getAttribute('data-tab-stops') || '',
        renderHTML: attrs => (attrs.stops ? { 'data-tab-stops': String(attrs.stops) } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-docx-tab]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-docx-tab': 'true',
        class: 'docx-tab-stop',
        contenteditable: 'false'
      }),
      '\u200B'
    ];
  },

  renderText() {
    return '\t';
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: docxTabAlignPluginKey,
        view(editorView) {
          let rafId = 0;

          const alignTabs = () => {
            rafId = 0;
            const root = editorView.dom;
            if (!root || !root.isConnected) return;
            const tabs = root.querySelectorAll<HTMLElement>('span[data-docx-tab="true"]');
            if (tabs.length === 0) return;

            const byBlock = new Map<HTMLElement, HTMLElement[]>();
            tabs.forEach(tabEl => {
              const block = tabEl.closest('p, h1, h2, h3, td, th') as HTMLElement | null;
              if (!block) return;
              const arr = byBlock.get(block);
              if (arr) arr.push(tabEl);
              else byBlock.set(block, [tabEl]);
            });

            byBlock.forEach((blockTabs, block) => {
              const blockRect = block.getBoundingClientRect();
              if (blockRect.width <= 0) return;
              const cs = window.getComputedStyle(block);
              const padRight = parseFloat(cs.paddingRight || '0') || 0;
              const originX = blockRect.left;
              const contentRight = blockRect.right - padRight;

              for (const tabEl of blockTabs) {
                const rawStopsAttr = tabEl.getAttribute('data-tab-stops') || '';
                const rawStopsPx = rawStopsAttr
                  ? rawStopsAttr
                      .split(',')
                      .map(v => parseFloat(v) * DOCX_PT_TO_PX)
                      .filter(n => Number.isFinite(n) && n > 0)
                  : [];

                const tabLeft = tabEl.getBoundingClientRect().left;
                const relX = Math.max(0, tabLeft - originX);
                const targetX =
                  rawStopsPx.find(s => s >= relX + 8) ?? Math.ceil((relX + 8) / 48) * 48;
                const maxAvail = Math.max(8, contentRight - tabLeft - 8);
                const widthPx = Math.round(Math.max(8, Math.min(targetX - relX, maxAvail)));
                const nextWidth = `${widthPx}px`;
                if (tabEl.style.width !== nextWidth) {
                  tabEl.style.width = nextWidth;
                }
              }
            });
          };

          const scheduleAlign = () => {
            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(alignTabs);
          };

          scheduleAlign();
          if (typeof document !== 'undefined' && document.fonts?.ready) {
            document.fonts.ready.then(scheduleAlign).catch(() => {});
          }

          let ro: ResizeObserver | null = null;
          if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(scheduleAlign);
            ro.observe(editorView.dom);
          }

          return {
            update(view, prevState) {
              if (view.state.doc !== prevState.doc) {
                scheduleAlign();
              }
            },
            destroy() {
              if (rafId) cancelAnimationFrame(rafId);
              ro?.disconnect();
            }
          };
        }
      })
    ];
  }
});

/**
 * Shared CSS rules for centered multi-section A4/Landscape Word fidelity rendering across Builder & Filler.
 */
export const CONTRACT_CANVAS_CSS = `
  .contract-canvas-stage .ProseMirror {
    outline: none;
  }
  .contract-doc-section {
    position: relative;
    margin: 0 auto 22px auto;
    background: #ffffff;
    border: 1px solid var(--neutral-border);
    border-radius: 6px;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
    padding: 0 var(--sec-pad-right, 20mm) 0 var(--sec-pad-left, 20mm);
    box-sizing: border-box;
  }
  .contract-doc-section:last-child {
    margin-bottom: 0;
  }
  .contract-hf-content p {
    margin: 0;
  }
  .contract-hf-content table {
    width: 100%;
    border-collapse: collapse;
    margin: 0;
    border: none;
  }
  .contract-hf-content th,
  .contract-hf-content td {
    border: none;
    padding: 1px 4px;
    background: transparent;
    vertical-align: middle;
  }
  .contract-canvas-stage .ProseMirror p {
    margin: 0 0 0.45em 0;
  }
  .contract-canvas-stage .ProseMirror p[data-docx-num]::before {
    content: attr(data-docx-num) " ";
    font-weight: inherit;
  }
  .contract-canvas-stage .ProseMirror span[data-docx-tab="true"] {
    display: inline-block;
    width: 24px;
    height: 1px;
    vertical-align: baseline;
    pointer-events: none;
  }
  .contract-canvas-stage .ProseMirror h1,
  .contract-canvas-stage .ProseMirror h2,
  .contract-canvas-stage .ProseMirror h3 {
    margin: 0.65em 0 0.3em 0;
    line-height: 1.3;
  }
  .contract-canvas-stage .ProseMirror table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    margin: 0.45em 0;
  }
  .contract-canvas-stage .ProseMirror th,
  .contract-canvas-stage .ProseMirror td {
    padding: 4px 7px;
    vertical-align: top;
    text-align: left;
    word-wrap: break-word;
  }
  .contract-canvas-stage .ProseMirror table[data-bordered="true"] th,
  .contract-canvas-stage .ProseMirror table[data-bordered="true"] td {
    border: 1px solid #64748b;
  }
  .contract-canvas-stage .ProseMirror table[data-bordered="false"] th,
  .contract-canvas-stage .ProseMirror table[data-bordered="false"] td {
    border: 1px solid transparent;
  }
  .contract-canvas-stage[data-edit-mode="true"] .ProseMirror table[data-bordered="false"]:hover th,
  .contract-canvas-stage[data-edit-mode="true"] .ProseMirror table[data-bordered="false"]:hover td {
    border: 1px dashed rgba(148, 163, 184, 0.38);
  }
  .contract-canvas-stage .ProseMirror td[data-dark-bg="true"],
  .contract-canvas-stage .ProseMirror th[data-dark-bg="true"] {
    color: #ffffff;
  }
  .contract-canvas-stage .ProseMirror td[data-bg],
  .contract-canvas-stage .ProseMirror th[data-bg] {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .contract-canvas-stage .ProseMirror th {
    background: #f8fafc;
    font-weight: 600;
  }
  @media print {
    .contract-print-canvas {
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      margin: 0 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .contract-print-canvas .contract-doc-section {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      page: contract-portrait;
    }
    .contract-print-canvas .contract-doc-section[data-orientation="landscape"] {
      page: contract-landscape;
    }
    .contract-print-canvas .contract-doc-section + .contract-doc-section {
      page-break-before: always !important;
      break-before: page !important;
    }
    .contract-print-canvas .contract-soft-page-break,
    .contract-print-canvas .contract-sec-header-widget,
    .contract-print-canvas .contract-sec-footer-widget {
      display: none !important;
    }
    .contract-print-canvas .contract-hard-page-break {
      height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      page-break-before: always !important;
      break-before: page !important;
    }
    .contract-print-canvas .contract-hard-page-break > * {
      display: none !important;
    }
    .contract-print-canvas .ProseMirror table[data-bordered="false"] th,
    .contract-print-canvas .ProseMirror table[data-bordered="false"] td {
      border: none !important;
    }
    .contract-print-canvas .ProseMirror table[data-bordered="true"] th,
    .contract-print-canvas .ProseMirror table[data-bordered="true"] td {
      border-color: #64748b;
    }
    .contract-print-canvas .ProseMirror h1,
    .contract-print-canvas .ProseMirror h2,
    .contract-print-canvas .ProseMirror h3 {
      page-break-after: avoid !important;
      break-after: avoid !important;
    }
  }
`;

/**
 * Runs 2-pass per-section DOM height measurement across all docSection nodes
 * and emits PaginationDecorationSpec + hardBreakLayouts + deterministic signature.
 */
export function computeDocumentPaginationSpec(
  editor: Editor,
  fallbackMargins: { marginTopMm?: number; marginBottomMm?: number },
  overrideFooter?: StandardFooterOverride | null
): {
  spec: PaginationDecorationSpec;
  hardBreakLayouts: Record<number, HardPageBreakLayout>;
  signature: string;
} {
  interface RawSectionMeasure {
    secStartPos: number;
    secEndPos: number;
    differentFirstPage: boolean;
    pageNumberStart: number | null;
    headerDefaultHtml: string;
    headerFirstHtml: string;
    footerDefaultHtml: string;
    footerFirstHtml: string;
    sectionPageCount: number;
    lastPageRemainingPx: number;
    breaks: Array<{
      pos: number;
      remainingBottomPx: number;
      pageIdxInSec: number;
      isHard: boolean;
    }>;
  }

  const measuredSections: RawSectionMeasure[] = [];

  editor.state.doc.forEach((secNode, secOffset) => {
    if (secNode.type.name !== 'docSection') return;

    const attrs = secNode.attrs || {};
    const heightMm = Number(attrs.heightMm) || 297;
    const marginTopMm = Number(attrs.marginTopMm) || fallbackMargins.marginTopMm || 20;
    const marginBottomMm = Number(attrs.marginBottomMm) || fallbackMargins.marginBottomMm || 20;
    const usablePagePx = Math.max(240, (heightMm - marginTopMm - marginBottomMm) * DOCX_PX_PER_MM);

    const breaks: RawSectionMeasure['breaks'] = [];
    let pageIdxInSec = 0;
    let accHeight = 0;

    secNode.forEach((child, relOffset) => {
      const absPos = secOffset + 1 + relOffset;
      if (child.type.name === 'pageBreak') {
        breaks.push({
          pos: absPos,
          remainingBottomPx: Math.max(0, Math.round(usablePagePx - accHeight)),
          pageIdxInSec,
          isHard: true
        });
        pageIdxInSec += 1;
        accHeight = 0;
        return;
      }

      const dom = editor.view.nodeDOM(absPos) as HTMLElement | null;
      if (!dom || typeof dom.getBoundingClientRect !== 'function') return;
      const rect = dom.getBoundingClientRect();
      const mb = parseFloat(window.getComputedStyle(dom).marginBottom || '0') || 0;
      const blockHeight = rect.height + mb;

      if (accHeight > 0 && accHeight + blockHeight > usablePagePx) {
        breaks.push({
          pos: absPos,
          remainingBottomPx: Math.max(0, Math.round(usablePagePx - accHeight)),
          pageIdxInSec,
          isHard: false
        });
        pageIdxInSec += 1;
        if (blockHeight > usablePagePx) {
          const extraPages = Math.floor(blockHeight / usablePagePx);
          pageIdxInSec += extraPages;
          accHeight = Math.round(blockHeight % usablePagePx);
        } else {
          accHeight = blockHeight;
        }
      } else if (accHeight === 0 && blockHeight > usablePagePx) {
        const extraPages = Math.floor(blockHeight / usablePagePx);
        pageIdxInSec += extraPages;
        accHeight = Math.round(blockHeight % usablePagePx);
      } else {
        accHeight += blockHeight;
      }
    });

    const sectionPageCount = pageIdxInSec + 1;
    const lastPageRemainingPx = accHeight > 0 ? Math.max(0, Math.round(usablePagePx - accHeight)) : 0;

    measuredSections.push({
      secStartPos: secOffset + 1,
      secEndPos: secOffset + secNode.nodeSize - 1,
      differentFirstPage: Boolean(attrs.differentFirstPage),
      pageNumberStart: typeof attrs.pageNumberStart === 'number' ? attrs.pageNumberStart : null,
      headerDefaultHtml: String(attrs.headerDefaultHtml || ''),
      headerFirstHtml: String(attrs.headerFirstHtml || ''),
      footerDefaultHtml: String(attrs.footerDefaultHtml || ''),
      footerFirstHtml: String(attrs.footerFirstHtml || ''),
      sectionPageCount,
      lastPageRemainingPx,
      breaks
    });
  });

  const totalDocPages = measuredSections.reduce((sum, s) => sum + s.sectionPageCount, 0) || 1;
  const spec: PaginationDecorationSpec = {
    sectionHeaders: [],
    sectionFooters: [],
    softBreaks: []
  };
  const nextHardLayouts: Record<number, HardPageBreakLayout> = {};
  let prevLastDisplayedPage = 0;

  for (const sec of measuredSections) {
    const startNum =
      typeof sec.pageNumberStart === 'number' && sec.pageNumberStart >= 1
        ? sec.pageNumberStart
        : prevLastDisplayedPage + 1;

    const resolveBand = (kind: 'header' | 'footer', localPageIdx: number): string => {
      const dispNum = startNum + localPageIdx;
      const raw =
        kind === 'header'
          ? sec.differentFirstPage && localPageIdx === 0
            ? sec.headerFirstHtml
            : sec.headerDefaultHtml
          : overrideFooter?.html
            ? overrideFooter.html
            : sec.differentFirstPage && localPageIdx === 0
              ? sec.footerFirstHtml
              : sec.footerDefaultHtml;
      return resolveHeaderFooterTokens(raw, dispNum, totalDocPages, sec.sectionPageCount);
    };

    spec.sectionHeaders.push({
      pos: sec.secStartPos,
      html: resolveBand('header', 0)
    });

    for (const brk of sec.breaks) {
      const prevFooterHtml = resolveBand('footer', brk.pageIdxInSec);
      const nextHeaderHtml = resolveBand('header', brk.pageIdxInSec + 1);
      if (brk.isHard) {
        nextHardLayouts[brk.pos] = {
          remainingBottomPx: brk.remainingBottomPx,
          prevFooterHtml,
          nextHeaderHtml
        };
      } else {
        spec.softBreaks.push({
          pos: brk.pos,
          remainingBottomPx: brk.remainingBottomPx,
          pageNum: startNum + brk.pageIdxInSec + 1,
          prevFooterHtml,
          nextHeaderHtml
        });
      }
    }

    spec.sectionFooters.push({
      pos: sec.secEndPos,
      remainingBottomPx: sec.lastPageRemainingPx,
      html: resolveBand('footer', sec.sectionPageCount - 1)
    });

    prevLastDisplayedPage = startNum + sec.sectionPageCount - 1;
  }

  const signature = [
    overrideFooter?.key || '',
    spec.sectionHeaders.map(h => `${h.pos}:${h.html.length}`).join(','),
    spec.sectionFooters.map(f => `${f.pos}:${Math.round(f.remainingBottomPx / 3)}:${f.html.length}`).join(','),
    spec.softBreaks
      .map(b => `${b.pos}:${Math.round(b.remainingBottomPx / 3)}:${b.pageNum}:${b.prevFooterHtml.length}:${b.nextHeaderHtml.length}`)
      .join(','),
    Object.keys(nextHardLayouts)
      .sort((a, b) => Number(a) - Number(b))
      .map(k => {
        const hl = nextHardLayouts[Number(k)];
        return `${k}:${Math.round(hl.remainingBottomPx / 3)}:${hl.prevFooterHtml.length}:${hl.nextHeaderHtml.length}`;
      })
      .join(',')
  ].join('|');

  return { spec, hardBreakLayouts: nextHardLayouts, signature };
}

export interface ContractFontOption {
  label: string;
  value: string;
  cssStack: string;
}

export const CONTRACT_FONT_OPTIONS: ContractFontOption[] = [
  { label: 'Arial', value: 'Arial', cssStack: 'Arial, Helvetica, sans-serif' },
  { label: 'Times New Roman', value: 'Times New Roman', cssStack: "'Times New Roman', Times, serif" }
];

export const CONTRACT_FONT_SIZE_OPTIONS = [9, 10, 11, 12, 13, 14, 16, 18] as const;

export interface SelectionTextStyleState {
  fontFamily: string | null | 'mixed';
  fontSizePt: number | null | 'mixed';
}

/**
 * Normalizes a CSS `font-family` string to its primary clean font name.
 */
export function normalizeDocxFontName(raw?: string | null): string | null {
  if (!raw) return null;
  const primary = String(raw).split(',')[0].replace(/['"]/g, '').trim();
  return primary || null;
}

/**
 * Parses a CSS `font-size` string (`pt` or `px`) into numeric points rounded to `0.5pt`.
 */
export function parseDocxFontSizePt(raw?: string | null): number | null {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s.endsWith('pt')) {
    const n = parseFloat(s.slice(0, -2));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 2) / 2 : null;
  }
  if (s.endsWith('px')) {
    const px = parseFloat(s.slice(0, -2));
    return Number.isFinite(px) && px > 0 ? Math.round(px * 0.75 * 2) / 2 : null;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 2) / 2 : null;
}

/**
 * Reads the effective `fontFamily` and `fontSizePt` across the current editor selection
 * (both plain text runs and `mergeField` chips), returning `'mixed'` when spans differ.
 */
export function getSelectionTextStyleState(editor: Editor): SelectionTextStyleState {
  const { from, to, empty } = editor.state.selection;
  if (empty || to <= from) {
    const mark = editor.getAttributes('docxTextStyle');
    return {
      fontFamily: normalizeDocxFontName(mark?.fontFamily),
      fontSizePt: parseDocxFontSizePt(mark?.fontSize)
    };
  }

  let hasSample = false;
  let commonFont: string | null | 'mixed' = null;
  let commonSize: number | null | 'mixed' = null;

  editor.state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText && node.type.name !== 'mergeField') return;
    const styleMark = node.marks.find(m => m.type.name === 'docxTextStyle');
    const font = normalizeDocxFontName(styleMark?.attrs?.fontFamily);
    const size = parseDocxFontSizePt(styleMark?.attrs?.fontSize);

    if (!hasSample) {
      hasSample = true;
      commonFont = font;
      commonSize = size;
      return;
    }
    if (commonFont !== 'mixed' && commonFont !== font) {
      commonFont = 'mixed';
    }
    if (commonSize !== 'mixed' && commonSize !== size) {
      commonSize = 'mixed';
    }
  });

  if (!hasSample) {
    return { fontFamily: null, fontSizePt: null };
  }

  return { fontFamily: commonFont, fontSizePt: commonSize };
}

/**
 * Flags all `paragraph` and `heading` blocks intersecting the current selection as `styleModified`
 * so `.docx` export updates formatting-only edits even when plain text did not change.
 */
export function markSelectionBlocksStyleModified(editor: Editor): void {
  const { from, to } = editor.state.selection;
  const { tr } = editor.state;
  let changed = false;

  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if ((node.type.name === 'paragraph' || node.type.name === 'heading') && !node.attrs.styleModified) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, styleModified: true });
      changed = true;
      return false;
    }
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      return false;
    }
  });

  if (changed) {
    editor.view.dispatch(tr);
  }
}

/**
 * Applies `fontFamily` and/or `fontSize` overrides across the current selection via a single
 * atomic ProseMirror transaction while preserving untouched `docxTextStyle` attrs (`color`, etc.).
 */
export function applySelectionDocxTextStyle(
  editor: Editor,
  patch: { fontFamily?: string | null; fontSize?: string | null }
): void {
  const markType = editor.schema.marks.docxTextStyle;
  if (!markType) return;

  const { from, to, empty } = editor.state.selection;
  if (empty || to <= from) return;

  const tr = editor.state.tr;
  const spans: Array<{
    from: number;
    to: number;
    existing: Record<string, any> | null;
  }> = [];

  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if ((node.type.name === 'paragraph' || node.type.name === 'heading') && !node.attrs.styleModified) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, styleModified: true });
      return true;
    }
    if (!node.isText && node.type.name !== 'mergeField') return;
    const sliceFrom = Math.max(from, pos);
    const sliceTo = Math.min(to, pos + node.nodeSize);
    if (sliceTo <= sliceFrom) return;
    const existingMark = node.marks.find(m => m.type === markType);
    spans.push({
      from: sliceFrom,
      to: sliceTo,
      existing: existingMark ? { ...existingMark.attrs } : null
    });
  });

  for (const span of spans) {
    const merged: Record<string, any> = {
      fontSize: span.existing?.fontSize ?? null,
      fontFamily: span.existing?.fontFamily ?? null,
      color: span.existing?.color ?? null,
      backgroundColor: span.existing?.backgroundColor ?? null
    };
    if ('fontFamily' in patch) {
      merged.fontFamily = patch.fontFamily ?? null;
    }
    if ('fontSize' in patch) {
      merged.fontSize = patch.fontSize ?? null;
    }

    tr.removeMark(span.from, span.to, markType);
    if (merged.fontSize || merged.fontFamily || merged.color || merged.backgroundColor) {
      tr.addMark(span.from, span.to, markType.create(merged));
    }
  }

  if (tr.docChanged || tr.storedMarksSet) {
    editor.view.dispatch(tr);
  }
}
