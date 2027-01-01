/**
 * What waits for the person on this document (PGE-2): the cards at the top of the panel, over every tab. A card is there only
 * when somebody has to do something, and each has one button that does it. What nobody has to act on stands in the menu, in a
 * section of the panel or in the history.
 *
 * A component of the page gives its cards with `useDocumentAlerts(…)`. The heaviest two are drawn, the others open with one press.
 * Over the chat with the agent on a phone it is one: two of them would leave the chat a line or two (SHL-6).
 * While the agent works the person reads what it does: one line stands for all cards, but not for one that stops the person (PGE-6).
 * The same while its last answer proposes something and waits for a yes: whoever says it reads the proposal first (QAL-1).
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { isFocusLost, standInFor } from '@nexgile/ui/focus-soon'
import { useAgentWorks, useProposalWaits } from '../agent/chat/AgentWorks'
import { useAgentDrawer } from '../agent/chat/drawer-state'
import { AlertCard, type AlertCardProps } from '../components/AlertCard'
import type { PieceAction } from '../components/piece-actions'
import { useGiven, usePageList, usePageWaits, type Maybe, type PageList } from './page-list'
import type { SideTab } from './side-panel-places'
import { useSideTabsToCome } from './SideTabMarks'

export interface DocumentAlert extends Pick<AlertCardProps, 'kind' | 'title' | 'text' | 'main' | 'quiet' | 'problem'> {
  id: string
  /** Heavier first: 100 stops the person, 50 asks them something, 10 is good to know. */
  weight: number
  /** The tab that offers the same itself: no card over that one (QAL-3). */
  offeredOn?: SideTab
  /** No card: one quiet line below them, of `text` and the button, for what went wrong with the cards themselves. */
  isLine?: boolean
}

export const DocumentAlertsContext = createContext<PageList<DocumentAlert> | null>(null)
export const ALERTS_SHOWN = 2
/** From this weight on a card stays while the agent works. */
export const STOPS_THE_PERSON = 80

/**
 * Answers whether the page draws such cards: without the frame of a document the component draws its notice itself.
 * `waits`: it is not known yet whether there is a card. What stands below them in the panel comes with the answer, and is not pushed down by it.
 */
export function useDocumentAlerts(owner: string, alerts: ReadonlyArray<Maybe<DocumentAlert>>, waits = false): boolean {
  const list = useContext(DocumentAlertsContext)
  useGiven(list, owner, alerts, waits)
  return list !== null
}

/** In the place of a document that is still to come: with it come its cards, and the tabs of its panel. */
export function AlertsToCome() {
  useDocumentAlerts('to-come', [], true)
  useSideTabsToCome()
  return null
}

interface Over {
  list: PageList<DocumentAlert>
  /** The open tab below the cards. */
  tab: SideTab
  hasLittleRoom?: boolean
}

export function DocumentAlerts(over: Over) {
  const { project } = useAgentDrawer()
  const [isWorking, waits] = [useAgentWorks(project), useProposalWaits(project)]
  return <DocumentAlertsView {...over} isReading={isWorking || (waits && over.tab === 'agent')} />
}

/** `isReading`: the person reads what the agent does or proposes, and needs the room. */
export function DocumentAlertsView({ list, tab, isReading, hasLittleRoom = false }: Over & { isReading: boolean }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  /** Opened meanwhile: the next answer folds them again. */
  const [isUnfolded, setUnfolded] = useState(false)
  useEffect(() => {
    if (!isReading) setUnfolded(false)
  }, [isReading])
  const everywhere = [...usePageList(list)].sort((a, b) => b.weight - a.weight)
  const given = everywhere.filter((alert) => alert.offeredOn !== tab)
  const all = given.filter((alert) => !alert.isLine)
  const section = useKeptFocus(given.map(({ id }) => id).join(' '))
  const stays = isReading ? all.filter(({ weight }) => weight >= STOPS_THE_PERSON) : []
  const isFolded = isReading && !isUnfolded && all.length > stays.length
  const most = hasLittleRoom ? 1 : ALERTS_SHOWN
  const shown = isFolded ? stays : all.slice(0, isOpen ? undefined : most)
  const more = all.length - most
  const said = useSaidOnce(everywhere, shown)
  const isAwaited = usePageWaits(list)
  return (
    <>
      {/* always there: a place that comes with its words already in it is not read out everywhere. What the person did comes first */}
      <p role="status" className="sr-only" data-aside="" data-alerts-said="">{said}</p>
      {isAwaited && <div data-answer-waits="" />}
      {given.length > 0 && (
        <section ref={section} aria-label={t('specs.frame.alerts')} className="frame-alerts" data-document-alerts={all.length}>
          {shown.map((alert, n) => (
            <div key={alert.id} data-document-alert={alert.id}>
              <DocumentAlertCard list={list} alert={alert} isSecond={n > 0} />
            </div>
          ))}
          {isFolded && (
            <button type="button" className="frame-alerts-more" aria-expanded={false} onClick={() => setUnfolded(true)} data-document-alerts-folded={all.length - stays.length}>
              <ChevronRight aria-hidden="true" className="size-3.5" />
              {t('specs.frame.foldedAlerts', { count: all.length - stays.length })}
            </button>
          )}
          {!isFolded && more > 0 && (
            <button type="button" className="frame-alerts-more" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} data-document-alerts-more={more}>
              {isOpen ? t('specs.frame.fewerAlerts') : t('specs.frame.moreAlerts', { count: more })}
            </button>
          )}
          {given.filter((alert) => alert.isLine).map(({ id, text, main }) => (
            <p key={id} className="frame-alerts-line" data-document-alert={id}>
              {text}{' '}
              <button type="button" className="frame-alerts-more" onClick={() => list.now(id)?.main.onPress?.()}>{main.label}</button>
            </p>
          ))}
        </section>
      )}
    </>
  )
}

function DocumentAlertCard({ list, alert, isSecond }: { list: PageList<DocumentAlert>; alert: DocumentAlert; isSecond: boolean }) {
  const { id, weight: _weight, offeredOn: _offeredOn, isLine: _isLine, main, quiet, ...card } = alert
  // what a press does is what the component drew last
  const now = (action: PieceAction, find: (alert: DocumentAlert) => PieceAction | undefined): PieceAction =>
    action.href !== undefined ? action : { ...action, onPress: () => { const last = list.now(id); return last && find(last)?.onPress?.() } }
  return (
    <AlertCard
      {...card}
      isSecond={isSecond}
      main={now(main, (last) => last.main)}
      quiet={quiet && ('choices' in quiet
        ? { ...quiet, choices: quiet.choices.map((choice) => ({ ...now(choice, ({ quiet: last }) => (last && 'choices' in last ? last.choices.find((one) => one.id === choice.id) : undefined)), id: choice.id, ...(choice.hint ? { hint: choice.hint } : {}) })) }
        : now(quiet, ({ quiet: last }) => (last && !('choices' in last) ? last : undefined)))}
    />
  )
}

type Said = [id: string, words: string, isDrawn: boolean]

/**
 * What a screen reader is told of these cards and lines: the words of those that are drawn and were not said yet; null: nothing new.
 * One that is unfolded again is not read out again, and one that went and is back is. `known` is what was said, and is kept up to date.
 */
export function newWords(known: Map<string, string>, all: readonly Said[]): string | null {
  for (const id of [...known.keys()]) if (!all.some(([other]) => other === id)) known.delete(id)
  const fresh = all.filter(([id, words, isDrawn]) => isDrawn && known.get(id) !== words)
  for (const [id, words] of fresh) known.set(id, words)
  if (fresh.length > 0) return fresh.map(([, words]) => words).join('. ')
  return all.length === 0 ? '' : null
}

function useSaidOnce(given: readonly DocumentAlert[], shown: readonly DocumentAlert[]): string {
  const known = useRef(new Map<string, string>())
  const [said, setSaid] = useState('')
  const now = JSON.stringify(given.map((alert): Said => [alert.id, alert.isLine ? alert.text : alert.title, alert.isLine === true || shown.includes(alert)]))
  useEffect(() => {
    const words = newWords(known.current, JSON.parse(now) as Said[])
    if (words !== null) setSaid(words)
  }, [now])
  return said
}

/** The tab that is open below the cards: where the focus goes when there is nothing left of what had it. */
export const openTab = () => document.querySelector<HTMLElement>('[data-frame-part="panel"] [data-frame-tab][aria-selected="true"]')

/** The card that has the focus goes with its press: the focus goes on to the next card, or to the open tab below them. */
function useKeptFocus(shown: string) {
  const section = useRef<HTMLElement>(null)
  const wasInside = useRef(false)
  useEffect(() => {
    const look = (event: Event) => {
      const at = event.target instanceof Element ? event.target : null
      // the list of reasons stands elsewhere in the page, and belongs to its card
      wasInside.current = at !== null && (section.current?.contains(at) === true || (wasInside.current && at.closest('[data-piece-choices]') !== null))
    }
    document.addEventListener('focusin', look)
    // a press on the empty page takes the focus from everything, and tells nobody
    document.addEventListener('pointerdown', look)
    return () => {
      document.removeEventListener('focusin', look)
      document.removeEventListener('pointerdown', look)
    }
  }, [])
  useEffect(() => {
    if (!wasInside.current || !isFocusLost()) return
    const next = section.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]') ?? openTab()
    if (!next) return
    // only for as long as what the press opens is not there: that takes the focus from it
    standInFor(next)
    next.focus({ preventScroll: true })
  }, [shown])
  return section
}
