/**
 * `areas/<area>/quality`: scores of real work, for each agent, day by day, and the runs with a low score (docs/agents/quality.md).
 * `areas/<area>/quality/<package>/<agent>` shows one agent below the cards, `areas/<area>/quality/judged` what is judged, and `areas/<area>/quality/tests` the tests that
 * were made out of real cases (docs/agents/case-tests.md).
 */
import { useMemo, useRef, useState } from 'react'
import { CaseTests } from '../case-tests/pages/CaseTests.tsx'
import { testPath } from '../case-tests/words.ts'
import { AgentCards } from '../quality/pages/AgentCards.tsx'
import { AgentPart } from '../quality/pages/AgentPart.tsx'
import { WhatIsJudged } from '../quality/pages/WhatIsJudged.tsx'
import { agentName, byNeed, keyOf } from '../quality/words.ts'
import { areaPath } from '../state/address.ts'
import { EVERY_MS, useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Link, LinkButton } from '../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { type ConsolePageProps, maySee } from './index.ts'

/** Before somebody asks for the others. */
const FIRST_CARDS = 12

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function Quality(props: ConsolePageProps) {
  const [first, second] = props.rest
  // two parts name an agent, so these addresses are those of no package. A package can be called `tests`, but the id of an agent is no number like that of a test
  if (first === 'judged' && second === undefined) return <WhatIsJudged {...props} />
  if (first === 'tests' && (second === undefined || UUID.test(second))) return <CaseTests {...props} />
  return <Scores {...props} />
}

function Scores({ area, me, rest: [name, agent] }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const search = asked.get('search') ?? ''
  const known = useAnswer('quality.list', { params: { area: area.id } }, { every: EVERY_MS })
  const [most, setMost] = useState(FIRST_CARDS)
  const isPressed = useRef(false)
  const { data } = known
  const all = useMemo(() => byNeed(data?.agents ?? []), [data])
  const isLong = useIsLong(search !== '' || all.length > FIRST_CARDS)
  const words = search.toLocaleLowerCase(language).split(/\s+/).filter((word) => word !== '')
  const found = all.filter((one) => {
    const text = [one.agentTitle, one.agent, one.packageTitle, one.package].join(' ').toLocaleLowerCase(language)
    return words.every((word) => text.includes(word))
  })
  const isNamed = name !== undefined
  const shown = isNamed ? all.find((one) => one.package === name && one.agent === agent) : found[0]
  const cards = found.slice(0, most)
  // the one that is shown has its card, wherever it stands in the list
  if (shown && !cards.includes(shown)) cards.unshift(shown)
  const pathOf = (parts: readonly string[], more: Record<string, string> = {}): string => {
    const query = new URLSearchParams({ ...(search !== '' && { search }), ...more })
    return `${areaPath(area.id, 'quality', ...parts)}${query.size > 0 ? `?${query.toString()}` : ''}`
  }
  const days = asked.get('days')
  return (
    <Page title={t('quality.title')} known={known} actions={<LinkButton to={areaPath(area.id, 'quality', 'judged')}>{t('quality.judged')}</LinkButton>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('quality.what')}</p>
      {data && (
        <div data-tour-at="scores" className="space-y-6">
          {maySee({ needs: 'case_tests.list' }, area.roles) && <TestsOfCases area={area.id} />}
          {all.length === 0 && (
            <div className="max-w-3xl">
              <Notice title={t('quality.none')} data-tour-at="no-scores">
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
              onSend={(values) => address.go(`${areaPath(area.id, 'quality')}${values.search === '' ? '' : `?${new URLSearchParams({ search: values.search! }).toString()}`}`)}
              className="max-w-3xl"
            >
              <ListField label={t('quality.search')} className="min-w-0 flex-1 basis-64">
                <input type="search" name="search" defaultValue={search} maxLength={200} autoComplete="off" className={FIELD} />
              </ListField>
            </ListForm>
          )}
          {all.length > 0 && found.length === 0 && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('quality.nothing')}</p>}
          {isNamed && !shown && <Notice>{t('quality.notJudged')}</Notice>}
          {cards.length > 0 && (
            <div>
              <AgentCards agents={cards} all={all} today={data.today} shown={shown} pathOf={(one) => pathOf([one.package, one.agent], days === null ? {} : { days })} onOpen={() => (isPressed.current = true)} />
              {found.length > most && (
                <Button className="mt-3" onClick={() => setMost(most + FIRST_CARDS * 4)}>
                  {t('quality.more', { count: found.length - most })}
                </Button>
              )}
            </div>
          )}
          {shown && <AgentPart area={area} me={me} caseTests={data.caseTests} agent={shown} name={agentName(texts, shown, all)} asked={asked} pathOf={(more) => pathOf([shown.package, shown.agent], more)} isPressed={isPressed} />}
          {all.length > 0 && <p className="text-label text-secondary">{t('quality.zone', { zone: data.timeZone })}</p>}
        </div>
      )}
    </Page>
  )
}

/** Only when there are some: whoever has nothing to do with them reads nothing of them. */
function TestsOfCases({ area }: { area: string }) {
  const { t } = useTexts()
  const { data } = useAnswer('case_tests.list', { params: { area }, query: { state: 'asked' } }, { every: EVERY_MS })
  if (!data || Object.values(data.counts).every((count) => count === 0)) return null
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
