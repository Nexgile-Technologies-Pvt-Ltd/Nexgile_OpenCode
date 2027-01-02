/**
 * The table of Settings > Benefit (CTL-11): by group, month, repository or kind of work, and by person only where the organisation shows single people. It has
 * the two numbers that say most; "All numbers" makes it as wide as the page, with every number of agents beside that of people.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BENEFIT_LIMITS, type BenefitBy, type BenefitFilters, type BenefitLine } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList } from '../settings/components/use-paged-list'
import { useSettled } from '../settings/components/use-settled'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { usd } from '../budgets/model'
import { CARD, SELECT, TALL } from './looks'
import { BY_KEYS, goneKey, lineName, shareOfAll, shareWords, timeWords } from './model'

const SEARCH_FROM = 8
const HEAD = 'px-3 py-2 font-medium'
/** Fourteen columns of the wide table have to stand beside each other. */
const HEAD_NUMBER = 'px-2 py-2 font-medium text-right'
const CELL = 'px-3 py-2 align-top'
const NUMBER = 'px-2 py-2 align-top text-right tabular-nums whitespace-nowrap'

interface LinesCardProps {
  orgId: string
  by: BenefitBy
  choices: readonly BenefitBy[]
  filters: BenefitFilters
  /** Goes up when the numbers were worked out again. */
  version: number
  search: string
  onSearch(text: string): void
  isWide: boolean
  onWide(isWide: boolean): void
  onBy(by: BenefitBy): void
  /** What the page says about single people. */
  children?: ReactNode
}

export function LinesCard({ orgId, by, choices, filters, version, search, onSearch, isWide, onWide, onBy, children }: LinesCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<BenefitLine>(
    `benefit-lines:${orgId}:${by}:${JSON.stringify(filters)}:${q}:${version}`,
    (cursor) => platform.call('benefit.lines', { params: { orgId }, query: { by, ...filters, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: (line) => line.key, counts: true, quiet: true },
  )
  const { items } = snapshot
  return (
    <section aria-labelledby={id} className={`${CARD} gap-3 text-label-sm ${isWide ? 'xl:col-span-2' : ''}`} data-benefit-lines={by} data-benefit-wide={isWide || undefined}>
      <h2 id={id} className="sr-only">{t('web.benefit.lines.title')}</h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-w-0 items-center gap-2">
          <span className="font-medium">{t('web.benefit.lines.by')}</span>
          <select value={by} onChange={(event) => { onSearch(''); onBy(event.target.value as BenefitBy) }} className={SELECT} data-benefit-by="">
            {choices.map((choice) => <option key={choice} value={choice}>{t(BY_KEYS[choice])}</option>)}
          </select>
        </label>
        <SecondaryButton onClick={() => onWide(!isWide)} className={TALL} data-benefit-all-numbers="">{t(isWide ? 'web.benefit.lines.fewer' : 'web.benefit.lines.all')}</SecondaryButton>
      </div>
      {(items.length > SEARCH_FROM || search !== '') && by !== 'month' && by !== 'work' && <ListSearch label={t('web.benefit.lines.search')} value={search} onChange={onSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="benefit-lines" />}
      {snapshot.status === 'ready' && items.length === 0 && <p role="status" className="text-secondary" data-benefit-lines-empty="">{t(q ? 'web.benefit.lines.nothingFound' : 'web.benefit.lines.empty')}</p>}
      {items.length > 0 && (
        <div className="relative overflow-x-auto" role="region" aria-labelledby={id} tabIndex={0}>
          <table className="w-full border-collapse text-left" data-benefit-rows={items.length}>
            {isWide ? <WideHead by={by} /> : (
              <thead className="text-secondary">
                <tr>
                  <th scope="col" className={HEAD}>{t(BY_KEYS[by])}</th>
                  <th scope="col" className={HEAD}>{t('web.benefit.lines.merged')}</th>
                  <th scope="col" className={HEAD}>{t('web.benefit.lines.changed')}</th>
                </tr>
              </thead>
            )}
            <tbody>{items.map((line) => <Line key={line.key} line={line} by={by} isWide={isWide} />)}</tbody>
          </table>
        </div>
      )}
      {snapshot.hasMore && <SecondaryButton className={`self-start ${TALL}`} onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-benefit-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
      {children}
    </section>
  )
}

/** How many people used an agent is known of a group and of a month. */
const hasUsed = (by: BenefitBy): boolean => by === 'group' || by === 'month'
/** Whose work it was counts for agents only: people do not say what a pull request is for. */
const hasPeople = (by: BenefitBy): boolean => by !== 'work'

function WideHead({ by }: { by: BenefitBy }) {
  const { t } = useTranslation()
  const own = ['opened', 'merged', 'untilMerged', 'changed', 'takenBack'] as const
  return (
    <thead className="text-secondary">
      <tr>
        <th scope="col" rowSpan={2} className={`${HEAD} align-bottom`}>{t(BY_KEYS[by])}</th>
        {hasUsed(by) && <th scope="col" rowSpan={2} className={`${HEAD_NUMBER} align-bottom`}>{t('web.benefit.lines.used')}</th>}
        <th scope="colgroup" colSpan={8} className={`${HEAD} border-l border-border text-center`}>{t('web.benefit.byAgents')}</th>
        {hasPeople(by) && <th scope="colgroup" colSpan={5} className={`${HEAD} border-l border-border text-center`}>{t('web.benefit.byPeople')}</th>}
        {hasPeople(by) && <th scope="col" rowSpan={2} className={`${HEAD_NUMBER} border-l border-border align-bottom`}>{t('web.benefit.lines.share')}</th>}
      </tr>
      <tr>
        {own.map((name) => <th key={name} scope="col" className={`${HEAD_NUMBER} ${name === 'opened' ? 'border-l border-border' : ''}`}>{t(`web.benefit.lines.${name}`)}</th>)}
        <th scope="col" className={HEAD_NUMBER}>{t('web.benefit.lines.cost')}</th>
        <th scope="col" className={HEAD_NUMBER}>{t('web.benefit.lines.costEach')}</th>
        <th scope="col" className={HEAD_NUMBER}>{t('web.benefit.lines.finished')}</th>
        {hasPeople(by) && own.map((name) => <th key={name} scope="col" className={`${HEAD_NUMBER} ${name === 'opened' ? 'border-l border-border' : ''}`}>{t(`web.benefit.lines.${name}`)}</th>)}
      </tr>
    </thead>
  )
}

function Line({ line, by, isWide }: { line: BenefitLine; by: BenefitBy; isWide: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { name, isTyped } = lineName(line, by, locale, t)
  const { agents, people } = line
  const said = (n: number) => formatNumber(n, { locale })
  const none = <None />
  const columns = isWide ? (hasUsed(by) ? 1 : 0) + 8 + (hasPeople(by) ? 6 : 0) : 2
  const of = (numbers: NonNullable<BenefitLine['people']>) => [
    said(numbers.opened), said(numbers.merged), numbers.minutesToMerge === null ? none : timeWords(numbers.minutesToMerge, locale, t), shareWords(numbers.changed, locale, t) ?? none, shareWords(numbers.takenBack, locale, t) ?? none,
  ]
  return (
    <tr className="border-t border-border" data-benefit-line={line.key} data-benefit-kind={line.kind}>
      <th scope="row" className={`${CELL} min-w-28 max-w-72 font-normal wrap-anywhere`}>
        <span {...(isTyped ? nameProps(name, 300) : { children: name })} />
        {line.isGone && line.name && <span className="block text-secondary">{t(goneKey(by))}</span>}
        {line.kind !== 'small' && line.kind !== 'covers' && line.monthsLeftOut > 0 && <span className="block text-secondary" data-benefit-left-out={line.monthsLeftOut}>{t('web.benefit.monthsLeftOut', { count: line.monthsLeftOut, small: formatNumber(BENEFIT_LIMITS.smallGroup, { locale }) })}</span>}
      </th>
      {agents === null ? (
        <td colSpan={columns} className={`${CELL} text-secondary`} data-benefit-hidden={line.kind}>{t(line.kind === 'covers' ? 'web.benefit.lines.covers' : 'web.benefit.lines.small', { number: formatNumber(BENEFIT_LIMITS.smallGroup, { locale }) })}</td>
      ) : !isWide ? (
        <>
          <td className={`${CELL} tabular-nums`} data-benefit-merged={agents.merged}>{said(agents.merged)}</td>
          <td className={`${CELL} tabular-nums`} data-benefit-changed="">{shareWords(agents.changed, locale, t) ?? none}</td>
        </>
      ) : (
        <>
          {hasUsed(by) && <td className={NUMBER}>{line.used ? t('web.benefit.of', { n: said(line.used.n), of: said(line.used.of) }) : none}</td>}
          {of(agents).map((value, at) => <td key={at} className={`${NUMBER} ${at === 0 ? 'border-l border-border' : ''}`}>{value}</td>)}
          <td className={NUMBER}>{usd(agents.usd, locale, t)}</td>
          <td className={NUMBER}>{agents.usdForEach === null ? none : usd(agents.usdForEach, locale, t)}</td>
          <td className={NUMBER}>{said(agents.finished)}</td>
          {hasPeople(by) && (people ? of(people) : Array.from({ length: 5 }, () => none)).map((value, at) => <td key={at} className={`${NUMBER} ${at === 0 ? 'border-l border-border' : ''}`}>{value}</td>)}
          {hasPeople(by) && <td className={`${NUMBER} border-l border-border`}>{shareWords(shareOfAll(line), locale, t) ?? none}</td>}
        </>
      )}
    </tr>
  )
}

/** Nothing to work a number out of. */
export function None() {
  const { t } = useTranslation()
  return <><span aria-hidden="true">–</span><span className="sr-only">{t('web.benefit.noNumber')}</span></>
}
