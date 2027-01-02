/**
 * People outside the company who were asked too (docs/agents/outside-answers.md): how many of them have to say yes, how far each one is, what they were
 * sent word for word, and for who decides here a new link, or none any more, one more person, and the reminder at once.
 */
import { useId, useRef, useState } from 'react'
import type { FormField } from '@nexgile/agent-spec/answers'
import type { Answer } from '../../api/client.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import type { Tone } from '../../runs/sentence.ts'
import type { Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Question as Sure } from '../../ui/Question.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { isBlocked, useSend } from '../use-send.ts'
import type { Approval } from '../words.ts'
import { AddPerson } from './AddPerson.tsx'
import { Filled } from './Filled.tsx'
import { Section } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'
import { Quote } from './Values.tsx'

export type Outside = Approval['outside'][number]
export type OutsideRule = NonNullable<Approval['outsideRule']>
type Why = NonNullable<Answer<'outside_people.renew'>['why']>
const TONES: Record<Outside['state'], Tone> = { asked: 'waiting', answered: 'good', not_needed: 'plain', taken_back: 'plain', over: 'plain', closed: 'bad', not_delivered: 'bad', not_allowed: 'bad' }

const SUMMARY = 'min-h-6 cursor-pointer text-label text-secondary pointer-coarse:min-h-11'

export interface AskedOutsideProps {
  area: string
  /** What they are asked about. */
  about: { about: 'approval' | 'question'; id: string }
  outside: Approval['outside']
  rule: Approval['outsideRule']
  /** Of the form of a question. */
  fields?: readonly FormField[]
  times: Times
  at: number | null
  refresh(): Promise<void>
}

export function AskedOutside({ outside, rule, ...rest }: AskedOutsideProps) {
  const { t } = useTexts()
  if (outside.length === 0 || rule === null) return null
  const isOfSeveral = rule.enough !== null
  return (
    <Section title={t(isOfSeveral ? 'inbox.outside.who' : 'inbox.outside')}>
      {isOfSeveral ? <Rule rule={rule} /> : <p className="mb-2 text-label text-secondary">{t('inbox.outside.more')}</p>}
      <div className="rounded-lg border bg-paper">
        <ul className="divide-y divide-subtle">
          {outside.map((one) => (
            <One key={one.id} one={one} others={outside} rule={rule} {...rest} />
          ))}
        </ul>
        <Foot rule={rule} others={outside} {...rest} />
      </div>
    </Section>
  )
}

/** How many have to say yes, and how it stands. */
function Rule({ rule: { enough, stands, missing, yes, no, groups, isShort } }: { rule: OutsideRule }) {
  const { t, language } = useTexts()
  const left = groups.filter(({ is }) => is === 'open').map(({ name }) => visible(name))
  return (
    <div className="mb-2 space-y-1">
      <p>
        <span className="text-label text-secondary">{t('inbox.outside.rule')} </span>
        {typeof enough === 'number' ? t('inbox.outside.rule.count', { count: enough }) : t(`inbox.outside.rule.${enough!}`)}
      </p>
      <p className="text-label">
        {t('inbox.outside.said', { yes, no })}{' '}
        {stands === 'open'
          ? enough === 'each_group' ? t('inbox.outside.missing.groups', { groups: new Intl.ListFormat(language).format(left) }) : t('inbox.outside.missing', { count: missing })
          : t(`inbox.outside.stands.${stands}`)}
      </p>
      {isShort && <Notice>{t('inbox.outside.short')}</Notice>}
    </div>
  )
}

/** One more person, and the one reminder of everybody at once. */
function Foot({ area, about, rule, others, at, refresh }: Pick<AskedOutsideProps, 'area' | 'about' | 'at' | 'refresh'> & { rule: OutsideRule; others: readonly Outside[] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { state: sending, send } = useSend(refresh)
  const [heard, setHeard] = useState<number | null>(null)
  const words = useRef<HTMLParagraphElement>(null)
  const focusOn = useFocusAfterDrawing()
  const { people, most, remindMs, endMs, mayAdd, mayRemind } = rule
  const [remind, end] = [remindMs, endMs].map((ms) => (ms === null ? null : lengthIn(language, ms)))
  const when = remind && end ? t('inbox.outside.times', { remind, end }) : remind ? t('inbox.outside.times.remind', { remind }) : end ? t('inbox.outside.times.end', { end }) : t('inbox.outside.times.usual')
  return (
    <div className="space-y-2 border-t border-subtle px-4 py-3">
      <p ref={words} tabIndex={-1} className="text-label text-secondary">
        {t('inbox.outside.people', { count: people, most })} {when}
      </p>
      {(mayAdd || mayRemind) && (
        <div className="flex flex-wrap gap-3">
          {mayAdd && <AddPerson area={area} about={about} rule={rule} others={others} at={at} refresh={refresh} />}
          <Lingers isShown={mayRemind}>
            <Button
              disabled={isBlocked(sending, at)}
              onClick={() => {
                setHeard(null)
                void send(
                  () => client('outside_people.remind', { params: { area, ...about } }),
                  async (result) => {
                    setHeard(result.people)
                    await refresh()
                    // the button goes away with it
                    focusOn(() => words.current)
                  },
                )
              }}
            >
              {t('inbox.outside.remind')}
            </Button>
          </Lingers>
        </div>
      )}
      <Said when={heard} isAnswer className="empty:hidden">
        {heard !== null && <Notice kind={heard > 0 ? 'good' : 'bad'}>{heard > 0 ? t('inbox.outside.done.reminded', { count: heard }) : t('inbox.late')}</Notice>}
      </Said>
      <SendingNotice state={sending} at={at} sent="other" became={mayRemind ? 'nothing' : 'arrived'} arrived={t('inbox.outside.done.reminded_all')} />
    </div>
  )
}

/** `2 days`, `36 hours`, `90 minutes`: in the largest unit in which it is whole. */
function lengthIn(language: string, ms: number): string {
  const [size, unit] = ([[86_400_000, 'day'], [3_600_000, 'hour'], [60_000, 'minute']] as const).find(([size]) => ms % size === 0) ?? [60_000, 'minute']
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.round(ms / size))
}

function One({ area, about, one, others, rule, fields = [], times, at, refresh }: Omit<AskedOutsideProps, 'outside' | 'rule'> & { one: Outside; others: readonly Outside[]; rule: OutsideRule }) {
  const { t } = useTexts()
  const title = useId()
  const { client } = useConsole()
  const { state: sending, send } = useSend(refresh)
  const [isAsked, setAsked] = useState(false)
  const wasAsked = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** What was sent last, and for which link: after a lost answer, the next look at the page says whether it was done. */
  const [last, setLast] = useState<{ deed: 'renew' | 'take_back'; link: number } | null>(null)
  const [heard, setHeard] = useState<{ kind: 'renewed' | 'taken_back' | 'late' } | { kind: 'not_asked'; why: Why } | null>(null)
  const { id, name, address, state, why, until, link } = one
  const input = { params: { area, invitation: id }, body: { link } }
  const instead = one.insteadOf === null ? undefined : others.find((other) => other.id === one.insteadOf)
  const isOff = isBlocked(sending, at)
  const renew = (): Promise<void> => {
    setHeard(null)
    setLast({ deed: 'renew', link })
    return send(
      () => client('outside_people.renew', input),
      async (result) => {
        setHeard(result.outcome === 'not_asked' ? { kind: 'not_asked', why: result.why! } : { kind: result.outcome === 'done' ? 'renewed' : 'late' })
        await refresh()
      },
    )
  }
  const takeBack = (): Promise<void> => {
    setHeard(null)
    setLast({ deed: 'take_back', link })
    return send(
      () => client('outside_people.take_back', input),
      async ({ outcome }) => {
        setAsked(false)
        setHeard({ kind: outcome === 'done' ? 'taken_back' : 'late' })
        await refresh()
        focusOn(() => heading.current)
      },
    )
  }
  const became = last !== null && (last.deed === 'renew' ? link > last.link : state !== 'asked') ? 'arrived' : 'nothing'
  // what can be done about somebody who was not reached stays where it is after it was done, with the focus
  const wasLost = useRef(false)
  if (TONES[state] === 'bad') wasLost.current = true
  const isLost = wasLost.current
  const steps = (
    <>
      <Steps one={one} times={times} />
      {state === 'asked' && <p className="text-label text-secondary">{t('inbox.outside.until', { at: times.moment(until) })}</p>}
    </>
  )
  const words = (
    <>
      <p className="mt-1 text-label font-semibold break-words">{visible(one.subject)}</p>
      <Quote text={one.text} />
      {one.facts.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label">
          {one.facts.map(({ label, value }, index) => (
            <div key={index} className="contents">
              <dt className="text-secondary">{visible(label)}</dt>
              <dd className="break-words">{visible(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {one.page !== one.text && (
        <>
          <p className="mt-2 text-label text-secondary">{t('inbox.outside.page')}</p>
          <Quote text={one.page} />
        </>
      )}
    </>
  )
  const deeds = (
    <>
      <Lingers isShown={isAsked}>
        <Sure text={t(rule.enough === null ? 'inbox.outside.takeBack.sure' : 'inbox.outside.takeBack.sureOfSeveral', { who: visible(name ?? address) })} sure={t('inbox.outside.takeBack.now')} isSending={isOff} onSure={() => void takeBack()} onBack={() => setAsked(false)} />
      </Lingers>
      {(one.mayRenew || one.mayTakeBack || one.mayReplace) && (
        <div className={isAsked ? 'contents' : 'flex flex-wrap gap-3'}>
          {one.mayRenew && !isAsked && (
            <Button disabled={isOff} aria-label={t('inbox.outside.renew.of', { who: visible(name ?? address) })} onClick={() => void renew()}>
              {t('inbox.outside.renew')}
            </Button>
          )}
          {one.mayReplace && !isAsked && <AddPerson area={area} about={about} rule={rule} others={others} at={at} refresh={refresh} instead={one} />}
          <Lingers isShown={one.mayTakeBack && !isAsked}>
            <Button
              autoFocus={wasAsked.current}
              disabled={isOff}
              aria-label={t('inbox.outside.takeBack.of', { who: visible(name ?? address) })}
              onClick={() => {
                wasAsked.current = true
                setAsked(true)
              }}
            >
              {t('inbox.outside.takeBack')}
            </Button>
          </Lingers>
        </div>
      )}
    </>
  )
  return (
    <li className="space-y-2 px-4 py-3">
      {/* with groups the rows are a table: the groups stand below each other, and so do the states */}
      <div className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 ${others.some(({ group }) => group !== null) ? 'sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_12rem]' : ''}`}>
        <h3 ref={heading} id={title} tabIndex={-1} className="min-w-0 font-semibold break-words">
          {name && <>{visible(name)} </>}
          <span className={name ? 'font-normal text-secondary' : ''}>{visible(address)}</span>
        </h3>
        {one.group !== null && <p className="text-label break-words text-secondary">{visible(one.group)}</p>}
        <p className="inline-flex items-baseline gap-2 text-label sm:col-start-3">
          <Dot tone={one.said === 'no' ? 'bad' : TONES[state]} />
          {t(state === 'answered' && one.said !== null ? `inbox.outside.said.${one.said}` : state === 'asked' && one.remindedAt !== null ? 'inbox.outside.reminded' : `inbox.outside.${state}`)}
        </p>
      </div>
      {why && <p className="text-label break-words">{t(why === 'twice' && rule.enough !== null ? 'inbox.outside.twice' : `outside.why.${why}`)}</p>}
      {instead && <p className="text-label break-words text-secondary">{t('inbox.outside.instead', { who: visible(instead.name ?? instead.address) })}</p>}
      {one.addedBy !== null && <p className="text-label break-words text-secondary">{t('inbox.outside.addedBy', { who: visible(one.addedBy) })}</p>}
      {one.reason !== null && <Quote text={one.reason} />}
      {one.answer !== null && <Filled answer={one.answer} fields={fields} times={times} />}
      {rule.enough === null ? (
        <>
          {steps}
          <details>
            <summary aria-describedby={title} className={SUMMARY}>{t('inbox.outside.words')}</summary>
            {words}
          </details>
          {deeds}
        </>
      ) : (
        // of twenty people each has one line, and the rest behind it. What went wrong shows what can be done
        <>
          <details>
            <summary aria-describedby={title} className={SUMMARY}>{t('inbox.outside.steps')}</summary>
            <div className="mt-2 space-y-2">
              {steps}
              <div>{words}</div>
              {!isLost && deeds}
            </div>
          </details>
          {isLost && deeds}
        </>
      )}
      <Said when={heard} isAnswer className="empty:hidden">
        {heard && <Notice kind={heard.kind === 'renewed' || heard.kind === 'taken_back' ? 'good' : 'bad'}>{heard.kind === 'not_asked' ? t(`outside.why.${heard.why}`) : t(heard.kind === 'late' ? 'inbox.late' : `inbox.outside.done.${heard.kind}`)}</Notice>}
      </Said>
      <SendingNotice state={sending} at={at} sent="other" became={became} arrived={t(`inbox.outside.done.${last?.deed === 'renew' ? 'renewed' : 'taken_back'}`)} />
    </li>
  )
}

/** `28 Dec, 10:02 sent · 10:31 opened with a code · 10:33 answered`, each on a line of its own where there is little room. */
function Steps({ one: { mails, openedAt, endedAt, endedBy, state }, times }: { one: Outside; times: Times }) {
  const { t } = useTexts()
  const steps = [
    ...mails.map(({ kind, createdAt, endedAt: sentAt, result }) => ({ at: sentAt ?? createdAt, text: t(result === 'sent' ? `inbox.outside.mail.${kind}` : `inbox.outside.mail.is.${result ?? 'coming'}`) })),
    ...(openedAt ? [{ at: openedAt, text: t('inbox.outside.opened') }] : []),
    ...(endedAt && state !== 'not_allowed' ? [{ at: endedAt, text: endedBy ? t('inbox.outside.takenBack.by', { who: visible(endedBy) }) : t(`inbox.outside.${state}`) }] : []),
  ].toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (steps.length === 0) return null
  return (
    <ul className="space-y-0.5 text-label">
      {steps.map(({ at, text }, index) => (
        <li key={index} className="break-words">
          <time dateTime={at} className="text-secondary">
            {times.moment(at)}
          </time>{' '}
          {text}
        </li>
      ))}
    </ul>
  )
}
