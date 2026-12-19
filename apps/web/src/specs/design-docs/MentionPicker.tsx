/**
 * `@` in a document (DOC-4): typing `@` at the start of a block, or after a space or an opening bracket, opens the
 * mention picker. It searches the project as the person types (`specs.designDocs.mentionTargets`: documents, work
 * items by key or title, knowledge files, feedback items and themes) and lists the matches by kind. Choosing a
 * document offers its headings next ("Whole document" first). The choice replaces the `@` with a plain Markdown link
 * (`mentionLink`): a relative link to the document's file (with `#heading`), or the item's address in the web app
 * with its key as text. Escape closes the picker and leaves the `@` as typed. An address such as `ana@example.com`
 * never opens it.
 *
 * Also opened from the document toolbar ("Mention"), where the link goes at the cursor.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Doc as YDoc, RelativePosition, XmlFragment } from 'yjs'
import { N } from '@nexgile/spec-editor'
import { MENTION_LIMITS, MENTION_TARGET_KINDS, type MentionTarget } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { codeOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { headingsOfMarkdown, mentionLink, chipOfTarget, startsMention, statusKey, TARGET_KIND_KEYS, type PickedHeading } from './mentions-model'
import { rememberMention } from './mentions-store'
import { linksView } from './links-store'
import { focusAfterDialog } from './CodeLinkPicker'

interface OpenMention {
  documentId: string
  /** Where the typed `@` is (replaced by the link), or null: the link goes at the cursor. */
  at: number | null
  /** The typed `@` in the shared document (`anchorOf`), which follows everyone's edits; null without one. */
  anchor: RelativePosition | null
}

let open: OpenMention | null = null
const listeners = new Set<() => void>()

function setOpen(next: OpenMention | null): void {
  open = next
  for (const l of [...listeners]) l()
}

export function openMentionPicker(documentId: string, at: number | null = null, anchor: RelativePosition | null = null): void {
  setOpen({ documentId, at, anchor })
}

interface SyncBinding {
  doc: YDoc
  type: XmlFragment
  mapping: Map<unknown, unknown>
}

const bindingOf = (state: EditorState): SyncBinding | null => (ySyncPluginKey.getState(state) as { binding?: SyncBinding } | undefined)?.binding ?? null

/**
 * The `@` at `at` as a position of the shared document (Yjs's relative position of the character after it, tied to
 * the `@` itself): where it is after anyone's edits while the picker is open. Null in an editor without collaboration.
 */
export function anchorOf(state: EditorState, at: number): RelativePosition | null {
  const binding = bindingOf(state)
  if (!binding) return null
  try {
    return absolutePositionToRelativePosition(at + 1, binding.type, binding.mapping as never)
  } catch {
    return null
  }
}

/** Where the `@` of `anchor` is now, or null (no collaboration, or the `@` was deleted). */
export function anchorPosition(state: EditorState, anchor: RelativePosition | null): number | null {
  const binding = anchor ? bindingOf(state) : null
  if (!binding || !anchor) return null
  try {
    const after = relativePositionToAbsolutePosition(binding.doc, binding.type, anchor, binding.mapping as never)
    return after === null ? null : after - 1
  } catch {
    return null
  }
}

function useOpenMention(documentId: string): OpenMention | null {
  const current = useSyncExternalStore(
    l => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
    () => null,
  )
  return current?.documentId === documentId ? current : null
}

export const mentionTriggerKey = new PluginKey('specMentionTrigger')

/** `@` typed where a mention can start opens the picker (the `@` is typed as usual; the choice replaces it). */
export function mentionTriggerPlugin(documentId: string, onOpen: (at: number, view: EditorView) => void = (at, view) => openMentionPicker(documentId, at, anchorOf(view.state, at))): Plugin {
  return new Plugin({
    key: mentionTriggerKey,
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== '@' || !view.editable || view.composing || from !== to) return false
        const $from = view.state.doc.resolve(from)
        // not in a code block, nor in code text
        if (!$from.parent.isTextblock || $from.parent.type.name === N.specCodeBlock || $from.parent.type.spec.code) return false
        if ($from.marks().some(m => m.type.name === N.code)) return false
        const before = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ')
        if (!startsMention(before)) return false
        // after the `@` is in the document
        setTimeout(() => onOpen(from, view), 0)
        return false
      },
    },
  })
}

/**
 * Puts the link where the typed `@` is (when it is still there), else at the cursor or on the selection. Someone else's
 * edit while the picker is open moves the `@`: it is looked for where the shared document says it is now (`anchor`),
 * then just before the cursor, then at `at`.
 */
export function insertMention(editor: Pick<Editor, 'state' | 'view' | 'isEditable'>, at: number | null, href: string, text: string, anchor: RelativePosition | null = null): boolean {
  if (!editor.isEditable) return false
  const { state } = editor
  const mark = state.schema.marks[N.link]?.create({ href, title: null })
  if (!mark) return false
  const node = state.schema.text(text, [mark])
  const isAt = (pos: number) => pos >= 0 && pos < state.doc.content.size && state.doc.textBetween(pos, pos + 1) === '@'
  const typed = at === null ? null : [anchorPosition(state, anchor) ?? -1, state.selection.empty ? state.selection.from - 1 : -1, at].find(isAt) ?? null
  let tr
  if (typed !== null) tr = state.tr.replaceWith(typed, typed + 1, node)
  else {
    const { from, to, empty } = state.selection
    tr = empty ? state.tr.insert(from, node) : state.tr.replaceWith(from, to, node)
  }
  // the caret right after the link (someone else's edit may have left it elsewhere), and the link's mark ends with
  // it: what is typed next is plain text
  const end = tr.mapping.map(typed !== null ? typed + 1 : state.selection.to)
  tr = tr.setSelection(TextSelection.create(tr.doc, end)).setStoredMarks([])
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

/** How long typing settles before the project is searched. */
export const MENTION_SEARCH_DEBOUNCE_MS = 150

type Row = { type: 'target'; target: MentionTarget } | { type: 'heading'; heading: PickedHeading | null }

export interface MentionPickerProps {
  orgId: string
  projectId: string
  documentId: string
  client?: Pick<SpecsClient, 'call'>
  onChoose(target: MentionTarget, heading: PickedHeading | null): void
  onClose(): void
}

export function MentionPickerDialog({ orgId, projectId, documentId, client = platform, onChoose, onClose }: MentionPickerProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [q, setQ] = useState('')
  const [targets, setTargets] = useState<MentionTarget[]>([])
  const [active, setActive] = useState(0)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  /** A chosen document: its headings are offered next. */
  const [chosen, setChosen] = useState<{ target: MentionTarget; headings: PickedHeading[] | null } | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal()
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    let stale = false
    const query = q.trim()
    if (!query || chosen) {
      if (!chosen) {
        setTargets([])
        setState('idle')
      }
      return
    }
    const timer = setTimeout(async () => {
      setState('loading')
      try {
        const found = await client.call('specs.designDocs.mentionTargets', { params: { orgId, projectId }, query: { q: query.slice(0, MENTION_LIMITS.queryChars) } })
        if (stale) return
        const order = (k: MentionTarget['kind']) => MENTION_TARGET_KINDS.indexOf(k)
        setTargets(found.items.filter(i => i.documentId !== documentId).sort((a, b) => order(a.kind) - order(b.kind)))
        setActive(0)
        setState('ready')
        setErrorKey(null)
      } catch (error) {
        if (stale) return
        setErrorKey(codeOf(error) === 'rate_limited' ? 'specs.mentions.picker.tooFast' : 'specs.mentions.picker.failed')
        setState('error')
      }
    }, MENTION_SEARCH_DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [client, chosen, documentId, orgId, projectId, q])

  const chooseDocument = async (target: MentionTarget) => {
    setChosen({ target, headings: null })
    setActive(0)
    try {
      const detail = await client.call('specs.document.get', { params: { orgId, documentId: target.documentId! } })
      setChosen({ target, headings: headingsOfMarkdown(detail.markdown) })
    } catch {
      // the whole document can still be chosen
      setChosen({ target, headings: [] })
    }
  }

  const rows: Row[] = chosen ? [{ type: 'heading', heading: null }, ...(chosen.headings ?? []).map(heading => ({ type: 'heading' as const, heading }))] : targets.map(target => ({ type: 'target' as const, target }))

  const choose = (row: Row | undefined) => {
    if (!row) return
    if (row.type === 'heading') return onChoose(chosen!.target, row.heading)
    if (row.target.kind === 'document') return void chooseDocument(row.target)
    onChoose(row.target, null)
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive(a => Math.min(a + 1, rows.length - 1))
    else if (event.key === 'ArrowUp') setActive(a => Math.max(a - 1, 0))
    else if (event.key === 'Enter') choose(rows[active])
    else if (event.key === 'Backspace' && chosen && q === '') setChosen(null)
    else return
    event.preventDefault()
  }

  const title = chosen ? t('specs.mentions.picker.headingsTitle', { title: chosen.target.title }) : t('specs.mentions.picker.title')
  const listId = `${id}-list`
  const status =
    state === 'error' && errorKey
      ? t(errorKey)
      : chosen && chosen.headings === null
        ? t('specs.mentions.picker.loadingHeadings')
        : !chosen && state === 'ready' && targets.length === 0
          ? t('specs.mentions.picker.none')
          : !chosen && state === 'idle'
            ? t('specs.mentions.picker.typeToSearch')
            : ''
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      className="w-full max-w-xl rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim"
      data-mention-picker=""
    >
      <div className="flex flex-col gap-3 p-5">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{title}</h2>
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{chosen ? t('specs.mentions.picker.headingsLabel') : t('specs.mentions.picker.label')}</label>
        <input
          id={`${id}-q`}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          maxLength={MENTION_LIMITS.queryChars}
          value={chosen ? '' : q}
          readOnly={chosen !== null}
          onChange={event => setQ(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-mention-query=""
        />
        <ul id={listId} role="listbox" aria-label={title} className="max-h-80 overflow-y-auto" data-mention-results={chosen ? 'headings' : state}>
          {rows.map((row, i) => {
            const previous = rows[i - 1]
            const kind = row.type === 'target' ? row.target.kind : null
            const startsGroup = kind !== null && (previous?.type !== 'target' || previous.target.kind !== kind)
            const label = row.type === 'heading' ? (row.heading ? row.heading.text : t('specs.mentions.picker.wholeDocument')) : row.target.kind === 'document' ? row.target.specTitle ? `${row.target.specTitle}: ${row.target.title}` : row.target.title : row.target.title
            const sk = row.type === 'target' ? statusKey(row.target.kind, row.target.status) : null
            const detail = row.type === 'target' ? [row.target.kind === 'document' || row.target.kind === 'knowledge' ? null : row.target.ref, sk ? t(sk) : null].filter(Boolean).join(' · ') : ''
            return (
              <li
                key={row.type === 'target' ? `${row.target.kind}:${row.target.ref ?? row.target.documentId}` : `h:${row.heading?.slug ?? ''}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={event => event.preventDefault()}
                onClick={() => choose(row)}
                className={`flex cursor-pointer flex-col rounded-md px-2 py-1.5 ${i === active ? 'bg-accent/10' : ''}`}
                data-mention-choice={row.type === 'target' ? row.target.kind : 'heading'}
              >
                {startsGroup && kind && <span className="text-label-sm font-semibold uppercase text-foreground/70" data-mention-group={kind}>{t(TARGET_KIND_KEYS[kind])}</span>}
                <span className="text-label-sm font-medium">{label}</span>
                {detail && <span className="text-label-sm text-foreground/70">{detail}</span>}
              </li>
            )
          })}
        </ul>
        <p className="text-label-sm text-foreground/70" aria-live="polite" data-mention-status="">{status}</p>
        <div className="flex justify-end gap-2">
          {chosen && <SecondaryButton onClick={() => setChosen(null)}>{t('specs.mentions.picker.back')}</SecondaryButton>}
          <SecondaryButton onClick={onClose}>{t('specs.mentions.picker.cancel')}</SecondaryButton>
        </div>
      </div>
    </dialog>
  )
}

/** The picker of one editor; rendered by the document page (through `DesignDocsHost`) while it is open. */
export function MentionPickerHost({ orgId, projectId, documentId, orgSlug, projectKey, editor }: { orgId: string; projectId: string; documentId: string; orgSlug: string | null; projectKey: string | null; editor: Editor | null }) {
  const picker = useOpenMention(documentId)
  useEffect(() => () => {
    if (open?.documentId === documentId) setOpen(null)
  }, [documentId])
  if (!picker || !editor) return null
  const close = () => {
    setOpen(null)
    focusAfterDialog(editor)
  }
  return (
    <MentionPickerDialog
      orgId={orgId}
      projectId={projectId}
      documentId={documentId}
      onClose={close}
      onChoose={(target, heading) => {
        if (editor.isDestroyed || !editor.isEditable || !orgSlug || !projectKey) return close()
        const filePath = linksView(documentId).list?.filePath ?? null
        const link = mentionLink(target, { origin: window.location.origin, orgSlug, projectKey, filePath }, heading)
        close()
        if (!link) return
        if (insertMention(editor, picker.at, link.href, link.text, picker.anchor)) rememberMention(documentId, chipOfTarget(target, link, heading))
      }}
    />
  )
}
