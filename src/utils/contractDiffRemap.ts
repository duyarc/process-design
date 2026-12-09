import { DIFF_DELETE, DIFF_EQUAL, DIFF_INSERT, diffCleanupSemantic, diffMain, matchMain } from 'diff-match-patch-es';
import type { Diff } from 'diff-match-patch-es';
import type { DateDisplayFormat, MergeFieldSource, TextTransformMode } from '../types';
import { extractSanitizedDocxTextStyle, type SanitizedDocxTextStyleAttrs } from './contractUtils';

export interface PreviousChipAnchor {
  attrs: {
    source: MergeFieldSource;
    slotId?: string;
    fieldKey: string;
    label: string;
    textTransform?: TextTransformMode;
    dateFormat?: DateDisplayFormat;
    originalText?: string;
  };
  marks: Array<'bold' | 'italic' | 'underline'>;
  textStyle?: SanitizedDocxTextStyleAttrs | null;
  oldStart: number;
  oldEnd: number;
  text: string;
  usedSentinel: boolean;
  hadBrackets: boolean;
  blockId: number;
  blockPrefix: string;
  blockSuffix: string;
  widePrefix: string;
  wideSuffix: string;
}

export interface PreviousDocSnapshot {
  chips: PreviousChipAnchor[];
  flatText: string;
}

export interface DiffRemapResult {
  contentJson: Record<string, any>;
  remappedCount: number;
  remainingPlaceholders: number;
}

interface TextRunSegment {
  blockId: number;
  childIdx: number;
  flatStart: number;
  flatEnd: number;
  text: string;
  marks: any[] | undefined;
}

interface LinearBlockInfo {
  blockId: number;
  block: Record<string, any>;
  flatStart: number;
  flatEnd: number;
  inTableCell: boolean;
  segments: TextRunSegment[];
  hardBreaks: Array<{ flatPos: number; childIdx: number }>;
}

interface EqualHunk {
  kind: 'equal';
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
  text: string;
}

interface ChangeHunk {
  kind: 'change';
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
  oldText: string;
  newText: string;
}

type DiffHunk = EqualHunk | ChangeHunk;

interface PlannedPlacement {
  chipIdx: number;
  newStart: number;
  newEnd: number;
  matchedText: string;
  blockId: number;
  emitted: boolean;
}

const CHIP_SENTINEL = '\uFFFC';
const BRACKET_PLACEHOLDER_RE = /\[[^\[\]\r\n]{1,80}\]/g;
const FULL_BRACKET_RE = /^\[[^\[\]\r\n]{1,80}\]$/;
const VALID_CHIP_MARK_NAMES = new Set<'bold' | 'italic' | 'underline'>(['bold', 'italic', 'underline']);

function extractChipMarkNames(marks: any): Array<'bold' | 'italic' | 'underline'> {
  if (!Array.isArray(marks)) return [];
  const names: Array<'bold' | 'italic' | 'underline'> = [];
  for (const m of marks) {
    const t = m?.type;
    if (VALID_CHIP_MARK_NAMES.has(t) && !names.includes(t)) {
      names.push(t);
    }
  }
  return names;
}

function normalizeBracketText(raw: string): string {
  const trimmed = (raw || '').trim();
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  return inner
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function countNonWs(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (!/\s/.test(text[i])) count += 1;
  }
  return count;
}

function linearizeDocJson(
  docJson: Record<string, any> | undefined,
  collectChips: boolean
): {
  flatText: string;
  blocks: LinearBlockInfo[];
  chips: PreviousChipAnchor[];
} {
  if (!docJson || typeof docJson !== 'object') {
    return { flatText: '', blocks: [], chips: [] };
  }

  let flatText = '';
  const blocks: LinearBlockInfo[] = [];
  const chips: PreviousChipAnchor[] = [];
  let nextBlockId = 0;

  const walk = (node: any, inTableCell: boolean) => {
    if (!node || typeof node !== 'object') return;

    if (node.type === 'paragraph' || node.type === 'heading') {
      const blockId = nextBlockId++;
      const blockStart = flatText.length;
      const segments: TextRunSegment[] = [];
      const hardBreaks: Array<{ flatPos: number; childIdx: number }> = [];

      if (Array.isArray(node.content)) {
        for (let cIdx = 0; cIdx < node.content.length; cIdx++) {
          const child = node.content[cIdx];
          if (!child || typeof child !== 'object') continue;

          if (child.type === 'text' && typeof child.text === 'string') {
            const segStart = flatText.length;
            flatText += child.text;
            const segEnd = flatText.length;
            segments.push({
              blockId,
              childIdx: cIdx,
              flatStart: segStart,
              flatEnd: segEnd,
              text: child.text,
              marks: Array.isArray(child.marks) ? child.marks : undefined
            });
          } else if (child.type === 'hardBreak') {
            hardBreaks.push({ flatPos: flatText.length, childIdx: cIdx });
            flatText += '\n';
          } else if (child.type === 'docxTab') {
            flatText += ' ';
          } else if (child.type === 'mergeField' && child.attrs && collectChips) {
            const origRaw = String(child.attrs.originalText || '').replace(/\r?\n/g, ' ').trim();
            const chipText = origRaw && origRaw.length <= 120 ? origRaw : CHIP_SENTINEL;
            const oldStart = flatText.length;
            flatText += chipText;
            const oldEnd = flatText.length;

            chips.push({
              attrs: {
                source: (child.attrs.source || 'field') as MergeFieldSource,
                slotId: child.attrs.slotId ? String(child.attrs.slotId) : undefined,
                fieldKey: String(child.attrs.fieldKey || ''),
                label: String(child.attrs.label || child.attrs.fieldKey || ''),
                textTransform: child.attrs.textTransform || 'normal',
                dateFormat: child.attrs.dateFormat || 'dd/mm/yyyy',
                ...(origRaw ? { originalText: origRaw } : {})
              },
              marks: extractChipMarkNames(child.marks),
              textStyle: extractSanitizedDocxTextStyle([child.marks]),
              oldStart,
              oldEnd,
              text: chipText,
              usedSentinel: chipText === CHIP_SENTINEL,
              hadBrackets: FULL_BRACKET_RE.test(chipText),
              blockId,
              blockPrefix: '',
              blockSuffix: '',
              widePrefix: '',
              wideSuffix: ''
            });
          }
        }
      }

      const blockEnd = flatText.length;
      blocks.push({
        blockId,
        block: node,
        flatStart: blockStart,
        flatEnd: blockEnd,
        inTableCell,
        segments,
        hardBreaks
      });
      flatText += '\n';
      return;
    }

    const nextInCell = inTableCell || node.type === 'tableCell' || node.type === 'tableHeader';
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, nextInCell);
      }
    }
    if (node.type === 'tableRow') {
      // Extra newline gives Myers diffCleanupSemantic the strongest boundary score between table rows
      flatText += '\n';
    }
  };

  walk(docJson, false);

  if (collectChips && chips.length > 0) {
    for (const c of chips) {
      const b = blocks[c.blockId];
      const preBlockRaw = flatText.slice(Math.max(b.flatStart, c.oldStart - 32), c.oldStart);
      const nlBefore = preBlockRaw.lastIndexOf('\n');
      c.blockPrefix = (nlBefore >= 0 ? preBlockRaw.slice(nlBefore + 1) : preBlockRaw).replace(/\uFFFC/g, '');

      const postBlockRaw = flatText.slice(c.oldEnd, Math.min(b.flatEnd, c.oldEnd + 32));
      const nlAfter = postBlockRaw.indexOf('\n');
      c.blockSuffix = (nlAfter >= 0 ? postBlockRaw.slice(0, nlAfter) : postBlockRaw).replace(/\uFFFC/g, '');

      c.widePrefix = flatText.slice(Math.max(0, c.oldStart - 32), c.oldStart).replace(/\uFFFC/g, '');
      c.wideSuffix = flatText.slice(c.oldEnd, Math.min(flatText.length, c.oldEnd + 32)).replace(/\uFFFC/g, '');
    }
  }

  return { flatText, blocks, chips };
}

/**
 * Captures a flattened plain-text representation + ordered chip spans and W3C TextQuoteSelector
 * context anchors from an existing Tiptap contract template JSON tree.
 */
export function extractPreviousDocSnapshot(contentJson: Record<string, any> | undefined): PreviousDocSnapshot {
  const { flatText, chips } = linearizeDocJson(contentJson, true);
  return { chips, flatText };
}

function buildDiffHunks(diffs: Diff[]): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  let pendingOldStart = -1;
  let pendingNewStart = -1;
  let pendingOldText = '';
  let pendingNewText = '';

  const flushChange = () => {
    if (pendingOldStart < 0) return;
    hunks.push({
      kind: 'change',
      oldStart: pendingOldStart,
      oldEnd: oldCursor,
      newStart: pendingNewStart,
      newEnd: newCursor,
      oldText: pendingOldText,
      newText: pendingNewText
    });
    pendingOldStart = -1;
    pendingNewStart = -1;
    pendingOldText = '';
    pendingNewText = '';
  };

  for (const [op, text] of diffs) {
    if (op === DIFF_EQUAL) {
      flushChange();
      hunks.push({
        kind: 'equal',
        oldStart: oldCursor,
        oldEnd: oldCursor + text.length,
        newStart: newCursor,
        newEnd: newCursor + text.length,
        text
      });
      oldCursor += text.length;
      newCursor += text.length;
    } else {
      if (pendingOldStart < 0) {
        pendingOldStart = oldCursor;
        pendingNewStart = newCursor;
      }
      if (op === DIFF_DELETE) {
        pendingOldText += text;
        oldCursor += text.length;
      } else if (op === DIFF_INSERT) {
        pendingNewText += text;
        newCursor += text.length;
      }
    }
  }
  flushChange();
  return hunks;
}

function findBlockForPos(blocks: LinearBlockInfo[], pos: number): LinearBlockInfo | null {
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = blocks[mid];
    if (pos < b.flatStart) {
      hi = mid - 1;
    } else if (pos > b.flatEnd) {
      lo = mid + 1;
    } else {
      return b;
    }
  }
  return null;
}

function resolveSingleBlockRange(
  blocks: LinearBlockInfo[],
  newFlatText: string,
  start: number,
  end: number
): LinearBlockInfo | null {
  if (start < 0 || end < start || end > newFlatText.length) return null;
  const startBlock = findBlockForPos(blocks, start);
  if (!startBlock || end > startBlock.flatEnd) return null;
  if (end > start && newFlatText.slice(start, end).includes('\n')) return null;
  if (end === start && startBlock.hardBreaks.some(hb => hb.flatPos === start)) return null;
  return startBlock;
}

function isOverlappingClaimed(
  start: number,
  end: number,
  claimed: Array<{ start: number; end: number }>
): boolean {
  for (const r of claimed) {
    if (start === end && r.start === r.end) {
      if (start === r.start) return true;
      continue;
    }
    if (start === end) {
      if (start > r.start && start < r.end) return true;
      continue;
    }
    if (r.start === r.end) {
      if (r.start > start && r.start < end) return true;
      continue;
    }
    if (start < r.end && end > r.start) return true;
  }
  return false;
}

function findBracketsInSpan(text: string, baseOffset: number): Array<{ start: number; end: number; text: string }> {
  const results: Array<{ start: number; end: number; text: string }> = [];
  const regex = new RegExp(BRACKET_PLACEHOLDER_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    results.push({
      start: baseOffset + m.index,
      end: baseOffset + m.index + m[0].length,
      text: m[0]
    });
  }
  return results;
}

function tailLineNonWs(text: string): number {
  const nlIdx = text.lastIndexOf('\n');
  const slice = nlIdx >= 0 ? text.slice(nlIdx + 1) : text;
  return countNonWs(slice);
}

function headLineNonWs(text: string): number {
  const nlIdx = text.indexOf('\n');
  const slice = nlIdx >= 0 ? text.slice(0, nlIdx) : text;
  return countNonWs(slice);
}

function findOverlappingHunkSpan(
  hunks: DiffHunk[],
  oldStart: number,
  oldEnd: number
): { hStart: number; hEnd: number } | null {
  let hStart = -1;
  let hEnd = -1;
  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    if (h.oldEnd > oldStart && h.oldStart < oldEnd) {
      if (hStart < 0) hStart = i;
      hEnd = i;
    }
  }
  return hStart >= 0 ? { hStart, hEnd } : null;
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  const results: number[] = [];
  if (!needle) return results;
  let idx = 0;
  while (idx <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, idx);
    if (found < 0) break;
    results.push(found);
    idx = found + 1;
  }
  return results;
}

function verifySuffixMatch(
  newFlatText: string,
  candidateEnd: number,
  wideSuffix: string
): boolean {
  const suffixClean = wideSuffix.replace(/^\s+/, '').slice(0, 16);
  if (countNonWs(suffixClean) < 4) return true;

  let probeStart = candidateEnd;
  while (probeStart < newFlatText.length && probeStart - candidateEnd < 2 && /[ \t]/.test(newFlatText[probeStart])) {
    probeStart += 1;
  }

  const windowSlice = newFlatText.slice(probeStart, probeStart + suffixClean.length + 6);
  if (windowSlice.startsWith(suffixClean)) return true;

  const matchIdx = matchMain(windowSlice, suffixClean, 0, {
    matchThreshold: 0.25,
    matchDistance: 40,
    matchMaxBits: 32
  });
  return matchIdx >= 0 && matchIdx <= 4;
}

function applyReplacementsToDocJson(
  clonedDoc: Record<string, any>,
  blocks: LinearBlockInfo[],
  placements: PlannedPlacement[],
  prevChips: PreviousChipAnchor[]
): Record<string, any> {
  const placementsByBlock = new Map<number, PlannedPlacement[]>();
  for (const p of placements) {
    const list = placementsByBlock.get(p.blockId);
    if (list) list.push(p);
    else placementsByBlock.set(p.blockId, [p]);
  }

  const seed = Date.now();
  let chipSeq = 0;

  const buildChipNode = (p: PlannedPlacement, fallbackMarks: any[] | undefined) => {
    const prev = prevChips[p.chipIdx];
    const finalMarks = prev.marks.length > 0 ? prev.marks : extractChipMarkNames(fallbackMarks);
    const finalTextStyle = extractSanitizedDocxTextStyle([fallbackMarks]) || prev.textStyle || null;
    const nodeMarks: Array<Record<string, any>> = finalMarks.map(type => ({ type }));
    if (finalTextStyle) {
      nodeMarks.push({ type: 'docxTextStyle', attrs: finalTextStyle });
    }
    chipSeq += 1;
    return {
      type: 'mergeField',
      attrs: {
        chipId: `chip_${seed}_${chipSeq}_${Math.random().toString(36).slice(2, 6)}`,
        source: prev.attrs.source,
        slotId: prev.attrs.slotId || '',
        fieldKey: prev.attrs.fieldKey,
        label: prev.attrs.label,
        textTransform: prev.attrs.textTransform || 'normal',
        dateFormat: prev.attrs.dateFormat || 'dd/mm/yyyy',
        originalText: p.matchedText || prev.attrs.originalText || ''
      },
      ...(nodeMarks.length > 0 ? { marks: nodeMarks } : {})
    };
  };

  for (const [blockId, blockPlacements] of placementsByBlock.entries()) {
    const blockInfo = blocks[blockId];
    if (!blockInfo) continue;

    blockPlacements.sort((a, b) => a.newStart - b.newStart || a.newEnd - b.newEnd);
    const origChildren = Array.isArray(blockInfo.block.content) ? blockInfo.block.content : [];

    if (origChildren.length === 0) {
      const zeroPlacements = blockPlacements.filter(p => !p.emitted);
      if (zeroPlacements.length > 0) {
        blockInfo.block.content = zeroPlacements.map(p => {
          p.emitted = true;
          return buildChipNode(p, undefined);
        });
      }
      continue;
    }

    const segByChildIdx = new Map<number, TextRunSegment>();
    for (const seg of blockInfo.segments) {
      segByChildIdx.set(seg.childIdx, seg);
    }

    const newChildren: any[] = [];
    for (let cIdx = 0; cIdx < origChildren.length; cIdx++) {
      const child = origChildren[cIdx];
      const seg = segByChildIdx.get(cIdx);
      if (!seg) {
        newChildren.push(child);
        continue;
      }

      let localPos = seg.flatStart;
      for (const p of blockPlacements) {
        if (p.emitted) {
          if (p.newEnd > localPos && p.newStart < seg.flatEnd) {
            localPos = Math.min(seg.flatEnd, p.newEnd);
          }
          continue;
        }

        const isZeroLenInside = p.newStart === p.newEnd && p.newStart >= seg.flatStart && p.newStart <= seg.flatEnd;
        const overlapsSpan = p.newEnd > p.newStart && p.newStart < seg.flatEnd && p.newEnd > localPos;
        if (!isZeroLenInside && !overlapsSpan) continue;

        if (p.newStart > localPos) {
          const beforeText = seg.text.slice(localPos - seg.flatStart, p.newStart - seg.flatStart);
          if (beforeText) {
            newChildren.push({
              ...child,
              text: beforeText
            });
          }
        }

        p.emitted = true;
        newChildren.push(buildChipNode(p, child.marks));
        localPos = Math.max(localPos, Math.min(seg.flatEnd, p.newEnd));
      }

      if (localPos < seg.flatEnd) {
        const tailText = seg.text.slice(localPos - seg.flatStart);
        if (tailText) {
          newChildren.push({
            ...child,
            text: tailText
          });
        }
      }
    }

    blockInfo.block.content = newChildren;
  }

  return clonedDoc;
}

/**
 * Counts remaining `[...]` placeholders in a Tiptap JSON tree while stitching contiguous
 * text runs inside each paragraph/heading so Word-split brackets (`[` + `01]`) are counted accurately.
 */
export function countBracketPlaceholdersInDocJson(docJson: Record<string, any> | undefined): number {
  if (!docJson || typeof docJson !== 'object') return 0;
  let total = 0;

  const flushChunk = (chunk: string) => {
    if (!chunk || !chunk.includes('[')) return;
    const matches = chunk.match(BRACKET_PLACEHOLDER_RE);
    if (matches) total += matches.length;
  };

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'paragraph' || node.type === 'heading') {
      let chunk = '';
      if (Array.isArray(node.content)) {
        for (const child of node.content) {
          if (child && child.type === 'text' && typeof child.text === 'string') {
            chunk += child.text;
          } else {
            flushChunk(chunk);
            chunk = '';
          }
        }
      }
      flushChunk(chunk);
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  walk(docJson);
  return total;
}

/**
 * Projects mapped mergeField chips from a previous contract version onto a newly imported
 * `.docx` Tiptap document using Myers diff + operational span projection (Pass 1) and
 * W3C TextQuoteSelector Bitap re-anchoring for moved clauses (Pass 2).
 */
export function remapDocxByDiff(
  newDocJson: Record<string, any>,
  prevSnapshot: PreviousDocSnapshot
): DiffRemapResult {
  const cloned: Record<string, any> = JSON.parse(JSON.stringify(newDocJson || {}));
  if (!cloned || typeof cloned !== 'object') {
    return { contentJson: {}, remappedCount: 0, remainingPlaceholders: 0 };
  }

  const { flatText: newFlatText, blocks } = linearizeDocJson(cloned, false);
  const prevChips = prevSnapshot.chips || [];
  if (prevChips.length === 0 || !prevSnapshot.flatText) {
    return {
      contentJson: cloned,
      remappedCount: 0,
      remainingPlaceholders: countBracketPlaceholdersInDocJson(cloned)
    };
  }

  const diffs = diffMain(prevSnapshot.flatText, newFlatText);
  diffCleanupSemantic(diffs);
  const hunks = buildDiffHunks(diffs);

  const placements: PlannedPlacement[] = [];
  const claimedRanges: Array<{ start: number; end: number }> = [];
  const mappedChipIndices = new Set<number>();

  const tryAcceptPlacement = (chipIdx: number, start: number, end: number): boolean => {
    const blockInfo = resolveSingleBlockRange(blocks, newFlatText, start, end);
    if (!blockInfo) return false;
    if (isOverlappingClaimed(start, end, claimedRanges)) return false;

    const matchedText = newFlatText.slice(start, end);
    placements.push({
      chipIdx,
      newStart: start,
      newEnd: end,
      matchedText,
      blockId: blockInfo.blockId,
      emitted: false
    });
    claimedRanges.push({ start, end });
    mappedChipIndices.add(chipIdx);
    return true;
  };

  const chipHunkSpans: Array<{ hStart: number; hEnd: number } | null> = prevChips.map(c =>
    findOverlappingHunkSpan(hunks, c.oldStart, c.oldEnd)
  );
  const chipsByChangeHunk = new Map<number, number[]>();

  for (let chipIdx = 0; chipIdx < prevChips.length; chipIdx++) {
    const span = chipHunkSpans[chipIdx];
    if (!span) continue;
    for (let hi = span.hStart; hi <= span.hEnd; hi++) {
      if (hunks[hi].kind === 'change') {
        const arr = chipsByChangeHunk.get(hi);
        if (arr) arr.push(chipIdx);
        else chipsByChangeHunk.set(hi, [chipIdx]);
      }
    }
  }

  // Pass 1A: Unified clean projection across Equal hunks & exclusive clean Change bridges
  for (let chipIdx = 0; chipIdx < prevChips.length; chipIdx++) {
    const c = prevChips[chipIdx];
    const span = chipHunkSpans[chipIdx];
    if (!span) continue;

    const { hStart, hEnd } = span;
    const firstHunk = hunks[hStart];
    const lastHunk = hunks[hEnd];

    if (hStart === hEnd && firstHunk.kind === 'equal') {
      // Case A: Chip lies untouched inside a single EQUAL hunk
      const newStart = firstHunk.newStart + (c.oldStart - firstHunk.oldStart);
      const newEnd = firstHunk.newStart + (c.oldEnd - firstHunk.oldStart);
      tryAcceptPlacement(chipIdx, newStart, newEnd);
      continue;
    }

    // Ensure every ChangeHunk touched by this chip belongs exclusively to this single chip
    let exclusiveChanges = true;
    for (let hi = hStart; hi <= hEnd; hi++) {
      if (hunks[hi].kind === 'change' && (chipsByChangeHunk.get(hi)?.length || 0) > 1) {
        exclusiveChanges = false;
        break;
      }
    }
    if (!exclusiveChanges) continue;

    const leftClean =
      firstHunk.kind === 'equal' ||
      prevSnapshot.flatText.slice(firstHunk.oldStart, c.oldStart).trim() === '';
    const rightClean =
      lastHunk.kind === 'equal' ||
      prevSnapshot.flatText.slice(c.oldEnd, lastHunk.oldEnd).trim() === '';

    if (!leftClean || !rightClean) continue;

    let rawNewStart =
      firstHunk.kind === 'equal'
        ? firstHunk.newStart + (c.oldStart - firstHunk.oldStart)
        : firstHunk.newStart;
    let rawNewEnd =
      lastHunk.kind === 'equal'
        ? lastHunk.newStart + (c.oldEnd - lastHunk.oldStart)
        : lastHunk.newEnd;

    if (firstHunk.kind === 'change') {
      while (rawNewStart < rawNewEnd && /\s/.test(newFlatText[rawNewStart])) rawNewStart += 1;
    }
    if (lastHunk.kind === 'change') {
      while (rawNewEnd > rawNewStart && /\s/.test(newFlatText[rawNewEnd - 1])) rawNewEnd -= 1;
    }

    const projectedSlice = newFlatText.slice(rawNewStart, rawNewEnd);
    const maxAllowed = Math.max(120, c.text.length * 3);

    if (rawNewEnd > rawNewStart) {
      if (projectedSlice.includes('\n')) {
        const singleLineBrackets = findBracketsInSpan(projectedSlice, rawNewStart).filter(
          b => !newFlatText.slice(b.start, b.end).includes('\n')
        );
        if ((c.hadBrackets || c.usedSentinel) && singleLineBrackets.length === 1) {
          tryAcceptPlacement(chipIdx, singleLineBrackets[0].start, singleLineBrackets[0].end);
        }
      } else {
        // Anti-swallow guard: shrink to [...] if extra prose was added beside the placeholder
        if (c.hadBrackets || c.usedSentinel) {
          const brackets = findBracketsInSpan(projectedSlice, rawNewStart);
          if (brackets.length === 1 && brackets[0].text.length < projectedSlice.length) {
            rawNewStart = brackets[0].start;
            rawNewEnd = brackets[0].end;
          }
        }
        if (rawNewEnd - rawNewStart <= maxAllowed) {
          tryAcceptPlacement(chipIdx, rawNewStart, rawNewEnd);
        }
      }
    } else if (firstHunk.kind === 'change' && lastHunk.kind === 'change') {
      // Blanked-out slot (strict flanking check so deleted clauses never collapse into zero-length chips)
      const pos = rawNewStart;
      const blockInfo = resolveSingleBlockRange(blocks, newFlatText, pos, pos);
      if (blockInfo) {
        const prevHunk = hStart > 0 ? hunks[hStart - 1] : null;
        const nextHunk = hEnd + 1 < hunks.length ? hunks[hEnd + 1] : null;
        const sameBlockLeftOk = prevHunk?.kind === 'equal' && tailLineNonWs(prevHunk.text) >= 4;
        const sameBlockRightOk = nextHunk?.kind === 'equal' && headLineNonWs(nextHunk.text) >= 4;
        const emptyCellOk =
          blockInfo.inTableCell &&
          blockInfo.flatStart === blockInfo.flatEnd &&
          prevHunk?.kind === 'equal' &&
          prevHunk.text.includes('\n') &&
          prevHunk.text.trim().length >= 2 &&
          nextHunk?.kind === 'equal' &&
          nextHunk.text.includes('\n') &&
          nextHunk.text.trim().length >= 2;

        if (sameBlockLeftOk || sameBlockRightOk || emptyCellOk) {
          tryAcceptPlacement(chipIdx, pos, pos);
        }
      }
    }
  }

  // Pass 1B: Dirty ChangeHunks (Case C — bracket/exact local alignment)
  for (let hi = 0; hi < hunks.length; hi++) {
    const hunk = hunks[hi];
    if (hunk.kind !== 'change') continue;
    const hunkChips = (chipsByChangeHunk.get(hi) || []).filter(idx => !mappedChipIndices.has(idx));
    if (hunkChips.length === 0) continue;
    if (hunk.newText.trim().length === 0) continue;

    // Collect [...] spans in newFlatText overlapping [hunk.newStart, hunk.newEnd] on single blocks
    // (scanning enclosing blocks captures brackets cleanly even if `[` or `]` stayed in an adjacent EQUAL hunk)
    const startBlock = findBlockForPos(blocks, hunk.newStart);
    const endBlock = findBlockForPos(blocks, Math.max(hunk.newStart, hunk.newEnd - 1));
    const searchFrom = startBlock ? startBlock.flatStart : hunk.newStart;
    const searchTo = endBlock ? endBlock.flatEnd : hunk.newEnd;
    const windowText = newFlatText.slice(searchFrom, searchTo);

    const overlappingBrackets = findBracketsInSpan(windowText, searchFrom).filter(
      b =>
        b.start < hunk.newEnd &&
        b.end > hunk.newStart &&
        resolveSingleBlockRange(blocks, newFlatText, b.start, b.end) !== null
    );

    // Sub-strategy C1: Equal count of bracketed placeholders in the local change window
    if (
      hunkChips.every(idx => prevChips[idx].hadBrackets || prevChips[idx].usedSentinel) &&
      overlappingBrackets.length === hunkChips.length &&
      overlappingBrackets.length > 0
    ) {
      for (let i = 0; i < hunkChips.length; i++) {
        tryAcceptPlacement(hunkChips[i], overlappingBrackets[i].start, overlappingBrackets[i].end);
      }
      continue;
    }

    // Sub-strategy C2: Unique exact originalText preservation inside hunk.newText
    for (const chipIdx of hunkChips) {
      if (mappedChipIndices.has(chipIdx)) continue;
      const c = prevChips[chipIdx];
      if (c.usedSentinel || c.text.length < 4) continue;
      const matches = findAllOccurrences(hunk.newText, c.text);
      if (matches.length === 1) {
        const s = hunk.newStart + matches[0];
        tryAcceptPlacement(chipIdx, s, s + c.text.length);
      }
    }
  }

  // Precompute normalized bracket target uniqueness for Strategy 2.2
  const chipsByNormBracket = new Map<string, PreviousChipAnchor[]>();
  for (const c of prevChips) {
    if (!c.hadBrackets) continue;
    const norm = normalizeBracketText(c.text);
    if (!norm) continue;
    const arr = chipsByNormBracket.get(norm);
    if (arr) arr.push(c);
    else chipsByNormBracket.set(norm, [c]);
  }

  const allNewBrackets = findBracketsInSpan(newFlatText, 0).filter(
    b => resolveSingleBlockRange(blocks, newFlatText, b.start, b.end) !== null
  );

  // Pass 2: W3C TextQuoteSelector + Bitap fuzzy re-anchoring for moved or heavily shifted clauses
  const bitapDistance = Math.max(50000, newFlatText.length * 4);
  for (let chipIdx = 0; chipIdx < prevChips.length; chipIdx++) {
    if (mappedChipIndices.has(chipIdx)) continue;
    const c = prevChips[chipIdx];
    const expectedLoc = Math.round(
      (c.oldStart / Math.max(1, prevSnapshot.flatText.length)) * newFlatText.length
    );

    // Strategy 2.1: Prefix + target span + suffix verification
    const prefixPat = c.widePrefix.slice(-28);
    if (countNonWs(prefixPat) >= 8) {
      const exactStarts = findAllOccurrences(newFlatText, prefixPat).sort(
        (a, b) => Math.abs(a - expectedLoc) - Math.abs(b - expectedLoc)
      );

      let candidatePrefixStarts = exactStarts;
      if (candidatePrefixStarts.length === 0) {
        const fuzzyIdx = matchMain(newFlatText, prefixPat, Math.max(0, expectedLoc - prefixPat.length), {
          matchThreshold: 0.25,
          matchDistance: bitapDistance,
          matchMaxBits: 32
        });
        if (fuzzyIdx >= 0) candidatePrefixStarts = [fuzzyIdx];
      }

      let accepted = false;
      for (const pStart of candidatePrefixStarts) {
        const pEnd = pStart + prefixPat.length;
        // Allow small jitter (-2..+4 chars) when prefix came from fuzzy Bitap match
        const probeMin = exactStarts.length > 0 ? pEnd : Math.max(0, pEnd - 2);
        const probeMax = exactStarts.length > 0 ? pEnd + 2 : Math.min(newFlatText.length, pEnd + 5);

        let candStart = -1;
        let candEnd = -1;

        for (let probe = probeMin; probe <= probeMax; probe++) {
          if (probe < newFlatText.length && newFlatText[probe] === '[') {
            const bracketAfter = findBracketsInSpan(newFlatText.slice(probe, probe + 84), probe).find(
              b => b.start === probe
            );
            if (bracketAfter) {
              candStart = bracketAfter.start;
              candEnd = bracketAfter.end;
              break;
            }
          }
          if (!c.usedSentinel && c.text.length >= 2 && newFlatText.startsWith(c.text, probe)) {
            candStart = probe;
            candEnd = probe + c.text.length;
            break;
          }
        }

        if (candStart >= 0 && candEnd >= candStart) {
          if (verifySuffixMatch(newFlatText, candEnd, c.wideSuffix)) {
            if (tryAcceptPlacement(chipIdx, candStart, candEnd)) {
              accepted = true;
              break;
            }
          }
        }
      }
      if (accepted) continue;
    }

    // Strategy 2.2: Unambiguous unique [...] placeholder text fallback
    if (c.hadBrackets && c.text.length >= 6) {
      const normOrig = normalizeBracketText(c.text);
      const group = normOrig ? chipsByNormBracket.get(normOrig) : undefined;
      if (
        group &&
        group.length > 0 &&
        group.every(
          other =>
            other.attrs.source === c.attrs.source &&
            (other.attrs.slotId || '') === (c.attrs.slotId || '') &&
            other.attrs.fieldKey === c.attrs.fieldKey
        )
      ) {
        const matchingNewBrackets = allNewBrackets
          .filter(
            b =>
              normalizeBracketText(b.text) === normOrig &&
              !isOverlappingClaimed(b.start, b.end, claimedRanges)
          )
          .sort((a, b) => Math.abs(a.start - expectedLoc) - Math.abs(b.start - expectedLoc));

        if (matchingNewBrackets.length > 0) {
          tryAcceptPlacement(chipIdx, matchingNewBrackets[0].start, matchingNewBrackets[0].end);
        }
      }
    }
  }

  const updatedDoc = applyReplacementsToDocJson(cloned, blocks, placements, prevChips);
  return {
    contentJson: updatedDoc,
    remappedCount: placements.length,
    remainingPlaceholders: countBracketPlaceholdersInDocJson(updatedDoc)
  };
}
