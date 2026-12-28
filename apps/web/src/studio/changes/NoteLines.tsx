/**
 * What was done with the notes on the pictures (FLW-8). They change nothing of what an agent does, so they stand by themselves, below the
 * changes and counted apart from them.
 */
import { useTranslation } from 'react-i18next'
import type { StudioComparison } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SUMMARY } from '../layout'
import { NoteText } from '../notes/NoteText'
import { titleOfStep } from '../words'
import type { TitlesOf } from './comparison'
import { FOCUS } from './parts'

export function NoteLines({ notes: { total, changes }, titles, open = false }: { notes: NonNullable<StudioComparison['notes']>; titles: TitlesOf; /** Nothing else changed. */ open?: boolean }) {
  const { t } = useTranslation()
  return (
    <details className="min-w-0 text-label" open={open} data-section="notes" data-count={total}>
      <summary className={`${SUMMARY} text-label-lg font-semibold`}>{t('studio.changes.section.notes', { number: formatNumber(total) })}</summary>
      <p className="mt-1 text-label-sm text-secondary">{t('studio.changes.section.notesAbout')}</p>
      <ul role="list" tabIndex={0} aria-label={t('studio.changes.section.notes', { number: formatNumber(total) })} className={`mt-2 flex max-h-96 min-w-0 flex-col gap-3 overflow-auto rounded-sm ${FOCUS}`}>
        {changes.map(({ what, id, workflow, step, by, text }) => (
          <li key={`${what}-${id}`} className="min-w-0" data-note-change={what} data-note={id}>
            <p dir="auto" className="text-label-sm wrap-anywhere">
              <span className="font-medium">{by === null ? t(`studio.changes.notes.${what}`) : t(`studio.changes.notes.${what}By`, { person: by })}</span>{' '}
              <span className="text-secondary">{step === null ? t('studio.changes.notes.free', { workflow }) : t('studio.changes.notes.atStep', { workflow, step: titleOfStep(titles(workflow), step) ?? step })}</span>
            </p>
            <div dir="auto" className="mt-1 border-s-2 border-border ps-3"><NoteText text={text} /></div>
          </li>
        ))}
      </ul>
      {total > changes.length && <p className="mt-2 text-label-sm">{t('studio.changes.notes.first', { shown: formatNumber(changes.length), all: formatNumber(total) })}</p>}
    </details>
  )
}
