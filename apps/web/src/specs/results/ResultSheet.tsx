/**
 * What a number of Results was counted from (SHL-5), beside the page: `?sheet=result:<number>`. First the number with the sentence that says how
 * it is counted, then the things themselves, each a link to its page, those that count against it first; at the end the twelve values
 * of the small line as a table.
 *
 * It names no person: neither do the pages' links, which are of requirements, items, criteria and differences.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RESULT_NUMBERS, type ProjectResults, type ResultNumberName, type ResultRow, type ResultWork } from '@nexgile/platform-client'
import { resultDays, resultMoney, resultShare, resultValue, sayResult, type ResultPeriod } from '@nexgile/shared/specs/project-results'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { PageAnswer } from '../../settings/components/paged-list'
import { usePagedList, useSaidBeside } from '../../settings/components/use-paged-list'
import { SideSheet } from '../components/SideSheet'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SheetRef } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencePath, oldSpecsPath, releasePath, specPath, workItemPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { askOf, RESULT_SHEET } from './model'

const PAGE = 50
export const numberOfSheet = (sheet: SheetRef | null): ResultNumberName | null => (sheet?.kind === RESULT_SHEET ? (RESULT_NUMBERS.find((n) => n === sheet.id) ?? null) : null)

const WORK_WORDS: Record<ResultWork, string> = { chats: 'specs.results.work.chats', documents: 'specs.results.work.documents', items: 'specs.results.work.items', tests: 'specs.results.work.tests' }

export interface ResultPlace {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
}

export interface ResultSheetProps {
  place: ResultPlace
  sheet: SheetRef
  number: ResultNumberName
  period: ResultPeriod
  /** Null while they are counted. */
  results: ProjectResults | null
  points: readonly string[]
  client: SpecsClient
  /** The numbers of the page, which the sheet goes through (`shownNumbers`). */
  shown: readonly ResultNumberName[]
}

type About = { total: number; release: { id: string; name: string; frozenAt: string } | null; work: ReadonlyArray<{ work: ResultWork; times: number; usd: number; unknown: number }> }

export function ResultSheet({ place, sheet, number, period, results, points, client, shown }: ResultSheetProps) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const n = results?.numbers[number]
  const said = n && sayResult(number, n, words)
  const ask = askOf(period)
  const [snapshot, list] = usePagedList<ResultRow, PageAnswer<ResultRow> & About>(`${place.projectId}:${number}:${ask.period}:${ask.from}`, async (cursor) =>
    client.call('specs.results.rows', { params: { orgId: place.orgId, projectId: place.projectId, number }, query: { ...ask, limit: PAGE, ...(cursor ? { cursor } : {}) } }),
  )
  const about = useSaidBeside(snapshot)
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const at = shown.indexOf(number)
  const beside = (by: number): SheetRef | null => (shown[at + by] ? { kind: RESULT_SHEET, id: shown[at + by]! } : null)
  const day = (iso: string) => formatDate(iso, { locale: words.locale })
  return (
    <SideSheet sheet={sheet} title={said?.name ?? sayResult(number, NOTHING, words).name} before={beside(-1)} after={beside(1)} startWidth="half">
      <div className="flex min-w-0 flex-col gap-5 p-5" data-result-sheet={number}>
        {said && (
          <section className="flex min-w-0 flex-col gap-1">
            <p className={said.hasValue ? 'text-title font-semibold tabular-nums' : 'text-label font-medium wrap-anywhere'}>{said.value}</p>
            {said.from && <p className="text-label-sm wrap-anywhere">{said.from}</p>}
            <p className="text-label-sm wrap-anywhere text-muted-foreground">{said.how}</p>
            {number === 'differences' && n && n.leftOut > 0 && <ShellLink href={oldSpecsPath(place.orgSlug, place.projectKey)} className={`w-fit text-label-sm ${SPECS_LINK}`} data-result-old="">{t('specs.results.differences.oldLink')}</ShellLink>}
          </section>
        )}
        {number === 'cost' && about && about.work.length > 0 && (
          <Part title={t('specs.results.sheet.work')}>
            <ul className="flex min-w-0 flex-col divide-y divide-border">
              {about.work.map((w) => (
                <li key={w.work} className="flex min-w-0 items-baseline justify-between gap-3 py-2 text-label-sm" data-result-work={w.work}>
                  <span className="min-w-0 wrap-anywhere">
                    {t(WORK_WORDS[w.work], { count: w.times })}
                    {w.unknown > 0 && <span className="text-muted-foreground"> {t('specs.results.sheet.unknown', { count: w.unknown })}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{w.unknown === w.times ? t('specs.results.costUnknown') : resultMoney(w.usd, words)}</span>
                </li>
              ))}
            </ul>
          </Part>
        )}
        <Part title={t('specs.results.sheet.from')}>
          {number === 'tested' && about?.release && (
            <p className="text-label-sm wrap-anywhere">
              <ShellLink href={releasePath(place.orgSlug, place.projectKey, about.release.id)} className={SPECS_LINK} data-result-release="">{about.release.name}</ShellLink>, {t('specs.results.sheet.frozen', { day: day(about.release.frozenAt) })}
            </p>
          )}
          {snapshot.status === 'loading' && <SkeletonRows rows={5} label={t('specs.results.counting')} />}
          {snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={() => void list.load()} />}
          {snapshot.status === 'ready' && snapshot.items.length === 0 && <p className="text-label-sm text-muted-foreground" data-result-rows="0">{t('specs.results.sheet.none')}</p>}
          {snapshot.items.length > 0 && (
            <ul className="flex min-w-0 flex-col divide-y divide-border" data-result-rows={about?.total}>
              {snapshot.items.map((row) => <Row key={idOf(row)} row={row} number={number} place={place} day={day} />)}
            </ul>
          )}
          {snapshot.status === 'ready' && problem && <SpecsProblemNotice problem={problem} onRetry={() => void list.loadMore()} />}
          {snapshot.hasMore && !problem && (
            <SecondaryButton className="self-center" onClick={() => void list.loadMore()} aria-disabled={snapshot.loadingMore} disabled={snapshot.loadingMore} data-result-more="">
              {snapshot.loadingMore ? t('specs.results.counting') : t('specs.results.sheet.more', { count: (about?.total ?? 0) - snapshot.items.length })}
            </SecondaryButton>
          )}
        </Part>
        {n && n.trend.some((v) => v !== null) && (
          <Part title={t('specs.results.sheet.trend')}>
            <table className="w-full text-label-sm" data-result-points="">
              <thead>
                <tr className="border-b border-border text-secondary">
                  <th scope="col" className="py-1 pe-3 text-start font-medium">{t('specs.results.sheet.time')}</th>
                  <th scope="col" className="py-1 text-end font-medium">{t('specs.results.sheet.value')}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((name, i) => {
                  const value = n.trend[i]!
                  return (
                    <tr key={name} className="border-b border-border/60">
                      <th scope="row" className="py-1 pe-3 text-start font-normal wrap-anywhere">{name}</th>
                      <td className="py-1 text-end tabular-nums">{value === null ? <span className="text-muted-foreground">{t('specs.results.sheet.few')}</span> : number === 'differences' ? t('specs.results.sheet.early', { share: resultShare(value, words) }) : resultValue(number, { ...n, state: 'counted', value }, words)}</td>
                    </tr>
                  )
                }).reverse()}
              </tbody>
            </table>
          </Part>
        )}
      </div>
    </SideSheet>
  )
}

/** For the name of a number that is not there yet. */
const NOTHING = { state: 'few', value: null, from: 0, part: null, leftOut: 0, totalUsd: null }

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

const idOf = (row: ResultRow): string => (row.kind === 'requirements' ? row.specId : row.kind === 'item' ? row.itemId : row.kind === 'difference' ? row.differenceId : `${row.specId}/${row.criterion}`)

function Row({ row, number, place: { orgSlug, projectKey }, day }: { row: ResultRow; number: ResultNumberName; place: ResultPlace; day(iso: string): string }) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const line = (href: string, name: string, facts: ReadonlyArray<string | null>, first?: string) => (
    <li className="flex min-w-0 flex-col gap-0.5 py-2.5 text-label-sm" data-result-row={row.kind}>
      <ShellLink href={href} className={`w-fit max-w-full wrap-anywhere ${SPECS_LINK} pointer-coarse:py-2`}>
        {first && <span className="font-medium">{first} </span>}
        {name}
      </ShellLink>
      <span className="wrap-anywhere text-muted-foreground">{facts.filter((f) => f !== null).join(' · ')}</span>
    </li>
  )
  switch (row.kind) {
    case 'requirements':
      return line(specPath(orgSlug, projectKey, row.slug), row.title, [resultDays(row.days, words), t('specs.results.row.agreed', { day: day(row.at) })])
    case 'item': {
      const key = `${projectKey}-${row.number}`
      if (number === 'sentBack') return line(workItemPath(orgSlug, projectKey, key), row.title, [row.times ? t('specs.results.row.back', { count: row.times }) : t('specs.results.row.notBack'), row.times ? t('specs.results.row.lastBack', { day: day(row.at) }) : null], key)
      return line(workItemPath(orgSlug, projectKey, key), row.title, [row.days === null ? null : resultDays(row.days, words), t('specs.results.row.finished', { day: day(row.at) })], key)
    }
    case 'criterion':
      return line(specPath(orgSlug, projectKey, row.slug, 'requirements'), row.text || row.spec, [t(row.passed ? 'specs.results.row.passed' : 'specs.results.row.notPassed'), row.spec], row.criterion)
    case 'difference':
      return line(differencePath(orgSlug, projectKey, row.number), row.question, [t(row.cameThrough ? 'specs.results.row.through' : 'specs.results.row.before'), t('specs.results.row.found', { day: day(row.at) })])
  }
}
