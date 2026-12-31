/** One measurement of several knowledge bases that are searched as one (KNW-8): for each known question which bases were asked, and whether the right one was among them. */
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type AsOne, asOneIn, asOneMeasurementPath, asOnePath, basePath } from '../address.ts'
import { msText } from '../testing.ts'
import { groupName, type Groups, isOnlyAsOne, ONLY_AS_ONE, type OnlyAsOne, type QuestionAsOne } from '../together.ts'
import { useAct } from './act.tsx'
import { MeasuringNow } from './MeasuringNow.tsx'
import { Numbers } from './RightBase.tsx'

const ON_A_PAGE = 50

export function AsOneMeasurement({ area, id }: { area: AreaOfMe; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const { address, client } = useConsole()
  usePlace()
  const query = address.query()
  const only: OnlyAsOne = isOnlyAsOne(query.get('only')) ? (query.get('only') as OnlyAsOne) : 'all'
  const from = Math.max(0, Math.trunc(Number(query.get('from') ?? 0)) || 0)
  const params = { area: area.id, id }
  const groups = useAnswer('knowledge_groups.list', { params: { area: area.id } })
  const known = useAnswer('knowledge_groups.measurement', { params, query: { only, from, limit: ON_A_PAGE } }, { every: (last) => (last?.measurement.state === 'open' ? 2_000 : 30_000) })
  const { data } = known
  const act = useAct(known)
  const group: AsOne | null = asOneIn(query) ?? (data ? { bases: data.measurement.bases } : null)
  const go = (next: { only?: string; from?: number }): void => {
    const to = { only, from, ...next }
    address.go(asOneMeasurementPath(area.id, group, id, { only: to.only === 'all' ? '' : to.only, from: to.from === 0 ? '' : to.from }))
  }
  const nothing = nothingOn(t, from === 0 ? '' : String(from), t(only === 'all' ? 'bases.measured.noneYet' : 'bases.measured.none'))
  return (
    <Page
      title={t('bases.together.right')}
      of={t('bases.title')}
      above={
        <Link to={asOnePath(area.id, group)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
          <span aria-hidden>←</span> {t('bases.tab.test')}
        </Link>
      }
    >
      {group && groups.data && <p className="-mt-3 mb-4 text-secondary sm:-mt-5">{groupName(texts, group, groups.data.bases, null)}</p>}
      <KnownPart known={known}>
        {data && (
          <div className="space-y-4">
            {act.trouble}
            {data.measurement.state === 'open' && (
              <MeasuringNow
                name={t('bases.together.measuring')}
                text={t('bases.together.measuring.done', { done: data.measurement.numbers.asked, count: data.measurement.total })}
                done={data.measurement.numbers.asked}
                total={data.measurement.total}
                isBusy={act.isBusy}
                onStop={() => void act.run(() => client('knowledge_groups.stop_measuring', { params }), { isDone: ({ measurement }) => measurement.state !== 'open', said: t('bases.known.stopped') })}
              />
            )}
            <div className="max-w-prose space-y-2 text-label">
              <Numbers area={area.id} group={group!} measurement={data.measurement} timeZone={groups.data?.timeZone ?? 'UTC'} hasWay={false} />
              <p className="text-secondary">{t('bases.together.measured.repair')}</p>
            </div>
            <ListForm values={{ only }} from={from === 0 ? '' : String(from)} found={{ count: data.questions.length, hasMore: from + ON_A_PAGE < data.count, nothing }} send={t('bases.documents.go')} onSend={(values) => go({ only: values.only ?? 'all', from: 0 })}>
              <ListField label={t('bases.measured.only')}>
                <select name="only" defaultValue={only} className={FIELD}>
                  {ONLY_AS_ONE.map((one) => (
                    <option key={one} value={one}>
                      {t(`bases.together.only.${one}`)}
                    </option>
                  ))}
                </select>
              </ListField>
            </ListForm>
            {data.questions.length === 0 ? <p className="text-label text-secondary">{nothing}</p> : <Questions area={area.id} known={groups.data ?? null} questions={data.questions} />}
            <ListPages label={t('bases.known.pages')} back={from === 0 ? null : { text: t('bases.known.newest'), go: () => go({ from: 0 }) }} on={from + ON_A_PAGE < data.count ? { text: t('bases.known.next'), go: () => go({ from: from + ON_A_PAGE }) } : null} />
          </div>
        )}
      </KnownPart>
      <AreaClock timeZone={groups.data?.timeZone} />
    </Page>
  )
}

function Questions({ area, known, questions }: { area: string; known: Groups | null; questions: readonly QuestionAsOne[] }) {
  const texts = useTexts()
  const { t, language } = texts
  const titleOf = (id: string): string => visible(known?.bases.find((base) => base.id === id)?.title ?? id)
  return (
    <Table
      label={t('bases.known.title')}
      columns={[{ id: 'question', name: t('bases.test.question'), className: 'sm:w-2/5' }, { id: 'right', name: t('bases.together.rightBase') }, { id: 'asked', name: t('bases.together.asked') }, { id: 'place', name: t('bases.together.place') }, { id: 'alone', name: t('bases.together.alone') }]}
    >
      {questions.map(({ id, question, base, found }) => (
        <Row key={id} data-question={id}>
          <RowName>
            <span dir="auto" className="font-medium">
              {visible(question)}
            </span>
          </RowName>
          <Cell of="right">
            <Link to={basePath(area, base, 'who')} className="underline underline-offset-2">
              <bdi>{titleOf(base)}</bdi>
            </Link>
          </Cell>
          <Cell of="asked">
            {found === null ? (
              <span className="text-secondary">{t('bases.measured.notYet')}</span>
            ) : (
              <>
                <Pill tone={found.asked.includes(base) ? 'good' : 'bad'}>{t(found.asked.includes(base) ? 'bases.together.wasAsked' : 'bases.together.wasNot')}</Pill>{' '}
                <span className="text-secondary wrap-anywhere">{new Intl.ListFormat(language, { type: 'unit' }).format(found.asked.map(titleOf))}</span>
                {found.lacks !== null && <span className="block text-secondary">{t('bases.measured.lacks')}</span>}
              </>
            )}
          </Cell>
          <Cell of="place">{found && <Place place={found.place} ms={found.ms} />}</Cell>
          <Cell of="alone">{found && <Place place={found.alone} ms={found.aloneMs} />}</Cell>
        </Row>
      ))}
    </Table>
  )
}

function Place({ place, ms }: { place: number | null; ms: number }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <span className={`whitespace-nowrap ${place === null ? 'font-medium text-destructive' : ''}`}>{place === null ? t('bases.measured.notFound') : t('bases.measured.place', { place })}</span> <span className="whitespace-nowrap text-secondary">{msText(texts, ms)}</span>
    </>
  )
}
