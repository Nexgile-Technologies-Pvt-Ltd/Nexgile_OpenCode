/**
 * The decision: yes, no with a reason, a question first, or the stand-in. It stands at the end of the page and says once more what happens and
 * that it cannot be taken back, so that whoever listens to the page has heard both before a button.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import type { Answer } from '../../api/client.ts'
import type { Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { decimalIn } from '../money.ts'
import { meaningOf, nameOf } from '../rows.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { deedOf, problemText, roleName, type Approval } from '../words.ts'
import { Undo } from './ApprovalPage.tsx'
import { Section, SendingNotice, type InboxPlace } from './parts.tsx'
import { Together } from './Together.tsx'

type Outcome = Answer<'approvals.decide'>
type Panel = 'no' | 'ask' | 'hand'
/** What was sent last. `before`: the questions that were there. By this the page finds it again when the answer gets lost. */
interface Sent {
  what: 'answer' | 'question' | 'hand'
  before: readonly string[]
}

export interface DecideProps {
  place: InboxPlace
  view: Approval
  /** When `view` came. */
  at: number | null
  refresh(): Promise<void>
  times: Times
}

export function Decide({ place, view, at, refresh, times }: DecideProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const [panel, setPanel] = useState<Panel | null>(null)
  /** What the Runtime said to the last answer, when nothing was taken. */
  const [said, setSaid] = useState<string | null>(null)
  const [isAsked, setAsked] = useState(false)
  const [sent, setSent] = useState<Sent>({ what: 'answer', before: [] })
  const ids = { about: useId(), panel: useId() }
  const params = { area: place.area.id, approval: view.id }
  const deed = deedOf(texts, view)
  const isOff = isBlocked(state, at)
  const isThere = {
    answer: view.decisions.some(({ isMine }) => isMine),
    question: view.questions.some((one) => one.askedBy === place.me.name && !sent.before.includes(one.id)),
    hand: view.handedOverBy === place.me.name,
  }[sent.what]
  const hasArrived = state.kind === 'unsure' && isHeard(at, state.since) && isThere
  useEffect(() => {
    if (hasArrived) setPanel(null)
  }, [hasArrived])

  /** Sends it, and shows what holds now. Then `taken` goes on. */
  const tell = (what: Sent['what'], ask: () => Promise<Outcome>, taken: (answer: Outcome) => Promise<void> | void): Promise<void> => {
    // the first request counts: another click sends nothing, and nothing else may stand here then
    if (!isOff) {
      setSent({ what, before: view.questions.map(({ id }) => id) })
      setSaid(null)
      setAsked(false)
    }
    return send(ask, async (answer) => {
      setSaid(answer.outcome === 'late' ? t('inbox.late') : answer.problem ? problemOf(answer.problem) : null)
      if (answer.outcome === 'taken') {
        setPanel(null)
        await taken(answer)
      }
      await refresh()
    })
  }
  const problemOf = ({ code, message }: NonNullable<Outcome['problem']>): string => (code === 'stopped' ? `${problemText(texts, code)} ${visible(message)}` : problemText(texts, code))

  const yes = (): void =>
    void tell(
      'answer',
      () => client('approvals.decide', { params, body: { answer: 'yes' } }),
      ({ approval }) => place.goOn(t(approval.state === 'open' ? 'inbox.done.firstYes' : 'inbox.done.yes', { deed }), [view.id]),
    )
  const no = (reason: string, wanted: Record<string, unknown> | null): void => void tell('answer', () => client('approvals.decide', { params, body: { answer: 'no', reason, wanted } }), () => place.goOn(t('inbox.done.no', { deed }), [view.id]))
  const askBack = (question: string): void => void tell('question', () => client('approvals.ask_back', { params, body: { question } }), () => setAsked(true))
  const handedOver = t('inbox.done.hand', { deed, role: roleName(texts, view.standIn ?? '') })
  const handOver = (): void => void tell('hand', () => client('approvals.hand_over', { params }), () => place.goOn(handedOver, [view.id]))

  const notices = (
    <>
      <Said className="empty:hidden">{isAsked && <Notice kind="good">{t('inbox.done.asked')}</Notice>}</Said>
      <div role="alert" className="empty:hidden">
        {said && <Notice kind="bad">{said}</Notice>}
      </div>
      <SendingNotice
        state={state}
        at={at}
        sent={sent.what === 'answer' ? 'answer' : 'other'}
        became={isThere ? 'arrived' : view.state === 'open' ? 'nothing' : { late: t('inbox.late') }}
        arrived={{ answer: undefined, question: t('inbox.done.asked'), hand: handedOver }[sent.what]}
      />
    </>
  )
  const opener = (of: Panel): ReactNode => (
    <Button aria-expanded={panel === of} aria-controls={panel === of ? ids.panel : undefined} disabled={isOff} onClick={() => setPanel(panel === of ? null : of)}>
      {t(`inbox.open.${of}`)}
    </Button>
  )
  const { you } = view
  // it stays when this one is decided with the others, because it says what became of each
  const together = view.together !== null && <Together place={place} view={view} reason={view.together} isOpen={view.state === 'open' && you.may} times={times} />
  if (view.state !== 'open')
    return (
      <>
        {notices}
        {together}
      </>
    )
  const canHand = you.mayHandOver && view.standIn !== null
  const yeses = view.decisions.filter(({ answer }) => answer === 'yes').length
  return (
    <>
      <Section title={t('inbox.decide')}>
        <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
          <div id={ids.about} className="space-y-1">
            <p className="font-medium break-words">{deed}</p>
            <Undo effect={view.effect} />
            {you.may && <p className="text-label">{t('inbox.decide.forGood')}</p>}
          </div>
          {you.why !== null && you.why !== 'closed' && <Notice>{t(`inbox.problem.${you.why}`)}</Notice>}
          {you.asStandIn && you.may && <p className="text-label break-words">{t('inbox.decide.standIn', { role: roleName(texts, view.role) })}</p>}
          {view.peopleNeeded > 1 && <p className="text-label">{t('inbox.decide.people', { needed: view.peopleNeeded, have: yeses })}</p>}
          {you.may && view.ownAllowed && view.run.startedBy.id === place.me.id && <p className="text-label break-words">{t('inbox.decide.own', { reason: visible(view.ownAllowed) })}</p>}
          <div className="flex flex-wrap gap-3">
            {you.may && (
              <Button look={view.effect === 'final' ? 'danger' : 'main'} disabled={isOff} aria-describedby={ids.about} onClick={yes} className="max-w-full text-left break-words">
                {deed}
              </Button>
            )}
            {you.may && opener('no')}
            {you.mayAskBack && opener('ask')}
            {canHand && opener('hand')}
          </div>
          {panel && (
            <div id={ids.panel} className="border-t border-subtle pt-3">
              {panel === 'no' && <SayNo view={view} isOff={isOff} onSend={no} />}
              {panel === 'ask' && <AskBack isOff={isOff} onSend={askBack} endsAt={times.moment(view.endsAt)} />}
              {panel === 'hand' && (
                <div className="space-y-3">
                  <p className="text-label break-words">{t('inbox.hand.more', { role: roleName(texts, view.standIn!), at: times.moment(view.endsAt) })}</p>
                  <Button disabled={isOff} onClick={handOver}>
                    {t('inbox.hand.send', { role: roleName(texts, view.standIn!) })}
                  </Button>
                </div>
              )}
            </div>
          )}
          {notices}
        </div>
      </Section>
      {together}
    </>
  )
}

/** A field for some sentences, which has to be filled in. */
export function Sentences({ label, hint, name, error }: { label: string; hint?: ReactNode; name: string; error: string | null }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
          {hint}
        </p>
      )}
      <textarea id={id} name={name} rows={3} aria-invalid={error !== null} aria-describedby={`${hint ? `${id}-hint` : ''} ${error ? `${id}-error` : ''}`.trim() || undefined} className={`${FIELD} py-1`} />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** The text of a field of the form that was sent. Without one, the field gets the focus and its error. */
export function useNeeded(name: string): { error: boolean; read(event: FormEvent<HTMLFormElement>): string | null } {
  const [error, setError] = useState(false)
  return {
    error,
    read(event) {
      event.preventDefault()
      const field = event.currentTarget.elements.namedItem(name) as HTMLTextAreaElement
      const text = field.value.trim()
      setError(text === '')
      if (text !== '') return text
      field.focus()
      return null
    },
  }
}

const isScalar = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value)

export function SayNo({ view, isOff, onSend }: { view: Approval; isOff: boolean; onSend(reason: string, wanted: Record<string, unknown> | null): void }) {
  const { t, language } = useTexts()
  const reason = useNeeded('reason')
  const [bad, setBad] = useState<{ name: string; isUnclear: boolean } | null>(null)
  const written = useRef<Record<string, unknown>>({})
  const fields = Object.entries(view.input).filter(([, value]) => isScalar(value))
  const isDecimal = (name: string): boolean => typeof view.input[name] === 'string' && meaningOf([name], view.inputFields)?.format === 'decimal'
  /** An amount stands in its field as the page above has it. */
  const shownOf = (name: string): unknown => (isDecimal(name) ? decimalIn(language, view.input[name] as string) : view.input[name])
  const send = (event: FormEvent<HTMLFormElement>): void => {
    const text = reason.read(event)
    const changed = Object.entries(written.current).filter(([name, value]) => value !== shownOf(name)).map(([name, value]) => [name, isDecimal(name) ? decimalOf(String(value).trim()) : value] as const)
    const wrong = changed.flatMap(([name, value]) => {
      const isUnclearHere = isDecimal(name) && isUnclear(String(value))
      return isUnclearHere || (typeof value === 'number' && !Number.isFinite(value)) || (isDecimal(name) && !/^-?\d+(?:\.\d+)?$/.test(String(value))) ? [{ name, isUnclear: isUnclearHere }] : []
    })[0] ?? null
    setBad(wrong)
    if (text !== null && wrong === null) onSend(text, changed.length === 0 ? null : { ...view.input, ...Object.fromEntries(changed) })
  }
  return (
    <form onSubmit={send} className="space-y-3">
      <Sentences name="reason" label={t('inbox.no.reason')} hint={t('inbox.no.reason.more')} error={reason.error ? t('inbox.problem.reason_missing') : null} />
      {fields.length > 0 && (
        <details>
          <summary className="min-h-8 cursor-pointer text-label pointer-coarse:min-h-11">{t('inbox.no.wanted')}</summary>
          <p className="mb-2 text-label text-secondary">{t('inbox.no.wanted.more')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([name]) => (
              <label key={name} className="min-w-0 text-label">
                <span className="mb-1 block break-words text-secondary">{visible(nameOf([name], view.inputFields))}</span>
                <Wanted value={shownOf(name) as string | number | boolean} isBad={bad?.name === name} onChange={(next) => (written.current[name] = next)} />
              </label>
            ))}
          </div>
          {bad && <p className="mt-1 text-label font-medium text-destructive">{bad.isUnclear ? `${visible(nameOf([bad.name], view.inputFields))}: ${t('inbox.field.unclear')}` : t('inbox.no.wanted.number', { field: visible(nameOf([bad.name], view.inputFields)) })}</p>}
        </details>
      )}
      <Button type="submit" disabled={isOff}>
        {t('inbox.no.send')}
      </Button>
    </form>
  )
}

/** A value of the same kind as the one that is there. */
function Wanted({ value, isBad, onChange }: { value: string | number | boolean; isBad: boolean; onChange(value: string | number | boolean): void }) {
  const { t } = useTexts()
  if (typeof value === 'boolean')
    return (
      <select defaultValue={String(value)} onChange={(event) => onChange(event.target.value === 'true')} className={FIELD}>
        <option value="true">{t('runs.yes')}</option>
        <option value="false">{t('runs.no')}</option>
      </select>
    )
  if (typeof value === 'number') return <input inputMode="decimal" defaultValue={String(value)} aria-invalid={isBad} onChange={(event) => onChange(event.target.value.trim() === '' ? Number.NaN : Number(event.target.value))} className={FIELD} />
  return /\n/.test(value) || value.length > 80 ? <textarea rows={3} defaultValue={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} py-1`} /> : <input defaultValue={value} aria-invalid={isBad} onChange={(event) => onChange(event.target.value)} className={FIELD} />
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
