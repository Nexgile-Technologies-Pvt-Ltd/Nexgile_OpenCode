/**
 * The link picker (SPC-09 step 4): "Link to code" searches the files and folders of the document's repository at its
 * default branch (`specs.designDocs.paths`, as the person types) and "Link to a design document" lists the project's
 * system design documents. The chosen path is inserted as a plain relative Markdown link from the document's own
 * file (`links-model.ts`), with the file name as its text, or on the selected text.
 *
 * RPO-1: in a project with more than one connected repository, "Link to code" asks which one to search, the document's
 * own first. A path of another repository is inserted as a reference that names it (`#[[file:acme/api//src/a.ts]]`, a
 * relative link cannot say it), after the selected text when there is some. With one repository nothing changes.
 *
 * Opened from the document toolbar, the selection menu, and Ctrl+Alt+K (Cmd+Option+K on a Mac) in the editor.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { repositoryReference } from '@nexgile/spec-model/code-reference'
import type { DesignDocumentSummary, RepositoryPath, SpecProjectRepository } from '@nexgile/platform-client'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { SecondaryButton } from '../../pages/page-parts'
import { DIALOG_SCROLL_LAYOUT, DIALOG_SURFACE, DialogSections, showDialog } from '../../settings/components/DialogSections'
import { keepsItsPlace } from '../../settings/components/dialog-place'
import { platform } from '../../shell/platform'
import { NotRead, useChoices } from '../components/choices'
import { allRepositories } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf, reasonOf } from '../../shell/errors'
import { HOST_ACCESS_REASONS } from '../../shell/git-host-name'
import { isSuggesting } from '../suggestions/suggest-remote'
import { linkText, relativeLink } from './links-model'
import { addAffectsLink } from './feature-design'
import { linksView, loadLinks, subscribeLinks } from './links-store'

/**
 * Gives the editor the focus back once a picker's modal dialog is gone. While the dialog is open the rest of the page
 * is inert, so focusing the editor from the dialog's own handlers does nothing and the focus ends on the page's body:
 * the next frame, after React has removed the dialog, puts it back with the caret where the link went. A picker that
 * has closed its dialog already (Escape, Cancel and a choice in the mention picker) gets the focus back at once, so a
 * key pressed right after it is not lost on the body.
 */
export function focusAfterDialog(editor: Pick<Editor, 'isDestroyed' | 'view'>): void {
  const focus = () => {
    if (!editor.isDestroyed) editor.view.focus()
  }
  if (document.querySelector('dialog[open]') === null) focus()
  else requestAnimationFrame(focus)
}

/** `affects`: a design document's link goes into the feature design's Affects section (`feature-design.ts`). */
export type PickerMode = 'code' | 'design' | 'affects'

export interface PickedLink {
  href: string
  text: string
  /** RPO-1: `href` is a `#[[file:…]]` or `#[[folder:…]]` reference, inserted as text (another repository's path). */
  reference?: true
}

interface OpenPicker {
  documentId: string
  mode: PickerMode
  /** What to do with the chosen link instead of putting it at the cursor (the Design level tab's Add to Affects). */
  onChoose?: (link: PickedLink) => void | Promise<void>
}

let open: OpenPicker | null = null
const listeners = new Set<() => void>()

function setOpen(next: OpenPicker | null): void {
  open = next
  for (const l of [...listeners]) l()
}

export function openLinkPicker(documentId: string, mode: PickerMode, onChoose?: OpenPicker['onChoose']): void {
  setOpen({ documentId, mode, onChoose })
}

function useOpenPicker(documentId: string): OpenPicker | null {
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

export const linkPickerKeysKey = new PluginKey('specLinkPickerKeys')

/** Ctrl+Alt+K (Cmd+Option+K): the code link picker. `code` is read, since Option changes the key on a Mac. */
export function linkPickerKeysPlugin(documentId: string, onOpen: () => void = () => openLinkPicker(documentId, 'code')): Plugin {
  return new Plugin({
    key: linkPickerKeysKey,
    props: {
      handleKeyDown(view, event) {
        // a suggestion holds words: a link cannot be suggested, so nothing is asked that would be refused
        if (!view.editable || isSuggesting(view.state) || !event.altKey || !(event.ctrlKey || event.metaKey) || event.shiftKey) return false
        if (event.code !== 'KeyK' && event.key.toLowerCase() !== 'k') return false
        onOpen()
        return true
      },
    },
  })
}

/**
 * A code block or a diagram takes its text as written, so a link cannot stand in it. For a selection that ends in one,
 * `text` goes into a paragraph of its own right after the block, with the caret behind it. Null anywhere else.
 */
export function afterCodeBlock(state: EditorState, text: string, marks: Mark[] = []): Transaction | null {
  const { $to } = state.selection
  if (!$to.parent.type.spec.code || $to.depth === 0) return null
  const after = $to.after()
  const paragraph = state.schema.nodes[N.paragraph]!.create(null, state.schema.text(text, marks))
  const tr = state.tr.insert(after, paragraph)
  return tr.setSelection(TextSelection.create(tr.doc, after + 1 + text.length))
}

/** What a word or a sentence ends or begins with, in the scripts that put spaces between their words. */
const JOINED = /(?![\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmr}\p{sc=Mymr}])[\p{L}\p{N}.,;:!?)\]}”’"'%]/u

/** `node` at `pos`, with a space where a word or the end of a sentence stands beside it. */
function insertApart(state: EditorState, pos: number, node: ProseMirrorNode): Transaction {
  const { parent, parentOffset } = state.doc.resolve(pos)
  const space = state.schema.text(' ')
  const isJoined = (from: number, to: number) => JOINED.test(parent.textBetween(Math.max(0, from), Math.min(parent.content.size, to), undefined, ' '))
  return state.tr.insert(pos, [
    ...(isJoined(parentOffset - 1, parentOffset) ? [space] : []),
    node,
    ...(/[\p{L}\p{N}]/u.test(parent.textBetween(parentOffset, Math.min(parent.content.size, parentOffset + 1), undefined, ' ')) && isJoined(parentOffset, parentOffset + 1) ? [space] : []),
  ])
}

/**
 * Puts a link to `href` on the selection, or inserts `text` linked to it at the cursor. In a code block or a diagram
 * the link goes right after the block.
 */
export function insertLink(editor: Pick<Editor, 'state' | 'view' | 'isEditable'>, href: string, text: string): boolean {
  if (!editor.isEditable) return false
  const { state } = editor
  const mark = state.schema.marks[N.link]?.create({ href, title: null })
  if (!mark) return false
  const { from, to, empty } = state.selection
  const tr = afterCodeBlock(state, text, [mark]) ?? (empty ? insertApart(state, from, state.schema.text(text, [mark])) : state.tr.addMark(from, to, mark))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

/**
 * Puts a reference at the cursor, or in brackets after the selected text, which it does not replace. Without marks: a
 * reference inside a code span or a link is not read as a link. In a code block or a diagram it goes right after the
 * block.
 */
export function insertReference(editor: Pick<Editor, 'state' | 'view' | 'isEditable'>, reference: string): boolean {
  if (!editor.isEditable) return false
  const { state } = editor
  const { to, empty } = state.selection
  const tr = afterCodeBlock(state, reference) ?? (empty ? insertApart(state, to, state.schema.text(reference)) : state.tr.insert(to, state.schema.text(` (${reference})`)))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

interface Choice {
  key: string
  label: string
  detail: string
  /** The repository path the link points at. */
  path: string
  type: 'file' | 'folder' | 'design'
}

export interface LinkPickerProps {
  mode: PickerMode
  orgId: string
  projectId: string
  documentId: string
  /** The document's own file (relative links start from it). */
  filePath: string | null
  /** The document's own repository, null without one; undefined while the page has not read it yet. */
  repositoryId: string | null | undefined
  /** Why the document's repository could not be read, while it is undefined. */
  unread?: unknown
  client?: Pick<SpecsClient, 'call'>
  onChoose(choice: PickedLink): void
  onClose(): void
}

/** RPO-1: the repositories "Link to code" can search, the document's own first; at most the first 100. */
export function pickerRepositories(items: readonly Pick<SpecProjectRepository, 'id' | 'fullName' | 'removed'>[], own: string | null): Array<{ id: string; fullName: string }> {
  const live = items.filter(r => !r.removed || r.id === own).map(r => ({ id: r.id, fullName: r.fullName }))
  return [...live.filter(r => r.id === own), ...live.filter(r => r.id !== own)]
}

/** The sentence of a search that failed. */
export function searchErrorKey(error: unknown): string {
  const code = codeOf(error)
  if (code === 'feature_disabled') return 'specs.designDocs.picker.paused'
  if (code === 'rate_limited') return 'specs.designDocs.picker.tooFast'
  if (code === 'not_found') return 'specs.designDocs.picker.repositoryGone'
  // RPO-2.1: a GitLab or Azure DevOps repository whose files are being read for the first time, and one whose host is not read
  if (reasonOf(error) === 'reading_files') return 'specs.designDocs.picker.readingFiles'
  if (reasonOf(error) === 'provider_not_supported') return 'specs.designDocs.picker.notSupported'
  if (reasonOf(error) === 'missing_scope') return 'specs.designDocs.picker.missingScope'
  if (HOST_ACCESS_REASONS.has(reasonOf(error) ?? '')) return 'specs.designDocs.picker.accessRefused'
  return 'specs.designDocs.picker.failed'
}

/** RPO-1: which repository to search; nothing with one, which is the picker as it was. */
export function RepositoryChoice({ id, repositories, own, value, onChange }: { id: string; repositories: ReadonlyArray<{ id: string; fullName: string }>; own: string | null; value: string | null; onChange(id: string): void }) {
  const { t } = useTranslation()
  if (repositories.length < 2) return null
  return (
    <>
      <label htmlFor={id} className="text-label-sm font-medium">{t('specs.designDocs.picker.repository')}</label>
      <select
        id={id}
        value={value ?? ''}
        onChange={event => onChange(event.target.value)}
        className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-link-picker-repository=""
      >
        {repositories.map(r => (
          <option key={r.id} value={r.id}>
            {r.id === own ? t('specs.designDocs.picker.ownRepository', { repository: r.fullName }) : r.fullName}
          </option>
        ))}
      </select>
    </>
  )
}

/** How long typing settles before the paths are searched. */
export const PATH_SEARCH_DEBOUNCE_MS = 150

export function LinkPickerDialog({ mode, orgId, projectId, documentId, filePath, repositoryId, unread, client = platform, onChoose, onClose }: LinkPickerProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [q, setQ] = useState('')
  const [choices, setChoices] = useState<Choice[]>([])
  /** The words `choices` were found for: they stay on the screen until those of the words typed since then come. */
  const [foundFor, setFoundFor] = useState('')
  /** Enter came before the results of the words in the box: it takes the first of them, never one of the words before. */
  const enterWaits = useRef(false)
  const [active, setActive] = useState(0)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const designs = useRef<DesignDocumentSummary[] | null>(null)
  // RPO-1: the project's repositories, asked for only when there is more than one; until then the document's own
  const listed = useChoices('repositories', useMemo(() => (mode === 'code' && repositoryId ? async () => pickerRepositories(await allRepositories(client, { orgId, projectId }), repositoryId) : null), [client, mode, orgId, projectId, repositoryId]))
  const repositories = listed.items ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const searched = chosen ?? repositoryId
  const other = searched !== repositoryId ? repositories.find(r => r.id === searched) : undefined

  useEffect(() => {
    const dialog = ref.current
    showDialog(dialog)
    const ends = dialog?.open ? [keepsItsPlace(dialog), fillsFromAbove(dialog)] : []
    return () => {
      for (const end of ends) end()
      dialog?.close()
    }
  }, [])

  const withoutRepository = mode === 'code' && repositoryId === null
  useEffect(() => {
    // The search box went away with the answer that there is no repository: the focus stays in the dialog
    const dialog = ref.current
    if (withoutRepository && dialog?.open && !dialog.contains(document.activeElement)) dialog.querySelector('button')?.focus()
  }, [withoutRepository])

  // What is typed before the page knows the document's repository and file is searched once it does
  const waits = repositoryId === undefined && !unread
  useEffect(() => {
    let stale = false
    const query = q.trim()
    if (query && waits) return setState('loading')
    if (mode === 'code' && query && repositoryId === undefined) {
      setErrorKey(searchErrorKey(unread))
      return setState('error')
    }
    if (mode === 'code' && (!searched || !query)) {
      setChoices([])
      setState('idle')
      return
    }
    const timer = setTimeout(async () => {
      setState('loading')
      try {
        let next: Choice[]
        if (mode === 'code') {
          const found = await client.call('specs.designDocs.paths', { params: { orgId, projectId, repositoryId: searched! }, query: { q: query.slice(0, 200) } })
          next = found.items.map((p: RepositoryPath) => ({ key: p.path, label: linkText(p.path), detail: p.path, path: p.path, type: p.type }))
        } else {
          designs.current ??= (await client.call('specs.designDocs.list', { params: { orgId, projectId }, query: {} })).items
          const words = query.toLowerCase().split(/\s+/).filter(Boolean)
          next = designs.current
            .filter(d => d.id !== documentId && words.every(w => `${d.title} ${d.name}`.toLowerCase().includes(w)))
            .map(d => ({ key: d.id, label: d.title, detail: d.exportPath, path: d.exportPath, type: 'design' as const }))
        }
        if (stale) return
        setChoices(next)
        setFoundFor(query)
        setActive(0)
        setState('ready')
        setErrorKey(null)
      } catch (error) {
        if (stale) return
        setErrorKey(searchErrorKey(error))
        setState('error')
      }
    }, mode === 'code' ? PATH_SEARCH_DEBOUNCE_MS : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [client, documentId, mode, orgId, projectId, q, repositoryId, searched, unread, waits])

  const choose = (choice: Choice | undefined) => {
    if (!choice) return
    if (other && choice.type !== 'design') {
      const reference = repositoryReference(choice.type, other.fullName, choice.path)
      return onChoose({ href: reference, text: reference, reference: true })
    }
    onChoose({ href: relativeLink(filePath, choice.path), text: choice.type === 'design' ? choice.label : linkText(choice.path) })
  }

  useEffect(() => {
    if (!enterWaits.current || foundFor !== q.trim()) return
    enterWaits.current = false
    choose(choices[active])
  })

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive(a => Math.min(a + 1, choices.length - 1))
    else if (event.key === 'ArrowUp') setActive(a => Math.max(a - 1, 0))
    else if (event.key === 'Enter') {
      if (foundFor !== q.trim()) enterWaits.current = true
      else choose(choices[active])
    }
    else return
    event.preventDefault()
  }

  const title = mode === 'code' ? t('specs.designDocs.picker.codeTitle') : mode === 'affects' ? t('specs.designDocs.picker.affectsTitle') : t('specs.designDocs.picker.designTitle')
  const listId = `${id}-list`
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      className={`${DIALOG_SURFACE} max-w-xl overflow-hidden`}
      data-link-picker={mode}
    >
      <div className={DIALOG_SCROLL_LAYOUT}>
        <DialogSections titleId={`${id}-title`} title={title} actions={<SecondaryButton onClick={onClose}>{t('specs.designDocs.picker.cancel')}</SecondaryButton>}>
          {withoutRepository ? (
            <p className="text-label-sm" data-link-picker-no-repository="">{t('specs.designDocs.picker.noRepository')}</p>
          ) : (
            <>
              <RepositoryChoice
                id={`${id}-repository`}
                repositories={repositories}
                own={repositoryId ?? null}
                value={searched ?? null}
                onChange={next => {
                  setChosen(next)
                  setChoices([])
                }}
              />
              {/* the document's own repository can be searched without the list */}
              <NotRead choices={listed} waits={listed.isReading} />
              <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{mode === 'code' ? t('specs.designDocs.picker.codeLabel') : t('specs.designDocs.picker.designLabel')}</label>
              <input
                id={`${id}-q`}
                role="combobox"
                aria-expanded={choices.length > 0}
                aria-controls={listId}
                aria-activedescendant={choices[active] ? `${id}-opt-${active}` : undefined}
                autoComplete="off"
                maxLength={200}
                value={q}
                onChange={event => {
                  enterWaits.current = false
                  setQ(event.target.value)
                }}
                enterKeyHint="search"
                onKeyDown={onKeyDown}
                className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-link-picker-query=""
              />
              <ul id={listId} role="listbox" aria-label={title} className="max-h-72 overflow-y-auto" data-link-picker-results={state}>
                {choices.map((choice, i) => (
                  <li
                    key={choice.key}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => choose(choice)}
                    className={`flex cursor-pointer flex-col rounded-md px-2 py-1.5 ${i === active ? 'bg-accent/10' : ''}`}
                    data-link-picker-choice={choice.path}
                  >
                    <span className="text-label-sm font-medium">{choice.type === 'folder' ? `${choice.label}/` : choice.label}</span>
                    <span className="break-all font-mono text-label-sm text-foreground/70">{choice.detail}</span>
                  </li>
                ))}
              </ul>
              <p className="text-label-sm text-foreground/70" aria-live="polite" data-link-picker-status="">
                {state === 'error' && errorKey ? t(errorKey) : state === 'ready' && choices.length === 0 ? t('specs.designDocs.picker.none') : mode === 'code' && state === 'idle' ? t('specs.designDocs.picker.typeToSearch') : ''}
              </p>
            </>
          )}
        </DialogSections>
      </div>
    </dialog>
  )
}

/** The picker of one editor; rendered by the document page (through `DesignDocsHost`) while it is open. */
export function LinkPickerHost({ orgId, projectId, documentId, editor }: { orgId: string; projectId: string; documentId: string; editor: Editor | null }) {
  const picker = useOpenPicker(documentId)
  const links = useSyncExternalStore(subscribeLinks, () => linksView(documentId), () => linksView(documentId))
  useEffect(() => () => {
    if (open?.documentId === documentId) setOpen(null)
  }, [documentId])
  const asked = picker !== null
  useEffect(() => {
    // They could not be read when the page opened: the picker needs the document's repository, so they are asked for again
    if (asked && !linksView(documentId).list) void loadLinks(platform, orgId, documentId)
  }, [asked, documentId, orgId])
  if (!picker || !editor) return null
  const { list } = links
  const close = () => {
    setOpen(null)
    focusAfterDialog(editor)
  }
  return (
    <LinkPickerDialog
      mode={picker.mode}
      orgId={orgId}
      projectId={projectId}
      documentId={documentId}
      filePath={list?.filePath ?? null}
      repositoryId={list?.repositoryId}
      unread={links.status === 'error' && !list ? links.error : undefined}
      onClose={close}
      onChoose={choice => {
        if (editor.isDestroyed || !editor.isEditable) return close()
        close()
        if (picker.onChoose) return void picker.onChoose(choice)
        if (picker.mode === 'affects') {
          const tr = addAffectsLink(editor.state, choice.href, choice.text)
          if (tr) editor.view.dispatch(tr)
        } else if (choice.reference) insertReference(editor, choice.href)
        else insertLink(editor, choice.href, choice.text)
      }}
    />
  )
}
