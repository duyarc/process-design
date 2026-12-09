import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { Search, Hash, Calendar, Type, Database, ArrowLeft, Check, X } from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  ContractManualFieldType,
  ContractMasterSlot,
  MasterFieldDef,
  MasterList,
  MergeFieldSource,
  NumberingRule
} from '../../types';
import { formatDocumentNumber } from '../../utils/numberingUtils';
import { sortMasterListsSmart } from '../../utils/masterDataUtils';
import ContractFieldConfigControls from './ContractFieldConfigControls';
import {
  formatContractDate,
  generateUniqueContractKey,
  getContractFieldAliases,
  insertFormulaTokenAtCursor,
  rankMasterScopesByContext,
  scorePickerCandidate,
  validateFormulaExpression,
  type MasterScopeMeta
} from '../../utils/contractUtils';

const PICKER_FORMULA_OPERATORS = ['+', '-', '*', '/', '(', ')'];

export interface SmartPickerInsertPayload {
  source: MergeFieldSource;
  slotId?: string;
  fieldKey: string;
  label: string;
  ensureSlot?: { listCode: string; label: string };
  newField?: ContractFieldDef;
  newAutoField?: ContractAutoFieldDef;
}

interface SmartFieldPickerProps {
  isOpen: boolean;
  anchorRect: { top: number; left: number; bottom: number; right: number } | null;
  selectedText: string;
  immediateContext?: string;
  sectionContext?: string;
  nearestPrecedingScopeKey?: string | null;
  usedChipKeys?: Set<string>;
  masterLists: MasterList[];
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  numberingRule: NumberingRule;
  parentContract?: { templateId: string; name: string; numberingRule: NumberingRule } | null;
  onClose: () => void;
  onPick: (payload: SmartPickerInsertPayload) => void;
  onDeleteField?: (fieldId: string) => void;
  onDeleteAutoField?: (autoId: string) => void;
}

interface PickerItem {
  id: string;
  group: 'Auto Fields' | 'Master Data' | 'Fields';
  sourceKind?: MergeFieldSource;
  scopeKey: string;
  listCode?: string;
  slotId?: string;
  scopeLabel?: string;
  fieldKey: string;
  fieldLabel: string;
  aliases: string;
  isUsed: boolean;
  isDateField?: boolean;
  schemaIndex: number;
  title: string;
  subtitle?: string;
  onSelect: () => void;
  onDelete?: () => void;
}

interface ScoredPickerItem {
  item: PickerItem;
  score: number;
  contextScore: number;
}

/**
 * Floating command-palette popover for instant Vietnamese diacritic-insensitive search
 * across Auto Fields, Master Data lists, Fields, plus 1-step inline Field/Formula creation.
 */
export default function SmartFieldPicker({
  isOpen,
  anchorRect,
  selectedText,
  immediateContext = '',
  sectionContext = '',
  nearestPrecedingScopeKey = null,
  usedChipKeys,
  masterLists,
  masterSlots,
  fields,
  autoFields,
  numberingRule,
  parentContract = null,
  onClose,
  onPick,
  onDeleteField,
  onDeleteAutoField
}: SmartFieldPickerProps) {
  const [query, setQuery] = useState('');
  const [activeScope, setActiveScope] = useState<string>('fields');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [mode, setMode] = useState<'search' | 'create-field' | 'create-formula' | 'create-words'>('search');

  // Sticky session scope & per-table slot memory preserved across openings
  const lastUsedScopeRef = useRef<{ scopeKey: string; listCode?: string } | null>(null);
  const lastUsedSlotByListRef = useRef<Record<string, string>>({});
  const prevOpenContextKeyRef = useRef<string | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);

  // Inline Field creation state
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<ContractManualFieldType>('text');
  const [newDefaultVal, setNewDefaultVal] = useState('');
  const [newDefaultToday, setNewDefaultToday] = useState(false);
  const [newRequired, setNewRequired] = useState(false);
  const [newOptionsText, setNewOptionsText] = useState('');

  // Inline Formula creation state
  const [formulaLabel, setFormulaLabel] = useState('');
  const [formulaExpr, setFormulaExpr] = useState('');

  // Inline Currency Words creation state
  const [wordsLabel, setWordsLabel] = useState('Amount in Words');
  const [wordsSourceKey, setWordsSourceKey] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);
  const formulaExprRef = useRef<HTMLInputElement | null>(null);

  const orderedMasterLists = useMemo(() => sortMasterListsSmart(masterLists), [masterLists]);

  const rawScopes = useMemo<MasterScopeMeta[]>(() => {
    return orderedMasterLists.map(list => {
      const code = list.code.toLowerCase();
      return {
        key: `list:${code}`,
        code,
        label: list.name,
        isExistingSlot: false
      };
    });
  }, [orderedMasterLists]);

  const tableNearestScopeKey = useMemo(() => {
    if (!nearestPrecedingScopeKey) return null;
    if (nearestPrecedingScopeKey.startsWith('slot:')) {
      const slot = masterSlots.find(s => s.id === nearestPrecedingScopeKey.slice(5));
      return slot ? `list:${slot.listCode.toLowerCase()}` : null;
    }
    return nearestPrecedingScopeKey;
  }, [nearestPrecedingScopeKey, masterSlots]);

  const targetSlotByListCode = useMemo(() => {
    const map = new Map<string, ContractMasterSlot>();
    const nearSlot = nearestPrecedingScopeKey?.startsWith('slot:')
      ? masterSlots.find(s => s.id === nearestPrecedingScopeKey.slice(5)) || null
      : null;

    for (const scope of rawScopes) {
      const slotsForList = masterSlots.filter(s => s.listCode.toLowerCase() === scope.code);
      if (slotsForList.length === 0) continue;
      if (slotsForList.length === 1) {
        map.set(scope.code, slotsForList[0]);
        continue;
      }

      if (nearSlot) {
        const directMatch = slotsForList.find(s => s.id === nearSlot.id);
        if (directMatch) {
          map.set(scope.code, directMatch);
          continue;
        }
        const childLinkedMatch = slotsForList.find(s => s.parentSlotId === nearSlot.id);
        if (childLinkedMatch) {
          map.set(scope.code, childLinkedMatch);
          continue;
        }
        if (nearSlot.roleScope && nearSlot.roleScope !== 'all') {
          const sameScopeMatch = slotsForList.find(s => s.roleScope === nearSlot.roleScope);
          if (sameScopeMatch) {
            map.set(scope.code, sameScopeMatch);
            continue;
          }
        }
      }

      const rememberedId = lastUsedSlotByListRef.current[scope.code];
      const rememberedSlot = rememberedId ? slotsForList.find(s => s.id === rememberedId) : undefined;
      if (rememberedSlot) {
        map.set(scope.code, rememberedSlot);
        continue;
      }

      const slotScopes: MasterScopeMeta[] = slotsForList.map(s => ({
        key: `slot:${s.id}`,
        code: scope.code,
        label: s.label,
        isExistingSlot: true
      }));
      const { rankedScopes: rankedSlots } = rankMasterScopesByContext({
        sectionContext,
        nearestPrecedingScopeKey: null,
        lastUsedScopeKey: null,
        scopes: slotScopes
      });
      const bestKey = rankedSlots[0]?.key;
      const bestSlot = bestKey ? slotsForList.find(s => `slot:${s.id}` === bestKey) : undefined;
      map.set(scope.code, bestSlot || slotsForList[0]);
    }

    return map;
  }, [rawScopes, masterSlots, nearestPrecedingScopeKey, sectionContext]);

  const effectiveLastUsedScopeKey = useMemo(() => {
    const saved = lastUsedScopeRef.current;
    if (!saved) return null;
    if (rawScopes.some(s => s.key === saved.scopeKey)) return saved.scopeKey;
    if (saved.listCode) {
      const match = rawScopes.find(s => s.code === saved.listCode);
      if (match) return match.key;
    }
    return null;
  }, [rawScopes]);

  const { rankedScopes, preferredScopeKey } = useMemo(() => {
    return rankMasterScopesByContext({
      sectionContext,
      nearestPrecedingScopeKey: tableNearestScopeKey,
      lastUsedScopeKey: effectiveLastUsedScopeKey,
      scopes: rawScopes
    });
  }, [sectionContext, tableNearestScopeKey, effectiveLastUsedScopeKey, rawScopes]);

  const allItems = useMemo<PickerItem[]>(() => {
    const items: PickerItem[] = [];
    const checkUsed = (key: string, altKey?: string) =>
      Boolean(usedChipKeys && (usedChipKeys.has(key) || (altKey && usedChipKeys.has(altKey))));

    // 1. Master Data first, fixed table tabs bound dynamically to the best matching slot
    const listsByCode = new Map(masterLists.map(l => [l.code.toLowerCase(), l]));

    for (const scope of rankedScopes) {
      const list = listsByCode.get(scope.code);
      if (!list) continue;
      const targetSlot = targetSlotByListCode.get(scope.code) || null;
      if (targetSlot) {
        (list.fields as MasterFieldDef[]).forEach((f, fIdx) => {
          items.push({
            id: `slot_${targetSlot.id}_${f.key}`,
            group: 'Master Data',
            scopeKey: scope.key,
            listCode: scope.code,
            slotId: targetSlot.id,
            scopeLabel: targetSlot.label,
            fieldKey: f.key,
            fieldLabel: f.label,
            aliases: getContractFieldAliases(f.key, f.label),
            isUsed: checkUsed(`master:${targetSlot.id}:${f.key}`),
            isDateField: f.type === 'date',
            schemaIndex: fIdx,
            title: `${targetSlot.label} · ${f.label}`,
            onSelect: () => {
              onPick({
                source: 'master',
                slotId: targetSlot.id,
                fieldKey: f.key,
                label: `${targetSlot.label} · ${f.label}`
              });
            }
          });
        });
      } else {
        (list.fields as MasterFieldDef[]).forEach((f, fIdx) => {
          items.push({
            id: `list_${list.code}_${f.key}`,
            group: 'Master Data',
            scopeKey: scope.key,
            listCode: scope.code,
            scopeLabel: list.name,
            fieldKey: f.key,
            fieldLabel: f.label,
            aliases: getContractFieldAliases(f.key, f.label),
            isUsed: checkUsed(`master_list:${scope.code}:${f.key}`),
            isDateField: f.type === 'date',
            schemaIndex: fIdx,
            title: `${list.name} · ${f.label}`,
            onSelect: () => {
              onPick({
                source: 'master',
                fieldKey: f.key,
                label: `${list.name} · ${f.label}`,
                ensureSlot: { listCode: list.code, label: list.name }
              });
            }
          });
        });
      }
    }

    // 2. Auto Fields
    const docNumAuto = autoFields.find(a => a.kind === 'auto_number');
    const docNumKey = docNumAuto?.key || 'document_number';
    const docNumLabel = docNumAuto?.label || 'Document Number';
    const refNow = new Date();
    const todayIso = `${refNow.getFullYear()}-${String(refNow.getMonth() + 1).padStart(2, '0')}-${String(refNow.getDate()).padStart(2, '0')}`;
    const docNumPreview = formatDocumentNumber(numberingRule, undefined, refNow);
    items.push({
      id: 'auto_doc_number',
      group: 'Auto Fields',
      sourceKind: 'auto_number',
      scopeKey: 'fields',
      fieldKey: docNumKey,
      fieldLabel: docNumLabel,
      aliases: getContractFieldAliases(docNumKey, docNumLabel),
      isUsed: checkUsed(`auto_number::${docNumKey}`),
      schemaIndex: 0,
      title: docNumLabel,
      subtitle: docNumPreview,
      onSelect: () => {
        const target = docNumAuto || {
          id: 'af_doc_num',
          key: 'document_number',
          label: 'Document Number',
          kind: 'auto_number' as const
        };
        onPick({
          source: 'auto_number',
          fieldKey: target.key,
          label: target.label,
          newAutoField: docNumAuto ? undefined : target
        });
      }
    });

    const docDateAuto = autoFields.find(a => a.kind === 'auto_date');
    const docDateKey = docDateAuto?.key || 'document_date';
    const docDateLabel = docDateAuto?.label || 'Document Date';
    items.push({
      id: 'auto_doc_date',
      group: 'Auto Fields',
      sourceKind: 'auto_date',
      scopeKey: 'fields',
      fieldKey: docDateKey,
      fieldLabel: docDateLabel,
      aliases: getContractFieldAliases(docDateKey, docDateLabel),
      isUsed: checkUsed(`auto_date::${docDateKey}`),
      schemaIndex: 1,
      title: docDateLabel,
      subtitle: formatContractDate(todayIso, 'dd/mm/yyyy'),
      onSelect: () => {
        const target = docDateAuto || {
          id: 'af_doc_date',
          key: 'document_date',
          label: 'Document Date',
          kind: 'auto_date' as const
        };
        onPick({
          source: 'auto_date',
          fieldKey: target.key,
          label: target.label,
          newAutoField: docDateAuto ? undefined : target
        });
      }
    });

    const expiryDef = fields.find(f => f.key === 'expiry_date');
    const expiryKey = expiryDef?.key || 'expiry_date';
    const expiryLabel = expiryDef?.label || 'Expiry Date';
    items.push({
      id: 'field_builtin_expiry_date',
      group: 'Fields',
      sourceKind: 'field',
      scopeKey: 'fields',
      fieldKey: expiryKey,
      fieldLabel: expiryLabel,
      aliases: getContractFieldAliases(expiryKey, expiryLabel),
      isUsed: checkUsed(`field::${expiryKey}`),
      isDateField: true,
      schemaIndex: 2,
      title: expiryLabel,
      onSelect: () => {
        const target: ContractFieldDef = expiryDef || {
          id: 'cf_expiry_date',
          key: 'expiry_date',
          label: 'Expiry Date',
          type: 'date',
          required: false
        };
        onPick({
          source: 'field',
          fieldKey: target.key,
          label: target.label,
          newField: expiryDef ? undefined : target
        });
      }
    });

    if (parentContract) {
      const pNumDef = fields.find(f => f.key === 'parent_document_number');
      const pNumKey = pNumDef?.key || 'parent_document_number';
      const pNumLabel = pNumDef?.label || 'Parent Contract Number';
      items.push({
        id: 'field_builtin_parent_doc_number',
        group: 'Fields',
        sourceKind: 'field',
        scopeKey: 'fields',
        fieldKey: pNumKey,
        fieldLabel: pNumLabel,
        aliases: getContractFieldAliases(pNumKey, pNumLabel),
        isUsed: checkUsed(`field::${pNumKey}`),
        schemaIndex: 3,
        title: pNumLabel,
        subtitle: formatDocumentNumber(parentContract.numberingRule, undefined, refNow),
        onSelect: () => {
          const target: ContractFieldDef = pNumDef || {
            id: 'cf_parent_doc_num',
            key: 'parent_document_number',
            label: 'Parent Contract Number',
            type: 'text',
            required: false
          };
          onPick({
            source: 'field',
            fieldKey: target.key,
            label: target.label,
            newField: pNumDef ? undefined : target
          });
        }
      });

      const pDateDef = fields.find(f => f.key === 'parent_document_date');
      const pDateKey = pDateDef?.key || 'parent_document_date';
      const pDateLabel = pDateDef?.label || 'Parent Contract Date';
      items.push({
        id: 'field_builtin_parent_doc_date',
        group: 'Fields',
        sourceKind: 'field',
        scopeKey: 'fields',
        fieldKey: pDateKey,
        fieldLabel: pDateLabel,
        aliases: getContractFieldAliases(pDateKey, pDateLabel),
        isUsed: checkUsed(`field::${pDateKey}`),
        schemaIndex: 4,
        title: pDateLabel,
        subtitle: formatContractDate(todayIso, 'dd/mm/yyyy'),
        onSelect: () => {
          const target: ContractFieldDef = pDateDef || {
            id: 'cf_parent_doc_date',
            key: 'parent_document_date',
            label: 'Parent Contract Date',
            type: 'date',
            required: false
          };
          onPick({
            source: 'field',
            fieldKey: target.key,
            label: target.label,
            newField: pDateDef ? undefined : target
          });
        }
      });
    }

    autoFields
      .filter(af => af.kind !== 'auto_number' && af.kind !== 'auto_date')
      .forEach((af, idx) => {
        const src: MergeFieldSource = af.kind === 'formula' ? 'formula' : 'currency_words';
        const used = checkUsed(`${src}::${af.key}`);
        items.push({
          id: `auto_${af.id}`,
          group: 'Auto Fields',
          sourceKind: src,
          scopeKey: 'fields',
          fieldKey: af.key,
          fieldLabel: af.label,
          aliases: `${getContractFieldAliases(af.key, af.label)}|${getContractFieldAliases(af.kind, af.label)}`,
          isUsed: used,
          schemaIndex: idx + 5,
          title: af.label,
          subtitle: af.kind === 'formula' ? `= ${af.expression || ''}` : `Words (${af.sourceKey || '—'})`,
          onSelect: () => {
            onPick({
              source: src,
              fieldKey: af.key,
              label: af.label
            });
          },
          ...(!used && onDeleteAutoField ? { onDelete: () => onDeleteAutoField(af.id) } : {})
        });
      });

    // 3. Manual Fields (excluding built-in keys already surfaced above)
    fields
      .filter(
        f =>
          f.key !== 'expiry_date' &&
          (!parentContract || (f.key !== 'parent_document_number' && f.key !== 'parent_document_date'))
      )
      .forEach((f, idx) => {
      const used = checkUsed(`field::${f.key}`);
      items.push({
        id: `field_${f.id}`,
        group: 'Fields',
        scopeKey: 'fields',
        fieldKey: f.key,
        fieldLabel: f.label,
        aliases: getContractFieldAliases(f.key, f.label),
        isUsed: used,
        isDateField: f.type === 'date',
        schemaIndex: 100 + idx,
        title: f.label,
        onSelect: () => {
          onPick({
            source: 'field',
            fieldKey: f.key,
            label: f.label
          });
        },
        ...(!used && onDeleteField ? { onDelete: () => onDeleteField(f.id) } : {})
      });
    });

    return items;
  }, [masterLists, targetSlotByListCode, rankedScopes, fields, autoFields, numberingRule, parentContract, usedChipKeys, onPick, onDeleteField, onDeleteAutoField]);

  // Compute the highest-probability scope for the current placeholder/cursor context
  const bestOpenScope = useMemo(() => {
    let bestFieldCtx = 0;
    let bestMasterCtx = 0;
    let bestMasterScope: string | null = null;

    for (const item of allItems) {
      const res = scorePickerCandidate({
        fieldKey: item.fieldKey,
        fieldLabel: item.fieldLabel,
        scopeKey: item.scopeKey,
        scopeLabel: item.scopeLabel,
        aliases: item.aliases,
        isUsed: item.isUsed,
        selectedText,
        immediateContext,
        query: '',
        preferredScopeKey
      });
      if (item.scopeKey === 'fields') {
        if (res.contextScore > bestFieldCtx) bestFieldCtx = res.contextScore;
      } else if (res.contextScore > bestMasterCtx) {
        bestMasterCtx = res.contextScore;
        bestMasterScope = item.scopeKey;
      }
    }

    if (bestFieldCtx >= 90 && bestFieldCtx > bestMasterCtx) return 'fields';
    if (preferredScopeKey) return preferredScopeKey;
    if (bestMasterCtx >= 80 && bestMasterScope) return bestMasterScope;
    return rankedScopes[0]?.key || 'fields';
  }, [allItems, selectedText, immediateContext, preferredScopeKey, rankedScopes]);

  const openContextKey = isOpen
    ? `${selectedText}||${immediateContext}||${nearestPrecedingScopeKey || ''}||${bestOpenScope}`
    : null;

  useEffect(() => {
    if (!isOpen) {
      prevOpenContextKeyRef.current = null;
      return;
    }
    if (prevOpenContextKeyRef.current !== openContextKey) {
      prevOpenContextKeyRef.current = openContextKey;
      setQuery('');
      setMode('search');
      setActiveScope(bestOpenScope);

      const cleanSelected = selectedText.replace(/^\[+|\]+$/g, '').trim();
      setNewLabel(cleanSelected);
      setNewType('text');
      setNewDefaultVal('');
      setNewDefaultToday(false);
      setNewRequired(false);
      setNewOptionsText('');
      setFormulaLabel(cleanSelected || 'Calculated Amount');
      setFormulaExpr('');
      setWordsLabel('Amount in Words');

      const numericSources = [
        ...fields.filter(f => f.type === 'currency' || f.type === 'number').map(f => f.key),
        ...autoFields.filter(a => a.kind === 'formula').map(a => a.key)
      ];
      setWordsSourceKey(numericSources[0] || '');

      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen, openContextKey, bestOpenScope, selectedText, fields, autoFields]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mode !== 'search') {
          setMode('search');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, mode, onClose]);

  const { visibleItems, promotedId } = useMemo(() => {
    const trimmedQuery = query.trim();
    const targetPreferredScope = activeScope !== 'fields' ? activeScope : preferredScopeKey;

    if (trimmedQuery) {
      const scored: ScoredPickerItem[] = [];
      for (const item of allItems) {
        const res = scorePickerCandidate({
          fieldKey: item.fieldKey,
          fieldLabel: item.fieldLabel,
          scopeKey: item.scopeKey,
          scopeLabel: item.scopeLabel,
          aliases: item.aliases,
          isUsed: item.isUsed,
          selectedText,
          immediateContext,
          query: trimmedQuery,
          preferredScopeKey: targetPreferredScope
        });
        if (res.matched) scored.push({ item, score: res.score, contextScore: res.contextScore });
      }
      const scopeOrderMap = new Map(rankedScopes.map((s, idx) => [s.key, idx]));
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const orderA = scopeOrderMap.get(a.item.scopeKey) ?? 999;
        const orderB = scopeOrderMap.get(b.item.scopeKey) ?? 999;
        if (orderA !== orderB) return orderA - orderB;
        return a.item.schemaIndex - b.item.schemaIndex;
      });
      return { visibleItems: scored.slice(0, 30).map(s => s.item), promotedId: null as string | null };
    }

    // Promote only the single strongest context match to the top for 1-click mouse flow;
    // keep all remaining fields in fixed original schema order.
    const scoped = allItems.filter(it => it.scopeKey === activeScope);

    let topIdx = -1;
    let topCtx = 0;
    scoped.forEach((item, idx) => {
      const res = scorePickerCandidate({
        fieldKey: item.fieldKey,
        fieldLabel: item.fieldLabel,
        scopeKey: item.scopeKey,
        scopeLabel: item.scopeLabel,
        aliases: item.aliases,
        isUsed: item.isUsed,
        selectedText,
        immediateContext,
        query: '',
        preferredScopeKey: targetPreferredScope
      });
      if (res.contextScore >= 70 && res.contextScore > topCtx) {
        topCtx = res.contextScore;
        topIdx = idx;
      }
    });

    if (topIdx > 0) {
      const topItem = scoped[topIdx];
      return {
        visibleItems: [topItem, ...scoped.slice(0, topIdx), ...scoped.slice(topIdx + 1)],
        promotedId: topItem.id
      };
    }

    return {
      visibleItems: scoped,
      promotedId: topIdx === 0 && scoped[0] ? scoped[0].id : null
    };
  }, [allItems, query, activeScope, preferredScopeKey, selectedText, immediateContext, rankedScopes]);

  useEffect(() => {
    if (!isOpen) return;
    setHoveredId(null);
    if (listScrollRef.current) {
      listScrollRef.current.scrollTop = 0;
    }
  }, [query, activeScope, isOpen]);

  const handlePickItem = useCallback((item: PickerItem) => {
    if (item.group === 'Master Data') {
      lastUsedScopeRef.current = { scopeKey: item.scopeKey, listCode: item.listCode };
      if (item.listCode && item.slotId) {
        lastUsedSlotByListRef.current[item.listCode] = item.slotId;
      }
    }
    item.onSelect();
  }, []);

  const promotedItem = promotedId ? (visibleItems.find(it => it.id === promotedId) || null) : null;
  const quickAcceptItem = promotedItem || visibleItems[0] || null;

  useEffect(() => {
    if (!isOpen || mode !== 'search') return;
    const handleQuickAccept = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
      const isTabAccept = e.key === 'Tab' && !e.shiftKey;
      const isEnterAccept = e.key === 'Enter';
      const isSpaceAccept = (e.key === ' ' || e.code === 'Space') && query.length === 0;
      if ((isTabAccept || isEnterAccept || isSpaceAccept) && quickAcceptItem) {
        e.preventDefault();
        e.stopPropagation();
        handlePickItem(quickAcceptItem);
      }
    };
    window.addEventListener('keydown', handleQuickAccept);
    return () => window.removeEventListener('keydown', handleQuickAccept);
  }, [isOpen, mode, query, quickAcceptItem, handlePickItem]);

  if (!isOpen || !anchorRect) return null;

  const pickerWidth = 360;
  const maxTop = Math.max(16, window.innerHeight - 400);
  const top = Math.min(anchorRect.bottom + 8, maxTop);
  const left = Math.max(12, Math.min(anchorRect.left, window.innerWidth - pickerWidth - 12));

  const handleCreateFieldSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = newLabel.trim() || query.trim() || 'New Field';
    const key = generateUniqueContractKey(cleanLabel, [
      ...fields.map(f => f.key),
      ...autoFields.map(a => a.key)
    ]);
    const fieldDef: ContractFieldDef = {
      id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      key,
      label: cleanLabel,
      type: newType,
      required: newRequired,
      defaultValue: newDefaultVal.trim() || undefined,
      defaultToday: newType === 'date' ? newDefaultToday : undefined,
      options: newType === 'select'
        ? newOptionsText.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
    };
    onPick({
      source: 'field',
      fieldKey: fieldDef.key,
      label: fieldDef.label,
      newField: fieldDef
    });
  };

  const handleInsertFormulaToken = (token: string) => {
    const input = formulaExprRef.current;
    const next = insertFormulaTokenAtCursor(
      formulaExpr,
      token,
      input?.selectionStart ?? null,
      input?.selectionEnd ?? null
    );
    setFormulaExpr(next.value);
    requestAnimationFrame(() => {
      if (formulaExprRef.current) {
        formulaExprRef.current.focus();
        formulaExprRef.current.setSelectionRange(next.cursorPos, next.cursorPos);
      }
    });
  };

  const handleCreateFormulaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const formulaError = validateFormulaExpression(formulaExpr, numericVariables.map(v => v.key));
    if (formulaError) return;
    const cleanLabel = formulaLabel.trim() || 'Calculated Value';
    const key = generateUniqueContractKey(cleanLabel, [
      ...fields.map(f => f.key),
      ...autoFields.map(a => a.key)
    ]);
    const autoDef: ContractAutoFieldDef = {
      id: `af_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      key,
      label: cleanLabel,
      kind: 'formula',
      expression: formulaExpr.trim() || '0'
    };
    onPick({
      source: 'formula',
      fieldKey: autoDef.key,
      label: autoDef.label,
      newAutoField: autoDef
    });
  };

  const handleCreateWordsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = wordsLabel.trim() || 'Amount in Words';
    const key = generateUniqueContractKey(cleanLabel, [
      ...fields.map(f => f.key),
      ...autoFields.map(a => a.key)
    ]);
    const autoDef: ContractAutoFieldDef = {
      id: `af_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      key,
      label: cleanLabel,
      kind: 'currency_words',
      sourceKey: wordsSourceKey || undefined
    };
    onPick({
      source: 'currency_words',
      fieldKey: autoDef.key,
      label: autoDef.label,
      newAutoField: autoDef
    });
  };

  const quickLabelSuggestion =
    query.trim() || selectedText.replace(/^\[+|\]+$/g, '').trim() || 'New Field';

  const numericVariables = [
    ...fields.filter(f => f.type === 'number' || f.type === 'currency'),
    ...autoFields.filter(a => a.kind === 'formula')
  ];

  const isSearching = query.trim().length > 0;
  const isEntityScope = !isSearching && activeScope !== 'fields';

  const renderPickerRow = (item: PickerItem) => {
    const isHovered = hoveredId === item.id;
    const isQuickTarget = Boolean(
      quickAcceptItem &&
      item.id === quickAcceptItem.id &&
      (Boolean(promotedId) || isSearching)
    );
    return (
      <div
        key={item.id}
        onMouseEnter={() => setHoveredId(item.id)}
        onMouseLeave={() => setHoveredId(prev => (prev === item.id ? null : prev))}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: '0.25rem',
          borderRadius: '6px',
          background: isHovered || isQuickTarget ? 'var(--neutral-bg)' : 'transparent'
        }}
      >
        <button
          type="button"
          onClick={() => handlePickItem(item)}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            padding: '0.42rem 0.55rem',
            border: 'none',
            borderRadius: '6px',
            background: 'transparent',
            color: 'var(--text-primary)',
            fontSize: '0.82rem',
            textAlign: 'left',
            cursor: 'pointer',
            margin: 0
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: isQuickTarget ? 600 : 400 }}>
            {!isEntityScope && (
              item.sourceKind === 'auto_date' ? (
                <Calendar size={13} style={{ color: '#d97706', flexShrink: 0 }} />
              ) : item.group === 'Auto Fields' ? (
                <Hash size={13} style={{ color: '#d97706', flexShrink: 0 }} />
              ) : item.group === 'Master Data' ? (
                <Database size={13} style={{ color: '#4f46e5', flexShrink: 0 }} />
              ) : item.isDateField ? (
                <Calendar size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
              ) : (
                <Type size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
              )
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isEntityScope ? item.fieldLabel : item.title}
            </span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
            {item.isUsed && (
              <Check size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-label="Already used" />
            )}
            {item.subtitle && (
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', maxWidth: '115px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.subtitle}
              </span>
            )}
            {isQuickTarget && (
              <kbd
                title="Tab, Space, or Enter"
                style={{
                  fontSize: '0.66rem',
                  fontFamily: 'monospace',
                  color: 'var(--text-muted)',
                  background: '#ffffff',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '4px',
                  padding: '1px 5px',
                  lineHeight: 1.3,
                  flexShrink: 0
                }}
              >
                Tab
              </kbd>
            )}
          </span>
        </button>
        {item.onDelete && isHovered && (
          <button
            type="button"
            title="Delete"
            aria-label="Delete"
            onClick={(e) => {
              e.stopPropagation();
              item.onDelete!();
            }}
            style={{
              background: 'transparent',
              border: 'none',
              padding: '0.25rem 0.4rem 0.25rem 0.15rem',
              margin: 0,
              cursor: 'pointer',
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              flexShrink: 0
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
          >
            <X size={12} />
          </button>
        )}
      </div>
    );
  };

  return ReactDOM.createPortal(
    <>
      <div
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
      />
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${pickerWidth}px`,
          background: 'var(--neutral-card)',
          borderRadius: '10px',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 16px 36px -6px rgba(15, 23, 42, 0.18)',
          zIndex: 9999,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {mode === 'search' ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.75rem', borderBottom: '1px solid var(--neutral-border)' }}>
              <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                placeholder="Search fields..."
                onChange={(e) => setQuery(e.target.value)}
                style={{
                  border: 'none',
                  outline: 'none',
                  boxShadow: 'none',
                  padding: 0,
                  margin: 0,
                  fontSize: '0.84rem',
                  width: '100%',
                  background: 'transparent'
                }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => { setQuery(''); inputRef.current?.focus(); }}
                  aria-label="Clear search"
                  style={{
                    border: 'none', background: 'transparent', color: 'var(--text-muted)',
                    cursor: 'pointer', padding: '0 2px', fontSize: '0.9rem', lineHeight: 1, margin: 0
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {/* Scoped Entity Bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.15rem',
                padding: '0 0.55rem',
                borderBottom: '1px solid var(--neutral-border)',
                overflowX: 'auto',
                scrollbarWidth: 'none'
              }}
            >
              {[
                ...rankedScopes.map(s => ({ key: s.key, label: s.label })),
                { key: 'fields', label: 'Fields' }
              ].map(tab => {
                const isSelected = !isSearching && activeScope === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      if (isSearching) setQuery('');
                      setActiveScope(tab.key);
                      inputRef.current?.focus();
                    }}
                    style={{
                      padding: '0.42rem 0.5rem',
                      border: 'none',
                      borderBottom: `2px solid ${isSelected ? 'var(--text-primary)' : 'transparent'}`,
                      background: 'transparent',
                      color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontSize: '0.75rem',
                      fontWeight: isSelected ? 600 : 500,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      margin: 0,
                      flexShrink: 0
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div ref={listScrollRef} style={{ maxHeight: '260px', overflowY: 'auto', padding: '0.35rem' }}>
              {visibleItems.length === 0 ? (
                <div style={{ padding: '0.85rem', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  No matching fields. Create one below.
                </div>
              ) : (
                visibleItems.map((item) => renderPickerRow(item))
              )}
            </div>

            {/* Bottom 1-Row Quick-Create Footer */}
            <div style={{ borderTop: '1px solid var(--neutral-border)', background: '#fafbfc', padding: '0.28rem 0.4rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
              {isSearching && visibleItems.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setNewLabel(quickLabelSuggestion);
                    setMode('create-field');
                  }}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    height: '28px', padding: '0 0.5rem', border: 'none', borderRadius: '6px',
                    background: 'transparent', color: 'var(--primary)', fontSize: '0.78rem',
                    fontWeight: 600, cursor: 'pointer', margin: 0
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#f0fdfa'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    + Create &ldquo;{quickLabelSuggestion}&rdquo;
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setNewLabel(quickLabelSuggestion);
                      setMode('create-field');
                    }}
                    style={{
                      flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      height: '28px', padding: '0 0.4rem', border: 'none', borderRadius: '6px',
                      background: 'transparent', color: 'var(--primary)', fontSize: '0.76rem',
                      fontWeight: 600, cursor: 'pointer', margin: 0, whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#f0fdfa'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    + Field
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('create-formula')}
                    style={{
                      flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      height: '28px', padding: '0 0.4rem', border: 'none', borderRadius: '6px',
                      background: 'transparent', color: 'var(--text-secondary)', fontSize: '0.75rem',
                      fontWeight: 500, cursor: 'pointer', margin: 0, whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#eef2f6'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    + Formula
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('create-words')}
                    style={{
                      flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      height: '28px', padding: '0 0.4rem', border: 'none', borderRadius: '6px',
                      background: 'transparent', color: 'var(--text-secondary)', fontSize: '0.75rem',
                      fontWeight: 500, cursor: 'pointer', margin: 0, whiteSpace: 'nowrap'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#eef2f6'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    + Words
                  </button>
                </>
              )}
            </div>
          </>
        ) : mode === 'create-field' ? (
          <form onSubmit={handleCreateFieldSubmit} style={{ padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--neutral-border)' }}>
              <button
                type="button"
                aria-label="Back"
                onClick={() => setMode('search')}
                style={{ background: 'transparent', border: 'none', padding: '2px', cursor: 'pointer', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', margin: 0, flexShrink: 0 }}
              >
                <ArrowLeft size={14} />
              </button>
              <input
                type="text"
                aria-label="Field label"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Field label..."
                autoFocus
                style={{ flex: 1, minWidth: 0, height: '30px', fontSize: '0.84rem', fontWeight: 600, padding: '0.18rem 0.45rem' }}
              />
            </div>

            <ContractFieldConfigControls
              type={newType}
              required={newRequired}
              defaultValue={newDefaultVal}
              defaultToday={newDefaultToday}
              optionsText={newOptionsText}
              onChangeType={(nextType) => {
                setNewType(nextType);
                if (nextType !== 'date') setNewDefaultToday(false);
              }}
              onToggleRequired={() => setNewRequired(r => !r)}
              onChangeDefaultValue={setNewDefaultVal}
              onToggleDefaultToday={() => setNewDefaultToday(t => !t)}
              onChangeOptionsText={setNewOptionsText}
            />

            <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.5rem', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!newLabel.trim()} style={{ margin: 0 }}>
                Insert
              </button>
            </div>
          </form>
        ) : mode === 'create-formula' ? (
          <form onSubmit={handleCreateFormulaSubmit} style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              <button type="button" onClick={() => setMode('search')} style={{ background: 'transparent', border: 'none', padding: '2px', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex' }}>
                <ArrowLeft size={14} />
              </button>
              <span>New Formula</span>
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.74rem', marginBottom: '0.2rem', display: 'block' }}>Label</label>
              <input
                type="text"
                value={formulaLabel}
                onChange={(e) => setFormulaLabel(e.target.value)}
                autoFocus
                style={{ fontSize: '0.82rem', padding: '0.38rem 0.55rem' }}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.74rem', marginBottom: '0.2rem', display: 'block' }}>Expression</label>
              <input
                ref={formulaExprRef}
                type="text"
                value={formulaExpr}
                onChange={(e) => setFormulaExpr(e.target.value)}
                placeholder="e.g. area_ha * unit_price * 12"
                style={{ fontSize: '0.8rem', padding: '0.38rem 0.55rem', fontFamily: 'monospace' }}
              />
              {numericVariables.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '0.35rem' }}>
                  {numericVariables.map(v => (
                    <button
                      key={v.key}
                      type="button"
                      title={`${v.label} (${v.key})`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleInsertFormulaToken(v.key)}
                      style={{
                        fontSize: '0.7rem', padding: '0.12rem 0.4rem', borderRadius: '4px',
                        border: 'none', background: 'var(--neutral-bg)',
                        color: 'var(--text-secondary)', cursor: 'pointer', fontFamily: 'monospace', margin: 0
                      }}
                    >
                      {v.key}
                    </button>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', marginTop: '0.3rem' }}>
                {PICKER_FORMULA_OPERATORS.map(op => (
                  <button
                    key={op}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleInsertFormulaToken(op)}
                    style={{
                      fontSize: '0.74rem', padding: 0, border: 'none', background: 'transparent',
                      color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'monospace', margin: 0
                    }}
                  >
                    {op}
                  </button>
                ))}
              </div>
              {(() => {
                const formulaError = validateFormulaExpression(formulaExpr, numericVariables.map(v => v.key));
                return formulaError ? (
                  <div style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: '0.2rem' }}>{formulaError}</div>
                ) : null;
              })()}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('search')} style={{ margin: 0 }}>Back</button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={Boolean(validateFormulaExpression(formulaExpr, numericVariables.map(v => v.key)))}
                style={{ margin: 0 }}
              >
                Insert
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCreateWordsSubmit} style={{ padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              <button type="button" onClick={() => setMode('search')} style={{ background: 'transparent', border: 'none', padding: '2px', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex' }}>
                <ArrowLeft size={14} />
              </button>
              <span>Amount in Words</span>
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.74rem', marginBottom: '0.2rem', display: 'block' }}>Label</label>
              <input
                type="text"
                value={wordsLabel}
                onChange={(e) => setWordsLabel(e.target.value)}
                autoFocus
                style={{ fontSize: '0.82rem', padding: '0.38rem 0.55rem' }}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.74rem', marginBottom: '0.2rem', display: 'block' }}>Source Amount Field</label>
              <select
                value={wordsSourceKey}
                onChange={(e) => setWordsSourceKey(e.target.value)}
                style={{ fontSize: '0.8rem', padding: '0.38rem 0.45rem' }}
              >
                <option value="">— Select amount field —</option>
                {numericVariables.map(v => (
                  <option key={v.key} value={v.key}>{v.label}</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('search')} style={{ margin: 0 }}>Back</button>
              <button type="submit" className="btn btn-primary btn-sm" style={{ margin: 0 }}>Insert</button>
            </div>
          </form>
        )}
      </div>
    </>,
    document.body
  );
}
