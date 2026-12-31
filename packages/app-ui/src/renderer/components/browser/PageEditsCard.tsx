/**
 * PageEditsCard: the changes by hand of the chat's browsers (SHW-5), above the message box: each with its value before and after, each can be taken back,
 * and **Send to the chat** gives them to the agent with the pictures of the page. Before that nothing is written.
 *
 * The list lives in the browser's host, so every window of the chat shows the same one, also when the Browser panel is closed.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Undo2, X } from 'lucide-react'
import { formatPageEdits, RPC_CHANNELS, type BrowserInstanceInfo, type PageEdit } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import { useFeatureOn, useHostCapabilities, useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import type { FileAttachment } from '../../../shared/types'
import { usePageEditing } from './ElementEditor'
import { forgetPageEditing, pageEditingOf, shownEdit, type PageEditing, type PageEditingApi } from './page-editing'
import { pngAttachment } from './png-attachment'

export const PAGE_EDITS_FEATURE = 'cloud.page_edits' as const

const api = (id: string): PageEditingApi => ({
  look: path => window.electronAPI.browserPane.lookAtElement(id, path),
  list: (rev, edits) => (edits ? window.electronAPI.browserPane.editPage(id, rev ?? 0, edits) : window.electronAPI.browserPane.pageEdits(id)),
  pictures: () => window.electronAPI.browserPane.editPictures(id),
})
export const pageEditingOfBrowser = (id: string): PageEditing => pageEditingOf(id, api)

export type SendPageEdits = (text: string, attachments: FileAttachment[]) => void

export interface PageEditsProps {
  onSend: SendPageEdits
  /** Nothing can be sent now: a question of the agent waits, or the chat has no connection. */
  isDisabled?: boolean
  /** The pictures cannot go with the words (a project's thread). */
  isWithoutPictures?: boolean
  className?: string
}

/** The browsers of a chat whose page was changed by hand. */
function useEditedBrowsers(sessionId: string, isOn: boolean): string[] {
  const [ids, setIds] = React.useState<string[]>([])
  React.useEffect(() => {
    setIds([])
    if (!isOn) return
    let isGone = false
    const see = (info: BrowserInstanceInfo) => {
      if ((info.boundSessionId ?? info.ownerSessionId) !== sessionId || !info.pageEdits) return
      pageEditingOfBrowser(info.id).follow(info.pageEdits.rev, info.url)
      setIds(known => (known.includes(info.id) ? known : [...known, info.id]))
    }
    void window.electronAPI.browserPane.list().then((list) => { if (!isGone) list.forEach(see) }, () => { /* no browser to ask: the next state says it */ })
    const offState = window.electronAPI.browserPane.onStateChanged(see)
    const offRemoved = window.electronAPI.browserPane.onRemoved((id) => {
      forgetPageEditing(id)
      setIds(known => (known.includes(id) ? known.filter(one => one !== id) : known))
    })
    return () => { isGone = true; offState(); offRemoved() }
  }, [sessionId, isOn])
  return ids
}

/** Above the message box of a chat. */
export function PageEditsOfChat({ sessionId, ...props }: PageEditsProps & { sessionId: string }) {
  const isOn = useFeatureOn(PAGE_EDITS_FEATURE)
  const mayChange = useRoleAllows(RPC_CHANNELS.browserPane.EDIT_PAGE)
  const { browserPane, browserPageView } = useHostCapabilities()
  const ids = useEditedBrowsers(sessionId, isOn && mayChange && (browserPane || browserPageView === 'stream'))
  return <>{ids.map(id => <PageEditsCard key={id} editing={pageEditingOfBrowser(id)} {...props} />)}</>
}

/** The changes of one browser; nothing while there are none. */
export function PageEditsCard({ editing, onSend, isDisabled, isWithoutPictures, className }: PageEditsProps & { editing: PageEditing }) {
  const { t } = useTranslation()
  const { list, putAway, isSending, look, problem } = usePageEditing(editing)
  const title = React.useRef<HTMLHeadingElement>(null)
  const count = list.edits.length
  // The button that was pressed is gone with its line: the keys stay in the card
  const keepFocus = () => requestAnimationFrame(() => title.current?.focus({ preventScroll: true }))

  if (count === 0) {
    if (putAway.length === 0) return null
    return (
      <section data-page-edits="away" aria-label={t('browser.edits.card')} className={cn('mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-subtle bg-background px-4 py-2 text-label', className)}>
        <p role="status" className="min-w-0 flex-1 text-secondary">{t('browser.edits.away', { count: putAway.length })}</p>
        <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => { void editing.showAgain() }}>{t('browser.edits.showAgain')}</Button>
        <button type="button" aria-label={t('browser.edits.forget')} title={t('browser.edits.forget')} onClick={() => editing.forget()} className="-mr-1.5 flex size-7 max-md:size-11 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground max-md:size-11">
          <X className="size-4" aria-hidden="true" />
        </button>
      </section>
    )
  }

  const send = () => editing.send(async (edits, taken) => {
    const pictures = isWithoutPictures ? {} : taken
    const attachments = [
      ...(pictures.before ? [await pngAttachment('page-before.png', pictures.before)] : []),
      ...(pictures.after ? [await pngAttachment('page-by-hand.png', pictures.after)] : []),
    ]
    onSend(formatPageEdits(edits, { heading: t('browser.edits.count', { count: edits.length }), ask: t('browser.edits.ask') }, pictures), attachments)
  })

  return (
    <section data-page-edits="" aria-label={t('browser.edits.card')} className={cn('mb-2 rounded-xl border border-subtle bg-background px-4 py-3 text-label shadow-minimal', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 ref={title} tabIndex={-1} aria-live="polite" className="min-w-0 flex-1 rounded font-semibold text-foreground">{t('browser.edits.count', { count })}</h3>
        <Button variant="outline" size="sm" className="max-md:min-h-11" disabled={isSending} onClick={() => { editing.takeBack(); keepFocus() }}>{t('browser.edits.takeLast')}</Button>
      </div>
      <ul className="my-1.5 max-h-52 divide-y divide-subtle overflow-y-auto">
        {list.edits.map(edit => (
          <EditRow key={edit.id} edit={edit} others={list.edits} state={list.states[edit.id]} isDisabled={isSending} onTakeBack={() => { editing.takeBack(edit.id); keepFocus() }} />
        ))}
      </ul>
      {problem && !look && (
        <p role="alert" className="mb-2 text-destructive">{problem.kind === 'late' ? t('browser.edits.late') : t('browser.edits.failed', { error: problem.text })}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button size="sm" className="max-md:min-h-11" disabled={isSending || isDisabled} onClick={() => { void send() }}>{t(isSending ? 'browser.annotate.sending' : 'browser.edits.send')}</Button>
        <span className="min-w-0 flex-1 text-secondary">{t('browser.edits.nothingWritten')}</span>
      </div>
    </section>
  )
}

/** What the line calls the element: its kind where that says enough, else its words. */
function useElementName(): (edit: PageEdit, others: readonly PageEdit[]) => string {
  const { t } = useTranslation()
  const nameOf = ({ target }: PageEdit) => {
    const role = t(`browser.edits.role.${target.role ?? 'other'}`)
    const isNamed = target.name !== '' && (target.role === 'button' || target.role === 'link' || target.role === 'field' || target.role === 'entry')
    return isNamed ? target.name : role
  }
  return (edit, others) => {
    const name = nameOf(edit)
    const path = edit.target.path.map(step => step.selector).join(' ')
    const isShared = others.some(one => one.target.path.map(step => step.selector).join(' ') !== path && nameOf(one) === name)
    const full = isShared && edit.target.name && name !== edit.target.name ? t('browser.edits.named', { role: name, name: edit.target.name }) : name
    return full.length > 80 ? `${full.slice(0, 79)}…` : full
  }
}

const clipped = (text: string) => (text.length > 160 ? `${text.slice(0, 159)}…` : text)

function EditRow({ edit, others, state, isDisabled, onTakeBack }: { edit: PageEdit; others: readonly PageEdit[]; state?: 'on' | 'gone' | 'elsewhere' | 'refused'; isDisabled: boolean; onTakeBack: () => void }) {
  const { t } = useTranslation()
  const name = useElementName()(edit, others)
  const what = t(`browser.edits.what.${edit.what}`)
  const shown = shownEdit(edit)
  const from = shown.from === 'none' ? t('browser.edits.none') : clipped(shown.from)
  const to = shown.to === 'none' ? t('browser.edits.none') : clipped(shown.to)
  return (
    <li data-edit-state={state} className="flex items-center gap-2 py-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-words text-foreground" dir="auto">{t('browser.edits.row', { name, what })}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="sr-only">{t('browser.edits.fromTo', { from, to })}</span>
          <span aria-hidden="true" className="min-w-0 break-words text-secondary" dir="auto">{from}</span>
          <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-secondary" />
          <span aria-hidden="true" className="min-w-0 break-words font-semibold text-foreground" dir="auto">{to}</span>
        </span>
        {state && state !== 'on' && <span className="w-full text-meta text-secondary">{t(`browser.edits.state.${state}`)}</span>}
      </div>
      <button type="button" disabled={isDisabled} aria-label={t('browser.edits.takeBack', { name, what })} title={t('browser.edits.takeBack', { name, what })} onClick={onTakeBack} className="-mr-1.5 flex size-7 max-md:size-11 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled max-md:size-11">
        <Undo2 className="size-4" aria-hidden="true" />
      </button>
    </li>
  )
}
