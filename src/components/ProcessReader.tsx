import React, { Suspense, lazy, useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import type { Process, ProcessReaderPreloadData, ProcessVersionSummary } from '../types';
import {
  sanitizeLabel,
  to5SFileName,
  toFormSlug,
  normalizeCompactFormVersion
} from '../utils/formUtils';
import {
  buildProcessDocumentsLookup,
  extractWorkflowDocuments,
  filterTrashedDocumentsFromSteps
} from '../utils/processDocumentUtils';
import { formatDateBySetting } from '../utils/dateFormatUtils';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  Download,
  Edit2,
  PanelLeft,
  PanelRight,
  Printer,
  Share2
} from 'lucide-react';
import type { AttachedFormShareItem } from './common/ShareProcessModal';
import ProcessVersionsPopover from './process/ProcessVersionsPopover';
import ProcessInfoSidebar from './process/ProcessInfoSidebar';
import ProcessReaderFormsSidebar from './process/ProcessReaderFormsSidebar';
import { generateBPMNXML, getNumRows } from '../utils/bpmnXmlGenerator';
import { BpmnViewerComponent, type BpmnViewerRef } from './BpmnViewerComponent';

const ShareProcessModal = lazy(() =>
  import('./common/ShareProcessModal').then(m => ({ default: m.ShareProcessModal }))
);
const PrintBlankForm = lazy(() => import('./print/PrintBlankForm'));

interface ProcessReaderProps {
  processId: string;
  onBack: () => void;
  onEdit: (id: string, tab?: 'description' | 'workflow' | 'form', formName?: string | null) => void;
  onOpenFormFiller?: (processId: string, formName: string, preloadedTemplate?: any) => void;
  onOpenReportSubmissions?: (linkedFormId?: string, reportId?: string) => void;
  onEditReport?: (reportId: string, linkedFormId?: string) => void;
  onCreateContract?: (templateId: string) => void;
  onEditContract?: (templateId: string, version?: string) => void;
  initialPrintFormName?: string | null;
  onClearPrintForm?: () => void;
  onSwitchVersion?: (id: string) => void;
  initialTriggerPrint?: boolean;
  isSharedView?: boolean;
  preloadedData?: ProcessReaderPreloadData | null;
}

function parseProcessVersion(rawVersion?: string): { major: number; minor: number } {
  const str = String(rawVersion || '').trim();
  const match = str.match(/v?(\d+)\.(\d+)/i);
  if (match) {
    return { major: parseInt(match[1], 10), minor: parseInt(match[2], 10) };
  }
  const num = parseInt(str, 10);
  if (!Number.isNaN(num)) {
    return { major: num, minor: 0 };
  }
  return { major: 1, minor: 0 };
}

function sortProcessVersions(versions: ProcessVersionSummary[]): ProcessVersionSummary[] {
  return [...versions].sort((a, b) => {
    const aVer = parseFloat((a.version || '').replace(/[^0-9.]/g, '')) || 0;
    const bVer = parseFloat((b.version || '').replace(/[^0-9.]/g, '')) || 0;
    if (bVer !== aVer) return bVer - aVer;
    const timeA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
    const timeB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
    return timeB - timeA;
  });
}

function readSwrReaderSnapshot(processId: string): ProcessReaderPreloadData | null {
  try {
    const rawProcs = sessionStorage.getItem('swr_processes');
    if (!rawProcs) return null;
    const parsedProcs = JSON.parse(rawProcs);
    if (!Array.isArray(parsedProcs)) return null;
    const found = parsedProcs.find((p: Process) => p.id === processId);
    if (!found) return null;
    const pid = found.parentProcessId || found.id;
    const siblings = parsedProcs.filter((p: Process) => p.parentProcessId === pid || p.id === pid);
    let cachedForms: any[] = [];
    const rawForms = sessionStorage.getItem('swr_forms');
    if (rawForms) {
      const parsedForms = JSON.parse(rawForms);
      if (Array.isArray(parsedForms)) cachedForms = parsedForms;
    }
    let cachedReports: any[] = [];
    const rawReports = sessionStorage.getItem('swr_reports');
    if (rawReports) {
      const parsedReports = JSON.parse(rawReports);
      if (Array.isArray(parsedReports)) cachedReports = parsedReports;
    }
    return {
      process: found,
      allVersions: sortProcessVersions(siblings.length > 0 ? siblings : [found]),
      allForms: cachedForms,
      allReports: cachedReports
    };
  } catch {
    return null;
  }
}

export const ProcessReader: React.FC<ProcessReaderProps> = ({
  processId,
  onBack,
  onEdit,
  onOpenFormFiller,
  onOpenReportSubmissions,
  onEditReport,
  onCreateContract,
  onEditContract,
  initialPrintFormName,
  onClearPrintForm,
  onSwitchVersion,
  initialTriggerPrint,
  isSharedView = false,
  preloadedData = null
}) => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canViewContracts = !isSharedView && (hasPermission('view_contracts') || hasPermission('design_contracts') || hasPermission('create_contract'));
  const canDesignContracts = !isSharedView && hasPermission('design_contracts');
  const canCreateContract = !isSharedView && hasPermission('create_contract');
  const { dateFormat } = useSettings();
  const { showToast } = useToast();

  const [initialBoot] = useState<ProcessReaderPreloadData | null>(() => {
    if (isSharedView) return null;
    if (preloadedData?.process?.id === processId) return preloadedData;
    return readSwrReaderSnapshot(processId);
  });
  const [process, setProcess] = useState<Process | null>(() => initialBoot?.process ?? null);
  const [allVersions, setAllVersions] = useState<ProcessVersionSummary[]>(() =>
    initialBoot?.allVersions
      ? sortProcessVersions(initialBoot.allVersions)
      : initialBoot?.process?.versions
        ? sortProcessVersions(initialBoot.process.versions)
        : initialBoot?.process
          ? [initialBoot.process]
          : []
  );
  const [loading, setLoading] = useState<boolean>(() => !initialBoot?.process);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  const [activeSidebar, setActiveSidebar] = useState<'left' | 'right' | null>(null);
  const hasAutoOpenedSidebarRef = useRef<string | null>(null);

  const [versionsPopoverOpen, setVersionsPopoverOpen] = useState(false);
  const [versionsAnchorRect, setVersionsAnchorRect] = useState<DOMRect | null>(null);
  const versionsBtnRef = useRef<HTMLButtonElement | null>(null);
  const viewerRefs = useRef<Record<number, BpmnViewerRef | null>>({});

  const [printTemplateData, setPrintTemplateData] = useState<any | null>(null);
  const [isDirectPrint, setIsDirectPrint] = useState(false);
  const [printingFormId, setPrintingFormId] = useState<string | null>(null);
  const [allForms, setAllForms] = useState<any[]>(() => initialBoot?.allForms ?? []);
  const [allReports, setAllReports] = useState<any[]>(() => initialBoot?.allReports ?? []);
  const [allContractTemplates, setAllContractTemplates] = useState<any[]>(() => {
    if (!canViewContracts) return [];
    if (Array.isArray(initialBoot?.allContractTemplates)) return initialBoot.allContractTemplates;
    try {
      const raw = sessionStorage.getItem('swr_contract_templates');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [trashedFormIds, setTrashedFormIds] = useState<string[]>(() => initialBoot?.trashedFormIds ?? []);
  const [trashedReportIds, setTrashedReportIds] = useState<string[]>(() => initialBoot?.trashedReportIds ?? []);
  const [trashedContractTemplateIds, setTrashedContractTemplateIds] = useState<string[]>(
    () => initialBoot?.trashedContractTemplateIds ?? []
  );
  const trashedFormIdSet = useMemo(() => new Set(trashedFormIds), [trashedFormIds]);
  const trashedReportIdSet = useMemo(() => new Set(trashedReportIds), [trashedReportIds]);
  const trashedContractTemplateIdSet = useMemo(() => new Set(trashedContractTemplateIds), [trashedContractTemplateIds]);

  const toggleLeftSidebar = () => setActiveSidebar(prev => (prev === 'left' ? null : 'left'));
  const toggleRightSidebar = () => setActiveSidebar(prev => (prev === 'right' ? null : 'right'));
  const closeSidebars = () => setActiveSidebar(null);

  // Set document.title according to Digital 5S standard
  useEffect(() => {
    const originalTitle = document.title;
    if (process?.title) {
      document.title = `SOP_${to5SFileName(process.title)}`;
    }
    return () => {
      document.title = originalTitle;
    };
  }, [process?.title]);

  const formsLookup = useMemo(
    () => buildProcessDocumentsLookup(allForms, process?.workflowFormsData, allReports, allContractTemplates),
    [allForms, process?.workflowFormsData, allReports, allContractTemplates]
  );

  const visibleSteps = useMemo(
    () =>
      filterTrashedDocumentsFromSteps(process?.steps || [], {
        forms: trashedFormIdSet,
        reports: trashedReportIdSet,
        contractTemplates: trashedContractTemplateIdSet
      }),
    [process?.steps, trashedFormIdSet, trashedReportIdSet, trashedContractTemplateIdSet]
  );

  const workflowDocuments = useMemo(() => extractWorkflowDocuments(visibleSteps), [visibleSteps]);

  const workflowForms = useMemo(
    () => workflowDocuments.filter((d) => d.type === 'form').map((d) => d.id),
    [workflowDocuments]
  );

  // Open right Documents sidebar automatically on desktop when documents are linked
  useEffect(() => {
    if (!loading && process && hasAutoOpenedSidebarRef.current !== process.id) {
      hasAutoOpenedSidebarRef.current = process.id;
      if (workflowDocuments.length > 0 && window.innerWidth >= 1024) {
        setActiveSidebar('right');
      } else {
        setActiveSidebar(null);
      }
    }
  }, [loading, process, workflowDocuments.length]);

  const modalAttachedForms: AttachedFormShareItem[] = useMemo(() => {
    const list: AttachedFormShareItem[] = [];
    workflowForms.forEach(fid => {
      const formData = (process?.workflowFormsData || {})[fid] || {};
      const liveForm = allForms.find(
        f => f.form_id === fid || f.form_name === fid || f.form_title === fid || (formData.formId && f.form_id === formData.formId)
      );
      const fTitle = formData.formTitle || (liveForm?.form_title || liveForm?.form_name) || fid;
      const isPub = liveForm ? (liveForm.is_public === true && liveForm.public_permission !== 'internal') : (formData?.isPublic === true);
      const perm = (liveForm?.public_permission || formData.publicPermission || (isPub ? 'fill' : 'internal')) === 'view' ? 'view' : 'fill';
      list.push({
        formId: fid,
        formTitle: fTitle,
        formSlug: toFormSlug(fTitle) || fid,
        isPublic: isPub,
        publicPermission: perm
      });
    });
    return list;
  }, [workflowForms, process?.workflowFormsData, allForms]);

  const handleFillForm = (targetFormId: string) => {
    const formData = (process?.workflowFormsData || {})[targetFormId] || {};
    const liveForm = allForms.find(f => (
      f.form_id === targetFormId ||
      f.form_name === targetFormId ||
      f.form_title === targetFormId ||
      (formData.formId && f.form_id === formData.formId)
    ));
    const displayName = formData.formTitle || (liveForm?.form_title || liveForm?.form_name) || targetFormId;
    const slug = toFormSlug(displayName) || targetFormId;

    if (isSharedView) {
      navigate('/f/' + slug + '?fromProcess=' + encodeURIComponent(process?.id || processId));
    } else if (onOpenFormFiller) {
      const preloadedTemplate = liveForm?.layout_blocks ? liveForm : (formData?.layoutBlocks ? formData : undefined);
      onOpenFormFiller(process?.id || processId, targetFormId, preloadedTemplate);
    } else {
      navigate('/f/' + slug + '?fromProcess=' + encodeURIComponent(process?.id || processId));
    }
  };

  const handlePrintForm = async (targetFormId: string, formData: any, liveForm: any) => {
    if (!targetFormId) return;
    try {
      setPrintingFormId(targetFormId);
      let fullForm = liveForm;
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
        version: fullForm?.version || formData?.version || 'v0.1',
        status: fullForm?.status || formData?.status || 'DRAFT',
        effectiveDate: fullForm?.effective_date || formData?.effectiveDate,
        updatedAt: fullForm?.updated_at || formData?.updatedAt,
        pageSize: fullForm?.page_size || formData?.pageSize || 'A4'
      };
      setPrintTemplateData(fullTemplate as any);
    } catch (err) {
      console.error('Failed to load form for print:', err);
      showToast('Failed to load form for printing.', 'error');
    } finally {
      setPrintingFormId(null);
    }
  };

  const handleSaveShareSettings = async (newIsPublic: boolean, updatedForms: AttachedFormShareItem[]) => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch('/api/processes/' + encodeURIComponent(processId) + '/share', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {})
        },
        body: JSON.stringify({
          isPublic: newIsPublic,
          formPermissions: updatedForms.map(f => ({
            formId: f.formId,
            isPublic: f.isPublic,
            publicPermission: f.publicPermission
          }))
        })
      });
      if (!res.ok) throw new Error('Failed to save share settings');
      if (process) {
        const updatedWfd = { ...(process.workflowFormsData || {}) };
        updatedForms.forEach(uf => {
          if (updatedWfd[uf.formId]) {
            updatedWfd[uf.formId] = {
              ...updatedWfd[uf.formId],
              isPublic: uf.isPublic,
              publicPermission: uf.publicPermission
            };
          }
        });
        setProcess({ ...process, is_public: newIsPublic, isPublic: newIsPublic, workflowFormsData: updatedWfd });
      }
      setAllForms(prev => {
        const formMap = new Map(updatedForms.map(uf => [uf.formId, uf]));
        return prev.map(f => {
          const fid = f.form_id || f.form_name;
          const updated = formMap.get(fid) || (f.form_title ? formMap.get(f.form_title) : null);
          if (updated) {
            return {
              ...f,
              is_public: updated.isPublic,
              public_permission: updated.publicPermission
            };
          }
          return f;
        });
      });
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  useEffect(() => {
    let active = true;

    const loadProcessData = async () => {
      let hydratedLocally = false;
      try {
        if (isSharedView) {
          setLoading(true);
          const res = await fetch('/api/processes/resolve/' + encodeURIComponent(processId));
          if (!active) return;
          if (!res.ok) throw new Error('Failed to fetch process');
          const data = await res.json();
          if (!active) return;
          if (data.exists && data.process) {
            setProcess(data.process);
            setAllVersions([data.process]);
            if (data.allForms) setAllForms(data.allForms);
            if (Array.isArray(data.allReports)) setAllReports(data.allReports);
            if (Array.isArray(data.allContractTemplates)) setAllContractTemplates(data.allContractTemplates);
            if (Array.isArray(data.trashedFormIds)) setTrashedFormIds(data.trashedFormIds);
            if (Array.isArray(data.trashedReportIds)) setTrashedReportIds(data.trashedReportIds);
            if (Array.isArray(data.trashedContractTemplateIds)) setTrashedContractTemplateIds(data.trashedContractTemplateIds);
          } else {
            onBack();
          }
          return;
        }

        const localSnapshot =
          preloadedData?.process?.id === processId
            ? preloadedData
            : readSwrReaderSnapshot(processId);

        if (localSnapshot?.process) {
          hydratedLocally = true;
          setProcess(localSnapshot.process);
          const initialVers = localSnapshot.allVersions ?? localSnapshot.process.versions ?? [localSnapshot.process];
          setAllVersions(sortProcessVersions(initialVers));
          if (Array.isArray(localSnapshot.allForms)) setAllForms(localSnapshot.allForms);
          if (Array.isArray(localSnapshot.allReports)) setAllReports(localSnapshot.allReports);
          if (canViewContracts && Array.isArray(localSnapshot.allContractTemplates)) setAllContractTemplates(localSnapshot.allContractTemplates);
          if (Array.isArray(localSnapshot.trashedFormIds)) setTrashedFormIds(localSnapshot.trashedFormIds);
          if (Array.isArray(localSnapshot.trashedReportIds)) setTrashedReportIds(localSnapshot.trashedReportIds);
          if (Array.isArray(localSnapshot.trashedContractTemplateIds)) setTrashedContractTemplateIds(localSnapshot.trashedContractTemplateIds);
          setLoading(false);
        } else {
          setLoading(true);
        }

        const [procRes, formsRes, reportsRes, contractsRes, trashRes] = await Promise.all([
          fetch(`/api/processes/${encodeURIComponent(processId)}`),
          fetch('/api/forms?fields=list'),
          fetch('/api/reports?fields=list').catch(() => null),
          canViewContracts ? fetch('/api/contracts/templates?fields=list').catch(() => null) : Promise.resolve(null),
          fetch('/api/trash/ids').catch(() => null)
        ]);
        if (!active) return;

        const [procData, formsData, reportsData, contractsData, trashData] = await Promise.all([
          procRes.ok ? procRes.json() : null,
          formsRes.ok ? formsRes.json() : null,
          reportsRes && reportsRes.ok ? reportsRes.json() : null,
          contractsRes && contractsRes.ok ? contractsRes.json() : null,
          trashRes && trashRes.ok ? trashRes.json() : null
        ]);
        if (!active) return;

        if (Array.isArray(formsData)) {
          setAllForms(formsData);
          try { sessionStorage.setItem('swr_forms', JSON.stringify(formsData)); } catch (_) {}
        }
        if (Array.isArray(reportsData)) {
          setAllReports(reportsData);
          try { sessionStorage.setItem('swr_reports', JSON.stringify(reportsData)); } catch (_) {}
        }
        if (Array.isArray(contractsData)) {
          setAllContractTemplates(contractsData);
          try { sessionStorage.setItem('swr_contract_templates', JSON.stringify(contractsData)); } catch (_) {}
        }
        if (trashData) {
          if (Array.isArray(trashData.forms)) setTrashedFormIds(trashData.forms);
          if (Array.isArray(trashData.reports)) setTrashedReportIds(trashData.reports);
          if (Array.isArray(trashData.contractTemplates)) setTrashedContractTemplateIds(trashData.contractTemplates);
        }

        const resolvedProc: Process | null = procData || (hydratedLocally ? localSnapshot?.process ?? null : null);
        if (resolvedProc) {
          setProcess(resolvedProc);
          if (Array.isArray(resolvedProc.versions) && resolvedProc.versions.length > 0) {
            setAllVersions(sortProcessVersions(resolvedProc.versions));
          } else if (procData) {
            setAllVersions(prev => (prev.length > 0 ? prev : [resolvedProc]));
          }

          if (procData) {
            try {
              const rawProcs = sessionStorage.getItem('swr_processes');
              if (rawProcs) {
                const parsed = JSON.parse(rawProcs);
                if (Array.isArray(parsed)) {
                  const procEntry = { ...procData };
                  delete procEntry.versions;
                  const idx = parsed.findIndex((p: any) => p.id === procData.id);
                  const next = idx >= 0
                    ? parsed.map((p: any, i: number) => (i === idx ? { ...p, ...procEntry } : p))
                    : [...parsed, procEntry];
                  sessionStorage.setItem('swr_processes', JSON.stringify(next));
                }
              }
            } catch (_) {}
          }
        } else {
          onBack();
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadProcessData();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processId, isSharedView]);

  useEffect(() => {
    const loadPrintTemplate = async () => {
      if (initialPrintFormName && process && process.workflowFormsData) {
        const formData = process.workflowFormsData[initialPrintFormName] ||
          Object.values(process.workflowFormsData).find((f: any) => f.formId === initialPrintFormName || f.formName === initialPrintFormName);
        if (formData && formData.formId) {
          try {
            setLoading(true);
            const res = await fetch(`/api/forms/${formData.formId}`);
            if (res.ok) {
              const liveForm = await res.json();
              const fullTemplate = {
                ...formData,
                formId: formData?.formId || liveForm.form_id || liveForm.form_name,
                formTitle: liveForm.form_title || liveForm.form_name || formData?.formTitle,
                layoutBlocks: typeof liveForm.layout_blocks === 'string' ? JSON.parse(liveForm.layout_blocks) : liveForm.layout_blocks,
                revisionHistory: typeof liveForm.revision_history === 'string' ? JSON.parse(liveForm.revision_history) : liveForm.revision_history,
                version: liveForm.version,
                status: liveForm.status,
                effectiveDate: liveForm.effective_date || (formData as any)?.effectiveDate,
                updatedAt: liveForm.updated_at || (formData as any)?.updatedAt
              };
              setPrintTemplateData(fullTemplate as any);
              setIsDirectPrint(true);
            }
          } catch (err) {
            console.error('Error loading print template:', err);
          } finally {
            setLoading(false);
          }
        }
        if (onClearPrintForm) {
          onClearPrintForm();
        }
      }
    };
    loadPrintTemplate();
  }, [initialPrintFormName, process]);

  useEffect(() => {
    if (!loading && process && initialTriggerPrint) {
      const timer = setTimeout(() => {
        window.print();
        if (onClearPrintForm) {
          onClearPrintForm();
        }
        onBack();
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [loading, process, initialTriggerPrint, onClearPrintForm, onBack]);

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async (pdfKey: string) => {
    try {
      const res = await fetch(`/api/storage/download-url?key=${encodeURIComponent(pdfKey)}`);
      if (!res.ok) throw new Error('Failed to get download URL');
      const { downloadUrl } = await res.json();
      window.open(downloadUrl, '_blank');
    } catch (err) {
      console.error(err);
      showToast('Failed to load PDF attachment.', 'error');
    }
  };

  const numFlowchartRows = useMemo(
    () => (process ? getNumRows(visibleSteps, process.roles) : 0),
    [process, visibleSteps]
  );

  const rowXmls = useMemo(() => {
    if (!process || numFlowchartRows <= 0) return [];
    return Array.from({ length: numFlowchartRows }, (_, r) =>
      generateBPMNXML(visibleSteps, process.title, process.roles || [], r, formsLookup)
    );
  }, [process, numFlowchartRows, visibleSteps, formsLookup]);

  if (printTemplateData) {
    return (
      <Suspense fallback={null}>
        <PrintBlankForm
          template={printTemplateData}
          onClose={() => {
            setPrintTemplateData(null);
            if (isDirectPrint) {
              onBack();
            }
          }}
        />
      </Suspense>
    );
  }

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
        Loading process...
      </div>
    );
  }

  if (!process) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--neutral-bg)',
          padding: '2rem',
          zIndex: 40
        }}
      >
        <div className="paper-card" style={{ borderColor: 'var(--danger)', maxWidth: '420px', textAlign: 'center' }}>
          <h3 style={{ marginTop: 0 }}>Process not found</h3>
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    );
  }

  const status = process.status || 'Active';
  const { major, minor } = parseProcessVersion(process.version);
  const normalizedVerDisplay = `v${major}.${minor}`;

  const getPrintVersionLabel = (proc: Process) => {
    const parsed = parseProcessVersion(proc.version);
    const dateSource = proc.sopSignoffs?.effectiveDate || proc.lastUpdated;
    if (!dateSource) return `v${parsed.major}.${parsed.minor}`;
    const formatted = formatDateBySetting(dateSource, dateFormat);
    return formatted ? `v${parsed.major}.${parsed.minor} · ${formatted}` : `v${parsed.major}.${parsed.minor}`;
  };

  const canEditProcess = !isSharedView && hasPermission('design_document');

  return (
    <div
      className="print-container process-reader-root"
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
      <style>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 10mm;
          }
          .flowchart-print-card {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 0 14px 0 !important;
            border-radius: 0 !important;
            background: transparent !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .flowchart-sheet-body {
            padding: 0 !important;
          }
          .bpmn-viewer-card {
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: 0 !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .bpmn-viewer-card svg {
            width: 100% !important;
            height: 100% !important;
          }
          .sop-print-card {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            box-shadow: none !important;
            margin: 12px 0 0 0 !important;
          }
          .sop-print-card.full-width {
            width: 100% !important;
          }
          .sop-print-card table {
            width: 100% !important;
            border-collapse: collapse !important;
          }
          .sop-print-card th {
            background-color: #f0f0f0 !important;
            border: 1px solid #111111 !important;
            font-weight: bold !important;
            font-size: 8pt !important;
            padding: 4px 6px !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .sop-print-card td {
            border: 1px solid #111111 !important;
            font-size: 8pt !important;
            padding: 4px 6px !important;
          }
        }
      `}</style>

      {/* 52px Studio Header (unified with ProcessEditor & ContractFiller) */}
      <header
        className="no-print process-reader-header"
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
        {/* Left: Back + Code + Title + Version */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flex: 1 }}>
          {!isSharedView && (
            <button
              type="button"
              className="header-icon-btn"
              onClick={onBack}
              title="Back"
              aria-label="Back"
            >
              <ArrowLeft size={17} />
            </button>
          )}

          <span
            style={{
              fontFamily: 'monospace',
              fontSize: '0.78rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              padding: '0 0.25rem',
              flexShrink: 0
            }}
          >
            {process.id}
          </span>

          <span
            style={{
              fontSize: '0.94rem',
              fontWeight: 600,
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0
            }}
            title={process.title}
          >
            {process.title}
          </span>

          {allVersions.length > 1 ? (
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
          ) : (
            <span
              style={{
                fontSize: '0.78rem',
                fontFamily: 'monospace',
                fontWeight: 600,
                color: 'var(--text-muted)',
                padding: '0 0.25rem',
                flexShrink: 0
              }}
            >
              {normalizedVerDisplay}
            </span>
          )}

          {isSharedView && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
              · Public
            </span>
          )}
        </div>

        {/* Right: Non-Active Status Cue + Doc Actions | Mode & Workspace Cluster */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          {status !== 'Active' && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.3rem',
                fontSize: '0.76rem',
                fontWeight: 500,
                color: status === 'Draft' ? 'var(--text-secondary)' : 'var(--text-muted)',
                paddingRight: '0.25rem',
                whiteSpace: 'nowrap'
              }}
            >
              {status === 'Draft' && <span className="process-draft-ring" aria-hidden="true" />}
              <span>{status}</span>
            </span>
          )}

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {isSharedView && (
              <button
                type="button"
                className="contract-ghost-btn"
                onClick={onBack}
                style={{ fontSize: '0.77rem', fontWeight: 600, padding: '0 0.55rem', height: '30px', marginRight: '0.15rem' }}
              >
                Sign in
              </button>
            )}

            {!isSharedView && (
              <button
                type="button"
                className="header-icon-btn"
                title="Share"
                aria-label="Share"
                onClick={() => setIsShareModalOpen(true)}
              >
                <Share2 size={15} />
              </button>
            )}

            <button
              type="button"
              className="header-icon-btn"
              title="Print"
              aria-label="Print"
              onClick={handlePrint}
            >
              <Printer size={15} />
            </button>
          </div>

          <span style={{ width: '1px', height: '18px', background: 'var(--neutral-border)', margin: '0 0.05rem', flexShrink: 0 }} />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {canEditProcess && (
              <button
                type="button"
                className="header-icon-btn"
                title="Edit"
                aria-label="Edit"
                onMouseEnter={() => { void import('./ProcessEditor'); }}
                onFocus={() => { void import('./ProcessEditor'); }}
                onClick={() => onEdit(process.id)}
              >
                <Edit2 size={15} />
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

      {/* 3-Pane Studio Body (Left: General, Center: A4 Document/Flowchart, Right: Forms) */}
      <div className="process-studio-body process-reader-body">
        <ProcessInfoSidebar
          isOpen={activeSidebar === 'left'}
          onClose={closeSidebars}
          description={process.description}
          roles={process.roles || []}
          effectiveDate={process.sopSignoffs?.effectiveDate}
          dateFormat={dateFormat}
          sopSignoffs={process.sopSignoffs}
        />

        <main
          className="process-reader-canvas"
          style={{
            flex: 1,
            minWidth: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: '1.25rem 1.5rem 2.5rem'
          }}
        >
          <div className="process-reader-inner" style={{ maxWidth: '1240px', margin: '0 auto' }}>
            {/* 1. Print-Only Compact Process Header (No <header> tag due to src/print.css rule) */}
            <div
              className="print-only process-print-header"
              style={{
                paddingBottom: '8px',
                marginBottom: '12px',
                borderBottom: '1.5px solid #0f172a'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: 0 }}>
                  <span style={{ fontFamily: 'monospace', fontSize: '9.5pt', fontWeight: 700, color: '#334155' }}>
                    {process.id}
                  </span>
                  <span style={{ fontSize: '13pt', fontWeight: 700, color: '#0f172a' }}>
                    {process.title}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexShrink: 0, fontSize: '8.5pt', color: '#475569' }}>
                  <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                    {getPrintVersionLabel(process)}
                  </span>
                  <span>·</span>
                  <span style={{ fontWeight: 600, textTransform: 'uppercase' }}>{status}</span>
                </div>
              </div>
              {process.description && process.description.trim() && (
                <p style={{ margin: '4px 0 0', fontSize: '8.5pt', color: '#334155', lineHeight: 1.4, whiteSpace: 'pre-line' }}>
                  {process.description}
                </p>
              )}
            </div>

            {/* 2. Flowchart Hero Sheet(s) */}
            {rowXmls.map((rowXml, r) => {
              return (
                <div
                  key={r}
                  className="avoid-page-break flowchart-print-card"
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
                    className="no-print process-flowchart-toolbar"
                    style={{
                      padding: '0.45rem 0.85rem',
                      borderBottom: '1px solid var(--neutral-border)',
                      display: 'flex',
                      justifyContent: numFlowchartRows > 1 ? 'space-between' : 'flex-end',
                      alignItems: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    {numFlowchartRows > 1 && (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                        Page {r + 1} of {numFlowchartRows}
                      </span>
                    )}
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                      <button
                        type="button"
                        className="header-icon-btn"
                        style={{ width: '28px', height: '28px' }}
                        title="Copy"
                        aria-label="Copy"
                        onClick={() => { void viewerRefs.current[r]?.copy(); }}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        className="header-icon-btn"
                        style={{ width: '28px', height: '28px' }}
                        title="Download"
                        aria-label="Download"
                        onClick={() => { void viewerRefs.current[r]?.download(); }}
                      >
                        <Download size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="mermaid-print-wrapper flowchart-sheet-body" style={{ margin: 0, padding: '0.75rem' }}>
                    <BpmnViewerComponent
                      ref={el => { viewerRefs.current[r] = el; }}
                      xml={rowXml}
                      processName={process.title || 'Process'}
                      showExportControls={false}
                      embedded={true}
                    />
                  </div>
                </div>
              );
            })}

            {/* 3. Print-Only Attached Documents Reference Table */}
            {workflowDocuments.length > 0 && (
              <div className="print-only sop-print-card full-width" style={{ marginTop: '8px' }}>
                <h3 style={{ margin: '0 0 6px 0', fontSize: '9.5pt', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  Attached Documents ({workflowDocuments.length})
                </h3>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '14%', textAlign: 'left' }}>Type</th>
                      <th style={{ width: '20%', textAlign: 'left' }}>Document ID</th>
                      <th style={{ width: '52%', textAlign: 'left' }}>Title</th>
                      <th style={{ width: '14%', textAlign: 'left' }}>Version</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workflowDocuments.map((doc) => {
                      if (doc.type === 'form') {
                        const formData = (process.workflowFormsData || {})[doc.id] || {};
                        const liveForm = allForms
                          .filter(f => f.form_id === doc.id || f.form_name === doc.id || f.form_title === doc.id || (formData.formId && f.form_id === formData.formId))
                          .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
                        const displayName = formData.formTitle || liveForm?.form_title || liveForm?.form_name || doc.id;
                        const verLabel = normalizeCompactFormVersion(liveForm ? liveForm.version : formData.version);
                        return (
                          <tr key={`form:${doc.id}`}>
                            <td>Form</td>
                            <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{doc.id}</td>
                            <td>{displayName}</td>
                            <td style={{ fontFamily: 'monospace' }}>{verLabel}</td>
                          </tr>
                        );
                      }
                      if (doc.type === 'report') {
                        const matchedReport = allReports.find((r: any) => (r.reportId || r.report_id) === doc.id);
                        const displayName = matchedReport?.reportTitle || matchedReport?.report_title || doc.id;
                        const verLabel = normalizeCompactFormVersion(matchedReport?.version);
                        return (
                          <tr key={`report:${doc.id}`}>
                            <td>Report</td>
                            <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{doc.id}</td>
                            <td>{displayName}</td>
                            <td style={{ fontFamily: 'monospace' }}>{verLabel}</td>
                          </tr>
                        );
                      }
                      const candidates = allContractTemplates.filter((c: any) => (c.templateId || c.template_id) === doc.id);
                      const matchedContract = candidates.find((c: any) => c.status === 'ACTIVE') || candidates[0];
                      const displayName = matchedContract?.name || doc.id;
                      const verLabel = normalizeCompactFormVersion(matchedContract?.version);
                      return (
                        <tr key={`contract:${doc.id}`}>
                          <td>Contract</td>
                          <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{doc.id}</td>
                          <td>{displayName}</td>
                          <td style={{ fontFamily: 'monospace' }}>{verLabel}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 4. Quality Checksheet Parameters (Screen Hero Sheet + Print ISO Table) */}
            {process.formFields && process.formFields.length > 0 && (
              <div
                className="sop-print-card full-width"
                style={{
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '10px',
                  background: '#ffffff',
                  boxShadow: 'var(--shadow-sm)',
                  overflow: 'hidden'
                }}
              >
                <div style={{ padding: '0.65rem 1rem', borderBottom: '1px solid var(--neutral-border)' }}>
                  <h3 style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
                    Quality Checksheet Parameters
                  </h3>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#fafbfc', borderBottom: '1px solid var(--neutral-border)' }}>
                        <th style={{ padding: '0.55rem 1rem', textAlign: 'left', fontWeight: 600, fontSize: '0.76rem', color: 'var(--text-secondary)', width: '45%' }}>
                          Check Item / Parameter
                        </th>
                        <th style={{ padding: '0.55rem 0.85rem', textAlign: 'left', fontWeight: 600, fontSize: '0.76rem', color: 'var(--text-secondary)', width: '20%' }}>
                          Target Range
                        </th>
                        <th style={{ padding: '0.55rem 1rem', textAlign: 'left', fontWeight: 600, fontSize: '0.76rem', color: 'var(--text-secondary)', width: '35%' }}>
                          Reaction Protocol
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {process.formFields.map((field, index) => (
                        <tr
                          key={field.id || index}
                          style={{ borderBottom: index === process.formFields.length - 1 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)' }}
                        >
                          <td style={{ padding: '0.55rem 1rem', fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-primary)' }}>
                            {sanitizeLabel(field.checkItem)}
                          </td>
                          <td style={{ padding: '0.55rem 0.85rem', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                            {field.targetRange}
                          </td>
                          <td style={{ padding: '0.55rem 1rem', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                            {field.reactionProtocol}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </main>

        <ProcessReaderFormsSidebar
          isOpen={activeSidebar === 'right'}
          onClose={closeSidebars}
          workflowDocuments={workflowDocuments}
          workflowFormsData={process.workflowFormsData || {}}
          allForms={allForms}
          allReports={allReports}
          allContractTemplates={allContractTemplates}
          isSharedView={isSharedView}
          canDesignDocument={hasPermission('design_document')}
          canDesignContracts={canDesignContracts}
          canCreateContract={canCreateContract}
          printingFormId={printingFormId}
          onFillForm={handleFillForm}
          onEditForm={(formId) => onEdit(processId, 'form', formId)}
          onPrintForm={handlePrintForm}
          onDownloadPdf={handleDownloadPdf}
          onOpenReportSubmissions={onOpenReportSubmissions}
          onEditReport={onEditReport}
          onCreateContract={onCreateContract}
          onEditContract={onEditContract}
        />
      </div>

      {allVersions.length > 1 && (
        <ProcessVersionsPopover
          isOpen={versionsPopoverOpen}
          anchorRect={versionsAnchorRect}
          version={process.version || '1'}
          major={major}
          minor={minor}
          canEditVersion={false}
          onChangeVersion={() => {}}
          allVersions={allVersions}
          currentProcessId={process.id}
          dateFormat={dateFormat}
          onSelectVersion={(id) => {
            setVersionsPopoverOpen(false);
            if (id !== process.id && onSwitchVersion) {
              onSwitchVersion(id);
            }
          }}
          onClose={() => setVersionsPopoverOpen(false)}
        />
      )}

      {isShareModalOpen && process && (
        <Suspense fallback={null}>
          <ShareProcessModal
            isOpen={isShareModalOpen}
            onClose={() => setIsShareModalOpen(false)}
            processId={process.id}
            processTitle={process.title}
            initialIsPublic={process.is_public === true || (process as any).isPublic === true}
            attachedForms={modalAttachedForms}
            onSaveShareSettings={handleSaveShareSettings}
          />
        </Suspense>
      )}
    </div>
  );
};
