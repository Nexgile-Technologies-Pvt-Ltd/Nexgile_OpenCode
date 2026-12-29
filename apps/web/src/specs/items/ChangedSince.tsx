/**
 * What the requirements of an item say since the work on it began (QAL-1, docs/specs/work-items.md#when-a-requirement-changes): each
 * criterion with the words of then and of now, above the lines of Done when, which show only what the document says today. Whoever may
 * change the item says that it still fits; what they read is sent along, so that nobody agrees to words that changed again meanwhile.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { CommentMarkdown } from '../comments/markdown'

/** Criteria that are shown before "Show all": more would push the lines out of sight. */
const FIRST = 3

export interface ChangedSinceProps {
  item: Pick<WorkItemDetail, 'reworded' | 'status'>
  /** Says that the item still fits these words; null: this person may not. */
  onFits: ((key: string) => Promise<void>) | null
  now: number
  locale: string
}

export function ChangedSince({ item, onFits, now, locale }: ChangedSinceProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const { reworded } = item
  if (!reworded || item.status === 'canceled') return null
  const { isBegun, key, lines } = reworded
  const shown = isAll || lines.length <= FIRST + 1 ? lines : lines.slice(0, FIRST)
  const hint = !isBegun ? 'specs.workItems.changedSince.hintMade' : item.status === 'done' ? 'specs.workItems.changedSince.hintDone' : 'specs.workItems.changedSince.hintBegun'
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="item-changed" data-item-changed={lines.length}>
      <p id={`${id}-title`} className="font-medium">{t(isBegun ? 'specs.workItems.changedSince.begun' : 'specs.workItems.changedSince.made', { count: lines.length })}</p>
      <ul id={`${id}-list`}>
        {shown.map((line) => (
          <li key={line.criterion} data-item-changed-line={line.criterion}>
            <span className="item-criterion-id">{line.criterion}</span>
            <div className="min-w-0 wrap-anywhere">
              <div className="text-secondary" data-item-then=""><Said name={t('specs.workItems.changedSince.then')} words={line.then} none={t('specs.workItems.changedSince.notThere')} /></div>
              <div data-item-now=""><Said name={t('specs.workItems.changedSince.now')} words={line.now} none={t('specs.workItems.page.criterionGone')} /></div>
              <time className="text-caption text-secondary" dateTime={line.since} title={formatDateTime(line.since, { locale })}>{t('specs.workItems.changedSince.since', { when: relativeTime(line.since, now, locale) ?? '' })}</time>
            </div>
          </li>
        ))}
      </ul>
      {shown.length < lines.length && <button type="button" className="item-link w-fit" aria-controls={`${id}-list`} onClick={() => setAll(true)} data-item-changed-all="">{t('specs.workItems.changedSince.all', { n: lines.length })}</button>}
      {onFits && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <SecondaryButton
            className="h-8 !px-3 text-label-sm"
            aria-busy={isBusy || undefined}
            aria-describedby={`${id}-title ${id}-hint`}
            onClick={() => {
              if (isBusy) return
              setBusy(true)
              void onFits(key).finally(() => setBusy(false))
            }}
            data-item-still-fits=""
          >
            {t('specs.workItems.lines.stillFits')}
          </SecondaryButton>
          <span id={`${id}-hint`} className="min-w-0 flex-1 basis-60 text-secondary">{t(hint)}</span>
        </div>
      )}
    </div>
  )
}

function Said({ name, words, none }: { name: string; words: string | null; none: string }) {
  return (
    <>
      <span className="text-caption text-secondary">{name}</span>
      {words === null ? <p className="text-secondary">{none}</p> : <CommentMarkdown body={words} mentionLabel={(who) => who} />}
    </>
  )
}
