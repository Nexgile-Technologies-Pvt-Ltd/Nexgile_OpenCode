/**
 * Mentions as chips in the editor (DOC-4): a link that names a work item, knowledge file, feedback item, theme or
 * another document (or a heading of it) gets a chip right after its text with what it names now ("Store the card
 * token · In progress", "House rules"), or why it is broken ("Not found", "Heading not found"). The link's own text
 * (the key, the title as written) is styled as the chip's start. Both are decorations: the document's Markdown is the
 * plain link it always was, so the repository, the desktop and an import read the same thing.
 *
 * The mentions come from the mentions route (`mentions-store.ts`) through a transaction meta, as the link statuses
 * do, and are found once per new list and mapped through every edit until the next one (found again after the shared
 * document's own changes, such as its first content and someone else's edits, and when an edit lost one); a chip
 * leads to the item's or document's page in the web app (`mentionPath`) without leaving the editor's history, through
 * the shell's router.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { DocumentMention } from '@nexgile/platform-client'
import { mentionLinkText } from '@nexgile/spec-editor/mentions'
import { findAgain, linkRanges } from './LinkStatusDecorations'
import { chipText, TARGET_KIND_KEYS } from './mentions-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface MentionChipsState {
  mentions: ReadonlyMap<string, DocumentMention>
  decorations: DecorationSet
}

/** What the plugin is given: the mentions, and where a chip leads (null: nowhere). */
export interface MentionChipsMeta {
  mentions: readonly DocumentMention[]
  pathOf: (m: DocumentMention) => string | null
}

export const mentionChipsKey = new PluginKey<MentionChipsState>('specMentionChips')

function chipElement(m: DocumentMention, path: string | null, text: string, compact: boolean, t: Translate, navigate: (path: string) => void): HTMLElement {
  const kind = t(TARGET_KIND_KEYS[m.target])
  const el = document.createElement(path ? 'a' : 'span')
  el.contentEditable = 'false'
  el.className = `spec-mention-chip spec-mention-chip-${m.found ? 'found' : 'broken'}`
  el.setAttribute('data-mention-chip', m.target)
  el.setAttribute('data-mention-found', String(m.found))
  if (m.ref) el.setAttribute('data-mention-ref', m.ref)
  if (compact) {
    el.classList.add('spec-mention-jump')
    el.title = text
    el.textContent = '↗'
  } else el.textContent = text
  // the kind is said, not shown: the link's text already reads as a key or a title
  el.setAttribute('aria-label', `${kind}: ${text}`)
  if (path && el instanceof HTMLAnchorElement) {
    el.href = path
    el.addEventListener('mousedown', event => event.preventDefault())
    el.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(path)
    })
  }
  return el
}

/** The chips for `mentions` on `doc`: one per link whose address is a mention (each link once). */
export function mentionDecorations(doc: ProseMirrorNode, kind: SpecDocumentKind, mentions: ReadonlyMap<string, DocumentMention>, pathOf: MentionChipsMeta['pathOf'], t: Translate, navigate: (path: string) => void): DecorationSet {
  if (mentions.size === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const range of linkRanges(doc, kind)) {
    const m = mentions.get(range.href)
    if (!m) continue
    const path = pathOf(m)
    decos.push(Decoration.inline(range.from, range.to, { class: `spec-mention spec-mention-${m.found ? 'found' : 'broken'}`, 'data-mention': m.target }))
    // Keep the app navigation target without repeating the adjacent title. A renamed or broken link still explains why.
    const text = chipText(m, t)
    const written = doc.textBetween(range.from, range.to).trim()
    const compact = !!path && m.target === 'document' && m.found && (written === mentionLinkText(text) || written === m.title)
    const key = `mention-${m.target}-${m.found}-${text}-${path ?? ''}-${compact}`
    // beside its link, outside the link's own element: what is typed after the mention goes after the chip too
    decos.push(Decoration.widget(range.to, () => chipElement(m, path, text, compact, t, navigate), { side: -1, marks: [], key, ignoreSelection: true, stopEvent: () => true }))
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export function mentionChipsPlugin(kind: SpecDocumentKind, t: Translate, navigate: (path: string) => void): Plugin<MentionChipsState> {
  let pathOf: MentionChipsMeta['pathOf'] = () => null
  return new Plugin<MentionChipsState>({
    key: mentionChipsKey,
    state: {
      init: () => ({ mentions: new Map(), decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const next = tr.getMeta(mentionChipsKey) as MentionChipsMeta | undefined
        if (next) {
          pathOf = next.pathOf
          const mentions = new Map(next.mentions.map(m => [m.href, m] as const))
          return { mentions, decorations: mentionDecorations(state.doc, kind, mentions, pathOf, t, navigate) }
        }
        // typing costs one mapping; a new link gets its chip with the next list (the service's read, or `@` at once)
        if (!tr.docChanged || value.mentions.size === 0) return value
        const mapped = value.decorations.map(tr.mapping, tr.doc)
        // the document's first content (which may come after the list), someone else's edit, a deleted link
        if (findAgain(tr, value.decorations, mapped)) return { mentions: value.mentions, decorations: mentionDecorations(state.doc, kind, value.mentions, pathOf, t, navigate) }
        return { mentions: value.mentions, decorations: mapped }
      },
    },
    props: {
      decorations: state => mentionChipsKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
  })
}
