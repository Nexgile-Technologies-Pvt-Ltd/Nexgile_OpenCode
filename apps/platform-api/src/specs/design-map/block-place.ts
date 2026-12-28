/**
 * MAP-1 and MAP-2: where a ```component block stands in the live text of a design document, and where a new one goes: at the end of the section
 * for its kind. "Update from the code" (from-code/propose.ts) and the forms of the map (change.ts) write with it.
 */
import type { DesignMapKind } from '@nexgile/platform-client'
import { blockSuggestionOf } from '@nexgile/spec-editor'
import { designBlockKindOf, parseDesignBlock } from '@nexgile/spec-model/design-blocks'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { designTemplateSections } from '@nexgile/spec-model/project-docs'
import type { BlockSuggestionPlace } from '../suggestions.ts'
import { nameKey } from './build.ts'

export type Doc = Parameters<BlockSuggestionPlace>[0]

const LANGUAGES: readonly SpecLanguage[] = ['en', 'de', 'fr']
const sections = (scope: 'overview' | 'service', at: number) => new Set(LANGUAGES.map((l) => designTemplateSections(scope, l)[at]!.toLowerCase()))
export const SERVICES = sections('overview', 1)
export const SECTIONS: Partial<Record<DesignMapKind, ReadonlySet<string>>> = { store: sections('overview', 2), outside: sections('overview', 3) }
export const DEPENDS_ON = sections('service', 3)

/** The end of the first section that is called like this, else of the document. */
export function endOf(doc: Doc, ...headings: Array<ReadonlySet<string> | undefined>): number {
  for (const names of headings) {
    if (names === undefined) continue
    let level = 0
    let end: number | null = null
    doc.forEach((node, offset) => {
      if (end !== null || node.type.name !== 'heading') return
      const depth = Number(node.attrs.level ?? 1)
      if (level === 0 && names.has(plainHeading(node.textContent).toLowerCase())) level = depth
      else if (level > 0 && depth <= level) end = offset
    })
    if (level > 0) return end ?? doc.content.size
  }
  return doc.content.size
}

/** The component blocks of the live document that are called like this, those that only wait to be there too. */
export function blocksCalled(doc: Doc, keys: ReadonlySet<string>): Array<{ from: number; to: number; source: string; waits: boolean }> {
  const out: ReturnType<typeof blocksCalled> = []
  doc.forEach((node, offset) => {
    if (typeof node.attrs.info !== 'string' || designBlockKindOf(node.attrs.info) !== 'component') return
    const source = node.textContent
    const read = parseDesignBlock('component', source)
    // a block with somebody's suggestion inside may not read just now: its first line still says its name
    const names = read.ok && read.block.kind === 'component' ? [read.block.name, read.block.title ?? null] : [/^name:\s*(.+)$/m.exec(source)?.[1] ?? null]
    if (names.some((n) => n !== null && keys.has(nameKey(n)))) out.push({ from: offset, to: offset + node.nodeSize, source, waits: blockSuggestionOf(node) !== null })
  })
  return out
}

export const fenced = (source: string) => `\`\`\`component\n${source}\n\`\`\``
