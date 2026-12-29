/** RPO-15: a fork: who it is for, how far it is from the base, what was found, and what the agent would cost. */
import { useTranslation } from 'react-i18next'
import type { ProductFork, ProductForks } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { costWords } from '../agent/model'
import { LINK, once } from '../compare-systems/parts'
import { shortSha } from '../design-docs/links-model'
import { isAtWork, runWords } from './model'

export function ForkPanel({ fork: f, isUnpriced = false, base, rows, index, busy, onCompare, onStop }: { fork: ProductFork; /** Nobody entered a price for the agent's model. */ isUnpriced?: boolean; base: string; rows: ProductForks['rows']; index: number; busy: boolean; onCompare(): void; onStop(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { compared: c, comparison } = f
  const cells = rows.flatMap((r) => r.cells[index] ?? []).filter((x) => x.state !== null)
  const run = runWords(f, base, { done: cells.filter((x) => x.state === 'done' || x.state === 'failed').length, all: cells.length })
  const isBad = comparison?.error != null
  const files = c
    ? [
        t('specs.forks.files.same', n(c.files.same)),
        ...(c.files.changed > 0 ? [t('specs.forks.files.changed', n(c.files.changed))] : []),
        ...(c.files.missing > 0 ? [t('specs.forks.files.missing', n(c.files.missing))] : []),
        ...(c.files.only > 0 ? [t('specs.forks.files.only', n(c.files.only))] : []),
      ]
    : []
  return (
    <li className="flex min-w-0 flex-col gap-2 p-4 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-fork={f.name} data-fork-state={comparison?.state ?? 'never'}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="min-w-0 text-label font-semibold wrap-anywhere"><span {...nameProps(f.name, 80)} dir="auto" /></h3>
        <p className="min-w-0 text-foreground/70 wrap-anywhere">{f.repository.fullName}</p>
        {run && <p className={`min-w-0 wrap-anywhere ${isBad ? 'text-destructive' : ''}`} role="status" data-fork-run={comparison?.error ?? comparison?.state ?? 'never'}>{t(run.key, run.values)}</p>}
        {c && (
          <>
            <p className="min-w-0 wrap-anywhere" data-fork-history={c.history} data-fork-behind={c.behind ?? ''}>
              {c.history === 'common' ? (
                <>
                  <span className={c.behind! > 0 ? 'font-medium' : ''}>{c.behind === 0 ? t('specs.forks.history.upToDate') : t('specs.forks.history.behind', n(c.behind!))}</span> {t('specs.forks.history.ahead', n(c.ahead!))}{' '}
                  {t('specs.forks.history.parted', { date: formatDate(c.ancestor!.at, { locale }) })}{' '}
                  {c.ancestor!.url ? <a href={c.ancestor!.url} target="_blank" rel="noopener noreferrer nofollow" className={`font-mono ${LINK}`} aria-label={t('specs.forks.history.commit', { sha: shortSha(c.ancestor!.commit) })}>{shortSha(c.ancestor!.commit)}</a> : <span className="font-mono">{shortSha(c.ancestor!.commit)}</span>}
                </>
              ) : (
                t(c.history === 'none' ? 'specs.forks.history.none' : 'specs.forks.history.unknown')
              )}
            </p>
            <p className="min-w-0 text-foreground/70 wrap-anywhere" data-fork-files={`${c.files.same} ${c.files.changed} ${c.files.missing} ${c.files.only}`}>{t('specs.forks.compared', { date: formatDate(c.at, { locale }), files: formatList(files, { locale }) })}</p>
            {c.estimate && (
              <p className="min-w-0 wrap-anywhere" data-fork-estimate={c.estimate.items}>
                {t('specs.forks.toRead', n(c.estimate.items))} {!isUnpriced && t('specs.forks.cost', { low: costWords(c.estimate.lowUsd, locale), high: costWords(c.estimate.highUsd, locale) })}
              </p>
            )}
            {c.spentUsd > 0 && <p className="text-foreground/70" data-fork-spent={c.spentUsd}>{t('specs.forks.spent', { cost: costWords(c.spentUsd, locale) })}</p>}
          </>
        )}
      </div>
      {(f.allowed.includes('compare') || f.allowed.includes('stop')) && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {isAtWork(f) && f.allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={once(onStop)} aria-label={t('specs.forks.stopOf', { name: f.name })} data-fork-stop="">{t('specs.forks.stop')}</SecondaryButton>}
          {f.allowed.includes('compare') && <SecondaryButton disabled={busy} onClick={once(onCompare)} aria-label={t(c ? 'specs.forks.compareAgainOf' : 'specs.forks.compareOf', { name: f.name })} data-fork-compare="">{t(c ? 'specs.forks.compareAgain' : 'specs.forks.compare')}</SecondaryButton>}
        </div>
      )}
    </li>
  )
}
