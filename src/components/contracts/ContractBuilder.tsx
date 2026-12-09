import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import TableRow from '@tiptap/extension-table-row';
import {
  ArrowLeft,
  Upload,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  PanelLeft,
  Check,
  Ban,
  Sparkles,
  Download,
  Plus
} from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFamilyMember,
  ContractFieldDef,
  ContractMasterSlot,
  ContractPageSetup,
  ContractPreviewData,
  ContractSlotRoleScope,
  ContractTemplate,
  ContractTemplateRevision,
  ContractTemplateVersionSummary,
  MasterList,
  MasterRecord,
  NumberingRule
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import {
  ContractEditorContext,
  type HardPageBreakLayout,
  type MergeChipAttrs,
  type MergeChipMarks
} from './tiptap/ContractEditorContext';
import MergeFieldExtension from './tiptap/MergeFieldExtension';
import {
  A4PaginationExtension,
  a4PaginationPluginKey,
  buildStandardFooterHtml,
  computeDocumentPaginationSpec,
  CONTRACT_CANVAS_CSS,
  ContractDocumentExtension,
  DocSectionExtension,
  DocxBlockAttributesExtension,
  DocxTabExtension,
  DocxTextStyleMark,
  DocxTable,
  DocxTableCell,
  DocxTableHeader,
  PageBreakExtension
} from './tiptap/ContractDocxExtensions';
import SmartFieldPicker, { type SmartPickerInsertPayload } from './SmartFieldPicker';
import ChipInlinePopover from './ChipInlinePopover';
import ContractFieldsDrawer from './ContractFieldsDrawer';
import ContractFillNavigator, { type FillNavItem } from './ContractFillNavigator';
import CanvasFieldPopover, { type CanvasPopoverTarget } from './CanvasFieldPopover';
import ContractSettingsDrawer from './ContractSettingsDrawer';
import PublishTemplateModal from './PublishTemplateModal';
import NewVersionModal from './NewVersionModal';
import ConfirmModal from '../common/ConfirmModal';
import AutoSaveButton from '../common/AutoSaveButton';
import {
  createDefaultChildNumberingRule,
  DEFAULT_NUMBERING_RULE,
  extractNumberingDynamicTokens,
  formatDocumentNumber,
  formatDynamicTokenLabel,
  inferChildSeriesKey
} from '../../utils/numberingUtils';
import {
  areContractPreviewDataEqual,
  buildContractTemplateTree,
  cascadeDependentSlotSelections,
  compareTemplateVersions,
  computeContractNumericContext,
  DEFAULT_TEMPLATE_PREFIX,
  ensureDocSectionContent,
  extractMergeChipsFromDoc,
  extractSanitizedDocxTextStyle,
  extractTemplatePrefix,
  findBracketPlaceholdersInText,
  generateNextChildTemplateId,
  generateNextTemplateId,
  generateUniqueContractKey,
  getActiveContractInputs,
  getSlotRolePreset,
  hasContractPreviewData,
  importDocxToHtml,
  isValidTemplatePrefix,
  matchesSlotRoleScope,
  normalizeContractPreviewData,
  reconcileStaleFieldKeys,
  renameContractFieldCascade,
  resolveContractChipValue,
  resolveNumberingTokenValues,
  sanitizeTemplatePrefix,
  type MasterChipRolePreset,
  type NavigatorChipItem
} from '../../utils/contractUtils';
import { isValidPhoneNumber } from '../../utils/formUtils';
import {
  extractPreviousDocSnapshot,
  remapDocxByDiff,
  type PreviousDocSnapshot
} from '../../utils/contractDiffRemap';
import { getAuthHeaders } from '../../utils/authHeaders';
import { useUnsavedNavigationGuard } from '../../hooks/useUnsavedNavigationGuard';
import { AUTO_SAVE_SKIPPED, useAutoSave, type AutoSaveContext } from '../../hooks/useAutoSave';

interface ContractBuilderProps {
  initialTemplateId?: string;
  initialVersion?: string;
  initialParentTemplateId?: string;
  onSave?: (template: ContractTemplate) => void;
  onLocationSync?: (templateId: string, version: string) => void;
  onCreateChildTemplate?: (rootTemplateId: string) => void;
  onClose: () => void;
}

interface PlaceholderMatch {
  from: number;
  to: number;
  text: string;
}

const DEFAULT_PAGE_SETUP: ContractPageSetup = {
  marginTopMm: 20,
  marginBottomMm: 20,
  marginLeftMm: 20,
  marginRightMm: 20,
  fontFamily: 'serif',
  fontSizePt: 12
};

function invalidateTemplatesCache() {
  try {
    sessionStorage.removeItem('swr_contract_templates_list');
  } catch {
    // ignore storage quota errors
  }
}

function invalidateRecordsCache() {
  try {
    sessionStorage.removeItem('swr_contract_records');
  } catch {
    // ignore storage quota errors
  }
}

function extractPickerContext(doc: any, pos: number) {
  if (!doc) {
    return { immediateContext: '', sectionContext: '', nearestPrecedingScopeKey: null as string | null };
  }
  const safePos = Math.max(0, Math.min(pos, doc.content.size));
  let immediateContext = '';
  try {
    const $pos = doc.resolve(safePos);
    for (let d = $pos.depth; d > 0; d--) {
      if ($pos.node(d).type.name === 'tableRow') {
        immediateContext = doc.textBetween($pos.start(d), safePos, ' ').trim();
        break;
      }
    }
    if (!immediateContext) {
      immediateContext = doc.textBetween(Math.max(1, safePos - 120), safePos, ' ').trim();
    }
  } catch {
    immediateContext = '';
  }

  let sectionContext = '';
  try {
    sectionContext = doc.textBetween(Math.max(1, safePos - 600), safePos, ' ').trim();
  } catch {
    sectionContext = '';
  }

  let nearestPrecedingScopeKey: string | null = null;
  try {
    doc.nodesBetween(Math.max(0, safePos - 600), safePos, (node: any) => {
      if (node.type?.name === 'mergeField' && node.attrs?.source === 'master' && node.attrs?.slotId) {
        nearestPrecedingScopeKey = `slot:${node.attrs.slotId}`;
      }
      return true;
    });
  } catch {
    nearestPrecedingScopeKey = null;
  }

  return { immediateContext, sectionContext, nearestPrecedingScopeKey };
}

/**
 * Fullscreen Full-Canvas A4 Contract Template Builder.
 * Workflow: Upload .docx -> Scan [...] Radar -> Smart Field Picker -> Preview -> Publish.
 */
export default function ContractBuilder({
  initialTemplateId,
  initialVersion,
  initialParentTemplateId,
  onSave,
  onLocationSync,
  onCreateChildTemplate,
  onClose
}: ContractBuilderProps) {
  const { currentUser } = useAuth();
  const { standardizeContractFooter } = useSettings();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionBtnRef = useRef<HTMLButtonElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const slashTriggerRangeRef = useRef<{ from: number; to: number } | null>(null);
  const replaceChipTargetRef = useRef<{ pos: number; originalText: string; marks: MergeChipMarks } | null>(null);
  const sourceDocxBufferRef = useRef<ArrayBuffer | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const appliedKeyRef = useRef<string | null>(null);

  // Template state
  const [templateId, setTemplateId] = useState<string>(initialTemplateId || '');
  const [version, setVersion] = useState<string>(initialVersion || 'v0.1');
  const [status, setStatus] = useState<'DRAFT' | 'ACTIVE' | 'ARCHIVED'>('DRAFT');
  const [name, setName] = useState<string>('Untitled Template');
  const [description, setDescription] = useState<string>('');
  const [parentTemplateId, setParentTemplateId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<number>(0);
  const [familyMembers, setFamilyMembers] = useState<ContractFamilyMember[]>([]);
  const [parentContractMeta, setParentContractMeta] = useState<{
    templateId: string;
    name: string;
    numberingRule: NumberingRule;
  } | null>(null);
  const [isPersisted, setIsPersisted] = useState<boolean>(Boolean(initialTemplateId));
  const [allExistingIds, setAllExistingIds] = useState<string[]>([]);
  const [rootContractOptions, setRootContractOptions] = useState<Array<{ templateId: string; name: string }>>([]);
  const [sourceDocxKey, setSourceDocxKey] = useState<string | null>(null);
  const [sourceDocxName, setSourceDocxName] = useState<string | null>(null);
  const [pageSetup, setPageSetup] = useState<ContractPageSetup>(DEFAULT_PAGE_SETUP);
  const [numberingRule, setNumberingRule] = useState<NumberingRule>(DEFAULT_NUMBERING_RULE);
  const [masterSlots, setMasterSlots] = useState<ContractMasterSlot[]>([]);
  const [fields, setFields] = useState<ContractFieldDef[]>([]);
  const [autoFields, setAutoFields] = useState<ContractAutoFieldDef[]>([]);
  const [revisionHistory, setRevisionHistory] = useState<ContractTemplateRevision[]>([]);
  const [hasContent, setHasContent] = useState<boolean>(Boolean(initialTemplateId));
  const [docTick, setDocTick] = useState(0);

  // Master Data cache
  const [masterLists, setMasterLists] = useState<MasterList[]>([]);
  const [allRecords, setAllRecords] = useState<MasterRecord[]>([]);

  // UI state
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [importingDocx, setImportingDocx] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<boolean>(false);
  const [savedPreviewData, setSavedPreviewData] = useState<ContractPreviewData>({});
  const savedPreviewDataRef = useRef<ContractPreviewData>({});
  const [previewDocNumber, setPreviewDocNumber] = useState<string>('');
  const [previewManualDocNumber, setPreviewManualDocNumber] = useState<boolean>(false);
  const [previewDocDate, setPreviewDocDate] = useState<string>('');
  const [previewSlotSelections, setPreviewSlotSelections] = useState<Record<string, string>>({});
  const [previewFieldValues, setPreviewFieldValues] = useState<Record<string, string>>({});
  const [savingPreviewData, setSavingPreviewData] = useState<boolean>(false);
  const [previewPopover, setPreviewPopover] = useState<{
    navKey: string;
    chipMatchKey: string;
    target: CanvasPopoverTarget;
    anchorRect: DOMRect;
  } | null>(null);
  const [editingPrefix, setEditingPrefix] = useState<boolean>(false);
  const [prefixDraft, setPrefixDraft] = useState<string>('');
  const [renamingCode, setRenamingCode] = useState<boolean>(false);
  const prefixInputRef = useRef<HTMLInputElement>(null);
  const skipPrefixBlurCommitRef = useRef<boolean>(false);
  const isPersistedRef = useRef<boolean>(Boolean(initialTemplateId));
  const buildTemplatePayloadRef = useRef<() => Record<string, unknown>>(() => ({}));
  const persistTemplateRef = useRef<(ctx: AutoSaveContext) => Promise<ContractTemplate | typeof AUTO_SAVE_SKIPPED>>(
    async () => AUTO_SAVE_SKIPPED
  );
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const autoSave = useAutoSave<ContractTemplate>({
    enabled: !loading && !importingDocx && status === 'DRAFT' && hasContent,
    debounceMs: 1200,
    canAutoSave: () => Boolean(templateId.trim() && name.trim()),
    onSave: (ctx) => persistTemplateRef.current(ctx),
    onError: (err, ctx) => {
      if (!ctx.silent) {
        setToast({ message: err instanceof Error ? err.message : 'Save failed', type: 'error' });
      }
    }
  });
  const {
    saveState,
    isDirty,
    lastError: saveError,
    isDirtyRef,
    markDirty,
    cancelPending: cancelAutoSave,
    resetSaved,
    saveNow,
    flushBeforeAction
  } = autoSave;
  const [highlightedChipKey, setHighlightedChipKey] = useState<string | null>(null);
  const [activeNavKey, setActiveNavKey] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Drawers & Popovers
  const [fieldsDrawerOpen, setFieldsDrawerOpen] = useState<boolean>(true);
  const [versionsDrawerOpen, setVersionsDrawerOpen] = useState<boolean>(false);
  const [versionsList, setVersionsList] = useState<ContractTemplateVersionSummary[]>([]);
  const [loadingVersions, setLoadingVersions] = useState<boolean>(false);
  const [publishModalOpen, setPublishModalOpen] = useState<boolean>(false);
  const [newVersionModalOpen, setNewVersionModalOpen] = useState<boolean>(false);
  const [newVersionBusyLabel, setNewVersionBusyLabel] = useState<string>('');
  const [unsavedConfirm, setUnsavedConfirm] = useState<{
    action: 'close' | 'switch' | 'switch-template' | 'create-child';
    targetVersion?: string;
    targetTemplateId?: string;
  } | null>(null);
  const [downloadingDocx, setDownloadingDocx] = useState<boolean>(false);
  const [versionsAnchorRect, setVersionsAnchorRect] = useState<DOMRect | null>(null);
  const [pendingReplacePreview, setPendingReplacePreview] = useState<{
    file: File;
    parsed: Awaited<ReturnType<typeof importDocxToHtml>>;
    remapped: { contentJson: Record<string, any>; remappedCount: number; remainingPlaceholders: number };
    prevChipCount: number;
  } | null>(null);
  const [hardBreakLayouts, setHardBreakLayouts] = useState<Record<number, HardPageBreakLayout>>({});
  const lastAppliedPaginationRef = useRef<string>('');

  // Selection Bubble & Smart Picker
  const [selectionBubble, setSelectionBubble] = useState<{
    rect: { top: number; left: number; bottom: number; right: number };
    text: string;
    hasPlainText: boolean;
  } | null>(null);
  const [pickerState, setPickerState] = useState<{
    isOpen: boolean;
    anchorRect: { top: number; left: number; bottom: number; right: number } | null;
    selectedText: string;
    immediateContext: string;
    sectionContext: string;
    nearestPrecedingScopeKey: string | null;
  }>({
    isOpen: false,
    anchorRect: null,
    selectedText: '',
    immediateContext: '',
    sectionContext: '',
    nearestPrecedingScopeKey: null
  });

  // Inline Chip Popover
  const [chipPopoverState, setChipPopoverState] = useState<{
    isOpen: boolean;
    anchorRect: DOMRect | null;
    attrs: MergeChipAttrs | null;
    marks: MergeChipMarks;
    pos: number | null;
  }>({
    isOpen: false,
    anchorRect: null,
    attrs: null,
    marks: { bold: false, italic: false, underline: false },
    pos: null
  });

  // Radar index
  const [radarIdx, setRadarIdx] = useState<number>(0);

  const isReadOnly = status !== 'DRAFT' || previewMode;
  const navGuard = useUnsavedNavigationGuard(autoSave.shouldBlockNavigation);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ document: false }),
      ContractDocumentExtension,
      DocSectionExtension,
      Underline,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      DocxBlockAttributesExtension,
      DocxTabExtension,
      DocxTextStyleMark,
      DocxTable.configure({ resizable: false }),
      TableRow,
      DocxTableHeader,
      DocxTableCell,
      PageBreakExtension,
      A4PaginationExtension,
      MergeFieldExtension
    ],
    content: '',
    editable: !isReadOnly,
    onUpdate: () => {
      markDirty();
      setDocTick(t => t + 1);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (isReadOnly) {
        setSelectionBubble(null);
        return;
      }
      const { from, to, empty } = ed.state.selection;
      if (!empty && to > from) {
        const plainText = ed.state.doc.textBetween(from, to, ' ').trim();
        let hasChip = false;
        ed.state.doc.nodesBetween(from, to, (node) => {
          if (node.type.name === 'mergeField') {
            hasChip = true;
            return false;
          }
          return true;
        });
        if (plainText || hasChip) {
          try {
            const startCoords = ed.view.coordsAtPos(from);
            const endCoords = ed.view.coordsAtPos(to);
            setSelectionBubble({
              rect: {
                top: Math.min(startCoords.top, endCoords.top),
                left: Math.min(startCoords.left, endCoords.left),
                bottom: Math.max(startCoords.bottom, endCoords.bottom),
                right: Math.max(startCoords.right, endCoords.right)
              },
              text: plainText,
              hasPlainText: Boolean(plainText)
            });
            return;
          } catch {
            // fallback if view coords fail
          }
        }
      }
      setSelectionBubble(null);

      // Detect "/" command typed at cursor
      if (empty && from > 1) {
        const before = ed.state.doc.textBetween(Math.max(1, from - 2), from, '\n');
        if (before === '/' || before === ' /' || before === '\n/') {
          try {
            const coords = ed.view.coordsAtPos(from);
            const ctx = extractPickerContext(ed.state.doc, from - 1);
            replaceChipTargetRef.current = null;
            slashTriggerRangeRef.current = { from: from - 1, to: from };
            setPickerState({
              isOpen: true,
              anchorRect: {
                top: coords.top,
                left: coords.left,
                bottom: coords.bottom,
                right: coords.right
              },
              selectedText: '',
              ...ctx
            });
          } catch {
            // ignore
          }
        }
      }
    }
  });

  const editorRef = useRef<typeof editor>(null);
  editorRef.current = editor;

  useEffect(() => {
    if (editor) {
      editor.setEditable(!isReadOnly);
    }
  }, [editor, isReadOnly]);

  const applyPreviewDataToWorkingState = useCallback((raw?: ContractPreviewData | null) => {
    const norm = normalizeContractPreviewData(raw);
    setPreviewDocNumber(norm.documentNumber || '');
    setPreviewManualDocNumber(Boolean(norm.manualDocumentNumber));
    setPreviewDocDate(norm.documentDate || '');
    setPreviewSlotSelections(norm.slotSelections ? { ...norm.slotSelections } : {});
    setPreviewFieldValues(norm.fieldValues ? { ...norm.fieldValues } : {});
    setPreviewPopover(null);
  }, []);

  const applyTemplateToState = useCallback((tpl: ContractTemplate) => {
    cancelAutoSave();
    setEditingPrefix(false);
    appliedKeyRef.current = `${tpl.templateId}::${tpl.version || 'v0.1'}`;
    sourceDocxBufferRef.current = null;
    setTemplateId(tpl.templateId);
    setVersion(tpl.version || 'v0.1');
    setStatus(tpl.status || 'DRAFT');
    setName(tpl.name || 'Untitled Template');
    setDescription(tpl.description || '');
    setParentTemplateId(tpl.parentTemplateId || null);
    setSortOrder(tpl.sortOrder ?? 0);
    setSourceDocxKey(tpl.sourceDocxKey || null);
    setSourceDocxName(tpl.sourceDocxName || null);
    const mergedSetup = { ...DEFAULT_PAGE_SETUP, ...(tpl.pageSetup || {}) };
    setPageSetup(mergedSetup);
    setNumberingRule({ ...DEFAULT_NUMBERING_RULE, ...(tpl.numberingRule || {}) });
    setMasterSlots(Array.isArray(tpl.masterSlots) ? tpl.masterSlots : []);
    const rawFields = Array.isArray(tpl.fields) ? tpl.fields : [];
    const rawAutoFields = Array.isArray(tpl.autoFields) ? tpl.autoFields : [];
    const nextState =
      (tpl.status || 'DRAFT') === 'DRAFT'
        ? reconcileStaleFieldKeys({
            fields: rawFields,
            autoFields: rawAutoFields,
            contentJson: tpl.contentJson
          })
        : { fields: rawFields, autoFields: rawAutoFields, contentJson: tpl.contentJson };
    setFields(nextState.fields);
    setAutoFields(nextState.autoFields);
    setRevisionHistory(Array.isArray(tpl.revisionHistory) ? tpl.revisionHistory : []);
    const hasDoc = Boolean(nextState.contentJson && Object.keys(nextState.contentJson).length > 0);
    setHasContent(hasDoc);
    if (editor) {
      editor.commands.setContent(hasDoc ? ensureDocSectionContent(nextState.contentJson, mergedSetup) : '');
    }
    setPreviewMode(false);
    const normPreview = normalizeContractPreviewData(tpl.previewData);
    savedPreviewDataRef.current = normPreview;
    setSavedPreviewData(normPreview);
    applyPreviewDataToWorkingState(normPreview);
    setFieldsDrawerOpen((tpl.status || 'DRAFT') === 'DRAFT');
    setSelectionBubble(null);
    setChipPopoverState(prev => ({ ...prev, isOpen: false }));
    isPersistedRef.current = true;
    setIsPersisted(true);
    resetSaved({ nextState: 'idle' });
    setDocTick(t => t + 1);
  }, [editor, cancelAutoSave, resetSaved, applyPreviewDataToWorkingState]);

  const fetchFamily = useCallback(async (tid: string): Promise<ContractFamilyMember[]> => {
    const cleanId = tid.trim();
    if (!cleanId) return [];
    try {
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(cleanId)}/family`);
      if (!res.ok) return [];
      const data: ContractFamilyMember[] = await res.json();
      const normalized = Array.isArray(data) ? data : [];
      setFamilyMembers(normalized);
      return normalized;
    } catch {
      return [];
    }
  }, []);

  const fetchParentMeta = useCallback(async (pid: string | null): Promise<ContractTemplate | null> => {
    if (!pid) {
      setParentContractMeta(null);
      return null;
    }
    try {
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(pid)}`);
      if (!res.ok) {
        setParentContractMeta(null);
        return null;
      }
      const pTpl: ContractTemplate = await res.json();
      setParentContractMeta({
        templateId: pTpl.templateId,
        name: pTpl.name,
        numberingRule: pTpl.numberingRule || DEFAULT_NUMBERING_RULE
      });
      return pTpl;
    } catch {
      setParentContractMeta(null);
      return null;
    }
  }, []);

  const fetchVersionsList = useCallback(async (tid: string): Promise<ContractTemplateVersionSummary[]> => {
    const cleanId = tid.trim();
    if (!cleanId) return [];
    try {
      setLoadingVersions(true);
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(cleanId)}/versions`);
      if (!res.ok) return [];
      const data: ContractTemplateVersionSummary[] = await res.json();
      const normalized = Array.isArray(data) ? data : [];
      setVersionsList(normalized);
      return normalized;
    } catch {
      return [];
    } finally {
      setLoadingVersions(false);
    }
  }, []);

  // Initial Data Fetch (Template + Master Data)
  useEffect(() => {
    if (
      initialTemplateId &&
      appliedKeyRef.current === `${initialTemplateId}::${initialVersion || ''}`
    ) {
      setLoading(false);
      return;
    }
    let active = true;
    async function loadInitial() {
      try {
        setLoading(true);
        const q = initialVersion ? `?version=${encodeURIComponent(initialVersion)}` : '';
        const [listsRes, recsRes, allTemplatesRes, tplRes, versRes, famRes] = await Promise.all([
          fetch('/api/master-data/lists'),
          fetch('/api/master-data/records'),
          fetch('/api/contracts/templates?fields=list'),
          initialTemplateId
            ? fetch(`/api/contracts/templates/${encodeURIComponent(initialTemplateId)}${q}`)
            : Promise.resolve(null),
          initialTemplateId
            ? fetch(`/api/contracts/templates/${encodeURIComponent(initialTemplateId)}/versions`)
            : Promise.resolve(null),
          initialTemplateId
            ? fetch(`/api/contracts/templates/${encodeURIComponent(initialTemplateId)}/family`)
            : Promise.resolve(null)
        ]);

        if (!active) return;

        if (listsRes.ok) {
          const listsData: MasterList[] = await listsRes.json();
          setMasterLists(Array.isArray(listsData) ? listsData : []);
        }
        if (recsRes.ok) {
          const recsData: MasterRecord[] = await recsRes.json();
          setAllRecords(Array.isArray(recsData) ? recsData : []);
        }

        const existingTemplates: ContractTemplate[] = allTemplatesRes.ok ? await allTemplatesRes.json() : [];

        // Group existing templates into representative rows for root options & unique ID tracking
        const byId = new Map<string, ContractTemplate[]>();
        for (const t of existingTemplates) {
          if (!byId.has(t.templateId)) byId.set(t.templateId, []);
          byId.get(t.templateId)!.push(t);
        }
        const repList: ContractTemplate[] = [];
        for (const rows of byId.values()) {
          const sorted = [...rows].sort((a, b) => {
            const rank = (s: string) => (s === 'DRAFT' ? 0 : s === 'ACTIVE' ? 1 : 2);
            const rDiff = rank(a.status) - rank(b.status);
            return rDiff !== 0 ? rDiff : compareTemplateVersions(a.version, b.version);
          });
          repList.push(sorted[0]);
        }
        const existingTree = buildContractTemplateTree(repList);
        const idsList = repList.map(t => t.templateId);
        setAllExistingIds(idsList);
        setRootContractOptions(existingTree.map(b => ({ templateId: b.parent.templateId, name: b.parent.name })));

        if (initialTemplateId) {
          if (tplRes && tplRes.ok && active) {
            const tpl: ContractTemplate = await tplRes.json();
            applyTemplateToState(tpl);
            if (tpl.parentTemplateId) {
              await fetchParentMeta(tpl.parentTemplateId);
            } else {
              setParentContractMeta(null);
            }
          }
          if (versRes && versRes.ok && active) {
            const vers: ContractTemplateVersionSummary[] = await versRes.json();
            setVersionsList(Array.isArray(vers) ? vers : []);
          }
          if (famRes && famRes.ok && active) {
            const fam: ContractFamilyMember[] = await famRes.json();
            setFamilyMembers(Array.isArray(fam) ? fam : []);
          }
        } else {
          appliedKeyRef.current = null;
          sourceDocxBufferRef.current = null;
          cancelAutoSave();
          setName('Untitled Template');
          setDescription('');
          setVersion('v0.1');
          setStatus('DRAFT');
          setHasContent(false);
          setSourceDocxKey(null);
          setSourceDocxName(null);
          setPageSetup(DEFAULT_PAGE_SETUP);
          setNumberingRule(DEFAULT_NUMBERING_RULE);
          setFields([]);
          setAutoFields([]);
          setRevisionHistory([]);
          setPreviewMode(false);
          savedPreviewDataRef.current = {};
          setSavedPreviewData({});
          applyPreviewDataToWorkingState({});
          setFieldsDrawerOpen(true);
          setSelectionBubble(null);
          setChipPopoverState(prev => ({ ...prev, isOpen: false }));
          setPickerState(prev => ({ ...prev, isOpen: false }));
          setEditingPrefix(false);
          isPersistedRef.current = false;
          setIsPersisted(false);
          resetSaved({ nextState: 'idle' });
          setVersionsList([]);
          editorRef.current?.commands.clearContent();
          setDocTick(t => t + 1);

          if (initialParentTemplateId) {
            const nextId = generateNextChildTemplateId(initialParentTemplateId, idsList);
            setTemplateId(nextId);
            setParentTemplateId(initialParentTemplateId);
            setNumberingRule(createDefaultChildNumberingRule());
            const [parentTpl, fam] = await Promise.all([
              fetchParentMeta(initialParentTemplateId),
              fetchFamily(initialParentTemplateId)
            ]);
            if (!active) return;
            setSortOrder(fam.length);
            setMasterSlots(parentTpl?.masterSlots?.length ? parentTpl.masterSlots : []);
          } else {
            const nextId = generateNextTemplateId(idsList);
            setTemplateId(nextId);
            setParentTemplateId(null);
            setSortOrder(0);
            setMasterSlots([]);
            setFamilyMembers([]);
            setParentContractMeta(null);
          }
        }
      } catch (err) {
        if (active) {
          setToast({ message: err instanceof Error ? err.message : 'Failed to load template', type: 'error' });
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInitial();
    return () => { active = false; };
  }, [initialTemplateId, initialVersion, initialParentTemplateId, applyTemplateToState, applyPreviewDataToWorkingState, fetchParentMeta, fetchFamily, cancelAutoSave]);

  // Group Master Records by listCode for fast lookup
  const recordsByListCode = useMemo(() => {
    const idToCode = new Map(masterLists.map(l => [l.id, l.code.toLowerCase()]));
    const grouped: Record<string, MasterRecord[]> = {};
    for (const r of allRecords) {
      const code = idToCode.get(r.listId);
      if (!code) continue;
      if (!grouped[code]) grouped[code] = [];
      grouped[code].push(r);
    }
    return grouped;
  }, [masterLists, allRecords]);

  // Extract used chips & unmapped [...] placeholders from current Tiptap doc
  const currentContentJson = useMemo(() => {
    void docTick;
    return editor ? editor.getJSON() : {};
  }, [editor, docTick]);

  const usedChips = useMemo(() => extractMergeChipsFromDoc(currentContentJson), [currentContentJson]);

  const usedChipKeys = useMemo(() => {
    const keys = new Set<string>();
    const slotListMap = new Map(masterSlots.map(s => [s.id, s.listCode.toLowerCase()]));
    for (const c of usedChips) {
      keys.add(`${c.source}:${c.slotId || ''}:${c.fieldKey}`);
      if (c.source === 'master' && c.slotId) {
        const listCode = slotListMap.get(c.slotId);
        if (listCode) keys.add(`master_list:${listCode}:${c.fieldKey}`);
      }
    }
    return keys;
  }, [usedChips, masterSlots]);

  const placeholderMatches = useMemo<PlaceholderMatch[]>(() => {
    void docTick;
    if (!editor) return [];
    const matches: PlaceholderMatch[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      let chunkText = '';
      const segments: Array<{ start: number; end: number; pmFrom: number }> = [];

      const flushChunk = () => {
        if (!chunkText) return;
        const regex = /\[[^\[\]\r\n]{1,80}\]/g;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(chunkText)) !== null) {
          const matchStart = m.index;
          const matchEnd = matchStart + m[0].length;
          let pmFrom = -1;
          let pmTo = -1;
          for (const seg of segments) {
            if (pmFrom < 0 && matchStart >= seg.start && matchStart < seg.end) {
              pmFrom = seg.pmFrom + (matchStart - seg.start);
            }
            if (matchEnd > seg.start && matchEnd <= seg.end) {
              pmTo = seg.pmFrom + (matchEnd - seg.start);
              break;
            }
          }
          if (pmFrom >= 0 && pmTo > pmFrom) {
            matches.push({ from: pmFrom, to: pmTo, text: m[0] });
          }
        }
        chunkText = '';
        segments.length = 0;
      };

      node.forEach((child, offset) => {
        if (child.isText && child.text) {
          const start = chunkText.length;
          chunkText += child.text;
          segments.push({ start, end: chunkText.length, pmFrom: pos + 1 + offset });
        } else {
          flushChunk();
        }
      });
      flushChunk();
      return false;
    });
    return matches;
  }, [editor, docTick]);

  const unmappedPlaceholders = useMemo(
    () => placeholderMatches.map(m => m.text),
    [placeholderMatches]
  );

  useEffect(() => {
    if (radarIdx >= placeholderMatches.length && placeholderMatches.length > 0) {
      setRadarIdx(placeholderMatches.length - 1);
    }
  }, [placeholderMatches.length, radarIdx]);

  // Preview resolution logic (resolves test-fill values -> defaults -> samples, Formulas, Currency Words)
  const localTodayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const effectivePreviewDocDate = previewDocDate || localTodayIso;

  const previewComputedContext = useMemo(
    () => computeContractNumericContext(fields, autoFields, previewFieldValues, effectivePreviewDocDate),
    [fields, autoFields, previewFieldValues, effectivePreviewDocDate]
  );

  const resolveChipPreview = useCallback((attrs: MergeChipAttrs): { text: string; isMissing?: boolean } => {
    return resolveContractChipValue(attrs, {
      numberingRule,
      documentNumber: previewManualDocNumber ? previewDocNumber : undefined,
      documentDateIso: effectivePreviewDocDate,
      refDate: new Date(),
      masterSlots,
      masterLists,
      recordsByListCode,
      slotSelections: previewSlotSelections,
      fields,
      autoFields,
      numericContext: previewComputedContext,
      parentNumberingRule: parentContractMeta?.numberingRule,
      allowSampleFallback: true
    });
  }, [
    numberingRule,
    previewManualDocNumber,
    previewDocNumber,
    effectivePreviewDocDate,
    masterSlots,
    masterLists,
    recordsByListCode,
    previewSlotSelections,
    fields,
    autoFields,
    previewComputedContext,
    parentContractMeta
  ]);

  const uploadDocxBinary = async (
    file: File,
    arrayBuffer: ArrayBuffer,
    tid: string
  ): Promise<string | null> => {
    const cleanTid = tid.trim() || 'draft';
    try {
      const presignRes = await fetch('/api/contracts/templates/presign-docx', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          templateId: cleanTid,
          fileName: file.name,
          fileType: file.type || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          fileSize: file.size
        })
      });
      if (presignRes.ok) {
        const { uploadUrl, objectKey } = await presignRes.json();
        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
          body: arrayBuffer
        });
        if (putRes.ok && objectKey) return objectKey;
      }
    } catch {
      // fallback below
    }

    try {
      const localRes = await fetch('/api/contracts/templates/upload-docx', {
        method: 'POST',
        headers: getAuthHeaders({
          'Content-Type': 'application/octet-stream',
          'X-Template-Id': cleanTid,
          'X-File-Name': encodeURIComponent(file.name)
        }),
        body: arrayBuffer
      });
      if (localRes.ok) {
        const localData = await localRes.json();
        if (localData?.key) return localData.key;
      }
    } catch {
      // keep cached buffer in memory
    }
    return null;
  };

  const handleDocxFile = async (file: File) => {
    if (!editor) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setToast({ message: 'Please upload a .docx Word file.', type: 'error' });
      return;
    }
    try {
      setImportingDocx(true);
      const { html, pageSetupPatch, arrayBuffer } = await importDocxToHtml(file);
      sourceDocxBufferRef.current = arrayBuffer;
      if (pageSetupPatch && Object.keys(pageSetupPatch).length > 0) {
        setPageSetup(prev => ({ ...prev, ...pageSetupPatch }));
      }
      editor.commands.setContent(html);
      setHasContent(true);
      markDirty();
      setDocTick(t => t + 1);
      setSourceDocxName(file.name);
      if (name === 'Untitled Template' || !name.trim()) {
        setName(file.name.replace(/\.docx$/i, ''));
        if (parentTemplateId && numberingRule.resetCycle === 'per_parent') {
          setNumberingRule(prev => ({ ...prev, seriesKey: inferChildSeriesKey(file.name) }));
        }
      }

      const storedKey = await uploadDocxBinary(file, arrayBuffer, templateId || 'draft');
      if (storedKey) setSourceDocxKey(storedKey);

      const foundCount = findBracketPlaceholdersInText(editor.getText()).length;
      setToast({
        message: foundCount > 0
          ? `Imported "${file.name}" — detected ${foundCount} [...] placeholders.`
          : `Imported "${file.name}".`,
        type: 'success'
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to parse .docx file', type: 'error' });
    } finally {
      setImportingDocx(false);
    }
  };

  const handleDownloadDocx = async () => {
    if (!editor) return;
    try {
      setDownloadingDocx(true);
      let buffer = sourceDocxBufferRef.current;
      if (!buffer && sourceDocxKey) {
        const res = await fetch(`/api/contracts/templates/docx-file?key=${encodeURIComponent(sourceDocxKey)}`);
        if (!res.ok) throw new Error('Original .docx file could not be loaded from server');
        buffer = await res.arrayBuffer();
        sourceDocxBufferRef.current = buffer;
      }
      if (!buffer) {
        setToast({ message: 'Original .docx binary not attached to this draft.', type: 'error' });
        return;
      }
      const { patchOriginalDocx } = await import('../../utils/docxPatchUtils');
      const blob = await patchOriginalDocx({
        originalBuffer: buffer,
        contentJson: editor.getJSON(),
        resolveChip: resolveChipPreview,
        standardFooter: standardizeContractFooter && templateId ? { templateId, version } : null
      });
      const baseName = (name || templateId || 'contract').replace(/[^a-zA-Z0-9._-\u00C0-\u1EF9 ]/g, '_').trim() || 'contract';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}_preview.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Export .docx failed', type: 'error' });
    } finally {
      setDownloadingDocx(false);
    }
  };

  const handlePickerInsert = (payload: SmartPickerInsertPayload) => {
    if (!editor) return;

    let resolvedSlotId = payload.slotId;
    if (payload.ensureSlot) {
      const existingSlot = masterSlots.find(s => s.listCode.toLowerCase() === payload.ensureSlot!.listCode.toLowerCase());
      if (existingSlot) {
        resolvedSlotId = existingSlot.id;
      } else {
        const newSlot: ContractMasterSlot = {
          id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label: payload.ensureSlot.label,
          listCode: payload.ensureSlot.listCode,
          defaultRecordId: null,
          roleScope: 'all'
        };
        setMasterSlots(prev => [...prev, newSlot]);
        resolvedSlotId = newSlot.id;
      }
    }

    if (payload.newField) {
      setFields(prev => [...prev, payload.newField!]);
    }
    if (payload.newAutoField) {
      setAutoFields(prev => {
        if (prev.some(a => a.key === payload.newAutoField!.key)) return prev;
        return [...prev, payload.newAutoField!];
      });
    }

    const replaceTarget = replaceChipTargetRef.current;
    const inheritedMarkNames: Array<'bold' | 'italic' | 'underline'> = [];
    const candidateMarkLists: Array<readonly any[] | undefined | null> = [];
    let fallbackAnchorPos: number | null = null;
    if (replaceTarget) {
      for (const markName of ['bold', 'italic', 'underline'] as const) {
        if (replaceTarget.marks[markName]) inheritedMarkNames.push(markName);
      }
      candidateMarkLists.push(editor.state.doc.nodeAt(replaceTarget.pos)?.marks);
    } else if (slashTriggerRangeRef.current) {
      fallbackAnchorPos = slashTriggerRangeRef.current.from;
      const activeAtSlash =
        editor.state.storedMarks ||
        editor.state.doc.resolve(fallbackAnchorPos).marks();
      for (const markName of ['bold', 'italic', 'underline'] as const) {
        if (activeAtSlash.some(m => m.type.name === markName)) inheritedMarkNames.push(markName);
      }
      candidateMarkLists.push(editor.state.storedMarks, activeAtSlash);
    } else {
      for (const markName of ['bold', 'italic', 'underline'] as const) {
        if (editor.isActive(markName)) inheritedMarkNames.push(markName);
      }
      const { from, to } = editor.state.selection;
      fallbackAnchorPos = from;
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (node.isInline && node.marks.length > 0) candidateMarkLists.push(node.marks);
        return true;
      });
      candidateMarkLists.push(editor.state.storedMarks, editor.state.doc.resolve(from).marks());
    }

    let inheritedTextStyle = extractSanitizedDocxTextStyle(candidateMarkLists);
    if (!inheritedTextStyle && fallbackAnchorPos !== null) {
      const $anchor = editor.state.doc.resolve(fallbackAnchorPos);
      const siblingMarks: any[] = [];
      $anchor.parent?.forEach((child) => {
        if (child.isText && child.marks.length > 0) siblingMarks.push(...child.marks);
      });
      const sibStyle = extractSanitizedDocxTextStyle([siblingMarks]);
      if (sibStyle && (sibStyle.fontSize || sibStyle.fontFamily)) {
        inheritedTextStyle = { fontSize: sibStyle.fontSize, fontFamily: sibStyle.fontFamily, color: null, backgroundColor: null };
      }
    }

    const chipMarks: Array<Record<string, any>> = inheritedMarkNames.map(type => ({ type }));
    if (inheritedTextStyle) {
      chipMarks.push({ type: 'docxTextStyle', attrs: inheritedTextStyle });
    }

    const chipNode: Record<string, any> = {
      type: 'mergeField',
      attrs: {
        chipId: `chip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        source: payload.source,
        slotId: resolvedSlotId || '',
        fieldKey: payload.fieldKey,
        label: payload.label,
        textTransform: 'normal',
        dateFormat: 'dd/mm/yyyy',
        originalText: replaceTarget ? (replaceTarget.originalText || pickerState.selectedText || '') : (pickerState.selectedText || '')
      },
      ...(chipMarks.length > 0 ? { marks: chipMarks } : {})
    };

    if (replaceTarget) {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: replaceTarget.pos, to: replaceTarget.pos + 1 }, chipNode)
        .run();
      replaceChipTargetRef.current = null;
    } else if (slashTriggerRangeRef.current) {
      editor
        .chain()
        .focus()
        .deleteRange(slashTriggerRangeRef.current)
        .insertContent(chipNode)
        .run();
      slashTriggerRangeRef.current = null;
    } else {
      editor.chain().focus().insertContent(chipNode).run();
    }

    setPickerState({
      isOpen: false,
      anchorRect: null,
      selectedText: '',
      immediateContext: '',
      sectionContext: '',
      nearestPrecedingScopeKey: null
    });
    setSelectionBubble(null);
    markDirty();
    setDocTick(t => t + 1);
  };

  const jumpToRadarIndex = (idx: number, openPicker = true) => {
    if (!editor || placeholderMatches.length === 0) return;
    const bounded = ((idx % placeholderMatches.length) + placeholderMatches.length) % placeholderMatches.length;
    setRadarIdx(bounded);
    const match = placeholderMatches[bounded];
    editor.chain().focus().setTextSelection({ from: match.from, to: match.to }).run();
    setTimeout(() => {
      try {
        const startCoords = editor.view.coordsAtPos(match.from);
        const endCoords = editor.view.coordsAtPos(match.to);
        const domNode = editor.view.nodeDOM(match.from) as HTMLElement | null;
        if (domNode && typeof domNode.scrollIntoView === 'function') {
          domNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (openPicker) {
          replaceChipTargetRef.current = null;
          slashTriggerRangeRef.current = null;
          const ctx = extractPickerContext(editor.state.doc, match.from);
          setPickerState({
            isOpen: true,
            anchorRect: {
              top: startCoords.top,
              left: startCoords.left,
              bottom: endCoords.bottom,
              right: endCoords.right
            },
            selectedText: match.text,
            ...ctx
          });
        }
      } catch {
        // ignore coordinate edge cases
      }
    }, 30);
  };

  buildTemplatePayloadRef.current = () => ({
    templateId: templateId.trim(),
    version,
    status,
    name: name.trim(),
    description,
    parentTemplateId,
    sortOrder,
    sourceDocxKey,
    sourceDocxName,
    contentJson: editor ? editor.getJSON() : {},
    pageSetup,
    numberingRule,
    masterSlots,
    fields,
    autoFields,
    previewData: savedPreviewDataRef.current,
    revisionHistory,
    createdBy: currentUser?.full_name || currentUser?.username || null
  });

  persistTemplateRef.current = async ({ silent }) => {
    if (status !== 'DRAFT' || !hasContent) return AUTO_SAVE_SKIPPED;
    const payload = buildTemplatePayloadRef.current();
    if (!String(payload.templateId || '').trim() || !String(payload.name || '').trim()) {
      if (!silent) {
        setToast({ message: 'Template ID and Name are required.', type: 'error' });
      }
      return AUTO_SAVE_SKIPPED;
    }

    const wasPersisted = isPersistedRef.current;
    if (!silent) setSaving(true);
    try {
      const res = await fetch('/api/contracts/templates', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      });
      const saved: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((saved as any).error || 'Failed to save template');

      invalidateTemplatesCache();
      appliedKeyRef.current = `${saved.templateId}::${saved.version || 'v0.1'}`;
      isPersistedRef.current = true;
      setIsPersisted(true);
      setAllExistingIds(prev => (prev.includes(saved.templateId) ? prev : [...prev, saved.templateId]));
      if (!wasPersisted) {
        onLocationSync?.(saved.templateId, saved.version);
        void Promise.all([fetchVersionsList(saved.templateId), fetchFamily(saved.templateId)]);
      }
      return saved;
    } finally {
      if (!silent) setSaving(false);
    }
  };

  const handleManualSave = useCallback(async () => {
    await saveNow({ silent: false, force: true });
  }, [saveNow]);

  const handlePublish = async (opts: { bumpType: 'minor' | 'major'; effectiveDate: string; changeNote: string }) => {
    const ok = await flushBeforeAction({
      silent: false,
      force: !isPersistedRef.current || isDirtyRef.current || saveState === 'error'
    });
    if (!ok || !isPersistedRef.current) return;
    const targetTemplateId = templateId.trim();
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(targetTemplateId)}/publish`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          version,
          bumpType: opts.bumpType,
          effectiveDate: opts.effectiveDate || null,
          author: currentUser?.full_name || currentUser?.username || 'Administrator',
          change: opts.changeNote || 'Published template'
        })
      });
      const published: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((published as any).error || 'Publish failed');
      invalidateTemplatesCache();
      applyTemplateToState(published);
      await Promise.all([fetchVersionsList(published.templateId), fetchFamily(published.templateId)]);
      onSave?.(published);
      setPublishModalOpen(false);
      setVersionsDrawerOpen(false);
      setToast({ message: `Published ${published.templateId} (${published.version}).`, type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Publish failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const executeSwitchToVersion = async (targetVersion: string) => {
    cancelAutoSave();
    if (!templateId.trim()) return;
    try {
      setSaving(true);
      const res = await fetch(
        `/api/contracts/templates/${encodeURIComponent(templateId.trim())}?version=${encodeURIComponent(targetVersion)}`
      );
      const tpl: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((tpl as any).error || 'Failed to load version');
      applyTemplateToState(tpl);
      onLocationSync?.(tpl.templateId, tpl.version);
      setVersionsDrawerOpen(false);
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to switch version', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const flushDirtyDraftBeforeLeave = async (): Promise<boolean> => {
    if (status !== 'DRAFT' || !hasContent) return true;
    return flushBeforeAction({ silent: true });
  };

  const handleSelectVersion = async (targetVersion: string) => {
    if (targetVersion === version) return;
    if (!(await flushDirtyDraftBeforeLeave())) {
      setUnsavedConfirm({ action: 'switch', targetVersion });
      return;
    }
    executeSwitchToVersion(targetVersion);
  };

  const handleRequestClose = async () => {
    if (!(await flushDirtyDraftBeforeLeave())) {
      setUnsavedConfirm({ action: 'close' });
      return;
    }
    onClose();
  };

  const executeSwitchToTemplate = async (targetTemplateId: string) => {
    cancelAutoSave();
    try {
      setSaving(true);
      setVersionsDrawerOpen(false);
      const [tplRes, versRes, famRes] = await Promise.all([
        fetch(`/api/contracts/templates/${encodeURIComponent(targetTemplateId)}`),
        fetch(`/api/contracts/templates/${encodeURIComponent(targetTemplateId)}/versions`),
        fetch(`/api/contracts/templates/${encodeURIComponent(targetTemplateId)}/family`)
      ]);
      const tpl: ContractTemplate = await tplRes.json().catch(() => ({} as any));
      if (!tplRes.ok) throw new Error((tpl as any).error || 'Failed to load document');
      applyTemplateToState(tpl);
      onLocationSync?.(tpl.templateId, tpl.version);
      if (versRes.ok) {
        const vers: ContractTemplateVersionSummary[] = await versRes.json();
        setVersionsList(Array.isArray(vers) ? vers : []);
      }
      if (famRes.ok) {
        const fam: ContractFamilyMember[] = await famRes.json();
        setFamilyMembers(Array.isArray(fam) ? fam : []);
      }
      if (tpl.parentTemplateId) {
        await fetchParentMeta(tpl.parentTemplateId);
      } else {
        setParentContractMeta(null);
      }
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to switch document', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleSelectFamilyMember = async (targetTemplateId: string) => {
    if (targetTemplateId === templateId) return;
    if (!(await flushDirtyDraftBeforeLeave())) {
      setUnsavedConfirm({ action: 'switch-template', targetTemplateId });
      return;
    }
    executeSwitchToTemplate(targetTemplateId);
  };

  const handleCreateChildTemplate = async () => {
    const rootTemplateId =
      parentTemplateId ||
      familyMembers.find(m => !m.parentTemplateId)?.templateId ||
      templateId;
    if (!rootTemplateId) return;
    if (!(await flushDirtyDraftBeforeLeave())) {
      setUnsavedConfirm({ action: 'create-child', targetTemplateId: rootTemplateId });
      return;
    }
    onCreateChildTemplate?.(rootTemplateId);
  };

  const handleChangeParent = async (rawParentId: string) => {
    const nextParentId = rawParentId.trim() || null;
    cancelAutoSave();

    // Serialize any in-flight auto-save before switching parent so it cannot write a shadow row under the old ID
    if (saveState === 'saving') {
      await flushBeforeAction({ silent: true, force: false });
    }

    if (!isPersistedRef.current) {
      setParentTemplateId(nextParentId);
      setTemplateId(
        nextParentId
          ? generateNextChildTemplateId(nextParentId, allExistingIds)
          : generateNextTemplateId(allExistingIds)
      );
      if (nextParentId) {
        if (
          numberingRule.pattern === DEFAULT_NUMBERING_RULE.pattern &&
          numberingRule.resetCycle === 'yearly' &&
          !numberingRule.seriesKey
        ) {
          setNumberingRule(createDefaultChildNumberingRule(name === 'Untitled Template' ? undefined : name));
        }
        const [parentTpl, fam] = await Promise.all([
          fetchParentMeta(nextParentId),
          fetchFamily(nextParentId)
        ]);
        setSortOrder(fam.length);
        if (masterSlots.length === 0 && parentTpl?.masterSlots?.length) {
          setMasterSlots(parentTpl.masterSlots);
        }
      } else {
        if (numberingRule.resetCycle === 'per_parent') {
          setNumberingRule(DEFAULT_NUMBERING_RULE);
        }
        setParentContractMeta(null);
        setSortOrder(0);
        setFamilyMembers([]);
      }
      if (hasContent) markDirty();
      return;
    }

    if (isDirtyRef.current && hasContent) {
      await flushBeforeAction({ silent: true, force: true });
    }

    try {
      setSaving(true);
      const curId = templateId.trim();
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(curId)}/parent`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ parentTemplateId: nextParentId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update parent contract');

      const resolvedId = String(data.newTemplateId || data.templateId || curId);
      if (resolvedId !== curId) {
        appliedKeyRef.current = `${resolvedId}::${version || 'v0.1'}`;
        setTemplateId(resolvedId);
        setAllExistingIds(prev => [...prev.filter(id => id !== curId), resolvedId]);
        onLocationSync?.(resolvedId, version || 'v0.1');
      }

      invalidateTemplatesCache();
      setParentTemplateId(nextParentId);
      setSortOrder(Number(data.sortOrder) || 0);
      if (nextParentId) {
        let shouldMarkDirty = false;
        if (
          numberingRule.pattern === DEFAULT_NUMBERING_RULE.pattern &&
          numberingRule.resetCycle === 'yearly' &&
          !numberingRule.seriesKey
        ) {
          setNumberingRule(createDefaultChildNumberingRule(name === 'Untitled Template' ? undefined : name));
          shouldMarkDirty = true;
        }
        const [parentTpl] = await Promise.all([
          fetchParentMeta(nextParentId),
          fetchFamily(nextParentId)
        ]);
        if (masterSlots.length === 0 && parentTpl?.masterSlots?.length) {
          setMasterSlots(parentTpl.masterSlots);
          shouldMarkDirty = true;
        }
        if (shouldMarkDirty && hasContent) markDirty();
        setToast({ message: `Attached to ${nextParentId}.`, type: 'success' });
      } else {
        if (numberingRule.resetCycle === 'per_parent') {
          setNumberingRule(DEFAULT_NUMBERING_RULE);
          if (hasContent) markDirty();
        }
        setParentContractMeta(null);
        setFamilyMembers([]);
        setToast({ message: 'Detached to Standalone.', type: 'success' });
      }
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to update parent contract', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const startEditingPrefix = () => {
    if (status !== 'DRAFT' || parentTemplateId || renamingCode) return;
    setPrefixDraft(extractTemplatePrefix(templateId || `${DEFAULT_TEMPLATE_PREFIX}-01`));
    skipPrefixBlurCommitRef.current = false;
    setEditingPrefix(true);
    requestAnimationFrame(() => {
      prefixInputRef.current?.focus();
      prefixInputRef.current?.select();
    });
  };

  const commitPrefixEdit = async () => {
    setEditingPrefix(false);
    const clean = sanitizeTemplatePrefix(prefixDraft);
    if (!isValidTemplatePrefix(clean)) return;
    const curId = templateId || `${DEFAULT_TEMPLATE_PREFIX}-01`;
    if (clean === extractTemplatePrefix(curId)) return;
    if (!isPersistedRef.current) {
      setTemplateId(generateNextTemplateId(allExistingIds, clean));
      return;
    }
    if (isDirtyRef.current && hasContent) {
      await flushBeforeAction({ silent: true, force: true });
    }
    try {
      setRenamingCode(true);
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(curId)}/rename`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefix: clean })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to rename template code');
      const nextId: string = data.newTemplateId;
      const renamedChildren: Array<{ oldChildId: string; newChildId: string }> = Array.isArray(data.renamedChildren) ? data.renamedChildren : [];
      const renameMap = new Map<string, string>([[curId, nextId], ...renamedChildren.map(c => [c.oldChildId, c.newChildId] as [string, string])]);
      appliedKeyRef.current = `${nextId}::${version || 'v0.1'}`;
      setTemplateId(nextId);
      setAllExistingIds(prev => prev.map(id => renameMap.get(id) || id));
      setRootContractOptions(prev => prev.map(r => (r.templateId === curId ? { ...r, templateId: nextId } : r)));
      invalidateTemplatesCache();
      invalidateRecordsCache();
      onLocationSync?.(nextId, version || 'v0.1');
      void Promise.all([fetchVersionsList(nextId), fetchFamily(nextId)]);
      const extra = renamedChildren.length > 0 ? ` (+${renamedChildren.length} ${renamedChildren.length === 1 ? 'appendix' : 'appendices'})` : '';
      setToast({ message: `Renamed code to ${nextId}${extra}`, type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to rename template code', type: 'error' });
    } finally {
      setRenamingCode(false);
    }
  };

  const handleCreateNewVersion = async () => {
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(templateId)}/new-version`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fromVersion: version,
          createdBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      const draft: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((draft as any).error || 'Failed to create draft');
      invalidateTemplatesCache();
      applyTemplateToState(draft);
      await Promise.all([fetchVersionsList(draft.templateId), fetchFamily(draft.templateId)]);
      onSave?.(draft);
      setNewVersionModalOpen(false);
      setVersionsDrawerOpen(false);
      setToast({ message: `Opened draft ${draft.version}.`, type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Failed to create draft', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const applyDocxAutoRemapImport = async (params: {
    file: File;
    parsed: Awaited<ReturnType<typeof importDocxToHtml>>;
    prevSnapshot: PreviousDocSnapshot;
    targetTemplateId: string;
    basePageSetup: ContractPageSetup;
  }) => {
    if (!editor) throw new Error('Editor not ready');
    const { file, parsed, prevSnapshot, targetTemplateId, basePageSetup } = params;
    const storedKey = await uploadDocxBinary(file, parsed.arrayBuffer, targetTemplateId);

    sourceDocxBufferRef.current = parsed.arrayBuffer;
    const mergedPageSetup: ContractPageSetup =
      parsed.pageSetupPatch && Object.keys(parsed.pageSetupPatch).length > 0
        ? { ...basePageSetup, ...parsed.pageSetupPatch }
        : basePageSetup;
    setPageSetup(mergedPageSetup);
    setSourceDocxName(file.name);
    if (storedKey) setSourceDocxKey(storedKey);

    editor.commands.setContent(parsed.html);
    const remapped = remapDocxByDiff(editor.getJSON(), prevSnapshot);
    editor.commands.setContent(remapped.contentJson);
    setHasContent(true);
    setDocTick(t => t + 1);

    return { storedKey, mergedPageSetup, remapped };
  };

  const handleNewVersionFromDocx = async (file: File) => {
    if (!editor) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setToast({ message: 'Please upload a .docx Word file.', type: 'error' });
      return;
    }
    try {
      const prevSnapshot = extractPreviousDocSnapshot(editor.getJSON());
      const sourceVersionLabel = version;
      const actor = currentUser?.full_name || currentUser?.username || null;

      setSaving(true);
      setNewVersionBusyLabel('Creating draft & importing .docx...');

      const parsed = await importDocxToHtml(file);

      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(templateId)}/new-version`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fromVersion: sourceVersionLabel,
          createdBy: actor
        })
      });
      const draft: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((draft as any).error || 'Failed to create draft');

      applyTemplateToState(draft);
      const { storedKey, mergedPageSetup, remapped } = await applyDocxAutoRemapImport({
        file,
        parsed,
        prevSnapshot,
        targetTemplateId: draft.templateId,
        basePageSetup: { ...DEFAULT_PAGE_SETUP, ...(draft.pageSetup || {}) }
      });

      const saveRes = await fetch('/api/contracts/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: draft.templateId,
          version: draft.version,
          status: 'DRAFT',
          name: draft.name,
          description: draft.description || '',
          parentTemplateId: draft.parentTemplateId ?? null,
          sortOrder: draft.sortOrder ?? 0,
          sourceDocxKey: storedKey || draft.sourceDocxKey || null,
          sourceDocxName: file.name,
          contentJson: remapped.contentJson,
          pageSetup: mergedPageSetup,
          numberingRule: draft.numberingRule || DEFAULT_NUMBERING_RULE,
          masterSlots: Array.isArray(draft.masterSlots) ? draft.masterSlots : [],
          fields: Array.isArray(draft.fields) ? draft.fields : [],
          autoFields: Array.isArray(draft.autoFields) ? draft.autoFields : [],
          previewData: draft.previewData || {},
          revisionHistory: Array.isArray(draft.revisionHistory) ? draft.revisionHistory : [],
          createdBy: actor
        })
      });
      if (saveRes.ok) {
        const savedDraft: ContractTemplate = await saveRes.json();
        invalidateTemplatesCache();
        appliedKeyRef.current = `${savedDraft.templateId}::${savedDraft.version || 'v0.1'}`;
        isPersistedRef.current = true;
        resetSaved({ nextState: 'saved' });
        onSave?.(savedDraft);
      } else {
        markDirty();
      }

      setNewVersionModalOpen(false);
      setVersionsDrawerOpen(false);
      await Promise.all([fetchVersionsList(draft.templateId), fetchFamily(draft.templateId)]);

      setToast({
        message:
          prevSnapshot.chips.length > 0
            ? `Created ${draft.version} · ${remapped.remappedCount}/${prevSnapshot.chips.length} mapped${
                remapped.remainingPlaceholders > 0 ? ` · ${remapped.remainingPlaceholders} [...] left` : ''
              }`
            : remapped.remainingPlaceholders > 0
              ? `Created ${draft.version} · ${remapped.remainingPlaceholders} [...] found`
              : `Created ${draft.version}`,
        type: 'success'
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to create version from .docx', type: 'error' });
    } finally {
      setNewVersionBusyLabel('');
      setSaving(false);
    }
  };

  const prepareReplaceDraftPreview = async (file: File) => {
    if (!editor) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setToast({ message: 'Please upload a .docx Word file.', type: 'error' });
      return;
    }
    try {
      setImportingDocx(true);
      const prevSnapshot = extractPreviousDocSnapshot(editor.getJSON());
      const parsed = await importDocxToHtml(file);
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = parsed.html;
      const parsedDocJson = PMDOMParser.fromSchema(editor.schema).parse(tempDiv).toJSON();
      const remapped = remapDocxByDiff(parsedDocJson, prevSnapshot);
      setPendingReplacePreview({
        file,
        parsed,
        remapped,
        prevChipCount: prevSnapshot.chips.length
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to parse .docx file', type: 'error' });
    } finally {
      setImportingDocx(false);
    }
  };

  const handleReplaceDraftDocx = async (preview: {
    file: File;
    parsed: Awaited<ReturnType<typeof importDocxToHtml>>;
    remapped: { contentJson: Record<string, any>; remappedCount: number; remainingPlaceholders: number };
    prevChipCount: number;
  }) => {
    if (!editor) return;
    const { file, parsed, remapped, prevChipCount } = preview;
    try {
      setSaving(true);
      setImportingDocx(true);

      const storedKey = await uploadDocxBinary(file, parsed.arrayBuffer, templateId || 'draft');
      sourceDocxBufferRef.current = parsed.arrayBuffer;
      const mergedPageSetup: ContractPageSetup =
        parsed.pageSetupPatch && Object.keys(parsed.pageSetupPatch).length > 0
          ? { ...pageSetup, ...parsed.pageSetupPatch }
          : pageSetup;
      setPageSetup(mergedPageSetup);
      setSourceDocxName(file.name);
      if (storedKey) setSourceDocxKey(storedKey);

      editor.commands.setContent(remapped.contentJson);
      setHasContent(true);
      setDocTick(t => t + 1);
      setVersionsDrawerOpen(false);

      if (isPersisted) {
        const saveRes = await fetch('/api/contracts/templates', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            templateId: templateId.trim(),
            version,
            status,
            name: name.trim(),
            description,
            parentTemplateId,
            sortOrder,
            sourceDocxKey: storedKey || sourceDocxKey,
            sourceDocxName: file.name,
            contentJson: remapped.contentJson,
            pageSetup: mergedPageSetup,
            numberingRule,
            masterSlots,
            fields,
            autoFields,
            previewData: savedPreviewDataRef.current,
            revisionHistory,
            createdBy: currentUser?.full_name || currentUser?.username || null
          })
        });
        if (saveRes.ok) {
          const saved: ContractTemplate = await saveRes.json();
          invalidateTemplatesCache();
          appliedKeyRef.current = `${saved.templateId}::${saved.version || 'v0.1'}`;
          isPersistedRef.current = true;
          resetSaved({ nextState: 'saved' });
          onSave?.(saved);
          await fetchVersionsList(saved.templateId);
        } else {
          markDirty();
        }
      } else {
        markDirty();
      }

      setToast({
        message:
          prevChipCount > 0
            ? `Updated ${version} · ${remapped.remappedCount}/${prevChipCount} mapped${
                remapped.remainingPlaceholders > 0 ? ` · ${remapped.remainingPlaceholders} [...] left` : ''
              }`
            : remapped.remainingPlaceholders > 0
              ? `Updated ${version} · ${remapped.remainingPlaceholders} [...] found`
              : `Updated ${version}`,
        type: 'success'
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to replace .docx file', type: 'error' });
    } finally {
      setImportingDocx(false);
      setSaving(false);
    }
  };

  const handleRestoreVersion = async (fromVersion: string) => {
    cancelAutoSave();
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(templateId)}/restore-version`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fromVersion,
          createdBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      const restored: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((restored as any).error || 'Failed to restore version');
      invalidateTemplatesCache();
      applyTemplateToState(restored);
      await Promise.all([fetchVersionsList(restored.templateId), fetchFamily(restored.templateId)]);
      onSave?.(restored);
      setVersionsDrawerOpen(false);
      setToast({ message: `Restored ${fromVersion} into ${restored.version}.`, type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to restore version', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSingleVersion = async (targetVersion: string, isDiscardDraft: boolean) => {
    cancelAutoSave();
    try {
      setSaving(true);
      const deletedBy = currentUser?.full_name || currentUser?.username || null;
      const res = await fetch(
        `/api/contracts/templates/${encodeURIComponent(templateId)}?version=${encodeURIComponent(targetVersion)}`,
        {
          method: 'DELETE',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ version: targetVersion, deletedBy })
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete version');
      invalidateTemplatesCache();
      const remaining = await fetchVersionsList(templateId);
      await fetchFamily(parentTemplateId || templateId);
      setToast({
        message: isDiscardDraft ? `Discarded draft ${targetVersion}.` : `Moved ${targetVersion} to Trash.`,
        type: 'success'
      });
      if (targetVersion === version) {
        const fallback = remaining.find(v => v.status === 'ACTIVE') || remaining[0];
        if (fallback) {
          await executeSwitchToVersion(fallback.version);
        } else {
          setVersionsDrawerOpen(false);
          onClose();
        }
      }
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to delete version', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleChipMark = useCallback((markName: 'bold' | 'italic' | 'underline') => {
    if (isReadOnly || !editor || chipPopoverState.pos === null) return;
    const pos = chipPopoverState.pos;
    const node = editor.state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'mergeField') return;
    const markType = editor.schema.marks[markName];
    if (!markType) return;
    const hasMark = node.marks.some(m => m.type.name === markName);
    const tr = hasMark
      ? editor.state.tr.removeMark(pos, pos + node.nodeSize, markType)
      : editor.state.tr.addMark(pos, pos + node.nodeSize, markType.create());
    editor.view.dispatch(tr);
    setChipPopoverState(prev => ({
      ...prev,
      marks: { ...prev.marks, [markName]: !hasMark }
    }));
    markDirty();
  }, [isReadOnly, editor, chipPopoverState.pos, markDirty]);

  const handleSelectChipSlotPreset = useCallback((preset: MasterChipRolePreset) => {
    const attrs = chipPopoverState.attrs;
    const chipPos = chipPopoverState.pos;
    if (isReadOnly || !editor || chipPos === null || !attrs || attrs.source !== 'master' || !attrs.slotId) return;

    const currentSlot = masterSlots.find(s => s.id === attrs.slotId);
    if (!currentSlot) return;

    const listCodeLower = currentSlot.listCode.toLowerCase();
    if (listCodeLower !== 'people' && listCodeLower !== 'organizations') return;

    const currentList = masterLists.find(l => l.code.toLowerCase() === listCodeLower);
    const currentPreset = getSlotRolePreset(currentSlot, masterSlots);

    let currentSlotChipCount = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'mergeField' && node.attrs.source === 'master' && node.attrs.slotId === currentSlot.id) {
        currentSlotChipCount++;
      }
    });

    let targetLabel = currentList?.name || currentSlot.label;
    let targetScope: ContractSlotRoleScope = 'all';
    let targetParentSlotId: string | null = null;

    if (listCodeLower === 'people') {
      if (preset === 'company') {
        targetLabel = 'Company Rep';
        targetScope = 'internal';
        targetParentSlotId =
          masterSlots.find(s => s.listCode.toLowerCase() === 'organizations' && s.roleScope === 'internal')?.id ?? null;
      } else if (preset === 'partner') {
        targetLabel = 'Partner Rep';
        targetScope = 'external';
        targetParentSlotId =
          masterSlots.find(s => s.listCode.toLowerCase() === 'organizations' && s.roleScope === 'external')?.id ?? null;
      } else if (preset === 'individual') {
        targetLabel = 'Individual';
        targetScope = 'external';
        targetParentSlotId = null;
      } else {
        targetLabel = currentList?.name || 'People';
        targetScope = 'all';
        targetParentSlotId = null;
      }
    } else {
      if (preset === 'company') {
        targetLabel = 'Company';
        targetScope = 'internal';
        targetParentSlotId = null;
      } else if (preset === 'partner') {
        targetLabel = 'Partner';
        targetScope = 'external';
        targetParentSlotId = null;
      } else {
        targetLabel = currentList?.name || 'Organizations';
        targetScope = 'all';
        targetParentSlotId = null;
      }
    }

    const buildChipLabel = (slotLabel: string, fieldKey: string, fallbackChipLabel: string) => {
      const mField = currentList?.fields.find(f => f.key === fieldKey);
      let fieldLabel = mField?.label || '';
      if (!fieldLabel) {
        const dotIdx = fallbackChipLabel.indexOf('·');
        fieldLabel = dotIdx >= 0 ? fallbackChipLabel.slice(dotIdx + 1).trim() : fallbackChipLabel;
      }
      return `${slotLabel} · ${fieldLabel}`;
    };

    const resolveValidDefault = (slot: ContractMasterSlot, nextScope: ContractSlotRoleScope) => {
      if (!slot.defaultRecordId) return null;
      const listRecs = recordsByListCode[listCodeLower] || [];
      const rec = listRecs.find(r => r.id === slot.defaultRecordId);
      if (!rec) return null;
      return matchesSlotRoleScope(rec, currentSlot.listCode, nextScope, recordsByListCode) ? slot.defaultRecordId : null;
    };

    const existingTarget =
      preset !== 'all'
        ? masterSlots.find(
            s =>
              s.id !== currentSlot.id &&
              s.listCode.toLowerCase() === listCodeLower &&
              getSlotRolePreset(s, masterSlots) === preset
          )
        : undefined;

    const autoLinkPeopleSlots = (
      slotsArr: ContractMasterSlot[],
      orgSlotId: string,
      orgPreset: 'company' | 'partner'
    ) =>
      slotsArr.map(s => {
        if (s.listCode.toLowerCase() !== 'people' || s.parentSlotId) return s;
        return getSlotRolePreset(s, slotsArr) === orgPreset ? { ...s, parentSlotId: orgSlotId } : s;
      });

    const isWholeSlotConvert = currentPreset === 'all' || preset === 'all' || currentSlotChipCount <= 1;

    if (isWholeSlotConvert) {
      if (existingTarget) {
        const tr = editor.state.tr;
        let changed = false;
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'mergeField' && node.attrs.source === 'master' && node.attrs.slotId === currentSlot.id) {
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              slotId: existingTarget.id,
              label: buildChipLabel(existingTarget.label, String(node.attrs.fieldKey || ''), String(node.attrs.label || ''))
            });
            changed = true;
          }
        });
        if (changed) editor.view.dispatch(tr);

        setMasterSlots(prev => prev.filter(s => s.id !== currentSlot.id));
        const nextPopoverLabel = buildChipLabel(existingTarget.label, attrs.fieldKey, attrs.label);
        setChipPopoverState(prev =>
          prev.attrs ? { ...prev, attrs: { ...prev.attrs, slotId: existingTarget.id, label: nextPopoverLabel } } : prev
        );
      } else {
        const nextDefaultId = resolveValidDefault(currentSlot, targetScope);
        setMasterSlots(prev => {
          let updated = prev.map(s =>
            s.id === currentSlot.id
              ? {
                  ...s,
                  label: targetLabel,
                  roleScope: targetScope,
                  parentSlotId: targetParentSlotId,
                  defaultRecordId: nextDefaultId
                }
              : s
          );
          if (listCodeLower === 'organizations' && (preset === 'company' || preset === 'partner')) {
            updated = autoLinkPeopleSlots(updated, currentSlot.id, preset);
          }
          return updated;
        });

        const tr = editor.state.tr;
        let changed = false;
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'mergeField' && node.attrs.source === 'master' && node.attrs.slotId === currentSlot.id) {
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              label: buildChipLabel(targetLabel, String(node.attrs.fieldKey || ''), String(node.attrs.label || ''))
            });
            changed = true;
          }
        });
        if (changed) editor.view.dispatch(tr);

        const nextPopoverLabel = buildChipLabel(targetLabel, attrs.fieldKey, attrs.label);
        setChipPopoverState(prev =>
          prev.attrs ? { ...prev, attrs: { ...prev.attrs, label: nextPopoverLabel } } : prev
        );
      }
    } else if (preset !== currentPreset) {
      let targetSlot = existingTarget;
      if (!targetSlot) {
        const createdSlot: ContractMasterSlot = {
          id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label: targetLabel,
          listCode: currentSlot.listCode,
          defaultRecordId: null,
          roleScope: targetScope,
          parentSlotId: targetParentSlotId
        };
        targetSlot = createdSlot;
        setMasterSlots(prev => {
          let next = [...prev, createdSlot];
          if (listCodeLower === 'organizations' && (preset === 'company' || preset === 'partner')) {
            next = autoLinkPeopleSlots(next, createdSlot.id, preset);
          }
          return next;
        });
      }

      const targetNode = editor.state.doc.nodeAt(chipPos);
      const nextChipLabel = buildChipLabel(targetSlot.label, attrs.fieldKey, attrs.label);
      if (targetNode && targetNode.type.name === 'mergeField') {
        const tr = editor.state.tr.setNodeMarkup(chipPos, undefined, {
          ...targetNode.attrs,
          slotId: targetSlot.id,
          label: nextChipLabel
        });
        editor.view.dispatch(tr);
      }
      setChipPopoverState(prev =>
        prev.attrs ? { ...prev, attrs: { ...prev.attrs, slotId: targetSlot!.id, label: nextChipLabel } } : prev
      );
    }

    markDirty();
    setDocTick(t => t + 1);
  }, [isReadOnly, editor, chipPopoverState.attrs, chipPopoverState.pos, masterSlots, masterLists, recordsByListCode, markDirty]);

  const handleSelectNavChip = useCallback((item: NavigatorChipItem) => {
    setActiveNavKey(item.navKey);
    setHighlightedChipKey(item.highlightKey);

    const el = document.querySelector(item.selector) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'auto', block: 'center' });
    }

    if (!previewMode && editor) {
      requestAnimationFrame(() => {
        let foundPos: number | null = null;
        let foundAttrs: MergeChipAttrs | null = null;
        let foundMarks: MergeChipMarks = { bold: false, italic: false, underline: false };

        editor.state.doc.descendants((node, pos) => {
          if (foundPos !== null) return false;
          if (node.type.name === 'mergeField') {
            const matched = item.chip.chipId
              ? String(node.attrs.chipId || '') === item.chip.chipId
              : node.attrs.source === item.chip.source &&
                String(node.attrs.slotId || '') === String(item.chip.slotId || '') &&
                String(node.attrs.fieldKey || '') === item.chip.fieldKey;
            if (matched) {
              foundPos = pos;
              foundAttrs = {
                chipId: String(node.attrs.chipId || ''),
                source: node.attrs.source || 'field',
                slotId: node.attrs.slotId || undefined,
                fieldKey: String(node.attrs.fieldKey || ''),
                label: String(node.attrs.label || node.attrs.fieldKey || 'Field'),
                textTransform: node.attrs.textTransform || 'normal',
                dateFormat: node.attrs.dateFormat || 'dd/mm/yyyy',
                originalText: node.attrs.originalText ? String(node.attrs.originalText) : undefined
              };
              foundMarks = {
                bold: node.marks.some(m => m.type.name === 'bold'),
                italic: node.marks.some(m => m.type.name === 'italic'),
                underline: node.marks.some(m => m.type.name === 'underline')
              };
              return false;
            }
          }
          return true;
        });

        const freshEl = (document.querySelector(item.selector) as HTMLElement | null) || el;
        if (freshEl && foundPos !== null && foundAttrs) {
          setSelectionBubble(null);
          setChipPopoverState({
            isOpen: true,
            anchorRect: freshEl.getBoundingClientRect(),
            attrs: foundAttrs,
            marks: foundMarks,
            pos: foundPos
          });
        }
      });
    }

    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedChipKey(null);
      highlightTimerRef.current = null;
    }, 2200);
  }, [editor, previewMode]);

  const handleUpdateSlot = useCallback((slotId: string, patch: Partial<ContractMasterSlot>) => {
    if (isReadOnly) return;
    const cleanNewLabel = typeof patch.label === 'string' ? patch.label.trim() : '';
    const prevSlot = masterSlots.find(s => s.id === slotId);
    setMasterSlots(prev =>
      prev.map(s =>
        s.id === slotId ? { ...s, ...patch, ...(cleanNewLabel ? { label: cleanNewLabel } : {}) } : s
      )
    );
    if (editor && cleanNewLabel && prevSlot && cleanNewLabel !== prevSlot.label) {
      const tr = editor.state.tr;
      let changed = false;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'mergeField' && node.attrs.source === 'master' && node.attrs.slotId === slotId) {
          const curLbl = String(node.attrs.label || '');
          const dotIdx = curLbl.indexOf('·');
          const suffix = dotIdx >= 0 ? curLbl.slice(dotIdx + 1).trim() : curLbl;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, label: `${cleanNewLabel} · ${suffix}` });
          changed = true;
        }
      });
      if (changed) {
        editor.view.dispatch(tr);
        setDocTick(t => t + 1);
      }
    }
    markDirty();
  }, [isReadOnly, editor, masterSlots, markDirty]);

  const currentPreviewData = useMemo(
    () =>
      normalizeContractPreviewData({
        documentNumber: previewDocNumber,
        manualDocumentNumber: previewManualDocNumber,
        documentDate: previewDocDate,
        slotSelections: previewSlotSelections,
        fieldValues: previewFieldValues
      }),
    [previewDocNumber, previewManualDocNumber, previewDocDate, previewSlotSelections, previewFieldValues]
  );

  const hasSavedPreviewData = useMemo(() => hasContractPreviewData(savedPreviewData), [savedPreviewData]);
  const hasUnsavedPreviewEdits = useMemo(
    () => !areContractPreviewDataEqual(currentPreviewData, savedPreviewData),
    [currentPreviewData, savedPreviewData]
  );

  const previewActiveInputs = useMemo(
    () =>
      getActiveContractInputs(
        {
          contentJson: currentContentJson,
          masterSlots,
          fields,
          autoFields,
          parentTemplateId,
          numberingRule
        },
        masterLists
      ),
    [currentContentJson, masterSlots, fields, autoFields, parentTemplateId, numberingRule, masterLists]
  );

  const previewNumberingResolution = useMemo(
    () =>
      resolveNumberingTokenValues(numberingRule.pattern, {
        masterSlots,
        recordsByListCode,
        slotSelections: previewSlotSelections,
        fields,
        fieldValues: previewComputedContext.manualValues,
        allowSampleFallback: true
      }),
    [numberingRule.pattern, masterSlots, recordsByListCode, previewSlotSelections, fields, previewComputedContext.manualValues]
  );

  const previewNumberingManualTokens = useMemo(
    () =>
      extractNumberingDynamicTokens(numberingRule.pattern)
        .filter(t => t.kind === 'field')
        .map(t => {
          const matchingField = fields.find(f => f.key === t.fieldKey);
          return {
            key: t.fieldKey,
            label: matchingField?.label || formatDynamicTokenLabel(t.fieldKey),
            value: previewFieldValues[t.fieldKey] ?? matchingField?.defaultValue ?? '',
            placeholder: matchingField?.defaultValue || t.fieldKey.toUpperCase()
          };
        }),
    [numberingRule.pattern, fields, previewFieldValues]
  );

  const previewAutoNumber = useMemo(() => {
    const parentSampleNo = parentContractMeta?.numberingRule
      ? formatDocumentNumber(parentContractMeta.numberingRule, undefined, new Date())
      : '001/2026/HD';
    return formatDocumentNumber(numberingRule, undefined, new Date(), {
      parentDocumentNumber: parentSampleNo,
      tokenValues: previewNumberingResolution.tokenValues
    });
  }, [numberingRule, parentContractMeta, previewNumberingResolution.tokenValues]);

  const previewNavItems = useMemo<FillNavItem[]>(() => {
    const isDocNoMissing = !previewManualDocNumber && previewNumberingResolution.missingTokens.length > 0;
    const items: FillNavItem[] = [
      {
        key: 'doc:number',
        section: 'document',
        label: 'No.',
        missing: isDocNoMissing,
        chipMatchKey: 'auto_number::document_number',
        navType: 'doc_number'
      },
      {
        key: 'doc:date',
        section: 'document',
        label: 'Date',
        missing: false,
        chipMatchKey: 'auto_date::document_date',
        navType: 'doc_date'
      }
    ];
    for (const slot of previewActiveInputs.activeMasterSlots) {
      const selected = (previewSlotSelections[slot.id] || slot.defaultRecordId || '').trim();
      items.push({
        key: `slot:${slot.id}`,
        section: 'parties',
        label: slot.label,
        missing: !selected,
        chipMatchKey: `slot:${slot.id}`,
        navType: 'slot',
        slotId: slot.id
      });
    }
    for (const f of previewActiveInputs.activeFields) {
      const raw = previewFieldValues[f.key] !== undefined ? String(previewFieldValues[f.key]) : (f.defaultValue || '');
      const isDateAuto = f.type === 'date' && f.defaultToday && !raw.trim();
      items.push({
        key: `field:${f.key}`,
        section: 'details',
        label: f.label,
        missing: Boolean(
          (f.required && !isDateAuto && !raw.trim()) ||
            (f.type === 'phone' && raw.trim() && !isValidPhoneNumber(raw))
        ),
        chipMatchKey: `field::${f.key}`,
        navType: 'field',
        fieldKey: f.key
      });
    }
    return items;
  }, [
    previewManualDocNumber,
    previewNumberingResolution.missingTokens.length,
    previewActiveInputs,
    previewSlotSelections,
    previewFieldValues
  ]);

  const previewTabOrderKeys = useMemo<string[]>(() => {
    const navKeySet = new Set(previewNavItems.map(i => i.key));
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const ch of usedChips) {
      let nk = '';
      if (ch.source === 'master' && ch.slotId) nk = `slot:${ch.slotId}`;
      else if (ch.source === 'auto_number') nk = 'doc:number';
      else if (ch.source === 'auto_date') nk = 'doc:date';
      else if (ch.source === 'field' && ch.fieldKey) nk = `field:${ch.fieldKey}`;
      if (nk && navKeySet.has(nk) && !seen.has(nk)) {
        seen.add(nk);
        ordered.push(nk);
      }
    }
    for (const it of previewNavItems) {
      if (!seen.has(it.key)) {
        seen.add(it.key);
        ordered.push(it.key);
      }
    }
    return ordered;
  }, [usedChips, previewNavItems]);

  const openPreviewPopoverForNavKey = useCallback((navKey: string, fallbackRect?: DOMRect) => {
    const item = previewNavItems.find(i => i.key === navKey);
    if (!item) return;

    let target: CanvasPopoverTarget | null = null;
    if (navKey === 'doc:number') target = { kind: 'doc_number' };
    else if (navKey === 'doc:date') target = { kind: 'doc_date' };
    else if (navKey.startsWith('slot:')) {
      const slot = previewActiveInputs.activeMasterSlots.find(s => s.id === navKey.slice(5));
      if (slot) target = { kind: 'slot', slot };
    } else if (navKey.startsWith('field:')) {
      const field = previewActiveInputs.activeFields.find(f => f.key === navKey.slice(6));
      if (field) target = { kind: 'field', field };
    }
    if (!target) return;

    let chipEl: HTMLElement | null = null;
    if (sheetRef.current) {
      const sel = item.chipMatchKey.startsWith('slot:')
        ? `[data-slot-key="${CSS.escape(item.chipMatchKey)}"]`
        : `[data-field-key="${CSS.escape(item.chipMatchKey)}"]`;
      chipEl = sheetRef.current.querySelector(sel) as HTMLElement | null;
    }

    if (chipEl) {
      const rect = chipEl.getBoundingClientRect();
      if (rect.top < 76 || rect.bottom > window.innerHeight - 140) {
        chipEl.scrollIntoView({ behavior: 'auto', block: 'center' });
        requestAnimationFrame(() => {
          setPreviewPopover({ navKey, chipMatchKey: item.chipMatchKey, target: target!, anchorRect: chipEl!.getBoundingClientRect() });
        });
      } else {
        setPreviewPopover({ navKey, chipMatchKey: item.chipMatchKey, target, anchorRect: rect });
      }
      return;
    }

    const safeRect = fallbackRect || new DOMRect(Math.max(24, window.innerWidth / 2 - 148), 116, 120, 22);
    setPreviewPopover({ navKey, chipMatchKey: item.chipMatchKey, target, anchorRect: safeRect });
  }, [previewNavItems, previewActiveInputs]);

  const handleStepPreviewPopover = useCallback((delta: -1 | 1) => {
    if (previewTabOrderKeys.length === 0) return;
    const curIdx = previewPopover ? previewTabOrderKeys.indexOf(previewPopover.navKey) : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + previewTabOrderKeys.length) % previewTabOrderKeys.length;
    openPreviewPopoverForNavKey(previewTabOrderKeys[nextIdx]);
  }, [previewTabOrderKeys, previewPopover, openPreviewPopoverForNavKey]);

  const handleSelectPreviewSlotRecord = useCallback((slotId: string, recordId: string) => {
    setPreviewSlotSelections(prev =>
      cascadeDependentSlotSelections(
        slotId,
        recordId,
        previewActiveInputs.activeMasterSlots,
        prev,
        masterLists,
        recordsByListCode
      )
    );
  }, [previewActiveInputs.activeMasterSlots, masterLists, recordsByListCode]);

  const handleSavePreviewData = useCallback(async () => {
    const normalized = currentPreviewData;
    try {
      setSavingPreviewData(true);
      if (!isPersistedRef.current) {
        savedPreviewDataRef.current = normalized;
        setSavedPreviewData(normalized);
        const ok = await flushBeforeAction({ silent: false, force: true });
        if (ok) setToast({ message: 'Saved preview values', type: 'success' });
        return;
      }
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(templateId.trim())}/preview-data`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ version, previewData: normalized })
      });
      const updated: ContractTemplate = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((updated as any).error || 'Failed to save preview values');
      invalidateTemplatesCache();
      const savedNorm = normalizeContractPreviewData(updated.previewData ?? normalized);
      savedPreviewDataRef.current = savedNorm;
      setSavedPreviewData(savedNorm);
      setToast({ message: 'Saved preview values', type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Failed to save preview values', type: 'error' });
    } finally {
      setSavingPreviewData(false);
    }
  }, [currentPreviewData, templateId, version, flushBeforeAction]);

  const handleResetPreviewData = useCallback(async () => {
    if (hasUnsavedPreviewEdits) {
      applyPreviewDataToWorkingState(savedPreviewDataRef.current);
      return;
    }
    if (!hasSavedPreviewData) return;
    try {
      setSavingPreviewData(true);
      if (!isPersistedRef.current) {
        savedPreviewDataRef.current = {};
        setSavedPreviewData({});
        applyPreviewDataToWorkingState({});
        setToast({ message: 'Preview reset to defaults', type: 'success' });
        return;
      }
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(templateId.trim())}/preview-data`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ version, previewData: {} })
      });
      const updated = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(updated?.error || 'Failed to reset preview');
      invalidateTemplatesCache();
      savedPreviewDataRef.current = {};
      setSavedPreviewData({});
      applyPreviewDataToWorkingState({});
      setToast({ message: 'Preview reset to defaults', type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Failed to reset preview', type: 'error' });
    } finally {
      setSavingPreviewData(false);
    }
  }, [hasUnsavedPreviewEdits, hasSavedPreviewData, templateId, version, applyPreviewDataToWorkingState]);

  const editorContextValue = useMemo(() => ({
    previewMode,
    interactiveFillMode: previewMode,
    highlightedChipKey: previewMode ? (previewPopover?.chipMatchKey || null) : highlightedChipKey,
    hardBreakLayouts,
    resolveChipPreview,
    onChipClick: (attrs: MergeChipAttrs, getPos: () => number | undefined, rect: DOMRect, marks: MergeChipMarks) => {
      if (previewMode) {
        if (attrs.source === 'master' && attrs.slotId) {
          const slot = previewActiveInputs.activeMasterSlots.find(s => s.id === attrs.slotId) || masterSlots.find(s => s.id === attrs.slotId);
          if (!slot) return;
          setPreviewPopover({ navKey: `slot:${slot.id}`, chipMatchKey: `slot:${slot.id}`, target: { kind: 'slot', slot }, anchorRect: rect });
        } else if (attrs.source === 'auto_number') {
          setPreviewPopover({ navKey: 'doc:number', chipMatchKey: 'auto_number::document_number', target: { kind: 'doc_number' }, anchorRect: rect });
        } else if (attrs.source === 'auto_date') {
          setPreviewPopover({ navKey: 'doc:date', chipMatchKey: 'auto_date::document_date', target: { kind: 'doc_date' }, anchorRect: rect });
        } else if (attrs.source === 'field') {
          const field = previewActiveInputs.activeFields.find(f => f.key === attrs.fieldKey) || fields.find(f => f.key === attrs.fieldKey);
          if (!field) return;
          setPreviewPopover({ navKey: `field:${field.key}`, chipMatchKey: `field::${field.key}`, target: { kind: 'field', field }, anchorRect: rect });
        } else if (attrs.source === 'formula' || attrs.source === 'currency_words') {
          const autoDef = autoFields.find(a => a.key === attrs.fieldKey);
          const tokens = autoDef?.expression ? (autoDef.expression.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || []) : [];
          const srcKeys = new Set<string>(autoDef?.sourceKey ? [autoDef.sourceKey, ...tokens] : tokens);
          const sourceFields = previewActiveInputs.activeFields.filter(f => srcKeys.has(f.key));
          setPreviewPopover({
            navKey: `computed:${attrs.fieldKey}`,
            chipMatchKey: `${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`,
            target: { kind: 'computed', label: attrs.label, expression: autoDef?.expression || autoDef?.sourceKey || '', sourceFields },
            anchorRect: rect
          });
        }
        return;
      }
      const pos = typeof getPos === 'function' ? getPos() : undefined;
      setSelectionBubble(null);
      setActiveNavKey(attrs.chipId ? `chip:${attrs.chipId}` : null);
      setChipPopoverState({
        isOpen: true,
        anchorRect: rect,
        attrs,
        marks,
        pos: pos ?? null
      });
    }
  }), [previewMode, previewPopover, highlightedChipKey, hardBreakLayouts, resolveChipPreview, previewActiveInputs, masterSlots, fields, autoFields]);

  const standardFooterOverride = useMemo(
    () =>
      standardizeContractFooter && templateId
        ? {
            html: buildStandardFooterHtml(templateId, version),
            key: `std:${templateId}:${version}`
          }
        : null,
    [standardizeContractFooter, templateId, version]
  );

  useEffect(() => {
    if (!hasContent || loading || !editor) {
      lastAppliedPaginationRef.current = '';
      setHardBreakLayouts(prev => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const sheetEl = sheetRef.current;
    const pmEl = sheetEl?.querySelector('.ProseMirror') as HTMLElement | null;
    if (!sheetEl || !pmEl) return;

    const measurePages = () => {
      if (!editor || editor.isDestroyed) return;
      const { spec, hardBreakLayouts: nextHardLayouts, signature } = computeDocumentPaginationSpec(
        editor,
        pageSetup,
        standardFooterOverride
      );
      if (signature !== lastAppliedPaginationRef.current) {
        lastAppliedPaginationRef.current = signature;
        editor.view.dispatch(editor.state.tr.setMeta(a4PaginationPluginKey, spec));
        setHardBreakLayouts(nextHardLayouts);
      }
    };

    const raf = requestAnimationFrame(measurePages);
    const observer = new ResizeObserver(() => measurePages());
    observer.observe(pmEl);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [editor, hasContent, loading, docTick, previewMode, pageSetup.marginTopMm, pageSetup.marginBottomMm, standardFooterOverride]);

  const baseEditorFont = pageSetup.fontFamily === 'serif'
    ? "'Times New Roman', Times, Georgia, serif"
    : "'Be Vietnam Pro', Arial, sans-serif";
  const editorFontFamily = pageSetup.defaultFontName
    ? `'${pageSetup.defaultFontName}', ${baseEditorFont}`
    : baseEditorFont;

  const hasOwnChildren = familyMembers.some(m => m.parentTemplateId === templateId);
  const selectableParents = rootContractOptions.filter(r => r.templateId !== templateId);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'var(--neutral-bg)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      {/* Hidden .docx file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f || saving || importingDocx) return;
          if (hasContent && status === 'DRAFT') {
            prepareReplaceDraftPreview(f);
          } else {
            handleDocxFile(f);
          }
        }}
      />

      {/* Actionable Minimal Top Header */}
      <header
        style={{
          height: '52px',
          background: '#ffffff',
          borderBottom: '1px solid var(--neutral-border)',
          padding: '0 1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexShrink: 0
        }}
      >
        {/* Left: Ghost Back + AutoSave + ID + Inline Title + Version Pill + Parent Selector + Auto-save Status */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0, flex: 1 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => { void handleRequestClose(); }}
              title="Back to Templates"
              aria-label="Back to Templates"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                border: 'none',
                background: 'transparent',
                color: 'var(--text-secondary)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0,
                margin: 0,
                padding: 0
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <ArrowLeft size={17} />
            </button>

            {status === 'DRAFT' && hasContent && (
              <AutoSaveButton
                saveState={saveState}
                isDirty={isDirty}
                errorMessage={saveError}
                disabled={loading || saving || importingDocx}
                onSave={() => { void handleManualSave(); }}
              />
            )}
          </div>

          {editingPrefix ? (() => {
            const cleanDraft = sanitizeTemplatePrefix(prefixDraft);
            const validDraft = isValidTemplatePrefix(cleanDraft);
            const curId = templateId || `${DEFAULT_TEMPLATE_PREFIX}-01`;
            const previewId = !validDraft || cleanDraft === extractTemplatePrefix(curId) ? curId : generateNextTemplateId(allExistingIds, cleanDraft);
            const previewSuffix = previewId.includes('-') ? previewId.slice(previewId.indexOf('-')) : '-01';
            return (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '1px', fontSize: '0.76rem', fontFamily: 'monospace', flexShrink: 0 }}>
                <input
                  ref={prefixInputRef}
                  type="text"
                  maxLength={3}
                  value={prefixDraft}
                  title={validDraft ? undefined : '2–3 letters'}
                  onChange={(e) => setPrefixDraft(sanitizeTemplatePrefix(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { skipPrefixBlurCommitRef.current = true; setEditingPrefix(false); }
                    else if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                  }}
                  onBlur={() => {
                    if (skipPrefixBlurCommitRef.current) { skipPrefixBlurCommitRef.current = false; return; }
                    void commitPrefixEdit();
                  }}
                  style={{
                    width: '40px', height: '24px', padding: '0 2px', margin: 0, fontSize: '0.76rem', fontFamily: 'monospace',
                    fontWeight: 600, textTransform: 'uppercase', textAlign: 'center', color: 'var(--text-primary)', background: '#fff',
                    border: `1px solid ${validDraft ? 'var(--neutral-border)' : 'var(--danger)'}`, borderRadius: '5px', outline: 'none'
                  }}
                />
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>{previewSuffix}</span>
              </span>
            );
          })() : status === 'DRAFT' && !parentTemplateId ? (
            <button
              type="button"
              title="Edit code"
              disabled={renamingCode}
              onClick={startEditingPrefix}
              style={{
                border: 'none', background: 'transparent', padding: '0.15rem 0.3rem', margin: 0, borderRadius: '5px',
                fontSize: '0.76rem', fontFamily: 'monospace', color: 'var(--text-muted)', cursor: renamingCode ? 'wait' : 'text', flexShrink: 0
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              {templateId || `${DEFAULT_TEMPLATE_PREFIX}-01`}
            </button>
          ) : (
            <span style={{ fontSize: '0.76rem', fontFamily: 'monospace', color: 'var(--text-muted)', flexShrink: 0 }}>
              {templateId || `${DEFAULT_TEMPLATE_PREFIX}-01`}
            </span>
          )}

          <input
            type="text"
            size={Math.min(44, Math.max(14, (name || '').length + 1))}
            value={name}
            disabled={status !== 'DRAFT'}
            onChange={(e) => { setName(e.target.value); markDirty(); }}
            placeholder="Template name..."
            style={{
              border: '1px solid transparent',
              borderRadius: '6px',
              background: 'transparent',
              boxShadow: 'none',
              padding: '0.2rem 0.4rem',
              fontSize: '0.94rem',
              fontWeight: 600,
              color: 'var(--text-primary)',
              width: 'auto',
              minWidth: '140px',
              maxWidth: '400px',
              flex: '0 1 auto',
              margin: 0,
              outline: 'none'
            }}
            onFocus={(e) => {
              if (status === 'DRAFT') {
                e.currentTarget.style.borderColor = 'var(--neutral-border)';
                e.currentTarget.style.background = '#fff';
              }
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'transparent';
              e.currentTarget.style.background = 'transparent';
            }}
          />

          <button
            ref={versionBtnRef}
            type="button"
            className="contract-ghost-btn"
            onClick={() => {
              if (versionsDrawerOpen) {
                setVersionsDrawerOpen(false);
                return;
              }
              setVersionsAnchorRect(versionBtnRef.current?.getBoundingClientRect() ?? null);
              setVersionsDrawerOpen(true);
              if (templateId.trim()) fetchVersionsList(templateId);
            }}
            title={status === 'DRAFT' ? 'Draft · View versions' : 'View versions'}
            style={{
              height: '28px',
              padding: '0 0.45rem',
              background: versionsDrawerOpen ? 'var(--neutral-bg)' : undefined,
              fontSize: '0.78rem',
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0
            }}
          >
            <span>{version}</span>
            <ChevronDown size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          </button>

          {status === 'DRAFT' && !hasOwnChildren && selectableParents.length > 0 && (
            <select
              title="Parent contract"
              aria-label="Part of"
              value={parentTemplateId || ''}
              disabled={saving}
              onChange={(e) => handleChangeParent(e.target.value)}
              style={{
                width: 'auto',
                maxWidth: '164px',
                height: '26px',
                fontSize: '0.75rem',
                padding: '0 0.45rem',
                borderRadius: '6px',
                border: '1px solid var(--neutral-border)',
                background: 'var(--neutral-bg)',
                color: parentTemplateId ? 'var(--text-primary)' : 'var(--text-muted)',
                fontWeight: parentTemplateId ? 500 : 400,
                cursor: saving ? 'not-allowed' : 'pointer',
                margin: 0,
                flexShrink: 0
              }}
            >
              <option value="">Standalone</option>
              {selectableParents.map(r => (
                <option key={r.templateId} value={r.templateId}>
                  ↳ {r.templateId} — {r.name}
                </option>
              ))}
            </select>
          )}

          {status === 'DRAFT' && (
            saveState === 'saving' ? (
              <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                Saving...
              </span>
            ) : saveState === 'error' ? (
              <button
                type="button"
                onClick={() => { void handleManualSave(); }}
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
            ) : saveState === 'saved' && isPersisted ? (
              <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', opacity: 0.85, whiteSpace: 'nowrap', flexShrink: 0 }}>
                Saved
              </span>
            ) : null
          )}
        </div>

        {/* Right: Preview Actions OR 32px Segmented Lifecycle Stepper Tray + Fixed Icon Cluster */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexShrink: 0 }}>
          {previewMode && hasContent ? (
            hasUnsavedPreviewEdits || hasSavedPreviewData ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <button
                  type="button"
                  disabled={savingPreviewData}
                  onClick={() => { void handleResetPreviewData(); }}
                  style={{
                    height: '28px',
                    padding: '0 0.65rem',
                    margin: 0,
                    fontSize: '0.77rem',
                    fontWeight: 500,
                    borderRadius: '6px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-secondary)',
                    cursor: savingPreviewData ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                >
                  Reset
                </button>
                {hasUnsavedPreviewEdits && (
                  <button
                    type="button"
                    disabled={savingPreviewData}
                    onClick={() => { void handleSavePreviewData(); }}
                    style={{
                      height: '28px',
                      padding: '0 0.75rem',
                      margin: 0,
                      fontSize: '0.77rem',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: '1px solid transparent',
                      background: 'var(--primary)',
                      color: '#ffffff',
                      boxShadow: '0 1px 2px rgba(15, 23, 42, 0.1)',
                      cursor: savingPreviewData ? 'wait' : 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {savingPreviewData ? 'Saving...' : 'Save preview'}
                  </button>
                )}
              </div>
            ) : null
          ) : (() => {
            const remainingPlaceholders = placeholderMatches.length;
            const readyToPublish = remainingPlaceholders === 0 && usedChips.length > 0;
            const existingDraft = versionsList.find(v => v.status === 'DRAFT');

            return (
              <div className="lifecycle-stepper-tray">
                {!hasContent ? (
                  <>
                    <button
                      type="button"
                      title="Upload .docx"
                      disabled={saving || importingDocx}
                      onClick={() => fileInputRef.current?.click()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.28rem',
                        border: 'none',
                        background: 'transparent',
                        padding: '0 0.2rem',
                        height: '26px',
                        margin: 0,
                        borderRadius: '5px',
                        cursor: saving || importingDocx ? 'not-allowed' : 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          background: 'var(--primary)',
                          display: 'inline-block',
                          flexShrink: 0
                        }}
                      />
                      <span style={{ fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                        Upload
                      </span>
                    </button>

                    <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.4, flexShrink: 0 }} />

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.26rem',
                        fontSize: '0.75rem',
                        color: 'var(--text-muted)',
                        opacity: 0.72,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          border: '1.5px solid var(--text-muted)',
                          opacity: 0.55,
                          display: 'inline-block',
                          flexShrink: 0
                        }}
                      />
                      <span>Add fields</span>
                    </span>

                    <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.4, flexShrink: 0 }} />

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.26rem',
                        fontSize: '0.75rem',
                        color: 'var(--text-muted)',
                        opacity: 0.72,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          border: '1.5px solid var(--text-muted)',
                          opacity: 0.55,
                          display: 'inline-block',
                          flexShrink: 0
                        }}
                      />
                      <span>Publish</span>
                    </span>
                  </>
                ) : status === 'DRAFT' ? (
                  <>
                    <button
                      type="button"
                      title="Upload revised .docx"
                      disabled={saving || importingDocx}
                      onClick={() => fileInputRef.current?.click()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.26rem',
                        border: 'none',
                        background: 'transparent',
                        padding: '0 0.2rem',
                        height: '26px',
                        margin: 0,
                        borderRadius: '5px',
                        cursor: saving || importingDocx ? 'not-allowed' : 'pointer',
                        fontSize: '0.77rem',
                        fontWeight: 500,
                        color: 'var(--text-secondary)',
                        whiteSpace: 'nowrap'
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                      <span>Upload</span>
                    </button>

                    <ChevronRight size={12} style={{ color: 'var(--primary)', opacity: 0.75, flexShrink: 0 }} />

                    {remainingPlaceholders > 0 ? (
                      <button
                        type="button"
                        title="Jump to next placeholder"
                        onClick={() => {
                          if (previewMode) {
                            setPreviewMode(false);
                            setSelectionBubble(null);
                            setTimeout(() => jumpToRadarIndex(radarIdx, true), 50);
                          } else {
                            jumpToRadarIndex(radarIdx, true);
                          }
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          border: 'none',
                          background: 'transparent',
                          padding: '0 0.2rem',
                          height: '26px',
                          margin: 0,
                          borderRadius: '5px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap'
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: '7px',
                            height: '7px',
                            borderRadius: '50%',
                            border: '1.5px solid var(--warning)',
                            background: 'transparent',
                            display: 'inline-block',
                            flexShrink: 0
                          }}
                        />
                        <span style={{ fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                          Add fields
                        </span>
                        <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                          · {remainingPlaceholders}
                        </span>
                      </button>
                    ) : readyToPublish ? (
                      previewMode ? (
                        <button
                          type="button"
                          title="Edit fields"
                          onClick={() => { setPreviewMode(false); setSelectionBubble(null); }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.26rem',
                            border: 'none',
                            background: 'transparent',
                            padding: '0 0.2rem',
                            height: '26px',
                            margin: 0,
                            borderRadius: '5px',
                            cursor: 'pointer',
                            fontSize: '0.77rem',
                            fontWeight: 500,
                            color: 'var(--text-secondary)',
                            whiteSpace: 'nowrap'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                          <span>Add fields</span>
                        </button>
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.26rem',
                            fontSize: '0.77rem',
                            fontWeight: 500,
                            color: 'var(--text-secondary)',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                          <span>Add fields</span>
                        </span>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (previewMode) {
                            setPreviewMode(false);
                            setSelectionBubble(null);
                          }
                          editor?.commands.focus();
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          border: 'none',
                          background: 'transparent',
                          padding: '0 0.2rem',
                          height: '26px',
                          margin: 0,
                          borderRadius: '5px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap'
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: '7px',
                            height: '7px',
                            borderRadius: '50%',
                            border: '1.5px solid var(--primary)',
                            background: 'transparent',
                            display: 'inline-block',
                            flexShrink: 0
                          }}
                        />
                        <span style={{ fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                          Add fields
                        </span>
                      </button>
                    )}

                    <ChevronRight
                      size={12}
                      style={{
                        color: readyToPublish ? 'var(--primary)' : 'var(--text-muted)',
                        opacity: readyToPublish ? 0.8 : 0.45,
                        flexShrink: 0
                      }}
                    />

                    <button
                      type="button"
                      disabled={saving || importingDocx}
                      onClick={() => setPublishModalOpen(true)}
                      style={{
                        height: '26px',
                        padding: '0 0.7rem',
                        margin: 0,
                        fontSize: '0.77rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        whiteSpace: 'nowrap',
                        cursor: saving || importingDocx ? 'not-allowed' : 'pointer',
                        border: readyToPublish ? '1px solid transparent' : '1px solid rgba(16, 163, 163, 0.28)',
                        background: readyToPublish ? 'var(--primary)' : 'rgba(16, 163, 163, 0.10)',
                        color: readyToPublish ? '#ffffff' : 'var(--primary)',
                        boxShadow: readyToPublish ? '0 1px 2px rgba(15, 23, 42, 0.1)' : 'none',
                        transition: 'background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease'
                      }}
                    >
                      Publish
                    </button>
                  </>
                ) : (
                  <>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.24rem',
                        fontSize: '0.75rem',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <Check size={12} strokeWidth={2.5} style={{ color: status === 'ACTIVE' ? 'var(--primary)' : 'var(--text-muted)' }} />
                      <span>Upload</span>
                    </span>
                    <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.45, flexShrink: 0 }} />
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.24rem',
                        fontSize: '0.75rem',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <Check size={12} strokeWidth={2.5} style={{ color: status === 'ACTIVE' ? 'var(--primary)' : 'var(--text-muted)' }} />
                      <span>Add fields</span>
                    </span>
                    <ChevronRight size={12} style={{ color: status === 'ACTIVE' ? 'var(--primary)' : 'var(--text-muted)', opacity: status === 'ACTIVE' ? 0.75 : 0.45, flexShrink: 0 }} />
                    {status === 'ACTIVE' ? (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.28rem',
                          fontSize: '0.77rem',
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: 'var(--primary)',
                            display: 'inline-block',
                            flexShrink: 0
                          }}
                        />
                        <span>Active</span>
                      </span>
                    ) : (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.28rem',
                          fontSize: '0.75rem',
                          fontWeight: 500,
                          color: 'var(--text-muted)',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <Ban size={12} style={{ flexShrink: 0 }} />
                        <span>Archived</span>
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => (existingDraft ? executeSwitchToVersion(existingDraft.version) : setNewVersionModalOpen(true))}
                      style={{
                        height: '26px',
                        padding: '0 0.65rem',
                        margin: '0 0 0 0.25rem',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        border: '1px solid transparent',
                        background: 'var(--primary)',
                        color: '#ffffff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        whiteSpace: 'nowrap',
                        cursor: saving ? 'not-allowed' : 'pointer',
                        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.1)'
                      }}
                    >
                      {existingDraft ? 'Open Draft' : 'New Version'}
                    </button>
                  </>
                )}
              </div>
            );
          })()}

          {hasContent && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
              <button
                type="button"
                className={`header-icon-btn ${fieldsDrawerOpen ? 'header-icon-btn--active' : ''}`}
                title={fieldsDrawerOpen ? 'Hide panel' : 'Show panel'}
                aria-label="Toggle panel"
                aria-pressed={fieldsDrawerOpen}
                onClick={() => setFieldsDrawerOpen(prev => !prev)}
              >
                <PanelLeft size={15} />
              </button>

              <button
                type="button"
                className={`header-icon-btn ${previewMode ? 'header-icon-btn--active' : ''}`}
                title={previewMode ? 'Exit Preview' : 'Preview'}
                aria-label={previewMode ? 'Exit Preview' : 'Preview'}
                aria-pressed={previewMode}
                onClick={() => {
                  setPreviewMode(p => {
                    if (p) setPreviewPopover(null);
                    return !p;
                  });
                  setSelectionBubble(null);
                }}
              >
                {previewMode ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>

              <button
                type="button"
                className="header-icon-btn"
                title={downloadingDocx ? 'Exporting...' : 'Download'}
                aria-label="Download"
                disabled={downloadingDocx}
                onClick={handleDownloadDocx}
              >
                <Download size={15} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Thin 36px Contract Kit Switcher (shown for persisted templates, kits with >= 2 docs, or new child drafts) */}
      {(familyMembers.length > 1 || Boolean(parentTemplateId) || (isPersisted && hasContent)) && (() => {
        const displayMembers: ContractFamilyMember[] = familyMembers.some(m => m.templateId === templateId)
          ? familyMembers
          : [
              ...familyMembers,
              {
                templateId,
                version,
                status,
                name: name || 'New Document',
                parentTemplateId,
                sortOrder
              }
            ];
        return (
          <div
            style={{
              height: '36px',
              background: '#ffffff',
              borderBottom: '1px solid var(--neutral-border)',
              padding: '0 1.25rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.25rem',
              overflowX: 'auto',
              scrollbarWidth: 'none',
              flexShrink: 0
            }}
          >
            {displayMembers.map((m) => {
              const isActive = m.templateId === templateId;
              const isDraftMember = (m.status || '').toUpperCase() === 'DRAFT';
              return (
                <button
                  key={m.templateId}
                  type="button"
                  disabled={saving}
                  onClick={() => handleSelectFamilyMember(m.templateId)}
                  style={{
                    height: '36px',
                    padding: '0 0.65rem',
                    border: 'none',
                    borderBottom: `2px solid ${isActive ? 'var(--text-primary)' : 'transparent'}`,
                    background: 'transparent',
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontSize: '0.8rem',
                    fontWeight: isActive ? 600 : 500,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    whiteSpace: 'nowrap',
                    cursor: isActive ? 'default' : 'pointer',
                    margin: 0,
                    flexShrink: 0
                  }}
                >
                  <span style={{ maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.name}
                  </span>
                  {isDraftMember && (
                    <span
                      title="Draft"
                      style={{
                        width: '6px',
                        height: '6px',
                        borderRadius: '50%',
                        border: '1.5px solid var(--warning)',
                        background: 'transparent',
                        display: 'inline-block',
                        flexShrink: 0
                      }}
                    />
                  )}
                </button>
              );
            })}

            {onCreateChildTemplate && (isPersisted || !parentTemplateId) && (
              <button
                type="button"
                disabled={saving || importingDocx}
                onClick={() => { void handleCreateChildTemplate(); }}
                title="New child template"
                aria-label="New child template"
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '6px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: saving || importingDocx ? 'not-allowed' : 'pointer',
                  padding: 0,
                  margin: '0 0 0 0.15rem',
                  flexShrink: 0,
                  transition: 'background 0.12s ease, color 0.12s ease'
                }}
                onMouseEnter={(e) => {
                  if (!saving && !importingDocx) {
                    e.currentTarget.style.background = 'var(--neutral-bg)';
                    e.currentTarget.style.color = 'var(--text-primary)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--text-muted)';
                }}
              >
                <Plus size={15} strokeWidth={2} />
              </button>
            )}
          </div>
        );
      })()}

      {/* Main Split Workspace: Docked 210px Pure Document Navigator + Fluid A4 Canvas */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
        <ContractFieldsDrawer
          isOpen={fieldsDrawerOpen && hasContent && !previewMode && !loading}
          masterLists={masterLists}
          masterSlots={masterSlots}
          fields={fields}
          autoFields={autoFields}
          usedChips={usedChips}
          unmappedPlaceholders={unmappedPlaceholders}
          activeNavKey={activeNavKey}
          onSelectChip={handleSelectNavChip}
          onJumpToPlaceholder={(phText) => {
            const idx = placeholderMatches.findIndex(m => m.text === phText);
            if (idx >= 0) jumpToRadarIndex(idx, true);
          }}
        />
        {fieldsDrawerOpen && hasContent && previewMode && !loading && (
          <ContractFillNavigator
            items={previewNavItems}
            activeNavKey={previewPopover?.navKey || null}
            canDeleteDraft={false}
            onSelectItem={(item, rect) => openPreviewPopoverForNavKey(item.key, rect)}
            onDeleteDraft={() => {}}
          />
        )}

        {/* Fluid A4 Canvas Area (supports .docx drag-and-drop in Draft mode) */}
        <div
          style={{ flex: 1, overflow: 'auto', padding: '1.75rem 1.25rem 5.5rem 1.25rem', position: 'relative', minWidth: 0 }}
        onDragEnter={(e) => {
          if (status !== 'DRAFT' || previewMode || loading || saving || importingDocx) return;
          if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDraggingFile(true);
        }}
        onDragOver={(e) => {
          if (status !== 'DRAFT' || previewMode || loading || saving || importingDocx) return;
          if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
          e.preventDefault();
        }}
        onDragLeave={(e) => {
          if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDraggingFile(false);
        }}
        onDrop={(e) => {
          if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
          e.preventDefault();
          dragDepthRef.current = 0;
          setIsDraggingFile(false);
          if (status !== 'DRAFT' || previewMode || loading || saving || importingDocx) return;
          const f = e.dataTransfer.files?.[0];
          if (!f) return;
          if (!f.name.toLowerCase().endsWith('.docx')) {
            setToast({ message: 'Please upload a .docx Word file.', type: 'error' });
            return;
          }
          if (hasContent) {
            prepareReplaceDraftPreview(f);
          } else {
            handleDocxFile(f);
          }
        }}
      >
        {hasContent && isDraggingFile && status === 'DRAFT' && !previewMode && (
          <div
            style={{
              position: 'absolute',
              inset: '16px',
              borderRadius: '10px',
              border: '1.5px dashed var(--primary)',
              background: 'rgba(255, 255, 255, 0.88)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.55rem',
              pointerEvents: 'none',
              zIndex: 9950
            }}
          >
            <Upload size={26} style={{ color: 'var(--primary)' }} />
            <div style={{ fontSize: '0.92rem', fontWeight: 500, color: 'var(--text-primary)' }}>
              Drop .docx to update {version}
            </div>
          </div>
        )}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
            Loading template...
          </div>
        ) : !hasContent ? (
          <div
            role="button"
            tabIndex={0}
            aria-disabled={importingDocx}
            onClick={() => !importingDocx && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (!importingDocx && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            style={{
              maxWidth: '460px',
              margin: '5rem auto',
              background: 'var(--neutral-card)',
              borderRadius: '10px',
              border: `1.5px dashed ${isDraggingFile ? 'var(--primary)' : 'var(--text-muted)'}`,
              padding: '2.5rem 1.5rem',
              textAlign: 'center',
              cursor: importingDocx ? 'wait' : 'pointer',
              transition: 'border-color 0.15s ease'
            }}
          >
            <Upload
              size={28}
              style={{
                color: isDraggingFile ? 'var(--primary)' : 'var(--text-muted)',
                marginBottom: '0.65rem'
              }}
            />
            <div style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-primary)' }}>
              {importingDocx ? 'Importing .docx...' : 'Drop a .docx file, or click to browse'}
            </div>
          </div>
        ) : (
          <div
            ref={sheetRef}
            className="contract-canvas-stage"
            data-edit-mode={!isReadOnly ? 'true' : 'false'}
            style={{
              position: 'relative',
              width: 'max-content',
              minWidth: '100%',
              margin: '0 auto',
              fontFamily: editorFontFamily,
              fontSize: `${pageSetup.fontSizePt}pt`,
              lineHeight: pageSetup.lineHeight || 1.4,
              color: '#111827'
            }}
          >
            <style>{CONTRACT_CANVAS_CSS}</style>

            <ContractEditorContext.Provider value={editorContextValue}>
              <EditorContent editor={editor} />
            </ContractEditorContext.Provider>
          </div>
        )}
        </div>
      </div>

      {/* Floating Selection Bubble (+ Mark Field | B I U) */}
      {selectionBubble && !pickerState.isOpen && !chipPopoverState.isOpen && !isReadOnly && ReactDOM.createPortal(
        <div
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: 'fixed',
            top: `${Math.max(10, selectionBubble.rect.top - 44)}px`,
            left: `${Math.max(12, Math.min(selectionBubble.rect.left, window.innerWidth - 260))}px`,
            background: '#0f172a',
            color: '#ffffff',
            borderRadius: '8px',
            padding: '0.25rem',
            boxShadow: '0 10px 24px rgba(15, 23, 42, 0.25)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            zIndex: 9995
          }}
        >
          {selectionBubble.hasPlainText && (
            <>
              <button
                type="button"
                onClick={() => {
                  replaceChipTargetRef.current = null;
                  slashTriggerRangeRef.current = null;
                  const fromPos = editor ? editor.state.selection.from : 0;
                  const ctx = editor
                    ? extractPickerContext(editor.state.doc, fromPos)
                    : { immediateContext: '', sectionContext: '', nearestPrecedingScopeKey: null };
                  setPickerState({
                    isOpen: true,
                    anchorRect: selectionBubble.rect,
                    selectedText: selectionBubble.text,
                    ...ctx
                  });
                }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '0.35rem',
                  background: 'var(--primary)', color: '#ffffff', border: 'none',
                  borderRadius: '6px', padding: '0.32rem 0.65rem', fontSize: '0.78rem',
                  fontWeight: 600, cursor: 'pointer', margin: 0
                }}
              >
                <Sparkles size={13} />
                <span>Mark Field</span>
              </button>

              <div style={{ width: '1px', height: '18px', background: 'rgba(255,255,255,0.18)', margin: '0 3px' }} />
            </>
          )}

          <button
            type="button"
            onClick={() => editor?.chain().focus().toggleBold().run()}
            style={{
              width: '28px', height: '28px', borderRadius: '5px', border: 'none',
              background: editor?.isActive('bold') ? 'rgba(255,255,255,0.2)' : 'transparent',
              color: '#fff', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', margin: 0, padding: 0
            }}
          >
            B
          </button>
          <button
            type="button"
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            style={{
              width: '28px', height: '28px', borderRadius: '5px', border: 'none',
              background: editor?.isActive('italic') ? 'rgba(255,255,255,0.2)' : 'transparent',
              color: '#fff', fontStyle: 'italic', fontFamily: 'serif', fontSize: '0.85rem', cursor: 'pointer', margin: 0, padding: 0
            }}
          >
            I
          </button>
          <button
            type="button"
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
            style={{
              width: '28px', height: '28px', borderRadius: '5px', border: 'none',
              background: editor?.isActive('underline') ? 'rgba(255,255,255,0.2)' : 'transparent',
              color: '#fff', textDecoration: 'underline', fontSize: '0.8rem', cursor: 'pointer', margin: 0, padding: 0
            }}
          >
            U
          </button>
        </div>,
        document.body
      )}

      {/* Floating Bottom Placeholder Radar */}
      {hasContent && !previewMode && status === 'DRAFT' && placeholderMatches.length > 0 && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.25rem',
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#0f172a',
            color: '#ffffff',
            borderRadius: '999px',
            padding: '0.38rem 0.5rem 0.38rem 0.95rem',
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.25)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.6rem',
            fontSize: '0.8rem',
            zIndex: 9900
          }}
        >
          <span style={{ color: '#fbbf24', fontWeight: 600 }}>
            {placeholderMatches.length} [...] left
          </span>
          <span style={{ color: '#cbd5e1', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {placeholderMatches[radarIdx]?.text}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
            <button
              type="button"
              onClick={() => jumpToRadarIndex(radarIdx - 1)}
              title="Previous"
              style={{
                width: '26px', height: '26px', borderRadius: '50%', border: 'none',
                background: 'rgba(255,255,255,0.12)', color: '#fff',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', margin: 0, padding: 0
              }}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => jumpToRadarIndex(radarIdx + 1)}
              title="Next"
              style={{
                width: '26px', height: '26px', borderRadius: '50%', border: 'none',
                background: 'var(--primary)', color: '#fff',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', margin: 0, padding: 0
              }}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Smart Field Picker */}
      <SmartFieldPicker
        isOpen={pickerState.isOpen}
        anchorRect={pickerState.anchorRect}
        selectedText={pickerState.selectedText}
        immediateContext={pickerState.immediateContext}
        sectionContext={pickerState.sectionContext}
        nearestPrecedingScopeKey={pickerState.nearestPrecedingScopeKey}
        usedChipKeys={usedChipKeys}
        masterLists={masterLists}
        masterSlots={masterSlots}
        fields={fields}
        autoFields={autoFields}
        numberingRule={numberingRule}
        parentContract={parentContractMeta}
        onClose={() => {
          replaceChipTargetRef.current = null;
          slashTriggerRangeRef.current = null;
          setPickerState({
            isOpen: false,
            anchorRect: null,
            selectedText: '',
            immediateContext: '',
            sectionContext: '',
            nearestPrecedingScopeKey: null
          });
        }}
        onPick={handlePickerInsert}
        onDeleteField={(fieldId) => {
          setFields(prev => prev.filter(f => f.id !== fieldId));
          markDirty();
        }}
        onDeleteAutoField={(autoId) => {
          setAutoFields(prev => prev.filter(a => a.id !== autoId));
          markDirty();
        }}
      />

      {/* Preview Test-Fill Popover (shared CanvasFieldPopover with ContractFiller) */}
      {previewMode && previewPopover && (
        <CanvasFieldPopover
          target={previewPopover.target}
          navKey={previewPopover.navKey}
          anchorRect={previewPopover.anchorRect}
          stepIndex={previewTabOrderKeys.indexOf(previewPopover.navKey)}
          stepTotal={previewTabOrderKeys.length}
          documentNumber={previewDocNumber}
          manualDocumentNumber={previewManualDocNumber}
          previewAutoNumber={previewAutoNumber}
          numberingManualTokens={previewNumberingManualTokens}
          documentDate={effectivePreviewDocDate}
          onChangeDocumentNumber={(val, manual) => {
            setPreviewDocNumber(val);
            setPreviewManualDocNumber(manual);
          }}
          onChangeDocumentDate={(val) => setPreviewDocDate(val)}
          parentRecordId=""
          parentCandidateRecords={[]}
          usesParentMetaFields={false}
          onSelectParentRecord={() => {}}
          activeMasterSlots={previewActiveInputs.activeMasterSlots}
          slotSelections={previewSlotSelections}
          masterLists={masterLists}
          recordsByListCode={recordsByListCode}
          canCreateMaster={false}
          onSelectSlotRecord={handleSelectPreviewSlotRecord}
          onOpenNewMasterRecord={() => {}}
          fieldValues={previewFieldValues}
          onChangeFieldValue={(key, val) => setPreviewFieldValues(prev => ({ ...prev, [key]: val }))}
          onStep={handleStepPreviewPopover}
          onJumpToNavKey={(nk) => openPreviewPopoverForNavKey(nk)}
          onClose={() => setPreviewPopover(null)}
        />
      )}

      {/* Inline Chip Popover */}
      <ChipInlinePopover
        isOpen={chipPopoverState.isOpen && !previewMode}
        readOnly={isReadOnly}
        anchorRect={chipPopoverState.anchorRect}
        chipAttrs={chipPopoverState.attrs}
        chipMarks={chipPopoverState.marks}
        masterLists={masterLists}
        masterSlots={masterSlots}
        recordsByListCode={recordsByListCode}
        fields={fields}
        autoFields={autoFields}
        numericVars={previewComputedContext.numericVars}
        numberingRule={numberingRule}
        isChildTemplate={Boolean(parentTemplateId)}
        parentPreviewNumber={parentContractMeta ? formatDocumentNumber(parentContractMeta.numberingRule) : undefined}
        onClose={() => {
          setActiveNavKey(null);
          setChipPopoverState({
            isOpen: false,
            anchorRect: null,
            attrs: null,
            marks: { bold: false, italic: false, underline: false },
            pos: null
          });
        }}
        onUpdateChipAttrs={(patch) => {
          if (isReadOnly || !editor || chipPopoverState.pos === null || !chipPopoverState.attrs) return;
          const nextAttrs = { ...chipPopoverState.attrs, ...patch };
          editor.chain().setNodeSelection(chipPopoverState.pos).updateAttributes('mergeField', nextAttrs).run();
          setChipPopoverState(prev => ({ ...prev, attrs: nextAttrs }));
          markDirty();
        }}
        onToggleMark={handleToggleChipMark}
        onUpdateFieldDef={(key, patch) => {
          if (isReadOnly) return;
          setFields(prev => prev.map(f => (f.key === key ? { ...f, ...patch } : f)));
          markDirty();
        }}
        onUpdateAutoFieldDef={(key, patch) => {
          if (isReadOnly) return;
          setAutoFields(prev => prev.map(a => (a.key === key ? { ...a, ...patch } : a)));
          markDirty();
        }}
        onRenameLabel={(newLabel) => {
          if (isReadOnly) return;
          const clean = newLabel.trim();
          if (!clean || !editor || !chipPopoverState.attrs) return;
          const { source, fieldKey } = chipPopoverState.attrs;
          if (source !== 'field' && source !== 'formula' && source !== 'currency_words') return;

          const cascaded = renameContractFieldCascade({
            source,
            oldKey: fieldKey,
            newLabel: clean,
            fields,
            autoFields
          });

          setFields(cascaded.fields);
          setAutoFields(cascaded.autoFields);

          const tr = editor.state.tr;
          let changed = false;
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'mergeField' && node.attrs.source === source && node.attrs.fieldKey === fieldKey) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                fieldKey: cascaded.newKey,
                label: cascaded.cleanLabel
              });
              changed = true;
            }
          });
          if (changed) editor.view.dispatch(tr);

          setChipPopoverState(prev =>
            prev.attrs
              ? {
                  ...prev,
                  attrs: { ...prev.attrs, fieldKey: cascaded.newKey, label: cascaded.cleanLabel }
                }
              : prev
          );
          markDirty();
          setDocTick(t => t + 1);
        }}
        onChangeNumbering={(rule) => {
          if (isReadOnly) return;
          setNumberingRule(rule);
          markDirty();
        }}
        onCreateNumberingField={(label) => {
          if (isReadOnly) return null;
          const cleanLabel = label.trim();
          if (!cleanLabel) return null;
          const existing = fields.find(
            f =>
              f.label.trim().toLowerCase() === cleanLabel.toLowerCase() ||
              f.key.toLowerCase() === cleanLabel.toLowerCase()
          );
          if (existing) return existing;
          const reserved = [
            'seq',
            'yyyy',
            'yy',
            'mm',
            'dd',
            'parent_no',
            ...fields.map(f => f.key),
            ...autoFields.map(a => a.key)
          ];
          const key = generateUniqueContractKey(cleanLabel, reserved);
          const created: ContractFieldDef = {
            id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            key,
            label: cleanLabel,
            type: 'text',
            required: true
          };
          setFields(prev => [...prev, created]);
          markDirty();
          return created;
        }}
        onSelectSlotPreset={handleSelectChipSlotPreset}
        onUpdateSlot={handleUpdateSlot}
        onReplaceChip={() => {
          if (isReadOnly || !editor || chipPopoverState.pos === null || !chipPopoverState.anchorRect) return;
          const pos = chipPopoverState.pos;
          const rect = chipPopoverState.anchorRect;
          const origText = chipPopoverState.attrs?.originalText || '';
          const marks = chipPopoverState.marks;
          replaceChipTargetRef.current = { pos, originalText: origText, marks };
          slashTriggerRangeRef.current = null;
          const ctx = extractPickerContext(editor.state.doc, pos);
          setChipPopoverState({
            isOpen: false,
            anchorRect: null,
            attrs: null,
            marks: { bold: false, italic: false, underline: false },
            pos: null
          });
          setPickerState({
            isOpen: true,
            anchorRect: {
              top: rect.top,
              left: rect.left,
              bottom: rect.bottom,
              right: rect.right
            },
            selectedText: origText,
            ...ctx
          });
        }}
        onRemoveChip={() => {
          if (isReadOnly || !editor || chipPopoverState.pos === null) return;
          const pos = chipPopoverState.pos;
          const removedSlotId =
            chipPopoverState.attrs?.source === 'master' ? chipPopoverState.attrs.slotId : undefined;
          editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
          if (removedSlotId) {
            let remaining = 0;
            editor.state.doc.descendants((node) => {
              if (
                node.type.name === 'mergeField' &&
                node.attrs.source === 'master' &&
                node.attrs.slotId === removedSlotId
              ) {
                remaining++;
              }
            });
            if (remaining === 0) {
              setMasterSlots(prev => prev.filter(s => s.id !== removedSlotId));
            }
          }
          setActiveNavKey(null);
          setChipPopoverState({
            isOpen: false,
            anchorRect: null,
            attrs: null,
            marks: { bold: false, italic: false, underline: false },
            pos: null
          });
          markDirty();
          setDocTick(t => t + 1);
        }}
      />

      {/* Anchored Versions Popover */}
      <ContractSettingsDrawer
        isOpen={versionsDrawerOpen}
        anchorRect={versionsAnchorRect}
        versions={versionsList}
        currentVersion={version}
        currentStatus={status}
        loading={loadingVersions}
        onClose={() => setVersionsDrawerOpen(false)}
        onSelectVersion={handleSelectVersion}
        onRestoreVersion={handleRestoreVersion}
        onDiscardDraft={(v) => handleDeleteSingleVersion(v, true)}
        onDeleteVersion={(v) => handleDeleteSingleVersion(v, false)}
        onCreateNewVersion={() => setNewVersionModalOpen(true)}
      />

      {/* Draft .docx Replace Guard (Dry-Run Metric PA A) */}
      <ConfirmModal
        isOpen={Boolean(pendingReplacePreview)}
        title={`Replace ${version}?`}
        message={
          pendingReplacePreview ? (
            <div>
              <div style={{ fontWeight: 600, color: 'var(--text-primary)', wordBreak: 'break-word' }}>
                {pendingReplacePreview.file.name}
              </div>
              {pendingReplacePreview.prevChipCount > 0 ? (
                <div
                  style={{
                    marginTop: '0.25rem',
                    fontSize: '0.84rem',
                    color:
                      pendingReplacePreview.remapped.remappedCount < pendingReplacePreview.prevChipCount
                        ? 'var(--warning)'
                        : 'var(--text-secondary)'
                  }}
                >
                  {pendingReplacePreview.remapped.remappedCount}/{pendingReplacePreview.prevChipCount} fields matched
                  {pendingReplacePreview.remapped.remainingPlaceholders > 0
                    ? ` · ${pendingReplacePreview.remapped.remainingPlaceholders} [...] to map`
                    : ''}
                </div>
              ) : pendingReplacePreview.remapped.remainingPlaceholders > 0 ? (
                <div style={{ marginTop: '0.25rem', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  {pendingReplacePreview.remapped.remainingPlaceholders} [...] found
                </div>
              ) : null}
            </div>
          ) : ''
        }
        confirmText="Replace"
        cancelText="Cancel"
        variant={
          pendingReplacePreview &&
          pendingReplacePreview.prevChipCount > 0 &&
          (pendingReplacePreview.remapped.remappedCount < pendingReplacePreview.prevChipCount ||
            pendingReplacePreview.remapped.remainingPlaceholders > 0)
            ? 'warning'
            : 'info'
        }
        loading={saving || importingDocx}
        onConfirm={async () => {
          const preview = pendingReplacePreview;
          if (!preview) return;
          await handleReplaceDraftDocx(preview);
          setPendingReplacePreview(null);
        }}
        onCancel={() => !(saving || importingDocx) && setPendingReplacePreview(null)}
      />

      {/* Word-First New Version Modal */}
      <NewVersionModal
        isOpen={newVersionModalOpen}
        fromVersion={version}
        busy={saving}
        busyLabel={newVersionBusyLabel}
        onClose={() => setNewVersionModalOpen(false)}
        onUploadDocx={handleNewVersionFromDocx}
        onCreateCopy={handleCreateNewVersion}
      />

      {/* Publish Confirmation Modal */}
      <PublishTemplateModal
        isOpen={publishModalOpen}
        currentVersion={version}
        existingVersions={versionsList.map(v => v.version)}
        unmappedCount={unmappedPlaceholders.length}
        publishing={saving}
        onClose={() => setPublishModalOpen(false)}
        onConfirm={handlePublish}
      />

      {/* Unsaved Changes Guard */}
      <ConfirmModal
        isOpen={Boolean(unsavedConfirm)}
        title="Unsaved changes"
        message="You have unsaved draft changes. Leave without saving?"
        confirmText="Discard Changes"
        cancelText="Cancel"
        variant="warning"
        onConfirm={() => {
          const pending = unsavedConfirm;
          setUnsavedConfirm(null);
          if (pending?.action === 'close') {
            onClose();
          } else if (pending?.action === 'switch' && pending.targetVersion) {
            executeSwitchToVersion(pending.targetVersion);
          } else if (pending?.action === 'switch-template' && pending.targetTemplateId) {
            executeSwitchToTemplate(pending.targetTemplateId);
          } else if (pending?.action === 'create-child' && pending.targetTemplateId) {
            onCreateChildTemplate?.(pending.targetTemplateId);
          }
        }}
        onCancel={() => setUnsavedConfirm(null)}
      />

      {/* Browser Back / Forward / Route Navigation Guard */}
      <ConfirmModal
        isOpen={navGuard.isBlocked}
        title="Unsaved changes"
        message="You have unsaved draft changes. Leave without saving?"
        confirmText="Discard Changes"
        cancelText="Stay"
        variant="warning"
        onConfirm={navGuard.proceed}
        onCancel={navGuard.reset}
      />

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.5rem',
            right: '1.5rem',
            background: toast.type === 'success' ? '#0f172a' : '#991b1b',
            color: '#ffffff',
            padding: '0.65rem 1.25rem',
            borderRadius: '8px',
            boxShadow: '0 10px 15px -3px rgba(0,0,0,0.2)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
            fontSize: '0.85rem',
            fontWeight: 500,
            zIndex: 99999
          }}
        >
          {toast.type === 'success' ? <Check size={16} style={{ color: '#34d399' }} /> : <span>⚠️</span>}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
