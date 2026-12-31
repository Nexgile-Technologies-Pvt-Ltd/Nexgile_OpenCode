/**
 * How pending suggestions look in every mode (SPC-04 step 2 and the accessibility criterion): inserted text is
 * underlined and deleted text struck through in the colour of who proposed it, every block holding one has a marker in
 * the margin, and each marked run has an accessible description such as "Suggested insertion by Ben" (also its
 * tooltip). Never colour alone. A line that a person suggests below a criterion or another list item begins with the number or
 * bullet that it gets when it is accepted.
 *
 * The names come from the document's suggestion records (`records.ts`); an id without a record yet is described
 * without a name. The decorations are read again from the whole document when it changes (a change from the shared
 * document replaces it whole) or when records arrive: a walk over the text, about a millisecond for 500 KB.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Suggestion } from '@nexgile/platform-client'
import { isFromPage } from '@nexgile/shared/specs/comment-author'
import { blockSuggestionOf, mayAddSuggestions, newItemsOf, suggestionIdOf, suggestionPartKind, type SuggestionInDoc } from '@nexgile/spec-editor'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { besideStruck } from './beside-struck'
import { authorOf } from './panel-model'
import type { SuggestionRecords } from './records'

/** The presence colours (`colourOf` in platform-api's `specs/collab/socket.ts`: the same list and hash). No red: new words of a person whose colour was red looked like a mistake or like something taken away (QAL-1). */
const COLOURS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#64748b']

export function suggestionColour(key: string): string {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return COLOURS[h % COLOURS.length] as string
}

/** Who a suggestion is from, in words: the person, "the spec agent", the automation (a drift check names its pull request), MCP client or API token. */
export function suggestionAuthorLabel(record: Pick<Suggestion, 'source' | 'sourceRef' | 'authorName'>, t: Translate): string {
  switch (record.source) {
    case 'agent':
      return t('specs.suggestions.source.agent')
    case 'automation':
      // SGN-6: the words of a newer version of a requirement that several projects use
      if (record.sourceRef.sharedRequirement) return t('specs.suggestions.source.sharedRequirement', { name: record.sourceRef.sharedRequirement })
      // DPH-1: a requirement of a finished change, as the change has it
      if (record.sourceRef.finishedSpecId) return record.sourceRef.finishedSpec ? t('specs.suggestions.source.finishedChange', { name: record.sourceRef.finishedSpec }) : t('specs.suggestions.source.finishedChangeUnnamed')
      if (isFromPage(record)) return t('specs.suggestions.source.publishedPage')
      // SAG-06: "the drift check on #12"
      if (record.sourceRef.driftCheckId && record.sourceRef.prNumber) return t('specs.suggestions.source.driftCheck', { number: record.sourceRef.prNumber })
      // AUTO-3: a Test run's suggestion says so
      if (record.sourceRef.testRun === true) {
        return record.sourceRef.automationName ? t('specs.suggestions.source.automationNamedTest', { name: record.sourceRef.automationName }) : t('specs.suggestions.source.automationTest')
      }
      return record.sourceRef.automationName ? t('specs.suggestions.source.automationNamed', { name: record.sourceRef.automationName }) : t('specs.suggestions.source.automation')
    case 'mcp':
      return record.sourceRef.clientName ? t('specs.suggestions.source.mcpNamed', { name: record.sourceRef.clientName }) : t('specs.suggestions.source.mcp')
    case 'api':
      return record.sourceRef.tokenName ? t('specs.suggestions.source.apiNamed', { name: record.sourceRef.tokenName }) : t('specs.suggestions.source.api')
    default:
      return authorOf(record, t)
  }
}

function colourOf(record: Pick<Suggestion, 'source' | 'authorUserId'> | undefined): string | null {
  if (!record) return null
  return suggestionColour(record.source === 'person' ? (record.authorUserId ?? '') : `${record.source}:${record.authorUserId ?? ''}`)
}

type Lookup = (id: string) => Pick<Suggestion, 'source' | 'sourceRef' | 'authorName' | 'authorUserId'> | undefined

/** The description of a run carrying these marks ("Suggested insertion by Ben; Suggested deletion by Ann"). */
export function describeRun(parts: ReadonlyArray<{ kind: 'insert' | 'delete'; id: string }>, lookup: Lookup, t: Translate): string {
  return parts
    .map(({ kind, id }) => {
      const record = lookup(id)
      const name = record ? suggestionAuthorLabel(record, t) : null
      if (kind === 'insert') return name ? t('specs.suggestions.marks.insertionBy', { name }) : t('specs.suggestions.marks.insertion')
      return name ? t('specs.suggestions.marks.deletionBy', { name }) : t('specs.suggestions.marks.deletion')
    })
    .join('; ')
}

/** Whether any text of `block` carries a suggestion's mark: that text says who proposed it. */
function holdsMarkedText(block: ProseMirrorNode): boolean {
  let found = false
  block.descendants((node) => {
    found ||= node.marks.some((mark) => suggestionPartKind(mark) !== null)
    return !found
  })
  return found
}

export interface MarksState {
  decorations: DecorationSet
  ids: ReadonlySet<string>
}

/**
 * The decorations of every suggestion in `doc`, and the ids found: of the marks in its text, and of the blocks that are
 * a suggestion whole (EDT-3's `suggestion` attribute, such as UX-1's wireframe embed), so that a block suggested by
 * someone else while the page is open gets its record too (the Suggestions panel lists it). Such a block is marked as a
 * whole, in the colour of who proposed it: one that the page draws itself (an embed, a code block) does not carry the
 * attributes of its node, and one without marked text is described here.
 */
export function suggestionDecorations(doc: ProseMirrorNode, lookup: Lookup, t: Translate): MarksState {
  const decos: Decoration[] = []
  const ids = new Set<string>()
  doc.descendants((node, pos) => {
    const block = blockSuggestionOf(node)
    if (block) {
      ids.add(block.id)
      const colour = colourOf(lookup(block.id))
      const description = holdsMarkedText(node) ? null : describeRun([block], lookup, t)
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          'data-suggestion-block': block.kind,
          'data-suggestion-id': block.id,
          ...(description ? { 'aria-description': description, title: description } : {}),
          ...(colour ? { style: `--spec-suggest-colour: ${colour}` } : {}),
        }),
      )
    }
    if (!node.isTextblock) return true
    let marked = false
    // what people wrote here, to say which of its lines are new items of the list
    const written = new Map<string, SuggestionInDoc['parts']>()
    node.forEach((child, offset) => {
      const parts: Array<{ kind: 'insert' | 'delete'; id: string }> = []
      for (const mark of child.marks) {
        const kind = suggestionPartKind(mark)
        const id = kind ? suggestionIdOf(mark) : null
        if (kind && id) parts.push({ kind, id })
      }
      if (parts.length === 0) return
      marked = true
      for (const p of parts) ids.add(p.id)
      const from = pos + 1 + offset
      for (const p of parts) {
        if (p.kind === 'insert' && lookup(p.id)?.source === 'person') written.set(p.id, [...(written.get(p.id) ?? []), { kind: p.kind, from, to: from + child.nodeSize }])
      }
      const kinds = new Set(parts.map((p) => p.kind))
      const lead = parts.find((p) => p.kind === 'insert') ?? parts[0]!
      const colour = colourOf(lookup(lead.id))
      const description = describeRun(parts, lookup, t)
      decos.push(
        Decoration.inline(from, from + child.nodeSize, {
          class: 'spec-suggest-part',
          'data-suggest-part': kinds.size === 2 ? 'both' : lead.kind,
          'data-suggestion-ids': parts.map((p) => p.id).join(' '),
          'aria-description': description,
          title: description,
          ...(colour ? { style: `--spec-suggest-colour: ${colour}` } : {}),
        }),
      )
    })
    if (marked) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'spec-suggest-block' }))
    for (const [id, parts] of written) for (const { at, mark } of newItemsOf(doc, { id, parts })) decos.push(Decoration.inline(at, at + 1, { class: 'spec-suggest-item', 'data-new-item': mark }))
    return false
  })
  return { decorations: decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty, ids }
}

export const suggestionMarksKey = new PluginKey<MarksState>('specSuggestionMarks')

/** Draws the suggestions of `editor`'s document (every mode); the function returned removes it. */
export function installSuggestionMarks(editor: Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, options: { records: SuggestionRecords; t: Translate }): () => void {
  const { records, t } = options
  const lookup: Lookup = (id) => records.get(id)
  const read = (state: EditorState) => suggestionDecorations(state.doc, lookup, t)
  const plugin = new Plugin<MarksState>({
    key: suggestionMarksKey,
    state: {
      init: (_config, state) => read(state),
      // without suggestions there are no decorations to move, and a change without any (typing) brings none
      apply: (tr, value, _old, state) => (tr.getMeta(suggestionMarksKey) || (tr.docChanged && (value.ids.size > 0 || mayAddSuggestions(tr))) ? read(state) : value),
    },
    props: {
      decorations: (state) => suggestionMarksKey.getState(state)?.decorations ?? DecorationSet.empty,
      attributes: { 'data-suggest-view': '' },
      ...besideStruck,
    },
    view(view) {
      records.want(suggestionMarksKey.getState(view.state)?.ids ?? [])
      const off = records.subscribe(() => {
        if (!editor.isDestroyed) view.dispatch(view.state.tr.setMeta(suggestionMarksKey, true))
      })
      return {
        update(v, prev) {
          const now = suggestionMarksKey.getState(v.state)
          if (now && now !== suggestionMarksKey.getState(prev)) records.want(now.ids)
        },
        destroy: off,
      }
    },
  })
  editor.registerPlugin(plugin)
  return () => {
    if (!editor.isDestroyed) editor.unregisterPlugin(suggestionMarksKey)
  }
}
