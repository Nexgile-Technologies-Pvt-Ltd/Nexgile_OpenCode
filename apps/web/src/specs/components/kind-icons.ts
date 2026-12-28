/**
 * The symbols of the kinds of a finding as plain SVG, for the chips in the text of the editor, which React does not draw. They
 * are the lucide symbols of `KindChip`; `__tests__/pieces.test.tsx` holds the two equal.
 */
import type { FindingKind } from '@nexgile/platform-client'

/** What an SVG of 24 by 24 holds: each shape with its attributes. */
export const KIND_SHAPES: Record<FindingKind, ReadonlyArray<readonly [tag: string, attributes: Readonly<Record<string, string>>]>> = {
  contradicts: [
    ['path', { d: 'm15 9-6 6' }],
    ['path', { d: 'M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z' }],
    ['path', { d: 'm9 9 6 6' }],
  ],
  missing: [['path', { d: 'M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M21 19a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M9 21h1M14 3h1M14 21h1M3 9v1M21 9v1M3 14v1M21 14v1' }]],
  unclear: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01' }],
  ],
  twice: [
    ['rect', { width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' }],
    ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
  ],
  differs: [
    ['line', { x1: '5', x2: '19', y1: '9', y2: '9' }],
    ['line', { x1: '5', x2: '19', y1: '15', y2: '15' }],
    ['line', { x1: '19', x2: '5', y1: '5', y2: '19' }],
  ],
}

const SVG = 'http://www.w3.org/2000/svg'

export function kindIcon(kind: FindingKind, doc: Document = document): SVGElement {
  const svg = doc.createElementNS(SVG, 'svg')
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(name, value)
  for (const [tag, attributes] of KIND_SHAPES[kind]) {
    const shape = doc.createElementNS(SVG, tag)
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value)
    svg.appendChild(shape)
  }
  return svg
}
