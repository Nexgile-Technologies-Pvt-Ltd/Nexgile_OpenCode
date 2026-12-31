/**
 * DGN-1: the text of an overview that a long run makes: the project's template with a ```component block for each part, at the end of the section for
 * its kind (as block-place.ts finds it in a live document). The hints and the sample diagram of our own template go where a block or the map says it;
 * whatever a template of the project says stays. Pure.
 */
import type { DesignMapKind } from '@nexgile/platform-client'
import { bodyOfMarkdown } from '@nexgile/spec-editor/front-matter'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { newDesignPageMarkdown } from '@nexgile/spec-model/design-pages'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { designTemplateSections, newDesignDocMarkdown } from '@nexgile/spec-model/project-docs'
import { SECTIONS, SERVICES } from './block-place.ts'

interface Section {
  /** The line of its heading, and how deep it is; null and 0 for what stands before the first. */
  heading: string | null
  depth: number
  body: string
}

/** The text at each of its headings; what looks like one inside a fence is none. */
function sectionsOf(markdown: string): Section[] {
  const out: Section[] = [{ heading: null, depth: 0, body: '' }]
  let fence: string | null = null
  for (const line of markdown.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (mark && fence === null) fence = mark[1]!
    else if (mark && fence !== null && mark[1]!.startsWith(fence) && mark[2]!.trim() === '') fence = null
    const heading = fence === null ? /^ {0,3}(#{1,6})[ \t]+\S/.exec(line) : null
    if (heading) out.push({ heading: line, depth: heading[1]!.length, body: '' })
    else out.at(-1)!.body += `${line}\n`
  }
  return out
}
const nameOf = (s: Section) => (s.heading === null ? '' : plainHeading(s.heading.replace(/^\s*#+\s*/, '')).toLowerCase())

const LANGUAGES: readonly SpecLanguage[] = ['en', 'de', 'fr']
/** What our templates say below each heading: a hint of what to write there, which nobody wrote. */
const HINTS = new Set(LANGUAGES.flatMap((language) => [newDesignDocMarkdown('overview', '-', { language }), newDesignPageMarkdown('overview', '-', language)].flatMap(sectionsOf).filter((s) => s.depth === 2).map((s) => `${nameOf(s)}\n${s.body.trim()}`)))
const DIAGRAMS = new Set(LANGUAGES.map((l) => designTemplateSections('overview', l)[4]!.toLowerCase()))

/** `start` with these blocks, each in the section for its kind. */
export function overviewWith(start: string, blocks: ReadonlyArray<{ kind: DesignMapKind; markdown: string }>): string {
  const body = bodyOfMarkdown(start)
  const front = start.slice(0, start.length - body.length)
  const isHint = (s: Section) => HINTS.has(`${nameOf(s)}\n${s.body.trim()}`)
  const sections = sectionsOf(body).filter((s) => !(DIAGRAMS.has(nameOf(s)) && isHint(s)))
  const added = new Map<Section, string[]>()
  const last = sections.at(-1)!
  for (const { kind, markdown } of blocks) {
    let to = last
    for (const names of [SECTIONS[kind], SERVICES]) {
      const at = names === undefined ? -1 : sections.findIndex((s) => s.heading !== null && names.has(nameOf(s)))
      if (at < 0) continue
      const next = sections.findIndex((s, i) => i > at && s.depth <= sections[at]!.depth)
      to = sections[(next < 0 ? sections.length : next) - 1]!
      break
    }
    added.set(to, [...(added.get(to) ?? []), markdown])
  }
  const text = sections.map((s) => {
    const own = added.get(s)
    const said = own !== undefined && isHint(s) ? '' : s.body.trim()
    return [s.heading, said, ...(own ?? [])].filter((x) => x !== null && x !== '').join('\n\n')
  })
  return `${front}${front !== '' && !front.endsWith('\n\n') ? '\n' : ''}${text.filter((t) => t !== '').join('\n\n')}\n`
}
