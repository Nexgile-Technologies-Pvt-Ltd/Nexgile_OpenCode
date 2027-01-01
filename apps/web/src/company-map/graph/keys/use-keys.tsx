/**
 * One letter for each thing that somebody does in the graph (GRF-4). A letter does what the button or the menu beside it does, and nothing that they do not: to approve and to reject it presses
 * the button that stands on the page, so whoever finds no button decides nothing with a key either.
 */
import { type FocusEvent, type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, X } from 'lucide-react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { waits } from '../decide/proposals'
import { type Act, isEnd } from '../edit/editing'
import { nameOf } from '../words'
import { actOfKey, entryAt, isWriting } from './keys'
import { KeysCard } from './KeysCard'

export interface KeysAt {
  entries: readonly GraphEntry[]
  mayChange: boolean
  /** They may decide, and something waits. */
  mayDecide: boolean
  mayMove: boolean
  act(entry: GraphEntry, what: Act): void
  /** Everything that can be done with it, in a menu at this place of the page. */
  onMenu(entry: GraphEntry, at: { x: number; y: number }): void
  /** Opens it with what it rests on. `isRejecting`: and the field for the reason. */
  onLook(entry: GraphEntry, isRejecting: boolean): void
  /** The list in place of the picture, or the other way round. This one keeps the focus. */
  onOtherView(key: string | null): void
  /** Back to where the keys are heard. */
  onBack(): void
}
export interface Keys {
  /** Whether the key was one of ours. */
  onKey(event: KeyboardEvent): boolean
  onFocus(event: FocusEvent): void
  /** What the keys do. Null: nobody asked, and nobody goes through the graph with them. */
  card: ReactNode
  /** Somebody asked for it: it stands before everything else. */
  isAsked: boolean
  close(): void
  /** Shows the card. */
  button(className: string): ReactNode
  /** Why a key did nothing. */
  hint: string
}

/** The second of two presses would decide about the next one, which nobody has looked at. */
const TWICE_MS = 600
const CLOSED = 'nexgile.map.keys'
function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); only that a card was closed
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch { return null }
}
const wasClosed = (): boolean => { try { return storage()?.getItem(CLOSED) === 'closed' } catch { return false } }
const keepClosed = (): void => { try { storage()?.setItem(CLOSED, 'closed') } catch { /* it comes again the next time */ } }

const button = (of: ParentNode | null | undefined, name: string): HTMLButtonElement | null => of?.querySelector<HTMLButtonElement>(`${name}:enabled`) ?? null

export function useKeys({ entries, mayChange, mayDecide, mayMove, act, onMenu, onLook, onOtherView, onBack }: KeysAt): Keys {
  const { t } = useTranslation()
  const [asked, setAsked] = useState(false)
  /** Somebody goes through the picture with the keyboard, and has not closed the card before. */
  const [isUsed, setIsUsed] = useState(false)
  const [hint, setHint] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const from = useRef<HTMLElement | null>(null)
  const last = useRef({ is: '', at: -Infinity })

  const ask = (): void => {
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAsked(true)
    focusSoon(() => heading.current)
  }
  const close = (): void => {
    const hadFocus = heading.current?.closest('[data-map-keys]')?.contains(document.activeElement) === true
    setAsked(false)
    setIsUsed(false)
    keepClosed()
    if (!hadFocus) return
    if (from.current?.isConnected) from.current.focus()
    else onBack()
  }
  const decide = (entry: GraphEntry, target: Element, isRejecting: boolean): boolean => {
    const key = graphKey(entry)
    if (!mayDecide) return false
    if (!waits(entry)) { setHint(t('companyMap.graph.keys.nothingWaits', { title: nameOf(entry) })); return true }
    const line = target.closest('[data-proposal-line]')
    const open = document.querySelector(`[data-proposal="${CSS.escape(key)}"]`)
    const does = line ? button(line, isRejecting ? '[data-line-reject]' : '[data-line-approve]') : button(open, isRejecting ? '[data-open="reject"]' : '[data-decide="approve"]')
    if (does) does.click()
    // what it rests on comes first. Beside an open one without a button stands why there is none
    else if (!open) onLook(entry, isRejecting)
    else setHint(t('companyMap.graph.keys.notYet', { title: nameOf(entry) }))
    return true
  }
  return {
    hint,
    isAsked: asked,
    close,
    onKey: (event) => {
      if (hint !== '' && !['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) setHint('')
      const is = actOfKey({ key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, repeat: event.repeat, isComposing: event.nativeEvent.isComposing })
      const { target } = event
      if (is === null || !(target instanceof Element) || isWriting(target)) return false
      const key = entryAt(target)
      if (is === 'keys') { if (asked) close(); else ask(); return true }
      if (is === 'list') { onOtherView(key); return true }
      const entry = key === null ? undefined : entries.find((one) => graphKey(one) === key)
      if (!entry) return false
      const now = performance.now()
      const isTwice = last.current.is === is && now - last.current.at < TWICE_MS
      last.current = { is, at: now }
      if (is === 'approve' || is === 'reject') return isTwice || decide(entry, target, is === 'reject')
      if (!mayChange) return false
      if (is === 'menu') {
        const { left, bottom } = target.getBoundingClientRect()
        onMenu(entry, { x: left + 16, y: bottom })
      } else if (isEnd(key!)) act(entry, is)
      else setHint(t('companyMap.graph.keys.noEnd'))
      return true
    },
    onFocus: ({ target }) => { if (!isUsed && target instanceof Element && target.matches('[data-stop]:focus-visible') && !wasClosed()) setIsUsed(true) },
    card: (asked || isUsed) && (
      <KeysCard
        mayWrite={mayChange} mayDecide={mayDecide} mayMove={mayMove} headingRef={heading}
        end={<button type="button" aria-label={t('companyMap.graph.keys.shut')} onClick={close} className="grid size-8 shrink-0 place-items-center rounded-lg text-secondary outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-close-keys=""><X aria-hidden="true" className="size-4" /></button>}
      />
    ),
    button: (className) => <button type="button" className={`${className} pointer-coarse:hidden`} aria-pressed={asked || isUsed} aria-label={t('companyMap.graph.keys.title')} title={t('companyMap.graph.keys.title')} onClick={() => (asked || isUsed ? close() : ask())} data-map-keys-open=""><Keyboard aria-hidden="true" className="size-4" /></button>,
  }
}
