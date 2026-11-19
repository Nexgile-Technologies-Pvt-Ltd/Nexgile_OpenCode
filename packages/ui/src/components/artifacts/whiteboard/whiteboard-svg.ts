/**
 * A whiteboard drawn as one standalone SVG: what PNG and SVG export write, and the gallery
 * thumbnail. Nodes, frames and edges from the same geometry the live board uses. Pure.
 */

import {
  edgeRoute,
  routeMidpoint,
  whiteboardBounds,
  type WhiteboardColor,
  type WhiteboardContent,
  type WhiteboardNode,
} from '@nexgile/shared/artifact-types/whiteboard'
import { escapeXml } from '../../canvas/canvas-svg'

export interface WhiteboardPalette {
  background: string
  text: string
  muted: string
  line: string
  frameFill: string
  frameStroke: string
  shapeFill: string
  shapeStroke: string
  sticky: Record<WhiteboardColor, string>
}

/** Sticky and board colours in light and dark (ART-12 sticky palette values). */
export const WHITEBOARD_PALETTES: Record<'light' | 'dark', WhiteboardPalette> = {
  light: {
    background: '#FAFAF9',
    text: '#1C1917',
    muted: '#57534E',
    line: '#57534E',
    frameFill: '#F5F5F4',
    frameStroke: '#D6D3D1',
    shapeFill: '#FFFFFF',
    shapeStroke: '#78716C',
    sticky: {
      yellow: '#FEF08A',
      orange: '#FED7AA',
      pink: '#FBCFE8',
      purple: '#E9D5FF',
      blue: '#BFDBFE',
      teal: '#99F6E4',
      green: '#BBF7D0',
      gray: '#E7E5E4',
    },
  },
  dark: {
    background: '#1C1917',
    text: '#FAFAF9',
    muted: '#A8A29E',
    line: '#A8A29E',
    frameFill: '#292524',
    frameStroke: '#44403C',
    shapeFill: '#292524',
    shapeStroke: '#A8A29E',
    sticky: {
      yellow: '#854D0E',
      orange: '#9A3412',
      pink: '#9D174D',
      purple: '#6B21A8',
      blue: '#1E40AF',
      teal: '#115E59',
      green: '#166534',
      gray: '#44403C',
    },
  },
}

export function nodeFill(node: WhiteboardNode, palette: WhiteboardPalette): string {
  if (node.kind === 'sticky') return palette.sticky[node.color ?? 'yellow']
  if (node.kind === 'frame') return node.color ? palette.sticky[node.color] : palette.frameFill
  if (node.kind === 'shape') return node.color ? palette.sticky[node.color] : palette.shapeFill
  return 'none'
}

function n(v: number): string {
  return String(Math.round(v * 100) / 100)
}

function textBlock(node: WhiteboardNode, palette: WhiteboardPalette, font: string): string {
  const frame = node.kind === 'frame'
  const pad = frame ? 12 : 10
  const size = frame ? 16 : node.kind === 'text' ? 18 : 15
  const box = frame ? { x: node.x, y: node.y, w: node.w, h: 32 } : { x: node.x, y: node.y, w: node.w, h: node.h }
  const align = node.kind === 'shape' ? 'center' : 'left'
  const valign = node.kind === 'shape' ? 'center' : 'flex-start'
  return `<foreignObject x="${n(box.x)}" y="${n(box.y)}" width="${n(Math.max(box.w, 1))}" height="${n(Math.max(box.h, 1))}"><div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:100%;height:100%;padding:${pad}px;display:flex;align-items:${valign};justify-content:${align === 'center' ? 'center' : 'flex-start'};text-align:${align};font-family:${font};font-size:${size}px;font-weight:${frame ? 600 : 400};line-height:1.3;color:${palette.text};overflow:hidden;overflow-wrap:break-word;white-space:pre-wrap">${escapeXml(node.text)}</div></foreignObject>`
}

/** The whole board as SVG, sized to its content plus `padding`. */
export function renderWhiteboardSvg(content: WhiteboardContent, palette: WhiteboardPalette = WHITEBOARD_PALETTES.light, padding = 40): { svg: string; width: number; height: number } {
  const b = whiteboardBounds(content, padding)
  const font = 'Inter, system-ui, sans-serif'
  const parts: string[] = []
  parts.push(`<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${palette.background}"/>`)
  parts.push(`<defs><marker id="wb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${palette.line}"/></marker></defs>`)
  const byId = new Map(content.nodes.map((node) => [node.id, node]))
  for (const node of content.nodes.filter((x) => x.kind === 'frame')) {
    parts.push(`<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" rx="12" fill="${nodeFill(node, palette)}" stroke="${palette.frameStroke}" stroke-width="1.5"/>`)
    parts.push(textBlock(node, palette, font))
  }
  for (const edge of content.edges) {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) continue
    const pts = edgeRoute(from, to)
    parts.push(`<polyline points="${pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' ')}" fill="none" stroke="${palette.line}" stroke-width="2" marker-end="url(#wb-arrow)"/>`)
    if (edge.label) {
      const mid = routeMidpoint(pts)
      parts.push(`<text x="${n(mid.x)}" y="${n(mid.y - 6)}" text-anchor="middle" font-family="${font}" font-size="13" fill="${palette.muted}" paint-order="stroke" stroke="${palette.background}" stroke-width="4">${escapeXml(edge.label)}</text>`)
    }
  }
  for (const node of content.nodes.filter((x) => x.kind !== 'frame')) {
    const fill = nodeFill(node, palette)
    if (node.kind === 'sticky') parts.push(`<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" rx="4" fill="${fill}"/>`)
    else if (node.kind === 'shape') {
      const shape = node.shape ?? 'roundRect'
      if (shape === 'ellipse') parts.push(`<ellipse cx="${n(node.x + node.w / 2)}" cy="${n(node.y + node.h / 2)}" rx="${n(node.w / 2)}" ry="${n(node.h / 2)}" fill="${fill}" stroke="${palette.shapeStroke}" stroke-width="1.5"/>`)
      else if (shape === 'diamond') parts.push(`<polygon points="${n(node.x + node.w / 2)},${n(node.y)} ${n(node.x + node.w)},${n(node.y + node.h / 2)} ${n(node.x + node.w / 2)},${n(node.y + node.h)} ${n(node.x)},${n(node.y + node.h / 2)}" fill="${fill}" stroke="${palette.shapeStroke}" stroke-width="1.5"/>`)
      else parts.push(`<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" rx="${shape === 'rect' ? 0 : 12}" fill="${fill}" stroke="${palette.shapeStroke}" stroke-width="1.5"/>`)
    }
    parts.push(textBlock(node, palette, font))
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n(b.w)}" height="${n(b.h)}" viewBox="${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)}">${parts.join('')}</svg>`
  return { svg, width: b.w, height: b.h }
}
