/** `areas/<area>/quality/make-tests?…`: the runs of a filter, ticked ones, or those with a low mark in a round of judging, and how many of them become tests (EVA-6, docs/agents/case-tests.md#many-at-once). */
import { useId } from 'react'
import { API_ROUTES } from '../../api/routes.ts'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { filterWords } from '../../runs/find-words.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { CARD } from '../../ui/card.ts'
import { askedOf, setPath } from './address.ts'
import { ChooseTests, whichOf } from './ChooseTests.tsx'
import { Ways } from './parts.tsx'

export function MakeTests({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  const id = useId()
  const asked = askedOf(address.query())
  const params = { area: area.id }
  const mayMake = maySee({ needs: 'case_sets.make' }, area.roles)
  const isFilter = asked.round === null && asked.runs === null
  const round = useAnswer('quality_rounds.get', { params: { ...params, round: asked.round?.id ?? '' }, query: {} }, { waits: asked.round === null || !mayMake, every: 60_000 })
  const choices = useAnswer('runs.choices', { params, query: {} }, { waits: !isFilter || !mayMake }).data
  const zone = useAnswer('area.get', { params }).data?.timeZone ?? 'UTC'
  const name = round.data?.round.name
  return (
    <Page title={t('caseSets.make.title')} above={<Ways area={area.id} runs={isFilter ? asked.filter : null} round={asked.round?.id ?? null} />}>
      {!mayMake ? maySee({ needs: 'case_sets.get' }, area.roles) ? <Notice>{t('caseSets.notYou')}</Notice> : <ErrorNotice error={{ code: 'forbidden', requestId: null, roles: API_ROUTES['case_sets.make'].roles }} isPage /> : round.error?.code === 'not_found' ? <Notice>{t('caseSets.error.no_round')}</Notice> : (
        <>
          <p data-which className="-mt-2 mb-6 max-w-4xl text-secondary wrap-anywhere sm:-mt-5">
            {asked.round !== null ? name !== undefined && t(asked.round.reason === null ? 'caseSets.which.round' : 'caseSets.which.reason', { name: visible(name) }) : asked.runs !== null ? t('caseSets.which.runs', { count: asked.runs.length }) : t('caseSets.which.filter', { filter: filterWords(texts, asked.filter, choices, zone) })}
          </p>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,32rem)_minmax(0,24rem)]">
            <div className={CARD}>
              <ChooseTests key={JSON.stringify(asked)} area={area.id} which={whichOf(asked)} {...(name !== undefined && { usualName: name })} onMade={(set) => leadOn(setPath(area.id, set))} />
            </div>
            <section aria-labelledby={id} className="text-label">
              <h2 id={id} className="mb-2 text-label-lg font-semibold">{t('caseSets.then')}</h2>
              <ol className="list-decimal space-y-1.5 ps-5">
                {([1, 2, 3, 4] as const).map((step) => <li key={step}>{t(`caseSets.then.${step}`)}</li>)}
              </ol>
            </section>
          </div>
        </>
      )}
    </Page>
  )
}
