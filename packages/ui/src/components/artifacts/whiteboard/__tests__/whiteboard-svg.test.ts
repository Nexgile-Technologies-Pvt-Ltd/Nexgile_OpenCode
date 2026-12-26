import { describe, expect, test } from 'bun:test'
import type { WhiteboardNode } from '@nexgile/shared/artifact-types/whiteboard'
import { renderWhiteboardSvg } from '../whiteboard-svg'

const node = (fields: Partial<WhiteboardNode>): WhiteboardNode => ({ id: 'n', kind: 'shape', x: 0, y: 0, w: 200, h: 80, text: 'HELD\nReserved', ...fields })
const style = (fields: Partial<WhiteboardNode>) => /<div [^>]*style="([^"]*)"/.exec(renderWhiteboardSvg({ nodes: [node(fields)], edges: [] }).svg)![1]!

describe('the words of an exported board (#1791)', () => {
  test('a shape too small for its words shows the first line, not the middle', () => {
    expect(style({})).toContain('align-items:safe center')
    expect(style({ kind: 'sticky' })).toContain('align-items:flex-start')
  })

  test('words stay inside an ellipse and a diamond', () => {
    expect(style({})).toContain('padding:10px 10px')
    expect(style({ shape: 'diamond' })).toContain('padding:10px 50px')
    expect(style({ shape: 'ellipse' })).toContain('padding:10px 29.29px')
    expect(style({ kind: 'frame', h: 300 })).toContain('padding:12px 12px')
  })
})
