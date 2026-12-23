/**
 * Where a new requirement goes in a requirements document, and its blocks (GRN-9): the next free requirement ID, the place
 * after the last requirement, and the heading, the user story and the criteria in the document's language (LNG-3). The app
 * inserts it into the open document (**Insert requirement**), platform-api suggests one that the answers of people make
 * (SCP-6); both ask these functions, so it looks the same whoever writes it.
 */
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import { EARS_LANGUAGES, englishRequirementHeading, isTranslatedHeading, labelled, translatedHeadingSource, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { idPrefixFromName, isStableRequirementId, nextRequirementId, requirementHeadingText, requirementIdStyleOf, STABLE_REQUIREMENT_ID_SOURCE, type RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { serializeSpecDoc } from './codec.ts'
import { N } from './nodes.ts'

/**
 * A requirement heading as `parseRequirementsMd` reads one (`### Requirement 2: Sign in`, `## 2. Sign in`, and GRN-9's
 * `### REQ-CHK-002: Sign in`), with its ID.
 */
const REQUIREMENT_HEADING = new RegExp(
  `^(?:Requirement\\s+(\\d+(?:\\.\\d+)?)(?:\\s*[:.\\-–—]?\\s*.*)?|(\\d+(?:\\.\\d+)?)[.)]?\\s+.+|(?:Requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-]).*)$`,
  'i',
)
/** Whether a heading's text is Acceptance Criteria, in any language. */
export const isCriteriaHeading = (text: string) => /^acceptance criteria\s*$/i.test(text) || isTranslatedHeading('criteria', text)
/** The ID of a requirement heading's text (`2`, `REQ-CHK-002`), or null when it is not one. */
export function requirementIdOfHeading(text: string): string | null {
  if (isCriteriaHeading(text.trim())) return null
  const t = englishRequirementHeading(text.trim())
  const m = REQUIREMENT_HEADING.exec(t)
  if (!m) return null
  return m[1] ?? m[2] ?? m[3]!.toUpperCase()
}

/** What a requirements document's title starts with, before the feature's name, in any language. */
const DOCUMENT_TITLE = new RegExp(`^(?:requirements(?:\\s+document)?|${translatedHeadingSource('document')})\\s*:?\\s*`, 'iu')

/** LNG-3: the language of the open requirements document or bug report; `project`'s when it does not show one. */
export function languageOfDocument(doc: ProseMirrorNode, project: SpecLanguage = 'en'): SpecLanguage {
  return writingLanguageOf({ kind: 'requirements', markdown: serializeSpecDoc(doc) }, [], project)
}

/** The heading of requirement `id` in `language`. */
export function requirementHeading(id: string, title: string, language: SpecLanguage): string {
  if (language === 'en') return requirementHeadingText(id, title)
  return labelled(language, isStableRequirementId(id) ? id : `${EARS_LANGUAGES[language].headings.requirement.text} ${id}`, title)
}

export interface RequirementPlace {
  /** The new requirement's ID (`4`, `REQ-CHK-004`). */
  id: string
  style: RequirementIdStyle
  /** Whether the document's IDs chose the style; false: it has none, and the project's standard did. */
  fromDocument: boolean
  /** The level of the new requirement's heading (2 to 4). */
  level: number
  /** Where it is inserted (a position between top-level blocks). */
  insertAt: number
}

const headingLevel = (node: ProseMirrorNode) => (node.type.name === N.heading ? Number(node.attrs.level ?? 0) : 0)

/** The document's requirement IDs, in order. */
export function requirementIdsOf(doc: ProseMirrorNode): string[] {
  const ids: string[] = []
  doc.forEach((node) => {
    const level = headingLevel(node)
    const id = level >= 2 && level <= 4 ? requirementIdOfHeading(node.textContent) : null
    if (id !== null) ids.push(id)
  })
  return ids
}

/**
 * Where the next requirement goes and its ID; `standard` is the project's ID style, used when the document has no ID,
 * and `language` the document's, for a prefix made from its title.
 */
export function requirementPlace(doc: ProseMirrorNode, standard: RequirementIdStyle = 'numbered', language: SpecLanguage = 'en'): RequirementPlace {
  const blocks: Array<{ node: ProseMirrorNode; pos: number }> = []
  doc.forEach((node, offset) => blocks.push({ node, pos: offset }))
  const requirements: Array<{ index: number; level: number }> = []
  let section: { index: number; level: number } | null = null
  let title = ''
  blocks.forEach(({ node }, index) => {
    const level = headingLevel(node)
    if (level === 1 && !title) title = node.textContent.replace(DOCUMENT_TITLE, '').trim()
    if (level >= 2 && level <= 4 && requirementIdOfHeading(node.textContent) !== null) requirements.push({ index, level })
    else if (level > 0 && section === null && (/^requirements\s*$/i.test(node.textContent.trim()) || (level > 1 && isTranslatedHeading('requirements', node.textContent)))) section = { index, level }
  })
  const ids = requirementIdsOf(doc)
  const written = requirementIdStyleOf(ids)
  const style = written ?? standard
  const id = nextRequirementId(ids, { style, fallbackPrefix: idPrefixFromName(title, language) })
  const endOf = (from: { index: number; level: number }) => {
    for (let k = from.index + 1; k < blocks.length; k++) {
      const level = headingLevel(blocks[k]!.node)
      if (level > 0 && level <= from.level) return blocks[k]!.pos
    }
    return doc.content.size
  }
  const last = requirements[requirements.length - 1]
  const anchor = section as { index: number; level: number } | null
  if (last) return { id, style, fromDocument: written !== null, level: last.level, insertAt: endOf(last) }
  if (anchor) return { id, style, fromDocument: false, level: Math.min(4, Math.max(2, anchor.level + 1)), insertAt: endOf(anchor) }
  return { id, style, fromDocument: false, level: 2, insertAt: doc.content.size }
}

export interface RequirementText {
  title: string
  /** After its label; without one the requirement has none. */
  story?: string | undefined
  criteria: readonly string[]
}

/** The blocks of a requirement at `place`: plain text, whatever a person typed. */
export function requirementBlocks(schema: Schema, place: Pick<RequirementPlace, 'id' | 'level'>, language: SpecLanguage, text: RequirementText): ProseMirrorNode[] {
  const { headings } = EARS_LANGUAGES[language]
  const heading = (level: number, words: string) => schema.nodes[N.heading]!.create({ level }, schema.text(words))
  const paragraph = (...content: ProseMirrorNode[]) => schema.nodes[N.paragraph]!.create(null, content)
  const items = text.criteria.map((criterion, i) => schema.nodes[N.listItem]!.create({ number: i + 1 }, paragraph(schema.text(criterion))))
  return [
    heading(place.level, requirementHeading(place.id, text.title, language)),
    ...(text.story === undefined ? [] : [paragraph(schema.text(headings.userStory.text, [schema.marks[N.bold]!.create()]), schema.text(` ${text.story}`))]),
    heading(Math.min(6, place.level + 1), headings.criteria.text),
    schema.nodes[N.orderedList]!.create({ start: 1 }, items),
  ]
}
