/**
 * What waits for the person on this document (PGE-2): the cards at the top of the panel, over every tab. A card is there only
 * when somebody has to do something, and each has one button that does it. What nobody has to act on stands in the menu, in a
 * section of the panel or in the history.
 *
 * A component of the page gives its cards with `useDocumentAlerts(…)`. The heaviest two are drawn, the others open with one press.
 * While the agent works the person reads what it does: one line stands for all cards, but not for one that stops the person (PGE-6).
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useAgentWorks } from '../agent/chat/AgentWorks'
import { useAgentDrawer } from '../agent/chat/drawer-state'
import { AlertCard, type AlertCardProps } from '../components/AlertCard'
import type { PieceAction } from '../components/piece-actions'
import { useGiven, usePageList, type Maybe, type PageList } from './page-list'

export interface DocumentAlert extends Pick<AlertCardProps, 'kind' | 'title' | 'text' | 'main' | 'quiet' | 'problem'> {
  id: string
  /** Heavier first: 100 stops the person, 50 asks them something, 10 is good to know. */
  weight: number
  /** No card: one quiet line below them, of `text` and the button, for what went wrong with the cards themselves. */
  isLine?: boolean
}

export const DocumentAlertsContext = createContext<PageList<DocumentAlert> | null>(null)
export const ALERTS_SHOWN = 2
/** From this weight on a card stays while the agent works. */
export const STOPS_THE_PERSON = 80

/** Answers whether the page draws such cards: on the screens of before the component draws its notice itself. */
export function useDocumentAlerts(owner: string, alerts: ReadonlyArray<Maybe<DocumentAlert>>): boolean {
  const list = useContext(DocumentAlertsContext)
  useGiven(list, owner, alerts)
  return list !== null
}

export function DocumentAlerts({ list }: { list: PageList<DocumentAlert> }) {
  const isWorking = useAgentWorks(useAgentDrawer().project)
  return <DocumentAlertsView list={list} isWorking={isWorking} />
}

export function DocumentAlertsView({ list, isWorking }: { list: PageList<DocumentAlert>; isWorking: boolean }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  /** Opened while the agent works: the next answer folds them again. */
  const [isUnfolded, setUnfolded] = useState(false)
  useEffect(() => {
    if (!isWorking) setUnfolded(false)
  }, [isWorking])
  const given = [...usePageList(list)].sort((a, b) => b.weight - a.weight)
  const all = given.filter((alert) => !alert.isLine)
  const section = useKeptFocus(given.map(({ id }) => id).join(' '))
  const isNew = useSaidOnce(all)
  if (given.length === 0) return null
  const stays = isWorking ? all.filter(({ weight }) => weight >= STOPS_THE_PERSON) : []
  const isFolded = isWorking && !isUnfolded && all.length > stays.length
  const shown = isFolded ? stays : all.slice(0, isOpen ? undefined : ALERTS_SHOWN)
  const more = all.length - ALERTS_SHOWN
  return (
    <section ref={section} aria-label={t('specs.frame.alerts')} className="frame-alerts" data-document-alerts={all.length}>
      {shown.map((alert) => (
        <div key={alert.id} data-document-alert={alert.id}>
          <DocumentAlertCard list={list} alert={alert} isNew={isNew(alert)} />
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
        <p key={id} role="status" className="frame-alerts-line" data-document-alert={id}>
          {text}{' '}
          <button type="button" className="frame-alerts-more" onClick={() => list.now(id)?.main.onPress?.()}>{main.label}</button>
        </p>
      ))}
    </section>
  )
}

function DocumentAlertCard({ list, alert, isNew }: { list: PageList<DocumentAlert>; alert: DocumentAlert; isNew: boolean }) {
  // for as long as the card is there: its words would be read out again when the mark of a new one came or went
  const [appeared] = useState(isNew)
  const { id, weight: _weight, isLine: _isLine, main, quiet, ...card } = alert
  // what a press does is what the component drew last
  const now = (action: PieceAction, find: (alert: DocumentAlert) => PieceAction | undefined): PieceAction =>
    action.href !== undefined ? action : { ...action, onPress: () => { const last = list.now(id); return last && find(last)?.onPress?.() } }
  return (
    <AlertCard
      {...card}
      appeared={appeared}
      main={now(main, (last) => last.main)}
      quiet={quiet && ('choices' in quiet
        ? { ...quiet, choices: quiet.choices.map((choice) => ({ ...now(choice, ({ quiet: last }) => (last && 'choices' in last ? last.choices.find((one) => one.id === choice.id) : undefined)), id: choice.id, ...(choice.hint ? { hint: choice.hint } : {}) })) }
        : now(quiet, ({ quiet: last }) => (last && !('choices' in last) ? last : undefined)))}
    />
  )
}

/** Whether a card says something that was not said on this page before: a card that is unfolded again is not read out again. */
function useSaidOnce(alerts: readonly DocumentAlert[]): (alert: DocumentAlert) => boolean {
  const said = useRef(new Set<string>())
  const wordsOf = ({ id, title }: DocumentAlert) => `${id}\n${title}`
  useEffect(() => {
    for (const alert of alerts) said.current.add(wordsOf(alert))
  })
  return (alert) => !said.current.has(wordsOf(alert))
}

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
    const next = section.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]') ?? document.querySelector<HTMLElement>('[data-frame-part="panel"] [data-frame-tab][aria-selected="true"]')
    next?.focus({ preventScroll: true })
  }, [shown])
  return section
}
