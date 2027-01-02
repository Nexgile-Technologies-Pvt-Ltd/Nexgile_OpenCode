/** `areas/<area>/quality` and `quality/<package>/<agent>`: the agents with their score, and one of them below, day by day, with what has a low score. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useMemo, useRef } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import { testPath } from '../../case-tests/words.ts'
import { isOfKind, kindIn, nounsOf, WORK_KINDS } from '../kinds.ts'
import { AgentCards } from './AgentCards.tsx'
import { AgentPart } from './AgentPart.tsx'
import { choosePath } from '../rounds/address.ts'
import { NEWEST_ROUNDS, NewestRounds } from '../rounds/NewestRounds.tsx'
import { agentName, byNeed } from '../words.ts'
import { areaPath } from '../../state/address.ts'
import { EVERY_MS, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, MayCome, Page } from '../../ui/Page.tsx'
import { Tabs } from '../../ui/Tabs.tsx'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'

/** Before somebody asks for the others. */
const FIRST_CARDS = 12

export function Scores({ area, me, rest: [name, agent] }: ConsolePageProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const search = asked.get('search') ?? ''
  const days = asked.get('days')
  const wanted = kindIn(asked)
  // as long as nobody has chosen, the first kind that is judged here
  const known = useAnswer('quality.list', { params: { area: area.id }, query: { kind: wanted ?? 'first' } }, { every: EVERY_MS })
  // the same question as that of `NewestRounds`, so nobody asks twice
  const hasRounds = (useAnswer('quality_rounds.list', NEWEST_ROUNDS(area.id), { waits: !maySee({ needs: 'quality_rounds.list' }, area.roles) }).data?.rounds.length ?? 0) > 0
  const [soMany, setMost] = useOpened('cards', FIRST_CARDS)
  const most = useLinesShown(soMany)
  const isPressed = useRef(false)
  const { data } = known
  const kind = wanted ?? data?.kind ?? undefined
  const all = useMemo(() => (kind === undefined ? [] : byNeed((data?.agents ?? []).filter((one) => isOfKind(one, kind)))), [data, kind])
  const isLong = useIsLong(search !== '' || all.length > FIRST_CARDS)
  const words = lookedFor(search).split(/\s+/).filter((word) => word !== '')
  const found = all.filter((one) => {
    const text = lookedFor([one.agentTitle, one.agent, one.packageTitle, one.package].join(' '))
    return words.every((word) => text.includes(word))
  })
  const isNamed = name !== undefined
  const shown = isNamed ? all.find((one) => one.package === name && one.agent === agent) : found[0]
  const cards = found.slice(0, most)
  // the one that is shown has its card, wherever it stands in the list
  if (shown && !cards.includes(shown)) cards.unshift(shown)
  const pathOf = (parts: readonly string[], more: Record<string, string> = {}): string => {
    const query = new URLSearchParams({ ...(wanted && { kind: wanted }), ...(search !== '' && { search }), ...more })
    return `${areaPath(area.id, 'quality', ...parts)}${query.size > 0 ? `?${query.toString()}` : ''}`
  }
  return (
    <Page title={t('quality.title')} open={isNamed && shown ? agentName({ t }, shown, all) : null} actions={
        <div className="flex flex-wrap gap-2">
          {maySee({ needs: 'quality_rounds.start' }, area.roles) && <LinkButton to={choosePath(area)}>{t('rounds.choose')}</LinkButton>}
          <LinkButton to={areaPath(area.id, 'quality', 'judged')}>{t('quality.judged')}</LinkButton>
        </div>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('quality.what')}</p>
      {(data ? data.agents.length > 0 : wanted !== undefined) && (
        <Tabs label={t('quality.kinds')} tabs={WORK_KINDS.map((one) => ({ to: `${areaPath(area.id, 'quality', ...(name !== undefined && agent !== undefined ? [name, agent] : []))}?${new URLSearchParams({ kind: one, ...(search !== '' && { search }), ...(days !== null && { days }) }).toString()}`, name: t(`quality.kind.${one}`), isShown: one === kind }))} />
      )}
      <KnownPart known={known}>
      {data && kind !== undefined && (
        <div data-tour-at="scores" className="space-y-6">
          {maySee({ needs: 'case_tests.list' }, area.roles) && <TestsOfCases area={area.id} />}
          {maySee({ needs: 'quality_rounds.list' }, area.roles) && <NewestRounds area={area.id} />}
          {data.agents.length > 0 && all.length === 0 && <Notice>{t('quality.kind.nobody', nounsOf(texts, kind))}</Notice>}
          {data.agents.length === 0 && (
            <div className="max-w-3xl">
              <Notice title={t(hasRounds ? 'quality.none.sample' : 'quality.none')} data-tour-at="no-scores">
                <p>{t(maySee({ needs: 'settings.set' }, area.roles) ? 'quality.none.you' : 'quality.none.other')}</p>
                {maySee({ needs: 'settings.set' }, area.roles) && (
                  <p className="mt-2">
                    <Link to={areaPath(area.id, 'quality', 'judged')} className="font-medium underline underline-offset-2">
                      {t('quality.none.go')}
                    </Link>
                  </p>
                )}
              </Notice>
            </div>
          )}
          {isLong && (
            <ListForm
              values={{ search }}
              from=""
              found={{ count: found.length, hasMore: found.length > most, nothing: t('quality.nothing') }}
              send={t('quality.search.now')}
              onSend={(values) => {
                const query = new URLSearchParams({ ...(wanted && { kind: wanted }), ...(values.search !== '' && { search: values.search! }) }).toString()
                address.go(`${areaPath(area.id, 'quality')}${query === '' ? '' : `?${query}`}`)
              }}
              className="max-w-3xl"
            >
              <ListField label={t('quality.search')} className="min-w-0 flex-1 basis-64">
                <input type="search" name="search" defaultValue={search} maxLength={200} autoComplete="off" className={FIELD} />
              </ListField>
            </ListForm>
          )}
          {all.length > 0 && found.length === 0 && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('quality.nothing')}</p>}
          {isNamed && !shown && all.length > 0 && <Notice>{data.agents.some((one) => one.package === name && one.agent === agent) ? t('quality.kind.notThis', nounsOf(texts, kind)) : t('quality.notJudged')}</Notice>}
          {cards.length > 0 && (
            <div>
              <AgentCards agents={cards} all={all} today={data.today} kind={kind} shown={shown} pathOf={(one) => pathOf([one.package, one.agent], days === null ? {} : { days })} onOpen={() => (isPressed.current = true)} />
              {found.length > most && (
                <Button className="mt-3" onClick={() => setMost(most + FIRST_CARDS * 4)}>
                  {t('quality.more', { count: found.length - most })}
                </Button>
              )}
            </div>
          )}
          {shown && <AgentPart key={kind} kind={kind} area={area} me={me} caseTests={data.caseTests} agent={shown} name={agentName(texts, shown, all)} asked={asked} pathOf={(more) => pathOf([shown.package, shown.agent], more)} isPressed={isPressed} />}
          {all.length > 0 && <p className="text-label text-secondary">{t('quality.zone', { zone: data.timeZone })}</p>}
        </div>
      )}
      </KnownPart>
    </Page>
  )
}

/** Only when there are some: whoever has nothing to do with them reads nothing of them. */
function TestsOfCases({ area }: { area: string }) {
  const { t } = useTexts()
  const known = useAnswer('case_tests.list', { params: { area }, query: { state: 'asked' } }, { every: EVERY_MS })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (Object.values(data.counts).every((count) => count === 0)) return null
  const { asked } = data.counts
  return (
    <p className="-mt-3 text-label">
      {asked > 0 && <span className="font-medium">{t('caseTests.waiting', { count: asked })} </span>}
      <Link to={`${testPath(area)}${asked > 0 ? '?state=asked' : ''}`} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
        {t(asked > 0 ? 'caseTests.waiting.go' : 'caseTests.all')}
      </Link>
    </p>
  )
}
