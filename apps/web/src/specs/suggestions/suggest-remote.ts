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
 * - Line breaks, formatting, drops and code blocks follow the writer's rules (`suggest-plugin.ts`).
 */
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model'
import type { Mapping } from '@tiptap/pm/transform'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { SUGGESTION_LIMITS, type CreateSuggestionBody, type SuggestionAnchorInput } from '@nexgile/platform-client'
import { N, SPEC_COLLAB_FIELD, suggestionsIn, utf8Length, yjsAdapter, type CollabDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { flattenSlice, suggestWriterKey, type SuggestRefusal } from './suggest-plugin'
import { suggestionErrorKey } from './errors'
import { REGISTER_BACKOFF_MS, registerRetryable } from './registrar'
import { statusOf } from '../../shell/errors'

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
  /** The suggestion it became. */
  id?: string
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
  const finish = (): Draft[] => {
    if (!editing || !hasContent(editing)) return others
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

/**
 * The drafts after a change of the shared document: ranges shrink rather than take in text typed at their edges; a
 * range whose text is all gone leaves the typed text as an insertion there and refuses the draft (the person decides
 * whether to send it again). Sent drafts whose marks arrived are taken away.
 */
export function mapDrafts(drafts: readonly Draft[], mapping: Mapping, doc: ProseMirrorNode): Draft[] {
  const out: Draft[] = []
  let present: Map<string, unknown> | null = null
  for (const d of drafts) {
    if (d.status === 'sent' && d.id) {
      present ??= suggestionsIn(doc)
      if (present.has(d.id)) continue
    }
    if (d.from === d.to) {
      const at = mapping.map(d.from, 1)
      out.push({ ...d, from: at, to: at })
      continue
    }
    const from = mapping.map(d.from, 1)
    const to = Math.max(from, mapping.map(d.to, -1))
    if (from === to && (d.status === 'editing' || d.status === 'refused')) {
      if (!d.text) continue
      out.push({ ...d, from, to, status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound', waits: false })
      continue
    }
    out.push({ ...d, from, to })
  }
  return out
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
}

export interface SuggestRemoteOptions {
  api: RemoteApi
  /** The anchor of a range (`collabAnchor` in the page; tests pass their own). */
  anchor: (state: EditorState, from: number, to: number) => SuggestionAnchorInput
  t: Translate
  onRefused: (reason: SuggestRefusal | 'drop') => void
  newKey?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The window, for `online` and for asking before a page with unsent words closes. */
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/** The reason of a draft that nobody answered yet. */
export const NOT_SENT_YET = 'specs.suggestions.errors.notSentYet'

/** Whether nobody answered a request: no connection, a timeout, or the service away. */
function unanswered(error: unknown): boolean {
  const status = statusOf(error)
  return registerRetryable(error) && status !== 401 && status !== 429
}

interface RemoteState {
  drafts: Draft[]
}

export const suggestRemoteKey = new PluginKey<RemoteState>('specSuggestRemote')

/**
 * Whether Suggesting is on for this editor, for a writer (`suggest-plugin.ts`) or for someone who may not write (this
 * file): a suggestion holds text only, so EDT-3's embeds are neither dropped, pasted as files nor replaced then.
 */
export function isSuggesting(state: EditorState): boolean {
  return suggestWriterKey.get(state) !== undefined || suggestRemoteKey.get(state) !== undefined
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

function decorationsOf(state: EditorState, t: Translate, act: { retry(key: string): void; discard(key: string): void }): DecorationSet {
  const drafts = draftsOf(state)
  if (drafts.length === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const d of drafts) {
    if (d.from < d.to) decos.push(Decoration.inline(d.from, d.to, { class: 'spec-suggest-draft-delete', 'data-suggest-draft': d.status, 'aria-description': t('specs.suggestions.draft.deletion') }))
    if (d.text || d.status !== 'editing') {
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

/** Line breaks go into paragraphs only. */
function lineBreakAt(state: EditorState): string | null {
  return state.selection.$from.parent.type.name === N.paragraph ? '\n' : null
}

function pastedText(slice: Slice, plain: string, lineBreak: string | null): string {
  const text = plain || flattenSlice(slice, '\n').content.textBetween(0, flattenSlice(slice, '\n').content.size)
  const normal = text.replace(/\r\n?/g, '\n')
  return lineBreak ? normal : normal.replace(/\n+/g, ' ')
}

/** Turns Suggesting off; `retry` and `discard` are what a refused draft's buttons do. */
export type SuggestRemoteHandle = (() => void) & { retry(key: string): void; discard(key: string): void }

/**
 * Turns Suggesting on for a person without write access on `editor`; the function returned turns it off (a draft
 * being typed is sent first).
 */
export function installSuggestRemote(editor: Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, options: SuggestRemoteOptions): SuggestRemoteHandle {
  const view: EditorView = editor.view
  const newKey = options.newKey ?? (() => crypto.randomUUID())
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let sendTimer: unknown = null
  const sentTimers = new Map<string, unknown>()
  let removed = false
  let resendTimer: unknown = null
  let resendDelay: number = REGISTER_BACKOFF_MS.first

  const setDrafts = (drafts: Draft[], caret: number | null = null) => {
    if (removed || editor.isDestroyed) return
    let tr = view.state.tr.setMeta(suggestRemoteKey, { drafts })
    if (caret !== null) tr = tr.setSelection(TextSelection.create(tr.doc, Math.max(0, Math.min(caret, tr.doc.content.size))))
    view.dispatch(tr)
  }
  const patch = (key: string, change: Partial<Draft> | null) => {
    const drafts = draftsOf(view.state)
    if (!drafts.some((d) => d.key === key)) return
    setDrafts(change === null ? drafts.filter((d) => d.key !== key) : drafts.map((d) => (d.key === key ? { ...d, ...change } : d)))
  }

  const send = (draft: Draft) => {
    let request: NonNullable<Draft['request']>
    try {
      if (utf8Length(draft.text) > SUGGESTION_LIMITS.textBytes) throw Object.assign(new Error('too long'), { localReason: 'specs.suggestions.errors.tooLong' })
      const body = draftBody(draft, options.anchor(view.state, draft.from, draft.to))
      const same = draft.request && JSON.stringify(draft.request.body) === JSON.stringify(body)
      request = { body, idempotencyKey: same ? draft.request!.idempotencyKey : newKey() }
    } catch (error) {
      patch(draft.key, { status: 'refused', reason: (error as { localReason?: string }).localReason ?? 'specs.suggestions.errors.anchorNotFound' })
      return
    }
    patch(draft.key, { status: 'sending', waits: false, request })
    options.api.create(request.body, request.idempotencyKey).then(
      (made) => {
        resendDelay = REGISTER_BACKOFF_MS.first
        // the server sends the marks before it answers: they may be here already
        if (suggestionsIn(view.state.doc, made.id).has(made.id)) {
          patch(draft.key, null)
          return
        }
        patch(draft.key, { status: 'sent', id: made.id })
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
        if (!unanswered(error)) return patch(draft.key, { status: 'refused', reason: suggestionErrorKey(error) })
        patch(draft.key, { status: 'refused', reason: NOT_SENT_YET, waits: true })
        armResend()
      },
    )
  }

  const sendWaiting = () => {
    if (resendTimer !== null) clearTimer(resendTimer)
    resendTimer = null
    for (const d of draftsOf(view.state)) if (d.waits) send(d)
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
    if (draftsOf(view.state).some((d) => d.status !== 'sent' && hasContent(d))) event.preventDefault()
  }
  options.target?.addEventListener('online', onOnline)
  options.target?.addEventListener('beforeunload', onBeforeUnload)

  const armSend = () => {
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    if (!draftsOf(view.state).some((d) => d.status === 'editing')) return
    sendTimer = setTimer(() => {
      sendTimer = null
      flushEditing()
    }, DRAFT_SEND_MS)
  }

  const flushEditing = () => {
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing) send(editing)
  }

  const act = (asked: DraftAction) => {
    const action = asked.type === 'escape' ? asked : { ...asked, ...rangeOfText(view.state.doc, asked.from, asked.to) }
    if (action.type !== 'escape' && !takesSuggestions(view.state, action.from, action.to)) return options.onRefused('code')
    const edit = editDrafts(draftsOf(view.state), view.state.doc, action, newKey)
    setDrafts(edit.drafts, edit.caret)
    for (const d of edit.send) send(d)
    armSend()
  }

  const controls = {
    retry: (key: string) => {
      const draft = draftsOf(view.state).find((d) => d.key === key)
      if (draft) send(draft)
    },
    discard: (key: string) => patch(key, null),
  }

  const plugin = new Plugin<RemoteState>({
    key: suggestRemoteKey,
    state: {
      init: () => ({ drafts: [] }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(suggestRemoteKey) as RemoteState | undefined
        if (meta) return meta
        if (!tr.docChanged || value.drafts.length === 0) return value
        return { drafts: mapDrafts(value.drafts, tr.mapping, state.doc) }
      },
    },
    // The server writes a sent draft's text where the caret is, and the shared document's selection restore keeps the
    // caret before it: the next keystroke went in front of the person's own text (a sentence typed with a pause came
    // out in the wrong order) and Backspace struck the character before it (CMT-029 of the corner-case scenarios,
    // 2026-12-21). A caret at the start of the text of this person's draft that just arrived goes after it.
    appendTransaction(trs, oldState, newState) {
      const caret = newState.selection
      if (!caret.empty || !trs.some((tr) => tr.docChanged && tr.getMeta(ySyncPluginKey) !== undefined)) return null
      const waiting = draftsOf(oldState).filter((d) => d.text && (d.status === 'sending' || d.status === 'sent'))
      if (waiting.length === 0) return null
      const before = suggestionsIn(oldState.doc)
      for (const s of suggestionsIn(newState.doc).values()) {
        if (before.has(s.id) || !waiting.some((d) => (d.id ? d.id === s.id : d.text === s.inserted))) continue
        const inserts = s.parts.filter((part) => part.kind === 'insert' && !part.block)
        if (inserts[0]?.from !== caret.from) continue
        let end = inserts[0].to
        for (const part of inserts.slice(1)) {
          if (part.from !== end) break
          end = part.to
        }
        return newState.tr.setSelection(TextSelection.create(newState.doc, end))
      }
      return null
    },
    // the shared document changes only through the server for this person
    filterTransaction(tr: Transaction) {
      if (!tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined) return true
      if (tr.steps.some((s) => !(s instanceof ReplaceStep))) options.onRefused('formatting')
      // blocks a command puts in (a table, a list item) say so instead of doing nothing
      else if (tr.steps.some((s) => s instanceof ReplaceStep && holdsMoreThanText(s.slice))) options.onRefused('structure')
      return false
    },
    props: {
      decorations: (state) => decorationsOf(state, options.t, controls),
      handleTextInput(v, from, to, text) {
        // an input method's text is taken when it is done
        if (v.composing) return true
        act({ type: 'type', from, to, text })
        return true
      },
      handleKeyDown(v, event) {
        const { from, to } = v.state.selection
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const lineBreak = lineBreakAt(v.state)
          if (lineBreak) act({ type: 'type', from, to, text: lineBreak })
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
        const { from, to } = v.state.selection
        const text = pastedText(slice, event.clipboardData?.getData('text/plain') ?? '', lineBreakAt(v.state))
        if (text) act({ type: 'type', from, to, text })
        return true
      },
      handleDrop() {
        options.onRefused('drop')
        return true
      },
      handleDOMEvents: {
        blur: () => {
          flushEditing()
          return false
        },
        cut: (v) => {
          const { from, to } = v.state.selection
          // the browser copies first; the deletion it then asks for is refused above and drafted here
          if (from < to) queueMicrotask(() => act({ type: 'backspace', from, to }))
          return false
        },
      },
    },
  })
  editor.registerPlugin(plugin, (p, plugins) => [p, ...plugins])

  const remove = () => {
    if (removed) return
    // what was being typed is sent; its answer is no longer shown here
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing && !editor.isDestroyed) {
      try {
        const body = draftBody(editing, options.anchor(view.state, editing.from, editing.to))
        void options.api.create(body, newKey()).catch(() => undefined)
      } catch {
        // an anchor that cannot be read leaves the draft unsent
      }
    }
    removed = true
    options.target?.removeEventListener('online', onOnline)
    options.target?.removeEventListener('beforeunload', onBeforeUnload)
    if (resendTimer !== null) clearTimer(resendTimer)
    if (sendTimer !== null) clearTimer(sendTimer)
    for (const h of sentTimers.values()) clearTimer(h)
    sentTimers.clear()
    if (!editor.isDestroyed) editor.unregisterPlugin(suggestRemoteKey)
  }
  return Object.assign(remove, controls)
}
