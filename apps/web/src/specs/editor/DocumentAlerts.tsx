/**
 * What waits for the person on this document (PGE-2): the cards at the top of the panel, over every tab. A card is there only
 * when somebody has to do something, and each has one button that does it. What nobody has to act on stands in the menu, in a
 * section of the panel or in the history.
 *
 * A component of the page gives its cards with `useDocumentAlerts(…)`. The heaviest two are drawn, the others open with one press.
 */
import { createContext, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCard, type AlertCardProps } from '../components/AlertCard'
import type { PieceAction } from '../components/piece-actions'
import { useGiven, usePageList, type Maybe, type PageList } from './page-list'

export interface DocumentAlert extends Pick<AlertCardProps, 'kind' | 'title' | 'text' | 'main' | 'quiet'> {
  id: string
  /** Heavier first: 100 stops the person, 50 asks them something, 10 is good to know. */
  weight: number
}

export const DocumentAlertsContext = createContext<PageList<DocumentAlert> | null>(null)
export const ALERTS_SHOWN = 2

/** Answers whether the page draws such cards: on the screens of before the component draws its notice itself. */
export function useDocumentAlerts(owner: string, alerts: ReadonlyArray<Maybe<DocumentAlert>>): boolean {
  const list = useContext(DocumentAlertsContext)
  useGiven(list, owner, alerts)
  return list !== null
}

export function DocumentAlerts({ list }: { list: PageList<DocumentAlert> }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const all = [...usePageList(list)].sort((a, b) => b.weight - a.weight)
  if (all.length === 0) return null
  const press = (id: string, which: 'main' | 'quiet', action: PieceAction): PieceAction => (action.href !== undefined ? action : { ...action, onPress: () => list.now(id)?.[which]?.onPress?.() })
  const more = all.length - ALERTS_SHOWN
  return (
    <section aria-label={t('specs.frame.alerts')} className="frame-alerts" data-document-alerts={all.length}>
      {all.slice(0, isOpen ? undefined : ALERTS_SHOWN).map(({ id, weight: _weight, main, quiet, ...card }) => (
        <div key={id} data-document-alert={id}>
          <AlertCard {...card} appeared main={press(id, 'main', main)} quiet={quiet && press(id, 'quiet', quiet)} />
        </div>
      ))}
      {more > 0 && (
        <button type="button" className="frame-alerts-more" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} data-document-alerts-more={more}>
          {isOpen ? t('specs.frame.fewerAlerts') : t('specs.frame.moreAlerts', { count: more })}
        </button>
      )}
    </section>
  )
}
