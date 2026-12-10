const SVG_NS = 'http://www.w3.org/2000/svg';

type CustomDocKind = 'report' | 'contract';

function getCustomDocKind(elementId?: string): CustomDocKind | null {
  if (!elementId) return null;
  if (elementId.includes('_report_')) return 'report';
  if (elementId.includes('_contract_')) return 'contract';
  return null;
}

function createSvgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  return el;
}

function appendDocumentGlyph(gfx: SVGGElement, kind: CustomDocKind): void {
  const group = createSvgEl('g', {
    'pointer-events': 'none',
    stroke: '#334155',
    fill: 'none',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  });

  if (kind === 'report') {
    const bars: Array<[string, string, string]> = [
      ['12.5', '35', '30'],
      ['18', '35', '23'],
      ['23.5', '35', '26.5']
    ];
    bars.forEach(([x, y1, y2]) => {
      group.appendChild(createSvgEl('line', { x1: x, y1, x2: x, y2, 'stroke-width': '2' }));
    });
    group.appendChild(
      createSvgEl('line', { x1: '9.5', y1: '37', x2: '26.5', y2: '37', 'stroke-width': '1.2' })
    );
  } else {
    // 3B Signature Squiggle on crisp baseline
    group.appendChild(
      createSvgEl('path', {
        d: 'M 11,31 C 12.8,24 15.2,24 15.8,30.5 C 16.4,34 18.4,26.5 20.2,28.5 C 21.5,30 22.8,28.5 24.5,29.5',
        'stroke-width': '1.4'
      })
    );
    group.appendChild(
      createSvgEl('line', { x1: '10.5', y1: '35', x2: '25.5', y2: '35', 'stroke-width': '1.4' })
    );
  }

  gfx.appendChild(group);
}

/**
 * Custom bpmn-js renderer plugin adding monochrome 14x14px semantic glyphs inside
 * BPMN 2.0 DataObjectReference shapes for Report (3-bar chart) and Contract (3B signature squiggle).
 */
function CustomDocumentRenderer(eventBus: any, bpmnRenderer: any) {
  eventBus.on('render.shape', 1500, (_evt: unknown, context: any) => {
    const element = context?.element;
    const gfx = context?.gfx as SVGGElement | undefined;
    if (!element || !gfx || element.labelTarget) return undefined;
    if (element.type !== 'bpmn:DataObjectReference') return undefined;

    const kind = getCustomDocKind(element.id);
    if (!kind) return undefined;

    const shape = bpmnRenderer.drawShape(gfx, element, context.attrs);
    appendDocumentGlyph(gfx, kind);
    return shape;
  });
}

(CustomDocumentRenderer as any).$inject = ['eventBus', 'bpmnRenderer'];

export const customDocumentRendererModule = {
  __init__: ['customDocumentRenderer'],
  customDocumentRenderer: ['type', CustomDocumentRenderer]
};
