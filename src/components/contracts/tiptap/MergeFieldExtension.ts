import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import MergeFieldNodeView from './MergeFieldNodeView';

/**
 * Custom Tiptap inline atomic Node representing a contract merge placeholder chip.
 */
export const MergeFieldExtension = Node.create({
  name: 'mergeField',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      chipId: { default: '' },
      source: { default: 'field' },
      slotId: { default: '' },
      fieldKey: { default: '' },
      label: { default: 'Field' },
      textTransform: { default: 'normal' },
      dateFormat: { default: 'dd/mm/yyyy' },
      originalText: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-original-text') || '',
        renderHTML: (attrs: Record<string, any>) =>
          attrs.originalText ? { 'data-original-text': String(attrs.originalText) } : {}
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-merge-field]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-merge-field': 'true' }),
      `[${HTMLAttributes.label || HTMLAttributes.fieldKey || 'Field'}]`
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MergeFieldNodeView);
  }
});

export default MergeFieldExtension;
