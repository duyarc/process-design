import { DEFAULT_LAYOUT_CONSTANTS } from './types';
import type { LayoutNode, Rect, EdgeSegment, DocumentPlacement } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// Module 5 — Document Placer (PA 4 Smart Hybrid + Collision Detection)
//
// Responsibility: Place DataObjectReference shapes (document icons) for every
// task step that producesForm=true.
//
// Algorithm:
//   - Estimate word-wrapped label boxes from display titles (`estimateLabelBox`).
//   - Preserve manual placements when `step.formLayouts[formName]` exists.
//   - Auto-place groups using PA 4 Smart Hybrid:
//       * 1–2 forms: inline labels with label-width-aware dynamic horizontal pitch.
//       * ≥ 3 forms (or inline tight): compact alternating top/bottom labels with
//         same-side label pitch + non-piercing orthogonal association buses.
//       * Cross-document & neighboring-task rect collision checks; automatic split
//         across two sides when a single side cannot fit collision-free.
// ─────────────────────────────────────────────────────────────────────────────

/** Width and height of a DataObjectReference shape in BPMN DI */
const DOC_W = 36;
const DOC_H = 50;

/** Clearance margins */
const COLLISION_MARGIN = 4;
const DOC_GAP_X = 20;
const LABEL_GAP_X = 12;
const LABEL_OFFSET_Y = 4;

/** Word-wrap label estimator constants (matching bpmn-js 11px external labels) */
const MAX_LABEL_W = 104;
const MIN_LABEL_W = 64;
const CHAR_W = 6.0;
const LINE_H = 14;
const LABEL_PAD_X = 8;
const LABEL_PAD_Y = 3;

type PlacementSide = 'left' | 'right' | 'top' | 'bottom';
type AlignmentMode = 'inline' | 'alternating';

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface AutoFormItem {
  formName: string;
  idx: number;
  labelW: number;
  labelH: number;
}

interface BuiltDocItem extends AutoFormItem {
  x: number;
  y: number;
  centerX: number;
  labelX: number;
  labelY: number;
  labelSide: 'top' | 'bottom';
  waypoints: { x: number; y: number }[];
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
  return formId;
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

function hasPlacedCollision(rect: BoxRect, placedRects: BoxRect[], margin: number = 6): boolean {
  for (const existing of placedRects) {
    if (rectsOverlap(rect, existing, margin)) return true;
  }
  return false;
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

function hasTaskCollision(
  doX: number,
  doY: number,
  currentNodeId: string,
  nodePositions: Map<string, Rect>,
  labelRect?: BoxRect
): boolean {
  const iconRect: BoxRect = { x: doX, y: doY, w: DOC_W, h: DOC_H };
  for (const [nodeId, rect] of nodePositions.entries()) {
    if (nodeId === currentNodeId || rect.shape === 'text-annotation') continue;
    const taskBox: BoxRect = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    if (rectsOverlap(iconRect, taskBox, 10)) return true;
    if (labelRect && rectsOverlap(labelRect, taskBox, 4)) return true;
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
    if (mode === 'inline') {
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
  laneBottom: number
): BuiltDocItem[] {
  if (items.length === 0) return [];

  const effectiveMode: AlignmentMode = (side === 'top' || side === 'bottom') ? 'inline' : mode;
  const centers = computeHorizontalOffsets(items, effectiveMode);
  const totalSpan = centers[centers.length - 1];

  const docY =
    side === 'top'
      ? Math.round(fromPos.y - 60)
      : side === 'bottom'
      ? Math.round(fromPos.y + fromPos.height + 40)
      : Math.round(fromPos.y + fromPos.height / 2 - DOC_H / 2);

  const placed: Omit<BuiltDocItem, 'waypoints'>[] = items.map((item, i) => {
    let centerX: number;
    if (side === 'left') {
      centerX = Math.round(fromPos.x - 24 - DOC_W / 2 - centers[i]);
    } else if (side === 'right') {
      centerX = Math.round(fromPos.x + fromPos.width + 24 + DOC_W / 2 + centers[i]);
    } else {
      centerX = Math.round(fromPos.x + fromPos.width / 2 - totalSpan / 2 + centers[i]);
    }

    const x = Math.round(centerX - DOC_W / 2);
    const labelSide: 'top' | 'bottom' =
      side === 'bottom'
        ? 'bottom'
        : side === 'top'
        ? 'top'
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
        // Bottom edge of doc[i] is open -> route below any preceding bottom labels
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
        // labelSide === 'bottom' -> top edge of doc[i] is open; route above preceding top labels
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
      if (placed.length === 1) {
        waypoints = [
          { x: taskTopX, y: taskTopY },
          { x: doc.centerX, y: doc.y + DOC_H }
        ];
      } else {
        const busY = Math.round(taskTopY - 5);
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
      if (placed.length === 1) {
        waypoints = [
          { x: taskBotX, y: taskBotY },
          { x: doc.centerX, y: doc.y }
        ];
      } else {
        const busY = Math.round(taskBotY + 18);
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
  nodePositions: Map<string, Rect>,
  allEdgeSegments: EdgeSegment[],
  placedRects: BoxRect[],
  fromPos: Rect,
  laneTop: number,
  laneBottom: number,
  isBottomLane: boolean
): number {
  let collisions = 0;

  for (let i = 0; i < group.length; i++) {
    const item = group[i];
    const iconRect: BoxRect = { x: item.x, y: item.y, w: DOC_W, h: DOC_H };
    const labelRect: BoxRect = { x: item.labelX, y: item.labelY, w: item.labelW, h: item.labelH };

    if (item.x < 155 || item.labelX < 155) collisions += 10;
    if (isBottomLane && item.y > fromPos.y + fromPos.height) collisions += 10;
    if (side === 'left' || side === 'right') {
      if (item.labelY < laneTop + 1 || item.labelY + item.labelH > laneBottom - 1) {
        collisions += 4;
      }
    }
    if (hasEdgeCollision(item.x, item.y, allEdgeSegments, item.labelX, item.labelY, item.labelW, item.labelH)) {
      collisions += 2;
    }
    if (hasTaskCollision(item.x, item.y, currentNodeId, nodePositions, labelRect)) {
      collisions += 3;
    }
    if (hasPlacedCollision(iconRect, placedRects, 6) || hasPlacedCollision(labelRect, placedRects, 4)) {
      collisions += 3;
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
    waypoints: wps
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export
// ─────────────────────────────────────────────────────────────────────────────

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
  uniqueRoles?: string[]
): DocumentPlacement[] {
  const placements: DocumentPlacement[] = [];
  const placedRects: BoxRect[] = [];
  const pendingSteps: { node: LayoutNode; fromPos: Rect; autoForms: AutoFormItem[] }[] = [];

  // Pass 1: Place custom user layouts first so auto-placed forms avoid them
  allNodes.forEach((node) => {
    if (
      node.type !== 'step' ||
      !node.stepRef?.producesForm ||
      node.bpmnShape !== 'task'
    ) return;

    const fromPos = nodePositions.get(node.id);
    if (!fromPos) return;

    const forms =
      node.stepRef.formNames && node.stepRef.formNames.length > 0
        ? node.stepRef.formNames
        : node.stepRef.formName
        ? [node.stepRef.formName]
        : ['Completed Form'];

    const autoForms: AutoFormItem[] = [];

    forms.forEach((formName, idx) => {
      const fullDisplayName = getFormDisplayName(formName, formsData);
      const displayName = formatBPMNFormLabel(fullDisplayName);
      const { labelW: estLabelW, labelH: estLabelH } = estimateLabelBox(displayName);

      if (node.stepRef?.formLayouts && node.stepRef.formLayouts[formName]) {
        const fl = node.stepRef.formLayouts[formName];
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
          formName,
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
          { x: rx, y: ry, w: DOC_W, h: DOC_H },
          { x: rLabelX, y: rLabelY, w: labelW, h: labelH }
        );
      } else {
        autoForms.push({ formName, idx, labelW: estLabelW, labelH: estLabelH });
      }
    });

    if (autoForms.length > 0) {
      pendingSteps.push({ node, fromPos, autoForms });
    }
  });

  // Pass 2: Auto-position remaining document groups using PA 4 Smart Hybrid
  const laneH = DEFAULT_LAYOUT_CONSTANTS.laneHeight;

  for (const { node, fromPos, autoForms } of pendingSteps) {
    const roleIdx = uniqueRoles ? uniqueRoles.indexOf(node.role) : -1;
    const effectiveRoleIdx = roleIdx >= 0 ? roleIdx : 0;
    const isTopLane = effectiveRoleIdx === 0;
    const isBottomLane = uniqueRoles && uniqueRoles.length > 0 ? effectiveRoleIdx === uniqueRoles.length - 1 : false;

    const pageTopY = rowFilter !== undefined ? 0 : node.row * (rowOffset ?? laneH);
    const laneTop = pageTopY + effectiveRoleIdx * laneH;
    const laneBottom = laneTop + laneH;

    const baseSides: PlacementSide[] = isTopLane
      ? ['top', 'left', 'right', 'bottom']
      : ['left', 'right', 'top', 'bottom'];
    const allowedSides = isBottomLane ? baseSides.filter(s => s !== 'bottom') : baseSides;

    let bestGroup: BuiltDocItem[] | null = null;
    let bestScore = Infinity;

    for (const side of allowedSides) {
      const modes: AlignmentMode[] =
        side === 'top' || side === 'bottom'
          ? ['inline']
          : autoForms.length <= 2
          ? ['inline', 'alternating']
          : ['alternating', 'inline'];

      for (const mode of modes) {
        const candidateGroup = buildSideGroupPlacements(side, mode, autoForms, fromPos, laneTop, laneBottom);
        const score = countGroupCollisions(
          candidateGroup,
          side,
          node.id,
          nodePositions,
          allEdgeSegments,
          placedRects,
          fromPos,
          laneTop,
          laneBottom,
          isBottomLane
        );

        if (score === 0) {
          bestGroup = candidateGroup;
          bestScore = 0;
          break;
        }
        if (score < bestScore) {
          bestScore = score;
          bestGroup = candidateGroup;
        }
      }
      if (bestScore === 0) break;
    }

    // Split fallback: if no single side is collision-free and ≥ 2 forms, try splitting across 2 sides
    if (bestScore > 0 && autoForms.length >= 2) {
      const splitAt = Math.ceil(autoForms.length / 2);
      const firstHalf = autoForms.slice(0, splitAt);
      const secondHalf = autoForms.slice(splitAt);

      for (let a = 0; a < allowedSides.length && bestScore > 0; a++) {
        for (let b = 0; b < allowedSides.length && bestScore > 0; b++) {
          if (a === b) continue;
          const sideA = allowedSides[a];
          const sideB = allowedSides[b];
          const modeA: AlignmentMode = sideA === 'top' || sideA === 'bottom' ? 'inline' : (firstHalf.length <= 2 ? 'inline' : 'alternating');
          const modeB: AlignmentMode = sideB === 'top' || sideB === 'bottom' ? 'inline' : (secondHalf.length <= 2 ? 'inline' : 'alternating');

          const groupA = buildSideGroupPlacements(sideA, modeA, firstHalf, fromPos, laneTop, laneBottom);
          const scoreA = countGroupCollisions(
            groupA, sideA, node.id, nodePositions, allEdgeSegments, placedRects, fromPos, laneTop, laneBottom, isBottomLane
          );

          const groupARects: BoxRect[] = groupA.flatMap(g => [
            { x: g.x, y: g.y, w: DOC_W, h: DOC_H },
            { x: g.labelX, y: g.labelY, w: g.labelW, h: g.labelH }
          ]);

          const groupB = buildSideGroupPlacements(sideB, modeB, secondHalf, fromPos, laneTop, laneBottom);
          const scoreB = countGroupCollisions(
            groupB, sideB, node.id, nodePositions, allEdgeSegments, [...placedRects, ...groupARects], fromPos, laneTop, laneBottom, isBottomLane
          );

          const totalScore = scoreA + scoreB;
          if (totalScore < bestScore) {
            bestScore = totalScore;
            bestGroup = [...groupA, ...groupB];
          }
        }
      }
    }

    if (bestGroup) {
      for (const item of bestGroup) {
        placements.push(toDocumentPlacement(node.id, item));
        placedRects.push(
          { x: item.x, y: item.y, w: DOC_W, h: DOC_H },
          { x: item.labelX, y: item.labelY, w: item.labelW, h: item.labelH }
        );
      }
    }
  }

  return placements;
}
