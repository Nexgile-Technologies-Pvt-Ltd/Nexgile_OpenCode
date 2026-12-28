/** One question: its text, what it is about, and its form. The first answer that fits the form counts. */
import { fieldsOf, readAnswer } from '@nexgile/agent-spec/answers'
import type { Times } from '../../runs/times.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { roleName, type Question } from '../words.ts'
import { AnswerForm } from './AnswerForm.tsx'
import { AskedOutside } from './AskedOutside.tsx'
import { CaseLine, Section, TrueValues, Until, Ways, type InboxPlace } from './parts.tsx'
import { LongText, OutsideBox, Values } from './Values.tsx'

const EVERY_MS = 5000

export function QuestionPage({ place, id }: { place: InboxPlace; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('questions.get', { params: { area: place.area.id, question: id } }, { every: EVERY_MS })
  const now = useNow()
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.endsAt)
  return (
    <Page title={view?.title ? visible(view.title) : t('inbox.question')} known={known}>
      {view && (
        <div className="max-w-3xl space-y-6">
          <Standing view={view} times={times} />
          {view.connects !== null && <Connect area={place.area.id} connection={view.connects} />}
          {view.text && (
            <OutsideBox source={t('inbox.question.text')} note={view.about ? t('inbox.question.from', { who: visible(view.about.askedBy) }) : view.system !== null ? t('inbox.question.fromSystem', { system: visible(view.system) }) : t('inbox.fromOutside')}>
              <LongText text={view.text} />
            </OutsideBox>
          )}
          <TrueValues kinds={view.trueValues} />
          <div className="text-label">
            {view.about && (
              <p className="break-words">
                {t('inbox.question.about')}{' '}
                <Link to={areaPath(place.area.id, 'inbox', view.about.approval) + place.search} className="underline underline-offset-2">
                  {visible(view.about.title) || t('inbox.approval')}
                </Link>
              </p>
            )}
            <CaseLine area={place.area} run={view.run} />
            {view.state === 'open' && (
              <p>
                <Until until={view.until} times={times} now={now} />
              </p>
            )}
          </div>
          {view.run.isTest && <Notice>{t('runs.head.test')}</Notice>}
          {view.state === 'answered' && view.values === 'shown' && <Answered view={view} times={times} />}
          {view.state === 'open' && view.you.why !== null && view.you.why !== 'closed' && <Notice>{t(`inbox.problem.${view.you.why}`)}</Notice>}
          {view.you.asStandIn && view.you.may && view.role && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
          <AskedOutside area={place.area.id} outside={view.outside} times={times} refresh={known.refresh} at={known.at} />
          <AnswerForm place={place} view={view} at={known.at} refresh={known.refresh} />
          <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
          <Ways place={place} id={id} />
        </div>
      )}
    </Page>
  )
}

/** The run waits for the account of this person. The page of the Runtime on which they agree leads back to here. */
export function Connect({ area, connection }: { area: string; connection: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <Notice title={t('inbox.question.connect.why', { connection: visible(connection) })}>
      <p>{t('inbox.question.connect.more')}</p>
      <ButtonLink look="main" className="mt-2" href={`${address.base}connect?${new URLSearchParams({ area, connection, to: address.here() })}`}>
        {t('documents.connect')}
      </ButtonLink>
    </Notice>
  )
}

function Standing({ view, times }: { view: Question; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Said isAside>
      {view.state !== 'open' && (
        <Notice kind={view.state === 'answered' ? 'good' : 'info'} title={t(`inbox.question.${view.state}`, { who: visible(view.answeredBy ?? '') || t('inbox.somebody') })}>
          {view.endedAt && <p className="text-secondary">{times.moment(view.endedAt)}</p>}
        </Notice>
      )}
      {view.values !== 'shown' && <Notice>{t(`inbox.sight.${view.values}`, { at: times.moment(view.until), role: roleName(texts, view.role ?? '') })}</Notice>}
    </Said>
  )
}

export function Answered({ view, times }: { view: Question; times: Times }) {
  const { t } = useTexts()
  const fields = fieldsOf(view.form, view.details)
  if (view.system !== null && view.answer === null) return <Notice>{t('inbox.question.declined', { system: visible(view.system) })}</Notice>
  // without its files: where the number of one stands, `Values` has the file
  const answer = readAnswer(fields, view.answer, [], (at) => times.moment(at))
  return (
    <Section title={t('inbox.question.answer')}>
      <OutsideBox source={t('inbox.question.from', { who: visible(view.answeredBy ?? '') || t('inbox.somebody') })}>
        <Values value={answer} fields={{ titles: Object.fromEntries(fields.map(({ name, title }) => [name, title])), forms: Object.fromEntries(fields.flatMap(({ name, kind, currency }) => (kind === 'decimal' ? [[name, { format: kind, currency, currencyField: null }]] : []))) }} times={times} />
      </OutsideBox>
    </Section>
  )
}
