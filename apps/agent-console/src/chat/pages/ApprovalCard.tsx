/**
 * An approval in the middle of a conversation. Whoever may say yes sees the values that will be used, and decides here; it is the same approval as in the
 * inbox. Everybody else sees who is asked. Before a yes goes out, the business system is asked once more: when something is different
 * from what stands on the card, the person looks at it first.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { COMES_OF_IT } from '../../inbox/comes-of-it.ts'
import { FAR_ABOVE } from '../../inbox/far-above.ts'
import { pace, TOO_FAST } from '../../inbox/pace.ts'
import { MORE_TO_KNOW } from '../../inbox/more-to-know.ts'
import { standsOut, useReadFirst } from '../../inbox/read-first.ts'
import { SAY_NO } from '../../inbox/say-no.ts'
import type { ComesOfItProps } from '../../inbox/pages/ComesOfIt.tsx'
import type { FarAboveProps } from '../../inbox/pages/FarAbove.tsx'
import { AddedUp } from '../../inbox/pages/AddedUp.tsx'
import { Elsewhere } from '../../inbox/pages/Elsewhere.tsx'
import { WhoNot } from '../../inbox/pages/WhoNot.tsx'
import { GoesOut } from '../../inbox/pages/GoesOut.tsx'
import { HowReal } from '../../inbox/pages/HowReal.tsx'
import type { MoreToKnowProps } from '../../inbox/pages/MoreToKnow.tsx'
import { NowOfOne, useNowOf } from '../../inbox/pages/Now.tsx'
import { TrueValues, Until } from '../../inbox/pages/parts.tsx'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { DecisionLine } from '../../inbox/pages/Said.tsx'
import type { SayNoProps } from '../../inbox/pages/SayNo.tsx'
import { Undo } from '../../inbox/pages/Undo.tsx'
import { RuledRow, Values } from '../../inbox/pages/Values.tsx'
import { WhenField } from '../../inbox/pages/WhenField.tsx'
import { AT_ONCE, readWhen, type When } from '../../inbox/when.ts'
import { isBlocked, type Send, useSend } from '../../inbox/use-send.ts'
import { deedOf } from '../../inbox/own-title.ts'
import { type Approval, limitWords, refusedText } from '../../inbox/words.ts'
import type { MeanwhileProps } from '../../came/pages/Meanwhile.tsx'
import { useMeanwhile } from '../../came/use-meanwhile.ts'
import { MEANWHILE } from '../../came/opens.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useNow, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import type { Part } from '../talk.ts'
import { standingOf, whomInWords } from '../words.ts'
import { Asked, type CardProps, ToInbox, useNews } from './Asked.tsx'
import { Card, inboxIn } from './Card.tsx'

/** The conversation says at once when something changes. This is for what it does not say, such as a limit that others have used. */
const EVERY_MS = 30_000
/** So long the card waits for the business system before the yes goes out without it. The Runtime looks once more in any case before it does anything. */
const LOOK_MS = 5000

/** `tool` is the action for which it is asked. */
export function ApprovalCard({ place, asked, tool, times }: CardProps<'approval'> & { tool: Part<'tool'> | undefined }) {
  const texts = useTexts()
  const { t } = texts
  const deed = deedOf(texts, { title: asked.title ?? t('inbox.approval'), amount: asked.amount })
  const isOpen = asked.state === 'open'
  return (
    <Card title={deed} standing={standingOf(texts, asked, tool)} isMine={isOpen && asked.you?.may === true}>
      {asked.you?.sees === 'shown' ? <Known place={place} asked={asked} tool={tool} deed={deed} times={times} /> : <Asked place={place} asked={asked} times={times} />}
      {!isOpen && tool?.state === 'unknown' && <p className="text-label">{t('chat.card.unknown.more')}</p>}
    </Card>
  )
}

function Known({ place, asked, tool, deed, times }: CardProps<'approval'> & { deed: string; tool: Part<'tool'> | undefined }) {
  const { t } = useTexts()
  const known = useAnswer('approvals.get', { params: { area: place.area.id, approval: asked.id } }, { every: EVERY_MS })
  // after a yes, a rule or a limit can still refuse it: the approval says why a moment later
  useNews(known, [asked.state, asked.goesAt, asked.decisions, asked.standIn, tool?.state])
  const sending = useSend(known.refresh)
  /** What the Runtime said to the last answer, when nothing was taken. It stays when somebody else was faster. */
  const [said, setSaid] = useState<string | null>(null)
  const [isFast, setFast] = useState(false)
  const view = known.data
  const first = useReadFirst(view && { ...view, push: null })
  if (known.error) return <ErrorNotice error={known.error} />
  if (!view) return <Waiting isLost={known.isLost} />
  if (view.values !== 'shown') return <p className="text-label">{t('inbox.sight.deleted')}</p>
  return (
    <>
      <div className="text-label">
        <Values value={view.input} fields={view.inputFields} times={times} behind={<RuledRow name={t('chat.card.undo')}><Undo effect={view.effect} /></RuledRow>} />
      </div>
      {view.shows && <div className="text-label"><OpenPage<ComesOfItProps> page={COMES_OF_IT} area={place.area.id} view={view} times={times} onShown={first.onText} /></div>}
      {view.state === 'open' && standsOut(view) && <OpenPage<FarAboveProps> page={FAR_ABOVE} area={place.area.id} view={view} times={times} onShown={first.onFar} />}
      <TrueValues kinds={view.trueValues} />
      {view.takesBack && <p className="text-label">{t('inbox.what.takesBack')}</p>}
      {view.takenBack && <Notice title={t('inbox.takenBack', { who: view.takenBack.person ?? t('inbox.somebody'), at: times.moment(view.takenBack.at) })}>{t('inbox.takenBack.yes')}</Notice>}
      <AddedUp view={view} times={times} />
      <Elsewhere view={view} times={times} />
      <WhoNot view={view} />
      {view.state === 'open' && view.goesAt !== null ? (
        <Later place={place} asked={asked} view={view} goesAt={view.goesAt} times={times} />
      ) : view.state === 'open' && asked.state === 'open' ? first.isRead && <Open place={place} asked={asked} view={view} known={known} sending={sending} say={setSaid} tellFast={() => setFast(true)} deed={deed} times={times} /> : <Over view={view} times={times} />}
      <div role="alert" className="empty:hidden">
        {said && <Notice kind="bad">{said}</Notice>}
      </div>
      {isFast && <OpenPage page={TOO_FAST} area={place.area} isQuiet />}
      <SendingNotice state={sending.state} at={known.at} became={view.decisions.some(({ isMine }) => isMine) ? 'arrived' : view.state === 'open' ? 'nothing' : { late: t('inbox.late') }} />
    </>
  )
}

/** It goes out later. Where it can be stopped is one place, the inbox: the conversation goes on, and this card moves up in it. */
function Later({ place, asked, view, goesAt, times }: CardProps<'approval'> & { view: Approval; goesAt: string }) {
  const { t } = useTexts()
  const now = useNow()
  return (
    <div className="space-y-2 text-label">
      <p className="font-medium">
        <GoesOut at={goesAt} times={times} now={now} />
      </p>
      {view.decisions.map((decision, index) => (
        <div key={index}>
          <DecisionLine decision={decision} fields={view.inputFields} times={times} />
        </div>
      ))}
      <p>{t(view.you.mayStop ? 'inbox.when.mayStop' : 'inbox.when.others')}</p>
      <ToInbox place={place} asked={asked} />
    </div>
  )
}

function Over({ view, times }: { view: Approval; times: Times }) {
  const { t } = useTexts()
  return (
    <div className="space-y-2 text-label">
      {view.decisions.map((decision, index) => (
        <div key={index}>
          <DecisionLine decision={decision} fields={view.inputFields} times={times} />
        </div>
      ))}
      {view.replacedBy !== null ? <p>{t('chat.card.replaced')}</p> : view.state === 'given' && view.endedReason !== null && <Notice kind="bad">{visible(view.endedReason)}</Notice>}
    </div>
  )
}

type Taken = Answer<'approvals.decide'> | 'look'

interface OpenProps extends CardProps<'approval'> {
  view: Approval
  known: Shown<unknown>
  sending: Send
  say(words: string | null): void
  /** They said yes to many in a row without the time to read them. */
  tellFast(): void
  deed: string
}

function Open({ place, asked, view, known, sending: { state, send }, say, tellFast, deed, times }: OpenProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const now = useNow()
  const inbox = inboxIn(place)
  const there = useNowOf(inbox, asked.id)
  const [since] = useState(() => performance.now())
  const meanwhile = useMeanwhile(view)
  const [isNo, setNo] = useState(false)
  const [when, setWhen] = useState<When>(AT_ONCE)
  const [wrongTime, setWrongTime] = useState<TextKey | null>(null)
  const ids = { no: useId(), once: useId() }
  const isOff = isBlocked(state, known.at)
  const params = { area: place.area.id, approval: asked.id }
  /** What of it the person has before their eyes when they press. */
  const changes = there.data?.kind === 'changed' ? JSON.stringify(there.data.changes) : ''

  const tell = (ask: () => Promise<Taken>, done: string, after: number | null = null): Promise<void> => {
    if (!isOff) say(null)
    return send(ask, async (taken) => {
      if (taken === 'look') {
        say(t('chat.card.look'))
        return there.refresh()
      }
      const { outcome, problem } = taken
      if (outcome === 'taken') {
        voice.say(done)
        if (after === null) pace.other()
        else pace.yes(after)
        if (pace.tells()) tellFast()
      } else say(outcome === 'late' ? t('inbox.late') : refusedText(texts, problem))
      await known.refresh()
    })
  }
  const yes = (): void => {
    const read = readWhen(when, view, serverNow(), times.timeZone)
    if ('wrong' in read) return setWrongTime(read.wrong)
    const { goesAt } = read
    const after = performance.now() - since
    void tell(async () => {
      const today = await client('approvals.now', { params }, { timeoutMs: LOOK_MS }).catch(() => null)
      if (today?.kind === 'changed' && JSON.stringify(today.changes) !== changes) return 'look'
      return client('approvals.decide', { params, body: { answer: 'yes', ...meanwhile.body, ...(goesAt !== null && { goesAt }) } })
    }, view.peopleNeeded - view.decisions.length > 1 ? t('inbox.done.firstYes', { deed }) : goesAt !== null ? t('inbox.done.later', { deed, at: times.moment(goesAt) }) : t('inbox.done.yes', { deed }), after)
  }
  const no = (reason: string, wanted: Record<string, unknown> | null): void => void tell(() => client('approvals.decide', { params, body: { answer: 'no', reason, wanted } }), t('inbox.done.no', { deed }))
  const short = view.limits.map((limit) => limitWords(texts, limit)).filter(({ isShort }) => isShort)
  const { you } = view
  return (
    <div className="space-y-3">
      {short.map(({ limit, left }) => (
        <p key={limit} className="text-label font-semibold text-destructive">
          {limit}. {t('inbox.limit.short', { left })}
        </p>
      ))}
      {there.data?.kind === 'changed' && (
        <Notice kind="bad" title={t('inbox.now.changed')}>
          <p>{t('chat.card.changed')}</p>
          {view.seen.map((seen) => (
            <NowOfOne key={seen.receipt} now={there.data} receipt={seen.receipt} fields={seen.fields} times={times} />
          ))}
        </Notice>
      )}
      {you.may ? (
        <>
          {view.latest !== null && (
            <WhenField
              when={when}
              onChange={(next) => {
                setWhen(next)
                setWrongTime(null)
              }}
              view={{ ...view, latest: view.latest }}
              times={times}
              wrong={wrongTime}
            />
          )}
          <HowReal system={view.realSystem} />
          {meanwhile.isNewer && <OpenPage<MeanwhileProps> page={MEANWHILE} isOff={isOff} onRead={meanwhile.read} />}
          <div className="flex flex-wrap items-center gap-3">
            {!meanwhile.isNewer && (
              <Button look="main" disabled={isOff} aria-describedby={ids.once} onClick={yes}>
                {t('chat.card.yes')}
              </Button>
            )}
            <Button disabled={isOff} aria-expanded={isNo} aria-controls={isNo ? ids.no : undefined} onClick={() => setNo(!isNo)}>
              {t('chat.card.no')}
            </Button>
            <p id={ids.once} className="min-w-0 text-label text-secondary">
              {t(when.how === 'now' ? 'chat.card.once' : 'inbox.when.canStop')}
            </p>
          </div>
          {isNo && (
            <div id={ids.no} className="border-t border-subtle pt-3">
              <OpenPage<SayNoProps> page={SAY_NO} view={view} isOff={isOff} onSend={no} />
            </div>
          )}
        </>
      ) : (
        <p className="text-label break-words">{you.why === 'own' || you.why === 'wanted' || you.why === 'kept_out' ? t(`inbox.problem.${you.why}`) : t('chat.card.others', { who: whomInWords(texts, asked) })}{asked.isUnreached && ` ${t('chat.card.unreached')}`}</p>
      )}
      <p className="text-label text-secondary">
        <Until until={asked.until} times={times} now={now} />
      </p>
      <details>
        <summary className="min-h-8 cursor-pointer text-label pointer-coarse:min-h-11">{t('chat.card.more')}</summary>
        <div className="mt-2 space-y-4 text-label">
          {view.ownAllowed && <p className="break-words">{t('inbox.decide.own', { reason: visible(view.ownAllowed) })}</p>}
          <OpenPage<MoreToKnowProps> page={MORE_TO_KNOW} place={place} view={view} there={there} times={times} />
          <ToInbox place={place} asked={asked} />
        </div>
      </details>
    </div>
  )
}
