import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { X } from 'lucide-react';
import { useState } from 'react';
import { useContractEditorContext } from './ContractEditorContext';
import { sanitizeHeaderFooterHtml } from './ContractDocxExtensions';

/**
 * Renders a genuine physical Word page break with per-page footer & header bands inside sheet margins.
 */
export default function PageBreakNodeView({ deleteNode, selected, getPos }: NodeViewProps) {
  const ctx = useContractEditorContext();
  const [hovered, setHovered] = useState(false);
  const pos = typeof getPos === 'function' ? getPos() : undefined;
  const layout = typeof pos === 'number' ? ctx.hardBreakLayouts[pos] : undefined;
  const remainingBottomPx = Math.max(0, Math.round(layout?.remainingBottomPx ?? 0));
  const prevFooterHtml = sanitizeHeaderFooterHtml(layout?.prevFooterHtml || '');
  const nextHeaderHtml = sanitizeHeaderFooterHtml(layout?.nextHeaderHtml || '');

  return (
    <NodeViewWrapper
      as="div"
      className="contract-hard-page-break"
      data-page-break="true"
      contentEditable={false}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative',
        margin: '0 calc(-1 * var(--sec-pad-right, 20mm) - 1px) 0 calc(-1 * var(--sec-pad-left, 20mm) - 1px)',
        userSelect: 'none'
      }}
    >
      {/* End of previous sheet + footer margin */}
      <div
        style={{
          paddingTop: `${remainingBottomPx}px`,
          background: '#ffffff',
          borderLeft: '1px solid var(--neutral-border)',
          borderRight: '1px solid var(--neutral-border)',
          borderBottom: `1px solid ${selected ? 'var(--primary)' : '#cbd5e1'}`,
          borderBottomLeftRadius: '6px',
          borderBottomRightRadius: '6px',
          boxShadow: '0 3px 6px rgba(15, 23, 42, 0.06)'
        }}
      >
        <div
          className="contract-hf-band contract-hf-content"
          style={{
            minHeight: 'var(--sec-pad-bottom, 20mm)',
            padding: '4px var(--sec-pad-right, 20mm) var(--sec-footer-mm, 12.7mm) var(--sec-pad-left, 20mm)',
            boxSizing: 'border-box',
            fontSize: '9pt',
            color: '#374151',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            pointerEvents: 'none'
          }}
          {...(prevFooterHtml ? { dangerouslySetInnerHTML: { __html: prevFooterHtml } } : {})}
        />
      </div>

      {/* Grey workspace gap cleanly severing the two sheets */}
      <div
        style={{
          height: '22px',
          background: 'var(--neutral-bg)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative'
        }}
      >
        {!ctx.previewMode && (hovered || selected) && (
          <button
            type="button"
            title="Remove page break"
            aria-label="Remove page break"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              deleteNode();
            }}
            style={{
              position: 'absolute',
              right: '12px',
              width: '18px',
              height: '18px',
              borderRadius: '4px',
              border: '1px solid var(--neutral-border)',
              background: 'var(--neutral-card)',
              color: 'var(--text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
              margin: 0
            }}
          >
            <X size={11} />
          </button>
        )}
      </div>

      {/* Start of next sheet + header margin */}
      <div
        style={{
          background: '#ffffff',
          borderTop: `1px solid ${selected ? 'var(--primary)' : '#cbd5e1'}`,
          borderLeft: '1px solid var(--neutral-border)',
          borderRight: '1px solid var(--neutral-border)',
          borderTopLeftRadius: '6px',
          borderTopRightRadius: '6px',
          boxShadow: '0 -2px 4px rgba(15, 23, 42, 0.03)'
        }}
      >
        <div
          className="contract-hf-band contract-hf-content"
          style={{
            minHeight: 'var(--sec-pad-top, 20mm)',
            padding: 'var(--sec-header-mm, 12.7mm) var(--sec-pad-right, 20mm) 4px var(--sec-pad-left, 20mm)',
            boxSizing: 'border-box',
            fontSize: '9pt',
            color: '#374151',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-start',
            pointerEvents: 'none'
          }}
          {...(nextHeaderHtml ? { dangerouslySetInnerHTML: { __html: nextHeaderHtml } } : {})}
        />
      </div>
    </NodeViewWrapper>
  );
}
