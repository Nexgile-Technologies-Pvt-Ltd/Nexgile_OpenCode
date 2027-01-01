/** One measurement of a knowledge base (KBS-5): its numbers, and what each question has found with each of the settings. The same as a table, so that everybody can count again. */
import { useId } from 'react'
import { addressOf } from '../../api/client.ts'
import { inWords } from '../../i18n/in-words.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, MayCome } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { documentPath, measurementPath } from '../address.ts'
import { WHY_NOT } from '../known.ts'
import { scoreText } from '../score.ts'
import { inOrder, isOnly, type MeasuredQuestion, type Measurement, msText, ONLY, type Only, shareText } from '../testing.ts'
import { makerName, type OneBase } from '../words.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { NotCounted, Progress } from './KnownAnswers.tsx'
import { BackToTest } from './BackToTest.tsx'
import { WayName, WaysTable } from './WaysTable.tsx'

const ON_A_PAGE = 50
/** As many as the Runtime keeps of a base. */
const KEPT = 30

export function OneMeasurement({ area, base, part }: OfBase) {
  const number = Number(part)
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  usePlace()
  const id = useId()
  const query = address.query()
  const only: Only = isOnly(query.get('only')) ? (query.get('only') as Only) : 'all'
  const after = query.get('after') ?? ''
  const params = { area: area.id, base: base.id, number }
  const known = useAnswer('knowledge_bases.measurement', { params, query: { only, limit: ON_A_PAGE, ...(after !== '' && { after }) } }, { every: (last) => (last?.measurement.state === 'open' ? 2_000 : 30_000) })
  const { data } = known
  const act = useAct(known)
  const go = (next: { only?: string; after?: string }): void => {
    const to = { only, after, ...next }
    address.go(measurementPath(area.id, base.id, number, { ...to, only: to.only === 'all' ? '' : to.only }))
  }
  const nothing = nothingOn(t, after, t(only === 'all' ? 'bases.measured.noneYet' : 'bases.measured.none'))
  return (
    <section aria-labelledby={id}>
      <BackToTest area={area.id} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {data ? t('bases.measured.title', { number, version: data.measurement.version }) : t('bases.measured.short', { number })}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-4">
            <p className="text-label text-secondary">
              {data.measurement.why === 'asked' ? t('bases.byAt', { who: makerName(texts, data.measurement.by), at: momentIn(language, Date.parse(data.measurement.at), base.timeZone) }) : t('bases.known.itself', { at: momentIn(language, Date.parse(data.measurement.at), base.timeZone) })}
              {data.measurement.before !== null && ` ${t('bases.measured.against', { number: data.measurement.before, lost: data.measurement.lost, won: data.measurement.won })}`}
            </p>
            {act.trouble}
            {data.measurement.state === 'open' && <Progress measurement={data.measurement} isBusy={act.isBusy} onStop={() => void act.run(() => client('knowledge_bases.stop_measuring', { params }), { isDone: ({ measurement }) => measurement.state !== 'open', said: t('bases.known.stopped') })} />}
            <WaysTable measurement={data.measurement} now={null} />
            <NotCounted area={area.id} base={base.id} measurement={data.measurement} />
            <div className="flex flex-wrap items-end justify-between gap-3">
              <ListForm values={{ only }} from={after} found={{ count: data.questions.length, hasMore: data.next !== null, nothing }} send={t('bases.documents.go')} onSend={(values) => go({ only: values.only ?? 'all', after: '' })} className="mb-0!">
                <ListField label={t('bases.measured.only')}>
                  <select name="only" defaultValue={only} className={FIELD}>
                    {ONLY.map((one) => (
                      <option key={one} value={one}>
                        {t(`bases.measured.only.${one}`)}
                      </option>
                    ))}
                  </select>
                </ListField>
              </ListForm>
              <ButtonLink href={address.base + addressOf('knowledge_bases.measurement_file', params, { language, separator: separatorFor(language) })} download>
                {t('bases.measured.save')}
              </ButtonLink>
            </div>
            {data.questions.length === 0 ? <p className="text-label text-secondary">{nothing}</p> : <Questions area={area.id} base={base} measurement={data.measurement} questions={data.questions} />}
            <ListPages
              label={t('bases.known.pages')}
              back={after === '' ? null : { text: t('bases.known.newest'), go: () => go({ after: '' }) }}
              on={data.next === null ? null : { text: t('bases.known.next'), go: () => go({ after: data.next! }) }}
            />
          </div>
        )}
      </KnownPart>
      <Others area={area.id} base={base} number={number} />
    </section>
  )
}

function Questions({ area, base, measurement: { version, ways }, questions }: { area: string; base: OneBase; measurement: Measurement; questions: readonly MeasuredQuestion[] }) {
  const texts = useTexts()
  const { t } = texts
  const order = inOrder(ways)
  const pageOf = (name: string): string => documentPath(area, base.id, { name, version: version === base.inUse ? null : version })
  return (
    <Table label={t('bases.known.title')} columns={[{ id: 'question', name: t('bases.test.question'), className: 'sm:w-2/5' }, ...order.map(({ way, at }) => ({ id: `way-${at}`, name: <WayName way={way} /> }))]}>
      {questions.map((question) => (
        <Row key={question.id} data-question={question.id}>
          <RowName>
            <span dir="auto" className="font-medium">
              {visible(question.question)}
            </span>
            {question.right.length > 0 && (
              <span className="block text-secondary">
                {t('bases.measured.right')}{' '}
                {question.right.map(({ name, title }, index) => (
                  <span key={name ?? index}>
                    {index > 0 && ', '}
                    {name === null || title === null ? (
                      t('bases.measured.notForYou')
                    ) : (
                      <Link to={pageOf(name)} className="underline underline-offset-2">
                        <bdi>{visible(title)}</bdi>
                      </Link>
                    )}
                  </span>
                ))}
              </span>
            )}
            {question.ways.some((way) => way !== null && way.found.length > 0) && (
              <details className="mt-1">
                <summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{t('bases.measured.found')}</summary>
                {order.map(({ way, at }) => {
                  const found = question.ways[at]?.found ?? []
                  return (
                    found.length > 0 && (
                      <div key={at} className="mt-1">
                        <p className="font-medium">
                          <WayName way={way} />
                        </p>
                        <ol className="list-decimal ps-5">
                          {found.map((one, index) => (
                            <li key={index}>
                              <bdi>{one.title === null ? t('bases.measured.deleted') : visible(one.title)}</bdi> <span className="text-secondary">{t('bases.measured.part', { part: one.part, score: scoreText(texts, one.score) })}</span> {one.is && <Pill tone={one.is === 'right' ? 'good' : 'bad'}>{t(`bases.test.${one.is}`)}</Pill>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )
                  )
                })}
              </details>
            )}
          </RowName>
          {order.map(({ at }) => (
            <Cell key={at} of={`way-${at}`}>
              <Place way={question.ways[at] ?? null} />
            </Cell>
          ))}
        </Row>
      ))}
    </Table>
  )
}

/** `Place 1`, `not found`, or why it does not count. */
function Place({ way }: { way: MeasuredQuestion['ways'][number] }) {
  const texts = useTexts()
  const { t } = texts
  if (way === null) return <span className="text-secondary">{t('bases.measured.notYet')}</span>
  if (way.why !== null) return <span className="text-secondary">{inWords(t, WHY_NOT, way.why)}</span>
  return (
    <>
      <span className={way.place === null ? 'font-medium text-destructive' : ''}>{way.place === null ? t('bases.measured.notFound') : t('bases.measured.place', { place: way.place })}</span> <span className="whitespace-nowrap text-secondary">{msText(texts, way.ms)}</span>
      {way.wrongPlace !== null && <span className="block">{t('bases.measured.wrongAt', { place: way.wrongPlace })}</span>}
      {way.lacks !== null && <span className="block text-secondary">{t('bases.measured.lacks')}</span>}
    </>
  )
}

/** The ones before and after it: whether a base gets better stands in none of them alone. */
function Others({ area, base, number }: { area: string; base: OneBase; number: number }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const known = useAnswer('knowledge_bases.measurements', { params: { area, base: base.id }, query: { limit: KEPT } })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (data.measurements.length < 2) return null
  return (
    <section aria-labelledby={id} className="mt-8">
      <h3 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.measured.all')}
      </h3>
      <Table label={t('bases.measured.all')} columns={[{ id: 'run', name: t('bases.measured.run') }, { id: 'when', name: t('bases.measured.when') }, { id: 'questions', name: t('bases.measured.counted') }, { id: 'among', name: t('bases.known.among') }, { id: 'first', name: t('bases.known.firstPlace') }]}>
        {data.measurements.map((one) => {
          const { counted, among, first } = one.ways[0]!.numbers
          return (
            <Row key={one.number}>
              <RowName>
                <Link to={measurementPath(area, base.id, one.number)} aria-current={one.number === number ? 'page' : undefined} className="font-medium underline-offset-2 hover:underline aria-[current=page]:no-underline">
                  {t('bases.measured.title', { number: one.number, version: one.version })}
                </Link>{' '}
                {one.state !== 'done' && <Pill tone={one.state === 'open' ? 'info' : 'bad'}>{t(one.state === 'open' ? 'bases.measured.isOpen' : 'bases.known.notComplete')}</Pill>}
              </RowName>
              <Cell of="when">{momentIn(language, Date.parse(one.at), base.timeZone)}</Cell>
              <Cell of="questions">{counted}</Cell>
              <Cell of="among">{shareText(texts, among, counted)}</Cell>
              <Cell of="first">{shareText(texts, first, counted)}</Cell>
            </Row>
          )
        })}
      </Table>
    </section>
  )
}
