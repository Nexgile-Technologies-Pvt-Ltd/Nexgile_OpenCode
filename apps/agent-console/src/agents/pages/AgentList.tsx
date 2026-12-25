/** `areas/<area>/agents`: every agent of the area with who answers for it, its state and what it did today. The address has the search in it. */
import type { FormEvent } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { dollarsIn, doorLine, STATE_TONES, type AgentRow } from '../words.ts'
import { StopButton } from './StopButton.tsx'
import { maySetStops, StopsThatHold, useStops } from './StopsThatHold.tsx'

const EVERY_MS = 10_000
const PAGE = 100
const CHOICES = [
  ['', 'agents.list.all'],
  ['problems', 'agents.list.problems'],
  ['stopped', 'agents.list.stopped'],
  ['limits', 'agents.list.limits'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>

export function AgentList({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, only, from] = [asked.get('search')?.trim() ?? '', CHOICES.find(([value]) => value === asked.get('only'))?.[0] ?? '', Math.max(Math.trunc(Number(asked.get('from'))) || 0, 0)]
  const known = useAnswer('agents.list', { params: { area: area.id }, query: { ...(search && { search }), ...(only && { only }), ...(from > 0 && { from }), limit: PAGE } }, { every: EVERY_MS })
  const stops = useStops(area.id)
  const { data } = known
  const refresh = (): void => {
    void stops.refresh()
    void known.refresh()
  }
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'agents') + (text && `?${text}`))
  }
  const find = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    go({ search: String(form.get('search')).trim(), only: String(form.get('only')) })
  }
  const holding = stops.data?.stops ?? []
  return (
    <Page
      title={t('agents.title')}
      actions={maySetStops(area.roles) && <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: data?.openRuns ?? null }]} stops={stops} onStopped={refresh} />}
    >
      {holding.length > 0 && (
        <section aria-labelledby="stops" className="mb-6">
          <h2 id="stops" className="mb-2 text-label-lg font-semibold">
            {t('agents.stops')}
          </h2>
          <StopsThatHold area={area} stops={holding} names={new Map([['area:null', area.name]])} onLifted={refresh} />
        </section>
      )}
      <form key={`${search} ${only}`} role="search" onSubmit={find} className="mb-4 flex max-w-5xl flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-64 text-label">
          <span className="mb-1 block text-secondary">{t('agents.list.search')}</span>
          <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
        </label>
        <label className="basis-56 text-label">
          <span className="mb-1 block text-secondary">{t('agents.list.which')}</span>
          <select name="only" defaultValue={only} className={FIELD}>
            {CHOICES.map(([value, name]) => (
              <option key={value} value={value}>
                {t(name, { count: (value === 'problems' ? data?.withProblems : value === 'stopped' ? data?.stopped : value === 'limits' ? data?.nearLimits : data?.all) ?? 0 })}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">{t('runs.list.find')}</Button>
      </form>
      <KnownPart known={known}>
        {data && (
          <>
            {data.agents.length === 0 ? (
              <Notice>{t(search || only || from ? 'agents.list.nothing' : 'agents.list.empty')}</Notice>
            ) : (
              <>
                <p className="mb-2 text-label text-secondary">{t('agents.list.count', { count: data.found, first: from + 1, last: from + data.agents.length })}</p>
                <ul className="max-w-5xl divide-y divide-subtle rounded-lg border bg-paper">
                  {data.agents.map((agent) => (
                    <Row key={`${agent.package}/${agent.id}`} area={area.id} agent={agent} />
                  ))}
                </ul>
              </>
            )}
            <nav aria-label={t('agents.list.pages')} className="mt-3 flex gap-3">
              {from > 0 && <Button onClick={() => go({ search, only, from: from > PAGE ? String(from - PAGE) : '' })}>{t('agents.list.before')}</Button>}
              {from + data.agents.length < data.found && <Button onClick={() => go({ search, only, from: String(from + PAGE) })}>{t('agents.list.more')}</Button>}
            </nav>
            <p className="mt-3 text-label text-secondary">{t('agents.zone', { zone: data.timeZone })}</p>
          </>
        )}
      </KnownPart>
    </Page>
  )
}

function Row({ area, agent }: { area: string; agent: AgentRow }) {
  const texts = useTexts()
  const { t, language } = texts
  const { today, problems, sponsor } = agent
  return (
    <li className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_13rem]">
      <div className="min-w-0">
        <Link to={areaPath(area, 'agents', agent.package, agent.id)} className="font-medium break-words underline-offset-2 hover:underline">
          {visible(agent.title)}
        </Link>
        <p className="text-label break-words text-secondary">
          {visible(agent.packageTitle)} {agent.release.version} · {t(agent.level === 'governed' ? 'agents.level.governed' : 'agents.level.native')}
        </p>
      </div>
      <div className="min-w-0 text-label">
        <AgentState state={agent.state} />
        {sponsor && <p className="break-words text-secondary">{t('agents.sponsor', { name: visible(sponsor.name) })}</p>}
        {problems.length > 0 && <p className="font-medium break-words text-destructive">{problems.map((problem) => t(`agents.problem.${problem}`)).join(' · ')}</p>}
      </div>
      <div className="text-label text-secondary">
        <p>{t('agents.today.runs', { count: today.runs })}</p>
        <p>{t('agents.today.cost', { amount: dollarsIn(language, today.costUsd) })}</p>
        {agent.door && <p className={agent.door.runsWithoutCase > 0 ? 'font-medium' : undefined}>{doorLine(texts, agent.door)}</p>}
      </div>
    </li>
  )
}

export function AgentState({ state }: { state: AgentRow['state'] }) {
  const { t } = useTexts()
  return (
    <span className="inline-flex items-center gap-2 text-label font-medium">
      <Dot tone={STATE_TONES[state]} />
      {t(`agents.state.${state}`)}
    </span>
  )
}
