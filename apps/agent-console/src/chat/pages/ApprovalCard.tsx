/**
 * An approval in the middle of a conversation. Whoever may say yes sees the values that will be used, and decides here; it is the same approval as in the
 * inbox. Everybody else sees who is asked. Before a yes goes out, the business system is asked once more: when something is different
 * from what stands on the card, the person looks at it first.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { COMES_OF_IT } from '../../inbox/comes-of-it.ts'
import { Changes } from '../../inbox/pages/Changes.tsx'
import type { ComesOfItProps } from '../../inbox/pages/ComesOfIt.tsx'
import { FilesBehind } from '../../inbox/pages/FilesBehind.tsx'
import { NowOfAll, NowOfOne, useNowOf } from '../../inbox/pages/Now.tsx'
import { Section, SendingNotice, TrueValues, Until } from '../../inbox/pages/parts.tsx'
import { AllSeen, Undo, WhyAsked } from '../../inbox/pages/Reasons.tsx'
import { DecisionLine } from '../../inbox/pages/Said.tsx'
import { SayNo } from '../../inbox/pages/SayNo.tsx'
import { RuledRow, Values } from '../../inbox/pages/Values.tsx'
import { isBlocked, type Send, useSend } from '../../inbox/use-send.ts'
import { deedOf } from '../../inbox/own-question.ts'
import { limitWords, refusedText, titleOfFiles, type Approval } from '../../inbox/words.ts'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import type { Part } from '../talk.ts'
import { standingOf, whomInWords } from '../words.ts'
import { Card, inboxIn, type TalkPlace } from './Card.tsx'

/** The conversation says at once when something changes. This is for what it does not say, such as a limit that others have used. */
const EVERY_MS = 30_000
/** So long the card waits for the business system before the yes goes out without it. The Runtime looks once more in any case before it does anything. */
const LOOK_MS = 5000

export interface CardProps<Kind extends 'approval' | 'question'> {
  place: TalkPlace
  asked: Part<Kind>
  times: Times
}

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

/** That somebody else decides, and that nobody has to wait for them here. */
export function Asked({ place, asked, times }: CardProps<'approval' | 'question'>) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  if (asked.state !== 'open') return <Said asked={asked} times={times} />
  return (
    <div className="space-y-1 text-label">
      <p className="break-words">{t(asked.kind === 'approval' ? 'chat.card.others' : 'chat.card.others.question', { who: whomInWords(texts, asked) })}</p>
      <p className="text-secondary">
        <Until until={asked.until} times={times} now={now} />
      </p>
      <Said asked={asked} times={times} />
      <ToInbox place={place} asked={asked} />
    </div>
  )
}

/** Who has said yes or no, for whoever sees nothing more of it. */
function Said({ asked, times }: Pick<CardProps<'approval' | 'question'>, 'asked' | 'times'>) {
  const { t } = useTexts()
  const lines = asked.kind === 'approval' ? asked.decisions.map(({ person, answer, at }) => ({ words: t(answer === 'yes' ? 'inbox.said.yes' : 'inbox.said.no', { who: visible(person) }), at })) : asked.answeredBy === null || asked.endedAt === null ? [] : [{ words: t('inbox.question.answered', { who: visible(asked.answeredBy) }), at: asked.endedAt }]
  return lines.map(({ words, at }, index) => (
    <p key={index} className="text-label break-words">
      {words} <span className="text-secondary">{times.moment(at)}</span>
    </p>
  ))
}

function ToInbox({ place, asked }: Pick<CardProps<'approval' | 'question'>, 'place' | 'asked'>) {
  const { t } = useTexts()
  if (asked.you?.sees !== 'shown') return null
  return (
    <p className="text-label">
      <Link to={areaPath(place.area.id, 'inbox', asked.id)} className="underline underline-offset-2">
        {t('chat.card.inbox')}
      </Link>
    </p>
  )
}

/** Reads it again as soon as the conversation has heard something new of it. */
export function useNews(known: Pick<Shown<unknown>, 'refresh'>, asked: unknown): void {
  const news = JSON.stringify(asked)
  const last = useRef(news)
  useEffect(() => {
    if (last.current === news) return
    last.current = news
    void known.refresh()
  }, [news])
}

function Known({ place, asked, tool, deed, times }: CardProps<'approval'> & { deed: string; tool: Part<'tool'> | undefined }) {
  const { t } = useTexts()
  const known = useAnswer('approvals.get', { params: { area: place.area.id, approval: asked.id } }, { every: EVERY_MS })
  // after a yes, a rule or a limit can still refuse it: the approval says why a moment later
  useNews(known, [asked.state, asked.decisions, asked.standIn, tool?.state])
  const sending = useSend(known.refresh)
  /** What the Runtime said to the last answer, when nothing was taken. It stays when somebody else was faster. */
  const [said, setSaid] = useState<string | null>(null)
  const view = known.data
  if (known.error) return <ErrorNotice error={known.error} />
  if (!view) return <Waiting isLost={known.isLost} />
  if (view.values !== 'shown') return <p className="text-label">{t('inbox.sight.deleted')}</p>
  return (
    <>
      <div className="text-label">
        <Values value={view.input} fields={view.inputFields} times={times} behind={<RuledRow name={t('chat.card.undo')}><Undo effect={view.effect} /></RuledRow>} />
      </div>
      {view.shows && <div className="text-label"><OpenPage<ComesOfItProps> page={COMES_OF_IT} area={place.area.id} view={view} times={times} /></div>}
      <TrueValues kinds={view.trueValues} />
      {view.takesBack && <p className="text-label">{t('inbox.what.takesBack')}</p>}
      {view.takenBack && <Notice title={t('inbox.takenBack', { who: view.takenBack.person ?? t('inbox.somebody'), at: times.moment(view.takenBack.at) })}>{t('inbox.takenBack.yes')}</Notice>}
      {view.state === 'open' && asked.state === 'open' ? <Open place={place} asked={asked} view={view} known={known} sending={sending} say={setSaid} deed={deed} times={times} /> : <Over view={view} times={times} />}
      <div role="alert" className="empty:hidden">
        {said && <Notice kind="bad">{said}</Notice>}
      </div>
      <SendingNotice state={sending.state} at={known.at} became={view.decisions.some(({ isMine }) => isMine) ? 'arrived' : view.state === 'open' ? 'nothing' : { late: t('inbox.late') }} />
    </>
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
  deed: string
}

function Open({ place, asked, view, known, sending: { state, send }, say, deed, times }: OpenProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const now = useNow()
  const inbox = inboxIn(place)
  const there = useNowOf(inbox, asked.id)
  const [isNo, setNo] = useState(false)
  const ids = { no: useId(), once: useId() }
  const isOff = isBlocked(state, known.at)
  const params = { area: place.area.id, approval: asked.id }
  /** What of it the person has before their eyes when they press. */
  const changes = there.data?.kind === 'changed' ? JSON.stringify(there.data.changes) : ''

  const tell = (ask: () => Promise<Taken>, done: string): Promise<void> => {
    if (!isOff) say(null)
    return send(ask, async (taken) => {
      if (taken === 'look') {
        say(t('chat.card.look'))
        return there.refresh()
      }
      const { outcome, problem } = taken
      if (outcome === 'taken') voice.say(done)
      else say(outcome === 'late' ? t('inbox.late') : refusedText(texts, problem))
      await known.refresh()
    })
  }
  const yes = (): void =>
    void tell(async () => {
      const today = await client('approvals.now', { params }, { timeoutMs: LOOK_MS }).catch(() => null)
      if (today?.kind === 'changed' && JSON.stringify(today.changes) !== changes) return 'look'
      return client('approvals.decide', { params, body: { answer: 'yes' } })
    }, t(view.peopleNeeded - view.decisions.length > 1 ? 'inbox.done.firstYes' : 'inbox.done.yes', { deed }))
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
          <div className="flex flex-wrap items-center gap-3">
            <Button look="main" disabled={isOff} aria-describedby={ids.once} onClick={yes}>
              {t('chat.card.yes')}
            </Button>
            <Button disabled={isOff} aria-expanded={isNo} aria-controls={isNo ? ids.no : undefined} onClick={() => setNo(!isNo)}>
              {t('chat.card.no')}
            </Button>
            <p id={ids.once} className="min-w-0 text-label text-secondary">
              {t('chat.card.once')}
            </p>
          </div>
          {isNo && (
            <div id={ids.no} className="border-t border-subtle pt-3">
              <SayNo view={view} isOff={isOff} onSend={no} />
            </div>
          )}
        </>
      ) : (
        <p className="text-label break-words">{you.why === 'own' || you.why === 'wanted' ? t(`inbox.problem.${you.why}`) : t('chat.card.others', { who: whomInWords(texts, asked) })}</p>
      )}
      <p className="text-label text-secondary">
        <Until until={asked.until} times={times} now={now} />
      </p>
      <details>
        <summary className="min-h-8 cursor-pointer text-label pointer-coarse:min-h-11">{t('chat.card.more')}</summary>
        <div className="mt-2 space-y-4 text-label">
          {view.ownAllowed && <p className="break-words">{t('inbox.decide.own', { reason: visible(view.ownAllowed) })}</p>}
          <WhyAsked view={view} />
          {view.files.length > 0 && (
            <Section title={titleOfFiles(texts, view.files)}>
              <FilesBehind area={place.area.id} files={view.files} agents={view.names.agents} {...(place.area.features?.includes('files') && { action: view })} />
            </Section>
          )}
          <Section title={t('inbox.data')}>
            {view.seen.length === 0 ? (
              <p className="text-secondary">{t('inbox.data.none')}</p>
            ) : (
              <>
                <NowOfAll now={there} times={times} />
                <AllSeen view={view} times={times} now={there.data} />
              </>
            )}
          </Section>
          <Changes view={view} times={times} />
          <ToInbox place={place} asked={asked} />
        </div>
      </details>
    </div>
  )
}
