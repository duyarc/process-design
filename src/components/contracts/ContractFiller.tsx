import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import TableRow from '@tiptap/extension-table-row';
import {
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Printer,
  Trash2
} from 'lucide-react';
import type {
  ContractPageSetup,
  ContractRecord,
  ContractRecordFamilyMember,
  ContractRecordSnapshot,
  ContractRecordSnapshotSlot,
  ContractRecordStatus,
  ContractTemplate,
  MasterList,
  MasterRecord
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import { formatDateBySetting } from '../../utils/dateFormatUtils';
import { isValidPhoneNumber } from '../../utils/formUtils';
import { getAuthHeaders } from '../../utils/authHeaders';
import { useUnsavedNavigationGuard } from '../../hooks/useUnsavedNavigationGuard';
import { AUTO_SAVE_SKIPPED, useAutoSave, type AutoSaveContext } from '../../hooks/useAutoSave';
import {
  extractNumberingDynamicTokens,
  formatDocumentNumber,
  formatDynamicTokenLabel,
  usesParentNumberToken,
  usesSeqToken
} from '../../utils/numberingUtils';
import {
  buildResolvedChipValuesMap,
  cascadeDependentSlotSelections,
  computeContractNumericContext,
  ensureDocSectionContent,
  extractCounterpartyName,
  extractMergeChipsFromDoc,
  getActiveContractInputs,
  matchesSlotRoleScope,
  resolveContractChipValue,
  resolveNumberingTokenValues,
  validateRequiredContractInputs
} from '../../utils/contractUtils';
import ConfirmModal from '../common/ConfirmModal';
import MasterRecordDrawer from '../master-data/MasterRecordDrawer';
import AutoSaveButton from '../common/AutoSaveButton';
import ContractFillNavigator, { type FillNavItem } from './ContractFillNavigator';
import CanvasFieldPopover, { type CanvasPopoverTarget } from './CanvasFieldPopover';
import {
  ContractEditorContext,
  type HardPageBreakLayout,
  type MergeChipAttrs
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
  DocxTable,
  DocxTableCell,
  DocxTableHeader,
  DocxTextStyleMark,
  PageBreakExtension
} from './tiptap/ContractDocxExtensions';

const DEFAULT_PAGE_SETUP: ContractPageSetup = {
  marginTopMm: 20,
  marginBottomMm: 20,
  marginLeftMm: 20,
  marginRightMm: 20,
  fontFamily: 'sans',
  fontSizePt: 12,
  lineHeight: 1.4
};

interface ContractFillerProps {
  recordId?: string;
  initialTemplateId?: string;
  initialParentRecordId?: string;
  autoPrint?: boolean;
  onClose: () => void;
  onNavigateRecord: (recordId: string, replace?: boolean) => void;
  onCreateChildContract?: (childTemplateId: string, parentRecordId: string) => void;
}

function getSortedChildTemplates(allTpls: ContractTemplate[], rootTemplateId?: string | null): ContractTemplate[] {
  if (!rootTemplateId) return [];
  return allTpls
    .filter(t => t.status === 'ACTIVE' && t.parentTemplateId === rootTemplateId)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.templateId.localeCompare(b.templateId));
}

function invalidateRecordsCache() {
  try {
    sessionStorage.removeItem('swr_contract_records');
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Dual-mode Contract Workspace:
 * - DRAFT: 380px split-pane input rail + live multi-section A4/Landscape canvas with inline + New Master Record.
 * - ISSUED / VOID: Full-canvas immutable snapshot reader with 1-click .docx download & Print.
 */
export default function ContractFiller({
  recordId,
  initialTemplateId,
  initialParentRecordId,
  autoPrint = false,
  onClose,
  onNavigateRecord,
  onCreateChildContract
}: ContractFillerProps) {
  const { currentUser, hasPermission } = useAuth();
  const { dateFormat, standardizeContractFooter } = useSettings();
  const canIssue = hasPermission('issue_contract');
  const canCreate = hasPermission('create_contract');

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedPaginationRef = useRef<string>('');
  const autoPrintedRef = useRef<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [downloadingDocx, setDownloadingDocx] = useState<boolean>(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const recordIdRef = useRef<string | null>(recordId || null);
  const hasUserInteractedRef = useRef<boolean>(Boolean(recordId));
  const skipNextRecordLoadRef = useRef<string | null>(null);
  const buildSavePayloadRef = useRef<() => Record<string, any>>(() => ({}));
  const persistRecordRef = useRef<(ctx: AutoSaveContext) => Promise<ContractRecord | typeof AUTO_SAVE_SKIPPED>>(
    async () => AUTO_SAVE_SKIPPED
  );

  // Record & Template state
  const [currentRecordId, setCurrentRecordId] = useState<string | null>(recordId || null);
  const [recordTemplateId, setRecordTemplateId] = useState<string>(initialTemplateId || '');
  const [recordTemplateVersion, setRecordTemplateVersion] = useState<string>('');
  const [status, setStatus] = useState<ContractRecordStatus>('DRAFT');
  const [title, setTitle] = useState<string>('');
  const [documentNumber, setDocumentNumber] = useState<string>('');
  const [manualDocumentNumber, setManualDocumentNumber] = useState<boolean>(false);
  const [customSeq, setCustomSeq] = useState<number | null>(null);
  const [documentDate, setDocumentDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [parentRecordId, setParentRecordId] = useState<string>(''); // '' | recordId | '__external__'
  const [parentDocumentNumber, setParentDocumentNumber] = useState<string>('');
  const [parentDocumentDate, setParentDocumentDate] = useState<string>('');
  const [slotSelections, setSlotSelections] = useState<Record<string, string>>({});
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<ContractRecordSnapshot | null>(null);
  const [voidReason, setVoidReason] = useState<string | null>(null);
  const [voidedAt, setVoidedAt] = useState<string | null>(null);

  const [template, setTemplate] = useState<ContractTemplate | null>(null);
  const [kitChildTemplates, setKitChildTemplates] = useState<ContractTemplate[]>([]);
  const [parentCandidateRecords, setParentCandidateRecords] = useState<ContractRecord[]>([]);
  const [familyMembers, setFamilyMembers] = useState<ContractRecordFamilyMember[]>([]);
  const [masterLists, setMasterLists] = useState<MasterList[]>([]);
  const [allRecords, setAllRecords] = useState<MasterRecord[]>([]);

  // Interaction & Validation state
  const [leftRailOpen, setLeftRailOpen] = useState<boolean>(true);
  const [cleanPreview, setCleanPreview] = useState<boolean>(false);
  const [highlightedChipKey, setHighlightedChipKey] = useState<string | null>(null);
  const [activePopover, setActivePopover] = useState<{
    navKey: string;
    target: CanvasPopoverTarget;
    anchorRect: DOMRect;
  } | null>(null);
  const [hardBreakLayouts, setHardBreakLayouts] = useState<Record<number, HardPageBreakLayout>>({});
  const [docTick, setDocTick] = useState<number>(0);
  const [nextPreviewSeq, setNextPreviewSeq] = useState<number | undefined>(undefined);

  // Modals & Drawers
  const [issueConfirmOpen, setIssueConfirmOpen] = useState<boolean>(false);
  const [voidModalOpen, setVoidModalOpen] = useState<boolean>(false);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState<boolean>(false);
  const [discardConfirmAction, setDiscardConfirmAction] = useState<(() => void) | null>(null);
  const [menuOpenRect, setMenuOpenRect] = useState<{ top: number; right: number } | null>(null);
  const [addKitMenuRect, setAddKitMenuRect] = useState<{ top: number; left: number } | null>(null);
  const [inlineDrawerTarget, setInlineDrawerTarget] = useState<{
    slotId: string;
    list: MasterList;
    initialValues?: Record<string, string>;
  } | null>(null);

  const autoSave = useAutoSave<ContractRecord>({
    enabled: !loading && status === 'DRAFT' && Boolean(template) && canCreate,
    debounceMs: 800,
    canAutoSave: () => Boolean(recordIdRef.current || hasUserInteractedRef.current),
    onSave: (ctx) => persistRecordRef.current(ctx)
  });
  const {
    saveState,
    isDirty,
    lastError: saveError,
    isDirtyRef,
    markDirty: rawMarkDirty,
    resetSaved,
    saveNow,
    flushBeforeAction
  } = autoSave;

  const markDirty = useCallback(() => {
    hasUserInteractedRef.current = true;
    rawMarkDirty();
  }, [rawMarkDirty]);

  const navGuard = useUnsavedNavigationGuard(autoSave.shouldBlockNavigation);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!menuOpenRect && !addKitMenuRect) return;
    const close = () => {
      setMenuOpenRect(null);
      setAddKitMenuRect(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [menuOpenRect, addKitMenuRect]);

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
    editable: false
  });

  const recordsByListCode = useMemo(() => {
    const map: Record<string, MasterRecord[]> = {};
    const listIdToCode = new Map(masterLists.map(l => [l.id, l.code.toLowerCase()]));
    for (const r of allRecords) {
      const code = listIdToCode.get(r.listId);
      if (!code) continue;
      if (!map[code]) map[code] = [];
      map[code].push(r);
    }
    return map;
  }, [masterLists, allRecords]);

  // Apply parent inheritance (document number, date, and matching Master Data slots)
  const applyParentSelection = useCallback((
    chosenId: string,
    candidates: ContractRecord[],
    tpl: ContractTemplate | null
  ) => {
    setParentRecordId(chosenId);
    markDirty();

    if (!chosenId || chosenId === '__external__') {
      setParentDocumentNumber('');
      setParentDocumentDate('');
      return;
    }
    const parentRec = candidates.find(r => r.id === chosenId);
    if (!parentRec) return;

    setParentDocumentNumber(parentRec.documentNumber || '');
    setParentDocumentDate(parentRec.documentDate || '');

    if (tpl && parentRec.slotSelections) {
      const { activeMasterSlots: tplSlots } = getActiveContractInputs(tpl, masterLists);
      // Inherit matching Master Data slot selections when parent has a matching list
      setSlotSelections(prev => {
        const next = { ...prev };
        const parentEntries = Object.entries(parentRec.slotSelections || {});
        for (const mySlot of tplSlots) {
          if (parentRec.slotSelections[mySlot.id]) {
            next[mySlot.id] = parentRec.slotSelections[mySlot.id];
            continue;
          }
          // Fall back to same slot key suffix or non-empty record in matching list
          for (const [pSlotId, pRecId] of parentEntries) {
            if (!pRecId) continue;
            const candidate = allRecords.find(r => r.id === pRecId);
            const list = candidate ? masterLists.find(l => l.id === candidate.listId) : undefined;
            if (
              candidate &&
              list &&
              list.code.toLowerCase() === mySlot.listCode.toLowerCase() &&
              matchesSlotRoleScope(candidate, mySlot.listCode, mySlot.roleScope, recordsByListCode)
            ) {
              next[mySlot.id] = pRecId;
              void pSlotId;
              break;
            }
          }
        }
        return next;
      });
    }
  }, [allRecords, masterLists, recordsByListCode, markDirty]);

  // Load Contract Record or New Draft from Active Template
  useEffect(() => {
    let active = true;
    const loadWorkspace = async () => {
      if (recordId && skipNextRecordLoadRef.current === recordId) {
        skipNextRecordLoadRef.current = null;
        try {
          const famRes = await fetch(`/api/contracts/records/${encodeURIComponent(recordId)}/family`);
          if (famRes.ok && active) {
            const fam: ContractRecordFamilyMember[] = await famRes.json();
            setFamilyMembers(Array.isArray(fam) ? fam : []);
          }
        } catch {
          // non-critical background family refresh
        }
        return;
      }

      try {
        setLoading(true);
        setActivePopover(null);
        setHighlightedChipKey(null);
        setCleanPreview(false);
        setAddKitMenuRect(null);

        if (recordId) {
          const [recRes, famRes, tplsRes, listsRes, recsRes] = await Promise.all([
            fetch(`/api/contracts/records/${encodeURIComponent(recordId)}`),
            fetch(`/api/contracts/records/${encodeURIComponent(recordId)}/family`),
            fetch('/api/contracts/templates?fields=list').catch(() => null),
            fetch('/api/master-data/lists'),
            fetch('/api/master-data/records')
          ]);
          if (!recRes.ok) throw new Error('Contract record not found');
          const rec: ContractRecord = await recRes.json();
          const fam: ContractRecordFamilyMember[] = famRes.ok ? await famRes.json() : [];
          const allTpls: ContractTemplate[] = tplsRes && tplsRes.ok ? await tplsRes.json() : [];
          if (!active) return;

          recordIdRef.current = rec.id;
          hasUserInteractedRef.current = true;
          resetSaved({ nextState: 'saved' });
          setCurrentRecordId(rec.id);
          setRecordTemplateId(rec.templateId || '');
          setRecordTemplateVersion(rec.templateVersion || rec.snapshot?.templateVersion || '');
          setStatus(rec.status || 'DRAFT');
          setTitle(rec.title || 'Untitled Contract');
          setDocumentNumber(rec.documentNumber || '');
          setManualDocumentNumber(Boolean(rec.manualDocumentNumber));
          setCustomSeq(rec.customSeq ?? null);
          setDocumentDate(rec.documentDate || new Date().toISOString().slice(0, 10));
          setParentDocumentNumber(rec.parentDocumentNumber || '');
          setParentDocumentDate(rec.parentDocumentDate || '');
          setSlotSelections(rec.slotSelections || {});
          setFieldValues(rec.fieldValues || {});
          setSnapshot(rec.snapshot || null);
          setVoidReason(rec.voidReason || null);
          setVoidedAt(rec.voidedAt || null);
          const famList = Array.isArray(fam) ? fam : [];
          setFamilyMembers(famList);

          if (rec.status !== 'DRAFT' && rec.snapshot) {
            setTemplate(null);
            setParentRecordId(rec.parentRecordId || '');
            const rootTemplateId = rec.parentRecordId
              ? (famList.find(m => !m.parentRecordId)?.templateId || null)
              : rec.templateId;
            setKitChildTemplates(getSortedChildTemplates(Array.isArray(allTpls) ? allTpls : [], rootTemplateId));
            resetSaved({ nextState: 'saved' });
            if (editor) {
              const safeDoc = ensureDocSectionContent(rec.snapshot.contentJson, rec.snapshot.pageSetup);
              editor.commands.setContent(safeDoc);
              setDocTick(t => t + 1);
            }
            return;
          }

          // DRAFT: load live template version + parent candidates in parallel using cached lists/records
          const tplMeta =
            allTpls.find(t => t.templateId === rec.templateId && t.version === rec.templateVersion) ||
            allTpls.find(t => t.templateId === rec.templateId);
          const knownParentTplId = tplMeta?.parentTemplateId || null;

          const [tplRes, candResPrefetch] = await Promise.all([
            fetch(`/api/contracts/templates/${encodeURIComponent(rec.templateId)}?version=${encodeURIComponent(rec.templateVersion)}`),
            knownParentTplId
              ? fetch(`/api/contracts/records?templateId=${encodeURIComponent(knownParentTplId)}`).catch(() => null)
              : Promise.resolve(null)
          ]);
          if (!tplRes.ok) throw new Error('Contract template version not found');
          const tpl: ContractTemplate = await tplRes.json();
          const listsData: MasterList[] = listsRes.ok ? await listsRes.json() : [];
          const recsData: MasterRecord[] = recsRes.ok ? await recsRes.json() : [];
          if (!active) return;

          setTemplate(tpl);
          setKitChildTemplates(getSortedChildTemplates(Array.isArray(allTpls) ? allTpls : [], tpl.parentTemplateId || tpl.templateId));
          setMasterLists(Array.isArray(listsData) ? listsData : []);
          setAllRecords(Array.isArray(recsData) ? recsData : []);

          if (tpl.parentTemplateId) {
            const candRes =
              tpl.parentTemplateId === knownParentTplId && candResPrefetch
                ? candResPrefetch
                : await fetch(`/api/contracts/records?templateId=${encodeURIComponent(tpl.parentTemplateId)}`);
            const cands: ContractRecord[] = candRes && candRes.ok ? await candRes.json() : [];
            if (active) {
              const candsList = Array.isArray(cands) ? cands : [];
              setParentCandidateRecords(candsList);
              if (rec.parentRecordId) {
                setParentRecordId(rec.parentRecordId);
                const liveParent = candsList.find(p => p.id === rec.parentRecordId);
                if (liveParent) {
                  setParentDocumentNumber(liveParent.documentNumber || rec.parentDocumentNumber || '');
                  setParentDocumentDate(liveParent.documentDate || rec.parentDocumentDate || '');
                }
              } else if (rec.parentDocumentNumber || rec.fieldValues?.parent_document_number) {
                setParentRecordId('__external__');
              } else {
                setParentRecordId('');
              }
            }
          } else {
            setParentCandidateRecords([]);
            setParentRecordId('');
          }

          resetSaved({ nextState: 'saved' });
          if (editor) {
            const safeDoc = ensureDocSectionContent(tpl.contentJson, tpl.pageSetup);
            editor.commands.setContent(safeDoc);
            setDocTick(t => t + 1);
          }
          return;
        }

        if (initialTemplateId) {
          const [tplRes, tplsListRes, listsRes, recsRes, prefetchedFamRes] = await Promise.all([
            fetch(`/api/contracts/templates/${encodeURIComponent(initialTemplateId)}?status=ACTIVE`),
            fetch('/api/contracts/templates?fields=list').catch(() => null),
            fetch('/api/master-data/lists'),
            fetch('/api/master-data/records'),
            initialParentRecordId
              ? fetch(`/api/contracts/records/${encodeURIComponent(initialParentRecordId)}/family`).catch(() => null)
              : Promise.resolve(null)
          ]);
          if (!tplRes.ok) throw new Error('No active published version found for this template.');
          const tpl: ContractTemplate = await tplRes.json();
          if (tpl.status !== 'ACTIVE') {
            throw new Error('Only published active templates can be used to create contracts.');
          }
          const allTpls: ContractTemplate[] = tplsListRes && tplsListRes.ok ? await tplsListRes.json() : [];

          const listsData: MasterList[] = listsRes.ok ? await listsRes.json() : [];
          const recsData: MasterRecord[] = recsRes.ok ? await recsRes.json() : [];
          if (!active) return;

          const todayIso = new Date().toISOString().slice(0, 10);
          recordIdRef.current = null;
          hasUserInteractedRef.current = false;
          resetSaved({ nextState: 'idle' });
          setCurrentRecordId(null);
          setRecordTemplateId(tpl.templateId || initialTemplateId || '');
          setRecordTemplateVersion(tpl.version || '');
          setStatus('DRAFT');
          setTitle(tpl.name || 'Untitled Contract');
          setDocumentNumber('');
          setManualDocumentNumber(false);
          setCustomSeq(null);
          setDocumentDate(todayIso);
          setSnapshot(null);
          setVoidReason(null);
          setVoidedAt(null);
          setFamilyMembers([]);
          setTemplate(tpl);
          setKitChildTemplates(getSortedChildTemplates(Array.isArray(allTpls) ? allTpls : [], tpl.parentTemplateId || tpl.templateId));
          setMasterLists(Array.isArray(listsData) ? listsData : []);
          setAllRecords(Array.isArray(recsData) ? recsData : []);

          // Initialize defaults
          const initFields: Record<string, string> = {};
          for (const f of tpl.fields || []) {
            if (f.type === 'date' && f.defaultToday) initFields[f.key] = todayIso;
            else if (f.defaultValue) initFields[f.key] = f.defaultValue;
          }
          const { activeMasterSlots: initActiveSlots } = getActiveContractInputs(tpl, listsData);
          const initSlots: Record<string, string> = {};
          for (const s of initActiveSlots) {
            if (s.defaultRecordId) initSlots[s.id] = s.defaultRecordId;
          }

          if (tpl.parentTemplateId) {
            const candRes = await fetch(`/api/contracts/records?templateId=${encodeURIComponent(tpl.parentTemplateId)}`);
            const cands: ContractRecord[] = candRes.ok ? await candRes.json() : [];
            if (!active) return;
            const list = Array.isArray(cands) ? cands : [];
            setParentCandidateRecords(list);

            const preselectedParent =
              (initialParentRecordId ? list.find(p => p.id === initialParentRecordId) : undefined) ||
              (list.length === 1 ? list[0] : undefined);

            if (preselectedParent) {
              setParentRecordId(preselectedParent.id);
              setParentDocumentNumber(preselectedParent.documentNumber || '');
              setParentDocumentDate(preselectedParent.documentDate || '');

              const listIdToCode = new Map(listsData.map(l => [l.id, l.code.toLowerCase()]));
              const initRecordsByListCode: Record<string, MasterRecord[]> = {};
              for (const r of recsData) {
                const c = listIdToCode.get(r.listId);
                if (!c) continue;
                if (!initRecordsByListCode[c]) initRecordsByListCode[c] = [];
                initRecordsByListCode[c].push(r);
              }
              for (const mySlot of initActiveSlots) {
                if (initSlots[mySlot.id]) continue;
                if (preselectedParent.slotSelections?.[mySlot.id]) {
                  initSlots[mySlot.id] = preselectedParent.slotSelections[mySlot.id];
                  continue;
                }
                for (const pRecId of Object.values(preselectedParent.slotSelections || {})) {
                  const rec = recsData.find(r => r.id === pRecId);
                  if (
                    rec &&
                    listIdToCode.get(rec.listId) === mySlot.listCode.toLowerCase() &&
                    matchesSlotRoleScope(rec, mySlot.listCode, mySlot.roleScope, initRecordsByListCode)
                  ) {
                    initSlots[mySlot.id] = pRecId;
                    break;
                  }
                }
              }

              try {
                const famRes =
                  preselectedParent.id === initialParentRecordId && prefetchedFamRes
                    ? prefetchedFamRes
                    : await fetch(`/api/contracts/records/${encodeURIComponent(preselectedParent.id)}/family`);
                if (famRes && famRes.ok && active) {
                  const famData: ContractRecordFamilyMember[] = await famRes.json();
                  setFamilyMembers(Array.isArray(famData) ? famData : []);
                }
              } catch {
                // non-critical kit preview load
              }
            } else {
              setParentRecordId(list.length === 0 ? '__external__' : '');
              setParentDocumentNumber('');
              setParentDocumentDate('');
            }
          } else {
            setParentCandidateRecords([]);
            setParentRecordId('');
            setParentDocumentNumber('');
            setParentDocumentDate('');
          }

          const safeLists = Array.isArray(listsData) ? listsData : [];
          const safeRecs = Array.isArray(recsData) ? recsData : [];
          const initRecordsByListCode: Record<string, MasterRecord[]> = {};
          const initListIdToCode = new Map(safeLists.map(l => [l.id, l.code.toLowerCase()]));
          for (const rec of safeRecs) {
            const code = initListIdToCode.get(rec.listId);
            if (!code) continue;
            if (!initRecordsByListCode[code]) initRecordsByListCode[code] = [];
            initRecordsByListCode[code].push(rec);
          }

          let cascadedInitSlots = { ...initSlots };
          for (const slot of initActiveSlots) {
            const chosen = (cascadedInitSlots[slot.id] || '').trim();
            if (!chosen) continue;
            cascadedInitSlots = cascadeDependentSlotSelections(
              slot.id,
              chosen,
              initActiveSlots,
              cascadedInitSlots,
              safeLists,
              initRecordsByListCode
            );
          }

          setFieldValues(initFields);
          setSlotSelections(cascadedInitSlots);
          resetSaved({ nextState: 'idle' });

          if (editor) {
            const safeDoc = ensureDocSectionContent(tpl.contentJson, tpl.pageSetup);
            editor.commands.setContent(safeDoc);
            setDocTick(t => t + 1);
          }
        }
      } catch (err) {
        if (active) {
          setToast({ message: err instanceof Error ? err.message : 'Unable to load contract', type: 'error' });
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadWorkspace();
    return () => { active = false; };
  }, [recordId, initialTemplateId, initialParentRecordId, editor]);

  // Trigger print dialog once when opened with ?print=1
  useEffect(() => {
    if (!autoPrint || loading || !editor || autoPrintedRef.current) return;
    autoPrintedRef.current = true;
    const t = setTimeout(() => window.print(), 350);
    return () => clearTimeout(t);
  }, [autoPrint, loading, editor]);

  const effectivePageSetup = useMemo<ContractPageSetup>(() => {
    if (status !== 'DRAFT' && snapshot?.pageSetup) {
      return { ...DEFAULT_PAGE_SETUP, ...snapshot.pageSetup };
    }
    return { ...DEFAULT_PAGE_SETUP, ...(template?.pageSetup || {}) };
  }, [status, snapshot, template]);

  const parsedDocDate = useMemo(() => {
    const d = documentDate ? new Date(`${documentDate}T00:00:00`) : new Date();
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [documentDate]);

  useEffect(() => {
    if (status !== 'DRAFT' || !template?.templateId) {
      setNextPreviewSeq(undefined);
      return;
    }
    let active = true;
    const effParentNo =
      parentRecordId === '__external__'
        ? (fieldValues.parent_document_number || '').trim()
        : parentDocumentNumber.trim();
    const params = new URLSearchParams();
    if (template.version) params.set('version', template.version);
    if (documentDate) params.set('date', documentDate);
    if (parentRecordId && parentRecordId !== '__external__') {
      params.set('parentRecordId', parentRecordId);
    }
    if (effParentNo) {
      params.set('parentDocumentNumber', effParentNo);
    }
    fetch(`/api/contracts/templates/${encodeURIComponent(template.templateId)}/next-number?${params.toString()}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active) return;
        setNextPreviewSeq(typeof data?.nextSeq === 'number' ? data.nextSeq : undefined);
      })
      .catch(() => {
        if (active) setNextPreviewSeq(undefined);
      });
    return () => {
      active = false;
    };
  }, [
    status,
    template?.templateId,
    template?.version,
    documentDate,
    parentRecordId,
    parentDocumentNumber,
    fieldValues.parent_document_number
  ]);

  const numberingTokenResolution = useMemo(
    () =>
      resolveNumberingTokenValues(template?.numberingRule?.pattern, {
        masterSlots: template?.masterSlots || [],
        recordsByListCode,
        slotSelections,
        fields: template?.fields || [],
        fieldValues,
        allowSampleFallback: false
      }),
    [template?.numberingRule?.pattern, template?.masterSlots, recordsByListCode, slotSelections, template?.fields, fieldValues]
  );

  const numberingManualTokens = useMemo(() => {
    const tokens = extractNumberingDynamicTokens(template?.numberingRule?.pattern);
    const tplFields = template?.fields || [];
    return tokens
      .filter(tok => tok.kind === 'field')
      .map(tok => {
        const fDef = tplFields.find(f => f.key === tok.fieldKey);
        return {
          key: tok.fieldKey,
          label: fDef?.label || formatDynamicTokenLabel(tok.fieldKey),
          value: fieldValues[tok.fieldKey] ?? fDef?.defaultValue ?? '',
          placeholder: fDef?.defaultValue || tok.fieldKey.toUpperCase()
        };
      });
  }, [template?.numberingRule?.pattern, template?.fields, fieldValues]);

  const effectivePreviewSeq = customSeq ?? nextPreviewSeq;

  const previewAutoNumber = useMemo(() => {
    const effParentNo =
      parentRecordId === '__external__'
        ? (fieldValues.parent_document_number || '')
        : parentDocumentNumber;
    return formatDocumentNumber(template?.numberingRule, effectivePreviewSeq, parsedDocDate, {
      parentDocumentNumber: effParentNo,
      tokenValues: numberingTokenResolution.tokenValues
    });
  }, [
    template?.numberingRule,
    effectivePreviewSeq,
    parsedDocDate,
    parentRecordId,
    parentDocumentNumber,
    fieldValues.parent_document_number,
    numberingTokenResolution.tokenValues
  ]);

  const numericContext = useMemo(
    () =>
      computeContractNumericContext(
        template?.fields || [],
        template?.autoFields || [],
        fieldValues,
        documentDate
      ),
    [template?.fields, template?.autoFields, fieldValues, documentDate]
  );

  const usesParentMetaFields = useMemo(() => {
    const content = template?.contentJson;
    if (!content) return false;
    const jsonStr = JSON.stringify(content);
    return jsonStr.includes('parent_document_number') || jsonStr.includes('parent_document_date');
  }, [template?.contentJson]);

  const { activeMasterSlots, activeFields } = useMemo(
    () => (template ? getActiveContractInputs(template, masterLists) : { activeMasterSlots: [], activeFields: [] }),
    [template, masterLists]
  );

  const resolveChipPreview = useCallback((attrs: MergeChipAttrs): { text: string; isMissing?: boolean } => {
    if (status !== 'DRAFT' && snapshot) {
      const frozen = snapshot.resolvedChipValues?.[attrs.chipId];
      if (frozen !== undefined) {
        return { text: frozen, isMissing: false };
      }
      return { text: `[${attrs.label}]`, isMissing: true };
    }

    const effParentNo =
      parentRecordId === '__external__'
        ? (fieldValues.parent_document_number || '')
        : parentDocumentNumber;
    const effParentDate =
      parentRecordId === '__external__'
        ? (fieldValues.parent_document_date || '')
        : parentDocumentDate;

    return resolveContractChipValue(attrs, {
      numberingRule: template?.numberingRule,
      documentNumber: manualDocumentNumber ? documentNumber : undefined,
      documentDateIso: documentDate,
      refDate: parsedDocDate,
      masterSlots: template?.masterSlots || [],
      masterLists,
      recordsByListCode,
      slotSelections,
      fields: template?.fields || [],
      autoFields: template?.autoFields || [],
      numericContext,
      parentDocumentNumber: effParentNo,
      parentDocumentDate: effParentDate,
      previewSeq: effectivePreviewSeq,
      allowSampleFallback: false
    });
  }, [
    status,
    snapshot,
    parentRecordId,
    fieldValues,
    parentDocumentNumber,
    parentDocumentDate,
    template,
    manualDocumentNumber,
    documentNumber,
    documentDate,
    parsedDocDate,
    effectivePreviewSeq,
    masterLists,
    recordsByListCode,
    slotSelections,
    numericContext,
    dateFormat
  ]);

  const navItems = useMemo<FillNavItem[]>(() => {
    if (!template) return [];
    const effParentNo =
      parentRecordId === '__external__'
        ? (fieldValues.parent_document_number || '').trim()
        : parentDocumentNumber.trim();
    const isDocNoMissing =
      !manualDocumentNumber &&
      (numberingTokenResolution.missingTokens.length > 0 ||
        (usesParentNumberToken(template.numberingRule?.pattern) && !effParentNo));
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
        missing: !documentDate,
        chipMatchKey: 'auto_date::document_date',
        navType: 'doc_date'
      }
    ];
    if (template.parentTemplateId) {
      items.push({
        key: 'parent:contract',
        section: 'document',
        label: 'Contract',
        missing: parentCandidateRecords.length > 0 && !parentRecordId,
        chipMatchKey: 'field::parent_document_number',
        navType: 'parent_contract'
      });
    }
    for (const slot of activeMasterSlots) {
      const selected = (slotSelections[slot.id] || slot.defaultRecordId || '').trim();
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
    for (const f of activeFields) {
      const raw = fieldValues[f.key] !== undefined ? String(fieldValues[f.key]) : (f.defaultValue || '');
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
    template,
    documentDate,
    parentCandidateRecords.length,
    parentRecordId,
    parentDocumentNumber,
    manualDocumentNumber,
    numberingTokenResolution.missingTokens.length,
    activeMasterSlots,
    slotSelections,
    activeFields,
    fieldValues
  ]);

  const tabOrderKeys = useMemo<string[]>(() => {
    if (!template) return [];
    const navKeySet = new Set(navItems.map(i => i.key));
    const chips = extractMergeChipsFromDoc(template.contentJson);
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const ch of chips) {
      let nk = '';
      if (ch.source === 'master' && ch.slotId) nk = `slot:${ch.slotId}`;
      else if (ch.source === 'auto_number') nk = 'doc:number';
      else if (ch.source === 'auto_date') nk = 'doc:date';
      else if (ch.source === 'field' && (ch.fieldKey === 'parent_document_number' || ch.fieldKey === 'parent_document_date') && template.parentTemplateId) nk = 'parent:contract';
      else if (ch.source === 'field' && ch.fieldKey) nk = `field:${ch.fieldKey}`;
      if (nk && navKeySet.has(nk) && !seen.has(nk)) { seen.add(nk); ordered.push(nk); }
    }
    for (const it of navItems) {
      if (!seen.has(it.key)) { seen.add(it.key); ordered.push(it.key); }
    }
    return ordered;
  }, [template, navItems]);

  const buildPopoverTarget = useCallback((navKey: string): CanvasPopoverTarget | null => {
    if (navKey === 'doc:number') return { kind: 'doc_number' };
    if (navKey === 'doc:date') return { kind: 'doc_date' };
    if (navKey === 'parent:contract') return { kind: 'parent_contract' };
    if (navKey.startsWith('slot:')) {
      const slot = activeMasterSlots.find(s => s.id === navKey.slice(5));
      return slot ? { kind: 'slot', slot } : null;
    }
    if (navKey.startsWith('field:')) {
      const field = activeFields.find(f => f.key === navKey.slice(6));
      return field ? { kind: 'field', field } : null;
    }
    return null;
  }, [activeMasterSlots, activeFields]);

  const openFieldByNavKey = useCallback((navKey: string, fallbackRect?: DOMRect) => {
    if (status !== 'DRAFT') return;
    setCleanPreview(false);
    const target = buildPopoverTarget(navKey);
    const item = navItems.find(i => i.key === navKey);
    if (!target || !item) return;
    setHighlightedChipKey(item.chipMatchKey);

    let chipEl: HTMLElement | null = null;
    if (sheetRef.current) {
      if (navKey === 'parent:contract') {
        chipEl = sheetRef.current.querySelector('[data-field-key="field::parent_document_number"], [data-field-key="field::parent_document_date"]') as HTMLElement | null;
      } else {
        const sel = item.chipMatchKey.startsWith('slot:')
          ? `[data-slot-key="${CSS.escape(item.chipMatchKey)}"]`
          : `[data-field-key="${CSS.escape(item.chipMatchKey)}"]`;
        chipEl = sheetRef.current.querySelector(sel) as HTMLElement | null;
      }
    }

    if (chipEl) {
      const rect = chipEl.getBoundingClientRect();
      if (rect.top < 76 || rect.bottom > window.innerHeight - 140) {
        chipEl.scrollIntoView({ behavior: 'auto', block: 'center' });
        requestAnimationFrame(() => {
          setActivePopover({ navKey, target, anchorRect: chipEl!.getBoundingClientRect() });
        });
      } else {
        setActivePopover({ navKey, target, anchorRect: rect });
      }
      return;
    }
    const safeRect = fallbackRect || new DOMRect(Math.max(24, window.innerWidth / 2 - 148), 116, 120, 22);
    setActivePopover({ navKey, target, anchorRect: safeRect });
  }, [status, buildPopoverTarget, navItems]);

  const stepPopover = useCallback((delta: -1 | 1) => {
    if (tabOrderKeys.length === 0) return;
    const curIdx = activePopover ? tabOrderKeys.indexOf(activePopover.navKey) : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + tabOrderKeys.length) % tabOrderKeys.length;
    openFieldByNavKey(tabOrderKeys[nextIdx]);
  }, [tabOrderKeys, activePopover, openFieldByNavKey]);

  const editorContextValue = useMemo(() => ({
    previewMode: true,
    interactiveFillMode: status === 'DRAFT' && !cleanPreview,
    cleanPreviewMode: status === 'DRAFT' && cleanPreview,
    highlightedChipKey,
    hardBreakLayouts,
    resolveChipPreview,
    onChipClick: (attrs: MergeChipAttrs, _getPos: () => number | undefined, rect: DOMRect) => {
      if (status !== 'DRAFT' || cleanPreview) return;
      if (attrs.source === 'master' && attrs.slotId) {
        const slot = activeMasterSlots.find(s => s.id === attrs.slotId) || template?.masterSlots?.find(s => s.id === attrs.slotId);
        if (!slot) return;
        setHighlightedChipKey(`slot:${attrs.slotId}`);
        setActivePopover({ navKey: `slot:${attrs.slotId}`, target: { kind: 'slot', slot }, anchorRect: rect });
      } else if (attrs.source === 'auto_number') {
        setHighlightedChipKey('auto_number::document_number');
        setActivePopover({ navKey: 'doc:number', target: { kind: 'doc_number' }, anchorRect: rect });
      } else if (attrs.source === 'auto_date') {
        setHighlightedChipKey('auto_date::document_date');
        setActivePopover({ navKey: 'doc:date', target: { kind: 'doc_date' }, anchorRect: rect });
      } else if (attrs.source === 'field') {
        if ((attrs.fieldKey === 'parent_document_number' || attrs.fieldKey === 'parent_document_date') && template?.parentTemplateId) {
          setHighlightedChipKey(`field::${attrs.fieldKey}`);
          setActivePopover({ navKey: 'parent:contract', target: { kind: 'parent_contract' }, anchorRect: rect });
          return;
        }
        const field = activeFields.find(f => f.key === attrs.fieldKey) || template?.fields?.find(f => f.key === attrs.fieldKey);
        if (!field) return;
        setHighlightedChipKey(`field::${attrs.fieldKey}`);
        setActivePopover({ navKey: `field:${attrs.fieldKey}`, target: { kind: 'field', field }, anchorRect: rect });
      } else if (attrs.source === 'formula' || attrs.source === 'currency_words') {
        const autoDef = template?.autoFields?.find(a => a.key === attrs.fieldKey);
        const tokens = autoDef?.expression ? (autoDef.expression.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || []) : [];
        const srcKeys = new Set<string>(autoDef?.sourceKey ? [autoDef.sourceKey, ...tokens] : tokens);
        const sourceFields = activeFields.filter(f => srcKeys.has(f.key));
        setHighlightedChipKey(`${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`);
        setActivePopover({
          navKey: `computed:${attrs.fieldKey}`,
          target: { kind: 'computed', label: attrs.label, expression: autoDef?.expression || autoDef?.sourceKey || '', sourceFields },
          anchorRect: rect
        });
      }
    }
  }), [status, cleanPreview, highlightedChipKey, hardBreakLayouts, resolveChipPreview, activeMasterSlots, activeFields, template]);

  const footerTemplateId = template?.templateId || recordTemplateId;
  const footerTemplateVersion =
    (status === 'DRAFT' ? template?.version : snapshot?.templateVersion) ||
    recordTemplateVersion ||
    template?.version ||
    '';

  const standardFooterOverride = useMemo(
    () =>
      standardizeContractFooter && footerTemplateId
        ? {
            html: buildStandardFooterHtml(footerTemplateId, footerTemplateVersion),
            key: `std:${footerTemplateId}:${footerTemplateVersion}`
          }
        : null,
    [standardizeContractFooter, footerTemplateId, footerTemplateVersion]
  );

  useEffect(() => {
    if (loading || !editor) {
      lastAppliedPaginationRef.current = '';
      setHardBreakLayouts(prev => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const sheetEl = sheetRef.current;
    const pmEl = sheetEl?.querySelector('.ProseMirror') as HTMLElement | null;
    if (!sheetEl || !pmEl) return;

    const measurePages = () => {
      if (!editor || editor.isDestroyed) return;
      const { spec, hardBreakLayouts: nextHard, signature } = computeDocumentPaginationSpec(
        editor,
        effectivePageSetup,
        standardFooterOverride
      );
      if (signature !== lastAppliedPaginationRef.current) {
        lastAppliedPaginationRef.current = signature;
        editor.view.dispatch(editor.state.tr.setMeta(a4PaginationPluginKey, spec));
        setHardBreakLayouts(nextHard);
      }
    };

    const raf = requestAnimationFrame(measurePages);
    const observer = new ResizeObserver(() => measurePages());
    observer.observe(pmEl);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [editor, loading, docTick, status, effectivePageSetup.marginTopMm, effectivePageSetup.marginBottomMm, standardFooterOverride]);

  const buildSavePayload = () => {
    const counterparty = template
      ? extractCounterpartyName(activeMasterSlots, slotSelections, recordsByListCode, activeFields, fieldValues)
      : '';
    const isRealParent = parentRecordId && parentRecordId !== '__external__';
    return {
      templateId: template?.templateId,
      templateVersion: template?.version,
      title: title.trim() || template?.name || 'Untitled Contract',
      documentNumber: manualDocumentNumber ? documentNumber.trim() : '',
      manualDocumentNumber,
      customSeq: manualDocumentNumber ? null : customSeq,
      documentDate,
      parentRecordId: isRealParent ? parentRecordId : null,
      parentDocumentNumber: parentRecordId === '__external__' ? (fieldValues.parent_document_number || '') : parentDocumentNumber,
      parentDocumentDate: parentRecordId === '__external__' ? (fieldValues.parent_document_date || '') : parentDocumentDate,
      counterpartyName: counterparty,
      slotSelections,
      fieldValues,
      createdBy: currentUser?.full_name || currentUser?.username || null
    };
  };
  buildSavePayloadRef.current = buildSavePayload;

  persistRecordRef.current = async ({ force }) => {
    if (!template || status !== 'DRAFT' || !canCreate) return AUTO_SAVE_SKIPPED;
    if (!recordIdRef.current && !hasUserInteractedRef.current && !force) {
      return AUTO_SAVE_SKIPPED;
    }
    const isNew = !recordIdRef.current;
    const url = isNew
      ? '/api/contracts/records'
      : `/api/contracts/records/${encodeURIComponent(recordIdRef.current!)}`;
    const res = await fetch(url, {
      method: isNew ? 'POST' : 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(buildSavePayloadRef.current())
    });
    const saved: ContractRecord = await res.json().catch(() => ({} as any));
    if (!res.ok) throw new Error((saved as any).error || 'Failed to save draft');

    invalidateRecordsCache();
    recordIdRef.current = saved.id;
    setCurrentRecordId(saved.id);
    if (isNew) {
      skipNextRecordLoadRef.current = saved.id;
      onNavigateRecord(saved.id, true);
    }
    return saved;
  };

  const handleManualSave = useCallback(async () => {
    if (!recordIdRef.current && !hasUserInteractedRef.current) return;
    await saveNow({ silent: false, force: true });
  }, [saveNow]);

  const handleAttemptIssue = () => {
    if (!template) return;
    if (parentRecordId && parentRecordId !== '__external__') {
      const parentStatus =
        familyMembers.find(m => m.id === parentRecordId)?.status ||
        parentCandidateRecords.find(p => p.id === parentRecordId)?.status;
      const needsParentNumber =
        usesParentMetaFields || usesParentNumberToken(template.numberingRule?.pattern);
      if (parentStatus === 'DRAFT' && needsParentNumber) {
        setToast({ message: 'Issue parent contract first.', type: 'error' });
        return;
      }
    }
    const requireParent = Boolean(template.parentTemplateId && parentCandidateRecords.length > 0);
    const hasParent = Boolean(parentRecordId);
    const validation = validateRequiredContractInputs(template, slotSelections, fieldValues, {
      requireParentContract: requireParent,
      hasParentSelection: hasParent,
      masterLists
    });

    if (!validation.valid) {
      if (validation.missingParent) {
        openFieldByNavKey('parent:contract');
        setToast({ message: 'Please complete the highlighted required fields before issuing.', type: 'error' });
      } else if (validation.missingSlotIds.length > 0) {
        openFieldByNavKey(`slot:${validation.missingSlotIds[0]}`);
        setToast({ message: 'Please complete the highlighted required fields before issuing.', type: 'error' });
      } else if (validation.missingFieldKeys.length > 0) {
        openFieldByNavKey(`field:${validation.missingFieldKeys[0]}`);
        setToast({ message: 'Please complete the highlighted required fields before issuing.', type: 'error' });
      } else if (validation.invalidFieldKeys.length > 0) {
        openFieldByNavKey(`field:${validation.invalidFieldKeys[0]}`);
        setToast({ message: 'Please enter a valid phone number (7–15 digits) before issuing.', type: 'error' });
      }
      return;
    }

    if (!manualDocumentNumber && numberingTokenResolution.missingTokens.length > 0) {
      const firstMissing = numberingTokenResolution.missingTokens[0];
      if (firstMissing.kind === 'master' && firstMissing.listCode) {
        const slot = activeMasterSlots.find(s => s.listCode.toLowerCase() === firstMissing.listCode);
        openFieldByNavKey(slot ? `slot:${slot.id}` : 'doc:number');
      } else {
        openFieldByNavKey('doc:number');
      }
      setToast({ message: 'Please complete the highlighted required fields before issuing.', type: 'error' });
      return;
    }

    setIssueConfirmOpen(true);
  };

  const handleConfirmIssue = async () => {
    if (!template) return;
    try {
      setSaving(true);
      const savedOk = await flushBeforeAction({
        silent: true,
        force: !recordIdRef.current || isDirtyRef.current
      });
      const targetId = recordIdRef.current;
      if (!savedOk || !targetId) throw new Error('Failed to save draft before issuing');

      // Build frozen Master Data slot snapshots + resolved chip values map
      const masterSlotRecords: Record<string, ContractRecordSnapshotSlot> = {};
      for (const slot of activeMasterSlots) {
        const chosenId = (slotSelections[slot.id] || slot.defaultRecordId || '').trim();
        const recs = recordsByListCode[slot.listCode.toLowerCase()] || [];
        const rec = recs.find(r => r.id === chosenId);
        if (rec) {
          masterSlotRecords[slot.id] = {
            listCode: slot.listCode,
            label: slot.label,
            recordId: rec.id,
            title: rec.title,
            data: rec.data || {}
          };
        }
      }

      const resolvedChipValues = buildResolvedChipValuesMap(template.contentJson, resolveChipPreview);
      const issueRes = await fetch(`/api/contracts/records/${encodeURIComponent(targetId)}/issue`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...buildSavePayload(),
          masterSlotRecords,
          resolvedChipValues,
          issuedBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      const issued: ContractRecord = await issueRes.json().catch(() => ({} as any));
      if (!issueRes.ok) throw new Error((issued as any).error || 'Issue failed');

      invalidateRecordsCache();
      recordIdRef.current = issued.id;
      setStatus('ISSUED');
      setDocumentNumber(issued.documentNumber);
      setCustomSeq(issued.customSeq ?? null);
      setSnapshot(issued.snapshot || null);
      resetSaved({ nextState: 'saved' });
      setIssueConfirmOpen(false);
      setToast({ message: `Issued ${issued.documentNumber}.`, type: 'success' });
      if (!recordId || recordId !== issued.id) {
        skipNextRecordLoadRef.current = issued.id;
        onNavigateRecord(issued.id, true);
      }
      setDocTick(t => t + 1);
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to issue contract', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!currentRecordId) return;
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/records/${encodeURIComponent(currentRecordId)}/void`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          reason: voidReasonInput.trim(),
          voidedBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      const voided: ContractRecord = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error((voided as any).error || 'Void failed');

      invalidateRecordsCache();
      setStatus('VOID');
      setVoidReason(voided.voidReason || voidReasonInput.trim() || null);
      setVoidedAt(voided.voidedAt || new Date().toISOString());
      setVoidModalOpen(false);
      setVoidReasonInput('');
      setToast({ message: `Voided ${voided.documentNumber || title}.`, type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to void contract', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!currentRecordId) return;
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/records/${encodeURIComponent(currentRecordId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ deletedBy: currentUser?.full_name || currentUser?.username || null })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      invalidateRecordsCache();
      setDeleteConfirmOpen(false);
      resetSaved({ nextState: 'saved' });
      onClose();
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to delete contract', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadDocx = async () => {
    const srcKey = status === 'DRAFT' ? template?.sourceDocxKey : snapshot?.sourceDocxKey;
    const contentJson = status === 'DRAFT' ? template?.contentJson : snapshot?.contentJson;
    if (!srcKey || !contentJson) {
      setToast({ message: 'Original .docx binary is not attached; use Print to save PDF.', type: 'error' });
      return;
    }
    try {
      setDownloadingDocx(true);
      const res = await fetch(`/api/contracts/templates/docx-file?key=${encodeURIComponent(srcKey)}`);
      if (!res.ok) throw new Error('Original .docx file could not be loaded');
      const [buffer, { patchOriginalDocx }] = await Promise.all([
        res.arrayBuffer(),
        import('../../utils/docxPatchUtils')
      ]);
      const blob = await patchOriginalDocx({
        originalBuffer: buffer,
        contentJson,
        resolveChip: (attrs) => resolveChipPreview(attrs),
        standardFooter:
          standardizeContractFooter && footerTemplateId
            ? { templateId: footerTemplateId, version: footerTemplateVersion }
            : null
      });
      const baseName = (documentNumber || title || 'contract')
        .replace(/[^a-zA-Z0-9._-\u00C0-\u1EF9 ]/g, '_')
        .trim() || 'contract';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Download .docx failed', type: 'error' });
    } finally {
      setDownloadingDocx(false);
    }
  };

  const handleSaveInlineMasterRecord = async (payload: { id?: string; data: Record<string, string> }) => {
    if (!inlineDrawerTarget) return;
    const res = await fetch(
      `/api/master-data/lists/${encodeURIComponent(inlineDrawerTarget.list.id)}/records`,
      {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          data: payload.data,
          createdBy: currentUser?.full_name || currentUser?.username || null
        })
      }
    );
    const created: MasterRecord = await res.json().catch(() => ({} as any));
    if (!res.ok) throw new Error((created as any).error || 'Failed to create record');

    const nextRecords = [...allRecords, created];
    const nextMap: Record<string, MasterRecord[]> = { ...recordsByListCode };
    const createdListCode = inlineDrawerTarget.list.code.toLowerCase();
    nextMap[createdListCode] = [...(nextMap[createdListCode] || []), created];
    setAllRecords(nextRecords);
    setSlotSelections(prev =>
      cascadeDependentSlotSelections(
        inlineDrawerTarget.slotId,
        created.id,
        activeMasterSlots,
        prev,
        masterLists,
        nextMap
      )
    );
    markDirty();
    const savedSlotId = inlineDrawerTarget.slotId;
    setInlineDrawerTarget(null);
    setToast({ message: `Added "${created.title}".`, type: 'success' });
    if (activePopover?.target.kind === 'slot' && activePopover.target.slot.id === savedSlotId) {
      if (tabOrderKeys.length > 1) stepPopover(1);
      else setActivePopover(null);
    }
  };

  const handleAttemptClose = async () => {
    if (status === 'DRAFT' && (isDirty || saveState === 'saving' || saveState === 'error') && canCreate) {
      const ok = await flushBeforeAction({ silent: true });
      if (!ok) {
        setDiscardConfirmAction(() => () => onClose());
        return;
      }
    }
    onClose();
  };

  const handleNavigateMember = async (memberId: string) => {
    if (memberId === currentRecordId) return;
    if (status === 'DRAFT' && (isDirty || saveState === 'saving' || saveState === 'error') && canCreate) {
      const ok = await flushBeforeAction({ silent: true });
      if (!ok) {
        setDiscardConfirmAction(() => () => onNavigateRecord(memberId));
        return;
      }
    }
    onNavigateRecord(memberId);
  };

  const handleAddKitChild = async (childTemplateId: string) => {
    setAddKitMenuRect(null);
    const currentMember = familyMembers.find(m => m.id === currentRecordId);
    const isCurrentRoot = (template ? !template.parentTemplateId : true) && !currentMember?.parentRecordId;

    if (status === 'DRAFT' && canCreate) {
      const needsFlush =
        (isCurrentRoot && !recordIdRef.current) ||
        isDirtyRef.current ||
        saveState === 'error';
      if (needsFlush) {
        const ok = await flushBeforeAction({
          silent: true,
          force: isCurrentRoot && !recordIdRef.current
        });
        if (!ok && isCurrentRoot && !recordIdRef.current) {
          setToast({ message: 'Unable to save parent draft before adding document.', type: 'error' });
          return;
        }
        if (!ok && !isCurrentRoot) {
          const fallbackParentId =
            familyMembers.find(m => !m.parentRecordId)?.id ||
            (parentRecordId && parentRecordId !== '__external__' ? parentRecordId : null);
          if (fallbackParentId) {
            setDiscardConfirmAction(() => () => onCreateChildContract?.(childTemplateId, fallbackParentId));
          }
          return;
        }
      }
    }

    const rootMember = familyMembers.find(m => !m.parentRecordId);
    const targetParentId = isCurrentRoot
      ? recordIdRef.current
      : (rootMember?.id || (parentRecordId && parentRecordId !== '__external__' ? parentRecordId : null));
    if (!targetParentId) return;
    onCreateChildContract?.(childTemplateId, targetParentId);
  };

  const draftReadiness = useMemo(() => {
    if (status !== 'DRAFT' || !template) {
      return { valid: true, missingCount: 0, firstMissingRef: null as string | null };
    }
    const requireParent = Boolean(template.parentTemplateId && parentCandidateRecords.length > 0);
    const hasParent = Boolean(parentRecordId);
    const res = validateRequiredContractInputs(template, slotSelections, fieldValues, {
      requireParentContract: requireParent,
      hasParentSelection: hasParent,
      masterLists
    });
    const missingCount =
      (res.missingParent ? 1 : 0) + res.missingSlotIds.length + res.missingFieldKeys.length;
    const firstMissingRef = res.missingParent
      ? 'parent:contract'
      : res.missingSlotIds.length > 0
        ? `slot:${res.missingSlotIds[0]}`
        : res.missingFieldKeys.length > 0
          ? `field:${res.missingFieldKeys[0]}`
          : null;
    return { valid: res.valid, missingCount, firstMissingRef };
  }, [status, template, parentCandidateRecords.length, parentRecordId, slotSelections, fieldValues, masterLists]);

  const printMarginTop = Number(effectivePageSetup.marginTopMm) || 20;
  const printMarginRight = Number(effectivePageSetup.marginRightMm) || 20;
  const printMarginBottom = Number(effectivePageSetup.marginBottomMm) || 20;
  const printMarginLeft = Number(effectivePageSetup.marginLeftMm) || 20;

  // Inject authoritative @page margins & named pages at the end of document.head for native print pagination
  useEffect(() => {
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-contract-print-page', 'true');
    styleEl.textContent = `
      @media print {
        @page {
          size: A4 portrait;
          margin: ${printMarginTop}mm ${printMarginRight}mm ${printMarginBottom}mm ${printMarginLeft}mm;
        }
        @page contract-portrait {
          size: A4 portrait;
          margin: ${printMarginTop}mm ${printMarginRight}mm ${printMarginBottom}mm ${printMarginLeft}mm;
        }
        @page contract-landscape {
          size: A4 landscape;
          margin: ${printMarginTop}mm ${printMarginRight}mm ${printMarginBottom}mm ${printMarginLeft}mm;
        }
      }
    `;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [printMarginTop, printMarginRight, printMarginBottom, printMarginLeft]);

  const baseEditorFont = effectivePageSetup.fontFamily === 'serif'
    ? "'Times New Roman', Times, Georgia, serif"
    : "Arial, 'Be Vietnam Pro', sans-serif";
  const editorFontFamily = effectivePageSetup.defaultFontName
    ? `'${effectivePageSetup.defaultFontName}', ${baseEditorFont}`
    : baseEditorFont;

  const rootKitMember = familyMembers.find(m => !m.parentRecordId);
  const isChildWithoutSystemParent =
    Boolean(template?.parentTemplateId) && !rootKitMember && (!parentRecordId || parentRecordId === '__external__');
  const canAddKitChild = Boolean(
    canCreate && onCreateChildContract && status !== 'VOID' && kitChildTemplates.length > 0 && !isChildWithoutSystemParent
  );
  const showKitSwitcher = familyMembers.length > 1 || canAddKitChild;
  const expectedIssueNumber = manualDocumentNumber ? (documentNumber.trim() || previewAutoNumber) : previewAutoNumber;

  return (
    <div
      className="contract-filler-root"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'var(--neutral-bg)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      <style>{`
        @media print {
          html, body {
            height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          #root {
            height: auto !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .contract-filler-root {
            position: static !important;
            inset: auto !important;
            height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
            display: block !important;
          }
          .contract-filler-body {
            display: block !important;
            overflow: visible !important;
            height: auto !important;
          }
          .contract-filler-canvas-scroll {
            overflow: visible !important;
            padding: 0 !important;
            background: #ffffff !important;
            height: auto !important;
          }
        }
      `}</style>

      {/* Compact Top Header (52px) */}
      <header
        className="no-print"
        style={{
          height: '52px',
          background: '#ffffff',
          borderBottom: '1px solid var(--neutral-border)',
          padding: '0 1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0, flex: 1 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
            <button
              type="button"
              onClick={handleAttemptClose}
              title="Back to Documents"
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: '32px', height: '32px', borderRadius: '8px',
                border: 'none', background: 'transparent',
                color: 'var(--text-secondary)', cursor: 'pointer', padding: 0, margin: 0, flexShrink: 0
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <ArrowLeft size={17} />
            </button>

            {status === 'DRAFT' && canCreate && (
              <AutoSaveButton
                saveState={saveState}
                isDirty={isDirty}
                errorMessage={saveError}
                disabled={loading || saving || !template || (!currentRecordId && !isDirty)}
                onSave={() => { void handleManualSave(); }}
              />
            )}
          </div>

          {status === 'DRAFT' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
              {template?.templateId && (
                <span style={{ fontSize: '0.76rem', fontFamily: 'monospace', color: 'var(--text-muted)', flexShrink: 0 }}>
                  {template.templateId}
                </span>
              )}
              <input
                type="text"
                value={title}
                onChange={(e) => { setTitle(e.target.value); markDirty(); }}
                placeholder="Untitled Contract"
                size={Math.min(44, Math.max(16, (title || 'Untitled Contract').length + 2))}
                style={{
                  width: 'auto',
                  maxWidth: '380px',
                  fontSize: '0.93rem',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  border: '1px solid transparent',
                  borderRadius: '6px',
                  padding: '0.2rem 0.45rem',
                  background: 'transparent',
                  outline: 'none'
                }}
                onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--neutral-border)'; e.currentTarget.style.background = '#fff'; }}
                onBlur={(e) => { e.currentTarget.style.borderColor = 'transparent'; e.currentTarget.style.background = 'transparent'; }}
              />
              {saveState === 'saving' ? (
                <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  Saving...
                </span>
              ) : saveState === 'error' ? (
                <button
                  type="button"
                  onClick={() => { void handleManualSave(); }}
                  style={{
                    border: 'none', background: 'transparent', color: 'var(--danger)',
                    fontSize: '0.73rem', fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap',
                    padding: '0.15rem 0.35rem', margin: 0, borderRadius: '4px'
                  }}
                >
                  Save failed · Retry
                </button>
              ) : saveState === 'saved' && currentRecordId ? (
                <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', opacity: 0.85, whiteSpace: 'nowrap' }}>
                  Saved
                </span>
              ) : null}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
              {documentNumber && (
                <span style={{ fontFamily: 'monospace', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {documentNumber}
                </span>
              )}
              <span
                style={{
                  fontSize: '0.93rem', fontWeight: 600, color: 'var(--text-primary)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  textDecoration: status === 'VOID' ? 'line-through' : 'none',
                  opacity: status === 'VOID' ? 0.65 : 1
                }}
              >
                {title}
              </span>
            </div>
          )}
        </div>

        {/* Header Right Controls: 32px Segmented Lifecycle Stepper Tray + Fixed 32×32px Icon Cluster */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexShrink: 0 }}>
          <div className="lifecycle-stepper-tray">
            {status === 'DRAFT' ? (
              <>
                {draftReadiness.valid ? (
                  <span
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '0.26rem',
                      fontSize: '0.77rem', fontWeight: 500, color: 'var(--text-secondary)',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                    <span>Draft</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    title="Jump to required field"
                    onClick={() => draftReadiness.firstMissingRef && openFieldByNavKey(draftReadiness.firstMissingRef)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                      border: 'none', background: 'transparent', padding: '0 0.2rem',
                      height: '26px', margin: 0, borderRadius: '5px', cursor: 'pointer', whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.04)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: '7px', height: '7px', borderRadius: '50%',
                        border: '1.5px solid var(--warning)', background: 'transparent',
                        display: 'inline-block', flexShrink: 0
                      }}
                    />
                    <span style={{ fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)' }}>Draft</span>
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      · {draftReadiness.missingCount}
                    </span>
                  </button>
                )}

                <ChevronRight
                  size={12}
                  style={{
                    color: draftReadiness.valid ? 'var(--primary)' : 'var(--text-muted)',
                    opacity: draftReadiness.valid ? 0.8 : 0.45,
                    flexShrink: 0
                  }}
                />

                {canIssue ? (
                  <button
                    type="button"
                    onClick={handleAttemptIssue}
                    disabled={loading || saving}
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
                      cursor: loading || saving ? 'not-allowed' : 'pointer',
                      border: draftReadiness.valid
                        ? '1px solid transparent'
                        : '1px solid rgba(16, 163, 163, 0.28)',
                      background: draftReadiness.valid
                        ? 'var(--primary)'
                        : 'rgba(16, 163, 163, 0.10)',
                      color: draftReadiness.valid ? '#ffffff' : 'var(--primary)',
                      boxShadow: draftReadiness.valid ? '0 1px 2px rgba(15, 23, 42, 0.1)' : 'none',
                      transition: 'background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease'
                    }}
                  >
                    Issue
                  </button>
                ) : (
                  <span
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                      fontSize: '0.76rem', color: 'var(--text-muted)', whiteSpace: 'nowrap'
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: '7px', height: '7px', borderRadius: '50%',
                        border: '1.5px solid var(--text-muted)', opacity: 0.6,
                        display: 'inline-block', flexShrink: 0
                      }}
                    />
                    <span>Awaiting issue</span>
                  </span>
                )}

                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.4, flexShrink: 0 }} />

                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.26rem',
                    fontSize: '0.75rem', color: 'var(--text-muted)', opacity: 0.72, whiteSpace: 'nowrap'
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: '6px', height: '6px', borderRadius: '50%',
                      border: '1.5px solid var(--text-muted)', opacity: 0.55,
                      display: 'inline-block', flexShrink: 0
                    }}
                  />
                  <span>Export</span>
                </span>
              </>
            ) : status === 'ISSUED' ? (
              <>
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.24rem',
                    fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap'
                  }}
                >
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                  <span>Draft</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.45, flexShrink: 0 }} />
                <span
                  title={snapshot?.issuedAt ? `Issued ${snapshot.issuedAt.slice(0, 10)}` : 'Issued'}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.24rem',
                    fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap'
                  }}
                >
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
                  <span>Issued</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--primary)', opacity: 0.8, flexShrink: 0 }} />
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.28rem',
                    fontSize: '0.77rem', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap'
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: '6px', height: '6px', borderRadius: '50%',
                      background: 'var(--primary)', display: 'inline-block', flexShrink: 0
                    }}
                  />
                  <span>Export</span>
                </span>
              </>
            ) : (
              <>
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.24rem',
                    fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap'
                  }}
                >
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--text-muted)' }} />
                  <span>Draft</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.45, flexShrink: 0 }} />
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.24rem',
                    fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap'
                  }}
                >
                  <Check size={12} strokeWidth={2.5} style={{ color: 'var(--text-muted)' }} />
                  <span>Issued</span>
                </span>
                <ChevronRight size={12} style={{ color: 'var(--text-muted)', opacity: 0.45, flexShrink: 0 }} />
                <span
                  title={voidReason || undefined}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.28rem',
                    fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-muted)',
                    maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                  }}
                >
                  <Ban size={12} style={{ flexShrink: 0 }} />
                  <span>
                    Voided {voidedAt ? formatDateBySetting(voidedAt, dateFormat) : ''}
                    {voidReason ? ` · ${voidReason}` : ''}
                  </span>
                </span>
              </>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {status === 'DRAFT' && !loading && template && (
              <>
                <button
                  type="button"
                  className={`header-icon-btn ${leftRailOpen && !cleanPreview ? 'header-icon-btn--active' : ''}`}
                  title={leftRailOpen && !cleanPreview ? 'Hide navigator' : 'Show navigator'}
                  aria-label="Toggle navigator"
                  aria-pressed={leftRailOpen && !cleanPreview}
                  onClick={() => {
                    if (cleanPreview) {
                      setCleanPreview(false);
                      setLeftRailOpen(true);
                    } else {
                      setLeftRailOpen(prev => !prev);
                    }
                  }}
                >
                  <PanelLeft size={15} />
                </button>
                <button
                  type="button"
                  className={`header-icon-btn ${cleanPreview ? 'header-icon-btn--active' : ''}`}
                  title={cleanPreview ? 'Edit fields' : 'Preview'}
                  aria-label="Toggle clean preview"
                  aria-pressed={cleanPreview}
                  onClick={() => {
                    setCleanPreview(prev => {
                      const next = !prev;
                      if (next) {
                        setActivePopover(null);
                        setHighlightedChipKey(null);
                      }
                      return next;
                    });
                  }}
                >
                  <Eye size={15} />
                </button>
              </>
            )}

            <button
              type="button"
              className="header-icon-btn"
              title="Print"
              aria-label="Print"
              onClick={() => window.print()}
              disabled={loading}
            >
              <Printer size={15} />
            </button>

            <button
              type="button"
              className={status === 'ISSUED' ? 'header-icon-btn header-icon-btn--primary' : 'header-icon-btn'}
              title={downloadingDocx ? 'Exporting...' : 'Download'}
              aria-label="Download"
              onClick={handleDownloadDocx}
              disabled={loading || downloadingDocx}
            >
              <Download size={15} />
            </button>

            {status === 'ISSUED' && canIssue ? (
              <button
                type="button"
                className="header-icon-btn"
                title="Actions"
                aria-label="Actions"
                onClick={(e) => {
                  e.stopPropagation();
                  if (menuOpenRect) {
                    setMenuOpenRect(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  setMenuOpenRect({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
                }}
              >
                <MoreHorizontal size={16} />
              </button>
            ) : status === 'VOID' && canIssue ? (
              <button
                type="button"
                className="header-icon-btn header-icon-btn--danger"
                title="Delete"
                aria-label="Delete"
                onClick={() => setDeleteConfirmOpen(true)}
                disabled={loading || saving}
              >
                <Trash2 size={15} />
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* 36px Contract Kit Switcher Bar */}
      {showKitSwitcher && (
        <div
          className="no-print"
          style={{
            height: '36px',
            background: '#ffffff',
            borderBottom: '1px solid var(--neutral-border)',
            padding: '0 1.25rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.25rem',
            overflowX: 'auto',
            flexShrink: 0
          }}
        >
          {familyMembers.map(member => {
            const isCur = member.id === currentRecordId;
            const memberLabel = member.documentNumber || member.title;
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => handleNavigateMember(member.id)}
                style={{
                  height: '36px',
                  padding: '0 0.65rem',
                  border: 'none',
                  borderBottom: `2px solid ${isCur ? 'var(--text-primary)' : 'transparent'}`,
                  background: 'transparent',
                  color: isCur ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontSize: '0.8rem',
                  fontWeight: isCur ? 600 : 500,
                  cursor: isCur ? 'default' : 'pointer',
                  whiteSpace: 'nowrap',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  margin: 0,
                  flexShrink: 0
                }}
              >
                <span
                  title={memberLabel}
                  style={{ maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {memberLabel}
                </span>
                {member.status === 'DRAFT' && (
                  <span
                    title="Draft"
                    style={{
                      width: '6px', height: '6px', borderRadius: '50%',
                      border: '1.5px solid var(--warning)', display: 'inline-block', flexShrink: 0
                    }}
                  />
                )}
              </button>
            );
          })}

          {!currentRecordId && (
            <span
              style={{
                height: '36px',
                padding: '0 0.65rem',
                borderBottom: '2px solid var(--text-primary)',
                background: 'transparent',
                color: 'var(--text-primary)',
                fontSize: '0.8rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                flexShrink: 0
              }}
            >
              <span
                title={title || template?.name || 'Draft'}
                style={{ maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {title || template?.name || 'Draft'}
              </span>
              <span
                title="Draft"
                style={{
                  width: '6px', height: '6px', borderRadius: '50%',
                  border: '1.5px solid var(--warning)', display: 'inline-block', flexShrink: 0
                }}
              />
            </span>
          )}

          {canAddKitChild && (
            <button
              type="button"
              disabled={loading || saving}
              title={kitChildTemplates.length === 1 ? kitChildTemplates[0].name : 'Add document to kit'}
              onClick={(e) => {
                e.stopPropagation();
                if (kitChildTemplates.length === 1) {
                  void handleAddKitChild(kitChildTemplates[0].templateId);
                  return;
                }
                if (addKitMenuRect) {
                  setAddKitMenuRect(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                setAddKitMenuRect({ top: rect.bottom + 4, left: rect.left });
              }}
              style={{
                height: '26px',
                padding: '0 0.55rem',
                borderRadius: '6px',
                border: 'none',
                background: addKitMenuRect ? 'rgba(16, 163, 163, 0.12)' : 'transparent',
                color: 'var(--primary)',
                fontSize: '0.77rem',
                fontWeight: 600,
                cursor: loading || saving ? 'not-allowed' : 'pointer',
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.28rem',
                margin: 0
              }}
              onMouseEnter={(e) => { if (!addKitMenuRect) e.currentTarget.style.background = 'rgba(16, 163, 163, 0.08)'; }}
              onMouseLeave={(e) => { if (!addKitMenuRect) e.currentTarget.style.background = 'transparent'; }}
            >
              <Plus size={13} />
              <span>Add</span>
              {kitChildTemplates.length >= 2 && <ChevronDown size={11} />}
            </button>
          )}
        </div>
      )}

      {/* Main Split Body */}
      <div
        className="contract-filler-body"
        style={{
          flex: 1,
          display: 'flex',
          minHeight: 0,
          overflow: 'hidden'
        }}
      >
        {/* Slim 200px Fill Navigator (Hidden in Clean Preview / ISSUED / VOID or when collapsed) */}
        {status === 'DRAFT' && leftRailOpen && !cleanPreview && !loading && template && (
          <ContractFillNavigator
            items={navItems}
            activeNavKey={activePopover?.navKey || null}
            canDeleteDraft={Boolean(currentRecordId) && (canCreate || canIssue)}
            disabled={loading || saving}
            onSelectItem={(item, rect) => openFieldByNavKey(item.key, rect)}
            onDeleteDraft={() => setDeleteConfirmOpen(true)}
          />
        )}

        {/* Right Live A4 / Landscape Canvas (or Full-Canvas Snapshot Reader) */}
        <div
          className="contract-filler-canvas-scroll"
          style={{
            flex: 1,
            overflow: 'auto',
            padding: '1.75rem 1.25rem 3.5rem 1.25rem',
            minWidth: 0
          }}
        >
          {loading ? (
            <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
              Loading contract...
            </div>
          ) : (
            <div
              ref={sheetRef}
              className="contract-canvas-stage contract-print-canvas"
              data-edit-mode="false"
              style={{
                position: 'relative',
                width: 'max-content',
                minWidth: '100%',
                margin: '0 auto',
                fontFamily: editorFontFamily,
                fontSize: `${effectivePageSetup.fontSizePt}pt`,
                lineHeight: effectivePageSetup.lineHeight || 1.4,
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

      {/* Portal Actions Menu for ISSUED / VOID */}
      {menuOpenRect && ReactDOM.createPortal(
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: menuOpenRect.top,
            right: menuOpenRect.right,
            width: '176px',
            background: '#ffffff',
            border: '1px solid var(--neutral-border)',
            borderRadius: '8px',
            boxShadow: '0 8px 20px rgba(15, 23, 42, 0.1)',
            padding: '0.3rem',
            zIndex: 2400
          }}
        >
          {status === 'ISSUED' && canIssue && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMenuOpenRect(null);
                  setVoidReasonInput('');
                  setVoidModalOpen(true);
                }}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: '0.5rem',
                  padding: '0.45rem 0.6rem', border: 'none', borderRadius: '6px',
                  background: 'transparent', color: 'var(--text-primary)',
                  fontSize: '0.82rem', cursor: 'pointer', textAlign: 'left', margin: 0
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                <Ban size={14} />
                <span>Void</span>
              </button>
              <div style={{ height: '1px', background: 'var(--neutral-border)', margin: '0.25rem 0' }} />
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setMenuOpenRect(null);
              setDeleteConfirmOpen(true);
            }}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', gap: '0.5rem',
              padding: '0.45rem 0.6rem', border: 'none', borderRadius: '6px',
              background: 'transparent', color: 'var(--danger)',
              fontSize: '0.82rem', cursor: 'pointer', textAlign: 'left', margin: 0
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = '#fef2f2'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        </div>,
        document.body
      )}

      {/* Kit Add-Document Popover (Multi-Appendix) */}
      {addKitMenuRect && ReactDOM.createPortal(
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: `${addKitMenuRect.top}px`,
            left: `${Math.min(window.innerWidth - 280, Math.max(8, addKitMenuRect.left))}px`,
            background: '#ffffff',
            borderRadius: '8px',
            border: '1px solid var(--neutral-border)',
            boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.15)',
            minWidth: '240px',
            maxWidth: '340px',
            padding: '0.3rem',
            zIndex: 2500,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px'
          }}
        >
          {kitChildTemplates.map(ct => (
            <button
              key={ct.templateId}
              type="button"
              onClick={() => { void handleAddKitChild(ct.templateId); }}
              style={{
                display: 'flex', alignItems: 'center', gap: '0.55rem', width: '100%',
                padding: '0.48rem 0.65rem', border: 'none', borderRadius: '6px',
                background: 'transparent', color: 'var(--text-primary)', fontSize: '0.8rem',
                fontWeight: 500, textAlign: 'left', cursor: 'pointer', margin: 0
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#f8fafc'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ fontFamily: 'monospace', fontSize: '0.73rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                {ct.templateId}
              </span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {ct.name}
              </span>
            </button>
          ))}
        </div>,
        document.body
      )}

      {/* Canvas Inline Fill Popover */}
      {activePopover && status === 'DRAFT' && !cleanPreview && template && (
        <CanvasFieldPopover
          target={activePopover.target}
          navKey={activePopover.navKey}
          anchorRect={activePopover.anchorRect}
          suspendOutsideClose={Boolean(inlineDrawerTarget)}
          stepIndex={tabOrderKeys.indexOf(activePopover.navKey)}
          stepTotal={tabOrderKeys.length}
          documentNumber={documentNumber}
          manualDocumentNumber={manualDocumentNumber}
          previewAutoNumber={previewAutoNumber}
          numberingManualTokens={numberingManualTokens}
          supportsSeqOverride={usesSeqToken(template.numberingRule?.pattern)}
          autoNextSeq={nextPreviewSeq ?? template.numberingRule?.nextSeq ?? 1}
          customSeq={customSeq}
          documentDate={documentDate}
          onChangeDocumentNumber={(val, manual) => {
            setDocumentNumber(val);
            setManualDocumentNumber(manual);
            if (manual) setCustomSeq(null);
            markDirty();
          }}
          onChangeCustomSeq={(seq) => {
            setCustomSeq(seq);
            markDirty();
          }}
          onChangeDocumentDate={(val) => {
            setDocumentDate(val);
            markDirty();
          }}
          parentRecordId={parentRecordId}
          parentCandidateRecords={parentCandidateRecords}
          usesParentMetaFields={usesParentMetaFields}
          onSelectParentRecord={(id) => applyParentSelection(id, parentCandidateRecords, template)}
          activeMasterSlots={activeMasterSlots}
          slotSelections={slotSelections}
          masterLists={masterLists}
          recordsByListCode={recordsByListCode}
          canCreateMaster={canCreate || hasPermission('design_contracts')}
          onSelectSlotRecord={(slotId, recordId) => {
            const next = cascadeDependentSlotSelections(
              slotId,
              recordId,
              activeMasterSlots,
              slotSelections,
              masterLists,
              recordsByListCode
            );
            setSlotSelections(next);
            markDirty();
          }}
          onOpenNewMasterRecord={(slotId, list, initialValues) =>
            setInlineDrawerTarget({ slotId, list, initialValues })
          }
          fieldValues={fieldValues}
          onChangeFieldValue={(key, val) => {
            setFieldValues(prev => ({ ...prev, [key]: val }));
            markDirty();
          }}
          onStep={stepPopover}
          onJumpToNavKey={(nk) => openFieldByNavKey(nk)}
          onClose={() => {
            setActivePopover(null);
            setHighlightedChipKey(null);
          }}
        />
      )}

      {/* Inline MasterRecordDrawer (+ New Partner/Company/Signatory) */}
      <MasterRecordDrawer
        isOpen={Boolean(inlineDrawerTarget)}
        list={inlineDrawerTarget?.list || null}
        editingRecord={null}
        initialValues={inlineDrawerTarget?.initialValues}
        allRecordsByListCode={recordsByListCode}
        onClose={() => setInlineDrawerTarget(null)}
        onSave={handleSaveInlineMasterRecord}
      />

      {/* Issue Confirmation Modal */}
      <ConfirmModal
        isOpen={issueConfirmOpen}
        title="Issue contract?"
        message={
          <div>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.3rem', fontFamily: 'monospace' }}>
              {expectedIssueNumber}
            </div>
            <div>Issuing assigns the official number and freezes the contract snapshot. Issued contracts cannot be edited.</div>
          </div>
        }
        confirmText="Issue"
        cancelText="Cancel"
        variant="info"
        loading={saving}
        onConfirm={handleConfirmIssue}
        onCancel={() => !saving && setIssueConfirmOpen(false)}
      />

      {/* Void Confirmation Modal */}
      <ConfirmModal
        isOpen={voidModalOpen}
        title="Void contract?"
        message={
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            <div>The frozen snapshot stays archived for audit history.</div>
            <input
              type="text"
              value={voidReasonInput}
              onChange={(e) => setVoidReasonInput(e.target.value)}
              placeholder="Reason (optional)"
              style={{ fontSize: '0.84rem', padding: '0.45rem 0.6rem' }}
            />
          </div>
        }
        confirmText="Void"
        cancelText="Cancel"
        variant="warning"
        loading={saving}
        onConfirm={handleConfirmVoid}
        onCancel={() => !saving && setVoidModalOpen(false)}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={deleteConfirmOpen}
        title="Delete contract?"
        message={`"${title}" will be moved to Trash.`}
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => !saving && setDeleteConfirmOpen(false)}
      />

      {/* Unsaved Exit / Kit Navigation Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(discardConfirmAction) || navGuard.isBlocked}
        title="Unsaved draft"
        message="Leave without saving changes to this contract draft?"
        confirmText="Leave"
        cancelText="Stay"
        variant="warning"
        onConfirm={() => {
          if (discardConfirmAction) {
            const fn = discardConfirmAction;
            setDiscardConfirmAction(null);
            fn();
          } else {
            navGuard.proceed();
          }
        }}
        onCancel={() => {
          setDiscardConfirmAction(null);
          navGuard.reset();
        }}
      />

      {/* Subtle Floating Toast */}
      {toast && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            bottom: '22px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: toast.type === 'error' ? '#991b1b' : '#0f172a',
            color: '#ffffff',
            padding: '0.55rem 1rem',
            borderRadius: '8px',
            fontSize: '0.82rem',
            fontWeight: 500,
            zIndex: 2600,
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.18)'
          }}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
