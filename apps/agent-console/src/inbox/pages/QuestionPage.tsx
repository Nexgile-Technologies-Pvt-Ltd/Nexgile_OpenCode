/** One question: its text, what it is about, and its form. The first answer that fits the form counts. */
import { useState } from 'react'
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
import { roleName } from '../../ui/role-name.ts'
import { Said } from '../../ui/Voice.tsx'
import { Sentences } from '../../sentences/pages/Sentences.tsx'
import { OPEN_LOCKED } from '../../files/open-locked.ts'
import type { OpenLockedProps } from '../../files/OpenLocked.tsx'
import { ANSWERED, CONNECT } from '../after-answer.ts'
import { isAskedOfSentences, wordsOfQuestion } from '../own-question.ts'
import { NOT_REACHED } from '../not-reached.ts'
import type { CameNoticeProps } from '../../came/pages/CameNotice.tsx'
import { WANTED_BY } from '../far-above.ts'
import type { WantedByProps } from './WantedBy.tsx'
import { CAME } from '../../came/opens.ts'
import { oftenFor } from '../often.ts'
import type { Question } from '../words.ts'
import { AnswerForm } from './AnswerForm.tsx'
import type { AnsweredProps } from './Answered.tsx'
import type { ConnectProps } from './Connect.tsx'
import { AskedText } from './AskedText.tsx'
import { ASKED_OUTSIDE } from '../asked-outside.ts'
import { fieldsInBoth, type InLanguage, InLanguageContext, READ_IN } from '../in-language.tsx'
import type { AskedOutsideProps } from './AskedOutside.tsx'
import type { HereOnComputerProps } from './HereOnComputer.tsx'
import type { NotReachedProps } from './NotReached.tsx'
import type { ReadInProps } from './ReadIn.tsx'
import { WhoNot } from './WhoNot.tsx'
import { CaseLine, TrueValues, Until, Ways, type InboxPlace } from './parts.tsx'

/** With the texts that only the computer of an agent needs. */
const HERE_ON_COMPUTER = { path: 'inbox/hands', load: async () => (await withLateTexts(import('./HereOnComputer.tsx'), 'computers', 'plans', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.story', 'runs.value')).HereOnComputer }

export function QuestionPage({ place, id }: { place: InboxPlace; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('questions.get', { params: { area: place.area.id, question: id } }, { every: oftenFor })
  const now = useNow()
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.endsAt)
  const words = view && wordsOfQuestion(texts, view)
  const [reading, setReading] = useState<InLanguage | null>(null)
  return (
    <InLanguageContext.Provider value={reading}>
      <Page title={view?.sentences ? t('inbox.sentences.title') : words?.title || t('inbox.question')} known={known}>
        {view && (
          <div className="max-w-3xl space-y-6">
            <Standing view={view} times={times} />
            {view.connects !== null && <OpenPage<ConnectProps> page={CONNECT} area={place.area.id} connection={view.connects} />}
            {view.computer !== null && view.state === 'open' && <OpenPage<HereOnComputerProps> page={HERE_ON_COMPUTER} place={place} view={view} times={times} refresh={known.refresh} />}
            {view.needsPassword !== null && view.state === 'open' && view.you.may && (
              <OpenPage<OpenLockedProps> page={OPEN_LOCKED} area={place.area.id} file={{ id: view.needsPassword.file, name: view.needsPassword.name, isPartly: view.needsPassword.isPartly }} onOpened={() => void known.refresh()} />
            )}
            {view.values === 'shown' && place.area.features?.includes('translations') && <OpenPage<ReadInProps> page={READ_IN} isQuiet area={place.area.id} about={{ kind: 'question', id }} title={words!.own ? undefined : view.title} reading={reading} onRead={setReading} />}
            {view.wanted !== null && <OpenPage<WantedByProps> page={WANTED_BY} isQuiet wanted={view.wanted} until={view.until} times={times} />}
            {view.cameAgain !== null && <OpenPage<CameNoticeProps> page={CAME} area={place.area.id} came={view.cameAgain} isForYes={false} mayOpen={view.run.mayOpen} times={times} />}
            {view.sentences ? (
              <Sentences view={view.sentences} isOver={view.state !== 'open'} />
            ) : view.computer === null && <AskedText view={view} own={words!.own} />}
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
                  <Until until={view.until} times={times} now={now} clock={view.clock} />
                </p>
              )}
            </div>
            {view.notReached.length > 0 && <OpenPage<NotReachedProps> page={NOT_REACHED} isQuiet area={place.area} people={view.notReached} />}
            <WhoNot view={view} />
            {view.run.isTest && <Notice>{t('runs.head.test')}</Notice>}
            {view.state === 'answered' && view.values === 'shown' && <OpenPage<AnsweredProps> page={ANSWERED} isQuiet view={view} fields={words!.fields} times={times} />}
            {view.state === 'open' && view.you.why !== null && view.you.why !== 'closed' && <Notice>{t(`inbox.problem.${view.you.why}`)}</Notice>}
            {view.you.asStandIn && view.you.may && view.role && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
            {view.passedOn && view.state === 'open' && view.standIn !== null && <p className="text-label break-words">{t('inbox.decide.passedOn', { role: roleName(texts, view.standIn) })}</p>}
            {view.outside.length > 0 && <OpenPage<AskedOutsideProps> page={ASKED_OUTSIDE} area={place.area.id} about={{ about: 'question', id }} outside={view.outside} rule={view.outsideRule} fields={words!.fields} times={times} refresh={known.refresh} at={known.at} />}
            <AnswerForm place={place} view={view} title={words!.title} fields={fieldsInBoth(words!.fields, reading)} isShown={view.sentences ? isAskedOfSentences : undefined} at={known.at} refresh={known.refresh} />
            <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
            <Ways place={place} id={id} />
          </div>
        )}
      </Page>
    </InLanguageContext.Provider>
  )
}

function Standing({ view, times }: { view: Question; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  // nobody has answered, because nobody had to any more
  const wasOpened = view.state === 'over' && view.needsPassword?.isOpen === true
  return (
    <Said isAside>
      {view.state !== 'open' && (
        <Notice kind={view.state === 'answered' || wasOpened ? 'good' : 'info'} title={t(`inbox.question.${wasOpened ? 'opened' : view.state}`, { who: visible(view.answeredBy ?? '') || t('inbox.somebody') })}>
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

