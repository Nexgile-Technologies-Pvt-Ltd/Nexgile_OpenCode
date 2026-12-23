/**
 * What a count found, before anything is copied (SRC-3.2, #899): "4,000 files, 3.1 GB, 120 left out", each reason with
 * its number, what is copied by type, what would be marked as gone, and why a place that is too large cannot be started.
 * The files to copy and the ones of every reason are the total. Takes everything it shows as props.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgePlaceCount } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { sizeWords } from '../model'
import { runErrorKey, waitingUntil, whenWords } from '../sources-model'
import { copiedByGroup, groupKey, leftOutWords, overWords, totalWords } from './places-model'

export function CountResult({ count, sourceName, locale, now, first }: { count: KnowledgePlaceCount; sourceName: string; locale: string; now: number; /** Nothing was copied from it before. */ first: boolean }) {
  const { t } = useTranslation()
  const number = (n: number) => formatNumber(n, { locale })
  const wait = count.waitUntil !== null && Date.parse(count.waitUntil) > now ? count.waitUntil : null

  if (count.state === 'counting') {
    return (
      <div className="flex flex-col gap-2 text-label-sm" data-place-count="counting">
        <p data-place-count-listed={count.listed}>{t('specs.knowledge.places.count.counting', { count: count.listed, number: number(count.listed) })}</p>
        {/* no value: how many there are is what is being found out */}
        <progress className="h-2 w-full" aria-label={t('specs.knowledge.places.count.progress', { source: sourceName })} />
        {wait && <p data-place-count-wait="">{t('specs.knowledge.sources.waitUntil', { source: sourceName, when: whenWords(wait, now, locale) })}</p>}
        <p className="text-foreground/70">{t('specs.knowledge.places.count.mayClose')}</p>
      </div>
    )
  }
  if (count.state === 'failed') {
    return (
      <p className="text-label-sm text-destructive wrap-anywhere" data-place-count="failed" data-place-count-error={count.errorCode ?? ''}>
        {t(runErrorKey(count.errorCode))} {t('specs.knowledge.places.count.nothingCopied')}
      </p>
    )
  }
  const { numbers } = count
  if (count.state === 'over' || !numbers) {
    return (
      <p className="text-label-sm" data-place-count="over">
        {t('specs.knowledge.places.count.over')}
      </p>
    )
  }
  const groups = copiedByGroup(numbers)
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-place-count="counted">
      <p className="text-label-lg font-semibold wrap-anywhere" data-place-total="">
        {totalWords(numbers, t, locale)}
      </p>
      {count.over.length > 0 && (
        <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive" data-place-over="">
          {count.over.map((over) => (
            <p key={over.limit}>{overWords(over, t, locale)}</p>
          ))}
          <p>{t('specs.knowledge.places.over.what')}</p>
        </div>
      )}
      <section className="flex min-w-0 flex-col gap-1.5" data-place-copied="">
        <h4 className="font-medium">{numbers.copy.files === 0 ? t('specs.knowledge.places.count.copiesNone') : t('specs.knowledge.places.count.copies', { count: numbers.copy.files, number: number(numbers.copy.files), size: sizeWords(numbers.copy.bytes, locale) })}</h4>
        {groups.length > 0 && (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {groups.map((group) => (
              <Line key={group.id} name={t(groupKey(group.id))} files={number(group.files)} size={sizeWords(group.bytes, locale)} />
            ))}
          </ul>
        )}
        {numbers.sizeUnknown > 0 && <p className="text-foreground/70">{t('specs.knowledge.places.count.sizeUnknown', { count: numbers.sizeUnknown, number: number(numbers.sizeUnknown) })}</p>}
      </section>
      {numbers.leftOut.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1.5" data-place-left="">
          <h4 className="font-medium">{t('specs.knowledge.places.count.leftOut', { count: numbers.files - numbers.copy.files, number: number(numbers.files - numbers.copy.files) })}</h4>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {numbers.leftOut.map((left) => (
              <li key={`${left.reason}:${left.kind}:${left.maxBytes}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-1.5" data-place-left-reason={left.reason} data-place-left-files={left.files}>
                <span className="min-w-0 wrap-anywhere">{leftOutWords(left, t, locale)}</span>
                <span className="shrink-0 text-foreground/70">{sizeWords(left.bytes, locale)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {numbers.gone > 0 && <p data-place-gone={numbers.gone}>{t('specs.knowledge.places.count.gone', { count: numbers.gone, number: number(numbers.gone) })}</p>}
      <p className="text-foreground/70">{t(first ? 'specs.knowledge.places.count.beforeFirst' : 'specs.knowledge.places.count.beforeChange')}</p>
    </div>
  )
}

function Line({ name, files, size }: { name: string; files: string; size: string }) {
  return (
    <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-1.5">
      <span className="min-w-0 wrap-anywhere">{name}</span>
      <span className="shrink-0 text-foreground/70">
        {files} · {size}
      </span>
    </li>
  )
}
