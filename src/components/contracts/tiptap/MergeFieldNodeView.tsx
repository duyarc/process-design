import React from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { applyTextTransform } from '../../../utils/contractUtils';
import {
  useContractEditorContext,
  type MergeChipAttrs,
  type MergeChipMarks
} from './ContractEditorContext';

function getChipColors(source: string, isHighlighted: boolean) {
  if (source === 'master') {
    return {
      bg: isHighlighted ? 'rgba(79, 70, 229, 0.16)' : 'rgba(79, 70, 229, 0.08)',
      border: isHighlighted ? 'rgba(79, 70, 229, 0.55)' : 'rgba(79, 70, 229, 0.22)',
      color: '#312e81'
    };
  }
  if (source === 'auto_number' || source === 'auto_date' || source === 'formula' || source === 'currency_words') {
    return {
      bg: isHighlighted ? 'rgba(217, 119, 6, 0.18)' : 'rgba(217, 119, 6, 0.09)',
      border: isHighlighted ? 'rgba(217, 119, 6, 0.55)' : 'rgba(217, 119, 6, 0.24)',
      color: '#78350f'
    };
  }
  // manual field
  return {
    bg: isHighlighted ? 'rgba(13, 148, 136, 0.17)' : 'rgba(13, 148, 136, 0.08)',
    border: isHighlighted ? 'rgba(13, 148, 136, 0.55)' : 'rgba(13, 148, 136, 0.24)',
    color: '#115e59'
  };
}

/**
 * Inline Tiptap React NodeView for rendering contract merge chips or live resolved preview text.
 */
export default function MergeFieldNodeView({ node, getPos, selected }: NodeViewProps) {
  const ctx = useContractEditorContext();
  const [isHovered, setIsHovered] = React.useState(false);
  const attrs: MergeChipAttrs = {
    chipId: String(node.attrs.chipId || ''),
    source: node.attrs.source || 'field',
    slotId: node.attrs.slotId || undefined,
    fieldKey: String(node.attrs.fieldKey || ''),
    label: String(node.attrs.label || node.attrs.fieldKey || 'Field'),
    textTransform: node.attrs.textTransform || 'normal',
    dateFormat: node.attrs.dateFormat || 'dd/mm/yyyy'
  };

  const marks: MergeChipMarks = {
    bold: node.marks.some(m => m.type.name === 'bold'),
    italic: node.marks.some(m => m.type.name === 'italic'),
    underline: node.marks.some(m => m.type.name === 'underline')
  };
  const textStyleMark = node.marks.find(m => m.type.name === 'docxTextStyle');
  const fontSize = textStyleMark?.attrs?.fontSize || undefined;
  const fontFamily = textStyleMark?.attrs?.fontFamily || undefined;
  const textColor = textStyleMark?.attrs?.color || undefined;

  if (ctx.previewMode) {
    const resolved = ctx.resolveChipPreview(attrs);
    const chipMatchKey = `${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`;
    const isHighlighted = Boolean(
      ctx.highlightedChipKey &&
      (ctx.highlightedChipKey === chipMatchKey ||
        (attrs.chipId && ctx.highlightedChipKey === `chip:${attrs.chipId}`) ||
        (attrs.source === 'master' && attrs.slotId && ctx.highlightedChipKey === `slot:${attrs.slotId}`))
    );
    const isInteractive = Boolean(ctx.interactiveFillMode);
    const isClean = Boolean(ctx.cleanPreviewMode);
    const isComputed = attrs.source === 'formula' || attrs.source === 'currency_words';
    const fillState = isHighlighted
      ? 'active'
      : resolved.isMissing
        ? 'missing'
        : isComputed
          ? 'computed'
          : 'filled';

    let bg = 'transparent';
    let borderBottom: string | undefined;
    let color = resolved.isMissing ? '#b45309' : (textColor || 'inherit');
    let borderRadius: string | undefined;
    let padding: string | undefined;

    if (isClean) {
      color = textColor || 'inherit';
    } else if (isInteractive) {
      borderRadius = '2px';
      padding = isComputed && !isHighlighted ? '0 1px' : '0 2px';
      if (isHighlighted) {
        bg = 'rgba(15, 118, 110, 0.16)';
        borderBottom = '2px solid var(--primary)';
      } else if (resolved.isMissing) {
        bg = isHovered ? 'rgba(217, 119, 6, 0.18)' : 'rgba(217, 119, 6, 0.11)';
        borderBottom = isHovered ? '1.5px solid #d97706' : '1.5px dashed #d97706';
      } else if (isComputed) {
        bg = isHovered ? 'rgba(100, 116, 139, 0.09)' : 'transparent';
        borderBottom = '1px dotted rgba(100, 116, 139, 0.48)';
      } else {
        bg = isHovered ? 'rgba(15, 118, 110, 0.13)' : 'rgba(15, 118, 110, 0.06)';
        borderBottom = isHovered ? '1.5px solid var(--primary)' : '1.5px dotted rgba(15, 118, 110, 0.45)';
      }
    } else {
      bg = isHighlighted ? 'rgba(15, 118, 110, 0.14)' : resolved.isMissing ? 'rgba(217, 119, 6, 0.12)' : 'transparent';
      borderBottom = isHighlighted ? '1.5px solid var(--primary)' : resolved.isMissing ? '1px dashed #d97706' : undefined;
      borderRadius = isHighlighted || resolved.isMissing ? '2px' : undefined;
      padding = isHighlighted || resolved.isMissing ? '0 2px' : undefined;
    }

    return (
      <NodeViewWrapper
        as="span"
        className={isInteractive ? 'contract-fill-chip' : undefined}
        data-chip-id={attrs.chipId}
        data-field-key={chipMatchKey}
        data-slot-key={attrs.slotId ? `slot:${attrs.slotId}` : undefined}
        data-fill-state={isInteractive ? fillState : undefined}
        onMouseEnter={() => { if (isInteractive) setIsHovered(true); }}
        onMouseLeave={() => { if (isInteractive) setIsHovered(false); }}
        onClick={(e: React.MouseEvent<HTMLSpanElement>) => {
          if (isClean) return;
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          ctx.onChipClick(attrs, getPos, rect, marks);
        }}
        style={{
          display: 'inline',
          fontFamily: fontFamily || 'inherit',
          fontSize: fontSize || 'inherit',
          fontWeight: marks.bold ? 700 : 'inherit',
          fontStyle: marks.italic ? 'italic' : 'inherit',
          textDecoration: marks.underline ? 'underline' : 'inherit',
          background: bg,
          color,
          borderBottom,
          borderRadius,
          padding,
          boxDecorationBreak: isInteractive ? 'clone' : undefined,
          WebkitBoxDecorationBreak: isInteractive ? 'clone' : undefined,
          transition: isInteractive ? 'background 0.12s ease, border-color 0.12s ease' : undefined,
          cursor: isClean ? 'default' : 'pointer'
        }}
      >
        {resolved.text}
      </NodeViewWrapper>
    );
  }

  const chipMatchKey = `${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`;
  const isHighlighted = Boolean(
    selected ||
    (ctx.highlightedChipKey &&
      (ctx.highlightedChipKey === chipMatchKey ||
        (attrs.chipId && ctx.highlightedChipKey === `chip:${attrs.chipId}`) ||
        (attrs.source === 'master' && attrs.slotId && ctx.highlightedChipKey === `slot:${attrs.slotId}`)))
  );
  const colors = getChipColors(attrs.source, isHighlighted);

  const prefix =
    attrs.source === 'auto_number'
      ? '# '
      : attrs.source === 'formula'
        ? '= '
        : '';
  const displayLabel = applyTextTransform(attrs.label, attrs.textTransform);

  return (
    <NodeViewWrapper
      as="span"
      data-chip-id={attrs.chipId}
      data-field-key={chipMatchKey}
      data-slot-key={attrs.slotId ? `slot:${attrs.slotId}` : undefined}
      contentEditable={false}
      onClick={(e: React.MouseEvent<HTMLSpanElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        ctx.onChipClick(attrs, getPos, rect, marks);
      }}
      style={{
        display: 'inline',
        padding: '0 0.28em',
        margin: '0 1px',
        borderRadius: '3px',
        background: colors.bg,
        border: `1px solid ${colors.border}`,
        color: colors.color,
        fontFamily: fontFamily || 'inherit',
        fontSize: fontSize || 'inherit',
        lineHeight: 'inherit',
        fontWeight: marks.bold ? 700 : 'inherit',
        fontStyle: marks.italic ? 'italic' : 'inherit',
        textDecoration: marks.underline ? 'underline' : 'inherit',
        boxDecorationBreak: 'clone',
        WebkitBoxDecorationBreak: 'clone',
        cursor: 'pointer',
        userSelect: 'none',
        boxShadow: isHighlighted ? `0 0 0 2px ${colors.border}` : undefined
      }}
    >
      {prefix}{displayLabel}
    </NodeViewWrapper>
  );
}
