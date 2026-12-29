/**
 * Suggesting mode for people who may not write (SPC-04 step 4): their edit is never a change of the shared document.
 * It is a draft drawn over the text (the deleted part struck through, the typed text after it) and is sent, 800 ms
 * after typing stops (`DRAFT_SEND_MS`), on blur or when the person starts another edit elsewhere, as
 * `POST …/documents/:documentId/suggestions`. The server writes the marks (SPC-02's `applyServerChange`) and they
 * arrive through the shared document like anyone's change; the draft shows "Sending…" until they do.
 *
 * - A draft is one place: a range to delete and the text that goes after it. Typing at its end adds to it,
 *   Backspace takes back typed text and then strikes the character before it, Delete strikes the one after it,
 *   Escape drops it. Typing elsewhere sends it and starts another.
 * - The anchor is the range's relative positions in the shared document, with its quote when there is one (SPC-15's
 *   `anchorAt`), so the server finds it however the text moved since.
 * - A refused draft stays with the reason (`specs.suggestions.errors.*`) and Retry and Discard. Retry sends the same
 *   body with the same `Idempotency-Key` when nothing changed (a request that reached the server but whose answer was
 *   lost then gives the first suggestion back), else a new one.
 * - A draft that got no answer (no connection, the service away) waits: it is sent again by itself, as a writer's
 *   records are (`registrar.ts`), and at once when the browser is back online. The browser asks before it closes a
 *   page with words that were not sent.
 * - Suggesting turned off (Viewing, a change of role) takes nothing back: a draft the server does not have yet stays
 *   drawn, with Retry and Discard, and goes on being sent. After the person went to another page of the app, what
 *   waits is still sent from there.
 * - Undo (Mod+Z) takes back the last text: what is not sent yet goes, a suggestion that waits is withdrawn; Redo makes
 *   it again. The history of the shared document has nothing of it, because this person changes nothing there. One
 *   that somebody decided stays as it was decided, and that is said.
 * - Line breaks, formatting, drops and code blocks follow the writer's rules (`suggest-plugin.ts`).
 */
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model'
import type { Mapping } from '@tiptap/pm/transform'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Doc as YDoc, RelativePosition, XmlFragment } from 'yjs'
import { SUGGESTION_LIMITS, type CreateSuggestionBody, type SuggestionAnchorInput } from '@nexgile/platform-client'
import { N, SPEC_COLLAB_FIELD, suggestionsIn, utf8Length, yjsAdapter, type CollabDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { readableLines } from '../editor/pasted-lines'
import { beforeWord } from './beside-struck'
import { enterIn, flattenSlice, formOf, lineBreakIn, losesForm, suggestWriterKey, type SuggestRefusal } from './suggest-plugin'
import { decidesHere, isMine } from './decided-here'
import { suggestionErrorKey } from './errors'
import { REGISTER_BACKOFF_MS, registerRetryable } from './registrar'
import { statusOf } from '../../shell/errors'

/** What was being typed is finished this long after the text lost the focus. */
export const BLUR_MS = 40

/** A draft is sent this long after the last keystroke in it. */
export const DRAFT_SEND_MS = 800
/** A sent draft whose marks have not arrived after this long is taken away (the panel lists the suggestion). */
export const SENT_DRAFT_MS = 15_000

export type DraftStatus = 'editing' | 'sending' | 'sent' | 'refused'

export interface Draft {
  /** This page's name for the draft. */
  key: string
  /** The range it deletes (`from === to` for an insertion). */
  from: number
  to: number
  /** The text that goes after the range. */
  text: string
  status: DraftStatus
  /** Why it was refused (an i18n key). */
  reason?: string
  /** Refused only because nobody answered: it is sent again by itself. */
  waits?: boolean
  /** Finished, and not asked for yet: a text before it at the same place is still on its way (`isBehind`). */
  held?: boolean
  /** The suggestion it became. */
  id?: string
  /** The range in the shared document itself (`placeOf`); none in an editor without one. */
  place?: DraftPlace
  /** The last request, sent again by Retry while the draft is unchanged. */
  request?: { body: CreateSuggestionBody; idempotencyKey: string }
}

export type DraftAction =
  | { type: 'type'; from: number; to: number; text: string }
  | { type: 'backspace'; from: number; to: number }
  | { type: 'delete'; from: number; to: number }
  | { type: 'escape' }

export interface DraftEdit {
  drafts: Draft[]
  /** Drafts this action finished, to send now. */
  send: Draft[]
  /** Where the caret goes, or null to leave it. */
  caret: number | null
}

const hasContent = (d: Pick<Draft, 'from' | 'to' | 'text'>) => d.text.length > 0 || d.from < d.to

/**
 * Whether a draft made before this one touches it and is not in the document yet. The server writes each where its anchor
 * says, and this page has no anchor behind a text that it does not have: asked for at the same time, "30 minut", "e" and "s"
 * became "e30 minuts" where the first answer took longer than a pause in typing.
 */
export function isBehind(drafts: readonly Draft[], draft: Draft): boolean {
  const index = drafts.findIndex((d) => d.key === draft.key)
  return drafts.slice(0, Math.max(index, 0)).some((d) => (d.waits || d.status === 'sending' || d.status === 'sent') && d.from <= draft.to && d.to >= draft.from)
}

/** A position before the character (a whole surrogate pair) before `pos` in its block, or null at its start, after a non-text node or in a block that takes no marks. */
export function previousCharPos(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.inlineContent || !$pos.parent.type.allowsMarkType(doc.type.schema.marks[N.suggestionDelete]!)) return null
  const before = $pos.nodeBefore
  if (!before?.isText || !before.text) return null
  const text = before.text
  const low = text.charCodeAt(text.length - 1)
  const high = text.length > 1 ? text.charCodeAt(text.length - 2) : 0
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? pos - 2 : pos - 1
}

/** The position after the character after `pos`, as `previousCharPos`. */
export function nextCharPos(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.inlineContent || !$pos.parent.type.allowsMarkType(doc.type.schema.marks[N.suggestionDelete]!)) return null
  const after = $pos.nodeAfter
  if (!after?.isText || !after.text) return null
  const high = after.text.charCodeAt(0)
  const low = after.text.length > 1 ? after.text.charCodeAt(1) : 0
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? pos + 2 : pos + 1
}

/** `text` without its last character (a surrogate pair counts as one). */
function withoutLastChar(text: string): string {
  return Array.from(text).slice(0, -1).join('')
}

/** What a keystroke does to the drafts (pure: the plugin applies the result). */
export function editDrafts(drafts: readonly Draft[], doc: ProseMirrorNode, action: DraftAction, newKey: () => string): DraftEdit {
  const editing = drafts.find((d) => d.status === 'editing')
  const others = drafts.filter((d) => d !== editing)
  const send: Draft[] = []
  // letters struck one by one, and then the whole word they are in: one deletion
  const isWithin = editing !== undefined && action.type !== 'escape' && !editing.text && action.from <= editing.from && editing.to <= action.to
  const finish = (): Draft[] => {
    if (!editing || !hasContent(editing) || isWithin) return others
    const sending: Draft = { ...editing, status: 'sending' }
    send.push(sending)
    return [...others, sending]
  }
  const inEditing = (pos: number) => editing !== undefined && pos >= editing.from && pos <= editing.to
  const done = (list: Draft[], caret: number | null): DraftEdit => ({ drafts: list.filter((d) => d.status !== 'editing' || hasContent(d)), send, caret })

  switch (action.type) {
    case 'escape':
      return done(others, null)
    case 'type': {
      if (editing && action.from === action.to && inEditing(action.from)) {
        const next = { ...editing, text: editing.text + action.text }
        return done([...others, next], next.to)
      }
      const list = finish()
      const draft: Draft = { key: newKey(), from: action.from, to: action.to, text: action.text, status: 'editing' }
      return done([...list, draft], draft.to)
    }
    case 'backspace':
    case 'delete': {
      if (action.from < action.to) {
        const list = finish()
        const draft: Draft = { key: newKey(), from: action.from, to: action.to, text: '', status: 'editing' }
        return done([...list, draft], draft.to)
      }
      const caret = action.from
      if (editing && inEditing(caret)) {
        if (action.type === 'backspace') {
          if (editing.text) {
            const next = { ...editing, text: withoutLastChar(editing.text) }
            return done([...others, next], next.to)
          }
          const from = previousCharPos(doc, editing.from)
          return done([...others, from === null ? editing : { ...editing, from }], editing.to)
        }
        const to = nextCharPos(doc, editing.to)
        const next = to === null ? editing : { ...editing, to }
        return done([...others, next], next.to)
      }
      const list = finish()
      const edge = action.type === 'backspace' ? previousCharPos(doc, caret) : nextCharPos(doc, caret)
      if (edge === null) return done(list, null)
      const draft: Draft = { key: newKey(), from: Math.min(edge, caret), to: Math.max(edge, caret), text: '', status: 'editing' }
      return done([...list, draft], draft.to)
    }
  }
}

/** The two ends of a range, each tied to the character beside it: the first and the last of the range, or the one before an insertion. */
export interface DraftPlace {
  start: RelativePosition
  end: RelativePosition
}

type Binding = { doc: YDoc; type: XmlFragment; mapping: Map<unknown, unknown> } | null | undefined
const bindingOf = (state: EditorState): Binding => (ySyncPluginKey.getState(state) as { binding?: Binding } | undefined)?.binding

/**
 * Where `from..to` is in the shared document. The binding replaces the block that somebody changed, and the whole text
 * when a plugin comes or goes or a connection brings what was missed: ProseMirror's mapping then puts every place in it
 * at its end, and the words of a draft stood behind the text, where the server refuses them.
 */
export function placeOf(state: EditorState, from: number, to: number): DraftPlace | undefined {
  const binding = bindingOf(state)
  if (!binding) return undefined
  const at = (pos: number) => absolutePositionToRelativePosition(pos, binding.type, binding.mapping as never) as RelativePosition
  try {
    const end = at(to)
    if (from === to) return { start: end, end }
    // before the first character of the range, not after the one before it: what others type there stays outside
    const first = at(from + 1)
    return { start: first.item ? { ...first, assoc: 0 } : at(from), end }
  } catch {
    return undefined
  }
}

/** The range of a place now, or null when the shared document does not have it any more. */
export function rangeOfPlace(state: EditorState, place: DraftPlace): { from: number; to: number } | null {
  const binding = bindingOf(state)
  if (!binding) return null
  const at = (pos: RelativePosition) => relativePositionToAbsolutePosition(binding.doc, binding.type, pos, binding.mapping as never) as number | null
  try {
    const from = at(place.start)
    const to = at(place.end)
    return from === null || to === null ? null : { from, to: Math.max(from, to) }
  } catch {
    return null
  }
}

/** Where the shared document has a draft now, `gone` with the line it stood in, or null when it cannot say (the change's mapping does). */
type PlacedNow = { from: number; to: number } | 'gone' | null

const NO_PLACE = { status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound', waits: false } as const

/**
 * The drafts after a change of the shared document: ranges shrink rather than take in text typed at their edges; a
 * range whose text is all gone leaves the typed text as an insertion there and refuses the draft (the person decides
 * whether to send it again), and so does an insertion whose line is gone. Sent drafts whose marks arrived are taken away.
 */
export function mapDrafts(drafts: readonly Draft[], mapping: Mapping, doc: ProseMirrorNode, placed: (draft: Draft) => PlacedNow = () => null): Draft[] {
  const out: Draft[] = []
  let present: Map<string, unknown> | null = null
  for (const d of drafts) {
    if (d.status === 'sent' && d.id) {
      present ??= suggestionsIn(doc)
      if (present.has(d.id)) continue
    }
    const found = placed(d)
    const now = found === 'gone' ? null : found
    const isOpen = d.status === 'editing' || d.status === 'refused'
    if (d.from === d.to) {
      const at = now?.to ?? mapping.map(d.from, 1)
      out.push({ ...d, from: at, to: at, ...(found === 'gone' && isOpen ? NO_PLACE : {}) })
      continue
    }
    const from = now?.from ?? mapping.map(d.from, 1)
    const to = now?.to ?? Math.max(from, mapping.map(d.to, -1))
    if (from === to && isOpen) {
      if (!d.text) continue
      out.push({ ...d, from, to, ...NO_PLACE })
      continue
    }
    out.push({ ...d, from, to })
  }
  return out
}

/** The texts of these drafts that stand in the document since this change, each where its first run of letters does. */
function textsThatCame(drafts: readonly Draft[], was: ProseMirrorNode, is: ProseMirrorNode): { draft: Draft; from: number; to: number }[] {
  const waiting = drafts.filter((d) => d.text && !d.held && (d.status === 'sending' || d.status === 'sent'))
  if (waiting.length === 0) return []
  const before = suggestionsIn(was)
  const out: { draft: Draft; from: number; to: number }[] = []
  for (const s of suggestionsIn(is).values()) {
    const draft = before.has(s.id) ? undefined : waiting.find((d) => (d.id ? d.id === s.id : d.text === s.inserted))
    const inserts = s.parts.filter((part) => part.kind === 'insert' && !part.block)
    if (!draft || inserts.length === 0) continue
    let to = inserts[0]!.to
    for (const part of inserts.slice(1)) {
      if (part.from !== to) break
      to = part.to
    }
    out.push({ draft, from: inserts[0]!.from, to })
  }
  return out
}

/**
 * The drafts of `next` behind the texts that just came, where they stood behind them in `was`. The shared document cannot say
 * it: what is typed on stands at the same character as the text before it, and where the text that came begins like the
 * words after it, the shared document takes the letters of the one for those of the other.
 */
function behindWhatCame(next: readonly Draft[], was: readonly Draft[], came: ReturnType<typeof textsThatCame>, placed: (from: number, to: number) => DraftPlace | undefined): Draft[] {
  return next.map((d) => {
    const at = was.findIndex((one) => one.key === d.key)
    const old = was[at]!
    let { from, to } = d
    for (const { draft, to: end } of came) {
      const [first, edge] = [was.indexOf(draft), draft.to]
      const isInsertion = old.from === old.to
      if (first === at || (isInsertion && old.from === edge && at < first)) continue
      const after = (then: number, now: number) => (now < end ? end + then - edge : now)
      if (old.from >= edge) from = after(old.from, from)
      if (old.to > edge || (isInsertion && old.to === edge)) to = after(old.to, to)
    }
    return from === d.from && to === d.to ? d : { ...d, from, to, place: placed(from, to) }
  })
}

/** The kind and body of a draft's suggestion. */
export function draftBody(draft: Pick<Draft, 'from' | 'to' | 'text'>, anchor: SuggestionAnchorInput): CreateSuggestionBody {
  const kind = draft.text ? (draft.from < draft.to ? 'replace' : 'insert') : 'delete'
  return { kind, anchor, ...(kind === 'delete' ? {} : { text: draft.text }) }
}

/** The anchor of `from..to` in the shared document behind `state` (SPC-15's `anchorAt`), its quote when it has one. */
export function collabAnchor(kind: SpecDocumentKind, state: EditorState, from: number, to: number): SuggestionAnchorInput {
  const ystate = ySyncPluginKey.getState(state) as { doc?: CollabDoc } | undefined
  const doc = ystate?.doc
  if (!doc || !doc.getXmlFragment(SPEC_COLLAB_FIELD)) throw new Error('the editor is not bound to a shared document')
  const relative = (a: { start: unknown; end: unknown }) => ({ start: a.start, end: a.end }) as Extract<SuggestionAnchorInput, { relative: unknown }>['relative']
  try {
    const a = yjsAdapter.anchorAt(doc, kind, from, to)
    return a.quote.exact ? { relative: relative(a), quote: a.quote } : { relative: relative(a) }
  } catch (error) {
    if (!(error instanceof RangeError) || from === to) throw error
    // a range longer than a quote holds: its two ends
    return { relative: relative({ start: yjsAdapter.anchorAt(doc, kind, from, from).start, end: yjsAdapter.anchorAt(doc, kind, to, to).end }) }
  }
}

export interface RemoteApi {
  create(body: CreateSuggestionBody, idempotencyKey: string): Promise<{ id: string }>
  /** Takes a suggestion of this person back that nobody decided. */
  withdraw(id: string): Promise<unknown>
}

export interface SuggestRemoteOptions {
  api: RemoteApi
  /** The anchor of a range (`collabAnchor` in the page; tests pass their own). */
  anchor: (state: EditorState, from: number, to: number) => SuggestionAnchorInput
  t: Translate
  onRefused: (reason: SuggestRefusal | 'drop') => void
  /** Undo or Redo could not be done; the key of the sentence that says why. */
  onNotUndone?: (key: string) => void
  newKey?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The window, for `online` and for asking before a page with unsent words closes. */
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/** Undo (Mod+Z) or Redo (Mod+Shift+Z, Ctrl+Y), by the letter, or by the place of the key where the letters are not Latin. */
function historyKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return null
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : (event.code ?? '').replace(/^Key/, '').toLowerCase()
  return key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : null
}

/** The reason of a draft that nobody answered yet. */
export const NOT_SENT_YET = 'specs.suggestions.errors.notSentYet'

/** Whether nobody answered a request: no connection, a timeout, or the service away. */
function unanswered(error: unknown): boolean {
  const status = statusOf(error)
  return registerRetryable(error) && status !== 401 && status !== 429
}

/** Whether a draft goes on by itself. Of an editor that is gone only these are kept: nobody sees a refusal there. */
const isUnderway = (draft: Draft): boolean => draft.waits === true || draft.status === 'sending'

interface RemoteState {
  drafts: Draft[]
  /** False once Suggesting is off and the drafts left are only sent. */
  on: boolean
}

export const suggestRemoteKey = new PluginKey<RemoteState>('specSuggestRemote')

/** Whether what this person types is a draft for the server: Suggesting is on for someone who may not write. */
export function suggestsRemotely(state: EditorState): boolean {
  return suggestRemoteKey.getState(state)?.on === true
}

/**
 * Whether Suggesting is on for this editor, for a writer (`suggest-plugin.ts`) or for someone who may not write (this
 * file): a suggestion holds text only, so EDT-3's embeds are neither dropped, pasted as files nor replaced then.
 */
export function isSuggesting(state: EditorState): boolean {
  return suggestWriterKey.get(state) !== undefined || suggestsRemotely(state)
}

/** The drafts on an editor in Suggesting mode without write access. */
export function draftsOf(state: EditorState): readonly Draft[] {
  return suggestRemoteKey.getState(state)?.drafts ?? []
}

function draftWidget(draft: Draft, t: Translate, act: { retry(key: string): void; discard(key: string): void }): HTMLElement {
  const wrap = document.createElement('span')
  wrap.className = 'spec-suggest-draft'
  wrap.setAttribute('data-suggest-draft', draft.status)
  if (draft.text) {
    const ins = document.createElement('ins')
    ins.className = 'spec-suggest-draft-insert'
    ins.textContent = draft.text
    ins.setAttribute('aria-description', t('specs.suggestions.draft.insertion'))
    wrap.appendChild(ins)
  }
  if (draft.status === 'sending' || draft.status === 'sent') {
    const label = document.createElement('span')
    label.className = 'spec-suggest-draft-status'
    label.setAttribute('role', 'status')
    label.textContent = t('specs.suggestions.draft.sending')
    wrap.appendChild(label)
  }
  if (draft.status === 'refused') {
    const label = document.createElement('span')
    label.className = 'spec-suggest-draft-status'
    label.setAttribute('role', 'alert')
    label.setAttribute('data-suggest-draft-reason', draft.reason ?? '')
    label.textContent = t(draft.reason ?? 'specs.suggestions.errors.notApplied')
    wrap.appendChild(label)
    for (const [name, label, run] of [
      ['retry', t('specs.suggestions.draft.retry'), act.retry],
      ['discard', t('specs.suggestions.draft.discard'), act.discard],
    ] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'spec-suggest-draft-button'
      button.setAttribute('data-suggest-draft-action', name)
      button.textContent = label
      button.addEventListener('mousedown', (e) => e.preventDefault())
      button.addEventListener('click', (e) => {
        e.preventDefault()
        run(draft.key)
      })
      wrap.appendChild(button)
    }
  }
  return wrap
}

/** Chrome passes over an element with nothing in it, so it holds a sign that is not seen (WORD JOINER). */
function endOfStruck(): HTMLElement {
  const end = document.createElement('span')
  end.setAttribute('aria-hidden', 'true')
  end.textContent = '\u2060'
  return end
}

function decorationsOf(state: EditorState, t: Translate, act: { retry(key: string): void; discard(key: string): void }): DecorationSet {
  const drafts = draftsOf(state)
  if (drafts.length === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const d of drafts) {
    if (d.from < d.to) decos.push(Decoration.inline(d.from, d.to, { class: 'spec-suggest-draft-delete', 'data-suggest-draft': d.status, 'aria-description': t('specs.suggestions.draft.deletion') }))
    if (d.status === 'editing' && !d.text) {
      // the caret stands behind it, and a word that is put together there is not drawn struck through
      decos.push(Decoration.widget(d.to, endOfStruck, { side: -1, key: `${d.key}:end`, ignoreSelection: true }))
    } else {
      decos.push(
        Decoration.widget(d.to, () => draftWidget(d, t, act), {
          side: -1,
          key: `${d.key}:${d.status}:${d.reason ?? ''}:${d.text}`,
          ignoreSelection: true,
          stopEvent: (event) => (event.target as Element | null)?.closest?.('button') != null,
        }),
      )
    }
  }
  return DecorationSet.create(state.doc, decos)
}

/** Whether a slice puts in a block or a leaf, not only words. */
function holdsMoreThanText(slice: Slice): boolean {
  let found = false
  slice.content.descendants((node) => {
    if (!node.isText) found = true
    return !found
  })
  return found
}

/**
 * The range from the first text in it to the last. With everything chosen (Ctrl+A) a selection starts and ends around
 * the blocks, where no text is.
 */
function rangeOfText(doc: ProseMirrorNode, from: number, to: number): { from: number; to: number } {
  if (from === to) return { from, to }
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  const first = $from.parent.inlineContent ? from : (Selection.findFrom($from, 1, true)?.from ?? from)
  const last = $to.parent.inlineContent ? to : (Selection.findFrom($to, -1, true)?.to ?? to)
  return first < last ? { from: first, to: last } : { from, to }
}

/** Whether the range is in text that a suggestion can change: a code block takes no marks, and the server refuses it. */
function takesSuggestions({ doc }: EditorState, from: number, to: number): boolean {
  const mark = doc.type.schema.marks[N.suggestionInsert]!
  let takes = doc.resolve(from).parent.type.allowsMarkType(mark)
  doc.nodesBetween(from, to, (node) => {
    if (node.isTextblock) takes &&= node.type.allowsMarkType(mark)
    return takes && !node.isTextblock
  })
  return takes
}

/** What is pasted as text: a page as the editor read it, without what its program hides (`pasted-page.ts`), or the plain text; in an API contract the plain text as it is. */
function pastedText(slice: Slice, clipboard: DataTransfer | null, state: EditorState): string {
  const plain = clipboard?.getData('text/plain') ?? ''
  const lineBreak = lineBreakIn(state)
  const isSource = state.selection.$from.parent.type.name === N.specSource
  const text = plain && (isSource || !clipboard?.getData('text/html')) ? (isSource ? plain : readableLines(plain)) : flattenSlice(slice, '\n').content.firstChild?.text || plain
  const normal = text.replace(/\r\n?/g, '\n')
  return lineBreak ? normal : normal.replace(/\n+/g, ' ')
}

/**
 * ProseMirror reads each letter of a word that an input method puts together, and draws the text again without it: nobody saw the word
 * before it was done, and it was gone where a press elsewhere ended it. The keyboard of a phone puts every word together so. While
 * `isOn` the word stays in the page as the browser wrote it, and is read when it is done. The function returned ends that.
 */
function readWordsWhenDone(view: EditorView, isOn: () => boolean): () => void {
  // ProseMirror has no public way to wait; without its reader (a later version, a test's view) a word is read letter by letter
  const reader = (view as unknown as { domObserver?: { flush(readSelection?: boolean): void } }).domObserver
  if (!reader) return () => undefined
  const flush = reader.flush.bind(reader)
  reader.flush = (readSelection) => {
    if (!isOn() || !view.composing) flush(readSelection)
  }
  return () => {
    reader.flush = flush
  }
}

/**
 * Turns Suggesting off; `retry` and `discard` are what a refused draft's buttons do. `resume` turns it on again with the
 * drafts that are still there, and says false when none were left and it has to be installed anew.
 */
export type SuggestRemoteHandle = (() => void) & { retry(key: string): void; discard(key: string): void; resume(options: SuggestRemoteOptions): boolean }

/**
 * Turns Suggesting on for a person without write access on `editor`; the function returned turns it off (a draft
 * being typed is sent first, and one the server does not have yet stays until it does).
 */
export function installSuggestRemote(editor: Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, asked: SuggestRemoteOptions): SuggestRemoteHandle {
  let options = asked
  const view: EditorView = editor.view
  const newKey = options.newKey ?? (() => crypto.randomUUID())
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let sendTimer: unknown = null
  const sentTimers = new Map<string, unknown>()
  let on = true
  let removed = false
  /** The drafts of an editor that is gone, still to be sent. */
  let left: readonly Draft[] | null = null
  let resendTimer: unknown = null
  let resendDelay: number = REGISTER_BACKOFF_MS.first
  /** What Undo takes back and Redo makes again, the last one last. */
  let made: { id: string; body: CreateSuggestionBody }[] = []
  let undone: CreateSuggestionBody[] = []
  /** Taken back while the server had not answered: withdrawn as soon as it did. */
  const takenBack = new Set<string>()

  const readAtOnce = readWordsWhenDone(view, () => on)
  const current = (): readonly Draft[] => (editor.isDestroyed ? (left ??= draftsOf(view.state).filter(isUnderway)) : draftsOf(view.state))
  const setDrafts = (drafts: Draft[], caret: number | null = null) => {
    if (removed) return
    if (editor.isDestroyed) {
      left = drafts.filter(isUnderway)
      queueMicrotask(sendHeld)
    } else {
      let tr = view.state.tr.setMeta(suggestRemoteKey, { drafts, on } satisfies RemoteState)
      if (caret !== null) tr = tr.setSelection(TextSelection.create(tr.doc, Math.max(0, Math.min(caret, tr.doc.content.size))))
      view.dispatch(tr)
    }
    rest()
  }
  /** Takes the plugin and the listeners away once Suggesting is off and nothing is left to send. */
  const rest = () => {
    if (removed || (on && !editor.isDestroyed) || current().length > 0) return
    removed = true
    options.target?.removeEventListener('online', onOnline)
    options.target?.removeEventListener('beforeunload', onBeforeUnload)
    if (resendTimer !== null) clearTimer(resendTimer)
    if (sendTimer !== null) clearTimer(sendTimer)
    for (const h of sentTimers.values()) clearTimer(h)
    sentTimers.clear()
    readAtOnce()
    if (!editor.isDestroyed) editor.unregisterPlugin(suggestRemoteKey)
  }
  const patch = (key: string, change: Partial<Draft> | null) => {
    const drafts = current()
    if (!drafts.some((d) => d.key === key)) return rest()
    setDrafts(change === null ? drafts.filter((d) => d.key !== key) : drafts.map((d) => (d.key === key ? { ...d, ...change } : d)))
  }

  const send = (draft: Draft) => {
    let request: NonNullable<Draft['request']>
    try {
      // an editor that is gone has no place to work out: the last request says it
      const last = editor.isDestroyed ? draft.request?.body : undefined
      if (utf8Length(draft.text) > SUGGESTION_LIMITS.textBytes) throw Object.assign(new Error('too long'), { localReason: 'specs.suggestions.errors.tooLong' })
      const body = last ?? draftBody(draft, options.anchor(view.state, draft.from, draft.to))
      const same = draft.request && JSON.stringify(draft.request.body) === JSON.stringify(body)
      request = { body, idempotencyKey: same ? draft.request!.idempotencyKey : newKey() }
    } catch (error) {
      patch(draft.key, { status: 'refused', reason: (error as { localReason?: string }).localReason ?? 'specs.suggestions.errors.anchorNotFound' })
      return
    }
    const held = isBehind(current(), draft)
    patch(draft.key, { status: 'sending', waits: false, held, request })
    if (held) return
    options.api.create(request.body, request.idempotencyKey).then(
      ({ id }) => {
        resendDelay = REGISTER_BACKOFF_MS.first
        if (takenBack.delete(draft.key)) {
          withdraw({ id, body: request.body })
          return
        }
        made.push({ id, body: request.body })
        // the server sends the marks before it answers: they may be here already
        if (editor.isDestroyed || suggestionsIn(view.state.doc, id).has(id)) {
          patch(draft.key, null)
          return
        }
        patch(draft.key, { status: 'sent', id })
        // marks normally arrive within a second; the panel lists the suggestion either way
        sentTimers.set(
          draft.key,
          setTimer(() => {
            sentTimers.delete(draft.key)
            patch(draft.key, null)
          }, SENT_DRAFT_MS),
        )
      },
      (error) => {
        if (takenBack.delete(draft.key)) return
        if (!unanswered(error)) return patch(draft.key, { status: 'refused', reason: suggestionErrorKey(error) })
        patch(draft.key, { status: 'refused', reason: NOT_SENT_YET, waits: true })
        armResend()
      },
    )
  }

  const withdraw = (one: (typeof made)[number]) => {
    const settle = decidesHere([one.id])
    options.api.withdraw(one.id).then(
      () => patch(current().find((d) => d.id === one.id)?.key ?? '', null),
      (error) => {
        settle([])
        undone = undone.filter((body) => body !== one.body)
        // nobody answered: it is still there, and Undo is asked again
        if (unanswered(error)) made.push(one)
        options.onNotUndone?.(suggestionErrorKey(error))
      },
    )
  }

  /** Takes back the last text of this person: the one that is not sent, or the last suggestion. */
  const undo = () => {
    const draft = current().findLast((d) => d.status === 'editing' || d.status === 'sending' || d.waits)
    if (draft) {
      if (sendTimer !== null) clearTimer(sendTimer)
      sendTimer = null
      try {
        undone.push(draft.request?.body ?? draftBody(draft, options.anchor(view.state, draft.from, draft.to)))
      } catch {
        // its place is gone, and Redo with it
      }
      if (draft.status === 'sending' && !draft.held) takenBack.add(draft.key)
      patch(draft.key, null)
      return
    }
    // taken back in the panel already: the one before it
    made = made.filter(({ id }) => !isMine(id))
    const last = made.pop()
    if (!last) return
    undone.push(last.body)
    withdraw(last)
  }

  const redo = () => {
    const body = undone.pop()
    if (!body) return
    options.api.create(body, newKey()).then(
      ({ id }) => void made.push({ id, body }),
      (error) => {
        if (unanswered(error)) undone.push(body)
        options.onNotUndone?.(suggestionErrorKey(error))
      },
    )
  }

  /** Sends what stood behind a text that has arrived now, or that was refused or taken away. */
  const sendHeld = () => {
    if (removed) return
    for (const d of current()) if (d.held && !isBehind(current(), d)) send(d)
    if (on && !editor.isDestroyed && sendTimer === null) flushEditing()
  }

  const sendWaiting = () => {
    if (resendTimer !== null) clearTimer(resendTimer)
    resendTimer = null
    for (const d of current()) if (d.waits) send(d)
    rest()
  }

  const armResend = () => {
    if (removed || resendTimer !== null) return
    resendTimer = setTimer(sendWaiting, resendDelay)
    resendDelay = Math.min(resendDelay * 2, REGISTER_BACKOFF_MS.max)
  }

  const onOnline = () => {
    resendDelay = REGISTER_BACKOFF_MS.first
    sendWaiting()
  }
  const onBeforeUnload = (event: Event) => {
    if (current().some((d) => d.status !== 'sent' && hasContent(d))) event.preventDefault()
  }
  options.target?.addEventListener('online', onOnline)
  options.target?.addEventListener('beforeunload', onBeforeUnload)

  const armSend = () => {
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    if (!draftsOf(view.state).some((d) => d.status === 'editing')) return
    sendTimer = setTimer(() => {
      sendTimer = null
      // a word that is being put together belongs to the draft
      if (view.composing) armSend()
      else flushEditing()
    }, DRAFT_SEND_MS)
  }

  /** Sends the draft being typed; behind a text that is on its way it stays open, and takes the next letters too. */
  const flushEditing = () => {
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing && !isBehind(draftsOf(view.state), editing)) send(editing)
  }

  /** The person writes no more here: what they were typing is finished. */
  const finishEditing = () => {
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing) send(editing)
  }

  const act = (asked: DraftAction) => {
    const action = asked.type === 'escape' ? asked : { ...asked, ...rangeOfText(view.state.doc, asked.from, asked.to) }
    if (action.type !== 'escape' && !takesSuggestions(view.state, action.from, action.to)) return options.onRefused('code')
    undone = []
    const before = draftsOf(view.state)
    const edit = editDrafts(before, view.state.doc, action, newKey)
    const isWhereItWas = (d: Draft) => before.some((b) => b.key === d.key && b.from === d.from && b.to === d.to)
    setDrafts(edit.drafts.map((d) => (isWhereItWas(d) ? d : { ...d, place: placeOf(view.state, d.from, d.to) })), edit.caret)
    for (const d of edit.send) send(d)
    armSend()
  }

  const controls = {
    retry: (key: string) => {
      const draft = current().find((d) => d.key === key)
      if (draft) send(draft)
    },
    discard: (key: string) => patch(key, null),
  }

  const plugin = new Plugin<RemoteState>({
    key: suggestRemoteKey,
    state: {
      init: () => ({ drafts: [], on: true }),
      apply(tr, value, old, state) {
        const meta = tr.getMeta(suggestRemoteKey) as RemoteState | undefined
        if (meta) return meta
        if (!tr.docChanged || value.drafts.length === 0) return value
        // the binding is one object, and has the new text before it is drawn
        const next = mapDrafts(value.drafts, tr.mapping, state.doc, (d) => (d.place ? (rangeOfPlace(old, d.place) ?? 'gone') : null))
        const came = textsThatCame(value.drafts, old.doc, state.doc)
        return { ...value, drafts: came.length === 0 ? next : behindWhatCame(next, value.drafts, came, (from, to) => placeOf(old, from, to)) }
      },
    },
    view: () => ({
      update: (v) => {
        if (draftsOf(v.state).some((d) => d.held || d.status === 'editing')) queueMicrotask(sendHeld)
      },
    }),
    // The server writes a sent draft's text where the caret is, and the shared document's selection restore keeps the
    // caret before it: the next keystroke went in front of the person's own text (a sentence typed with a pause came
    // out in the wrong order) and Backspace struck the character before it (CMT-029 of the corner-case scenarios,
    // 2026-12-21). A caret at the start of the text of this person's draft that just arrived goes after it.
    appendTransaction(trs, oldState, newState) {
      const caret = newState.selection
      if (!caret.empty || !trs.some((tr) => tr.docChanged && tr.getMeta(ySyncPluginKey) !== undefined)) return null
      for (const text of textsThatCame(draftsOf(oldState), oldState.doc, newState.doc)) {
        if (text.from === caret.from) return newState.tr.setSelection(TextSelection.create(newState.doc, text.to))
      }
      return null
    },
    // the shared document changes only through the server for this person
    filterTransaction(tr: Transaction) {
      if (!on || !tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined) return true
      if (tr.steps.some((s) => !(s instanceof ReplaceStep))) options.onRefused(formOf(tr))
      // blocks a command puts in (a table, a list item) say so instead of doing nothing
      else if (tr.steps.some((s) => s instanceof ReplaceStep && holdsMoreThanText(s.slice))) options.onRefused('structure')
      return false
    },
    props: {
      decorations: (state) => decorationsOf(state, options.t, controls),
      handleTextInput(v, from, to, text) {
        if (!on) return false
        // an input method's text is taken when it is done
        if (v.composing) return true
        act({ type: 'type', from, to, text })
        return true
      },
      handleKeyDown(v, event) {
        if (!on) return false
        const step = historyKey(event)
        if (step) {
          if (step === 'undo') undo()
          else redo()
          return true
        }
        const { from, to } = v.state.selection
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const written = enterIn(v.state, draftsOf(v.state).find((d) => d.status === 'editing' && from === to && d.from <= from && from <= d.to)?.text)
          if (written) act({ type: 'type', from, to, text: written })
          else options.onRefused('structure')
          return true
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          act({ type: event.key === 'Backspace' ? 'backspace' : 'delete', from, to })
          return true
        }
        if (event.key === 'Escape' && draftsOf(v.state).some((d) => d.status === 'editing')) {
          act({ type: 'escape' })
          return true
        }
        return false
      },
      handlePaste(v, event, slice) {
        if (!on) return false
        const { from, to } = v.state.selection
        const text = pastedText(slice, event.clipboardData, v.state)
        if (text) act({ type: 'type', from, to, text })
        if (text && losesForm(slice)) options.onRefused('pasted')
        return true
      },
      handleDrop() {
        if (!on) return false
        options.onRefused('drop')
        return true
      },
      handleDOMEvents: {
        // Undo and Redo of the browser's own menu, and of a phone
        beforeinput: (_view, event) => {
          const step = event.inputType === 'historyUndo' ? undo : event.inputType === 'historyRedo' ? redo : null
          if (!on || !step) return false
          event.preventDefault()
          step()
          return true
        },
        // the last word of an input method is read a moment after the focus went; one that is back by then ends nothing
        blur: (v) => {
          setTimer(() => {
            if (!removed && !editor.isDestroyed && !v.hasFocus()) finishEditing()
          }, BLUR_MS)
          return false
        },
        // The keyboard of a phone writes a word anew that stands in the text, also for one Backspace: the word is struck, and what
        // the keyboard writes behind it is taken when it is done
        compositionupdate: beforeWord((v, isChange) => {
          const { from, to } = v.state.selection
          if (on && isChange && from < to) act({ type: 'backspace', from, to })
        }).compositionupdate!,
        cut: (v) => {
          const { from, to } = v.state.selection
          // the browser copies first; the deletion it then asks for is refused above and drafted here
          if (on && from < to) queueMicrotask(() => act({ type: 'backspace', from, to }))
          return false
        },
      },
    },
  })
  editor.registerPlugin(plugin, (p, plugins) => [p, ...plugins])

  const turnOff = () => {
    if (!on) return
    // what was being typed is sent; it stays, as every draft does that the server has not taken yet
    if (!editor.isDestroyed) finishEditing()
    on = false
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    setDrafts(current().filter((d) => d.status !== 'sent' && hasContent(d)))
  }
  const resume = (again: SuggestRemoteOptions): boolean => {
    if (removed || editor.isDestroyed) return false
    options = again
    on = true
    setDrafts([...current()])
    return true
  }
  return Object.assign(turnOff, controls, { resume })
}
