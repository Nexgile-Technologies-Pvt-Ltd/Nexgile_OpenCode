/**
 * SCP-5: where the answers of **Choose quality targets** go in a document, and their Markdown: the requirement named
 * "Quality targets" with its kind of system, one criterion for each target (its note under it) and the list of what is
 * not relevant. The app inserts it into the open document, platform-api makes a suggestion of it for the agent; both
 * ask this one function, so the section looks the same whoever writes it.
 *
 * - A document without the section gets one after its last requirement (a product document: at its end), under the next
 *   free requirement ID, in the document's own form of IDs and its language.
 * - A document that has it gets the new criteria after the ones it has, with the next free numbers, and the new
 *   "Not relevant" lines after its own. Nothing that stands there is changed or numbered anew.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EARS_LANGUAGES, isTranslatedHeading, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { formatQualityNote, isNotRelevantHeading, isQualityTitle, oneLine, QUALITY_WORDS, readQualityNote } from '@nexgile/spec-model/quality-note'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { criterionIdFor, idPrefixFromName, nextRequirementId, parseStableCriterionId, requirementHeadingText, requirementIdStyleOf, type RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { serializeSpecDoc } from './codec.ts'
import type { SpecDocumentKind } from './kinds.ts'
import { N } from './nodes.ts'

/** The kinds of document that can hold quality targets: a spec's requirements and a product document (the constraints). */
export type QualityDocumentKind = Extract<SpecDocumentKind, 'requirements' | 'product'>

export interface QualitySectionInput {
  /** The language the document is written in. */
  language: SpecLanguage
  /** How a requirements document without any requirement names them (the project's writing standard). */
  idStyle?: RequirementIdStyle
  /** The kind of system, as the document says it (`Web shop`); written only when the section does not name one. */
  system: string | null
  targets: ReadonlyArray<{ text: string; name: string; measuredBy?: string | null }>
  notRelevant: ReadonlyArray<{ name: string; reason: string }>
}

/** Markdown of whole blocks and the position between two top-level blocks where they go. */
export interface QualityPlace {
  /** The whole section, or what is added to one that is there. */
  part: 'section' | 'system' | 'targets' | 'reasons'
  at: number
  markdown: string
}

export type QualitySection =
  | { places: QualityPlace[]; requirementId: string; criterionIds: string[] }
  /** A suggestion with the section, or with targets for it, waits for a decision: a second one would take the same IDs. */
  | { pending: true }

/** The prefix of the requirement in a product document, which has no requirements of its own to take one from. */
const PRODUCT_PREFIX = 'QT'

const headingLevel = (node: ProseMirrorNode) => (node.type.name === N.heading ? Number(node.attrs.level ?? 0) : 0)
const isPendingInsert = (node: ProseMirrorNode) => typeof node.attrs.suggestion === 'string' && node.attrs.suggestion.startsWith('insert:')
const isRequirementsHeading = (node: ProseMirrorNode) => headingLevel(node) > 1 && (/^requirements\s*$/i.test(node.textContent.trim()) || isTranslatedHeading('requirements', node.textContent))
const isCriteriaHeading = (text: string) => /^acceptance\s+criteria\b/i.test(text.trim()) || isTranslatedHeading('criteria', text)

/** The title of a requirement's heading, read with its ID (`7: Quality targets`, `REQ-QT-001: Quality targets`). */
export function requirementOfHeading(node: ProseMirrorNode): { id: string; title: string } | null {
  const level = headingLevel(node)
  if (level < 2 || level > 4) return null
  const r = parseRequirementsMd(`${'#'.repeat(level)} ${oneLine(node.textContent)}`).requirements[0]
  return r ? { id: r.id, title: r.title } : null
}

/** The name in a document's title (`Requirements Document: Checkout` → `Checkout`), for the prefix of its first ID. */
function documentName(blocks: readonly Block[]): string {
  const title = blocks.find(({ node }) => headingLevel(node) === 1)?.node.textContent ?? ''
  return title.replace(/^[^:]*:\s*/, '').trim()
}

/** Whether one of the node's lines is a target's note: a `_Key: value_` line of a list, or a paragraph in italics. */
function holdsTarget(node: ProseMirrorNode): boolean {
  let found = false
  node.descendants((child) => {
    if (child.type.name === N.specMetaLine) found ||= readQualityNote(`_${String(child.attrs.key)}: ${String(child.attrs.value)}_`) !== undefined
    else if (child.type.name === N.paragraph) found ||= readQualityNote(`_${child.textContent}_`) !== undefined
    return !found
  })
  return found
}

/** What waits for a decision in the document: a suggestion that adds the section, one with more targets, or none. */
export function qualitySectionPending(doc: ProseMirrorNode): 'section' | 'targets' | null {
  let pending: 'section' | 'targets' | null = null
  doc.forEach((node) => {
    if (pending === 'section' || !isPendingInsert(node)) return
    if (headingLevel(node) > 0 && isQualityTitle(requirementOfHeading(node)?.title ?? '')) pending = 'section'
    else if (pending === null && holdsTarget(node)) pending = 'targets'
  })
  return pending
}

interface Block {
  node: ProseMirrorNode
  pos: number
  end: number
}

/** The index after the last block of the section that starts at `start`: the next heading of its level or above. */
function sectionEnd(blocks: readonly Block[], start: number): number {
  const level = headingLevel(blocks[start]!.node)
  const next = blocks.findIndex(({ node }, k) => k > start && headingLevel(node) > 0 && headingLevel(node) <= level)
  return next === -1 ? blocks.length : next
}

/** The index after the text right under a heading: the next heading of any level. */
function partEnd(blocks: readonly Block[], heading: number, end: number): number {
  let k = heading + 1
  while (k < end && headingLevel(blocks[k]!.node) === 0) k++
  return k
}

/** The blocks to add for `input`, or that a suggestion with the section waits. */
export function qualitySection(doc: ProseMirrorNode, kind: QualityDocumentKind, input: QualitySectionInput): QualitySection {
  const waiting = qualitySectionPending(doc)
  if (waiting === 'section' || (waiting === 'targets' && input.targets.length > 0)) return { pending: true }
  const { language } = input
  const words = QUALITY_WORDS[language]
  const { headings: names, beforeColon } = EARS_LANGUAGES[language]
  const blocks: Block[] = []
  doc.forEach((node, offset) => {
    if (!isPendingInsert(node)) blocks.push({ node, pos: offset, end: offset + node.nodeSize })
  })
  const requirements = blocks.map(({ node }) => requirementOfHeading(node))
  const own = requirements.findIndex((r) => r !== null && isQualityTitle(r.title))

  const criteria = (from: number) =>
    input.targets
      .map((t, i) => {
        const number = `${from + i}. `
        return `${number}${oneLine(t.text)}\n\n${' '.repeat(number.length)}${formatQualityNote({ name: t.name, ...(t.measuredBy ? { measuredBy: t.measuredBy } : {}) }, language)}`
      })
      .join('\n\n')
  const reasons = input.notRelevant.map((n) => `- **${oneLine(n.name)}${beforeColon}:** ${oneLine(n.reason)}`).join('\n')
  const system = input.system ? `**${words.system}${beforeColon}:** ${oneLine(input.system)}` : null
  const made = (requirementId: string, from: number, places: QualityPlace[]) => ({ places, requirementId, criterionIds: input.targets.map((_, i) => criterionIdFor(requirementId, from + i)) })

  if (own === -1) {
    const ids = requirements.flatMap((r) => (r ? [r.id] : []))
    const last = kind === 'requirements' ? requirements.findLastIndex((r) => r !== null) : -1
    const section = kind === 'requirements' ? blocks.findIndex(({ node }) => isRequirementsHeading(node)) : -1
    const level = last !== -1 ? headingLevel(blocks[last]!.node) : section !== -1 ? Math.min(4, headingLevel(blocks[section]!.node) + 1) : 2
    const requirementId =
      kind === 'product'
        ? nextRequirementId(ids, { style: 'stable', prefix: PRODUCT_PREFIX })
        : nextRequirementId(ids, { style: requirementIdStyleOf(ids) ?? input.idStyle ?? 'numbered', fallbackPrefix: idPrefixFromName(documentName(blocks), language) })
    const sub = '#'.repeat(level + 1)
    const parts = [`${'#'.repeat(level)} ${requirementHeadingText(requirementId, words.title, language)}`]
    // (a product document's rules have no user stories)
    if (kind === 'requirements') parts.push(`**${names.userStory.text}** ${words.story}`)
    if (system) parts.push(system)
    if (input.targets.length > 0) parts.push(`${sub} ${names.criteria.text}`, criteria(1))
    if (reasons) parts.push(`${sub} ${words.notRelevant}`, reasons)
    const after = last !== -1 ? sectionEnd(blocks, last) : section !== -1 ? sectionEnd(blocks, section) : blocks.length
    return made(requirementId, 1, [{ part: 'section', at: after === blocks.length ? doc.content.size : blocks[after]!.pos, markdown: `${parts.join('\n\n')}\n` }])
  }

  const { id: requirementId } = requirements[own]!
  const end = sectionEnd(blocks, own)
  const sub = '#'.repeat(Math.min(6, headingLevel(blocks[own]!.node) + 1))
  const headingOf = (is: (text: string) => boolean) => blocks.findIndex(({ node }, k) => k > own && k < end && headingLevel(node) > 0 && is(node.textContent))
  const criteriaAt = headingOf(isCriteriaHeading)
  const notRelevantAt = headingOf(isNotRelevantHeading)
  const places: QualityPlace[] = []
  const markdown = serializeSpecDoc(doc)
  // the numbers written in it: an ID never changes and never comes back
  const written = parseRequirementsMd(markdown, { language }).requirements.find((r) => isQualityTitle(r.title))?.criteria ?? []
  const from = Math.max(0, ...written.map((c) => parseStableCriterionId(c.id)?.item ?? Number(c.id.split('.').at(-1)))) + 1
  if (system && qualityTargetsOf(markdown, { language }).system === null) places.push({ part: 'system', at: blocks[partEnd(blocks, own, end) - 1]!.end, markdown: `${system}\n` })
  if (input.targets.length > 0) {
    if (criteriaAt !== -1) places.push({ part: 'targets', at: blocks[partEnd(blocks, criteriaAt, end) - 1]!.end, markdown: `${criteria(from)}\n` })
    else places.push({ part: 'targets', at: notRelevantAt === -1 ? blocks[end - 1]!.end : blocks[notRelevantAt]!.pos, markdown: `${sub} ${names.criteria.text}\n\n${criteria(from)}\n` })
  }
  if (reasons) {
    if (notRelevantAt !== -1) places.push({ part: 'reasons', at: blocks[partEnd(blocks, notRelevantAt, end) - 1]!.end, markdown: `${reasons}\n` })
    else places.push({ part: 'reasons', at: blocks[end - 1]!.end, markdown: `${sub} ${words.notRelevant}\n\n${reasons}\n` })
  }
  return made(requirementId, from, places)
}
