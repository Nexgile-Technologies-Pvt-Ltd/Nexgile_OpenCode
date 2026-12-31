/** `areas/<area>/models/choose/compare`: up to four models beside each other, with what the tests of each package say about each. */
import type { ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { CATALOGUE, askedIn, byPlace, type Catalogue, comparedPackages, type ModelOfCatalogue, type Numbers, pickedIn, placeOf, queryOf, SHOWN, whyNot } from '../catalogue.ts'
import { endText, knownText, labelsIn, listDayOf, rightIn, worksIn } from '../catalogue-words.ts'
import { numberIn, secondsIn } from '../words.ts'
import { dollarsIn } from '../../agents/words.ts'
import type { PartOfCatalogue } from './Catalogue.tsx'
import { Marks, modelPath, Prices, Quiet, Reads, ToAll, whereIs, whyNotText } from './CatalogueRows.tsx'
import { mayChoose, TakeModel } from './TakeModel.tsx'
import { TryModels } from './TryModels.tsx'

export function ComparedModels({ area, known, list }: PartOfCatalogue) {
  const { t } = useTexts()
  const { address } = useConsole()
  const query = address.query()
  const { data } = known
  const places = pickedIn(query)
  const models = data ? places.flatMap((place) => byPlace(data.models, place) ?? []) : []
  const gone = places.length - models.length
  return (
    <Page title={t('models.choose.compare.title')} known={known} above={<ToAll area={area.id} query={query} />}>
      {data && (
        <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
          {gone > 0 && <p className="text-label">{t('models.choose.compare.gone', { count: gone })}</p>}
          {models.length < 2 ? (
            <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.choose.compare.none')}</p>
          ) : (
            <>
              <Compared data={data} area={area} models={models} list={list} />
              <Quiet>
                {t('models.choose.note')} {t('models.choose.tests.name')}
              </Quiet>
              <TryModels area={area} models={models} catalogue={data} />
            </>
          )}
        </div>
      )}
    </Page>
  )
}

const LINK = 'inline-flex min-h-6 items-center underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11'

function Compared({ data, area, models, list }: { data: Catalogue; models: readonly ModelOfCatalogue[] } & Pick<PartOfCatalogue, 'area' | 'list'>) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const asked = askedIn(address.query())
  // two versions of the same name, or the same model at two providers: the place tells them apart
  const isTwice = new Set(models.map(({ model }) => model)).size < models.length
  const nameOf = (one: ModelOfCatalogue): string => (isTwice ? `${visible(one.model)} (${visible(one.connection)})` : visible(one.model))
  const packages = comparedPackages(models)
  const rows: Array<{ id: string; name: ReactNode; cell(one: ModelOfCatalogue): ReactNode }> = [
    { id: 'provider', name: t('models.choose.of.provider'), cell: (one) => whereIs(texts, data, one.connection) },
    { id: 'labels', name: t('models.choose.of.labels'), cell: (one) => labelsIn(texts, data.connections.find(({ name }) => name === one.connection)?.labels ?? []) },
    ...(models.some(({ profile }) => profile !== null) ? [{ id: 'region', name: t('models.choose.of.region'), cell: ({ profile }: ModelOfCatalogue) => (profile === null ? '' : t('models.choose.of.region.is', { profile: visible(profile) })) }] : []),
    { id: 'price', name: t('models.choose.of.price'), cell: (one) => <Prices one={one} /> },
    { id: 'reads', name: t('models.choose.of.reads'), cell: (one) => <Reads one={one} /> },
    { id: 'answers', name: t('models.choose.of.answers'), cell: ({ answers }) => (answers === null ? t('models.choose.notKnown') : numberIn(language, answers)) },
    ...SHOWN.map((can) => ({ id: can, name: t(`models.choose.of.${can}`), cell: (one: ModelOfCatalogue) => knownText(texts, one[can], listDayOf(one, data)) })),
    { id: 'ends', name: t('models.choose.of.ends'), cell: ({ ends }) => (ends ? endText(texts, ends) : t('models.choose.of.ends.none')) },
    { id: 'roles', name: t('models.choose.of.roles'), cell: (one) => worksIn(texts, one) },
    ...packages.flatMap((one) => [
      { id: `tests-${one.package}`, name: `${t('models.choose.column.tests')}: ${visible(one.title)}`, cell: (model: ModelOfCatalogue) => <Tested numbers={one.results.get(placeOf(model))?.numbers ?? null} /> },
      // with one agent alone, its numbers are those of the package
      ...(one.agents.length < 2 ? [] : one.agents.map(({ id, title }) => ({
        id: `tests-${one.package}-${id}`, name: <span className="block ps-3">{visible(title)}</span>,
        cell: (model: ModelOfCatalogue) => {
          const result = one.results.get(placeOf(model))
          // tests that wrote nothing down about the agents have run all the same
          return result?.agents.length === 0 ? <span className="text-secondary">{t('models.choose.notKnown')}</span> : <Tested numbers={result?.agents.find((agent) => agent.id === id)?.numbers ?? null} />
        },
      }))),
    ]),
    ...(packages.length === 0 ? [{ id: 'tests', name: t('models.choose.column.tests'), cell: () => t('models.choose.notRun') }] : []),
    ...(mayChoose(area, list) || models.some((one) => whyNot(one) !== null)
      ? [{ id: 'do', name: t('models.choose.column.do'), cell: (one: ModelOfCatalogue) => (whyNot(one) === null ? <TakeModel area={area} model={one} catalogue={data} list={list} /> : <Quiet>{whyNotText(texts, one)}</Quiet>) }]
      : []),
  ]
  return (
    <Table look="many" label={t('models.choose.compare.table')} columns={[{ id: 'what', name: t('models.choose.compare.what'), isUnseen: true, className: 'w-1/5' }, ...models.map((one) => ({ id: placeOf(one), name: <span className="font-semibold text-foreground wrap-anywhere">{nameOf(one)}</span> }))]}>
      <Row>
        <RowName className="text-secondary">{t('models.choose.compare.more')}</RowName>
        {models.map((one) => (
          <Cell key={placeOf(one)}>
            <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
              <Link to={modelPath(area.id, one)} className={LINK}>
                {t('models.choose.compare.all', { model: nameOf(one) })}
              </Link>
              {models.length > 2 && (
                <Link to={`${areaPath(area.id, 'models', CATALOGUE, 'compare')}${queryOf(asked, models.filter((other) => other !== one).map(placeOf))}`} className={LINK}>
                  {t('models.choose.compare.without', { model: nameOf(one) })}
                </Link>
              )}
            </div>
            <Marks one={{ ...one, usedIn: [], before: null }} />
          </Cell>
        ))}
      </Row>
      {rows.map(({ id, name, cell }) => (
        <Row key={id} data-row={id}>
          <RowName className="text-secondary">{name}</RowName>
          {models.map((one) => (
            <Cell key={placeOf(one)} of={placeOf(one)}>
              {cell(one)}
            </Cell>
          ))}
        </Row>
      ))}
    </Table>
  )
}

/** The share of right answers, and what a case costs and how long it takes. */
export function Tested({ numbers }: { numbers: Numbers | null }) {
  const { t, language } = useTexts()
  if (!numbers || numbers.tests === 0) return <span className="text-secondary">{t('models.choose.notRun')}</span>
  const { costUsd, ms } = numbers
  return (
    <>
      <span className="font-semibold tabular-nums">{rightIn(language, numbers)}</span>{' '}
      <span className="text-secondary">{t('models.choose.right', { right: numberIn(language, numbers.right), tests: numberIn(language, numbers.tests) })}</span>
      {(costUsd !== null || ms !== null) && (
        <Quiet>
          {[costUsd !== null && t('models.choose.case.cost', { usd: dollarsIn(language, String(costUsd)) }), ms !== null && t('models.choose.case.time', { time: secondsIn(language, ms) })].filter((one) => one !== false).join(' · ')}
        </Quiet>
      )}
    </>
  )
}
