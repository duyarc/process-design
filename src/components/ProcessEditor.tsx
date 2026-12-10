import React, { Suspense, useState, useEffect, useRef, useMemo } from 'react';
import type { Process, ProcessReaderPreloadData, ProcessStep, ProcessVersionSummary, FormField, FormDesignerField, SOPSignOff, SOPSignOffs, StepDocumentRef } from '../types';
import { BarChart2, Check, ChevronDown, ChevronRight, Copy, Download, Eye, FileText, GripVertical, PanelLeft, PanelRight, Plus, Trash2, X } from 'lucide-react';
import { ArrowLeft } from 'lucide-react';
import AutoSaveButton from './common/AutoSaveButton';
import ConfirmModal from './common/ConfirmModal';
import StepDocumentPickerModal from './common/StepDocumentPickerModal';
import type { FormOptionItem, ReportOptionItem, ContractOptionItem } from './common/StepDocumentPickerModal';
import ProcessVersionsPopover from './process/ProcessVersionsPopover';
import ProcessGeneralSidebar from './process/ProcessGeneralSidebar';
import ProcessFormsSidebar from './process/ProcessFormsSidebar';
import { generateBPMNXML } from '../utils/bpmnXmlGenerator';
import { extractLinkedWorkSteps, renameFormInSteps } from '../utils/formUtils';
import {
  addDocumentToStep,
  buildProcessDocumentsLookup,
  extractWorkflowDocuments,
  filterTrashedDocumentsFromSteps,
  getStepDocumentAssocId,
  getStepDocumentBpmnId,
  getStepDocumentLayoutKey,
  getStepDocuments,
  removeDocumentFromStep
} from '../utils/processDocumentUtils';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { useAutoSave } from '../hooks/useAutoSave';
import { useUnsavedNavigationGuard } from '../hooks/useUnsavedNavigationGuard';
import type { BpmnViewerRef } from './BpmnViewerComponent';
import type { BpmnModelerRef } from './BpmnModelerComponent';

const FormBuilder = React.lazy(() => import('./FormBuilder'));
const PrintBlankForm = React.lazy(() => import('./print/PrintBlankForm'));
const BpmnViewerComponent = React.lazy(() =>
  import('./BpmnViewerComponent').then(m => ({ default: m.BpmnViewerComponent }))
);
const BpmnModelerComponent = React.lazy(() =>
  import('./BpmnModelerComponent').then(m => ({ default: m.BpmnModelerComponent }))
);

const TASK_COLOR_PALETTE = [
  { id: 'white',  bg: '#ffffff', border: '#cbd5e1', left: '#0d9488' },
  { id: 'yellow', bg: '#fef3c7', border: '#f59e0b', left: '#d97706' },
  { id: 'red',    bg: '#fee2e2', border: '#ef4444', left: '#dc2626' },
  { id: 'blue',   bg: '#e0f2fe', border: '#0284c7', left: '#0284c7' },
  { id: 'green',  bg: '#dcfce7', border: '#10b981', left: '#059669' },
  { id: 'purple', bg: '#f3e8ff', border: '#a855f7', left: '#9333ea' }
];

const getStepLeftBorderColor = (step: ProcessStep): string => {
  if (step.bpmnShape === 'start-event') return '#10b981';
  if (step.bpmnShape === 'subprocess') return '#6366f1';
  if (step.bpmnShape === 'exclusive-gateway') return '#f59e0b';
  if (step.bpmnShape === 'end-event' || step.bpmnShape === 'message-end-event') return '#ef4444';
  if (step.color) {
    const p = TASK_COLOR_PALETTE.find(c => c.bg === step.color);
    if (p) return p.left;
  }
  return '#10a3a3';
};

const enforceStepShapes = (stepsList: ProcessStep[]): ProcessStep[] => {
  if (stepsList.length === 0) return stepsList;
  const ids = new Set(stepsList.map(s => s.id));
  return stepsList.map((step, idx) => {
    let shape = step.bpmnShape;
    if (idx === 0) {
      shape = 'start-event';
    } else {
      if (shape === 'start-event' || !shape) {
        shape = 'task';
      }
    }
    
    // Get the ID of the next sequential step if available
    const nextSeqId = idx < stepsList.length - 1 ? stepsList[idx + 1].id : undefined;
    
    let nextStepId = step.nextStepId;
    let nextStepIds = step.nextStepIds;
    if (shape !== 'end-event' && shape !== 'message-end-event') {
      if (nextStepIds && nextStepIds.length > 0) {
        nextStepIds = nextStepIds.filter(tid => ids.has(tid));
        if (nextStepIds.length === 0) {
          nextStepIds = nextSeqId ? [nextSeqId] : undefined;
        }
        nextStepId = nextStepIds ? nextStepIds[0] : undefined;
      } else {
        if (!nextStepId || !ids.has(nextStepId)) {
          nextStepId = nextSeqId;
        }
        nextStepIds = nextStepId ? [nextStepId] : (nextSeqId ? [nextSeqId] : undefined);
      }
    } else {
      nextStepId = undefined;
      nextStepIds = undefined;
    }

    let branchYesLabel = step.branchYesLabel;
    let branchYesTargetId = step.branchYesTargetId;
    let branchNoLabel = step.branchNoLabel;
    let branchNoTargetId = step.branchNoTargetId;

    if (shape === 'exclusive-gateway') {
      if (branchYesLabel === undefined) branchYesLabel = 'Y';
      if (branchNoLabel === undefined) branchNoLabel = 'N';
      if (!branchYesTargetId || !ids.has(branchYesTargetId)) {
        branchYesTargetId = nextSeqId;
      }
      if (!branchNoTargetId || !ids.has(branchNoTargetId)) {
        branchNoTargetId = nextSeqId;
      }
    } else {
      branchYesLabel = undefined;
      branchYesTargetId = undefined;
      branchNoLabel = undefined;
      branchNoTargetId = undefined;
    }

    let producesForm = step.producesForm;
    let formName = step.formName;
    let formNames = step.formNames;
    if (shape !== 'task') {
      producesForm = undefined;
      formName = undefined;
      formNames = undefined;
    }

    let subProcessId = shape === 'subprocess' ? step.subProcessId : undefined;
    let color = (shape === 'task' || shape === 'subprocess') ? step.color : undefined;
    
    return { 
      ...step, 
      bpmnShape: shape, 
      nextStepId,
      nextStepIds,
      color,
      branchYesLabel, 
      branchYesTargetId,
      branchNoLabel, 
      branchNoTargetId,
      producesForm,
      formName,
      formNames,
      subProcessId
    };
  });
};

const updateSequentialConnections = (oldSteps: ProcessStep[], newSteps: ProcessStep[]): ProcessStep[] => {
  const oldIndexMap = new Map<string, number>();
  oldSteps.forEach((s, idx) => oldIndexMap.set(s.id, idx));

  return newSteps.map((step, idx) => {
    const oldIdx = oldIndexMap.get(step.id);
    const nextSeqId = idx < newSteps.length - 1 ? newSteps[idx + 1].id : undefined;

    if (oldIdx === undefined) {
      return {
        ...step,
        nextStepId: nextSeqId,
        nextStepIds: nextSeqId ? [nextSeqId] : []
      };
    }

    const oldStep = oldSteps[oldIdx];
    const oldNextSeqId = oldIdx < oldSteps.length - 1 ? oldSteps[oldIdx + 1].id : undefined;
    const wasSequential = (oldStep.nextStepIds && oldStep.nextStepIds.length === 1 && oldStep.nextStepIds[0] === oldNextSeqId)
      || (!oldStep.nextStepIds && oldStep.nextStepId === oldNextSeqId)
      || (!oldStep.nextStepId && (!oldStep.nextStepIds || oldStep.nextStepIds.length === 0));

    if (wasSequential) {
      return {
        ...step,
        nextStepId: nextSeqId,
        nextStepIds: nextSeqId ? [nextSeqId] : []
      };
    }

    return step;
  });
};

function getProcessSnapshot(data: {
  processCode: string;
  title: string;
  description: string;
  version: string;
  status: string;
  roles: string[];
  steps: ProcessStep[];
  formFields: FormField[];
  sopEffectiveDate?: string;
  signoffRows: Array<{ role: string; name: string; title: string }>;
  workflowFormsData: Record<string, any>;
}): string {
  return JSON.stringify(data);
}

interface ProcessEditorProps {
  processId: string | null; // null means create new
  onCancel: () => void;
  onPreview?: (id: string, preload?: ProcessReaderPreloadData) => void;
  onSaveSuccess: (id: string, opts?: { silent?: boolean }) => void;
  onOpenDraft?: (id: string) => void;
  onOpenReportBuilder?: (reportId?: string, linkedFormId?: string) => void;
  onOpenContractBuilder?: (templateId?: string, version?: string) => void;
  initialTab?: 'general' | 'description' | 'workflow' | 'form' | 'versions';
  initialFormToBuild?: string | null;
  onClearInitialEditOpts?: () => void;
  exitOnCloseForm?: boolean;
}

export const ProcessEditor: React.FC<ProcessEditorProps> = ({ 
  processId, 
  onCancel, 
  onPreview,
  onSaveSuccess,
  onOpenDraft,
  onOpenReportBuilder,
  onOpenContractBuilder,
  initialTab,
  initialFormToBuild,
  onClearInitialEditOpts,
  exitOnCloseForm
}) => {
  const { hasPermission, currentUser } = useAuth();
  const canViewContracts = hasPermission('view_contracts') || hasPermission('design_contracts') || hasPermission('create_contract');
  const canDesignContracts = hasPermission('design_contracts');
  const { dateFormat } = useSettings();
  const { showToast } = useToast();
  const [showDeleteProcessModal, setShowDeleteProcessModal] = useState(false);
  const [versionsPopoverOpen, setVersionsPopoverOpen] = useState(false);
  const [versionsAnchorRect, setVersionsAnchorRect] = useState<DOMRect | null>(null);
  const [lifecycleConfirmModal, setLifecycleConfirmModal] = useState<{
    title: string;
    message: string;
    confirmText: string;
    variant?: 'info' | 'warning' | 'danger';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const versionsBtnRef = useRef<HTMLButtonElement | null>(null);
  const modelerRef = useRef<BpmnModelerRef | null>(null);
  const viewerRef = useRef<BpmnViewerRef | null>(null);
  const [activeSidebar, setActiveSidebar] = useState<'left' | 'right' | null>('left');

  const toggleLeftSidebar = () => setActiveSidebar(prev => (prev === 'left' ? null : 'left'));
  const toggleRightSidebar = () => setActiveSidebar(prev => (prev === 'right' ? null : 'right'));
  const closeSidebars = () => setActiveSidebar(null);
  const [activeFormToBuild, setActiveFormToBuild] = useState<string | null>(null);
  const [formBuilderSessionId, setFormBuilderSessionId] = useState<number>(0);

  const handleOpenFormBuilder = (formId: string) => {
    setFormBuilderSessionId(s => s + 1);
    setActiveFormToBuild(formId);
  };

  const [processCode, setProcessCode] = useState('');
  const [printTemplateData, setPrintTemplateData] = useState<any | null>(null);
  const [printingFormId, setPrintingFormId] = useState<string | null>(null);

  const handlePrintForm = async (targetFormId: string, formData: any, liveForm: any) => {
    if (!targetFormId) return;
    try {
      setPrintingFormId(targetFormId);
      let fullForm = liveForm;
      // If layout_blocks is missing (e.g. from lean query fields=list), fetch authoritative full record
      if (!fullForm?.layout_blocks) {
        const res = await fetch(`/api/forms/${encodeURIComponent(targetFormId)}`);
        if (res.ok) {
          fullForm = await res.json();
        }
      }

      const rawBlocks = fullForm?.layout_blocks || formData?.layoutBlocks;
      const layoutBlocks = Array.isArray(rawBlocks)
        ? rawBlocks
        : typeof rawBlocks === 'string'
        ? JSON.parse(rawBlocks || '[]')
        : [];

      const rawRevisions = fullForm?.revision_history || formData?.revisionHistory;
      const revisionHistory = Array.isArray(rawRevisions)
        ? rawRevisions
        : typeof rawRevisions === 'string'
        ? JSON.parse(rawRevisions || '[]')
        : [];

      const fullTemplate = {
        ...formData,
        formId: targetFormId || formData?.formId || fullForm?.form_id || fullForm?.form_name,
        formTitle: fullForm?.form_title || fullForm?.form_name || formData?.formTitle || targetFormId,
        layoutBlocks,
        revisionHistory,
        version: fullForm?.version || formData?.version || 'V0.1',
        status: fullForm?.status || formData?.status || 'DRAFT',
        effectiveDate: fullForm?.effective_date || (formData as any)?.effectiveDate,
        updatedAt: fullForm?.updated_at || (formData as any)?.updatedAt,
        pageSize: fullForm?.page_size || formData?.pageSize || 'A4'
      };

      setPrintTemplateData(fullTemplate);
    } catch (err) {
      console.error('Failed to load form template for printing:', err);
    } finally {
      setPrintingFormId(null);
    }
  };
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [version, setVersion] = useState('1');
  const [status, setStatus] = useState<'Draft' | 'Pending Review' | 'Active' | 'Superseded' | 'Retired'>('Draft');
  const [parentProcessId, setParentProcessId] = useState<string>('');
  const [allVersions, setAllVersions] = useState<ProcessVersionSummary[]>([]);
  const [versionActionLoading, setVersionActionLoading] = useState(false);
  const [roles, setRoles] = useState<string[]>(['Operator']);
  const [newRoleInput, setNewRoleInput] = useState('');
  const [editingRoleIndex, setEditingRoleIndex] = useState<number | null>(null);
  const [editingRoleText, setEditingRoleText] = useState<string>('');
  const [roleError, setRoleError] = useState<string>('');
  const [draggedRoleIndex, setDraggedRoleIndex] = useState<number | null>(null);
  const [dragOverRoleIndex, setDragOverRoleIndex] = useState<number | null>(null);
  const [stepFormPickerIndex, setStepFormPickerIndex] = useState<number | null>(null);
  const [roleDeleteWarning, setRoleDeleteWarning] = useState<{ isOpen: boolean; message: string }>({
    isOpen: false,
    message: ''
  });
  const [steps, setSteps] = useState<ProcessStep[]>([]);
  /** Bypass race condition: handleSave đọc ref này thay vì state nếu có giá trị */
  const pendingStepsRef = useRef<ProcessStep[] | null>(null);
  const [draggedStepIndex, setDraggedStepIndex] = useState<number | null>(null);
  const [dragOverStepIndex, setDragOverStepIndex] = useState<number | null>(null);
  const [openColorPickerIndex, setOpenColorPickerIndex] = useState<number | null>(null);
  const [openConnectPickerIndex, setOpenConnectPickerIndex] = useState<number | null>(null);
  const [formFields, setFormFields] = useState<FormField[]>([]);
  const [sopSignoffs, setSopSignoffs] = useState<SOPSignOffs>({
    author: { name: '', title: '' },
    reviewers: [{ name: '', title: '' }],
    authorisers: [{ name: '', title: '' }],
    effectiveDate: new Date().toISOString().split('T')[0]
  });
  // Flat editable sign-off rows (UI representation)
  const [signoffRows, setSignoffRows] = useState<Array<{role: string; name: string; title: string}>>(
    [{ role: 'Author', name: '', title: '' }, { role: 'Reviewer', name: '', title: '' }, { role: 'Authoriser', name: '', title: '' }]
  );
  const [workflowFormsData, setWorkflowFormsData] = useState<{
    [formName: string]: {
      pdfName?: string;
      pdfUrl?: string;
      pdfKey?: string;
      pdfSize?: number;
      fields?: FormDesignerField[];
      formId?: string;
      formTitle?: string;
      version?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
      layoutBlocks?: any[];
      revisionHistory?: any[];
    }
  }>({});

  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(processId));
  const persistedCodeRef = useRef<string>('');
  const persistProcessRef = useRef<(opts?: { customFormsData?: Record<string, any>; silent?: boolean }) => Promise<void>>(
    async () => {}
  );
  const autoSaveResetRef = useRef<(opts?: { baseline?: string; nextState?: 'idle' | 'saving' | 'saved' | 'error' }) => void>(
    () => {}
  );
  const autoSaveIsDirtyRef = useRef(false);
  const [unsavedConfirmModal, setUnsavedConfirmModal] = useState<{ title: string; message: string; onConfirm: () => void } | null>(null);
  const [bpmnViewMode, setBpmnViewMode] = useState<'auto' | 'custom'>('auto');
  const [savingBpmn, setSavingBpmn] = useState(false);
  const [quota, setQuota] = useState<{ totalSize: number; quotaLimit: number; percentage: string; isConfigured: boolean } | null>(null);
  const [debouncedXml, setDebouncedXml] = useState('');
  const hasHydratedDiagramRef = useRef(false);
  const [allForms, setAllForms] = useState<any[]>([]);
  const [allReports, setAllReports] = useState<any[]>([]);
  const [allContractTemplates, setAllContractTemplates] = useState<any[]>([]);
  const [trashedFormIds, setTrashedFormIds] = useState<string[]>([]);
  const [trashedReportIds, setTrashedReportIds] = useState<string[]>([]);
  const [trashedContractTemplateIds, setTrashedContractTemplateIds] = useState<string[]>([]);
  const trashedFormIdSet = useMemo(() => new Set(trashedFormIds), [trashedFormIds]);
  const trashedReportIdSet = useMemo(() => new Set(trashedReportIds), [trashedReportIds]);
  const trashedContractTemplateIdSet = useMemo(() => new Set(trashedContractTemplateIds), [trashedContractTemplateIds]);

  const refreshFormsAndTrash = async () => {
    try {
      const [formsRes, reportsRes, contractsRes, trashRes] = await Promise.all([
        fetch('/api/forms?fields=list'),
        fetch('/api/reports?fields=list').catch(() => null),
        canViewContracts ? fetch('/api/contracts/templates?fields=list').catch(() => null) : Promise.resolve(null),
        fetch('/api/trash/ids').catch(() => null)
      ]);
      if (formsRes.ok) {
        const data = await formsRes.json();
        setAllForms(data);
        try { sessionStorage.setItem('swr_forms', JSON.stringify(data)); } catch (_) {}
      }
      if (reportsRes && reportsRes.ok) {
        const reportsData = await reportsRes.json();
        setAllReports(reportsData);
        try { sessionStorage.setItem('swr_reports', JSON.stringify(reportsData)); } catch (_) {}
      }
      if (contractsRes && contractsRes.ok) {
        const contractsData = await contractsRes.json();
        setAllContractTemplates(contractsData);
        try { sessionStorage.setItem('swr_contract_templates', JSON.stringify(contractsData)); } catch (_) {}
      }
      if (trashRes && trashRes.ok) {
        const trashData = await trashRes.json();
        setTrashedFormIds(Array.isArray(trashData.forms) ? trashData.forms : []);
        setTrashedReportIds(Array.isArray(trashData.reports) ? trashData.reports : []);
        setTrashedContractTemplateIds(Array.isArray(trashData.contractTemplates) ? trashData.contractTemplates : []);
      }
    } catch (err) {
      console.error('Error refreshing documents and trash IDs:', err);
    }
  };

  // Handle initial sidebar / form builder redirection
  useEffect(() => {
    if (initialTab) {
      if (initialTab === 'form') {
        setActiveSidebar('right');
      } else if (initialTab === 'workflow') {
        setActiveSidebar(null);
      } else {
        setActiveSidebar('left');
      }
    }
    if (initialFormToBuild) {
      handleOpenFormBuilder(initialFormToBuild);
    }
    if (onClearInitialEditOpts) {
      onClearInitialEditOpts();
    }
  }, [initialTab, initialFormToBuild]);

  // Close color swatch and connect popovers on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!target.closest('[data-popover="color"]') && !target.closest('[data-popover="connect"]')) {
        setOpenColorPickerIndex(null);
        setOpenConnectPickerIndex(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Debounce diagram updates to prevent flickering when typing step action commands
  useEffect(() => {
    if (loading) return;

    const docsLookup = buildProcessDocumentsLookup(
      allForms,
      workflowFormsData,
      allReports,
      allContractTemplates
    );

    const visibleStepsForBpmn = filterTrashedDocumentsFromSteps(steps, {
      forms: trashedFormIdSet,
      reports: trashedReportIdSet,
      contractTemplates: trashedContractTemplateIdSet
    });
    const xml = generateBPMNXML(visibleStepsForBpmn, title || 'Untitled Process', roles || [], undefined, docsLookup);

    // Render immediately on first hydrated dataset to eliminate initial 500ms mount lag
    if (!hasHydratedDiagramRef.current) {
      hasHydratedDiagramRef.current = true;
      setDebouncedXml(xml);
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedXml(xml);
    }, 250);

    return () => clearTimeout(timer);
  }, [steps, title, roles, workflowFormsData, allForms, allReports, allContractTemplates, trashedFormIdSet, trashedReportIdSet, trashedContractTemplateIdSet, loading]);

  const isReadOnly = status !== 'Draft';
  const currentProcessSnapshot = useMemo(() => getProcessSnapshot({
    processCode,
    title,
    description,
    version,
    status,
    roles,
    steps,
    formFields,
    sopEffectiveDate: sopSignoffs.effectiveDate,
    signoffRows,
    workflowFormsData
  }), [processCode, title, description, version, status, roles, steps, formFields, sopSignoffs.effectiveDate, signoffRows, workflowFormsData]);

  const isProcessEditable = !loading && !isReadOnly && !activeFormToBuild;
  const autoSave = useAutoSave<void>({
    enabled: isProcessEditable,
    debounceMs: 1200,
    snapshot: currentProcessSnapshot,
    canAutoSave: () => Boolean(
      title.trim() &&
      /^[a-zA-Z0-9_-]+$/.test(processCode.trim()) &&
      steps.some(s => s.action.trim() !== '')
    ),
    onSave: ({ silent }) => persistProcessRef.current({ silent }),
    onError: (err, { silent }) => {
      if (!silent) {
        showToast(err instanceof Error ? err.message : 'Failed to save process. Please try again.', 'error');
      }
    }
  });
  autoSaveResetRef.current = autoSave.resetSaved;
  autoSaveIsDirtyRef.current = autoSave.isDirtyRef.current || autoSave.isDirty;
  const navGuard = useUnsavedNavigationGuard(autoSave.shouldBlockNavigation && !activeFormToBuild);

  const handleDeleteProcess = () => {
    if (!processId) return;
    setShowDeleteProcessModal(true);
  };

  const executeDeleteProcess = async () => {
    if (!processId) return;
    const actor = currentUser?.full_name || currentUser?.username || '';
    const qs = actor ? `?deletedBy=${encodeURIComponent(actor)}` : '';
    try {
      setSaving(true);
      const res = await fetch(`/api/processes/${encodeURIComponent(processId)}${qs}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to move draft version to trash');
      try {
        const cachedRaw = sessionStorage.getItem('swr_processes');
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          sessionStorage.setItem('swr_processes', JSON.stringify(cached.filter((p: any) => p.id !== processId)));
        }
      } catch (_) {}
      setShowDeleteProcessModal(false);
      onCancel();
    } catch (err) {
      console.error(err);
      alert('Lỗi khi chuyển phiên bản quy trình vào Thùng rác.');
    } finally {
      setSaving(false);
    }
  };

  const fetchQuotaStatus = async () => {
    try {
      const res = await fetch('/api/storage/quota-status');
      if (res.ok) {
        const data = await res.json();
        setQuota(data);
      }
    } catch (err) {
      console.error('Error fetching quota status:', err);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleAddRole = () => {
    const trimmed = newRoleInput.trim();
    if (!trimmed) return;
    if (roles.map(r => r.toLowerCase()).includes(trimmed.toLowerCase())) {
      setRoleError(`Vai trò "${trimmed}" đã tồn tại.`);
      return;
    }
    setRoles(prev => [...prev, trimmed]);
    setNewRoleInput('');
    setRoleError('');
  };

  const handleStartRenameRole = (roleName: string, index: number) => {
    setEditingRoleIndex(index);
    setEditingRoleText(roleName);
    setRoleError('');
  };

  const handleCommitRenameRole = (index: number) => {
    const oldRoleName = roles[index];
    const trimmed = editingRoleText.trim();
    
    if (!trimmed || trimmed === oldRoleName) {
      setEditingRoleIndex(null);
      setRoleError('');
      return;
    }

    const isDuplicate = roles.some((r, i) => i !== index && r.toLowerCase() === trimmed.toLowerCase());
    if (isDuplicate) {
      setRoleError(`Vai trò "${trimmed}" đã tồn tại.`);
      return;
    }

    setRoles(prev => prev.map((r, i) => i === index ? trimmed : r));
    setSteps(prev => prev.map(s => s.role === oldRoleName ? { ...s, role: trimmed } : s));
    setEditingRoleIndex(null);
    setRoleError('');
  };

  const handleCancelRenameRole = () => {
    setEditingRoleIndex(null);
    setRoleError('');
  };

  const handleReorderRoles = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= roles.length || toIndex >= roles.length) return;
    const newRoles = [...roles];
    const [moved] = newRoles.splice(fromIndex, 1);
    newRoles.splice(toIndex, 0, moved);
    setRoles(newRoles);
  };

  const handleDeleteRole = (roleToDelete: string) => {
    if (roles.length <= 1) {
      setRoleError('Quy trình cần tối thiểu 1 vai trò.');
      return;
    }
    const stepWithRole = steps.find(s => s.role === roleToDelete);
    if (stepWithRole) {
      const stepIndex = steps.indexOf(stepWithRole) + 1;
      setRoleDeleteWarning({
        isOpen: true,
        message: `Không thể xóa vai trò "${roleToDelete}" vì đang được phân công tại Bước #${stepIndex}. Vui lòng đổi vai trò của bước này trước.`
      });
      return;
    }
    setRoles(prev => prev.filter(r => r !== roleToDelete));
    setRoleError('');
  };

  const availableFormsList: FormOptionItem[] = useMemo(() => {
    const uniqueFormsMap = new Map<string, FormOptionItem>();
    allForms.forEach(f => {
      const existing = uniqueFormsMap.get(f.form_id);
      if (!existing || new Date(f.updated_at).getTime() > new Date(existing.updated_at || 0).getTime()) {
        uniqueFormsMap.set(f.form_id, {
          form_id: f.form_id,
          form_title: f.form_title || f.form_name,
          form_name: f.form_name || f.form_id,
          updated_at: f.updated_at
        });
      }
    });
    Object.entries(workflowFormsData).forEach(([fid, fdata]: [string, any]) => {
      if (!uniqueFormsMap.has(fid)) {
        uniqueFormsMap.set(fid, {
          form_id: fid,
          form_title: fdata.formTitle || fdata.formName || fid,
          form_name: fdata.formName || fid
        });
      }
    });
    return Array.from(uniqueFormsMap.values());
  }, [allForms, workflowFormsData]);

  const availableReportsList: ReportOptionItem[] = useMemo(() => {
    return (allReports || [])
      .map((r: any): ReportOptionItem => ({
        reportId: r.reportId || r.report_id,
        reportTitle: r.reportTitle || r.report_title,
        linkedFormId: r.linkedFormId || r.linked_form_id,
        version: r.version,
        status: r.status,
        updatedAt: r.updatedAt || r.updated_at
      }))
      .filter((r) => Boolean(r.reportId) && !trashedReportIdSet.has(r.reportId));
  }, [allReports, trashedReportIdSet]);

  const availableContractsList: ContractOptionItem[] = useMemo(() => {
    return (allContractTemplates || [])
      .map((c: any): ContractOptionItem => ({
        templateId: c.templateId || c.template_id,
        name: c.name,
        parentTemplateId: c.parentTemplateId ?? c.parent_template_id ?? null,
        version: c.version,
        status: c.status,
        updatedAt: c.updatedAt || c.updated_at
      }))
      .filter((c) => Boolean(c.templateId) && !trashedContractTemplateIdSet.has(c.templateId));
  }, [allContractTemplates, trashedContractTemplateIdSet]);

  const handleRemoveDocumentFromStep = (stepIndex: number, ref: StepDocumentRef) => {
    setSteps(prev => {
      const updated = [...prev];
      updated[stepIndex] = removeDocumentFromStep(updated[stepIndex], ref);
      return enforceStepShapes(updated);
    });
  };

  const handleToggleDocumentOnStep = (stepIndex: number, ref: StepDocumentRef, currentlyLinked: boolean) => {
    setSteps(prev => {
      const updated = [...prev];
      updated[stepIndex] = currentlyLinked
        ? removeDocumentFromStep(updated[stepIndex], ref)
        : addDocumentToStep(updated[stepIndex], ref);
      return enforceStepShapes(updated);
    });
  };

  const handleCreateAndLinkNewForm = (stepIndex: number, newId: string, newTitle: string) => {
    setWorkflowFormsData(prev => ({
      ...prev,
      [newId]: {
        formId: newId,
        formTitle: newTitle,
        status: 'DRAFT',
        version: 'v0.1',
        layoutBlocks: []
      }
    }));
    handleToggleDocumentOnStep(stepIndex, { type: 'form', id: newId }, false);
  };

  // Helper to migrate legacy form-name keys to strictly formId keys
  const normalizeProcessFormsData = (proc: any, allFormsList: any[]) => {
    if (!proc || !proc.workflowFormsData) return { formsData: {}, steps: proc?.steps || [] };
    
    const formsData: Record<string, any> = {};
    const nameToIdMap: Record<string, string> = {};

    // Step 1: Normalize keys of workflowFormsData to be formId
    Object.entries(proc.workflowFormsData).forEach(([key, val]: [string, any]) => {
      if (val && typeof val === 'object') {
        const formId = val.formId || key;
        nameToIdMap[key] = formId;
        formsData[formId] = {
          ...val,
          formId,
          formTitle: val.formTitle || val.formName || key
        };
      }
    });

    // Step 2: Normalize steps to store formId instead of formName
    const steps = (proc.steps || []).map((step: any) => {
      if (step.producesForm) {
        const names = step.formNames && step.formNames.length > 0 
          ? step.formNames 
          : (step.formName ? [step.formName] : []);
          
        const normalizedNames = names.map((name: string) => {
          if (!name) return '';
          const isId = allFormsList.some(f => f.form_id === name) || name.includes('/') || name.startsWith('FM-');
          if (isId) return name;
          return nameToIdMap[name] || name;
        });

        return {
          ...step,
          formName: normalizedNames[0] || '',
          formNames: normalizedNames
        };
      }
      return step;
    });

    return { formsData, steps };
  };

  const applyProcessState = (proc: Process, formsList: any[], versionsList?: ProcessVersionSummary[]) => {
    setTitle(proc.title);
    setDescription(proc.description);
    setVersion(proc.version);
    setStatus(proc.status || 'Active');
    setParentProcessId(proc.parentProcessId || proc.id);
    setProcessCode(proc.parentProcessId || proc.id);

    const stepRoles = Array.from(new Set(proc.steps?.map((s: any) => s.role).filter(Boolean) || []));
    const rawRoles = Array.isArray(proc.roles) ? proc.roles.filter((r: string) => r !== 'Operator' || stepRoles.includes('Operator')) : [];
    const loadedRoles = rawRoles.length === 0 ? (stepRoles.length > 0 ? stepRoles : ['Operator']) : [...rawRoles, ...stepRoles.filter((sr: string) => !rawRoles.includes(sr))];
    setRoles(loadedRoles);

    const { formsData: normalizedFormsData, steps: normalizedStepsList } = normalizeProcessFormsData(proc, formsList);
    const loadedSteps = enforceStepShapes(normalizedStepsList);
    setSteps(loadedSteps);
    setBpmnViewMode(loadedSteps.some(s => s.layoutX !== undefined) ? 'custom' : 'auto');

    const loadedSop = (proc.sopSignoffs || {}) as SOPSignOffs & { reviewer?: SOPSignOff; authoriser?: SOPSignOff };
    const loadedEffectiveDate = loadedSop.effectiveDate || new Date().toISOString().split('T')[0];
    const loadedFormFields = proc.formFields || [];
    setFormFields(loadedFormFields);
    const rawReviewers = loadedSop.reviewers || (loadedSop.reviewer ? [loadedSop.reviewer] : []);
    const rawAuthorisers = loadedSop.authorisers || (loadedSop.authoriser ? [loadedSop.authoriser] : []);
    setSopSignoffs({
      author: loadedSop.author || { name: '', title: '' },
      reviewers: rawReviewers.length > 0 ? rawReviewers : [{ name: '', title: '' }],
      authorisers: rawAuthorisers.length > 0 ? rawAuthorisers : [{ name: '', title: '' }],
      effectiveDate: loadedEffectiveDate
    });
    setWorkflowFormsData(normalizedFormsData);

    const flatRows: Array<{role: string; name: string; title: string}> = [];
    if (loadedSop.author?.name || loadedSop.author?.title) flatRows.push({ role: 'Author', name: loadedSop.author.name || '', title: loadedSop.author.title || '' });
    rawReviewers.forEach(r => flatRows.push({ role: 'Reviewer', name: r.name || '', title: r.title || '' }));
    rawAuthorisers.forEach(a => flatRows.push({ role: 'Authoriser', name: a.name || '', title: a.title || '' }));
    if (flatRows.length === 0) flatRows.push({ role: 'Author', name: '', title: '' }, { role: 'Reviewer', name: '', title: '' }, { role: 'Authoriser', name: '', title: '' });
    setSignoffRows(flatRows);

    const loadedCode = proc.parentProcessId || proc.id;
    persistedCodeRef.current = loadedCode;
    autoSaveResetRef.current({ baseline: getProcessSnapshot({ processCode: loadedCode, title: proc.title, description: proc.description, version: proc.version, status: proc.status || 'Active', roles: loadedRoles, steps: loadedSteps, formFields: loadedFormFields, sopEffectiveDate: loadedEffectiveDate, signoffRows: flatRows, workflowFormsData: normalizedFormsData }), nextState: 'saved' });

    const rawSiblings = versionsList ?? proc.versions ?? [{ id: proc.id, title: proc.title, version: proc.version, status: proc.status, lastUpdated: proc.lastUpdated, parentProcessId: proc.parentProcessId }];
    setAllVersions([...rawSiblings].sort((a, b) => (b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0) - (a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0)));
  };

  const fetchProcess = async (id: string) => {
    let hydratedFromCache = false;
    let cachedList: Process[] = [];
    let cachedForms: any[] = [];
    try {
      try {
        const rawForms = sessionStorage.getItem('swr_forms');
        if (rawForms) {
          const parsedForms = JSON.parse(rawForms);
          if (Array.isArray(parsedForms)) {
            cachedForms = parsedForms;
            setAllForms(parsedForms);
          }
        }
        const rawReports = sessionStorage.getItem('swr_reports');
        if (rawReports) {
          const parsedReports = JSON.parse(rawReports);
          if (Array.isArray(parsedReports)) {
            setAllReports(parsedReports);
          }
        }
        if (canViewContracts) {
          const rawContracts = sessionStorage.getItem('swr_contract_templates');
          if (rawContracts) {
            const parsedContracts = JSON.parse(rawContracts);
            if (Array.isArray(parsedContracts)) {
              setAllContractTemplates(parsedContracts);
            }
          }
        }
        const rawProcs = sessionStorage.getItem('swr_processes');
        if (rawProcs) {
          const parsedProcs = JSON.parse(rawProcs);
          if (Array.isArray(parsedProcs)) {
            cachedList = parsedProcs;
            const cachedProc = cachedList.find(p => p.id === id);
            if (cachedProc) {
              const pid = cachedProc.parentProcessId || cachedProc.id;
              const cachedSiblings = cachedList.filter(p => p.parentProcessId === pid || p.id === pid);
              applyProcessState(cachedProc, cachedForms, cachedSiblings);
              hydratedFromCache = true;
              setLoading(false);
            }
          }
        }
      } catch (cacheErr) {
        console.warn('Could not read SWR cache for process editor:', cacheErr);
      }

      if (!hydratedFromCache) setLoading(true);
      const [formsRes, reportsRes, contractsRes, trashRes, procRes] = await Promise.all([
        fetch('/api/forms?fields=list'),
        fetch('/api/reports?fields=list').catch(() => null),
        canViewContracts ? fetch('/api/contracts/templates?fields=list').catch(() => null) : Promise.resolve(null),
        fetch('/api/trash/ids').catch(() => null),
        fetch(`/api/processes/${encodeURIComponent(id)}`)
      ]);

      let formsList: any[] = cachedForms;
      if (formsRes.ok) {
        formsList = await formsRes.json();
        setAllForms(formsList);
        try { sessionStorage.setItem('swr_forms', JSON.stringify(formsList)); } catch (_) {}
      }
      if (reportsRes && reportsRes.ok) {
        const reportsList = await reportsRes.json();
        setAllReports(reportsList);
        try { sessionStorage.setItem('swr_reports', JSON.stringify(reportsList)); } catch (_) {}
      }
      if (contractsRes && contractsRes.ok) {
        const contractsList = await contractsRes.json();
        setAllContractTemplates(contractsList);
        try { sessionStorage.setItem('swr_contract_templates', JSON.stringify(contractsList)); } catch (_) {}
      }
      if (trashRes && trashRes.ok) {
        const trashData = await trashRes.json();
        setTrashedFormIds(Array.isArray(trashData.forms) ? trashData.forms : []);
        setTrashedReportIds(Array.isArray(trashData.reports) ? trashData.reports : []);
        setTrashedContractTemplateIds(Array.isArray(trashData.contractTemplates) ? trashData.contractTemplates : []);
      }

      const proc: Process | null = procRes.ok
        ? await procRes.json()
        : (cachedList.find(p => p.id === id) || null);

      if (proc) {
        if (!hydratedFromCache || !autoSaveIsDirtyRef.current) {
          applyProcessState(proc, formsList);
        } else if (Array.isArray(proc.versions)) {
          setAllVersions([...proc.versions].sort((a, b) => (b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0) - (a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0)));
        }
        try {
          const rawProcs = sessionStorage.getItem('swr_processes');
          if (rawProcs) {
            const parsed = JSON.parse(rawProcs);
            if (Array.isArray(parsed)) {
              const procEntry = { ...proc };
              delete procEntry.versions;
              const idx = parsed.findIndex((p: any) => p.id === proc.id);
              const next = idx >= 0 ? parsed.map((p: any, i: number) => (i === idx ? { ...p, ...procEntry } : p)) : [...parsed, procEntry];
              sessionStorage.setItem('swr_processes', JSON.stringify(next));
            }
          }
        } catch (_) {}


      } else {
        console.error(`Process with ID ${id} not found.`);
        alert(`Không tìm thấy quy trình với ID: ${id}. Bạn sẽ được chuyển hướng về Dashboard.`);
        onCancel();
      }
    } catch (err) {
      console.error(err);
      if (!hydratedFromCache) alert('Failed to load process data.');
    } finally {
      setLoading(false);
    }
  };

  // Version lifecycle handlers (centralised here, removed from ProcessReader)
  const parseVersion = (vString: string) => {
    const match = vString.match(/v(\d+)\.(\d+)/);
    if (match) {
      return { major: parseInt(match[1], 10), minor: parseInt(match[2], 10) };
    }
    const num = parseInt(vString, 10);
    if (!isNaN(num)) {
      return { major: num, minor: 0 };
    }
    return { major: 0, minor: 1 };
  };

  const transitionProcessStatus = async (
    nextStatus: 'Pending Review' | 'Active' | 'Retired',
    successMessage: string
  ) => {
    if (!processId) return;
    try {
      setVersionActionLoading(true);
      await autoSave.flushBeforeAction({ silent: true });
      const payload = {
        id: processId,
        title,
        description,
        version,
        roles,
        steps,
        formFields: formFields.filter(f => f.checkItem.trim() !== ''),
        sopSignoffs,
        workflowFormsData,
        status: nextStatus,
        parentProcessId: parentProcessId || undefined
      };
      const res = await fetch('/api/processes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`Failed to update status to ${nextStatus}`);
      setStatus(nextStatus);
      await fetchProcess(processId);
      showToast(successMessage);
    } catch (err) {
      console.error(err);
      showToast(err instanceof Error ? err.message : 'Unable to update version status.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleSubmitForReview = () => {
    if (!processId) return;
    setLifecycleConfirmModal({
      title: 'Submit for review?',
      message: 'Status will change to Pending Review.',
      confirmText: 'Submit',
      variant: 'info',
      onConfirm: async () => {
        setLifecycleConfirmModal(null);
        await transitionProcessStatus('Pending Review', 'Submitted for review.');
      }
    });
  };

  const handleActivateVersion = () => {
    if (!processId) return;
    if (!sopSignoffs.effectiveDate) {
      setActiveSidebar('left');
      showToast('Please set an Effective date in Sign-off before activating.');
      return;
    }
    setLifecycleConfirmModal({
      title: 'Activate this version?',
      message: 'This version will become the active standard.',
      confirmText: 'Activate',
      variant: 'info',
      onConfirm: async () => {
        setLifecycleConfirmModal(null);
        await transitionProcessStatus('Active', 'Version activated.');
      }
    });
  };

  const handleCreateNewDraftEditor = async () => {
    if (!processId) return;
    try {
      setVersionActionLoading(true);
      const res = await fetch(`/api/processes/${processId}/new-version`, { method: 'POST' });
      if (!res.ok) throw new Error('Failed to create new draft version');
      const newDraft = await res.json();
      if (onOpenDraft) {
        onOpenDraft(newDraft.id);
      } else {
        onSaveSuccess(newDraft.id);
      }
    } catch (err) {
      console.error(err);
      showToast('Error creating new draft version.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleRetireVersion = () => {
    if (!processId) return;
    setLifecycleConfirmModal({
      title: 'Retire this version?',
      message: 'It will be marked as Retired and no longer active.',
      confirmText: 'Retire',
      variant: 'warning',
      onConfirm: async () => {
        setLifecycleConfirmModal(null);
        await transitionProcessStatus('Retired', 'Version retired.');
      }
    });
  };

  const handleReactivateVersion = () => {
    if (!processId) return;
    setLifecycleConfirmModal({
      title: 'Reactivate this version?',
      message: 'It will be marked as Active and set as the active standard.',
      confirmText: 'Reactivate',
      variant: 'info',
      onConfirm: async () => {
        setLifecycleConfirmModal(null);
        await transitionProcessStatus('Active', 'Version reactivated.');
      }
    });
  };

  const handleAddStep = () => {
    const newStep: ProcessStep = {
      id: 'step_' + Date.now() + Math.random().toString(36).substr(2, 5),
      role: roles[0] || 'Operator',
      action: '',
      bpmnShape: 'task'
    };
    setSteps(prev => enforceStepShapes([...prev, newStep]));
  };

  const handleRemoveStep = (index: number) => {
    setSteps(prev => {
      const oldSteps = [...prev];
      const removedStepId = prev[index]?.id;
      const filtered = prev.filter((_, i) => i !== index);
      const connected = updateSequentialConnections(oldSteps, filtered);

      const resetStepIds = new Set<string>();
      if (removedStepId) {
        resetStepIds.add(removedStepId);
      }

      const updated = connected.map((step, idx) => {
        if (idx >= index) {
          const resetStep = { ...step };
          delete resetStep.layoutX;
          delete resetStep.layoutY;
          delete resetStep.layoutWaypointsMap;
          delete resetStep.layoutCatchWaypoints;
          delete resetStep.labelX;
          delete resetStep.labelY;
          delete resetStep.labelW;
          delete resetStep.labelH;
          resetStepIds.add(resetStep.id);
          return resetStep;
        }
        return step;
      });

      const finalSteps = updated.map((step, idx) => {
        if (idx < index && step.layoutWaypointsMap) {
          const newMap = { ...step.layoutWaypointsMap };
          let changed = false;
          for (const targetId in newMap) {
            if (resetStepIds.has(targetId)) {
              delete newMap[targetId];
              changed = true;
            }
          }
          if (changed) {
            return {
              ...step,
              layoutWaypointsMap: Object.keys(newMap).length > 0 ? newMap : undefined
            };
          }
        }
        return step;
      });

      return enforceStepShapes(finalSteps);
    });
  };

  const handleStepChange = <K extends keyof ProcessStep>(index: number, field: K, value: ProcessStep[K]) => {
    setSteps(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return enforceStepShapes(updated);
    });
  };

  const reorderStep = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= steps.length || toIndex >= steps.length) return;
    const minIdx = Math.min(fromIndex, toIndex);

    setSteps(prev => {
      const oldSteps = [...prev];
      const reordered = [...prev];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);

      const connected = updateSequentialConnections(oldSteps, reordered);

      const resetStepIds = new Set<string>();
      const updated = connected.map((step, idx) => {
        if (idx >= minIdx) {
          const resetStep = { ...step };
          delete resetStep.layoutX;
          delete resetStep.layoutY;
          delete resetStep.layoutWaypointsMap;
          delete resetStep.layoutCatchWaypoints;
          delete resetStep.labelX;
          delete resetStep.labelY;
          delete resetStep.labelW;
          delete resetStep.labelH;
          resetStepIds.add(resetStep.id);
          return resetStep;
        }
        return step;
      });

      const finalSteps = updated.map((step, idx) => {
        if (idx < minIdx && step.layoutWaypointsMap) {
          const newMap = { ...step.layoutWaypointsMap };
          let changed = false;
          for (const targetId in newMap) {
            if (resetStepIds.has(targetId)) {
              delete newMap[targetId];
              changed = true;
            }
          }
          if (changed) {
            return {
              ...step,
              layoutWaypointsMap: Object.keys(newMap).length > 0 ? newMap : undefined
            };
          }
        }
        return step;
      });

      return enforceStepShapes(finalSteps);
    });
  };

  const handleSaveBpmnPositions = async (data: {
    positions: { id: string; x: number; y: number; labelX?: number; labelY?: number; labelW?: number; labelH?: number }[];
    waypoints: { id: string; sourceId: string; targetId: string; waypoints: { x: number; y: number }[] }[];
  }) => {
    if (!processId) {
      alert('Please save the process first to enable custom layout saving.');
      return;
    }
    try {
      setSavingBpmn(true);
      const { positions, waypoints } = data;
      const updatedSteps = steps.map(step => {
        const match = positions.find(pos => pos.id === step.id);
        const stepWaypoints = waypoints.filter(wp => wp.sourceId === step.id);
        const layoutWaypointsMap: { [targetId: string]: { x: number; y: number }[] } = {};
        stepWaypoints.forEach(wp => {
          layoutWaypointsMap[wp.targetId] = wp.waypoints;
        });
        const incomingCatchFlow = waypoints.find(wp => wp.targetId === step.id && wp.sourceId.startsWith('LinkCatch_'));

        const updatedStep = { ...step };
        if (match) {
          updatedStep.layoutX = Math.round(match.x);
          updatedStep.layoutY = Math.round(match.y);
          if (match.labelX !== undefined && match.labelY !== undefined) {
            updatedStep.labelX = match.labelX;
            updatedStep.labelY = match.labelY;
            updatedStep.labelW = match.labelW;
            updatedStep.labelH = match.labelH;
          } else {
            delete updatedStep.labelX;
            delete updatedStep.labelY;
            delete updatedStep.labelW;
            delete updatedStep.labelH;
          }
        }
        if (Object.keys(layoutWaypointsMap).length > 0) {
          updatedStep.layoutWaypointsMap = layoutWaypointsMap;
        } else {
          delete updatedStep.layoutWaypointsMap;
        }
        if (incomingCatchFlow) {
          updatedStep.layoutCatchWaypoints = incomingCatchFlow.waypoints;
        } else {
          delete updatedStep.layoutCatchWaypoints;
        }

        const formLayouts: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }> = {
          ...(updatedStep.formLayouts || {})
        };
        const visibleStepForPos = filterTrashedDocumentsFromSteps([updatedStep], {
          forms: trashedFormIdSet,
          reports: trashedReportIdSet,
          contractTemplates: trashedContractTemplateIdSet
        })[0];

        getStepDocuments(visibleStepForPos).forEach((docRef, idx) => {
          const doRefId = getStepDocumentBpmnId(updatedStep.id, docRef, idx);
          const doMatch = positions.find(pos => pos.id === doRefId);
          if (doMatch) {
            const assocId = getStepDocumentAssocId(updatedStep.id, docRef, idx);
            const assocFlow = waypoints.find(wp => wp.id === assocId);
            const layoutItem: any = { 
              x: Math.round(doMatch.x), 
              y: Math.round(doMatch.y),
              waypoints: assocFlow ? assocFlow.waypoints : undefined
            };
            if (doMatch.labelX !== undefined && doMatch.labelY !== undefined) {
              layoutItem.labelX = doMatch.labelX;
              layoutItem.labelY = doMatch.labelY;
              layoutItem.labelW = doMatch.labelW;
              layoutItem.labelH = doMatch.labelH;
            }
            formLayouts[getStepDocumentLayoutKey(docRef)] = layoutItem;
          }
        });
        if (Object.keys(formLayouts).length > 0) {
          updatedStep.formLayouts = formLayouts;
        } else {
          delete updatedStep.formLayouts;
        }

        return updatedStep;
      });
      setSteps(updatedSteps);

      // Save updated steps structure to process database
      const processPayload = {
        id: processId,
        title,
        description,
        version,
        roles,
        steps: updatedSteps,
        formFields: formFields.filter(f => f.checkItem.trim() !== ''),
        sopSignoffs,
        workflowFormsData
      };

      const res = await fetch('/api/processes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processPayload)
      });

      if (!res.ok) throw new Error('Failed to save layout');
      autoSaveResetRef.current({
        baseline: getProcessSnapshot({
          processCode,
          title,
          description,
          version,
          status,
          roles,
          steps: updatedSteps,
          formFields,
          sopEffectiveDate: sopSignoffs.effectiveDate,
          signoffRows,
          workflowFormsData
        }),
        nextState: 'saved'
      });
    } catch (err) {
      console.error('Failed to save layout:', err);
      alert('Failed to save diagram layout.');
    } finally {
      setSavingBpmn(false);
    }
  };

  const handleResetBpmnPositions = async () => {
    if (!processId) return;
    if (!window.confirm('Are you sure you want to discard your custom layout and reset to the auto-generated layout? All manual spacing will be lost.')) {
      return;
    }
    try {
      setSavingBpmn(true);
      const updatedSteps = steps.map(step => {
        const copy = { ...step };
        delete copy.layoutX;
        delete copy.layoutY;
        delete copy.layoutWaypointsMap;
        delete copy.layoutCatchWaypoints;
        delete copy.formLayouts;
        delete copy.labelX;
        delete copy.labelY;
        delete copy.labelW;
        delete copy.labelH;
        return copy;
      });
      setSteps(updatedSteps);

      // Save updated steps structure to process database
      const processPayload = {
        id: processId,
        title,
        description,
        version,
        roles,
        steps: updatedSteps,
        formFields: formFields.filter(f => f.checkItem.trim() !== ''),
        sopSignoffs,
        workflowFormsData
      };

      const res = await fetch('/api/processes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processPayload)
      });

      if (!res.ok) throw new Error('Failed to reset layout');
      setBpmnViewMode('auto');
      autoSaveResetRef.current({
        baseline: getProcessSnapshot({
          processCode,
          title,
          description,
          version,
          status,
          roles,
          steps: updatedSteps,
          formFields,
          sopEffectiveDate: sopSignoffs.effectiveDate,
          signoffRows,
          workflowFormsData
        }),
        nextState: 'saved'
      });
    } catch (err) {
      console.error('Failed to reset layout:', err);
      alert('Failed to reset diagram layout.');
    } finally {
      setSavingBpmn(false);
    }
  };

  persistProcessRef.current = async (opts?: { customFormsData?: Record<string, any>; silent?: boolean }) => {
    const customFormsData = opts?.customFormsData;
    const isSilent = Boolean(opts?.silent);
    if (!title.trim()) {
      throw new Error('Please enter a process title.');
    }

    const cleanCode = processCode.trim();
    if (!cleanCode) {
      throw new Error('Please enter a process ID.');
    }
    const idRegex = /^[a-zA-Z0-9_-]+$/;
    if (!idRegex.test(cleanCode)) {
      throw new Error('Process ID can only contain letters, numbers, underscores, and hyphens.');
    }

    // Uniqueness validation only when creating new or when code actually changed
    const currentFamilyId = parentProcessId || processId || '';
    const isCodeChanged = !persistedCodeRef.current || cleanCode !== persistedCodeRef.current;
    if (isCodeChanged) {
      const checkRes = await fetch(`/api/processes/check-id?id=${encodeURIComponent(cleanCode)}${currentFamilyId ? '&exclude=' + encodeURIComponent(currentFamilyId) : ''}`);
      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (!checkData.available) {
          throw new Error(
            checkData.inTrash
              ? `ID "${cleanCode}" is in Trash. Choose another ID or restore it.`
              : 'Process ID already in use. Please choose a different one.'
          );
        }
      }
    }

    // Filter out steps with empty actions
    const stepsSource = pendingStepsRef.current ?? steps;
    pendingStepsRef.current = null;
    const filteredSteps = stepsSource.filter((s: ProcessStep) => s.action.trim() !== '');
    if (filteredSteps.length === 0) {
      throw new Error('Please add at least one workflow step with an action.');
    }

    // Filter out empty form fields
    const filteredFields = formFields.filter(f => f.checkItem.trim() !== '');

    // Update positions from modeler if custom layout is active and modeler is mounted
    let stepsToSave = filteredSteps;
    if (bpmnViewMode === 'custom' && modelerRef.current) {
      const { positions, waypoints } = modelerRef.current.getPositions();
      stepsToSave = filteredSteps.map(step => {
        const match = positions.find(pos => pos.id === step.id);
        const stepWaypoints = waypoints.filter(wp => wp.sourceId === step.id);
        const layoutWaypointsMap: { [targetId: string]: { x: number; y: number }[] } = {};
        stepWaypoints.forEach(wp => {
          layoutWaypointsMap[wp.targetId] = wp.waypoints;
        });
        const incomingCatchFlow = waypoints.find(wp => wp.targetId === step.id && wp.sourceId.startsWith('LinkCatch_'));

        const updatedStep = { ...step };
        if (match) {
          updatedStep.layoutX = Math.round(match.x);
          updatedStep.layoutY = Math.round(match.y);
          if (match.labelX !== undefined && match.labelY !== undefined) {
            updatedStep.labelX = match.labelX;
            updatedStep.labelY = match.labelY;
            updatedStep.labelW = match.labelW;
            updatedStep.labelH = match.labelH;
          } else {
            delete updatedStep.labelX;
            delete updatedStep.labelY;
            delete updatedStep.labelW;
            delete updatedStep.labelH;
          }
        }
        if (Object.keys(layoutWaypointsMap).length > 0) {
          updatedStep.layoutWaypointsMap = layoutWaypointsMap;
        } else {
          delete updatedStep.layoutWaypointsMap;
        }
        if (incomingCatchFlow) {
          updatedStep.layoutCatchWaypoints = incomingCatchFlow.waypoints;
        } else {
          delete updatedStep.layoutCatchWaypoints;
        }

        const formLayouts: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }> = {
          ...(updatedStep.formLayouts || {})
        };
        const visibleStepForSave = filterTrashedDocumentsFromSteps([updatedStep], {
          forms: trashedFormIdSet,
          reports: trashedReportIdSet,
          contractTemplates: trashedContractTemplateIdSet
        })[0];

        getStepDocuments(visibleStepForSave).forEach((docRef, idx) => {
          const doRefId = getStepDocumentBpmnId(updatedStep.id, docRef, idx);
          const doMatch = positions.find(pos => pos.id === doRefId);
          if (doMatch) {
            const assocId = getStepDocumentAssocId(updatedStep.id, docRef, idx);
            const assocFlow = waypoints.find(wp => wp.id === assocId);
            const layoutItem: any = { 
              x: Math.round(doMatch.x), 
              y: Math.round(doMatch.y),
              waypoints: assocFlow ? assocFlow.waypoints : undefined
            };
            if (doMatch.labelX !== undefined && doMatch.labelY !== undefined) {
              layoutItem.labelX = doMatch.labelX;
              layoutItem.labelY = doMatch.labelY;
              layoutItem.labelW = doMatch.labelW;
              layoutItem.labelH = doMatch.labelH;
            }
            formLayouts[getStepDocumentLayoutKey(docRef)] = layoutItem;
          }
        });
        if (Object.keys(formLayouts).length > 0) {
          updatedStep.formLayouts = formLayouts;
        } else {
          delete updatedStep.formLayouts;
        }

        return updatedStep;
      });
      if (JSON.stringify(stepsToSave) !== JSON.stringify(filteredSteps)) {
        setSteps(stepsToSave);
      }
    }

    // Clean up workflowFormsData by only keeping forms currently declared in steps
    const activeFormNames: string[] = [];
    stepsToSave.forEach(s => {
      if (s.bpmnShape === 'task' && s.producesForm) {
        const names = s.formNames && s.formNames.length > 0
          ? s.formNames.map(n => n.trim()).filter(Boolean)
          : (s.formName ? [s.formName.trim()] : []);
        names.forEach(name => {
          if (!activeFormNames.includes(name)) {
            activeFormNames.push(name);
          }
        });
      }
    });

    const cleanedFormsData: Record<string, any> = {};
    activeFormNames.forEach(name => {
      const dataSrc = customFormsData || workflowFormsData;
      if (name && dataSrc[name]) {
        cleanedFormsData[name] = dataSrc[name];
      } else if (name) {
        // Form is linked in a step but has no workflowFormsData entry yet (e.g. newly linked, not yet built).
        // Preserve a minimal stub so syncProcessForms can write the link to process_forms.
        // Look up formId from allForms to populate the stub correctly.
        const matchedForm = allForms.find((f: any) =>
          f.form_id === name || f.form_name === name ||
          (f.form_id && f.form_id.toLowerCase() === name.toLowerCase()) ||
          (f.form_name && f.form_name.toLowerCase() === name.toLowerCase())
        );
        cleanedFormsData[name] = {
          formId: matchedForm?.form_id || name,
          formTitle: matchedForm?.form_title || matchedForm?.form_name || name,
          version: matchedForm?.version || 'v0.1',
          status: matchedForm?.status || 'DRAFT',
          pageSize: matchedForm?.page_size || 'A4',
          isPublic: matchedForm?.is_public ?? false,
          defaultFocusMode: matchedForm?.default_focus_mode ?? false,
          defaultGuidanceExpanded: matchedForm?.default_guidance_expanded ?? false
        };
      }
    });

    // Convert flat signoffRows to legacy sopSignoffs structure for API compatibility
    const authorRow = signoffRows.find(r => r.role.toLowerCase() === 'author');
    const reviewerRowsList = signoffRows.filter(r => r.role.toLowerCase() === 'reviewer' || r.role.toLowerCase() === 'reviewers');
    const authoriserRowsList = signoffRows.filter(r => r.role.toLowerCase() === 'authoriser' || r.role.toLowerCase() === 'authorisers');
    const otherRows = signoffRows.filter(r => !['author','reviewer','reviewers','authoriser','authorisers'].includes(r.role.toLowerCase()));
    // Other roles become extra reviewers
    const allReviewers = [...reviewerRowsList, ...otherRows];
    const sopSignoffsToSave: SOPSignOffs = {
      author: authorRow ? { name: authorRow.name, title: authorRow.title } : { name: '', title: '' },
      reviewers: allReviewers.map(r => ({ name: r.name, title: r.title })),
      authorisers: authoriserRowsList.map(r => ({ name: r.name, title: r.title })),
      effectiveDate: sopSignoffs.effectiveDate
    };

    const isFamilyRename = processId && cleanCode !== currentFamilyId;

    const processPayload = {
      id: processId || cleanCode,
      parentProcessId: parentProcessId || cleanCode,
      oldParentProcessId: isFamilyRename ? currentFamilyId : undefined,
      newParentProcessId: isFamilyRename ? cleanCode : undefined,
      status,
      title,
      description,
      version,
      roles,
      steps: stepsToSave,
      formFields: filteredFields,
      sopSignoffs: sopSignoffsToSave,
      workflowFormsData: cleanedFormsData
    };

    try {
      if (!isSilent) setSaving(true);
      const res = await fetch('/api/processes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processPayload)
      });

      if (!res.ok) throw new Error('Failed to save');
      const saved = await res.json();
      persistedCodeRef.current = cleanCode;
      onSaveSuccess(saved.id, { silent: isSilent });
    } finally {
      if (!isSilent) setSaving(false);
    }
  };

  useEffect(() => {
    hasHydratedDiagramRef.current = false;
    setDebouncedXml('');
    if (processId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchProcess(processId);
    } else {
      // Initialize with default Start step and one form field
      const initCode = 'proc_' + Date.now();
      persistedCodeRef.current = '';
      setStatus('Draft');
      setParentProcessId('');
      setProcessCode(initCode);
      setVersion('1');
      const step1: ProcessStep = {
        id: 'step_start_' + Math.random().toString(36).substr(2, 5),
        role: 'Operator',
        action: 'Order received',
        bpmnShape: 'start-event'
      };
      const initField: FormField = {
        id: 'field_' + Date.now() + Math.random().toString(36).substr(2, 5),
        checkItem: '',
        locationCode: '',
        targetRange: '',
        reactionProtocol: ''
      };
      setSteps([step1]);
      setFormFields([initField]);
      autoSaveResetRef.current({
        baseline: getProcessSnapshot({
          processCode: initCode,
          title,
          description,
          version: '1',
          status: 'Draft',
          roles,
          steps: [step1],
          formFields: [initField],
          sopEffectiveDate: sopSignoffs.effectiveDate,
          signoffRows,
          workflowFormsData: {}
        }),
        nextState: 'idle'
      });
      refreshFormsAndTrash();

      if (initialFormToBuild) {
        (async () => {
          try {
            const res = await fetch(`/api/forms/${encodeURIComponent(initialFormToBuild)}`);
            if (res.ok) {
              const formRecord = await res.json();
              const layoutBlocks = typeof formRecord.layout_blocks === 'string'
                ? JSON.parse(formRecord.layout_blocks)
                : (formRecord.layout_blocks || []);
              
              setWorkflowFormsData(nextFormsPreload => {
                void nextFormsPreload;
                return {
                  [initialFormToBuild]: {
                    formId: initialFormToBuild,
                    formTitle: formRecord.form_title || formRecord.form_name || initialFormToBuild,
                    version: formRecord.version || 'v0.1',
                    status: formRecord.status || 'DRAFT',
                    layoutBlocks
                  }
                };
              });

              // Add a Task step that produces this form
              const step2: ProcessStep = {
                id: 'step_task_' + Math.random().toString(36).substr(2, 5),
                role: 'Operator',
                action: 'Điền biểu mẫu ' + (formRecord.form_title || formRecord.form_name || initialFormToBuild),
                bpmnShape: 'task',
                producesForm: true,
                formNames: [initialFormToBuild]
              };
              const preloadedForms = {
                [initialFormToBuild]: {
                  formId: initialFormToBuild,
                  formTitle: formRecord.form_title || formRecord.form_name || initialFormToBuild,
                  version: formRecord.version || 'v0.1',
                  status: formRecord.status || 'DRAFT',
                  layoutBlocks
                }
              };
              setSteps([step1, step2]);
              autoSaveResetRef.current({
                baseline: getProcessSnapshot({
                  processCode: initCode,
                  title,
                  description,
                  version: '1',
                  status: 'Draft',
                  roles,
                  steps: [step1, step2],
                  formFields: [initField],
                  sopEffectiveDate: sopSignoffs.effectiveDate,
                  signoffRows,
                  workflowFormsData: preloadedForms
                }),
                nextState: 'idle'
              });
            }
          } catch (err) {
            console.error('Error preloading unlinked form template:', err);
          }
        })();
      }
    }
  }, [processId]);

  useEffect(() => {
    if (activeSidebar === 'right') {
      fetchQuotaStatus();
    }
  }, [activeSidebar]);



  if (loading) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--neutral-bg)',
          color: 'var(--text-secondary)',
          fontSize: '0.88rem',
          zIndex: 40
        }}
      >
        Loading process editor...
      </div>
    );
  }

  const visibleStepsForSidebar = filterTrashedDocumentsFromSteps(steps, {
    forms: trashedFormIdSet,
    reports: trashedReportIdSet,
    contractTemplates: trashedContractTemplateIdSet
  });
  const workflowDocuments = extractWorkflowDocuments(visibleStepsForSidebar);


  const { major, minor } = parseVersion(version);

  /**
   * Phá liên kết một form khỏi process hiện tại.
   * Xoá formId khỏi tất cả step.formNames, auto-save process.
   * KHÔNG đóng FormBuilder — user tiếp tục edit form dưới dạng standalone.
   * @returns true nếu thành công
   */
  const handleUnlinkFormFromProcess = async (formIdToUnlink: string): Promise<boolean> => {
    try {
      // 1. Tính toán steps mới (loại formId này khỏi tất cả steps)
      const updatedSteps = steps.map(step => {
        if (!step.producesForm) return step;
        const currentNames = (step.formNames && step.formNames.length > 0)
          ? step.formNames
          : (step.formName ? [step.formName] : []);
        const filteredNames = currentNames.filter(n => n !== formIdToUnlink);
        return {
          ...step,
          formName: filteredNames[0] || '',
          formNames: filteredNames,
          producesForm: filteredNames.length > 0
        };
      });

      // 2. Tính toán workflowFormsData mới (xoá key formId này)
      const updatedFormsData = { ...workflowFormsData };
      delete updatedFormsData[formIdToUnlink];

      // 3. Set ref TRƯỚC khi gọi handleSave (bypass race condition)
      pendingStepsRef.current = updatedSteps;

      // 4. Cập nhật state (cho UI re-render đúng)
      setSteps(updatedSteps);
      setWorkflowFormsData(updatedFormsData);

      // 5. Auto-save với dữ liệu fresh (ref cho steps, param cho formsData)
      if (processId && processId !== 'unlinked' && title.trim() && /^[a-zA-Z0-9_-]+$/.test(processCode.trim()) && updatedSteps.some(s => s.action.trim() !== '')) {
        await persistProcessRef.current({ customFormsData: updatedFormsData, silent: true });
        autoSaveResetRef.current({
          baseline: getProcessSnapshot({
            processCode,
            title,
            description,
            version,
            status,
            roles,
            steps: updatedSteps,
            formFields,
            sopEffectiveDate: sopSignoffs.effectiveDate,
            signoffRows,
            workflowFormsData: updatedFormsData
          }),
          nextState: 'saved'
        });
      }

      return true;
    } catch (err) {
      console.error('Failed to unlink form from process:', err);
      return false;
    }
  };

  const handleRequestBack = async () => {
    if (!isProcessEditable) {
      onCancel();
      return;
    }
    const ok = await autoSave.flushBeforeAction({ silent: true });
    if (ok) {
      onCancel();
      return;
    }
    setUnsavedConfirmModal({
      title: 'Thoát không lưu?',
      message: 'Quy trình có thay đổi chưa thể lưu (thiếu tiêu đề, mã hoặc bước công việc). Bạn có chắc muốn thoát mà không lưu?',
      onConfirm: () => {
        setUnsavedConfirmModal(null);
        onCancel();
      }
    });
  };

  const handleSwitchVersion = async (targetId: string) => {
    if (!targetId || targetId === processId) return;
    if (isProcessEditable) {
      const ok = await autoSave.flushBeforeAction({ silent: true });
      if (!ok) {
        setUnsavedConfirmModal({
          title: 'Thoát không lưu?',
          message: 'Quy trình có thay đổi chưa thể lưu. Bạn có chắc muốn chuyển phiên bản mà không lưu?',
          onConfirm: () => {
            setUnsavedConfirmModal(null);
            if (onOpenDraft) onOpenDraft(targetId);
            else onSaveSuccess(targetId, { silent: true });
          }
        });
        return;
      }
    }
    if (onOpenDraft) onOpenDraft(targetId);
    else onSaveSuccess(targetId, { silent: true });
  };

  const flushAndNavigateExternal = async (navigateAction: () => void) => {
    if (isProcessEditable) {
      const ok = await autoSave.flushBeforeAction({ silent: true });
      if (!ok) {
        setUnsavedConfirmModal({
          title: 'Thoát không lưu?',
          message: 'Quy trình có thay đổi chưa thể lưu. Bạn có chắc muốn chuyển trang mà không lưu?',
          onConfirm: () => {
            setUnsavedConfirmModal(null);
            navigateAction();
          }
        });
        return;
      }
    }
    navigateAction();
  };

  const handlePreviewProcess = async () => {
    if (!processId || !onPreview) return;
    const preloadData: ProcessReaderPreloadData = {
      process: {
        id: processId,
        parentProcessId: parentProcessId || processId,
        status,
        title,
        description,
        version,
        lastUpdated: new Date().toISOString(),
        roles,
        steps,
        formFields,
        sopSignoffs,
        workflowFormsData: workflowFormsData as Process['workflowFormsData'],
        versions: allVersions
      },
      allVersions,
      allForms,
      allReports,
      allContractTemplates,
      trashedFormIds,
      trashedReportIds,
      trashedContractTemplateIds
    };
    if (isProcessEditable) {
      const ok = await autoSave.flushBeforeAction({ silent: true });
      if (!ok) {
        setUnsavedConfirmModal({
          title: 'Thoát không lưu?',
          message: 'Quy trình có thay đổi chưa thể lưu. Bạn có chắc muốn chuyển sang chế độ xem mà không lưu?',
          onConfirm: () => {
            setUnsavedConfirmModal(null);
            onPreview(processId, preloadData);
          }
        });
        return;
      }
    }
    onPreview(processId, preloadData);
  };

  const normalizedVerDisplay = `v${major}.${minor}`;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--neutral-bg)',
        overflow: 'hidden'
      }}
    >
      {/* 52px Studio Header */}
      <header
        style={{
          height: '52px',
          minHeight: '52px',
          background: '#ffffff',
          borderBottom: '1px solid var(--neutral-border)',
          padding: '0 1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flex: 1 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
            <button
              type="button"
              className="header-icon-btn"
              onClick={() => { void handleRequestBack(); }}
              title="Back"
              aria-label="Back"
            >
              <ArrowLeft size={17} />
            </button>
            {!isReadOnly && (
              <AutoSaveButton
                saveState={autoSave.saveState}
                isDirty={autoSave.isDirty}
                errorMessage={autoSave.lastError}
                disabled={saving || Boolean(activeFormToBuild)}
                shortcutEnabled={!activeFormToBuild}
                onSave={() => { void autoSave.saveNow({ silent: false, force: true }); }}
              />
            )}
          </div>

          <input
            type="text"
            aria-label="Process ID"
            placeholder="PROC-ID"
            value={processCode}
            disabled={status !== 'Draft' || isReadOnly}
            onChange={(e) => setProcessCode(e.target.value)}
            size={Math.min(18, Math.max(5, (processCode || 'PROC-ID').length))}
            style={{
              fontFamily: 'monospace',
              fontSize: '0.78rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              background: 'transparent',
              border: '1px solid transparent',
              borderRadius: '6px',
              padding: '0.2rem 0.25rem',
              margin: 0,
              width: 'auto',
              maxWidth: '140px',
              outline: 'none',
              flexShrink: 0
            }}
            onFocus={(e) => {
              if (status === 'Draft' && !isReadOnly) {
                e.currentTarget.style.borderColor = 'var(--neutral-border)';
                e.currentTarget.style.background = '#ffffff';
              }
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'transparent';
              e.currentTarget.style.background = 'transparent';
            }}
          />

          <input
            type="text"
            aria-label="Process title"
            placeholder="Untitled Process"
            value={title}
            disabled={isReadOnly}
            onChange={(e) => setTitle(e.target.value)}
            size={Math.min(44, Math.max(12, (title || 'Untitled Process').length))}
            style={{
              fontSize: '0.94rem',
              fontWeight: 600,
              color: 'var(--text-primary)',
              background: 'transparent',
              border: '1px solid transparent',
              borderRadius: '6px',
              padding: '0.2rem 0.3rem',
              margin: 0,
              width: 'auto',
              minWidth: '120px',
              maxWidth: '400px',
              flex: '0 1 auto',
              outline: 'none'
            }}
            onFocus={(e) => {
              if (!isReadOnly) {
                e.currentTarget.style.borderColor = 'var(--neutral-border)';
                e.currentTarget.style.background = '#ffffff';
              }
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'transparent';
              e.currentTarget.style.background = 'transparent';
            }}
          />

          <button
            ref={versionsBtnRef}
            type="button"
            className="contract-ghost-btn"
            onClick={() => {
              if (!versionsPopoverOpen && versionsBtnRef.current) {
                setVersionsAnchorRect(versionsBtnRef.current.getBoundingClientRect());
              }
              setVersionsPopoverOpen(v => !v);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.25rem',
              padding: '0.25rem 0.45rem',
              fontSize: '0.78rem',
              fontFamily: 'monospace',
              fontWeight: 600,
              flexShrink: 0
            }}
            title="Versions"
          >
            <span>{normalizedVerDisplay}</span>
            <ChevronDown size={12} />
          </button>

          {!isReadOnly && (
            autoSave.saveState === 'saving' ? (
              <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                Saving...
              </span>
            ) : autoSave.saveState === 'error' ? (
              <button
                type="button"
                onClick={() => { void autoSave.saveNow({ silent: false, force: true }); }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--danger)',
                  fontSize: '0.73rem',
                  fontWeight: 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  padding: '0.15rem 0.35rem',
                  margin: 0,
                  borderRadius: '4px',
                  flexShrink: 0
                }}
              >
                Save failed · Retry
              </button>
            ) : null
          )}
        </div>

        {/* Right: 32px Lifecycle Stepper Tray + Coordinate-Locked Mode & Workspace Cluster */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          <div className="lifecycle-stepper-tray" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            {status === 'Draft' ? (
              <>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem', fontSize: '0.77rem', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  <span className="process-draft-ring" aria-hidden="true" />
                  <span>Draft</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.55 }} />
                <button
                  type="button"
                  disabled={!processId || versionActionLoading}
                  onClick={handleSubmitForReview}
                  title="Submit for review"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: '0 0.25rem',
                    height: '26px',
                    margin: 0,
                    borderRadius: '5px',
                    fontSize: '0.77rem',
                    fontWeight: 500,
                    color: processId ? 'var(--text-secondary)' : 'var(--text-muted)',
                    cursor: !processId || versionActionLoading ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Review
                </button>
                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.55 }} />
                <button
                  type="button"
                  disabled={!processId || versionActionLoading}
                  onClick={handleActivateVersion}
                  style={{
                    height: '26px',
                    padding: '0 0.7rem',
                    margin: 0,
                    fontSize: '0.77rem',
                    fontWeight: 600,
                    borderRadius: '6px',
                    border: 'none',
                    background: processId ? 'var(--primary)' : 'rgba(16, 163, 163, 0.35)',
                    color: '#ffffff',
                    cursor: !processId || versionActionLoading ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Activate
                </button>
              </>
            ) : status === 'Pending Review' ? (
              <>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.24rem', fontSize: '0.77rem', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                  <span>Draft</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--primary)', opacity: 0.75 }} />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.26rem', fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                  <span aria-hidden="true" style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#3b82f6', display: 'inline-block' }} />
                  <span>Review</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--primary)', opacity: 0.75 }} />
                <button
                  type="button"
                  disabled={!processId || versionActionLoading}
                  onClick={handleActivateVersion}
                  style={{
                    height: '26px',
                    padding: '0 0.7rem',
                    margin: 0,
                    fontSize: '0.77rem',
                    fontWeight: 600,
                    borderRadius: '6px',
                    border: 'none',
                    background: 'var(--primary)',
                    color: '#ffffff',
                    cursor: versionActionLoading ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Activate
                </button>
              </>
            ) : status === 'Active' ? (
              <>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.24rem', fontSize: '0.77rem', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                  <span>Active</span>
                </span>
                {processId && (
                  <>
                    <span style={{ width: '1px', height: '14px', background: 'var(--neutral-border)', margin: '0 0.1rem' }} />
                    <button
                      type="button"
                      disabled={versionActionLoading}
                      onClick={handleCreateNewDraftEditor}
                      style={{
                        height: '24px',
                        padding: '0 0.5rem',
                        margin: 0,
                        border: 'none',
                        borderRadius: '5px',
                        background: 'transparent',
                        color: 'var(--primary)',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        cursor: versionActionLoading ? 'not-allowed' : 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      New Draft
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <span style={{ fontSize: '0.77rem', fontWeight: 500, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {status}
                </span>
                {status === 'Retired' && processId && (
                  <>
                    <span style={{ width: '1px', height: '14px', background: 'var(--neutral-border)', margin: '0 0.1rem' }} />
                    <button
                      type="button"
                      disabled={versionActionLoading}
                      onClick={handleReactivateVersion}
                      style={{
                        height: '24px',
                        padding: '0 0.55rem',
                        margin: 0,
                        border: 'none',
                        borderRadius: '5px',
                        background: 'var(--primary)',
                        color: '#ffffff',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        cursor: versionActionLoading ? 'not-allowed' : 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Reactivate
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          <span style={{ width: '1px', height: '18px', background: 'var(--neutral-border)', margin: '0 0.05rem', flexShrink: 0 }} />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {processId && onPreview && (
              <button
                type="button"
                className="header-icon-btn"
                title="View"
                aria-label="View"
                onMouseEnter={() => { void import('./ProcessReader'); }}
                onFocus={() => { void import('./ProcessReader'); }}
                onClick={() => { void handlePreviewProcess(); }}
              >
                <Eye size={15} />
              </button>
            )}
            <button
              type="button"
              className={`header-icon-btn ${activeSidebar === 'left' ? 'header-icon-btn--active' : ''}`}
              onClick={toggleLeftSidebar}
              title={activeSidebar === 'left' ? 'Hide General' : 'General'}
              aria-label="Toggle General sidebar"
              aria-pressed={activeSidebar === 'left'}
            >
              <PanelLeft size={16} />
            </button>
            <button
              type="button"
              className={`header-icon-btn ${activeSidebar === 'right' ? 'header-icon-btn--active' : ''}`}
              title={activeSidebar === 'right' ? 'Hide Documents' : `Documents (${workflowDocuments.length})`}
              aria-label="Toggle Documents sidebar"
              aria-pressed={activeSidebar === 'right'}
              onClick={toggleRightSidebar}
            >
              <PanelRight size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* 3-Pane Studio Workspace (Left: General, Center: Workflow, Right: Forms) */}
      <div className="process-studio-body">
        <ProcessGeneralSidebar
          isOpen={activeSidebar === 'left'}
          onClose={closeSidebars}
          isReadOnly={isReadOnly}
          status={status}
          description={description}
          onChangeDescription={setDescription}
          roles={roles}
          editingRoleIndex={editingRoleIndex}
          editingRoleText={editingRoleText}
          setEditingRoleText={setEditingRoleText}
          draggedRoleIndex={draggedRoleIndex}
          setDraggedRoleIndex={setDraggedRoleIndex}
          dragOverRoleIndex={dragOverRoleIndex}
          setDragOverRoleIndex={setDragOverRoleIndex}
          roleError={roleError}
          setRoleError={setRoleError}
          newRoleInput={newRoleInput}
          setNewRoleInput={setNewRoleInput}
          onAddRole={handleAddRole}
          onStartRenameRole={handleStartRenameRole}
          onCommitRenameRole={handleCommitRenameRole}
          onCancelRenameRole={handleCancelRenameRole}
          onDeleteRole={handleDeleteRole}
          onReorderRoles={handleReorderRoles}
          effectiveDate={sopSignoffs.effectiveDate || ''}
          onChangeEffectiveDate={(iso) => setSopSignoffs(prev => ({ ...prev, effectiveDate: iso }))}
          dateFormat={dateFormat}
          signoffRows={signoffRows}
          onChangeSignoffRows={setSignoffRows}
        />

        {/* Center Workflow Canvas */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: '1.25rem 1.5rem 2.5rem'
          }}
        >
          <div style={{ maxWidth: '1240px', margin: '0 auto' }}>
            <fieldset style={{ border: 'none', padding: 0, margin: 0 }} disabled={isReadOnly}>
              <div>
                {/* Flowchart Hero Sheet */}
                <div
                  style={{
                    border: '1px solid var(--neutral-border)',
                    borderRadius: '10px',
                    background: '#ffffff',
                    boxShadow: 'var(--shadow-sm)',
                    overflow: 'hidden',
                    marginBottom: '1.25rem'
                  }}
                >
                  <div
                    style={{
                      padding: '0.5rem 0.85rem',
                      borderBottom: '1px solid var(--neutral-border)',
                      display: 'flex',
                      justifyContent: 'flex-end',
                      alignItems: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    {processId ? (
                      <div className="process-segmented-tray">
                        <button
                          type="button"
                          onClick={() => {
                            if (bpmnViewMode === 'custom') {
                              handleResetBpmnPositions();
                            } else {
                              setBpmnViewMode('auto');
                            }
                          }}
                          className={`process-segmented-btn ${bpmnViewMode === 'auto' ? 'process-segmented-btn--active' : ''}`}
                        >
                          Auto-Layout
                        </button>
                        <button
                          type="button"
                          onClick={() => setBpmnViewMode('custom')}
                          className={`process-segmented-btn ${bpmnViewMode === 'custom' ? 'process-segmented-btn--active' : ''}`}
                        >
                          Custom Layout
                        </button>
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        (Save process first for custom layout)
                      </span>
                    )}

                    {(bpmnViewMode === 'auto' || !processId || isReadOnly) && (
                      <>
                        <span style={{ width: '1px', height: '16px', background: 'var(--neutral-border)' }} />
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                          <button
                            type="button"
                            className="header-icon-btn"
                            style={{ width: '28px', height: '28px' }}
                            title="Copy image"
                            aria-label="Copy image"
                            onClick={() => { void viewerRef.current?.copy(); }}
                          >
                            <Copy size={14} />
                          </button>
                          <button
                            type="button"
                            className="header-icon-btn"
                            style={{ width: '28px', height: '28px' }}
                            title="Download SVG"
                            aria-label="Download SVG"
                            onClick={() => { void viewerRef.current?.download(); }}
                          >
                            <Download size={14} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {Boolean(activeFormToBuild) ? null : bpmnViewMode === 'custom' && processId && !isReadOnly ? (
                    <div style={{ padding: '0.75rem' }}>
                      <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: 'var(--neutral-text-muted)', fontSize: '0.875rem' }}>Đang tải trình chỉnh sửa sơ đồ...</div>}>
                        <BpmnModelerComponent
                          ref={modelerRef}
                          xml={debouncedXml}
                          onSavePositions={handleSaveBpmnPositions}
                          onReset={handleResetBpmnPositions}
                          isSaving={savingBpmn}
                          processName={title}
                        />
                      </Suspense>
                    </div>
                  ) : (
                    <div style={{ padding: '0.75rem' }}>
                      <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: 'var(--neutral-text-muted)', fontSize: '0.875rem' }}>Đang tải sơ đồ...</div>}>
                        <BpmnViewerComponent
                          ref={viewerRef}
                          xml={debouncedXml}
                          processName={title}
                          showExportControls={false}
                          embedded={true}
                        />
                      </Suspense>
                    </div>
                  )}
                </div>

            {/* Step Hero Sheet */}
            <div style={{
              border: '1px solid var(--neutral-border)',
              borderRadius: '10px',
              background: '#ffffff',
              boxShadow: 'var(--shadow-sm)',
              overflow: 'visible'
            }}>
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: '44px 1fr 135px 150px 210px 36px', 
                borderBottom: '1px solid var(--neutral-border)',
                padding: '0.6rem 0.9rem',
                alignItems: 'center',
                fontWeight: 600,
                fontSize: '0.7rem',
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                gap: '0.5rem'
              }}>
                <div>#</div>
                <div>Action</div>
                <div>Role</div>
                <div>Shape</div>
                <div>Next</div>
                <div aria-label="Actions"></div>
              </div>

              {/* Rows list */}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {steps.map((step, index) => {
                  const isGateway = step.bpmnShape === 'exclusive-gateway';
                  const hasFormOption = step.bpmnShape === 'task' || !step.bpmnShape || step.bpmnShape === 'subprocess';
                  const isStart = step.bpmnShape === 'start-event';
                  const borderLeftColor = getStepLeftBorderColor(step);

                  return (
                    <React.Fragment key={step.id}>
                      {/* Step Row */}
                      <div 
                        className="process-hover-row"
                        draggable={!isReadOnly}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', index.toString());
                          e.dataTransfer.effectAllowed = 'move';
                          setDraggedStepIndex(index);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverStepIndex !== index) setDragOverStepIndex(index);
                        }}
                        onDragLeave={(e) => {
                          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                          if (dragOverStepIndex === index) setDragOverStepIndex(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
                          if (!isNaN(fromIdx) && fromIdx !== index) {
                            reorderStep(fromIdx, index);
                          }
                          setDraggedStepIndex(null);
                          setDragOverStepIndex(null);
                        }}
                        onDragEnd={() => {
                          setDraggedStepIndex(null);
                          setDragOverStepIndex(null);
                        }}
                        style={{
                          borderTop: dragOverStepIndex === index ? '2px solid var(--primary)' : (index === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'),
                          borderLeft: step.color ? `3px solid ${borderLeftColor}` : '3px solid transparent',
                          background: step.color || 'transparent',
                          overflow: 'visible',
                          opacity: draggedStepIndex === index ? 0.35 : 1,
                          transform: dragOverStepIndex === index ? 'translateY(1px)' : 'none',
                          position: 'relative'
                        }}
                      >
                        {/* Main Row */}
                        <div style={{ 
                          display: 'grid', 
                          gridTemplateColumns: '44px 1fr 135px 150px 210px 36px', 
                          padding: '0.5rem 0.9rem',
                          alignItems: 'start',
                          background: 'transparent',
                          gap: '0.5rem'
                        }} className="step-table-row">
                          {/* Step Number & Hover Drag Handle */}
                          <div 
                            style={{ 
                              display: 'flex', 
                              alignItems: 'center', 
                              gap: '0.2rem', 
                              paddingTop: '0.35rem',
                              fontWeight: 500, 
                              fontVariantNumeric: 'tabular-nums',
                              color: 'var(--text-muted)', 
                              fontSize: '0.8rem',
                              cursor: !isReadOnly ? 'grab' : 'default',
                              userSelect: 'none'
                            }}
                            title={!isReadOnly ? 'Drag to reorder' : undefined}
                          >
                            {!isReadOnly && <GripVertical size={12} className="process-hover-reveal" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
                            <span>{index + 1}</span>
                          </div>

                          {/* Action Input */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                            <input
                              type="text"
                              className="process-calm-input"
                              placeholder={
                                step.bpmnShape === 'start-event' || step.bpmnShape === 'end-event' || step.bpmnShape === 'message-end-event'
                                  ? '[Noun] [Passive Verb]'
                                  : step.bpmnShape === 'exclusive-gateway'
                                    ? '[Question]'
                                    : '[Verb] [Noun] [Target]'
                              }
                              value={step.action}
                              onChange={(e) => handleStepChange(index, 'action', e.target.value)}
                              style={{ 
                                width: '100%', 
                                padding: '0.3rem 0.45rem', 
                                fontSize: '0.86rem', 
                                fontWeight: 500,
                                color: 'var(--text-primary)',
                                margin: 0
                              }}
                            />
                          {/* Form Chips inside the Action column, rendered inline right below it */}
                          {hasFormOption && (() => {
                            const filteredStep = filterTrashedDocumentsFromSteps([step], {
                              forms: trashedFormIdSet,
                              reports: trashedReportIdSet,
                              contractTemplates: trashedContractTemplateIdSet
                            })[0];
                            const visibleStepDocs = getStepDocuments(filteredStep);

                            return (
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.3rem', width: '100%', paddingLeft: '0.45rem' }}>
                                {visibleStepDocs.map((doc) => {
                                  const matchedForm: any = doc.type === 'form'
                                    ? (workflowFormsData[doc.id] || allForms.find(f => f.form_id === doc.id))
                                    : null;
                                  const matchedReport = doc.type === 'report'
                                    ? allReports.find((r: any) => (r.reportId || r.report_id) === doc.id)
                                    : null;
                                  const matchedContract = doc.type === 'contract'
                                    ? allContractTemplates.find((c: any) => (c.templateId || c.template_id) === doc.id)
                                    : null;
                                  const docTitle = doc.type === 'form'
                                    ? (matchedForm?.formTitle || matchedForm?.form_title || doc.id)
                                    : doc.type === 'report'
                                    ? (matchedReport?.reportTitle || matchedReport?.report_title || doc.id)
                                    : (matchedContract?.name || doc.id);

                                  return (
                                    <span
                                      key={`${doc.type}:${doc.id}`}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.25rem',
                                        backgroundColor: 'var(--neutral-bg)',
                                        border: '1px solid var(--neutral-border)',
                                        borderRadius: '4px',
                                        padding: '2px 6px',
                                        fontSize: '0.725rem',
                                        fontFamily: 'monospace',
                                        color: 'var(--text-secondary)',
                                        lineHeight: 1.2
                                      }}
                                    >
                                      {doc.type === 'report' && <BarChart2 size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
                                      {doc.type === 'contract' && <FileText size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
                                      <span
                                        onClick={() => {
                                          if (doc.type === 'form') {
                                            handleOpenFormBuilder(doc.id);
                                          } else if (doc.type === 'report') {
                                            flushAndNavigateExternal(() => onOpenReportBuilder?.(doc.id, matchedReport?.linkedFormId || matchedReport?.linked_form_id));
                                          } else {
                                            flushAndNavigateExternal(() => onOpenContractBuilder?.(doc.id, matchedContract?.version));
                                          }
                                        }}
                                        title={`${doc.id} — ${docTitle}`}
                                        style={{ cursor: 'pointer', fontWeight: 500 }}
                                        onMouseEnter={(e) => { e.currentTarget.style.textDecoration = 'underline'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.textDecoration = 'none'; }}
                                      >
                                        {doc.id}
                                      </span>
                                      {!isReadOnly && (
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveDocumentFromStep(index, doc)}
                                          title="Remove"
                                          style={{
                                            border: 'none',
                                            background: 'transparent',
                                            padding: 0,
                                            color: 'var(--text-muted)',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            marginLeft: '1px'
                                          }}
                                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                                        >
                                          <X size={11} />
                                        </button>
                                      )}
                                    </span>
                                  );
                                })}

                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    className={`contract-ghost-btn ${visibleStepDocs.length > 0 ? '' : 'process-hover-reveal'}`}
                                    onClick={() => setStepFormPickerIndex(index)}
                                    title="Link document"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '0.2rem',
                                      padding: '2px 6px',
                                      fontSize: '0.72rem',
                                      fontWeight: 500,
                                      color: 'var(--text-muted)',
                                      lineHeight: 1.2
                                    }}
                                  >
                                    <Plus size={11} /> Document
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Responsible Role Select */}
                        <div>
                          <select
                            className="process-calm-input"
                            value={step.role}
                            onChange={(e) => handleStepChange(index, 'role', e.target.value)}
                            style={{ padding: '0.3rem 1.35rem 0.3rem 0.45rem', fontSize: '0.82rem', fontWeight: 500, width: '100%', margin: 0 }}
                          >
                            {(roles.includes(step.role) ? roles : [...roles, step.role].filter(Boolean)).map(r => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        </div>

                        {/* BPMN Shape & Minimalist Color Swatch */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', position: 'relative' }}>
                          {index === 0 ? (
                            <div style={{ flex: 1, padding: '0.3rem 0.45rem', fontWeight: 500, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                              Start
                            </div>
                          ) : (
                            <select
                              className="process-calm-input"
                              value={step.bpmnShape || 'task'}
                              onChange={(e) => {
                                const newShape = e.target.value as ProcessStep['bpmnShape'];
                                handleStepChange(index, 'bpmnShape', newShape);
                                if (newShape !== 'task' && newShape !== 'subprocess') {
                                  handleStepChange(index, 'color', undefined);
                                }
                              }}
                              style={{ padding: '0.3rem 1.25rem 0.3rem 0.45rem', fontSize: '0.82rem', flex: 1, margin: 0 }}
                            >
                              <option value="task">Task</option>
                              <option value="subprocess">Subprocess</option>
                              <option value="exclusive-gateway">Gateway (XOR)</option>
                              <option value="end-event">End</option>
                              <option value="message-end-event">Message End</option>
                            </select>
                          )}

                          {/* Minimalist Color Swatch (Only for Task / Subprocess) */}
                          {hasFormOption && index !== 0 && (
                            <div style={{ position: 'relative', flexShrink: 0 }} data-popover="color">
                              <button
                                type="button"
                                className={step.color ? '' : 'process-hover-reveal'}
                                disabled={isReadOnly}
                                onClick={() => {
                                  setOpenColorPickerIndex(openColorPickerIndex === index ? null : index);
                                  setOpenConnectPickerIndex(null);
                                }}
                                title="Task color"
                                aria-label="Task color"
                                style={{
                                  width: '16px',
                                  height: '16px',
                                  borderRadius: '9999px',
                                  backgroundColor: step.color || '#ffffff',
                                  border: `1.5px solid ${step.color ? borderLeftColor : '#cbd5e1'}`,
                                  cursor: !isReadOnly ? 'pointer' : 'default',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  padding: 0
                                }}
                              />

                              {openColorPickerIndex === index && (
                                <div
                                  style={{
                                    position: 'absolute',
                                    bottom: '100%',
                                    left: 0,
                                    marginBottom: '6px',
                                    zIndex: 50,
                                    background: '#ffffff',
                                    border: '1px solid #cbd5e1',
                                    borderRadius: '8px',
                                    padding: '6px',
                                    boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                  }}
                                >
                                  {TASK_COLOR_PALETTE.map(c => {
                                    const isSelected = (!step.color && c.id === 'white') || step.color === c.bg;
                                    return (
                                      <button
                                        key={c.id}
                                        type="button"
                                        onClick={() => {
                                          handleStepChange(index, 'color', c.bg === '#ffffff' ? undefined : c.bg);
                                          setOpenColorPickerIndex(null);
                                        }}
                                        style={{
                                          width: '18px',
                                          height: '18px',
                                          borderRadius: '9999px',
                                          backgroundColor: c.bg,
                                          border: `1.5px solid ${c.border}`,
                                          cursor: 'pointer',
                                          outline: isSelected ? '2px solid var(--primary)' : 'none',
                                          outlineOffset: '1px',
                                          padding: 0,
                                          transform: isSelected ? 'scale(1.15)' : 'none'
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Connects to Step Select / Multi-target Capsule Chips */}
                        <div style={{ position: 'relative' }}>
                          {(isStart || step.bpmnShape === 'task' || step.bpmnShape === 'subprocess' || !step.bpmnShape) ? (() => {
                            const currentTargetIds: string[] = (step.nextStepIds && step.nextStepIds.length > 0)
                              ? step.nextStepIds
                              : (step.nextStepId ? [step.nextStepId] : []);

                            return (
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem', minHeight: '26px' }}>
                                {currentTargetIds.map(tId => {
                                  const tStep = steps.find(s => s.id === tId);
                                  const tIdx = steps.findIndex(s => s.id === tId);
                                  const labelText = tStep 
                                    ? `#${tIdx + 1} ${tStep.bpmnShape === 'start-event' ? 'Start' : (tStep.bpmnShape === 'end-event' || tStep.bpmnShape === 'message-end-event') ? 'End' : (tStep.action ? (tStep.action.slice(0, 14) + (tStep.action.length > 14 ? '…' : '')) : (tStep.bpmnShape || 'Step'))}`
                                    : tId;

                                  return (
                                    <span
                                      key={tId}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.2rem',
                                        background: 'var(--neutral-bg)',
                                        border: '1px solid var(--neutral-border)',
                                        borderRadius: '4px',
                                        padding: '2px 6px',
                                        fontSize: '0.725rem',
                                        color: 'var(--text-secondary)',
                                        fontWeight: 500,
                                        lineHeight: 1.2
                                      }}
                                    >
                                      <span>{labelText}</span>
                                      {!isReadOnly && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const updatedIds = currentTargetIds.filter(id => id !== tId);
                                            handleStepChange(index, 'nextStepIds', updatedIds);
                                            handleStepChange(index, 'nextStepId', updatedIds[0] || undefined);
                                          }}
                                          style={{
                                            border: 'none',
                                            background: 'transparent',
                                            padding: 0,
                                            cursor: 'pointer',
                                            color: 'var(--text-muted)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            marginLeft: '1px'
                                          }}
                                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                                        >
                                          <X size={11} />
                                        </button>
                                      )}
                                    </span>
                                  );
                                })}

                                {!isReadOnly && (
                                  <div style={{ position: 'relative', display: 'inline-block' }} data-popover="connect">
                                    <button
                                      type="button"
                                      className="header-icon-btn process-hover-reveal"
                                      onClick={() => {
                                        setOpenConnectPickerIndex(openConnectPickerIndex === index ? null : index);
                                        setOpenColorPickerIndex(null);
                                      }}
                                      title="Add next step"
                                      aria-label="Add next step"
                                      style={{
                                        width: '22px',
                                        height: '22px',
                                        fontSize: '0.8rem',
                                        fontWeight: 600
                                      }}
                                    >
                                      +
                                    </button>

                                    {openConnectPickerIndex === index && (
                                      <div
                                        style={{
                                          position: 'absolute',
                                          top: '100%',
                                          left: 0,
                                          marginTop: '4px',
                                          zIndex: 50,
                                          background: '#ffffff',
                                          border: '1px solid #cbd5e1',
                                          borderRadius: '6px',
                                          padding: '4px',
                                          boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
                                          width: '210px',
                                          maxHeight: '190px',
                                          overflowY: 'auto'
                                        }}
                                      >
                                        {steps
                                          .filter(s => s.id !== step.id && !currentTargetIds.includes(s.id))
                                          .map(s => {
                                            const sIdx = steps.findIndex(x => x.id === s.id);
                                            const sLabel = `#${sIdx + 1}: ${s.bpmnShape === 'start-event' ? 'Start' : (s.bpmnShape === 'end-event' || s.bpmnShape === 'message-end-event') ? 'End' : (s.action ? (s.action.slice(0, 18) + (s.action.length > 18 ? '…' : '')) : (s.bpmnShape || 'Step'))}`;
                                            return (
                                              <button
                                                key={s.id}
                                                type="button"
                                                onClick={() => {
                                                  const updatedIds = [...currentTargetIds, s.id];
                                                  handleStepChange(index, 'nextStepIds', updatedIds);
                                                  handleStepChange(index, 'nextStepId', updatedIds[0]);
                                                  setOpenConnectPickerIndex(null);
                                                }}
                                                style={{
                                                  width: '100%',
                                                  textAlign: 'left',
                                                  padding: '4px 6px',
                                                  borderRadius: '4px',
                                                  border: 'none',
                                                  background: 'transparent',
                                                  fontSize: '0.75rem',
                                                  color: 'var(--text-primary)',
                                                  cursor: 'pointer',
                                                  display: 'block',
                                                  whiteSpace: 'nowrap',
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis'
                                                }}
                                                onMouseEnter={(e) => {
                                                  e.currentTarget.style.backgroundColor = '#f0fdfa';
                                                  e.currentTarget.style.color = '#0f766e';
                                                }}
                                                onMouseLeave={(e) => {
                                                  e.currentTarget.style.backgroundColor = 'transparent';
                                                  e.currentTarget.style.color = 'var(--text-primary)';
                                                }}
                                              >
                                                {sLabel}
                                              </button>
                                            );
                                          })}
                                        {steps.filter(s => s.id !== step.id && !currentTargetIds.includes(s.id)).length === 0 && (
                                          <div style={{ padding: '6px', fontSize: '0.75rem', color: 'var(--text-muted)', textAlign: 'center', fontStyle: 'italic' }}>
                                            Đã nối tất cả các bước
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })() : isGateway ? (
                            <div style={{ fontSize: '0.75rem', fontStyle: 'italic', color: 'var(--text-secondary)', textAlign: 'center' }}>
                              Configured in branches
                            </div>
                          ) : (
                            <div style={{ fontSize: '0.75rem', fontStyle: 'italic', color: 'var(--text-muted)', textAlign: 'center' }}>
                              None (End)
                            </div>
                          )}
                        </div>

                        {/* Action Buttons Column */}
                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                          {!isReadOnly && index !== 0 && (
                            <button
                              type="button"
                              className="header-icon-btn header-icon-btn--danger process-hover-reveal"
                              style={{ width: '26px', height: '26px' }}
                              onClick={() => handleRemoveStep(index)}
                              title="Delete"
                              aria-label="Delete step"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Sub-row for Gateway Branches */}
                      {isGateway && (
                        <div style={{ 
                          borderTop: '1px solid #f1f5f9',
                          background: '#ffffff',
                          padding: '0.35rem 0.75rem 0.4rem 50px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.4rem'
                        }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                            {/* YES Branch */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>Yes Path:</span>
                              <input 
                                type="text"
                                value={step.branchYesLabel || 'Y'}
                                placeholder="Y"
                                onChange={(e) => handleStepChange(index, 'branchYesLabel', e.target.value)}
                                style={{ 
                                  padding: '2px 6px', 
                                  fontSize: '0.75rem', 
                                  width: '32px', 
                                  textAlign: 'center', 
                                  border: '1px solid #e2e8f0', 
                                  borderRadius: '4px', 
                                  margin: 0,
                                  height: '24px'
                                }}
                              />
                              <span style={{ fontSize: '0.725rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', marginLeft: '0.2rem' }}>connects to</span>
                              <select
                                value={step.branchYesTargetId || ''}
                                onChange={(e) => handleStepChange(index, 'branchYesTargetId', e.target.value)}
                                style={{ 
                                  padding: '2px 6px', 
                                  fontSize: '0.75rem', 
                                  flex: 1, 
                                  border: '1px solid #e2e8f0', 
                                  borderRadius: '4px', 
                                  margin: 0,
                                  height: '24px'
                                }}
                              >
                                {steps.map((s, sIdx) => (
                                  s.id !== step.id && (
                                    <option key={s.id} value={s.id}>
                                      #{sIdx + 1}: {s.bpmnShape === 'start-event' ? 'Start' : (s.bpmnShape === 'end-event' || s.bpmnShape === 'message-end-event') ? 'End' : (s.action ? (s.action.slice(0, 20) + (s.action.length > 20 ? '...' : '')) : `Untitled (${s.bpmnShape || 'task'})`)}
                                    </option>
                                  )
                                ))}
                              </select>
                            </div>

                            {/* NO Branch */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>No Path:</span>
                              <input 
                                type="text"
                                value={step.branchNoLabel || 'N'}
                                placeholder="N"
                                onChange={(e) => handleStepChange(index, 'branchNoLabel', e.target.value)}
                                style={{ 
                                  padding: '2px 6px', 
                                  fontSize: '0.75rem', 
                                  width: '32px', 
                                  textAlign: 'center', 
                                  border: '1px solid #e2e8f0', 
                                  borderRadius: '4px', 
                                  margin: 0,
                                  height: '24px'
                                }}
                              />
                              <span style={{ fontSize: '0.725rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', marginLeft: '0.2rem' }}>connects to</span>
                              <select
                                value={step.branchNoTargetId || ''}
                                onChange={(e) => handleStepChange(index, 'branchNoTargetId', e.target.value)}
                                style={{ 
                                  padding: '2px 6px', 
                                  fontSize: '0.75rem', 
                                  flex: 1, 
                                  border: '1px solid #e2e8f0', 
                                  borderRadius: '4px', 
                                  margin: 0,
                                  height: '24px'
                                }}
                              >
                                {steps.map((s, sIdx) => (
                                  s.id !== step.id && (
                                    <option key={s.id} value={s.id}>
                                      #{sIdx + 1}: {s.bpmnShape === 'start-event' ? 'Start' : (s.bpmnShape === 'end-event' || s.bpmnShape === 'message-end-event') ? 'End' : (s.action ? (s.action.slice(0, 20) + (s.action.length > 20 ? '...' : '')) : `Untitled (${s.bpmnShape || 'task'})`)}
                                    </option>
                                  )
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Sub-row for Subprocess ID */}
                      {step.bpmnShape === 'subprocess' && (
                        <div style={{ 
                          borderTop: '1px solid #f1f5f9',
                          background: '#f8fafc',
                          padding: '0.35rem 0.75rem 0.4rem 50px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.75rem'
                        }}>
                          <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#4f46e5' }}>
                            Cấu hình Quy trình con:
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, maxWidth: '450px' }}>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              Mã Quy trình con (Subprocess ID):
                            </span>
                            <input
                              type="text"
                              value={step.subProcessId || ''}
                              onChange={(e) => handleStepChange(index, 'subProcessId', e.target.value)}
                              placeholder="VD: PROC-QC-002"
                              disabled={isReadOnly}
                              style={{
                                padding: '0.2rem 0.5rem',
                                fontSize: '0.8rem',
                                border: '1px solid #cbd5e1',
                                borderRadius: '4px',
                                flex: 1
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>

              {/* Integrated Add Step Footer */}
              {!isReadOnly && (
                <div style={{ borderTop: '1px solid var(--neutral-border)', padding: '0.55rem 0.9rem' }}>
                  <button
                    type="button"
                    className="contract-ghost-btn"
                    style={{ display: 'inline-flex', gap: '0.35rem', alignItems: 'center', padding: '0.28rem 0.55rem', fontSize: '0.78rem', fontWeight: 500 }}
                    onClick={handleAddStep}
                  >
                    <Plus size={13} /> Add step
                  </button>
                </div>
              )}
            </div>
              </div>
            </fieldset>
          </div>
        </main>

        <ProcessFormsSidebar
          isOpen={activeSidebar === 'right'}
          onClose={closeSidebars}
          workflowDocuments={workflowDocuments}
          workflowFormsData={workflowFormsData}
          allForms={allForms}
          allReports={allReports}
          allContractTemplates={allContractTemplates}
          isReadOnly={isReadOnly}
          canDesignDocument={hasPermission('design_document')}
          canDesignContracts={canDesignContracts}
          printingFormId={printingFormId}
          onPrintForm={handlePrintForm}
          onOpenFormBuilder={(formId) => {
            if (!processId) {
              showToast('Please save the process document as a draft first to enable the form builder.');
              return;
            }
            handleOpenFormBuilder(formId);
          }}
          onOpenReportBuilder={(reportId, linkedFormId) =>
            flushAndNavigateExternal(() => onOpenReportBuilder?.(reportId, linkedFormId))
          }
          onOpenContractBuilder={(templateId, ver) =>
            flushAndNavigateExternal(() => onOpenContractBuilder?.(templateId, ver))
          }
          quota={quota}
          formatBytes={formatBytes}
        />
      </div>

      {activeFormToBuild && (() => {
        const live = allForms
          .filter(f => f.form_id === activeFormToBuild)
          .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];

        const resolvedInitialData = live
          ? {
              formId: live.form_id,
              formTitle: live.form_title || live.form_name,
              version: live.version,
              status: live.status as 'DRAFT' | 'ACTIVE' | 'ARCHIVED',
              pageSize: live.page_size || 'A4',
              isPublic: live.is_public ?? false,
              defaultFocusMode: live.default_focus_mode ?? false,
              defaultGuidanceExpanded: live.default_guidance_expanded ?? false,
              layoutBlocks: typeof live.layout_blocks === 'string'
                ? JSON.parse(live.layout_blocks)
                : (live.layout_blocks || []),
              revisionHistory: typeof live.revision_history === 'string'
                ? JSON.parse(live.revision_history)
                : (live.revision_history || []),
            }
          : workflowFormsData[activeFormToBuild]
            ? { ...workflowFormsData[activeFormToBuild] }
            : {
                formId: activeFormToBuild,
                formTitle: activeFormToBuild,
                status: 'DRAFT' as const,
                version: 'v0.1',
                layoutBlocks: [],
                revisionHistory: [],
              };

        return (
        <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: 'var(--neutral-text-muted)' }}>Đang tải trình thiết kế biểu mẫu...</div>}>
        <FormBuilder
          key={formBuilderSessionId}
          formName={activeFormToBuild}
          linkedProcessId={processId && processId !== 'unlinked' ? processId : undefined}
          linkedProcessTitle={title}
          linkedWorkSteps={extractLinkedWorkSteps(steps, activeFormToBuild)}
          isPersistedInDb={Boolean(live)}
          onUnlinkFromProcess={() => handleUnlinkFormFromProcess(activeFormToBuild)}
          onFormDeleted={async (deletedFormId, opts) => {
            if (opts?.unsaved) {
              await handleUnlinkFormFromProcess(deletedFormId);
            }
            await refreshFormsAndTrash();
          }}
          initialData={resolvedInitialData}
          onSave={async (savedFormData) => {
            const oldFormId = activeFormToBuild;
            const newFormId = savedFormData.formId;
            const isRenamed = !!(oldFormId && newFormId && oldFormId !== newFormId);

            // 1. Tự động hoán đổi trong steps nếu đổi Form ID
            let nextSteps = steps;
            if (isRenamed) {
              nextSteps = renameFormInSteps(steps, oldFormId, newFormId);
              pendingStepsRef.current = nextSteps;
              setSteps(nextSteps);
            }

            // 2. Cập nhật workflowFormsData: di chuyển sang key mới nếu đổi mã
            // Only keep lightweight metadata — layoutBlocks/revisionHistory are persisted
            // in the forms table directly, not in workflowFormsData (performance optimization)
            const nextFormsData = { ...workflowFormsData };
            if (isRenamed) {
              delete nextFormsData[oldFormId];
            }
            const { layoutBlocks: _lb, revisionHistory: _rh, ...savedMetadata } = savedFormData;
            nextFormsData[newFormId] = {
              ...(isRenamed ? workflowFormsData[oldFormId] : workflowFormsData[newFormId]),
              ...savedMetadata
            };
            setWorkflowFormsData(nextFormsData);

            if (isRenamed) {
              setActiveFormToBuild(newFormId);
            }

            // 3. Cập nhật allForms trong local state (metadata only)
            setAllForms(prev => {
              const updatedRecord = {
                form_id: savedFormData.formId,
                form_name: savedFormData.formId,
                form_title: savedFormData.formTitle,
                version: savedFormData.version,
                status: savedFormData.status,
                page_size: savedFormData.pageSize,
                is_public: savedFormData.isPublic,
                default_focus_mode: savedFormData.defaultFocusMode,
                default_guidance_expanded: savedFormData.defaultGuidanceExpanded,
                updated_at: new Date().toISOString()
              };
              const filtered = isRenamed ? prev.filter(f => f.form_id !== oldFormId && f.formId !== oldFormId && f.form_name !== oldFormId) : prev;
              const exists = filtered.some(f => f.form_id === savedFormData.formId && f.version === savedFormData.version);
              if (exists) {
                return filtered.map(f => (f.form_id === savedFormData.formId && f.version === savedFormData.version) ? { ...f, ...updatedRecord } : f);
              }
              return [updatedRecord, ...filtered];
            });

            // Sync swr_forms in sessionStorage
            try {
              const cachedRaw = sessionStorage.getItem('swr_forms');
              if (cachedRaw) {
                let cachedForms: any[] = JSON.parse(cachedRaw);
                if (isRenamed && oldFormId) {
                  cachedForms = cachedForms.filter((f: any) => f.form_id !== oldFormId && f.formId !== oldFormId && f.form_name !== oldFormId);
                }
                const idx = cachedForms.findIndex((f: any) => f.form_id === savedFormData.formId || f.formId === savedFormData.formId);
                const cacheRecord = {
                  ...(idx >= 0 ? cachedForms[idx] : {}),
                  form_id: savedFormData.formId,
                  form_name: savedFormData.formId,
                  form_title: savedFormData.formTitle,
                  version: savedFormData.version,
                  status: savedFormData.status,
                  page_size: savedFormData.pageSize,
                  is_public: savedFormData.isPublic,
                  default_focus_mode: savedFormData.defaultFocusMode,
                  defaultFocusMode: savedFormData.defaultFocusMode,
                  default_guidance_expanded: savedFormData.defaultGuidanceExpanded,
                  defaultGuidanceExpanded: savedFormData.defaultGuidanceExpanded,
                  updated_at: new Date().toISOString()
                };
                if (idx >= 0) {
                  cachedForms[idx] = cacheRecord;
                } else {
                  cachedForms.unshift(cacheRecord);
                }
                sessionStorage.setItem('swr_forms', JSON.stringify(cachedForms));
              }
            } catch (_) {}

            // 4. Tự động lưu Process ngầm (auto-save)
            if (processId && processId !== 'unlinked' && title.trim() && /^[a-zA-Z0-9_-]+$/.test(processCode.trim()) && nextSteps.some(s => s.action.trim() !== '')) {
              try {
                await persistProcessRef.current({ customFormsData: nextFormsData, silent: true });
                autoSaveResetRef.current({
                  baseline: getProcessSnapshot({
                    processCode,
                    title,
                    description,
                    version,
                    status,
                    roles,
                    steps: nextSteps,
                    formFields,
                    sopEffectiveDate: sopSignoffs.effectiveDate,
                    signoffRows,
                    workflowFormsData: nextFormsData
                  }),
                  nextState: 'saved'
                });
              } catch (syncErr) {
                console.warn('Silent process form sync skipped:', syncErr);
              }
            }
          }}
          onOpenLinkedProcess={() => {
            setActiveFormToBuild(null);
            refreshFormsAndTrash();
            if (exitOnCloseForm && processId && processId !== 'unlinked') {
              onOpenDraft?.(processId);
            }
          }}
          onClose={() => {
            if (exitOnCloseForm) {
              onCancel();
            } else {
              setActiveFormToBuild(null);
              refreshFormsAndTrash();
            }
          }}
        />
        </Suspense>
        );
      })()}
      {printTemplateData && (
        <Suspense fallback={null}>
          <PrintBlankForm
            template={printTemplateData}
            onClose={() => setPrintTemplateData(null)}
          />
        </Suspense>
      )}

      <ConfirmModal
        isOpen={showDeleteProcessModal}
        title="Chuyển phiên bản quy trình vào Thùng rác?"
        message="Phiên bản nháp này sẽ được chuyển vào Thùng rác (giữ nguyên toàn bộ liên kết biểu mẫu và dữ liệu). Bạn có thể khôi phục bất kỳ lúc nào từ Thùng rác trên Dashboard."
        variant="warning"
        confirmText="Chuyển vào thùng rác"
        cancelText="Hủy"
        loading={saving}
        onConfirm={executeDeleteProcess}
        onCancel={() => setShowDeleteProcessModal(false)}
      />

      <ConfirmModal
        isOpen={roleDeleteWarning.isOpen}
        title="Không thể xóa vai trò"
        message={roleDeleteWarning.message}
        variant="warning"
        confirmText="Đã hiểu"
        hideCancel={true}
        onConfirm={() => setRoleDeleteWarning({ isOpen: false, message: '' })}
        onCancel={() => setRoleDeleteWarning({ isOpen: false, message: '' })}
      />

      <StepDocumentPickerModal
        isOpen={stepFormPickerIndex !== null}
        onClose={() => setStepFormPickerIndex(null)}
        availableForms={availableFormsList}
        availableReports={availableReportsList}
        availableContracts={availableContractsList}
        trashedFormIds={trashedFormIds}
        linkedDocuments={
          stepFormPickerIndex !== null && steps[stepFormPickerIndex]
            ? getStepDocuments(steps[stepFormPickerIndex])
            : []
        }
        canViewContracts={canViewContracts}
        canDesignContracts={canDesignContracts}
        canDesignDocument={hasPermission('design_document')}
        onToggleDocument={(docRef, currentlyLinked) => {
          if (stepFormPickerIndex !== null) {
            handleToggleDocumentOnStep(stepFormPickerIndex, docRef, currentlyLinked);
          }
        }}
        onCreateForm={(newId, newTitle) => {
          if (stepFormPickerIndex !== null) {
            handleCreateAndLinkNewForm(stepFormPickerIndex, newId, newTitle);
          }
        }}
        onCreateReport={() => flushAndNavigateExternal(() => onOpenReportBuilder?.())}
        onCreateContractTemplate={() => flushAndNavigateExternal(() => onOpenContractBuilder?.())}
      />

      <ConfirmModal
        isOpen={Boolean(unsavedConfirmModal) || navGuard.isBlocked}
        title={unsavedConfirmModal?.title || 'Thoát không lưu?'}
        message={
          unsavedConfirmModal?.message ||
          'Bạn có các thay đổi chưa được lưu trong quy trình. Bạn có chắc muốn thoát mà không lưu?'
        }
        confirmText="Thoát không lưu"
        cancelText="Ở lại"
        variant="warning"
        onConfirm={() => {
          if (unsavedConfirmModal) {
            unsavedConfirmModal.onConfirm();
          } else {
            navGuard.proceed();
          }
        }}
        onCancel={() => {
          if (unsavedConfirmModal) {
            setUnsavedConfirmModal(null);
          } else {
            navGuard.reset();
          }
        }}
      />

      <ConfirmModal
        isOpen={Boolean(lifecycleConfirmModal)}
        title={lifecycleConfirmModal?.title || ''}
        message={lifecycleConfirmModal?.message || ''}
        confirmText={lifecycleConfirmModal?.confirmText || 'Confirm'}
        cancelText="Cancel"
        variant={lifecycleConfirmModal?.variant || 'info'}
        loading={versionActionLoading}
        onConfirm={() => { void lifecycleConfirmModal?.onConfirm(); }}
        onCancel={() => setLifecycleConfirmModal(null)}
      />

      <ProcessVersionsPopover
        isOpen={versionsPopoverOpen}
        anchorRect={versionsAnchorRect}
        version={version}
        major={major}
        minor={minor}
        canEditVersion={status === 'Draft' || status === 'Pending Review'}
        onChangeVersion={(nextVer) => setVersion(nextVer)}
        allVersions={allVersions}
        currentProcessId={processId}
        dateFormat={dateFormat}
        onSelectVersion={(id) => { void handleSwitchVersion(id); }}
        onClose={() => setVersionsPopoverOpen(false)}
        onRetire={processId && status === 'Active' ? handleRetireVersion : undefined}
        onDelete={processId && hasPermission('version_document') && !isReadOnly ? handleDeleteProcess : undefined}
        actionLoading={saving || versionActionLoading}
      />


    </div>
  );
};
