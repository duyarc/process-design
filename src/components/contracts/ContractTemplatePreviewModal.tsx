import { useState, useEffect, useMemo, useRef } from 'react';
import ReactDOM from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import TableRow from '@tiptap/extension-table-row';
import type { ContractTemplate, ContractPageSetup } from '../../types';
import {
  ContractEditorContext,
  type HardPageBreakLayout,
  type MergeChipAttrs
} from './tiptap/ContractEditorContext';
import MergeFieldExtension from './tiptap/MergeFieldExtension';
import {
  A4PaginationExtension,
  a4PaginationPluginKey,
  computeDocumentPaginationSpec,
  CONTRACT_CANVAS_CSS,
  ContractDocumentExtension,
  DocSectionExtension,
  DocxBlockAttributesExtension,
  DocxTable,
  DocxTableCell,
  DocxTableHeader,
  DocxTextStyleMark,
  PageBreakExtension
} from './tiptap/ContractDocxExtensions';
import { ensureDocSectionContent } from '../../utils/contractUtils';
import { getAuthHeaders } from '../../utils/authHeaders';

interface ContractTemplatePreviewModalProps {
  template: ContractTemplate;
  onBack: () => void;
  onCreate: (templateId: string) => void;
}

const DEFAULT_PAGE_SETUP: ContractPageSetup = {
  marginTopMm: 20,
  marginBottomMm: 20,
  marginLeftMm: 20,
  marginRightMm: 20,
  fontFamily: 'serif',
  fontSizePt: 12,
  lineHeight: 1.4
};

function hasTemplateContent(tpl: ContractTemplate): boolean {
  return Boolean(tpl.contentJson && typeof tpl.contentJson === 'object' && Object.keys(tpl.contentJson).length > 0);
}

/**
 * Fullscreen read-only A4 preview modal for inspecting a published contract template before creating a record.
 */
export default function ContractTemplatePreviewModal({
  template,
  onBack,
  onCreate
}: ContractTemplatePreviewModalProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedPaginationRef = useRef<string>('');

  const [resolvedTemplate, setResolvedTemplate] = useState<ContractTemplate>(template);
  const [loading, setLoading] = useState<boolean>(() => !hasTemplateContent(template));
  const [hardBreakLayouts, setHardBreakLayouts] = useState<Record<number, HardPageBreakLayout>>({});
  const [docTick, setDocTick] = useState<number>(0);

  useEffect(() => {
    setResolvedTemplate(template);
    if (hasTemplateContent(template)) {
      setLoading(false);
      return;
    }

    let active = true;
    const fetchFullTemplate = async () => {
      try {
        setLoading(true);
        const res = await fetch(
          `/api/contracts/templates/${encodeURIComponent(template.templateId)}?version=${encodeURIComponent(template.version)}`,
          { headers: getAuthHeaders() }
        );
        if (!res.ok || !active) return;
        const full: ContractTemplate = await res.json();
        if (active && full) {
          setResolvedTemplate(full);
        }
      } catch {
        // Keep existing lightweight template metadata on network failure
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchFullTemplate();
    return () => {
      active = false;
    };
  }, [template]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ document: false }),
      ContractDocumentExtension,
      DocSectionExtension,
      Underline,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      DocxBlockAttributesExtension,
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

  const effectivePageSetup = useMemo<ContractPageSetup>(
    () => ({ ...DEFAULT_PAGE_SETUP, ...(resolvedTemplate.pageSetup || {}) }),
    [resolvedTemplate.pageSetup]
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed || !hasTemplateContent(resolvedTemplate)) return;
    const safeDoc = ensureDocSectionContent(resolvedTemplate.contentJson, effectivePageSetup);
    editor.commands.setContent(safeDoc);
    lastAppliedPaginationRef.current = '';
    setDocTick(t => t + 1);
  }, [editor, resolvedTemplate, effectivePageSetup]);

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
      const { spec, hardBreakLayouts: nextHard, signature } = computeDocumentPaginationSpec(editor, effectivePageSetup);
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
  }, [editor, loading, docTick, effectivePageSetup.marginTopMm, effectivePageSetup.marginBottomMm]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onBack]);

  const editorContextValue = useMemo(
    () => ({
      previewMode: false,
      highlightedChipKey: null,
      hardBreakLayouts,
      resolveChipPreview: (attrs: MergeChipAttrs) => ({ text: `[${attrs.label}]`, isMissing: false }),
      onChipClick: () => {}
    }),
    [hardBreakLayouts]
  );

  const baseEditorFont = effectivePageSetup.fontFamily === 'serif'
    ? "'Times New Roman', Times, Georgia, serif"
    : "'Be Vietnam Pro', Arial, sans-serif";
  const editorFontFamily = effectivePageSetup.defaultFontName
    ? `'${effectivePageSetup.defaultFontName}', ${baseEditorFont}`
    : baseEditorFont;

  const contentReady = hasTemplateContent(resolvedTemplate);

  return ReactDOM.createPortal(
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2600,
        background: 'var(--neutral-bg)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      {/* 52px Read-Only Preview Header */}
      <header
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
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0, flex: 1 }}>
          <button
            type="button"
            className="header-icon-btn"
            title="Back"
            aria-label="Back"
            onClick={onBack}
          >
            <ArrowLeft size={16} />
          </button>
          <span
            style={{
              fontSize: '0.76rem',
              fontWeight: 600,
              color: 'var(--text-muted)',
              fontFamily: 'monospace',
              flexShrink: 0
            }}
          >
            {resolvedTemplate.templateId}
          </span>
          <span
            style={{
              fontSize: '0.92rem',
              fontWeight: 600,
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {resolvedTemplate.name}
          </span>
          <span
            style={{
              fontSize: '0.76rem',
              fontWeight: 500,
              color: 'var(--text-muted)',
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0
            }}
          >
            {resolvedTemplate.version}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onCreate(resolvedTemplate.templateId)}
          style={{
            height: '32px',
            padding: '0 0.85rem',
            margin: 0,
            fontSize: '0.8rem',
            fontWeight: 600,
            borderRadius: '6px',
            flexShrink: 0
          }}
        >
          Create
        </button>
      </header>

      {/* Scrollable A4 / Landscape Canvas Body */}
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '1.75rem 1.25rem 3.5rem 1.25rem',
          minWidth: 0
        }}
      >
        {loading ? (
          <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
            Loading template...
          </div>
        ) : !contentReady ? (
          <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-muted)' }}>
            Empty template
          </div>
        ) : (
          <div
            ref={sheetRef}
            className="contract-canvas-stage contract-template-preview-stage"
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
            <style>{CONTRACT_CANVAS_CSS + '\n.contract-template-preview-stage [data-chip-id] { cursor: default !important; }'}</style>
            <ContractEditorContext.Provider value={editorContextValue}>
              <EditorContent editor={editor} />
            </ContractEditorContext.Provider>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
