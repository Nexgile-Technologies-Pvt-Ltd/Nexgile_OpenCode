/** One question: its text, what it is about, and its form. The first answer that fits the form counts. */
import { channelName } from '../../channels/kinds.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { titleOfQuestion } from '../../runs/sentenced.ts'
import { SentenceList } from '../../sentences/pages/SentenceList.tsx'
import { fieldsOfQuestion, isAskedOfSentences } from '../../sentences/question.ts'
import { oftenFor } from '../often.ts'
import { roleName, type Question } from '../words.ts'
import { AnswerForm } from './AnswerForm.tsx'
import { Answered, Connect } from './Answered.tsx'
import { AskedOutside } from './AskedOutside.tsx'
import { nameOfFile } from './GivenFiles.tsx'
import type { HereOnComputerProps } from './HereOnComputer.tsx'
import { CaseLine, TrueValues, Until, Ways, type InboxPlace } from './parts.tsx'
import { LongText, OutsideBox } from './Values.tsx'

/** With the texts that only the computer of an agent needs. */
const HERE_ON_COMPUTER = { path: 'inbox/hands', load: async () => (await withLateTexts(import('./HereOnComputer.tsx'), 'computers', 'plans', 'runs.fact', 'runs.problem', 'runs.story')).HereOnComputer }

export function QuestionPage({ place, id }: { place: InboxPlace; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('questions.get', { params: { area: place.area.id, question: id } }, { every: oftenFor })
  const now = useNow()
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.endsAt)
  return (
    <Page title={view?.sentences ? t('inbox.sentences.title') : view?.title ? visible(view.title) : t('inbox.question')} known={known}>
      {view && (
        <div className="max-w-3xl space-y-6">
          <Standing view={view} times={times} />
          {view.connects !== null && <Connect area={place.area.id} connection={view.connects} />}
          {view.computer !== null && view.state === 'open' && <OpenPage<HereOnComputerProps> page={HERE_ON_COMPUTER} place={place} view={view} times={times} refresh={known.refresh} />}
          {view.sentences ? (
            <SentenceList view={view.sentences} isOver={view.state !== 'open'} />
          ) : view.computer === null && view.text && (
            <OutsideBox source={t('inbox.question.text')} note={view.about ? t('inbox.question.from', { who: visible(view.about.askedBy) }) : view.system !== null ? t('inbox.question.fromSystem', { system: visible(view.system) }) : t('inbox.fromOutside')}>
              <LongText text={view.text} nameFile={nameOfFile} />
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
          {view.state === 'answered' && view.values === 'shown' && <Answered view={view} fields={fieldsOfQuestion(texts, view)} times={times} />}
          {view.state === 'open' && view.you.why !== null && view.you.why !== 'closed' && <Notice>{t(`inbox.problem.${view.you.why}`)}</Notice>}
          {view.you.asStandIn && view.you.may && view.role && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
          <AskedOutside area={place.area.id} outside={view.outside} times={times} refresh={known.refresh} at={known.at} />
          <AnswerForm place={place} view={view} title={titleOfQuestion(texts, view.title)} fields={fieldsOfQuestion(texts, view)} isShown={view.sentences ? isAskedOfSentences : undefined} at={known.at} refresh={known.refresh} />
          <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
          <Ways place={place} id={id} />
        </div>
      )}
    </Page>
  )
}

function Standing({ view, times }: { view: Question; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Said isAside>
      {view.state !== 'open' && (
        <Notice kind={view.state === 'answered' ? 'good' : 'info'} title={t(`inbox.question.${view.state}`, { who: visible(view.answeredBy ?? '') || t('inbox.somebody') })}>
          {view.endedAt && (
            <p className="text-secondary">
              {times.moment(view.endedAt)}
              {view.answeredIn && ` · ${t('inbox.said.in', { channel: channelName(texts, view.answeredIn) })}`}
            </p>
          )}
        </Notice>
      )}
      {view.values !== 'shown' && <Notice>{t(`inbox.sight.${view.values}`, { at: times.moment(view.until), role: roleName(texts, view.role ?? '') })}</Notice>}
    </Said>
  )
}

