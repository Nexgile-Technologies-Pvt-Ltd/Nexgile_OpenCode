/**
 * What was done with the memory of the area lately (docs/agents/memory.md, "What was done lately"): in numbers for a day, a week or a month, for each agent, and as a list of
 * the last calls. The address has the time, the number that the chart shows and the search in it.
 */
import { useId, useRef, useState } from 'react'
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Activity, CALLERS, COUNTED, type Counted, type Counts, DID, oneOf, partText, type Period, PERIODS } from '../calls.ts'
import { CallList } from './CallList.tsx'
import { CallsChart } from './CallsChart.tsx'

const PAGE = 20
const CHIP = 'inline-flex min-h-7 max-w-full items-center rounded-full border px-3 text-label pointer-coarse:min-h-11'

export function ActivityPage({ area: ofPerson }: { area: AreaOfMe }) {
  const area = ofPerson.id
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  const period = oneOf(PERIODS, query.get('period')) ?? 'week'
  const shown = oneOf(COUNTED, query.get('show')) ?? 'read'
  const did = oneOf(DID, query.get('did')) ?? ''
  const by = oneOf(CALLERS, query.get('by')) ?? ''
  const agent = /^[^/]+\/[^/]+$/.test(query.get('agent') ?? '') ? query.get('agent')! : ''
  const after = query.get('after') ?? ''
  /** What is usual does not stand in the address. */
  const pathOf = (more: Record<string, string>): string => {
    const all = { period, show: shown, did, by, agent, ...more }
    const text = new URLSearchParams(Object.entries(all).filter(([name, value]) => value !== '' && !(name === 'period' && value === 'week') && !(name === 'show' && value === 'read'))).toString()
    return areaPath(area, 'memory', 'activity') + (text && `?${text}`)
  }
  /** Whoever reads the numbers reads those of the other time too. */
  const [isTable, setTable] = useState(false)
  const known = useAnswer('memory.activity', { params: { area }, query: { period } })
  return (
    <Page title={t('memory.title')} open={t('keeps.parts.activity')}>
      <MemoryTabs area={ofPerson} shown="activity" />
      <div className="max-w-5xl">
        <p className="mb-4 max-w-prose text-secondary">{t('memoryCalls.explained')}</p>
        <nav aria-label={t('memoryCalls.period')} className="mb-4">
          <ul className="flex flex-wrap gap-2">
            {PERIODS.map((one) => (
              <li key={one}>
                <Link to={pathOf({ period: one })} aria-current={one === period ? 'true' : undefined} className={`${CHIP} ${one === period ? 'border-accent bg-accent-tint font-semibold text-accent' : 'border-control bg-paper'}`}>
                  {t(`memoryCalls.period.${one}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {/* the list below stays about where it is while another time is on its way */}
        <div className="min-h-88">
          <KnownPart known={known}>{known.data && <Numbers activity={known.data} period={period} shown={shown} pathOf={pathOf} isTable={isTable} onTable={setTable} />}</KnownPart>
        </div>
        <Calls area={area} which={{ did, by, agent }} after={after} agents={known.data?.agents ?? []} pathOf={pathOf} />
      </div>
    </Page>
  )
}

interface NumbersProps {
  activity: Activity
  period: Period
  shown: Counted
  pathOf(more: Record<string, string>): string
  isTable: boolean
  onTable(isOpen: boolean): void
}

function Numbers({ activity, period, shown, pathOf, isTable, onTable }: NumbersProps) {
  const { t, language } = useTexts()
  const { times, all, agents, timeZone } = activity
  const id = useId()
  return (
    <div className="space-y-4">
      <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-3">
        <h2 id={id} className="sr-only">
          {t(`memoryCalls.period.${period}`)}
        </h2>
        <ul aria-label={t('memoryCalls.numbers')} className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
          {COUNTED.map((one) => (
            <li key={one}>
              <Link
                to={pathOf({ show: one })} aria-current={one === shown ? 'true' : undefined}
                className={`block rounded-lg border px-3 py-2 ${one === shown ? 'border-accent bg-accent-tint' : 'border-subtle hover:border-control'}`}
              >
                <span className="block text-label text-secondary">{t(`memoryCalls.${one}`)}</span>{' '}
                <span className="block text-title font-semibold">{all[one].toLocaleString(language)}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-4 mb-6 text-label text-secondary">{t(`memoryCalls.${shown}.more`)}</p>
        <CallsChart activity={activity} what={shown} period={period} />
        <details className="mt-3" open={isTable} onToggle={({ currentTarget }) => onTable(currentTarget.open)}>
          <summary className="cursor-pointer text-label underline-offset-2 hover:underline">{t('memories.growth.table')}</summary>
          <div className="mt-2">
            <CountTable label={t(`memoryCalls.times.${period}`)} first={t(period === 'day' ? 'memoryCalls.hour' : 'memoryCalls.day')} rows={times.toReversed().map(({ at, counts }) => ({ key: at, name: partText(language, at, period, timeZone), counts }))} />
          </div>
        </details>
        <AreaClock timeZone={timeZone} />
      </section>
      {agents.length > 0 && (
        <CountTable
          label={t('memoryCalls.agents')} first={t('memoryCalls.whose')}
          rows={agents.map(({ package: name, agent, counts }) =>
            agent === ''
              ? { key: '', name: t('memories.programs'), counts }
              : {
                  key: `${name}/${agent}`, counts,
                  name: (
                    <Link to={pathOf({ agent: `${name}/${agent}` })} className="underline underline-offset-2">
                      {name}/{agent}
                    </Link>
                  ),
                },
          )}
        />
      )}
    </div>
  )
}

function CountTable({ label, first, rows }: { label: string; first: string; rows: ReadonlyArray<{ key: string; name: React.ReactNode; counts: Counts }> }) {
  const { t, language } = useTexts()
  return (
    <Table label={label} look="numbers" columns={[{ id: 'of', name: first }, ...COUNTED.map((one) => ({ id: one, name: t(`memoryCalls.${one}`), className: 'w-[13%]' }))]}>
      {rows.map(({ key, name, counts }) => (
        <Row key={key}>
          <RowName>{name}</RowName>
          {COUNTED.map((one) => (
            <Cell key={one} of={one} className="tabular-nums">
              {counts[one].toLocaleString(language)}
            </Cell>
          ))}
        </Row>
      ))}
    </Table>
  )
}

interface CallsProps {
  area: string
  which: { did: string; by: string; agent: string }
  after: string
  agents: Activity['agents']
  pathOf(more: Record<string, string>): string
}

function Calls({ area, which: { did, by, agent }, after, agents, pathOf }: CallsProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const id = useId()
  const [name, one] = agent.split('/')
  const known = useAnswer('memory.calls', {
    params: { area },
    query: { limit: PAGE, ...(did && { did: did as (typeof DID)[number] }), ...(by && { by: by as (typeof CALLERS)[number] }), ...(name && one && { package: name, agent: one }), ...(after && { after }) },
  })
  const { data } = known
  const nothing = nothingOn(t, after, t(did || by || agent ? 'memoryCalls.nothing' : 'memoryCalls.none'))
  /** An agent that has done nothing in the time chosen above is still one that somebody has chosen, or chooses again. */
  const seen = useRef(new Set<string>()).current
  for (const { package: of, agent: its } of agents) if (its !== '') seen.add(`${of}/${its}`)
  if (agent) seen.add(agent)
  return (
    <section aria-labelledby={id} className="mt-6">
      <h2 id={id} className="mb-3 text-label-lg font-semibold">
        {t('memoryCalls.list')}
      </h2>
      <ListForm values={{ did, by, agent }} from={after} found={data ? { count: data.calls.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(values) => address.go(pathOf(values))}>
        <ListField label={t('memoryCalls.what')} className="min-w-0 basis-40">
          <select name="did" className={FIELD}>
            <option value="">{t('memoryCalls.all')}</option>
            {DID.map((what) => (
              <option key={what} value={what}>
                {t(`memoryCalls.${what}`)}
              </option>
            ))}
          </select>
        </ListField>
        <ListField label={t('memoryCalls.who')} className="min-w-0 basis-40">
          <select name="by" className={FIELD}>
            <option value="">{t('memoryCalls.everybody')}</option>
            {CALLERS.map((who) => (
              <option key={who} value={who}>
                {t(`memoryCalls.by.${who}`)}
              </option>
            ))}
          </select>
        </ListField>
        <ListField label={t('memoryCalls.whose')} className="min-w-0 basis-56">
          <select name="agent" className={FIELD}>
            <option value="">{t('memory.agent.all')}</option>
            {[...seen].sort().map((of) => (
              <option key={of} value={of}>
                {of}
              </option>
            ))}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known} isSecond>
        {data?.calls.length === 0 && <Notice>{nothing}</Notice>}
        {data && data.calls.length > 0 && (
          <>
            <CallList area={area} calls={data.calls} timeZone={data.timeZone} />
            <AreaClock timeZone={data.timeZone} />
          </>
        )}
        {data && (
          <ListPages
            label={t('memoryCalls.pages')}
            back={after ? { text: t('memory.newest'), go: () => address.go(pathOf({})) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(pathOf({ after: data.next! })) }}
          />
        )}
      </KnownPart>
    </section>
  )
}
