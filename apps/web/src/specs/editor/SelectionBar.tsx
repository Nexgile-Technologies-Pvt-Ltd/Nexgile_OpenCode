/**
 * The small bar at selected text in the frame of a document (PGE-2): comment, ask the agent, bold, link, make a work item, and behind
 * More what is needed less. It holds the registered actions with the place `selection`; bold and link are the text's own, and
 * there only while the person writes into it (a suggestion holds text and no looks).
 *
 * Alt+F10 goes from the text to the bar, the arrows go along it, and Escape goes back to the text, which stays selected. At words that
 * the page chose for the person, such as the next change of a review, the bar waits for that key.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import type { Editor } from '@tiptap/core'
import { Bold, Ellipsis, Link, LoaderCircle, X } from 'lucide-react'
import { isSafeHref, kindIsSource, N } from '@nexgile/spec-editor'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { isMac } from '@/lib/platform'
import { insertLink } from '../design-docs/CodeLinkPicker'
import { useSheetPress } from '../components/PageBar'
import { useActionRuns } from './action-runs'
import { useThirdClickDue, type MenuPlace } from './DocumentActions'
import { useFlagsVersion } from './DocumentPageBar'
import { actionsAt, useSpecDocumentActions, type SpecDocumentAction, type SpecDocumentContext } from './registries'
import { reportEditorProblem } from './report'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

const report = (error: unknown, id: string) => reportEditorProblem(error, 'action', id)
const orderOf = (action: SpecDocumentAction) => action.order ?? 100
/** Between the bar and the edge of the text. */
const EDGE_PX = 4
/** Between the bar and the words, or the card of a change. */
const GAP_PX = 6
/** With a finger the system hangs its handles below the words, and the bar leaves them free: they make the choice longer or shorter. */
const HANDLE_PX = 26

const gapBelowWords = () => GAP_PX + (document.documentElement.dataset.finger === undefined ? 0 : HANDLE_PX)

/** Where the bar for the chosen words stands in `area`; null while they are not drawn. */
export function placeOfSelection(editor: Editor, area: HTMLElement): MenuPlace | null {
  const box = area.getBoundingClientRect()
  const { from, to } = editor.state.selection
  try {
    const [first, end] = [editor.view.coordsAtPos(from), editor.view.coordsAtPos(to)]
    return { top: end.bottom - box.top + gapBelowWords(), left: Math.max(0, Math.min(end.left - box.left, box.width - 200)), firstLine: first.top - box.top }
  } catch {
    return null
  }
}

/**
 * Inside of the text's column, however wide the bar is, and below the words. Where the card of a change stands there (LIV-5) the
 * change stays free, its words as well as its buttons: the bar is above the paragraph, or below the card when there is no room above.
 */
function putBar(bar: HTMLElement, editor: Editor, before: MenuPlace): void {
  const area = bar.offsetParent
  if (!(area instanceof HTMLElement)) return
  // a change above the words that was decided a moment ago took its card along, and the words moved up
  const place = placeOfSelection(editor, area) ?? before
  bar.style.left = `${Math.max(EDGE_PX, Math.min(place.left, area.clientWidth - bar.offsetWidth - EDGE_PX))}px`
  bar.style.top = `${place.top}px`
  const host = area.querySelector('.spec-change-card')
  const card = host?.getBoundingClientRect()
  const own = bar.getBoundingClientRect()
  if (!card || card.height === 0 || own.top >= card.bottom) return
  const from = area.getBoundingClientRect().top
  // the paragraph that is one frame with the card
  const framed = host?.previousElementSibling?.matches('.spec-change-framed') ? host.previousElementSibling.getBoundingClientRect().top - from : Infinity
  // words above the change leave all of it free; words of the changed paragraph itself have the bar below them, on its other lines
  const isAboveChange = framed >= place.top - gapBelowWords()
  if (own.bottom <= (isAboveChange ? Math.min(card.top, from + framed) : card.top)) return
  const above = Math.min(place.firstLine ?? 0, framed) - own.height - GAP_PX
  const seenFrom = bar.closest('[data-frame-scroll]')?.getBoundingClientRect().top ?? 0
  bar.style.top = `${from + above >= seenFrom ? above : card.bottom - from + GAP_PX}px`
}

/** `chosenByPage`: 0 while the person chose the words, else another number for each time that the page did. */
export function SelectionBar({ ctx, place, chosenByPage = 0 }: { ctx: SpecDocumentContext; place: MenuPlace | null; chosenByPage?: number }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const actions = actionsAt(useSpecDocumentActions(), 'selection', ctx, report).sort((a, b) => orderOf(a) - orderOf(b))
  const { running, said, clear, run } = useActionRuns()
  const thirdClickDue = useThirdClickDue()
  const press = useSheetPress()
  const bar = useRef<HTMLDivElement>(null)
  const [isLinking, setLinking] = useState(false)
  const [asked, setAsked] = useState(0)
  const { editor, selection } = ctx
  const isWriting = ctx.mode === 'editing' && editor?.isEditable === true && !kindIsSource(ctx.kind)
  const isThere = place !== null && (actions.length > 0 || isWriting)
  const chosen = selection ? `${selection.from}:${selection.to}` : null
  useEffect(() => setLinking(false), [chosen])

  const put = useRef(() => {})
  put.current = () => {
    if (bar.current && place && editor && !editor.isDestroyed) putBar(bar.current, editor, place)
  }
  useLayoutEffect(() => put.current())
  // The card of a change comes, grows and goes while the words stay selected
  useEffect(() => {
    if (!editor || editor.isDestroyed || !isThere) return
    const again = () => put.current()
    editor.on('transaction', again)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again)
    observer?.observe(editor.view.dom)
    return () => {
      editor.off('transaction', again)
      observer?.disconnect()
    }
  }, [editor, isThere])

  // Alt+F10, as in other editors
  useEffect(() => {
    if (!editor || editor.isDestroyed || !isThere) return
    const text = editor.view.dom
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F10' || !event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      flushSync(() => setAsked(chosenByPage))
      bar.current?.querySelector<HTMLElement>('button')?.focus()
    }
    text.addEventListener('keydown', onKeyDown)
    return () => text.removeEventListener('keydown', onKeyDown)
  }, [chosenByPage, editor, isThere])

  if (!isThere && !said) return null
  const toText = () => editor && !editor.isDestroyed && editor.view.focus()
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (isLinking) setLinking(false)
      return toText()
    }
    if (event.target instanceof HTMLInputElement) return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-selection-button]')]
    const at = buttons.indexOf(event.target as HTMLElement)
    const to = { ArrowRight: (at + 1) % buttons.length, ArrowLeft: (at - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    buttons[to]?.focus()
  }
  const button = (action: SpecDocumentAction) => {
    const label = t(action.labelKey)
    const keys = action.keys?.(isMac)
    return (
      <BarButton key={action.id} label={label} keys={keys} isBusy={running.has(action.id)} onPress={() => void run(action.id, label, () => action.run(ctx))} data={{ 'data-document-action': action.id }}>
        {action.icon ? <action.icon aria-hidden="true" /> : null}
        <span>{label}</span>
      </BarButton>
    )
  }
  const first = actions.filter((action) => !action.isMore)
  const more = actions.filter((action) => action.isMore)
  const isBold = editor?.isActive(N.bold) === true
  const linkHref = editor?.getAttributes(N.link).href as string | undefined
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={t('specs.editor.selectionMenu.label')}
      className="selection-bar"
      hidden={chosenByPage !== 0 && asked !== chosenByPage && !said}
      style={{ pointerEvents: thirdClickDue ? 'none' : undefined }}
      onKeyDown={onKeyDown}
      data-selection-menu=""
    >
      {isThere && (isLinking && editor ? (
        <LinkField
          href={linkHref ?? ''}
          onClose={() => {
            setLinking(false)
            toText()
          }}
          onLink={(href) => {
            if (!editor.isDestroyed && editor.isEditable) {
              if (href === null) editor.chain().focus().extendMarkRange(N.link).unsetMark(N.link).run()
              else {
                if (linkHref !== undefined) editor.chain().extendMarkRange(N.link).run()
                insertLink(editor, href, href)
              }
            }
            setLinking(false)
            toText()
          }}
        />
      ) : (
        <div>
          {first.filter((action) => orderOf(action) < 30).map(button)}
          {isWriting && editor && (
            <>
              <BarButton label={t('specs.frame.selection.bold')} keys={isMac ? '⌘B' : `${ctrlKeyName()}+B`} isOn={isBold} isIcon onPress={() => editor.chain().focus().toggleMark(N.bold).run()} data={{ 'data-selection-mark': 'bold' }}><Bold aria-hidden="true" /></BarButton>
              <BarButton label={t('specs.frame.selection.link')} isOn={linkHref !== undefined} isIcon onPress={() => setLinking(true)} data={{ 'data-selection-mark': 'link' }}><Link aria-hidden="true" /></BarButton>
            </>
          )}
          {first.filter((action) => orderOf(action) >= 30).map(button)}
          {more.length > 0 && (
            <Menu.Root modal={false}>
              <Menu.Trigger asChild {...press.trigger}>
                <button type="button" className="selection-button" aria-label={t('specs.pageBar.more')} title={t('specs.pageBar.more')} data-icon="" data-selection-button="" data-selection-more="" onMouseDown={(event) => event.preventDefault()}><Ellipsis aria-hidden="true" /></button>
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content
                  align="end"
                  sideOffset={6}
                  collisionPadding={12}
                  loop
                  className="page-bar-menu"
                  data-selection-more-entries=""
                  {...press.content}
                  onCloseAutoFocus={(event) => {
                    if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
                  }}
                >
                  {more.map((action) => (
                    <Menu.Item key={action.id} className="page-bar-entry" onSelect={() => void run(action.id, t(action.labelKey), () => action.run(ctx))} data-document-action={action.id}>
                      {action.icon && <action.icon aria-hidden="true" />}
                      <span>{t(action.menuKey ?? action.labelKey)}</span>
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
      ))}
      {said && (
        <p role={said.isFailure ? 'alert' : 'status'} {...(said.isFailure ? { 'data-action-failure': '' } : { 'data-action-said': '' })}>
          <span>{said.words}</span>
          <button type="button" className="selection-button" data-icon="" aria-label={t('specs.frame.closeMessage')} title={t('specs.frame.closeMessage')} onClick={clear}><X aria-hidden="true" /></button>
        </p>
      )}
    </div>
  )
}

function BarButton({ label, keys, isOn, isIcon = false, isBusy = false, onPress, data, children }: { label: string; keys?: string; isOn?: boolean; isIcon?: boolean; isBusy?: boolean; onPress(): void; data: Readonly<Record<`data-${string}`, string>>; children: ReactNode }) {
  return (
    <button
      type="button"
      className="selection-button"
      aria-label={isIcon ? label : undefined}
      aria-pressed={isOn}
      aria-busy={isBusy || undefined}
      title={keys ? `${label} (${keys})` : label}
      // the text keeps the focus and what is selected in it
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      data-icon={isIcon ? '' : undefined}
      data-selection-button=""
      {...data}
    >
      {isBusy ? <LoaderCircle aria-hidden="true" data-turns="" /> : null}
      {children}
    </button>
  )
}

/** The address of the selected words, typed in the bar. `null` takes the link away. */
function LinkField({ href, onLink, onClose }: { href: string; onLink(href: string | null): void; onClose(): void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(href)
  const [isRefused, setRefused] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const typed = value.trim()
        if (typed === '') return href ? onLink(null) : onClose()
        // `example.com` is meant as an address; a path or `#heading` stays as it is
        const address = /^(?:[a-z][a-z0-9+.-]*:|[#./])/i.test(typed) ? typed : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(typed) ? `mailto:${typed}` : /^[^\s/]+\.[a-z]{2,}(?:[/?#]|$)/i.test(typed) && !/\.md(?:#|$)/i.test(typed) ? `https://${typed}` : typed
        if (/\s/.test(address) || !isSafeHref(address)) return setRefused(true)
        onLink(address)
      }}
    >
      <input
        ref={field}
        value={value}
        maxLength={2000}
        autoComplete="off"
        spellCheck={false}
        aria-label={t('specs.frame.selection.address')}
        placeholder={t('specs.frame.selection.address')}
        aria-invalid={isRefused || undefined}
        aria-describedby={isRefused ? 'selection-link-refused' : undefined}
        onChange={(event) => {
          setValue(event.target.value)
          setRefused(false)
        }}
        data-selection-link=""
      />
      <button type="submit" className="selection-button">{t('specs.frame.selection.setLink')}</button>
      {href && <button type="button" className="selection-button" onClick={() => onLink(null)} data-selection-unlink="">{t('specs.frame.selection.unlink')}</button>}
      {isRefused && <p id="selection-link-refused" role="alert">{t('specs.frame.selection.refused')}</p>}
    </form>
  )
}
