/** Beside what agents remember: how the memory grows and what of it nobody uses, and what is kept about whoever looks at the page. */
import { useId } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { OF_PROGRAMS } from '../from.ts'
import { agentsOf, countsOf, type Growth, monthsOf } from '../growth.ts'
import { monthIn } from '../words.ts'
import { GrowthChart, INK } from './GrowthChart.tsx'
import { countText, DeleteMine, SaveMine } from './MyMemory.tsx'

export const CARD = 'min-w-0 rounded-lg border bg-paper px-4 py-3'
/** While something is being deleted, the page counts along. */
export const SOON_MS = 2_000

/** `agent`: the one that the list beside it is about, `<package>/<agent>`. Empty: all of them. */
export function GrowthCard({ area, agent }: { area: string; agent: string }) {
  const { t, language } = useTexts()
  const id = useId()
  const known = useAnswer('memory.growth', { params: { area } }, { every: (last) => (last?.deletions.length ? SOON_MS : 30_000) })
  const { data } = known
  const counts = data ? countsOf(data, agent) : []
  const entries = counts.reduce((sum, one) => sum + one.entries, 0)
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('memories.growth')}
        </h2>
        {data && <p className="text-label text-secondary">{t('memory.count', { count: entries })}</p>}
      </div>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {agent !== '' && <p className="text-label break-words text-secondary">{agent === OF_PROGRAMS ? t('memories.programs') : t('memories.growth.of', { agent })}</p>}
            {entries === 0 ? <p className="mt-2 text-label text-secondary">{t('memories.growth.none')}</p> : <Drawn growth={data} counts={counts} agent={agent} />}
            {data.deletions.map(({ id: one, entries: all, left }) => (
              <p key={one} className="mt-3 text-label">
                {t('memories.deleting', { left: left.toLocaleString(language), all: all.toLocaleString(language) })}
              </p>
            ))}
            {data.idle > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-label text-secondary">{t('memories.unused', { count: data.idle })}</p>
                <LinkButton to={areaPath(area, 'memory', 'unused')}>{t('memories.unused.look')}</LinkButton>
              </div>
            )}
          </>
        )}
      </KnownPart>
    </section>
  )
}

function Drawn({ growth, counts, agent }: { growth: Growth; counts: Growth['counts']; agent: string }) {
  const { t, language } = useTexts()
  const months = monthsOf({ months: growth.months, counts })
  const agents = agent === '' ? agentsOf(growth) : []
  const cell = (count: number) => <td className="px-2 py-1 text-end tabular-nums">{count.toLocaleString(language)}</td>
  const head = (first: string) => (
    <thead>
      <tr>
        <th scope="col" className="px-2 py-1 text-start font-normal">{first}</th>
        <th scope="col" className="px-2 py-1 text-end font-normal">{t('memories.growth.entries')}</th>
        <th scope="col" className="px-2 py-1 text-end font-normal">{t('memories.growth.read')}</th>
      </tr>
    </thead>
  )
  return (
    <>
      <GrowthChart months={months} timeZone={growth.timeZone} />
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-secondary">
        {(['used', 'unused'] as const).map((one) => (
          <li key={one} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2.5 rounded-xs ${INK[one]}`} />
            {t(`memories.growth.legend.${one}`)}
          </li>
        ))}
      </ul>
      <details className="mt-2">
        <summary className="cursor-pointer text-label underline-offset-2 hover:underline">{t('memories.growth.table')}</summary>
        {agents.length > 0 && (
          <table className="mt-2 text-label">
            <caption className="sr-only">{t('memories.growth.byAgent')}</caption>
            {head(t('memory.agent'))}
            <tbody>
              {agents.map((one) => (
                <tr key={one.agent}>
                  <th scope="row" className="px-2 py-1 text-start font-normal wrap-anywhere">{one.agent === OF_PROGRAMS ? t('memories.programs') : one.agent}</th>
                  {cell(one.entries)}
                  {cell(one.used)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <table className="mt-2 text-label">
          <caption className="sr-only">{t('memories.growth.byMonth')}</caption>
          {head(t('memories.growth.month'))}
          <tbody>
            {months.toReversed().map((month) => (
              <tr key={month.at}>
                <th scope="row" className="px-2 py-1 text-start font-normal">{monthIn(language, month.at, growth.timeZone)}</th>
                {cell(month.entries)}
                {cell(month.used)}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-label text-secondary">{t('memories.growth.what')}</p>
      </details>
    </>
  )
}

export function MineCard({ area, me }: { area: AreaOfMe; me: { name: string } }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const known = useAnswer('my_memory.list', { params: { area: area.id } })
  const { data } = known
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memories.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            <p className="mt-1 text-label break-words text-secondary">
              {data.count === 0 ? t(data.isSetUp ? 'memories.mine.none' : 'memories.mine.notSetUp') : countText(texts, data, me.name)}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <LinkButton to={areaPath(area.id, 'memory', 'me')}>{t(data.count === 0 ? 'memories.mine.more' : 'memories.mine.see')}</LinkButton>
              {data.count > 0 && <SaveMine area={area.id} />}
              {data.count > data.held && <DeleteMine area={area.id} mine={data} at={known.at} refresh={() => void known.refresh()} goesAway={() => document.getElementById(id)} />}
            </div>
          </>
        )}
      </KnownPart>
    </section>
  )
}
