/**
 * The decision: yes, no with a reason, a question first, or the stand-in. It stands at the end of the page and says once more what happens and
 * that it cannot be taken back, so that whoever listens to the page has heard both before a button. A yes can say when it goes out: until then the
 * same place says so, with the ways to stop it and to name another time.
 */
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import type { MeanwhileProps } from '../../came/pages/Meanwhile.tsx'
import { useMeanwhile } from '../../came/use-meanwhile.ts'
import { MEANWHILE } from '../../came/opens.ts'
import { withLateTexts, type TextKey } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { roleName } from '../../ui/role-name.ts'
import { Said } from '../../ui/Voice.tsx'
import { isBlocked, useSend } from '../use-send.ts'
import { correctionsOf } from '../corrections.ts'
import { otherReadings } from '../other-reading.ts'
import { otherRecords } from '../other-record.ts'
import { deedOf } from '../own-title.ts'
import { pace } from '../pace.ts'
import { PUT_RIGHT } from '../put-right.ts'
import { SAY_NO } from '../say-no.ts'
import { AT_ONCE, isSaid, readWhen, type When } from '../when.ts'
import { type Approval, refusedText } from '../words.ts'
import { ChangeText, textsOf } from './ChangeText.tsx'
import { Undo } from './Undo.tsx'
import type { PutRightProps } from './PutRight.tsx'
import type { SayNoProps } from './SayNo.tsx'
import { Sentences, useNeeded } from './Sentences.tsx'
import { HowReal } from './HowReal.tsx'
import { Section, type InboxPlace } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'
import type { TogetherProps } from './Together.tsx'
import { WhenField } from './WhenField.tsx'

/** Only where a package lets people say yes to several at once. */
const TOGETHER = { path: 'inbox/together', load: async () => (await withLateTexts(import('./Together.tsx'), 'content.kind', 'files', 'inbox.data', 'inbox.decide', 'inbox.done', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.problem', 'inbox.together', 'inbox.values')).Together }

type Outcome = Answer<'approvals.decide'>
type Panel = 'no' | 'right' | 'ask' | 'hand' | 'when' | 'text'
/** What was sent last. `before`: the questions that were there. By this the page finds it again when the answer gets lost. */
interface Sent {
  what: 'answer' | 'question' | 'hand'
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
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const [since] = useState(() => performance.now())
  const meanwhile = useMeanwhile(view)
  const [panel, setPanel] = useState<Panel | null>(null)
  /** What the Runtime said to the last answer, when nothing was taken. */
  const [said, setSaid] = useState<string | null>(null)
  const [isAsked, setAsked] = useState(false)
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
  }[sent.what]
  const hasArrived = state.kind === 'unsure' && isHeard(at, state.since) && isThere
  useEffect(() => {
    if (hasArrived) setPanel(null)
  }, [hasArrived])
  const isHeld = state.kind !== 'idle' || said !== null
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
      setAsked(false)
    }
    return send(ask, async (answer) => {
      setSaid(answer.outcome === 'late' ? t('inbox.late') : answer.problem ? refusedText(texts, answer.problem) : null)
      if (answer.outcome === 'taken') {
        setPanel(null)
        await taken(answer)
      }
      await refresh()
    })
  }

  /** `isMove`: they have said yes for a later time, and name another one. */
  const yes = (isMove: boolean): void => {
    const read = readWhen(when, view, serverNow(), times.timeZone)
    if ('wrong' in read) return setWrongTime(read.wrong)
    const { goesAt } = read
    const after = performance.now() - since
    void tell(
      'answer',
      () => client('approvals.decide', { params, body: { answer: 'yes', ...meanwhile.body, ...((isMove || goesAt !== null) && { goesAt }) } }),
      ({ approval }) => {
        if (!isMove) pace.yes(after)
        if (approval.goesAt !== null) return place.goOn(t('inbox.done.later', { deed, at: times.moment(approval.goesAt) }), [view.id])
        return place.goOn(t(approval.state === 'open' ? 'inbox.done.firstYes' : 'inbox.done.yes', { deed }), [view.id])
      },
      { answer: 'yes', goesAt },
    )
  }
  const no = (reason: string, wanted: Record<string, unknown> | null): void => void tell('answer', () => client('approvals.decide', { params, body: { answer: 'no', reason, wanted } }), () => (pace.other(), place.goOn(t('inbox.done.no', { deed }), [view.id])))
  const otherText = (reason: string, wanted: Record<string, unknown>): void => void tell('answer', () => client('approvals.decide', { params, body: { answer: 'no', reason, wanted } }), () => (pace.other(), place.goOn(t('inbox.agent.done', { deed }), [view.id])))
  const askBack = (question: string): void => void tell('question', () => client('approvals.ask_back', { params, body: { question } }), () => setAsked(true))
  const handedOver = t('inbox.done.hand', { deed, role: roleName(texts, view.standIn ?? '') })
  const handOver = (): void => void tell('hand', () => client('approvals.hand_over', { params }), () => place.goOn(handedOver, [view.id]))

  const notices = (
    <>
      <Said className="empty:hidden">{isAsked && <Notice kind="good">{t('inbox.done.asked')}</Notice>}</Said>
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
          arrived={{ answer: undefined, question: t('inbox.done.asked'), hand: handedOver }[sent.what]}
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
        latest={view.latest}
        times={times}
        wrong={wrongTime}
        isMoved={isMoved}
      />
    )
  // it stays when this one is decided with the others, because it says what became of each
  const together = view.together !== null && <OpenPage<TogetherProps> page={TOGETHER} place={place} view={view} reason={view.together} isOpen={view.state === 'open' && you.may} times={times} />
  if (view.state !== 'open')
    return (
      <>
        {notices}
        {together}
      </>
    )
  const panelOf = (children: ReactNode): ReactNode => (
    <div id={ids.panel} className="border-t border-subtle pt-3">
      {children}
    </div>
  )
  if (view.goesAt !== null)
    return (
      <Section title={t('inbox.when.title')}>
        <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
          <p className="font-medium break-words">{deed}</p>
          <p className="text-label">{t(you.mayStop ? 'inbox.when.mayStop' : 'inbox.when.others')}</p>
          {you.mayStop && (
            <div className="flex flex-wrap gap-3">
              {opener('no', 'inbox.when.stop')}
              {you.mayMove && opener('when', 'inbox.when.change')}
            </div>
          )}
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
  const yeses = view.decisions.filter(({ answer }) => answer === 'yes').length
  const all = (
    <>
      <div id={ids.about} className="space-y-1">
        {!card && <p className="font-medium break-words">{deed}</p>}
        <Undo effect={view.effect} />
        {you.may && <p className="text-label">{t(when.how === 'now' ? 'inbox.decide.forGood' : 'inbox.when.canStop')}</p>}
        {you.may && <HowReal system={view.realSystem} />}
      </div>
      {you.why !== null && you.why !== 'closed' && <Notice>{t(`inbox.problem.${you.why}`)}</Notice>}
      {you.asStandIn && you.may && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
      {view.passedOn && view.state === 'open' && view.standIn !== null && <p className="text-label break-words">{t('inbox.decide.passedOn', { role: roleName(texts, view.standIn) })}</p>}
      {view.peopleNeeded > 1 && <p className="text-label">{t('inbox.decide.people', { needed: view.peopleNeeded, have: yeses })}</p>}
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
          <Button key={value} disabled={isOff} aria-describedby={ids.about} onClick={() => no(t(kind === 'address' ? 'inbox.decide.other.address' : 'inbox.decide.other.reason', { written, value }), wanted)} className="max-w-full text-left break-words">
            {along.length === 0 ? t('inbox.decide.other', { value: visible(value) }) : t('inbox.decide.other.along', { value, fields: along.map((path) => visible(nameOf(wayOf(path), view.inputFields))).join(', ') })}
          </Button>
        ))}
        {you.may && isOneRight && otherRecords(view).map(({ key, name, took, wanted }) => (
          <Button key={`${took} ${key}`} disabled={isOff} aria-describedby={ids.about} onClick={() => no(t('inbox.decide.other.record', { value: key, took }), wanted)} className="max-w-full text-left break-words">{t('inbox.decide.other', { value: visible(name) })}</Button>
        ))}
        {you.may && !isOneRight && opener('right')}
        {you.may && opener('no')}
        {you.may && textsOf(view).length > 0 && opener('text', 'inbox.agent.text')}
        {you.mayAskBack && opener('ask')}
        {canHand && opener('hand')}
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
