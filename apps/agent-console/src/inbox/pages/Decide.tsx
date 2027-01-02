/**
 * The decision: yes, no with a reason, a question first, or the stand-in. It stands at the end of the page and says once more what happens and
 * whether it can be taken back, so that whoever listens to the page has heard both before a button. A yes can say when it goes out: until then the
 * same place says so, with the ways to stop it and to name another time.
 */
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import type { Answer, CallInput } from '../../api/client.ts'
import type { MeanwhileProps } from '../../came/pages/Meanwhile.tsx'
import { useMeanwhile } from '../../came/use-meanwhile.ts'
import { MEANWHILE } from '../../came/opens.ts'
import { withLateTexts, type TextKey } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { HELD_BAR } from '../../shell/held-bar.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { roleName } from '../../ui/role-name.ts'
import { lengthIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { isBlocked, useSend } from '../use-send.ts'
import { correctionsOf } from '../corrections.ts'
import { otherReadings } from '../other-reading.ts'
import { hold } from '../hold.ts'
import { otherRecords } from '../other-record.ts'
import { otherTimesFree } from '../other-time.ts'
import { deedOf } from '../own-title.ts'
import { pace } from '../pace.ts'
import { TO_ME } from '../far-above.ts'
import { PUT_RIGHT } from '../put-right.ts'
import { isForReal } from '../read-first.ts'
import { SAY_NO } from '../say-no.ts'
import { AT_ONCE, isSaid, readWhen, type When } from '../when.ts'
import { standing } from '../standing.ts'
import { type Approval, refusedText } from '../words.ts'
import { ChangeText, textsOf } from './ChangeText.tsx'
import { Undo } from './Undo.tsx'
import type { PutRightProps } from './PutRight.tsx'
import type { SayNoProps } from './SayNo.tsx'
import { Sentences, useNeeded } from './Sentences.tsx'
import { HowReal } from './HowReal.tsx'
import type { ToMeProps } from './RealNow.tsx'
import { Section, type InboxPlace } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'
import { UntilItCounts } from './UntilItCounts.tsx'
import type { TogetherProps } from './Together.tsx'
import { WhenField } from './WhenField.tsx'

/** So many free times have a button of their own, the nearest ones. The others stand in the form. */
const MOST_TIMES = 3

/** Only where a package lets people say yes to several at once. */
const TOGETHER = { path: 'inbox/together', load: async () => (await withLateTexts(import('./Together.tsx'), 'content.kind', 'files', 'inbox.data', 'inbox.decide', 'inbox.done', 'inbox.far', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.problem', 'inbox.together', 'inbox.values')).Together }

type Outcome = Answer<'approvals.decide'>
type Body = CallInput<'approvals.decide'>['body']
type Panel = 'no' | 'right' | 'ask' | 'hand' | 'when' | 'text'
/** What was sent last. `before`: the questions that were there. By this the page finds it again when the answer gets lost. */
interface Sent {
  what: 'answer' | 'question' | 'hand' | 'back'
  before: readonly string[]
  answer: 'yes' | 'no'
  goesAt: string | null
}

export interface DecideProps {
  place: InboxPlace
  view: Approval
  /** When `view` came. */
  at: number | null
  refresh(): Promise<void>
  times: Times
  /** It stands in a card that has said already what happens, and that is gone when the question is. */
  card?: DecideCard
}
export interface DecideCard {
  /** An answer is on its way, or it is not known yet what became of it, or something is said about it: the card has to stay. */
  holds(isHeld: boolean): void
  /** The answer got lost, the question is over, and these words say what became of the answer. */
  over(words: string): void
}

export function Decide({ place, view, at, refresh, times, card }: DecideProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, held } = useConsole()
  const { state, send } = useSend(refresh)
  const [since] = useState(() => performance.now())
  const meanwhile = useMeanwhile(view)
  const [panel, setPanel] = useState<Panel | null>(null)
  /** What the Runtime said to the last answer, when nothing was taken. */
  const [said, setSaid] = useState<string | null>(null)
  const [good, setGood] = useState<TextKey | null>(null)
  const [sent, setSent] = useState<Sent>({ what: 'answer', before: [], answer: 'yes', goesAt: null })
  const [when, setWhen] = useState<When>(AT_ONCE)
  const [wrongTime, setWrongTime] = useState<TextKey | null>(null)
  const ids = { about: useId(), panel: useId() }
  const params = { area: place.area.id, approval: view.id }
  const deed = deedOf(texts, view)
  const isOff = isBlocked(state, at)
  const isThere = {
    answer: isSaid(view, sent),
    question: view.questions.some((one) => one.askedBy === place.me.name && !sent.before.includes(one.id)),
    hand: view.handedOverBy === place.me.name,
    back: !view.you.mayTakeBack,
  }[sent.what]
  const hasArrived = state.kind === 'unsure' && isHeard(at, state.since) && isThere
  useEffect(() => {
    if (hasArrived) setPanel(null)
  }, [hasArrived])
  const isHeld = state.kind !== 'idle' || said !== null
  // it has to be there within the seconds that it is about
  useEffect(() => void HELD_BAR.load().catch(() => undefined), [])
  const isOver = state.kind === 'unsure' && isHeard(at, state.since) && view.state !== 'open'
  useEffect(() => card?.holds(isHeld), [isHeld])
  useEffect(() => {
    if (isOver) card?.over(t(isThere ? 'inbox.arrived' : 'inbox.late'))
  }, [isOver])

  /** Sends it, and shows what holds now. Then `taken` goes on. */
  const tell = (what: Sent['what'], ask: () => Promise<Outcome>, taken: (answer: Outcome) => Promise<void> | void, words: Pick<Sent, 'answer' | 'goesAt'> = { answer: 'no', goesAt: null }): Promise<void> => {
    // the first request counts: another click sends nothing, and nothing else may stand here then
    if (!isOff) {
      setSent({ what, before: view.questions.map(({ id }) => id), ...words })
      setSaid(null)
      setGood(null)
    }
    return send(ask, async (answer) => {
      setSaid(answer.outcome === 'late' ? t('inbox.late') : answer.problem ? refusedText(texts, answer.problem) : null)
      if (answer.outcome === 'taken') {
        held.over([view.id])
        setPanel(null)
        await taken(answer)
      }
      await refresh()
    })
  }

  /** Says yes or no. As long as it does not count, the bar over every page says so, with the way back, and here stands the next one. */
  const say = (body: Body, words: (approval: Approval) => string, done: () => void, goesAt: string | null = null): void =>
    void tell(
      'answer',
      () => client('approvals.decide', { params, body: { ...body, mayTakeBack: true } }),
      ({ approval }) => {
        done()
        if (approval.countsAt === null) return place.goOn(words(approval), [view.id])
        hold(held, { area: place.area.id, approvals: [view.id], deed, said: words(approval), countsAt: approval.countsAt, now: () => client('approvals.decide', { params, body: { ...body, sameAgain: true } }) })
        return place.goOn('', [view.id])
      },
      { answer: body.answer, goesAt },
    )

  /** `isMove`: they have said yes for a later time, and name another one. */
  const yes = (isMove: boolean): void => {
    const read = readWhen(when, view, serverNow(), times.timeZone)
    if ('wrong' in read) return setWrongTime(read.wrong)
    const { goesAt } = read
    const after = performance.now() - since
    say(
      { answer: 'yes', ...meanwhile.body, ...((isMove || goesAt !== null) && { goesAt }) },
      (approval) => (approval.goesAt !== null ? t('inbox.done.later', { deed, at: times.moment(approval.goesAt) }) : t(approval.state === 'open' && approval.countsAt === null ? 'inbox.done.firstYes' : 'inbox.done.yes', { deed })),
      () => (isMove ? undefined : pace.yes(after)),
      goesAt,
    )
  }
  const no = (reason: string, wanted: Record<string, unknown> | null): void => say({ answer: 'no', reason, wanted }, () => t('inbox.done.no', { deed }), pace.other)
  const otherText = (reason: string, wanted: Record<string, unknown>): void => say({ answer: 'no', reason, wanted }, () => t('inbox.agent.done', { deed }), pace.other)
  const takeBack = (): void => void tell('back', () => client('approvals.take_back', { params }), () => setGood('inbox.back.done'))
  const askBack = (question: string): void => void tell('question', () => client('approvals.ask_back', { params, body: { question } }), () => setGood('inbox.done.asked'))
  const handedOver = t('inbox.done.hand', { deed, role: roleName(texts, view.standIn ?? '') })
  const handOver = (): void => void tell('hand', () => client('approvals.hand_over', { params }), () => place.goOn(handedOver, [view.id]))

  const notices = (
    <>
      <Said className="empty:hidden">{good && <Notice kind="good">{t(good)}</Notice>}</Said>
      <div role="alert" className="empty:hidden">
        {said && <Notice kind="bad">{said}</Notice>}
      </div>
      {/* the card says it when it goes */}
      {!(card && isOver) && (
        <SendingNotice
          state={state}
          at={at}
          sent={sent.what === 'answer' ? 'answer' : 'other'}
          became={isThere ? 'arrived' : view.state === 'open' ? 'nothing' : { late: t('inbox.late') }}
          arrived={{ answer: undefined, question: t('inbox.done.asked'), hand: handedOver, back: t('inbox.back.done') }[sent.what]}
        />
      )}
    </>
  )
  const opener = (of: Panel, name: TextKey = `inbox.open.${of}` as TextKey): ReactNode => (
    <Button aria-expanded={panel === of} aria-controls={panel === of ? ids.panel : undefined} disabled={isOff} onClick={() => setPanel(panel === of ? null : of)}>
      {t(name)}
    </Button>
  )
  const { you } = view
  const whenField = (isMoved: boolean): ReactNode =>
    view.latest !== null && (
      <WhenField
        when={when}
        onChange={(next) => {
          setWhen(next)
          setWrongTime(null)
        }}
        view={{ ...view, latest: view.latest }}
        times={times}
        wrong={wrongTime}
        isMoved={isMoved}
      />
    )
  // it stays when this one is decided with the others, because it says what became of each
  const together = view.together !== null && <OpenPage<TogetherProps> page={TOGETHER} place={place} view={view} reason={view.together} isOpen={view.state === 'open' && you.may} times={times} />
  const back = you.mayTakeBack && (
    <Button disabled={isOff} onClick={takeBack}>
      {t('inbox.back')}
    </Button>
  )
  /** What stands instead of the decision. The others like this one stay in their place, with what became of each. */
  const instead = (what: ReactNode): ReactNode => (
    <>
      <>
        {what}
        {notices}
      </>
      {together}
    </>
  )
  if (view.state !== 'open')
    return instead(
      // the yes has come to the run, and the action has not gone out
      back && (
        <Section title={t('inbox.back.title')}>
          <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
            <p className="text-label">{t('inbox.back.given')}</p>
            {back}
          </div>
        </Section>
      ),
    )
  const panelOf = (children: ReactNode): ReactNode => (
    <div id={ids.panel} className="border-t border-subtle pt-3">
      {children}
    </div>
  )
  if (view.countsAt !== null)
    return instead(
      <UntilItCounts view={view} deed={card ? null : deed} at={view.countsAt}>
        {back}
      </UntilItCounts>,
    )
  if (view.goesAt !== null)
    return (
      <Section title={t('inbox.when.title')}>
        <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
          <p className="font-medium break-words">{deed}</p>
          <p className="text-label">{t(you.mayStop ? 'inbox.when.mayStop' : 'inbox.when.others')}</p>
          {(you.mayStop || back) && (
            <div className="flex flex-wrap gap-3">
              {you.mayStop && opener('no', 'inbox.when.stop')}
              {you.mayMove && opener('when', 'inbox.when.change')}
              {back}
            </div>
          )}
          {back && <p className="text-label text-secondary">{t('inbox.back.later')}</p>}
          {you.mayStop && panel === 'no' && panelOf(<OpenPage<SayNoProps> page={SAY_NO} view={view} isOff={isOff} onSend={no} />)}
          {you.mayMove &&
            panel === 'when' &&
            panelOf(
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault()
                  yes(true)
                }}
                className="space-y-3"
              >
                {whenField(true)}
                <Button type="submit" disabled={isOff}>
                  {t(when.how === 'now' ? 'inbox.when.sendNow' : 'inbox.when.send')}
                </Button>
              </form>,
            )}
          {notices}
        </div>
      </Section>
    )
  const canHand = you.mayHandOver && view.standIn !== null
  // a press puts one thing right. Where several are wrong, all of them stand in one form, and nobody is asked once more for each
  const isOneRight = correctionsOf(view, language).length < 2
  const freeTimes = otherTimesFree(view, language)
  const yeses = standing(view.decisions).filter(({ answer }) => answer === 'yes').length
  const all = (
    <>
      <div id={ids.about} className="space-y-1">
        {!card && <p className="font-medium break-words">{deed}</p>}
        <Undo effect={view.effect} />
        {you.may && <p className="text-label">{when.how !== 'now' ? t('inbox.when.canStop') : view.takeBackSeconds > 0 ? t('inbox.decide.canTakeBack', { time: lengthIn(language, view.takeBackSeconds * 1000) }) : t('inbox.decide.forGood')}</p>}
        {you.may && <HowReal view={view} />}
      </div>
      {you.why !== null && you.why !== 'closed' && <Notice>{t(`inbox.problem.${you.why}`)}</Notice>}
      {you.asStandIn && you.may && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
      {view.passedOn && view.state === 'open' && view.standIn !== null && <p className="text-label break-words">{t('inbox.decide.passedOn', { role: roleName(texts, view.standIn) })}</p>}
      {view.peopleNeeded > 1 && <p className="text-label">{t('inbox.decide.people', { needed: view.peopleNeeded, have: yeses })}</p>}
      {back && <p className="text-label">{t('inbox.back.first')}</p>}
      {you.may && view.ownAllowed && view.run.startedBy.id === place.me.id && <p className="text-label break-words">{t('inbox.decide.own', { reason: visible(view.ownAllowed) })}</p>}
      {you.may && whenField(false)}
      {you.may && meanwhile.isNewer && <OpenPage<MeanwhileProps> page={MEANWHILE} isOff={isOff} onRead={meanwhile.read} />}
      <div className="flex flex-wrap gap-3">
        {you.may && !meanwhile.isNewer && (
          <Button look={view.effect === 'final' ? 'danger' : 'main'} disabled={isOff} aria-describedby={ids.about} onClick={() => yes(false)} className="max-w-full text-left break-words">
            {view.computer ? t('inbox.decide.press', { on: visible(String((view.input as { on?: unknown }).on ?? '')) }) : deed}
          </Button>
        )}
        {you.may && isOneRight && otherReadings(view, language).map(({ kind, written, value, along, wanted }) => (
          <Button key={value} disabled={isOff} aria-describedby={ids.about} onClick={() => no(t(kind === 'address' ? 'inbox.decide.other.address' : kind === 'phone' ? 'inbox.decide.other.phone' : kind === 'nobody' ? 'inbox.decide.other.nobody' : kind === 'colleague' ? 'inbox.decide.other.colleague' : kind === 'came' ? 'inbox.decide.other.came' : 'inbox.decide.other.reason', { written, value }), wanted)} className="max-w-full text-left break-words">
            {along.length === 0 ? t('inbox.decide.other', { value: visible(value) }) : t('inbox.decide.other.along', { value, fields: along.map((path) => visible(nameOf(wayOf(path), view.inputFields))).join(', ') })}
          </Button>
        ))}
        {you.may && isOneRight && otherRecords(view).map(({ key, name, took, wanted }) => (
          <Button key={`${took} ${key}`} disabled={isOff} aria-describedby={ids.about} onClick={() => no(t('inbox.decide.other.record', { value: key, took }), wanted)} className="max-w-full text-left break-words">{t('inbox.decide.other', { value: visible(name) })}</Button>
        ))}
        {you.may && isOneRight && freeTimes.slice(0, MOST_TIMES).map(({ written, value, wanted }) => (
          <Button key={value} disabled={isOff} aria-describedby={ids.about} onClick={() => no(t('inbox.decide.other.time', { value, written }), wanted)} className="max-w-full text-left break-words">{t('inbox.decide.other', { value })}</Button>
        ))}
        {you.may && isForReal(view) && <OpenPage<ToMeProps> page={TO_ME} view={view} mine={place.me.email ?? null} isOff={isOff} about={ids.about} onSend={no} isQuiet />}
        {you.may && (!isOneRight || freeTimes.length > MOST_TIMES) && opener('right')}
        {you.may && opener('no')}
        {you.may && textsOf(view).length > 0 && opener('text', 'inbox.agent.text')}
        {you.mayAskBack && opener('ask')}
        {canHand && opener('hand')}
        {back}
      </div>
      {panel && panelOf(
        <>
          {panel === 'no' && <OpenPage<SayNoProps> page={SAY_NO} view={view} isOff={isOff} onSend={no} />}
          {panel === 'right' && <OpenPage<PutRightProps> page={PUT_RIGHT} view={view} isOff={isOff} onSend={no} />}
          {panel === 'text' && <ChangeText view={view} isOff={isOff} onSend={otherText} />}
          {panel === 'ask' && <AskBack isOff={isOff} onSend={askBack} endsAt={times.moment(view.endsAt)} />}
          {panel === 'hand' && (
            <div className="space-y-3">
              <p className="text-label break-words">{t('inbox.hand.more', { role: roleName(texts, view.standIn!), at: times.moment(view.endsAt) })}</p>
              <Button disabled={isOff} onClick={handOver}>
                {t('inbox.hand.send', { role: roleName(texts, view.standIn!) })}
              </Button>
            </div>
          )}
        </>,
      )}
      {notices}
    </>
  )
  return (
    <>
      {card ? <div className="space-y-3">{all}</div> : <Section title={t('inbox.decide')}><div className="space-y-3 rounded-lg border bg-paper px-4 py-4">{all}</div></Section>}
      {together}
    </>
  )
}

function AskBack({ isOff, onSend, endsAt }: { isOff: boolean; onSend(question: string): void; endsAt: string }) {
  const { t } = useTexts()
  const question = useNeeded('question')
  const send = (event: FormEvent<HTMLFormElement>): void => {
    const text = question.read(event)
    if (text !== null) onSend(text)
  }
  return (
    <form onSubmit={send} className="space-y-3">
      <Sentences name="question" label={t('inbox.ask.question')} hint={t('inbox.ask.more', { at: endsAt })} error={question.error ? t('inbox.problem.question_missing') : null} />
      <Button type="submit" disabled={isOff}>
        {t('inbox.ask.send')}
      </Button>
    </form>
  )
}
