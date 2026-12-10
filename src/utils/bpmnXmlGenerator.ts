/**
 * bpmnXmlGenerator.ts — Orchestrator
 *
 * Public API (unchanged — no consumer needs to be updated):
 *   getNumRows(steps)                              → number
 *   generateBPMNXML(steps, title, roles, rowFilter?) → string
 *
 * Internal layout work is delegated to sub-modules in ./layout/:
 *   gridLayout.ts       Module 1 — grid (row/col) assignment
 *   linkEvents.ts       Module 2 — cross-row link event synthesis
 *   nodePositioner.ts   Module 3 — pixel bounding-box computation
 *   edgeRouter.ts       Module 4 — sequence-flow waypoint routing
 *   documentPlacer.ts   Module 5 — document shape placement + collision detection
 */

import type { ProcessStep } from '../types';
import { DEFAULT_LAYOUT_CONSTANTS }    from './layout/types';
import { computeGridLayout, computeNumRows } from './layout/gridLayout';
import { synthesizeLinkEvents }         from './layout/linkEvents';
import { computeNodePositions, computeMaxRightEdge, buildLaneGeometry } from './layout/nodePositioner';
import { routeEdges }                   from './layout/edgeRouter';
import { placeDocuments, computeRequiredLaneExpansions, reconcileLaneExpansions, getFormDisplayName, formatBPMNFormLabel } from './layout/documentPlacer';
import { getStepDocuments, getStepDocumentLayoutKey, getStepDocumentBpmnId, getStepDocumentAssocId } from './processDocumentUtils';

// ─────────────────────────────────────────────────────────────────────────────
// XML helpers
// ─────────────────────────────────────────────────────────────────────────────

function escapeXml(unsafe: string): string {
  if (!unsafe) return '';
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default:  return c;
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/** Returns the number of page rows needed to display all steps. */
export function getNumRows(steps: ProcessStep[], processRoles?: string[]): number {
  return computeNumRows(steps, processRoles);
}

/**
 * Convert a ProcessStep[] into a valid BPMN 2.0 XML string, ready to be
 * imported by bpmn-js Viewer or Modeler.
 *
 * @param steps        Array of process steps in execution order
 * @param processTitle Pool / collaboration title
 * @param processRoles Ordered list of role lane names
 * @param rowFilter    If set, only render the specified page row (0-indexed)
 * @param formsData    Optional lookup map for human-readable form titles
 */
export function generateBPMNXML(
  steps: ProcessStep[],
  processTitle: string,
  processRoles: string[],
  rowFilter?: number,
  formsData?: Record<string, any>
): string {
  const title = escapeXml(processTitle || 'Process Flow');
  const C = DEFAULT_LAYOUT_CONSTANTS;

  // Resolve unique roles (merge configured roles with roles actually used in steps)
  // Prune fallback 'Operator' if not actually assigned to any step and other active roles exist
  const stepRoles = new Set(steps.map((s) => s.role).filter(Boolean));
  const filteredRoles = processRoles.filter((r) => r !== 'Operator' || stepRoles.has('Operator') || stepRoles.size === 0);
  const uniqueRoles = Array.from(
    new Set([...filteredRoles, ...steps.map((s) => s.role || 'Operator')])
  ).filter(Boolean);
  if (uniqueRoles.length === 0) uniqueRoles.push('Operator');

  const rowOffset = uniqueRoles.length * C.laneHeight + C.rowSpacing;

  // ── Phase 1: Grid layout ──────────────────────────────────────────────────
  const { layoutNodes, stepRows, numRows, originalFlows } =
    computeGridLayout(steps, uniqueRoles, C);

  // ── Phase 2: Link event synthesis ─────────────────────────────────────────
  const { allNodes, finalFlows } = synthesizeLinkEvents(
    layoutNodes, steps, stepRows, originalFlows
  );

  // ── Phase 3–5: Node positions, Edge routing & Two-Pass Document Placement ─
  const hasCustomLayout = steps.some((s) => s.layoutX !== undefined || s.layoutY !== undefined);
  const maxRightEdge = computeMaxRightEdge(allNodes, C);

  // Filter nodes and flows for the requested page row (if any)
  let renderNodes = allNodes;
  let renderFlows = finalFlows;
  if (rowFilter !== undefined) {
    renderNodes = allNodes.filter((n) => n.row === rowFilter);
    const renderIds = new Set(renderNodes.map((n) => n.id));
    renderFlows = finalFlows.filter(
      (f) => renderIds.has(f.sourceId) && renderIds.has(f.targetId)
    );
  }

  let laneGeometry = buildLaneGeometry(Math.max(1, numRows), uniqueRoles.length, C);

  let { nodePositions, labelPositions } = computeNodePositions(
    renderNodes, uniqueRoles, C, rowFilter, laneGeometry
  );

  let { edgeWaypoints, allEdgeSegments } = routeEdges(
    renderFlows, nodePositions, renderNodes, steps, rowFilter, rowOffset
  );

  let docPlacements = placeDocuments(
    renderNodes,
    nodePositions,
    allEdgeSegments,
    rowFilter,
    rowOffset,
    formsData,
    uniqueRoles,
    labelPositions,
    laneGeometry,
    { allowLaneExpansion: !hasCustomLayout }
  );

  // If auto-placed top/bottom documents extend past default lane borders, expand only those
  // congested lanes and re-run positioning, routing, and strict bounds-checked doc placement.
  if (!hasCustomLayout) {
    const expansion = computeRequiredLaneExpansions(
      docPlacements, renderNodes, uniqueRoles, laneGeometry, rowFilter
    );
    if (expansion.needsExpansion) {
      laneGeometry = buildLaneGeometry(
        Math.max(1, numRows),
        uniqueRoles.length,
        C,
        expansion.extraTopsByRow,
        expansion.extraBottomsByRow
      );
      ({ nodePositions, labelPositions } = computeNodePositions(
        renderNodes, uniqueRoles, C, rowFilter, laneGeometry
      ));
      ({ edgeWaypoints, allEdgeSegments } = routeEdges(
        renderFlows, nodePositions, renderNodes, steps, rowFilter, rowOffset
      ));
      docPlacements = placeDocuments(
        renderNodes,
        nodePositions,
        allEdgeSegments,
        rowFilter,
        rowOffset,
        formsData,
        uniqueRoles,
        labelPositions,
        laneGeometry,
        { allowLaneExpansion: false }
      );

      // Trim any tentative Pass-1 lane padding no longer needed after Pass 2 re-layout
      const reconciled = reconcileLaneExpansions(
        docPlacements, renderNodes, uniqueRoles, laneGeometry, rowFilter
      );
      const changed =
        JSON.stringify(reconciled.extraTopsByRow) !== JSON.stringify(expansion.extraTopsByRow) ||
        JSON.stringify(reconciled.extraBottomsByRow) !== JSON.stringify(expansion.extraBottomsByRow);
      if (changed) {
        laneGeometry = buildLaneGeometry(
          Math.max(1, numRows),
          uniqueRoles.length,
          C,
          reconciled.extraTopsByRow,
          reconciled.extraBottomsByRow
        );
        ({ nodePositions, labelPositions } = computeNodePositions(
          renderNodes, uniqueRoles, C, rowFilter, laneGeometry
        ));
        ({ edgeWaypoints, allEdgeSegments } = routeEdges(
          renderFlows, nodePositions, renderNodes, steps, rowFilter, rowOffset
        ));
        docPlacements = placeDocuments(
          renderNodes,
          nodePositions,
          allEdgeSegments,
          rowFilter,
          rowOffset,
          formsData,
          uniqueRoles,
          labelPositions,
          laneGeometry,
          { allowLaneExpansion: false }
        );
      }
    }
  }

  const maxDocRightEdge = docPlacements.reduce(
    (maxX, dp) => Math.max(maxX, dp.x + 36, dp.labelX + dp.labelW),
    0
  );
  const poolWidth = (maxDocRightEdge > 0 ? Math.max(maxRightEdge, maxDocRightEdge + 24) : maxRightEdge) - 68;

  // Index document placements by nodeId+layoutKey for fast lookup during XML render
  const docPlacementMap = new Map<string, typeof docPlacements[0]>();
  docPlacements.forEach((dp) => {
    docPlacementMap.set(`${dp.nodeId}::${dp.layoutKey ?? dp.formName}`, dp);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // XML Rendering
  // ─────────────────────────────────────────────────────────────────────────

  const idSuffix = rowFilter !== undefined ? `_Row_${rowFilter}` : '';
  const totalHeight =
    rowFilter !== undefined
      ? (laneGeometry.rows[rowFilter]?.rowHeight ?? uniqueRoles.length * C.laneHeight)
      : laneGeometry.totalHeight;

  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" 
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" 
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" 
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI" 
                  xmlns:bioc="http://bpmn.io/schema/bpmn/biocolor/1.0" 
                  xmlns:color="http://www.omg.org/spec/BPMN/non-normative/color/1.0" 
                  id="Definitions_01${idSuffix}" 
                  targetNamespace="http://bpmn.io/schema/bpmn" 
                  exporter="ProcessPortal" 
                  exporterVersion="1.0">
  <bpmn:collaboration id="Collaboration_1${idSuffix}">
    <bpmn:participant id="Participant_1${idSuffix}" name="${title}" processRef="Process_1${idSuffix}" />
  </bpmn:collaboration>
  <bpmn:process id="Process_1${idSuffix}" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1${idSuffix}">`;

  // 1. Lane definitions
  const renderRowSet = rowFilter !== undefined
    ? [rowFilter]
    : Array.from({ length: numRows }, (_, i) => i);

  for (const r of renderRowSet) {
    uniqueRoles.forEach((role, idx) => {
      const roleId = `Lane_Role_${idx}_Row_${r}`;
      const escapedRoleName = escapeXml(role);
      xml += `
      <bpmn:lane id="${roleId}" name="${escapedRoleName}">`;

      renderNodes.forEach((node) => {
        if (
          node.type !== 'text-annotation' &&
          node.row === r &&
          node.role === role
        ) {
          xml += `
        <bpmn:flowNodeRef>${node.id}</bpmn:flowNodeRef>`;
        }
      });
      xml += `
      </bpmn:lane>`;
    });
  }

  xml += `
    </bpmn:laneSet>`;

  // 2. Flow nodes and text annotations
  renderNodes.forEach((node) => {
    if (node.type === 'text-annotation') {
      xml += `
    <bpmn:textAnnotation id="${node.id}">
      <bpmn:text>${escapeXml(node.action)}</bpmn:text>
    </bpmn:textAnnotation>`;
      return;
    }

    const shape = node.bpmnShape;
    const escapedAction = escapeXml(node.action);
    const myOutgoing = renderFlows.filter((f) => f.sourceId === node.id);
    const myIncoming = renderFlows.filter((f) => f.targetId === node.id);

    const incomingStr = myIncoming.map((f) => `\n    <bpmn:incoming>${f.id}</bpmn:incoming>`).join('');
    const outgoingStr = myOutgoing.map((f) => `\n    <bpmn:outgoing>${f.id}</bpmn:outgoing>`).join('');

    if (node.type === 'link-throw') {
      xml += `
    <bpmn:intermediateThrowEvent id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
      <bpmn:linkEventDefinition id="LinkEventDef_Throw_${node.id}" name="${escapeXml(node.linkName || '')}" />
    </bpmn:intermediateThrowEvent>`;
    } else if (node.type === 'link-catch') {
      xml += `
    <bpmn:intermediateCatchEvent id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
      <bpmn:linkEventDefinition id="LinkEventDef_Catch_${node.id}" name="${escapeXml(node.linkName || '')}" />
    </bpmn:intermediateCatchEvent>`;
    } else if (shape === 'start-event') {
      xml += `
    <bpmn:startEvent id="${node.id}" name="${escapedAction}">${outgoingStr}
    </bpmn:startEvent>`;
    } else if (shape === 'end-event') {
      xml += `
    <bpmn:endEvent id="${node.id}" name="${escapedAction}">${incomingStr}
    </bpmn:endEvent>`;
    } else if (shape === 'message-end-event') {
      xml += `
    <bpmn:endEvent id="${node.id}" name="${escapedAction}">${incomingStr}
      <bpmn:messageEventDefinition id="MessageEventDef_${node.id}" />
    </bpmn:endEvent>`;
    } else if (shape === 'intermediate-event') {
      xml += `
    <bpmn:intermediateEvent id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:intermediateEvent>`;
    } else if (shape === 'exclusive-gateway') {
      xml += `
    <bpmn:exclusiveGateway id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:exclusiveGateway>`;
    } else if (shape === 'parallel-gateway') {
      xml += `
    <bpmn:parallelGateway id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:parallelGateway>`;
    } else if (shape === 'user-task') {
      xml += `
    <bpmn:userTask id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:userTask>`;
    } else if (shape === 'subprocess') {
      xml += `
    <bpmn:callActivity id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:callActivity>`;
      if (node.stepRef?.subProcessId) {
        xml += `
    <bpmn:textAnnotation id="SubProcAnn_${node.id}">
      <bpmn:text>${escapeXml(node.stepRef.subProcessId)}</bpmn:text>
    </bpmn:textAnnotation>
    <bpmn:association id="SubProcAssoc_${node.id}" sourceRef="${node.id}" targetRef="SubProcAnn_${node.id}" />`;
      }
    } else {
      xml += `
    <bpmn:task id="${node.id}" name="${escapedAction}">${incomingStr}${outgoingStr}
    </bpmn:task>`;
    }
  });

  // 2.5 Data objects and associations (Forms, Reports, and Contract Templates)
  renderNodes.forEach((node) => {
    if (node.type !== 'step' || node.bpmnShape !== 'task' || !node.stepRef) return;
    const stepDocs = getStepDocuments(node.stepRef);
    if (stepDocs.length === 0) return;

    stepDocs.forEach((doc, idx) => {
      const layoutKey = getStepDocumentLayoutKey(doc);
      const doId = getStepDocumentBpmnId(node.id, doc, idx);
      const assocId = getStepDocumentAssocId(node.id, doc, idx);
      const fullDisplayName = getFormDisplayName(layoutKey, formsData);
      const displayName = formatBPMNFormLabel(fullDisplayName);
      const escapedDocName = escapeXml(displayName);
      xml += `
    <bpmn:dataObjectReference id="${doId}" name="${escapedDocName}" dataObjectRef="DataObject_${node.id}_${idx}" />
    <bpmn:dataObject id="DataObject_${node.id}_${idx}" />
    <bpmn:association id="${assocId}" sourceRef="${node.id}" targetRef="${doId}" />`;
    });
  });

  // 3. Sequence flows
  renderFlows.forEach((flow) => {
    const nameAttr = flow.label ? ` name="${escapeXml(flow.label)}"` : '';
    xml += `
    <bpmn:sequenceFlow id="${flow.id}" sourceRef="${flow.sourceId}" targetRef="${flow.targetId}"${nameAttr} />`;
  });

  xml += `
  </bpmn:process>
  
  <bpmndi:BPMNDiagram id="BPMNDiagram_1${idSuffix}">
    <bpmndi:BPMNPlane id="BPMNPlane_1${idSuffix}" bpmnElement="Collaboration_1${idSuffix}">
      <!-- Participant Pool -->
      <bpmndi:BPMNShape id="Participant_1${idSuffix}_di" bpmnElement="Participant_1${idSuffix}" isHorizontal="true">
        <dc:Bounds x="120" y="0" width="${poolWidth}" height="${totalHeight}" />
      </bpmndi:BPMNShape>`;

  // 4. Lane shapes DI
  for (const r of renderRowSet) {
    const rowGeom = laneGeometry.rows[r];
    const rowOriginY = rowFilter !== undefined ? 0 : (laneGeometry.rowTops[r] ?? r * rowOffset);
    uniqueRoles.forEach((_, idx) => {
      const roleId = `Lane_Role_${idx}_Row_${r}`;
      const yStart = rowOriginY + (rowGeom?.laneTops[idx] ?? idx * C.laneHeight);
      const laneH = rowGeom?.laneHeights[idx] ?? C.laneHeight;
      xml += `
      <bpmndi:BPMNShape id="${roleId}_di" bpmnElement="${roleId}" isHorizontal="true">
        <dc:Bounds x="150" y="${yStart}" width="${poolWidth - 30}" height="${laneH}" />
      </bpmndi:BPMNShape>`;
    });
  }

  // 5. Node shapes DI
  renderNodes.forEach((node) => {
    const pos = nodePositions.get(node.id);
    const lbl = labelPositions.get(node.id);
    if (!pos || !lbl) return;

    const { x, y, width: w, height: h } = pos;

    if (node.type === 'text-annotation') {
      xml += `
      <bpmndi:BPMNShape id="${node.id}_di" bpmnElement="${node.id}">
        <dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}" />
      </bpmndi:BPMNShape>`;
      return;
    }

    const colorAttr = node.stepRef?.color
      ? ` bioc:stroke="#0d9488" bioc:fill="${node.stepRef.color}" color:background-color="${node.stepRef.color}" color:border-color="#0d9488"`
      : '';

    xml += `
      <bpmndi:BPMNShape id="${node.id}_di" bpmnElement="${node.id}"${colorAttr}>
        <dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="${lbl.x}" y="${lbl.y}" width="${lbl.w}" height="${lbl.h}" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>`;

    // Document shapes DI (from docPlacements: Forms, Reports, Contracts)
    if (node.type === 'step' && node.bpmnShape === 'task' && node.stepRef) {
      const stepDocs = getStepDocuments(node.stepRef);
      stepDocs.forEach((doc, idx) => {
        const layoutKey = getStepDocumentLayoutKey(doc);
        const dp = docPlacementMap.get(`${node.id}::${layoutKey}`);
        if (!dp) return;
        const doId = getStepDocumentBpmnId(node.id, doc, idx);
        xml += `
      <bpmndi:BPMNShape id="${doId}_di" bpmnElement="${doId}">
        <dc:Bounds x="${dp.x}" y="${dp.y}" width="36" height="50" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="${dp.labelX}" y="${dp.labelY}" width="${dp.labelW}" height="${dp.labelH}" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>`;
      });
    }

    // Subprocess ID text annotation DI
    if (
      node.type === 'step' &&
      node.bpmnShape === 'subprocess' &&
      node.stepRef?.subProcessId
    ) {
      const subText = node.stepRef.subProcessId;
      const annW = Math.max(120, subText.length * 8);
      const annH = 22;
      const annX = Math.round(x + w / 2 - annW / 2);
      const annY = Math.round(y + h + 8);

      xml += `
      <bpmndi:BPMNShape id="SubProcAnn_${node.id}_di" bpmnElement="SubProcAnn_${node.id}">
        <dc:Bounds x="${annX}" y="${annY}" width="${annW}" height="${annH}" />
      </bpmndi:BPMNShape>`;
    }
  });

  // 6. Edge shapes DI
  renderFlows.forEach((flow) => {
    const waypoints = edgeWaypoints.get(flow.id);
    if (!waypoints || waypoints.length < 2) return;

    xml += `
      <bpmndi:BPMNEdge id="${flow.id}_di" bpmnElement="${flow.id}">`;
    waypoints.forEach((wp) => {
      xml += `
        <di:waypoint x="${wp.x}" y="${wp.y}" />`;
    });

    // Edge label (for gateway branch labels Y/N)
    if (flow.label && waypoints.length >= 2) {
      const p0 = waypoints[0];
      const p1 = waypoints[1];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const L = Math.sqrt(dx * dx + dy * dy);
      if (L > 0) {
        const ux = dx / L, uy = dy / L;
        const px = uy, py = -ux;
        const cx = Math.round(p0.x + 18 * ux + 12 * px);
        const cy = Math.round(p0.y + 18 * uy + 12 * py);
        const W = Math.max(20, flow.label.length * 8);
        const H = 14;
        xml += `
        <bpmndi:BPMNLabel>
          <dc:Bounds x="${cx - Math.round(W / 2)}" y="${cy - Math.round(H / 2)}" width="${W}" height="${H}" />
        </bpmndi:BPMNLabel>`;
      }
    }

    xml += `
      </bpmndi:BPMNEdge>`;
  });

  // 7. Subprocess association edges & Data association edges DI
  renderNodes.forEach((node) => {
    const pos = nodePositions.get(node.id);

    if (node.type === 'step' && node.bpmnShape === 'task' && node.stepRef) {
      const stepDocs = getStepDocuments(node.stepRef);
      stepDocs.forEach((doc, idx) => {
        const layoutKey = getStepDocumentLayoutKey(doc);
        const dp = docPlacementMap.get(`${node.id}::${layoutKey}`);
        if (!dp) return;
        const assocId = getStepDocumentAssocId(node.id, doc, idx);
        const assocPoints = dp.waypoints && dp.waypoints.length >= 2
          ? dp.waypoints
          : [dp.waypointFrom, ...(dp.waypointMid ? [dp.waypointMid] : []), dp.waypointTo];
        xml += `
      <bpmndi:BPMNEdge id="${assocId}_di" bpmnElement="${assocId}">
        ${assocPoints.map(wp => `<di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`).join('\n        ')}
      </bpmndi:BPMNEdge>`;
      });
    }

    if (
      node.type === 'step' &&
      node.bpmnShape === 'subprocess' &&
      node.stepRef?.subProcessId &&
      pos
    ) {
      const { x, y, width: w, height: h } = pos;
      const annY = Math.round(y + h + 8);
      xml += `
      <bpmndi:BPMNEdge id="SubProcAssoc_${node.id}_di" bpmnElement="SubProcAssoc_${node.id}">
        <di:waypoint x="${Math.round(x + w / 2)}" y="${y + h}" />
        <di:waypoint x="${Math.round(x + w / 2)}" y="${annY}" />
      </bpmndi:BPMNEdge>`;
    }
  });

  xml += `
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

  return xml;
}
