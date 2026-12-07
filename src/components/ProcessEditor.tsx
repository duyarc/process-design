import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Process, ProcessStep, FormField, FormDesignerField, SOPSignOff, SOPSignOffs } from '../types';
import { Save, Plus, Trash2, Edit2, Eye, Printer, GitBranch, XCircle, Shield, Calendar, RotateCcw, ArrowLeft, FileText, X, GripVertical } from 'lucide-react';
import FormBuilder from './FormBuilder';
import PrintBlankForm from './print/PrintBlankForm';
import ConfirmModal from './common/ConfirmModal';
import DateInput from './common/DateInput';
import StepFormPickerModal from './common/StepFormPickerModal';
import type { FormOptionItem } from './common/StepFormPickerModal';
import { generateBPMNXML } from '../utils/bpmnXmlGenerator';
import { extractLinkedWorkSteps, renameFormInSteps } from '../utils/formUtils';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { formatDateBySetting } from '../utils/dateFormatUtils';
import { BpmnViewerComponent } from './BpmnViewerComponent';
import { BpmnModelerComponent } from './BpmnModelerComponent';
import type { BpmnModelerRef } from './BpmnModelerComponent';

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

interface ProcessEditorProps {
  processId: string | null; // null means create new
  onCancel: () => void;
  onSaveSuccess: (id: string) => void;
  onOpenDraft?: (id: string) => void;
  initialTab?: 'general' | 'description' | 'workflow' | 'form' | 'versions';
  initialFormToBuild?: string | null;
  onClearInitialEditOpts?: () => void;
  exitOnCloseForm?: boolean;
}

export const ProcessEditor: React.FC<ProcessEditorProps> = ({ 
  processId, 
  onCancel, 
  onSaveSuccess,
  onOpenDraft,
  initialTab,
  initialFormToBuild,
  onClearInitialEditOpts,
  exitOnCloseForm
}) => {
  const { hasPermission, currentUser } = useAuth();
  const { dateFormat } = useSettings();
  const [showDeleteProcessModal, setShowDeleteProcessModal] = useState(false);
  const formatDMY = (dateInput: any) => {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return '';
    return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  };
  const modelerRef = useRef<BpmnModelerRef | null>(null);
  const [activeTab, setActiveTab] = useState<'general' | 'workflow' | 'form'>('general');

  const handleTabChange = (newTab: 'general' | 'workflow' | 'form') => {
    if (activeTab === 'workflow' && bpmnViewMode === 'custom' && modelerRef.current) {
      try {
        const { positions, waypoints } = modelerRef.current.getPositions();
        if (positions.length > 0) {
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

            const formLayouts: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }> = {};
            const forms = updatedStep.formNames && updatedStep.formNames.length > 0 
              ? updatedStep.formNames 
              : (updatedStep.formName ? [updatedStep.formName] : []);
            
            forms.forEach((formName, idx) => {
              const doRefId = `DataObjectRef_${updatedStep.id}_${idx}`;
              const doMatch = positions.find(pos => pos.id === doRefId);
              if (doMatch) {
                const assocId = `DataOutputAssoc_${updatedStep.id}_${idx}`;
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
                formLayouts[formName] = layoutItem;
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
        }
      } catch (err) {
        console.error('Error auto-syncing BPMN positions on tab switch:', err);
      }
    }
    setActiveTab(newTab);
  };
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
  const [allVersions, setAllVersions] = useState<Process[]>([]);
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
  const [loading, setLoading] = useState(false);
  const [bpmnViewMode, setBpmnViewMode] = useState<'auto' | 'custom'>('auto');
  const [savingBpmn, setSavingBpmn] = useState(false);
  const [quota, setQuota] = useState<{ totalSize: number; quotaLimit: number; percentage: string; isConfigured: boolean } | null>(null);
  const [isUploading, setIsUploading] = useState<{ [formName: string]: boolean }>({});
  const [debouncedXml, setDebouncedXml] = useState('');
  const [allForms, setAllForms] = useState<any[]>([]);

  const fetchFormsList = async () => {
    try {
      const res = await fetch('/api/forms?fields=list');
      if (res.ok) {
        const data = await res.json();
        setAllForms(data);
      }
    } catch (err) {
      console.error('Error fetching forms list:', err);
    }
  };

  // Handle initial tab / form builder redirection
  useEffect(() => {
    if (initialTab) {
      if (initialTab === 'description' || initialTab === 'versions' || initialTab === 'general') {
        setActiveTab('general');
      } else {
        setActiveTab(initialTab as 'workflow' | 'form');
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
    // Build combined lookup map from allForms and workflowFormsData for human-readable BPMN labels
    const formsLookup: Record<string, { formTitle?: string; formName?: string }> = {};
    allForms.forEach((f: any) => {
      const fid = f.form_id || f.id;
      if (fid) {
        formsLookup[fid] = { formTitle: f.form_title || f.title || f.name };
      }
    });
    Object.entries(workflowFormsData).forEach(([fid, val]: [string, any]) => {
      formsLookup[fid] = {
        ...formsLookup[fid],
        formTitle: val?.formTitle || val?.form_title || formsLookup[fid]?.formTitle,
        formName: val?.formName || formsLookup[fid]?.formName
      };
    });

    const xml = generateBPMNXML(steps, title || 'Untitled Process', roles || [], undefined, formsLookup);
    
    // If it's the first time generating XML, apply it immediately to avoid mount delay
    setDebouncedXml(prev => {
      if (!prev) {
        return xml;
      }
      return prev;
    });

    const timer = setTimeout(() => {
      setDebouncedXml(xml);
    }, 500);
    
    return () => clearTimeout(timer);
  }, [steps, title, roles, workflowFormsData, allForms]);

  const isReadOnly = status !== 'Draft';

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

  const handlePdfUpload = async (formName: string, file: File) => {
    if (!processId) {
      alert('Please save the process document as a draft first before uploading files.');
      return;
    }

    setIsUploading(prev => ({ ...prev, [formName]: true }));

    try {
      // 1. Get presigned upload URL
      const presignRes = await fetch('/api/storage/presign-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          processId,
          formName,
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type
        })
      });

      if (!presignRes.ok) {
        const errData = await presignRes.json();
        throw new Error(errData.error || 'Failed to get secure upload URL.');
      }

      const { uploadUrl, pdfKey } = await presignRes.json();

      // 2. Perform direct upload to R2
      const uploadRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': file.type || 'application/pdf'
        },
        body: file
      });

      if (!uploadRes.ok) {
        throw new Error('Failed to upload file to Cloudflare storage.');
      }

      // 3. Confirm upload with backend
      const confirmRes = await fetch('/api/storage/confirm-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          processId,
          formName,
          pdfName: file.name,
          pdfKey,
          pdfSize: file.size
        })
      });

      if (!confirmRes.ok) {
        throw new Error('Failed to save file references to the database.');
      }

      // 4. Update local state
      setWorkflowFormsData(prev => ({
        ...prev,
        [formName]: {
          ...prev[formName] || {},
          pdfName: file.name,
          pdfKey,
          pdfSize: file.size
        }
      }));

      // 5. Refresh quota usage
      fetchQuotaStatus();

      alert(`Successfully uploaded PDF for "${formName}".`);
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : 'An error occurred during file upload.');
    } finally {
      setIsUploading(prev => ({ ...prev, [formName]: false }));
    }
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

  const handleRemoveFormFromStep = (stepIndex: number, formIdToRemove: string) => {
    setSteps(prev => {
      const updated = [...prev];
      const step = updated[stepIndex];
      const currentNames = step.formNames && step.formNames.length > 0
        ? step.formNames
        : (step.formName ? [step.formName] : []);
      const nextNames = currentNames.filter(n => n !== formIdToRemove);
      
      updated[stepIndex] = {
        ...step,
        producesForm: nextNames.length > 0,
        formName: nextNames[0] || '',
        formNames: nextNames
      };
      return enforceStepShapes(updated);
    });
  };

  const handleAddFormToStep = (stepIndex: number, formIdToAdd: string) => {
    setSteps(prev => {
      const updated = [...prev];
      const step = updated[stepIndex];
      const currentNames = step.formNames && step.formNames.length > 0
        ? step.formNames.filter(Boolean)
        : (step.formName ? [step.formName] : []);
      if (currentNames.includes(formIdToAdd)) return prev;

      const nextNames = [...currentNames, formIdToAdd];
      updated[stepIndex] = {
        ...step,
        producesForm: true,
        formName: nextNames[0],
        formNames: nextNames
      };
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
    handleAddFormToStep(stepIndex, newId);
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

  const fetchProcess = async (id: string) => {
    try {
      setLoading(true);
      // Fetch latest forms list, authoritative single process, and lean processes list in parallel
      const [formsRes, procRes, listRes] = await Promise.all([
        fetch('/api/forms?fields=list'),
        fetch(`/api/processes/${encodeURIComponent(id)}`),
        fetch('/api/processes?fields=list')
      ]);

      let formsList: any[] = [];
      if (formsRes.ok) {
        formsList = await formsRes.json();
        setAllForms(formsList);
      }

      const list: Process[] = listRes.ok ? await listRes.json() : [];
      let proc: Process | null = null;
      if (procRes.ok) {
        proc = await procRes.json();
      } else {
        proc = list.find(p => p.id === id) || null;
      }

      if (proc) {
        setTitle(proc.title);
        setDescription(proc.description);
        setVersion(proc.version);
        setStatus(proc.status || 'Active');
        setParentProcessId(proc.parentProcessId || proc.id);
        setProcessCode(proc.parentProcessId || proc.id);

        // Derive active roles: prune unused fallback 'Operator' and merge any step roles missing from proc.roles
        const stepRoles = Array.from(new Set(proc.steps?.map((s: any) => s.role).filter(Boolean) || []));
        let loadedRoles: string[] = [];
        if (proc.roles && Array.isArray(proc.roles) && proc.roles.length > 0) {
          loadedRoles = proc.roles.filter((r: string) => r !== 'Operator' || stepRoles.includes('Operator'));
        }
        if (loadedRoles.length === 0) {
          loadedRoles = stepRoles.length > 0 ? stepRoles : ['Operator'];
        } else {
          stepRoles.forEach((sr: string) => {
            if (!loadedRoles.includes(sr)) {
              loadedRoles.push(sr);
            }
          });
        }
        setRoles(loadedRoles);

        // Normalize legacy form names to formId linkage
        const { formsData: normalizedFormsData, steps: normalizedStepsList } = normalizeProcessFormsData(proc, formsList);

        const loadedSteps = enforceStepShapes(normalizedStepsList);
        setSteps(loadedSteps);
        const hasCustomLayout = loadedSteps.some(s => s.layoutX !== undefined);
        setBpmnViewMode(hasCustomLayout ? 'custom' : 'auto');

        setFormFields(proc.formFields || []);
        const loadedSop = (proc.sopSignoffs || {}) as SOPSignOffs & { reviewer?: SOPSignOff; authoriser?: SOPSignOff };
        setSopSignoffs({
          author: loadedSop.author || { name: '', title: '' },
          reviewers: loadedSop.reviewers || (loadedSop.reviewer ? [loadedSop.reviewer] : [{ name: '', title: '' }]),
          authorisers: loadedSop.authorisers || (loadedSop.authoriser ? [loadedSop.authoriser] : [{ name: '', title: '' }]),
          effectiveDate: loadedSop.effectiveDate || new Date().toISOString().split('T')[0]
        });
        setWorkflowFormsData(normalizedFormsData);

        // Convert sopSignoffs to flat rows for UI
        const loadedSop2 = (proc.sopSignoffs || {}) as SOPSignOffs & { reviewer?: SOPSignOff; authoriser?: SOPSignOff };
        const flatRows: Array<{role: string; name: string; title: string}> = [];
        if (loadedSop2.author?.name || loadedSop2.author?.title) {
          flatRows.push({ role: 'Author', name: loadedSop2.author.name || '', title: loadedSop2.author.title || '' });
        }
        (loadedSop2.reviewers || (loadedSop2.reviewer ? [loadedSop2.reviewer] : [])).forEach(r => {
          flatRows.push({ role: 'Reviewer', name: r.name || '', title: r.title || '' });
        });
        (loadedSop2.authorisers || (loadedSop2.authoriser ? [loadedSop2.authoriser] : [])).forEach(a => {
          flatRows.push({ role: 'Authoriser', name: a.name || '', title: a.title || '' });
        });
        if (flatRows.length === 0) {
          flatRows.push({ role: 'Author', name: '', title: '' }, { role: 'Reviewer', name: '', title: '' }, { role: 'Authoriser', name: '', title: '' });
        }
        setSignoffRows(flatRows);

        // Load sibling versions for the Versions tab
        const pid = proc.parentProcessId || proc.id;
        const siblings = list.filter(p => p.parentProcessId === pid || p.id === pid);
        siblings.sort((a, b) => {
          const timeA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
          const timeB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
          return timeB - timeA;
        });
        setAllVersions(siblings);
      } else {
        console.error(`Process with ID ${id} not found in the loaded list.`, list);
        alert(`Không tìm thấy quy trình với ID: ${id}. Bạn sẽ được chuyển hướng về Dashboard.`);
        onCancel();
      }
    } catch (err) {
      console.error(err);
      alert('Failed to load process data.');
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

  const handleSubmitForReview = async () => {
    if (!processId) return;
    if (!window.confirm('Submit this Draft for review? Status will change to Pending Review.')) return;
    try {
      setVersionActionLoading(true);
      const payload = { id: processId, title, description, version, roles, steps, formFields: formFields.filter(f => f.checkItem.trim() !== ''), sopSignoffs, workflowFormsData, status: 'Pending Review', parentProcessId: parentProcessId || undefined };
      const res = await fetch('/api/processes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) throw new Error('Failed to submit for review');
      setStatus('Pending Review');
      await fetchProcess(processId);
    } catch (err) {
      console.error(err);
      alert('Error submitting for review.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleActivateVersion = async () => {
    if (!processId) return;
    if (!sopSignoffs.effectiveDate) {
      alert('Please set an Effective Date in the Sign-off Setup before activating.');
      return;
    }
    if (!window.confirm('Activate this version? This will mark it as the active standard.')) return;
    try {
      setVersionActionLoading(true);
      const payload = { id: processId, title, description, version, roles, steps, formFields: formFields.filter(f => f.checkItem.trim() !== ''), sopSignoffs, workflowFormsData, status: 'Active', parentProcessId: parentProcessId || undefined };
      const res = await fetch('/api/processes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) throw new Error('Failed to activate');
      setStatus('Active');
      await fetchProcess(processId);
    } catch (err) {
      console.error(err);
      alert('Error activating version.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleCreateNewDraftEditor = async () => {
    if (!processId) return;
    try {
      setVersionActionLoading(true);
      const res = await fetch(`/api/processes/${processId}/new-version`, { method: 'POST' });
      if (!res.ok) throw new Error('Failed to create new draft version');
      const newDraft = await res.json();
      // Navigate directly into the new draft's editor (not back to prevPage)
      if (onOpenDraft) {
        onOpenDraft(newDraft.id);
      } else {
        onSaveSuccess(newDraft.id);
      }
    } catch (err) {
      console.error(err);
      alert('Error creating new draft version.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleRetireVersion = async () => {
    if (!processId) return;
    if (!window.confirm('Retire this version? It will be marked as Retired and no longer used.')) return;
    try {
      setVersionActionLoading(true);
      const payload = { id: processId, title, description, version, roles, steps, formFields: formFields.filter(f => f.checkItem.trim() !== ''), sopSignoffs, workflowFormsData, status: 'Retired', parentProcessId: parentProcessId || undefined };
      const res = await fetch('/api/processes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) throw new Error('Failed to retire');
      setStatus('Retired');
      await fetchProcess(processId);
    } catch (err) {
      console.error(err);
      alert('Error retiring version.');
    } finally {
      setVersionActionLoading(false);
    }
  };

  const handleReactivateVersion = async () => {
    if (!processId) return;
    if (!window.confirm('Reactivate this version? It will be marked as Active and set as the active standard.')) return;
    try {
      setVersionActionLoading(true);
      const payload = { id: processId, title, description, version, roles, steps, formFields: formFields.filter(f => f.checkItem.trim() !== ''), sopSignoffs, workflowFormsData, status: 'Active', parentProcessId: parentProcessId || undefined };
      const res = await fetch('/api/processes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) throw new Error('Failed to reactivate');
      setStatus('Active');
      await fetchProcess(processId);
    } catch (err) {
      console.error(err);
      alert('Error reactivating version.');
    } finally {
      setVersionActionLoading(false);
    }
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

  const handleAddFormField = () => {
    const newField: FormField = {
      id: 'field_' + Date.now() + Math.random().toString(36).substr(2, 5),
      checkItem: '',
      locationCode: '',
      targetRange: '',
      reactionProtocol: ''
    };
    setFormFields(prev => [...prev, newField]);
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

        const formLayouts: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }> = {};
        const forms = updatedStep.formNames && updatedStep.formNames.length > 0 
          ? updatedStep.formNames 
          : (updatedStep.formName ? [updatedStep.formName] : []);
        
        forms.forEach((formName, idx) => {
          const doRefId = `DataObjectRef_${updatedStep.id}_${idx}`;
          const doMatch = positions.find(pos => pos.id === doRefId);
          if (doMatch) {
            const assocId = `DataOutputAssoc_${updatedStep.id}_${idx}`;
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
            formLayouts[formName] = layoutItem;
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
    } catch (err) {
      console.error('Failed to reset layout:', err);
      alert('Failed to reset diagram layout.');
    } finally {
      setSavingBpmn(false);
    }
  };

  const handleSave = async (customFormsData?: Record<string, any>, isSilent: boolean = false) => {
    if (!title.trim()) {
      alert('Please enter a process title.');
      return;
    }

    const cleanCode = processCode.trim();
    if (!cleanCode) {
      alert('Please enter a process ID.');
      return;
    }
    const idRegex = /^[a-zA-Z0-9_-]+$/;
    if (!idRegex.test(cleanCode)) {
      alert('Process ID can only contain alphanumeric characters, underscores, and hyphens (no spaces, slashes, or special characters).');
      return;
    }

    // Uniqueness validation (check-id)
    const currentFamilyId = parentProcessId || processId;
    try {
      const checkRes = await fetch(`/api/processes/check-id?id=${encodeURIComponent(cleanCode)}${currentFamilyId ? '&exclude=' + encodeURIComponent(currentFamilyId) : ''}`);
      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (!checkData.available) {
          alert('Process ID already in use. Please choose a different one.');
          return;
        }
      }
    } catch (err) {
      console.error('Error checking ID uniqueness:', err);
    }

    // Filter out steps with empty actions
    // pendingStepsRef được set bởi handleUnlinkFormFromProcess để bypass race condition với state
    const stepsSource = pendingStepsRef.current ?? steps;
    pendingStepsRef.current = null; // clear sau mỗi lần đọc
    const filteredSteps = stepsSource.filter((s: ProcessStep) => s.action.trim() !== '');
    if (filteredSteps.length === 0) {
      alert('Please add at least one workflow step with an action.');
      return;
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

        const formLayouts: Record<string, { x: number; y: number; waypoints?: { x: number; y: number }[]; labelX?: number; labelY?: number; labelW?: number; labelH?: number }> = {};
        const forms = updatedStep.formNames && updatedStep.formNames.length > 0 
          ? updatedStep.formNames 
          : (updatedStep.formName ? [updatedStep.formName] : []);
        
        forms.forEach((formName, idx) => {
          const doRefId = `DataObjectRef_${updatedStep.id}_${idx}`;
          const doMatch = positions.find(pos => pos.id === doRefId);
          if (doMatch) {
            const assocId = `DataOutputAssoc_${updatedStep.id}_${idx}`;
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
            formLayouts[formName] = layoutItem;
          }
        });
        if (Object.keys(formLayouts).length > 0) {
          updatedStep.formLayouts = formLayouts;
        } else {
          delete updatedStep.formLayouts;
        }

        return updatedStep;
      });
      // Update steps state to match what we are saving
      setSteps(stepsToSave);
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
      setSaving(true);
      const res = await fetch('/api/processes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processPayload)
      });

      if (!res.ok) throw new Error('Failed to save');
      const saved = await res.json();
      if (!isSilent) {
        onSaveSuccess(saved.id);
      }
    } catch (err) {
      console.error(err);
      alert('Failed to save process. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (processId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchProcess(processId);
      fetchQuotaStatus();
    } else {
      // Initialize with default Start step and one form field
      setStatus('Draft');
      setParentProcessId('');
      setProcessCode('proc_' + Date.now());
      setVersion('1');
      const step1: ProcessStep = {
        id: 'step_start_' + Math.random().toString(36).substr(2, 5),
        role: 'Operator',
        action: 'Order received',
        bpmnShape: 'start-event'
      };
      setSteps([step1]);
      handleAddFormField();
      fetchQuotaStatus();
      fetchFormsList();

      if (initialFormToBuild) {
        (async () => {
          try {
            const res = await fetch(`/api/forms/${encodeURIComponent(initialFormToBuild)}`);
            if (res.ok) {
              const formRecord = await res.json();
              const layoutBlocks = typeof formRecord.layout_blocks === 'string'
                ? JSON.parse(formRecord.layout_blocks)
                : (formRecord.layout_blocks || []);
              
              setWorkflowFormsData({
                [initialFormToBuild]: {
                  formId: initialFormToBuild,
                  formTitle: formRecord.form_title || formRecord.form_name || initialFormToBuild,
                  version: formRecord.version || 'v0.1',
                  status: formRecord.status || 'DRAFT',
                  layoutBlocks
                }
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
              setSteps([step1, step2]);
            }
          } catch (err) {
            console.error('Error preloading unlinked form template:', err);
          }
        })();
      }
    }
  }, [processId]);

  useEffect(() => {
    if (activeTab === 'form') {
      fetchQuotaStatus();
    }
  }, [activeTab]);



  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem' }}>
        <p>Loading process editor...</p>
      </div>
    );
  }

  const workflowForms: string[] = [];
  steps.forEach(s => {
    if (s.bpmnShape === 'task' && s.producesForm) {
      const names = s.formNames && s.formNames.length > 0
        ? s.formNames.map((n: string) => n.trim()).filter(Boolean)
        : (s.formName ? [s.formName.trim()] : []);
      names.forEach((name: string) => {
        // Only match by form_id — no legacy name matching
        if (name && !workflowForms.includes(name)) {
          workflowForms.push(name);
        }
      });
    }
  });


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
      if (processId && processId !== 'unlinked') {
        await handleSave(updatedFormsData, true);
      }

      return true;
    } catch (err) {
      console.error('Failed to unlink form from process:', err);
      return false;
    }
  };

  return (
    <div>
      <div style={{ maxWidth: '1000px', margin: '0 auto' }}>

        {/* Tab Selection Row containing Actions */}
        <div style={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center', 
          borderBottom: '1px solid var(--neutral-border)', 
          marginBottom: '1.5rem', 
          flexWrap: 'wrap',
          gap: '0.5rem'
        }}>
          <div style={{ display: 'flex', gap: '0.25rem', marginBottom: '-1px', alignItems: 'center' }}>
            <button
              onClick={onCancel}
              className="btn btn-secondary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0.25rem',
                borderRadius: '50%',
                width: '28px',
                height: '28px',
                minWidth: '28px',
                background: 'transparent',
                border: '1px solid transparent',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                marginRight: '0.5rem',
                marginBottom: '4px',
                transition: 'background 0.15s, color 0.15s'
              }}
              onMouseEnter={e => {
                e.currentTarget.style.background = '#f1f5f9';
                e.currentTarget.style.color = 'var(--text-primary)';
                e.currentTarget.style.borderColor = '#e2e8f0';
              }}
              onMouseLeave={e => {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.color = 'var(--text-secondary)';
                e.currentTarget.style.borderColor = 'transparent';
              }}
              title="Cancel and Go Back"
            >
              <ArrowLeft size={14} />
            </button>
            {(['general', 'workflow', 'form'] as const).map((tab) => {
              const tabLabels: Record<string, string> = {
                general: 'General',
                workflow: `Workflow (${steps.length})`,
                form: `Form (${workflowForms.length})`
              };
              return (
                <button
                  key={tab}
                  onClick={() => handleTabChange(tab)}
                  className="btn btn-secondary"
                  style={{
                    borderBottom: activeTab === tab ? '2px solid var(--primary)' : '2px solid transparent',
                    borderRadius: '4px 4px 0 0',
                    background: activeTab === tab ? '#ffffff' : 'transparent',
                    boxShadow: 'none',
                    fontWeight: activeTab === tab ? 600 : 400,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.4rem 0.75rem',
                    fontSize: '0.82rem',
                    borderLeft: 'none',
                    borderRight: 'none',
                    borderTop: 'none'
                  }}
                >
                  {tabLabels[tab]}
                </button>
              );
            })}
          </div>

          {/* Compact Action Buttons on the right side of the Tab Row */}
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', paddingBottom: '0.3rem' }}>
            {processId && hasPermission('version_document') && !isReadOnly && (
              <button 
                className="btn btn-outline-danger btn-sm" 
                onClick={handleDeleteProcess} 
                disabled={saving}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.25rem 0.5rem', fontSize: '0.75rem', margin: 0 }}
                title="Delete this draft version"
              >
                <Trash2 size={13} />
                Delete
              </button>
            )}
            {!isReadOnly && (
              <button 
                className="btn btn-primary btn-sm" 
                onClick={handleSave} 
                disabled={saving}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.25rem 0.6rem', fontSize: '0.75rem', margin: 0 }}
              >
                <Save size={13} />
                {saving ? 'Saving...' : 'Save'}
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: GENERAL (UNIFIED PROFILE, STATUS & LIFECYCLE) */}
        {activeTab === 'general' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <fieldset style={{ border: 'none', padding: 0, margin: 0 }} disabled={isReadOnly}>
              <div className="paper-card" style={{ border: '1px solid var(--neutral-border)', borderRadius: '8px', padding: '1.25rem 1.5rem', background: '#ffffff', boxShadow: 'var(--shadow-sm)', marginBottom: 0 }}>
                {/* ID* (30%) & Title* (70%) */}
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 260px) 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>ID*</label>
                    <input
                      type="text"
                      placeholder="e.g. 3S-OEM"
                      value={processCode}
                      onChange={(e) => setProcessCode(e.target.value)}
                      disabled={status !== 'Draft' || isReadOnly}
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.85rem',
                        padding: '0.6rem 0.85rem',
                        borderRadius: 'var(--component-radius)',
                        border: '1px solid #d1d5db',
                        width: '100%',
                        boxSizing: 'border-box',
                        backgroundColor: (status !== 'Draft' || isReadOnly) ? '#f1f5f9' : '#ffffff'
                      }}
                    />
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Title*</label>
                    <input
                      type="text"
                      placeholder="e.g. Cleaning-in-Place (CIP) Fermentation Tank"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      style={{
                        fontSize: '0.95rem',
                        fontWeight: 600,
                        padding: '0.6rem 0.85rem',
                        borderRadius: 'var(--component-radius)',
                        border: '1px solid #d1d5db',
                        width: '100%',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Description</label>
                  <textarea
                    rows={3}
                    placeholder="Summarize the core goal of this workflow and when it should be executed..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.6rem 0.85rem',
                      fontFamily: 'inherit',
                      fontSize: '0.9rem',
                      background: '#ffffff',
                      border: '1px solid #d1d5db',
                      borderRadius: 'var(--component-radius)',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                    <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', margin: 0 }}>
                      Roles*
                    </label>
                {!isReadOnly && roles.length > 1 && (
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', userSelect: 'none' }}>
                    Kéo thả để sắp xếp thứ tự swimlane
                  </span>
                )}
              </div>
              <div 
                style={{ 
                  display: 'flex', 
                  flexWrap: 'wrap', 
                  alignItems: 'center', 
                  gap: '0.4rem', 
                  padding: '0.4rem 0.5rem', 
                  border: roleError ? '1px solid #ef4444' : '1px solid var(--neutral-border)', 
                  borderRadius: 'var(--component-radius)', 
                  minHeight: '42px', 
                  background: '#ffffff',
                  boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.02)',
                  transition: 'border-color 0.15s ease'
                }}
              >
                {roles.map((role, idx) => {
                  const isEditing = editingRoleIndex === idx;
                  if (isEditing) {
                    return (
                      <div
                        key={idx}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          backgroundColor: 'var(--primary-bg, #f0fdfa)',
                          border: '1.5px solid var(--primary)',
                          borderRadius: '4px',
                          padding: '0.15rem 0.4rem',
                          gap: '0.3rem'
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingRoleText}
                          onChange={(e) => {
                            setEditingRoleText(e.target.value);
                            setRoleError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCommitRenameRole(idx);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRenameRole();
                            }
                          }}
                          onBlur={() => handleCommitRenameRole(idx)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            outline: 'none',
                            fontSize: '0.8rem',
                            fontWeight: 600,
                            color: 'var(--text-primary)',
                            width: `${Math.max(editingRoleText.length * 8 + 16, 50)}px`,
                            maxWidth: '180px',
                            padding: 0
                          }}
                        />
                      </div>
                    );
                  }

                  const isDragging = draggedRoleIndex === idx;
                  const isDragOver = dragOverRoleIndex === idx && draggedRoleIndex !== idx;

                  return (
                    <span 
                      key={role} 
                      className="badge" 
                      draggable={!isReadOnly && editingRoleIndex === null}
                      onDragStart={(e) => {
                        if (isReadOnly || editingRoleIndex !== null) return;
                        setDraggedRoleIndex(idx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(idx));
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverRoleIndex !== idx) {
                          setDragOverRoleIndex(idx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverRoleIndex === idx) {
                          setDragOverRoleIndex(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedRoleIndex !== null && draggedRoleIndex !== idx) {
                          handleReorderRoles(draggedRoleIndex, idx);
                        }
                        setDraggedRoleIndex(null);
                        setDragOverRoleIndex(null);
                      }}
                      onDragEnd={() => {
                        setDraggedRoleIndex(null);
                        setDragOverRoleIndex(null);
                      }}
                      title={!isReadOnly ? "Kéo thả để đổi thứ tự swimlane | Nhấp để đổi tên" : undefined}
                      style={{ 
                        backgroundColor: isDragOver ? '#0f766e' : 'var(--primary)', 
                        color: '#ffffff', 
                        padding: '0.25rem 0.5rem', 
                        display: 'inline-flex', 
                        alignItems: 'center', 
                        gap: '0.3rem',
                        textTransform: 'none',
                        fontWeight: 500,
                        fontSize: '0.8rem',
                        borderRadius: '4px',
                        boxShadow: isDragOver ? '0 0 0 2px #0d9488' : '0 1px 2px rgba(0,0,0,0.05)',
                        opacity: isDragging ? 0.45 : 1,
                        cursor: !isReadOnly ? 'grab' : 'default',
                        userSelect: 'none',
                        transition: 'opacity 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease'
                      }}
                    >
                      {!isReadOnly && (
                        <span 
                          style={{ 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            opacity: 0.65, 
                            cursor: 'grab',
                            pointerEvents: 'none' 
                          }}
                        >
                          <GripVertical size={12} />
                        </span>
                      )}
                      <span 
                        onClick={() => !isReadOnly && handleStartRenameRole(role, idx)}
                        style={{ cursor: !isReadOnly ? 'pointer' : 'default' }}
                      >
                        {role}
                      </span>
                      {!isReadOnly && (
                        <button 
                          type="button" 
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => handleStartRenameRole(role, idx)}
                          title="Đổi tên vai trò"
                          style={{ 
                            border: 'none', 
                            background: 'transparent', 
                            color: 'rgba(255, 255, 255, 0.75)', 
                            cursor: 'pointer', 
                            padding: 0,
                            display: 'flex',
                            alignItems: 'center'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = '#ffffff'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'rgba(255, 255, 255, 0.75)'; }}
                        >
                          <Edit2 size={11} />
                        </button>
                      )}
                      {!isReadOnly && (
                        <button 
                          type="button" 
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => handleDeleteRole(role)}
                          title="Xóa vai trò"
                          style={{ 
                            border: 'none', 
                            background: 'transparent', 
                            color: 'rgba(255, 255, 255, 0.75)', 
                            cursor: 'pointer', 
                            padding: 0,
                            lineHeight: 1,
                            fontSize: '0.9rem',
                            display: 'flex',
                            alignItems: 'center'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = '#ffffff'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'rgba(255, 255, 255, 0.75)'; }}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}

                {!isReadOnly && (
                  <input
                    type="text"
                    placeholder={roles.length === 0 ? "Nhập tên vai trò và nhấn Enter..." : "+ Thêm vai trò (nhấn Enter)..."}
                    value={newRoleInput}
                    onChange={(e) => {
                      setNewRoleInput(e.target.value);
                      setRoleError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        handleAddRole();
                      }
                    }}
                    style={{
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      padding: '0.2rem 0.4rem',
                      fontSize: '0.825rem',
                      flex: '1 1 140px',
                      minWidth: '120px',
                      color: 'var(--text-primary)'
                    }}
                  />
                )}
              </div>

              {roleError && (
                <div style={{ color: '#ef4444', fontSize: '0.75rem', marginTop: '0.35rem', fontWeight: 500 }}>
                  {roleError}
                </div>
              )}
            </div>


              </div>
            </fieldset>

            {/* Section A: Version Card + Lifecycle Actions */}             {/* Gộp toàn bộ thành một Toolbar ngang duy nhất */}
             <div style={{
               display: 'flex',
               justifyContent: 'space-between',
               alignItems: 'center',
               padding: '0.65rem 1rem',
               background: '#f8fafc',
               border: '1px solid var(--neutral-border)',
               borderRadius: '8px',
               gap: '1rem',
               flexWrap: 'wrap'
             }}>
               {/* Bên trái: Các trường nhập liệu nhanh (Version & Effective Date) */}
               <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                 {/* Phiên bản */}
                 {(status === 'Draft' || status === 'Pending Review') ? (
                   <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                     <span style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>V</span>
                     <input 
                       type="number" 
                       min="0"
                       value={major} 
                       onChange={(e) => setVersion(`v${parseInt(e.target.value, 10) || 0}.${minor}`)} 
                       style={{ 
                         width: '40px', 
                         padding: '0.15rem 0.25rem', 
                         fontSize: '0.8rem', 
                         border: '1px solid var(--neutral-border)', 
                         borderRadius: '4px',
                         textAlign: 'center',
                         fontWeight: 700
                       }} 
                     />
                     <span style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>.</span>
                     <input 
                       type="number" 
                       min="0"
                       value={minor} 
                       onChange={(e) => setVersion(`v${major}.${parseInt(e.target.value, 10) || 0}`)} 
                       style={{ 
                         width: '40px', 
                         padding: '0.15rem 0.25rem', 
                         fontSize: '0.8rem', 
                         border: '1px solid var(--neutral-border)', 
                         borderRadius: '4px',
                         textAlign: 'center',
                         fontWeight: 700
                       }} 
                     />
                   </div>
                 ) : (
                    <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-primary)' }}>
                      {/^[vV]/.test(version || '') ? 'V' + (version || '').trim().slice(1) : 'V' + (version || '').trim()}
                    </span>
                 )}

                 {/* Ngày hiệu lực */}
                 {(status === 'Draft' || status === 'Pending Review') ? (
                   <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', borderLeft: '1px solid #e2e8f0', paddingLeft: '1rem' }}>
                     <DateInput
                       value={sopSignoffs.effectiveDate || ''}
                       onChange={(iso) => setSopSignoffs(prev => ({ ...prev, effectiveDate: iso }))}
                       style={{
                         padding: '0.15rem 0.25rem',
                         fontSize: '0.8rem',
                         border: 'none',
                         background: 'transparent',
                         outline: 'none',
                         color: 'var(--text-primary)',
                         width: '132px'
                       }}
                     />
                   </div>
                 ) : (
                   sopSignoffs.effectiveDate && (
                     <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', borderLeft: '1px solid #e2e8f0', paddingLeft: '1rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                       <Calendar size={12} />
                       Effective: <strong style={{ color: 'var(--text-secondary)' }}>{formatDateBySetting(sopSignoffs.effectiveDate, dateFormat)}</strong>
                     </span>
                   )
                 )}
               </div>

               {/* Bên phải: Luồng trạng thái tích hợp các hành động nhỏ gọn */}
               <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                 {/* DRAFT */}
                 <span style={{
                   padding: '0.2rem 0.45rem',
                   borderRadius: '4px',
                   fontWeight: 700,
                   fontSize: '0.68rem',
                   textTransform: 'uppercase',
                   background: status === 'Draft' ? '#fffbeb' : '#f1f5f9',
                   color: status === 'Draft' ? '#b45309' : '#94a3b8',
                   border: status === 'Draft' ? '1px solid #fde68a' : '1px solid #e2e8f0',
                   letterSpacing: '0.5px'
                 }}>
                   Draft
                 </span>

                 <span style={{ color: '#94a3b8', display: 'flex', alignItems: 'center' }}>
                   {status === 'Draft' ? (
                     <button
                       className="btn btn-primary btn-sm hover-card-bg"
                       onClick={handleSubmitForReview}
                       disabled={versionActionLoading}
                       style={{
                         padding: '0.2rem 0.5rem',
                         fontSize: '0.68rem',
                         margin: '0 0.25rem',
                         display: 'inline-flex',
                         alignItems: 'center',
                         gap: '0.2rem',
                         background: 'var(--primary)',
                         border: '1px solid var(--primary)',
                         color: '#ffffff',
                         borderRadius: '4px',
                         boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                         fontWeight: 700,
                         textTransform: 'uppercase',
                         letterSpacing: '0.5px'
                       }}
                     >
                       Submit →
                     </button>
                   ) : (
                     '→'
                   )}
                 </span>

                 {/* PENDING REVIEW */}
                 <span style={{
                   padding: '0.2rem 0.45rem',
                   borderRadius: '4px',
                   fontWeight: 700,
                   fontSize: '0.68rem',
                   textTransform: 'uppercase',
                   background: status === 'Pending Review' ? '#eff6ff' : '#f1f5f9',
                   color: status === 'Pending Review' ? '#1d4ed8' : '#94a3b8',
                   border: status === 'Pending Review' ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
                   letterSpacing: '0.5px'
                 }}>
                   Review
                 </span>

                 <span style={{ color: '#94a3b8', display: 'flex', alignItems: 'center' }}>
                   {(status === 'Draft' || status === 'Pending Review') ? (
                     <button
                       className="btn btn-primary btn-sm hover-card-bg"
                       onClick={handleActivateVersion}
                       disabled={versionActionLoading}
                       style={{
                         padding: '0.2rem 0.5rem',
                         fontSize: '0.68rem',
                         margin: '0 0.25rem',
                         display: 'inline-flex',
                         alignItems: 'center',
                         gap: '0.2rem',
                         background: 'var(--primary)',
                         border: '1px solid var(--primary)',
                         color: '#ffffff',
                         borderRadius: '4px',
                         boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                         fontWeight: 700,
                         textTransform: 'uppercase',
                         letterSpacing: '0.5px'
                       }}
                     >
                       Activate →
                     </button>
                   ) : (
                     '→'
                   )}
                 </span>

                 {/* ACTIVE */}
                 <span style={{
                   padding: '0.2rem 0.45rem',
                   borderRadius: '4px',
                   fontWeight: 700,
                   fontSize: '0.68rem',
                   textTransform: 'uppercase',
                   background: status === 'Active' ? '#ecfdf5' : '#f1f5f9',
                   color: status === 'Active' ? '#047857' : '#94a3b8',
                   border: status === 'Active' ? '1px solid #a7f3d0' : '1px solid #e2e8f0',
                   letterSpacing: '0.5px'
                 }}>
                   Active
                 </span>

                 <span style={{ color: '#94a3b8' }}>→</span>

                 {/* RETIRED */}
                 <span style={{
                   padding: '0.2rem 0.45rem',
                   borderRadius: '4px',
                   fontWeight: 700,
                   fontSize: '0.68rem',
                   textTransform: 'uppercase',
                   background: status === 'Retired' ? '#fef2f2' : '#f1f5f9',
                   color: status === 'Retired' ? '#b91c1c' : '#94a3b8',
                   border: status === 'Retired' ? '1px solid #fecaca' : '1px solid #e2e8f0',
                   letterSpacing: '0.5px'
                 }}>
                   Retired
                 </span>

                 {/* Các nút hành động đặc biệt ở cuối nếu cần (New Version/Retire) */}
                 {processId && (
                   <div style={{ display: 'flex', gap: '0.35rem', borderLeft: '1px solid #e2e8f0', paddingLeft: '0.5rem', marginLeft: '0.25rem' }}>
                     {(status === 'Active' || status === 'Pending Review') && (
                       <button
                         className="btn btn-secondary btn-sm"
                         onClick={handleCreateNewDraftEditor}
                         disabled={versionActionLoading}
                       style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', padding: '0.2rem 0.45rem', fontSize: '0.68rem', margin: 0, textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}
                       >
                         <Plus size={11} /> New Draft
                       </button>
                     )}
                     {status === 'Retired' && (
                       <button
                         type="button"
                         className="btn btn-outline-success btn-sm"
                         onClick={handleReactivateVersion}
                         disabled={versionActionLoading}
                         style={{ 
                           display: 'inline-flex', 
                           alignItems: 'center', 
                           gap: '0.25rem', 
                           padding: '0.2rem 0.45rem', 
                           fontSize: '0.68rem', 
                           margin: 0, 
                           textTransform: 'uppercase', 
                           fontWeight: 700, 
                           letterSpacing: '0.5px',
                           color: '#16a34a',
                           borderColor: '#bbf7d0',
                           background: '#f0fdf4'
                         }}
                       >
                         <RotateCcw size={11} /> Reactivate
                       </button>
                     )}
                     {status === 'Active' && (
                       <button
                         className="btn btn-outline-danger btn-sm"
                         onClick={handleRetireVersion}
                         disabled={versionActionLoading}
                         style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', padding: '0.2rem 0.45rem', fontSize: '0.68rem', margin: 0, textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}
                       >
                         <XCircle size={11} /> Retire
                       </button>
                     )}
                   </div>
                 )}
               </div>
             </div>

            {/* Section B+C: Sign-off Setup + Version History */}
            <div style={{
              backgroundColor: 'var(--neutral-card)',
              border: '1px solid var(--neutral-border)',
              borderRadius: '8px',
              padding: '1.25rem 1.5rem',
              boxShadow: 'var(--shadow-sm)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.65rem' }}>
                <Shield size={13} style={{ color: 'var(--primary)' }} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-secondary)' }}>Sign-off Setup</span>
              </div>

              <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '0.5rem' }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left', paddingBottom: '0.35rem', fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', width: '22%' }}>Role</th>
                      <th style={{ textAlign: 'left', paddingBottom: '0.35rem', fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', width: '35%', paddingLeft: '0.4rem' }}>Name</th>
                      <th style={{ textAlign: 'left', paddingBottom: '0.35rem', fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', paddingLeft: '0.4rem' }}>Work Title</th>
                      <th style={{ width: '30px' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                  {signoffRows.map((row, idx) => (
                    <tr key={idx} style={{ borderTop: idx === 0 ? 'none' : '1px solid rgba(0,0,0,0.05)' }}>
                      <td style={{ padding: '0.25rem 0', verticalAlign: 'middle' }}>
                        <input
                          type="text"
                          placeholder="e.g. Author"
                          value={row.role}
                          onChange={(e) => {
                            const next = [...signoffRows];
                            next[idx] = { ...next[idx], role: e.target.value };
                            setSignoffRows(next);
                          }}
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.8rem', margin: 0, width: '100%', background: '#ffffff', fontWeight: 600 }}
                        />
                      </td>
                      <td style={{ padding: '0.25rem 0.35rem', verticalAlign: 'middle' }}>
                        <input
                          type="text"
                          placeholder="Full name"
                          value={row.name}
                          onChange={(e) => {
                            const next = [...signoffRows];
                            next[idx] = { ...next[idx], name: e.target.value };
                            setSignoffRows(next);
                          }}
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.8rem', margin: 0, width: '100%' }}
                        />
                      </td>
                      <td style={{ padding: '0.25rem 0.35rem', verticalAlign: 'middle' }}>
                        <input
                          type="text"
                          placeholder="Work title"
                          value={row.title}
                          onChange={(e) => {
                            const next = [...signoffRows];
                            next[idx] = { ...next[idx], title: e.target.value };
                            setSignoffRows(next);
                          }}
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.8rem', margin: 0, width: '100%' }}
                        />
                      </td>
                      <td style={{ width: '30px', padding: '0.25rem 0 0.25rem 0.3rem', textAlign: 'center', verticalAlign: 'middle' }}>
                        {signoffRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSignoffRows(prev => prev.filter((_, i) => i !== idx))}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '0.15rem', display: 'flex', alignItems: 'center', borderRadius: '4px' }}
                            title="Remove row"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  </tbody>
                </table>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSignoffRows(prev => [...prev, { role: '', name: '', title: '' }])}
                style={{ padding: '0.2rem 0.6rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
              >
                <Plus size={12} /> Add Row
              </button>

              {/* Divider */}
              <div style={{ borderTop: '1px solid var(--neutral-border)', margin: '0.85rem 0 0.7rem' }} />

              {/* Version History — inline */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.55rem' }}>
                <GitBranch size={13} style={{ color: '#94a3b8' }} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-secondary)' }}>Version History</span>
              </div>

              {/* Version History list */}
              {allVersions.length === 0 ? (
                <div style={{ padding: '0.65rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem', border: '1px dashed var(--neutral-border)', borderRadius: '5px' }}>
                  No version history available.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                  {allVersions.map((v) => {
                    const vStatus = v.status || 'Active';
                    const isCurrent = v.id === processId;
                    const vColors = {
                         'Draft': { bg: '#f3f4f6', text: '#4b5563', border: '#d1d5db' },
                      'Pending Review': { bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
                      'Active': { bg: '#d1fae5', text: '#065f46', border: '#6ee7b7' },
                      'Retired': { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5' },
                      'Superseded': { bg: '#e5e7eb', text: '#374151', border: '#d1d5db' },
                    }[vStatus] || { bg: '#e5e7eb', text: '#4b5563', border: '#cbd5e1' };
                    return (
                      <div
                        key={v.id}
                        onClick={!isCurrent ? () => onOpenDraft ? onOpenDraft(v.id) : onSaveSuccess(v.id) : undefined}
                        style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          padding: '0.4rem 0.7rem',
                          background: isCurrent ? '#f0fdfa' : '#f9fafb',
                          borderRadius: '5px',
                          border: isCurrent ? '1px solid #99f6e4' : '1px solid var(--neutral-border)',
                          fontSize: '0.78rem',
                          cursor: isCurrent ? 'default' : 'pointer',
                          transition: 'background 0.15s, border-color 0.15s',
                        }}
                        onMouseEnter={e => { if (!isCurrent) { e.currentTarget.style.background = '#e0f2fe'; e.currentTarget.style.borderColor = '#7dd3fc'; } }}
                        onMouseLeave={e => { if (!isCurrent) { e.currentTarget.style.background = '#f9fafb'; e.currentTarget.style.borderColor = 'var(--neutral-border)'; } }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flex: 1, minWidth: 0 }}>
                          <span style={{ fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                            {/^[vV]/.test(v.version || '') ? 'V' + (v.version || '').trim().slice(1) : 'V' + (v.version || '').trim()}
                          </span>

                          <span className="badge" style={{ backgroundColor: vColors.bg, color: vColors.text, border: `1px solid ${vColors.border}`, fontSize: '0.65rem', padding: '0.05rem 0.35rem', textTransform: 'uppercase', fontWeight: 700 }}>{vStatus}</span>
                           {v.sopSignoffs?.effectiveDate ? (
                            <span style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '0.2rem' }} title="Effective Date">
                              <Calendar size={11} /> {formatDMY(v.sopSignoffs.effectiveDate)}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              Updated: {formatDMY(v.lastUpdated)}
                            </span>
                          )}
                        </div>
                        {!isCurrent && (
                          <span style={{ color: '#94a3b8', fontSize: '0.75rem', marginLeft: '0.5rem', flexShrink: 0 }}>→</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: WORKFLOW BUILDER */}
        {activeTab === 'workflow' && (
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }} disabled={isReadOnly}>
            <div>
            <div style={{ marginBottom: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Process Flowchart
                </span>
                {processId ? (
                  <div style={{ display: 'flex', gap: '0.25rem', background: '#f1f5f9', padding: '2px', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                    <button
                      type="button"
                      onClick={() => {
                        if (bpmnViewMode === 'custom') {
                          handleResetBpmnPositions();
                        } else {
                          setBpmnViewMode('auto');
                        }
                      }}
                      className={`btn btn-sm ${bpmnViewMode === 'auto' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ margin: 0, padding: '4px 8px', fontSize: '0.75rem', border: 'none', boxShadow: bpmnViewMode === 'auto' ? undefined : 'none', background: bpmnViewMode === 'auto' ? undefined : 'transparent' }}
                    >
                      Auto-Layout
                    </button>
                    <button
                      type="button"
                      onClick={() => setBpmnViewMode('custom')}
                      className={`btn btn-sm ${bpmnViewMode === 'custom' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ margin: 0, padding: '4px 8px', fontSize: '0.75rem', border: 'none', boxShadow: bpmnViewMode === 'custom' ? undefined : 'none', background: bpmnViewMode === 'custom' ? undefined : 'transparent' }}
                    >
                      Custom Layout
                    </button>
                  </div>
                ) : (
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                    (Save process first to enable custom layout designer)
                  </span>
                )}
              </div>

              {bpmnViewMode === 'custom' && processId && !isReadOnly ? (
                <div>
                  <BpmnModelerComponent
                    ref={modelerRef}
                    xml={debouncedXml}
                    onSavePositions={handleSaveBpmnPositions}
                    onReset={handleResetBpmnPositions}
                    isSaving={savingBpmn}
                    processName={title}
                  />
                </div>
              ) : (
                <div>
                   <BpmnViewerComponent xml={debouncedXml} processName={title} />
                </div>
              )}
            </div>

            <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
              Define sequential actions. Each step generates a swimlane block representing task handoffs.
            </p>
            {/* Header Row */}
            <div style={{ 
              display: 'grid', 
              gridTemplateColumns: '55px 1fr 170px 175px 240px 45px', 
              background: '#f8fafc', 
              border: '1px solid #cbd5e1',
              borderRadius: '6px', 
              padding: '0.6rem 0.75rem',
              alignItems: 'center',
              fontWeight: 600,
              fontSize: '0.75rem',
              color: 'var(--text-secondary)',
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              marginBottom: '0.5rem',
              gap: '0.5rem'
            }}>
              <div>#</div>
              <div>Action Command*</div>
              <div>Responsible Role</div>
              <div>Shape & Color</div>
              <div>Connects to</div>
              <div style={{ textAlign: 'center' }}>Act</div>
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
                    {/* Individual Step Card */}
                    <div 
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
                        border: '1px solid #cbd5e1',
                        borderLeft: `4px solid ${borderLeftColor}`,
                        borderTop: dragOverStepIndex === index ? '2.5px solid var(--primary)' : '1px solid #cbd5e1',
                        borderRadius: '6px',
                        background: step.color || '#ffffff',
                        marginBottom: '0.5rem',
                        overflow: 'visible',
                        opacity: draggedStepIndex === index ? 0.35 : 1,
                        transform: dragOverStepIndex === index ? 'translateY(1px)' : 'none',
                        boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
                        position: 'relative'
                      }}
                    >
                      {/* Main Row */}
                      <div style={{ 
                        display: 'grid', 
                        gridTemplateColumns: '55px 1fr 170px 175px 240px 45px', 
                        padding: '0.4rem 0.75rem',
                        alignItems: 'center',
                        background: 'transparent',
                        gap: '0.5rem'
                      }} className="step-table-row">
                        {/* Step Number & Drag Handle */}
                        <div 
                          style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '0.2rem', 
                            fontWeight: 600, 
                            color: 'var(--text-muted)', 
                            fontSize: '0.85rem',
                            cursor: !isReadOnly ? 'grab' : 'default',
                            userSelect: 'none'
                          }}
                          title={!isReadOnly ? "Kéo để sắp xếp lại vị trí" : undefined}
                        >
                          {!isReadOnly && <GripVertical size={13} style={{ color: '#94a3b8', flexShrink: 0 }} />}
                          <span>#{index + 1}</span>
                        </div>

                        {/* Action Command Input */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                          <input
                            type="text"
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
                              padding: '0.35rem 0.5rem', 
                              fontSize: '0.9rem', 
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                              borderRadius: '4px',
                              border: '1px solid var(--neutral-border)',
                              margin: 0
                            }}
                          />
                          {/* Form Chips inside the Action column, rendered inline right below it */}
                          {hasFormOption && (() => {
                            const currentFormNames = step.formNames && step.formNames.length > 0 
                              ? step.formNames.filter(Boolean)
                              : (step.formName ? [step.formName] : []);

                            return (
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.3rem', width: '100%', marginTop: '3px' }}>
                                {step.producesForm && currentFormNames.map((fId) => {
                                  const formData: any = workflowFormsData[fId] || allForms.find(f => f.form_id === fId);
                                  const title = formData?.formTitle || formData?.form_title || fId;
                                  return (
                                    <span
                                      key={fId}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.25rem',
                                        backgroundColor: '#f0fdfa',
                                        border: '1px solid #99f6e4',
                                        borderRadius: '4px',
                                        padding: '1px 5px',
                                        fontSize: '0.725rem',
                                        color: '#0f766e',
                                        lineHeight: 1.2
                                      }}
                                    >
                                      <FileText size={11} style={{ color: '#0d9488', flexShrink: 0 }} />
                                      <span
                                        onClick={() => handleOpenFormBuilder(fId)}
                                        title={`${fId} - ${title}\n(Nhấp để mở Form Designer)`}
                                        style={{ cursor: 'pointer', fontWeight: 600, textDecoration: 'underline', textDecorationColor: '#99f6e4' }}
                                      >
                                        {fId}
                                      </span>
                                      {!isReadOnly && (
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveFormFromStep(index, fId)}
                                          title="Hủy liên kết biểu mẫu này"
                                          style={{
                                            border: 'none',
                                            background: 'transparent',
                                            padding: 0,
                                            color: '#0d9488',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            marginLeft: '2px'
                                          }}
                                          onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; }}
                                          onMouseLeave={(e) => { e.currentTarget.style.color = '#0d9488'; }}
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
                                    onClick={() => setStepFormPickerIndex(index)}
                                    title="Liên kết biểu mẫu với bước này"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '0.2rem',
                                      padding: '1px 5px',
                                      fontSize: '0.7rem',
                                      fontWeight: 500,
                                      background: '#ffffff',
                                      border: '1px dashed #cbd5e1',
                                      borderRadius: '4px',
                                      color: 'var(--text-secondary)',
                                      cursor: 'pointer',
                                      lineHeight: 1.2
                                    }}
                                    onMouseEnter={(e) => {
                                      e.currentTarget.style.borderColor = 'var(--primary)';
                                      e.currentTarget.style.color = 'var(--primary)';
                                    }}
                                    onMouseLeave={(e) => {
                                      e.currentTarget.style.borderColor = '#cbd5e1';
                                      e.currentTarget.style.color = 'var(--text-secondary)';
                                    }}
                                  >
                                    <Plus size={11} /> Form
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Responsible Role Select */}
                        <div>
                          <select
                            value={step.role}
                            onChange={(e) => handleStepChange(index, 'role', e.target.value)}
                            style={{ padding: '0.35rem 1.5rem 0.35rem 0.5rem', fontSize: '0.85rem', width: '100%', margin: 0 }}
                          >
                            {(roles.includes(step.role) ? roles : [...roles, step.role].filter(Boolean)).map(r => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        </div>

                        {/* BPMN Shape & Minimalist Color Swatch */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', position: 'relative' }}>
                          {index === 0 ? (
                            <div style={{ flex: 1, padding: '0.35rem 0.5rem', background: '#f1f5f9', border: '1px solid var(--neutral-border)', borderRadius: '4px', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                              Start
                            </div>
                          ) : (
                            <select
                              value={step.bpmnShape || 'task'}
                              onChange={(e) => {
                                const newShape = e.target.value as ProcessStep['bpmnShape'];
                                handleStepChange(index, 'bpmnShape', newShape);
                                if (newShape !== 'task' && newShape !== 'subprocess') {
                                  handleStepChange(index, 'color', undefined);
                                }
                              }}
                              style={{ padding: '0.35rem 1.25rem 0.35rem 0.5rem', fontSize: '0.85rem', flex: 1, margin: 0 }}
                            >
                              <option value="task">Task</option>
                              <option value="subprocess">Quy trình con (Subprocess)</option>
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
                                disabled={isReadOnly}
                                onClick={() => {
                                  setOpenColorPickerIndex(openColorPickerIndex === index ? null : index);
                                  setOpenConnectPickerIndex(null);
                                }}
                                title="Đổi màu nền task"
                                style={{
                                  width: '18px',
                                  height: '18px',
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
                                        background: '#ffffff',
                                        border: '1px solid #cbd5e1',
                                        borderRadius: '4px',
                                        padding: '1px 5px',
                                        fontSize: '0.725rem',
                                        color: 'var(--text-primary)',
                                        fontWeight: 500,
                                        lineHeight: 1.2,
                                        boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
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
                                            marginLeft: '2px'
                                          }}
                                          onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; }}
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
                                      onClick={() => {
                                        setOpenConnectPickerIndex(openConnectPickerIndex === index ? null : index);
                                        setOpenColorPickerIndex(null);
                                      }}
                                      title="Nối thêm bước kế tiếp"
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '20px',
                                        height: '20px',
                                        borderRadius: '4px',
                                        border: '1px dashed #cbd5e1',
                                        background: '#ffffff',
                                        color: 'var(--text-secondary)',
                                        cursor: 'pointer',
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        lineHeight: 1
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.borderColor = 'var(--primary)';
                                        e.currentTarget.style.color = 'var(--primary)';
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.borderColor = '#cbd5e1';
                                        e.currentTarget.style.color = 'var(--text-secondary)';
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
                              className="step-delete-btn"
                              style={{ padding: '0.25rem 0.35rem', margin: 0, cursor: 'pointer' }}
                              onClick={() => handleRemoveStep(index)}
                              title="Xóa bước này"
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

            {/* Add Step Button */}
            {!isReadOnly && (
              <button 
                type="button"
                className="btn btn-secondary" 
                style={{ width: '100%', marginTop: '0.25rem', display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'center', border: '1px dashed #cbd5e1', boxShadow: 'none', background: '#ffffff' }} 
                onClick={handleAddStep}
              >
                <Plus size={14} /> Add step
              </button>
            )}
          </div>
          </fieldset>
        )}

        {/* TAB 3: FORM */}
        {activeTab === 'form' && (
          <div style={{
            backgroundColor: 'var(--neutral-card)',
            border: '1px solid var(--neutral-border)',
            borderRadius: 'var(--card-radius)',
            padding: '1.25rem 1.5rem',
            boxShadow: 'var(--shadow-md)',
            position: 'relative',
            overflow: 'hidden',
            borderTop: '3px solid var(--primary)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem'
          }}>

            {workflowForms.length === 0 ? (
              <div style={{ padding: '2.5rem', border: '1px dashed var(--neutral-border)', borderRadius: '8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.9rem', background: '#fafafa' }}>
                No output forms are currently declared in the workflow.
                <p style={{ fontSize: '0.8rem', marginTop: '0.5rem', marginBottom: 0 }}>
                  To declare a form, go to the <strong>Workflow</strong> tab, select a Task step, and check "Produces Form".
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                {workflowForms.map((formId) => {
                  const formData = workflowFormsData[formId];
                  // Form versioning is independent: always show the latest version of the linked form_id
                  const liveForm = allForms
                    .filter(f => f.form_id === formId)
                    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
                  const activeVersion = liveForm ? liveForm.version : (formData?.version || '');
                  const activeStatus = liveForm ? liveForm.status : (formData?.status || 'DRAFT');
                  
                  const displayName = formData?.formTitle || (liveForm?.form_title || liveForm?.form_name) || formId;

                  let normalizedVersion = '';
                  if (formId) {
                    const rawVersion = (activeVersion || '').trim();
                    normalizedVersion = rawVersion;
                    const dateRegex = /(\d{4})-(\d{2})-(\d{2})/;
                    const dateMatch = normalizedVersion.match(dateRegex);
                    if (dateMatch) {
                      const [_, yyyy, mm, dd] = dateMatch;
                      normalizedVersion = normalizedVersion.replace(/\s*\([^)]*\)/g, '').replace(dateRegex, '').trim();
                      normalizedVersion = `${normalizedVersion}-${dd}.${mm}.${yyyy}`;
                    }
                    if (normalizedVersion.startsWith('v')) {
                      normalizedVersion = 'V' + normalizedVersion.slice(1);
                    }
                  }

                  return (
                    <div 
                      key={formId} 
                      style={{ 
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '0.65rem 0.85rem', 
                        background: '#f8fafc', 
                        border: '1px solid var(--neutral-border)', 
                        borderRadius: '6px',
                        gap: '1rem',
                        flexWrap: 'wrap'
                      }}
                    >
                      {/* Left: Form ID badge + Form Name + Version status */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, minWidth: '220px' }}>
                        <span style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          color: '#0369a1',
                          background: '#e0f2fe',
                          border: '1px solid #bae6fd',
                          padding: '0.1rem 0.4rem',
                          borderRadius: '3px',
                          fontFamily: 'monospace',
                          whiteSpace: 'nowrap',
                          flexShrink: 0
                        }}>{formId}</span>
                        <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.88rem' }}>{displayName}</span>
                        {(() => {
                          const isFormActive = formId && activeStatus === 'ACTIVE';
                          const displayVersion = normalizedVersion.replace(/\s*\(draft\)/gi, '').trim();
                          
                          if (formId) {
                            return (
                              <span style={{ 
                                fontSize: '0.72rem', 
                                color: isFormActive ? '#047857' : '#b45309', 
                                background: isFormActive ? '#ecfdf5' : '#fffbeb', 
                                border: isFormActive ? '1px solid #a7f3d0' : '1px solid #fde68a', 
                                padding: '0.05rem 0.35rem', 
                                borderRadius: '3px', 
                                fontWeight: 600,
                                textTransform: 'uppercase'
                              }}>
                                {displayVersion || 'DIGITAL'} - {activeStatus}
                              </span>
                            );
                          } else {
                            return (
                              <span style={{ 
                                fontSize: '0.72rem', 
                                color: '#b45309', 
                                background: '#fffbeb', 
                                border: '1px solid #fde68a', 
                                padding: '0.05rem 0.35rem', 
                                borderRadius: '3px', 
                                fontWeight: 600, 
                                textTransform: 'uppercase' 
                              }}>
                                V0.1 - DRAFT
                              </span>
                            );
                          }
                        })()}
                      </div>
                      
                      {(() => {
                        const canEditForm = !isReadOnly && hasPermission('design_document') && activeStatus === 'DRAFT';
                        const hasPdf = !!formData?.pdfName;
                        const hasDigitalForm = !!formId;

                        if (!canEditForm && !hasPdf && !hasDigitalForm) {
                          return null;
                        }

                        return (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
                            
                            {/* File input (hidden) - only if editable */}
                            {canEditForm && (
                              <input 
                                type="file" 
                                accept=".pdf" 
                                style={{ display: 'none' }} 
                                id={`pdf-file-${formId}`}
                                disabled={isUploading[formId]}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) {
                                    handlePdfUpload(formId, file);
                                  }
                                }}
                              />
                            )}

                            {hasDigitalForm && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ 
                                  display: 'inline-flex', 
                                  alignItems: 'center', 
                                  gap: '0.3rem', 
                                  padding: '0.25rem 0.6rem', 
                                  fontSize: '0.78rem',
                                  height: '28px',
                                  background: '#ffffff',
                                  border: '1px solid #e2e8f0',
                                  color: '#0f4c81',
                                  fontWeight: 500,
                                  borderRadius: '6px',
                                  boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                  margin: 0
                                }}
                                disabled={printingFormId === formId}
                                onClick={() => handlePrintForm(formId, formData, liveForm)}
                              >
                                <Printer size={12} /> {printingFormId === formId ? 'Đang tải...' : 'Print'}
                              </button>
                            )}

                            {/* Digital Form Action Button (Edit or View) */}
                            {canEditForm ? (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.3rem',
                                  padding: '0.25rem 0.6rem',
                                  fontSize: '0.78rem',
                                  height: '28px',
                                  background: '#ffffff',
                                  border: '1px solid #e2e8f0',
                                  color: '#0f4c81',
                                  fontWeight: 500,
                                  borderRadius: '6px',
                                  boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                  margin: 0
                                }}
                                onClick={() => {
                                  if (!processId) {
                                    alert('Please save the process document as a draft first to enable the form builder.');
                                    return;
                                  }
                                  handleOpenFormBuilder(formId);
                                }}
                              >
                                <Edit2 size={12} /> Edit
                              </button>
                            ) : (
                              hasDigitalForm && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.3rem',
                                    padding: '0.25rem 0.6rem',
                                    fontSize: '0.78rem',
                                    height: '28px',
                                    background: '#ffffff',
                                    border: '1px solid #e2e8f0',
                                    color: '#0f4c81',
                                    fontWeight: 500,
                                    borderRadius: '6px',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                    margin: 0
                                  }}
                                  onClick={() => handleOpenFormBuilder(formId)}
                                >
                                  <Eye size={12} /> View
                                </button>
                              )
                            )}

                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quota indicator moved to the bottom as a tiny footer note */}
            {quota && quota.isConfigured && (
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: '0.75rem',
                borderTop: '1px solid var(--neutral-border)',
                fontSize: '0.72rem',
                color: 'var(--text-muted)',
                marginTop: '0.5rem'
              }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  ☁️ Cloud Storage Quota: <strong>{formatBytes(quota.totalSize)}</strong> used of {formatBytes(quota.quotaLimit)} ({quota.percentage}%)
                </span>
                {parseFloat(quota.percentage) > 85 && (
                  <span style={{ color: '#ef4444', fontWeight: 600 }}>
                    ⚠️ Storage running low. Remove unused PDFs.
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {activeFormToBuild && (
        <FormBuilder
          key={formBuilderSessionId}
          formName={activeFormToBuild}
          linkedProcessId={processId && processId !== 'unlinked' ? processId : undefined}
          linkedProcessTitle={title}
          linkedWorkSteps={extractLinkedWorkSteps(steps, activeFormToBuild)}
          onUnlinkFromProcess={() => handleUnlinkFormFromProcess(activeFormToBuild)}
          initialData={(() => {
            // Primary: look up the latest version of this form_id directly from allForms (DB)
            const live = allForms
              .filter(f => f.form_id === activeFormToBuild)
              .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
            
            if (live) {
              return {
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
              };
            }

            // Fallback: try workflowFormsData[activeFormToBuild] if form is not yet saved to DB
            const fd = workflowFormsData[activeFormToBuild];
            if (fd) return { ...fd };

            // Last resort: new blank form with the declared form_id
            return {
              formId: activeFormToBuild,
              formTitle: activeFormToBuild,
              status: 'DRAFT' as const,
              version: 'v0.1',
              layoutBlocks: [],
              revisionHistory: [],
            };
          })()}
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
            if (processId && processId !== 'unlinked') {
              await handleSave(nextFormsData, true);
            }
          }}
          onClose={() => {
            if (exitOnCloseForm) {
              onCancel();
            } else {
              setActiveFormToBuild(null);
            }
          }}
        />
      )}
      {printTemplateData && (
        <PrintBlankForm
          template={printTemplateData}
          onClose={() => setPrintTemplateData(null)}
        />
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

      <StepFormPickerModal
        isOpen={stepFormPickerIndex !== null}
        onClose={() => setStepFormPickerIndex(null)}
        availableForms={availableFormsList}
        linkedFormIds={
          stepFormPickerIndex !== null && steps[stepFormPickerIndex]
            ? (steps[stepFormPickerIndex].formNames || (steps[stepFormPickerIndex].formName ? [steps[stepFormPickerIndex].formName!] : []))
            : []
        }
        onSelectForm={(formId) => {
          if (stepFormPickerIndex !== null) {
            handleAddFormToStep(stepFormPickerIndex, formId);
          }
        }}
        onCreateForm={(newId, newTitle) => {
          if (stepFormPickerIndex !== null) {
            handleCreateAndLinkNewForm(stepFormPickerIndex, newId, newTitle);
          }
        }}
      />
    </div>
  );
};
