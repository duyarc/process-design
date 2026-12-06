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

  if (ctx.previewMode) {
    const resolved = ctx.resolveChipPreview(attrs);
    const chipMatchKey = `${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`;
    const isHighlighted = Boolean(
      ctx.highlightedChipKey &&
      (ctx.highlightedChipKey === chipMatchKey ||
        (attrs.source === 'master' && attrs.slotId && ctx.highlightedChipKey === `slot:${attrs.slotId}`))
    );
    return (
      <NodeViewWrapper
        as="span"
        data-chip-id={attrs.chipId}
        data-field-key={chipMatchKey}
        data-slot-key={attrs.slotId ? `slot:${attrs.slotId}` : undefined}
        onClick={(e: React.MouseEvent<HTMLSpanElement>) => {
          const rect = e.currentTarget.getBoundingClientRect();
          ctx.onChipClick(attrs, getPos, rect, marks);
        }}
        style={{
          display: 'inline',
          fontWeight: marks.bold ? 700 : 'inherit',
          fontStyle: marks.italic ? 'italic' : 'inherit',
          textDecoration: marks.underline ? 'underline' : 'inherit',
          background: isHighlighted
            ? 'rgba(15, 118, 110, 0.14)'
            : resolved.isMissing
              ? 'rgba(217, 119, 6, 0.12)'
              : 'transparent',
          color: resolved.isMissing ? '#b45309' : 'inherit',
          borderBottom: isHighlighted
            ? '1.5px solid var(--primary)'
            : resolved.isMissing
              ? '1px dashed #d97706'
              : undefined,
          borderRadius: isHighlighted || resolved.isMissing ? '2px' : undefined,
          padding: isHighlighted || resolved.isMissing ? '0 2px' : undefined,
          cursor: 'pointer'
        }}
      >
        {resolved.text}
      </NodeViewWrapper>
    );
  }

  const chipMatchKey = `${attrs.source}:${attrs.slotId || ''}:${attrs.fieldKey}`;
  const isHighlighted = Boolean(selected || (ctx.highlightedChipKey && ctx.highlightedChipKey === chipMatchKey));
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
        fontFamily: 'inherit',
        fontSize: 'inherit',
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
