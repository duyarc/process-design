import type { ProcessStep, StepDocumentRef, StepDocumentType } from '../types';

export interface TrashedDocumentSets {
  forms?: ReadonlySet<string>;
  reports?: ReadonlySet<string>;
  contractTemplates?: ReadonlySet<string>;
}

/** Returns normalized form IDs linked on a task step. */
export function getStepFormIds(step: ProcessStep): string[] {
  if (!step.producesForm) return [];
  const raw =
    step.formNames && step.formNames.length > 0
      ? step.formNames
      : step.formName
      ? [step.formName]
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  raw.forEach((id) => {
    const clean = (id || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  });
  return result;
}

/** Returns normalized IDs for reportIds or contractTemplateIds. */
function getCleanUniqueIds(ids?: string[]): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  ids.forEach((id) => {
    const clean = (id || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  });
  return result;
}

/** Returns all linked Form, Report, and Contract refs for a step in stable display order. */
export function getStepDocuments(step: ProcessStep): StepDocumentRef[] {
  if (step.bpmnShape && step.bpmnShape !== 'task') return [];
  const forms: StepDocumentRef[] = getStepFormIds(step).map((id) => ({ type: 'form', id }));
  const reports: StepDocumentRef[] = getCleanUniqueIds(step.reportIds).map((id) => ({ type: 'report', id }));
  const contracts: StepDocumentRef[] = getCleanUniqueIds(step.contractTemplateIds).map((id) => ({
    type: 'contract',
    id
  }));
  return [...forms, ...reports, ...contracts];
}

/** True if the step has at least one linked Form, Report, or Contract. */
export function hasStepDocuments(step: ProcessStep): boolean {
  return getStepDocuments(step).length > 0;
}

/** Namespaced key inside `step.formLayouts` so Form, Report, and Contract IDs never collide. */
export function getStepDocumentLayoutKey(ref: StepDocumentRef): string {
  return ref.type === 'form' ? ref.id : `${ref.type}:${ref.id}`;
}

/** BPMN DataObjectReference ID carrying optional `_report_` / `_contract_` suffix for CustomDocumentRenderer. */
export function getStepDocumentBpmnId(nodeId: string, ref: StepDocumentRef, idx: number): string {
  return ref.type === 'form'
    ? `DataObjectRef_${nodeId}_${idx}`
    : `DataObjectRef_${nodeId}_${ref.type}_${idx}`;
}

/** BPMN DataOutput Association ID paired with `getStepDocumentBpmnId`. */
export function getStepDocumentAssocId(nodeId: string, ref: StepDocumentRef, idx: number): string {
  return ref.type === 'form'
    ? `DataOutputAssoc_${nodeId}_${idx}`
    : `DataOutputAssoc_${nodeId}_${ref.type}_${idx}`;
}

/**
 * Filter out soft-deleted Forms, Reports, and Contract Templates from rendered steps/sidebars
 * without mutating underlying saved step arrays (preserves Trash Restore fidelity).
 */
export function filterTrashedDocumentsFromSteps(
  steps: ProcessStep[],
  trashed: TrashedDocumentSets
): ProcessStep[] {
  if (!Array.isArray(steps)) return steps;
  const trashedForms = trashed.forms;
  const trashedReports = trashed.reports;
  const trashedContracts = trashed.contractTemplates;

  const hasAnyTrashed =
    (trashedForms && trashedForms.size > 0) ||
    (trashedReports && trashedReports.size > 0) ||
    (trashedContracts && trashedContracts.size > 0);
  if (!hasAnyTrashed) return steps;

  return steps.map((step) => {
    let nextStep = step;
    let changed = false;

    if (step.producesForm && trashedForms && trashedForms.size > 0) {
      const visibleForms = getStepFormIds(step).filter((id) => !trashedForms.has(id));
      const origForms = getStepFormIds(step);
      if (visibleForms.length !== origForms.length) {
        nextStep = {
          ...nextStep,
          formName: visibleForms[0] || '',
          formNames: visibleForms,
          producesForm: visibleForms.length > 0
        };
        changed = true;
      }
    }

    if (Array.isArray(step.reportIds) && step.reportIds.length > 0 && trashedReports && trashedReports.size > 0) {
      const visibleReports = getCleanUniqueIds(step.reportIds).filter((id) => !trashedReports.has(id));
      if (visibleReports.length !== step.reportIds.length) {
        nextStep = { ...nextStep, reportIds: visibleReports };
        changed = true;
      }
    }

    if (
      Array.isArray(step.contractTemplateIds) &&
      step.contractTemplateIds.length > 0 &&
      trashedContracts &&
      trashedContracts.size > 0
    ) {
      const visibleContracts = getCleanUniqueIds(step.contractTemplateIds).filter(
        (id) => !trashedContracts.has(id)
      );
      if (visibleContracts.length !== step.contractTemplateIds.length) {
        nextStep = { ...nextStep, contractTemplateIds: visibleContracts };
        changed = true;
      }
    }

    return changed ? nextStep : step;
  });
}

/** Extracts unique workflow documents across all task steps grouped in discovery order. */
export function extractWorkflowDocuments(steps: ProcessStep[]): StepDocumentRef[] {
  const seen = new Set<string>();
  const list: StepDocumentRef[] = [];
  (steps || []).forEach((step) => {
    if (step.bpmnShape && step.bpmnShape !== 'task') return;
    getStepDocuments(step).forEach((doc) => {
      const key = getStepDocumentLayoutKey(doc);
      if (!seen.has(key)) {
        seen.add(key);
        list.push(doc);
      }
    });
  });
  return list;
}

/** Add a document reference (Form, Report, or Contract) cleanly to a work step. */
export function addDocumentToStep(step: ProcessStep, ref: StepDocumentRef): ProcessStep {
  if (ref.type === 'form') {
    const existing = getStepFormIds(step);
    const nextForms = existing.includes(ref.id) ? existing : [...existing, ref.id];
    return {
      ...step,
      producesForm: true,
      formNames: nextForms,
      formName: nextForms[0] || ''
    };
  }
  if (ref.type === 'report') {
    const existing = getCleanUniqueIds(step.reportIds);
    if (existing.includes(ref.id)) return step;
    return { ...step, reportIds: [...existing, ref.id] };
  }
  const existing = getCleanUniqueIds(step.contractTemplateIds);
  if (existing.includes(ref.id)) return step;
  return { ...step, contractTemplateIds: [...existing, ref.id] };
}

/** Remove a document reference (Form, Report, or Contract) cleanly from a work step. */
export function removeDocumentFromStep(step: ProcessStep, ref: StepDocumentRef): ProcessStep {
  const layoutKey = getStepDocumentLayoutKey(ref);
  let nextLayouts = step.formLayouts;
  if (step.formLayouts && layoutKey in step.formLayouts) {
    nextLayouts = { ...step.formLayouts };
    delete nextLayouts[layoutKey];
  }

  if (ref.type === 'form') {
    const nextForms = getStepFormIds(step).filter((id) => id !== ref.id);
    return {
      ...step,
      formNames: nextForms,
      formName: nextForms[0] || '',
      producesForm: nextForms.length > 0,
      formLayouts: nextLayouts
    };
  }
  if (ref.type === 'report') {
    const nextReports = getCleanUniqueIds(step.reportIds).filter((id) => id !== ref.id);
    return {
      ...step,
      reportIds: nextReports.length > 0 ? nextReports : undefined,
      formLayouts: nextLayouts
    };
  }
  const nextContracts = getCleanUniqueIds(step.contractTemplateIds).filter((id) => id !== ref.id);
  return {
    ...step,
    contractTemplateIds: nextContracts.length > 0 ? nextContracts : undefined,
    formLayouts: nextLayouts
  };
}

/** Rename a Form, Report, or Contract ID across all process steps and their `formLayouts`. */
export function renameDocumentInSteps(
  steps: ProcessStep[] | undefined,
  type: StepDocumentType,
  oldId: string,
  newId: string
): ProcessStep[] {
  if (!steps || !oldId || !newId || oldId === newId) return steps || [];
  const oldKey = getStepDocumentLayoutKey({ type, id: oldId });
  const newKey = getStepDocumentLayoutKey({ type, id: newId });

  return steps.map((step) => {
    let next = step;
    let changed = false;

    if (type === 'form') {
      const nextFormName = step.formName === oldId ? newId : step.formName;
      const hasInNames = Array.isArray(step.formNames) && step.formNames.includes(oldId);
      const nextFormNames = hasInNames
        ? step.formNames!.map((n) => (n === oldId ? newId : n))
        : step.formNames;
      if (nextFormName !== step.formName || hasInNames) {
        next = { ...next, formName: nextFormName, formNames: nextFormNames };
        changed = true;
      }
    } else if (type === 'report' && Array.isArray(step.reportIds) && step.reportIds.includes(oldId)) {
      next = { ...next, reportIds: step.reportIds.map((id) => (id === oldId ? newId : id)) };
      changed = true;
    } else if (
      type === 'contract' &&
      Array.isArray(step.contractTemplateIds) &&
      step.contractTemplateIds.includes(oldId)
    ) {
      next = {
        ...next,
        contractTemplateIds: step.contractTemplateIds.map((id) => (id === oldId ? newId : id))
      };
      changed = true;
    }

    if (next.formLayouts && next.formLayouts[oldKey]) {
      const nextLayouts = { ...next.formLayouts, [newKey]: next.formLayouts[oldKey] };
      delete nextLayouts[oldKey];
      next = { ...next, formLayouts: nextLayouts };
      changed = true;
    }

    return changed ? next : step;
  });
}

/**
 * Builds combined human-readable lookup table for BPMN `generateBPMNXML` labels:
 * - Forms indexed by `formId`
 * - Reports indexed by `report:${reportId}`
 * - Contracts indexed by `contract:${templateId}`
 */
export function buildProcessDocumentsLookup(
  allForms: any[],
  workflowFormsData?: Record<string, any>,
  allReports?: any[],
  allContractTemplates?: any[]
): Record<string, { formTitle?: string; formName?: string }> {
  const lookup: Record<string, { formTitle?: string; formName?: string }> = {};

  (allForms || []).forEach((f: any) => {
    const fid = f?.form_id || f?.id;
    if (fid) {
      lookup[fid] = { formTitle: f.form_title || f.title || f.name };
    }
  });

  if (workflowFormsData) {
    Object.entries(workflowFormsData).forEach(([fid, val]: [string, any]) => {
      lookup[fid] = {
        ...lookup[fid],
        formTitle: val?.formTitle || val?.form_title || lookup[fid]?.formTitle,
        formName: val?.formName || lookup[fid]?.formName
      };
    });
  }

  (allReports || []).forEach((r: any) => {
    const rid = r?.reportId || r?.report_id;
    if (rid) {
      lookup[`report:${rid}`] = { formTitle: r.reportTitle || r.report_title || rid };
    }
  });

  (allContractTemplates || []).forEach((c: any) => {
    const cid = c?.templateId || c?.template_id;
    if (cid) {
      lookup[`contract:${cid}`] = { formTitle: c.name || cid };
    }
  });

  return lookup;
}
