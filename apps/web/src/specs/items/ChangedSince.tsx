/**
 * What the requirements of an item say since the work on it began (QAL-1, docs/specs/work-items.md#when-a-requirement-changes): each
 * criterion with the words of then and of now, above the lines of Done when, which show only what the document says today. Whoever may
 * change the item says that it still fits; what they read is sent along, so that nobody agrees to words that changed again meanwhile.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { CommentMarkdown } from '../comments/markdown'
import { plainMarkdown } from '../comments/plain-markdown'
import { ChangedWords, wordings } from '../components/ChangedWords'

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
  const [isAll, setAll] = useKeptOpen('changed-since')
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
            <p>
              <span className="item-criterion-id">{line.criterion}</span>{' '}
              <time className="text-caption text-secondary" dateTime={line.since} title={formatDateTime(line.since, { locale })}>{t('specs.workItems.changedSince.since', { when: relativeTime(line.since, now, locale) ?? '' })}</time>
            </p>
            <dl>
              <Said name={t('specs.workItems.changedSince.then')} words={line.then} other={line.now} none={t('specs.workItems.changedSince.notThere')} isOld />
              <Said name={t('specs.workItems.changedSince.now')} words={line.now} other={line.then} none={t('specs.workItems.page.criterionGone')} />
            </dl>
            {line.movedTo && <p className="text-secondary" data-item-changed-moved={line.movedTo}>{t('specs.workItems.changedSince.moved', { id: line.movedTo })}</p>}
          </li>
        ))}
      </ul>
      {shown.length < lines.length && <button type="button" className="item-link w-fit" aria-controls={`${id}-list`} onClick={() => setAll(true)} data-item-changed-all="">{t('specs.workItems.changedSince.all', { n: formatNumber(lines.length) })}</button>}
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

/** One of the two wordings. In a long sentence often one number is another: the words that `other` does not have are marked. */
function Said({ name, words, other, none, isOld = false }: { name: string; words: string | null; other: string | null; none: string; isOld?: boolean }) {
  const parts = words === null || other === null ? [] : wordings(plainMarkdown(words), plainMarkdown(other)).before
  return (
    <>
      <dt className="text-secondary">{name}</dt>
      <dd className={`min-w-0 wrap-anywhere ${isOld || words === null ? 'text-secondary' : ''}`} {...(isOld ? { 'data-item-then': '' } : { 'data-item-now': '' })}>
        {words === null ? none : parts.some((part) => part.changed) ? <ChangedWords parts={parts} removed={isOld} /> : <CommentMarkdown body={words} mentionLabel={(who) => who} />}
      </dd>
    </>
  )
}
