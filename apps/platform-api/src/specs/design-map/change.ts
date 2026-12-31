/**
 * MAP-2: the forms of the map. One thing that a person says there is written into the document it belongs to, so that the map
 * stays what the documents say: another name or line of a box, a new box, a new arrow.
 *
 * | On the map | In the documents |
 * | --- | --- |
 * | a new part | a `component` block in the overview's section for its kind |
 * | a new piece | a block in the document of its part; in the overview (`part_of`) when the part has none |
 * | the name of a box with a document of its own | the document's title, and its first heading when that says the same |
 * | the name of another box | the `title` of its block |
 * | the line | the `responsibility` of its block, else the first sentence of its document |
 * | an arrow | an entry of `depends_on` in the block of the box it starts at |
 * | "there is such a part" (DGN-1) | its block without `concluded_from` |
 *
 * It is the person's own change: whoever may edit the document has it accepted at once, as an edit; of others, and in an approved
 * document, it waits as a suggestion. Another title of a document cannot wait, so it takes the right to edit. The live document
 * is asked in the same change whether the block is there by now, so that two people at the same moment write one box.
 */
import type { OrgTx } from '@nexgile/db'
import type { DesignMapChange, DesignMapChanged, DesignMapKind } from '@nexgile/platform-client'
import { parseSpecMarkdown, proposeSuggestion } from '@nexgile/spec-editor'
import { proposeBlocksChange } from '@nexgile/spec-editor/block-changes'
import { N } from '@nexgile/spec-editor/nodes'
import { addToComponentSource, changeComponentSource, confirmComponentSource, componentNameOf, componentSource, type ComponentUse } from '@nexgile/spec-model/component-text'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { ApiError } from '../../http/errors.ts'
import { SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../authz.ts'
import { updateProjectDoc } from '../project-docs.ts'
import type { SpecsContext } from '../store.ts'
import { createBlockSuggestion, createWrittenSuggestion, decideSuggestion, type BlockSuggestionPlace, type SuggestionActor, type SuggestionsEnv, type SuggestionWriter } from '../suggestions.ts'
import { blocksCalled, DEPENDS_ON, endOf, fenced, SECTIONS, SERVICES, type Doc } from './block-place.ts'
import { buildMap, changesOf, nameKey, type MapBox, type MapDocument, type SystemMap } from './build.ts'
import { sentenceLength } from './facts.ts'
import { documentJson, overviewOf, requireOverview } from './from-code/propose.ts'
import { readMap, type MapOptions } from './read.ts'

export interface ChangeEnv {
  suggestions: SuggestionsEnv
  specs: SpecsContext
  check: SpecsCheck
}
type Actor = SuggestionActor & { userId: string }

const REASONS = {
  there_already: 'The map has a box with this name already.',
  waiting: 'A box with this name is suggested already, and waits in the document.',
  arrow_there_already: 'The map has this arrow already.',
  inside: 'One of them is inside the other: the box around it says so.',
  no_change: 'The map says this already.',
  name_in_list: 'Its name comes from the list that names it. Change it there.',
  words_in_sheet: 'Its words are in the sheet of this system. Change them there.',
  line_in_text: 'Its line is the first sentence of its document. Take it out there.',
  being_changed: 'The block of this box is being changed, or somebody took it away. Open the document.',
} as const
export type ChangeRefusal = keyof typeof REASONS
const refused = (reason: ChangeRefusal, more: Record<string, string> = {}) => new ApiError('conflict', REASONS[reason], { details: { reason, ...more } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ── what is written, and where (pure) ───────────────────────────────────────

/** What to write into one document. */
export type Write = { block: BlockSuggestionPlace } | { words: SuggestionWriter }
export interface Plan {
  /** Null: the overview, also one that is yet to be made. */
  document: MapDocument | null
  writes: Write[]
  /** Another title for the document. */
  title: string | null
  box: string
}

const boxAt = (map: SystemMap, id: string): MapBox => {
  const box = map.boxes.find((b) => b.id === id)
  if (!box) throw new ApiError('not_found', 'The map has no such box. It may have another name by now: open the whole system.')
  return box
}
/** The box that a name belongs to, by its own name or by that of its block or document. */
const calledBy = (map: SystemMap, name: string): MapBox | undefined => map.boxes.find((b) => [b.name, b.component, b.own?.name ?? null].some((n) => n !== null && nameKey(n) === nameKey(name)))
/** How a block names another box. */
const writtenName = (b: MapBox): string => b.component ?? b.name

const nameFor = (title: string): string => {
  const name = componentNameOf(title)
  if (name === null) throw invalid('name', 'must have a letter')
  return name
}
const keysOf = (b: MapBox) => new Set([b.name, b.component, b.own?.name ?? null].flatMap((n) => (n === null ? [] : [nameKey(n)])))

/** Replaces the words of a text, or whole blocks. */
function replace(...[tr, id, kind, at]: [...Parameters<SuggestionWriter>, { from: number; to: number; text: string } | { from: number; to: number; markdown: string }]): true {
  const { from, to } = at
  if ('text' in at) proposeSuggestion(tr, { id, kind: 'replace', from, to, text: at.text })
  else proposeBlocksChange(tr, { id, from, to, blocks: (parseSpecMarkdown(at.markdown, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json)) })
  return true
}

/** The first top-level text of a document that is no template hint (all in italics), as facts.ts reads it: where its first sentence stands. */
export function firstSentence(doc: Doc): { from: number; to: number } | null {
  let at: { from: number; to: number } | null = null
  doc.forEach((node, offset) => {
    if (at !== null || node.type.name !== N.paragraph) return
    // everything that is no text counts as one character, so that a place in the text is one in the document
    const text = node.textBetween(0, node.content.size, undefined, '\ufffc')
    if (text.trim() === '') return
    let isHint = true
    node.forEach((part) => {
      if (part.isText && part.text!.trim() !== '' && !part.marks.some((m) => m.type.name === N.italic)) isHint = false
    })
    if (isHint) return
    const start = text.length - text.trimStart().length
    at = { from: offset + 1 + start, to: offset + 1 + start + sentenceLength(text.trim()) }
  })
  return at
}

/** The title of a document: its first heading, below the lines at the top that are for programs. */
function titleIn(doc: Doc): { from: number; to: number; text: string } | null {
  let at: { from: number; to: number; text: string } | null = null
  doc.forEach((node, offset) => {
    if (at === null && node.type.name === N.heading && Number(node.attrs.level) === 1) at = { from: offset, to: offset + node.nodeSize, text: node.textContent }
  })
  return at
}

/** The line as a block's `responsibility` where the document has its block, else as the first sentence of its text. */
const lineInDocument = (box: MapBox, line: string): Write => ({
  words: (tr, id, kind) => {
    const doc = tr.doc
    const [block, second] = blocksCalled(doc, keysOf(box))
    if (block) {
      if (second || block.waits) return false
      const source = changeComponentSource(block.source, { responsibility: line })
      return source !== null && replace(tr, id, kind, { from: block.from, to: block.to, markdown: fenced(source) })
    }
    const at = firstSentence(doc)
    if (at) return replace(tr, id, kind, { ...at, text: line.replace(/\.$/, '') })
    // nothing but headings and hints: the line is its first text, below the title
    const first = doc.firstChild
    const from = titleIn(doc)?.to ?? (first?.type.name === N.frontMatter ? first.nodeSize : 0)
    return replace(tr, id, kind, { from, to: from, markdown: `${line.replace(/([\\`*_[\]<>#|~])/g, '\\$1')}\n` })
  },
})

/** Another title in the first heading, when that is the old one. */
const headingOf = (was: string, title: string): Write => ({
  words: (tr, id, kind) => {
    const heading = titleIn(tr.doc)
    if (!heading || plainHeading(heading.text) !== plainHeading(was)) return false
    return replace(tr, id, kind, { from: heading.from + 1, to: heading.to - 1, text: title })
  },
})

/** A block that is there, with something else in it. */
const inBlock = (box: MapBox, change: (source: string) => string | null): Write => ({
  block: (doc) => {
    const [block, second] = blocksCalled(doc, new Set([nameKey(box.component!)]))
    const source = !block || second || block.waits ? null : change(block.source)
    return source === null ? null : { from: block!.from, to: block!.to, markdown: fenced(source) }
  },
})

/** A block that is new in a document, at the end of the first of these sections; `isNewBox`: nobody named its box before. */
const newBlock = (box: { name: string; title: string }, source: string, isNewBox: boolean, ...sections: Array<ReadonlySet<string> | undefined>): Write => ({
  block: (doc) => {
    const there = blocksCalled(doc, new Set([nameKey(box.name), nameKey(box.title)]))
    if (there.length > 0) throw refused(!isNewBox ? 'being_changed' : there.every((block) => block.waits) ? 'waiting' : 'there_already')
    const at = endOf(doc, ...sections)
    return { from: at, to: at, markdown: fenced(source) }
  },
})

const documentOf = (map: SystemMap, id: string | null): MapDocument | null => map.input.documents.find((d) => d.id === id) ?? null

/** What a change writes; throws where the map or the box does not take it. */
export function planOf(map: SystemMap, change: DesignMapChange): Plan {
  if (change.what === 'box') return newBox(map, change)
  if (change.what === 'words') return words(map, change)
  if (change.what === 'confirm') return confirm(map, change)
  return arrow(map, change)
}

function newBox(map: SystemMap, { name: title, kind, line, partOf }: Extract<DesignMapChange, { what: 'box' }>): Plan {
  const name = nameFor(title)
  const there = calledBy(map, title) ?? calledBy(map, name)
  if (there) throw refused('there_already', { box: there.id })
  const part = partOf === null ? null : boxAt(map, partOf)
  if (part && part.level !== 'part') throw invalid('partOf', 'must be a part that runs')
  if (part && kind !== 'piece' && kind !== 'job') throw invalid('partOf', 'is only for a piece or a job')
  // in the document of its part a piece needs no more words; anywhere else, and as a job, it says where it belongs
  const home = part?.own ?? null
  const source = componentSource({ name, title, part: home && kind === 'piece' ? null : kind, partOf: part && !(home && kind === 'piece') ? writtenName(part) : null, responsibility: line })
  const sections = part ? [home ? undefined : SERVICES] : [SECTIONS[kind], kind === 'piece' || kind === 'person' ? undefined : SERVICES]
  return { document: home, writes: [newBlock({ name, title }, source, true, ...sections)], title: null, box: `name:${nameKey(title)}` }
}

function words(map: SystemMap, change: Extract<DesignMapChange, { what: 'words' }>): Plan {
  const box = boxAt(map, change.box)
  const can = changesOf(box)
  const name = change.name !== undefined && change.name !== box.name ? change.name : null
  const line = change.line !== undefined && (change.line || null) !== box.line ? change.line || null : undefined
  if (name === null && line === undefined) throw refused('no_change')
  if (name !== null && !can.includes('name')) throw refused(box.blockKind === 'integration' ? 'words_in_sheet' : 'name_in_list')
  if (line !== undefined && !can.includes('line')) throw refused('words_in_sheet')
  if (name !== null) {
    nameFor(name)
    const there = calledBy(map, name)
    if (there && there !== box) throw refused('there_already', { box: there.id })
  }
  if (box.own) {
    if (line === null) throw refused('line_in_text')
    return { document: box.own, writes: [...(name === null ? [] : [headingOf(box.own.title, name)]), ...(line === undefined ? [] : [lineInDocument(box, line)])], title: name, box: box.id }
  }
  if (box.blockKind === 'component') {
    return {
      document: documentOf(map, box.blockIn),
      writes: [inBlock(box, (source) => changeComponentSource(source, { ...(name === null ? {} : { title: name }), ...(line === undefined ? {} : { responsibility: line }) }))],
      title: null,
      box: name === null ? box.id : `name:${nameKey(name)}`,
    }
  }
  // a list names it, and nobody described it yet: this does
  if (line === null) throw refused('no_change')
  return { document: null, writes: [described(box, { responsibility: line ?? null })], title: null, box: box.id }
}

/** What an agent concluded is no conclusion any more. */
function confirm(map: SystemMap, change: Extract<DesignMapChange, { what: 'confirm' }>): Plan {
  const box = boxAt(map, change.box)
  if (box.block?.kind !== 'component' || !box.block.concludedFrom?.length) throw refused('no_change')
  return { document: documentOf(map, box.blockIn), writes: [inBlock(box, confirmComponentSource)], title: null, box: box.id }
}

/** The block of a box that a table, or another one's `depends_on`, only names. */
function described(box: MapBox, more: { responsibility?: string | null; dependsOn?: ComponentUse[] }): Write {
  const name = nameFor(box.name)
  const kind: DesignMapKind = box.level === 'piece' ? 'piece' : box.kind
  return newBlock({ name, title: box.name }, componentSource({ name, title: box.name, part: kind, responsibility: box.line, ...more }), false, SECTIONS[kind], SERVICES)
}

function arrow(map: SystemMap, change: Extract<DesignMapChange, { what: 'arrow' }>): Plan {
  const [from, to] = [boxAt(map, change.from), boxAt(map, change.to)]
  if (from === to) throw invalid('to', 'must be another box')
  if (from.parent === to.id || to.parent === from.id) throw refused('inside')
  if (map.arrows.some((a) => a.from === from.id && a.to === to.id)) throw refused('arrow_there_already')
  const dependsOn: ComponentUse[] = [{ on: writtenName(to), word: change.word || null }]
  const plan = (document: MapDocument | null, write: Write): Plan => ({ document, writes: [write], title: null, box: from.id })
  if (from.own) {
    const { own } = from
    const name = nameFor(own.title)
    return plan(own, {
      block: (doc) => {
        const [block, second] = blocksCalled(doc, keysOf(from))
        if (second || block?.waits) return null
        if (block) {
          const source = addToComponentSource(block.source, { dependsOn })
          return source === null ? null : { from: block.from, to: block.to, markdown: fenced(source) }
        }
        const at = endOf(doc, DEPENDS_ON)
        return { from: at, to: at, markdown: fenced(componentSource({ name, title: own.title, dependsOn })) }
      },
    })
  }
  if (from.blockKind === 'component') return plan(documentOf(map, from.blockIn), inBlock(from, (source) => addToComponentSource(source, { dependsOn })))
  // the sheet of a system of others has no list of what it uses: a block beside it has
  if (from.blockKind === 'integration') return plan(documentOf(map, from.blockIn), newBlock({ name: from.component!, title: from.name }, componentSource({ name: from.component!, dependsOn }), false, SECTIONS.outside))
  return plan(null, described(from, { dependsOn }))
}

// ── the request ─────────────────────────────────────────────────────────────

/** Whether the person may edit the document, may only suggest there (also in an approved one), or neither. */
async function rightOn(env: ChangeEnv, tx: OrgTx, userId: string, projectId: string, documentId: string): Promise<'edit' | 'suggest'> {
  const may = (action: 'document.edit' | 'document.suggest') => env.check(tx, { userId, source: 'person' }, action, { projectId, documentId })
  await may('document.suggest')
  try {
    await may('document.edit')
  } catch (err) {
    if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) return 'suggest'
    throw err
  }
  return 'edit'
}

export async function changeMap(env: ChangeEnv, actor: Actor, input: { orgId: string; projectId: string }, change: DesignMapChange, options: MapOptions): Promise<DesignMapChanged> {
  const { orgId, projectId } = input
  const { userId } = actor
  const db = env.suggestions.db
  const { plan, document, isNew, right, isApproved } = await db.withOrg(
    orgId,
    async (tx) => {
      const map = buildMap(await readMap(tx, projectId, options))
      const plan = planOf(map, change)
      const there = plan.document ?? overviewOf(map)
      const made = there ? null : await requireOverview(env, tx, actor, projectId)
      const document = there ? documentJson(there) : { id: made!.id, title: made!.title, scope: 'overview' as const, name: made!.name, spec: null }
      const right = await rightOn(env, tx, userId, projectId, document.id)
      // a title has no suggestion: it is of the document, not in its text
      if (plan.title !== null && right !== 'edit') throw new ApiError('forbidden', 'Another name of a document takes the right to edit it. You may suggest another line.')
      const [row] = await tx.named('specs.design_map.approved')<{ isApproved: boolean }>`select lock is not distinct from 'approved' as "isApproved" from spec_documents where org_id = ${tx.orgId} and id = ${document.id}`
      return { plan, document: plan.title === null ? document : { ...document, title: plan.title }, isNew: made?.isNew ?? false, right, isApproved: row?.isApproved === true }
    },
    { userId, name: 'specs.design_map.change' },
  )
  // in an approved document an edit takes the approval back, which nobody asked for here
  const accepts = right === 'edit' && !isApproved
  let waits: string | null = null
  for (const [i, write] of plan.writes.entries()) {
    const isHeading = plan.title !== null && i === 0
    // a heading that says something else than the title stays as it is
    if (isHeading && !accepts) continue
    const made = 'block' in write ? await createBlockSuggestion(env.suggestions, actor, orgId, document.id, { place: write.block, quiet: accepts }) : await createWrittenSuggestion(env.suggestions, actor, orgId, document.id, { write: () => write.words, quiet: accepts })
    if ('skipped' in made) {
      if (isHeading) continue
      throw refused(made.skipped === 'unchanged' ? 'no_change' : 'being_changed')
    }
    if (!accepts) waits = made.row.id
    else {
      try {
        await decideSuggestion(env.suggestions, actor, orgId, made.row.id, 'accept')
      } catch (err) {
        // approved meanwhile
        if (!(err instanceof ApiError && err.code === 'document_locked')) throw err
        waits = made.row.id
      }
    }
  }
  const { title } = plan
  if (title !== null) await db.withOrg(orgId, (tx) => updateProjectDoc(tx, env.specs, actor, document.id, { title }), { userId, name: 'specs.design_map.title' })
  return { result: waits === null ? 'changed' : 'suggested', document, isDocumentNew: isNew, box: waits === null || change.what === 'box' ? plan.box : change.what === 'arrow' ? change.from : change.box, suggestionId: waits }
}
