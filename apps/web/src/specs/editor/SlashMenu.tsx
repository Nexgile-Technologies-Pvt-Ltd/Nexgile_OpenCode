/**
 * What can be added at the caret (PGE-2): "/" at the start of a line or after a space opens a list of it, the actions with the
 * place `slash`. What is typed on narrows it down, the arrows go along it, Enter or Tab takes one, Escape leaves the "/" as text.
 * The focus stays in the text all the time, and the list says to a screen reader what is chosen.
 *
 * In an empty acceptance criterion "/" is what it was before: the window that writes one (`insertEarsSlashPlugin`).
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { kindIsSource } from '@nexgile/spec-editor'
import type { Transaction } from '@tiptap/pm/state'
import { holdsWords } from '../../shell/find-words'
import { useActionRuns } from './action-runs'
import { useFlagsVersion } from './DocumentPageBar'
import { actionsAt, useSpecDocumentActions, type SpecDocumentAction, type SpecDocumentContext } from './registries'
import { reportEditorProblem } from './report'
import { slashAfter, slashTypedBy, type SlashAsked } from './slash-query'

const report = (error: unknown, id: string) => reportEditorProblem(error, 'action', id)
/** Room that the list wants below the line, before it stands over it. */
const ROOM_PX = 260
/** Two of its lines, which it has also where a phone held sideways leaves no room at all. */
const LEAST_PX = 80

export function SlashMenu({ ctx, area, enabled }: { ctx: SpecDocumentContext; area: RefObject<HTMLElement | null>; enabled: boolean }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const id = useId()
  const { editor } = ctx
  const isOn = enabled && editor !== null && !kindIsSource(ctx.kind)
  const registered = useSpecDocumentActions()
  const { said, clear, run } = useActionRuns()
  const [asked, setAsked] = useState<SlashAsked | null>(null)
  // Worked out before React has it: a function given to `setAsked` runs again with later drawings, over a text that went on
  const now = useRef<SlashAsked | null>(null)
  const ask = useCallback((next: SlashAsked | null) => {
    if (next?.at === now.current?.at && next?.query === now.current?.query) return
    now.current = next
    setAsked(next)
  }, [])
  const [chosen, setChosen] = useState(0)
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight?: string }>({ left: 0, top: 0 })
  const list = useRef<HTMLUListElement>(null)
  const nameOf = (action: SpecDocumentAction) => t(action.menuKey ?? action.labelKey)
  const found = isOn && asked ? actionsAt(registered, 'slash', ctx, report).filter((action) => holdsWords(asked.query, nameOf(action))) : []
  const isOpen = found.length > 0
  const at = Math.min(chosen, found.length - 1)

  useEffect(() => {
    if (!isOn || editor.isDestroyed) return
    const follow = ({ transaction }: { transaction: Transaction }) => {
      const typed = slashTypedBy(transaction)
      if (typed !== null) return ask({ at: typed, query: '' })
      if (now.current) ask(slashAfter(transaction, editor.state, now.current))
    }
    const leave = () => ask(null)
    editor.on('transaction', follow)
    editor.on('blur', leave)
    return () => {
      editor.off('transaction', follow)
      editor.off('blur', leave)
      leave()
    }
  }, [editor, isOn, ask])
  useEffect(() => setChosen(0), [asked?.at, asked?.query])

  // Below the line, or over it where the page ends
  useLayoutEffect(() => {
    // a place that the text left already is drawn again at once
    if (!isOpen || !asked || asked !== now.current || !editor || editor.isDestroyed || !area.current) return
    const box = area.current.getBoundingClientRect()
    const line = editor.view.coordsAtPos(asked.at)
    const page = (area.current.closest('[data-frame-scroll]') ?? document.documentElement).getBoundingClientRect()
    const isOver = page.bottom - line.bottom < ROOM_PX && line.top - page.top > page.bottom - line.bottom
    const left = Math.max(0, Math.min(line.left - box.left, box.width - (list.current?.offsetWidth ?? 0)))
    // No higher than the room there is: over the keyboard of a phone the first ones would lie under the bar, where nobody can scroll to
    const room = Math.max(LEAST_PX, (isOver ? line.top - page.top : page.bottom - line.bottom) - 8)
    const maxHeight = `min(16rem, ${Math.floor(room)}px)`
    setPlace(isOver ? { left, bottom: box.bottom - line.top + 4, maxHeight } : { left, top: line.bottom - box.top + 4, maxHeight })
  }, [isOpen, asked, editor, area])

  const take = (action: SpecDocumentAction) => {
    if (!editor || editor.isDestroyed || !now.current) return
    editor.chain().focus().deleteRange({ from: now.current.at, to: editor.state.selection.from }).run()
    ask(null)
    void run(action.id, nameOf(action), () => action.run(ctx))
  }
  const press = useRef<(key: string) => boolean>(() => false)
  press.current = (key) => {
    const action = found[at]
    if (!action) return false
    if (key === 'Escape') ask(null)
    else if (key === 'ArrowDown') setChosen((at + 1) % found.length)
    else if (key === 'ArrowUp') setChosen((at - 1 + found.length) % found.length)
    else if (key === 'Enter' || key === 'Tab') take(action)
    else return false
    return true
  }
  // before the editor: a key that was used here has its default prevented, and the editor leaves such a one alone
  useEffect(() => {
    const element = area.current
    if (!element || !isOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !press.current(event.key)) return
      event.preventDefault()
      event.stopPropagation()
    }
    element.addEventListener('keydown', onKeyDown, true)
    return () => element.removeEventListener('keydown', onKeyDown, true)
  }, [area, isOpen])

  const activeId = isOpen ? `${id}-${found[at]!.id}` : null
  useEffect(() => {
    if (!editor || editor.isDestroyed || !activeId) return
    const text = editor.view.dom
    text.setAttribute('aria-controls', `${id}-list`)
    text.setAttribute('aria-activedescendant', activeId)
    document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
    return () => {
      text.removeAttribute('aria-controls')
      text.removeAttribute('aria-activedescendant')
    }
  }, [editor, activeId, id])

  if (said) return (
    <p role={said.isFailure ? 'alert' : 'status'} className="slash-said" style={place} {...(said.isFailure ? { 'data-action-failure': '' } : { 'data-action-said': '' })}>
      <span>{said.words}</span>
      <button type="button" className="selection-button" data-icon="" aria-label={t('specs.frame.closeMessage')} title={t('specs.frame.closeMessage')} onClick={clear}><X aria-hidden="true" /></button>
    </p>
  )
  return (
    <>
      <span role="status" className="sr-only">{isOpen && t('specs.frame.slash.found', { count: found.length })}</span>
      {isOpen && (
        <ul
          ref={list}
          role="listbox"
          id={`${id}-list`}
          aria-label={t('specs.frame.slash.label')}
          // it scrolls, and what scrolls is in the reach of the keyboard; the text keeps the focus all the same
          tabIndex={0}
          onMouseDown={(event) => event.preventDefault()}
          className="slash-menu"
          style={place}
          data-slash-menu=""
        >
          {found.map((action, index) => (
            <li
              key={action.id}
              role="option"
              id={`${id}-${action.id}`}
              aria-selected={index === at}
              onPointerMove={() => index !== at && setChosen(index)}
              onClick={() => take(action)}
              data-document-action={action.id}
            >
              {action.icon && <action.icon aria-hidden="true" />}
              <span>{nameOf(action)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
