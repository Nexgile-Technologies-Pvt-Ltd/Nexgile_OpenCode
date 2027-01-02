/**
 * LIV-5: what stands at the change that is shown, in the text itself: who it is from and for whom, on what it rests, why, and
 * Reject and Accept. Drawn into the element that `change-card.ts` keeps under the paragraph.
 *
 * Who may not decide sees the same without the buttons; the review bar says who may.
 */
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequirementSource, Suggestion } from '@nexgile/platform-client'
import { GoesOn } from '../agent/chat/TodoCard'
import { ShellLink } from '../components/parts'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { formatList } from '../../format'
import { askedHref, nameOf, passageHref, saidWords } from '../sources/SourceList'
import { workItemHref } from '../sources/work-item-href'
import { changeAuthor } from './dock-model'
import { noteOf, shortText } from './panel-model'
import { REVIEW_ARIA_KEYS, reviewKeyLabel } from './review-model'
import type { Decision } from './undo-stack'

/** So many sources are named; how many more there are is said after them. */
export const CARD_SOURCES = 2
const NOTE_CHARS = 200

export interface CardSource {
  id: string
  name: string
  href: string | null
}

/** What a change rests on, each thing once: the sources that wait with it. */
export function sourcesOfChange(id: string, proposed: readonly RequirementSource[], pathname: string, t: Translate): CardSource[] {
  const found = new Map<string, CardSource>()
  for (const source of proposed) {
    if (source.suggestionId !== id) continue
    const file = nameOf(source, t)
    // the last heading above the words says where in a long file they stand
    const heading = source.readable && source.kind === 'knowledge' ? (saidWords(source, t) ?? source.headingPath?.at(-1)) : undefined
    const name = heading && heading !== file ? t('specs.suggestions.dock.sourcePlace', { name: file, place: heading }) : file
    const href = source.kind === 'work_item' ? workItemHref(source.name, pathname) : (passageHref(source, pathname) ?? askedHref(source, pathname))
    if (!found.has(name)) found.set(name, { id: source.id, name, href })
  }
  return [...found.values()]
}

export interface ChangeCardProps {
  record: Suggestion
  /** "Change 2 of 4, by …, replaces … with …", for a screen reader. */
  label: string
  sources: readonly CardSource[]
  canDecide: boolean
  /** The decision on its way. */
  deciding: Decision | null
  /** Something else is on its way: nothing can be pressed. */
  busy: boolean
  mac: boolean
  onDecide(decision: Decision): void
}

export function ChangeCard({ record, label, sources, canDecide, deciding, busy, mac, onDecide }: ChangeCardProps) {
  const { t, i18n } = useTranslation()
  const { note } = noteOf(record)
  const more = sources.length - CARD_SOURCES
  const button = (decision: Decision) => {
    const isOnItsWay = deciding === decision
    return (
      <button
        type="button"
        className="change-card-button"
        data-change-decision={decision}
        aria-label={t(decision === 'accept' ? 'specs.suggestions.dock.acceptThis' : 'specs.suggestions.dock.rejectThis')}
        aria-keyshortcuts={REVIEW_ARIA_KEYS[decision]}
        aria-disabled={busy || undefined}
        aria-busy={isOnItsWay || undefined}
        title={t('specs.suggestions.review.withShortcut', { action: t(decision === 'accept' ? 'specs.suggestions.dock.acceptThis' : 'specs.suggestions.dock.rejectThis'), shortcut: reviewKeyLabel(decision, mac) })}
        // A key that is held down decides one change, not all of them one after the other
        onKeyDown={(event) => event.repeat && (event.key === 'Enter' || event.key === ' ') && event.preventDefault()}
        onClick={() => onDecide(decision)}
      >
        {isOnItsWay && <GoesOn />}
        {t(decision === 'accept' ? 'specs.suggestions.panel.accept' : 'specs.suggestions.panel.reject')}
      </button>
    )
  }
  return (
    <div role="group" aria-label={label} tabIndex={-1} className="change-card" data-change-card={record.id} data-at-once="" onMouseDown={keepSelection}>
      <div className="change-card-words">
        <span data-change-author="">{t('specs.suggestions.dock.author', { name: changeAuthor(record, t) })}</span>
        {sources.length > 0 && (
          <span data-change-sources={sources.length}>
            {' '}
            {t('specs.suggestions.dock.source', { count: sources.length })}{' '}
            {sources.slice(0, CARD_SOURCES).map((source, i) => (
              <span key={source.id}>
                {i > 0 && ', '}
                {source.href ? <ShellLink href={source.href} className="change-card-link">{source.name}</ShellLink> : source.name}
              </span>
            ))}
            {more > 0 && ` ${t('specs.suggestions.dock.sourcesMore', { count: more })}`}.
          </span>
        )}
        {note !== '' && <span dir="auto" data-change-note=""> {shortText(note, NOTE_CHARS)}</span>}
        {record.answersThreadId && <span data-change-answers=""> {t('specs.suggestions.dock.answersComment')}</span>}
      </div>
      {canDecide && (
        <div className="change-card-acts" role="group" aria-label={formatList([t('specs.suggestions.panel.reject'), t('specs.suggestions.panel.accept')], { locale: i18n.language || 'en', type: 'disjunction' })}>
          {button('reject')}
          {button('accept')}
        </div>
      )}
    </div>
  )
}

/** A press beside the buttons leaves the text's selection as it is. */
function keepSelection(event: ReactMouseEvent<HTMLElement>): void {
  if (event.target instanceof Element && !event.target.closest('button, a')) event.preventDefault()
}
