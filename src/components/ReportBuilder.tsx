import React, { useState, useEffect, useRef } from 'react';
import type {
  ReportTemplateISO,
  ReportBlockConfig,
  ReportBlockType,
  ReportRevisionEntry,
  FormTemplateISO,
  FormFieldISO,
  Submission,
  ReportDataModel,
  FieldEvaluationResult,
  TitleFormatISO,
  ReportChartItemConfig
} from '../types';
import { computeRecordReport, evaluateFieldSpec } from '../utils/reportCompute';
import { extractAllFormFields, extractTableFields, groupFieldsByHierarchy, type FieldHierarchyGroup } from '../utils/tableFieldExtractor';
import { getInfoGridTemplateColumns, snap2ColWidth, snap3ColWidths, formatOptionDisplay, reorderArray, insertAfterActive } from '../utils/formUtils';
import { handleFormatKeyDown } from '../utils/textFormatter';
import { FieldScoringInspector } from './report/FieldScoringInspector';
import { FormReferenceCanvas } from './report/FormReferenceCanvas';
import { RadarChartBlock } from './report/RadarChartBlock';
import { BarChartBlock } from './report/BarChartBlock';
import { RadarChartInspector, type ChartDragSourcePayload } from './report/RadarChartInspector';
import { BarChartInspector } from './report/BarChartInspector';
import { createDefaultRadarChartConfig, createDefaultBarChartConfig, calculateWeightedChartScore } from '../utils/reportChartUtils';
import {
  extractParentGroupTitle,
  computeH2CombinedScore,
  summarizeH1ChildGroups,
  summarizeH2ChildElements,
  resolveFormTopLevelGroups,
  resolveSmartGroupWeights
} from '../utils/reportScoring';
import { formatFormVersion } from '../types';
import { useSettings } from '../context/SettingsContext';
import { formatDateBySetting } from '../utils/dateFormatUtils';
import DateInput from './common/DateInput';
import { SmartNumberInput } from './common/SmartNumberInput';
import ConfirmModal from './common/ConfirmModal';
import PrintReport from './print/PrintReport';
import PrintScoring from './print/PrintScoring';
import { useAuth } from '../context/AuthContext';
import { useUnsavedNavigationGuard } from '../hooks/useUnsavedNavigationGuard';
import {
  FileText,
  Grid,
  Table as TableIcon,
  PenTool,
  AlignLeft,
  Trash2,
  ArrowUp,
  ArrowDown,
  Printer,
  Check,
  X,
  RotateCcw,
  Clock,
  Search,
  Sparkles,
  Plus,
  GitBranch,
  ChevronDown,
  ChevronRight,
  Layers,
  Hash,
  Calendar,
  CircleDot,
  CheckSquare,
  SlidersHorizontal,
  Camera,
  Copy,
  Pencil,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronsUpDown,
  ChevronsDownUp,
  GripVertical
} from 'lucide-react';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}

function ToggleSwitch({ checked, onChange, label, disabled }: ToggleSwitchProps) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', userSelect: 'none' }}>
      {label && <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{label}</span>}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        style={{
          width: '32px',
          height: '18px',
          borderRadius: '9px',
          background: checked ? 'var(--primary)' : '#cbd5e1',
          position: 'relative',
          border: 'none',
          cursor: disabled ? 'not-allowed' : 'pointer',
          transition: 'background 0.2s ease',
          padding: 0,
          outline: 'none',
          flexShrink: 0
        }}
      >
        <div
          style={{
            width: '14px',
            height: '14px',
            borderRadius: '50%',
            background: '#ffffff',
            position: 'absolute',
            top: '2px',
            left: checked ? '16px' : '2px',
            transition: 'left 0.2s ease',
            boxShadow: '0 1px 2px rgba(0,0,0,0.2)'
          }}
        />
      </button>
    </div>
  );
}

const getFieldBadgeStyle = (type?: string) => {
  switch (type) {
    case 'likert_scale': return { bg: '#f3e8ff', color: '#7e22ce', label: 'SCALE' }; // Purple
    case 'rating': return { bg: '#fef3c7', color: '#b45309', label: 'SCALE' };       // Amber
    case 'radio': return { bg: '#e0f2fe', color: '#0369a1', label: 'RADIO' };        // Sky
    case 'select': return { bg: '#e0f2fe', color: '#0369a1', label: 'DROPDOWN' };    // Sky
    case 'number': return { bg: '#ccfbf1', color: '#0f766e', label: 'NUMBER' };       // Teal
    case 'checkbox': return { bg: '#e0e7ff', color: '#4338ca', label: 'CHECKBOX' };   // Indigo
    case 'date': return { bg: '#fef9c3', color: '#854d0e', label: 'DATE' };          // Yellow
    case 'time': return { bg: '#fef9c3', color: '#854d0e', label: 'TIME' };          // Yellow
    case 'photo': return { bg: '#fdf2f8', color: '#9d174d', label: 'PHOTO' };        // Pink
    case 'signature': return { bg: '#f0fdf4', color: '#166534', label: 'SIGN-OFF' }; // Green
    case 'subtable': return { bg: '#e0f2fe', color: '#075985', label: 'SUBTABLE' };  // Sky
    default: return { bg: '#f1f5f9', color: '#475569', label: (type || 'TEXT').toUpperCase() }; // Slate
  }
};

export const FIELD_TYPE_OPTIONS = [
  { value: 'text', label: 'Text', icon: FileText },
  { value: 'number', label: 'Number', icon: Hash },
  { value: 'date', label: 'Date', icon: Calendar },
  { value: 'time', label: 'Time', icon: Clock },
  { value: 'radio', label: 'Radio', icon: CircleDot },
  { value: 'checkbox', label: 'Checkbox', icon: CheckSquare },
  { value: 'select', label: 'Dropdown', icon: ChevronDown },
  { value: 'likert_scale', label: 'Scale', icon: SlidersHorizontal },
  { value: 'photo', label: 'Photo', icon: Camera },
  { value: 'signature', label: 'Sign-off', icon: PenTool },
  { value: 'subtable', label: 'Subtable', icon: TableIcon },
  { value: 'label', label: 'Label', icon: AlignLeft }
];

export const getFieldTypeOption = (type?: string) => {
  if (type === 'rating') return { value: 'likert_scale', label: 'Scale', icon: SlidersHorizontal };
  return FIELD_TYPE_OPTIONS.find(o => o.value === type) || FIELD_TYPE_OPTIONS[0];
};

interface InfoGridSteppedSplitterProps {
  columns: 2 | 3;
  columnWidths?: number[];
  onChange: (widths: number[]) => void;
  disabled?: boolean;
}

function InfoGridSteppedSplitter({ columns, columnWidths, onChange, disabled }: InfoGridSteppedSplitterProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeHandle, setActiveHandle] = useState<number | null>(null);

  const w1 = columns === 2 ? (columnWidths?.[0] ?? 50) : 0;
  const w2 = columns === 2 ? (columnWidths?.[1] ?? (100 - w1)) : 0;

  const c3_w1 = columns === 3 ? (columnWidths?.[0] ?? 33) : 0;
  const c3_w2 = columns === 3 ? (columnWidths?.[1] ?? 34) : 0;
  const c3_w3 = columns === 3 ? (columnWidths?.[2] ?? Math.max(10, 100 - c3_w1 - c3_w2)) : 0;
  const c3_pos1 = c3_w1;
  const c3_pos2 = c3_w1 + c3_w2;

  const handlePointerDown = (handleIdx: number, e: React.MouseEvent) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    setActiveHandle(handleIdx);

    const onMove = (moveEvt: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const rawPct = Math.max(5, Math.min(95, ((moveEvt.clientX - rect.left) / rect.width) * 100));

      if (columns === 2) {
        onChange(snap2ColWidth(rawPct));
      } else if (columns === 3) {
        onChange(snap3ColWidths(handleIdx as 0 | 1, rawPct));
      }
    };

    const onUp = () => {
      setActiveHandle(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', userSelect: 'none' }}>
      <div
        ref={containerRef}
        style={{
          position: 'relative',
          height: '32px',
          background: '#f8fafc',
          border: '1px solid #cbd5e1',
          borderRadius: '4px',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center'
        }}
      >
        {columns === 2 ? (
          <>
            <div style={{ width: `${w1}%`, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 600, color: 'var(--primary)', background: 'rgba(13, 148, 136, 0.08)' }}>
              {w1}%
            </div>
            <div
              onMouseDown={(e) => handlePointerDown(0, e)}
              style={{
                position: 'absolute',
                left: `${w1}%`,
                top: 0,
                bottom: 0,
                width: '10px',
                marginLeft: '-5px',
                cursor: 'col-resize',
                zIndex: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <div style={{ width: '3px', height: '100%', background: activeHandle === 0 ? 'var(--primary)' : '#64748b', borderRadius: '1px' }} />
            </div>
            <div style={{ width: `${w2}%`, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 600, color: '#64748b' }}>
              {w2}%
            </div>
          </>
        ) : (
          <>
            <div style={{ width: `${c3_w1}%`, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 600, color: 'var(--primary)', background: 'rgba(13, 148, 136, 0.08)' }}>
              {c3_w1}%
            </div>
            <div
              onMouseDown={(e) => handlePointerDown(0, e)}
              style={{ position: 'absolute', left: `${c3_pos1}%`, top: 0, bottom: 0, width: '10px', marginLeft: '-5px', cursor: 'col-resize', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <div style={{ width: '3px', height: '100%', background: activeHandle === 0 ? 'var(--primary)' : '#64748b', borderRadius: '1px' }} />
            </div>
            <div style={{ width: `${c3_w2}%`, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 600, color: '#334155', background: 'rgba(51, 65, 85, 0.05)' }}>
              {c3_w2}%
            </div>
            <div
              onMouseDown={(e) => handlePointerDown(1, e)}
              style={{ position: 'absolute', left: `${c3_pos2}%`, top: 0, bottom: 0, width: '10px', marginLeft: '-5px', cursor: 'col-resize', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <div style={{ width: '3px', height: '100%', background: activeHandle === 1 ? 'var(--primary)' : '#64748b', borderRadius: '1px' }} />
            </div>
            <div style={{ width: `${c3_w3}%`, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 600, color: '#64748b' }}>
              {c3_w3}%
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export const getReportSnapshot = (data: ReportTemplateISO) => {
  return JSON.stringify({
    reportId: data.reportId,
    reportTitle: data.reportTitle,
    linkedFormId: data.linkedFormId,
    reportType: data.reportType,
    version: data.version,
    status: data.status,
    effectiveDate: data.effectiveDate,
    layoutBlocks: data.layoutBlocks,
    revisionHistory: data.revisionHistory
  });
};

const generateReportChangeSummary = (
  initialBlocks?: ReportBlockConfig[],
  currentBlocks?: ReportBlockConfig[],
  history?: ReportRevisionEntry[]
): string => {
  const hasActiveVersion = (history || []).some(
    h => h.status === 'ACTIVE' || h.change?.includes('Published') || h.change?.includes('Ban hành')
  );

  if (!hasActiveVersion) {
    return 'Ban hành cấu hình báo cáo lần đầu';
  }

  const current = currentBlocks || [];
  const initial = initialBlocks || [];
  const changes: string[] = [];

  const initialBlockMap = new Map<string, ReportBlockConfig>();
  initial.forEach(b => initialBlockMap.set(b.id, b));

  const currentBlockMap = new Map<string, ReportBlockConfig>();
  current.forEach(b => currentBlockMap.set(b.id, b));

  // 1. Detect added blocks
  current.forEach(b => {
    if (!initialBlockMap.has(b.id)) {
      const groupTitle = b.title || b.type;
      changes.push(`[BỔ SUNG] Bổ sung khối mới: "${groupTitle}"`);
    }
  });

  // 2. Detect removed blocks
  initial.forEach(b => {
    if (!currentBlockMap.has(b.id)) {
      const groupTitle = b.title || b.type;
      changes.push(`[XOÁ] Xoá khối: "${groupTitle}"`);
    }
  });

  // 3. Detect updated blocks / rules
  current.forEach(b => {
    const orig = initialBlockMap.get(b.id);
    if (orig) {
      if (b.title !== orig.title) {
        changes.push(`[ĐỔI TÊN] Đổi tiêu đề khối "${orig.title}" -> "${b.title}"`);
      }
      if (JSON.stringify(b.boundFieldIds) !== JSON.stringify(orig.boundFieldIds)) {
        changes.push(`[CẬP NHẬT] Cập nhật danh sách trường dữ liệu khối "${b.title || b.type}"`);
      }
      if (JSON.stringify(b.ruleOverrides) !== JSON.stringify(orig.ruleOverrides)) {
        changes.push(`[QUY TẮC] Điều chỉnh quy tắc đánh giá dung sai khối "${b.title || b.type}"`);
      }
    }
  });

  if (changes.length === 0) {
    return 'Cập nhật cấu hình và chuẩn hóa bố cục báo cáo';
  }

  return changes.slice(0, 5).join('\n');
};

interface InCanvasTitleHeaderProps {
  block: ReportBlockConfig;
  isLocked: boolean;
  isBlockSelected: boolean;
  onUpdateTitle: (title: string) => void;
  onUpdateDescription?: (desc: string) => void;
  onUpdateTitleFormat: (fmt: TitleFormatISO) => void;
  onSelectBlock: () => void;
}

function InCanvasTitleHeader({
  block,
  isLocked,
  isBlockSelected,
  onUpdateTitle,
  onUpdateDescription,
  onUpdateTitleFormat,
  onSelectBlock
}: InCanvasTitleHeaderProps) {
  const isLegacyDefaultInfoGridTitle =
    block.type === 'INFO_GRID' &&
    block.title === 'Thông tin chung' &&
    (!block.boundFieldIds || block.boundFieldIds.length === 0);
  const effectiveTitle = isLegacyDefaultInfoGridTitle ? '' : block.title;
  const titleFmt = isLegacyDefaultInfoGridTitle
    ? 'NONE'
    : (block.titleFormat || (block.type === 'SECTION_LABEL' ? 'H1' : block.type === 'INFO_GRID' ? 'NONE' : 'H2'));

  const renderStylePill = () => (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        display: 'inline-flex',
        background: '#f1f5f9',
        padding: '2px',
        borderRadius: '5px',
        border: '1px solid #cbd5e1',
        gap: '2px',
        flexShrink: 0
      }}
    >
      {(['H1', 'H2', 'BODY', 'NONE'] as const).map(fmt => {
        const isSelected = titleFmt === fmt;
        const labelText = fmt === 'BODY' ? 'Body' : fmt === 'NONE' ? 'None' : fmt;
        return (
          <button
            key={fmt}
            type="button"
            disabled={isLocked}
            onClick={() => onUpdateTitleFormat(fmt)}
            style={{
              padding: '1px 6px',
              fontSize: '0.65rem',
              fontWeight: isSelected ? 700 : 500,
              border: 'none',
              borderRadius: '3px',
              cursor: isLocked ? 'not-allowed' : 'pointer',
              background: isSelected ? 'var(--primary)' : 'transparent',
              color: isSelected ? '#ffffff' : 'var(--text-secondary)',
              boxShadow: isSelected ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
              transition: 'all 0.12s ease',
              lineHeight: '16px'
            }}
            title={`Định dạng tiêu đề: ${labelText}`}
          >
            {labelText}
          </button>
        );
      })}
    </div>
  );

  const renderDescription = () => {
    if (block.type !== 'SECTION_LABEL') return null;
    return (
      <div style={{ display: 'grid', width: '100%', marginTop: '4px', position: 'relative' }}>
        {/* CSS Grid Auto-Grow Textarea mirror span */}
        <span
          aria-hidden="true"
          style={{
            gridArea: '1 / 1 / 2 / 2',
            visibility: 'hidden',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: '0.8rem',
            lineHeight: 1.5,
            fontFamily: 'inherit',
            padding: '0.2rem 0.35rem',
            minHeight: '26px'
          }}
        >
          {(block.description || '') + ' '}
        </span>

        {/* Overlay Textarea */}
        <textarea
          disabled={isLocked}
          rows={1}
          value={block.description || ''}
          onClick={onSelectBlock}
          onKeyDown={(e) => handleFormatKeyDown(e, block.description || '', (val) => onUpdateDescription?.(val))}
          onChange={(e) => onUpdateDescription?.(e.target.value)}
          placeholder="Gõ mô tả hoặc ghi chú hướng dẫn..."
          style={{
            gridArea: '1 / 1 / 2 / 2',
            width: '100%',
            height: '100%',
            fontSize: '0.8rem',
            color: '#475569',
            border: '1px solid transparent',
            borderRadius: '4px',
            background: 'transparent',
            outline: 'none',
            padding: '0.2rem 0.35rem',
            margin: 0,
            resize: 'none',
            overflow: 'hidden',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontFamily: 'inherit',
            lineHeight: 1.5,
            cursor: isLocked ? 'default' : 'text',
            transition: 'all 0.15s ease'
          }}
          onFocus={(e) => {
            e.currentTarget.style.borderColor = 'var(--primary)';
            e.currentTarget.style.background = '#ffffff';
          }}
          onBlur={(e) => {
            e.currentTarget.style.borderColor = 'transparent';
            e.currentTarget.style.background = 'transparent';
          }}
        />
      </div>
    );
  };

  if (titleFmt === 'NONE') {
    if (block.type === 'SECTION_LABEL' || isBlockSelected) {
      return (
        <div style={{ marginBottom: '0.5rem' }}>
          <div
            onClick={onSelectBlock}
            style={{
              padding: '0.35rem 0.6rem',
              border: '1.5px dashed #cbd5e1',
              borderRadius: '4px',
              background: '#f8fafc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem',
              cursor: 'pointer'
            }}
          >
            <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
              <input
                type="text"
                disabled={isLocked}
                value={effectiveTitle}
                onClick={onSelectBlock}
                onChange={(e) => onUpdateTitle(e.target.value)}
                placeholder={block.type === 'SECTION_LABEL' ? '(Section Label đang ẩn - Format: NONE)' : '(Tiêu đề đang ẩn)'}
                style={{
                  width: '100%',
                  fontSize: '0.85rem',
                  fontStyle: 'italic',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  opacity: 0.6,
                  border: '1px solid transparent',
                  borderRadius: '3px',
                  background: 'transparent',
                  outline: 'none',
                  padding: '0.15rem 0.35rem',
                  cursor: isLocked ? 'default' : 'text',
                  transition: 'all 0.15s ease'
                }}
                onFocus={(e) => {
                  e.currentTarget.style.opacity = '1';
                  e.currentTarget.style.background = '#ffffff';
                  e.currentTarget.style.borderColor = 'var(--neutral-border)';
                }}
                onBlur={(e) => {
                  e.currentTarget.style.opacity = '0.6';
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.borderColor = 'transparent';
                }}
              />
            </div>
            {renderStylePill()}
          </div>
          {renderDescription()}
        </div>
      );
    }
    return null;
  }

  return (
    <div style={{ marginBottom: '0.5rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        <div style={{ flex: 1 }}>
          {titleFmt === 'H1' ? (
            <input
              type="text"
              disabled={isLocked}
              value={block.title}
              onClick={onSelectBlock}
              onChange={(e) => onUpdateTitle(e.target.value)}
              placeholder="NHẬP TIÊU ĐỀ PHÂN ĐOẠN (H1)..."
              style={{
                width: '100%',
                fontSize: '1.1rem',
                fontWeight: 700,
                color: '#0f172a',
                textTransform: 'uppercase',
                letterSpacing: '0.6px',
                border: 'none',
                background: 'transparent',
                outline: 'none',
                padding: '0.15rem 0.2rem',
                borderRadius: '0px',
                cursor: isLocked ? 'default' : 'text',
                transition: 'all 0.15s ease'
              }}
              onFocus={(e) => {
                e.currentTarget.style.background = '#f8fafc';
              }}
              onBlur={(e) => {
                e.currentTarget.style.background = 'transparent';
              }}
            />
          ) : titleFmt === 'H2' ? (
            <div style={{ padding: '2px 0 2px 8px', background: 'transparent', borderLeft: '3px solid var(--primary)', borderRadius: '0px' }}>
              <input
                type="text"
                disabled={isLocked}
                value={block.title}
                onClick={onSelectBlock}
                onChange={(e) => onUpdateTitle(e.target.value)}
                placeholder="Nhập tiêu đề phân đoạn (H2)..."
                style={{
                  width: '100%',
                  fontSize: '0.92rem',
                  fontWeight: 700,
                  color: '#1e293b',
                  border: 'none',
                  background: 'transparent',
                  outline: 'none',
                  padding: '0.1rem 0.2rem',
                  cursor: isLocked ? 'default' : 'text',
                  transition: 'all 0.15s ease'
                }}
                onFocus={(e) => {
                  e.currentTarget.style.background = '#f8fafc';
                }}
                onBlur={(e) => {
                  e.currentTarget.style.background = 'transparent';
                }}
              />
            </div>
          ) : (
            <div style={{ padding: '0.1rem 0' }}>
              <input
                type="text"
                disabled={isLocked}
                value={block.title}
                onClick={onSelectBlock}
                onChange={(e) => onUpdateTitle(e.target.value)}
                placeholder="Nhập tiêu đề phân đoạn (Body)..."
                style={{
                  width: '100%',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  border: 'none',
                  borderBottom: '1px dotted #cbd5e1',
                  background: 'transparent',
                  outline: 'none',
                  padding: '0.1rem 0.2rem',
                  cursor: isLocked ? 'default' : 'text',
                  transition: 'all 0.15s ease'
                }}
                onFocus={(e) => {
                  e.currentTarget.style.background = '#f8fafc';
                }}
                onBlur={(e) => {
                  e.currentTarget.style.background = 'transparent';
                }}
              />
            </div>
          )}
        </div>
        {renderStylePill()}
      </div>

      {renderDescription()}
    </div>
  );
}

interface ReportBuilderProps {
  initialReportId?: string;
  initialFormId?: string;
  onSave?: (template: ReportTemplateISO) => void;
  onClose: () => void;
}

export const ReportBuilder: React.FC<ReportBuilderProps> = ({
  initialReportId,
  initialFormId,
  onSave,
  onClose
}) => {
  const { currentUser } = useAuth();
  const { dateFormat } = useSettings();
  const [template, setTemplate] = useState<ReportTemplateISO>({
    reportId: initialReportId || (initialFormId ? `RP-${initialFormId}` : 'RP-NEW'),
    reportTitle: 'BÁO CÁO ĐÁNH GIÁ CHẤT LƯỢNG',
    linkedFormId: initialFormId || '',
    reportType: 'RECORD',
    status: 'DRAFT',
    version: 'v1.0',
    effectiveDate: new Date().toISOString().split('T')[0],
    layoutBlocks: [],
    revisionHistory: []
  });

  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [activeCanvasTab, setActiveCanvasTab] = useState<'form' | 'report'>('report');
  const [copiedFieldId, setCopiedFieldId] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<'properties' | 'versions'>('properties');
  const [availableForms, setAvailableForms] = useState<FormTemplateISO[]>([]);
  const [selectedForm, setSelectedForm] = useState<FormTemplateISO | null>(null);
  const [sampleSubmissions, setSampleSubmissions] = useState<Submission[]>([]);
  const [sampleSubmission, setSampleSubmission] = useState<Submission | null>(null);
  const [computedData, setComputedData] = useState<ReportDataModel | null>(null);
  const isLocked = template.status === 'ACTIVE';
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [searchFieldQuery, setSearchFieldQuery] = useState<string>('');
  const [isChartsTrayOpen, setIsChartsTrayOpen] = useState<boolean>(false);
  const [activeChartSelection, setActiveChartSelection] = useState<{
    blockId: string;
    chartId: string;
  } | null>(null);
  const [isFieldsTrayOpen, setIsFieldsTrayOpen] = useState<boolean>(false);
  const [isLeftSidebarCollapsed, setIsLeftSidebarCollapsed] = useState<boolean>(true);
  const [isDraggingField, setIsDraggingField] = useState<boolean>(false);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [reorderDrag, setReorderDrag] = useState<{
    blockId: string;
    fromIndex: number;
    fieldId: string;
  } | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<{
    blockId: string;
    index: number;
  } | null>(null);
  const [blockDragFromIndex, setBlockDragFromIndex] = useState<number | null>(null);
  const [blockDragOverIndex, setBlockDragOverIndex] = useState<number | null>(null);
  const [reorderChartDrag, setReorderChartDrag] = useState<{
    blockId: string;
    fromIndex: number;
    chartId: string;
  } | null>(null);
  const [dragOverChartIndex, setDragOverChartIndex] = useState<{
    blockId: string;
    index: number;
  } | null>(null);

  const getFieldUsageCount = (fieldId: string): number => {
    return template.layoutBlocks.reduce((acc, b) => acc + ((b.boundFieldIds || []).includes(fieldId) ? 1 : 0), 0);
  };
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [autoExportPdf, setAutoExportPdf] = useState<boolean>(false);
  const sectionDescRef = useRef<HTMLTextAreaElement>(null);

  const [effectiveDate, setEffectiveDate] = useState<string>(template.effectiveDate || new Date().toISOString().split('T')[0]);
  const [changeSummary, setChangeSummary] = useState<string>('');
  const [viewingRevisionVersion, setViewingRevisionVersion] = useState<string | null>(null);
  const [draftBlocksSnapshot, setDraftBlocksSnapshot] = useState<ReportBlockConfig[] | null>(null);
  const [initialBlocks, setInitialBlocks] = useState<ReportBlockConfig[]>([]);

  // Compute live snapshot & isSaved state
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState<string>(() => getReportSnapshot(template));
  const currentSnapshot = getReportSnapshot(template);
  const isSaved = lastSavedSnapshot !== '' && lastSavedSnapshot === currentSnapshot;
  const navGuard = useUnsavedNavigationGuard(!loading && !isSaved);

  const [showPrintPreview, setShowPrintPreview] = useState<boolean>(false);
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  const handleDiscardChangesAndClose = () => {
    if (!isSaved) {
      setConfirmModal({
        isOpen: true,
        title: 'Thoát không lưu?',
        message: 'Bạn có các thay đổi chưa được lưu trong báo cáo. Bạn có chắc muốn thoát mà không lưu?',
        onConfirm: () => {
          setConfirmModal(prev => ({ ...prev, isOpen: false }));
          onClose();
        }
      });
    } else {
      onClose();
    }
  };

  useEffect(() => {
    const init = async () => {
      try {
        setLoading(true);
        const formsRes = await fetch('/api/forms');
        if (formsRes.ok) {
          const formsData = await formsRes.json();
          const sortedForms = [...formsData].sort((a: any, b: any) => {
            const timeA = new Date(a.updated_at || a.updatedAt || a.created_at || 0).getTime();
            const timeB = new Date(b.updated_at || b.updatedAt || b.created_at || 0).getTime();
            return timeB - timeA;
          });
          const map = new Map<string, FormTemplateISO>();
          sortedForms.forEach((f: any) => {
            const fid = f.formId || f.form_id;
            if (!map.has(fid)) {
              map.set(fid, {
                formId: fid,
                formTitle: f.formTitle || f.form_name || fid,
                version: f.version || 'v1.0',
                status: f.status || 'DRAFT',
                layoutBlocks: f.layoutBlocks || f.layout_blocks || [],
                revisionHistory: f.revisionHistory || f.revision_history || []
              });
            }
          });
          const formList = Array.from(map.values());
          setAvailableForms(formList);

          const syncHeaderAndInfoGridBlocksFromForm = (blocks: ReportBlockConfig[], formObj?: FormTemplateISO | null): ReportBlockConfig[] => {
            if (!formObj || blocks.length === 0) return blocks;
            // Step 1: Sync TITLE Block if it already exists in report layout
            const existingTitle = blocks.find(b => b.type === 'TITLE');
            const srcTitle = formObj.layoutBlocks?.find(b => b.type === 'TITLE');
            const desiredTitle = srcTitle?.title || formObj.formTitle || formObj.formId || 'BÁO CÁO ĐÁNH GIÁ';
            const desiredDesc = srcTitle?.description || srcTitle?.fields?.[0]?.checkItem;
            const updatedTitle: ReportBlockConfig | undefined = existingTitle ? {
              ...existingTitle,
              title: (!existingTitle.title || existingTitle.title === 'BÁO CÁO ĐÁNH GIÁ CHẤT LƯỢNG') ? desiredTitle : existingTitle.title,
              logo: existingTitle.logo || srcTitle?.logo,
              description: existingTitle.description || desiredDesc,
              showDate: existingTitle.showDate ?? srcTitle?.showDate ?? true,
              datePosition: existingTitle.datePosition || srcTitle?.datePosition || 'B',
              boundFieldIds: existingTitle.boundFieldIds?.length ? existingTitle.boundFieldIds : (srcTitle?.fields || []).map(f => f.id)
            } : undefined;

            // Step 2: Sync only existing INFO_GRID Blocks without auto-cloning unadded ones
            const srcInfoGrids = (formObj.layoutBlocks || []).filter(b => b.type === 'INFO_GRID');
            const existingInfoGrids = blocks.filter(b => b.type === 'INFO_GRID');
            const syncedInfoGrids: ReportBlockConfig[] = existingInfoGrids.map((eb, idx) => {
              const srcInfo = srcInfoGrids.find(si => (si.fields || []).some(f => eb.boundFieldIds?.includes(f.id))) || srcInfoGrids[idx];
              const srcFieldIds = (srcInfo?.fields || []).map(f => f.id);
              const isLegacyTruncated = srcFieldIds.length > (eb.boundFieldIds?.length || 0);
              return {
                ...eb,
                boundFieldIds: (isLegacyTruncated || !eb.boundFieldIds?.length) ? srcFieldIds : eb.boundFieldIds
              };
            });

            const otherBlocks = blocks.filter(b => b.type !== 'TITLE' && b.type !== 'INFO_GRID');
            return [...(updatedTitle ? [updatedTitle] : []), ...syncedInfoGrids, ...otherBlocks];
          };

          const targetFormId = initialFormId || template.linkedFormId || (formList[0]?.formId || '');
          let activeMatchedForm: FormTemplateISO | null = null;
          if (targetFormId) {
            activeMatchedForm = formList.find(f => f.formId === targetFormId) || formList[0] || null;
            setSelectedForm(activeMatchedForm);
            setTemplate(prev => ({
              ...prev,
              reportTitle: (!prev.reportTitle || prev.reportTitle === 'BÁO CÁO ĐÁNH GIÁ CHẤT LƯỢNG') && activeMatchedForm
                ? (activeMatchedForm.layoutBlocks?.find(b => b.type === 'TITLE')?.title || activeMatchedForm.formTitle || prev.reportTitle)
                : prev.reportTitle,
              linkedFormId: targetFormId,
              reportId: prev.reportId === 'RP-NEW' ? `RP-${targetFormId}` : prev.reportId,
              layoutBlocks: syncHeaderAndInfoGridBlocksFromForm(prev.layoutBlocks, activeMatchedForm)
            }));
            fetchSubmissionsForForm(targetFormId);
          }

          if (initialReportId) {
            const repRes = await fetch(`/api/reports/${initialReportId}`);
            if (repRes.ok) {
              const repData = await repRes.json();
              const linkedFormObj = formList.find(f => f.formId === (repData.linkedFormId || targetFormId)) || activeMatchedForm;
              const syncedBlocks = syncHeaderAndInfoGridBlocksFromForm(repData.layoutBlocks || [], linkedFormObj);
              const syncedTitle = syncedBlocks.find(b => b.type === 'TITLE')?.title || repData.reportTitle;
              const syncedRepData = { ...repData, reportTitle: syncedTitle, layoutBlocks: syncedBlocks };
              setTemplate(syncedRepData);
              setInitialBlocks(syncedBlocks);
              setLastSavedSnapshot(getReportSnapshot(syncedRepData));
              if (repData.effectiveDate) setEffectiveDate(repData.effectiveDate);
              if (repData.linkedFormId) {
                fetchSubmissionsForForm(repData.linkedFormId);
              }
            }
          } else if (targetFormId) {
            // Fallback: no reportId passed → try to load the latest saved report for this form
            const byFormRes = await fetch(`/api/reports/by-form/${targetFormId}`);
            if (byFormRes.ok) {
              const repData = await byFormRes.json();
              const linkedFormObj = formList.find(f => f.formId === targetFormId) || activeMatchedForm;
              const syncedBlocks = syncHeaderAndInfoGridBlocksFromForm(repData.layoutBlocks || [], linkedFormObj);
              const syncedTitle = syncedBlocks.find(b => b.type === 'TITLE')?.title || repData.reportTitle;
              const syncedRepData = { ...repData, reportTitle: syncedTitle, layoutBlocks: syncedBlocks };
              setTemplate(syncedRepData);
              setInitialBlocks(syncedBlocks);
              setLastSavedSnapshot(getReportSnapshot(syncedRepData));
              if (repData.effectiveDate) setEffectiveDate(repData.effectiveDate);
            }
            // If 404 (no saved report yet for this form) → keep the fresh template initialized above
          }
        }
      } catch (err) {
        console.error('Failed to initialize ReportBuilder:', err);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [initialReportId, initialFormId]);

  const fetchSubmissionsForForm = async (formId: string) => {
    try {
      const res = await fetch(`/api/submissions?formId=${formId}`);
      if (res.ok) {
        const data = await res.json();
        setSampleSubmissions(data);
        if (data.length > 0) {
          setSampleSubmission(data[0]);
        }
      }
    } catch (e) {
      console.warn('No sample submissions found for form:', formId);
    }
  };

  useEffect(() => {
    if (selectedForm && sampleSubmission) {
      const computed = computeRecordReport(sampleSubmission, selectedForm, template);
      setComputedData(computed);
    } else {
      setComputedData(null);
    }
  }, [template, selectedForm, sampleSubmission]);

  const getSampleValue = (fid: string): string => {
    if (!sampleSubmission?.formData) return '—';
    if (Array.isArray(sampleSubmission.formData)) {
      const item = (sampleSubmission.formData as any[]).find(s => s.id === fid);
      return item?.value !== undefined ? String(item.value) : '—';
    }
    const val = (sampleSubmission.formData as any)[fid];
    return val !== undefined ? String(val) : '—';
  };

  const sampleSubmittedAtText = (sampleSubmission as any)?.submittedAt || (sampleSubmission as any)?.submitted_at
    ? formatDateBySetting((sampleSubmission as any).submittedAt || (sampleSubmission as any).submitted_at, dateFormat) || '—'
    : '—';

  const sampleOperatorText = (sampleSubmission as any)?.operatorId || (sampleSubmission as any)?.operator_id || '—';
  const sampleSupervisorText = (sampleSubmission as any)?.supervisorSignoff?.signedBy || (sampleSubmission as any)?.supervisor_signoff?.supervisor_name || '';

  const handleAddBlock = (type: ReportBlockType) => {
    if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Tab Form chỉ load từ form nguồn, không thêm layout
    const newId = `rep_block_${Date.now()}`;
    let title = 'Tiêu đề khối';
    let boundFieldIds: string[] = [];
    let logo: string | undefined = undefined;
    let description: string | undefined = undefined;
    let showDate: boolean | undefined = undefined;
    let datePosition: 'A' | 'B' | undefined = undefined;

    if (type === 'TITLE') {
      title = template.reportTitle || 'BÁO CÁO ĐÁNH GIÁ';
      const sourceTitleBlock = selectedForm?.layoutBlocks?.find(b => b.type === 'TITLE');
      if (sourceTitleBlock) {
        logo = sourceTitleBlock.logo;
        description = sourceTitleBlock.description;
        showDate = sourceTitleBlock.showDate;
        datePosition = sourceTitleBlock.datePosition;
      }
    } else if (type === 'SECTION_LABEL') {
      title = '1. THÔNG TIN ĐÁNH GIÁ';
    } else if (type === 'INFO_GRID') {
      title = '';
    } else if (type === 'TABLE') {
      title = 'Bảng đánh giá thông số & quy cách (Specs vs Actual)';
    } else if (type === 'SIGN') {
      title = 'Xác nhận & Thẩm định';
      if (selectedForm) {
        boundFieldIds = selectedForm.layoutBlocks
          .flatMap(b => b.fields || [])
          .filter(f => f.type === 'signature')
          .map(f => f.id);
      }
    }

    const newBlock: ReportBlockConfig = {
      id: newId,
      type,
      title,
      logo,
      description,
      showDate,
      datePosition,
      boundFieldIds,
      columns: type === 'INFO_GRID' ? 2 : 1,
      columnWidths: type === 'INFO_GRID' ? [50, 50] : undefined,
      titleFormat: type === 'INFO_GRID' ? 'NONE' : (type === 'SECTION_LABEL' ? 'H1' : 'H2'),
      borderStyle: 'grid',
      hideHeader: false
    };

    setTemplate(prev => ({
      ...prev,
      layoutBlocks: insertAfterActive(prev.layoutBlocks, newBlock, activeBlockId)
    }));
    setActiveBlockId(newId);
  };

  const handleMoveBlock = (index: number, direction: 'up' | 'down') => {
    const blocks = [...template.layoutBlocks];
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= blocks.length) return;
    const temp = blocks[index];
    blocks[index] = blocks[targetIdx];
    blocks[targetIdx] = temp;
    setTemplate(prev => ({ ...prev, layoutBlocks: blocks }));
  };

  const handleBlockReorderDrop = (fromIndex: number, targetIndex: number) => {
    if (fromIndex === targetIndex) return;
    const blocks = [...template.layoutBlocks];
    if (fromIndex < 0 || fromIndex >= blocks.length) return;
    const [moved] = blocks.splice(fromIndex, 1);
    const adjustedTarget = targetIndex > fromIndex ? targetIndex - 1 : targetIndex;
    const safeTarget = Math.max(0, Math.min(blocks.length, adjustedTarget));
    blocks.splice(safeTarget, 0, moved);
    setTemplate(prev => ({ ...prev, layoutBlocks: blocks }));
    setBlockDragFromIndex(null);
    setBlockDragOverIndex(null);
  };

  const renderBlockDropZone = (targetIndex: number) => {
    if (blockDragFromIndex === null && reorderChartDrag === null) return null;
    const isOver = blockDragFromIndex !== null
      ? blockDragOverIndex === targetIndex
      : dragOverChartIndex?.index === targetIndex;
    return (
      <div
        key={`dropzone_${targetIndex}`}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          if (blockDragFromIndex !== null) {
            if (blockDragOverIndex !== targetIndex) setBlockDragOverIndex(targetIndex);
          } else if (reorderChartDrag !== null) {
            if (dragOverChartIndex?.index !== targetIndex) setDragOverChartIndex({ blockId: '__canvas__', index: targetIndex });
          }
        }}
        onDragLeave={() => {
          if (blockDragOverIndex === targetIndex) setBlockDragOverIndex(null);
          if (dragOverChartIndex?.index === targetIndex) setDragOverChartIndex(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const blockReorderRaw = e.dataTransfer.getData('application/x-report-block-reorder');
          if (blockReorderRaw) {
            try {
              const bData = JSON.parse(blockReorderRaw);
              handleBlockReorderDrop(bData.fromIndex, targetIndex);
            } catch {}
            return;
          }
          const chartTypeRaw = e.dataTransfer.getData('application/x-report-chart-type');
          if (chartTypeRaw === 'RADAR' || chartTypeRaw === 'BAR') {
            handleInsertChartIntoInfoGrid(chartTypeRaw, undefined, targetIndex);
            return;
          }
          const chartItemReorderRaw = e.dataTransfer.getData('application/x-report-chart-item-reorder');
          if (chartItemReorderRaw) {
            try {
              const cData = JSON.parse(chartItemReorderRaw);
              const sourceBlock = template.layoutBlocks.find(b => b.id === cData.blockId);
              const movingChart = sourceBlock?.chartItems?.find(c => c.id === cData.chartId);
              if (movingChart) {
                const newGridId = `rep_block_grid_${Date.now()}`;
                const newGridBlock: ReportBlockConfig = {
                  id: newGridId,
                  type: 'INFO_GRID',
                  title: '',
                  titleFormat: 'NONE',
                  columns: 1,
                  boundFieldIds: [],
                  chartItems: [movingChart]
                };
                setTemplate(prev => {
                  const updated = prev.layoutBlocks.map(b =>
                    b.id === cData.blockId
                      ? { ...b, chartItems: (b.chartItems || []).filter(c => c.id !== cData.chartId) }
                      : b
                  );
                  const safeTarget = Math.max(0, Math.min(updated.length, targetIndex));
                  updated.splice(safeTarget, 0, newGridBlock);
                  return { ...prev, layoutBlocks: updated };
                });
                setActiveBlockId(newGridId);
                setActiveChartSelection({ blockId: newGridId, chartId: movingChart.id });
              }
            } catch {}
            setReorderChartDrag(null);
            setDragOverChartIndex(null);
            return;
          }
        }}
        style={{
          height: isOver ? '16px' : '8px',
          margin: '-4px 0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'all 0.15s ease',
          zIndex: 10,
          position: 'relative'
        }}
      >
        <div
          style={{
            width: '100%',
            height: isOver ? '3px' : '2px',
            background: isOver ? 'var(--primary)' : 'rgba(13, 148, 136, 0.25)',
            borderRadius: '2px',
            boxShadow: isOver ? '0 0 6px rgba(13, 148, 136, 0.4)' : 'none'
          }}
        />
      </div>
    );
  };

  const handleDeleteBlock = (blockId: string) => {
    if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không xóa khối khi đang xem Form nguồn
    setConfirmModal({
      isOpen: true,
      title: 'Xoá khối báo cáo',
      message: 'Bạn có chắc chắn muốn xoá khối này khỏi báo cáo?',
      onConfirm: () => {
        setTemplate(prev => ({
          ...prev,
          layoutBlocks: prev.layoutBlocks.filter(b => b.id !== blockId)
        }));
        if (activeBlockId === blockId) setActiveBlockId(null);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const handleFormChange = (formId: string) => {
    const matched = availableForms.find(f => f.formId === formId);
    if (!matched) return;
    setSelectedForm(matched);
    const formTitleBlock = matched.layoutBlocks?.find(b => b.type === 'TITLE');
    const syncedTitle = formTitleBlock?.title || matched.formTitle || prevTitleFallback(template.reportTitle);
    setTemplate(prev => {
      const existingTitle = prev.layoutBlocks.find(b => b.type === 'TITLE');
      const updatedBlocks = existingTitle
        ? prev.layoutBlocks.map(b => b.id === existingTitle.id ? { ...b, title: syncedTitle, logo: formTitleBlock?.logo || b.logo } : b)
        : prev.layoutBlocks;
      return {
        ...prev,
        linkedFormId: formId,
        reportTitle: syncedTitle,
        reportId: prev.status === 'DRAFT' && prev.reportId.startsWith('RP-') ? `RP-${formId}` : prev.reportId,
        layoutBlocks: updatedBlocks
      };
    });
    fetchSubmissionsForForm(formId);
  };
  const prevTitleFallback = (t?: string) => (t && t !== 'BÁO CÁO ĐÁNH GIÁ') ? t : 'BÁO CÁO ĐÁNH GIÁ';

  const handleSaveDraft = async () => {
    try {
      setSaving(true);
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template)
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Failed to save draft');
      }
      const saved = await res.json();
      setTemplate(saved);
      setLastSavedSnapshot(getReportSnapshot(saved));
      if (onSave) onSave(saved);
    } catch (err: any) {
      alert(err.message || 'Lỗi khi lưu bản nháp.');
    } finally {
      setSaving(false);
    }
  };

  const verParts = (template.version || 'v1.0').replace('v', '').split('.');
  const major = parseInt(verParts[0], 10) || 1;
  const minor = parseInt(verParts[1], 10) || 0;

  const handleMajorChange = (newMajor: number) => {
    setTemplate(prev => ({
      ...prev,
      version: `v${newMajor}.${minor}`
    }));
  };

  const handleMinorChange = (newMinor: number) => {
    setTemplate(prev => ({
      ...prev,
      version: `v${major}.${newMinor}`
    }));
  };

  const handleCreateNewVersion = () => {
    const nextMinor = minor + 1;
    const nextVer = `v${major}.${nextMinor}`;
    setTemplate(prev => ({
      ...prev,
      version: nextVer,
      status: 'DRAFT'
    }));
    setChangeSummary('');
    setEffectiveDate(new Date().toISOString().split('T')[0]);
  };

  const handleDeleteActiveDraft = () => {
    if (template.status !== 'DRAFT') return;
    const latestActive = template.revisionHistory.find(r => r.status === 'ACTIVE');
    
    setConfirmModal({
      isOpen: true,
      title: 'Xoá bản nháp này?',
      message: latestActive
        ? `Bạn có chắc muốn huỷ bản nháp "${template.version}"? Báo cáo sẽ được đưa về phiên bản đang hoạt động (${latestActive.version}).`
        : `Bạn có chắc muốn xoá các thay đổi trong bản nháp "${template.version}"?`,
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
        try {
          if (latestActive && latestActive.layoutBlocks) {
            const restoredTemplate: ReportTemplateISO = {
              ...template,
              version: latestActive.version,
              status: 'ACTIVE',
              effectiveDate: latestActive.date,
              layoutBlocks: JSON.parse(JSON.stringify(latestActive.layoutBlocks))
            };
            setTemplate(restoredTemplate);
            setInitialBlocks(latestActive.layoutBlocks);
            setLastSavedSnapshot(getReportSnapshot(restoredTemplate));
            setChangeSummary('');
          }
        } catch (err) {
          console.error('Failed to reset draft:', err);
        }
      }
    });
  };

  const handlePublish = async () => {
    let activeSummary = changeSummary.trim();
    if (!activeSummary) {
      activeSummary = generateReportChangeSummary(initialBlocks, template.layoutBlocks, template.revisionHistory);
      setChangeSummary(activeSummary);
    }

    if (!template.reportTitle.trim()) {
      alert('Vui lòng nhập Tiêu đề báo cáo trước khi xuất bản.');
      return;
    }

    const publishDate = effectiveDate || new Date().toISOString().split('T')[0];
    const cleanNewVer = template.version.replace(/\s*\([^)]*\)/g, '').trim();
    const newEntry: ReportRevisionEntry = {
      version: cleanNewVer,
      date: publishDate,
      author: currentUser?.full_name || currentUser?.username || 'Admin',
      change: activeSummary,
      status: 'ACTIVE',
      layoutBlocks: JSON.parse(JSON.stringify(template.layoutBlocks))
    };

    const olderEntries = (template.revisionHistory || [])
      .filter(h => {
        const cleanH = (h.version || '').replace(/\s*\([^)]*\)/g, '').trim();
        return cleanH !== cleanNewVer && h.status !== 'DRAFT';
      })
      .map(h => ({ ...h, status: 'RETIRED' as const }));

    const updatedHistory = [newEntry, ...olderEntries];

    try {
      setSaving(true);
      const payload: ReportTemplateISO = {
        ...template,
        version: cleanNewVer,
        status: 'ACTIVE',
        effectiveDate: publishDate,
        revisionHistory: updatedHistory
      };

      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, allowActiveUpdate: true })
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Failed to publish');
      }

      const published = await res.json();
      setTemplate(published);
      setInitialBlocks(published.layoutBlocks || []);
      setLastSavedSnapshot(getReportSnapshot(published));
      setChangeSummary('');
      if (onSave) onSave(published);
    } catch (err: any) {
      alert(err.message || 'Lỗi khi xuất bản báo cáo.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreRevision = (entry: ReportRevisionEntry) => {
    if (!entry.layoutBlocks || entry.layoutBlocks.length === 0) {
      alert(`Bản ghi phiên bản (${entry.version}) không có dữ liệu bố cục.`);
      return;
    }

    if (!draftBlocksSnapshot) {
      setDraftBlocksSnapshot(JSON.parse(JSON.stringify(template.layoutBlocks)));
    }
    setViewingRevisionVersion(entry.version);
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: JSON.parse(JSON.stringify(entry.layoutBlocks))
    }));
  };

  const handleCommitRestore = () => {
    setConfirmModal({
      isOpen: true,
      title: 'Khôi phục phiên bản',
      message: `Bạn có chắc muốn áp dụng toàn bộ bố cục của phiên bản ${viewingRevisionVersion} vào bản nháp hiện tại?`,
      onConfirm: () => {
        setViewingRevisionVersion(null);
        setDraftBlocksSnapshot(null);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const handleReturnToDraft = () => {
    if (draftBlocksSnapshot) {
      setTemplate(prev => ({
        ...prev,
        layoutBlocks: draftBlocksSnapshot
      }));
    }
    setViewingRevisionVersion(null);
    setDraftBlocksSnapshot(null);
  };

  const handleDeleteRevisionEntry = (ver: string) => {
    setConfirmModal({
      isOpen: true,
      title: 'Xóa phiên bản khỏi lịch sử',
      message: `Bạn có chắc chắn muốn xóa bản ghi phiên bản ${ver} khỏi lịch sử không?`,
      onConfirm: async () => {
        const nextHistory = template.revisionHistory.filter(h => h.version !== ver);
        const nextTemplate = { ...template, revisionHistory: nextHistory };
        setTemplate(nextTemplate);
        try {
          await fetch('/api/reports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...nextTemplate, allowActiveUpdate: true })
          });
        } catch (e) {
          console.error(e);
        }
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const activeBlock = template.layoutBlocks.find(b => b.id === activeBlockId);

  const addFieldToBlock = (blockId: string, fieldId: string, targetIndex?: number) => {
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        if (b.id !== blockId) return b;
        const current = b.boundFieldIds || [];
        if (current.includes(fieldId)) return b;
        if (targetIndex === undefined || targetIndex < 0 || targetIndex >= current.length) {
          return {
            ...b,
            boundFieldIds: [...current, fieldId]
          };
        }
        const next = [...current];
        next.splice(targetIndex, 0, fieldId);
        return {
          ...b,
          boundFieldIds: next
        };
      })
    }));
  };

  const addMultipleFieldsToBlock = (blockId: string, fieldIds: string[]) => {
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        if (b.id !== blockId) return b;
        const current = b.boundFieldIds || [];
        const toAdd = fieldIds.filter(id => !current.includes(id));
        if (toAdd.length === 0) return b;
        return {
          ...b,
          boundFieldIds: [...current, ...toAdd]
        };
      })
    }));
  };

  const toggleSectionExpand = (key: string, defaultOpen = false) => {
    setExpandedSections(prev => {
      const current = prev[key] === undefined ? defaultOpen : prev[key];
      const nextOpen = !current;
      const updated: Record<string, boolean> = { ...prev };

      if (nextOpen) {
        if (key.startsWith('h1_') && !key.includes('_el_')) {
          hierarchyGroups.forEach(g => {
            updated[`h1_${g.h1}`] = false;
          });
        } else if (key.startsWith('h2_') && !key.includes('_el_')) {
          const parentH1 = hierarchyGroups.find(g => key.startsWith(`h2_${g.h1}_`));
          if (parentH1) {
            parentH1.h2Groups.forEach(sub => {
              updated[`h2_${parentH1.h1}_${sub.h2}`] = false;
            });
          }
        } else if (key.includes('_el_')) {
          const parentPrefix = `${key.split('_el_')[0]}_el_`;
          hierarchyGroups.forEach(g => {
            g.directElements.forEach(el => {
              const k = `h1_${g.h1}_el_${el.elementTitle}`;
              if (k.startsWith(parentPrefix)) updated[k] = false;
            });
            g.h2Groups.forEach(sub => {
              sub.elements.forEach(el => {
                const k = `h2_${g.h1}_${sub.h2}_el_${el.elementTitle}`;
                if (k.startsWith(parentPrefix)) updated[k] = false;
              });
            });
          });
        }
      }

      updated[key] = nextOpen;
      return updated;
    });
  };

  const setAllSectionsExpanded = (expanded: boolean, groups: FieldHierarchyGroup[]) => {
    const next: Record<string, boolean> = {};
    groups.forEach(g => {
      next[`h1_${g.h1}`] = expanded;
      g.h2Groups.forEach(sub => {
        next[`h2_${g.h1}_${sub.h2}`] = expanded;
        sub.elements.forEach(el => {
          next[`h2_${g.h1}_${sub.h2}_el_${el.elementTitle}`] = expanded;
        });
      });
      g.directElements.forEach(el => {
        next[`h1_${g.h1}_el_${el.elementTitle}`] = expanded;
      });
    });
    setExpandedSections(next);
  };

  const removeFieldFromBlock = (blockId: string, fieldId: string) => {
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b =>
        b.id === blockId ? { ...b, boundFieldIds: (b.boundFieldIds || []).filter(id => id !== fieldId) } : b
      )
    }));
  };

  const moveFieldBetweenBlocks = (fromBlockId: string, toBlockId: string, fieldId: string, targetIndex?: number) => {
    if (fromBlockId === toBlockId) return;
    setTemplate(prev => {
      const sourceBlock = prev.layoutBlocks.find(bl => bl.id === fromBlockId);
      const movedOverride = sourceBlock?.ruleOverrides?.[fieldId];
      const blocks = prev.layoutBlocks.map(b => {
        if (b.id === fromBlockId) {
          const nextOverrides = { ...(b.ruleOverrides || {}) };
          delete nextOverrides[fieldId];
          return {
            ...b,
            boundFieldIds: (b.boundFieldIds || []).filter(id => id !== fieldId),
            ruleOverrides: nextOverrides
          };
        }
        if (b.id === toBlockId) {
          const current = (b.boundFieldIds || []).filter(id => id !== fieldId);
          const existingOverrides = b.ruleOverrides || {};
          const newOverrides = movedOverride ? { ...existingOverrides, [fieldId]: movedOverride } : existingOverrides;
          if (targetIndex === undefined || targetIndex < 0 || targetIndex >= current.length) {
            return {
              ...b,
              boundFieldIds: [...current, fieldId],
              ruleOverrides: newOverrides
            };
          }
          const next = [...current];
          next.splice(targetIndex, 0, fieldId);
          return {
            ...b,
            boundFieldIds: next,
            ruleOverrides: newOverrides
          };
        }
        return b;
      });
      return { ...prev, layoutBlocks: blocks };
    });
  };

  const reorderFieldInBlock = (blockId: string, fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        if (b.id !== blockId || !b.boundFieldIds) return b;
        return {
          ...b,
          boundFieldIds: reorderArray(b.boundFieldIds, fromIndex, toIndex)
        };
      })
    }));
  };

  const reorderChartInBlock = (blockId: string, fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        if (b.id !== blockId || !b.chartItems) return b;
        return {
          ...b,
          chartItems: reorderArray(b.chartItems, fromIndex, toIndex)
        };
      })
    }));
  };

  const moveChartBetweenBlocks = (fromBlockId: string, toBlockId: string, chartId: string, targetIndex?: number) => {
    if (fromBlockId === toBlockId) return;
    setTemplate(prev => {
      let movedChart: ReportChartItemConfig | null = null;
      prev.layoutBlocks.forEach(b => {
        if (b.id === fromBlockId && b.chartItems) {
          const found = b.chartItems.find(c => c.id === chartId);
          if (found) movedChart = found;
        }
      });
      if (!movedChart) return prev;
      const targetChart = movedChart;

      const blocks = prev.layoutBlocks.map(b => {
        if (b.id === fromBlockId) {
          return {
            ...b,
            chartItems: (b.chartItems || []).filter(c => c.id !== chartId)
          };
        }
        if (b.id === toBlockId) {
          const current = (b.chartItems || []).filter(c => c.id !== chartId);
          if (targetIndex === undefined || targetIndex < 0 || targetIndex >= current.length) {
            return {
              ...b,
              chartItems: [...current, targetChart]
            };
          }
          const next = [...current];
          next.splice(targetIndex, 0, targetChart);
          return {
            ...b,
            chartItems: next
          };
        }
        return b;
      });
      return { ...prev, layoutBlocks: blocks };
    });
  };

  const updateRuleOverride = (fieldId: string, updates: any) => {
    setTemplate(prev => {
      // 1. Tra cứu khối gốc trong Form để xác định chính xác loại khối và tập trường
      const sourceFormBlock = (selectedForm?.layoutBlocks || []).find(b => {
        if (b.type === 'TABLE') {
          return (b.tableRows || []).some(r => (b.tableColumns || []).some(c => `${b.id}_${r.id}_${c.id}` === fieldId));
        }
        if (b.type === 'INFO_GRID' || b.type === 'CHECKLIST_TABLE') {
          return (b.fields || []).some(f => f.id === fieldId);
        }
        return false;
      });

      const isTableField = sourceFormBlock?.type === 'TABLE';
      const targetType = isTableField ? 'TABLE' : (sourceFormBlock?.type === 'INFO_GRID' ? 'INFO_GRID' : null);

      const allFields = extractAllFormFields(selectedForm?.layoutBlocks || []);
      const field = allFields.find(f => f.id === fieldId) || (selectedField?.id === fieldId ? selectedField : null);
      const groupTitle = field ? extractParentGroupTitle(field, prev.layoutBlocks) : '';
      const cleanGroup = groupTitle.trim().toLowerCase();

      // 2. Strict Priority resolution: BẮT BUỘC lọc theo đúng targetType (CẤM SECTION_LABEL)
      let targetBlock: ReportBlockConfig | undefined;

      if (targetType) {
        if (activeBlock && activeBlock.type === targetType && (
          activeBlock.boundFieldIds?.includes(fieldId) ||
          (activeBlock.title || '').trim().toLowerCase() === cleanGroup
        )) {
          targetBlock = prev.layoutBlocks.find(b => b.id === activeBlock.id);
        }
        if (!targetBlock) {
          targetBlock = prev.layoutBlocks.find(b => b.type === targetType && b.boundFieldIds?.includes(fieldId));
        }
        if (!targetBlock) {
          targetBlock = prev.layoutBlocks.find(b => b.type === targetType && b.ruleOverrides?.[fieldId] !== undefined);
        }
        if (!targetBlock && cleanGroup) {
          targetBlock = prev.layoutBlocks.find(b => b.type === targetType && (b.title || '').trim().toLowerCase() === cleanGroup);
        }
      }

      if (!targetBlock) {
        return {
          ...prev,
          ruleOverrides: {
            ...(prev.ruleOverrides || {}),
            [fieldId]: {
              ...(prev.ruleOverrides?.[fieldId] || { fieldId }),
              ...updates
            }
          }
        };
      }

      const overrides = { ...(targetBlock.ruleOverrides || {}) };
      overrides[fieldId] = {
        ...(overrides[fieldId] || { fieldId }),
        ...updates
      };

      const boundIds = targetBlock.boundFieldIds || [];
      const updatedBound = boundIds.includes(fieldId) ? boundIds : [...boundIds, fieldId];

      return {
        ...prev,
        ruleOverrides: {
          ...(prev.ruleOverrides || {}),
          [fieldId]: {
            ...(prev.ruleOverrides?.[fieldId] || { fieldId }),
            ...updates
          }
        },
        layoutBlocks: prev.layoutBlocks.map(b => {
          if (b.id === targetBlock!.id) {
            return { ...b, boundFieldIds: updatedBound, ruleOverrides: overrides };
          }
          if (b.ruleOverrides?.[fieldId] !== undefined || (b.type === 'SECTION_LABEL' && b.boundFieldIds?.includes(fieldId))) {
            const co = { ...(b.ruleOverrides || {}) };
            delete co[fieldId];
            return { ...b, boundFieldIds: (b.boundFieldIds || []).filter(id => id !== fieldId), ruleOverrides: co };
          }
          return b;
        })
      };
    });
  };

  const handleSelectH1Section = (h1Title: string) => {
    setSelectedFieldId(null);
    setActiveChartSelection(null);
    setRightTab('properties');

    const cleanTitle = h1Title.trim().toLowerCase();
    const existingH1Block = template.layoutBlocks.find(b =>
      b.type === 'SECTION_LABEL' &&
      (b.titleFormat === 'H1' || !b.titleFormat) &&
      b.title.trim().toLowerCase() === cleanTitle
    );

    if (existingH1Block) {
      setActiveBlockId(existingH1Block.id);
    } else {
      const anyMatchingBlock = template.layoutBlocks.find(b => b.title.trim().toLowerCase() === cleanTitle);
      if (anyMatchingBlock) {
        setActiveBlockId(anyMatchingBlock.id);
      } else {
        const newBlock: ReportBlockConfig = {
          id: `rep_block_${Date.now()}`,
          type: 'SECTION_LABEL',
          title: h1Title,
          titleFormat: 'H1',
          weight: undefined,
          isWeightManual: false,
          isKnockout: false,
          hiddenInReport: activeCanvasTab === 'form'
        };
        setTemplate(prev => ({
          ...prev,
          layoutBlocks: insertAfterActive(prev.layoutBlocks, newBlock, activeBlockId)
        }));
        setActiveBlockId(newBlock.id);
      }
    }
  };

  const handleSelectH2Subgroup = (h2Title: string) => {
    setSelectedFieldId(null);
    setActiveChartSelection(null);
    setRightTab('properties');

    const cleanTitle = h2Title.trim().toLowerCase();
    const existingH2Block = template.layoutBlocks.find(b =>
      b.type === 'SECTION_LABEL' &&
      b.titleFormat === 'H2' &&
      (b.title || '').trim().toLowerCase() === cleanTitle
    );

    if (existingH2Block) {
      setActiveBlockId(existingH2Block.id);
    } else {
      const newBlock: ReportBlockConfig = {
        id: `rep_block_h2_${Date.now()}`,
        type: 'SECTION_LABEL',
        title: h2Title,
        titleFormat: 'H2',
        weight: undefined,
        isWeightManual: false,
        isKnockout: false,
        hiddenInReport: activeCanvasTab === 'form'
      };
      setTemplate(prev => ({
        ...prev,
        layoutBlocks: insertAfterActive(prev.layoutBlocks, newBlock, activeBlockId)
      }));
      setActiveBlockId(newBlock.id);
    }
  };

  const handleSelectElementGroup = (elementTitle: string, fieldIds: string[]) => {
    setSelectedFieldId(null);
    setActiveChartSelection(null);
    setRightTab('properties');

    const cleanTitle = elementTitle.trim().toLowerCase();
    const existingTableBlock = template.layoutBlocks.find(b =>
      b.type === 'TABLE' &&
      ((b.title || '').trim().toLowerCase() === cleanTitle || b.boundFieldIds?.some(id => fieldIds.includes(id)))
    );

    if (existingTableBlock) {
      const missingIds = fieldIds.filter(id => !existingTableBlock.boundFieldIds?.includes(id));
      if (missingIds.length > 0) {
        const updatedBound = [...(existingTableBlock.boundFieldIds || []), ...missingIds];
        setTemplate(prev => ({
          ...prev,
          layoutBlocks: prev.layoutBlocks.map(b => b.id === existingTableBlock.id ? { ...b, boundFieldIds: updatedBound } : b)
        }));
      }
      setActiveBlockId(existingTableBlock.id);
    } else {
      const newBlock: ReportBlockConfig = {
        id: `rep_block_${Date.now()}`,
        type: 'TABLE',
        title: elementTitle,
        boundFieldIds: fieldIds,
        weight: undefined,
        isWeightManual: false,
        isKnockout: false,
        hiddenInReport: activeCanvasTab === 'form'
      };
      setTemplate(prev => ({
        ...prev,
        layoutBlocks: insertAfterActive(prev.layoutBlocks, newBlock, activeBlockId)
      }));
      setActiveBlockId(newBlock.id);
    }
  };

  const handleUpdateChildElementWeight = (elementTitle: string, blockId: string | undefined, newWeight: number) => {
    setTemplate(prev => {
      if (blockId) {
        return {
          ...prev,
          layoutBlocks: prev.layoutBlocks.map(b => b.id === blockId ? { ...b, weight: newWeight, isWeightManual: true } : b)
        };
      }
      const cleanTitle = elementTitle.trim().toLowerCase();
      const existingIdx = prev.layoutBlocks.findIndex(b =>
        b.type === 'TABLE' && (b.title || '').trim().toLowerCase() === cleanTitle
      );
      if (existingIdx >= 0) {
        return {
          ...prev,
          layoutBlocks: prev.layoutBlocks.map((b, idx) => idx === existingIdx ? { ...b, weight: newWeight, isWeightManual: true } : b)
        };
      }
      const allElements = hierarchyGroups.flatMap(h1 => h1.h2Groups).flatMap(h2 => h2.elements || []);
      const matchedEl = allElements.find(el => el.elementTitle.trim().toLowerCase() === cleanTitle);
      const newBlock: ReportBlockConfig = {
        id: `rep_block_tbl_${Date.now()}`,
        type: 'TABLE',
        title: elementTitle,
        weight: newWeight,
        isWeightManual: true,
        hiddenInReport: activeCanvasTab === 'form',
        boundFieldIds: matchedEl ? matchedEl.fields.map(f => f.id) : []
      };
      return {
        ...prev,
        layoutBlocks: [...prev.layoutBlocks, newBlock]
      };
    });
  };

  const handleUpdateH1ChildWeight = (childTitle: string, blockId: string | undefined, newWeight: number, isElement?: boolean) => {
    setTemplate(prev => {
      if (blockId) {
        return {
          ...prev,
          layoutBlocks: prev.layoutBlocks.map(b => b.id === blockId ? { ...b, weight: newWeight, isWeightManual: true } : b)
        };
      }
      const cleanTitle = childTitle.trim().toLowerCase();
      const existingIdx = prev.layoutBlocks.findIndex(b => {
        if (isElement) {
          return b.type === 'TABLE' && (b.title || '').trim().toLowerCase() === cleanTitle;
        } else {
          return b.type === 'SECTION_LABEL' && b.titleFormat === 'H2' && (b.title || '').trim().toLowerCase() === cleanTitle;
        }
      });
      if (existingIdx >= 0) {
        return {
          ...prev,
          layoutBlocks: prev.layoutBlocks.map((b, idx) => idx === existingIdx ? { ...b, weight: newWeight, isWeightManual: true } : b)
        };
      }
      if (isElement) {
        const allElements = hierarchyGroups.flatMap(h1 => [
          ...(h1.directElements || []),
          ...h1.h2Groups.flatMap(h2 => h2.elements || [])
        ]);
        const matchedEl = allElements.find(el => el.elementTitle.trim().toLowerCase() === cleanTitle);
        const newBlock: ReportBlockConfig = {
          id: `rep_block_tbl_${Date.now()}`,
          type: 'TABLE',
          title: childTitle,
          weight: newWeight,
          isWeightManual: true,
          hiddenInReport: activeCanvasTab === 'form',
          boundFieldIds: matchedEl ? matchedEl.fields.map(f => f.id) : []
        };
        return {
          ...prev,
          layoutBlocks: [...prev.layoutBlocks, newBlock]
        };
      } else {
        const newBlock: ReportBlockConfig = {
          id: `rep_block_h2_${Date.now()}`,
          type: 'SECTION_LABEL',
          title: childTitle,
          titleFormat: 'H2',
          weight: newWeight,
          isWeightManual: true,
          hiddenInReport: activeCanvasTab === 'form',
          isKnockout: false
        };
        return {
          ...prev,
          layoutBlocks: [...prev.layoutBlocks, newBlock]
        };
      }
    });
  };

  const handleResetH1ChildrenWeights = (h1Title: string) => {
    const cleanH1 = (h1Title || '').trim().toLowerCase();
    const matchingH1 = hierarchyGroups.find(g => g.h1.trim().toLowerCase() === cleanH1);
    if (!matchingH1) return;
    const h2Titles = new Set(matchingH1.h2Groups.map(g => g.h2.trim().toLowerCase()));
    const directElTitles = new Set((matchingH1.directElements || []).map(el => el.elementTitle.trim().toLowerCase()));

    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        const t = (b.title || '').trim().toLowerCase();
        if (b.type === 'SECTION_LABEL' && b.titleFormat === 'H2' && h2Titles.has(t)) {
          return { ...b, weight: undefined, isWeightManual: false };
        }
        if (b.type === 'TABLE' && directElTitles.has(t)) {
          return { ...b, weight: undefined, isWeightManual: false };
        }
        return b;
      })
    }));
  };

  const handleResetH2ChildrenWeights = (h2Title: string) => {
    const cleanH2 = (h2Title || '').trim().toLowerCase();
    let targetH2: FieldHierarchyGroup['h2Groups'][number] | undefined;
    for (const h1 of hierarchyGroups) {
      const found = h1.h2Groups.find(g => g.h2.trim().toLowerCase() === cleanH2);
      if (found) {
        targetH2 = found;
        break;
      }
    }
    if (!targetH2) return;
    const elTitles = new Set((targetH2.elements || []).map(el => el.elementTitle.trim().toLowerCase()));

    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b => {
        if (b.type === 'TABLE' && elTitles.has((b.title || '').trim().toLowerCase())) {
          return { ...b, weight: undefined, isWeightManual: false };
        }
        return b;
      })
    }));
  };

  const handleResetTableFieldsWeights = (blockId: string, fieldIds: string[]) => {
    const idSet = new Set(fieldIds);
    setTemplate(prev => {
      const nextTemplateOverrides = { ...(prev.ruleOverrides || {}) };
      idSet.forEach(fid => {
        if (nextTemplateOverrides[fid]) {
          nextTemplateOverrides[fid] = { ...nextTemplateOverrides[fid], weight: undefined, isWeightManual: false };
        }
      });
      return {
        ...prev,
        ruleOverrides: nextTemplateOverrides,
        layoutBlocks: prev.layoutBlocks.map(b => {
          if (b.id !== blockId && !b.boundFieldIds?.some(id => idSet.has(id))) return b;
          const nextBlockOverrides = { ...(b.ruleOverrides || {}) };
          idSet.forEach(fid => {
            if (nextBlockOverrides[fid]) {
              nextBlockOverrides[fid] = { ...nextBlockOverrides[fid], weight: undefined, isWeightManual: false };
            }
          });
          return { ...b, ruleOverrides: nextBlockOverrides };
        })
      };
    });
  };

  const allFormFields: FormFieldISO[] = extractAllFormFields(selectedForm?.layoutBlocks || []);
  const filteredFormFields = allFormFields.filter(f =>
    (f.checkItem || '').toLowerCase().includes(searchFieldQuery.toLowerCase()) ||
    (f.id || '').toLowerCase().includes(searchFieldQuery.toLowerCase()) ||
    (f.locationCode || '').toLowerCase().includes(searchFieldQuery.toLowerCase()) ||
    (f.sectionH1 || '').toLowerCase().includes(searchFieldQuery.toLowerCase()) ||
    (f.sectionH2 || '').toLowerCase().includes(searchFieldQuery.toLowerCase())
  );
  const hierarchyGroups = React.useMemo(() => groupFieldsByHierarchy(filteredFormFields), [filteredFormFields]);

  const handleInsertChartIntoInfoGrid = (chartType: 'RADAR' | 'BAR', targetBlockId?: string, targetInsertIndex?: number) => {
    if (isLocked || activeCanvasTab === 'form') return;
    const newChart = chartType === 'RADAR' ? createDefaultRadarChartConfig() : createDefaultBarChartConfig();
    const resolvedBlockId = targetBlockId || (
      template.layoutBlocks.find(b => b.id === activeBlockId && b.type === 'INFO_GRID')?.id
    );
    if (resolvedBlockId) {
      setTemplate(prev => ({
        ...prev,
        layoutBlocks: prev.layoutBlocks.map(b =>
          b.id === resolvedBlockId
            ? { ...b, chartItems: [...(b.chartItems || []), newChart] }
            : b
        )
      }));
      setActiveBlockId(resolvedBlockId);
      setSelectedFieldId(null);
      setActiveChartSelection({ blockId: resolvedBlockId, chartId: newChart.id });
      setRightTab('properties');
    } else {
      const newGridId = `rep_block_grid_${Date.now()}`;
      const newGridBlock: ReportBlockConfig = {
        id: newGridId,
        type: 'INFO_GRID',
        title: '',
        titleFormat: 'NONE',
        columns: 1,
        boundFieldIds: [],
        chartItems: [newChart]
      };
      setTemplate(prev => {
        if (targetInsertIndex !== undefined && targetInsertIndex >= 0 && targetInsertIndex <= prev.layoutBlocks.length) {
          const blocks = [...prev.layoutBlocks];
          blocks.splice(targetInsertIndex, 0, newGridBlock);
          return { ...prev, layoutBlocks: blocks };
        }
        return {
          ...prev,
          layoutBlocks: insertAfterActive(prev.layoutBlocks, newGridBlock, activeBlockId)
        };
      });
      setActiveBlockId(newGridId);
      setSelectedFieldId(null);
      setActiveChartSelection({ blockId: newGridId, chartId: newChart.id });
      setRightTab('properties');
    }
  };

  const handleUpdateChartItem = (blockId: string, updatedChart: ReportChartItemConfig) => {
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b =>
        b.id === blockId
          ? {
              ...b,
              chartItems: (b.chartItems || []).map(c =>
                c.id === updatedChart.id ? updatedChart : c
              )
            }
          : b
      )
    }));
  };

  const handleDeleteChartItem = (blockId: string, chartId: string) => {
    setTemplate(prev => ({
      ...prev,
      layoutBlocks: prev.layoutBlocks.map(b =>
        b.id === blockId
          ? { ...b, chartItems: (b.chartItems || []).filter(c => c.id !== chartId) }
          : b
      )
    }));
    if (activeChartSelection?.chartId === chartId) {
      setActiveChartSelection(null);
    }
  };

  const handleSyncChartWeightToSource = (fieldOrGroupId: string, newWeight: number) => {
    const matchedField = allFormFields.find(f => f.id === fieldOrGroupId);
    if (matchedField) {
      updateRuleOverride(fieldOrGroupId, { weight: newWeight, isWeightManual: true });
      return;
    }
    setTemplate(prev => {
      const cleanId = fieldOrGroupId.trim().toLowerCase();
      const exists = prev.layoutBlocks.some(
        b => b.id === fieldOrGroupId || (b.title || '').trim().toLowerCase() === cleanId
      );
      if (exists) {
        return {
          ...prev,
          layoutBlocks: prev.layoutBlocks.map(b =>
            b.id === fieldOrGroupId || (b.title || '').trim().toLowerCase() === cleanId
              ? { ...b, weight: newWeight, isWeightManual: true }
              : b
          )
        };
      }
      const matchedH1 = hierarchyGroups.find(g => g.h1.trim().toLowerCase() === cleanId);
      if (matchedH1) {
        const newH1Block: ReportBlockConfig = {
          id: `rep_block_h1_${Date.now()}`,
          type: 'SECTION_LABEL',
          title: matchedH1.h1,
          titleFormat: 'H1',
          weight: newWeight,
          isWeightManual: true,
          isKnockout: false,
          hiddenInReport: true
        };
        return { ...prev, layoutBlocks: [...prev.layoutBlocks, newH1Block] };
      }
      const matchedH2 = hierarchyGroups.flatMap(g => g.h2Groups).find(sub => sub.h2.trim().toLowerCase() === cleanId);
      if (matchedH2) {
        const newH2Block: ReportBlockConfig = {
          id: `rep_block_h2_${Date.now()}`,
          type: 'SECTION_LABEL',
          title: matchedH2.h2,
          titleFormat: 'H2',
          weight: newWeight,
          isWeightManual: true,
          isKnockout: false,
          hiddenInReport: true
        };
        return { ...prev, layoutBlocks: [...prev.layoutBlocks, newH2Block] };
      }
      return prev;
    });
  };

  const resolveDroppedFieldPayload = (fieldId: string): ChartDragSourcePayload | null => {
    const f = allFormFields.find(item => item.id === fieldId);
    if (!f) return null;
    const evalRes = computedData?.evaluations?.[f.id];
    const override = template.ruleOverrides?.[f.id];
    return {
      kind: 'field',
      id: f.id,
      title: f.checkItem || f.id,
      score: evalRes?.score !== undefined ? evalRes.score : 3.0,
      weight: override?.weight !== undefined ? override.weight : 20
    };
  };

  const handleSelectTableGroupFromCanvas = (groupTitle: string) => {
    const cleanTarget = groupTitle.trim().toLowerCase();
    // Ưu tiên 1: Nếu là Element / Table cấp dưới H2 hoặc trực tiếp dưới H1 -> mở Table Properties
    let matchedFieldIds: string[] = [];
    for (const h1 of hierarchyGroups) {
      for (const h2 of h1.h2Groups) {
        const el = h2.elements.find(e => e.elementTitle.trim().toLowerCase() === cleanTarget);
        if (el) {
          matchedFieldIds = el.fields.map(f => f.id);
          break;
        }
      }
      if (matchedFieldIds.length > 0) break;
      const directEl = h1.directElements.find(e => e.elementTitle.trim().toLowerCase() === cleanTarget);
      if (directEl) {
        matchedFieldIds = directEl.fields.map(f => f.id);
        break;
      }
    }
    if (matchedFieldIds.length > 0) {
      handleSelectElementGroup(groupTitle, matchedFieldIds);
      return;
    }

    // Ưu tiên 2: Nếu là tiêu đề H2 thực sự -> mở H2 Section Properties
    for (const h1 of hierarchyGroups) {
      const h2 = h1.h2Groups.find(g => g.h2.trim().toLowerCase() === cleanTarget);
      if (h2) {
        handleSelectH2Subgroup(h2.h2);
        return;
      }
    }

    // Ưu tiên 3: Fallback tìm theo locationCode
    const fieldMatches = allFormFields.filter(f =>
      (f.locationCode && f.locationCode.split(' › ')[0].trim().toLowerCase() === cleanTarget) ||
      (f.locationCode && f.locationCode.trim().toLowerCase() === cleanTarget)
    );
    if (fieldMatches.length > 0) {
      matchedFieldIds = fieldMatches.map(f => f.id);
    }
    handleSelectElementGroup(groupTitle, matchedFieldIds);
  };

  // Handler when clicking a Layout Block (TITLE, SECTION_LABEL, INFO_GRID, SIGN, TABLE) in FormReferenceCanvas
  const handleSelectBlockFromFormCanvas = (formBlockId: string) => {
    setActiveChartSelection(null);
    const existingDirect = template.layoutBlocks.find(b => b.id === formBlockId);
    if (existingDirect) {
      setActiveBlockId(existingDirect.id);
      setSelectedFieldId(null);
      setRightTab('properties');
      return;
    }
    const formBlock = selectedForm?.layoutBlocks?.find(b => b.id === formBlockId);
    if (!formBlock) {
      setActiveBlockId(formBlockId);
      setSelectedFieldId(null);
      setRightTab('properties');
      return;
    }
    if (formBlock.type === 'TITLE') {
      const existingTitle = template.layoutBlocks.find(b => b.type === 'TITLE');
      if (existingTitle) {
        setActiveBlockId(existingTitle.id);
      } else {
        setActiveBlockId(null);
      }
      setSelectedFieldId(null);
      setRightTab('properties');
      return;
    }
    if (formBlock.type === 'SECTION_LABEL') {
      const fmt = formBlock.sectionFormat || formBlock.titleFormat || 'H1';
      if (fmt === 'H2') {
        handleSelectH2Subgroup(formBlock.title || '');
      } else {
        handleSelectH1Section(formBlock.title || '');
      }
      return;
    }
    if (formBlock.type === 'INFO_GRID') {
      const formInfoGrids = (selectedForm?.layoutBlocks || []).filter(b => b.type === 'INFO_GRID');
      const formInfoIdx = formInfoGrids.findIndex(b => b.id === formBlock.id);
      const reportInfoGrids = template.layoutBlocks.filter(b => b.type === 'INFO_GRID');
      const formFieldIds = (formBlock.fields || []).map(f => f.id);
      const matchedInfo = reportInfoGrids.find(rb =>
        formFieldIds.length > 0 && rb.boundFieldIds?.some(fid => formFieldIds.includes(fid))
      ) || (formInfoIdx >= 0 ? reportInfoGrids[formInfoIdx] : undefined);

      if (matchedInfo) {
        setActiveBlockId(matchedInfo.id);
      } else {
        setActiveBlockId(null);
      }
      setSelectedFieldId(null);
      setRightTab('properties');
      return;
    }
    if (formBlock.type === 'TABLE') {
      const tableFields = extractTableFields(formBlock);
      const tableFieldIds = tableFields.map(f => f.id);
      handleSelectElementGroup(formBlock.title || 'Bảng', tableFieldIds);
      return;
    }
    const matchedByTypeAndTitle = template.layoutBlocks.find(
      b => b.type === (formBlock.type as any) && (
        (b.title || '').trim().toLowerCase() === (formBlock.title || '').trim().toLowerCase() ||
        formBlock.type === 'SIGN'
      )
    );
    if (matchedByTypeAndTitle) {
      setActiveBlockId(matchedByTypeAndTitle.id);
      setSelectedFieldId(null);
      setRightTab('properties');
      return;
    }
    setActiveBlockId(formBlockId);
    setSelectedFieldId(null);
    setRightTab('properties');
  };

  const selectedField = selectedFieldId ? allFormFields.find(f => f.id === selectedFieldId) : null;

  if (loading) {
    return (
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(255,255,255,0.9)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <p style={{ color: 'var(--text-secondary)' }}>Đang tải Report Builder...</p>
      </div>
    );
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#f8fafc', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      
      {/* ── Warning banner when viewing old revision in read-only mode ── */}
      {viewingRevisionVersion && (
        <div style={{
          background: '#fffbeb',
          borderBottom: '1px solid #fde68a',
          padding: '0.5rem 1.25rem',
          fontSize: '0.82rem',
          color: '#b45309',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontWeight: 500,
          flexShrink: 0
        }}>
          <span>
            ⚠️ Bạn đang xem phiên bản cũ <strong>{viewingRevisionVersion}</strong> (Chế độ chỉ đọc - Read-only).
          </span>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={handleCommitRestore}
              style={{
                background: '#059669',
                border: 'none',
                color: '#ffffff',
                padding: '0.2rem 0.6rem',
                borderRadius: '4px',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Khôi phục thành bản nháp hiện tại
            </button>
            <button
              type="button"
              onClick={handleReturnToDraft}
              style={{
                background: '#b45309',
                border: 'none',
                color: '#ffffff',
                padding: '0.2rem 0.6rem',
                borderRadius: '4px',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Quay lại bản nháp hiện tại
            </button>
          </div>
        </div>
      )}

      {/* ── Top Action Bar ── */}
      <div style={{
        height: '56px',
        background: '#ffffff',
        borderBottom: '1px solid var(--neutral-border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 1.25rem',
        zIndex: 10,
        boxSizing: 'border-box',
        flexShrink: 0
      }}>
        {/* 1. LEFT: Identity, Status & Canvas Mode Switcher [Form | Report] */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <FileText size={18} style={{ color: 'var(--primary)' }} />
            <h2 style={{ fontSize: '0.95rem', fontWeight: 700, margin: 0, whiteSpace: 'nowrap' }}>Report Builder</h2>
            {template.status !== 'DRAFT' && (
              <span className={`badge ${template.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}`} style={{ fontSize: '0.65rem', padding: '0.1rem 0.4rem' }}>
                {template.status}
              </span>
            )}
          </div>

          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: '#f0fdfa',
            padding: '2px',
            borderRadius: '6px',
            border: '1px solid #99f6e4'
          }}>
            <button
              type="button"
              onClick={() => {
                setActiveCanvasTab('form');
                setActiveBlockId(null);
                setSelectedFieldId(null);
              }}
              style={{
                padding: '2px 10px',
                fontSize: '0.75rem',
                fontWeight: activeCanvasTab === 'form' ? 700 : 500,
                color: activeCanvasTab === 'form' ? 'var(--primary)' : '#64748b',
                background: activeCanvasTab === 'form' ? '#ffffff' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                boxShadow: activeCanvasTab === 'form' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Xem biểu mẫu gốc và chọn trực tiếp câu hỏi/bảng trên Canvas"
            >
              Form
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCanvasTab('report');
                setActiveBlockId(null);
                setSelectedFieldId(null);
              }}
              style={{
                padding: '2px 10px',
                fontSize: '0.75rem',
                fontWeight: activeCanvasTab === 'report' ? 700 : 500,
                color: activeCanvasTab === 'report' ? 'var(--primary)' : '#64748b',
                background: activeCanvasTab === 'report' ? '#ffffff' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                boxShadow: activeCanvasTab === 'report' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Thiết kế bố cục và bảng điểm Báo cáo"
            >
              Report
            </button>
          </div>
        </div>

        {/* 2. CENTER: Section Adders Toolbar */}
        <div style={{ display: 'inline-flex', alignItems: 'center', background: '#f8fafc', padding: '2px', borderRadius: '6px', border: '1px solid #cbd5e1', gap: '2px', flexShrink: 0 }}>
          <button 
            type="button" 
            onClick={() => handleAddBlock('TITLE')}
            className="btn"
            style={{ padding: '3px 8px', fontSize: '0.75rem', fontWeight: 500, background: 'transparent', border: 'none', color: '#334155', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
            title="Thêm Tiêu đề báo cáo"
          >
            <FileText size={13} style={{ color: 'var(--primary)' }} />
            <span>+ Title</span>
          </button>

          <button 
            type="button" 
            onClick={() => handleAddBlock('INFO_GRID')}
            className="btn"
            style={{ padding: '3px 8px', fontSize: '0.75rem', fontWeight: 500, background: 'transparent', border: 'none', color: '#334155', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
            title="Thêm Lưới thông tin"
          >
            <Grid size={13} style={{ color: 'var(--primary)' }} />
            <span>+ Info Grid</span>
          </button>

          <button 
            type="button" 
            onClick={() => handleAddBlock('TABLE')}
            className="btn"
            style={{ padding: '3px 8px', fontSize: '0.75rem', fontWeight: 500, background: 'transparent', border: 'none', color: '#334155', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
            title="Thêm Bảng đánh giá tiêu chuẩn"
          >
            <TableIcon size={13} style={{ color: 'var(--primary)' }} />
            <span>+ Table</span>
          </button>

          <button 
            type="button" 
            onClick={() => handleAddBlock('SIGN')}
            className="btn"
            style={{ padding: '3px 8px', fontSize: '0.75rem', fontWeight: 500, background: 'transparent', border: 'none', color: '#334155', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
            title="Thêm Khối chữ ký"
          >
            <PenTool size={13} style={{ color: 'var(--primary)' }} />
            <span>+ Sign</span>
          </button>

          <button 
            type="button" 
            onClick={() => handleAddBlock('SECTION_LABEL')}
            className="btn"
            style={{ padding: '3px 8px', fontSize: '0.75rem', fontWeight: 500, background: 'transparent', border: 'none', color: '#334155', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
            title="Thêm Nhãn phân cách"
          >
            <AlignLeft size={13} style={{ color: 'var(--primary)' }} />
            <span>+ Label</span>
          </button>
        </div>

        {/* 3. RIGHT: Page Setup, PDF Export, Print, Save, Close */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
          {/* Page Size Segmented Switcher */}
          <div style={{ 
            display: 'inline-flex', 
            alignItems: 'center', 
            background: '#f1f5f9', 
            padding: '2px', 
            borderRadius: '6px', 
            border: '1px solid #cbd5e1'
          }}>
            <button
              type="button"
              onClick={() => setTemplate(prev => ({ ...prev, pageSize: 'A4' }))}
              style={{
                padding: '2px 8px',
                fontSize: '0.75rem',
                fontWeight: (template.pageSize || 'A4') === 'A4' ? 600 : 400,
                color: (template.pageSize || 'A4') === 'A4' ? '#0f172a' : '#64748b',
                background: (template.pageSize || 'A4') === 'A4' ? '#ffffff' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                boxShadow: (template.pageSize || 'A4') === 'A4' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Khổ in A4 Dọc tiêu chuẩn (210mm x 297mm)"
            >
              A4 Dọc
            </button>
            <button
              type="button"
              onClick={() => setTemplate(prev => ({ ...prev, pageSize: 'A5_LANDSCAPE' }))}
              style={{
                padding: '2px 8px',
                fontSize: '0.75rem',
                fontWeight: template.pageSize === 'A5_LANDSCAPE' ? 600 : 400,
                color: template.pageSize === 'A5_LANDSCAPE' ? '#0f172a' : '#64748b',
                background: template.pageSize === 'A5_LANDSCAPE' ? '#ffffff' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                boxShadow: template.pageSize === 'A5_LANDSCAPE' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Khổ in A5 Ngang (210mm x 148mm)"
            >
              A5 Ngang
            </button>
          </div>

          <div style={{ borderLeft: '1px solid var(--neutral-border)', height: '16px', margin: '0 0.1rem' }} />

          {/* Export PDF & Print */}
          <button 
            type="button"
            onClick={() => {
              setAutoExportPdf(true);
              setShowPrintPreview(true);
            }}
            style={{
              background: 'none',
              border: '1px solid #cbd5e1',
              color: '#334155',
              padding: '3px 10px',
              borderRadius: '4px',
              fontSize: '0.78rem',
              fontWeight: 500,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              transition: 'all 0.2s'
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = '#f8fafc'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
            title="Xuất báo cáo dạng file PDF vector"
          >
            <FileText size={13} />
            <span>PDF</span>
          </button>

          <button 
            type="button"
            onClick={() => {
              setAutoExportPdf(false);
              setShowPrintPreview(true);
            }}
            style={{
              background: 'none',
              border: '1px solid #cbd5e1',
              color: '#334155',
              padding: '3px 10px',
              borderRadius: '4px',
              fontSize: '0.78rem',
              fontWeight: 500,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              transition: 'all 0.2s'
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = '#f8fafc'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
            title="In thử hoặc xem trước báo cáo"
          >
            <Printer size={13} />
            <span>Print</span>
          </button>

          <div style={{ borderLeft: '1px solid var(--neutral-border)', height: '16px', margin: '0 0.1rem' }} />

          {/* Save & Close Buttons */}
          <button 
            type="button"
            disabled={isSaved || saving}
            onClick={handleSaveDraft} 
            style={{
              background: isSaved ? '#f1f5f9' : '#0f172a',
              border: isSaved ? '1px solid #cbd5e1' : '1px solid #0f172a',
              color: isSaved ? '#94a3b8' : '#ffffff',
              padding: '3px 12px',
              borderRadius: '4px',
              fontSize: '0.78rem',
              fontWeight: 600,
              cursor: isSaved ? 'default' : 'pointer',
              transition: 'all 0.2s',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}
            onMouseEnter={(e) => { if (!isSaved) e.currentTarget.style.background = '#1e293b'; }}
            onMouseLeave={(e) => { if (!isSaved) e.currentTarget.style.background = '#0f172a'; }}
            title={isSaved ? 'Đã lưu trạng thái mới nhất' : 'Lưu lại thay đổi'}
          >
            {isSaved ? (
              <>
                <Check size={13} strokeWidth={2.5} style={{ color: '#94a3b8' }} />
                <span>Saved</span>
              </>
            ) : (
              <span>{saving ? 'Saving...' : 'Save'}</span>
            )}
          </button>

          <button 
            type="button"
            onClick={handleDiscardChangesAndClose} 
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              padding: '4px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; e.currentTarget.style.background = '#fee2e2'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = '#64748b'; e.currentTarget.style.background = 'none'; }}
            title="Đóng (Close)"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* ── Main 3-Panel Workspace ── */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        
        {/* ── LEFT PANEL: Source & Field Data Tray (Option 3 Icon-First) ── */}
        <div style={{ width: isLeftSidebarCollapsed ? '40px' : '256px', background: isLeftSidebarCollapsed ? '#f8fafc' : '#ffffff', borderRight: '1px solid var(--neutral-border)', display: 'flex', flexDirection: 'column', overflow: 'hidden', transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)', flexShrink: 0 }}>
          {isLeftSidebarCollapsed ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0.5rem 0', gap: '0.6rem', height: '100%' }}>
              <button
                type="button"
                onClick={() => setIsLeftSidebarCollapsed(false)}
                style={{ width: '26px', height: '26px', borderRadius: '5px', border: '1px solid transparent', background: 'transparent', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                title="Mở rộng Sidebar trái"
              >
                <PanelLeftOpen size={15} />
              </button>
              <div style={{ width: '20px', height: '1px', background: '#cbd5e1' }} />
              <button
                type="button"
                onClick={() => {
                  setIsLeftSidebarCollapsed(false);
                  setIsFieldsTrayOpen(true);
                }}
                style={{ width: '26px', height: '26px', borderRadius: '5px', border: '1px solid transparent', background: 'transparent', color: '#475569', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                title={`Mở danh sách FIELDS (${allFormFields.length})`}
              >
                <Layers size={14} />
              </button>
              <span style={{ fontSize: '0.6rem', fontWeight: 700, color: 'var(--primary)', background: '#ccfbf1', padding: '1px 5px', borderRadius: '99px' }}>
                {allFormFields.length}
              </span>
            </div>
          ) : (
            <>
              <div style={{ padding: '0.6rem 0.75rem', borderBottom: '1px solid var(--neutral-border)', background: '#f8fafc' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.28rem' }}>
                  <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                    SOURCE
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsLeftSidebarCollapsed(true)}
                    style={{ width: '22px', height: '22px', borderRadius: '4px', border: 'none', background: 'transparent', color: '#64748b', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                    title="Thu gọn cột Sidebar trái"
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
                <select
                  value={template.linkedFormId}
                  onChange={e => handleFormChange(e.target.value)}
                  style={{ width: '100%', padding: '0.38rem 0.5rem', fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', border: '1px solid var(--neutral-border)', borderRadius: '5px', background: '#ffffff' }}
                >
                  {availableForms.map(f => (
                    <option key={f.formId} value={f.formId}>
                      {f.formTitle || f.formId}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ padding: '0.6rem 0.75rem', borderBottom: '1px solid var(--neutral-border)', background: '#ffffff' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.28rem' }}>
                  <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' }}>
                    SUBMISSION
                  </label>
                </div>
                <select
                  value={sampleSubmission?.id || ''}
                  onChange={e => {
                    const found = sampleSubmissions.find(s => s.id === e.target.value);
                    if (found) setSampleSubmission(found);
                  }}
                  style={{ width: '100%', padding: '0.38rem 0.5rem', fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', border: '1px solid var(--neutral-border)', borderRadius: '5px', background: '#ffffff' }}
                >
                  {sampleSubmissions.length === 0 ? (
                    <option value="">(Chưa có lượt nộp mẫu)</option>
                  ) : (
                    sampleSubmissions.map((s, idx) => {
                      const op = (s as any).operatorId || (s as any).operator_id || 'Operator';
                      const dt = (s as any).submittedAt || (s as any).submitted_at;
                      const dtText = dt ? formatDateBySetting(dt, dateFormat) : '';
                      return (
                        <option key={s.id} value={s.id}>
                          #{idx + 1} - {op} {dtText ? `(${dtText})` : ''}
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Collapsible CHARTS Toggle Bar (Radar & Bar) */}
              <div
                onClick={() => {
                  setIsChartsTrayOpen(prev => {
                    const next = !prev;
                    if (next) setIsFieldsTrayOpen(false);
                    return next;
                  });
                }}
                style={{
                  padding: '0.52rem 0.75rem',
                  borderBottom: '1px solid var(--neutral-border)',
                  background: isChartsTrayOpen ? '#f0fdfa' : '#f8fafc',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '0.78rem' }}>📊</span>
                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: isChartsTrayOpen ? 'var(--primary)' : '#334155', letterSpacing: '0.03em' }}>
                    CHARTS
                  </span>
                  <span style={{ fontSize: '0.62rem', fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: isChartsTrayOpen ? '#ccfbf1' : '#e2e8f0', color: isChartsTrayOpen ? 'var(--primary)' : '#475569' }}>
                    2
                  </span>
                </div>
                <span style={{ color: isChartsTrayOpen ? 'var(--primary)' : '#64748b' }}>
                  {isChartsTrayOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              </div>

              {isChartsTrayOpen && (
                <div style={{ padding: '0.45rem 0.75rem', borderBottom: '1px solid var(--neutral-border)', display: 'flex', flexDirection: 'column', gap: '0.35rem', background: '#ffffff' }}>
                  {(['RADAR', 'BAR'] as const).map(cType => (
                    <div
                      key={cType}
                      draggable={true}
                      onDragStart={e => {
                        e.dataTransfer.setData('application/x-report-chart-type', cType);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => handleInsertChartIntoInfoGrid(cType)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        padding: '0.35rem 0.5rem',
                        border: '1px solid #cbd5e1',
                        borderRadius: '5px',
                        background: '#f8fafc',
                        cursor: 'grab',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: '#1e293b'
                      }}
                      title={`Kéo thả vào INFO_GRID hoặc bấm để thêm ${cType === 'RADAR' ? 'Radar Chart' : 'Bar Chart'}`}
                    >
                      <span style={{ color: '#94a3b8' }}>⠿</span>
                      <span>{cType === 'RADAR' ? '🕸' : '📊'}</span>
                      <span>{cType === 'RADAR' ? 'Radar' : 'Bar'}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Collapsible Icon-First FIELDS Toggle Bar */}
              <div
                onClick={() => {
                  setIsFieldsTrayOpen(prev => {
                    const next = !prev;
                    if (next) setIsChartsTrayOpen(false);
                    return next;
                  });
                }}
                style={{
                  padding: '0.52rem 0.75rem',
                  borderBottom: '1px solid var(--neutral-border)',
                  background: isFieldsTrayOpen ? '#f0fdfa' : '#f8fafc',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                  userSelect: 'none',
                  transition: 'background 0.15s'
                }}
                title={isFieldsTrayOpen ? 'Đóng danh sách FIELDS' : 'Mở danh sách FIELDS'}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Layers size={13} style={{ color: 'var(--primary)' }} />
                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: isFieldsTrayOpen ? 'var(--primary)' : '#334155', letterSpacing: '0.03em' }}>
                    FIELDS
                  </span>
                  <span style={{ fontSize: '0.62rem', fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: isFieldsTrayOpen ? '#ccfbf1' : '#e2e8f0', color: isFieldsTrayOpen ? 'var(--primary)' : '#475569' }}>
                    {filteredFormFields.length}{filteredFormFields.length !== allFormFields.length ? `/${allFormFields.length}` : ''}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                  {isFieldsTrayOpen && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAllSectionsExpanded(true, hierarchyGroups);
                        }}
                        style={{ width: '22px', height: '22px', borderRadius: '4px', border: 'none', background: 'transparent', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                        title="Mở rộng tất cả các nhóm"
                      >
                        <ChevronsUpDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAllSectionsExpanded(false, hierarchyGroups);
                        }}
                        style={{ width: '22px', height: '22px', borderRadius: '4px', border: 'none', background: 'transparent', color: '#64748b', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                        title="Thu gọn tất cả các nhóm"
                      >
                        <ChevronsDownUp size={13} />
                      </button>
                    </>
                  )}
                  <span style={{ width: '20px', height: '20px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: isFieldsTrayOpen ? 'var(--primary)' : '#64748b' }}>
                    {isFieldsTrayOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                </div>
              </div>

              {/* Field Data Dictionary Tray (Rendered on demand when isFieldsTrayOpen is true) */}
              {isFieldsTrayOpen ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '0.6rem 0.75rem' }}>
                  <div style={{ position: 'relative', marginBottom: '0.5rem' }}>
                    <Search size={12} style={{ position: 'absolute', left: '8px', top: '8px', color: 'var(--text-secondary)' }} />
                    <input
                      type="text"
                      placeholder="Tìm kiếm trường..."
                      value={searchFieldQuery}
                      onChange={e => setSearchFieldQuery(e.target.value)}
                      style={{ width: '100%', padding: '0.3rem 0.5rem 0.3rem 1.6rem', fontSize: '0.75rem', border: '1px solid var(--neutral-border)', borderRadius: '4px' }}
                    />
                  </div>

                  <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem', paddingRight: '2px' }}>
              {hierarchyGroups.length === 0 ? (
                <div style={{ padding: '2rem 0.5rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.75rem' }}>
                  {allFormFields.length === 0 ? 'Chưa nạp được trường nào.' : 'Không tìm thấy trường khớp từ khoá.'}
                </div>
              ) : (
                <>
                  {/* Option A: Form Root Draggable Card (All Top-Level Pillars: H1 / H2 / Bảng) */}
                  {(() => {
                    const topLevelInfo = resolveFormTopLevelGroups(
                      hierarchyGroups,
                      template.layoutBlocks,
                      sampleSubmission?.formData,
                      template.ruleOverrides
                    );
                    const formRootTitle =
                      selectedForm?.formTitle ||
                      selectedForm?.layoutBlocks?.find(b => b.type === 'TITLE')?.title ||
                      selectedForm?.formId ||
                      'Toàn bộ Biểu mẫu';

                    return (
                      <div
                        draggable={true}
                        onDragStart={e => {
                          const rootPayload: ChartDragSourcePayload = {
                            kind: 'group',
                            id: selectedForm?.formId || 'form_root',
                            title: formRootTitle,
                            score: topLevelInfo.formCombinedScore.combinedScore ?? 3.0,
                            weight: 100,
                            children: topLevelInfo.items.map(c => ({
                              fieldId: c.fieldId,
                              title: c.title,
                              score: c.score,
                              weight: c.weight
                            }))
                          };
                          e.dataTransfer.setData('application/x-report-chart-source', JSON.stringify(rootPayload));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '5px 8px',
                          minHeight: '30px',
                          background: '#f0fdfa',
                          border: '1.5px solid #99f6e4',
                          borderRadius: '6px',
                          cursor: 'grab',
                          userSelect: 'none',
                          flexShrink: 0,
                          gap: '6px'
                        }}
                        title={`Kéo thả vào Hàng Tổng của Biểu đồ để nạp toàn bộ ${topLevelInfo.items.length} mục ${topLevelInfo.tierLabel}`}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0, flex: 1 }}>
                          <span style={{ color: 'var(--primary)', fontSize: '0.75rem', flexShrink: 0 }}>⠿</span>
                          <FileText size={13} color="var(--primary)" style={{ flexShrink: 0 }} />
                          <span style={{
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            color: '#0f766e',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}>
                            {formRootTitle}
                          </span>
                        </div>
                        <span style={{
                          fontSize: '0.6rem',
                          fontWeight: 800,
                          padding: '1px 6px',
                          borderRadius: '99px',
                          background: 'var(--primary)',
                          color: '#ffffff',
                          flexShrink: 0
                        }}>
                          {topLevelInfo.items.length} {topLevelInfo.tierLabel}
                        </span>
                      </div>
                    );
                  })()}

                  {hierarchyGroups.map((h1Group, h1Idx) => {
                  const h1Key = `h1_${h1Group.h1}`;
                  const isH1Expanded = searchFieldQuery ? true : (expandedSections[h1Key] ?? (h1Idx === 0));
                  const allH1FieldIds = [
                    ...h1Group.h2Groups.flatMap(g => g.fields.map(f => f.id)),
                    ...h1Group.directElements.flatMap(e => e.fields.map(f => f.id))
                  ];
                  const isH1Active = !selectedFieldId && activeBlock && (
                    (activeBlock.type === 'SECTION_LABEL' && (activeBlock.titleFormat === 'H1' || !activeBlock.titleFormat) && activeBlock.title.trim().toLowerCase() === h1Group.h1.trim().toLowerCase()) ||
                    (activeBlock.title?.trim().toLowerCase() === h1Group.h1.trim().toLowerCase())
                  );

                  const renderElementGroupNode = (elGroup: { elementTitle: string; fields: FormFieldISO[] }, parentKey: string, elIdx = 0) => {
                    const elKey = `${parentKey}_el_${elGroup.elementTitle}`;
                    const isElExpanded = searchFieldQuery ? true : (expandedSections[elKey] ?? (elIdx === 0));
                    const elFieldIds = elGroup.fields.map(f => f.id);
                    const isElActive = !selectedFieldId && activeBlock && activeBlock.type === 'TABLE' && (
                      activeBlock.title?.trim().toLowerCase() === elGroup.elementTitle.trim().toLowerCase() ||
                      activeBlock.boundFieldIds?.some(id => elFieldIds.includes(id))
                    );

                    return (
                      <div key={elGroup.elementTitle} style={{ display: 'flex', flexDirection: 'column', gap: '3px', flexShrink: 0 }}>
                        <div
                          draggable={true}
                          onDragStart={(e) => {
                            const tblBlock = template.layoutBlocks.find(b => b.type === 'TABLE' && b.title?.trim().toLowerCase() === elGroup.elementTitle.trim().toLowerCase());
                            const childPayloads = elFieldIds.map(id => resolveDroppedFieldPayload(id)).filter((x): x is NonNullable<typeof x> => !!x);
                            const elScore = calculateWeightedChartScore(childPayloads.map(c => ({ id: c.id, fieldId: c.id, title: c.title, score: c.score, weight: c.weight })));
                            const groupPayload: ChartDragSourcePayload = {
                              kind: 'group',
                              id: tblBlock?.id || elGroup.elementTitle,
                              title: elGroup.elementTitle,
                              score: elScore.combinedScore,
                              weight: tblBlock?.weight !== undefined ? tblBlock.weight : 20,
                              children: childPayloads.map(c => ({ fieldId: c.id, title: c.title, score: c.score, weight: c.weight }))
                            };
                            e.dataTransfer.setData('application/x-report-chart-source', JSON.stringify(groupPayload));
                            e.dataTransfer.setData('application/x-report-group-fields', JSON.stringify(elFieldIds));
                            e.dataTransfer.effectAllowed = 'copy';
                            setIsDraggingField(true);
                          }}
                          onDragEnd={() => {
                            setIsDraggingField(false);
                            setDragOverBlockId(null);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '6px',
                            padding: '3px 6px',
                            minHeight: '26px',
                            boxSizing: 'border-box',
                            background: isElActive ? '#f0fdfa' : '#f8fafc',
                            border: isElActive ? '1px solid var(--primary)' : '1px solid #e2e8f0',
                            borderRadius: '4px',
                            cursor: 'grab',
                            userSelect: 'none',
                            transition: 'all 0.12s'
                          }}
                          onClick={() => handleSelectElementGroup(elGroup.elementTitle, elFieldIds)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0, lineHeight: 1.3 }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSectionExpand(elKey, elIdx === 0);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: '1px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: isElActive ? 'var(--primary)' : '#64748b',
                                flexShrink: 0
                              }}
                              title={isElExpanded ? 'Thu gọn bảng' : 'Mở rộng bảng'}
                            >
                              {isElExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </button>
                            <TableIcon size={11} color={isElActive ? 'var(--primary)' : '#64748b'} style={{ flexShrink: 0 }} />
                            <span
                              style={{
                                fontWeight: isElActive ? 700 : 600,
                                fontSize: '0.71rem',
                                color: isElActive ? '#0f766e' : '#334155',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                              title={`${elGroup.elementTitle} (${elGroup.fields.length} trường) — Click xem thuộc tính hoặc Kéo thả vào Báo cáo`}
                            >
                              {elGroup.elementTitle}
                            </span>
                          </div>
                          <span style={{ fontSize: '0.65rem', color: isElActive ? '#0f766e' : '#94a3b8', fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                            {elGroup.fields.length}
                          </span>
                        </div>

                        {isElExpanded && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', paddingLeft: '10px', borderLeft: '1.5px dashed #cbd5e1', marginLeft: '5px' }}>
                            {elGroup.fields.map(field => {
                              const isBoundToActive = activeBlock?.boundFieldIds?.includes(field.id);
                              const usageCount = getFieldUsageCount(field.id);
                              const badgeStyle = getFieldBadgeStyle(field.type);
                              const TypeIcon = getFieldTypeOption(field.type).icon;
                              const isSelected = selectedFieldId === field.id;
                              return (
                                <div
                                  key={field.id}
                                  draggable={true}
                                  onDragStart={(e) => {
                                    e.dataTransfer.setData('text/plain', field.id);
                                    e.dataTransfer.setData('application/json', JSON.stringify({ fieldId: field.id }));
                                    e.dataTransfer.effectAllowed = 'copy';
                                    setIsDraggingField(true);
                                  }}
                                  onDragEnd={() => {
                                    setIsDraggingField(false);
                                    setDragOverBlockId(null);
                                  }}
                                  onClick={() => {
                                    setSelectedFieldId(field.id);
                                    setActiveBlockId(null);
                                    setRightTab('properties');
                                  }}
                                  style={{
                                    padding: '0.3rem 0.45rem',
                                    borderRadius: '4px',
                                    border: isSelected
                                      ? '1.5px solid var(--primary)'
                                      : isBoundToActive
                                      ? '1px solid #99f6e4'
                                      : '1px solid #e2e8f0',
                                    background: isSelected
                                      ? '#f0fdfa'
                                      : isBoundToActive
                                      ? '#eff6ff'
                                      : '#ffffff',
                                    cursor: 'grab',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    fontSize: '0.73rem',
                                    gap: '6px',
                                    transition: 'all 0.1s',
                                    boxShadow: isSelected ? '0 1px 3px rgba(13, 148, 136, 0.15)' : 'none'
                                  }}
                                  title={`${field.checkItem || field.id} (${badgeStyle.label}) — Kéo thả vào bảng/lưới hoặc click xem chi tiết`}
                                >
                                  <TypeIcon
                                    size={13}
                                    color={badgeStyle.color}
                                    style={{ flexShrink: 0 }}
                                  />
                                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>
                                    <div style={{ fontWeight: isSelected ? 600 : 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {field.checkItem || field.id}
                                    </div>
                                  </div>
                                  {usageCount >= 1 && (
                                    <span
                                      style={{
                                        fontSize: '0.62rem',
                                        padding: '0px 4px',
                                        borderRadius: '4px',
                                        background: '#e0f2fe',
                                        color: '#0369a1',
                                        fontWeight: 700,
                                        fontVariantNumeric: 'tabular-nums',
                                        flexShrink: 0
                                      }}
                                      title={`Đã gán vào ${usageCount} vị trí trong báo cáo`}
                                    >
                                      x{usageCount}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  };

                  return (
                    <div
                      key={h1Group.h1}
                      style={{
                        border: isH1Active ? '1.5px solid var(--primary)' : '1px solid #e2e8f0',
                        borderRadius: '6px',
                        background: '#ffffff',
                        overflow: 'hidden',
                        flexShrink: 0,
                        boxShadow: isH1Active ? '0 1px 3px rgba(13, 148, 136, 0.15)' : 'none',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {/* H1 Section Header */}
                      <div
                        draggable={true}
                        onDragStart={e => {
                          const h1Block = template.layoutBlocks.find(
                            b => b.type === 'SECTION_LABEL' && (b.titleFormat === 'H1' || !b.titleFormat) && (b.title || '').trim().toLowerCase() === h1Group.h1.trim().toLowerCase()
                          );
                          const { childH2Summary, h1CombinedScore } = summarizeH1ChildGroups(
                            h1Group.h1,
                            hierarchyGroups,
                            template.layoutBlocks,
                            sampleSubmission?.formData,
                            template.ruleOverrides
                          );
                          const childrenPayload = childH2Summary.map(r => ({
                            fieldId: r.blockId || r.h2Title,
                            title: r.h2Title,
                            score: r.score !== null ? r.score : 3.0,
                            weight: r.weight
                          }));
                          const groupPayload: ChartDragSourcePayload = {
                            kind: 'group',
                            id: h1Block?.id || h1Group.h1,
                            title: h1Group.h1,
                            score: h1CombinedScore.combinedScore ?? 3.0,
                            weight: h1Block?.weight !== undefined ? h1Block.weight : 20,
                            children: childrenPayload
                          };
                          e.dataTransfer.setData('application/x-report-chart-source', JSON.stringify(groupPayload));
                          e.dataTransfer.setData('application/x-report-group-fields', JSON.stringify(allH1FieldIds));
                          e.dataTransfer.effectAllowed = 'copy';
                          setIsDraggingField(true);
                        }}
                        onDragEnd={() => {
                          setIsDraggingField(false);
                          setDragOverBlockId(null);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '6px',
                          padding: '5px 8px',
                          minHeight: '32px',
                          boxSizing: 'border-box',
                          background: isH1Active ? '#f0fdfa' : '#f8fafc',
                          borderBottom: isH1Expanded ? (isH1Active ? '1px solid #ccfbf1' : '1px solid #e2e8f0') : 'none',
                          cursor: 'grab',
                          userSelect: 'none',
                          transition: 'background 0.12s'
                        }}
                        onClick={() => handleSelectH1Section(h1Group.h1)}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0, lineHeight: 1.3 }}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSectionExpand(h1Key, h1Idx === 0);
                            }}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: '1px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: isH1Active ? 'var(--primary)' : '#475569',
                              flexShrink: 0
                            }}
                            title={isH1Expanded ? 'Thu gọn phân đoạn' : 'Mở rộng phân đoạn'}
                          >
                            {isH1Expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                          <span
                            style={{
                              fontWeight: isH1Active ? 800 : 700,
                              fontSize: '0.74rem',
                              color: isH1Active ? 'var(--primary)' : '#0f172a',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                            title={`${h1Group.h1} (${h1Group.totalFieldsCount} trường) — Click xem thuộc tính hoặc Kéo thả vào Báo cáo`}
                          >
                            {h1Group.h1}
                          </span>
                        </div>

                        <span style={{ fontSize: '0.68rem', color: isH1Active ? 'var(--primary)' : '#64748b', fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                          {h1Group.totalFieldsCount}
                        </span>
                      </div>

                      {/* H1 Children: Level-2 H2 Sections (strictly format H2) + Level-3 Elements */}
                      {isH1Expanded && (
                        <div style={{ padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                          {h1Group.h2Groups.map((h2Group, h2Idx) => {
                            const h2Key = `h2_${h1Group.h1}_${h2Group.h2}`;
                            const isH2Expanded = searchFieldQuery ? true : (expandedSections[h2Key] ?? (h2Idx === 0));
                            const h2FieldIds = h2Group.fields.map(f => f.id);
                            const isH2Active = !selectedFieldId && activeBlock &&
                              activeBlock.type === 'SECTION_LABEL' &&
                              activeBlock.titleFormat === 'H2' &&
                              activeBlock.title?.trim().toLowerCase() === h2Group.h2.trim().toLowerCase();

                            return (
                              <div key={h2Group.h2} style={{ display: 'flex', flexDirection: 'column', gap: '4px', flexShrink: 0 }}>
                                {/* Level 2: Strictly H2 Header */}
                                <div
                                  draggable={true}
                                  onDragStart={(e) => {
                                    const h2Block = template.layoutBlocks.find(b => b.type === 'SECTION_LABEL' && b.titleFormat === 'H2' && b.title?.trim().toLowerCase() === h2Group.h2.trim().toLowerCase());
                                    const childPayloads = h2FieldIds.map(id => resolveDroppedFieldPayload(id)).filter((x): x is NonNullable<typeof x> => !!x);
                                    const h2Score = calculateWeightedChartScore(childPayloads.map(c => ({ id: c.id, fieldId: c.id, title: c.title, score: c.score, weight: c.weight })));
                                    const groupPayload: ChartDragSourcePayload = {
                                      kind: 'group',
                                      id: h2Block?.id || h2Group.h2,
                                      title: h2Group.h2,
                                      score: h2Score.combinedScore,
                                      weight: h2Block?.weight !== undefined ? h2Block.weight : 20,
                                      children: childPayloads.map(c => ({ fieldId: c.id, title: c.title, score: c.score, weight: c.weight }))
                                    };
                                    e.dataTransfer.setData('application/x-report-chart-source', JSON.stringify(groupPayload));
                                    e.dataTransfer.setData('application/x-report-group-fields', JSON.stringify(h2FieldIds));
                                    e.dataTransfer.effectAllowed = 'copy';
                                    setIsDraggingField(true);
                                  }}
                                  onDragEnd={() => {
                                    setIsDraggingField(false);
                                    setDragOverBlockId(null);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '6px',
                                    padding: '4px 6px',
                                    minHeight: '28px',
                                    boxSizing: 'border-box',
                                    background: isH2Active ? '#eff6ff' : '#f1f5f9',
                                    border: isH2Active ? '1.5px solid #3b82f6' : '1px solid #cbd5e1',
                                    borderRadius: '4px',
                                    cursor: 'grab',
                                    userSelect: 'none',
                                    transition: 'all 0.12s'
                                  }}
                                  onClick={() => handleSelectH2Subgroup(h2Group.h2)}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0, lineHeight: 1.3 }}>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleSectionExpand(h2Key, h2Idx === 0);
                                      }}
                                      style={{
                                        background: 'none',
                                        border: 'none',
                                        padding: '1px',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: isH2Active ? '#2563eb' : '#475569',
                                        flexShrink: 0
                                      }}
                                      title={isH2Expanded ? 'Thu gọn phân mục H2' : 'Mở rộng phân mục H2'}
                                    >
                                      {isH2Expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                    </button>
                                    <span
                                      style={{
                                        fontSize: '0.56rem',
                                        fontWeight: 800,
                                        padding: '0px 3px',
                                        borderRadius: '3px',
                                        background: '#dbeafe',
                                        color: '#1d4ed8',
                                        flexShrink: 0
                                      }}
                                    >
                                      H2
                                    </span>
                                    <span
                                      style={{
                                        fontWeight: 700,
                                        fontSize: '0.72rem',
                                        color: isH2Active ? '#1d4ed8' : '#1e293b',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                      }}
                                      title={`${h2Group.h2} (${h2Group.fields.length} trường) — Click xem thuộc tính hoặc Kéo thả vào Báo cáo`}
                                    >
                                      {h2Group.h2}
                                    </span>
                                  </div>
                                  <span style={{ fontSize: '0.65rem', color: '#2563eb', fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                                    {h2Group.fields.length}
                                  </span>
                                </div>

                                {/* Level 3: Normal Elements (TABLE / INFO_GRID) Indented One Level Below H2 */}
                                {isH2Expanded && (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '10px', borderLeft: '2px solid #bfdbfe', marginLeft: '6px' }}>
                                    {h2Group.elements.map((elGroup, elIdx) => renderElementGroupNode(elGroup, h2Key, elIdx))}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {/* Direct Elements under H1 (when H1 has no intermediate H2 section) */}
                          {h1Group.directElements.map((elGroup, elIdx) => renderElementGroupNode(elGroup, h1Key, elIdx))}
                        </div>
                      )}
                    </div>
                  );
                })}
                </>
              )}
                  </div>
                </div>
              ) : (
                <div style={{ flex: 1, background: '#fcfcfd' }} />
              )}
            </>
          )}
        </div>

        {/* ── CENTER PANEL: Canvas Workspace (Form | Report Tabs) ── */}
        <div
          onClick={() => {
            setActiveBlockId(null);
            setSelectedFieldId(null);
          }}
          style={{ flex: 1, background: '#f1f5f9', overflowY: 'auto', padding: '1.25rem 1rem 5rem', display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'default', width: '100%', boxSizing: 'border-box' }}
        >
          {activeCanvasTab === 'form' ? (
            selectedForm ? (
              <FormReferenceCanvas
                form={selectedForm}
                sampleSubmission={sampleSubmission}
                reportBlocks={template.layoutBlocks}
                pageSize={template.pageSize || selectedForm?.pageSize || 'A4'}
                selectedFieldId={selectedFieldId}
                activeBlockId={activeBlockId}
                activeGroupTitle={activeBlock?.type === 'TABLE' ? activeBlock.title : null}
                onSelectField={(fId) => {
                  setSelectedFieldId(fId);
                  setActiveBlockId(null);
                  setActiveChartSelection(null);
                  setRightTab('properties');
                }}
                onSelectTableGroup={handleSelectTableGroupFromCanvas}
                onSelectH1Section={handleSelectH1Section}
                onSelectBlock={handleSelectBlockFromFormCanvas}
                onDeselect={() => {
                  setActiveBlockId(null);
                  setSelectedFieldId(null);
                  setActiveChartSelection(null);
                }}
              />
            ) : (
              <div style={{ border: '2px dashed var(--neutral-border)', borderRadius: '8px', padding: '3rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)', background: '#ffffff', width: '100%', maxWidth: template.pageSize === 'A5_LANDSCAPE' ? '920px' : '820px' }}>
                <FileText size={36} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                <h4 style={{ margin: '0 0 0.25rem 0', color: 'var(--text-primary)', fontSize: '0.95rem' }}>Chưa chọn Biểu mẫu nguồn</h4>
                <p style={{ fontSize: '0.8rem', margin: 0 }}>Vui lòng chọn hoặc liên kết với một biểu mẫu để xem cấu trúc Form gốc.</p>
              </div>
            )
          ) : (
            /* A4 Sheet Container (Report) */
            <div
              className="paper-card"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setActiveBlockId(null);
                  setSelectedFieldId(null);
                  setActiveChartSelection(null);
                }
              }}
              style={{
                width: '100%',
                maxWidth: (template.pageSize || selectedForm?.pageSize) === 'A5_LANDSCAPE' ? '920px' : '820px',
                minHeight: (template.pageSize || selectedForm?.pageSize) === 'A5_LANDSCAPE' ? '650px' : '1050px',
                height: 'auto',
                flexShrink: 0,
                overflow: 'visible',
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '6px',
                boxShadow: '0 4px 6px -1px rgba(0,0,0,0.06), 0 2px 4px -1px rgba(0,0,0,0.04)',
                padding: '1.75rem 2rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '1rem',
                boxSizing: 'border-box',
                marginBottom: '2.5rem'
              }}
            >
            {template.layoutBlocks.filter(b => !b.hiddenInReport).length === 0 ? (
              <div style={{ border: '2px dashed var(--neutral-border)', borderRadius: '8px', padding: '3rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                <FileText size={36} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                <h4 style={{ margin: '0 0 0.25rem 0', color: 'var(--text-primary)', fontSize: '0.95rem' }}>Trang báo cáo đang trống (Blank Page)</h4>
                <p style={{ fontSize: '0.8rem', margin: 0 }}>
                  Nhấp vào thanh công cụ bên trên để thêm khối <strong>TITLE</strong>, <strong>TABLE</strong>, hoặc <strong>SIGN</strong> vào trang.
                </p>
              </div>
            ) : (
              template.layoutBlocks.map((block, idx) => {
                if (block.hiddenInReport) return null;
                const isActive = block.id === activeBlockId;
                const isDroppable = block.type === 'INFO_GRID' || block.type === 'TABLE';
                const isDragOverThis = dragOverBlockId === block.id;

                return (
                  <React.Fragment key={block.id}>
                    {idx === 0 && renderBlockDropZone(0)}
                    <div
                      key={block.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveBlockId(block.id);
                      setSelectedFieldId(null);
                      setActiveChartSelection(null);
                      setRightTab('properties');
                    }}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-report-block-reorder')) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        const rect = e.currentTarget.getBoundingClientRect();
                        const targetIdx = e.clientY < (rect.top + rect.height / 2) ? idx : idx + 1;
                        if (blockDragOverIndex !== targetIdx) setBlockDragOverIndex(targetIdx);
                        return;
                      }
                      if (e.dataTransfer.types.includes('application/x-report-chart-item-reorder')) {
                        if (block.type === 'INFO_GRID') {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverBlockId !== block.id) setDragOverBlockId(block.id);
                        }
                        return;
                      }
                      if (e.dataTransfer.types.includes('application/x-report-reorder')) {
                        if (isDroppable) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverBlockId !== block.id) setDragOverBlockId(block.id);
                        }
                        return;
                      }
                      if (isDroppable) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        if (dragOverBlockId !== block.id) {
                          setDragOverBlockId(block.id);
                        }
                      }
                    }}
                    onDragLeave={(e) => {
                      if (isDroppable) {
                        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                        setDragOverBlockId(null);
                      }
                    }}
                    onDrop={(e) => {
                      const blockReorderRaw = e.dataTransfer.getData('application/x-report-block-reorder');
                      if (blockReorderRaw) {
                        e.preventDefault();
                        try {
                          const bData = JSON.parse(blockReorderRaw);
                          const rect = e.currentTarget.getBoundingClientRect();
                          const targetIdx = e.clientY < (rect.top + rect.height / 2) ? idx : idx + 1;
                          handleBlockReorderDrop(bData.fromIndex, targetIdx);
                        } catch {}
                        return;
                      }
                      if (isDroppable) {
                        e.preventDefault();
                        setDragOverBlockId(null);
                        setIsDraggingField(false);
                        const chartTypeRaw = e.dataTransfer.getData('application/x-report-chart-type');
                        if (block.type === 'INFO_GRID' && (chartTypeRaw === 'RADAR' || chartTypeRaw === 'BAR')) {
                          handleInsertChartIntoInfoGrid(chartTypeRaw, block.id);
                          return;
                        }
                        const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                        if (reorderRaw) {
                          try {
                            const rData = JSON.parse(reorderRaw);
                            if (rData.blockId !== block.id) {
                              moveFieldBetweenBlocks(rData.blockId, block.id, rData.fieldId);
                              setActiveBlockId(block.id);
                            }
                          } catch (err) {
                            console.error(err);
                          }
                          setReorderDrag(null);
                          setDragOverIndex(null);
                          return;
                        }
                        const chartItemReorderRaw = e.dataTransfer.getData('application/x-report-chart-item-reorder');
                        if (chartItemReorderRaw) {
                          try {
                            const cData = JSON.parse(chartItemReorderRaw);
                            if (cData.blockId !== block.id && block.type === 'INFO_GRID') {
                              moveChartBetweenBlocks(cData.blockId, block.id, cData.chartId);
                              setActiveBlockId(block.id);
                              setActiveChartSelection({ blockId: block.id, chartId: cData.chartId });
                            }
                          } catch (err) {
                            console.error(err);
                          }
                          setReorderChartDrag(null);
                          setDragOverChartIndex(null);
                          return;
                        }
                        const groupFieldsRaw = e.dataTransfer.getData('application/x-report-group-fields');
                        if (groupFieldsRaw) {
                          try {
                            const fids = JSON.parse(groupFieldsRaw);
                            if (Array.isArray(fids) && fids.length > 0) {
                              addMultipleFieldsToBlock(block.id, fids);
                              setActiveBlockId(block.id);
                              return;
                            }
                          } catch {
                            // Ignore malformed JSON
                          }
                        }
                        const fieldId = e.dataTransfer.getData('text/plain');
                        if (fieldId) {
                          addFieldToBlock(block.id, fieldId);
                          setActiveBlockId(block.id);
                        }
                      }
                    }}
                    style={{
                      border: isDragOverThis
                        ? '2px dashed var(--primary)'
                        : isActive
                        ? '2px solid var(--primary)'
                        : '1px dashed #cbd5e1',
                      borderRadius: '4px',
                      padding: '0.5rem',
                      position: 'relative',
                      background: isDragOverThis
                        ? 'rgba(13, 148, 136, 0.05)'
                        : isActive
                        ? 'rgba(16, 163, 163, 0.02)'
                        : '#ffffff',
                      transition: 'all 0.15s ease',
                      opacity: blockDragFromIndex === idx ? 0.35 : 1
                    }}
                  >
                    {/* Block Drag Handle (Canvas Drag-to-Reorder) */}
                    {activeCanvasTab === 'report' && (
                      <div
                        draggable={true}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          e.dataTransfer.setData('application/x-report-block-reorder', JSON.stringify({ blockId: block.id, fromIndex: idx }));
                          e.dataTransfer.effectAllowed = 'move';
                          setBlockDragFromIndex(idx);
                        }}
                        onDragEnd={() => {
                          setBlockDragFromIndex(null);
                          setBlockDragOverIndex(null);
                        }}
                        style={{
                          position: 'absolute',
                          top: '-10px',
                          left: '10px',
                          background: '#ffffff',
                          border: '1px solid var(--neutral-border)',
                          borderRadius: '4px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '2px',
                          padding: '1px 5px',
                          cursor: 'grab',
                          color: '#64748b',
                          fontSize: '0.65rem',
                          fontWeight: 600,
                          zIndex: 5,
                          boxShadow: '0 1px 3px rgba(0,0,0,0.06)'
                        }}
                        title="Kéo thả để sắp xếp lại vị trí khối"
                      >
                        <GripVertical size={11} />
                        <span>#{idx + 1}</span>
                      </div>
                    )}

                    {/* Floating Block Type Label Badge (Step 1 Layout Block Shell) */}
                    <div
                      style={{
                        position: 'absolute',
                        top: '-10px',
                        right: isActive ? '84px' : '10px',
                        background: isActive ? 'var(--primary)' : '#94a3b8',
                        color: 'white',
                        fontSize: '0.65rem',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        fontWeight: 600,
                        letterSpacing: '0.5px',
                        zIndex: 5
                      }}
                    >
                      {block.type === 'INFO_GRID' ? (block.chartItems && block.chartItems.length > 0 && (!block.boundFieldIds || block.boundFieldIds.length === 0) ? 'BIỂU ĐỒ' : block.chartItems && block.chartItems.length > 0 ? 'LƯỚI & BIỂU ĐỒ' : 'INFO_GRID') : block.type}
                    </div>

                    {/* Block Toolbar */}
                    {isActive && (
                      <div style={{ position: 'absolute', right: '4px', top: '-14px', background: '#ffffff', border: '1px solid var(--neutral-border)', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '2px', padding: '2px', zIndex: 5, boxShadow: '0 2px 4px rgba(0,0,0,0.08)' }}>
                        <div
                          draggable={true}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            e.dataTransfer.setData('application/x-report-block-reorder', JSON.stringify({ blockId: block.id, fromIndex: idx }));
                            e.dataTransfer.effectAllowed = 'move';
                            setBlockDragFromIndex(idx);
                          }}
                          onDragEnd={() => {
                            setBlockDragFromIndex(null);
                            setBlockDragOverIndex(null);
                          }}
                          style={{ cursor: 'grab', padding: '2px 4px', color: '#64748b', display: 'flex', alignItems: 'center' }}
                          title="Kéo thả để di chuyển khối"
                        >
                          <GripVertical size={12} />
                        </div>
                        <button onClick={(e) => { e.stopPropagation(); handleMoveBlock(idx, 'up'); }} disabled={idx === 0} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '2px 4px', color: '#64748b' }}>
                          <ArrowUp size={12} />
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); handleMoveBlock(idx, 'down'); }} disabled={idx === template.layoutBlocks.length - 1} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '2px 4px', color: '#64748b' }}>
                          <ArrowDown size={12} />
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); handleDeleteBlock(block.id); }} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '2px 4px', color: '#ef4444' }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}

                    {/* Block Renderer based on Type */}
                    {block.type === 'TITLE' && (
                      block.logo ? (
                        <div style={{
                          padding: '10px 0',
                          display: 'flex',
                          alignItems: 'center',
                          marginBottom: '10px',
                          position: 'relative'
                        }}>
                          <div style={{ marginRight: '20px', display: 'flex', alignItems: 'center', height: '65px' }}>
                            <img src={block.logo} alt="Logo" style={{ maxHeight: '65px', maxWidth: '260px', objectFit: 'contain' }} />
                          </div>
                          <div style={{ textAlign: 'center', flex: 1 }}>
                            <h1 style={{ margin: '0 0 2px 0', fontSize: '1.25rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-primary)' }}>
                              {block.title || template.reportTitle || 'BÁO CÁO ĐÁNH GIÁ'}
                            </h1>
                            <p style={{ margin: 0, fontSize: '0.8rem', fontStyle: 'italic', color: 'var(--text-secondary)' }}>
                              {block.description || '(mô tả ngắn kiểm tra)'}
                            </p>
                            {block.showDate && (block.datePosition ?? 'B') === 'B' && (
                              <div style={{ marginTop: '4px', fontSize: '0.78rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                                <span style={{ fontWeight: 600 }}>Ngày</span> <span style={{ marginLeft: '6px', color: sampleSubmittedAtText !== '—' ? 'var(--text-primary)' : 'var(--text-muted)', letterSpacing: sampleSubmittedAtText !== '—' ? '0px' : '2px', fontWeight: sampleSubmittedAtText !== '—' ? 600 : 400 }}>{sampleSubmittedAtText !== '—' ? sampleSubmittedAtText : '\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0\u00a0'}</span>
                              </div>
                            )}
                          </div>
                          {block.showDate && block.datePosition === 'A' && (
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', marginLeft: '10px', alignSelf: 'flex-start', paddingTop: '4px' }}>
                              <span style={{ fontWeight: 600 }}>Ngày</span> <span style={{ marginLeft: '6px', color: sampleSubmittedAtText !== '—' ? 'var(--text-primary)' : 'var(--text-muted)', letterSpacing: sampleSubmittedAtText !== '—' ? '0px' : '2px', fontWeight: sampleSubmittedAtText !== '—' ? 600 : 400 }}>{sampleSubmittedAtText !== '—' ? sampleSubmittedAtText : '\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0\u00a0'}</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div style={{
                          padding: '10px 0',
                          textAlign: 'center',
                          marginBottom: '10px',
                          position: 'relative'
                        }}>
                          {block.showDate && block.datePosition === 'A' && (
                            <div style={{ position: 'absolute', right: 0, top: '10px', fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              <span style={{ fontWeight: 600 }}>Ngày</span> <span style={{ marginLeft: '6px', color: sampleSubmittedAtText !== '—' ? 'var(--text-primary)' : 'var(--text-muted)', letterSpacing: sampleSubmittedAtText !== '—' ? '0px' : '2px', fontWeight: sampleSubmittedAtText !== '—' ? 600 : 400 }}>{sampleSubmittedAtText !== '—' ? sampleSubmittedAtText : '\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0\u00a0'}</span>
                            </div>
                          )}
                          <h1 style={{ margin: '0 0 4px 0', fontSize: '1.25rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-primary)' }}>
                            {block.title || template.reportTitle || 'BÁO CÁO ĐÁNH GIÁ'}
                          </h1>
                          <p style={{ margin: 0, fontSize: '0.8rem', fontStyle: 'italic', color: 'var(--text-secondary)' }}>
                            {block.description || '(mô tả ngắn kiểm tra)'}
                          </p>
                          {block.showDate && (block.datePosition ?? 'B') === 'B' && (
                            <div style={{ marginTop: '4px', fontSize: '0.78rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                              <span style={{ fontWeight: 600 }}>Ngày</span> <span style={{ marginLeft: '6px', color: sampleSubmittedAtText !== '—' ? 'var(--text-primary)' : 'var(--text-muted)', letterSpacing: sampleSubmittedAtText !== '—' ? '0px' : '2px', fontWeight: sampleSubmittedAtText !== '—' ? 600 : 400 }}>{sampleSubmittedAtText !== '—' ? sampleSubmittedAtText : '\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0/\u00a0\u00a0\u00a0\u00a0'}</span>
                            </div>
                          )}
                        </div>
                      )
                    )}

                    {/* 1.1 SECTION_LABEL Block Renderer */}
                    {block.type === 'SECTION_LABEL' && (
                      <InCanvasTitleHeader
                        block={block}
                        isLocked={isLocked}
                        isBlockSelected={activeBlockId === block.id}
                        onUpdateTitle={(val) => {
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, title: val } : b)
                          }));
                        }}
                        onUpdateDescription={(val) => {
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, description: val } : b)
                          }));
                        }}
                        onUpdateTitleFormat={(fmt) => {
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, titleFormat: fmt } : b)
                          }));
                        }}
                        onSelectBlock={() => {
                          setActiveBlockId(block.id);
                          setSelectedFieldId(null);
                          setRightTab('properties');
                        }}
                      />
                    )}

                    {/* 2. INFO_GRID Block Renderer */}
                    {block.type === 'INFO_GRID' && (() => {
                      return (
                        <div>
                          <InCanvasTitleHeader
                            block={block}
                            isLocked={isLocked}
                            isBlockSelected={activeBlockId === block.id}
                            onUpdateTitle={(val) => {
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, title: val } : b)
                              }));
                            }}
                            onUpdateTitleFormat={(fmt) => {
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, titleFormat: fmt } : b)
                              }));
                            }}
                            onSelectBlock={() => {
                              setActiveBlockId(block.id);
                              setSelectedFieldId(null);
                              setRightTab('properties');
                            }}
                          />

                          {/* Grid Container (Unified with FormBuilder) */}
                          <div style={{
                            display: 'grid',
                            gridTemplateColumns: getInfoGridTemplateColumns(block as any),
                            columnGap: '0.75rem',
                            rowGap: '0.5rem',
                            gridAutoRows: 'minmax(38px, auto)'
                          }}>
                              {(block.boundFieldIds || []).map((fid, fIdx) => {
                                const field = allFormFields.find(f => f.id === fid);
                                const override = block.ruleOverrides?.[fid];
                                const isLabelHidden = !!override?.hideLabel;
                                const hasCustomLabel = override?.customLabel !== undefined && override.customLabel !== (field?.checkItem || fid);
                                const displayLabel = override?.customLabel !== undefined
                                  ? override.customLabel
                                  : (field?.checkItem || fid);
                                const val = getSampleValue(fid);
                                const isFieldSelected = selectedFieldId === fid;
                                const parsedRSpan = field?.type === 'subtable' ? undefined : (field?.rowSpan ? Number(field.rowSpan) : undefined);
                                const rSpan = parsedRSpan && !isNaN(parsedRSpan) && parsedRSpan > 1 ? parsedRSpan : undefined;
                                const cSpan = field?.type === 'subtable' ? -1 : (field?.colSpan ? Number(field.colSpan) : undefined);
                                const fieldOptions = field?.options && field.options.length > 0 ? field.options : null;
                                const isThisCellDragging = reorderDrag?.blockId === block.id && reorderDrag?.fromIndex === fIdx;
                                const isThisDragOver = dragOverIndex?.blockId === block.id && dragOverIndex?.index === fIdx;

                                return (
                                  <div
                                    key={fid}
                                    draggable={true}
                                    onDragStart={(e) => {
                                      if ((e.target as HTMLElement).tagName === 'INPUT') {
                                        e.preventDefault();
                                        return;
                                      }
                                      e.stopPropagation();
                                      e.dataTransfer.setData('text/plain', fid);
                                      e.dataTransfer.setData('application/x-report-reorder', JSON.stringify({ fieldId: fid, blockId: block.id, fromIndex: fIdx }));
                                      e.dataTransfer.effectAllowed = 'move';
                                      setReorderDrag({ blockId: block.id, fromIndex: fIdx, fieldId: fid });
                                      setIsDraggingField(true);
                                    }}
                                    onDragEnd={() => {
                                      setReorderDrag(null);
                                      setDragOverIndex(null);
                                      setIsDraggingField(false);
                                      setDragOverBlockId(null);
                                    }}
                                    onDragOver={(e) => {
                                      if (e.dataTransfer.types.includes('application/x-report-chart-item-reorder')) return;
                                      e.preventDefault();
                                      e.stopPropagation();
                                      e.dataTransfer.dropEffect = e.dataTransfer.types.includes('application/x-report-reorder') ? 'move' : 'copy';
                                      if (dragOverIndex?.blockId !== block.id || dragOverIndex?.index !== fIdx) {
                                        setDragOverIndex({ blockId: block.id, index: fIdx });
                                      }
                                    }}
                                    onDragLeave={(e) => {
                                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                      if (dragOverIndex?.index === fIdx) setDragOverIndex(null);
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                                      if (reorderRaw) {
                                        try {
                                          const data = JSON.parse(reorderRaw);
                                          if (data.blockId === block.id) {
                                            reorderFieldInBlock(block.id, data.fromIndex, fIdx);
                                          } else {
                                            moveFieldBetweenBlocks(data.blockId, block.id, data.fieldId, fIdx);
                                          }
                                        } catch (err) {
                                          console.error(err);
                                        }
                                      } else {
                                        const fieldId = e.dataTransfer.getData('text/plain');
                                        if (fieldId) addFieldToBlock(block.id, fieldId, fIdx);
                                      }
                                      setReorderDrag(null);
                                      setDragOverIndex(null);
                                      setIsDraggingField(false);
                                      setActiveBlockId(block.id);
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedFieldId(fid);
                                      setRightTab('properties');
                                    }}
                                    style={{
                                      gridRow: rSpan ? `span ${rSpan}` : undefined,
                                      gridColumn: cSpan && cSpan > 1 ? `span ${cSpan}` : cSpan === -1 ? '1 / -1' : undefined,
                                      border: isThisDragOver
                                        ? '2px solid var(--primary)'
                                        : isFieldSelected
                                        ? '2px solid var(--primary)'
                                        : '1px dotted #cbd5e1',
                                      borderRadius: '4px',
                                      padding: '6px 8px',
                                      background: isThisDragOver
                                        ? '#ccfbf1'
                                        : isFieldSelected
                                        ? 'rgba(13, 148, 136, 0.05)'
                                        : '#ffffff',
                                      opacity: isThisCellDragging ? 0.35 : 1,
                                      fontSize: '0.75rem',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      justifyContent: isLabelHidden ? 'center' : 'space-between',
                                      gap: '4px',
                                      minHeight: '42px',
                                      position: 'relative',
                                      cursor: 'grab',
                                      transition: 'all 0.12s ease'
                                    }}
                                  >
                                    {!isLabelHidden && (
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0 }}>
                                          <span style={{ color: '#94a3b8', fontSize: '0.85rem', cursor: 'grab', userSelect: 'none', lineHeight: 1, padding: '1px 2px', flexShrink: 0 }}>
                                            ⠿
                                          </span>
                                          <input
                                            type="text"
                                            value={displayLabel}
                                            placeholder={field?.checkItem || fid}
                                            onChange={(e) => {
                                              const newVal = e.target.value;
                                              updateRuleOverride(fid, { customLabel: newVal === '' ? undefined : newVal });
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{
                                              fontSize: '0.78rem',
                                              fontWeight: 600,
                                              color: 'var(--text-primary)',
                                              border: '1px solid transparent',
                                              background: 'transparent',
                                              borderRadius: '3px',
                                              padding: '1px 3px',
                                              width: '100%',
                                              outline: 'none',
                                              transition: 'all 0.15s ease'
                                            }}
                                            onFocus={(e) => {
                                              e.target.style.borderColor = 'var(--primary)';
                                              e.target.style.background = '#f8fafc';
                                            }}
                                            onBlur={(e) => {
                                              e.target.style.borderColor = 'transparent';
                                              e.target.style.background = 'transparent';
                                            }}
                                          />
                                          {hasCustomLabel && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                updateRuleOverride(fid, { customLabel: undefined });
                                              }}
                                              style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--primary)', padding: '1px 2px', display: 'flex', alignItems: 'center' }}
                                              title="Khôi phục nhãn ban đầu"
                                            >
                                              <RotateCcw size={11} />
                                            </button>
                                          )}
                                        </div>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            removeFieldFromBlock(block.id, fid);
                                          }}
                                          style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8', padding: '0 2px', fontSize: '0.8rem', lineHeight: 1 }}
                                          title="Gỡ trường khỏi khối này"
                                        >
                                          ✕
                                        </button>
                                      </div>
                                    )}
                                    {isLabelHidden && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          removeFieldFromBlock(block.id, fid);
                                        }}
                                        style={{ position: 'absolute', right: '4px', top: '4px', border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: '0.8rem', lineHeight: 1 }}
                                        title="Gỡ trường khỏi khối này"
                                      >
                                        ✕
                                      </button>
                                    )}
                                    {fieldOptions && (field?.type === 'checkbox' || field?.type === 'radio') ? (() => {
                                      const isCheckedFn = (opt: any) =>
                                        val && val !== '—' && val.split(',').map((s: string) => s.trim().toLowerCase()).some((s: string) => s === (opt.value || '').toLowerCase() || s === (opt.label || '').toLowerCase());
                                      const visibleOptions = block.hideUncheckedOptions
                                        ? fieldOptions.filter(opt => isCheckedFn(opt))
                                        : fieldOptions;
                                      const displayOpts = visibleOptions.length > 0 ? visibleOptions : (block.hideUncheckedOptions ? [] : fieldOptions);
                                      return (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', paddingTop: '2px' }}>
                                          {displayOpts.length === 0 ? (
                                            <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontStyle: 'italic' }}>—</span>
                                          ) : (
                                            displayOpts.map((opt, oIdx) => {
                                              const isChecked = isCheckedFn(opt);
                                              return (
                                                <span
                                                  key={opt.value || oIdx}
                                                  style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    padding: '2px 7px',
                                                    borderRadius: '4px',
                                                    fontSize: '0.72rem',
                                                    lineHeight: 1.3,
                                                    background: isChecked ? '#e0f2fe' : '#f8fafc',
                                                    border: isChecked ? '1px solid #38bdf8' : '1px solid #e2e8f0',
                                                    color: isChecked ? '#0369a1' : '#64748b',
                                                    fontWeight: isChecked ? 600 : 400
                                                  }}
                                                >
                                                  {isChecked && <span style={{ fontWeight: 700 }}>✓</span>}
                                                  <span>{opt.label}</span>
                                                </span>
                                              );
                                            })
                                          )}
                                        </div>
                                      );
                                    })() : (
                                      <div style={{
                                        fontSize: '0.82rem',
                                        color: val && val !== '—' ? '#0f172a' : '#64748b',
                                        fontWeight: val && val !== '—' ? 600 : 400,
                                        fontStyle: val && val !== '—' ? 'normal' : 'italic',
                                        padding: '2px 4px',
                                        borderBottom: '1px dotted #cbd5e1',
                                        minHeight: '18px'
                                      }}>
                                        {val && val !== '—' ? (field?.type === 'select' ? formatOptionDisplay(val, fieldOptions || undefined) : val) : (field?.placeholder || (field?.type === 'select' ? `-- Chọn (${fieldOptions?.length || 0} mục) --` : '[Chưa có dữ liệu]'))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              {(block.chartItems || []).map((chart, cIdx) => {
                                const isChartSelected = activeChartSelection?.blockId === block.id && activeChartSelection?.chartId === chart.id;
                                const isThisChartDragging = reorderChartDrag?.blockId === block.id && reorderChartDrag?.fromIndex === cIdx;
                                const isThisChartDragOver = dragOverChartIndex?.blockId === block.id && dragOverChartIndex?.index === cIdx;

                                return (
                                  <div
                                    key={chart.id}
                                    draggable={true}
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      e.dataTransfer.setData('application/x-report-chart-item-reorder', JSON.stringify({ chartId: chart.id, blockId: block.id, fromIndex: cIdx }));
                                      e.dataTransfer.effectAllowed = 'move';
                                      setReorderChartDrag({ blockId: block.id, fromIndex: cIdx, chartId: chart.id });
                                    }}
                                    onDragEnd={() => {
                                      setReorderChartDrag(null);
                                      setDragOverChartIndex(null);
                                    }}
                                    onDragOver={(e) => {
                                      if (e.dataTransfer.types.includes('application/x-report-chart-item-reorder')) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        e.dataTransfer.dropEffect = 'move';
                                        if (dragOverChartIndex?.blockId !== block.id || dragOverChartIndex?.index !== cIdx) {
                                          setDragOverChartIndex({ blockId: block.id, index: cIdx });
                                        }
                                      }
                                    }}
                                    onDragLeave={(e) => {
                                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                      if (dragOverChartIndex?.index === cIdx) setDragOverChartIndex(null);
                                    }}
                                    onDrop={(e) => {
                                      const chartReorderRaw = e.dataTransfer.getData('application/x-report-chart-item-reorder');
                                      if (chartReorderRaw) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        try {
                                          const data = JSON.parse(chartReorderRaw);
                                          if (data.blockId === block.id) {
                                            reorderChartInBlock(block.id, data.fromIndex, cIdx);
                                          } else {
                                            moveChartBetweenBlocks(data.blockId, block.id, data.chartId, cIdx);
                                          }
                                        } catch (err) {
                                          console.error(err);
                                        }
                                        setReorderChartDrag(null);
                                        setDragOverChartIndex(null);
                                        setActiveBlockId(block.id);
                                        setActiveChartSelection({ blockId: block.id, chartId: chart.id });
                                      }
                                    }}
                                    style={{
                                      position: 'relative',
                                      border: isThisChartDragOver
                                        ? '2px solid var(--primary)'
                                        : isChartSelected
                                        ? '2px solid var(--primary)'
                                        : '1px dashed #cbd5e1',
                                      borderRadius: '6px',
                                      padding: '4px',
                                      background: isThisChartDragOver
                                        ? '#ccfbf1'
                                        : isChartSelected
                                        ? 'rgba(13, 148, 136, 0.03)'
                                        : '#ffffff',
                                      opacity: isThisChartDragging ? 0.35 : 1,
                                      transition: 'all 0.15s ease'
                                    }}
                                  >
                                    {/* Chart Drag Handle */}
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '2px 4px',
                                        marginBottom: '2px',
                                        borderBottom: '1px solid #f1f5f9',
                                        fontSize: '0.68rem',
                                        color: '#64748b',
                                        fontWeight: 600,
                                        cursor: 'grab'
                                      }}
                                      title="Kéo thả để sắp xếp lại biểu đồ"
                                    >
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                                        <GripVertical size={11} />
                                        <span>{chart.chartType === 'RADAR' ? '🕸 Radar' : '📊 Bar'} #{cIdx + 1}</span>
                                      </div>
                                      {isChartSelected && (
                                        <span style={{ fontSize: '0.62rem', color: 'var(--primary)', fontWeight: 700 }}>ĐANG CHỌN</span>
                                      )}
                                    </div>

                                    {chart.chartType === 'RADAR' ? (
                                      <RadarChartBlock
                                        chart={chart}
                                        isSelected={isChartSelected}
                                        onSelect={(e: React.MouseEvent) => {
                                          e.stopPropagation();
                                          setActiveChartSelection({ blockId: block.id, chartId: chart.id });
                                          setActiveBlockId(block.id);
                                          setSelectedFieldId(null);
                                          setRightTab('properties');
                                        }}
                                      />
                                    ) : (
                                      <BarChartBlock
                                        chart={chart}
                                        isSelected={isChartSelected}
                                        onSelect={(e: React.MouseEvent) => {
                                          e.stopPropagation();
                                          setActiveChartSelection({ blockId: block.id, chartId: chart.id });
                                          setActiveBlockId(block.id);
                                          setSelectedFieldId(null);
                                          setRightTab('properties');
                                        }}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                              {/* Column-Aware Empty & Drag-Drop Slots */}
                              {(() => {
                                const cols = block.columns || 2;
                                const totalItems = (block.boundFieldIds?.length || 0) + (block.chartItems?.length || 0);
                                const emptySlotCount = totalItems === 0
                                  ? cols
                                  : totalItems < cols
                                  ? cols - totalItems
                                  : isDraggingField
                                  ? 1
                                  : 0;
                                if (emptySlotCount <= 0) return null;
                                return Array.from({ length: emptySlotCount }).map((_, slotIdx) => (
                                  <div
                                    key={`empty_slot_${slotIdx}`}
                                    onDragOver={(e) => {
                                      if (e.dataTransfer.types.includes('application/x-report-chart-item-reorder')) return;
                                      e.preventDefault();
                                      e.stopPropagation();
                                      e.dataTransfer.dropEffect = e.dataTransfer.types.includes('application/x-report-reorder') ? 'move' : 'copy';
                                      if (dragOverBlockId !== block.id) setDragOverBlockId(block.id);
                                      if (dragOverIndex !== null) setDragOverIndex(null);
                                    }}
                                    onDrop={(e) => {
                                      if (e.dataTransfer.types.includes('application/x-report-chart-item-reorder')) return;
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setDragOverBlockId(null);
                                      setIsDraggingField(false);
                                      const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                                      if (reorderRaw) {
                                        try {
                                          const data = JSON.parse(reorderRaw);
                                          if (data.blockId !== block.id) {
                                            moveFieldBetweenBlocks(data.blockId, block.id, data.fieldId);
                                            setActiveBlockId(block.id);
                                          } else if (block.boundFieldIds && block.boundFieldIds.length > 1) {
                                            reorderFieldInBlock(block.id, data.fromIndex, block.boundFieldIds.length - 1);
                                          }
                                        } catch (err) {
                                          console.error(err);
                                        }
                                      } else {
                                        const groupFieldsRaw = e.dataTransfer.getData('application/x-report-group-fields');
                                        if (groupFieldsRaw) {
                                          try {
                                            const fids = JSON.parse(groupFieldsRaw);
                                            if (Array.isArray(fids) && fids.length > 0) {
                                              addMultipleFieldsToBlock(block.id, fids);
                                              setActiveBlockId(block.id);
                                            }
                                          } catch {}
                                        } else {
                                          const fieldId = e.dataTransfer.getData('text/plain');
                                          if (fieldId) {
                                            addFieldToBlock(block.id, fieldId);
                                            setActiveBlockId(block.id);
                                          }
                                        }
                                      }
                                      setReorderDrag(null);
                                      setDragOverIndex(null);
                                    }}
                                    style={{
                                      padding: totalItems === 0 ? '1.1rem 0.75rem' : '6px 8px',
                                      border: isDragOverThis ? '2px dashed var(--primary)' : '1.5px dashed #94a3b8',
                                      borderRadius: '6px',
                                      textAlign: 'center',
                                      color: isDragOverThis ? 'var(--primary)' : '#64748b',
                                      fontSize: '0.78rem',
                                      fontWeight: isDragOverThis ? 600 : 500,
                                      background: isDragOverThis ? '#f0fdfa' : '#f8fafc',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: '6px',
                                      minHeight: '42px',
                                      transition: 'all 0.15s ease'
                                    }}
                                  >
                                    <Plus size={14} /> Thả vào đây
                                  </div>
                                ));
                              })()}
                            </div>
                        </div>
                      );
                    })()}

                    {/* 3. TABLE Block Renderer */}
                    {block.type === 'TABLE' && (() => {
                      const borderStyle = block.borderStyle || 'grid';
                      const tableBorder = borderStyle === 'grid' ? '1px solid #cbd5e1' : borderStyle === 'horizontal_only' ? 'none' : 'none';
                      const cellBorder = borderStyle === 'grid' ? '1px solid #cbd5e1' : borderStyle === 'horizontal_only' ? '1px solid #e2e8f0' : 'none';

                      return (
                        <div>
                          <InCanvasTitleHeader
                            block={block}
                            isLocked={isLocked}
                            isBlockSelected={activeBlockId === block.id}
                            onUpdateTitle={(val) => {
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, title: val } : b)
                              }));
                            }}
                            onUpdateTitleFormat={(fmt) => {
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, titleFormat: fmt } : b)
                              }));
                            }}
                            onSelectBlock={() => {
                              setActiveBlockId(block.id);
                              setSelectedFieldId(null);
                              setRightTab('properties');
                            }}
                          />

                          {(!block.boundFieldIds || block.boundFieldIds.length === 0) ? (
                            <div
                              style={{
                                padding: '1.25rem 1rem',
                                border: isDragOverThis ? '2px dashed var(--primary)' : '1.5px dashed #94a3b8',
                                borderRadius: '6px',
                                textAlign: 'center',
                                color: isDragOverThis ? 'var(--primary)' : '#64748b',
                                fontSize: '0.8rem',
                                background: isDragOverThis ? '#f0fdfa' : '#f8fafc',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              <Plus size={15} /> Thả vào đây
                            </div>
                          ) : (
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', border: tableBorder }}>
                              {!block.hideHeader && (
                                <thead
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveBlockId(block.id);
                                    setSelectedFieldId(null);
                                    setRightTab('properties');
                                  }}
                                  style={{ cursor: 'pointer' }}
                                  title="Click để xem Table Properties"
                                >
                                  <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #cbd5e1' }}>
                                    <th style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center', width: '35px', fontWeight: 700 }}>STT</th>
                                    <th style={{ border: cellBorder, padding: '5px 8px', textAlign: 'left', fontWeight: 700 }}>Hạng mục kiểm tra / Tiêu chí</th>
                                    <th style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center', width: '22%', fontWeight: 700 }}>Quy cách / Tiêu chuẩn</th>
                                    <th style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center', width: '18%', fontWeight: 700 }}>Kết quả thực tế</th>
                                    <th style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center', width: '16%', fontWeight: 700 }}>Đánh giá</th>
                                    <th style={{ border: cellBorder, padding: '5px 4px', textAlign: 'center', width: '40px', fontWeight: 700 }}></th>
                                  </tr>
                                </thead>
                              )}
                              <tbody>
                                {block.boundFieldIds.map((fid, rIdx) => {
                                  const field = allFormFields.find(f => f.id === fid);
                                  const evalRes = computedData?.evaluations?.[fid];
                                  const override = block.ruleOverrides?.[fid];
                                  const min = override?.customMinSpec !== undefined ? override.customMinSpec : field?.minSpec;
                                  const max = override?.customMaxSpec !== undefined ? override.customMaxSpec : field?.maxSpec;

                                  let specText = override?.customTargetRange || field?.targetRange || '—';
                                  if (min !== undefined && max !== undefined) specText = `${min} ~ ${max} ${field?.unit || ''}`;
                                  else if (min !== undefined) specText = `≥ ${min} ${field?.unit || ''}`;
                                  else if (max !== undefined) specText = `≤ ${max} ${field?.unit || ''}`;

                                  const rawVal = getSampleValue(fid);
                                  const status = evalRes?.status || 'PASS';
                                  const displayLabel = override?.customLabel || field?.checkItem || fid;
                                  const isSelected = selectedFieldId === fid;

                                  const isThisRowDragging = reorderDrag?.blockId === block.id && reorderDrag?.fromIndex === rIdx;
                                  const isThisDragOver = dragOverIndex?.blockId === block.id && dragOverIndex?.index === rIdx;

                                  return (
                                    <tr
                                      key={fid}
                                      draggable={true}
                                      onDragStart={(e) => {
                                        e.stopPropagation();
                                        e.dataTransfer.setData('text/plain', fid);
                                        e.dataTransfer.setData('application/x-report-reorder', JSON.stringify({ fieldId: fid, blockId: block.id, fromIndex: rIdx }));
                                        e.dataTransfer.effectAllowed = 'move';
                                        setReorderDrag({ blockId: block.id, fromIndex: rIdx, fieldId: fid });
                                      }}
                                      onDragEnd={() => {
                                        setReorderDrag(null);
                                        setDragOverIndex(null);
                                      }}
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        e.dataTransfer.dropEffect = 'move';
                                        if (dragOverIndex?.blockId !== block.id || dragOverIndex?.index !== rIdx) {
                                          setDragOverIndex({ blockId: block.id, index: rIdx });
                                        }
                                      }}
                                      onDragLeave={(e) => {
                                        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                        if (dragOverIndex?.index === rIdx) setDragOverIndex(null);
                                      }}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                                        if (reorderRaw) {
                                          try {
                                            const data = JSON.parse(reorderRaw);
                                            if (data.blockId === block.id) {
                                              reorderFieldInBlock(block.id, data.fromIndex, rIdx);
                                            } else {
                                              moveFieldBetweenBlocks(data.blockId, block.id, data.fieldId, rIdx);
                                            }
                                          } catch (err) {
                                            console.error(err);
                                          }
                                        } else {
                                          const fieldId = e.dataTransfer.getData('text/plain');
                                          if (fieldId) addFieldToBlock(block.id, fieldId, rIdx);
                                        }
                                        setReorderDrag(null);
                                        setDragOverIndex(null);
                                        setIsDraggingField(false);
                                        setActiveBlockId(block.id);
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedFieldId(fid);
                                        setRightTab('properties');
                                      }}
                                      style={{
                                        borderBottom: cellBorder,
                                        borderTop: isThisDragOver ? '2.5px solid var(--primary)' : undefined,
                                        borderLeft: isSelected ? '3px solid var(--primary)' : 'none',
                                        background: isThisDragOver
                                          ? '#ccfbf1'
                                          : isSelected
                                          ? 'rgba(13, 148, 136, 0.08)'
                                          : (rIdx % 2 === 1 ? '#fafafa' : '#ffffff'),
                                        opacity: isThisRowDragging ? 0.35 : 1,
                                        cursor: 'grab',
                                        transition: 'background 0.12s ease'
                                      }}
                                    >
                                      <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center', color: isSelected ? 'var(--primary)' : '#64748b', fontWeight: isSelected ? 700 : 400 }}>
                                        <span style={{ color: '#94a3b8', fontSize: '0.85rem', cursor: 'grab', userSelect: 'none', marginRight: '4px', lineHeight: 1 }}>⠿</span>{rIdx + 1}
                                      </td>
                                      <td style={{ border: cellBorder, padding: '5px 8px' }}>
                                        <div style={{ fontWeight: 600, color: isSelected ? 'var(--primary)' : 'var(--text-primary)' }}>{displayLabel}</div>
                                      </td>
                                      <td style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center', color: '#475569' }}>{specText}</td>
                                      <td style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center', fontWeight: 600, color: '#0f172a' }}>{rawVal}</td>
                                      <td style={{ border: cellBorder, padding: '5px 8px', textAlign: 'center' }}>
                                        <span style={{
                                          padding: '2px 6px',
                                          borderRadius: '3px',
                                          fontSize: '0.68rem',
                                          fontWeight: 700,
                                          background: status === 'PASS' ? '#dcfce7' : status === 'FAIL' ? '#fee2e2' : '#f1f5f9',
                                          color: status === 'PASS' ? '#15803d' : status === 'FAIL' ? '#b91c1c' : '#475569'
                                        }}>
                                          {status === 'PASS' ? 'ĐẠT (PASS)' : status === 'FAIL' ? 'KHÔNG ĐẠT' : 'N/A'}
                                        </span>
                                      </td>
                                      <td style={{ border: cellBorder, padding: '2px', textAlign: 'center' }}>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            removeFieldFromBlock(block.id, fid);
                                          }}
                                          style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: '0.8rem' }}
                                          title="Gỡ dòng này"
                                        >
                                          ✕
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                              {isDraggingField && (
                                <tfoot>
                                  <tr>
                                    <td colSpan={6} style={{ padding: '6px 0 0 0' }}>
                                      <div
                                        style={{
                                          width: '100%',
                                          padding: '8px',
                                          border: isDragOverThis ? '2px dashed var(--primary)' : '1.5px dashed #0d9488',
                                          borderRadius: '4px',
                                          background: isDragOverThis ? '#ccfbf1' : '#f0fdfa',
                                          color: 'var(--primary)',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          gap: '6px',
                                          transition: 'all 0.15s ease'
                                        }}
                                      >
                                        <Plus size={14} /> Thả vào đây
                                      </div>
                                    </td>
                                  </tr>
                                </tfoot>
                              )}
                            </table>
                          )}
                        </div>
                      );
                    })()}

                    {block.type === 'SIGN' && (
                      <div>
                        <InCanvasTitleHeader
                          block={block}
                          isLocked={isLocked}
                          isBlockSelected={activeBlockId === block.id}
                          onUpdateTitle={(val) => {
                            setTemplate(prev => ({
                              ...prev,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, title: val } : b)
                            }));
                          }}
                          onUpdateTitleFormat={(fmt) => {
                            setTemplate(prev => ({
                              ...prev,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === block.id ? { ...b, titleFormat: fmt } : b)
                            }));
                          }}
                          onSelectBlock={() => setActiveBlockId(block.id)}
                        />
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem', border: '1px solid #000', padding: '0.75rem', textAlign: 'center' }}>
                          <div>
                            <div style={{ fontSize: '0.75rem', fontWeight: 600 }}>NGƯỜI KIỂM TRA</div>
                            <div style={{ height: '50px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', color: '#64748b' }}>
                              {sampleOperatorText !== '—' ? `[Đã ký: ${sampleOperatorText}]` : '(Ký và ghi rõ họ tên)'}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: '0.75rem', fontWeight: 600 }}>NGƯỜI THẨM TRA (QA/QC)</div>
                            <div style={{ height: '50px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', color: '#64748b' }}>
                              {sampleSupervisorText ? `[Thẩm tra: ${sampleSupervisorText}]` : '(Ký và ghi rõ họ tên)'}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    </div>
                    {renderBlockDropZone(idx + 1)}
                  </React.Fragment>
                );
              })
            )}

            {/* ISO Paper Footer */}
            <div
              style={{
                marginTop: 'auto',
                borderTop: '1px solid #334155',
                paddingTop: '0.5rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '0.65rem',
                color: 'var(--text-muted)',
                fontFamily: 'monospace',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <span>{template.reportId || 'PENDING'}</span>
              <span>
                {formatFormVersion(
                  template.version || 'v1.0',
                  template.status || 'ACTIVE',
                  template.status === 'ACTIVE' ? (template.effectiveDate || (template as any).effective_date) : undefined,
                  template.updatedAt || (template as any).updated_at || new Date().toISOString()
                )}
              </span>
            </div>
          </div>
          )}
          <div style={{ height: '4rem', flexShrink: 0, width: '100%', pointerEvents: 'none' }} />
        </div>

        {/* ── RIGHT PANEL: Properties & Versions Inspector ── */}
        <div style={{ width: '320px', background: '#ffffff', borderLeft: '1px solid var(--neutral-border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          
          {/* Tab Switcher */}
          <div style={{
            display: 'flex',
            borderBottom: '1px solid var(--neutral-border)',
            marginBottom: '0.25rem',
            paddingBottom: '2px',
            gap: '0.5rem',
            padding: '0.5rem 0.75rem 0'
          }}>
            <button
              type="button"
              onClick={() => setRightTab('properties')}
              style={{
                flex: 1,
                padding: '0.45rem 0.25rem',
                fontSize: '0.78rem',
                fontWeight: rightTab === 'properties' ? 700 : 500,
                color: rightTab === 'properties' ? 'var(--primary)' : 'var(--text-secondary)',
                border: 'none',
                background: 'none',
                borderBottom: rightTab === 'properties' ? '2px solid var(--primary)' : '2px solid transparent',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                textAlign: 'center'
              }}
            >
              Properties
            </button>
            <button
              type="button"
              onClick={() => setRightTab('versions')}
              style={{
                flex: 1,
                padding: '0.45rem 0.25rem',
                fontSize: '0.78rem',
                fontWeight: rightTab === 'versions' ? 700 : 500,
                color: rightTab === 'versions' ? 'var(--primary)' : 'var(--text-secondary)',
                border: 'none',
                background: 'none',
                borderBottom: rightTab === 'versions' ? '2px solid var(--primary)' : '2px solid transparent',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                textAlign: 'center'
              }}
            >
              Versions
            </button>
          </div>

          {/* Tab 1: Properties */}
          {rightTab === 'properties' && (() => {
            const activeChartBlock = activeChartSelection
              ? template.layoutBlocks.find(b => b.id === activeChartSelection.blockId) || null
              : null;
            const activeChartItem = activeChartBlock?.chartItems?.find(c => c.id === activeChartSelection?.chartId) || null;

            return (
              <div style={{ flex: 1, overflowY: 'auto', padding: '0.75rem' }}>
                {activeChartBlock && activeChartItem ? (
                  activeChartItem.chartType === 'RADAR' ? (
                    <RadarChartInspector
                      chart={activeChartItem}
                      isLocked={isLocked}
                      onUpdateChart={(updated) => handleUpdateChartItem(activeChartBlock.id, updated)}
                      onDeleteChart={() => handleDeleteChartItem(activeChartBlock.id, activeChartItem.id)}
                      onSyncWeightToSource={handleSyncChartWeightToSource}
                      onResolveDroppedFieldId={resolveDroppedFieldPayload}
                    />
                  ) : (
                    <BarChartInspector
                      chart={activeChartItem}
                      isLocked={isLocked}
                      onUpdateChart={(updated) => handleUpdateChartItem(activeChartBlock.id, updated)}
                      onDeleteChart={() => handleDeleteChartItem(activeChartBlock.id, activeChartItem.id)}
                      onSyncWeightToSource={handleSyncChartWeightToSource}
                      onResolveDroppedFieldId={resolveDroppedFieldPayload}
                    />
                  )
                ) : selectedField ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-primary)', margin: 0 }}>
                        FIELD PROPERTIES
                      </h3>
                    <button
                      type="button"
                      onClick={() => setSelectedFieldId(null)}
                      style={{ border: 'none', background: 'none', color: '#64748b', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center', borderRadius: '4px' }}
                      title="Đóng xem chi tiết trường"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.8rem' }}>
                    {/* 1. ID Field */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <label style={{ fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.75rem' }}>ID</label>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(selectedField.id);
                            setCopiedFieldId(true);
                            setTimeout(() => setCopiedFieldId(false), 2000);
                          }}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.68rem', color: copiedFieldId ? '#059669' : 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, padding: '0 2px' }}
                          title="Copy Field ID"
                        >
                          {copiedFieldId ? <Check size={11} /> : <Copy size={11} />}
                          <span>{copiedFieldId ? 'Copied!' : 'Copy'}</span>
                        </button>
                      </div>
                      <input
                        type="text"
                        readOnly
                        value={selectedField.id}
                        style={{ padding: '0.35rem 0.5rem', borderRadius: '4px', border: '1px solid var(--neutral-border)', fontFamily: 'monospace', fontSize: '0.78rem', background: '#ffffff', color: '#0f172a' }}
                      />
                    </div>

                    {/* 2. Label Field */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      <label style={{ fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.75rem' }}>Label</label>
                      <div
                        style={{
                          padding: '0.45rem 0.6rem',
                          borderRadius: '4px',
                          border: '1px solid var(--neutral-border)',
                          background: '#ffffff',
                          fontSize: '0.8rem',
                          color: '#0f172a',
                          lineHeight: 1.45,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          minHeight: '32px'
                        }}
                      >
                        {selectedField.checkItem || selectedField.id}
                      </div>
                    </div>

                    {/* 3. Type Field */}
                    {(() => {
                      const typeOpt = getFieldTypeOption(selectedField.type);
                      const TypeIcon = typeOpt.icon;
                      return (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                          <label style={{ fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.75rem', minWidth: '36px' }}>Type</label>
                          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.35rem 0.6rem', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontSize: '0.8rem', fontWeight: 600, boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <TypeIcon size={15} strokeWidth={2} style={{ color: 'var(--primary)' }} />
                              <span>{typeOpt.label}</span>
                            </div>
                            <ChevronDown size={13} strokeWidth={2} style={{ color: '#64748b' }} />
                          </div>
                        </div>
                      );
                    })()}

                    {/* 4. Unified Scoring & Value Matrix */}
                    {(() => {
                      const parentTitle = extractParentGroupTitle(selectedField, template.layoutBlocks);
                      const siblingFields = allFormFields.filter(
                        f => extractParentGroupTitle(f, template.layoutBlocks).toLowerCase() === parentTitle.toLowerCase()
                      );
                      const findFieldOverride = (fid: string) =>
                        (template.layoutBlocks.find(b => (b.type === 'TABLE' || b.type === 'INFO_GRID') && b.ruleOverrides?.[fid]) ||
                         template.layoutBlocks.find(b => b.ruleOverrides?.[fid]))?.ruleOverrides?.[fid] ||
                        template.ruleOverrides?.[fid];

                      const { weights } = resolveSmartGroupWeights(
                        siblingFields.map(sf => ({
                          weight: findFieldOverride(sf.id)?.weight,
                          isWeightManual: findFieldOverride(sf.id)?.isWeightManual
                        }))
                      );
                      const selfIdx = siblingFields.findIndex(sf => sf.id === selectedField.id);
                      const resolvedEffWeight = selfIdx >= 0 ? weights[selfIdx] : undefined;

                      return (
                        <FieldScoringInspector
                          key={selectedField.id}
                          selectedField={selectedField}
                          sampleSubmission={sampleSubmission}
                          ruleOverride={findFieldOverride(selectedField.id)}
                          effectiveWeight={resolvedEffWeight}
                          parentGroupTitle={parentTitle}
                          onUpdateRule={(updates) => updateRuleOverride(selectedField.id, updates)}
                          isLocked={isLocked}
                        />
                      );
                    })()}
                  </div>
                </div>
              ) : activeBlock ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    {activeBlock.type === 'SECTION_LABEL' ? (
                      <>
                        <h3 style={{ fontSize: '0.78rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-primary)', margin: 0, letterSpacing: '0.02em' }}>
                          SECTION_LABEL
                        </h3>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '2px', borderRadius: '5px', border: '1px solid #cbd5e1', gap: '2px' }}>
                            {(['H1', 'H2', 'BODY', 'NONE'] as const).map(fmt => {
                              const isSelected = (activeBlock.titleFormat || 'H1') === fmt;
                              const labelText = fmt === 'BODY' ? 'Body' : fmt === 'NONE' ? 'None' : fmt;
                              return (
                                <button
                                  key={fmt}
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() => {
                                    if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi format khối form nguồn
                                    setTemplate(prev => ({
                                      ...prev,
                                      layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, titleFormat: fmt } : b)
                                    }));
                                  }}
                                  style={{
                                    padding: '1px 6px',
                                    fontSize: '0.65rem',
                                    fontWeight: isSelected ? 700 : 500,
                                    border: 'none',
                                    borderRadius: '3px',
                                    cursor: isLocked ? 'not-allowed' : 'pointer',
                                    background: isSelected ? (fmt === 'H2' ? '#2563eb' : 'var(--primary)') : 'transparent',
                                    color: isSelected ? '#ffffff' : 'var(--text-secondary)'
                                  }}
                                >
                                  {labelText}
                                </button>
                              );
                            })}
                          </div>
                          <button 
                            type="button" 
                            disabled={isLocked}
                            onClick={() => handleDeleteBlock(activeBlock.id)}
                            style={{ border: 'none', background: 'none', color: isLocked ? 'var(--text-muted)' : 'var(--danger)', cursor: isLocked ? 'not-allowed' : 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
                            title="Xóa phân đoạn"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </>
                    ) : activeBlock.type === 'TABLE' ? (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', width: '100%' }}>
                        <h3 style={{ fontSize: '0.8rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-primary)', margin: 0, letterSpacing: '0.3px' }}>
                          TABLE
                        </h3>

                        {/* Border Icon Buttons */}
                        <div style={{ display: 'flex', background: '#f1f5f9', borderRadius: '4px', padding: '1px', border: '1px solid #cbd5e1', gap: '1px' }} title="Kiểu đường viền: Lưới / Ngang / Không viền">
                          {[
                            {
                              id: 'grid',
                              title: 'Đường viền lưới (Grid)',
                              icon: (
                                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                                  <rect x="2" y="2" width="12" height="12" rx="1" />
                                  <line x1="2" y1="8" x2="14" y2="8" />
                                  <line x1="8" y1="2" x2="8" y2="14" />
                                </svg>
                              )
                            },
                            {
                              id: 'horizontal_only',
                              title: 'Đường kẻ ngang (Horizontal)',
                              icon: (
                                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                                  <line x1="2" y1="3" x2="14" y2="3" />
                                  <line x1="2" y1="8" x2="14" y2="8" />
                                  <line x1="2" y1="13" x2="14" y2="13" />
                                </svg>
                              )
                            },
                            {
                              id: 'borderless',
                              title: 'Không đường viền (None)',
                              icon: (
                                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2 2">
                                  <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
                                </svg>
                              )
                            }
                          ].map(styleOpt => {
                            const isActive = (activeBlock.borderStyle || 'grid') === styleOpt.id;
                            return (
                              <button
                                key={styleOpt.id}
                                type="button"
                                disabled={isLocked}
                                onClick={() => {
                                  if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi viền bảng form nguồn
                                  setTemplate(prev => ({
                                    ...prev,
                                    layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, borderStyle: styleOpt.id as any } : b)
                                  }));
                                }}
                                title={styleOpt.title}
                                style={{
                                  width: '21px',
                                  height: '20px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  background: isActive ? 'var(--primary)' : 'transparent',
                                  color: isActive ? '#ffffff' : '#64748b',
                                  border: 'none',
                                  borderRadius: '3px',
                                  cursor: isLocked ? 'not-allowed' : 'pointer',
                                  padding: 0
                                }}
                              >
                                {styleOpt.icon}
                              </button>
                            );
                          })}
                        </div>

                        {/* Header toggle */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }} title="Ẩn / Hiện dòng tiêu đề cột của Bảng (Header)">
                          <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Header</span>
                          <ToggleSwitch
                            checked={!(activeBlock.hideHeader ?? false)}
                            onChange={(show) => {
                              if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi header bảng form nguồn
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, hideHeader: !show } : b)
                              }));
                            }}
                          />
                        </div>

                        <button 
                          type="button" 
                          disabled={isLocked}
                          onClick={() => handleDeleteBlock(activeBlock.id)}
                          style={{ border: 'none', background: 'none', color: isLocked ? 'var(--text-muted)' : 'var(--danger)', cursor: isLocked ? 'not-allowed' : 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
                          title="Xóa bảng này"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {activeBlock.type === 'TITLE' && (
                            <span style={{
                              background: 'var(--primary)',
                              color: '#ffffff',
                              fontSize: '0.62rem',
                              fontWeight: 800,
                              padding: '1px 5px',
                              borderRadius: '3px',
                              lineHeight: '14px'
                            }}>
                              TITLE
                            </span>
                          )}
                          <h3 style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-primary)', margin: 0 }}>
                            {activeBlock.type === 'INFO_GRID' ? 'Info Grid Properties' :
                             activeBlock.type === 'SIGN' ? 'Signatures Properties' :
                             activeBlock.type === 'TITLE' ? 'Title Block Properties' : 'Block Properties'}
                          </h3>
                        </div>
                        {activeBlock.type !== 'TITLE' && (
                          <button 
                            type="button" 
                            disabled={isLocked}
                            onClick={() => handleDeleteBlock(activeBlock.id)}
                            style={{ border: 'none', background: 'none', color: isLocked ? 'var(--text-muted)' : 'var(--danger)', cursor: isLocked ? 'not-allowed' : 'pointer', padding: '2px', display: 'flex', alignItems: 'center' }}
                            title="Xóa khối"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {/* TABLE Name Inline Header (Biến thể 2A: Seamless Borderless) */}
                  {activeBlock.type === 'TABLE' && (
                    <div style={{ borderBottom: '1.5px solid #e2e8f0', paddingBottom: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="text"
                        disabled={isLocked}
                        value={activeBlock.title || ''}
                        onChange={(e) => {
                          if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi tên bảng form nguồn
                          const val = e.target.value;
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, title: val } : b)
                          }));
                        }}
                        placeholder="Nhập tên bảng..."
                        title="Bấm để đổi tên bảng"
                        style={{
                          width: '100%',
                          padding: '2px 4px',
                          border: '1px solid transparent',
                          borderRadius: '4px',
                          fontSize: '0.88rem',
                          fontWeight: 700,
                          color: '#0f172a',
                          background: 'transparent',
                          outline: 'none',
                          transition: 'all 0.15s ease'
                        }}
                        onFocus={(e) => {
                          e.currentTarget.style.background = '#ffffff';
                          e.currentTarget.style.borderColor = 'var(--primary)';
                          e.currentTarget.style.boxShadow = '0 0 0 2px rgba(13, 148, 136, 0.15)';
                        }}
                        onBlur={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.borderColor = 'transparent';
                          e.currentTarget.style.boxShadow = 'none';
                        }}
                      />
                      <Pencil size={12} style={{ color: '#94a3b8', flexShrink: 0, pointerEvents: 'none' }} />
                    </div>
                  )}

                  {/* SECTION_LABEL Unified Name & Description Header (Style 2A: Liền mạch, không có line giữa) */}
                  {activeBlock.type === 'SECTION_LABEL' && (
                    <div style={{ borderBottom: '1.5px solid #e2e8f0', paddingBottom: '3px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={activeBlock.title || ''}
                          onChange={(e) => {
                            if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi tên phân đoạn form nguồn
                            const val = e.target.value;
                            setTemplate(prev => ({
                              ...prev,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, title: val } : b)
                            }));
                          }}
                          placeholder="Nhập tên phân đoạn..."
                          title="Bấm để đổi tên phân đoạn"
                          style={{
                            width: '100%',
                            padding: '2px 4px',
                            border: '1px solid transparent',
                            borderRadius: '4px',
                            fontSize: '0.88rem',
                            fontWeight: 700,
                            color: '#0f172a',
                            background: 'transparent',
                            outline: 'none',
                            transition: 'all 0.15s ease'
                          }}
                          onFocus={(e) => {
                            e.currentTarget.style.background = '#ffffff';
                            e.currentTarget.style.borderColor = activeBlock.titleFormat === 'H2' ? '#2563eb' : 'var(--primary)';
                            e.currentTarget.style.boxShadow = activeBlock.titleFormat === 'H2' ? '0 0 0 2px rgba(37, 99, 235, 0.15)' : '0 0 0 2px rgba(13, 148, 136, 0.15)';
                          }}
                          onBlur={(e) => {
                            e.currentTarget.style.background = 'transparent';
                            e.currentTarget.style.borderColor = 'transparent';
                            e.currentTarget.style.boxShadow = 'none';
                          }}
                        />
                        <Pencil size={12} style={{ color: '#94a3b8', flexShrink: 0, pointerEvents: 'none' }} />
                      </div>

                      {Boolean(activeBlock.description && activeBlock.description.trim()) && (
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                          <textarea
                            ref={sectionDescRef}
                            rows={2}
                            disabled={isLocked}
                            value={activeBlock.description || ''}
                            onChange={(e) => {
                              if (activeCanvasTab === 'form') return; // Ngầm khóa edit: Không đổi mô tả form nguồn
                              const val = e.target.value;
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, description: val } : b)
                              }));
                            }}
                            placeholder="Nhập mô tả..."
                            title="Bấm để chỉnh sửa Description"
                            style={{
                              width: '100%',
                              padding: '2px 4px',
                              border: '1px solid transparent',
                              borderRadius: '4px',
                              fontSize: '0.75rem',
                              fontWeight: 400,
                              color: '#475569',
                              background: 'transparent',
                              outline: 'none',
                              lineHeight: 1.35,
                              resize: 'vertical',
                              minHeight: '32px',
                              fontFamily: 'inherit',
                              transition: 'all 0.15s ease'
                            }}
                            onFocus={(e) => {
                              e.currentTarget.style.background = '#ffffff';
                              e.currentTarget.style.borderColor = activeBlock.titleFormat === 'H2' ? '#2563eb' : 'var(--primary)';
                              e.currentTarget.style.boxShadow = activeBlock.titleFormat === 'H2' ? '0 0 0 2px rgba(37, 99, 235, 0.15)' : '0 0 0 2px rgba(13, 148, 136, 0.15)';
                            }}
                            onBlur={(e) => {
                              e.currentTarget.style.background = 'transparent';
                              e.currentTarget.style.borderColor = 'transparent';
                              e.currentTarget.style.boxShadow = 'none';
                            }}
                          />
                          <Pencil size={12} style={{ color: '#94a3b8', flexShrink: 0, pointerEvents: 'none', marginTop: '4px' }} />
                        </div>
                      )}
                    </div>
                  )}

                  {activeBlock.type === 'SECTION_LABEL' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      {/* SECTION_LABEL Structured 2-Row Weight Card (H1 vs H2 aware) */}
                      {(() => {
                        const isH2 = activeBlock.titleFormat === 'H2';
                        const cleanActiveTitle = (activeBlock.title || '').trim().toLowerCase();
                        const matchedParentH1 = isH2
                          ? hierarchyGroups.find(h1 => h1.h2Groups.some(g => g.h2.trim().toLowerCase() === cleanActiveTitle))?.h1
                          : undefined;
                        const parentH1ForH2 = isH2
                          ? (matchedParentH1 || 'Toàn bộ Báo cáo')
                          : 'Toàn bộ Báo cáo';

                        let effectiveSectionWeight = activeBlock.weight ?? 0;
                        let isSectionManual =
                          activeBlock.isWeightManual === true ||
                          (activeBlock.isWeightManual === undefined && (activeBlock.weight || 0) > 0);

                        if (isH2 && matchedParentH1) {
                          const { childH2Summary } = summarizeH1ChildGroups(
                            matchedParentH1,
                            hierarchyGroups,
                            template.layoutBlocks,
                            sampleSubmission?.formData,
                            template.ruleOverrides
                          );
                          const matchH2 = childH2Summary.find(c => c.h2Title.trim().toLowerCase() === cleanActiveTitle);
                          if (matchH2) {
                            effectiveSectionWeight = matchH2.weight;
                            isSectionManual = Boolean(matchH2.isWeightManual);
                          }
                        } else if (!isH2) {
                          const topLevelInfo = resolveFormTopLevelGroups(
                            hierarchyGroups,
                            template.layoutBlocks,
                            sampleSubmission?.formData,
                            template.ruleOverrides
                          );
                          const matchH1 = topLevelInfo.items.find(c => c.title.trim().toLowerCase() === cleanActiveTitle);
                          if (matchH1) {
                            effectiveSectionWeight = matchH1.weight;
                            isSectionManual = Boolean(matchH1.isWeightManual);
                          }
                        }

                        return (
                          <div style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                            padding: '7px 9px',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            borderRadius: '8px',
                            fontSize: '0.72rem',
                            marginTop: '2px'
                          }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: isLocked ? 'not-allowed' : 'pointer', userSelect: 'none' }}>
                                <input
                                  type="checkbox"
                                  disabled={isLocked}
                                  checked={Boolean(activeBlock.isKnockout)}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setTemplate(prev => ({
                                      ...prev,
                                      layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, isKnockout: checked } : b)
                                    }));
                                  }}
                                  style={{ width: '13px', height: '13px', accentColor: '#e11d48', cursor: isLocked ? 'not-allowed' : 'pointer' }}
                                />
                                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#9f1239' }}>
                                  isKnockout
                                </span>
                              </label>
                              <span style={{ fontSize: '0.65rem', color: '#94a3b8', fontWeight: 500 }}>Loại trực tiếp</span>
                            </div>

                            <div style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '5px',
                              paddingTop: '5px',
                              borderTop: '1px solid #e2e8f0'
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#334155' }}>
                                  Weight:
                                </span>
                                {isSectionManual && !isLocked && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTemplate(prev => ({
                                        ...prev,
                                        layoutBlocks: prev.layoutBlocks.map(b =>
                                          b.id === activeBlock.id ? { ...b, weight: undefined, isWeightManual: false } : b
                                        )
                                      }));
                                    }}
                                    style={{
                                      border: 'none',
                                      background: 'none',
                                      color: 'var(--primary)',
                                      cursor: 'pointer',
                                      padding: '1px',
                                      display: 'inline-flex',
                                      alignItems: 'center'
                                    }}
                                    title="Trả mục này về tự động chia đều"
                                  >
                                    <RotateCcw size={11} />
                                  </button>
                                )}
                                <SmartNumberInput
                                  disabled={isLocked}
                                  value={effectiveSectionWeight}
                                  min={0}
                                  max={100}
                                  onChange={(val) => {
                                    setTemplate(prev => ({
                                      ...prev,
                                      layoutBlocks: prev.layoutBlocks.map(b =>
                                        b.id === activeBlock.id ? { ...b, weight: val, isWeightManual: true } : b
                                      )
                                    }));
                                  }}
                                  style={{
                                    width: '44px',
                                    fontSize: '0.72rem',
                                    border: isSectionManual ? '1.5px solid var(--primary)' : undefined,
                                    background: isSectionManual ? '#f0fdfa' : undefined,
                                    color: isSectionManual ? '#0f766e' : undefined,
                                    fontWeight: isSectionManual ? 700 : undefined
                                  }}
                                />
                                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b' }}>%</span>
                              </div>

                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  minWidth: 0,
                                  fontSize: '0.68rem',
                                  color: '#475569',
                                  background: '#ffffff',
                                  border: '1px solid #e2e8f0',
                                  borderRadius: '4px',
                                  padding: '2px 5px',
                                  maxWidth: '155px'
                                }}
                                title={parentH1ForH2}
                              >
                                <span style={{ color: '#94a3b8', fontWeight: 600, flexShrink: 0 }}>of</span>
                                <span style={{
                                  fontWeight: 700,
                                  color: isH2 ? '#2563eb' : 'var(--primary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap'
                                }}>
                                  {parentH1ForH2}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* H1 Pillar Combined Scoring Summary Roll-up */}
                      {activeBlock.titleFormat !== 'H2' && (() => {
                        const { childH2Summary, h1CombinedScore } = summarizeH1ChildGroups(
                          activeBlock.title,
                          hierarchyGroups,
                          template.layoutBlocks,
                          sampleSubmission?.formData,
                          template.ruleOverrides
                        );
                        if (!childH2Summary || childH2Summary.length === 0) return null;

                        return (
                          <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem', marginTop: '2px', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <div style={{ border: '1px solid #99f6e4', borderRadius: '8px', overflow: 'hidden', background: '#ffffff', fontSize: '0.72rem' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', background: '#f0fdfa', borderBottom: '1px solid #99f6e4', padding: '6px 8px', fontWeight: 700, color: '#334155', alignItems: 'center' }}>
                                <div style={{ gridColumn: 'span 6', color: '#0f766e' }}>Items</div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'center', color: '#0f766e' }}>isPass</div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px', color: '#4338ca' }}>Score</div>
                                <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px', color: '#64748b' }}>
                                  <span>Weight</span>
                                  {childH2Summary.some(c => c.isWeightManual) && !isLocked && (
                                    <button
                                      type="button"
                                      onClick={() => handleResetH1ChildrenWeights(activeBlock.title)}
                                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#0f766e', padding: '1px', display: 'flex', alignItems: 'center' }}
                                      title="Khôi phục chia đều tự động (Reset to AUTO)"
                                    >
                                      <RotateCcw size={11} />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div style={{ display: 'flex', flexDirection: 'column' }}>
                                {childH2Summary.map((h2Item, idx) => (
                                  <div
                                    key={idx}
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                                      padding: '5px 8px',
                                      alignItems: 'center',
                                      borderBottom: idx < childH2Summary.length - 1 ? '1px solid #f1f5f9' : 'none'
                                    }}
                                  >
                                    <div
                                      onClick={() => {
                                        if (h2Item.isElement) {
                                          const allElements = hierarchyGroups.flatMap(h1 => [
                                            ...(h1.directElements || []),
                                            ...h1.h2Groups.flatMap(h2 => h2.elements || [])
                                          ]);
                                          const matchedEl = allElements.find(el => el.elementTitle.trim().toLowerCase() === h2Item.h2Title.trim().toLowerCase());
                                          handleSelectElementGroup(h2Item.h2Title, matchedEl ? matchedEl.fields.map(f => f.id) : []);
                                        } else {
                                          handleSelectH2Subgroup(h2Item.h2Title);
                                        }
                                      }}
                                      style={{
                                        gridColumn: 'span 6',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        fontWeight: 600,
                                        color: '#0f766e',
                                        cursor: 'pointer'
                                      }}
                                      title={`Click để chuyển sang xem/cấu hình ${h2Item.isElement ? 'Table Properties' : 'H2 Section Properties'} cho: ${h2Item.h2Title}`}
                                    >
                                      {h2Item.h2Title}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'center', fontWeight: 700, fontSize: '0.68rem', color: h2Item.isPass ? '#0f766e' : '#e11d48' }}>
                                      {h2Item.isPass ? 'PASS' : 'FAIL'}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'right', fontWeight: 700, color: '#0f172a', paddingRight: '4px' }}>
                                      {h2Item.score}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }} title={h2Item.isWeightManual ? 'Đã chỉnh tay (Locked) — Click ↺ ở tiêu đề để reset' : 'Tự động chia đều (Auto-balanced)'}>
                                      <SmartNumberInput
                                        disabled={isLocked}
                                        value={h2Item.weight}
                                        min={0}
                                        max={100}
                                        onChange={(val) => handleUpdateH1ChildWeight(h2Item.h2Title, h2Item.blockId, val, h2Item.isElement)}
                                        style={{
                                          width: '32px',
                                          fontSize: '0.72rem',
                                          height: '22px',
                                          ...(h2Item.isWeightManual ? { border: '1.5px solid var(--primary)', background: '#f0fdfa', color: '#0f766e', fontWeight: 700 } : {})
                                        }}
                                      />
                                      <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>%</span>
                                    </div>
                                  </div>
                                ))}
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', padding: '6px 8px', alignItems: 'center', background: '#f0fdfa', borderTop: '1px solid #99f6e4' }}>
                                <div style={{ gridColumn: 'span 6' }}></div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'center', fontSize: '0.7rem', fontWeight: 700, color: h1CombinedScore.isPass ? '#0f766e' : '#e11d48' }}>
                                  {h1CombinedScore.isPass ? 'PASS' : 'FAIL'}
                                </div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px' }}>
                                  <span style={{ fontSize: '0.9rem', fontWeight: 900, color: '#0f766e', lineHeight: 1 }}>
                                    {h1CombinedScore.combinedScore}
                                  </span>
                                </div>
                                <div
                                  style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }}
                                  title={`Tổng trọng số = ${h1CombinedScore.totalWeight}%`}
                                >
                                  <span style={{ width: '32px', textAlign: 'center', fontSize: '0.72rem', fontWeight: 800, color: h1CombinedScore.totalWeight === 100 ? '#059669' : '#d97706', fontVariantNumeric: 'tabular-nums' }}>
                                    {h1CombinedScore.totalWeight}
                                  </span>
                                  <span style={{ fontSize: '0.68rem', fontWeight: 700, color: h1CombinedScore.totalWeight === 100 ? '#059669' : '#d97706' }}>%</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* H2 Sub-section Combined Scoring Summary Roll-up (Child Elements / Tables) */}
                      {activeBlock.titleFormat === 'H2' && (() => {
                        const { childElementsSummary, h2CombinedScore } = summarizeH2ChildElements(
                          activeBlock.title,
                          hierarchyGroups,
                          template.layoutBlocks,
                          sampleSubmission?.formData,
                          template.ruleOverrides
                        );
                        if (!childElementsSummary || childElementsSummary.length === 0) return null;

                        return (
                          <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem', marginTop: '2px', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <div style={{ border: '1px solid #bfdbfe', borderRadius: '8px', overflow: 'hidden', background: '#ffffff', fontSize: '0.72rem' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', background: '#eff6ff', borderBottom: '1px solid #bfdbfe', padding: '6px 8px', fontWeight: 700, color: '#334155', alignItems: 'center' }}>
                                <div style={{ gridColumn: 'span 6', color: '#1e3a8a' }}>Items</div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'center', color: '#0f766e' }}>isPass</div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px', color: '#4338ca' }}>Score</div>
                                <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px', color: '#64748b' }}>
                                  <span>Weight</span>
                                  {childElementsSummary.some(c => c.isWeightManual) && !isLocked && (
                                    <button
                                      type="button"
                                      onClick={() => handleResetH2ChildrenWeights(activeBlock.title)}
                                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#0f766e', padding: '1px', display: 'flex', alignItems: 'center' }}
                                      title="Khôi phục chia đều tự động (Reset to AUTO)"
                                    >
                                      <RotateCcw size={11} />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div style={{ display: 'flex', flexDirection: 'column' }}>
                                {childElementsSummary.map((elItem, idx) => (
                                  <div
                                    key={idx}
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                                      padding: '5px 8px',
                                      alignItems: 'center',
                                      borderBottom: idx < childElementsSummary.length - 1 ? '1px solid #f1f5f9' : 'none'
                                    }}
                                  >
                                    <div
                                      onClick={() => {
                                        const allElements = hierarchyGroups.flatMap(h1 => h1.h2Groups).flatMap(h2 => h2.elements || []);
                                        const matchedEl = allElements.find(el => el.elementTitle.trim().toLowerCase() === elItem.elementTitle.trim().toLowerCase());
                                        handleSelectElementGroup(elItem.elementTitle, matchedEl ? matchedEl.fields.map(f => f.id) : []);
                                      }}
                                      style={{
                                        gridColumn: 'span 6',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        fontWeight: 600,
                                        color: '#0f766e',
                                        cursor: 'pointer'
                                      }}
                                      title={`Click để chuyển sang xem/cấu hình Table Properties cho: ${elItem.elementTitle} (${elItem.fieldsCount} câu hỏi)`}
                                    >
                                      {elItem.elementTitle}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'center', fontWeight: 700, fontSize: '0.68rem', color: elItem.isPass ? '#0f766e' : '#e11d48' }}>
                                      {elItem.isPass ? 'PASS' : 'FAIL'}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'right', fontWeight: 700, color: '#0f172a', paddingRight: '4px' }}>
                                      {elItem.score}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }} title={elItem.isWeightManual ? 'Đã chỉnh tay (Locked) — Click ↺ ở tiêu đề để reset' : 'Tự động chia đều (Auto-balanced)'}>
                                      <SmartNumberInput
                                        disabled={isLocked}
                                        value={elItem.weight}
                                        min={0}
                                        max={100}
                                        onChange={(val) => handleUpdateChildElementWeight(elItem.elementTitle, elItem.blockId, val)}
                                        style={{
                                          width: '32px',
                                          fontSize: '0.72rem',
                                          height: '22px',
                                          ...(elItem.isWeightManual ? { border: '1.5px solid var(--primary)', background: '#f0fdfa', color: '#0f766e', fontWeight: 700 } : {})
                                        }}
                                      />
                                      <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>%</span>
                                    </div>
                                  </div>
                                ))}
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', padding: '6px 8px', alignItems: 'center', background: '#eff6ff', borderTop: '1px solid #bfdbfe' }}>
                                <div style={{ gridColumn: 'span 6' }}></div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'center', fontSize: '0.7rem', fontWeight: 700, color: h2CombinedScore.isPass ? '#0f766e' : '#e11d48' }}>
                                  {h2CombinedScore.isPass ? 'PASS' : 'FAIL'}
                                </div>
                                <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px' }}>
                                  <span style={{ fontSize: '0.9rem', fontWeight: 900, color: '#1d4ed8', lineHeight: 1 }}>
                                    {h2CombinedScore.combinedScore}
                                  </span>
                                </div>
                                <div
                                  style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }}
                                  title={`Tổng trọng số = ${h2CombinedScore.totalWeight}%`}
                                >
                                  <span style={{ width: '32px', textAlign: 'center', fontSize: '0.72rem', fontWeight: 800, color: h2CombinedScore.totalWeight === 100 ? '#059669' : '#d97706', fontVariantNumeric: 'tabular-nums' }}>
                                    {h2CombinedScore.totalWeight}
                                  </span>
                                  <span style={{ fontSize: '0.68rem', fontWeight: 700, color: h2CombinedScore.totalWeight === 100 ? '#059669' : '#d97706' }}>%</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* TITLE Block Special Controls: Logo, Description, Date */}
                  {activeBlock.type === 'TITLE' && (
                    <>
                      <div style={{ borderBottom: '1.5px solid #e2e8f0', paddingBottom: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={activeBlock.title || ''}
                          onChange={e => {
                            const val = e.target.value;
                            setTemplate(prev => ({
                              ...prev,
                              reportTitle: val || prev.reportTitle,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, title: val } : b)
                            }));
                          }}
                          placeholder="Nhập tiêu đề báo cáo (VD: 5C SCORECARD)..."
                          style={{
                            width: '100%',
                            padding: 0,
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            color: '#1e293b',
                            border: 'none',
                            outline: 'none',
                            background: 'transparent',
                            textTransform: 'uppercase'
                          }}
                        />
                        <span style={{ color: '#94a3b8', fontSize: '0.72rem', flexShrink: 0, userSelect: 'none' }} title="Đổi tiêu đề khối TITLE">✎</span>
                      </div>

                      {/* Logo Section */}
                      <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem' }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '0.35rem' }}>
                          Logo Image
                        </label>
                        {activeBlock.logo ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                            <div style={{ padding: '0.4rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', background: '#f8fafc', display: 'flex', justifyContent: 'center', alignItems: 'center', height: '70px' }}>
                              <img src={activeBlock.logo} alt="Logo preview" style={{ maxHeight: '60px', maxWidth: '100%', objectFit: 'contain' }} />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setTemplate(prev => ({
                                  ...prev,
                                  layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, logo: undefined } : b)
                                }));
                              }}
                              style={{ padding: '0.25rem 0.5rem', background: '#ffffff', border: '1px solid var(--danger)', color: 'var(--danger)', borderRadius: '4px', fontSize: '0.72rem', cursor: 'pointer', fontWeight: 600 }}
                            >
                              Remove Logo
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <input
                              type="file"
                              accept="image/*"
                              id="report-logo-uploader"
                              style={{ display: 'none' }}
                              onChange={e => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  const reader = new FileReader();
                                  reader.onload = () => {
                                    const base64 = reader.result as string;
                                    setTemplate(prev => ({
                                      ...prev,
                                      layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, logo: base64 } : b)
                                    }));
                                  };
                                  reader.readAsDataURL(file);
                                }
                              }}
                            />
                            <label
                              htmlFor="report-logo-uploader"
                              style={{
                                padding: '0.45rem',
                                border: '2px dashed var(--neutral-border)',
                                borderRadius: '6px',
                                textAlign: 'center',
                                cursor: 'pointer',
                                color: 'var(--text-secondary)',
                                fontWeight: 600,
                                background: '#f8fafc',
                                display: 'block',
                                fontSize: '0.75rem'
                              }}
                            >
                              + Upload Logo
                            </label>
                          </div>
                        )}
                      </div>

                      {/* Description Section */}
                      <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem' }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '0.25rem' }}>
                          Description
                        </label>
                        <input
                          type="text"
                          value={activeBlock.description || ''}
                          onChange={e => {
                            const val = e.target.value;
                            setTemplate(prev => ({
                              ...prev,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, description: val } : b)
                            }));
                          }}
                          placeholder="e.g. (kiểm tra trước khi xuất kho...)"
                          style={{ width: '100%', padding: '0.35rem 0.5rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px' }}
                        />
                      </div>

                      {/* Show Date Section */}
                      <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={!!activeBlock.showDate}
                            onChange={e => {
                              const checked = e.target.checked;
                              setTemplate(prev => ({
                                ...prev,
                                layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, showDate: checked, datePosition: b.datePosition || 'B' } : b)
                              }));
                            }}
                          />
                          Hiển thị ô "Ngày"
                        </label>
                        {activeBlock.showDate && (
                          <div style={{ display: 'flex', border: '1px solid var(--neutral-border)', borderRadius: '4px', overflow: 'hidden' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setTemplate(prev => ({
                                  ...prev,
                                  layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, datePosition: 'A' } : b)
                                }));
                              }}
                              style={{ padding: '2px 6px', background: activeBlock.datePosition === 'A' ? 'var(--primary)' : '#ffffff', color: activeBlock.datePosition === 'A' ? '#ffffff' : 'var(--text-secondary)', border: 'none', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}
                              title="Góc trên bên phải"
                            >
                              Phải
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTemplate(prev => ({
                                  ...prev,
                                  layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, datePosition: 'B' } : b)
                                }));
                              }}
                              style={{ padding: '2px 6px', background: (activeBlock.datePosition ?? 'B') === 'B' ? 'var(--primary)' : '#ffffff', color: (activeBlock.datePosition ?? 'B') === 'B' ? '#ffffff' : 'var(--text-secondary)', border: 'none', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}
                              title="Căn giữa bên dưới"
                            >
                              Giữa
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* INFO_GRID Special Controls */}
                  {activeBlock.type === 'INFO_GRID' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Columns</label>
                        <div style={{ display: 'flex', background: '#f1f5f9', borderRadius: '4px', padding: '1px', border: '1px solid #cbd5e1' }}>
                          {[1, 2, 3].map(cols => (
                            <button
                              key={cols}
                              type="button"
                              onClick={() => {
                                setTemplate(prev => ({
                                  ...prev,
                                  layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? {
                                    ...b,
                                    columns: cols as 1 | 2 | 3,
                                    columnWidths: cols === 2 ? [50, 50] : cols === 3 ? [33, 34, 33] : undefined
                                  } : b)
                                }));
                              }}
                              style={{
                                padding: '2px 8px',
                                fontSize: '0.72rem',
                                fontWeight: (activeBlock.columns || 2) === cols ? 700 : 500,
                                background: (activeBlock.columns || 2) === cols ? 'var(--primary)' : 'transparent',
                                color: (activeBlock.columns || 2) === cols ? '#ffffff' : 'var(--text-secondary)',
                                border: 'none',
                                borderRadius: '3px',
                                cursor: 'pointer'
                              }}
                            >
                              {cols}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Stepped Splitter for 2 or 3 columns */}
                      {(activeBlock.columns === 2 || activeBlock.columns === 3) && (
                        <InfoGridSteppedSplitter
                          columns={activeBlock.columns}
                          columnWidths={activeBlock.columnWidths}
                          onChange={(widths) => {
                            setTemplate(prev => ({
                              ...prev,
                              layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, columnWidths: widths } : b)
                            }));
                          }}
                        />
                      )}
                    </div>
                  )}

                  {/* DATA PRUNING Controls for INFO_GRID */}
                  {activeBlock.type === 'INFO_GRID' && (
                    <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)', textTransform: 'uppercase' }}>DATA PRUNING</label>
                      <ToggleSwitch
                        label="Ẩn lựa chọn chưa tick"
                        checked={!!activeBlock.hideUncheckedOptions}
                        onChange={(val) => {
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, hideUncheckedOptions: val } : b)
                          }));
                        }}
                      />
                      <ToggleSwitch
                        label="Ẩn trường khi không có dữ liệu"
                        checked={!!activeBlock.hideEmptyFields}
                        onChange={(val) => {
                          setTemplate(prev => ({
                            ...prev,
                            layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, hideEmptyFields: val } : b)
                          }));
                        }}
                      />
                    </div>
                  )}

                  {/* Bound Fields Manager for INFO_GRID and TABLE */}
                  {(activeBlock.type === 'INFO_GRID' || activeBlock.type === 'TABLE') && (
                    <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.4rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{activeBlock.type === 'TABLE' ? 'FIELDS' : 'CÁC TRƯỜNG ĐÃ GÁN'} ({(activeBlock.boundFieldIds || []).length})</span>
                      </div>
                      {(!activeBlock.boundFieldIds || activeBlock.boundFieldIds.length === 0) ? (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic', marginBottom: '6px' }}>
                          Chưa có trường nào được gán.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                          {activeBlock.boundFieldIds.map((fid, fIdx) => {
                            const field = allFormFields.find(f => f.id === fid);
                            const override = activeBlock.ruleOverrides?.[fid];
                            const hasCustomLabel = override?.customLabel !== undefined && override.customLabel !== (field?.checkItem || fid);

                            const isThisItemDragging = reorderDrag?.blockId === activeBlock.id && reorderDrag?.fromIndex === fIdx;
                            const isThisDragOver = dragOverIndex?.blockId === activeBlock.id && dragOverIndex?.index === fIdx;

                            return (
                              <div
                                key={fid}
                                draggable={true}
                                onDragStart={(e) => {
                                  if ((e.target as HTMLElement).tagName === 'INPUT') {
                                    e.preventDefault();
                                    return;
                                  }
                                  e.stopPropagation();
                                  e.dataTransfer.setData('text/plain', fid);
                                  e.dataTransfer.setData('application/x-report-reorder', JSON.stringify({ fieldId: fid, blockId: activeBlock.id, fromIndex: fIdx }));
                                  e.dataTransfer.effectAllowed = 'move';
                                  setReorderDrag({ blockId: activeBlock.id, fromIndex: fIdx, fieldId: fid });
                                }}
                                onDragEnd={() => {
                                  setReorderDrag(null);
                                  setDragOverIndex(null);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  e.dataTransfer.dropEffect = 'move';
                                  if (dragOverIndex?.blockId !== activeBlock.id || dragOverIndex?.index !== fIdx) {
                                    setDragOverIndex({ blockId: activeBlock.id, index: fIdx });
                                  }
                                }}
                                onDragLeave={(e) => {
                                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                  if (dragOverIndex?.index === fIdx) setDragOverIndex(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                                  if (reorderRaw) {
                                    try {
                                      const data = JSON.parse(reorderRaw);
                                      if (data.blockId === activeBlock.id) {
                                        reorderFieldInBlock(activeBlock.id, data.fromIndex, fIdx);
                                      } else {
                                        moveFieldBetweenBlocks(data.blockId, activeBlock.id, data.fieldId, fIdx);
                                      }
                                    } catch (err) {
                                      console.error(err);
                                    }
                                  } else {
                                    const fieldId = e.dataTransfer.getData('text/plain');
                                    if (fieldId) addFieldToBlock(activeBlock.id, fieldId, fIdx);
                                  }
                                  setReorderDrag(null);
                                  setDragOverIndex(null);
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '4px 6px',
                                  background: isThisDragOver ? '#ccfbf1' : '#f8fafc',
                                  border: '1px solid #e2e8f0',
                                  borderTop: isThisDragOver ? '2.5px solid var(--primary)' : '1px solid #e2e8f0',
                                  borderRadius: '4px',
                                  fontSize: '0.72rem',
                                  opacity: isThisItemDragging ? 0.35 : 1,
                                  cursor: 'grab',
                                  transition: 'all 0.12s ease'
                                }}
                              >
                                <span style={{ color: '#94a3b8', fontSize: '0.85rem', cursor: 'grab', userSelect: 'none', lineHeight: 1, padding: '1px 2px', flexShrink: 0 }}>
                                  ⠿
                                </span>
                                <span style={{ fontWeight: 700, color: 'var(--text-secondary)', minWidth: '14px', flexShrink: 0 }}>
                                  {fIdx + 1}.
                                </span>

                                {/* Custom Label Input with Placeholder & Reset Button */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flex: 1, minWidth: 0 }}>
                                  <input
                                    type="text"
                                    placeholder={field?.checkItem || fid}
                                    value={override?.customLabel ?? ''}
                                    onChange={(e) => updateRuleOverride(fid, { customLabel: e.target.value === '' ? undefined : e.target.value })}
                                    style={{
                                      width: '100%',
                                      padding: '2px 4px',
                                      fontSize: '0.72rem',
                                      border: '1px solid var(--neutral-border)',
                                      borderRadius: '3px',
                                      outline: 'none',
                                      background: '#ffffff'
                                    }}
                                  />
                                  {hasCustomLabel && (
                                    <button
                                      type="button"
                                      onClick={() => updateRuleOverride(fid, { customLabel: undefined })}
                                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--primary)', padding: '1px', display: 'flex', alignItems: 'center' }}
                                      title="Khôi phục nhãn ban đầu"
                                    >
                                      <RotateCcw size={11} />
                                    </button>
                                  )}
                                </div>

                                {/* Right Unified Action Cluster */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                  {activeBlock.type === 'INFO_GRID' && (
                                    <div title={!override?.hideLabel ? "Đang hiện nhãn" : "Đang ẩn nhãn"} style={{ display: 'flex', alignItems: 'center' }}>
                                      <ToggleSwitch
                                        checked={!override?.hideLabel}
                                        onChange={(show) => updateRuleOverride(fid, { hideLabel: !show })}
                                      />
                                    </div>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => removeFieldFromBlock(activeBlock.id, fid)}
                                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8', padding: '1px 3px', fontSize: '0.8rem', lineHeight: 1 }}
                                    onMouseEnter={(e) => (e.currentTarget.style.color = '#ef4444')}
                                    onMouseLeave={(e) => (e.currentTarget.style.color = '#94a3b8')}
                                    title="Gỡ trường"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Drag & Drop Hint Target */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'copy';
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const reorderRaw = e.dataTransfer.getData('application/x-report-reorder');
                          if (reorderRaw) {
                            try {
                              const rData = JSON.parse(reorderRaw);
                              if (rData.blockId !== activeBlock.id) {
                                moveFieldBetweenBlocks(rData.blockId, activeBlock.id, rData.fieldId);
                              }
                            } catch {}
                            setReorderDrag(null);
                            setDragOverIndex(null);
                            return;
                          }
                          const groupFieldsRaw = e.dataTransfer.getData('application/x-report-group-fields');
                          if (groupFieldsRaw) {
                            try {
                              const fids = JSON.parse(groupFieldsRaw);
                              if (Array.isArray(fids) && fids.length > 0) {
                                addMultipleFieldsToBlock(activeBlock.id, fids);
                                return;
                              }
                            } catch {
                              // Ignore malformed JSON
                            }
                          }
                          const fid = e.dataTransfer.getData('text/plain');
                          if (fid) addFieldToBlock(activeBlock.id, fid);
                        }}
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          border: '1.5px dashed #cbd5e1',
                          borderRadius: '4px',
                          background: '#f8fafc',
                          color: '#64748b',
                          fontSize: '0.72rem',
                          textAlign: 'center',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '4px'
                        }}
                      >
                        <Plus size={12} /> Kéo trường từ danh mục thả vào đây
                      </div>
                    </div>
                  )}

                  {/* H2 Sub-section Scoring Summary & Properties */}
                  {activeBlock.type === 'TABLE' && (() => {
                    const boundFields = (activeBlock.boundFieldIds || []).map(fid => allFormFields.find(f => f.id === fid)).filter(Boolean) as FormFieldISO[];
                    const h2EvalMap: Record<string, FieldEvaluationResult> = {};
                    boundFields.forEach(f => {
                      const subVal = sampleSubmission?.formData;
                      const rawVal = Array.isArray(subVal)
                        ? subVal.find((s: any) => s.id === f.id || s.fieldId === f.id)?.value
                        : (subVal ? (subVal as any)[f.id] : undefined);

                      const evalRes = evaluateFieldSpec(rawVal, f, activeBlock.ruleOverrides?.[f.id]);
                      h2EvalMap[f.id] = evalRes;
                    });

                    const h2Score = computeH2CombinedScore(boundFields, h2EvalMap, activeBlock.ruleOverrides);
                    const resolveParentH1Title = (): string => {
                      if (boundFields.length > 0) {
                        const f0 = boundFields[0];
                        if (f0.sectionH2 && f0.sectionH2.trim().length > 0) {
                          return `[H2] ${f0.sectionH2.trim()}`;
                        }
                        if (f0.sectionH1 && f0.sectionH1.trim().length > 0) {
                          return `[H1] ${f0.sectionH1.trim()}`;
                        }
                      }
                      const cleanTitle = (activeBlock.title || '').trim().toLowerCase();
                      if (cleanTitle) {
                        const matchingByLoc = allFormFields.find(f =>
                          (f.locationCode || '').split(' › ')[0].trim().toLowerCase() === cleanTitle
                        );
                        if (matchingByLoc) {
                          if (matchingByLoc.sectionH2 && matchingByLoc.sectionH2.trim().length > 0) {
                            return `[H2] ${matchingByLoc.sectionH2.trim()}`;
                          }
                          if (matchingByLoc.sectionH1 && matchingByLoc.sectionH1.trim().length > 0) {
                            return `[H1] ${matchingByLoc.sectionH1.trim()}`;
                          }
                        }
                      }
                      return 'Toàn bộ Báo cáo';
                    };
                    const parentH1Title = resolveParentH1Title();

                    const totalChildWeight = h2Score.totalWeight;
                    const hasManualFieldWeight = boundFields.some(f => Boolean(h2Score.manualFlags?.[f.id]));

                    return (
                      <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {boundFields.length > 0 && (
                          <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden', background: '#ffffff', fontSize: '0.72rem' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', background: '#f1f5f9', borderBottom: '1px solid #cbd5e1', padding: '6px 8px', fontWeight: 700, color: '#334155', alignItems: 'center' }}>
                              <div style={{ gridColumn: 'span 6', color: '#0f172a' }}>Items</div>
                              <div style={{ gridColumn: 'span 2', textAlign: 'center', color: '#0f766e' }}>isPass</div>
                              <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px', color: '#334155' }}>Score</div>
                              <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px', color: '#334155' }}>
                                <span>Weight</span>
                                {hasManualFieldWeight && !isLocked && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetTableFieldsWeights(activeBlock.id, boundFields.map(f => f.id))}
                                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#0f766e', padding: '1px', display: 'flex', alignItems: 'center' }}
                                    title="Khôi phục chia đều tự động (Reset to AUTO)"
                                  >
                                    <RotateCcw size={11} />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              {boundFields.map((f, fIdx) => {
                                const evalRes = h2EvalMap[f.id];
                                const weight = h2Score.effectiveWeights?.[f.id] ?? 0;
                                const isFieldManual = Boolean(h2Score.manualFlags?.[f.id]);

                                return (
                                  <div
                                    key={f.id}
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                                      padding: '5px 8px',
                                      alignItems: 'center',
                                      borderBottom: fIdx < boundFields.length - 1 ? '1px solid #f1f5f9' : 'none'
                                    }}
                                  >
                                    <div style={{ gridColumn: 'span 6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500, color: '#1e293b' }} title={f.checkItem || f.id}>
                                      {f.checkItem || f.id}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'center', fontWeight: 700, fontSize: '0.68rem', color: evalRes?.status === 'PASS' ? '#0f766e' : '#e11d48' }}>
                                      {evalRes?.status === 'PASS' ? 'PASS' : 'FAIL'}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', textAlign: 'right', fontWeight: 700, color: '#0f172a', paddingRight: '4px' }}>
                                      {evalRes?.score ?? 0}
                                    </div>
                                    <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }} title={isFieldManual ? 'Đã chỉnh tay (Locked) — Click ↺ ở tiêu đề để reset' : 'Tự động chia đều (Auto-balanced)'}>
                                      <SmartNumberInput
                                        disabled={isLocked}
                                        value={weight}
                                        min={0}
                                        max={100}
                                        onChange={(val) => updateRuleOverride(f.id, { weight: val, isWeightManual: true })}
                                        style={{
                                          width: '32px',
                                          fontSize: '0.72rem',
                                          height: '22px',
                                          ...(isFieldManual ? { border: '1.5px solid var(--primary)', background: '#f0fdfa', color: '#0f766e', fontWeight: 700 } : {})
                                        }}
                                      />
                                      <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>%</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', padding: '6px 8px', alignItems: 'center', background: '#f8fafc', borderTop: '1px solid #cbd5e1' }}>
                              <div style={{ gridColumn: 'span 6' }}></div>
                              <div style={{ gridColumn: 'span 2', textAlign: 'center', fontSize: '0.7rem', fontWeight: 700, color: h2Score.isPass ? '#0f766e' : '#e11d48' }}>
                                {h2Score.isPass ? 'PASS' : 'FAIL'}
                              </div>
                              <div style={{ gridColumn: 'span 2', textAlign: 'right', paddingRight: '4px' }}>
                                <span style={{ fontSize: '0.9rem', fontWeight: 900, color: '#0f172a', lineHeight: 1 }}>
                                  {h2Score.combinedScore}
                                </span>
                              </div>
                              <div
                                style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', paddingRight: '2px' }}
                                title={`Tổng trọng số = ${totalChildWeight}%`}
                              >
                                <span style={{ width: '32px', textAlign: 'center', fontSize: '0.72rem', fontWeight: 800, color: totalChildWeight === 100 ? '#059669' : '#d97706', fontVariantNumeric: 'tabular-nums' }}>
                                  {totalChildWeight}
                                </span>
                                <span style={{ fontSize: '0.68rem', fontWeight: 700, color: totalChildWeight === 100 ? '#059669' : '#d97706' }}>%</span>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Table Property Card: Row 1 [ ] isKnockout + Row 2 Weight [ xx ] % of {parentH1Title} */}
                        <div style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                          padding: '7px 9px',
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '8px',
                          fontSize: '0.72rem'
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: isLocked ? 'not-allowed' : 'pointer', userSelect: 'none' }}>
                              <input
                                type="checkbox"
                                disabled={isLocked}
                                checked={Boolean(activeBlock.isKnockout)}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setTemplate(prev => ({
                                    ...prev,
                                    layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, isKnockout: checked } : b)
                                  }));
                                }}
                                style={{ width: '13px', height: '13px', accentColor: '#e11d48', cursor: isLocked ? 'not-allowed' : 'pointer' }}
                              />
                              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#9f1239' }}>isKnockout</span>
                            </label>
                            <span style={{ fontSize: '0.65rem', color: '#94a3b8', fontWeight: 500 }}>Loại trực tiếp</span>
                          </div>

                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '5px',
                            paddingTop: '5px',
                            borderTop: '1px solid #e2e8f0'
                          }}>
                            {(() => {
                              const isTableManual = Boolean(activeBlock.isWeightManual || (activeBlock.weight !== undefined && activeBlock.weight > 0));
                              let effectiveTableWeight = activeBlock.weight !== undefined ? activeBlock.weight : 100;
                              if (parentH1Title.startsWith('[H2] ')) {
                                const h2Title = parentH1Title.replace('[H2] ', '').trim();
                                const { childElementsSummary } = summarizeH2ChildElements(h2Title, hierarchyGroups, template.layoutBlocks, sampleSubmission?.formData, template.ruleOverrides);
                                const found = childElementsSummary.find(c => c.blockId === activeBlock.id || c.elementTitle.trim().toLowerCase() === (activeBlock.title || '').trim().toLowerCase());
                                if (found) effectiveTableWeight = found.weight;
                              } else if (parentH1Title.startsWith('[H1] ')) {
                                const h1Title = parentH1Title.replace('[H1] ', '').trim();
                                const { childH2Summary } = summarizeH1ChildGroups(h1Title, hierarchyGroups, template.layoutBlocks, sampleSubmission?.formData, template.ruleOverrides);
                                const found = childH2Summary.find(c => c.blockId === activeBlock.id || c.h2Title.trim().toLowerCase() === (activeBlock.title || '').trim().toLowerCase());
                                if (found) effectiveTableWeight = found.weight;
                              } else {
                                const topInfo = resolveFormTopLevelGroups(hierarchyGroups, template.layoutBlocks, sampleSubmission?.formData, template.ruleOverrides);
                                const found = topInfo.items.find(c => c.blockId === activeBlock.id || c.title.trim().toLowerCase() === (activeBlock.title || '').trim().toLowerCase());
                                if (found) effectiveTableWeight = found.weight;
                              }
                              return (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#334155' }}>
                                    Weight:
                                  </span>
                                  <SmartNumberInput
                                    disabled={isLocked}
                                    value={effectiveTableWeight}
                                    min={0}
                                    max={100}
                                    onChange={(val) => {
                                      setTemplate(prev => ({
                                        ...prev,
                                        layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, weight: val, isWeightManual: true } : b)
                                      }));
                                    }}
                                    style={{
                                      width: '44px',
                                      fontSize: '0.72rem',
                                      ...(isTableManual ? { border: '1.5px solid var(--primary)', background: '#f0fdfa', color: '#0f766e', fontWeight: 700 } : {})
                                    }}
                                  />
                                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b' }}>%</span>
                                  {isTableManual && !isLocked && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTemplate(prev => ({
                                          ...prev,
                                          layoutBlocks: prev.layoutBlocks.map(b => b.id === activeBlock.id ? { ...b, weight: undefined, isWeightManual: false } : b)
                                        }));
                                      }}
                                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#0f766e', padding: '1px', display: 'flex', alignItems: 'center' }}
                                      title="Khôi phục chia đều tự động (Reset to AUTO)"
                                    >
                                      <RotateCcw size={11} />
                                    </button>
                                  )}
                                </div>
                              );
                            })()}

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '3px',
                                minWidth: 0,
                                fontSize: '0.68rem',
                                color: '#475569',
                                background: '#ffffff',
                                border: '1px solid #e2e8f0',
                                borderRadius: '4px',
                                padding: '2px 5px',
                                maxWidth: '155px'
                              }}
                              title={parentH1Title}
                            >
                              <span style={{ color: '#94a3b8', fontWeight: 600, flexShrink: 0 }}>of</span>
                              <span style={{
                                fontWeight: 700,
                                color: 'var(--primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}>
                                {parentH1Title}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                    <h3 style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-primary)', margin: 0 }}>
                      Report Properties
                    </h3>
                  </div>
                  <div>
                    <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '0.25rem' }}>
                      Report Title
                    </label>
                    <input
                      type="text"
                      value={template.reportTitle}
                      onChange={e => setTemplate({ ...template, reportTitle: e.target.value })}
                      style={{ width: '100%', padding: '0.35rem 0.5rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '4px', fontWeight: 600 }}
                      placeholder="Tiêu đề mẫu báo cáo..."
                    />
                  </div>
                </div>
              )}
              </div>
            );
          })()}

          {/* Tab 2: Versions */}
          {rightTab === 'versions' && (
            <div style={{ flex: 1, overflowY: 'auto', padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.8rem' }}>
              
              {/* Report ID Input */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <label style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>Report ID</label>
                <input
                  type="text"
                  disabled={template.status === 'ACTIVE'}
                  value={template.reportId}
                  onChange={(e) => setTemplate({ ...template, reportId: e.target.value.toUpperCase() })}
                  placeholder="e.g. RP-QC-F01"
                  style={{
                    padding: '0.35rem 0.5rem',
                    borderRadius: '4px',
                    border: '1px solid var(--neutral-border)',
                    backgroundColor: template.status === 'ACTIVE' ? '#f1f5f9' : '#ffffff',
                    cursor: template.status === 'ACTIVE' ? 'not-allowed' : 'text',
                    fontWeight: 600
                  }}
                />
              </div>

              {/* Card 1: Version Control & Status */}
              <div style={{
                backgroundColor: '#ffffff',
                border: '1px solid var(--neutral-border, #cbd5e1)',
                borderRadius: '6px',
                padding: '0.85rem 1rem',
                boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <GitBranch size={13} style={{ color: 'var(--primary)' }} />
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-secondary)' }}>
                    Version Control
                  </span>
                </div>

                {template.status === 'ACTIVE' ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <span style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {template.version}
                        </span>
                        <span className="badge badge-success" style={{ fontSize: '0.65rem', padding: '0.05rem 0.35rem', backgroundColor: '#d1fae5', color: '#065f46', border: '1px solid #6ee7b7', textTransform: 'uppercase', fontWeight: 700 }}>
                          Active
                        </span>
                      </div>
                      {template.effectiveDate && (
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                          ({template.effectiveDate})
                        </span>
                      )}
                    </div>

                    <div style={{ marginTop: '0.15rem' }}>
                      <button
                        type="button"
                        onClick={handleCreateNewVersion}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.35rem',
                          width: '100%',
                          padding: '0.45rem 0.75rem',
                          background: '#0f172a',
                          border: '1px solid #0f172a',
                          color: '#ffffff',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          transition: 'background-color 0.15s ease'
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = '#1e293b'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = '#0f172a'; }}
                      >
                        <Plus size={12} /> NEW DRAFT
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center', flexWrap: 'nowrap', width: '100%' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>v</span>
                      <input
                        type="number"
                        min="0"
                        value={major}
                        onChange={(e) => handleMajorChange(parseInt(e.target.value, 10) || 0)}
                        style={{ width: '38px', padding: '0.2rem 0.15rem', borderRadius: '4px', border: '1px solid var(--neutral-border)', textAlign: 'center', fontSize: '0.8rem' }}
                      />
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>.</span>
                      <input
                        type="number"
                        min="0"
                        value={minor}
                        onChange={(e) => handleMinorChange(parseInt(e.target.value, 10) || 0)}
                        style={{ width: '38px', padding: '0.2rem 0.15rem', borderRadius: '4px', border: '1px solid var(--neutral-border)', textAlign: 'center', fontSize: '0.8rem' }}
                      />

                      <span className="badge badge-warning" style={{ fontSize: '0.65rem', padding: '0.05rem 0.35rem', backgroundColor: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', textTransform: 'uppercase', fontWeight: 700, marginLeft: '0.15rem' }}>
                        Draft
                      </span>

                      <button
                        type="button"
                        title="Xóa bản nháp này"
                        onClick={handleDeleteActiveDraft}
                        style={{
                          marginLeft: 'auto',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '0.2rem 0.4rem',
                          background: '#fee2e2',
                          border: '1px solid #fca5a5',
                          borderRadius: '4px',
                          color: '#dc2626',
                          cursor: 'pointer',
                          transition: 'background-color 0.15s ease'
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = '#fca5a5'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = '#fee2e2'; }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    {!viewingRevisionVersion && (
                      <>
                        <div style={{ borderTop: '1px solid var(--neutral-border)', margin: '0.4rem 0' }} />

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <label style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Change Summary</label>
                            <button
                              type="button"
                              onClick={() => {
                                const suggested = generateReportChangeSummary(initialBlocks, template.layoutBlocks, template.revisionHistory);
                                setChangeSummary(suggested);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#0d9488',
                                fontSize: '0.7rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                                padding: 0
                              }}
                              title="Tự động phân tích thay đổi và tạo tóm tắt"
                            >
                              <Sparkles size={11} /> Gợi ý tự động
                            </button>
                          </div>
                          <textarea 
                            value={changeSummary}
                            onChange={(e) => setChangeSummary(e.target.value)}
                            placeholder="Mô tả tóm tắt thay đổi..."
                            rows={3}
                            style={{
                              padding: '0.35rem 0.5rem',
                              fontSize: '0.8rem',
                              border: '1px solid var(--neutral-border)',
                              borderRadius: '4px',
                              resize: 'none'
                            }}
                          />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                          <label style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Release Date & Action</label>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <DateInput
                                value={effectiveDate}
                                onChange={(iso) => setEffectiveDate(iso)}
                                style={{
                                  padding: '0.35rem 0.5rem',
                                  fontSize: '0.78rem',
                                  border: '1px solid var(--neutral-border)',
                                  borderRadius: '4px',
                                  outline: 'none'
                                }}
                              />
                            </div>
                            <button 
                              type="button"
                              disabled={saving}
                              onClick={handlePublish} 
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: '0.35rem 0.75rem',
                                background: '#10b981',
                                border: '1px solid #10b981',
                                color: '#ffffff',
                                borderRadius: '4px',
                                fontSize: '0.78rem',
                                fontWeight: 600,
                                cursor: saving ? 'default' : 'pointer',
                                whiteSpace: 'nowrap',
                                transition: 'background-color 0.15s ease'
                              }}
                              onMouseEnter={(e) => { e.currentTarget.style.background = '#059669'; }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = '#10b981'; }}
                            >
                              Publish
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>

              {/* Card 2: Revision History & Audit Log */}
              <div style={{
                backgroundColor: '#ffffff',
                border: '1px solid var(--neutral-border, #cbd5e1)',
                borderRadius: '6px',
                padding: '0.85rem 1rem',
                boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Clock size={13} style={{ color: '#94a3b8' }} />
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-secondary)' }}>
                    Revision History
                  </span>
                </div>

                {template.revisionHistory.length === 0 ? (
                  <div style={{ padding: '0.75rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.75rem', border: '1px dashed var(--neutral-border)', borderRadius: '5px' }}>
                    No version history available.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '350px', overflowY: 'auto', paddingRight: '4px' }}>
                    {template.revisionHistory.map((h, i) => {
                      const hasLayout = !!(h.layoutBlocks && h.layoutBlocks.length > 0);
                      const cleanTemplateVer = template.version.replace(/\s*\([^)]*\)/g, '').trim();
                      const isCurrentActive = h.version === cleanTemplateVer && template.status === 'ACTIVE';
                      const isCurrentDraft = h.version === cleanTemplateVer && template.status === 'DRAFT';
                      const itemStatus = isCurrentActive
                        ? 'ACTIVE'
                        : (h.status === 'ACTIVE'
                            ? 'ACTIVE'
                            : (isCurrentDraft || h.status === 'DRAFT' ? 'DRAFT' : 'RETIRED'));
                      
                      const statusColor = 
                        itemStatus === 'ACTIVE' ? { bg: '#d1fae5', text: '#065f46', border: '#6ee7b7', label: 'Active' } :
                        itemStatus === 'DRAFT'  ? { bg: '#fef3c7', text: '#92400e', border: '#fcd34d', label: 'Draft' }  :
                                                  { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5', label: 'Retired' };

                      return (
                        <div 
                          key={i} 
                          onClick={() => hasLayout && handleRestoreRevision(h)}
                          style={{ 
                            padding: '0.5rem 0.65rem', 
                            background: viewingRevisionVersion === h.version ? '#f0fdfa' : '#f9fafb', 
                            borderRadius: '6px', 
                            border: viewingRevisionVersion === h.version ? '1px solid #99f6e4' : '1px solid var(--neutral-border)', 
                            fontSize: '0.75rem',
                            cursor: hasLayout ? 'pointer' : 'default',
                            transition: 'all 0.15s ease',
                          }}
                          onMouseEnter={e => { if (hasLayout && viewingRevisionVersion !== h.version) { e.currentTarget.style.background = '#e0f2fe'; e.currentTarget.style.borderColor = '#7dd3fc'; } }}
                          onMouseLeave={e => { if (hasLayout && viewingRevisionVersion !== h.version) { e.currentTarget.style.background = '#f9fafb'; e.currentTarget.style.borderColor = 'var(--neutral-border)'; } }}
                          title={hasLayout ? "Click to view this version in read-only mode" : "Version log details"}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, marginBottom: h.change ? '4px' : '0px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <span style={{ color: 'var(--text-primary)' }}>{h.version}</span>
                              {viewingRevisionVersion === h.version && (
                                <span style={{ fontSize: '0.6rem', fontWeight: 700, color: 'var(--primary)', background: '#f0fdfa', border: '1px solid #99f6e4', padding: '0.01rem 0.2rem', borderRadius: '3px', textTransform: 'uppercase' }}>
                                  VIEWING
                                </span>
                              )}
                              <span className="badge" style={{ backgroundColor: statusColor.bg, color: statusColor.text, border: `1px solid ${statusColor.border}`, fontSize: '0.62rem', padding: '0.02rem 0.25rem', borderRadius: '3px', textTransform: 'uppercase', fontWeight: 700 }}>
                                {statusColor.label}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <span style={{ color: 'var(--text-muted)', fontSize: '0.68rem', fontWeight: 500 }}>{h.date}</span>
                              {!isCurrentActive && !isCurrentDraft && (
                                <button
                                  type="button"
                                  title={`Xóa phiên bản ${h.version}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteRevisionEntry(h.version);
                                  }}
                                  style={{
                                    background: '#fee2e2',
                                    border: '1px solid #fca5a5',
                                    color: '#b91c1c',
                                    borderRadius: '4px',
                                    padding: '0.1rem 0.3rem',
                                    fontSize: '0.65rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'all 0.15s ease'
                                  }}
                                  onMouseEnter={(e) => { e.currentTarget.style.background = '#fca5a5'; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.background = '#fee2e2'; }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </div>
                          </div>
                          
                          {h.change && (
                            <div style={{ color: 'var(--text-secondary)', fontSize: '0.72rem', wordBreak: 'break-word', whiteSpace: 'pre-line', lineHeight: '1.25' }}>
                              {h.change}
                            </div>
                          )}
                          
                          <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '4px', textAlign: 'right' }}>
                            By: {h.author || 'Admin'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Print Preview Portal ── */}
      {showPrintPreview && (
        activeCanvasTab === 'form' ? (
          <PrintScoring
            template={template}
            autoExportPdf={autoExportPdf}
            formTemplate={selectedForm || {
              formId: template.linkedFormId,
              formTitle: 'Source Form',
              version: 'v1.0',
              status: 'ACTIVE',
              layoutBlocks: [],
              revisionHistory: []
            }}
            onClose={() => setShowPrintPreview(false)}
          />
        ) : (
          <PrintReport
            template={template}
            autoExportPdf={autoExportPdf}
            submission={sampleSubmission || {
              id: 'SAMPLE-001',
              processId: 'PROC-001',
              formId: template.linkedFormId,
              formVersion: 'v1.0',
              operatorId: 'Operator',
              submittedAt: new Date().toISOString(),
              status: 'PASS',
              formData: []
            }}
            formTemplate={selectedForm || {
              formId: template.linkedFormId,
              formTitle: 'Source Form',
              version: 'v1.0',
              status: 'ACTIVE',
              layoutBlocks: [],
              revisionHistory: []
            }}
            onClose={() => setShowPrintPreview(false)}
          />
        )
      )}

      {/* ── Confirmation Modal ── */}
      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
      />

      {/* Browser Back / Forward / Route Navigation Guard */}
      <ConfirmModal
        isOpen={navGuard.isBlocked}
        title="Thoát không lưu?"
        message="Bạn có các thay đổi chưa được lưu trong báo cáo. Bạn có chắc muốn thoát mà không lưu?"
        confirmText="Thoát không lưu"
        cancelText="Ở lại"
        variant="warning"
        onConfirm={navGuard.proceed}
        onCancel={navGuard.reset}
      />
    </div>
  );
};

export default ReportBuilder;