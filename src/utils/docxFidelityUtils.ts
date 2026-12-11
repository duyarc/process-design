import JSZip from 'jszip';
import mammoth from 'mammoth';
import type { ContractPageSetup } from '../types';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

export interface DocxFidelityResult {
  html: string;
  pageSetupPatch: Partial<ContractPageSetup>;
  warnings: string[];
  usedFallback?: boolean;
}

interface BorderSpec {
  visible: boolean;
  color: string;
  widthPx: number;
}

interface ParsedStyle {
  id: string;
  type: string;
  name: string;
  basedOn?: string;
  pPr?: Element | null;
  rPr?: Element | null;
  tblPr?: Element | null;
}

interface NumberingLevelSpec {
  numFmt: string;
  lvlText: string;
  start: number;
  indentLeftPt?: number;
  firstLinePt?: number;
}

function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '&#10;');
}

function parseRelsXml(xmlText: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!xmlText) return map;
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const rels = Array.from(doc.getElementsByTagName('Relationship'));
  for (const rel of rels) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const mode = (rel.getAttribute('TargetMode') || '').toLowerCase();
    if (id && target && mode !== 'external') {
      map.set(id, target);
    }
  }
  return map;
}

function resolveRelTarget(baseDir: string, target: string): string {
  if (!target || /^(https?:|mailto:|#)/i.test(target)) return '';
  if (target.startsWith('/')) return target.replace(/^\/+/, '');
  const parts = `${baseDir}${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function getMediaMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

async function loadMediaDataUri(
  zip: JSZip,
  zipPath: string,
  cache: Map<string, string>
): Promise<string | null> {
  if (!zipPath) return null;
  if (cache.has(zipPath)) return cache.get(zipPath) || null;
  const file = zip.file(zipPath);
  if (!file) return null;
  const b64 = await file.async('base64');
  const uri = `data:${getMediaMime(zipPath)};base64,${b64}`;
  cache.set(zipPath, uri);
  return uri;
}

function getWAttr(el: Element | null | undefined, localName: string): string | null {
  if (!el) return null;
  return el.getAttributeNS(W_NS, localName) ?? el.getAttribute(`w:${localName}`) ?? el.getAttribute(localName);
}

function firstChildW(parent: Element | null | undefined, localName: string): Element | null {
  if (!parent) return null;
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) return child;
  }
  return null;
}

function directChildrenW(parent: Element | null | undefined, localName: string): Element[] {
  const out: Element[] = [];
  if (!parent) return out;
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) out.push(child);
  }
  return out;
}

function twipsToMm(twips: number): number {
  return Math.round((twips / 1440) * 25.4 * 10) / 10;
}

function twipsToPt(twips: number): number {
  return Math.round((twips / 20) * 10) / 10;
}

function twipsToPx(twips: number): number {
  return Math.round(twips / 15);
}

interface SectionSpec {
  orientation: 'portrait' | 'landscape';
  widthTwips: number;
  heightTwips: number;
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  printableTwips: number;
  headerMm: number;
  footerMm: number;
  breakType: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
  differentFirstPage: boolean;
  pageNumberStart: number | null;
  headerDefaultPath: string | null;
  headerFirstPath: string | null;
  footerDefaultPath: string | null;
  footerFirstPath: string | null;
}

function detectDynamicFieldToken(instr: string): 'page' | 'numpages' | 'sectionpages' | null {
  const m = (instr || '').match(/\b(PAGE|NUMPAGES|SECTIONPAGES)\b/i);
  if (!m) return null;
  const lower = m[1].toLowerCase();
  if (lower === 'page') return 'page';
  if (lower === 'numpages') return 'numpages';
  if (lower === 'sectionpages') return 'sectionpages';
  return null;
}

function extractSectionSpec(
  sectPr: Element | null,
  prevSpec: SectionSpec | null,
  docRels: Map<string, string>
): SectionSpec {
  const pgSz = firstChildW(sectPr, 'pgSz');
  const pgMar = firstChildW(sectPr, 'pgMar');

  let widthTwips = parseInt(getWAttr(pgSz, 'w') || '11906', 10) || 11906;
  let heightTwips = parseInt(getWAttr(pgSz, 'h') || '16838', 10) || 16838;
  const orientAttr = (getWAttr(pgSz, 'orient') || '').toLowerCase();
  if (orientAttr === 'landscape' && widthTwips < heightTwips) {
    const tmp = widthTwips;
    widthTwips = heightTwips;
    heightTwips = tmp;
  }
  const orientation: 'portrait' | 'landscape' =
    orientAttr === 'landscape' || widthTwips > heightTwips ? 'landscape' : 'portrait';

  const leftMarTwips = parseInt(getWAttr(pgMar, 'left') || '1440', 10) || 1440;
  const rightMarTwips = parseInt(getWAttr(pgMar, 'right') || '1440', 10) || 1440;
  const topMarTwips = parseInt(getWAttr(pgMar, 'top') || '1440', 10) || 1440;
  const bottomMarTwips = parseInt(getWAttr(pgMar, 'bottom') || '1440', 10) || 1440;
  const headerTwips = parseInt(getWAttr(pgMar, 'header') || '720', 10) || 720;
  const footerTwips = parseInt(getWAttr(pgMar, 'footer') || '720', 10) || 720;

  const clampMargin = (mm: number) => Math.max(8, Math.min(50, Math.round(mm)));
  const marginTopMm = clampMargin(twipsToMm(topMarTwips));
  const marginBottomMm = clampMargin(twipsToMm(bottomMarTwips));
  const marginLeftMm = clampMargin(twipsToMm(leftMarTwips));
  const marginRightMm = clampMargin(twipsToMm(rightMarTwips));
  const headerMm = Math.max(4, Math.min(marginTopMm - 2, Math.round(twipsToMm(headerTwips) * 10) / 10));
  const footerMm = Math.max(4, Math.min(marginBottomMm - 2, Math.round(twipsToMm(footerTwips) * 10) / 10));

  const typeVal = (getWAttr(firstChildW(sectPr, 'type'), 'val') || 'nextPage').toLowerCase();
  const breakType: SectionSpec['breakType'] =
    typeVal === 'continuous'
      ? 'continuous'
      : typeVal === 'evenpage'
        ? 'evenPage'
        : typeVal === 'oddpage'
          ? 'oddPage'
          : 'nextPage';

  const titlePgEl = firstChildW(sectPr, 'titlePg');
  const titlePgVal = (getWAttr(titlePgEl, 'val') || '').toLowerCase();
  const differentFirstPage = Boolean(titlePgEl) && titlePgVal !== '0' && titlePgVal !== 'false';

  const startRaw = getWAttr(firstChildW(sectPr, 'pgNumType'), 'start');
  const startNum = startRaw !== null ? parseInt(startRaw, 10) : NaN;
  const pageNumberStart = !isNaN(startNum) && startNum >= 0 ? startNum : null;

  let headerDefaultPath: string | null = prevSpec ? prevSpec.headerDefaultPath : null;
  let headerFirstPath: string | null = prevSpec ? prevSpec.headerFirstPath : null;
  let footerDefaultPath: string | null = prevSpec ? prevSpec.footerDefaultPath : null;
  let footerFirstPath: string | null = prevSpec ? prevSpec.footerFirstPath : null;

  for (const hRef of directChildrenW(sectPr, 'headerReference')) {
    const refType = (getWAttr(hRef, 'type') || 'default').toLowerCase();
    const rId = hRef.getAttributeNS(R_NS, 'id') || hRef.getAttribute('r:id') || getWAttr(hRef, 'id');
    const relTarget = rId ? docRels.get(rId) : undefined;
    const resolved = relTarget ? resolveRelTarget('word/', relTarget) : '';
    if (refType === 'default') headerDefaultPath = resolved || null;
    else if (refType === 'first') headerFirstPath = resolved || null;
  }

  for (const fRef of directChildrenW(sectPr, 'footerReference')) {
    const refType = (getWAttr(fRef, 'type') || 'default').toLowerCase();
    const rId = fRef.getAttributeNS(R_NS, 'id') || fRef.getAttribute('r:id') || getWAttr(fRef, 'id');
    const relTarget = rId ? docRels.get(rId) : undefined;
    const resolved = relTarget ? resolveRelTarget('word/', relTarget) : '';
    if (refType === 'default') footerDefaultPath = resolved || null;
    else if (refType === 'first') footerFirstPath = resolved || null;
  }

  return {
    orientation,
    widthTwips,
    heightTwips,
    widthMm: twipsToMm(widthTwips),
    heightMm: twipsToMm(heightTwips),
    marginTopMm,
    marginBottomMm,
    marginLeftMm,
    marginRightMm,
    printableTwips: Math.max(3000, widthTwips - leftMarTwips - rightMarTwips),
    headerMm,
    footerMm,
    breakType,
    differentFirstPage,
    pageNumberStart,
    headerDefaultPath,
    headerFirstPath,
    footerDefaultPath,
    footerFirstPath
  };
}

function sanitizeHexColor(raw: string | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/^#/, '').trim();
  if (!clean || clean.toLowerCase() === 'auto' || clean.toLowerCase() === 'ffffff') {
    return clean.toLowerCase() === 'ffffff' ? '#ffffff' : null;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return null;
}

function isDarkHex(hex: string | null): boolean {
  if (!hex) return false;
  const m = hex.replace('#', '');
  if (m.length !== 6) return false;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.45;
}

function isSerifFontName(fontName: string): boolean {
  const lower = (fontName || '').toLowerCase();
  if (!lower) return true;
  if (
    lower.includes('arial') ||
    lower.includes('calibri') ||
    lower.includes('segoe') ||
    lower.includes('roboto') ||
    lower.includes('inter') ||
    lower.includes('helvetica') ||
    lower.includes('sans') ||
    lower.includes('tahoma') ||
    lower.includes('verdana')
  ) {
    return false;
  }
  return true;
}

function formatCounter(num: number, fmt: string): string {
  if (fmt === 'bullet') return '•';
  if (fmt === 'lowerLetter') {
    const idx = ((num - 1) % 26) + 97;
    return String.fromCharCode(idx);
  }
  if (fmt === 'upperLetter') {
    const idx = ((num - 1) % 26) + 65;
    return String.fromCharCode(idx);
  }
  if (fmt === 'lowerRoman' || fmt === 'upperRoman') {
    const numerals: Array<[number, string]> = [
      [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
      [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
    ];
    let n = Math.max(1, num);
    let out = '';
    for (const [val, sym] of numerals) {
      while (n >= val) {
        out += sym;
        n -= val;
      }
    }
    return fmt === 'lowerRoman' ? out.toLowerCase() : out;
  }
  return String(num);
}

function parseStylesXml(xmlText: string | null): {
  styles: Map<string, ParsedStyle>;
  defaultFontName: string;
  defaultFontSizePt: number;
  defaultLineHeight: number;
} {
  const styles = new Map<string, ParsedStyle>();
  let defaultFontName = 'Arial';
  let defaultFontSizePt = 12;
  let defaultLineHeight = 1.35;

  if (!xmlText) {
    return { styles, defaultFontName, defaultFontSizePt, defaultLineHeight };
  }

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const docDefaults = firstChildW(doc.documentElement, 'docDefaults');
  if (docDefaults) {
    const rPrDef = firstChildW(firstChildW(docDefaults, 'rPrDefault'), 'rPr');
    if (rPrDef) {
      const rFonts = firstChildW(rPrDef, 'rFonts');
      const ascii = getWAttr(rFonts, 'ascii') || getWAttr(rFonts, 'hAnsi') || getWAttr(rFonts, 'cs');
      if (ascii) defaultFontName = ascii;
      const sz = getWAttr(firstChildW(rPrDef, 'sz'), 'val');
      if (sz && !isNaN(Number(sz))) {
        defaultFontSizePt = Math.round((Number(sz) / 2) * 10) / 10;
      }
    }
    const pPrDef = firstChildW(firstChildW(docDefaults, 'pPrDefault'), 'pPr');
    if (pPrDef) {
      const spacing = firstChildW(pPrDef, 'spacing');
      const line = getWAttr(spacing, 'line');
      const lineRule = getWAttr(spacing, 'lineRule') || 'auto';
      if (line && lineRule === 'auto' && !isNaN(Number(line))) {
        defaultLineHeight = Math.max(1.1, Math.min(2.2, Math.round((Number(line) / 240) * 1.15 * 100) / 100));
      }
    }
  }

  for (const st of directChildrenW(doc.documentElement, 'style')) {
    const id = getWAttr(st, 'styleId');
    if (!id) continue;
    const type = getWAttr(st, 'type') || 'paragraph';
    const name = getWAttr(firstChildW(st, 'name'), 'val') || id;
    const basedOn = getWAttr(firstChildW(st, 'basedOn'), 'val') || undefined;
    styles.set(id, {
      id,
      type,
      name,
      basedOn,
      pPr: firstChildW(st, 'pPr'),
      rPr: firstChildW(st, 'rPr'),
      tblPr: firstChildW(st, 'tblPr')
    });
  }

  return { styles, defaultFontName, defaultFontSizePt, defaultLineHeight };
}

function getStyleChain(styleId: string | null | undefined, styles: Map<string, ParsedStyle>): ParsedStyle[] {
  const chain: ParsedStyle[] = [];
  const visited = new Set<string>();
  let curId: string | undefined = styleId || undefined;
  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const st = styles.get(curId);
    if (!st) break;
    chain.unshift(st); // base first, derived last
    curId = st.basedOn;
  }
  return chain;
}

function parseLvlInd(lvlEl: Element): { indentLeftPt?: number; firstLinePt?: number } {
  const ind = firstChildW(firstChildW(lvlEl, 'pPr'), 'ind');
  if (!ind) return {};
  const out: { indentLeftPt?: number; firstLinePt?: number } = {};
  const left = getWAttr(ind, 'left') || getWAttr(ind, 'start');
  const fl = getWAttr(ind, 'firstLine');
  const hang = getWAttr(ind, 'hanging');
  if (left && !isNaN(Number(left))) out.indentLeftPt = twipsToPt(Number(left));
  if (fl && !isNaN(Number(fl))) out.firstLinePt = twipsToPt(Number(fl));
  if (hang && !isNaN(Number(hang))) out.firstLinePt = -twipsToPt(Number(hang));
  return out;
}

function parseNumberingXml(xmlText: string | null): {
  numToAbstract: Map<string, string>;
  abstractLevels: Map<string, Map<number, NumberingLevelSpec>>;
  numLevelOverrides: Map<string, Map<number, Partial<NumberingLevelSpec>>>;
} {
  const numToAbstract = new Map<string, string>();
  const abstractLevels = new Map<string, Map<number, NumberingLevelSpec>>();
  const numLevelOverrides = new Map<string, Map<number, Partial<NumberingLevelSpec>>>();
  if (!xmlText) return { numToAbstract, abstractLevels, numLevelOverrides };

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  for (const abs of directChildrenW(doc.documentElement, 'abstractNum')) {
    const absId = getWAttr(abs, 'abstractNumId');
    if (!absId) continue;
    const lvlMap = new Map<number, NumberingLevelSpec>();
    for (const lvl of directChildrenW(abs, 'lvl')) {
      const ilvl = parseInt(getWAttr(lvl, 'ilvl') || '0', 10);
      const numFmt = getWAttr(firstChildW(lvl, 'numFmt'), 'val') || 'decimal';
      const lvlText = getWAttr(firstChildW(lvl, 'lvlText'), 'val') || `%${ilvl + 1}.`;
      const start = parseInt(getWAttr(firstChildW(lvl, 'start'), 'val') || '1', 10) || 1;
      lvlMap.set(ilvl, { numFmt, lvlText, start, ...parseLvlInd(lvl) });
    }
    abstractLevels.set(absId, lvlMap);
  }

  for (const numEl of directChildrenW(doc.documentElement, 'num')) {
    const numId = getWAttr(numEl, 'numId');
    const absId = getWAttr(firstChildW(numEl, 'abstractNumId'), 'val');
    if (numId && absId) {
      numToAbstract.set(numId, absId);
      const overrideMap = new Map<number, Partial<NumberingLevelSpec>>();
      for (const ov of directChildrenW(numEl, 'lvlOverride')) {
        const ilvl = parseInt(getWAttr(ov, 'ilvl') || '0', 10);
        const startOv = getWAttr(firstChildW(ov, 'startOverride'), 'val');
        const ovLvl = firstChildW(ov, 'lvl');
        const patch: Partial<NumberingLevelSpec> = ovLvl
          ? {
              numFmt: getWAttr(firstChildW(ovLvl, 'numFmt'), 'val') || undefined,
              lvlText: getWAttr(firstChildW(ovLvl, 'lvlText'), 'val') || undefined,
              start: parseInt(getWAttr(firstChildW(ovLvl, 'start'), 'val') || '', 10) || undefined,
              ...parseLvlInd(ovLvl)
            }
          : {};
        if (startOv && !isNaN(Number(startOv))) patch.start = Number(startOv);
        overrideMap.set(ilvl, patch);
      }
      if (overrideMap.size > 0) numLevelOverrides.set(numId, overrideMap);
    }
  }

  return { numToAbstract, abstractLevels, numLevelOverrides };
}

function readBorderNode(el: Element | null | undefined): BorderSpec | null {
  if (!el) return null;
  const val = (getWAttr(el, 'val') || '').toLowerCase();
  if (val === 'none' || val === 'nil') {
    return { visible: false, color: '#94a3b8', widthPx: 0 };
  }
  if (!val) return null;
  const sz = parseInt(getWAttr(el, 'sz') || '4', 10) || 4;
  const rawColor = sanitizeHexColor(getWAttr(el, 'color'));
  return {
    visible: true,
    color: rawColor && rawColor !== '#ffffff' ? rawColor : '#64748b',
    widthPx: Math.max(1, Math.min(3, Math.round(sz / 4)))
  };
}

function resolveTableBordered(tblEl: Element, styles: Map<string, ParsedStyle>): boolean {
  const tblPr = firstChildW(tblEl, 'tblPr');
  const styleId = getWAttr(firstChildW(tblPr, 'tblStyle'), 'val');
  const chain = getStyleChain(styleId, styles);

  const sideState: Record<string, BorderSpec | null> = {
    top: null, left: null, bottom: null, right: null, insideH: null, insideV: null
  };

  for (const st of chain) {
    const stBorders = firstChildW(st.tblPr, 'tblBorders');
    if (!stBorders) continue;
    for (const side of Object.keys(sideState)) {
      const spec = readBorderNode(firstChildW(stBorders, side));
      if (spec) sideState[side] = spec;
    }
  }

  const directBorders = firstChildW(tblPr, 'tblBorders');
  if (directBorders) {
    for (const side of Object.keys(sideState)) {
      const spec = readBorderNode(firstChildW(directBorders, side));
      if (spec) sideState[side] = spec;
    }
  }

  if (Object.values(sideState).some(s => s && s.visible)) {
    return true;
  }

  // Fallback check: inspect cell-level tcBorders
  const rows = directChildrenW(tblEl, 'tr');
  let totalCells = 0;
  let borderedCells = 0;
  for (const tr of rows) {
    for (const tc of directChildrenW(tr, 'tc')) {
      totalCells++;
      const tcBorders = firstChildW(firstChildW(tc, 'tcPr'), 'tcBorders');
      if (tcBorders) {
        const hasVisible = ['top', 'left', 'bottom', 'right'].some(side => readBorderNode(firstChildW(tcBorders, side))?.visible);
        if (hasVisible) borderedCells++;
      }
    }
  }
  return totalCells > 0 && borderedCells >= Math.ceil(totalCells * 0.5);
}

function resolveToggleMark(
  rPrList: Array<Element | null | undefined>,
  tag: 'b' | 'i' | 'u'
): boolean {
  let state = false;
  for (const rPr of rPrList) {
    if (!rPr) continue;
    const el = firstChildW(rPr, tag);
    if (!el) continue;
    const val = (getWAttr(el, 'val') || '').toLowerCase();
    if (tag === 'u') {
      state = val !== 'none' && val !== 'false' && val !== '0';
    } else {
      state = val !== '0' && val !== 'false';
    }
  }
  return state;
}

const HIGHLIGHT_COLOR_MAP: Record<string, string> = {
  yellow: '#fef08a',
  green: '#bbf7d0',
  cyan: '#cffafe',
  magenta: '#fbcfe8',
  blue: '#bfdbfe',
  red: '#fecaca',
  darkYellow: '#fde047',
  lightGray: '#e5e7eb',
  darkGray: '#cbd5e1',
  darkBlue: '#dbeafe',
  darkCyan: '#ccfbf1',
  darkGreen: '#dcfce7',
  darkMagenta: '#fae8ff',
  darkRed: '#fee2e2'
};

function resolveRunInlineStyles(
  rPrList: Array<Element | null | undefined>,
  defaultFontName: string,
  defaultFontSizePt: number
): { fontSizePt?: number; fontFamily?: string; color?: string; backgroundColor?: string } {
  let fontSizePt: number | undefined;
  let fontFamily: string | undefined;
  let color: string | undefined;
  let backgroundColor: string | undefined;

  for (const rPr of rPrList) {
    if (!rPr) continue;
    const sz = getWAttr(firstChildW(rPr, 'sz'), 'val');
    if (sz && !isNaN(Number(sz))) {
      fontSizePt = Math.round((Number(sz) / 2) * 10) / 10;
    }
    const rFonts = firstChildW(rPr, 'rFonts');
    const fn = getWAttr(rFonts, 'ascii') || getWAttr(rFonts, 'hAnsi') || getWAttr(rFonts, 'cs');
    if (fn) fontFamily = fn;

    const cVal = sanitizeHexColor(getWAttr(firstChildW(rPr, 'color'), 'val'));
    if (cVal) color = cVal;

    const hlVal = getWAttr(firstChildW(rPr, 'highlight'), 'val');
    if (hlVal) {
      if (hlVal === 'none') backgroundColor = undefined;
      else if (HIGHLIGHT_COLOR_MAP[hlVal]) backgroundColor = HIGHLIGHT_COLOR_MAP[hlVal];
    }

    const rShd = firstChildW(rPr, 'shd');
    const rShdFill = sanitizeHexColor(getWAttr(rShd, 'fill'));
    if (rShdFill && rShdFill.toLowerCase() !== '#ffffff') {
      backgroundColor = rShdFill;
    }
  }

  return {
    fontSizePt: fontSizePt && Math.abs(fontSizePt - defaultFontSizePt) >= 0.5 ? fontSizePt : undefined,
    fontFamily: fontFamily && fontFamily.toLowerCase() !== defaultFontName.toLowerCase() ? fontFamily : undefined,
    color: color && color.toLowerCase() !== '#000000' ? color : undefined,
    backgroundColor
  };
}

/**
 * Parses a Word .docx ArrayBuffer directly from OOXML parts (document.xml, styles.xml, numbering.xml, footer)
 * to preserve borders, column widths, shading, alignments, spacing, numbering, page breaks, and exact docxPId anchors.
 */
export async function parseDocxToFidelityHtml(arrayBuffer: ArrayBuffer): Promise<DocxFidelityResult> {
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (!docXml) {
      throw new Error('Missing word/document.xml');
    }
    const stylesXml = (await zip.file('word/styles.xml')?.async('string')) || null;
    const numberingXml = (await zip.file('word/numbering.xml')?.async('string')) || null;
    const docRelsXml = (await zip.file('word/_rels/document.xml.rels')?.async('string')) || null;
    const docRels = parseRelsXml(docRelsXml);

    const doc = new DOMParser().parseFromString(docXml, 'application/xml');
    const body = firstChildW(doc.documentElement, 'body');
    if (!body) throw new Error('Missing w:body');

    const { styles, defaultFontName, defaultFontSizePt, defaultLineHeight } = parseStylesXml(stylesXml);
    const { numToAbstract, abstractLevels, numLevelOverrides } = parseNumberingXml(numberingXml);
    const mediaCache = new Map<string, string>();
    const hfPartCache = new Map<string, string>();

    // Build deterministic DFS index for every <w:p> across word/document.xml (body + tables)
    const allP = Array.from(doc.getElementsByTagNameNS(W_NS, 'p'));
    const pIndexMap = new Map<Element, number>();
    allP.forEach((p, idx) => pIndexMap.set(p, idx));

    // Split <w:body> into OOXML sections via <w:pPr><w:sectPr> and trailing <w:body><w:sectPr>
    const rawSections: Array<{ elements: Element[]; sectPrEl: Element | null }> = [];
    let currentElements: Element[] = [];

    const collectRawBodyElements = (container: Element) => {
      for (let i = 0; i < container.children.length; i++) {
        const el = container.children[i];
        if (el.localName === 'p') {
          currentElements.push(el);
          const sectPrInP = firstChildW(firstChildW(el, 'pPr'), 'sectPr');
          if (sectPrInP) {
            rawSections.push({ elements: currentElements, sectPrEl: sectPrInP });
            currentElements = [];
          }
        } else if (el.localName === 'tbl') {
          currentElements.push(el);
        } else if (el.localName === 'sdt') {
          const sdtContent = firstChildW(el, 'sdtContent');
          collectRawBodyElements(sdtContent || el);
        } else if (el.localName === 'ins' || el.localName === 'smartTag') {
          collectRawBodyElements(el);
        }
      }
    };
    collectRawBodyElements(body);

    const finalSectPr = firstChildW(body, 'sectPr');
    if (currentElements.length > 0 || rawSections.length === 0) {
      rawSections.push({ elements: currentElements, sectPrEl: finalSectPr });
    } else if (finalSectPr) {
      // Update trailing section if body ended directly after a <w:pPr><w:sectPr> paragraph
      // (rare; only append empty final section if finalSectPr differs significantly)
    }

    // Resolve sequential SectionSpecs preserving Link-to-Previous inheritance
    const sectionSpecs: SectionSpec[] = [];
    rawSections.forEach((sec, idx) => {
      const prev = idx > 0 ? sectionSpecs[idx - 1] : null;
      sectionSpecs.push(extractSectionSpec(sec.sectPrEl, prev, docRels));
    });

    const sec0 = sectionSpecs[0];
    const pageSetupPatch: Partial<ContractPageSetup> = {
      marginTopMm: sec0.marginTopMm,
      marginBottomMm: sec0.marginBottomMm,
      marginLeftMm: sec0.marginLeftMm,
      marginRightMm: sec0.marginRightMm,
      fontFamily: isSerifFontName(defaultFontName) ? 'serif' : 'sans',
      fontSizePt: Math.max(9, Math.min(16, Math.round(defaultFontSizePt))),
      defaultFontName,
      lineHeight: defaultLineHeight
    };

    // Track numbering counters cleanly per (numId + level)
    const numCounters = new Map<string, number>();

    const nextNumberLabel = (
      pPrList: Array<Element | null | undefined>
    ): { label: string; indentLeftPt?: number; firstLinePt?: number } | null => {
      let numId: string | null = null;
      let ilvl = 0;
      for (const pPr of pPrList) {
        const numPr = firstChildW(pPr, 'numPr');
        if (!numPr) continue;
        const nId = getWAttr(firstChildW(numPr, 'numId'), 'val');
        const lv = getWAttr(firstChildW(numPr, 'ilvl'), 'val');
        if (nId !== null) numId = nId;
        if (lv !== null && !isNaN(Number(lv))) ilvl = Number(lv);
      }
      if (!numId || numId === '0') return null;

      const absId = numToAbstract.get(numId);
      const lvlMap = absId ? abstractLevels.get(absId) : undefined;
      const ovMap = numLevelOverrides.get(numId);
      const baseSpec = lvlMap?.get(ilvl);
      const ovSpec = ovMap?.get(ilvl);
      const spec: NumberingLevelSpec | undefined = baseSpec || ovSpec
        ? {
            numFmt: ovSpec?.numFmt ?? baseSpec?.numFmt ?? 'decimal',
            lvlText: ovSpec?.lvlText ?? baseSpec?.lvlText ?? `%${ilvl + 1}.`,
            start: ovSpec?.start ?? baseSpec?.start ?? 1,
            indentLeftPt: ovSpec?.indentLeftPt ?? baseSpec?.indentLeftPt,
            firstLinePt: ovSpec?.firstLinePt ?? baseSpec?.firstLinePt
          }
        : undefined;

      // Reset deeper levels
      for (const k of Array.from(numCounters.keys())) {
        const prefix = `${numId}:`;
        if (k.startsWith(prefix)) {
          const lvNum = Number(k.slice(prefix.length));
          if (lvNum > ilvl) numCounters.delete(k);
        }
      }

      const key = `${numId}:${ilvl}`;
      const startVal = spec?.start ?? 1;
      const nextVal = (numCounters.get(key) ?? startVal - 1) + 1;
      numCounters.set(key, nextVal);

      if (!spec) return { label: `${nextVal}.` };
      if (spec.numFmt === 'bullet') {
        const rawBullet = (spec.lvlText || '').trim();
        const label = rawBullet && !/[\uE000-\uF8FF]/.test(rawBullet) ? rawBullet : '•';
        return { label, indentLeftPt: spec.indentLeftPt, firstLinePt: spec.firstLinePt };
      }

      let formatted = spec.lvlText || `%${ilvl + 1}.`;
      for (let d = 0; d <= ilvl; d++) {
        const dBase = lvlMap?.get(d);
        const dOv = ovMap?.get(d);
        const lvVal = numCounters.get(`${numId}:${d}`) ?? dOv?.start ?? dBase?.start ?? 1;
        const lvFmt = dOv?.numFmt ?? dBase?.numFmt ?? 'decimal';
        const token = `%${d + 1}`;
        if (formatted.includes(token)) {
          formatted = formatted.replace(token, formatCounter(lvVal, lvFmt));
        }
      }
      return {
        label: formatted.trim() || `${nextVal}.`,
        indentLeftPt: spec.indentLeftPt,
        firstLinePt: spec.firstLinePt
      };
    };

    const startsWithLeadingTab = (pEl: Element): boolean => {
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
    };

    const formatRunHtml = (
      rawText: string,
      inlineStyles: { fontSizePt?: number; fontFamily?: string; color?: string; backgroundColor?: string },
      marks: { isBold: boolean; isItalic: boolean; isUnderline: boolean },
      insideHyperlink: boolean
    ): string => {
      let wrapped = escapeHtml(rawText);
      const styleParts: string[] = [];
      if (inlineStyles.fontSizePt) styleParts.push(`font-size:${inlineStyles.fontSizePt}pt`);
      if (inlineStyles.fontFamily) {
        styleParts.push(`font-family:'${inlineStyles.fontFamily}', ${isSerifFontName(inlineStyles.fontFamily) ? 'serif' : 'sans-serif'}`);
      }
      if (inlineStyles.color) styleParts.push(`color:${inlineStyles.color}`);
      if (inlineStyles.backgroundColor) styleParts.push(`background-color:${inlineStyles.backgroundColor}`);
      if (styleParts.length > 0) {
        wrapped = `<span data-docx-style="true" style="${styleParts.join(';')}">${wrapped}</span>`;
      }
      if (marks.isUnderline) wrapped = `<u>${wrapped}</u>`;
      if (marks.isItalic) wrapped = `<em>${wrapped}</em>`;
      if (marks.isBold) wrapped = `<strong>${wrapped}</strong>`;
      if (insideHyperlink && !inlineStyles.color) {
        wrapped = `<span data-docx-style="true" style="color:#1d4ed8">${wrapped}</span>`;
      }
      return wrapped;
    };

    const renderParagraph = (pEl: Element, inTableCell = false): string => {
      const pIdx = pIndexMap.get(pEl);
      const pPrDirect = firstChildW(pEl, 'pPr');
      const pStyleId = getWAttr(firstChildW(pPrDirect, 'pStyle'), 'val');
      const styleChain = getStyleChain(pStyleId, styles);
      const pPrChain = [...styleChain.map(s => s.pPr), pPrDirect];
      // Omit pPr/rPr: in OOXML it formats the paragraph mark (¶) only and must not leak italic onto upright runs
      const pRPrChain = styleChain.map(s => s.rPr);

      // Determine heading level if Heading 1/2/3 or Title
      let tag: 'p' | 'h1' | 'h2' | 'h3' = 'p';
      const styleName = (styleChain[styleChain.length - 1]?.name || '').toLowerCase();
      if (styleName === 'title' || styleName === 'heading 1') tag = 'h1';
      else if (styleName === 'heading 2') tag = 'h2';
      else if (styleName === 'heading 3') tag = 'h3';

      const numInfo = nextNumberLabel(pPrChain);
      const numLabel = numInfo?.label || null;

      // Alignment & Spacing & Indentation (seed indents from numbering level before style/direct pPr overrides)
      let jc: string | null = null;
      let marginTopPt: number | null = null;
      let marginBottomPt: number | null = inTableCell ? 2 : null;
      let lineHeight: number | null = null;
      let indentLeftPt: number | null = typeof numInfo?.indentLeftPt === 'number' ? numInfo.indentLeftPt : null;
      let firstLinePt: number | null = typeof numInfo?.firstLinePt === 'number' ? numInfo.firstLinePt : null;
      let pageBreakBefore = false;
      const tabPosMap = new Map<number, true>();

      for (const pPr of pPrChain) {
        if (!pPr) continue;
        if (firstChildW(pPr, 'pageBreakBefore')) {
          const val = (getWAttr(firstChildW(pPr, 'pageBreakBefore'), 'val') || '').toLowerCase();
          if (val !== '0' && val !== 'false') pageBreakBefore = true;
        }
        const jcVal = getWAttr(firstChildW(pPr, 'jc'), 'val');
        if (jcVal) jc = jcVal === 'both' ? 'justify' : jcVal;

        const spacing = firstChildW(pPr, 'spacing');
        if (spacing) {
          const bef = getWAttr(spacing, 'before');
          const aft = getWAttr(spacing, 'after');
          const ln = getWAttr(spacing, 'line');
          const rule = getWAttr(spacing, 'lineRule') || 'auto';
          if (bef && !isNaN(Number(bef))) marginTopPt = twipsToPt(Number(bef));
          if (aft && !isNaN(Number(aft))) marginBottomPt = twipsToPt(Number(aft));
          if (ln && rule === 'auto' && !isNaN(Number(ln))) {
            lineHeight = Math.max(1.05, Math.min(2.2, Math.round((Number(ln) / 240) * 1.15 * 100) / 100));
          }
        }

        const ind = firstChildW(pPr, 'ind');
        if (ind) {
          const left = getWAttr(ind, 'left') || getWAttr(ind, 'start');
          const fl = getWAttr(ind, 'firstLine');
          const hang = getWAttr(ind, 'hanging');
          if (left && !isNaN(Number(left))) indentLeftPt = twipsToPt(Number(left));
          if (fl && !isNaN(Number(fl))) firstLinePt = twipsToPt(Number(fl));
          if (hang && !isNaN(Number(hang))) firstLinePt = -twipsToPt(Number(hang));
        }

        const tabsEl = firstChildW(pPr, 'tabs');
        if (tabsEl) {
          for (const t of directChildrenW(tabsEl, 'tab')) {
            const val = (getWAttr(t, 'val') || 'left').toLowerCase();
            const pos = parseInt(getWAttr(t, 'pos') || '', 10);
            if (isNaN(pos)) continue;
            if (val === 'clear') tabPosMap.delete(pos);
            else if (val !== 'bar') tabPosMap.set(pos, true);
          }
        }
      }

      if (numLabel && indentLeftPt === null) {
        indentLeftPt = 18;
      }
      if (indentLeftPt !== null && indentLeftPt < 0) {
        indentLeftPt = 0;
      }

      const allTabStopsPt = Array.from(tabPosMap.keys()).sort((a, b) => a - b).map(twipsToPt);
      const positiveStopsAttr = allTabStopsPt.filter(p => p > 0).join(',');

      let consumeFirstLeadingTab = false;
      const effLeft = indentLeftPt ?? 0;
      if (firstLinePt !== null && effLeft + firstLinePt < 0) {
        const startPosPt = effLeft + firstLinePt;
        if (startsWithLeadingTab(pEl)) {
          const nextStopPt =
            allTabStopsPt.find(s => s > startPosPt + 0.5) ?? Math.ceil((startPosPt + 0.5) / 36) * 36;
          const resolvedStartPt = Math.max(0, nextStopPt);
          firstLinePt = Math.round((resolvedStartPt - effLeft) * 10) / 10;
          consumeFirstLeadingTab = true;
        } else {
          firstLinePt = effLeft > 0 ? -effLeft : 0;
        }
      }

      // Walk runs & hyperlinks inside <w:p>
      let beforeHtml = pageBreakBefore ? '<div data-page-break="true"></div>' : '';
      let afterHtml = '';
      const segments: string[] = [];
      let seenVisibleInline = false;

      const processRun = (rEl: Element, insideHyperlink = false) => {
        const rPrDirect = firstChildW(rEl, 'rPr');
        const rStyleId = getWAttr(firstChildW(rPrDirect, 'rStyle'), 'val');
        const rStyleChain = getStyleChain(rStyleId, styles);
        const fullRPrChain = [...pRPrChain, ...rStyleChain.map(s => s.rPr), rPrDirect];

        const isBold = resolveToggleMark(fullRPrChain, 'b');
        const isItalic = resolveToggleMark(fullRPrChain, 'i');
        const isUnderline = resolveToggleMark(fullRPrChain, 'u');
        const inlineStyles = resolveRunInlineStyles(fullRPrChain, defaultFontName, defaultFontSizePt);

        let runBuffer = '';
        const flushRunText = () => {
          if (!runBuffer) return;
          segments.push(formatRunHtml(runBuffer, inlineStyles, { isBold, isItalic, isUnderline }, insideHyperlink));
          runBuffer = '';
        };

        for (let cIdx = 0; cIdx < rEl.children.length; cIdx++) {
          const node = rEl.children[cIdx];
          if (node.localName === 't' || node.localName === 'delText') {
            if (node.localName === 't') {
              const txt = node.textContent || '';
              if (txt.length > 0) seenVisibleInline = true;
              runBuffer += txt;
            }
          } else if (node.localName === 'tab') {
            if (consumeFirstLeadingTab && !seenVisibleInline) {
              consumeFirstLeadingTab = false;
              continue;
            }
            flushRunText();
            seenVisibleInline = true;
            segments.push(
              `<span data-docx-tab="true"${positiveStopsAttr ? ` data-tab-stops="${positiveStopsAttr}"` : ''}>&#8203;</span>`
            );
          } else if (node.localName === 'br') {
            const brType = (getWAttr(node, 'type') || '').toLowerCase();
            if (brType === 'page') {
              flushRunText();
              if (segments.length === 0) {
                beforeHtml += '<div data-page-break="true"></div>';
              } else {
                afterHtml += '<div data-page-break="true"></div>';
              }
            } else {
              flushRunText();
              seenVisibleInline = true;
              segments.push('<br />');
            }
          }
        }
        flushRunText();
      };

      const walkInlineContainer = (container: Element, insideHyperlink: boolean) => {
        for (let i = 0; i < container.children.length; i++) {
          const child = container.children[i];
          if (child.localName === 'r') {
            processRun(child, insideHyperlink);
          } else if (child.localName === 'hyperlink') {
            walkInlineContainer(child, true);
          } else if (child.localName === 'sdt') {
            const sdtContent = firstChildW(child, 'sdtContent');
            walkInlineContainer(sdtContent || child, insideHyperlink);
          } else if (child.localName === 'ins' || child.localName === 'smartTag') {
            walkInlineContainer(child, insideHyperlink);
          }
        }
      };

      walkInlineContainer(pEl, false);

      // Strip trailing tab spacers at paragraph end so trailing Word tabs do not cause phantom line wraps
      while (segments.length > 0 && segments[segments.length - 1].startsWith('<span data-docx-tab="true"')) {
        segments.pop();
      }

      if (segments.length === 0 && !beforeHtml && !afterHtml && firstChildW(firstChildW(pPrDirect, 'rPr'), 'del')) {
        return '';
      }

      const innerContent = segments.join('');
      if (!innerContent && afterHtml === '' && beforeHtml) {
        return beforeHtml;
      }

      const attrs: string[] = [];
      if (typeof pIdx === 'number') attrs.push(`data-docx-pid="${pIdx}"`);
      if (jc && jc !== 'left') attrs.push(`data-align="${jc}"`);
      if (marginTopPt !== null && marginTopPt > 0) attrs.push(`data-mt="${marginTopPt}"`);
      if (marginBottomPt !== null) attrs.push(`data-mb="${marginBottomPt}"`);
      if (lineHeight !== null) attrs.push(`data-lh="${lineHeight}"`);
      if (indentLeftPt !== null && indentLeftPt > 0) attrs.push(`data-il="${indentLeftPt}"`);
      if (firstLinePt !== null && firstLinePt !== 0) attrs.push(`data-fi="${firstLinePt}"`);
      if (numLabel) attrs.push(`data-docx-num="${escapeHtml(numLabel)}"`);

      const cssStyles: string[] = [];
      if (jc && jc !== 'left') cssStyles.push(`text-align:${jc}`);
      if (marginTopPt !== null && marginTopPt > 0) cssStyles.push(`margin-top:${marginTopPt}pt`);
      if (marginBottomPt !== null) cssStyles.push(`margin-bottom:${marginBottomPt}pt`);
      if (lineHeight !== null) cssStyles.push(`line-height:${lineHeight}`);
      if (indentLeftPt !== null && indentLeftPt > 0) cssStyles.push(`padding-left:${indentLeftPt}pt`);
      if (firstLinePt !== null && firstLinePt !== 0) cssStyles.push(`text-indent:${firstLinePt}pt`);

      const attrStr = `${attrs.length ? ' ' + attrs.join(' ') : ''}${cssStyles.length ? ` style="${cssStyles.join(';')}"` : ''}`;
      return `${beforeHtml}<${tag}${attrStr}>${innerContent}</${tag}>${afterHtml}`;
    };

    const renderHeaderFooterParagraph = async (
      pEl: Element,
      partRels: Map<string, string>,
      inTableCell: boolean
    ): Promise<{ html: string; isMeaningful: boolean }> => {
      const pPrDirect = firstChildW(pEl, 'pPr');
      const pStyleId = getWAttr(firstChildW(pPrDirect, 'pStyle'), 'val');
      const styleChain = getStyleChain(pStyleId, styles);
      const pPrChain = [...styleChain.map(s => s.pPr), pPrDirect];
      const pRPrChain = styleChain.map(s => s.rPr);

      let jc: string | null = null;
      let topBorder: BorderSpec | null = null;
      let bottomBorder: BorderSpec | null = null;

      for (const pPr of pPrChain) {
        if (!pPr) continue;
        const jcVal = getWAttr(firstChildW(pPr, 'jc'), 'val');
        if (jcVal) jc = jcVal === 'both' ? 'justify' : jcVal;
        const pBdr = firstChildW(pPr, 'pBdr');
        if (pBdr) {
          const tb = readBorderNode(firstChildW(pBdr, 'top'));
          if (tb) topBorder = tb;
          const bb = readBorderNode(firstChildW(pBdr, 'bottom'));
          if (bb) bottomBorder = bb;
        }
      }

      const tabSegments: string[][] = [[]];
      let hasTabSplit = false;
      let hasToken = false;
      let hasImage = false;
      let hasPlainText = false;

      const fieldStack: Array<{ phase: 'instr' | 'result'; instr: string; tokenEmitted: boolean }> = [];

      const pushSeg = (htmlStr: string) => {
        tabSegments[tabSegments.length - 1].push(htmlStr);
      };

      const processHFRun = async (rEl: Element, insideHyperlink: boolean) => {
        const rPrDirect = firstChildW(rEl, 'rPr');
        const rStyleId = getWAttr(firstChildW(rPrDirect, 'rStyle'), 'val');
        const rStyleChain = getStyleChain(rStyleId, styles);
        const fullRPrChain = [...pRPrChain, ...rStyleChain.map(s => s.rPr), rPrDirect];

        const isBold = resolveToggleMark(fullRPrChain, 'b');
        const isItalic = resolveToggleMark(fullRPrChain, 'i');
        const isUnderline = resolveToggleMark(fullRPrChain, 'u');
        const inlineStyles = resolveRunInlineStyles(fullRPrChain, defaultFontName, defaultFontSizePt);

        let runBuffer = '';
        const flushRunText = () => {
          if (!runBuffer) return;
          if (runBuffer.trim()) hasPlainText = true;
          pushSeg(formatRunHtml(runBuffer, inlineStyles, { isBold, isItalic, isUnderline }, insideHyperlink));
          runBuffer = '';
        };

        for (let cIdx = 0; cIdx < rEl.children.length; cIdx++) {
          const node = rEl.children[cIdx];
          if (node.localName === 'fldChar') {
            flushRunText();
            const fType = (getWAttr(node, 'fldCharType') || '').toLowerCase();
            if (fType === 'begin') {
              fieldStack.push({ phase: 'instr', instr: '', tokenEmitted: false });
            } else if (fType === 'separate' && fieldStack.length > 0) {
              const top = fieldStack[fieldStack.length - 1];
              top.phase = 'result';
              const tok = detectDynamicFieldToken(top.instr);
              if (tok) {
                hasToken = true;
                top.tokenEmitted = true;
                pushSeg(formatRunHtml('1', inlineStyles, { isBold, isItalic, isUnderline }, false).replace('>1<', ` data-hf-token="${tok}">1<`));
              }
            } else if (fType === 'end' && fieldStack.length > 0) {
              fieldStack.pop();
            }
          } else if (node.localName === 'instrText') {
            if (fieldStack.length > 0 && fieldStack[fieldStack.length - 1].phase === 'instr') {
              fieldStack[fieldStack.length - 1].instr += node.textContent || '';
            }
          } else if (node.localName === 't') {
            const top = fieldStack[fieldStack.length - 1];
            if (top && (top.phase === 'instr' || top.tokenEmitted)) {
              continue;
            }
            runBuffer += node.textContent || '';
          } else if (node.localName === 'tab') {
            flushRunText();
            hasTabSplit = true;
            tabSegments.push([]);
          } else if (node.localName === 'br') {
            flushRunText();
            pushSeg('<br />');
          } else if (node.localName === 'drawing') {
            flushRunText();
            const blips = Array.from(node.getElementsByTagNameNS(A_NS, 'blip'));
            const blip = blips[0] || Array.from(node.getElementsByTagName('a:blip'))[0];
            const embedId = blip?.getAttributeNS(R_NS, 'embed') || blip?.getAttribute('r:embed');
            const relTarget = embedId ? partRels.get(embedId) : undefined;
            const mediaPath = relTarget ? resolveRelTarget('word/', relTarget) : '';
            const dataUri = mediaPath ? await loadMediaDataUri(zip, mediaPath, mediaCache) : null;
            if (dataUri) {
              hasImage = true;
              const ext = node.getElementsByTagNameNS(WP_NS, 'extent')[0] || node.getElementsByTagName('wp:extent')[0];
              const cx = parseInt(ext?.getAttribute('cx') || '0', 10) || 0;
              const cy = parseInt(ext?.getAttribute('cy') || '0', 10) || 0;
              const wPx = cx > 0 ? Math.max(12, Math.min(260, Math.round(cx / 9525))) : 96;
              const hPx = cy > 0 ? Math.max(12, Math.min(72, Math.round(cy / 9525))) : 42;
              pushSeg(
                `<img src="${dataUri}" alt="" style="width:${wPx}px;height:${hPx}px;max-width:100%;max-height:72px;object-fit:contain;vertical-align:middle;" />`
              );
            }
          }
        }
        flushRunText();
      };

      const walkHFInline = async (container: Element, insideHyperlink: boolean) => {
        for (let i = 0; i < container.children.length; i++) {
          const child = container.children[i];
          if (child.localName === 'r') {
            await processHFRun(child, insideHyperlink);
          } else if (child.localName === 'fldSimple') {
            const tok = detectDynamicFieldToken(getWAttr(child, 'instr') || '');
            if (tok) {
              hasToken = true;
              pushSeg(`<span data-hf-token="${tok}">1</span>`);
            } else {
              await walkHFInline(child, insideHyperlink);
            }
          } else if (child.localName === 'hyperlink') {
            await walkHFInline(child, true);
          } else if (child.localName === 'sdt') {
            await walkHFInline(firstChildW(child, 'sdtContent') || child, insideHyperlink);
          } else if (child.localName === 'ins' || child.localName === 'smartTag') {
            await walkHFInline(child, insideHyperlink);
          }
        }
      };

      await walkHFInline(pEl, false);

      const cssStyles: string[] = ['margin:0'];
      if (jc && jc !== 'left' && !hasTabSplit) cssStyles.push(`text-align:${jc}`);
      if (inTableCell) cssStyles.push('line-height:1.25');
      if (topBorder?.visible) cssStyles.push(`border-top:${topBorder.widthPx}px solid ${topBorder.color};padding-top:3px`);
      if (bottomBorder?.visible) cssStyles.push(`border-bottom:${bottomBorder.widthPx}px solid ${bottomBorder.color};padding-bottom:3px`);

      const inner = hasTabSplit
        ? `<div style="display:flex;justify-content:space-between;align-items:baseline;width:100%;gap:8px;">${tabSegments
            .map((seg, idx) => `<span style="white-space:pre-wrap;${idx === 0 ? 'text-align:left;' : idx === tabSegments.length - 1 ? 'text-align:right;' : 'text-align:center;'}">${seg.join('')}</span>`)
            .join('')}</div>`
        : tabSegments[0].join('');

      const isMeaningful =
        hasPlainText || hasToken || hasImage || Boolean(topBorder?.visible) || Boolean(bottomBorder?.visible);
      return {
        html: `<p style="${cssStyles.join(';')}">${inner || ''}</p>`,
        isMeaningful
      };
    };

    const renderTable = async (
      tblEl: Element,
      sectionPrintableTwips: number,
      isHeaderFooter = false,
      hfRels?: Map<string, string>
    ): Promise<string> => {
      const bordered = resolveTableBordered(tblEl, styles);
      const gridEl = firstChildW(tblEl, 'tblGrid');
      const gridColTwips = directChildrenW(gridEl, 'gridCol').map(c => parseInt(getWAttr(c, 'w') || '0', 10) || 0);
      const totalGridTwips = gridColTwips.reduce((s, v) => s + v, 0) || sectionPrintableTwips;
      const sheetScalePx = Math.max(420, twipsToPx(sectionPrintableTwips));

      const rawRows = directChildrenW(tblEl, 'tr');
      // First pass to resolve vertical merge spans
      const rowData: Array<Array<{
        tc: Element;
        colspan: number;
        rowspan: number;
        skipped: boolean;
        colwidthAttr: string;
        bgHex: string | null;
        darkBg: boolean;
        vAlign: string | null;
      }>> = [];

      const activeVMerge: Array<{ rowIdx: number; cellIdx: number } | null> = [];

      rawRows.forEach((tr, rIdx) => {
        const rowCells: typeof rowData[number] = [];
        let colCursor = 0;

        for (const tc of directChildrenW(tr, 'tc')) {
          const tcPr = firstChildW(tc, 'tcPr');
          const colspan = Math.max(1, parseInt(getWAttr(firstChildW(tcPr, 'gridSpan'), 'val') || '1', 10) || 1);
          const vMergeEl = firstChildW(tcPr, 'vMerge');
          const vMergeVal = vMergeEl ? (getWAttr(vMergeEl, 'val') || 'continue').toLowerCase() : null;

          // Compute exact pixel widths across spanned gridCols for ProseMirror colwidth
          const spanWidths: number[] = [];
          for (let k = 0; k < colspan; k++) {
            const wTwips = gridColTwips[colCursor + k] || Math.round(totalGridTwips / Math.max(1, gridColTwips.length || colspan));
            spanWidths.push(Math.max(24, Math.round((wTwips / totalGridTwips) * sheetScalePx)));
          }

          if (vMergeVal === 'continue' && activeVMerge[colCursor]) {
            const master = activeVMerge[colCursor]!;
            rowData[master.rowIdx][master.cellIdx].rowspan += 1;
            rowCells.push({
              tc, colspan, rowspan: 1, skipped: true,
              colwidthAttr: '', bgHex: null, darkBg: false, vAlign: null
            });
            colCursor += colspan;
            continue;
          }

          const shd = firstChildW(tcPr, 'shd');
          const bgHex = sanitizeHexColor(getWAttr(shd, 'fill'));
          const darkBg = isDarkHex(bgHex);
          const vAlign = getWAttr(firstChildW(tcPr, 'vAlign'), 'val');

          const cellEntry = {
            tc,
            colspan,
            rowspan: 1,
            skipped: false,
            colwidthAttr: spanWidths.join(','),
            bgHex,
            darkBg,
            vAlign
          };
          const cellIdx = rowCells.length;
          rowCells.push(cellEntry);

          if (vMergeVal === 'restart') {
            for (let k = 0; k < colspan; k++) {
              activeVMerge[colCursor + k] = { rowIdx: rIdx, cellIdx };
            }
          } else {
            for (let k = 0; k < colspan; k++) {
              activeVMerge[colCursor + k] = null;
            }
          }

          colCursor += colspan;
        }
        rowData.push(rowCells);
      });

      const trHtmlList: string[] = [];
      for (const cells of rowData) {
        const tdHtmlList: string[] = [];
        for (const c of cells.filter(cell => !cell.skipped)) {
          const attrs: string[] = [];
          if (c.colspan > 1) attrs.push(`colspan="${c.colspan}"`);
          if (c.rowspan > 1) attrs.push(`rowspan="${c.rowspan}"`);
          if (!isHeaderFooter && c.colwidthAttr) attrs.push(`colwidth="${c.colwidthAttr}"`);
          if (c.bgHex && c.bgHex.toLowerCase() !== '#ffffff') {
            attrs.push(`data-bg="${c.bgHex}"`);
            if (c.darkBg) attrs.push(`data-dark-bg="true"`);
          }
          if (c.vAlign) attrs.push(`data-valign="${c.vAlign}"`);

          const innerBlocks: string[] = [];
          const collectCellBlocks = async (container: Element) => {
            for (let k = 0; k < container.children.length; k++) {
              const ch = container.children[k];
              if (ch.localName === 'p') {
                if (isHeaderFooter && hfRels) {
                  const res = await renderHeaderFooterParagraph(ch, hfRels, true);
                  if (res.isMeaningful || innerBlocks.length === 0) innerBlocks.push(res.html);
                } else {
                  innerBlocks.push(renderParagraph(ch, true));
                }
              } else if (ch.localName === 'tbl') {
                innerBlocks.push(await renderTable(ch, sectionPrintableTwips, isHeaderFooter, hfRels));
              } else if (ch.localName === 'sdt') {
                await collectCellBlocks(firstChildW(ch, 'sdtContent') || ch);
              } else if (ch.localName === 'ins' || ch.localName === 'smartTag') {
                await collectCellBlocks(ch);
              }
            }
          };
          await collectCellBlocks(c.tc);
          if (innerBlocks.length === 0) innerBlocks.push('<p></p>');
          tdHtmlList.push(`<td${attrs.length ? ' ' + attrs.join(' ') : ''}>${innerBlocks.join('')}</td>`);
        }
        trHtmlList.push(`<tr>${tdHtmlList.join('')}</tr>`);
      }

      if (isHeaderFooter) {
        return `<table style="width:100%;border-collapse:collapse;border:none;margin:0;"><tbody>${trHtmlList.join('')}</tbody></table>`;
      }
      return `<table data-bordered="${bordered ? 'true' : 'false'}"><tbody>${trHtmlList.join('')}</tbody></table>`;
    };

    const renderHeaderFooterPart = async (
      partPath: string | null,
      sectionPrintableTwips: number
    ): Promise<string> => {
      if (!partPath) return '';
      const cacheKey = `${partPath}:${sectionPrintableTwips}`;
      if (hfPartCache.has(cacheKey)) return hfPartCache.get(cacheKey) || '';

      const partXml = await zip.file(partPath)?.async('string');
      if (!partXml) {
        hfPartCache.set(cacheKey, '');
        return '';
      }
      const partName = partPath.split('/').pop() || '';
      const relsXml = await zip.file(`word/_rels/${partName}.rels`)?.async('string');
      const partRels = parseRelsXml(relsXml || null);
      const hfDoc = new DOMParser().parseFromString(partXml, 'application/xml');
      const root = hfDoc.documentElement;
      if (!root) return '';

      const items: Array<{ html: string; meaningful: boolean }> = [];
      const collectHF = async (container: Element) => {
        for (let i = 0; i < container.children.length; i++) {
          const el = container.children[i];
          if (el.localName === 'p') {
            const pRes = await renderHeaderFooterParagraph(el, partRels, false);
            items.push({ html: pRes.html, meaningful: pRes.isMeaningful });
          } else if (el.localName === 'tbl') {
            const tblHtml = await renderTable(el, sectionPrintableTwips, true, partRels);
            items.push({ html: tblHtml, meaningful: true });
          } else if (el.localName === 'sdt') {
            await collectHF(firstChildW(el, 'sdtContent') || el);
          } else if (el.localName === 'ins' || el.localName === 'smartTag') {
            await collectHF(el);
          }
        }
      };
      await collectHF(root);

      while (items.length > 0 && !items[items.length - 1].meaningful) {
        items.pop();
      }
      const out = items.some(it => it.meaningful) ? items.map(it => it.html).join('') : '';
      hfPartCache.set(cacheKey, out);
      return out;
    };

    interface RenderedSection {
      spec: SectionSpec;
      elements: Element[];
      hdrDefault: string;
      hdrFirst: string;
      ftrDefault: string;
      ftrFirst: string;
    }

    const renderedSections: RenderedSection[] = [];
    for (let i = 0; i < rawSections.length; i++) {
      const spec = sectionSpecs[i];
      const hdrDefault = await renderHeaderFooterPart(spec.headerDefaultPath, spec.printableTwips);
      const hdrFirst = spec.differentFirstPage
        ? await renderHeaderFooterPart(spec.headerFirstPath, spec.printableTwips)
        : '';
      const ftrDefault = await renderHeaderFooterPart(spec.footerDefaultPath, spec.printableTwips);
      const ftrFirst = spec.differentFirstPage
        ? await renderHeaderFooterPart(spec.footerFirstPath, spec.printableTwips)
        : '';

      const prev = renderedSections[renderedSections.length - 1];
      if (
        prev &&
        spec.breakType === 'continuous' &&
        spec.orientation === prev.spec.orientation &&
        spec.widthMm === prev.spec.widthMm &&
        spec.heightMm === prev.spec.heightMm &&
        spec.pageNumberStart === null &&
        hdrDefault === prev.hdrDefault &&
        ftrDefault === prev.ftrDefault
      ) {
        prev.elements.push(...rawSections[i].elements);
      } else {
        renderedSections.push({
          spec,
          elements: [...rawSections[i].elements],
          hdrDefault,
          hdrFirst,
          ftrDefault,
          ftrFirst
        });
      }
    }

    const sectionHtmlParts: string[] = [];
    for (const sec of renderedSections) {
      const blockParts: string[] = [];
      for (const el of sec.elements) {
        if (el.localName === 'p') {
          blockParts.push(renderParagraph(el, false));
        } else if (el.localName === 'tbl') {
          blockParts.push(await renderTable(el, sec.spec.printableTwips, false));
        }
      }
      const s = sec.spec;
      const secAttrs = [
        `data-docx-section="true"`,
        `data-orientation="${s.orientation}"`,
        `data-w-mm="${s.widthMm}"`,
        `data-h-mm="${s.heightMm}"`,
        `data-mt-mm="${s.marginTopMm}"`,
        `data-mb-mm="${s.marginBottomMm}"`,
        `data-ml-mm="${s.marginLeftMm}"`,
        `data-mr-mm="${s.marginRightMm}"`,
        `data-hdr-mm="${s.headerMm}"`,
        `data-ftr-mm="${s.footerMm}"`,
        `data-break-type="${s.breakType}"`,
        ...(s.differentFirstPage ? [`data-title-pg="true"`] : []),
        ...(s.pageNumberStart !== null ? [`data-pg-start="${s.pageNumberStart}"`] : []),
        ...(sec.hdrDefault ? [`data-hdr-default="${escapeAttr(sec.hdrDefault)}"`] : []),
        ...(sec.hdrFirst ? [`data-hdr-first="${escapeAttr(sec.hdrFirst)}"`] : []),
        ...(sec.ftrDefault ? [`data-ftr-default="${escapeAttr(sec.ftrDefault)}"`] : []),
        ...(sec.ftrFirst ? [`data-ftr-first="${escapeAttr(sec.ftrFirst)}"`] : [])
      ].join(' ');
      sectionHtmlParts.push(`<section ${secAttrs}>${blockParts.join('') || '<p></p>'}</section>`);
    }

    // Preserve any drawing color metadata hints safely ignored above
    void A_NS;

    return {
      html: sectionHtmlParts.join('') || '<section data-docx-section="true"><p></p></section>',
      pageSetupPatch,
      warnings: [],
      usedFallback: false
    };
  } catch (err) {
    console.warn('OOXML fidelity parser fell back to mammoth:', err);
    const res = await mammoth.convertToHtml(
      { arrayBuffer },
      {
        styleMap: [
          "p[style-name='Heading 1'] => h1:fresh",
          "p[style-name='Heading 2'] => h2:fresh",
          "p[style-name='Heading 3'] => h3:fresh",
          "p[style-name='Title'] => h1:fresh",
          "u => u"
        ]
      }
    );
    return {
      html: `<section data-docx-section="true">${res.value || '<p></p>'}</section>`,
      pageSetupPatch: {},
      warnings: (res.messages || []).map(m => m.message),
      usedFallback: true
    };
  }
}
