/**
 * The link picker (SPC-09 step 4): "Link to code" searches the files and folders of the document's repository at its
 * default branch (`specs.designDocs.paths`, as the person types) and "Link to a design document" lists the project's
 * system design documents. The chosen path is inserted as a plain relative Markdown link from the document's own
 * file (`links-model.ts`), with the file name as its text, or on the selected text.
 *
 * Opened from the document toolbar, the selection menu, and Ctrl+Alt+K (Cmd+Option+K on a Mac) in the editor.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import type { DesignDocumentSummary, RepositoryPath } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { DIALOG_SCROLL_LAYOUT, DIALOG_SURFACE, DialogSections, showDialog } from '../../settings/components/DialogSections'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf } from '../../shell/errors'
import { linkText, relativeLink } from './links-model'
import { addAffectsLink } from './feature-design'
import { linksView } from './links-store'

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
        if (!view.editable || !event.altKey || !(event.ctrlKey || event.metaKey) || event.shiftKey) return false
        if (event.code !== 'KeyK' && event.key.toLowerCase() !== 'k') return false
        onOpen()
        return true
      },
    },
  })
}

/** Puts a link to `href` on the selection, or inserts `text` linked to it at the cursor. */
export function insertLink(editor: Pick<Editor, 'state' | 'view' | 'isEditable'>, href: string, text: string): boolean {
  if (!editor.isEditable) return false
  const { state } = editor
  const mark = state.schema.marks[N.link]?.create({ href, title: null })
  if (!mark) return false
  const { from, to, empty } = state.selection
  const tr = empty ? state.tr.insert(from, state.schema.text(text, [mark])) : state.tr.addMark(from, to, mark)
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
  repositoryId: string | null
  client?: Pick<SpecsClient, 'call'>
  onChoose(choice: { href: string; text: string }): void
  onClose(): void
}

/** How long typing settles before the paths are searched. */
export const PATH_SEARCH_DEBOUNCE_MS = 150

export function LinkPickerDialog({ mode, orgId, projectId, documentId, filePath, repositoryId, client = platform, onChoose, onClose }: LinkPickerProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [q, setQ] = useState('')
  const [choices, setChoices] = useState<Choice[]>([])
  const [active, setActive] = useState(0)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const designs = useRef<DesignDocumentSummary[] | null>(null)

  useEffect(() => {
    const dialog = ref.current
    showDialog(dialog)
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    let stale = false
    const query = q.trim()
    if (mode === 'code' && (!repositoryId || !query)) {
      setChoices([])
      setState('idle')
      return
    }
    const timer = setTimeout(async () => {
      setState('loading')
      try {
        let next: Choice[]
        if (mode === 'code') {
          const found = await client.call('specs.designDocs.paths', { params: { orgId, projectId, repositoryId: repositoryId! }, query: { q: query.slice(0, 200) } })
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
        setActive(0)
        setState('ready')
        setErrorKey(null)
      } catch (error) {
        if (stale) return
        const code = codeOf(error)
        setErrorKey(code === 'feature_disabled' ? 'specs.designDocs.picker.paused' : code === 'rate_limited' ? 'specs.designDocs.picker.tooFast' : 'specs.designDocs.picker.failed')
        setState('error')
      }
    }, mode === 'code' ? PATH_SEARCH_DEBOUNCE_MS : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [client, documentId, mode, orgId, projectId, q, repositoryId])

  const choose = (choice: Choice | undefined) => {
    if (!choice) return
    onChoose({ href: relativeLink(filePath, choice.path), text: choice.type === 'design' ? choice.label : linkText(choice.path) })
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive(a => Math.min(a + 1, choices.length - 1))
    else if (event.key === 'ArrowUp') setActive(a => Math.max(a - 1, 0))
    else if (event.key === 'Enter') choose(choices[active])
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
          {mode === 'code' && !repositoryId ? (
            <p className="text-label-sm" data-link-picker-no-repository="">{t('specs.designDocs.picker.noRepository')}</p>
          ) : (
            <>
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
                onChange={event => setQ(event.target.value)}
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
  useEffect(() => () => {
    if (open?.documentId === documentId) setOpen(null)
  }, [documentId])
  if (!picker || !editor) return null
  const list = linksView(documentId).list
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
      repositoryId={list?.repositoryId ?? null}
      onClose={close}
      onChoose={choice => {
        if (editor.isDestroyed || !editor.isEditable) return close()
        close()
        if (picker.onChoose) return void picker.onChoose(choice)
        if (picker.mode === 'affects') {
          const tr = addAffectsLink(editor.state, choice.href, choice.text)
          if (tr) editor.view.dispatch(tr)
        } else insertLink(editor, choice.href, choice.text)
      }}
    />
  )
}
