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
 *
 * `#` and a letter (DOC-3), where a mention can start and while the project's registry or this document has a
 * component or model, opens the same picker for the registry's names (the letter is its first query): the choice
 * replaces the `#` and the letter with `[#Name](…/design/components/Name)`. `#12` and `# ` (a heading) never open it.
 *
 * AGT-4.3: Ask the agent's box opens the same dialog for its `@` (`MentionPickerDialog` with `kinds`, without
 * components, and `people`: the project's members, matched by name as the person types).
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Doc as YDoc, RelativePosition, XmlFragment } from 'yjs'
import { N } from '@nexgile/spec-editor'
import { MENTION_LIMITS, MENTION_TARGET_KINDS, type MentionTarget, type MentionTargetKind } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { DIALOG_SCROLL_LAYOUT, DIALOG_SURFACE, DialogSections, showDialog } from '../../settings/components/DialogSections'
import { keepsItsPlace } from '../../settings/components/dialog-place'
import { platform } from '../../shell/platform'
import { codeOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { folded, holdsWords } from '../../shell/find-words'
import { blockNamesOf } from './DesignBlockView'
import { headingsOfMarkdown, mentionLink, chipOfTarget, startsComponentMention, startsMention, statusKey, TARGET_KIND_KEYS, targetName, tellTargetsApart, typedAfterAt, type PickedHeading } from './mentions-model'
import { rememberMention } from './mentions-store'
import { linksView } from './links-store'
import { compareNames, nameAndTell } from '../by-name'
import { afterCodeBlock, focusAfterDialog } from './CodeLinkPicker'

export type MentionMode = 'item' | 'component'

interface OpenMention {
  documentId: string
  /** Where the typed `@` (or `#` and a letter) is (replaced by the link), or null: the link goes at the cursor. */
  at: number | null
  /** The typed `@` in the shared document (`anchorOf`), which follows everyone's edits; null without one. */
  anchor: RelativePosition | null
  /** `@`: documents and items; `#`: the component registry (DOC-3). */
  mode: MentionMode
  /** What was typed (`@`, or `#` and its letter): the text the link replaces. */
  typed: string
}

let open: OpenMention | null = null
const listeners = new Set<() => void>()

function setOpen(next: OpenMention | null): void {
  open = next
  for (const l of [...listeners]) l()
}

export function openMentionPicker(documentId: string, at: number | null = null, anchor: RelativePosition | null = null, mode: MentionMode = 'item', typed = '@'): void {
  setOpen({ documentId, at, anchor, mode, typed })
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
 * `#` and a letter typed where a mention can start (DOC-3) open the picker of the registry's names, while there is one
 * (`BlockNames.hasNames`). The `#` and the letter are typed as usual; the choice replaces them.
 */
export const componentTriggerKey = new PluginKey('specComponentTrigger')

export function componentTriggerPlugin(documentId: string): Plugin {
  return new Plugin({
    key: componentTriggerKey,
    props: {
      handleTextInput(view, from, to, text) {
        if (!view.editable || view.composing || from !== to || from < 1) return false
        const $from = view.state.doc.resolve(from)
        if (!$from.parent.isTextblock || $from.parent.type.name === N.specCodeBlock || $from.parent.type.spec.code) return false
        if ($from.marks().some(m => m.type.name === N.code || m.type.name === N.link)) return false
        const before = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ')
        if (!startsComponentMention(before, text) || !blockNamesOf(view).hasNames()) return false
        const at = from - 1
        // after the letter is in the document, with what else was typed of the name by then (the picker searches it)
        setTimeout(() => openMentionPicker(documentId, at, anchorOf(view.state, at), 'component', `#${typedComponentName(view.state.doc, at) || text}`), 0)
        return false
      },
    },
  })
}

/**
 * Puts the link where the typed `@` (or `#` and its letter: `typedText`) is (when it is still there), else at the
 * cursor or on the selection. Someone else's edit while the picker is open moves it: it is looked for where the shared
 * document says it is now (`anchor`), then just before the cursor, then at `at`.
 */
export function insertMention(editor: Pick<Editor, 'state' | 'view' | 'isEditable'>, at: number | null, href: string, text: string, anchor: RelativePosition | null = null, typedText = '@'): boolean {
  if (!editor.isEditable) return false
  const { state } = editor
  const mark = state.schema.marks[N.link]?.create({ href, title: null })
  if (!mark) return false
  const node = state.schema.text(text, [mark])
  const length = typedText.length
  const isAt = (pos: number) => pos >= 0 && pos + length <= state.doc.content.size && state.doc.textBetween(pos, pos + length) === typedText
  const typed = at === null ? null : [anchorPosition(state, anchor) ?? -1, state.selection.empty ? state.selection.from - length : -1, at].find(isAt) ?? null
  // `#`'s name goes on past its first letter when it was typed faster than the picker took the keyboard (`#Bil`): the
  // link replaces the whole name typed in the document, not only `#B`
  const typedEnd = typed === null ? null : typed + length + (typedText.startsWith('#') ? nameRunAfter(state.doc, typed + length) : 0)
  let tr
  if (typed !== null && typedEnd !== null) tr = state.tr.replaceWith(typed, typedEnd, node)
  else {
    // Mention in the toolbar, from inside a code block or a diagram, whose text is no link
    const after = afterCodeBlock(state, text, [mark])
    if (after) {
      editor.view.dispatch(after.setStoredMarks([]).scrollIntoView())
      return true
    }
    const { from, to, empty } = state.selection
    tr = empty ? state.tr.insert(from, node) : state.tr.replaceWith(from, to, node)
  }
  // the caret right after the link (someone else's edit may have left it elsewhere), and the link's mark ends with
  // it: what is typed next is plain text
  const end = tr.mapping.map(typedEnd ?? state.selection.to)
  tr = tr.setSelection(TextSelection.create(tr.doc, end)).setStoredMarks([])
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

/** What stands between the typed `@` and the caret (`typedAfterAt`), wherever others' edits have moved both. */
export function typedMention(state: EditorState, at: number | null, anchor: RelativePosition | null = null): string {
  const { selection, doc } = state
  const from = at === null ? null : (anchorPosition(state, anchor) ?? at)
  if (from === null || !selection.empty || from < 0 || from > doc.content.size) return ''
  const $from = doc.resolve(from)
  if (!$from.parent.isTextblock || !$from.sameParent(selection.$from)) return ''
  return typedAfterAt($from.parent.textBetween(0, $from.parent.content.size, '\n', '\ufffc'), $from.parentOffset, selection.$from.parentOffset)
}

/** How many characters of a component's name (letters, digits, `_`, `.`, `-`) follow `pos` in its text block. */
export function nameRunAfter(doc: ProseMirrorNode, pos: number): number {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.isTextblock) return 0
  const rest = $pos.parent.textBetween($pos.parentOffset, $pos.parent.content.size, '\n', '\ufffc')
  return /^[\p{L}\p{N}_.-]*/u.exec(rest)![0].length
}

/** The name typed after `#` at `at` (the `#` and its first letter, and what followed before the picker opened). */
export function typedComponentName(doc: ProseMirrorNode, at: number): string {
  if (at < 0 || at + 2 > doc.content.size) return ''
  const first = doc.textBetween(at, at + 2)
  if (!first.startsWith('#')) return ''
  return doc.textBetween(at + 1, at + 2 + nameRunAfter(doc, at + 2))
}

/** How long typing settles before the project is searched. */
export const MENTION_SEARCH_DEBOUNCE_MS = 150

/** AGT-4.3: a member of the project the picker offers (Ask the agent's `@`). */
export interface MentionPerson {
  userId: string
  name: string
}

/** How many members match at most, as for each kind of item. */
export const MENTION_PEOPLE_MAX = MENTION_LIMITS.targetsPerKind

/** The members whose name holds the query (letter case, accents and apostrophes aside), the ones it starts first. */
export function matchPeople(people: readonly MentionPerson[], query: string, max: number = MENTION_PEOPLE_MAX): MentionPerson[] {
  const q = folded(query.trim())
  if (!q) return []
  const hits = people.filter((p) => holdsWords(query, p.name))
  const starts = (p: MentionPerson) => (folded(p.name).startsWith(q) || folded(p.name).split(/\s+/).some((w) => w.startsWith(q)) ? 0 : 1)
  return hits.sort((a, b) => starts(a) - starts(b) || compareNames(a.name, b.name)).slice(0, max)
}

type Row = { type: 'target'; target: MentionTarget } | { type: 'heading'; heading: PickedHeading | null } | { type: 'person'; person: MentionPerson }

export interface MentionPickerProps {
  orgId: string
  projectId: string
  /** The document the mention goes in (it is not offered); null: none (Ask the agent's box). */
  documentId: string | null
  /** `component`: `#`'s picker of the registry's names (DOC-3), searched from `initialQuery`. */
  mode?: MentionMode
  initialQuery?: string
  /** What was typed after the `@` before the dialog took the keyboard, read once it has it: the first query. */
  typedSoFar?(): string
  client?: Pick<SpecsClient, 'call'>
  /** AGT-4.3: only these kinds of what the search finds (Ask the agent: not components). */
  kinds?: readonly MentionTargetKind[]
  /** AGT-4.3: the project's members, offered after the items (null while they load). */
  people?: readonly MentionPerson[] | null
  /** That they could not be read, with Retry: "nothing matches" would else say that the project has nobody of this name. */
  peopleNotRead?: ReactNode
  onChoosePerson?(person: MentionPerson): void
  /** AGT-4.3: the dialog's title, instead of "Mention". */
  title?: string
  /** `tell`: what tells the document or file from another one of its name (null: no other has it). */
  onChoose(target: MentionTarget, heading: PickedHeading | null, tell: string | null): void
  onClose(): void
}

export function MentionPickerDialog({ orgId, projectId, documentId, mode = 'item', initialQuery = '', typedSoFar, client = platform, kinds, people, peopleNotRead, onChoosePerson, title: titleOverride, onChoose, onClose }: MentionPickerProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [q, setQ] = useState(initialQuery)
  const components = mode === 'component'
  const [targets, setTargets] = useState<MentionTarget[]>([])
  /** What the search found, with the document itself, from which another one of its name is told apart too. */
  const [found, setFound] = useState<readonly MentionTarget[]>([])
  const tells = useMemo(() => tellTargetsApart(found, t('specs.search.named.kind.orgKnowledge')), [found, t])
  /** More were found than the server gives of a kind. */
  const [hasMore, setHasMore] = useState(false)
  /** The words `targets` were found for: they stay on the screen until those of the words typed since then come. */
  const [foundFor, setFoundFor] = useState('')
  /** Enter came before the results of the words in the box: it takes the first of them, never one of the words before. */
  const enterWaits = useRef(false)
  const [active, setActive] = useState(0)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  /** A chosen document: its headings are offered next. */
  const [chosen, setChosen] = useState<{ target: MentionTarget; headings: PickedHeading[] | null } | null>(null)
  // the kinds by value: a caller's new array of the same kinds searches nothing again
  const kindsKey = kinds ? kinds.join(',') : null

  useEffect(() => {
    const dialog = ref.current
    showDialog(dialog)
    const typed = typedSoFar?.()
    if (typed) {
      setQ(typed)
      // in the field at once too: the next key may come before React has drawn it
      const field = dialog?.querySelector<HTMLInputElement>('[data-mention-query]')
      if (field) field.value = typed
    }
    // the results change with every letter, and the field stays where somebody types
    const end = dialog?.open ? keepsItsPlace(dialog) : undefined
    return () => {
      end?.()
      dialog?.close()
    }
    // once: from here on the keys are the dialog's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /**
   * Escape and Cancel: the dialog closes now, not when React removes it, so the page is no longer inert and the
   * editor takes the focus back at once (`focusAfterDialog`). Before, a key pressed in the frame after Escape went to
   * the page's body and was lost (a Backspace meant to remove the `@` left it).
   */
  const cancel = () => {
    if (ref.current?.open) ref.current.close()
    onClose()
  }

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
        const answer = await client.call('specs.designDocs.mentionTargets', { params: { orgId, projectId }, query: { q: query.slice(0, MENTION_LIMITS.queryChars), ...(components ? { kind: 'component' as const } : {}) } })
        if (stale) return
        const order = (k: MentionTarget['kind']) => MENTION_TARGET_KINDS.indexOf(k)
        setFound(answer.items)
        // a document does not mention itself; a component it defines may be named in it
        setTargets(answer.items.filter(i => (i.kind === 'component' || documentId === null || i.documentId !== documentId) && (kindsKey === null || kindsKey.split(',').includes(i.kind))).sort((a, b) => order(a.kind) - order(b.kind)))
        setHasMore((answer.more ?? []).some(kind => kindsKey === null || kindsKey.split(',').includes(kind)))
        setFoundFor(query)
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
  }, [client, chosen, components, documentId, orgId, projectId, q, kindsKey])

  const chooseDocument = async (target: MentionTarget) => {
    setChosen({ target, headings: null })
    setActive(0)
    // whoever went back meanwhile, or chose another document, is not brought here again
    const offer = (headings: PickedHeading[]) => setChosen(now => (now?.target === target ? { target, headings } : now))
    try {
      const detail = await client.call('specs.document.get', { params: { orgId, documentId: target.documentId! } })
      offer(headingsOfMarkdown(detail.markdown))
    } catch {
      // the whole document can still be chosen
      offer([])
    }
  }
  /** Back to the results; the button goes, so the field takes the focus and the next key goes on searching. */
  const back = () => {
    setChosen(null)
    setActive(0)
    ref.current?.querySelector<HTMLInputElement>('[data-mention-query]')?.focus()
  }

  // AGT-4.3: members match as the person types, after the items the search found
  const everyMatch = !chosen && !components && people && q.trim() ? matchPeople(people, q, Infinity) : []
  const matched = everyMatch.slice(0, MENTION_PEOPLE_MAX)
  const rows: Row[] = chosen
    ? [{ type: 'heading', heading: null }, ...(chosen.headings ?? []).map(heading => ({ type: 'heading' as const, heading }))]
    : [...targets.map(target => ({ type: 'target' as const, target })), ...matched.map(person => ({ type: 'person' as const, person }))]

  const choose = (row: Row | undefined) => {
    if (!row) return
    if (row.type === 'target' && row.target.kind === 'document') return void chooseDocument(row.target)
    // a choice closes the dialog now too, as Escape does (`cancel`): the editor takes the focus back at once, so a key
    // typed right after the link is not lost on the page's body (WebKit, " or " after a theme's link, #818)
    if (ref.current?.open) ref.current.close()
    if (row.type === 'heading') return onChoose(chosen!.target, row.heading, tells.get(chosen!.target) ?? null)
    if (row.type === 'person') return onChoosePerson?.(row.person)
    onChoose(row.target, null, tells.get(row.target) ?? null)
  }

  useEffect(() => {
    if (!enterWaits.current || foundFor !== q.trim()) return
    enterWaits.current = false
    choose(rows[active])
  })

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive(a => Math.min(a + 1, rows.length - 1))
    else if (event.key === 'ArrowUp') setActive(a => Math.max(a - 1, 0))
    else if (event.key === 'Enter') {
      if (!chosen && foundFor !== q.trim() && rows[active]?.type !== 'person') enterWaits.current = true
      else choose(rows[active])
    }
    else if (event.key === 'Backspace' && chosen) back()
    else return
    event.preventDefault()
  }

  const title = chosen ? t('specs.mentions.picker.headingsTitle', { title: nameAndTell(chosen.target.title, tells.get(chosen.target)) }) : components ? t('specs.mentions.picker.componentTitle') : (titleOverride ?? t('specs.mentions.picker.title'))
  const listId = `${id}-list`
  const status =
    state === 'error' && errorKey
      ? t(errorKey)
      : chosen && chosen.headings === null
        ? t('specs.mentions.picker.loadingHeadings')
        : !chosen && state === 'ready' && targets.length === 0 && matched.length === 0
          ? t('specs.mentions.picker.none')
          : !chosen && state === 'idle'
            ? t(components ? 'specs.mentions.picker.typeComponent' : 'specs.mentions.picker.typeToSearch')
            : !chosen && state === 'ready' && (hasMore || everyMatch.length > matched.length)
              ? t('specs.mentions.picker.more')
              : ''
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault()
        cancel()
      }}
      className={`${DIALOG_SURFACE} max-w-xl overflow-hidden`}
      data-mention-picker={mode}
    >
      <div className={DIALOG_SCROLL_LAYOUT}>
        <DialogSections
          titleId={`${id}-title`}
          title={title}
          actions={(
            <>
              {chosen && <SecondaryButton onClick={back}>{t('specs.mentions.picker.back')}</SecondaryButton>}
              <SecondaryButton onClick={cancel}>{t('specs.mentions.picker.cancel')}</SecondaryButton>
            </>
          )}
        >
          <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{chosen ? t('specs.mentions.picker.headingsLabel') : components ? t('specs.mentions.picker.componentLabel') : t('specs.mentions.picker.label')}</label>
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
            onChange={event => {
              enterWaits.current = false
              setQ(event.target.value)
            }}
            enterKeyHint="search"
            onKeyDown={onKeyDown}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-mention-query=""
          />
          <ul id={listId} role="listbox" aria-label={title} className="max-h-80 overflow-y-auto" data-mention-results={chosen ? 'headings' : state}>
            {rows.map((row, i) => {
              const previous = rows[i - 1]
              if (row.type === 'person') {
                const startsPeople = previous?.type !== 'person'
                return (
                  <li
                    key={`p:${row.person.userId}`}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => choose(row)}
                    className={`flex cursor-pointer flex-col rounded-md px-2 py-1.5 ${i === active ? 'bg-accent/10' : ''}`}
                    data-mention-choice="member"
                  >
                    {startsPeople && <span className="text-label-sm font-semibold uppercase text-foreground/70" data-mention-group="member">{t('specs.mentions.kind.member')}</span>}
                    <span className="text-label-sm font-medium">{row.person.name}</span>
                  </li>
                )
              }
              const kind = row.type === 'target' ? row.target.kind : null
              const startsGroup = kind !== null && (previous?.type !== 'target' || previous.target.kind !== kind)
              const label = row.type === 'heading' ? (row.heading ? row.heading.text : t('specs.mentions.picker.wholeDocument')) : targetName(row.target)
              const sk = row.type === 'target' ? statusKey(row.target.kind, row.target.status) : null
              const detail =
                row.type !== 'target'
                  ? ''
                  : row.target.kind === 'component'
                    ? [sk ? t(sk) : null, row.target.specTitle ? t('specs.mentions.picker.definedIn', { title: row.target.specTitle }) : null].filter(Boolean).join(' · ')
                    : [row.target.kind === 'document' || row.target.kind === 'knowledge' ? tells.get(row.target) : row.target.ref, sk ? t(sk) : null].filter(Boolean).join(' · ')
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
                  {startsGroup && kind && !components && <span className="text-label-sm font-semibold uppercase text-foreground/70" data-mention-group={kind}>{t(TARGET_KIND_KEYS[kind])}</span>}
                  <span className="text-label-sm font-medium">{label}</span>
                  {detail && <span className="text-label-sm text-foreground/70">{detail}</span>}
                </li>
              )
            })}
          </ul>
          <p className="text-label-sm text-foreground/70" aria-live="polite" data-mention-status="">{status}</p>
          {!chosen && peopleNotRead}
        </DialogSections>
      </div>
    </dialog>
  )
}

/** The picker of one editor; rendered by the document page (through `DesignDocsHost`) while it is open. */
export function MentionPickerHost({ orgId, projectId, documentId, orgSlug, projectKey, editor }: { orgId: string; projectId: string; documentId: string; orgSlug: string | null; projectKey: string | null; editor: Editor | null }) {
  const picker = useOpenMention(documentId)
  /** The text the link replaces: what opened the picker, and what was typed after it before the picker had the keyboard. */
  const typed = useRef('')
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
      mode={picker.mode}
      initialQuery={picker.mode === 'component' ? picker.typed.slice(1) : ''}
      typedSoFar={() => {
        const more = picker.mode === 'component' || editor.isDestroyed ? '' : typedMention(editor.state, picker.at, picker.anchor)
        typed.current = picker.typed + more
        return more
      }}
      onClose={close}
      onChoose={(target, heading) => {
        if (editor.isDestroyed || !editor.isEditable || !orgSlug || !projectKey) return close()
        const filePath = linksView(documentId).list?.filePath ?? null
        const link = mentionLink(target, { origin: window.location.origin, orgSlug, projectKey, filePath }, heading)
        close()
        if (!link) return
        if (insertMention(editor, picker.at, link.href, link.text, picker.anchor, typed.current)) rememberMention(documentId, chipOfTarget(target, link, heading))
      }}
    />
  )
}
