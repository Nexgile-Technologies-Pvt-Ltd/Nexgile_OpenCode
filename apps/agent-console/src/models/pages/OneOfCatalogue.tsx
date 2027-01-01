/** `areas/<area>/models/choose/one`: everything that is known of one model, who says it, and how the tests of this area went with it. */
import type { ReactNode } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { type Setting } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn, dayIn } from '../../ui/time.ts'
import { byPlace, type Catalogue, type ModelOfCatalogue, type Numbers, pricesOf, type ResultOfModel, SHOWN, whyNot } from '../catalogue.ts'
import { endText, knownText, labelsIn, listDayOf, pairOf, perPictureText, rightIn, worksIn } from '../catalogue-words.ts'
import { namesIn, numberIn, priceText, secondsIn } from '../words.ts'
import type { PartOfCatalogue } from './Catalogue.tsx'
import { Marks, Quiet, ToAll, whereIs, whyNotText } from './CatalogueRows.tsx'
import { ChangeFacts, ForgetFacts, NewFacts } from './FactsDialogs.tsx'
import { TakeModel } from './TakeModel.tsx'
import { TryModels } from './TryModels.tsx'

export function OneOfCatalogue({ area, known, list, settings }: PartOfCatalogue) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const { data } = known
  const one = data && byPlace(data.models, address.query().get('model') ?? '')
  const why = one ? whyNotText(texts, one) : null
  return (
    <Page title={one ? visible(one.model) : t('models.choose.title')} known={known} above={<ToAll area={area.id} />} actions={data && one && whyNot(one) === null && <TakeModel area={area} model={one} catalogue={data} list={list} />}>
      {data && !one && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.choose.gone')}</p>}
      {data && one && (
        <div className="-mt-3 grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6">
          <Marks one={one} />
          {why !== null && <Notice kind="bad">{<p className="wrap-anywhere">{why}</p>}</Notice>}
          <About one={one} data={data} />
          <Facts one={one} settings={settings} data={data} />
          <Results one={one} data={data} />
          {one.writes === 'writes' && <TryModels area={area} models={[one]} catalogue={data} />}
          <AreaClock timeZone={data.timeZone} />
        </div>
      )}
    </Page>
  )
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="min-w-0 rounded-lg border bg-paper p-4">
    <h2 className="mb-3 text-label-lg font-semibold">{title}</h2>
    {children}
  </section>
)

function About({ one, data }: { one: ModelOfCatalogue; data: Catalogue }) {
  const texts = useTexts()
  const { t, language } = texts
  const { list: { endsRead }, timeZone, today } = data
  const day = listDayOf(one, data)
  const tokens = (count: number | null): string => (count === null ? t('models.choose.notKnown') : t('models.choose.of.tokens', { count, shown: numberIn(language, count) }))
  const listed = one.listed && pricesOf(one).some(({ price }) => price?.from === 'settings') ? one.listed : null
  const rows: Array<[string, ReactNode]> = [
    [t('models.choose.of.provider'), whereIs(texts, data, one.connection)],
    ...(one.knownAs !== null ? [[t('models.choose.of.knownAs'), visible(one.knownAs)] as [string, ReactNode]] : []),
    [t('models.choose.of.labels'), labelsIn(texts, data.connections.find(({ name }) => name === one.connection)?.labels ?? [])],
    ...(one.profile !== null ? [[t('models.choose.of.region'), t('models.choose.of.region.is', { profile: visible(one.profile) })] as [string, ReactNode]] : []),
    [
      t('models.choose.of.price'),
      one.perPicture !== null ? perPictureText(texts, one.perPicture) : <>
        {pricesOf(one).map(({ price, roles }) => (
          <p key={roles.join() + JSON.stringify(price)}>
            {price ? priceText(texts, price, day, timeZone, today) : t('models.choose.noPrice')}
            {roles.length > 0 && `: ${namesIn(texts, roles)}`}
          </p>
        ))}
        {listed && <Quiet>{t('models.choose.of.listed')}: {pairOf(texts, { ...listed, from: 'list', changed: null })}</Quiet>}
      </>,
    ],
    [t('models.choose.of.reads'), tokens(one.reads)],
    [t('models.choose.of.answers'), tokens(one.answers)],
    ...(one.writes === 'writes' ? SHOWN.map((can): [string, ReactNode] => [t(`models.choose.of.${can}`), knownText(texts, one[can], day)]) : []),
    ...(one.listed || one.source ? [[t('models.choose.of.source'), <SourceOf key="source" one={one} day={day} />] as [string, ReactNode]] : []),
    [
      t('models.choose.of.ends'),
      one.ends ? (
        <>
          <p>{endText(texts, one.ends)}</p>
          <Quiet>
            {one.ends.instead !== null && t('models.choose.ends.instead', { model: visible(one.ends.instead) })}{' '}
            {one.ends.from === 'list' ? t('models.choose.ends.from.list', { day: dayIn(language, endsRead) }) : t('models.choose.ends.from.settings')}
          </Quiet>
        </>
      ) : t('models.choose.of.ends.none'),
    ],
    [t('models.choose.of.roles'), worksIn(texts, one)],
  ]
  return (
    <dl className="grid gap-x-8 gap-y-3 rounded-lg border bg-paper p-4 text-label sm:grid-cols-2">
      {rows.map(([name, said]) => (
        <div key={name} className="min-w-0">
          <dt className="text-secondary">{name}</dt>
          <dd className="wrap-anywhere">{said}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Who says what the list has, and when somebody has read it. */
function SourceOf({ one: { source }, day }: { one: ModelOfCatalogue; day: string }) {
  const { t, language } = useTexts()
  const read = t('models.choose.of.source.read', { day: dayIn(language, day) })
  return source ? (
    <>
      <a href={source.page} target="_blank" rel="noreferrer" className="underline underline-offset-2 wrap-anywhere">
        {new URL(source.page).host}
      </a>
      , {read}
    </>
  ) : <>{t('models.choose.of.source.ours')}, {read}</>
}

/** What the area has written down about it, and the ways to do so. */
function Facts({ one, settings, data }: { one: ModelOfCatalogue; settings: PartOfCatalogue['settings']; data: Catalogue }) {
  const { t } = useTexts()
  const setting: Setting | undefined = one.facts ? settings?.settings.find(({ name }) => name === `modelFacts.${one.facts!.key}`) : undefined
  if (!one.facts && !settings) return null
  return (
    <Part title={t('models.facts.of')}>
      <div className="flex flex-wrap items-center gap-3 text-label">
        {!one.facts ? (
          <NewFacts {...settings!} model={one} connections={data.connections} isKnown={() => false} />
        ) : (
          <>
            <p className="basis-full">
              {t(one.facts.isOfFile ? 'models.facts.ofFile' : 'models.choose.ends.from.settings')} {one.facts.waits && t('models.facts.waits')} {one.facts.isLocked && settings && t('changes.may.locked')}
            </p>
            {settings && setting && !one.facts.isLocked && (
              <>
                <ChangeFacts {...settings} model={one} setting={setting} />
                {!one.facts.isOfFile && <ForgetFacts {...settings} model={one} setting={setting} />}
              </>
            )}
          </>
        )}
      </div>
    </Part>
  )
}

function Results({ one, data }: { one: ModelOfCatalogue; data: Catalogue }) {
  const { t } = useTexts()
  if (one.writes !== 'writes') return null
  return (
    <Part title={t('models.choose.tests')}>
      {one.results.length === 0 ? (
        <p className="text-label">{t('models.choose.tests.none')}</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <Table
            look="many"
            label={t('models.choose.tests')}
            columns={[
              { id: 'package', name: t('models.choose.tests.package'), className: 'w-2/5' }, { id: 'right', name: t('models.choose.tests.right') }, { id: 'cost', name: t('models.choose.tests.cost') },
              { id: 'time', name: t('models.choose.tests.time') }, { id: 'when', name: t('models.choose.tests.when') },
            ]}
          >
            {one.results.map((result, index) => <OneResult key={index} result={result} timeZone={data.timeZone} />)}
          </Table>
          <Quiet>{t('models.choose.tests.name')}</Quiet>
        </div>
      )}
    </Part>
  )
}

function OneResult({ result, timeZone }: { result: ResultOfModel; timeZone: string }) {
  const { t, language } = useTexts()
  const { title, releaseVersion, isActive, version, role, as, at, agents, release } = result
  const about = [visible(role), as !== 'role' && t(`models.choose.tests.as.${as}`), isActive && t('models.choose.tests.active'), release === null && t('models.choose.tests.page')].filter((one) => one !== false)
  const numbers = ({ right, tests, costUsd, ms }: Numbers) => (
    <>
      <Cell of="right">
        <span className="font-semibold tabular-nums">{rightIn(language, { right, tests })}</span> <span className="text-secondary">{t('models.choose.right', { right: numberIn(language, right), tests: numberIn(language, tests) })}</span>
      </Cell>
      <Cell of="cost">{costUsd === null ? t('models.choose.notKnown') : dollarsIn(language, String(costUsd))}</Cell>
      <Cell of="time">{ms === null ? t('models.choose.notKnown') : secondsIn(language, ms)}</Cell>
    </>
  )
  return (
    <>
      <Row>
        <RowName>
          <span className="font-semibold">{t('models.choose.tests.release', { title: visible(title), version: visible(releaseVersion) })}</span>
          <Quiet>{about.join(' · ')}</Quiet>
          {version !== null && <Quiet>{t('models.choose.tests.version', { version: visible(version) })}</Quiet>}
          {(as === 'easy' || as === 'hard') && <Quiet>{t('models.choose.part')}</Quiet>}
        </RowName>
        {numbers(result.numbers)}
        <Cell of="when">{dateIn(language, Date.parse(at), timeZone)}</Cell>
      </Row>
      {agents.map((agent) => (
        <Row key={agent.id}>
          <RowName>
            <span className="block ps-3">{visible(agent.title)}</span>
          </RowName>
          {numbers(agent.numbers)}
          <Cell>{null}</Cell>
        </Row>
      ))}
    </>
  )
}
