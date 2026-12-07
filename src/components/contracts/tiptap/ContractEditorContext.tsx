import { createContext, useContext } from 'react';
import type { DateDisplayFormat, MergeFieldSource, TextTransformMode } from '../../../types';

export interface MergeChipAttrs {
  chipId: string;
  source: MergeFieldSource;
  slotId?: string;
  fieldKey: string;
  label: string;
  textTransform?: TextTransformMode;
  dateFormat?: DateDisplayFormat;
  originalText?: string;
}

export interface MergeChipMarks {
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export interface HardPageBreakLayout {
  remainingBottomPx: number;
  prevFooterHtml: string;
  nextHeaderHtml: string;
}

export interface ContractEditorContextValue {
  previewMode: boolean;
  interactiveFillMode?: boolean;
  cleanPreviewMode?: boolean;
  highlightedChipKey: string | null;
  hardBreakLayouts: Record<number, HardPageBreakLayout>;
  resolveChipPreview: (attrs: MergeChipAttrs) => { text: string; isMissing?: boolean };
  onChipClick: (attrs: MergeChipAttrs, getPos: () => number | undefined, rect: DOMRect, marks: MergeChipMarks) => void;
}

const DEFAULT_CTX: ContractEditorContextValue = {
  previewMode: false,
  interactiveFillMode: false,
  cleanPreviewMode: false,
  highlightedChipKey: null,
  hardBreakLayouts: {},
  resolveChipPreview: (attrs) => ({ text: `[${attrs.label}]`, isMissing: true }),
  onChipClick: () => {}
};

export const ContractEditorContext = createContext<ContractEditorContextValue>(DEFAULT_CTX);

export function useContractEditorContext() {
  return useContext(ContractEditorContext);
}
