/**
 * SGN-6: how the text of a shared requirement gets into a document, and how a newer version of it does. Pure: the live
 * document's transaction is the caller's.
 *
 * - `newRequirementAt`: where a requirement that comes into a document goes, and the ID it gets there: after the last
 *   requirement, with the next free number in the document's own form of IDs, as **Insert requirement** does.
 * - `mergedText`: what a place of use says once it takes over a newer version. Only what the publishing side changed
 *   between the two versions is changed: words that the place added stay. Null when the place reworded the same lines, and
 *   then the caller proposes the new version's words for the whole requirement.
 * - `writeRequirement`: the difference between a requirement as it stands and as it should be, as the marks of one
 *   suggestion: a changed word as that word (`12` struck through, `14` beside it), a changed paragraph as a whole.
 */
import { N, parseSpecMarkdown, proposeBlockSuggestion, type SpecDocumentKind } from '@nexgile/spec-editor'
import { proposeBlocksChange } from '@nexgile/spec-editor/block-changes'
import { isTranslatedHeading, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { idPrefixFromName, nextRequirementId, requirementIdStyleOf, type RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { alignKeys, blockKey, diffBlocks, liveBlocks, textBlocks, type LiveBlock, type LiveDoc } from '../agent-jobs/block-diff.ts'
import type { SuggestionWriter } from '../suggestions.ts'

type Tr = Parameters<SuggestionWriter>[0]

const levelOf = (node: LiveBlock['node']) => (node.type.name === N.heading ? Number(node.attrs.level ?? 0) : 0)

/** The ID a heading gives a requirement, or null for any other block. */
function requirementOf({ node, key }: LiveBlock): string | null {
  if (key === null || levelOf(node) < 2) return null
  const [place] = sourceAnchorsOf(key, 'requirements')
  return place?.kind === 'requirement' ? place.id : null
}

/** The blocks of the text itself: not those that wait as somebody's suggestion. */
const written = (doc: LiveDoc) => liveBlocks(doc).filter((b) => b.key !== null)

/** Where the section of the heading at `index` ends: the next heading of its level or above, or the next requirement. */
function endOf(blocks: readonly LiveBlock[], index: number): number {
  const level = levelOf(blocks[index]!.node)
  const next = blocks.findIndex((b, i) => i > index && levelOf(b.node) > 0 && (levelOf(b.node) <= level || requirementOf(b) !== null))
  return next < 0 ? blocks.length : next
}

/** What a requirements document's title starts with, before the feature's name. */
const DOCUMENT_TITLE = /^[^:]*:\s*/

export interface NewRequirementPlace {
  id: string
  level: number
  /** A position between two top-level blocks. */
  at: number
}

export function newRequirementAt(doc: LiveDoc, standard: RequirementIdStyle, language: SpecLanguage): NewRequirementPlace {
  const blocks = written(doc)
  const ids = blocks.flatMap((b, index) => {
    const id = requirementOf(b)
    return id === null ? [] : [{ id, index }]
  })
  // a requirement that waits as a suggestion has taken its number too
  const waiting = liveBlocks(doc).flatMap(({ node, pendingInsertOf }) => (pendingInsertOf ? sourceAnchorsOf(`${'#'.repeat(levelOf(node) || 1)} ${node.textContent}`, 'requirements').flatMap((a) => (a.kind === 'requirement' ? [a.id] : [])) : []))
  const all = [...ids.map((r) => r.id), ...waiting]
  const title = blocks.find((b) => levelOf(b.node) === 1)?.node.textContent ?? ''
  const id = nextRequirementId(all, { style: requirementIdStyleOf(all) ?? standard, fallbackPrefix: idPrefixFromName(title.replace(DOCUMENT_TITLE, ''), language) })
  // after what waits behind the last block of the section too
  const after = (index: number) => (index >= blocks.length ? doc.content.size : blocks[index]!.from)
  const last = ids.at(-1)
  if (last) return { id, level: levelOf(blocks[last.index]!.node), at: after(endOf(blocks, last.index)) }
  const section = blocks.findIndex((b) => levelOf(b.node) > 0 && (/^requirements\s*$/i.test(b.node.textContent.trim()) || (levelOf(b.node) > 1 && isTranslatedHeading('requirements', b.node.textContent))))
  if (section >= 0) return { id, level: Math.min(4, Math.max(2, levelOf(blocks[section]!.node) + 1)), at: after(endOf(blocks, section)) }
  return { id, level: 2, at: doc.content.size }
}

const linesOf = (text: string) => text.trimEnd().split('\n')

/**
 * What `here` says with the changes from `old` to `now`, all three with the ID and level of the place: line by line, since
 * an item of a list is one. Null when a line that changed is not in `here` any more.
 */
export function mergedText(old: string, now: string, here: string): string | null {
  const [o, n, h] = [linesOf(old), linesOf(now), linesOf(here)]
  const inHere = new Map(alignKeys(o, h.map(blockKey)))
  const out = [...h]
  // from the end, so that the earlier lines stay where they are
  for (const hunk of diffBlocks(o, n).reverse()) {
    const before = hunk.baseFrom === 0 ? -1 : inHere.get(hunk.baseFrom - 1)
    const after = hunk.baseTo === o.length ? h.length : inHere.get(hunk.baseTo)
    const lines = n.slice(hunk.replyFrom, hunk.replyTo)
    const first = hunk.baseTo > hunk.baseFrom ? inHere.get(hunk.baseFrom) : before === undefined ? after : before + 1
    const stands = first !== undefined && Array.from({ length: hunk.baseTo - hunk.baseFrom }, (_, i) => inHere.get(hunk.baseFrom + i) === first + i).every(Boolean)
    const between = before === undefined || after === undefined ? null : h.slice(before + 1, after)
    // the place says it already
    if (between && between.join('\n') === lines.join('\n')) continue
    if (stands) out.splice(first, hunk.baseTo - hunk.baseFrom, ...lines)
    // the place says a part of it already: as many lines, each compared with its own
    else if (between?.length === lines.length && hunk.baseTo - hunk.baseFrom === lines.length && between.every((line, i) => line === lines[i] || line === o[hunk.baseFrom + i])) out.splice(before! + 1, lines.length, ...lines)
    else return null
  }
  return `${out.join('\n')}\n`
}

/** The blocks of the requirement `anchor` in a live document, without a rule at their end; null when it has none. */
export function sectionOf(doc: LiveDoc, anchor: string): LiveBlock[] | null {
  const { id, nth } = writtenAnchorId(anchor)
  const blocks = written(doc)
  const index = blocks.flatMap((b, i) => (requirementOf(b) === id ? [i] : []))[nth - 1]
  if (index === undefined) return null
  const section = blocks.slice(index, endOf(blocks, index))
  while (section.length > 1 && section.at(-1)!.node.type.name === N.horizontalRule) section.pop()
  return section
}

/**
 * Suggests that the requirement `anchor` says `wanted` (null: that it goes), under the suggestion `id`. False when the
 * document has no such requirement, or it says so already. Throws `SuggestionTargetError` where a suggestion cannot go.
 */
export function writeRequirement(tr: Tr, id: string, kind: SpecDocumentKind, anchor: string, wanted: string | null): boolean {
  const section = sectionOf(tr.doc, anchor)
  if (!section) return false
  if (wanted === null) {
    proposeBlockSuggestion(tr, { id, from: section[0]!.from, to: section.at(-1)!.to, blocks: [] })
    return true
  }
  const texts = textBlocks(wanted, kind)
  const nodes = texts.map((text) => tr.doc.type.schema.nodeFromJSON(parseSpecMarkdown(text, kind).doc.content![0]!))
  const hunks = diffBlocks(section.map((b) => b.key!), texts)
  // from the end, so that the earlier positions stay right
  for (const { baseFrom, baseTo, replyFrom, replyTo } of hunks.reverse()) {
    const from = baseFrom < section.length ? section[baseFrom]!.from : section.at(-1)!.to
    proposeBlocksChange(tr, { id, from, to: baseTo > baseFrom ? section[baseTo - 1]!.to : from, blocks: nodes.slice(replyFrom, replyTo) })
  }
  return hunks.length > 0
}
