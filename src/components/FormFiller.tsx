import React, { useState, useEffect, useRef, useMemo, Component, Suspense, lazy } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { Process, FormTemplateISO, LayoutBlockISO, ReportTemplateISO, SubmissionFieldSnapshot, Submission, BlockVisibilityCondition } from '../types';
import { buildFormFillPath } from '../utils/routeUtils';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}
interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

// #region HELPER_COMPONENTS — FormErrorBoundary, reconstructTableRows

class FormErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('FormFiller ErrorBoundary caught an error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="paper-card" style={{ padding: '3rem 2rem', textAlign: 'center', maxWidth: '600px', margin: '2rem auto', border: '1px solid #fca5a5', background: '#fff5f5' }}>
          <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>⚠️</div>
          <h3 style={{ color: '#991b1b', marginBottom: '0.5rem' }}>Đã xảy ra lỗi khi hiển thị biểu mẫu</h3>
          <p style={{ fontSize: '0.85rem', color: '#7f1d1d', marginBottom: '1.5rem' }}>
            {this.state.error?.message || 'Không thể tải được dữ liệu biểu mẫu số.'}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              this.setState({ hasError: false, error: null });
              window.location.reload();
            }}
          >
            Tải lại trang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import { formatFormVersion, getColStyleWidth } from '../types';
import { 
  sanitizeLabel, 
  getEffectiveTitleFormat, 
  validateFormSubmission, 
  getAutoCheckboxLayoutMode, 
  hasLongOptions, 
  canTableOptionsFitInline, 
  getCheckboxGridTemplate, 
  isSeamlessTableBlock, 
  getInfoGridTemplateColumns,
  groupBlocksIntoSections,
  isOtherValue,
  extractOtherText,
  encodeOtherValue,
  getEffectiveCellOptions,
  toFormSlug,
  resolveImageSrc,
  getTableItemColumnId,
  clusterOptionsByGroup,
  parseChecklistValues,
  formatIsoNumber,
  calculateTableColumnSummary,
  buildTableSummaryTypes,
  getEffectiveFirstSumColIdx
} from '../utils/formUtils';
import { renderFormattedText, stripMarkdownTokens } from '../utils/textFormatter';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { formatDateBySetting } from '../utils/dateFormatUtils';
import DateInput from './common/DateInput';
import { LocationInputFiller } from './form/LocationInputFiller';
import { PhotoFieldFiller } from './form/PhotoFieldFiller';
import { FormattedNumberInput } from './form/FormattedNumberInput';

const PrintFilledForm = lazy(() => import('./print/PrintFilledForm'));
const PrintBlankForm = lazy(() => import('./print/PrintBlankForm'));
const FormReport = lazy(() => import('./FormReport'));
import { 
  Eye,
  ArrowLeft, 
  CheckCircle2, 
  X, 
  Camera, 
  AlertTriangle, 
  Link2,
  PenTool,
  Pencil,
  Trash2,
  Printer,
  Star,
  Copy,
  Save,
  Share2,
  BarChart2,
  FileText,
  Check,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

const parseSubtableValue = (val: string): Record<string, string>[] => {
  try { return JSON.parse(val || '[]'); } catch { return []; }
};
const stringifySubtableValue = (rows: Record<string, string>[]): string => JSON.stringify(rows);

const buildAllGuidanceMap = (blocks?: LayoutBlockISO[]): Record<string, boolean> => {
  const nextMap: Record<string, boolean> = {};
  (blocks || []).forEach((b: any) => {
    if (b.description || b.guidance) {
      nextMap[b.id] = true;
    }
    (b.fields || []).forEach((f: any) => {
      if (f.guidance) {
        nextMap[f.id] = true;
      }
    });
    (b.tableRows || []).forEach((r: any) => {
      if (r.guidance) {
        nextMap[`${b.id}_${r.id}`] = true;
        nextMap[r.id] = true;
      }
    });
  });
  return nextMap;
};

/**
 * Tái cấu trúc danh sách dòng của khối TABLE từ snapshot formData của submission.
 * - Giữ nguyên 100% các dòng tĩnh trong block.tableRows (kể cả dòng để trắng).
 * - Phát hiện và chèn các dòng động (có trong formData) vào đúng vị trí và groupId.
 */
function reconstructTableRows(block: any, formData: SubmissionFieldSnapshot[]): any[] {
  const templateRows = block.tableRows || [];
  if (!formData || !Array.isArray(formData) || templateRows.length === 0) {
    return templateRows;
  }

  const prefix = `${block.id}_`;
  const knownColIds = new Set<string>((block.tableColumns || []).map((c: any) => String(c.id)));

  // Trích xuất các rowId xuất hiện trong formData theo đúng thứ tự (bỏ qua summary rows)
  const formDataRowIds: string[] = [];
  formData.forEach(s => {
    if (!s.id || !s.id.startsWith(prefix) || s.id.startsWith(`${prefix}summary_`)) return;
    const rest = s.id.slice(prefix.length);
    for (const colId of knownColIds) {
      if (rest.endsWith(`_${colId}`)) {
        const rowId = rest.slice(0, rest.length - colId.length - 1);
        if (rowId && !formDataRowIds.includes(rowId)) {
          formDataRowIds.push(rowId);
        }
        break;
      }
    }
  });

  const templateRowMap = new Map(templateRows.map((r: any) => [r.id, r]));
  const dynamicRowIds = formDataRowIds.filter(id => !templateRowMap.has(id));

  // Nếu không có dòng động nào, trả về danh sách template nguyên bản
  if (dynamicRowIds.length === 0) {
    return templateRows;
  }

  // Ghép các dòng động vào đúng vị trí tương đối
  const reconstructed: any[] = [];
  let currentGroupId: string | undefined = undefined;
  const insertedDynRowIds = new Set<string>();

  const dynPrecededBy = new Map<string, string>();
  for (let i = 0; i < formDataRowIds.length; i++) {
    const rId = formDataRowIds[i];
    if (!templateRowMap.has(rId) && i > 0) {
      dynPrecededBy.set(rId, formDataRowIds[i - 1]);
    }
  }

  templateRows.forEach((tRow: any) => {
    if (tRow.isGroupHeader) {
      currentGroupId = tRow.id;
    } else if (tRow.groupId) {
      currentGroupId = tRow.groupId;
    }
    reconstructed.push(tRow);

    // Chèn dòng động liền sau template row này nếu có
    let lastInsertedId = tRow.id;
    while (true) {
      const nextDyn = formDataRowIds.find(id =>
        !insertedDynRowIds.has(id) &&
        !templateRowMap.has(id) &&
        dynPrecededBy.get(id) === lastInsertedId
      );
      if (!nextDyn) break;
      insertedDynRowIds.add(nextDyn);
      reconstructed.push({
        id: nextDyn,
        isDynamic: true,
        groupId: currentGroupId
      });
      lastInsertedId = nextDyn;
    }
  });

  // Chèn các dòng động còn sót lại nếu có
  dynamicRowIds.forEach(dId => {
    if (!insertedDynRowIds.has(dId)) {
      reconstructed.push({
        id: dId,
        isDynamic: true,
        groupId: currentGroupId
      });
      insertedDynRowIds.add(dId);
    }
  });

  return reconstructed;
}


interface AutoResizingTextareaProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
}

const AutoResizingTextarea: React.FC<AutoResizingTextareaProps> = ({
  value,
  onChange,
  placeholder,
  style,
  className,
  disabled,
  readOnly
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cleanPlaceholder = stripMarkdownTokens(placeholder);
  const placeholderLines = cleanPlaceholder ? cleanPlaceholder.split('\n').length : 1;

  const adjustHeight = () => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      const minPlaceholderHeight = (!value && placeholderLines > 1) ? (placeholderLines * 19 + 14) : 34;
      el.style.height = `${Math.max(el.scrollHeight, minPlaceholderHeight, 34)}px`;
    }
  };

  useEffect(() => {
    adjustHeight();
  }, [value, placeholder]);

  return (
    <textarea
      ref={textareaRef}
      value={value}
      onChange={(e) => {
        if (!disabled && !readOnly) {
          onChange(e.target.value);
          adjustHeight();
        }
      }}
      placeholder={cleanPlaceholder}
      rows={!value && placeholderLines > 1 ? placeholderLines : 1}
      disabled={disabled}
      readOnly={readOnly}
      style={{
        width: '100%',
        resize: 'none',
        overflow: 'hidden',
        boxSizing: 'border-box',
        lineHeight: '1.4',
        fontFamily: 'inherit',
        backgroundColor: disabled || readOnly ? '#f8fafc' : undefined,
        cursor: disabled || readOnly ? 'default' : undefined,
        ...style
      }}
      className={className}
    />
  );
};

interface FormFillerProps {
  processId: string;
  formName: string;
  onBack?: () => void;
  onSubmitSuccess?: (submissionId: string) => void;
  onSubmitSuccessWithToken?: (submissionId: string, token: string) => void;
  initialSubmission?: Submission;
  editSubmissionId?: string;
  editToken?: string;
  canEditSubmission?: boolean;
  initialEditMode?: boolean;
  isPublicGuestMode?: boolean;
  readOnly?: boolean;
  isShortLinkFlow?: boolean;
  preloadedFormTemplate?: FormTemplateISO;
  initialSubmissionTab?: 'form' | 'report';
  onOpenReportBuilder?: (formId: string) => void;
}


const buildVirtualProcess = (
  formRecord: any,
  formKey: string,
  targetProcessId: string,
  foundProc: Process | null
): Process => {
  const layoutBlocks = typeof formRecord.layout_blocks === 'string'
    ? JSON.parse(formRecord.layout_blocks)
    : (formRecord.layout_blocks || formRecord.layoutBlocks || []);

  const procTitle = foundProc ? foundProc.title : 'Biểu mẫu tự do';
  const parentProcId = foundProc ? foundProc.id : (targetProcessId || 'unlinked');

  const formEntry: any = {
    formId: formRecord.form_id || formRecord.formId || formKey,
    formTitle: formRecord.form_title || formRecord.formTitle || formRecord.form_name || formRecord.formName || formKey,
    version: formRecord.version || 'v0.1',
    status: formRecord.status || 'DRAFT',
    pageSize: formRecord.page_size || formRecord.pageSize || 'A4',
    isPublic: formRecord.is_public ?? formRecord.isPublic ?? false,
    publicPermission: formRecord.public_permission ?? formRecord.publicPermission ?? 'fill',
    defaultFocusMode: formRecord.default_focus_mode ?? formRecord.defaultFocusMode ?? false,
    defaultGuidanceExpanded: formRecord.default_guidance_expanded ?? formRecord.defaultGuidanceExpanded ?? false,
    layoutBlocks
  };

  if (foundProc) {
    return {
      ...foundProc,
      workflowFormsData: {
        ...(foundProc.workflowFormsData || {}),
        [formKey]: {
          ...(foundProc.workflowFormsData?.[formKey] || {}),
          ...formEntry
        },
        ...(formRecord.form_name && formRecord.form_name !== formKey ? {
          [formRecord.form_name]: {
            ...formEntry,
            formTitle: formRecord.form_title || formRecord.form_name
          }
        } : {})
      }
    };
  }

  return {
    id: parentProcId,
    title: procTitle,
    description: 'Biểu mẫu chưa liên kết quy trình',
    version: 'V1.0',
    status: 'Active',
    steps: [],
    parentProcessId: parentProcId,
    roles: [],
    formFields: [],
    lastUpdated: formRecord.updated_at || formRecord.updatedAt || new Date().toISOString(),
    workflowFormsData: {
      [formKey]: formEntry,
      ...(formRecord.form_name && formRecord.form_name !== formKey ? {
        [formRecord.form_name]: {
          ...formEntry,
          formTitle: formRecord.form_title || formRecord.form_name
        }
      } : {})
    }
  };
};

// #endregion HELPER_COMPONENTS

function FormFillerInner({ 
  processId, 
  formName, 
  onBack, 
  onSubmitSuccess,
  onSubmitSuccessWithToken,
  initialSubmission, 
  editSubmissionId,
  editToken,
  canEditSubmission,
  initialEditMode,
  isPublicGuestMode,
  readOnly,
  isShortLinkFlow,
  preloadedFormTemplate,
  initialSubmissionTab,
  onOpenReportBuilder
}: FormFillerProps) {
// #region STATE_HOOKS — useState, useEffect, auto-save, data loading (FormFillerInner)

  // ── Synchronous SWR Cache-First Instant Paint ──
  const initialCache = useMemo(() => {
    if (preloadedFormTemplate) {
      const vProc = buildVirtualProcess(preloadedFormTemplate, formName, processId, null);
      return { process: vProc, loading: false };
    }

    try {
      const cachedFormsRaw = sessionStorage.getItem('swr_forms');
      if (cachedFormsRaw) {
        const cachedForms: any[] = JSON.parse(cachedFormsRaw);
        const formRecord = cachedForms.find((f: any) =>
          f.form_id === formName || f.form_name === formName || f.formId === formName ||
          f.form_title === formName || f.formTitle === formName
        );
        if (formRecord) {
          let foundProc: Process | null = null;
          if (processId && processId !== 'unlinked') {
            const cachedProcsRaw = sessionStorage.getItem('swr_processes');
            if (cachedProcsRaw) {
              const cachedProcs: Process[] = JSON.parse(cachedProcsRaw);
              foundProc = cachedProcs.find(p => p.id === processId) || null;
            }
          }
          const vProc = buildVirtualProcess(formRecord, formName, processId, foundProc);
          return { process: vProc, loading: false };
        }
      }
    } catch (_) {}

    return { process: null, loading: true };
  }, [formName, processId, preloadedFormTemplate]);

  const [process, setProcess] = useState<Process | null>(() => initialCache.process);
  const [loading, setLoading] = useState<boolean>(() => initialCache.loading);
  
  // Form Filler UI states
  const [formValues, setFormValues] = useState<{ [fieldId: string]: string }>({});
  const [fieldReactions, setFieldReactions] = useState<{ [fieldId: string]: string }>({});
  const [uploadedPhotos, setUploadedPhotos] = useState<{ [fieldId: string]: string[] }>({}); // fieldId -> array of keys
  const [isPhotoUploading, setIsPhotoUploading] = useState<{ [fieldId: string]: boolean }>({});
  const [operatorId, setOperatorId] = useState('');
  const [signValues, setSignValues] = useState<{ [fieldId: string]: { name: string; confirmedAt: string } | null }>({});
  const [signInputs, setSignInputs] = useState<{ [fieldId: string]: string }>({});
  const [signOpen, setSignOpen] = useState<{ [fieldId: string]: boolean }>({});
  const [submitting, setSubmitting] = useState(false);
  const [localToast, setLocalToast] = useState<{ message: string; id?: string; type?: 'success' | 'error' } | null>(null);

  useEffect(() => {
    if (localToast) {
      const timer = setTimeout(() => setLocalToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [localToast]);

  const [printCurrentSubmission, setPrintCurrentSubmission] = useState<Submission | null>(null);
  const [printBlankConfig, setPrintBlankConfig] = useState<{ template: FormTemplateISO; includeGuidance: boolean } | null>(null);
  const userInteractedGuidanceRef = useRef(false);
  const [isAllGuidanceExpanded, setIsAllGuidanceExpanded] = useState<boolean>(() => {
    const initTpl = preloadedFormTemplate || (initialCache.process?.workflowFormsData?.[formName] as FormTemplateISO | undefined);
    return initTpl?.defaultGuidanceExpanded === true || (initTpl as any)?.default_guidance_expanded === true;
  });
  const [expandedGuidanceMap, setExpandedGuidanceMap] = useState<Record<string, boolean>>(() => {
    const initTpl = preloadedFormTemplate || (initialCache.process?.workflowFormsData?.[formName] as FormTemplateISO | undefined);
    const isDefault = initTpl?.defaultGuidanceExpanded === true || (initTpl as any)?.default_guidance_expanded === true;
    return isDefault && initTpl?.layoutBlocks ? buildAllGuidanceMap(initTpl.layoutBlocks) : {};
  });
  const toggleGuidance = (fieldId: string) => {
    userInteractedGuidanceRef.current = true;
    setExpandedGuidanceMap(prev => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };
  const [submitResult, setSubmitResult] = useState<{ id: string } | null>(null);
  const [localSubmissions, setLocalSubmissions] = useState<Array<{ id: string; token?: string; status: string; submittedAt: string; signedOff: boolean }>>([]);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser } = useAuth();
  const { dateFormat } = useSettings();
  const canAdminEdit = currentUser?.role_id === 'admin' || currentUser?.role_id === 'supervisor';
  const canAmend = canAdminEdit || Boolean((canEditSubmission ?? true) && !initialSubmission?.supervisorSignoff);
  const [isEditModeActive, setIsEditModeActive] = useState<boolean>(Boolean(initialEditMode && canAmend));
  const fromProcessParam = searchParams.get('fromProcess');
  const handleBackNavigation = () => {
    if (fromProcessParam) {
      navigate('/p/' + encodeURIComponent(fromProcessParam));
    } else if (onBack) {
      onBack();
    } else {
      navigate('/processes');
    }
  };
  const [submissionTab, setSubmissionTab] = useState<'form' | 'report'>(initialSubmissionTab || 'form');
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [triggerReportPrint, setTriggerReportPrint] = useState(false);
  const [prefetchedReportTemplate, setPrefetchedReportTemplate] = useState<ReportTemplateISO | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; caption?: string } | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    if (lightboxImage) {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [lightboxImage]);

  useEffect(() => {
    if (initialSubmissionTab) {
      setSubmissionTab(initialSubmissionTab);
    }
  }, [initialSubmissionTab]);


// #endregion STATE_HOOKS

  const handleCancelEdit = () => {
// #region HANDLERS — handleCancelEdit → handlePrintWYSIWYG

    if (initialSubmission && process && rawFormTemplate) {
      const restoredValues: { [fieldId: string]: string } = {};
      const restoredReactions: { [fieldId: string]: string } = {};
      initialSubmission.formData.forEach((snapshot: any) => {
        let baseValue = snapshot.value;
        const actionMatch = snapshot.value.match(/^(.*?) \(Action: (.*?)\)$/);
        if (actionMatch) {
          baseValue = actionMatch[1];
          restoredReactions[snapshot.id] = actionMatch[2];
        }
        restoredValues[snapshot.id] = baseValue;
      });

      // Phục hồi lại danh sách dòng của TABLE về trạng thái ban đầu của submission
      const restoredTableRowsMap: { [blockId: string]: any[] } = {};
      (rawFormTemplate.layoutBlocks || []).forEach((block: any) => {
        if (block.type === 'TABLE') {
          restoredTableRowsMap[block.id] = reconstructTableRows(block, initialSubmission.formData);
        }
      });
      setTableRowsMap(restoredTableRowsMap);

      // Phục hồi lại ảnh đã tải lên cho các trường Photo
      const restoredPhotos: { [fieldId: string]: string[] } = {};
      const allPhotoFields = (rawFormTemplate.layoutBlocks || [])
        .flatMap((b: any) => b.fields || [])
        .filter((f: any) => f.type === 'photo');

      allPhotoFields.forEach((f: any, idx: number) => {
        const val = restoredValues[f.id];
        if (val && (val.startsWith('uploads/') || val.startsWith('http') || val.startsWith('data:'))) {
          restoredPhotos[f.id] = [val];
        } else if (initialSubmission.mediaUrls && initialSubmission.mediaUrls[idx]) {
          restoredPhotos[f.id] = [initialSubmission.mediaUrls[idx]];
          restoredValues[f.id] = initialSubmission.mediaUrls[idx];
        }
      });
      setUploadedPhotos(restoredPhotos);

      setFormValues(restoredValues);
      setFieldReactions(restoredReactions);
      setOperatorId(initialSubmission.operatorId || '');
    }
    setIsEditModeActive(false);
  };

  const refreshLocalSubmissions = (currentFormId?: string) => {
    const fId = currentFormId || rawFormTemplate?.formId || formName;
    if (!fId) return;
    try {
      const raw = localStorage.getItem('submission_history');
      const history = raw ? JSON.parse(raw) : {};
      const entries: Array<{ id: string; token: string }> = history[fId] || [];
      if (!Array.isArray(entries) || entries.length === 0) {
        setLocalSubmissions([]);
        return;
      }
      fetch('/api/submissions/batch-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries })
      })
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) {
            const merged = data.map((item: any) => {
              const matched = entries.find((e: any) => e.id === item.id);
              return {
                ...item,
                token: matched?.token || ''
              };
            });
            setLocalSubmissions(merged);
          }
        })
        .catch(err => {
          console.error('Failed to batch lookup local submissions:', err);
        });
    } catch (e) {
      console.error('Error reading submission history:', e);
    }
  };

  // Smart Public Link State
  const rawFormTemplate = useMemo(() => {
    if (!process?.workflowFormsData) return null;
    if (process.workflowFormsData[formName]) return process.workflowFormsData[formName] as FormTemplateISO;
    // Fallback: match by slugified title or formId
    for (const [key, tpl] of Object.entries(process.workflowFormsData)) {
      const candidate = tpl as FormTemplateISO;
      const cTitle = candidate.formTitle || key;
      const cSlug = toFormSlug(cTitle);
      if (cSlug === formName || toFormSlug(formName) === cSlug || candidate.formId === formName || key === formName) {
        return candidate;
      }
    }
    return null;
  }, [process?.workflowFormsData, formName]);

  const isPublicViewOnly = Boolean(
    (isPublicGuestMode || !currentUser) &&
    (rawFormTemplate?.publicPermission === 'view' || (rawFormTemplate as any)?.public_permission === 'view')
  );
  const effectiveReadOnly = Boolean((readOnly || isPublicViewOnly) && !isEditModeActive);

  const currentShareUrl = (() => {
    if (!initialSubmission) return '';
    const origin = window.location.origin;
    const rawTitle = rawFormTemplate?.formTitle || formName || initialSubmission.formId;
    const slug = toFormSlug(rawTitle) || initialSubmission.formId;
    if (submissionTab === 'report') {
      return `${origin}/f/${slug}/r/${initialSubmission.id}`;
    }
    return `${origin}/f/${slug}/s/${initialSubmission.id}`;
  })();

  const handleCopyCurrentLink = () => {
    if (!currentShareUrl) return;
    navigator.clipboard.writeText(currentShareUrl);
    setCopiedShareLink(true);
    setTimeout(() => setCopiedShareLink(false), 2000);
  };

  useEffect(() => {
    if (isPublicGuestMode && rawFormTemplate?.formId) {
      refreshLocalSubmissions(rawFormTemplate.formId);
    }
  }, [isPublicGuestMode, rawFormTemplate?.formId]);

  // ── Background pre-fetch: report template (non-blocking) ──
  // Chạy khi FormFiller có đủ submission + formId, để khi user bấm tab Report
  // FormReport nhận đủ 3 bypass props → render tức thì (0ms, không cần fetch)
  useEffect(() => {
    if (!rawFormTemplate?.formId || !initialSubmission) return;
    const formId = rawFormTemplate.formId;
    fetch(`/api/reports/by-form/${encodeURIComponent(formId)}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setPrefetchedReportTemplate(data as ReportTemplateISO); })
      .catch(() => {}); // Silent fail — FormReport tự fetch nếu cần
  }, [rawFormTemplate?.formId, initialSubmission?.id]);

  const isPublic = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'public') return true;
    return rawFormTemplate?.isPublic ?? (rawFormTemplate as any)?.is_public ?? false;
  }, [rawFormTemplate]);

  // ── Section Grouping & Focus / Accordion Mode ──
  const [activeSectionIndex, setActiveSectionIndex] = useState<number>(0);
  const [activeSubSectionMap, setActiveSubSectionMap] = useState<Record<number, number | null>>({ 0: 0 });
  // Initialize viewMode synchronously from preloaded / cached form template if available
  const [viewMode, setViewMode] = useState<'focus' | 'all'>(() => {
    const initTpl = preloadedFormTemplate || (initialCache.process?.workflowFormsData?.[formName] as FormTemplateISO | undefined);
    const isDefault = initTpl?.defaultFocusMode === true || (initTpl as any)?.default_focus_mode === true;
    return isDefault ? 'focus' : 'all';
  });
  const userInteractedViewModeRef = useRef(false);

  useEffect(() => {
    if (rawFormTemplate && !userInteractedViewModeRef.current) {
      const isDefaultFocus = rawFormTemplate.defaultFocusMode === true || (rawFormTemplate as any)?.default_focus_mode === true;
      setViewMode(isDefaultFocus ? 'focus' : 'all');
    }
  }, [rawFormTemplate]);

  useEffect(() => {
    if (rawFormTemplate && !userInteractedGuidanceRef.current) {
      const isDefaultGuidance = rawFormTemplate.defaultGuidanceExpanded === true || (rawFormTemplate as any)?.default_guidance_expanded === true;
      setIsAllGuidanceExpanded(isDefaultGuidance);
      if (isDefaultGuidance && rawFormTemplate.layoutBlocks) {
        setExpandedGuidanceMap(buildAllGuidanceMap(rawFormTemplate.layoutBlocks));
      } else {
        setExpandedGuidanceMap({});
      }
    }
  }, [rawFormTemplate]);

  const handleToggleViewMode = () => {
    userInteractedViewModeRef.current = true;
    setViewMode(prev => prev === 'focus' ? 'all' : 'focus');
  };

  const { preambleBlocks, sections, postambleBlocks } = useMemo(() => {
    if (!rawFormTemplate?.layoutBlocks) return { preambleBlocks: [], sections: [], postambleBlocks: [] };
    return groupBlocksIntoSections(rawFormTemplate.layoutBlocks);
  }, [rawFormTemplate?.layoutBlocks]);

  // Dynamic Table Rows state: blockId -> TableRowConfig[]
  const [tableRowsMap, setTableRowsMap] = useState<{ [blockId: string]: any[] }>({});

  // Helper to initialize table rows: preserves 100% of designed template rows without collapsing or auto-inserting extra rows
  const initSmartTableRows = (block: any): any[] => {
    return block.tableRows || [];
  };

  const handleAddTableRowToGroup = (block: any, groupHeaderId?: string) => {
    const blockId = block.id;
    const currentRows = tableRowsMap[blockId] || initSmartTableRows(block);
    const newRowId = `row_dyn_${Date.now()}`;
    const newRow = { id: newRowId, isDynamic: true, groupId: groupHeaderId };

    if (!groupHeaderId) {
      setTableRowsMap(prev => ({
        ...prev,
        [blockId]: [...currentRows, newRow]
      }));
      return;
    }

    let insertIndex = -1;
    let foundGroup = false;

    for (let i = 0; i < currentRows.length; i++) {
      const r = currentRows[i];
      if (r.id === groupHeaderId) {
        foundGroup = true;
        insertIndex = i;
        continue;
      }
      if (foundGroup) {
        if (r.isGroupHeader) break;
        insertIndex = i;
      }
    }

    const nextRows = [...currentRows];
    if (insertIndex !== -1) {
      nextRows.splice(insertIndex + 1, 0, newRow);
    } else {
      nextRows.push(newRow);
    }

    setTableRowsMap(prev => ({
      ...prev,
      [blockId]: nextRows
    }));
  };



  const handleDeleteTableRow = (blockId: string, rowId: string, block?: any) => {
    setTableRowsMap(prev => {
      const currentRows = prev[blockId] || (block ? initSmartTableRows(block) : []);
      const nextRows = currentRows.filter((r: any) => r.id !== rowId);
      return { ...prev, [blockId]: nextRows };
    });

    setFormValues(prev => {
      const nextValues = { ...prev };
      Object.keys(nextValues).forEach(key => {
        if (key.startsWith(`${blockId}_${rowId}_`)) {
          delete nextValues[key];
        }
      });
      return nextValues;
    });
  };

  // Auto-append new row when user types in the last row of a group / table
  const handleTableCellChangeWithAutoAppend = (
    block: any,
    rowId: string,
    colId: string,
    val: string,
    groupId?: string
  ) => {
    const cellKey = `${block.id}_${rowId}_${colId}`;
    setFormValues(prev => ({ ...prev, [cellKey]: val }));

    if (val && val.trim() !== '') {
      const currentRows = tableRowsMap[block.id] || initSmartTableRows(block);
      const groupRows = groupId 
        ? currentRows.filter((r: any) => r.groupId === groupId || r.id === groupId)
        : currentRows;

      const lastRowOfGroup = groupRows[groupRows.length - 1];
      if (lastRowOfGroup && lastRowOfGroup.id === rowId) {
        handleAddTableRowToGroup(block, groupId);
      }
    }
  };

  // Load initial values if editing
  useEffect(() => {
    if (initialSubmission && rawFormTemplate) {
      const restoredValues: { [fieldId: string]: string } = {};
      const restoredReactions: { [fieldId: string]: string } = {};
      
      initialSubmission.formData.forEach((snapshot: any) => {
        let baseValue = snapshot.value;
        const actionMatch = snapshot.value.match(/^(.*?) \(Action: (.*?)\)$/);
        if (actionMatch) {
          baseValue = actionMatch[1];
          restoredReactions[snapshot.id] = actionMatch[2];
        }
        
        restoredValues[snapshot.id] = baseValue;
        
        // Parse signatures if signature field
        const signBlocks = rawFormTemplate.layoutBlocks?.filter((b: any) => b.type === 'SIGN') || [];
        const isSignField = signBlocks.some((b: any) => b.fields.some((f: any) => f.id === snapshot.id));
        if (isSignField && baseValue) {
          const signMatch = baseValue.match(/^(.*?) \[Xác thực: (.*?)\]$/);
          if (signMatch) {
            setSignValues(prev => ({
              ...prev,
              [snapshot.id]: { name: signMatch[1], confirmedAt: new Date().toISOString() }
            }));
          } else {
            setSignValues(prev => ({
              ...prev,
              [snapshot.id]: { name: baseValue, confirmedAt: new Date().toISOString() }
            }));
          }
        }
      });
      
      // Tái tạo các dòng động cho khối TABLE từ snapshot formData
      const restoredTableRowsMap: { [blockId: string]: any[] } = {};
      (rawFormTemplate.layoutBlocks || []).forEach((block: any) => {
        if (block.type === 'TABLE') {
          restoredTableRowsMap[block.id] = reconstructTableRows(block, initialSubmission.formData);
        }
      });
      setTableRowsMap(restoredTableRowsMap);

      // Phục hồi lại ảnh đã tải lên cho các trường Photo
      const restoredPhotos: { [fieldId: string]: string[] } = {};
      const allPhotoFields = (rawFormTemplate.layoutBlocks || [])
        .flatMap((b: any) => b.fields || [])
        .filter((f: any) => f.type === 'photo');

      allPhotoFields.forEach((f: any, idx: number) => {
        const val = restoredValues[f.id];
        if (val && (val.startsWith('uploads/') || val.startsWith('http') || val.startsWith('data:'))) {
          restoredPhotos[f.id] = [val];
        } else if (initialSubmission.mediaUrls && initialSubmission.mediaUrls[idx]) {
          restoredPhotos[f.id] = [initialSubmission.mediaUrls[idx]];
          restoredValues[f.id] = initialSubmission.mediaUrls[idx];
        }
      });
      setUploadedPhotos(restoredPhotos);

      setFormValues(restoredValues);
      setFieldReactions(restoredReactions);
      setOperatorId(initialSubmission.operatorId || '');
    }
  }, [initialSubmission, rawFormTemplate]);

  const calculateSummaryValue = (
    col: any,
    row: any,
    block: any,
    currentValues: { [key: string]: string }
  ): number | null => {
    return calculateTableColumnSummary(
      col,
      row,
      col.summaryRows || [],
      block.tableRows || [],
      (rId, cId) => {
        if (rId === '__summary__') {
          return currentValues[`${block.id}_summary_${col.id}_${cId}`];
        }
        if (rId === '__footer_field__') {
          return currentValues[`${block.id}_${cId}`] || currentValues[cId];
        }
        return currentValues[`${block.id}_${rId}_${cId}`];
      }
    );
  };

  // Fetch process details
  const fetchProcess = async (isBackgroundRevalidate = false) => {
    try {
      if (!isBackgroundRevalidate) {
        setLoading(true);
      }

      // Fast path: if preloadedFormTemplate was passed, instant paint is ready; revalidate in background
      if (preloadedFormTemplate && process && !isBackgroundRevalidate) {
        setLoading(false);
      }

      // Parallel fetch: fetch form layout + single process details concurrently
      const formPromise = fetch(`/api/forms/${encodeURIComponent(formName)}`)
        .then(r => r.ok ? r.json() : null)
        .catch(() => null);

      const procPromise = (processId && processId !== 'unlinked')
        ? fetch(`/api/processes/${encodeURIComponent(processId)}`)
            .then(r => r.ok ? r.json() : null)
            .catch(() => null)
        : Promise.resolve(null);

      const [formRecord, foundProc] = await Promise.all([formPromise, procPromise]);

      if (formRecord) {
        const virtualProc = buildVirtualProcess(formRecord, formName, processId, foundProc);
        setProcess(virtualProc);
      } else if (foundProc) {
        setProcess(foundProc);
      } else if (!process) {
        throw new Error(`Could not load form "${formName}"`);
      }
    } catch (err) {
      console.error(err);
      if (!process) {
        alert('Error loading form details.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProcess(Boolean(initialCache.process));
  }, [processId, formName]);

  // Copy share link helper
  const handleCopyShareLink = () => {
    const rawTitle = rawFormTemplate?.formTitle || formName;
    const slug = toFormSlug(rawTitle) || encodeURIComponent(formName);
    const cleanPublicUrl = `${window.location.origin}/f/${slug}`;
    const internalUrl = `${window.location.origin}${buildFormFillPath(formName, processId)}`;
    const shareUrl = isPublic ? cleanPublicUrl : internalUrl;
    navigator.clipboard.writeText(shareUrl)
      .then(() => {
        setLocalToast({
          message: isPublic 
            ? '✓ Đã sao chép liên kết công khai vào clipboard!'
            : '✓ Đã sao chép liên kết nội bộ vào clipboard!',
          id: 'share_link'
        });
      })
      .catch((err) => {
        console.error(err);
        setLocalToast({ message: 'Không thể sao chép liên kết.', id: 'copy_error' });
      });
  };

  // When arriving from short link: App.tsx has already displayed loading screen #1.
  // Suppress FormFiller's secondary loading screen to avoid redundant transition.
  // Return null while still loading (brief blank) to avoid false "not found" error flash.
  if (loading) {
    if (isShortLinkFlow) return null;
    return (
      <div style={{ textAlign: 'center', padding: '5rem 2rem' }}>
        <div style={{ fontSize: '1.2rem', color: 'var(--text-secondary)' }}>Loading digital template form...</div>
      </div>
    );
  }

  if (!process || !process.workflowFormsData || !process.workflowFormsData[formName]) {
    return (
      <div className="paper-card" style={{ padding: '3rem 2rem', textAlign: 'center', maxWidth: '600px', margin: '2rem auto' }}>
        <X size={48} style={{ color: '#ef4444', marginBottom: '1rem' }} />
        <h3>Form template not found</h3>
        <p>Could not locate the form "{formName}" in process "{process?.title || processId}".</p>
        {onBack && (
          <button className="btn btn-secondary" onClick={onBack} style={{ marginTop: '1rem' }}>
            <ArrowLeft size={16} /> Back
          </button>
        )}
      </div>
    );
  }

  const formTemplate = (process.workflowFormsData[formName] || rawFormTemplate) as FormTemplateISO;

  const handleToggleAllGuidance = () => {
    userInteractedGuidanceRef.current = true;
    if (isAllGuidanceExpanded) {
      setExpandedGuidanceMap({});
      setIsAllGuidanceExpanded(false);
    } else {
      const tpl = rawFormTemplate || formTemplate;
      const nextMap = buildAllGuidanceMap(tpl?.layoutBlocks);
      setExpandedGuidanceMap(nextMap);
      setIsAllGuidanceExpanded(true);
    }
  };

  if (submitResult) {
    const rawTitle = rawFormTemplate?.formTitle || formName;
    const slug = toFormSlug(rawTitle) || encodeURIComponent(formName);
    const viewUrl = `${window.location.origin}/f/${slug}/s/${submitResult.id}`;
    const reportUrl = `${window.location.origin}/f/${slug}/r/${submitResult.id}`;
    return (
      <div style={{ maxWidth: '640px', margin: '3rem auto', padding: '0 1rem' }}>
        <div className="paper-card" style={{ padding: '2.5rem 2rem', textAlign: 'center' }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: '50%',
            background: '#ecfdf5',
            color: '#10b981',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1.25rem',
            fontSize: '1.75rem',
            fontWeight: 'bold'
          }}>
            ✓
          </div>
          <h3 style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.4rem' }}>
            {editSubmissionId ? 'Phiếu đã được cập nhật thành công!' : 'Phiếu đã gửi thành công!'}
          </h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.75rem' }}>
            Mã định danh phiếu: <code style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--primary)', fontSize: '1.05rem', background: 'var(--neutral-bg, #f1f5f9)', padding: '0.15rem 0.5rem', borderRadius: '4px' }}>{submitResult.id}</code>
          </p>

          <div style={{ background: 'var(--neutral-bg, #f8fafc)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1.25rem', textAlign: 'left', border: '1px solid var(--neutral-border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <Link2 size={16} style={{ color: 'var(--primary)' }} />
              <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Link xem lại & điều chỉnh phiếu của bạn:
              </span>
            </div>
            <div style={{
              background: 'var(--surface, #fff)',
              border: '1px solid var(--neutral-border)',
              borderRadius: '6px',
              padding: '0.6rem 0.85rem',
              fontSize: '0.8rem',
              color: 'var(--text-primary)',
              wordBreak: 'break-all',
              fontFamily: 'monospace',
              userSelect: 'all'
            }}>
              {viewUrl}
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%', marginTop: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
              onClick={() => {
                navigator.clipboard.writeText(viewUrl);
                setLocalToast({ message: 'Đã sao chép liên kết xem phiếu vào bộ nhớ tạm!', id: 'copied_link' });
              }}
            >
              <Copy size={15} /> Sao chép link
            </button>
          </div>

          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted, #64748b)', lineHeight: '1.5', marginBottom: '1.75rem' }}>
            💡 Bạn có thể dùng link trên để xem lại hoặc điều chỉnh phiếu từ bất kỳ thiết bị nào.<br />
            Phiếu sẽ bị khoá chỉ khi cấp quản lý đã ký xác nhận duyệt.
          </p>

          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
            <a
              href={reportUrl}
              className="btn btn-primary"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.45rem 1.1rem' }}
            >
              <BarChart2 size={15} />
              <span>Xem Báo cáo Đánh giá</span>
            </a>
            <a
              href={viewUrl}
              className="btn btn-secondary"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.45rem 1.1rem' }}
            >
              <FileText size={15} />
              <span>Xem phiếu vừa nộp</span>
            </a>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.45rem 1.1rem' }}
              onClick={() => {
                setSubmitResult(null);
                if (formTemplate?.formId) {
                  refreshLocalSubmissions(formTemplate.formId);
                }
              }}
            >
              <span>+ Điền phiếu mới</span>
            </button>
            {!isPublicGuestMode && onBack && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.45rem 1.1rem' }}
                onClick={() => {
                  setSubmitResult(null);
                  onBack();
                }}
              >
                <ArrowLeft size={15} />
                <span>Về Quản lý</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Photo uploading callback
  const handlePhotoUpload = async (fieldId: string, file: File) => {
    setIsPhotoUploading(prev => ({ ...prev, [fieldId]: true }));
    try {
      const presignRes = await fetch('/api/storage/presign-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          processId: process.id,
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

      const uploadRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': file.type || 'image/jpeg'
        },
        body: file
      });

      if (!uploadRes.ok) {
        throw new Error('Failed to upload file to Cloudflare storage.');
      }

      setUploadedPhotos(prev => ({
        ...prev,
        [fieldId]: [...(prev[fieldId] || []), pdfKey]
      }));
      setFormValues(prev => ({
        ...prev,
        [fieldId]: pdfKey
      }));
    } catch (err) {
      console.error(err);
      setLocalToast({
        message: `Lỗi tải ảnh: ${err instanceof Error ? err.message : 'Tải lên thất bại'}`,
        type: 'error'
      });
    } finally {
      setIsPhotoUploading(prev => ({ ...prev, [fieldId]: false }));
    }
  };

  // Helper: Check if a block is conditionally visible
  const evaluateBlockVisibility = (block: any, values: Record<string, string>): boolean => {
    const cond: BlockVisibilityCondition | undefined = block?.visibilityCondition;
    if (!cond || !cond.enabled) return true;

    let actualVal = '';
    if (cond.sourceType === 'table_row' && cond.triggerBlockId && cond.triggerRowId && cond.triggerColId) {
      const cellKey = `${cond.triggerBlockId}_${cond.triggerRowId}_${cond.triggerColId}`;
      actualVal = values[cellKey] || '';
    } else if (cond.sourceType === 'field' && cond.triggerFieldId) {
      actualVal = values[cond.triggerFieldId] || '';
    }

    if (!actualVal) return false;
    return (cond.expectedValues || []).includes(actualVal);
  };

  // Helper: Collect snapshots from UI state
  const buildSubmissionSnapshots = (_forPrint: boolean = false) => {
    const allFields = formTemplate?.layoutBlocks?.flatMap((b: any) => b.fields || []) || [];
    const snapshots: SubmissionFieldSnapshot[] = [];

    allFields.forEach((field: any) => {
      const val = (field.type === 'photo')
        ? (formValues[field.id] || (uploadedPhotos[field.id] || [])[0] || '')
        : formValues[field.id];
      let fieldStatus: 'PASS' | 'FAIL' = 'PASS';
      let targetRange = '';

      if (val === undefined || val === '') {
        fieldStatus = 'PASS';
        targetRange = field.targetRange || (field.unit ? `Unit: ${field.unit}` : 'N/A');
      } else if (field.type === 'number') {
        const numVal = parseFloat(val);
        const minVal = field.minSpec ?? -Infinity;
        const maxVal = field.maxSpec ?? Infinity;
        const hasMin = field.minSpec !== undefined && field.minSpec !== null;
        const hasMax = field.maxSpec !== undefined && field.maxSpec !== null;
        if (hasMin && hasMax) {
          targetRange = `${field.minSpec} - ${field.maxSpec} ${field.unit || ''}`;
        } else if (hasMin) {
          targetRange = `>= ${field.minSpec} ${field.unit || ''}`;
        } else if (hasMax) {
          targetRange = `<= ${field.maxSpec} ${field.unit || ''}`;
        } else {
          targetRange = field.unit ? `Unit: ${field.unit}` : '';
        }
        if (isNaN(numVal) || numVal < minVal || numVal > maxVal) {
          fieldStatus = 'FAIL';
        }
      } else if (field.type === 'radio' || field.type === 'checkbox' || field.type === 'select') {
        targetRange = field.options ? field.options.filter((o: any) => o.isPass).map((o: any) => o.label).join(' / ') : (field.targetRange || 'Checked & Ok');
        if (field.type === 'checkbox') {
          const selectedVals = parseChecklistValues(val);
          if (selectedVals.length > 0) {
            const hasFail = selectedVals.some(v => {
              const opt = field.options?.find((o: any) => o.value === v || (isOtherValue(v) && (o.isOther || o.value === '__other__')));
              return opt && !opt.isPass;
            });
            if (hasFail) {
              fieldStatus = 'FAIL';
            }
          }
        } else {
          const selectedOpt = field.options?.find((o: any) => o.value === val || o.label === val || (isOtherValue(val) && (o.isOther || o.value === '__other__')));
          if (selectedOpt && selectedOpt.isPass === false) {
            fieldStatus = 'FAIL';
          }
        }
      } else {
        targetRange = field.targetRange || 'N/A';
      }

      const actionText = fieldReactions[field.id]?.trim() ? ` (Action: ${fieldReactions[field.id]})` : '';

      snapshots.push({
        id: field.id,
        checkItem: field.checkItem,
        locationCode: field.locationCode || 'N/A',
        targetRange,
        reactionProtocol: field.reactionProtocol,
        value: (val || '') + (fieldStatus === 'FAIL' ? actionText : ''),
        status: fieldStatus
      });
    });

    // Collect regular table values dynamically (supporting both template rows & dynamic rows)
    formTemplate?.layoutBlocks?.forEach((block: any) => {
      if (block.type === 'TABLE' && block.tableColumns) {
        const activeRows = tableRowsMap[block.id] || block.tableRows || [];
        activeRows.forEach((row: any, rIdx: number) => {
          if (row.isGroupHeader) return;

          const isDynamicRow = Boolean(row.isDynamic || row.id?.startsWith('row_dyn_'));
          
          // Quy tắc: Dòng động hoàn toàn trắng ở tất cả các cột sẽ được tự động bỏ qua (không lưu)
          if (isDynamicRow) {
            const hasAnyValue = block.tableColumns.some((col: any) => {
              if (col.type === 'static_text') return false;
              const key = `${block.id}_${row.id}_${col.id}`;
              const val = formValues[key];
              return val !== undefined && val !== null && String(val).trim() !== '';
            });
            if (!hasAnyValue) {
              return; // Bỏ qua dòng động trắng
            }
          }

          const staticCols = block.tableColumns.filter((c: any) => c.type === 'static_text');
          const staticLabel = staticCols.length > 0 
            ? staticCols.map((c: any) => block.tableData?.[row.id]?.[c.id] || '').join(' ').trim() 
            : '';
          const rowLabel = staticLabel || `Dòng ${rIdx + 1}`;

          block.tableColumns.forEach((col: any) => {
            if (col.type !== 'static_text') {
              const key = `${block.id}_${row.id}_${col.id}`;
              const val = formValues[key] || '';
              snapshots.push({
                id: key,
                checkItem: `${rowLabel} - ${col.label}`,
                locationCode: 'N/A',
                targetRange: 'Nhập liệu',
                reactionProtocol: '',
                value: val,
                status: 'PASS'
              });
            }
          });
        });

        // Collect summary row values
        block.tableColumns.forEach((col: any) => {
          if (col.type === 'number' && col.summaryRows) {
            col.summaryRows.forEach((sRow: any) => {
              const key = `${block.id}_summary_${col.id}_${sRow.id}`;
              const val = calculateSummaryValue(col, sRow, block, formValues);
              snapshots.push({
                id: key,
                checkItem: `Hàng cộng (${col.label}): ${sRow.label}`,
                locationCode: 'N/A',
                targetRange: 'Tính toán chân bảng',
                reactionProtocol: '',
                value: val !== null ? String(val) : '',
                status: 'PASS'
              });
            });
          }
        });

        // Collect footer fields values (e.g. Tiền tệ, Tỷ giá)
        const { summaryTypes } = buildTableSummaryTypes(block.tableColumns || [], { dedupeByLabel: true });
        const processedFooterFieldIds = new Set<string>();
        summaryTypes.forEach(sRow => {
          (sRow.footerFields || []).forEach((f: any) => {
            if (processedFooterFieldIds.has(f.id)) return;
            processedFooterFieldIds.add(f.id);
            const key = `${block.id}_${f.id}`;
            const defaultVal = f.type === 'select' ? (f.options?.[0]?.value ?? '') : '';
            const val = formValues[key] !== undefined ? formValues[key] : defaultVal;
            snapshots.push({
              id: key,
              checkItem: `Chân bảng: ${f.checkItem || f.label || f.id}`,
              locationCode: 'N/A',
              targetRange: 'Trường phụ chân bảng',
              reactionProtocol: '',
              value: String(val ?? ''),
              status: 'PASS'
            });
          });
        });
      }
    });

    // Collect matrix table values dynamically
    formTemplate?.layoutBlocks?.forEach((block: any) => {
      if (block.type === 'MATRIX_TABLE' && block.matrixConfig) {
        const config = block.matrixConfig;
        for (let rIdx = 0; rIdx < config.rowCount; rIdx++) {
          config.columns.forEach((colName: string, cIdx: number) => {
            const key = `${block.id}_row_${rIdx}_col_${cIdx}`;
            const val = formValues[key] || '';
            snapshots.push({
              id: key,
              checkItem: `${config.rowHeader} ${rIdx + 1} - ${colName || `Cột ${cIdx + 1}`}`,
              locationCode: 'N/A',
              targetRange: 'Tally Count',
              reactionProtocol: '',
              value: val || '0',
              status: 'PASS'
            });
          });
          if (config.showNotesColumn) {
            const noteKey = `${block.id}_row_${rIdx}_note`;
            const noteVal = formValues[noteKey] || '';
            if (noteVal.trim()) {
              snapshots.push({
                id: noteKey,
                checkItem: `${config.rowHeader} ${rIdx + 1} - Ghi chú`,
                locationCode: 'N/A',
                targetRange: 'Ghi chú',
                reactionProtocol: '',
                value: noteVal,
                status: 'PASS'
              });
            }
          }
        }
      }
    });

    // Collect SIGN block signatures dynamically
    const signBlocks = formTemplate?.layoutBlocks?.filter((b: any) => b.type === 'SIGN') || [];
    signBlocks.forEach((block: any) => {
      (block.fields || []).forEach((f: any) => {
        const sv = signValues[f.id];
        if (sv) {
          snapshots.push({
            id: f.id,
            checkItem: f.checkItem,
            locationCode: `SIGN_${f.id}`,
            targetRange: 'Chữ ký điện tử',
            reactionProtocol: f.reactionProtocol || 'Ký và ghi rõ họ tên',
            value: `${sv.name} [Xác thực: ${new Date(sv.confirmedAt).toLocaleString('vi-VN')}]`,
            status: 'PASS'
          });
        }
      });
    });

    const titleBlock = formTemplate?.layoutBlocks?.find((b: any) => b.type === 'TITLE' && b.showDate);
    if (titleBlock) {
      snapshots.push({
        id: '__title_date__',
        checkItem: 'Ngày',
        locationCode: 'TITLE',
        targetRange: 'Ngày kiểm tra',
        reactionProtocol: '',
        value: formValues['__title_date__'] || '',
        status: 'PASS'
      });
    }

    return { snapshots };
  };

  // Submit filled form
  const handleSubmitForm = async () => {
    const signBlocks = formTemplate.layoutBlocks?.filter((b: any) => b.type === 'SIGN' && b.fields.length > 0) || [];
    const mandatorySignField = signBlocks[0]?.fields[0];
    const hasSignBlock = !!mandatorySignField;

    if (hasSignBlock && !signValues[mandatorySignField.id]?.name?.trim()) {
      alert(`Vui lòng ký xác nhận tại ô chữ ký bắt buộc ("${mandatorySignField.checkItem}") trước khi nộp phiếu.`);
      return;
    }

    if (!hasSignBlock && !operatorId.trim()) {
      alert('Vui lòng nhập họ và tên người điền phiếu.');
      return;
    }

    const effectiveOperatorId = hasSignBlock
      ? signValues[mandatorySignField.id]!.name
      : operatorId;

    // Tạo bản copy formTemplate với layout_blocks đã lọc bỏ khối ẩn bởi conditional logic
    const visibleTemplate = formTemplate ? {
      ...formTemplate,
      layoutBlocks: (formTemplate.layoutBlocks || []).filter(
        (b: any) => evaluateBlockVisibility(b, formValues)
      )
    } : formTemplate;
    const validationResult = validateFormSubmission(visibleTemplate, formValues);
    if (!validationResult.isValid) {
      alert(validationResult.errors.join('\n'));
      return;
    }

    const targetSubId = editSubmissionId || (isEditModeActive ? initialSubmission?.id : undefined);

    try {
      const { snapshots } = buildSubmissionSnapshots(false);

      const allMediaKeys: string[] = [];
      Object.values(uploadedPhotos).forEach(keys => {
        allMediaKeys.push(...keys);
      });

      setSubmitting(true);
      const isEditOperation = Boolean(targetSubId);
      
      const payload: any = {
        id: targetSubId,
        processId: process.id,
        formId: formTemplate.formId,
        formVersion: formTemplate.version,
        operatorId: effectiveOperatorId,
        status: 'SUBMITTED',
        formData: snapshots,
        mediaUrls: isEditOperation ? (initialSubmission?.mediaUrls || []) : allMediaKeys
      };

      const resolvedEditToken = editToken ||
        initialSubmission?.accessToken ||
        (initialSubmission as any)?.access_token ||
        (() => {
          try {
            const raw = localStorage.getItem('submission_history');
            if (raw) {
              const hist = JSON.parse(raw);
              for (const fId of Object.keys(hist)) {
                const found = (hist[fId] || []).find((e: any) => e.id === targetSubId);
                if (found?.token) return found.token;
              }
            }
          } catch (_) {}
          return undefined;
        })();

      if (isEditOperation && resolvedEditToken) {
        payload.accessToken = resolvedEditToken;
      }

      if (isEditOperation && allMediaKeys.length > 0) {
        const uniqueKeys = new Set([...(initialSubmission?.mediaUrls || []), ...allMediaKeys]);
        payload.mediaUrls = Array.from(uniqueKeys);
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const jwtToken = localStorage.getItem('jwt_token');
      if (jwtToken) {
        headers['Authorization'] = `Bearer ${jwtToken}`;
      }
 
      const res = await fetch(isEditOperation ? `/api/submissions/${targetSubId}` : '/api/submissions', {
        method: isEditOperation ? 'PUT' : 'POST',
        headers,
        body: JSON.stringify(payload)
      });
 
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Submission server error');
      }
      const resData = await res.json();
      const finalId = resData.id || targetSubId;
      const returnedAccessToken: string | undefined = resData.accessToken || resolvedEditToken;

      // Update localStorage submission_history
      if (returnedAccessToken && finalId && (formTemplate?.formId || formName)) {
        try {
          const storageKey = 'submission_history';
          const rawHistory = localStorage.getItem(storageKey);
          const historyObj: Record<string, Array<{ id: string; token: string }>> = rawHistory ? JSON.parse(rawHistory) : {};
          const targetFormKey = formTemplate?.formId || formName;
          const currentList = historyObj[targetFormKey] || [];
          const filtered = currentList.filter(item => item.id !== finalId);
          historyObj[targetFormKey] = [{ id: finalId, token: returnedAccessToken }, ...filtered];
          localStorage.setItem(storageKey, JSON.stringify(historyObj));
        } catch (e) {
          console.error('Failed to update submission_history in localStorage:', e);
        }
      }
       
      if (isEditModeActive && initialSubmission) {
        initialSubmission.formData = snapshots;
        initialSubmission.status = 'SUBMITTED';
        initialSubmission.operatorId = effectiveOperatorId;
        initialSubmission.submittedAt = new Date().toISOString();
        setIsEditModeActive(false);
        const successMsg = `Đã cập nhật bản ghi thành công! (Mã: ${finalId})`;
        setLocalToast({ message: successMsg, id: finalId, type: 'success' });
        if (onSubmitSuccess) {
          onSubmitSuccess(finalId);
        }
      } else {
        // Reset active editing states
        setFormValues({});
        setFieldReactions({});
        setUploadedPhotos({});
        setOperatorId('');
        setSignValues({});
        setSignInputs({});
        setSignOpen({});

        if (!isEditOperation) {
          // Unified Smart Success Screen for ALL users (Guest + Admin)
          setSubmitResult({ id: finalId });
        } else {
          const successMsg = `Đã cập nhật phiếu thành công! (Mã: ${finalId})`;
          setLocalToast({ message: successMsg, id: finalId, type: 'success' });

          if (onSubmitSuccessWithToken && returnedAccessToken) {
            onSubmitSuccessWithToken(finalId, returnedAccessToken);
          } else if (onSubmitSuccess) {
            onSubmitSuccess(finalId);
          } else if (onBack) {
            onBack();
          }
        }
      }
    } catch (err) {
      console.error(err);
      const errMsg = err instanceof Error ? err.message : 'Server error';
      setLocalToast({ message: `Lỗi khi lưu phiếu: ${errMsg}`, id: targetSubId || '', type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  // WYSIWYG 1-Click Print Handler: detects current context (viewing, empty, draft/partial)
  const handlePrintWYSIWYG = () => {
    if (submissionTab === 'report') {
      setTriggerReportPrint(true);
      return;
    }

    if (initialSubmission && !isEditModeActive) {
      setPrintCurrentSubmission(initialSubmission);
      return;
    }

    // Check whether form currently has any entered/draft data
    const hasEnteredData = 
      Object.values(formValues).some(v => v !== undefined && v !== null && String(v).trim() !== '') ||
      Object.values(uploadedPhotos).some(photos => photos && photos.length > 0) ||
      Object.values(signValues).some(sign => sign && Boolean(sign.name));

    if (!hasEnteredData) {
      setPrintBlankConfig({
        template: rawFormTemplate || formTemplate,
        includeGuidance: isAllGuidanceExpanded
      });
      return;
    }

    const signBlocks = formTemplate?.layoutBlocks?.filter((b: any) => b.type === 'SIGN' && b.fields.length > 0) || [];
    const mandatorySignField = signBlocks[0]?.fields[0];
    const effectiveOperatorId = mandatorySignField && signValues[mandatorySignField.id]
      ? signValues[mandatorySignField.id]!.name
      : operatorId;

    const { snapshots } = buildSubmissionSnapshots(true);
    const allMediaKeys: string[] = [];
    Object.values(uploadedPhotos).forEach(keys => {
      allMediaKeys.push(...keys);
    });
    snapshots.forEach(s => {
      if (s.value && s.value.startsWith('uploads/') && !allMediaKeys.includes(s.value)) {
        allMediaKeys.push(s.value);
      }
    });

    const draftSub: Submission = {
      id: editSubmissionId || `draft_${Date.now()}`,
      processId: processId,
      formId: formTemplate.formId,
      formVersion: formTemplate.version,
      operatorId: effectiveOperatorId || 'DRAFT',
      submittedAt: new Date().toISOString(),
      status: 'SUBMITTED',
      formData: snapshots,
      mediaUrls: allMediaKeys
    };
    setPrintCurrentSubmission(draftSub);
  };
// #endregion HANDLERS


  // Print draft current filled form overlay
  if (printCurrentSubmission && formTemplate) {
    return (
      <Suspense fallback={null}>
        <PrintFilledForm
          submission={printCurrentSubmission}
          formTemplate={formTemplate}
          onClose={() => setPrintCurrentSubmission(null)}
        />
      </Suspense>
    );
  }

  // Print blank questionnaire (with or without guidance overlay)
  if (printBlankConfig) {
    return (
      <Suspense fallback={null}>
        <PrintBlankForm
          template={printBlankConfig.template}
          includeGuidance={printBlankConfig.includeGuidance}
          onClose={() => setPrintBlankConfig(null)}
        />
      </Suspense>
    );
  }

  const renderBlock = (block: any, index: number, currentList?: any[], hideH1Title?: boolean, hideH2Title?: boolean) => {
    const list = currentList || formTemplate?.layoutBlocks || [];
    if (block.type === 'PAGE_BREAK') return null;
    if ((!block.fields || block.fields.length === 0) && block.type !== 'TITLE' && block.type !== 'SECTION_LABEL' && block.type !== 'TABLE') return null;

    // ── CONDITIONAL VISIBILITY: ẩn khối nếu điều kiện không thỏa mãn ──
    // formValues KHÔNG bị xóa → dữ liệu bảo toàn 100% khi ẩn/hiện
    if (!evaluateBlockVisibility(block, formValues)) {
      return null;
    }

    // Tìm khối HIỂN THỊ gần nhất phía trước (bỏ qua các khối bị ẩn bởi conditional logic)
    let prevBlock: any = undefined;
    for (let i = index - 1; i >= 0; i--) {
      if (evaluateBlockVisibility(list[i], formValues)) {
        prevBlock = list[i];
        break;
      }
    }
    const isSeamless = isSeamlessTableBlock(block, prevBlock);
    const isPrevSection = prevBlock?.type === 'SECTION_LABEL' && getEffectiveTitleFormat(prevBlock) !== 'NONE';

    if (block.type === 'SECTION_LABEL') {
      const titleFmt = getEffectiveTitleFormat(block);
      if (titleFmt === 'NONE') return null;
      return (
        <div key={block.id} id={`form-section-${block.id}`} style={titleFmt === 'H1' ? {
          padding: '0.15rem 0',
          marginTop: index === 0 ? '0' : '24px',
          marginBottom: '8px'
        } : titleFmt === 'H2' ? {
          padding: '0.15rem 0',
          marginTop: index === 0 ? '0' : '24px',
          marginBottom: '8px'
        } : {
          padding: '0.2rem 0',
          marginTop: index === 0 ? '0' : '20px',
          marginBottom: '6px'
        }}>
                {titleFmt === 'H1' ? (
                  <h2 style={{
                    margin: '0 0 4px 0',
                    fontSize: '1.15rem',
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.6px'
                  }}>
                    {renderFormattedText(block.title)}
                  </h2>
                ) : titleFmt === 'H2' ? (
                  <h3 style={{
                    margin: '0 0 6px 0',
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    borderLeft: '3px solid var(--primary)',
                    paddingLeft: '8px',
                    background: 'transparent'
                  }}>
                    {renderFormattedText(block.title)}
                  </h3>
                ) : (
                  <div style={{ margin: '0 0 4px 0', fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {renderFormattedText(block.title)}
                  </div>
                )}
                {block.description && (
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                    {renderFormattedText(block.description)}
                  </p>
                )}
              </div>
            );
          }

          const blockTitleFmt = getEffectiveTitleFormat(block);

          let blockMarginTop = '0px';
          if (index > 0) {
            if (isSeamless) {
              blockMarginTop = '-1px';
            } else if (isPrevSection) {
              blockMarginTop = '0px';
            } else {
              blockMarginTop = '16px';
            }
          }

          return (
            <div key={block.id} style={{
              border: 'none',
              borderRadius: '0',
              padding: '0',
              marginTop: blockMarginTop,
              background: 'transparent',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}>
              {blockTitleFmt !== 'NONE' && block.type !== 'TITLE' && !(hideH1Title && blockTitleFmt === 'H1') && !(hideH2Title && blockTitleFmt === 'H2') && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  {blockTitleFmt === 'H1' ? (
                    <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.6px', color: 'var(--text-primary)' }}>
                      {renderFormattedText(block.title)}
                    </h2>
                  ) : blockTitleFmt === 'H2' ? (
                    <div style={{ padding: '2px 0 2px 8px', background: 'transparent', borderLeft: '3px solid var(--primary)', fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                      {renderFormattedText(block.title)}
                    </div>
                  ) : (
                    <div style={{ margin: 0, fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                      {renderFormattedText(block.title)}
                    </div>
                  )}
                  {block.type === 'TABLE' && (block.description || block.guidance) && (
                    <button
                      type="button"
                      onClick={() => toggleGuidance(block.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        padding: '1px 6px',
                        fontSize: '0.72rem',
                        fontWeight: 500,
                        borderRadius: '4px',
                        border: `1px solid ${expandedGuidanceMap[block.id] ? '#0d9488' : 'var(--neutral-border)'}`,
                        background: expandedGuidanceMap[block.id] ? '#f0fdfa' : '#f8fafc',
                        color: expandedGuidanceMap[block.id] ? '#0f766e' : 'var(--text-secondary)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        lineHeight: 1.3,
                        userSelect: 'none'
                      }}
                      title={expandedGuidanceMap[block.id] ? "Thu gọn hướng dẫn" : "Xem hướng dẫn chung cho bảng"}
                    >
                      <span>💡</span>
                      <span>Guidance</span>
                      {expandedGuidanceMap[block.id] ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                    </button>
                  )}
                </div>
              )}

              {/* 1. TITLE BLOCK */}
              {block.type === 'TITLE' && (() => {
                const hasRecordNumber = Boolean(block.showRecordNumber);
                const hasDate = Boolean(block.showDate);
                const recordLabel = block.recordNumberLabel || 'Số';
                const dateLabel = block.dateLabel || 'Ngày';
                const position = block.datePosition || 'A';
                const currentRecordId = initialSubmission?.id || editSubmissionId;

                const recordValueDisplay = currentRecordId ? (
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {currentRecordId}
                  </span>
                ) : (
                  <span style={{ fontStyle: 'italic', color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                    [Tự động tạo khi lưu]
                  </span>
                );

                const dateValueDisplay = readOnly ? (
                  <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                    {formValues['__title_date__'] ? (formatDateBySetting(formValues['__title_date__'], dateFormat) || '—') : '—'}
                  </span>
                ) : (
                  <DateInput
                    value={formValues['__title_date__'] || ''}
                    onChange={(iso) => setFormValues(prev => ({ ...prev, '__title_date__': iso }))}
                    style={{ padding: '0.2rem 0.4rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', width: '136px' }}
                  />
                );

                const renderTopRightCluster = (hasRecordNumber || hasDate) && position === 'A' && (
                  <div style={{
                    position: 'absolute',
                    right: 0,
                    top: '0.5rem',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '4px',
                    fontSize: '0.82rem',
                    lineHeight: 1.3
                  }}>
                    {hasRecordNumber && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontWeight: 600 }}>{recordLabel}:</span>
                        {recordValueDisplay}
                      </div>
                    )}
                    {hasDate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontWeight: 600 }}>{dateLabel}:</span>
                        {dateValueDisplay}
                      </div>
                    )}
                  </div>
                );

                const renderCenterDuo = (hasRecordNumber || hasDate) && position === 'B' && (
                  <div style={{
                    marginTop: '0.5rem',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '0.82rem',
                    lineHeight: 1.3,
                    flexWrap: 'wrap'
                  }}>
                    {hasRecordNumber && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontWeight: 600 }}>{recordLabel}:</span>
                        {recordValueDisplay}
                      </div>
                    )}
                    {hasRecordNumber && hasDate && <span style={{ color: 'var(--neutral-border)' }}>•</span>}
                    {hasDate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontWeight: 600 }}>{dateLabel}:</span>
                        {dateValueDisplay}
                      </div>
                    )}
                  </div>
                );

                return (
                  <div style={{ textAlign: 'center', padding: '0.5rem 0', position: 'relative' }}>
                    {renderTopRightCluster}
                    <h1 style={{ fontSize: '1.25rem', fontWeight: 800, margin: '0 0 0.25rem 0', textTransform: 'uppercase' }}>{block.title}</h1>
                    <p style={{ fontSize: '0.82rem', fontStyle: 'italic', color: 'var(--text-secondary)', margin: 0 }}>
                      {(block.fields || [])[0]?.checkItem}
                    </p>
                    {renderCenterDuo}
                  </div>
                );
              })()}

              {/* 2. INFO GRID BLOCK */}

              {block.type === 'INFO_GRID' && (
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: getInfoGridTemplateColumns(block),
                  gridAutoFlow: 'row dense',
                  gap: '1rem'
                }}>
                  {(block.fields || []).map((field: any) => {
                    const value = formValues[field.id] || '';
                    const inputStyle = { padding: '0.45rem 0.6rem', fontSize: '0.82rem', border: '1px solid #e2e8f0', borderRadius: '4px', width: '100%', height: '36px', backgroundColor: '#f8fafc' };
                    const parsedRSpan = field.type === 'subtable' ? undefined : (field.rowSpan ? Number(field.rowSpan) : (field.type === 'location' && field.showMiniMap !== false ? 2 : undefined));
                    const rSpan = parsedRSpan && !isNaN(parsedRSpan) && parsedRSpan > 1 ? parsedRSpan : undefined;
                    const cSpan = field.type === 'subtable' ? -1 : (field.colSpan ? Number(field.colSpan) : undefined);

                    if (field.type === 'label') {
                      return (
                        <div 
                          key={field.id} 
                          style={{ 
                            gridRow: rSpan ? `span ${rSpan}` : undefined,
                            gridColumn: cSpan && cSpan > 1 ? `span ${cSpan}` : cSpan === -1 ? '1 / -1' : undefined,
                            display: 'block', 
                            padding: '0.45rem 0',
                            width: '100%'
                          }}
                        >
                          <div style={{ fontSize: '0.82rem', fontWeight: 400, color: 'var(--text-primary)', wordBreak: 'break-word', lineHeight: 1.5, width: '100%' }}>
                            {renderFormattedText(field.checkItem)}
                          </div>
                        </div>
                      );
                    }

                    if (field.type === 'image') {
                      const resolvedSrc = resolveImageSrc(field.imageUrl);
                      const widthMode = field.imageWidthMode || 'full';
                      const isBleed = widthMode === 'bleed';
                      const isFit = widthMode === 'fit';

                      const imgStyle: React.CSSProperties = isFit ? {
                        maxWidth: '480px',
                        width: '100%',
                        aspectRatio: field.imageAspectRatio === '16:9' ? '16/9' : field.imageAspectRatio === '4:3' ? '4/3' : field.imageAspectRatio === '1:1' ? '1/1' : undefined,
                        objectFit: 'contain',
                        borderRadius: '4px',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                        cursor: 'zoom-in'
                      } : {
                        width: '100%',
                        height: 'auto',
                        aspectRatio: field.imageAspectRatio === '16:9' ? '16/9' : field.imageAspectRatio === '4:3' ? '4/3' : field.imageAspectRatio === '1:1' ? '1/1' : undefined,
                        objectFit: 'contain',
                        borderRadius: isBleed ? '0' : '4px',
                        boxShadow: isBleed ? 'none' : '0 1px 3px rgba(0,0,0,0.08)',
                        cursor: 'zoom-in'
                      };

                      return (
                        <div 
                          key={field.id} 
                          style={{ 
                            gridRow: rSpan ? `span ${rSpan}` : undefined,
                            gridColumn: cSpan && cSpan > 1 ? `span ${cSpan}` : cSpan === -1 ? '1 / -1' : undefined,
                            display: 'flex', 
                            flexDirection: 'column',
                            alignItems: 'center',
                            padding: isBleed ? '0' : '0.45rem 0',
                            width: '100%'
                          }}
                        >
                          {resolvedSrc ? (
                            <img
                              src={resolvedSrc}
                              loading="lazy"
                              alt={field.imageCaption || field.checkItem || 'Reference image'}
                              onClick={() => setLightboxImage({ src: resolvedSrc, caption: field.imageCaption || field.checkItem })}
                              style={imgStyle}
                              title="Nhấp để phóng to toàn màn hình"
                            />
                          ) : (
                            <div style={{ fontSize: '0.75rem', color: '#94a3b8', fontStyle: 'italic', padding: '12px' }}>
                              [Chưa tải ảnh]
                            </div>
                          )}
                          {field.imageCaption && (
                            <div style={{ fontSize: '0.74rem', color: '#64748b', fontStyle: 'italic', marginTop: '4px', textAlign: 'center', width: '100%' }}>
                              {field.imageCaption}
                            </div>
                          )}
                        </div>
                      );
                    }

                    const isExpanded = !!expandedGuidanceMap[field.id];
                    const cleanLabel = sanitizeLabel(field.checkItem);
                    return (
                      <div 
                        key={field.id} 
                        style={{ 
                          gridRow: rSpan ? `span ${rSpan}` : undefined,
                          gridColumn: cSpan && cSpan > 1 ? `span ${cSpan}` : cSpan === -1 ? '1 / -1' : undefined,
                          alignSelf: (field.type === 'photo' || (field.type === 'location' && field.showMiniMap !== false)) ? 'stretch' : 'start',
                          height: (field.type === 'photo' || (field.type === 'location' && field.showMiniMap !== false)) ? '100%' : 'auto',
                          display: 'flex', 
                          flexDirection: 'column', 
                          gap: '0.35rem',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <label 
                            onClick={() => field.guidance && toggleGuidance(field.id)}
                            style={{ 
                              fontSize: '0.82rem', 
                              fontWeight: 500, 
                              color: 'var(--text-primary)', 
                              whiteSpace: 'pre-wrap', 
                              wordBreak: 'break-word', 
                              lineHeight: 1.4,
                              minHeight: '1.4em',
                              margin: 0,
                              flex: 1,
                              cursor: field.guidance ? 'pointer' : 'default',
                              userSelect: cleanLabel ? 'auto' : 'none'
                            }}
                          >
                            {cleanLabel ? renderFormattedText(cleanLabel) : '\u00A0'}
                          </label>
                          {field.guidance && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGuidance(field.id);
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                background: isExpanded ? '#f0fdfa' : '#f8fafc',
                                border: `1px solid ${isExpanded ? '#0d9488' : 'var(--neutral-border)'}`,
                                borderRadius: '4px',
                                padding: '1px 6px',
                                fontSize: '0.72rem',
                                color: isExpanded ? '#0f766e' : 'var(--text-secondary)',
                                cursor: 'pointer',
                                verticalAlign: 'middle',
                                fontWeight: 500,
                                transition: 'all 0.15s ease',
                                flexShrink: 0
                              }}
                              title={isExpanded ? "Thu gọn hướng dẫn" : "Xem hướng dẫn điền câu hỏi"}
                            >
                              <span>💡</span>
                              <span>Guidance</span>
                              {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                            </button>
                          )}
                        </div>
                        {isExpanded && field.guidance && (
                          <div style={{
                            marginTop: '2px',
                            marginBottom: '4px',
                            padding: '6px 10px',
                            background: '#f8fafc',
                            borderLeft: '3px solid #0d9488',
                            borderRadius: '3px',
                            fontSize: '0.78rem',
                            color: 'var(--text-primary)',
                            lineHeight: 1.5,
                            boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                          }}>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                              <span style={{ color: '#0d9488', flexShrink: 0, marginTop: '2px', fontSize: '0.82rem' }}>💡</span>
                              <div style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
                                {renderFormattedText(field.guidance)}
                              </div>
                            </div>
                          </div>
                        )}
                        {field.type === 'date' ? (
                          field.dateMode === 'range' ? (() => {
                            const parts = (value || '').split(' - ');
                            const sDate = parts[0] || '';
                            const eDate = parts[1] || '';
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', width: '100%' }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <DateInput
                                    value={sDate}
                                    onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: `${val} - ${eDate}` }))}
                                    style={inputStyle}
                                  />
                                </div>
                                <span style={{ color: '#94a3b8', fontSize: '0.85rem', fontWeight: 600, flexShrink: 0 }}>~</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <DateInput
                                    value={eDate}
                                    onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: `${sDate} - ${val}` }))}
                                    style={inputStyle}
                                  />
                                </div>
                              </div>
                            );
                          })() : (
                            <DateInput
                              value={value}
                              onChange={(iso) => setFormValues(prev => ({ ...prev, [field.id]: iso }))}
                              style={inputStyle}
                            />
                          )
                        ) : field.type === 'time' ? (
                          field.timeMode === 'dual' ? (() => {
                            const parts = (value || '').split(' - ');
                            const sTime = parts[0] || '';
                            const eTime = parts[1] || '';
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', width: '100%' }}>
                                <input 
                                  type="time" 
                                  value={sTime} 
                                  title="Từ giờ"
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormValues(prev => ({ ...prev, [field.id]: `${val} - ${eTime}` }));
                                  }}
                                  style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                                />
                                <span style={{ color: '#94a3b8', fontSize: '0.85rem', fontWeight: 600, flexShrink: 0 }}>~</span>
                                <input 
                                  type="time" 
                                  value={eTime} 
                                  title="Đến giờ"
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormValues(prev => ({ ...prev, [field.id]: `${sTime} - ${val}` }));
                                  }}
                                  style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                                />
                              </div>
                            );
                          })() : (
                            <input 
                              type="time"
                              value={value}
                              onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                              style={inputStyle}
                            />
                          )
                        ) : field.type === 'checkbox' ? (() => {
                          const isOptionC = getAutoCheckboxLayoutMode(field, block.columns) === 'OPTION_C';
                          const rawOptions = field.options ?? [{ label: 'Có', value: 'YES' }, { label: 'Không', value: 'NO' }];
                          const clusters = clusterOptionsByGroup(rawOptions, field.optionGroups).filter(c => c.options.length > 0);
                          const hasAnyGroups = clusters.some(c => !!c.groupName) || ((field.optionGroups || []).length > 0);
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                              {clusters.map((cluster, cIdx) => {
                                const isClusterLong = hasLongOptions(cluster.options);
                                return (
                                <div key={cluster.groupName || cIdx} style={{ display: 'flex', flexDirection: 'column', gap: '3px', width: '100%' }}>
                                  {cluster.groupName && (
                                    <div style={{
                                      fontSize: '0.72rem',
                                      fontWeight: 700,
                                      letterSpacing: '0.04em',
                                      textTransform: 'uppercase',
                                      color: 'var(--text-secondary)',
                                      marginTop: cIdx > 0 ? '8px' : '2px',
                                      marginBottom: '2px',
                                      paddingBottom: '2px',
                                      borderBottom: '1px dashed #e2e8f0',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px'
                                    }}>
                                      <span>{cluster.groupName}</span>
                                    </div>
                                  )}
                                  <div style={{
                                    display: 'flex',
                                    flexDirection: isOptionC && isClusterLong ? 'column' : 'row',
                                    flexWrap: isOptionC && isClusterLong ? 'nowrap' : 'wrap',
                                    gap: isOptionC && isClusterLong ? '6px' : '6px 20px',
                                    alignItems: isOptionC && isClusterLong ? 'flex-start' : 'center',
                                    padding: '2px 0',
                                    paddingLeft: hasAnyGroups ? '0.4rem' : (isOptionC ? '1rem' : '0')
                                  }}>
                                    {cluster.options.map((opt: any) => {
                                      const isOtherOpt = opt.isOther || opt.value === '__other__';
                                      const currentValues = parseChecklistValues(value);
                                      const isChecked = currentValues.some((v: string) => v === (opt.value || opt.label) || (isOtherOpt && isOtherValue(v)));
                                      const otherText = isOtherOpt ? extractOtherText(currentValues.find((v: string) => isOtherValue(v))) : '';
                                      return (
                                        <div key={opt.value} style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', fontSize: '0.82rem', cursor: effectiveReadOnly ? 'default' : 'pointer', margin: 0 }}>
                                            <input 
                                              type="checkbox" 
                                              checked={isChecked}
                                              disabled={effectiveReadOnly}
                                              style={{ marginTop: '2px', flexShrink: 0 }}
                                              onChange={(e) => {
                                                let nextValues;
                                                if (e.target.checked) {
                                                  const entryValue = isOtherOpt ? encodeOtherValue(otherText) : (opt.value || opt.label);
                                                  nextValues = [...currentValues.filter((v: string) => !(isOtherOpt && isOtherValue(v))), entryValue];
                                                } else {
                                                  nextValues = currentValues.filter((v: string) => v !== (opt.value || opt.label) && !(isOtherOpt && isOtherValue(v)));
                                                }
                                                setFormValues(prev => ({ ...prev, [field.id]: nextValues.join(',') }));
                                              }} 
                                            />
                                            <span style={{ lineHeight: '1.3' }}>{opt.label}</span>
                                          </label>
                                          {isOtherOpt && isChecked && (
                                            <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                              <input
                                                type="text"
                                                disabled={effectiveReadOnly}
                                                value={otherText}
                                                placeholder="Vui lòng ghi rõ..."
                                                onChange={(e) => {
                                                  const newText = e.target.value;
                                                  const updatedOtherVal = encodeOtherValue(newText);
                                                  const nextValues = currentValues.filter((v: string) => !isOtherValue(v));
                                                  nextValues.push(updatedOtherVal);
                                                  setFormValues(prev => ({ ...prev, [field.id]: nextValues.join(',') }));
                                                }}
                                                style={{ width: '100%', maxWidth: '240px', padding: '0.25rem 0.45rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                autoFocus
                                              />
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                              })}
                            </div>
                          );
                        })() : field.type === 'radio' ? (() => {
                          const isOptionC = getAutoCheckboxLayoutMode(field, block.columns) === 'OPTION_C';
                          const rawOptions = field.options ?? [{ label: 'Đạt', value: 'PASS', isPass: true }, { label: 'Không Đạt', value: 'FAIL', isPass: false }];
                          const clusters = clusterOptionsByGroup(rawOptions, field.optionGroups).filter(c => c.options.length > 0);
                          const hasAnyGroups = clusters.some(c => !!c.groupName) || ((field.optionGroups || []).length > 0);
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                              {clusters.map((cluster, cIdx) => {
                                const isClusterLong = hasLongOptions(cluster.options);
                                const isStacked = isOptionC && isClusterLong;
                                return (
                                <div key={cluster.groupName || cIdx} style={{ display: 'flex', flexDirection: 'column', gap: '3px', width: '100%' }}>
                                  {cluster.groupName && (
                                    <div style={{
                                      fontSize: '0.72rem',
                                      fontWeight: 700,
                                      letterSpacing: '0.04em',
                                      textTransform: 'uppercase',
                                      color: 'var(--text-secondary)',
                                      marginTop: cIdx > 0 ? '8px' : '2px',
                                      marginBottom: '2px',
                                      paddingBottom: '2px',
                                      borderBottom: '1px dashed #e2e8f0',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px'
                                    }}>
                                      <span>{cluster.groupName}</span>
                                    </div>
                                  )}
                                  <div style={{
                                    display: 'flex',
                                    flexDirection: isStacked ? 'column' : 'row',
                                    flexWrap: isStacked ? 'nowrap' : 'wrap',
                                    gap: isStacked ? '8px' : '6px 20px',
                                    alignItems: isStacked ? 'flex-start' : 'center',
                                    padding: '2px 0',
                                    paddingLeft: hasAnyGroups ? '0.4rem' : (isOptionC ? '1rem' : '0'),
                                    width: '100%'
                                  }}>
                                    {cluster.options.map((opt: any) => {
                                      const isOtherOpt = opt.isOther || opt.value === '__other__';
                                      const isChecked = isOtherOpt ? isOtherValue(value) : value === opt.value;
                                      const otherText = isOtherOpt ? extractOtherText(value) : '';
                                      return (
                                        <div key={opt.value} style={{ display: 'flex', flexDirection: 'column', gap: '3px', width: isStacked ? '100%' : 'auto', maxWidth: '100%' }}>
                                          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', fontSize: '0.82rem', cursor: effectiveReadOnly ? 'default' : 'pointer', margin: 0, width: '100%' }}>
                                            <input 
                                              type="radio" 
                                              name={`${block.id}_${field.id}`}
                                              value={opt.value}
                                              checked={isChecked}
                                              disabled={effectiveReadOnly}
                                              style={{ marginTop: '2px', flexShrink: 0, accentColor: 'var(--primary)' }}
                                              onChange={() => {
                                                const entryValue = isOtherOpt ? encodeOtherValue(otherText) : opt.value;
                                                setFormValues(prev => ({ ...prev, [field.id]: entryValue }));
                                              }} 
                                            />
                                            <span style={{ lineHeight: '1.45', color: 'var(--text-primary)', wordBreak: 'break-word', whiteSpace: 'pre-wrap', flex: 1 }}>{opt.label}</span>
                                          </label>
                                          {isOtherOpt && isChecked && (
                                            <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                              <input
                                                type="text"
                                                disabled={effectiveReadOnly}
                                                value={otherText}
                                                placeholder="Vui lòng ghi rõ..."
                                                onChange={(e) => {
                                                  const newText = e.target.value;
                                                  setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(newText) }));
                                                }}
                                                style={{ width: '100%', maxWidth: '280px', padding: '0.25rem 0.45rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                autoFocus
                                              />
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                              })}
                            </div>
                          );
                        })() : field.type === 'select' ? (() => {
                          const isOtherSelected = isOtherValue(value);
                          const selectVal = isOtherSelected ? '__other__' : value;
                          const otherText = isOtherSelected ? extractOtherText(value) : '';
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
                              <select
                                value={selectVal}
                                disabled={effectiveReadOnly}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__other__') {
                                    setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(otherText) }));
                                  } else {
                                    setFormValues(prev => ({ ...prev, [field.id]: val }));
                                  }
                                }}
                                style={inputStyle}
                              >
                                <option value="">-- Chọn --</option>
                                {(field.options ?? [{ label: 'Đạt', value: 'PASS', isPass: true }, { label: 'Không Đạt', value: 'FAIL', isPass: false }]).map((opt: any) => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </select>
                              {isOtherSelected && (
                                <div style={{ marginTop: '2px' }}>
                                  <input
                                    type="text"
                                    disabled={effectiveReadOnly}
                                    value={otherText}
                                    placeholder="Vui lòng ghi rõ..."
                                    onChange={(e) => {
                                      setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(e.target.value) }));
                                    }}
                                    style={{ width: '100%', padding: '0.3rem 0.5rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                    autoFocus
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })() : field.type === 'photo' ? (
                          <PhotoFieldFiller
                            field={field}
                            photoKey={
                              (uploadedPhotos[field.id] || [])[0] ||
                              (formValues[field.id]?.startsWith('uploads/') || formValues[field.id]?.startsWith('http') || formValues[field.id]?.startsWith('data:')
                                ? formValues[field.id]
                                : undefined)
                            }
                            isUploading={isPhotoUploading[field.id]}
                            readOnly={effectiveReadOnly}
                            onUpload={(file) => handlePhotoUpload(field.id, file)}
                            onRemove={() => {
                              setUploadedPhotos(prev => {
                                const next = { ...prev };
                                delete next[field.id];
                                return next;
                              });
                              setFormValues(prev => {
                                const next = { ...prev };
                                delete next[field.id];
                                return next;
                              });
                            }}
                          />
                        ) : field.type === 'subtable' ? (() => {
                          const cols = field.subtableColumns ?? [];
                          const hasStaticCol = cols.some((c: any) => c.type === 'static_text');
                          let rows: Record<string, string>[] = parseSubtableValue(value);
                          if (hasStaticCol) {
                            const staticDataKeys = Object.keys(field.subtableStaticData || {}).map(Number).filter(n => !isNaN(n));
                            const maxStaticKey = staticDataKeys.length > 0 ? Math.max(...staticDataKeys) + 1 : 0;
                            const targetRowCount = Math.max(field.subtableDefaultRows ?? 1, maxStaticKey);
                            if (rows.length < targetRowCount) {
                              const padded = [...rows];
                              while (padded.length < targetRowCount) {
                                padded.push({});
                              }
                              rows = padded;
                            }
                          } else if (rows.length === 0) {
                            rows = [{}];
                          }
                          const updateRows = (newRows: Record<string, string>[]) => {
                            setFormValues(prev => ({ ...prev, [field.id]: stringifySubtableValue(newRows) }));
                          };
                          return (
                            <div style={{ width: '100%' }}>
                              <div style={{ overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', background: '#fff' }}>
                                  <thead>
                                    <tr style={{ background: '#e2e8f0', borderBottom: '2px solid var(--primary)' }}>
                                      {cols.map((col: any) => {
                                        const headerAlign = col.align || (col.type === 'number' ? 'right' : (col.type === 'date' || col.type === 'time' ? 'center' : 'left'));
                                        return (
                                          <th key={col.id} style={{ border: '1px solid #cbd5e1', padding: '6px 8px', fontWeight: 600, color: '#0f172a', fontSize: '0.8rem', textAlign: headerAlign as any, width: col.width, whiteSpace: 'nowrap' }}>
                                            {col.label}
                                          </th>
                                        );
                                      })}
                                      <th style={{ width: '26px', border: '1px solid #cbd5e1', background: '#e2e8f0' }} />
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {rows.map((row, rowIdx) => (
                                      <tr key={rowIdx}>
                                        {cols.map((col: any) => {
                                          if (col.type === 'static_text') {
                                            const sttAlign = col.align || 'left';
                                            return (
                                              <td key={col.id} style={{ border: '1px solid #e2e8f0', padding: '4px 6px', textAlign: sttAlign as any, fontWeight: 600, color: '#1e293b', fontSize: '0.78rem', background: '#f8fafc' }}>
                                                 {field.subtableStaticData?.[rowIdx]?.[col.id] || ''}
                                              </td>
                                            );
                                          }
                                          const cellAlign = col.type === 'number' ? 'right' : col.type === 'date' || col.type === 'time' ? 'center' : 'left';
                                          if (col.type === 'date' && col.dateMode === 'range') {
                                            const parts = (row[col.id] || '').split(' - ');
                                            const sDate = parts[0] || '';
                                            const eDate = parts[1] || '';
                                            return (
                                              <td key={col.id} style={{ border: '1px solid #e2e8f0', padding: '2px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', padding: '2px 4px', background: '#f8fafc' }}>
                                                  <div style={{ flex: 1, minWidth: 0 }}>
                                                    <DateInput
                                                      value={sDate}
                                                      onChange={(val) => {
                                                        const newRows = rows.map((r, i) => i === rowIdx ? { ...r, [col.id]: `${val} - ${eDate}` } : r);
                                                        updateRows(newRows);
                                                      }}
                                                      style={{ border: 'none', background: 'transparent', fontSize: '0.75rem', textAlign: 'center', outline: 'none' }}
                                                    />
                                                  </div>
                                                  <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>~</span>
                                                  <div style={{ flex: 1, minWidth: 0 }}>
                                                    <DateInput
                                                      value={eDate}
                                                      onChange={(val) => {
                                                        const newRows = rows.map((r, i) => i === rowIdx ? { ...r, [col.id]: `${sDate} - ${val}` } : r);
                                                        updateRows(newRows);
                                                      }}
                                                      style={{ border: 'none', background: 'transparent', fontSize: '0.75rem', textAlign: 'center', outline: 'none' }}
                                                    />
                                                  </div>
                                                </div>
                                              </td>
                                            );
                                          }
                                          return (
                                            <td key={col.id} style={{ border: '1px solid #e2e8f0', padding: '2px' }}>
                                              {col.type === 'date' ? (
                                                <DateInput
                                                  value={row[col.id] || ''}
                                                  onChange={(iso) => {
                                                    const newRows = rows.map((r, i) => i === rowIdx ? { ...r, [col.id]: iso } : r);
                                                    updateRows(newRows);
                                                  }}
                                                  style={{ width: '100%', border: 'none', padding: '4px 6px', background: '#f8fafc', fontSize: '0.78rem', textAlign: cellAlign as any, outline: 'none', boxSizing: 'border-box' }}
                                                />
                                              ) : (
                                                <input
                                                  type={col.type === 'number' ? 'number' : col.type === 'time' ? 'time' : 'text'}
                                                  value={row[col.id] || ''}
                                                  onChange={(e) => {
                                                    const newRows = rows.map((r, i) => i === rowIdx ? { ...r, [col.id]: e.target.value } : r);
                                                    updateRows(newRows);
                                                  }}
                                                  style={{ width: '100%', border: 'none', padding: '4px 6px', background: '#f8fafc', fontSize: '0.78rem', textAlign: cellAlign as any, outline: 'none', boxSizing: 'border-box' }}
                                                />
                                              )}
                                            </td>
                                          );
                                        })}
                                        <td style={{ border: '1px solid #e2e8f0', textAlign: 'center', padding: '1px', verticalAlign: 'middle' }}>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const newRows = rows.filter((_, i) => i !== rowIdx);
                                              updateRows(newRows.length === 0 ? [{}] : newRows);
                                            }}
                                            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                            title="Xóa dòng này"
                                            onMouseEnter={(e) => e.currentTarget.style.color = '#ef4444'}
                                            onMouseLeave={(e) => e.currentTarget.style.color = '#94a3b8'}
                                          >
                                            <Trash2 size={12} />
                                          </button>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const emptyRow: Record<string, string> = {};
                                  cols.forEach((col: any) => { emptyRow[col.id] = ''; });
                                  updateRows([...rows, emptyRow]);
                                }}
                                style={{ marginTop: '4px', float: 'right', fontSize: '0.72rem', padding: '2px 10px', border: '1px solid #cbd5e1', borderRadius: '4px', background: '#fff', cursor: 'pointer', color: 'var(--primary)', fontWeight: 600 }}
                              >+ Thêm dòng</button>
                              <div style={{ clear: 'both' }} />
                            </div>
                          );
                        })() : field.type === 'location' ? (
                          <LocationInputFiller
                            field={field}
                            value={value}
                            onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: val }))}
                            disabled={effectiveReadOnly}
                          />
                        ) : field.type === 'number' ? (
                          <div style={{ position: 'relative', width: '100%', display: 'flex', alignItems: 'center' }}>
                            <input
                              type="number"
                              value={value}
                              onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                              placeholder={field.placeholder || 'Nhập số...'}
                              disabled={effectiveReadOnly}
                              style={{
                                ...inputStyle,
                                paddingRight: field.unit ? '52px' : inputStyle.padding
                              }}
                            />
                            {field.unit && (
                              <span style={{
                                position: 'absolute',
                                right: '1px',
                                top: '1px',
                                bottom: '1px',
                                padding: '0 8px',
                                background: '#f1f5f9',
                                borderLeft: '1px solid #e2e8f0',
                                borderTopRightRadius: '4px',
                                borderBottomRightRadius: '4px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '0.78rem',
                                color: 'var(--text-secondary)',
                                fontWeight: 500,
                                pointerEvents: 'none',
                                userSelect: 'none'
                              }}>
                                {field.unit}
                              </span>
                            )}
                          </div>
                        ) : (
                          <AutoResizingTextarea
                            value={value}
                            placeholder={field.placeholder}
                            onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: val }))}
                            style={inputStyle}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 3. CHECKLIST TABLE BLOCK */}
              {block.type === 'CHECKLIST_TABLE' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {(block.fields || []).map((field: any, fIdx: number) => {
                    const value = formValues[field.id] || '';
                    
                    // Out of spec detection
                    let isOutOfSpec = false;
                    let specHint = '';

                    if (field.type === 'number' && value !== '') {
                      const num = parseFloat(value);
                      const hasMin = field.minSpec !== undefined && field.minSpec !== null;
                      const hasMax = field.maxSpec !== undefined && field.maxSpec !== null;
                      const min = field.minSpec ?? -Infinity;
                      const max = field.maxSpec ?? Infinity;
                      if (hasMin && hasMax) {
                        specHint = `Target: ${field.minSpec} - ${field.maxSpec} ${field.unit || ''}`;
                      } else if (hasMin) {
                        specHint = `Target: >= ${field.minSpec} ${field.unit || ''}`;
                      } else if (hasMax) {
                        specHint = `Target: <= ${field.maxSpec} ${field.unit || ''}`;
                      } else {
                        specHint = field.unit ? `Unit: ${field.unit}` : '';
                      }
                      if (isNaN(num) || num < min || num > max) {
                        isOutOfSpec = true;
                      }
                    } else if (field.type === 'radio' || field.type === 'checkbox') {
                      const passLabels = field.options ? field.options.filter((o: any) => o.isPass).map((o: any) => o.label).join(' / ') : 'Đạt';
                      specHint = `Target: ${passLabels}`;
                      if (field.type === 'checkbox') {
                        const selectedVals = parseChecklistValues(value);
                        const hasFail = selectedVals.some((v: string) => {
                          const opt = field.options?.find((o: any) => o.value === v || (isOtherValue(v) && (o.isOther || o.value === '__other__')));
                          return opt && !opt.isPass;
                        });
                        if (hasFail) {
                          isOutOfSpec = true;
                        }
                      } else {
                        const selectedOpt = field.options?.find((o: any) => o.value === value || (isOtherValue(value) && (o.isOther || o.value === '__other__')));
                        if (value !== '' && !selectedOpt?.isPass) {
                          isOutOfSpec = true;
                        }
                      }
                    } else if (field.type === 'text') {
                      specHint = field.targetRange ? `Target: ${field.targetRange}` : '';
                    }

                    return (
                      <div key={field.id} style={{
                        border: '1px solid var(--neutral-border)',
                        borderRadius: '6px',
                        padding: '1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.75rem',
                        background: isOutOfSpec ? '#fff5f5' : '#ffffff',
                        borderColor: isOutOfSpec ? '#fca5a5' : 'var(--neutral-border)'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>
                            {block.hideSTT || block.tableColumns?.find((c: any) => c.id === 'col_stt')?.hidden ? '' : `${fIdx + 1}. `}{sanitizeLabel(field.checkItem)} {field.locationCode && <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem', fontFamily: 'monospace' }}>[{field.locationCode}]</span>}
                          </span>
                          {specHint && <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{specHint}</span>}
                        </div>

                        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ flex: 1, minWidth: '150px' }}>
                            {field.type === 'number' ? (
                              <input 
                                type="number"
                                value={value}
                                onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                                placeholder={`Nhập số (${field.unit || ''})...`}
                                style={{ width: '100%', padding: '0.45rem 0.5rem', fontSize: '0.82rem', border: '1px solid var(--neutral-border)', borderRadius: '4px' }}
                              />
                            ) : field.type === 'time' ? (
                              field.timeMode === 'dual' ? (() => {
                                const parts = (value || '').split(' - ');
                                const sTime = parts[0] || '';
                                const eTime = parts[1] || '';
                                return (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', width: '100%' }}>
                                    <input 
                                      type="time" 
                                      value={sTime} 
                                      title="Từ giờ"
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setFormValues(prev => ({ ...prev, [field.id]: `${val} - ${eTime}` }));
                                      }}
                                      style={{ padding: '0.4rem 0.5rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', width: '100%', height: '34px', flex: 1, minWidth: 0 }}
                                    />
                                    <span style={{ color: '#94a3b8', fontSize: '0.85rem', fontWeight: 600, flexShrink: 0 }}>~</span>
                                    <input 
                                      type="time" 
                                      value={eTime} 
                                      title="Đến giờ"
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setFormValues(prev => ({ ...prev, [field.id]: `${sTime} - ${val}` }));
                                      }}
                                      style={{ padding: '0.4rem 0.5rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', width: '100%', height: '34px', flex: 1, minWidth: 0 }}
                                    />
                                  </div>
                                );
                              })() : (
                                <input 
                                  type="time"
                                  value={value}
                                  onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                                  style={{ width: '100%', padding: '0.45rem 0.5rem', fontSize: '0.82rem', border: '1px solid var(--neutral-border)', borderRadius: '4px' }}
                                />
                              )
                            ) : field.type === 'checkbox' ? (() => {
                              const rawOptions = field.options ?? [{ label: 'Đạt', value: 'PASS', isPass: true }, { label: 'Không Đạt', value: 'FAIL', isPass: false }];
                              const clusters = clusterOptionsByGroup(rawOptions, field.optionGroups).filter(c => c.options.length > 0);
                              return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                                  {clusters.map((cluster, cIdx) => (
                                    <div key={cluster.groupName || cIdx} style={{ display: 'flex', flexDirection: 'column', gap: '3px', width: '100%' }}>
                                      {cluster.groupName && (
                                        <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-secondary)', marginTop: cIdx > 0 ? '6px' : '0' }}>
                                          {cluster.groupName}
                                        </div>
                                      )}
                                      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', maxWidth: '100%', paddingLeft: clusters.some(c => !!c.groupName) ? '0.35rem' : '0' }}>
                                        {cluster.options.map((opt: any) => {
                                          const isOtherOpt = opt.isOther || opt.value === '__other__';
                                          const currentValues = parseChecklistValues(value);
                                          const isChecked = currentValues.some((v: string) => v === opt.value || (isOtherOpt && isOtherValue(v)));
                                          const otherText = isOtherOpt ? extractOtherText(currentValues.find((v: string) => isOtherValue(v))) : '';
                                          return (
                                            <div key={opt.value} style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                              <label style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '0.35rem', fontSize: '0.82rem', cursor: effectiveReadOnly ? 'default' : 'pointer', wordBreak: 'break-word', maxWidth: '100%' }}>
                                                <input 
                                                  type="checkbox" 
                                                  checked={isChecked}
                                                  disabled={effectiveReadOnly}
                                                  style={{ marginTop: '2px', flexShrink: 0 }}
                                                  onChange={(e) => {
                                                    let nextValues;
                                                    if (e.target.checked) {
                                                      const entryValue = isOtherOpt ? encodeOtherValue(otherText) : opt.value;
                                                      nextValues = [...currentValues.filter((v: string) => !(isOtherOpt && isOtherValue(v))), entryValue];
                                                    } else {
                                                      nextValues = currentValues.filter((v: string) => v !== opt.value && !(isOtherOpt && isOtherValue(v)));
                                                    }
                                                    setFormValues(prev => ({ ...prev, [field.id]: nextValues.join(',') }));
                                                  }}
                                                />
                                                <span style={{ lineHeight: '1.3' }}>{opt.label}</span>
                                              </label>
                                              {isOtherOpt && isChecked && (
                                                <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                                  <input
                                                    type="text"
                                                    disabled={effectiveReadOnly}
                                                    value={otherText}
                                                    placeholder="Vui lòng ghi rõ..."
                                                    onChange={(e) => {
                                                      const newText = e.target.value;
                                                      const updatedOtherVal = encodeOtherValue(newText);
                                                      const nextValues = currentValues.filter((v: string) => !isOtherValue(v));
                                                      nextValues.push(updatedOtherVal);
                                                      setFormValues(prev => ({ ...prev, [field.id]: nextValues.join(',') }));
                                                    }}
                                                    style={{ width: '100%', maxWidth: '240px', padding: '0.25rem 0.45rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                    autoFocus
                                                  />
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              );
                            })() : (field.type === 'likert_scale' || field.type === 'rating') ? (() => {
                          const isStars = field.likertVariant === 'stars' || field.type === 'rating';
                          if (isStars) {
                            const scale = field.ratingScale === 3 ? 3 : 5;
                            const currentRating = parseInt(value, 10) || 0;
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 0', minHeight: '36px' }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  {Array.from({ length: scale }).map((_, idx) => {
                                    const starVal = idx + 1;
                                    const isFilled = starVal <= currentRating;
                                    return (
                                      <button
                                        key={idx}
                                        type="button"
                                        onClick={() => {
                                          const nextVal = currentRating === starVal ? '' : String(starVal);
                                          setFormValues(prev => ({ ...prev, [field.id]: nextVal }));
                                        }}
                                        style={{
                                          background: 'none',
                                          border: 'none',
                                          padding: '2px',
                                          cursor: 'pointer',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          transition: 'transform 0.1s ease'
                                        }}
                                        title={`${starVal}/${scale} sao`}
                                      >
                                        <Star
                                          size={22}
                                          style={{
                                            color: isFilled ? '#f59e0b' : '#cbd5e1',
                                            fill: isFilled ? '#f59e0b' : '#ffffff',
                                            strokeWidth: 1.5
                                          }}
                                        />
                                      </button>
                                    );
                                  })}
                                </div>
                                {currentRating > 0 && (
                                  <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#d97706', marginLeft: '4px' }}>
                                    {currentRating}/{scale}
                                  </span>
                                )}
                              </div>
                            );
                          }

                          const scales = field.scaleOptions && field.scaleOptions.length > 0 ? field.scaleOptions : ['1', '2', '3', '4', '5'];
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 0', width: '100%', overflowX: 'auto' }}>
                              {scales.map((opt: string, sIdx: number) => {
                                const isSelected = value === opt;
                                return (
                                  <button
                                    key={sIdx}
                                    type="button"
                                    onClick={() => {
                                      const nextVal = isSelected ? '' : opt;
                                      setFormValues(prev => ({ ...prev, [field.id]: nextVal }));
                                    }}
                                    style={{
                                      flex: 1,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      alignItems: 'center',
                                      gap: '4px',
                                      padding: '6px 4px',
                                      borderRadius: '6px',
                                      border: isSelected ? '1.5px solid var(--primary)' : '1px solid #cbd5e1',
                                      background: isSelected ? 'rgba(13, 148, 136, 0.08)' : '#f8fafc',
                                      color: isSelected ? 'var(--primary)' : '#334155',
                                      cursor: 'pointer',
                                      transition: 'all 0.15s ease',
                                      minWidth: '32px'
                                    }}
                                  >
                                    <span style={{ fontSize: '0.72rem', fontWeight: isSelected ? 700 : 500, lineHeight: 1.1, textAlign: 'center' }}>
                                      {opt}
                                    </span>
                                    <span style={{
                                      width: '14px',
                                      height: '14px',
                                      borderRadius: '50%',
                                      border: isSelected ? '4px solid var(--primary)' : '1.5px solid #94a3b8',
                                      background: '#ffffff'
                                    }} />
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })() : field.type === 'radio' ? (
                              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', maxWidth: '100%' }}>
                                {(field.options ?? [{ label: 'Đạt', value: 'PASS', isPass: true }, { label: 'Không Đạt', value: 'FAIL', isPass: false }]).map((opt: any) => {
                                  const isOtherOpt = opt.isOther || opt.value === '__other__';
                                  const isChecked = isOtherOpt ? isOtherValue(value) : value === opt.value;
                                  const otherText = isOtherOpt ? extractOtherText(value) : '';
                                  return (
                                    <div key={opt.value} style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                      <label style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '0.35rem', fontSize: '0.82rem', cursor: effectiveReadOnly ? 'default' : 'pointer', wordBreak: 'break-word', maxWidth: '100%' }}>
                                        <input 
                                          type="radio" 
                                          name={field.id}
                                          value={opt.value}
                                          checked={isChecked}
                                          disabled={effectiveReadOnly}
                                          style={{ marginTop: '2px', flexShrink: 0 }}
                                          onChange={() => {
                                            const entryValue = isOtherOpt ? encodeOtherValue(otherText) : opt.value;
                                            setFormValues(prev => ({ ...prev, [field.id]: entryValue }));
                                          }}
                                        />
                                        <span style={{ lineHeight: '1.3' }}>{opt.label}</span>
                                      </label>
                                      {isOtherOpt && isChecked && (
                                        <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                          <input
                                            type="text"
                                            disabled={effectiveReadOnly}
                                            value={otherText}
                                            placeholder="Vui lòng ghi rõ..."
                                            onChange={(e) => {
                                              setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(e.target.value) }));
                                            }}
                                            style={{ width: '100%', maxWidth: '240px', padding: '0.25rem 0.45rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                            autoFocus
                                          />
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : field.type === 'select' ? (() => {
                              const isOtherSelected = isOtherValue(value);
                              const selectVal = isOtherSelected ? '__other__' : value;
                              const otherText = isOtherSelected ? extractOtherText(value) : '';
                              return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
                                  <select
                                    value={selectVal}
                                    disabled={effectiveReadOnly}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (val === '__other__') {
                                        setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(otherText) }));
                                      } else {
                                        setFormValues(prev => ({ ...prev, [field.id]: val }));
                                      }
                                    }}
                                    style={{
                                      width: '100%',
                                      padding: '0.45rem 0.5rem',
                                      fontSize: '0.82rem',
                                      border: '1px solid var(--neutral-border)',
                                      borderRadius: '4px',
                                      background: effectiveReadOnly ? '#f8fafc' : '#ffffff',
                                      cursor: effectiveReadOnly ? 'default' : 'pointer'
                                    }}
                                  >
                                    <option value="">{field.placeholder || '-- Chọn --'}</option>
                                    {(field.options ?? [{ label: 'Lựa chọn 1', value: 'OPT_1' }, { label: 'Lựa chọn 2', value: 'OPT_2' }]).map((opt: any) => (
                                      <option key={opt.value} value={opt.value || opt.label}>{opt.label}</option>
                                    ))}
                                  </select>
                                  {isOtherSelected && (
                                    <div style={{ marginTop: '2px' }}>
                                      <input
                                        type="text"
                                        disabled={effectiveReadOnly}
                                        value={otherText}
                                        placeholder="Vui lòng ghi rõ..."
                                        onChange={(e) => {
                                          setFormValues(prev => ({ ...prev, [field.id]: encodeOtherValue(e.target.value) }));
                                        }}
                                        style={{ width: '100%', padding: '0.3rem 0.5rem', fontSize: '0.78rem', borderRadius: '4px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                        autoFocus
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })() : field.type === 'location' ? (
                              <LocationInputFiller
                                field={field}
                                value={value}
                                onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: val }))}
                                disabled={effectiveReadOnly}
                              />
                            ) : (
                              <AutoResizingTextarea 
                                value={value}
                                onChange={(val) => setFormValues(prev => ({ ...prev, [field.id]: val }))}
                                placeholder="Nhập kết quả..."
                                style={{ width: '100%', padding: '0.45rem 0.5rem', fontSize: '0.82rem', border: '1px solid var(--neutral-border)', borderRadius: '4px' }}
                              />
                            )}
                          </div>

                          {/* Photo upload trigger */}
                          {isOutOfSpec && (
                            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                              <label className="btn btn-secondary btn-sm" style={{ margin: 0, padding: '0.35rem 0.6rem', fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
                                <Camera size={12} />
                                <span>Upload photo</span>
                                <input 
                                  type="file" 
                                  accept="image/*"
                                  onChange={(e) => e.target.files?.[0] && handlePhotoUpload(field.id, e.target.files[0])}
                                  style={{ display: 'none' }}
                                  disabled={isPhotoUploading[field.id]}
                                />
                              </label>
                              
                              {isPhotoUploading[field.id] && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Uploading...</span>}

                              {uploadedPhotos[field.id] && uploadedPhotos[field.id].length > 0 && (
                                <span style={{ fontSize: '0.72rem', color: '#10b981', fontWeight: 600 }}>
                                  ✓ Uploaded ({uploadedPhotos[field.id].length})
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Action note */}
                        {isOutOfSpec && (
                          <div style={{ borderLeft: '3px solid #ef4444', paddingLeft: '0.5rem', marginTop: '0.25rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: '#ef4444', fontSize: '0.72rem', fontWeight: 600 }}>
                              <AlertTriangle size={12} />
                              <span>Corrective action Containment protocol required:</span>
                            </div>
                            <AutoResizingTextarea 
                              value={fieldReactions[field.id] || ''}
                              onChange={(val) => setFieldReactions(prev => ({ ...prev, [field.id]: val }))}
                              placeholder="Enter containment reaction protocol feedback... (e.g. Put on hold / Isolated)"
                              style={{ width: '100%', marginTop: '0.25rem', padding: '0.4rem 0.5rem', fontSize: '0.8rem', border: '1px solid #fca5a5', borderRadius: '4px', background: '#fff' }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}


              {/* 3.1 DYNAMIC TABLE BLOCK */}

              {block.type === 'TABLE' && (() => {
                const bStyle = block.borderStyle || 'grid';
                const hasGuidance = !!(block.description || block.guidance);
                const isTitleHidden = blockTitleFmt === 'NONE' || (hideH1Title && blockTitleFmt === 'H1') || (hideH2Title && blockTitleFmt === 'H2');
                return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: isSeamless ? '0px' : '0.5rem' }}>
                  {isTitleHidden && hasGuidance && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={() => toggleGuidance(block.id)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          padding: '1px 6px',
                          fontSize: '0.72rem',
                          fontWeight: 500,
                          borderRadius: '4px',
                          border: `1px solid ${expandedGuidanceMap[block.id] ? '#0d9488' : 'var(--neutral-border)'}`,
                          background: expandedGuidanceMap[block.id] ? '#f0fdfa' : '#f8fafc',
                          color: expandedGuidanceMap[block.id] ? '#0f766e' : 'var(--text-secondary)',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                          lineHeight: 1.3,
                          userSelect: 'none'
                        }}
                        title={expandedGuidanceMap[block.id] ? "Thu gọn hướng dẫn" : "Xem hướng dẫn chung cho bảng"}
                      >
                        <span>💡</span>
                        <span>Guidance</span>
                        {expandedGuidanceMap[block.id] ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                      </button>
                    </div>
                  )}
                  {hasGuidance && expandedGuidanceMap[block.id] && (
                    <div style={{
                      marginTop: '2px',
                      marginBottom: '4px',
                      padding: '6px 10px',
                      background: '#f8fafc',
                      borderLeft: '3px solid #0d9488',
                      borderRadius: '3px',
                      fontSize: '0.78rem',
                      color: 'var(--text-primary)',
                      lineHeight: 1.5,
                      boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                    }}>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                        <span style={{ color: '#0d9488', flexShrink: 0, marginTop: '2px', fontSize: '0.82rem' }}>💡</span>
                        <div style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
                          {renderFormattedText(block.description || block.guidance || '')}
                        </div>
                      </div>
                    </div>
                  )}
                  <div style={{ overflowX: 'auto' }}>
                    <table
                      className={bStyle === 'borderless' ? 'print-table--borderless' : bStyle === 'horizontal_only' ? 'print-table--horizontal' : ''}
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        fontSize: '0.8rem',
                        background: '#ffffff',
                        tableLayout: 'fixed',
                        border: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                        borderTop: isSeamless ? 'none' : (bStyle === 'horizontal_only' ? '1.5px solid #cbd5e1' : undefined)
                      }}
                    >
                      <colgroup>
                        {(block.tableColumns || []).map((col: any) => {
                          const colWidth = getColStyleWidth(col.id, col.width, block.tableColumns || []);
                          return <col key={col.id} style={{ width: colWidth }} />;
                        })}
                        <col style={{ width: '36px' }} />
                      </colgroup>
                      {!block.hideHeader && (
                        <thead>
                          <tr style={{ background: bStyle === 'borderless' ? 'transparent' : '#f1f5f9', borderBottom: bStyle === 'borderless' ? 'none' : '1px solid #cbd5e1' }}>
                            {(block.tableColumns || []).map((col: any) => {
                              const colWidth = getColStyleWidth(col.id, col.width, block.tableColumns || []);
                              const headerAlign = col.align || (col.type === 'number' ? 'right' : (col.type === 'date' || col.type === 'time' || col.type === 'likert_scale' ? 'center' : 'left'));
                              return (
                                <th
                                  key={col.id}
                                  style={{
                                    padding: '8px 10px',
                                    borderRight: bStyle === 'grid' ? '1px solid #cbd5e1' : 'none',
                                    borderBottom: bStyle === 'borderless' ? 'none' : '1px solid #cbd5e1',
                                    color: '#0f172a',
                                    textAlign: headerAlign as any,
                                    width: colWidth,
                                    fontWeight: 700,
                                    fontSize: '0.82rem'
                                  }}
                                >
                                  {col.type === 'likert_scale' ? (
                                    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${(col.scaleOptions || []).length || 3}, 1fr)`, gap: '4px', textAlign: 'center', width: '100%' }}>
                                      {(col.scaleOptions || ['Easy to Answer', 'Could Answer', 'Difficult to Answer']).map((opt: string, sIdx: number) => (
                                        <div key={sIdx} style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f172a', padding: '2px 4px', wordBreak: 'break-word', textAlign: 'center' }}>
                                          {opt}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    col.label
                                  )}
                                </th>
                              );
                            })}
                            <th style={{ width: '36px', padding: 0, borderBottom: bStyle === 'borderless' ? 'none' : '1px solid #cbd5e1' }} />
                          </tr>
                        </thead>
                      )}
                      <tbody>
                        {(() => {
                          const activeRows = tableRowsMap[block.id] || initSmartTableRows(block);
                          if (activeRows.length === 0) {
                            return (
                              <tr>
                                <td colSpan={(block.tableColumns || []).length + 1} style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                                  Không có dòng nào.
                                </td>
                              </tr>
                            );
                          }

                          let currentGroupId: string | undefined = undefined;

                          return activeRows.flatMap((row: any) => {
                            if (row.isGroupHeader) {
                              currentGroupId = row.id;
                              const groupTitle = row.groupTitle || block.tableData?.[row.id]?.['_groupTitle'] || '';
                              return [
                                <tr key={row.id} style={{ background: bStyle === 'borderless' ? 'transparent' : '#f8fafc', borderBottom: bStyle === 'borderless' ? 'none' : '1px solid #cbd5e1' }}>
                                  <td
                                    colSpan={(block.tableColumns || []).length + 1}
                                    style={{
                                      padding: '6px 10px',
                                      fontWeight: 400,
                                      fontSize: '0.82rem',
                                      lineHeight: 1.45,
                                      color: 'var(--text-primary)',
                                      whiteSpace: 'pre-wrap',
                                      wordBreak: 'break-word'
                                    }}
                                  >
                                    <div>
                                      {renderFormattedText(groupTitle)}
                                    </div>
                                  </td>
                                </tr>
                              ];
                            }

                            if (row.groupId) {
                              currentGroupId = row.groupId;
                            }

                            const thisGroupHeaderId = currentGroupId;

                            const hasStaticText = (block.tableColumns || []).some((col: any) => {
                              const staticVal = block.tableData?.[row.id]?.[col.id];
                              return (col.type === 'static_text' || col.type === 'text') &&
                                     staticVal !== undefined && staticVal !== null &&
                                     staticVal.toString().trim() !== '';
                            });
                            const isDeletable = !row.isGroupHeader && !hasStaticText && activeRows.length > 1;
                            const itemColId = getTableItemColumnId(block.tableColumns);

                            return [
                              <tr key={row.id} style={{ borderBottom: bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)' }}>
                              {(block.tableColumns || []).map((col: any) => {
                                const colWidth = getColStyleWidth(col.id, col.width, block.tableColumns || []);
                                const cellKey = `${block.id}_${row.id}_${col.id}`;
                                const cellValue = formValues[cellKey] || '';
                                const effectiveOpts = getEffectiveCellOptions(block.cellOptionsMap, row.id, col.id, col.options);
                                const hasOptions = (col.type === 'checkbox' || col.type === 'radio') && effectiveOpts.length > 0;
                                const cellAlign = col.align || (col.type === 'number' ? 'right' : (col.type === 'checkbox' || col.type === 'radio' ? (hasOptions ? 'left' : 'center') : col.type === 'likert_scale' ? 'center' : 'left'));
                                const staticVal = block.tableData?.[row.id]?.[col.id];
                                const isStaticLabel = (col.type === 'static_text' || col.type === 'text') && staticVal !== undefined && staticVal !== null && staticVal.toString().trim() !== '';
                                const cellPlaceholder = block.cellPlaceholderMap?.[`${row.id}_${col.id}`] || col.placeholder;

                                return (
                                  <td
                                    key={col.id}
                                    style={{
                                      padding: '6px',
                                      borderRight: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                                      borderBottom: bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)',
                                      verticalAlign: (col.id === itemColId && row.guidance) ? 'top' : 'middle',
                                      textAlign: cellAlign,
                                      width: colWidth,
                                      maxWidth: colWidth,
                                      boxSizing: 'border-box'
                                    }}
                                  >
                                    {isStaticLabel ? (
                                      <span style={{ fontWeight: 500, display: 'block', textAlign: cellAlign, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.82rem', lineHeight: 1.4 }}>{renderFormattedText(staticVal)}</span>
                                    ) : col.type === 'checkbox' ? (() => {
                                      const isInline = canTableOptionsFitInline(effectiveOpts, col.width, col.checkboxLayout);
                                      return (
                                        hasOptions ? (
                                          <div style={{
                                            display: col.checkboxLayout === '2-column' ? 'grid' : 'flex',
                                            gridTemplateColumns: col.checkboxLayout === '2-column' ? getCheckboxGridTemplate(effectiveOpts) : undefined,
                                            flexDirection: col.checkboxLayout === '2-column' ? undefined : (isInline ? 'row' : 'column'),
                                            flexWrap: isInline ? 'wrap' : undefined,
                                            gap: col.checkboxLayout === '2-column' ? '4px 12px' : (isInline ? '4px 12px' : '5px'),
                                            alignItems: isInline ? 'center' : (cellAlign === 'center' ? 'center' : cellAlign === 'right' ? 'flex-end' : 'flex-start'),
                                            justifyContent: isInline ? (cellAlign === 'center' ? 'center' : cellAlign === 'right' ? 'flex-end' : 'flex-start') : undefined,
                                            padding: '4px',
                                            width: '100%'
                                          }}>
                                            {effectiveOpts.map((opt: any, oIdx: number) => {
                                              const isOtherOpt = opt.isOther || opt.value === '__other__';
                                              const currentValues = parseChecklistValues(cellValue);
                                              const isChecked = currentValues.some((v: string) => v === (opt.value || opt.label) || (isOtherOpt && isOtherValue(v)));
                                              const otherText = isOtherOpt ? extractOtherText(currentValues.find((v: string) => isOtherValue(v))) : '';
                                              return (
                                                <div key={oIdx} style={{ display: isInline ? 'inline-flex' : 'flex', flexDirection: 'column', gap: '2px', width: isInline ? 'auto' : (cellAlign === 'center' || cellAlign === 'right' ? 'fit-content' : '100%') }}>
                                                  <label style={{ display: isInline ? 'inline-flex' : 'flex', alignItems: isInline ? 'center' : 'flex-start', gap: '6px', fontSize: '0.82rem', color: 'var(--text-primary)', cursor: effectiveReadOnly ? 'default' : 'pointer', margin: 0, textAlign: 'left', whiteSpace: isInline ? 'nowrap' : undefined }}>
                                                    <input 
                                                      type="checkbox" 
                                                      checked={isChecked} 
                                                      disabled={effectiveReadOnly}
                                                      onChange={(e) => {
                                                        let nextValues;
                                                        if (e.target.checked) {
                                                          const entryValue = isOtherOpt ? encodeOtherValue(otherText) : (opt.value || opt.label);
                                                          nextValues = [...currentValues.filter((v: string) => !(isOtherOpt && isOtherValue(v))), entryValue];
                                                        } else {
                                                          nextValues = currentValues.filter((v: string) => v !== (opt.value || opt.label) && !(isOtherOpt && isOtherValue(v)));
                                                        }
                                                        setFormValues(prev => ({ ...prev, [cellKey]: nextValues.join(',') }));
                                                      }} 
                                                      style={{ transform: 'scale(1.0)', cursor: effectiveReadOnly ? 'default' : 'pointer', marginTop: isInline ? 0 : '2px', flexShrink: 0 }}
                                                    />
                                                    <span style={{ lineHeight: '1.35', textAlign: 'left', whiteSpace: isInline ? 'nowrap' : 'pre-wrap', wordBreak: isInline ? 'normal' : 'break-word', flex: isInline ? undefined : (cellAlign === 'center' || cellAlign === 'right' ? undefined : 1) }}>{renderFormattedText(opt.label)}</span>
                                                  </label>
                                                  {isOtherOpt && isChecked && (
                                                    <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                                      <input
                                                        type="text"
                                                        disabled={effectiveReadOnly}
                                                        value={otherText}
                                                        placeholder="Ghi rõ..."
                                                        onChange={(e) => {
                                                          const newText = e.target.value;
                                                          const updatedOtherVal = encodeOtherValue(newText);
                                                          const nextValues = currentValues.filter((v: string) => !isOtherValue(v));
                                                          nextValues.push(updatedOtherVal);
                                                          setFormValues(prev => ({ ...prev, [cellKey]: nextValues.join(',') }));
                                                        }}
                                                        style={{ width: '100%', minWidth: '120px', maxWidth: '200px', padding: '0.2rem 0.35rem', fontSize: '0.75rem', borderRadius: '3px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                        autoFocus
                                                      />
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        ) : (
                                          <div style={{ textAlign: 'center' }}>
                                            <input 
                                              type="checkbox" 
                                              checked={cellValue === 'true'} 
                                              onChange={(e) => setFormValues(prev => ({ ...prev, [cellKey]: e.target.checked ? 'true' : 'false' }))} 
                                              style={{ transform: 'scale(1.1)', cursor: 'pointer' }}
                                            />
                                          </div>
                                        )
                                      );
                                    })() : col.type === 'radio' ? (() => {
                                      const isInline = canTableOptionsFitInline(effectiveOpts, col.width, col.checkboxLayout);
                                      return (
                                      hasOptions ? (
                                        <div style={{
                                          display: col.checkboxLayout === '2-column' ? 'grid' : 'flex',
                                          gridTemplateColumns: col.checkboxLayout === '2-column' ? getCheckboxGridTemplate(effectiveOpts) : undefined,
                                          flexDirection: col.checkboxLayout === '2-column' ? undefined : isInline ? 'row' : 'column',
                                          flexWrap: isInline ? 'wrap' : undefined,
                                          gap: col.checkboxLayout === '2-column' ? '4px 12px' : isInline ? '4px 12px' : '5px',
                                          alignItems: isInline ? 'center' : (cellAlign === 'center' ? 'center' : cellAlign === 'right' ? 'flex-end' : 'flex-start'),
                                          justifyContent: isInline ? (cellAlign === 'center' ? 'center' : cellAlign === 'right' ? 'flex-end' : 'flex-start') : undefined,
                                          padding: '4px',
                                          width: '100%'
                                        }}>
                                          {effectiveOpts.map((opt: any, oIdx: number) => {
                                            const isOtherOpt = opt.isOther || opt.value === '__other__';
                                            const isChecked = isOtherOpt ? isOtherValue(cellValue) : cellValue === (opt.value || opt.label);
                                            const otherText = isOtherOpt ? extractOtherText(cellValue) : '';
                                            return (
                                              <div key={oIdx} style={{ display: isInline ? 'inline-flex' : 'flex', flexDirection: 'column', gap: '2px', width: isInline ? 'auto' : (cellAlign === 'center' || cellAlign === 'right' ? 'fit-content' : '100%') }}>
                                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-primary)', cursor: effectiveReadOnly ? 'default' : 'pointer', margin: 0, textAlign: 'left', whiteSpace: isInline ? 'nowrap' : undefined }}>
                                                  <input 
                                                    type="radio" 
                                                    name={`radio_${cellKey}`}
                                                    checked={isChecked} 
                                                    disabled={effectiveReadOnly}
                                                    onChange={() => {
                                                      const entryValue = isOtherOpt ? encodeOtherValue(otherText) : (opt.value || opt.label);
                                                      setFormValues(prev => ({ ...prev, [cellKey]: entryValue }));
                                                    }} 
                                                    style={{ cursor: effectiveReadOnly ? 'default' : 'pointer', marginTop: 0, flexShrink: 0 }}
                                                  />
                                                  <span style={{ lineHeight: '1.35', textAlign: 'left', whiteSpace: isInline ? 'nowrap' : 'pre-wrap', wordBreak: isInline ? 'normal' : 'break-word', flex: isInline ? undefined : (cellAlign === 'center' || cellAlign === 'right' ? undefined : 1) }}>{renderFormattedText(opt.label)}</span>
                                                </label>
                                                {isOtherOpt && isChecked && (
                                                  <div style={{ paddingLeft: '1.25rem', marginTop: '2px' }}>
                                                    <input
                                                      type="text"
                                                      disabled={effectiveReadOnly}
                                                      value={otherText}
                                                      placeholder="Ghi rõ..."
                                                      onChange={(e) => {
                                                        setFormValues(prev => ({ ...prev, [cellKey]: encodeOtherValue(e.target.value) }));
                                                      }}
                                                      style={{ width: '100%', minWidth: '120px', maxWidth: '200px', padding: '0.2rem 0.35rem', fontSize: '0.75rem', borderRadius: '3px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                      autoFocus
                                                    />
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <div style={{ textAlign: 'center' }}>
                                          <input 
                                            type="radio" 
                                            checked={cellValue === 'true'} 
                                            onChange={() => setFormValues(prev => ({ ...prev, [cellKey]: 'true' }))} 
                                            style={{ transform: 'scale(1.1)', cursor: 'pointer' }}
                                          />
                                        </div>
                                      )
                                      );
                                    })() : col.type === 'select' ? (() => {
                                      const isOtherSelected = isOtherValue(cellValue);
                                      const selectVal = isOtherSelected ? '__other__' : cellValue;
                                      const otherText = isOtherSelected ? extractOtherText(cellValue) : '';
                                      return (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', padding: '2px 4px', width: '100%' }}>
                                          <select
                                            value={selectVal}
                                            disabled={effectiveReadOnly}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              if (val === '__other__') {
                                                setFormValues(prev => ({ ...prev, [cellKey]: encodeOtherValue(otherText) }));
                                              } else {
                                                setFormValues(prev => ({ ...prev, [cellKey]: val }));
                                              }
                                            }}
                                            style={{
                                              width: '100%',
                                              padding: '3px 6px',
                                              fontSize: '0.82rem',
                                              borderRadius: '4px',
                                              border: '1px solid var(--neutral-border)',
                                              background: effectiveReadOnly ? '#f8fafc' : '#ffffff',
                                              textAlign: cellAlign,
                                              cursor: effectiveReadOnly ? 'default' : 'pointer'
                                            }}
                                          >
                                            <option value="">-- Chọn --</option>
                                            {effectiveOpts.map((opt: any, oIdx: number) => {
                                              const val = opt.value || opt.label;
                                              return (
                                                <option key={oIdx} value={val}>{opt.label}</option>
                                              );
                                            })}
                                          </select>
                                          {isOtherSelected && (
                                            <div style={{ marginTop: '2px' }}>
                                              <input
                                                type="text"
                                                disabled={effectiveReadOnly}
                                                value={otherText}
                                                placeholder="Ghi rõ..."
                                                onChange={(e) => {
                                                  setFormValues(prev => ({ ...prev, [cellKey]: encodeOtherValue(e.target.value) }));
                                                }}
                                                style={{ width: '100%', padding: '0.25rem 0.4rem', fontSize: '0.78rem', borderRadius: '3px', border: '1px solid var(--primary)', outline: 'none', background: '#ffffff' }}
                                                autoFocus
                                              />
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })() : col.type === 'likert_scale' ? (() => {
                                      const scaleOptions = col.scaleOptions || ['Easy to Answer', 'Could Answer', 'Difficult to Answer'];
                                      return (
                                        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${scaleOptions.length}, 1fr)`, gap: '4px', alignItems: 'center', justifyContent: 'center', width: '100%', padding: '2px 0' }}>
                                          {scaleOptions.map((opt: string, sIdx: number) => {
                                            const isSelected = cellValue === opt;
                                            return (
                                              <div key={sIdx} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const nextVal = isSelected ? '' : opt;
                                                    setFormValues(prev => ({ ...prev, [cellKey]: nextVal }));
                                                  }}
                                                  style={{
                                                    background: 'none',
                                                    border: 'none',
                                                    padding: '2px',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                  }}
                                                  title={opt}
                                                >
                                                  <span
                                                    style={{
                                                      display: 'inline-flex',
                                                      alignItems: 'center',
                                                      justifyContent: 'center',
                                                      width: '16px',
                                                      height: '16px',
                                                      borderRadius: '50%',
                                                      border: isSelected ? '2px solid var(--primary)' : '1.5px solid #94a3b8',
                                                      background: '#ffffff',
                                                      transition: 'all 0.15s ease'
                                                    }}
                                                  >
                                                    {isSelected && (
                                                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--primary)' }} />
                                                    )}
                                                  </span>
                                                </button>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      );
                                    })() : col.type === 'rating' ? (() => {
                                      const scale = col.ratingScale === 3 ? 3 : 5;
                                      const currentRating = parseInt(cellValue, 10) || 0;
                                      return (
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px', padding: '2px 0' }}>
                                          {Array.from({ length: scale }).map((_, idx) => {
                                            const starVal = idx + 1;
                                            const isFilled = starVal <= currentRating;
                                            return (
                                              <button
                                                key={idx}
                                                type="button"
                                                onClick={() => {
                                                  const nextVal = currentRating === starVal ? '' : String(starVal);
                                                  setFormValues(prev => ({ ...prev, [cellKey]: nextVal }));
                                                }}
                                                style={{
                                                  background: 'none',
                                                  border: 'none',
                                                  padding: '1px',
                                                  cursor: 'pointer',
                                                  display: 'flex',
                                                  alignItems: 'center',
                                                  justifyContent: 'center'
                                                }}
                                                title={`${starVal}/${scale} sao`}
                                              >
                                                <Star
                                                  size={18}
                                                  style={{
                                                    color: isFilled ? '#f59e0b' : '#cbd5e1',
                                                    fill: isFilled ? '#f59e0b' : '#ffffff',
                                                    strokeWidth: 1.5
                                                  }}
                                                />
                                              </button>
                                            );
                                          })}
                                        </div>
                                      );
                                    })() : col.type === 'date' ? (
                                      col.dateMode === 'range' ? (() => {
                                        const parts = (cellValue || '').split(' - ');
                                        const sDate = parts[0] || '';
                                        const eDate = parts[1] || '';
                                        if (effectiveReadOnly) {
                                          if (!sDate && !eDate) return <span style={{ color: '#94a3b8' }}>—</span>;
                                          const sDisp = sDate ? (formatDateBySetting(sDate, dateFormat) || sDate) : '';
                                          const eDisp = eDate ? (formatDateBySetting(eDate, dateFormat) || eDate) : '';
                                          return (
                                            <span style={{ fontSize: '0.8rem', color: '#0f172a', whiteSpace: 'nowrap' }}>
                                              {sDisp ? `Từ ${sDisp}` : ''}{sDisp && eDisp ? ' ' : ''}{eDisp ? `đến ${eDisp}` : ''}
                                            </span>
                                          );
                                        }
                                        return (
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '3px', width: '100%', minWidth: 0 }}>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                              <DateInput
                                                value={sDate}
                                                onChange={(val) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, `${val} - ${eDate}`, thisGroupHeaderId)}
                                                style={{ padding: '0.3rem 0.2rem', fontSize: '0.75rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'center', backgroundColor: '#f8fafc' }}
                                              />
                                            </div>
                                            <span style={{ color: '#94a3b8', fontSize: '0.75rem', flexShrink: 0 }}>~</span>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                              <DateInput
                                                value={eDate}
                                                onChange={(val) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, `${sDate} - ${val}`, thisGroupHeaderId)}
                                                style={{ padding: '0.3rem 0.2rem', fontSize: '0.75rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'center', backgroundColor: '#f8fafc' }}
                                              />
                                            </div>
                                          </div>
                                        );
                                      })() : effectiveReadOnly ? (
                                        <span style={{ fontSize: '0.8rem', color: '#0f172a', whiteSpace: 'nowrap' }}>
                                          {cellValue ? (formatDateBySetting(cellValue, dateFormat) || cellValue) : '—'}
                                        </span>
                                      ) : (
                                        <DateInput
                                          value={cellValue}
                                          onChange={(iso) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, iso, thisGroupHeaderId)}
                                          style={{ width: '100%', padding: '0.35rem 0.45rem', fontSize: '0.8rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'center', backgroundColor: '#f8fafc' }}
                                        />
                                      )
                                    ) : col.type === 'time' ? (
                                      <input 
                                        type="time" 
                                        value={cellValue} 
                                        onChange={(e) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, e.target.value, thisGroupHeaderId)} 
                                        style={{ width: '100%', padding: '0.35rem 0.45rem', fontSize: '0.8rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'center', backgroundColor: '#f8fafc' }}
                                      />
                                    ) : col.type === 'number' ? (() => {
                                      const cellUnit = block.cellUnitMap?.[`${row.id}_${col.id}`] || col.unit || '';
                                      if (effectiveReadOnly) {
                                        return (
                                          <div style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            alignItems: cellAlign === 'left' ? 'flex-start' : cellAlign === 'center' ? 'center' : 'flex-end',
                                            justifyContent: 'center',
                                            width: '100%',
                                            lineHeight: 1.25,
                                            padding: '2px 4px',
                                            fontVariantNumeric: 'tabular-nums'
                                          }}>
                                            <span style={{
                                              fontWeight: 700,
                                              fontSize: '0.92rem',
                                              color: '#0f172a',
                                              letterSpacing: '-0.01em',
                                              whiteSpace: 'nowrap'
                                            }}>
                                              {cellValue ? formatIsoNumber(cellValue) : '—'}
                                            </span>
                                            {cellUnit && (
                                              <span style={{
                                                fontWeight: 500,
                                                fontSize: '0.7rem',
                                                color: '#64748b',
                                                marginTop: '1px',
                                                whiteSpace: 'nowrap'
                                              }}>
                                                {cellUnit}
                                              </span>
                                            )}
                                          </div>
                                        );
                                      }
                                      return (
                                        <div style={{ display: 'flex', alignItems: 'center', width: '100%', gap: cellUnit ? '4px' : '0' }}>
                                          <FormattedNumberInput 
                                            value={cellValue} 
                                            placeholder={stripMarkdownTokens(cellPlaceholder)}
                                            onChange={(val) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, val, thisGroupHeaderId)} 
                                            style={{ flex: 1, minWidth: 0, padding: '0.35rem 0.45rem', fontSize: '0.8rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'right', backgroundColor: '#f8fafc' }}
                                          />
                                          {cellUnit && (
                                            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 500, flexShrink: 0, whiteSpace: 'nowrap' }}>
                                              {cellUnit}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })() : (
                                      <AutoResizingTextarea 
                                        value={cellValue} 
                                        placeholder={cellPlaceholder}
                                        onChange={(val) => handleTableCellChangeWithAutoAppend(block, row.id, col.id, val, thisGroupHeaderId)} 
                                        style={{ width: '100%', padding: '0.35rem 0.45rem', fontSize: '0.8rem', border: '1px solid #e2e8f0', borderRadius: '4px', textAlign: 'left', backgroundColor: '#f8fafc' }}
                                      />
                                    )}
                                    {col.id === itemColId && row.guidance && (
                                      <div style={{ marginTop: '4px', textAlign: 'left' }}>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleGuidance(`${block.id}_${row.id}`);
                                          }}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px',
                                            padding: '1px 5px',
                                            borderRadius: '3px',
                                            border: `1px solid ${expandedGuidanceMap[`${block.id}_${row.id}`] ? '#0d9488' : '#cbd5e1'}`,
                                            background: expandedGuidanceMap[`${block.id}_${row.id}`] ? '#f0fdfa' : '#ffffff',
                                            color: expandedGuidanceMap[`${block.id}_${row.id}`] ? '#0f766e' : '#475569',
                                            fontSize: '0.72rem',
                                            cursor: 'pointer',
                                            lineHeight: 1.3
                                          }}
                                        >
                                          <span>💡</span>
                                          <span>Guidance</span>
                                          {expandedGuidanceMap[`${block.id}_${row.id}`] ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                        </button>
                                        {expandedGuidanceMap[`${block.id}_${row.id}`] && (
                                          <div style={{
                                            marginTop: '4px',
                                            padding: '6px 10px',
                                            background: '#f8fafc',
                                            borderLeft: '3px solid #0d9488',
                                            borderRadius: '3px',
                                            fontSize: '0.78rem',
                                            color: 'var(--text-primary)',
                                            lineHeight: 1.5,
                                            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                                            textAlign: 'left'
                                          }}>
                                            <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                                              <span style={{ color: '#0d9488', flexShrink: 0, marginTop: '2px', fontSize: '0.82rem' }}>💡</span>
                                              <div style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
                                                {renderFormattedText(row.guidance)}
                                              </div>
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                );
                              })}
                              {/* Dynamic Row Delete Cell */}
                              <td style={{
                                width: '36px',
                                textAlign: 'center',
                                verticalAlign: 'middle',
                                padding: '2px',
                                borderRight: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                                borderBottom: bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)'
                              }}>
                                {!effectiveReadOnly && isDeletable && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTableRow(block.id, row.id, block)}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '2px' }}
                                    title="Xóa dòng này"
                                    onMouseEnter={e => e.currentTarget.style.color = '#ef4444'}
                                    onMouseLeave={e => e.currentTarget.style.color = '#94a3b8'}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </td>
                             </tr>
                           ];
                         });
                      })()}
                      </tbody>
                      {(() => {
                        const columns = block.tableColumns || [];
                        const { summaryTypes, columnsWithSummaries, fallbackColIdx } = buildTableSummaryTypes(columns);
                        if (summaryTypes.length === 0) return null;

                        return (
                          <tfoot style={{ borderTop: bStyle === 'horizontal_only' ? '1.5px solid #cbd5e1' : bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)' }}>
                            {summaryTypes.map((sumType, idx) => {
                              const isLastSummaryRow = idx === summaryTypes.length - 1;
                              const rowBorderBottom = isLastSummaryRow 
                                ? (bStyle === 'horizontal_only' ? '1.5px solid #cbd5e1' : bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)')
                                : (bStyle === 'horizontal_only' ? '1px solid #e2e8f0' : bStyle === 'borderless' ? 'none' : '1px solid var(--neutral-border)');

                              const effectiveFirstSumColIdx = getEffectiveFirstSumColIdx(columns, sumType, fallbackColIdx);

                              return (
                                <tr key={sumType.id || idx} style={{ background: '#f8fafc', fontWeight: 'bold' }}>
                                  {effectiveFirstSumColIdx > 0 && (
                                    <td colSpan={effectiveFirstSumColIdx} style={{
                                      padding: '6px 8px',
                                      borderRight: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                                      borderBottom: rowBorderBottom,
                                      color: '#0f172a',
                                      fontSize: '0.84rem'
                                    }}>
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                                        {/* Vùng trái: Render Footer Fields (Modern Parameter Card) */}
                                        {(sumType.footerFields && sumType.footerFields.length > 0) ? (
                                          <div style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '12px',
                                            background: '#f8fafc',
                                            border: '1px solid #e2e8f0',
                                            borderRadius: '6px',
                                            padding: '3px 10px',
                                            flexWrap: 'wrap'
                                          }}>
                                            {(sumType.footerFields || []).map((f: any, fIdx: number) => {
                                              const fieldKey = `${block.id}_${f.id}`;
                                              const val = formValues[fieldKey] !== undefined ? formValues[fieldKey] : (f.type === 'select' ? (f.options?.[0]?.value ?? '') : '');
                                              return (
                                                <React.Fragment key={f.id}>
                                                  {fIdx > 0 && (
                                                    <div style={{ width: '1px', height: '16px', background: '#cbd5e1' }} />
                                                  )}
                                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem' }}>
                                                    <span style={{ fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>{f.checkItem || f.label}:</span>
                                                    {f.type === 'select' ? (
                                                      <select
                                                        disabled={effectiveReadOnly}
                                                        value={val}
                                                        onChange={(e) => setFormValues(prev => ({ ...prev, [fieldKey]: e.target.value }))}
                                                        style={{
                                                          padding: '2px 8px',
                                                          fontSize: '0.78rem',
                                                          borderRadius: '4px',
                                                          border: '1px solid #cbd5e1',
                                                          background: '#ffffff',
                                                          fontWeight: 700,
                                                          color: '#0f172a',
                                                          outline: 'none',
                                                          height: '26px',
                                                          cursor: 'pointer'
                                                        }}
                                                      >
                                                        {(f.options || []).map((opt: any) => (
                                                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                        ))}
                                                      </select>
                                                    ) : f.type === 'number' ? (
                                                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <FormattedNumberInput
                                                          disabled={effectiveReadOnly}
                                                          value={val}
                                                          onChange={(clean) => {
                                                            setFormValues(prev => ({ ...prev, [fieldKey]: clean }));
                                                          }}
                                                          placeholder={stripMarkdownTokens(f.placeholder) || '25 450'}
                                                          style={{
                                                            width: '80px',
                                                            height: '26px',
                                                            padding: '2px 8px',
                                                            fontSize: '0.78rem',
                                                            borderRadius: '4px',
                                                            border: '1px solid #cbd5e1',
                                                            background: '#ffffff',
                                                            textAlign: 'right',
                                                            fontWeight: 700,
                                                            color: '#0f172a',
                                                            outline: 'none'
                                                          }}
                                                        />
                                                        {f.unit && (
                                                          <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 500 }}>{f.unit}</span>
                                                        )}
                                                      </div>
                                                    ) : (
                                                      <input
                                                        type="text"
                                                        disabled={effectiveReadOnly}
                                                        value={val}
                                                        onChange={(e) => setFormValues(prev => ({ ...prev, [fieldKey]: e.target.value }))}
                                                        placeholder={f.placeholder || '...'}
                                                        style={{
                                                          width: '95px',
                                                          height: '26px',
                                                          padding: '2px 8px',
                                                          fontSize: '0.78rem',
                                                          borderRadius: '4px',
                                                          border: '1px solid #cbd5e1',
                                                          background: '#ffffff',
                                                          fontWeight: 600,
                                                          color: '#0f172a',
                                                          outline: 'none'
                                                        }}
                                                      />
                                                    )}
                                                  </div>
                                                </React.Fragment>
                                              );
                                            })}
                                          </div>
                                        ) : <div />}
                                        <div style={{ whiteSpace: 'nowrap', textAlign: 'right', fontWeight: 700, color: isLastSummaryRow ? '#0f172a' : '#475569' }}>
                                          {sumType.label}
                                        </div>
                                      </div>
                                    </td>
                                  )}
                                  {columns.slice(effectiveFirstSumColIdx).map((col: any, offsetIdx: number) => {
                                    const actualColIdx = effectiveFirstSumColIdx + offsetIdx;
                                    const colSumData = columnsWithSummaries.find(c => c.colIdx === actualColIdx);
                                    const targetRow = colSumData ? (colSumData.rowMap.get(sumType.id) || Array.from(colSumData.rowMap.values()).find((r: any) => r.id === sumType.id || r.label === sumType.label)) : null;
                                    const isLabelColIfFirst = actualColIdx === 0 && effectiveFirstSumColIdx === 0;

                                    if (!targetRow) {
                                      return (
                                        <td key={col.id} style={{
                                          padding: '6px 8px',
                                          borderRight: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                                          borderBottom: rowBorderBottom,
                                          fontSize: '0.8rem',
                                          textAlign: 'right'
                                        }}>
                                          {isLabelColIfFirst ? sumType.label : '—'}
                                        </td>
                                      );
                                    }

                                    const cellKey = `${block.id}_summary_${col.id}_${targetRow.id}`;
                                    const isManualText = targetRow.type === 'manual_text';
                                    const isManualNumber = targetRow.type === 'manual' || targetRow.type === 'manual_number';
                                    const effectiveUnit = targetRow.unit || col.unit || '';

                                    return (
                                      <td key={col.id} style={{
                                        padding: '6px 8px',
                                        borderRight: bStyle === 'grid' ? '1px solid var(--neutral-border)' : 'none',
                                        borderBottom: rowBorderBottom,
                                        textAlign: 'right',
                                        color: '#0f172a'
                                      }}>
                                        {isManualText ? (
                                          !effectiveReadOnly ? (
                                            <input
                                              type="text"
                                              value={formValues[cellKey] || ''}
                                              onChange={(e) => setFormValues(prev => ({ ...prev, [cellKey]: e.target.value }))}
                                              placeholder={targetRow.manualPlaceholder || 'USD, EUR...'}
                                              style={{
                                                width: '100%',
                                                maxWidth: '120px',
                                                padding: '0.2rem 0.35rem',
                                                fontSize: '0.8rem',
                                                border: '1px solid var(--neutral-border)',
                                                borderRadius: '4px',
                                                textAlign: 'right',
                                                fontWeight: 600
                                              }}
                                            />
                                          ) : (
                                            <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a' }}>
                                              {formValues[cellKey] || '—'}
                                            </span>
                                          )
                                        ) : isManualNumber ? (
                                          !effectiveReadOnly ? (
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
                                              <input
                                                type="number"
                                                value={formValues[cellKey] || ''}
                                                onChange={(e) => setFormValues(prev => ({ ...prev, [cellKey]: e.target.value }))}
                                                placeholder={targetRow.manualPlaceholder || 'Nhập số...'}
                                                style={{ width: '100px', padding: '0.2rem 0.35rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', textAlign: 'right' }}
                                              />
                                              {effectiveUnit && (
                                                <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                                  {effectiveUnit}
                                                </span>
                                              )}
                                            </div>
                                          ) : (() => {
                                            const rawVal = formValues[cellKey];
                                            const hasManualVal = rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '';
                                            return (
                                              <div style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                alignItems: 'flex-end',
                                                justifyContent: 'center',
                                                width: '100%',
                                                lineHeight: 1.25,
                                                fontVariantNumeric: 'tabular-nums'
                                              }}>
                                                <span style={{ fontWeight: 700, fontSize: '0.92rem', color: '#0f172a', letterSpacing: '-0.01em', whiteSpace: 'nowrap' }}>
                                                  {hasManualVal ? formatIsoNumber(parseFloat(String(rawVal).replace(/[\s\u00A0,]/g, '')) || 0) : '—'}
                                                </span>
                                                {effectiveUnit && hasManualVal && (
                                                  <span style={{ fontWeight: 500, fontSize: '0.7rem', color: '#64748b', marginTop: '1px', whiteSpace: 'nowrap' }}>
                                                    {effectiveUnit}
                                                  </span>
                                                )}
                                              </div>
                                            );
                                          })()
                                        ) : (() => {
                                          const sumVal = calculateSummaryValue(col, targetRow, block, formValues);
                                          return (
                                            <div style={{
                                              display: 'flex',
                                              flexDirection: 'column',
                                              alignItems: 'flex-end',
                                              justifyContent: 'center',
                                              width: '100%',
                                              lineHeight: 1.25,
                                              fontVariantNumeric: 'tabular-nums'
                                            }}>
                                              <span style={{
                                                fontWeight: 700,
                                                fontSize: isLastSummaryRow ? '0.96rem' : '0.92rem',
                                                color: isLastSummaryRow ? '#0f766e' : '#0f172a',
                                                letterSpacing: '-0.01em',
                                                whiteSpace: 'nowrap'
                                              }}>
                                                {sumVal !== null ? formatIsoNumber(sumVal) : '—'}
                                              </span>
                                              {effectiveUnit && sumVal !== null && (
                                                <span style={{ fontWeight: 500, fontSize: '0.7rem', color: '#64748b', marginTop: '1px', whiteSpace: 'nowrap' }}>
                                                  {effectiveUnit}
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tfoot>
                        );
                      })()}
                    </table>
                  </div>
                </div>
                );
              })()}

              {/* 4. MATRIX TABLE BLOCK */}
              {block.type === 'MATRIX_TABLE' && block.matrixConfig && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ background: '#e2e8f0' }}>
                        <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center', fontWeight: 600, color: '#0f172a' }}>
                          {block.matrixConfig.rowHeader}
                        </th>
                        <th 
                          colSpan={block.matrixConfig.columns.length} 
                          style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center', fontWeight: 600, color: '#0f172a' }}
                        >
                          {block.matrixConfig.columnHeader}
                        </th>
                        {block.matrixConfig.showTotalColumn && (
                          <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center', fontWeight: 600, color: '#0f172a' }}>
                            {block.matrixConfig.totalColumnHeader}
                          </th>
                        )}
                        {block.matrixConfig.showNotesColumn && (
                          <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center', fontWeight: 600, color: '#0f172a' }}>
                            {block.matrixConfig.notesColumnHeader}
                          </th>
                        )}
                      </tr>
                      <tr style={{ background: '#cbd5e1', borderBottom: '2px solid var(--primary)' }}>
                        <th style={{ border: '1px solid #94a3b8', padding: '6px' }}></th>
                        {block.matrixConfig.columns.map((colName: string, cIdx: number) => (
                          <th key={cIdx} style={{ border: '1px solid #94a3b8', padding: '6px', textAlign: block.matrixConfig.columnAlign || 'center', fontWeight: 600, color: '#0f172a' }}>
                            {colName}
                          </th>
                        ))}
                        {block.matrixConfig.showTotalColumn && (
                          <th style={{ border: '1px solid #94a3b8', padding: '6px' }}></th>
                        )}
                        {block.matrixConfig.showNotesColumn && (
                          <th style={{ border: '1px solid #94a3b8', padding: '6px' }}></th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: block.matrixConfig.rowCount }).map((_, rIdx) => {
                        let rowTotal = 0;
                        block.matrixConfig.columns.forEach((_: any, cIdx: number) => {
                          const val = formValues[`${block.id}_row_${rIdx}_col_${cIdx}`] || '';
                          const num = parseInt(val, 10);
                          if (!isNaN(num)) rowTotal += num;
                        });

                        return (
                          <tr key={rIdx}>
                            <td style={{ border: '1.5px solid #000000', padding: '6px', textAlign: 'center', fontWeight: 'bold', background: '#f8fafc' }}>
                              {rIdx + 1}
                            </td>
                            {block.matrixConfig.columns.map((_: any, cIdx: number) => {
                              const key = `${block.id}_row_${rIdx}_col_${cIdx}`;
                              return (
                                <td key={cIdx} style={{ border: '1.5px solid #000000', padding: '4px' }}>
                                  <input 
                                    type="number"
                                    value={formValues[key] || ''}
                                    onChange={(e) => setFormValues(prev => ({ ...prev, [key]: e.target.value }))}
                                    style={{ width: '100%', border: 'none', outline: 'none', padding: '4px', textAlign: 'right', fontSize: '0.8rem' }}
                                  />
                                </td>
                              );
                            })}
                            {block.matrixConfig.showTotalColumn && (
                              <td style={{ border: '1.5px solid #000000', padding: '6px', textAlign: 'right', fontWeight: 'bold', background: '#f8fafc' }}>
                                {rowTotal}
                              </td>
                            )}
                            {block.matrixConfig.showNotesColumn && (
                              <td style={{ border: '1.5px solid #000000', padding: '4px' }}>
                                <input 
                                  type="text"
                                  value={formValues[`${block.id}_row_${rIdx}_note`] || ''}
                                  onChange={(e) => setFormValues(prev => ({ ...prev, [`${block.id}_row_${rIdx}_note`]: e.target.value }))}
                                  placeholder="Ghi chú..."
                                  style={{ width: '100%', border: 'none', outline: 'none', padding: '4px', fontSize: '0.8rem' }}
                                />
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}


              {/* 5. SIGN BLOCK — Interactive Click-to-Sign */}
              {block.type === 'SIGN' && (
                <div style={{
                  paddingTop: '5px',
                  marginTop: '12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '24px',
                  flexWrap: 'wrap'
                }}>
                  {(block.fields || []).map((f: any, fIdx: number) => {
                    const confirmed = signValues[f.id];
                    const isOpen = signOpen[f.id];
                    const inputVal = signInputs[f.id] || '';
                    const isMandatory = fIdx === 0;

                    return (
                      <div key={f.id} style={{
                        flex: 1,
                        minWidth: '220px',
                        minHeight: '90px',
                        border: confirmed
                          ? '1.5px solid #10b981'
                          : isOpen
                          ? '1.5px solid var(--primary)'
                          : '1.5px dashed #cbd5e1',
                        borderRadius: '8px',
                        padding: '0.75rem',
                        background: confirmed ? '#f0fdf4' : isOpen ? '#f0fdfa' : '#fafafa',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        transition: 'all 0.2s ease'
                      }}>
                        {/* Header label */}
                        <div style={{
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: confirmed ? '#059669' : 'var(--text-secondary)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center'
                        }}>
                          <span>
                            {f.checkItem}
                            {isMandatory && <span style={{ color: '#ef4444', marginLeft: '2px' }} title="Chữ ký bắt buộc">*</span>}
                          </span>
                          {confirmed && <CheckCircle2 size={14} style={{ color: '#10b981' }} />}
                        </div>

                        {/* Subtitle / reactionProtocol */}
                        <div style={{ fontSize: '0.68rem', fontStyle: 'italic', color: 'var(--text-muted)' }}>
                          {f.reactionProtocol ? (f.reactionProtocol.startsWith('(') ? f.reactionProtocol : `(${f.reactionProtocol})`) : '(Ký và ghi rõ họ tên)'}
                        </div>

                        {/* IDLE state — Chưa ký */}
                        {!confirmed && !isOpen && (
                          <button
                            type="button"
                            onClick={() => setSignOpen(prev => ({ ...prev, [f.id]: true }))}
                            style={{
                              marginTop: '4px',
                              padding: '0.45rem 0.75rem',
                              border: '1px solid #cbd5e1',
                              borderRadius: '6px',
                              background: '#ffffff',
                              fontSize: '0.75rem',
                              color: 'var(--text-secondary)',
                              cursor: 'pointer',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.35rem'
                            }}
                          >
                            <PenTool size={12} /> Ký tên tại đây...
                          </button>
                        )}

                        {/* INPUT state — Đang nhập tên & xác nhận */}
                        {!confirmed && isOpen && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '2px' }}>
                            <input
                              type="text"
                              placeholder="Họ và tên người ký..."
                              value={inputVal}
                              onChange={e => setSignInputs(prev => ({ ...prev, [f.id]: e.target.value }))}
                              style={{
                                padding: '0.4rem 0.6rem',
                                fontSize: '0.82rem',
                                border: '1px solid var(--primary)',
                                borderRadius: '6px',
                                outline: 'none'
                              }}
                              autoFocus
                            />
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', fontSize: '0.72rem', color: 'var(--text-secondary)', cursor: 'pointer', margin: 0 }}>
                              <input
                                type="checkbox"
                                id={`attestation_${f.id}`}
                                onChange={e => {
                                  if (e.target.checked && inputVal.trim()) {
                                    setSignValues(prev => ({
                                      ...prev,
                                      [f.id]: { name: inputVal.trim(), confirmedAt: new Date().toISOString() }
                                    }));
                                    setSignOpen(prev => ({ ...prev, [f.id]: false }));
                                  }
                                }}
                                style={{ marginTop: '1px', accentColor: 'var(--primary)' }}
                              />
                              Tôi xác nhận thông tin trên là trung thực và chịu trách nhiệm về bản ghi này.
                            </label>
                            <button
                              type="button"
                              onClick={() => setSignOpen(prev => ({ ...prev, [f.id]: false }))}
                              style={{ fontSize: '0.7rem', color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', padding: 0 }}
                            >
                              Huỷ
                            </button>
                          </div>
                        )}

                        {/* CONFIRMED state — Đã ký */}
                        {confirmed && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '4px' }}>
                            <span style={{ fontSize: '1.0rem', fontWeight: 700, color: '#059669', fontFamily: "'Dancing Script', cursive, sans-serif" }}>
                              {confirmed.name}
                            </span>
                            <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                              [Đã xác thực điện tử] · {new Date(confirmed.confirmedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSignValues(prev => ({ ...prev, [f.id]: null }))}
                              style={{ fontSize: '0.65rem', color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', padding: 0, marginTop: '2px', textDecoration: 'underline' }}
                            >
                              Ký lại
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

            </div>
          );
        };

  const effectivePageSize = rawFormTemplate?.pageSize || (rawFormTemplate as any)?.page_size || 'A4';
  const isA5Page = effectivePageSize === 'A5_LANDSCAPE' || effectivePageSize === 'A5';
  const canvasMaxWidth = isA5Page ? '920px' : '820px';

  return (
    <div style={{ maxWidth: canvasMaxWidth, margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      


      {/* Local Device Submission History Card */}
      {!readOnly && isPublicGuestMode && localSubmissions.length > 0 && (
        <div className="paper-card" style={{ padding: '0.85rem 1.25rem', border: '1px solid var(--neutral-border)', background: 'var(--neutral-bg, #f8fafc)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              📋 Phiếu đã gửi từ thiết bị này ({localSubmissions.length})
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {localSubmissions.map(item => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--surface, #ffffff)', padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--neutral-border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <code style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--primary)' }}>{item.id}</code>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    {formatDateBySetting(item.submittedAt, dateFormat)} {new Date(item.submittedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {item.signedOff ? (
                    <span style={{ fontSize: '0.7rem', color: '#10b981', display: 'inline-flex', alignItems: 'center', gap: '2px', fontWeight: 600 }}>
                      🔒 Đã ký duyệt
                    </span>
                  ) : (
                    <span style={{ fontSize: '0.7rem', color: '#f59e0b', display: 'inline-flex', alignItems: 'center', gap: '2px', fontWeight: 600 }}>
                      🕒 Chờ duyệt
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <a
                    href={`/f/${encodeURIComponent(formName)}/s/${item.id}`}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    👁 Xem
                  </a>
                  {!item.signedOff && (
                    <a
                      href={`/f/${encodeURIComponent(formName)}/s/${item.id}?mode=edit`}
                      className="btn btn-primary btn-sm"
                      style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      ✏️ Sửa
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unified Executive Header Toolbar for Submission View / Edit / Fill */}
      {initialSubmission ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap', gap: '0.5rem', width: '100%' }}>
          {/* Left Context: Back button + Submission ID + Segmented Tab [ Form | Report ] */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'nowrap', flexShrink: 0 }}>
            {onBack && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={isEditModeActive ? handleCancelEdit : onBack}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', padding: 0 }}
                title={isEditModeActive ? "Discard changes and return to view" : (isPublicGuestMode ? "Back to form" : "Back")}
              >
                <ArrowLeft size={14} />
              </button>
            )}

            {isEditModeActive ? (
              <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#1e40af', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Pencil size={13} /> Edit Record <code style={{ fontFamily: 'monospace' }}>{initialSubmission.id}</code>
              </span>
            ) : (
              <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                Record <code style={{ fontFamily: 'monospace', color: 'var(--primary)' }}>{initialSubmission.id}</code>
              </span>
            )}
          </div>

          {/* Right Actions: Focus mode + Dynamic Link Box + Print + Edit */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'nowrap', flexShrink: 0 }}>
            {/* Focus Mode Switch Toggle - Only in Form tab */}
            {submissionTab === 'form' && sections.length >= 1 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginRight: '0.15rem' }}>
                <label
                  onClick={handleToggleViewMode}
                  style={{ fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.78rem', margin: 0, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                >
                  Focus mode
                </label>
                <button
                  type="button"
                  onClick={handleToggleViewMode}
                  style={{
                    width: '30px',
                    height: '16px',
                    borderRadius: '8px',
                    background: viewMode === 'focus' ? 'var(--primary)' : '#cbd5e1',
                    border: 'none',
                    cursor: 'pointer',
                    position: 'relative',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                    transition: 'background-color 0.2s ease',
                    outline: 'none',
                    flexShrink: 0
                  }}
                  title={viewMode === 'focus' ? 'Section focus mode (On)' : 'Full form view (Off)'}
                >
                  <span
                    style={{
                      width: '12px',
                      height: '12px',
                      borderRadius: '50%',
                      background: '#ffffff',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                      transform: viewMode === 'focus' ? 'translateX(14px)' : 'translateX(0px)',
                      transition: 'transform 0.2s ease',
                      display: 'block'
                    }}
                  />
                </button>
              </div>
            )}

            {/* Contextual View Switcher: Xem báo cáo / Xem phiếu gốc */}
            {!isEditModeActive && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSubmissionTab(submissionTab === 'form' ? 'report' : 'form')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  fontSize: '0.78rem',
                  padding: '0.25rem 0.65rem',
                  whiteSpace: 'nowrap',
                  color: 'var(--primary)',
                  borderColor: '#99f6e4',
                  background: submissionTab === 'form' ? '#f0fdfa' : '#ffffff'
                }}
                title={submissionTab === 'form' ? 'View KPI evaluation report & charts' : 'Return to original form'}
              >
                {submissionTab === 'form' ? (
                  <>
                    <BarChart2 size={13} style={{ color: 'var(--primary)' }} />
                    <span>View Report</span>
                  </>
                ) : (
                  <>
                    <FileText size={13} style={{ color: 'var(--primary)' }} />
                    <span>View Form</span>
                  </>
                )}
              </button>
            )}

            {/* 1-Click Share Button */}
            {!isEditModeActive && currentShareUrl && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleCopyCurrentLink}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.25rem',
                  fontSize: '0.78rem',
                  padding: '0.25rem 0.65rem',
                  whiteSpace: 'nowrap',
                  background: copiedShareLink ? '#dcfce7' : undefined,
                  color: copiedShareLink ? '#15803d' : undefined,
                  borderColor: copiedShareLink ? '#86efac' : undefined,
                  transition: 'all 0.15s ease'
                }}
                title={submissionTab === 'report' ? 'Copy report link' : 'Copy record link'}
              >
                {copiedShareLink ? (
                  <>
                    <Check size={13} />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Share2 size={13} />
                    <span>Share</span>
                  </>
                )}
              </button>
            )}

            {isEditModeActive ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSubmitForm}
                disabled={submitting}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem', padding: '0.25rem 0.75rem', whiteSpace: 'nowrap' }}
              >
                <Save size={13} />
                <span>{submitting ? 'Saving...' : 'Save Changes'}</span>
              </button>
            ) : (
              <>
                {/* Guidance toggle */}
                {submissionTab === 'form' && (
                  <button
                    type="button"
                    onClick={handleToggleAllGuidance}
                    style={{
                      background: isAllGuidanceExpanded ? '#f0fdfa' : 'none',
                      border: `1px solid ${isAllGuidanceExpanded ? '#0d9488' : 'var(--neutral-border)'}`,
                      color: isAllGuidanceExpanded ? '#0f766e' : 'var(--text-secondary)',
                      padding: '0.25rem 0.55rem',
                      borderRadius: '6px',
                      fontSize: '0.78rem',
                      fontWeight: isAllGuidanceExpanded ? 600 : 500,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      transition: 'all 0.2s',
                      boxShadow: isAllGuidanceExpanded ? '0 1px 2px rgba(13, 148, 136, 0.12)' : 'none',
                      whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = isAllGuidanceExpanded ? '#e6fffa' : '#f8fafc';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = isAllGuidanceExpanded ? '#f0fdfa' : 'none';
                    }}
                    title={isAllGuidanceExpanded ? "Collapse all guidance (clean print)" : "Expand all guidance (print with guidance)"}
                  >
                    <span style={{ fontSize: '0.8rem', lineHeight: 1, filter: isAllGuidanceExpanded ? 'none' : 'grayscale(100%) opacity(0.7)' }}>💡</span>
                    <span>Guidance</span>
                    <span style={{
                      width: '5px',
                      height: '5px',
                      borderRadius: '50%',
                      background: isAllGuidanceExpanded ? '#0d9488' : '#94a3b8',
                      marginLeft: '1px'
                    }} />
                  </button>
                )}

                {/* Nút In WYSIWYG 1 chạm */}
                <button 
                  type="button"
                  className="btn btn-secondary btn-sm" 
                  onClick={handlePrintWYSIWYG}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.78rem', padding: '0.25rem 0.55rem', whiteSpace: 'nowrap' }}
                  title={submissionTab === 'report' ? 'Print evaluation report' : 'Print form (WYSIWYG)'}
                >
                  <Printer size={13} style={{ color: '#0d9488' }} />
                  <span>Print</span>
                </button>

                {/* Chỉnh sửa button */}
                {submissionTab === 'form' ? (
                  effectiveReadOnly && canAmend && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setIsEditModeActive(true)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.78rem', padding: '0.25rem 0.65rem', whiteSpace: 'nowrap' }}
                    >
                      <Pencil size={13} />
                      <span>Edit</span>
                    </button>
                  )
                ) : (
                  onOpenReportBuilder && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onOpenReportBuilder(rawFormTemplate?.formId || initialSubmission.formId)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.78rem', padding: '0.25rem 0.65rem', whiteSpace: 'nowrap' }}
                    >
                      <Pencil size={13} />
                      <span>Edit</span>
                    </button>
                  )
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* Standalone Header for regular form filling */
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap', gap: '0.5rem', width: '100%' }}>
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {(!isPublicGuestMode || Boolean(fromProcessParam)) && (
              <button className="btn btn-secondary btn-sm" onClick={handleBackNavigation} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.25rem 0.5rem' }}>
                <ArrowLeft size={14} /> Back
              </button>
            )}
            {isPublicViewOnly && (
              <span style={{ fontSize: '0.78rem', color: '#64748b', background: '#f1f5f9', padding: '0.25rem 0.55rem', borderRadius: '4px', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                <Eye size={12} />
                <span>View Only</span>
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'nowrap', flexShrink: 0 }}>
            {/* Focus Mode Switch Toggle */}
            {sections.length >= 1 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginRight: '0.25rem' }}>
                <label
                  onClick={handleToggleViewMode}
                  style={{ fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0, cursor: 'pointer', userSelect: 'none' }}
                >
                  Focus mode
                </label>
                <button
                  type="button"
                  onClick={handleToggleViewMode}
                  style={{
                    width: '32px',
                    height: '18px',
                    borderRadius: '9px',
                    background: viewMode === 'focus' ? 'var(--primary)' : '#cbd5e1',
                    border: 'none',
                    cursor: 'pointer',
                    position: 'relative',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                    transition: 'background-color 0.2s ease',
                    outline: 'none'
                  }}
                  title={viewMode === 'focus' ? 'Section focus mode (On)' : 'Full form view (Off)'}
                >
                  <span
                    style={{
                      width: '14px',
                      height: '14px',
                      borderRadius: '50%',
                      background: '#ffffff',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                      transform: viewMode === 'focus' ? 'translateX(14px)' : 'translateX(0px)',
                      transition: 'transform 0.2s ease',
                      display: 'block'
                    }}
                  />
                </button>
              </div>
            )}

            {/* Guidance Toggle Button */}
            <button
              type="button"
              onClick={handleToggleAllGuidance}
              style={{
                background: isAllGuidanceExpanded ? '#f0fdfa' : 'none',
                border: `1px solid ${isAllGuidanceExpanded ? '#0d9488' : 'var(--neutral-border)'}`,
                color: isAllGuidanceExpanded ? '#0f766e' : 'var(--text-secondary)',
                padding: '0.25rem 0.55rem',
                borderRadius: '6px',
                fontSize: '0.78rem',
                fontWeight: isAllGuidanceExpanded ? 600 : 500,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.3rem',
                transition: 'all 0.2s',
                boxShadow: isAllGuidanceExpanded ? '0 1px 2px rgba(13, 148, 136, 0.12)' : 'none',
                whiteSpace: 'nowrap'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = isAllGuidanceExpanded ? '#e6fffa' : '#f8fafc';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = isAllGuidanceExpanded ? '#f0fdfa' : 'none';
              }}
              title={isAllGuidanceExpanded ? "Collapse all guidance (clean print)" : "Expand all guidance (print with guidance)"}
            >
              <span style={{ fontSize: '0.8rem', lineHeight: 1, filter: isAllGuidanceExpanded ? 'none' : 'grayscale(100%) opacity(0.7)' }}>💡</span>
              <span>Guidance</span>
              <span style={{
                width: '5px',
                height: '5px',
                borderRadius: '50%',
                background: isAllGuidanceExpanded ? '#0d9488' : '#94a3b8',
                marginLeft: '1px'
              }} />
            </button>

            {/* Nút In WYSIWYG 1 chạm */}
            <button 
              type="button"
              className="btn btn-secondary btn-sm" 
              onClick={handlePrintWYSIWYG}
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem' }}
              title="Print form (WYSIWYG)"
            >
              <Printer size={13} style={{ color: '#0d9488' }} />
              <span>Print</span>
            </button>

            {/* Single Copy Link Button */}
            {!isPublicGuestMode && !effectiveReadOnly && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleCopyShareLink}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem' }}
                title={isPublic ? "Copy public form link" : "Copy internal form link (sign-in required)"}
              >
                <Link2 size={13} />
                <span>Copy Link</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Canvas: Form Paper Card OR Report Card depending on submissionTab */}
      {submissionTab === 'report' && initialSubmission ? (
        <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading report...</div>}>
          <FormReport
            submissionId={initialSubmission.id}
            isEmbedded={true}
            triggerPrint={triggerReportPrint}
            onPrintHandled={() => setTriggerReportPrint(false)}
            onOpenBuilder={onOpenReportBuilder}
            initialSubmission={initialSubmission}
            initialFormTemplate={rawFormTemplate || undefined}
            initialReportTemplate={prefetchedReportTemplate || undefined}
          />
        </Suspense>
      ) : (
      <fieldset disabled={effectiveReadOnly} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
            <div className="paper-card" style={{ padding: '2rem', display: 'flex', flexDirection: 'column', gap: '0px' }}>
              
              {/* Checklist Groups / Sections */}
              {viewMode === 'focus' && sections.length >= 1 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0px' }}>
                  {/* 1. PREAMBLE (Mở đầu - Luôn Uncollapsed) */}
                  {preambleBlocks && preambleBlocks.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0px', marginBottom: '16px' }}>
                      {preambleBlocks.map((block, pIdx) => renderBlock(block, pIdx, preambleBlocks))}
                    </div>
                  )}

                  {/* 2. SECTIONS BODY (Thân form - Collapsible H1 & H2 Accordion) */}
                  {sections.map((sec, sIdx) => {
                    const isActive = sIdx === activeSectionIndex;

                    return (
                      <div
                        key={sec.id}
                        id={`form-section-${sec.id}`}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0px',
                          marginTop: sIdx === 0 && (!preambleBlocks || preambleBlocks.length === 0) ? '0' : '20px',
                          marginBottom: isActive ? '16px' : '4px'
                        }}
                      >
                        {/* Interactive H1 Header Row */}
                        <div
                          onClick={() => {
                            setActiveSectionIndex(isActive ? -1 : sIdx);
                            if (!isActive) {
                              setActiveSubSectionMap(prev => prev[sIdx] === undefined ? { ...prev, [sIdx]: 0 } : prev);
                            }
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '0.35rem 0',
                            cursor: 'pointer',
                            borderBottom: isActive ? 'none' : '1px solid var(--neutral-border)',
                            paddingBottom: isActive ? '0.25rem' : '0.65rem',
                            userSelect: 'none',
                            transition: 'opacity 0.15s ease'
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.75')}
                          onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                          title={isActive ? 'Bấm để thu gọn' : 'Bấm để mở rộng phân đoạn này'}
                        >
                          <h2 style={{
                            margin: '0 0 4px 0',
                            fontSize: '1.15rem',
                            fontWeight: 700,
                            color: 'var(--text-primary)',
                            textTransform: 'uppercase',
                            letterSpacing: '0.6px'
                          }}>
                            {renderFormattedText(sec.title)}
                          </h2>

                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '24px',
                            height: '24px',
                            borderRadius: '4px',
                            background: isActive ? 'rgba(13, 148, 136, 0.1)' : '#f1f5f9',
                            color: isActive ? 'var(--primary)' : '#64748b',
                            fontWeight: 700,
                            fontSize: '1.1rem',
                            lineHeight: 1,
                            flexShrink: 0
                          }}>
                            {isActive ? '−' : '+'}
                          </span>
                        </div>

                        {/* Expanded Child Content (Only when active H1) */}
                        {isActive && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0px', marginTop: '4px' }}>
                            {sec.description && sec.headerBlock?.type !== 'TABLE' && (
                              <p style={{ margin: '0 0 12px 0', fontSize: '0.85rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                                {renderFormattedText(sec.description)}
                              </p>
                            )}

                            {/* 1. Leading blocks (các khối nằm trước H2 đầu tiên) */}
                            {sec.leadingBlocks && sec.leadingBlocks.map((block, bIdx) => {
                              if (block.type === 'SECTION_LABEL' && getEffectiveTitleFormat(block) === 'H1') {
                                return null;
                              }
                              return renderBlock(block, bIdx, sec.leadingBlocks, true);
                            })}

                            {/* 2. Danh sách phân đoạn con H2 Accordion (Single-Active) */}
                            {sec.subSections && sec.subSections.length > 0 && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0px', marginTop: sec.leadingBlocks.length > 1 ? '12px' : '0px' }}>
                                {sec.subSections.map((subSec, subIdx) => {
                                  const activeSubIdx = activeSubSectionMap[sIdx] !== undefined ? activeSubSectionMap[sIdx] : 0;
                                  const isH2Active = subIdx === activeSubIdx;

                                  return (
                                    <div
                                      key={subSec.id}
                                      id={`form-subsec-${subSec.id}`}
                                      style={{
                                        marginTop: subIdx === 0 ? '0px' : '8px',
                                        marginBottom: isH2Active ? '12px' : '0px'
                                      }}
                                    >
                                      {/* Interactive H2 Accordion Header Row */}
                                      <div
                                        onClick={() => {
                                          setActiveSubSectionMap(prev => ({
                                            ...prev,
                                            [sIdx]: isH2Active ? null : subIdx
                                          }));
                                        }}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          padding: '0.35rem 0',
                                          cursor: 'pointer',
                                          borderBottom: isH2Active ? 'none' : '1px dashed var(--neutral-border)',
                                          paddingBottom: isH2Active ? '0.2rem' : '0.45rem',
                                          userSelect: 'none',
                                          transition: 'opacity 0.15s ease'
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.75')}
                                        onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                                        title={isH2Active ? 'Bấm để thu gọn mục này' : 'Bấm để mở rộng mục này'}
                                      >
                                        <h3 style={{
                                          margin: 0,
                                          fontSize: '0.95rem',
                                          fontWeight: 700,
                                          color: 'var(--text-primary)',
                                          borderLeft: '3px solid var(--primary)',
                                          paddingLeft: '8px',
                                          background: 'transparent'
                                        }}>
                                          {renderFormattedText(subSec.title)}
                                        </h3>

                                        <span style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          width: '20px',
                                          height: '20px',
                                          borderRadius: '4px',
                                          background: isH2Active ? 'rgba(13, 148, 136, 0.08)' : '#f1f5f9',
                                          color: isH2Active ? 'var(--primary)' : '#64748b',
                                          fontWeight: 700,
                                          fontSize: '0.95rem',
                                          lineHeight: 1,
                                          flexShrink: 0
                                        }}>
                                          {isH2Active ? '−' : '+'}
                                        </span>
                                      </div>

                                      {/* Expanded H2 Child Blocks */}
                                      {isH2Active && (
                                        <div style={{
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: '0px',
                                          marginTop: '4px',
                                          paddingLeft: '10px',
                                          borderLeft: '2px solid rgba(13, 148, 136, 0.15)'
                                        }}>
                                          {subSec.description && subSec.headerBlock?.type !== 'TABLE' && (
                                            <p style={{ margin: '0 0 8px 0', fontSize: '0.82rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                                              {renderFormattedText(subSec.description)}
                                            </p>
                                          )}
                                          {subSec.blocks.map((block, bIdx) => {
                                            if (block.type === 'SECTION_LABEL' && getEffectiveTitleFormat(block) === 'H2') {
                                              return null;
                                            }
                                            return renderBlock(block, bIdx, subSec.blocks, false, true);
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* 3. POSTAMBLE (Kết thúc - Luôn Uncollapsed, ví dụ SIGN block) */}
                  {postambleBlocks && postambleBlocks.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0px', marginTop: '20px' }}>
                      {postambleBlocks.map((block, poIdx) => renderBlock(block, poIdx, postambleBlocks))}
                    </div>
                  )}
                </div>
              ) : (
                /* Continuous / All View Mode */
                formTemplate?.layoutBlocks && formTemplate.layoutBlocks.map((block: any, index: number) => renderBlock(block, index, formTemplate.layoutBlocks))
              )}

        {/* Fallback Operator Identification (Only shown at bottom if form has NO SIGN block) */}
        {(() => {
          const hasSignBlock = formTemplate?.layoutBlocks?.some((b: any) => b.type === 'SIGN' && b.fields.length > 0);
          if (hasSignBlock) return null;
          return (
            <div style={{
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              padding: '1.25rem',
              borderRadius: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
              marginTop: '0.5rem',
              marginBottom: '0.5rem'
            }}>
              <label style={{ fontSize: '0.82rem', fontWeight: 700, color: '#1e40af', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <span>Người điền phiếu *</span>
              </label>
              <input
                type="text"
                value={operatorId}
                onChange={(e) => setOperatorId(e.target.value)}
                placeholder="Nhập họ và tên người điền phiếu"
                style={{
                  width: '100%',
                  padding: '0.5rem 0.75rem',
                  fontSize: '0.85rem',
                  border: '1px solid #93c5fd',
                  borderRadius: '6px',
                  outline: 'none',
                  background: '#ffffff'
                }}
              />
            </div>
          );
        })()}

        {/* Static layout-driven footer matching paper printouts & Form Builder */}
        <div style={{
          borderTop: '1px solid #334155',
          paddingTop: '0.5rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '0.65rem',
          color: 'var(--text-muted)',
          fontFamily: 'monospace'
        }}>
          <span>{formTemplate.formId || 'N/A'}</span>
          <span>{formatFormVersion(formTemplate.version || 'v0.1', formTemplate.status, formTemplate.effectiveDate, formTemplate.updatedAt)}</span>
        </div>

      </div>
      </fieldset>
      )}

      {/* Action Footer Bar (Only shown in Edit or Fill mode, completely hidden in View mode) */}
      {!effectiveReadOnly && (
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
          padding: '0.5rem 0 2rem 0'
        }}>
          <div>
            {isEditModeActive ? (
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={handleCancelEdit}
                disabled={submitting}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <ArrowLeft size={14} />
                <span>Cancel</span>
              </button>
            ) : (onBack || fromProcessParam) ? (
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={handleBackNavigation}
                disabled={submitting}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <ArrowLeft size={14} />
                <span>Cancel</span>
              </button>
            ) : null}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button 
              type="button" 
              className="btn btn-primary" 
              onClick={handleSubmitForm}
              disabled={submitting}
              style={{ padding: '0.5rem 2rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              {isEditModeActive && <Save size={15} />}
              <span>
                {submitting 
                  ? (isEditModeActive ? 'Saving...' : 'Submitting...') 
                  : (isEditModeActive ? 'Save Changes' : 'Submit')}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Floating Local Toast Notification */}
      {localToast && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          backgroundColor: localToast.type === 'error' ? '#991b1b' : '#0f172a',
          color: '#ffffff',
          padding: '0.75rem 1.25rem',
          borderRadius: '8px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.18)',
          zIndex: 10000,
          fontSize: '0.88rem',
          fontWeight: 500,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          border: '1px solid rgba(255,255,255,0.1)',
          animation: 'toast-slide-in 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards'
        }}>
          {localToast.type === 'error' ? (
            <AlertTriangle size={16} style={{ color: '#fca5a5' }} />
          ) : (
            <CheckCircle2 size={16} style={{ color: '#10b981' }} />
          )}
          <span>{localToast.message}</span>
        </div>
      )}

      {/* Lightbox Modal for Image Field */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.88)',
            zIndex: 99999,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            cursor: 'zoom-out'
          }}
        >
          <img
            src={lightboxImage.src}
            alt={lightboxImage.caption || 'Enlarged image'}
            style={{
              maxWidth: '92vw',
              maxHeight: '84vh',
              objectFit: 'contain',
              borderRadius: '6px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)'
            }}
          />
          {lightboxImage.caption && (
            <div style={{ color: '#f8fafc', fontSize: '0.85rem', marginTop: '12px', background: 'rgba(0,0,0,0.6)', padding: '4px 14px', borderRadius: '4px', maxWidth: '80%', textAlign: 'center' }}>
              {lightboxImage.caption}
            </div>
          )}
          <div style={{ color: '#94a3b8', fontSize: '0.72rem', marginTop: '8px' }}>
            Click anywhere or press Esc to close
          </div>
        </div>
      )}
    </div>
  );
}

export default function FormFiller(props: FormFillerProps) {
  return (
    <FormErrorBoundary>
      <FormFillerInner {...props} />
    </FormErrorBoundary>
  );
}
