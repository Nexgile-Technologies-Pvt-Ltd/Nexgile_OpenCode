/** `areas/<area>/models/of/<connection>`: the models that a provider of the area has now, each with its test and the way into a role (BLD-1, docs/agents/models.md). */
import { useEffect, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { byPlace, EVERY_CATALOGUE_MS, placeOf } from '../catalogue.ts'
import type { Connection } from '../draft.ts'
import { notAllowedText } from '../not-allowed.ts'
import { TakeModel } from '../pages/TakeModel.tsx'
import { whereOf } from '../where.ts'
import { problemText } from '../words.ts'
import { MakerModels, type Tried } from './MakerModels.tsx'
import { asOfCatalogue, lacksOf, type LookedAt, type ModelOfMaker, typedModel, valuesFor } from './makers.ts'
import { ToModels } from './ToModels.tsx'
import { foundAt, keepFound, useTries } from './use-tries.ts'

const LOOK_MS = 50_000
const TRY_MS = 30_000

export function ModelsOf({ area, rest }: ConsolePageProps) {
  const texts = useTexts()
  const { t } = texts
  const name = rest[1] ?? ''
  const known = useAnswer('models.list', { params: { area: area.id } })
  const connection = known.data?.connections.find((one) => one.name === name) ?? null
  const mayAsk = maySee({ needs: 'models.look_again' }, area.roles)
  return (
    <Page title={connection ? t('models.makers.of', { name: visible(name) }) : t('models.title')} known={known} above={<ToModels area={area.id} />}>
      {known.data && (!connection || !mayAsk) && <p className="max-w-3xl rounded-lg border bg-paper px-4 py-6 text-secondary">{t(mayAsk ? 'models.makers.of.gone' : 'models.makers.of.onlyAdministrators')}</p>}
      {connection && mayAsk && (
        <>
          <p className="-mt-2 mb-4 text-secondary wrap-anywhere sm:-mt-5">{[whereOf(texts, connection), ...connection.labels.map(visible)].join(' · ')}</p>
          <List key={name} area={area} connection={connection} known={known} />
        </>
      )}
    </Page>
  )
}

function List({ area, connection, known }: Pick<ConsolePageProps, 'area'> & { connection: Connection; known: ReturnType<typeof useAnswer<'models.list'>> }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { name } = connection
  const catalogue = useAnswer('models.catalogue', { params: { area: area.id } }, { every: EVERY_CATALOGUE_MS })
  const [before] = useState(() => foundAt(area.id, name))
  const [looked, setLooked] = useState<LookedAt | null>(before?.looked ?? null)
  const [own, setOwn] = useState<readonly ModelOfMaker[]>([])
  const [isLooking, setLooking] = useState(false)
  const [problem, setProblem] = useState<ApiError | Lost | null>(null)
  const { tried, test } = useTries(before?.tried)
  const round = useRef<AbortController | null>(null)

  const look = async (): Promise<void> => {
    round.current?.abort()
    const its = new AbortController()
    round.current = its
    setLooking(true)
    setProblem(null)
    try {
      const answer = await client('models.look_again', { params: { area: area.id, connection: name } }, { timeoutMs: LOOK_MS, signal: its.signal })
      if (its.signal.aborted) return
      setLooked(answer)
    } catch (error) {
      if (its.signal.aborted) return
      setProblem(failureOf(error))
    }
    setLooking(false)
  }
  useEffect(() => {
    if (!before) void look()
    return () => round.current?.abort()
  }, [])
  useEffect(() => {
    if (looked && (looked.state === 'list' || looked.state === 'no_list')) keepFound(area.id, name, { looked, tried })
  }, [looked, tried])

  const testOne = (one: ModelOfMaker): void =>
    void test(one.model, async (): Promise<Tried> => {
      // without the values of a role, so that the list of the provider has this test too
      const { state, test: answer } = await client('models.test', { params: { area: area.id }, body: { connection: name, model: one.model, thinking: 'off' } }, { timeoutMs: TRY_MS })
      void known.refresh()
      return state === 'over' && answer ? { state: 'over', problem: answer.problem, lines: answer.lines } : { state: 'too_long' }
    })
  // what was tested before, here or on the page of the models. A test from here is the newest
  const saved = connection.tested.map(({ model, problem: why, lines }) => [model, { state: 'over', problem: why, lines }] as const)
  const all = new Map<string, Tried>([...saved, ...[...tried].filter(([model, one]) => one.state !== 'too_long' || !saved.some(([other]) => other === model))])
  const missing = [...new Set([...own.map(({ model }) => model), ...connection.tested.map(({ model }) => model)])].filter((model) => !looked?.models.some((one) => one.model === model))
  const models = [...missing.map(typedModel), ...(looked?.models ?? [])]
  const { data } = catalogue
  const take = (one: ModelOfMaker) => {
    if (!data || !looked?.today) return null
    const model = byPlace(data.models, placeOf({ connection: name, model: one.model })) ?? asOfCatalogue(one, name, looked.today, lacksOf(known.data?.labels ?? [], connection.labels))
    return <TakeModel area={area} model={model} catalogue={data} list={known.data ?? null} values={valuesFor(one)} />
  }
  const isThere = looked?.state === 'list' || looked?.state === 'no_list'
  return (
    <section aria-label={t('models.makers.models')} aria-busy={isLooking} className={`${CARD} max-w-5xl space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-label-lg font-semibold">{t('models.makers.models')}</h2>
        <Button disabled={isLooking} onClick={() => void look()}>
          {t('models.makers.look')}
        </Button>
      </div>
      {isLooking && (
        <Said isAnswer className="text-label">
          {t('models.makers.looking', { name: visible(name) })}
        </Said>
      )}
      <div role="alert" className="space-y-3 empty:hidden">
        {problem instanceof Lost ? <Notice kind="bad">{t('models.makers.lost')}</Notice> : problem && <ErrorWords error={problem} />}
        {looked?.state === 'failed' && (
          <Notice kind="bad" title={problemText(texts, looked.problem!, connection)}>
            <p lang="en" className="wrap-anywhere">
              {visible(looked.problem!.message)}
            </p>
          </Notice>
        )}
        {looked?.state === 'not_allowed' && <Notice kind="bad">{notAllowedText(texts, looked.notAllowed!, 'choose')}</Notice>}
      </div>
      {isThere && (
        <>
          {looked.state === 'no_list' && <Notice>{t('models.makers.noList', { name: visible(name) })}</Notice>}
          <MakerModels models={models} today={looked.today!} others={looked.others} isWhole={looked.isWhole} tried={all} test={testOne} add={(model) => setOwn([typedModel(model), ...own])} more={take} />
        </>
      )}
    </section>
  )
}
