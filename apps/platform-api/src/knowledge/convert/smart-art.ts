/**
 * The words of a SmartArt graphic (DRD-7) as a list: its data part holds the boxes as points, and which box belongs to
 * which as connections. Boxes stand in the graphic's order, those that belong to another one below it.
 */
import { bodyLine, escapeHtml, listHtml, type Item } from './pptx-text.ts'
import { attribute, child, children, type XmlElement } from './xml.ts'

export function smartArtHtml(data: XmlElement | null): string {
  const points = children(child(data, 'ptLst'))
  const words = new Map(points.filter((p) => ['', 'node', 'asst'].includes(attribute(p, 'type'))).map((p) => [attribute(p, 'modelId'), bodyLine(child(p, 't'))]))
  const below = new Map<string, Array<{ id: string; place: number }>>()
  for (const link of children(child(data, 'cxnLst'))) {
    if (!['', 'parOf'].includes(attribute(link, 'type'))) continue
    const above = attribute(link, 'srcId')
    below.set(above, [...(below.get(above) ?? []), { id: attribute(link, 'destId'), place: Number(attribute(link, 'srcOrd')) || 0 }])
  }
  const items: Item[] = []
  const seen = new Set<string>()
  const root = points.find((p) => attribute(p, 'type') === 'doc')
  const open = [{ id: attribute(root, 'modelId'), level: -1 }]
  for (let at = open.pop(); at; at = open.pop()) {
    if (seen.has(at.id)) continue
    seen.add(at.id)
    const text = words.get(at.id)
    if (text) items.push({ level: at.level, number: null, html: escapeHtml(text) })
    const level = at.level + 1
    open.push(...(below.get(at.id) ?? []).sort((a, b) => b.place - a.place).map(({ id }) => ({ id, level })))
  }
  return listHtml(items)
}
