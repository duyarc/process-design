import { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import type { Editor } from '@tiptap/core';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import {
  CONTRACT_FONT_OPTIONS,
  CONTRACT_FONT_SIZE_OPTIONS,
  applySelectionDocxTextStyle,
  getSelectionTextStyleState,
  markSelectionBlocksStyleModified
} from './tiptap/ContractDocxExtensions';

interface TextFormatBubbleProps {
  editor: Editor;
  rect: { top: number; left: number; bottom: number; right: number };
  hasPlainText: boolean;
  defaultFontLabel: string;
  defaultFontSizePt: number;
  onMarkField: () => void;
}

type OpenMenuKind = 'font' | 'size';

interface SubPopoverState {
  kind: OpenMenuKind;
  top?: number;
  bottom?: number;
  left: number;
}

/**
 * Floating dark selection toolbar providing 1-click Mark Field plus curated Word font family,
 * point size, and inline B/I/U controls for plain text runs and merge chips.
 */
export default function TextFormatBubble({
  editor,
  rect,
  hasPlainText,
  defaultFontLabel,
  defaultFontSizePt,
  onMarkField
}: TextFormatBubbleProps) {
  const bubbleRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const fontTriggerRef = useRef<HTMLButtonElement>(null);
  const sizeTriggerRef = useRef<HTMLButtonElement>(null);

  const [subPopover, setSubPopover] = useState<SubPopoverState | null>(null);
  const [, setSyncTick] = useState(0);

  const triggerSync = useCallback(() => {
    setSyncTick(t => t + 1);
  }, []);

  useEffect(() => {
    editor.on('transaction', triggerSync);
    editor.on('selectionUpdate', triggerSync);
    return () => {
      editor.off('transaction', triggerSync);
      editor.off('selectionUpdate', triggerSync);
    };
  }, [editor, triggerSync]);

  // Close open font/size dropdown when selection range changes significantly
  useEffect(() => {
    setSubPopover(null);
  }, [rect.top, rect.left]);

  useEffect(() => {
    if (!subPopover) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (bubbleRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setSubPopover(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSubPopover(null);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [subPopover]);

  const toggleSubPopover = (kind: OpenMenuKind) => {
    if (subPopover?.kind === kind) {
      setSubPopover(null);
      return;
    }
    const triggerEl = kind === 'font' ? fontTriggerRef.current : sizeTriggerRef.current;
    if (!triggerEl) return;
    const tr = triggerEl.getBoundingClientRect();
    const popWidth = kind === 'font' ? 172 : 110;
    const popHeight = kind === 'font' ? 96 : 248;
    const openUpward = window.innerHeight - tr.bottom < popHeight && tr.top > popHeight;
    setSubPopover({
      kind,
      top: openUpward ? undefined : tr.bottom + 6,
      bottom: openUpward ? window.innerHeight - tr.top + 6 : undefined,
      left: Math.max(12, Math.min(tr.left, window.innerWidth - popWidth - 12))
    });
  };

  const styleState = getSelectionTextStyleState(editor);
  const isBold = editor.isActive('bold');
  const isItalic = editor.isActive('italic');
  const isUnderline = editor.isActive('underline');

  const effectiveFont =
    styleState.fontFamily === 'mixed'
      ? 'mixed'
      : styleState.fontFamily || defaultFontLabel;
  const effectiveSizePt =
    styleState.fontSizePt === 'mixed'
      ? 'mixed'
      : styleState.fontSizePt ?? defaultFontSizePt;
  const fontDisplayLabel = effectiveFont === 'mixed' ? 'Mixed' : effectiveFont;
  const sizeDisplayLabel = effectiveSizePt === 'mixed' ? '—' : String(effectiveSizePt);

  const estimatedWidth = hasPlainText ? 344 : 232;
  const placeBelow = rect.top < 56;
  const top = placeBelow ? rect.bottom + 8 : Math.max(10, rect.top - 44);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - estimatedWidth - 12));

  return (
    <>
      {ReactDOM.createPortal(
        <div
          ref={bubbleRef}
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: 'fixed',
            top: `${top}px`,
            left: `${left}px`,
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
          {hasPlainText && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSubPopover(null);
                  onMarkField();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  background: 'var(--primary)',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '0.32rem 0.65rem',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  margin: 0,
                  whiteSpace: 'nowrap'
                }}
              >
                <Sparkles size={13} />
                <span>Mark Field</span>
              </button>

              <div style={{ width: '1px', height: '18px', background: 'rgba(255,255,255,0.18)', margin: '0 3px' }} />
            </>
          )}

          <button
            ref={fontTriggerRef}
            type="button"
            title="Font"
            aria-label="Font family"
            aria-expanded={subPopover?.kind === 'font'}
            aria-haspopup="listbox"
            onClick={() => toggleSubPopover('font')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.25rem',
              height: '28px',
              maxWidth: '124px',
              padding: '0 0.45rem',
              borderRadius: '5px',
              border: 'none',
              background: subPopover?.kind === 'font' ? 'rgba(255,255,255,0.2)' : 'transparent',
              color: '#ffffff',
              fontSize: '0.76rem',
              fontWeight: 500,
              cursor: 'pointer',
              margin: 0
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
              {fontDisplayLabel}
            </span>
            <ChevronDown size={11} style={{ flexShrink: 0, opacity: 0.75 }} />
          </button>

          <div style={{ width: '1px', height: '16px', background: 'rgba(255,255,255,0.16)', margin: '0 2px' }} />

          <button
            ref={sizeTriggerRef}
            type="button"
            title="Size (pt)"
            aria-label="Font size"
            aria-expanded={subPopover?.kind === 'size'}
            aria-haspopup="listbox"
            onClick={() => toggleSubPopover('size')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.2rem',
              height: '28px',
              padding: '0 0.4rem',
              borderRadius: '5px',
              border: 'none',
              background: subPopover?.kind === 'size' ? 'rgba(255,255,255,0.2)' : 'transparent',
              color: '#ffffff',
              fontSize: '0.76rem',
              fontWeight: 500,
              fontVariantNumeric: 'tabular-nums',
              cursor: 'pointer',
              margin: 0
            }}
          >
            <span>{sizeDisplayLabel}</span>
            <ChevronDown size={11} style={{ flexShrink: 0, opacity: 0.75 }} />
          </button>

          <div style={{ width: '1px', height: '16px', background: 'rgba(255,255,255,0.16)', margin: '0 2px' }} />

          <button
            type="button"
            title="Bold"
            aria-label="Bold"
            aria-pressed={isBold}
            onClick={() => {
              editor.chain().focus().toggleBold().run();
              markSelectionBlocksStyleModified(editor);
            }}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '5px',
              border: 'none',
              background: isBold ? 'rgba(255,255,255,0.22)' : 'transparent',
              color: '#fff',
              fontWeight: 700,
              fontSize: '0.8rem',
              cursor: 'pointer',
              margin: 0,
              padding: 0
            }}
          >
            B
          </button>
          <button
            type="button"
            title="Italic"
            aria-label="Italic"
            aria-pressed={isItalic}
            onClick={() => {
              editor.chain().focus().toggleItalic().run();
              markSelectionBlocksStyleModified(editor);
            }}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '5px',
              border: 'none',
              background: isItalic ? 'rgba(255,255,255,0.22)' : 'transparent',
              color: '#fff',
              fontStyle: 'italic',
              fontFamily: 'serif',
              fontSize: '0.85rem',
              cursor: 'pointer',
              margin: 0,
              padding: 0
            }}
          >
            I
          </button>
          <button
            type="button"
            title="Underline"
            aria-label="Underline"
            aria-pressed={isUnderline}
            onClick={() => {
              editor.chain().focus().toggleUnderline().run();
              markSelectionBlocksStyleModified(editor);
            }}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '5px',
              border: 'none',
              background: isUnderline ? 'rgba(255,255,255,0.22)' : 'transparent',
              color: '#fff',
              textDecoration: 'underline',
              fontSize: '0.8rem',
              cursor: 'pointer',
              margin: 0,
              padding: 0
            }}
          >
            U
          </button>
        </div>,
        document.body
      )}

      {subPopover && ReactDOM.createPortal(
        <div
          ref={popoverRef}
          role="listbox"
          aria-label={subPopover.kind === 'font' ? 'Select font family' : 'Select font size'}
          onMouseDown={(e) => e.preventDefault()}
          className="dashboard-toolbar-filter-popover"
          style={{
            position: 'fixed',
            top: subPopover.top !== undefined ? `${subPopover.top}px` : undefined,
            bottom: subPopover.bottom !== undefined ? `${subPopover.bottom}px` : undefined,
            left: `${subPopover.left}px`,
            minWidth: subPopover.kind === 'font' ? '172px' : '110px',
            zIndex: 9998
          }}
        >
          {subPopover.kind === 'font' ? (
            <>
              {CONTRACT_FONT_OPTIONS.map(opt => {
                const isSelected =
                  typeof effectiveFont === 'string' &&
                  effectiveFont !== 'mixed' &&
                  effectiveFont.toLowerCase() === opt.value.toLowerCase();
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                    onClick={() => {
                      applySelectionDocxTextStyle(editor, { fontFamily: opt.cssStack });
                      setSubPopover(null);
                    }}
                  >
                    {isSelected ? (
                      <Check size={13} style={{ flexShrink: 0 }} />
                    ) : (
                      <span style={{ width: '13px', flexShrink: 0 }} />
                    )}
                    <span style={{ fontFamily: opt.cssStack }}>{opt.label}</span>
                  </button>
                );
              })}
            </>
          ) : (
            <>
              {CONTRACT_FONT_SIZE_OPTIONS.map(pt => {
                const isSelected =
                  typeof effectiveSizePt === 'number' && Math.abs(effectiveSizePt - pt) < 0.05;
                return (
                  <button
                    key={pt}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                    onClick={() => {
                      applySelectionDocxTextStyle(editor, { fontSize: `${pt}pt` });
                      setSubPopover(null);
                    }}
                  >
                    {isSelected ? (
                      <Check size={13} style={{ flexShrink: 0 }} />
                    ) : (
                      <span style={{ width: '13px', flexShrink: 0 }} />
                    )}
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{pt} pt</span>
                  </button>
                );
              })}
            </>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
