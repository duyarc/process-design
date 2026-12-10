import { DEFAULT_LAYOUT_CONSTANTS } from './types';
import type { LayoutNode, Rect, EdgeSegment, DocumentPlacement, LaneGeometryMap } from './types';
import type { StepDocumentType } from '../../types';
import { getStepDocuments, getStepDocumentLayoutKey } from '../processDocumentUtils';

// ─────────────────────────────────────────────────────────────────────────────
// Module 5 — Document Placer (PA 4 Smart Hybrid + Collision Detection)
//
// Responsibility: Place DataObjectReference shapes (document icons) for every
// task step that producesForm=true.
//
// Algorithm:
//   - Estimate word-wrapped label boxes from display titles (`estimateLabelBox`).
//   - Build static obstacle rects (nodes + `Page N` annotations + event/gateway
//     external labels + subprocess ID annotations) and track placed doc rects &
//     DataOutputAssoc segments.
//   - Preserve manual placements when `step.formLayouts[formName]` exists.
//   - Auto-place groups using PA 4 Smart Hybrid:
//       * Prefer horizontal same-lane sides (`right`, `left`) before vertical
//         expansion sides (`bottom`, `top`).
//       * Test `inline`, `inline-bottom`, `alternating`, and shift offsets.
//       * Enforce pool bounds, lane bounds, obstacle clearances, and edge
//         non-crossing checks; split across 2 sides when 1 side cannot fit cleanly.
//   - Export `computeRequiredLaneExpansions` for automatic lane height expansion.
// ─────────────────────────────────────────────────────────────────────────────

/** Width and height of a DataObjectReference shape in BPMN DI */
const DOC_W = 36;
const DOC_H = 50;

/** Clearance margins & pool left edge */
const COLLISION_MARGIN = 4;
const DOC_GAP_X = 20;
const LABEL_GAP_X = 12;
const LABEL_OFFSET_Y = 4;
const POOL_LEFT_BOUND = 158;
const LANE_VERTICAL_PAD = 10;

/** Word-wrap label estimator constants (matching bpmn-js 11px external labels) */
const MAX_LABEL_W = 104;
const MIN_LABEL_W = 64;
const CHAR_W = 6.0;
const LINE_H = 14;
const LABEL_PAD_X = 8;
const LABEL_PAD_Y = 3;

type PlacementSide = 'left' | 'right' | 'top' | 'bottom';
type AlignmentMode = 'inline' | 'inline-bottom' | 'alternating';

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TaggedBoxRect extends BoxRect {
  laneKey: string;
  nodeId?: string;
}

interface PlacedAssocSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  laneKey: string;
  nodeId: string;
}

interface AutoFormItem {
  docType: StepDocumentType;
  layoutKey: string;
  formName: string;
  idx: number;
  labelW: number;
  labelH: number;
}

interface BuiltDocItem extends AutoFormItem {
  side: PlacementSide;
  x: number;
  y: number;
  centerX: number;
  labelX: number;
  labelY: number;
  labelSide: 'top' | 'bottom';
  waypoints: { x: number; y: number }[];
}

export interface PlaceDocumentsOptions {
  allowLaneExpansion?: boolean;
}

export interface LaneExpansionResult {
  extraTopsByRow: number[][];
  extraBottomsByRow: number[][];
  needsExpansion: boolean;
}

/**
 * Resolves human-readable form title from formsData lookup.
 * Falls back to raw formId if not found or empty.
 */
export function getFormDisplayName(formId: string, formsData?: Record<string, any>): string {
  if (!formId) return 'Completed Form';
  if (formsData) {
    const fd = formsData[formId];
    if (fd) {
      const name = fd.formTitle || fd.form_title || fd.title || fd.formName;
      if (name && typeof name === 'string' && name.trim()) {
        return name.trim();
      }
    }
    const found = Object.values(formsData).find((f: any) => f && (f.formId === formId || f.form_id === formId || f.id === formId));
    if (found) {
      const name = found.formTitle || found.form_title || found.title || found.formName;
      if (name && typeof name === 'string' && name.trim()) {
        return name.trim();
      }
    }
  }
  return formId.replace(/^(report|contract):/, '');
}

/**
 * Truncates overly long form titles for BPMN label to prevent diagram overflow.
 */
export function formatBPMNFormLabel(name: string): string {
  if (name.length > 40) {
    return name.slice(0, 37) + '...';
  }
  return name;
}

/**
 * Estimates the external BPMNLabel bounding box using greedy word wrapping
 * so Vietnamese and English multi-word titles receive accurate vertical/horizontal bounds.
 */
function estimateLabelBox(displayName: string): { labelW: number; labelH: number } {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return { labelW: MIN_LABEL_W, labelH: LINE_H + LABEL_PAD_Y };
  }

  const maxTextW = MAX_LABEL_W - LABEL_PAD_X;
  let lineCount = 0;
  let currentLineW = 0;
  let maxLineW = 0;

  for (const word of words) {
    const wordW = word.length * CHAR_W;
    if (wordW > maxTextW) {
      if (currentLineW > 0) {
        lineCount++;
        maxLineW = Math.max(maxLineW, currentLineW);
        currentLineW = 0;
      }
      lineCount += Math.ceil(wordW / maxTextW);
      maxLineW = maxTextW;
    } else if (currentLineW === 0) {
      currentLineW = wordW;
    } else if (currentLineW + CHAR_W + wordW <= maxTextW) {
      currentLineW += CHAR_W + wordW;
    } else {
      lineCount++;
      maxLineW = Math.max(maxLineW, currentLineW);
      currentLineW = wordW;
    }
  }

  if (currentLineW > 0) {
    lineCount++;
    maxLineW = Math.max(maxLineW, currentLineW);
  }

  return {
    labelW: Math.min(MAX_LABEL_W, Math.max(MIN_LABEL_W, Math.ceil(maxLineW) + LABEL_PAD_X)),
    labelH: Math.min(4, Math.max(1, lineCount)) * LINE_H + LABEL_PAD_Y
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Collision detection helpers
// ─────────────────────────────────────────────────────────────────────────────

function rectsOverlap(a: BoxRect, b: BoxRect, margin: number = 4): boolean {
  return (
    a.x + a.w + margin > b.x &&
    b.x + b.w + margin > a.x &&
    a.y + a.h + margin > b.y &&
    b.y + b.h + margin > a.y
  );
}

function hasPlacedCollision(
  rect: BoxRect,
  placedRects: TaggedBoxRect[],
  margin: number,
  ignoreOtherLaneKey?: string
): boolean {
  for (const existing of placedRects) {
    if (ignoreOtherLaneKey && existing.laneKey !== ignoreOtherLaneKey) continue;
    if (rectsOverlap(rect, existing, margin)) return true;
  }
  return false;
}

function pointToSegmentDistSq(
  px: number, py: number,
  x1: number, y1: number, x2: number, y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) * (px - projX) + (py - projY) * (py - projY);
}

function segmentsCross(
  ax1: number, ay1: number, ax2: number, ay2: number,
  bx1: number, by1: number, bx2: number, by2: number,
  margin: number = 3
): boolean {
  if (
    Math.max(ax1, ax2) + margin < Math.min(bx1, bx2) ||
    Math.min(ax1, ax2) - margin > Math.max(bx1, bx2) ||
    Math.max(ay1, ay2) + margin < Math.min(by1, by2) ||
    Math.min(ay1, ay2) - margin > Math.max(by1, by2)
  ) {
    return false;
  }

  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(bx1, by1, bx2, by2, ax1, ay1);
  const d2 = ccw(bx1, by1, bx2, by2, ax2, ay2);
  const d3 = ccw(ax1, ay1, ax2, ay2, bx1, by1);
  const d4 = ccw(ax1, ay1, ax2, ay2, bx2, by2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  const mSq = margin * margin;
  return (
    pointToSegmentDistSq(ax1, ay1, bx1, by1, bx2, by2) <= mSq ||
    pointToSegmentDistSq(ax2, ay2, bx1, by1, bx2, by2) <= mSq ||
    pointToSegmentDistSq(bx1, by1, ax1, ay1, ax2, ay2) <= mSq ||
    pointToSegmentDistSq(bx2, by2, ax1, ay1, ax2, ay2) <= mSq
  );
}

/**
 * Returns true if the line segment [x1,y1 → x2,y2] passes through the
 * axis-aligned bounding box [rx, ry, rx+rw, ry+rh] expanded by `margin`.
 */
function segmentIntersectsRect(
  x1: number, y1: number, x2: number, y2: number,
  rx: number, ry: number, rw: number, rh: number,
  margin: number
): boolean {
  const left   = rx - margin;
  const right  = rx + rw + margin;
  const top    = ry - margin;
  const bottom = ry + rh + margin;

  const dx = x2 - x1;
  const dy = y2 - y1;

  if (Math.abs(dx) < 2) {
    if (x1 < left || x1 > right) return false;
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    return maxY > top && minY < bottom;
  }

  if (Math.abs(dy) < 2) {
    if (y1 < top || y1 > bottom) return false;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    return maxX > left && minX < right;
  }

  let tMin = 0, tMax = 1;

  if (dx !== 0) {
    const t1 = (left - x1) / dx;
    const t2 = (right - x1) / dx;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (x1 < left || x1 > right) {
    return false;
  }

  if (dy !== 0) {
    const t1 = (top - y1) / dy;
    const t2 = (bottom - y1) / dy;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  } else if (y1 < top || y1 > bottom) {
    return false;
  }

  return tMin <= tMax;
}

function hasEdgeCollision(
  doX: number,
  doY: number,
  allEdgeSegments: EdgeSegment[],
  labelX?: number,
  labelY?: number,
  labelW?: number,
  labelH?: number
): boolean {
  for (const seg of allEdgeSegments) {
    if (segmentIntersectsRect(
      seg.x1, seg.y1, seg.x2, seg.y2,
      doX, doY, DOC_W, DOC_H,
      COLLISION_MARGIN
    )) {
      return true;
    }
    if (labelX !== undefined && labelY !== undefined && labelW !== undefined && labelH !== undefined) {
      if (segmentIntersectsRect(
        seg.x1, seg.y1, seg.x2, seg.y2,
        labelX, labelY, labelW, labelH,
        2
      )) {
        return true;
      }
    }
  }
  return false;
}

function hasStaticObstacleCollision(
  iconRect: BoxRect,
  labelRect: BoxRect,
  staticObstacles: TaggedBoxRect[],
  ignoreOtherLaneKey?: string
): boolean {
  for (const obs of staticObstacles) {
    if (ignoreOtherLaneKey && obs.laneKey !== ignoreOtherLaneKey) continue;
    const isTextAnn = obs.nodeId?.startsWith('PageAnn_') || obs.nodeId?.startsWith('SubProcAnn_');
    const iconMargin = isTextAnn ? 6 : 10;
    if (rectsOverlap(iconRect, obs, iconMargin)) return true;
    if (rectsOverlap(labelRect, obs, 4)) return true;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// PA 4 Smart Hybrid Side-Group Placement & Non-Piercing Orthogonal Routing
// ─────────────────────────────────────────────────────────────────────────────

function computeHorizontalOffsets(items: AutoFormItem[], mode: AlignmentMode): number[] {
  const centers: number[] = [0];
  for (let i = 1; i < items.length; i++) {
    let pos = centers[i - 1] + DOC_W + DOC_GAP_X;
    if (mode === 'inline' || mode === 'inline-bottom') {
      const labelMin = centers[i - 1] + Math.ceil((items[i - 1].labelW + items[i].labelW) / 2) + LABEL_GAP_X;
      if (labelMin > pos) pos = labelMin;
    } else if (i >= 2) {
      const sameSideMin = centers[i - 2] + Math.ceil((items[i - 2].labelW + items[i].labelW) / 2) + LABEL_GAP_X;
      if (sameSideMin > pos) pos = sameSideMin;
    }
    centers.push(pos);
  }
  return centers;
}

function buildSideGroupPlacements(
  side: PlacementSide,
  mode: AlignmentMode,
  items: AutoFormItem[],
  fromPos: Rect,
  laneTop: number,
  laneBottom: number,
  shiftX: number = 0
): BuiltDocItem[] {
  if (items.length === 0) return [];

  const effectiveMode: AlignmentMode = (side === 'top' || side === 'bottom') ? 'inline' : mode;
  const centers = computeHorizontalOffsets(items, effectiveMode);
  const totalSpan = centers[centers.length - 1];
  const firstEdgeGap = Math.max(24, Math.ceil(items[0].labelW / 2) + 8 - DOC_W / 2);

  const docY =
    side === 'top'
      ? Math.round(fromPos.y - 18 - DOC_H)
      : side === 'bottom'
      ? Math.round(fromPos.y + fromPos.height + 18)
      : Math.round(fromPos.y + fromPos.height / 2 - DOC_H / 2);

  const placed: Omit<BuiltDocItem, 'waypoints'>[] = items.map((item, i) => {
    let centerX: number;
    if (side === 'left') {
      centerX = Math.round(fromPos.x - firstEdgeGap - DOC_W / 2 - centers[i] - shiftX);
    } else if (side === 'right') {
      centerX = Math.round(fromPos.x + fromPos.width + firstEdgeGap + DOC_W / 2 + centers[i] + shiftX);
    } else {
      centerX = Math.round(fromPos.x + fromPos.width / 2 - totalSpan / 2 + centers[i] + shiftX);
    }

    const x = Math.round(centerX - DOC_W / 2);
    const labelSide: 'top' | 'bottom' =
      side === 'bottom'
        ? 'bottom'
        : side === 'top'
        ? 'top'
        : effectiveMode === 'inline-bottom'
        ? 'bottom'
        : effectiveMode === 'alternating' && i % 2 === 1
        ? 'bottom'
        : 'top';

    const labelX = Math.round(centerX - item.labelW / 2);
    const labelY =
      labelSide === 'top'
        ? Math.round(docY - item.labelH - LABEL_OFFSET_Y)
        : Math.round(docY + DOC_H + LABEL_OFFSET_Y);

    return {
      ...item,
      side,
      x,
      y: docY,
      centerX,
      labelX,
      labelY,
      labelSide
    };
  });

  // Compute non-piercing orthogonal association waypoints per item
  return placed.map((doc, i) => {
    let waypoints: { x: number; y: number }[];
    const docMidY = Math.round(doc.y + DOC_H / 2);

    if (side === 'left' || side === 'right') {
      const taskEdgeX = Math.round(side === 'left' ? fromPos.x : fromPos.x + fromPos.width);
      const docNearEdgeX = Math.round(side === 'left' ? doc.x + DOC_W : doc.x);
      const stubX = Math.round(side === 'left' ? fromPos.x - 10 : fromPos.x + fromPos.width + 10);

      if (i === 0) {
        waypoints = [
          { x: taskEdgeX, y: docMidY },
          { x: docNearEdgeX, y: docMidY }
        ];
      } else if (doc.labelSide === 'top') {
        const blockingBottom = placed
          .slice(0, i + 1)
          .filter(d => d.labelSide === 'bottom')
          .reduce((maxY, d) => Math.max(maxY, d.labelY + d.labelH), doc.y + DOC_H);

        const routeY = Math.round(
          Math.min(laneBottom - 3, Math.max(doc.y + DOC_H + 8, blockingBottom + 4))
        );
        const startY = Math.round(Math.min(fromPos.y + fromPos.height - 6, routeY));
        waypoints = startY === routeY
          ? [
              { x: taskEdgeX, y: routeY },
              { x: doc.centerX, y: routeY },
              { x: doc.centerX, y: doc.y + DOC_H }
            ]
          : [
              { x: taskEdgeX, y: startY },
              { x: stubX, y: startY },
              { x: stubX, y: routeY },
              { x: doc.centerX, y: routeY },
              { x: doc.centerX, y: doc.y + DOC_H }
            ];
      } else {
        const hasBlockingTop = placed.slice(0, i).some(d => d.labelSide === 'top');
        const minTopLabelY = placed
          .slice(0, i)
          .filter(d => d.labelSide === 'top')
          .reduce((minY, d) => Math.min(minY, d.labelY), doc.y);

        const routeY = Math.round(
          hasBlockingTop
            ? Math.max(laneTop + 3, minTopLabelY - 6)
            : doc.y - 8
        );
        const startY = Math.round(Math.max(fromPos.y + 6, routeY));
        waypoints = startY === routeY
          ? [
              { x: taskEdgeX, y: routeY },
              { x: doc.centerX, y: routeY },
              { x: doc.centerX, y: doc.y }
            ]
          : [
              { x: taskEdgeX, y: startY },
              { x: stubX, y: startY },
              { x: stubX, y: routeY },
              { x: doc.centerX, y: routeY },
              { x: doc.centerX, y: doc.y }
            ];
      }
    } else if (side === 'top') {
      const taskTopX = Math.round(fromPos.x + fromPos.width / 2);
      const taskTopY = Math.round(fromPos.y);
      if (placed.length === 1 && doc.centerX === taskTopX) {
        waypoints = [
          { x: taskTopX, y: taskTopY },
          { x: doc.centerX, y: doc.y + DOC_H }
        ];
      } else {
        const busY = Math.round(taskTopY - 9);
        waypoints = [
          { x: taskTopX, y: taskTopY },
          { x: taskTopX, y: busY },
          { x: doc.centerX, y: busY },
          { x: doc.centerX, y: doc.y + DOC_H }
        ];
      }
    } else {
      const taskBotX = Math.round(fromPos.x + fromPos.width / 2);
      const taskBotY = Math.round(fromPos.y + fromPos.height);
      if (placed.length === 1 && doc.centerX === taskBotX) {
        waypoints = [
          { x: taskBotX, y: taskBotY },
          { x: doc.centerX, y: doc.y }
        ];
      } else {
        const busY = Math.round(taskBotY + 9);
        waypoints = [
          { x: taskBotX, y: taskBotY },
          { x: taskBotX, y: busY },
          { x: doc.centerX, y: busY },
          { x: doc.centerX, y: doc.y }
        ];
      }
    }

    return { ...doc, waypoints };
  });
}

function countGroupCollisions(
  group: BuiltDocItem[],
  side: PlacementSide,
  currentNodeId: string,
  currentLaneKey: string,
  staticObstacles: TaggedBoxRect[],
  allEdgeSegments: EdgeSegment[],
  placedRects: TaggedBoxRect[],
  placedAssocSegments: PlacedAssocSegment[],
  laneTop: number,
  laneBottom: number,
  allowLaneExpansion: boolean
): number {
  let collisions = 0;
  const isVerticalSide = side === 'top' || side === 'bottom';
  const ignoreOtherLaneKey = allowLaneExpansion && isVerticalSide ? currentLaneKey : undefined;

  for (let i = 0; i < group.length; i++) {
    const item = group[i];
    const iconRect: BoxRect = { x: item.x, y: item.y, w: DOC_W, h: DOC_H };
    const labelRect: BoxRect = { x: item.labelX, y: item.labelY, w: item.labelW, h: item.labelH };

    if (item.x < POOL_LEFT_BOUND || item.labelX < POOL_LEFT_BOUND - 2) {
      collisions += 25;
    }

    const exceedsLaneTop = item.y < laneTop + 3 || item.labelY < laneTop + 3;
    const exceedsLaneBottom = item.y + DOC_H > laneBottom - 3 || item.labelY + item.labelH > laneBottom - 3;
    const exceedsPoolTop = item.y < 4 || item.labelY < 4;

    if (!allowLaneExpansion) {
      if (exceedsPoolTop || exceedsLaneTop || exceedsLaneBottom) {
        collisions += 20;
      }
    } else if (!isVerticalSide) {
      if (exceedsPoolTop || exceedsLaneTop || exceedsLaneBottom) {
        collisions += 12;
      }
    } else if (exceedsPoolTop || exceedsLaneTop || exceedsLaneBottom) {
      // Soft preference cost so horizontal placements (score 0) always beat vertical lane expansion
      collisions += 1;
    }

    if (hasEdgeCollision(item.x, item.y, allEdgeSegments, item.labelX, item.labelY, item.labelW, item.labelH)) {
      collisions += 6;
    }
    if (hasStaticObstacleCollision(iconRect, labelRect, staticObstacles, ignoreOtherLaneKey)) {
      collisions += 8;
    }
    if (
      hasPlacedCollision(iconRect, placedRects, 6, ignoreOtherLaneKey) ||
      hasPlacedCollision(labelRect, placedRects, 4, ignoreOtherLaneKey)
    ) {
      collisions += 8;
    }

    // Check candidate DataOutputAssoc segments against edges, obstacles, placed docs, and placed assoc lines
    for (let w = 0; w < item.waypoints.length - 1; w++) {
      const p1 = item.waypoints[w];
      const p2 = item.waypoints[w + 1];

      for (const seg of allEdgeSegments) {
        if (segmentsCross(p1.x, p1.y, p2.x, p2.y, seg.x1, seg.y1, seg.x2, seg.y2, 3)) {
          collisions += 4;
          break;
        }
      }
      for (const obs of staticObstacles) {
        if (obs.nodeId === currentNodeId) continue;
        if (ignoreOtherLaneKey && obs.laneKey !== ignoreOtherLaneKey) continue;
        if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, obs.x, obs.y, obs.w, obs.h, 2)) {
          collisions += 4;
          break;
        }
      }
      for (const pr of placedRects) {
        if (ignoreOtherLaneKey && pr.laneKey !== ignoreOtherLaneKey) continue;
        if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, pr.x, pr.y, pr.w, pr.h, 2)) {
          collisions += 4;
          break;
        }
      }
      for (const pas of placedAssocSegments) {
        if (pas.nodeId === currentNodeId) continue;
        if (ignoreOtherLaneKey && pas.laneKey !== ignoreOtherLaneKey) continue;
        if (segmentsCross(p1.x, p1.y, p2.x, p2.y, pas.x1, pas.y1, pas.x2, pas.y2, 3)) {
          collisions += 3;
          break;
        }
      }
    }

    // Intra-group pairwise check
    for (let j = i + 1; j < group.length; j++) {
      const other = group[j];
      const otherIcon: BoxRect = { x: other.x, y: other.y, w: DOC_W, h: DOC_H };
      const otherLabel: BoxRect = { x: other.labelX, y: other.labelY, w: other.labelW, h: other.labelH };
      if (rectsOverlap(iconRect, otherIcon, 4)) collisions += 5;
      if (rectsOverlap(labelRect, otherLabel, 2)) collisions += 5;
      if (rectsOverlap(iconRect, otherLabel, 2) || rectsOverlap(labelRect, otherIcon, 2)) collisions += 5;
    }
  }

  return collisions;
}

function toDocumentPlacement(nodeId: string, item: BuiltDocItem): DocumentPlacement {
  const wps = item.waypoints;
  return {
    nodeId,
    formName: item.formName,
    idx: item.idx,
    x: item.x,
    y: item.y,
    labelX: item.labelX,
    labelY: item.labelY,
    labelW: item.labelW,
    labelH: item.labelH,
    waypointFrom: wps[0],
    waypointMid: wps.length === 3 ? wps[1] : undefined,
    waypointTo: wps[wps.length - 1],
    waypoints: wps,
    side: item.side,
    docType: item.docType,
    layoutKey: item.layoutKey
  };
}

function getCandidateShifts(
  side: PlacementSide,
  mode: AlignmentMode,
  items: AutoFormItem[],
  fromPos: Rect,
  laneTop: number,
  laneBottom: number,
  pageAnnRect?: BoxRect
): number[] {
  if (side === 'left' || side === 'right') {
    return [0, 44, 88];
  }
  const shifts = [0];
  const baseGroup = buildSideGroupPlacements(side, mode, items, fromPos, laneTop, laneBottom, 0);
  const minX = Math.min(...baseGroup.map(g => Math.min(g.x, g.labelX)));
  if (minX < POOL_LEFT_BOUND + 4) {
    shifts.push(POOL_LEFT_BOUND + 4 - minX);
  }
  if (pageAnnRect && pageAnnRect.w > 0) {
    const clearRight = Math.ceil(pageAnnRect.x + pageAnnRect.w + 10 - minX);
    if (clearRight > 0) shifts.push(clearRight);
  }
  shifts.push(-60, 60, -120, 120);
  return Array.from(new Set(shifts));
}

function findBestSideCandidate(
  sides: PlacementSide[],
  items: AutoFormItem[],
  nodeId: string,
  laneKey: string,
  fromPos: Rect,
  staticObstacles: TaggedBoxRect[],
  allEdgeSegments: EdgeSegment[],
  placedRects: TaggedBoxRect[],
  placedAssocSegments: PlacedAssocSegment[],
  laneTop: number,
  laneBottom: number,
  allowLaneExpansion: boolean,
  pageAnnRect?: BoxRect
): { group: BuiltDocItem[]; score: number } | null {
  let bestGroup: BuiltDocItem[] | null = null;
  let bestScore = Infinity;

  for (const side of sides) {
    const modes: AlignmentMode[] =
      side === 'top' || side === 'bottom'
        ? ['inline']
        : items.length <= 2
        ? ['inline', 'inline-bottom', 'alternating']
        : ['alternating', 'inline', 'inline-bottom'];

    for (const mode of modes) {
      const shifts = getCandidateShifts(side, mode, items, fromPos, laneTop, laneBottom, pageAnnRect);
      for (const shiftX of shifts) {
        const candidateGroup = buildSideGroupPlacements(side, mode, items, fromPos, laneTop, laneBottom, shiftX);
        const score = countGroupCollisions(
          candidateGroup,
          side,
          nodeId,
          laneKey,
          staticObstacles,
          allEdgeSegments,
          placedRects,
          placedAssocSegments,
          laneTop,
          laneBottom,
          allowLaneExpansion
        );

        const weightedScore = score + (shiftX !== 0 ? 0.1 : 0);
        if (score === 0 && shiftX === 0) {
          return { group: candidateGroup, score: 0 };
        }
        if (weightedScore < bestScore) {
          bestScore = weightedScore;
          bestGroup = candidateGroup;
        }
        if (score === 0) break;
      }
      if (bestScore === 0) break;
    }
    if (bestScore === 0) break;
  }

  return bestGroup ? { group: bestGroup, score: bestScore } : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export & Dynamic Lane Expansion Calculator
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Inspect auto-placed documents from Pass 1 and calculate how much vertical padding
 * each congested `(row, roleIdx)` lane needs so top/bottom documents fit cleanly inside
 * their own lane without colliding with adjacent lanes or pool top edge.
 */
export function computeRequiredLaneExpansions(
  placements: DocumentPlacement[],
  allNodes: LayoutNode[],
  uniqueRoles: string[],
  laneGeometry: LaneGeometryMap,
  rowFilter?: number
): LaneExpansionResult {
  const numRows = laneGeometry.rows.length;
  const numRoles = Math.max(1, uniqueRoles.length);
  const extraTopsByRow = Array.from({ length: numRows }, () => Array(numRoles).fill(0));
  const extraBottomsByRow = Array.from({ length: numRows }, () => Array(numRoles).fill(0));
  const nodeMap = new Map(allNodes.map(n => [n.id, n]));
  let needsExpansion = false;

  for (const dp of placements) {
    const node = nodeMap.get(dp.nodeId);
    if (!node || node.type !== 'step') continue;
    const lKey = dp.layoutKey ?? dp.formName;
    if (node.stepRef?.formLayouts && node.stepRef.formLayouts[lKey]) continue;

    const rIdx = Math.max(0, uniqueRoles.indexOf(node.role));
    const row = node.row;
    const rowGeom = laneGeometry.rows[row];
    if (!rowGeom) continue;

    const rowOriginY = rowFilter !== undefined ? 0 : (laneGeometry.rowTops[row] ?? 0);
    const laneTop = rowOriginY + (rowGeom.laneTops[rIdx] ?? 0);
    const laneBottom = laneTop + (rowGeom.laneHeights[rIdx] ?? DEFAULT_LAYOUT_CONSTANTS.laneHeight);

    const minY = Math.min(
      dp.y,
      dp.labelY,
      ...(dp.waypoints ? dp.waypoints.map(wp => wp.y) : [dp.y])
    );
    const maxY = Math.max(
      dp.y + DOC_H,
      dp.labelY + dp.labelH,
      ...(dp.waypoints ? dp.waypoints.map(wp => wp.y) : [dp.y + DOC_H])
    );

    if (minY < laneTop + LANE_VERTICAL_PAD) {
      const neededTop = Math.ceil(laneTop + LANE_VERTICAL_PAD - minY);
      if (neededTop > extraTopsByRow[row][rIdx]) {
        extraTopsByRow[row][rIdx] = neededTop;
        needsExpansion = true;
      }
    }
    if (maxY > laneBottom - LANE_VERTICAL_PAD) {
      const neededBottom = Math.ceil(maxY - (laneBottom - LANE_VERTICAL_PAD));
      if (neededBottom > extraBottomsByRow[row][rIdx]) {
        extraBottomsByRow[row][rIdx] = neededBottom;
        needsExpansion = true;
      }
    }
  }

  return { extraTopsByRow, extraBottomsByRow, needsExpansion };
}

/**
 * Recompute minimal required padding against unexpanded lane cores after Pass 2
 * settles final placements, trimming tentative Pass-1 expansion on lanes where
 * a horizontal placement became clear once adjacent lanes expanded.
 */
export function reconcileLaneExpansions(
  placements: DocumentPlacement[],
  allNodes: LayoutNode[],
  uniqueRoles: string[],
  laneGeometry: LaneGeometryMap,
  rowFilter?: number
): LaneExpansionResult {
  const numRows = laneGeometry.rows.length;
  const numRoles = Math.max(1, uniqueRoles.length);
  const extraTopsByRow = Array.from({ length: numRows }, () => Array(numRoles).fill(0));
  const extraBottomsByRow = Array.from({ length: numRows }, () => Array(numRoles).fill(0));
  const nodeMap = new Map(allNodes.map(n => [n.id, n]));
  let needsExpansion = false;

  for (const dp of placements) {
    const node = nodeMap.get(dp.nodeId);
    if (!node || node.type !== 'step') continue;
    const lKey = dp.layoutKey ?? dp.formName;
    if (node.stepRef?.formLayouts && node.stepRef.formLayouts[lKey]) continue;

    const rIdx = Math.max(0, uniqueRoles.indexOf(node.role));
    const row = node.row;
    const rowGeom = laneGeometry.rows[row];
    if (!rowGeom) continue;

    const rowOriginY = rowFilter !== undefined ? 0 : (laneGeometry.rowTops[row] ?? 0);
    const baseTop = rowOriginY + (rowGeom.laneTops[rIdx] ?? 0) + (rowGeom.laneExtraTops[rIdx] ?? 0);
    const baseBottom = baseTop + DEFAULT_LAYOUT_CONSTANTS.laneHeight;

    const minY = Math.min(
      dp.y,
      dp.labelY,
      ...(dp.waypoints ? dp.waypoints.map(wp => wp.y) : [dp.y])
    );
    const maxY = Math.max(
      dp.y + DOC_H,
      dp.labelY + dp.labelH,
      ...(dp.waypoints ? dp.waypoints.map(wp => wp.y) : [dp.y + DOC_H])
    );

    if (minY < baseTop + LANE_VERTICAL_PAD) {
      const neededTop = Math.ceil(baseTop + LANE_VERTICAL_PAD - minY);
      if (neededTop > extraTopsByRow[row][rIdx]) {
        extraTopsByRow[row][rIdx] = neededTop;
        needsExpansion = true;
      }
    }
    if (maxY > baseBottom - LANE_VERTICAL_PAD) {
      const neededBottom = Math.ceil(maxY - (baseBottom - LANE_VERTICAL_PAD));
      if (neededBottom > extraBottomsByRow[row][rIdx]) {
        extraBottomsByRow[row][rIdx] = neededBottom;
        needsExpansion = true;
      }
    }
  }

  return { extraTopsByRow, extraBottomsByRow, needsExpansion };
}

/**
 * Compute collision-free positions for all document shapes associated with
 * form-producing task steps.
 */
export function placeDocuments(
  allNodes: LayoutNode[],
  nodePositions: Map<string, Rect>,
  allEdgeSegments: EdgeSegment[],
  rowFilter?: number,
  rowOffset?: number,
  formsData?: Record<string, any>,
  uniqueRoles?: string[],
  labelPositions?: Map<string, { x: number; y: number; w: number; h: number }>,
  laneGeometry?: LaneGeometryMap,
  options?: PlaceDocumentsOptions
): DocumentPlacement[] {
  const allowLaneExpansion = options?.allowLaneExpansion ?? false;
  const placements: DocumentPlacement[] = [];
  const placedRects: TaggedBoxRect[] = [];
  const placedAssocSegments: PlacedAssocSegment[] = [];
  const pendingSteps: { node: LayoutNode; roleIdx: number; laneKey: string; fromPos: Rect; autoForms: AutoFormItem[] }[] = [];

  const nodeLaneKeyMap = new Map<string, string>();
  const pageAnnByRow = new Map<number, BoxRect>();
  allNodes.forEach((n) => {
    const rIdx = n.type === 'text-annotation' ? 0 : Math.max(0, uniqueRoles ? uniqueRoles.indexOf(n.role) : 0);
    nodeLaneKeyMap.set(n.id, `${n.row}_${rIdx}`);
    if (n.type === 'text-annotation') {
      const rect = nodePositions.get(n.id);
      if (rect) pageAnnByRow.set(n.row, { x: rect.x, y: rect.y, w: rect.width, h: rect.height });
    }
  });

  // Static obstacles: all nodes (including Page N annotations), external labels on events/gateways, & subprocess annotations
  const staticObstacles: TaggedBoxRect[] = [];
  nodePositions.forEach((rect, id) => {
    staticObstacles.push({
      x: rect.x,
      y: rect.y,
      w: rect.width,
      h: rect.height,
      laneKey: nodeLaneKeyMap.get(id) ?? '0_0',
      nodeId: id
    });
  });

  if (labelPositions) {
    labelPositions.forEach((lbl, id) => {
      const rect = nodePositions.get(id);
      if (!rect || rect.shape.includes('task') || rect.shape === 'text-annotation') return;
      staticObstacles.push({
        x: lbl.x,
        y: lbl.y,
        w: lbl.w,
        h: lbl.h,
        laneKey: nodeLaneKeyMap.get(id) ?? '0_0',
        nodeId: id
      });
    });
  }

  allNodes.forEach((node) => {
    if (node.type === 'step' && node.bpmnShape === 'subprocess' && node.stepRef?.subProcessId) {
      const pos = nodePositions.get(node.id);
      if (!pos) return;
      const annW = Math.max(120, node.stepRef.subProcessId.length * 8);
      const annH = 22;
      staticObstacles.push({
        x: Math.round(pos.x + pos.width / 2 - annW / 2),
        y: Math.round(pos.y + pos.height + 8),
        w: annW,
        h: annH,
        laneKey: nodeLaneKeyMap.get(node.id) ?? '0_0',
        nodeId: `SubProcAnn_${node.id}`
      });
    }
  });

  // Pass 1: Place custom user layouts first so auto-placed documents avoid them
  allNodes.forEach((node) => {
    if (node.type !== 'step' || node.bpmnShape !== 'task' || !node.stepRef) return;
    const stepDocs = getStepDocuments(node.stepRef);
    if (stepDocs.length === 0) return;

    const fromPos = nodePositions.get(node.id);
    if (!fromPos) return;

    const roleIdx = Math.max(0, uniqueRoles ? uniqueRoles.indexOf(node.role) : 0);
    const laneKey = `${node.row}_${roleIdx}`;

    const autoForms: AutoFormItem[] = [];

    stepDocs.forEach((doc, idx) => {
      const layoutKey = getStepDocumentLayoutKey(doc);
      const fullDisplayName = getFormDisplayName(layoutKey, formsData);
      const displayName = formatBPMNFormLabel(fullDisplayName);
      const { labelW: estLabelW, labelH: estLabelH } = estimateLabelBox(displayName);

      if (node.stepRef?.formLayouts && node.stepRef.formLayouts[layoutKey]) {
        const fl = node.stepRef.formLayouts[layoutKey];
        let doX = fl.x;
        let doY = fl.y;
        if (rowFilter !== undefined && rowOffset !== undefined) {
          doY -= rowFilter * rowOffset;
        }

        let labelX: number, labelY: number, labelW: number, labelH: number;
        if (fl.labelX !== undefined && fl.labelY !== undefined) {
          labelX = fl.labelX;
          labelY = fl.labelY;
          if (rowFilter !== undefined && rowOffset !== undefined) {
            labelY -= rowFilter * rowOffset;
          }
          labelW = fl.labelW ?? estLabelW;
          labelH = fl.labelH ?? estLabelH;
        } else {
          labelW = estLabelW;
          labelH = estLabelH;
          labelX = doX + DOC_W / 2 - labelW / 2;
          labelY = doY - labelH - 2;
        }

        const fromX = fromPos.x + fromPos.width / 2;
        const fromY = fromPos.y;
        let waypointFrom = { x: Math.round(fromX), y: Math.round(fromY) };
        let waypointTo   = { x: Math.round(doX + DOC_W / 2), y: Math.round(doY + DOC_H) };
        let waypoints: { x: number; y: number }[] | undefined;

        if (fl.waypoints && fl.waypoints.length > 0) {
          const wps = fl.waypoints.map(wp => {
            let yVal = wp.y;
            if (rowFilter !== undefined && rowOffset !== undefined) yVal -= rowFilter * rowOffset;
            return { x: wp.x, y: yVal };
          });
          waypointFrom = wps[0];
          waypointTo   = wps[wps.length - 1];
          if (wps.length >= 2) waypoints = wps;
        }

        const rx = Math.round(doX);
        const ry = Math.round(doY);
        const rLabelX = Math.round(labelX);
        const rLabelY = Math.round(labelY);

        placements.push({
          nodeId: node.id,
          formName: doc.id,
          docType: doc.type,
          layoutKey,
          idx,
          x: rx,
          y: ry,
          labelX: rLabelX,
          labelY: rLabelY,
          labelW,
          labelH,
          waypointFrom,
          waypointTo,
          waypoints
        });

        placedRects.push(
          { x: rx, y: ry, w: DOC_W, h: DOC_H, laneKey, nodeId: node.id },
          { x: rLabelX, y: rLabelY, w: labelW, h: labelH, laneKey, nodeId: node.id }
        );
        const assocWps = waypoints && waypoints.length >= 2 ? waypoints : [waypointFrom, waypointTo];
        for (let w = 0; w < assocWps.length - 1; w++) {
          placedAssocSegments.push({
            x1: assocWps[w].x,
            y1: assocWps[w].y,
            x2: assocWps[w + 1].x,
            y2: assocWps[w + 1].y,
            laneKey,
            nodeId: node.id
          });
        }
      } else {
        autoForms.push({
          docType: doc.type,
          layoutKey,
          formName: doc.id,
          idx,
          labelW: estLabelW,
          labelH: estLabelH
        });
      }
    });

    if (autoForms.length > 0) {
      pendingSteps.push({ node, roleIdx, laneKey, fromPos, autoForms });
    }
  });

  // Sort most-constrained steps (most attached forms) first for cleaner global allocation
  pendingSteps.sort((a, b) =>
    (b.autoForms.length - a.autoForms.length) ||
    (a.node.row - b.node.row) ||
    (a.roleIdx - b.roleIdx) ||
    (a.node.col - b.node.col)
  );

  // Pass 2: Auto-position remaining document groups using PA 4 Smart Hybrid
  const defaultLaneH = DEFAULT_LAYOUT_CONSTANTS.laneHeight;

  for (const { node, roleIdx, laneKey, fromPos, autoForms } of pendingSteps) {
    const rowGeom = laneGeometry?.rows[node.row];
    const rowOriginY = laneGeometry
      ? (rowFilter !== undefined ? 0 : (laneGeometry.rowTops[node.row] ?? 0))
      : (rowFilter !== undefined ? 0 : node.row * (rowOffset ?? defaultLaneH));

    const laneTop = rowOriginY + (rowGeom?.laneTops[roleIdx] ?? roleIdx * defaultLaneH);
    const laneBottom = laneTop + (rowGeom?.laneHeights[roleIdx] ?? defaultLaneH);
    const pageAnnRect = pageAnnByRow.get(node.row);

    const allowedSides: PlacementSide[] = ['right', 'left', 'bottom', 'top'];

    const bestSingle = findBestSideCandidate(
      allowedSides,
      autoForms,
      node.id,
      laneKey,
      fromPos,
      staticObstacles,
      allEdgeSegments,
      placedRects,
      placedAssocSegments,
      laneTop,
      laneBottom,
      allowLaneExpansion,
      pageAnnRect
    );

    let bestGroup = bestSingle?.group ?? null;
    let bestScore = bestSingle?.score ?? Infinity;

    // Split fallback: if no single side has score === 0 and >= 2 forms, try splitting across 2 sides
    if (bestScore >= 2 && autoForms.length >= 2) {
      const splitAt = Math.ceil(autoForms.length / 2);
      const firstHalf = autoForms.slice(0, splitAt);
      const secondHalf = autoForms.slice(splitAt);

      for (let a = 0; a < allowedSides.length && bestScore > 0; a++) {
        for (let b = 0; b < allowedSides.length && bestScore > 0; b++) {
          if (a === b) continue;
          const sideA = allowedSides[a];
          const sideB = allowedSides[b];

          const resA = findBestSideCandidate(
            [sideA], firstHalf, node.id, laneKey, fromPos, staticObstacles,
            allEdgeSegments, placedRects, placedAssocSegments, laneTop, laneBottom,
            allowLaneExpansion, pageAnnRect
          );
          if (!resA) continue;

          const groupARects: TaggedBoxRect[] = resA.group.flatMap(g => [
            { x: g.x, y: g.y, w: DOC_W, h: DOC_H, laneKey, nodeId: node.id },
            { x: g.labelX, y: g.labelY, w: g.labelW, h: g.labelH, laneKey, nodeId: node.id }
          ]);
          const groupAAssoc: PlacedAssocSegment[] = resA.group.flatMap(g => {
            const segs: PlacedAssocSegment[] = [];
            for (let w = 0; w < g.waypoints.length - 1; w++) {
              segs.push({
                x1: g.waypoints[w].x, y1: g.waypoints[w].y,
                x2: g.waypoints[w + 1].x, y2: g.waypoints[w + 1].y,
                laneKey, nodeId: node.id
              });
            }
            return segs;
          });

          const resB = findBestSideCandidate(
            [sideB], secondHalf, node.id, laneKey, fromPos, staticObstacles,
            allEdgeSegments, [...placedRects, ...groupARects], [...placedAssocSegments, ...groupAAssoc],
            laneTop, laneBottom, allowLaneExpansion, pageAnnRect
          );
          if (!resB) continue;

          const totalScore = resA.score + resB.score;
          if (totalScore < bestScore) {
            bestScore = totalScore;
            bestGroup = [...resA.group, ...resB.group];
          }
        }
      }
    }

    if (bestGroup) {
      for (const item of bestGroup) {
        placements.push(toDocumentPlacement(node.id, item));
        placedRects.push(
          { x: item.x, y: item.y, w: DOC_W, h: DOC_H, laneKey, nodeId: node.id },
          { x: item.labelX, y: item.labelY, w: item.labelW, h: item.labelH, laneKey, nodeId: node.id }
        );
        for (let w = 0; w < item.waypoints.length - 1; w++) {
          placedAssocSegments.push({
            x1: item.waypoints[w].x,
            y1: item.waypoints[w].y,
            x2: item.waypoints[w + 1].x,
            y2: item.waypoints[w + 1].y,
            laneKey,
            nodeId: node.id
          });
        }
      }
    }
  }

  return placements;
}
