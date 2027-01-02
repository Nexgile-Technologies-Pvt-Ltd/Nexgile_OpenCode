/**
 * One approval. What matters stands first: what will happen, whether it can be undone, and how much. Then what it rests on, and at the end the
 * decision, which says all three once more, so that nobody hears a button before them.
 */
import { moneyIn } from '@nexgile/agent-spec/values'
import { useEffect, useState } from 'react'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import type { Times } from '../../runs/times.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { AddedUp } from './AddedUp.tsx'
import { Elsewhere } from './Elsewhere.tsx'
import { roleName } from '../../ui/role-name.ts'
import { Said } from '../../ui/Voice.tsx'
import { COMES_OF_IT } from '../comes-of-it.ts'
import { FAR_ABOVE } from '../far-above.ts'
import { PHONES_REACHED } from '../phones-reached.ts'
import { type InLanguage, InLanguageContext, READ_IN } from '../in-language.tsx'
import { NOT_REACHED } from '../not-reached.ts'
import { oftenFor } from '../often.ts'
import { deedOf } from '../own-title.ts'
import { titleOfFiles } from '../file-words.ts'
import { toolName } from '../tool-name.ts'
import { standing } from '../standing.ts'
import { type Approval, limitWords } from '../words.ts'
import { ASKED_OUTSIDE } from '../asked-outside.ts'
import type { AskedOutsideProps } from './AskedOutside.tsx'
import type { BeforeProps } from './Before.tsx'
import { Changes } from './Changes.tsx'
import { Decide } from './Decide.tsx'
import type { FarAboveProps } from './FarAbove.tsx'
import type { PhonesReachedProps } from './PhonesReached.tsx'
import { FilesBehind } from './FilesBehind.tsx'
import type { ComesOfItProps } from './ComesOfIt.tsx'
import type { NotReachedProps } from './NotReached.tsx'
import type { OnChangeProps } from './OnChange.tsx'
import type { OnComputerProps } from './OnComputer.tsx'
import type { OnWorkbenchProps } from './OnWorkbench.tsx'
import { NowOfAll, useNowOf } from './Now.tsx'
import { PageOfPaper } from './PageOfPaper.tsx'
import { AllSeen, WhyAsked } from './Reasons.tsx'
import type { ReadInProps } from './ReadIn.tsx'
import { Undo } from './Undo.tsx'
import { standsOut, useReadFirst } from '../read-first.ts'
import { Sentences } from '../../sentences/pages/Sentences.tsx'
import { CaseLine, Section, TrueValues, Until, Ways, type InboxPlace } from './parts.tsx'
import { Earlier, SaidBefore } from './Said.tsx'
import { OutsideBox, Values } from './Values.tsx'
import { WhoNot } from './WhoNot.tsx'

/** The sentences of a run with their texts are larger than the rest of the page. They come after it, as what comes of a yes does. */
const BEFORE = { path: 'inbox/before', load: async () => (await withLateTexts(import('./Before.tsx'), 'content.kind', 'files', 'inbox.before', 'inside', 'outside.why', 'runs.asker', 'runs.code', 'runs.content', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'severity')).Before }
/** With the texts that only the computer of an agent needs. */
const ON_COMPUTER = { path: 'inbox/computer', load: async () => (await withLateTexts(import('./OnComputer.tsx'), 'computers', 'content.kind')).OnComputer }
/** The same for its workbench. */
const ON_WORKBENCH = { path: 'inbox/workbench', load: async () => (await withLateTexts(import('./OnWorkbench.tsx'), 'content.kind', 'plans', 'runs.fact', 'workbenches')).OnWorkbench }

/** And for the files that an agent wants to bring into a repository. */
const ON_CHANGE = { path: 'inbox/change', load: async () => (await withLateTexts(import('./OnChange.tsx'), 'content.kind', 'files', 'inbox.change', 'inbox.files', 'inbox.values')).OnChange }

/** `onNone`: there is no such approval, or it is not for this person. The same address can be a question. */
export function ApprovalPage({ place, id, onNone }: { place: InboxPlace; id: string; onNone(): void }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('approvals.get', { params: { area: place.area.id, approval: id } }, { every: oftenFor })
  const isNone = known.error?.code === 'not_found'
  useEffect(() => {
    if (isNone) onNone()
  }, [isNone])
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.endsAt)
  // of a computer or a workbench other things stand there than the lines of a change
  const first = useReadFirst(view && { ...view, push: view.computer || view.workbench ? null : view.push })
  const [reading, setReading] = useState<InLanguage | null>(null)
  if (isNone) return null
  return (
    <InLanguageContext.Provider value={reading}>
      <Page title={view?.title ? deedOf(texts, { title: view.title, amount: null }) : t('inbox.approval')} known={known}>
        {view && (
          <div className="max-w-3xl space-y-6">
            <Standing place={place} view={view} times={times} />
            <Head place={place} view={view} times={times} onFar={first.onFar} />
            {view.notReached.length > 0 && <OpenPage<NotReachedProps> page={NOT_REACHED} isQuiet area={place.area} people={view.notReached} />}
            <TrueValues kinds={view.trueValues} />
            {view.values === 'shown' && place.area.features?.includes('translations') && <OpenPage<ReadInProps> page={READ_IN} isQuiet area={place.area.id} about={{ kind: 'approval', id }} title={view.title} reading={reading} onRead={setReading} />}
            {view.values === 'shown' && <Basis place={place} view={view} times={times} refresh={known.refresh} first={first} />}
            <OpenPage<BeforeProps> page={BEFORE} place={place} view={view} times={times} />
            <SaidBefore view={view} times={times} />
            {view.outside.length > 0 && <OpenPage<AskedOutsideProps> page={ASKED_OUTSIDE} area={place.area.id} about={{ about: 'approval', id }} outside={view.outside} rule={view.outsideRule} times={times} refresh={known.refresh} at={known.at} />}
            <Earlier view={view} times={times} />
            {first.isRead && <Decide place={place} view={view} at={known.at} refresh={known.refresh} times={times} />}
            <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
            <Ways place={place} id={id} />
          </div>
        )}
      </Page>
    </InLanguageContext.Provider>
  )
}

/** An approval that is not open any more says so before everything else. It is read out when it changes under the eyes. */
function Standing({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  // the no of one counts, whatever others have said
  const isNo = view.countsAt !== null && standing(view.decisions).some(({ answer }) => answer === 'no')
  const people = [...new Set(standing(view.decisions).filter(({ answer }) => answer === (view.state === 'refused' || isNo ? 'no' : 'yes')).map(({ person }) => visible(person)))].join(', ')
  // people said yes, and a rule or a limit refused the action all the same: whoever said yes comes here from an email
  const stand = view.state === 'given' && view.endedReason ? 'notDone' : view.state !== 'open' ? view.state : view.countsAt !== null ? (isNo ? 'countsNo' : 'countsYes') : view.goesAt !== null ? 'later' : 'open'
  return (
    <Said isAside>
      {stand !== 'open' && (
        <Notice kind={stand === 'notDone' ? 'bad' : stand === 'given' || stand === 'used' ? 'good' : 'info'} title={t(`inbox.state.${stand}`, { people: people || t('inbox.somebody'), at: view.goesAt === null ? '' : times.moment(view.goesAt) })}>
          <p>{t(stand === 'given' && view.takesBack ? 'inbox.state.given.takesBack' : `inbox.state.${stand}.more`, { people: people || t('inbox.somebody') })}</p>
          {view.endedReason && (stand === 'withdrawn' || stand === 'notDone') && <p className="break-words">{visible(view.endedReason)}</p>}
          {view.endedAt && <p className="text-secondary">{times.moment(view.endedAt)}</p>}
          {view.replacedBy && (
            <p className="mt-1">
              <Link to={areaPath(place.area.id, 'inbox', view.replacedBy) + place.search} className="font-medium underline underline-offset-2">
                {t('inbox.replaced')}
              </Link>
            </p>
          )}
        </Notice>
      )}
      {view.values !== 'shown' && (
        <Notice>{t(`inbox.sight.${view.values}`, { at: times.moment(view.until), role: roleName(texts, view.role) })}</Notice>
      )}
    </Said>
  )
}

function Head({ place, view, times, onFar }: { place: InboxPlace; view: Approval; times: Times; onFar(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  return (
    <div className="space-y-3">
      {view.agent !== null && <p className="break-words">{t('inbox.agent.asks', { agent: visible(view.names.agents[view.agent] ?? view.agent) })}</p>}
      <p>{t(view.takesBack ? 'inbox.what.takesBack' : view.workbench ? 'inbox.what.workbench' : 'inbox.what')}</p>
      <Undo effect={view.effect} />
      {view.amount && <p className="text-title break-words">{moneyIn(language, view.amount)}</p>}
      {standsOut(view) && <OpenPage<FarAboveProps> page={FAR_ABOVE} area={place.area.id} view={view} times={times} mayLetOut={maySee({ needs: 'runs.let_out' }, place.area.roles)} onShown={onFar} />}
      {view.account && <p className="break-words">{t('inbox.what.account', { name: visible(view.account.nameTitle ?? view.account.name), choice: visible(view.account.title ?? view.account.key) })}</p>}
      {view.limits.map((limit) => {
        const words = limitWords(texts, limit)
        return (
          <div key={limit.name} className="text-label">
            <p>{words.limit}</p>
            <p className={words.isShort ? 'font-semibold text-destructive' : 'text-secondary'}>{words.isShort ? t('inbox.limit.short', { left: words.left }) : t('inbox.limit.left', { left: words.left, after: words.after })}</p>
          </div>
        )
      })}
      <div className="text-label">
        <CaseLine area={place.area} run={view.run} />
        {view.state === 'open' && view.goesAt === null && view.countsAt === null && (
          <p>
            <Until until={view.until} times={times} now={now} clock={view.clock} />
          </p>
        )}
      </div>
      {view.takenBack && <Notice title={t('inbox.takenBack', { who: view.takenBack.person ?? t('inbox.somebody'), at: times.moment(view.takenBack.at) })}>{t('inbox.takenBack.yes')}</Notice>}
      <AddedUp view={view} times={times} />
      <Elsewhere view={view} times={times} />
      <WhoNot view={view} />
      {view.run.isTest && <Notice>{t('runs.head.test')}</Notice>}
    </div>
  )
}

/** What it is done with, the data behind it, what is different from the last time, and why a person is asked. */
function Basis({ place, view, times, refresh, first }: { place: InboxPlace; view: Approval; times: Times; refresh(): Promise<void>; first: ReturnType<typeof useReadFirst> }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      {view.shows && <OpenPage<ComesOfItProps> page={COMES_OF_IT} area={place.area.id} view={view} times={times} onShown={first.onText} />}
      {view.computer ? (
        <OpenPage<OnComputerProps> page={ON_COMPUTER} area={place.area.id} view={view} />
      ) : view.workbench ? (
        <OpenPage<OnWorkbenchProps> page={ON_WORKBENCH} place={place} view={{ ...view, workbench: view.workbench }} times={times} refresh={refresh} />
      ) : view.push ? (
        <OpenPage<OnChangeProps> page={ON_CHANGE} area={place.area.id} view={{ ...view, push: view.push }} times={times} onRead={first.onChange} />
      ) : (
        <Section title={t('inbox.input')}>
          <OutsideBox source={t('inbox.input.source', { action: toolName(view.names, 'action', view.action) })} note={t('inbox.fromOutside')}>
            <Values value={view.input} fields={view.inputFields} times={times} />
          </OutsideBox>
          {view.phones.length > 0 && <OpenPage<PhonesReachedProps> page={PHONES_REACHED} view={view} />}
        </Section>
      )}
      {view.sentences.map((one, index) => <Sentences key={index} nth={index} view={one} />)}
      {view.files.length > 0 && (
        <Section title={titleOfFiles(texts, view.files)}>
          <p className="mb-2 text-label text-secondary">{t('inbox.files.note')}</p>
          <PageOfPaper view={view} />
          <FilesBehind area={place.area.id} files={view.files} agents={view.names.agents} {...(place.area.features?.includes('files') && { action: view })} />
        </Section>
      )}
      <Section title={t('inbox.data')}>
        {view.seen.length === 0 && view.seenOnBench === 0 ? (
          <p className="text-label text-secondary">{t('inbox.data.none')}</p>
        ) : view.state === 'open' ? (
          <SeenAndNow place={place} view={view} times={times} />
        ) : (
          <AllSeen view={view} times={times} />
        )}
      </Section>
      <Changes view={view} times={times} />
      <WhyAsked view={view} />
    </>
  )
}

/** Once it is decided, the data stands there as it was, and no system is asked any more. */
function SeenAndNow({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const now = useNowOf(place, view.id)
  return (
    <>
      <NowOfAll now={now} times={times} />
      <AllSeen view={view} times={times} now={now.data} />
    </>
  )
}

