/** A budget at its end: what waits, since when it goes on by itself, and more of it for the time that runs now. For good, the budget itself is changed. */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { SendingNotice } from '../../inbox/pages/parts.tsx'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { amountProblem } from '../form.ts'
import { amountIn, type Budget, limitIn, nameOf, type Part, partsOf, readAmount, stoppedParts, stopSentences, subjectName, waitingIn } from '../words.ts'

/** What was sent, to find it again when no answer came. */
export interface Sent {
  budget: Budget
  subject: string
  amount: string
  reason: string
  /** The ids of what was given before. */
  before: ReadonlySet<string>
}

/** `reason` of the answer (docs/agents/budgets.md). */
const REFUSED: Readonly<Record<string, TextKey>> = { over: 'budgets.give.over', changed: 'budgets.give.changed', locked: 'budgets.give.locked', two_people: 'budgets.give.two', no_such_budget: 'budgets.give.gone', no_such_subject: 'budgets.give.gone', of_unit: 'budgets.give.unit' }

export const givenIds = (budget: Budget): Set<string> => new Set(partsOf(budget).flatMap(({ given }) => given.map(({ id }) => id)))

export interface GiveMoreProps {
  area: { id: string; name: string }
  budget: Budget
  timeZone: string
  mayGive: boolean
  /** Somebody asked for it at this row: whose part, and that the field gets the focus. Null: the card came by itself. */
  picked: { subject: string } | null
  at: number | null
  refresh(): Promise<void>
  /** Before it is sent, and null when the answer said no. */
  onSend(sent: Sent | null): void
  onGiven(sent: Sent): void
}

export function GiveMore({ area, budget, timeZone, mayGive, picked, at, refresh, onSend, onGiven }: GiveMoreProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const parts = stoppedParts(budget)
  const waiting = waitingIn(budget)
  return (
    <section aria-labelledby={id} data-budget={budget.id} data-tour-at="at-end" className="rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold break-words">
        {titleOf(texts, budget, parts, area.name)}
      </h2>
      <p className="mt-1 text-label">{parts.length > 0 ? stopSentences(texts, budget, parts, timeZone, mayGive).join(' ') : <UsedOf budget={budget} part={partsOf(budget)[0] ?? null} />}</p>
      {parts.length === 1 && (
        <p className="mt-1 text-label text-secondary">
          <UsedOf budget={budget} part={parts[0]!} />
        </p>
      )}
      {waiting > 0 && (
        <p className="mt-1 text-label">
          <Link to={`${areaPath(area.id, 'runs')}?state=queued`} className="underline underline-offset-2">
            {t('budgets.toRuns')}
          </Link>
        </p>
      )}
      {mayGive && (budget.locked || budget.twoPeople ? <p className="mt-3 text-label text-secondary">{t(budget.for === 'unit' ? 'budgets.give.unit' : budget.locked ? 'budgets.give.locked' : 'budgets.give.two')}</p> : <GiveForm area={area.id} budget={budget} parts={parts} picked={picked} at={at} refresh={refresh} onSend={onSend} onGiven={onGiven} />)}
      <p className="mt-3 text-label text-secondary">{t('budgets.goesOn')}</p>
    </section>
  )
}

function titleOf(texts: ReturnType<typeof useTexts>, budget: Budget, parts: readonly Part[], area: string): string {
  const { t } = texts
  const [part] = parts
  const name = nameOf(texts, budget, area)
  if (!part) return t('budgets.give.title', { name })
  if (part.subject === null) return t(part.isFull ? 'budgets.card.full' : 'budgets.card.held', { name })
  if (parts.length > 1) return t(budget.for === 'person' ? 'budgets.card.people' : 'budgets.card.keys', { count: parts.length })
  return t(part.isFull ? 'budgets.card.full' : 'budgets.card.held', { name: subjectName(texts, part) })
}

/** `USD 20.00 of USD 20.00 a day are used.` */
function UsedOf({ budget, part }: { budget: Budget; part: Part | null }) {
  const texts = useTexts()
  if (part === null) return texts.t('budgets.nobody')
  return texts.t('budgets.usedOf', { used: amountIn(texts, budget.what, part.used), limit: limitIn(texts, budget, part.limit) })
}

function GiveForm({ area, budget, parts, picked, at, refresh, onSend, onGiven }: Pick<GiveMoreProps, 'budget' | 'picked' | 'at' | 'refresh' | 'onSend' | 'onGiven'> & { area: string; parts: readonly Part[] }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const nameOfRequest = useMemo(namesOfRequests, [])
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [written, setWritten] = useState({ amount: '', reason: '' })
  const [wrong, setWrong] = useState<{ amount: string | null; reason: string | null }>({ amount: null, reason: null })
  const [subject, setSubject] = useState(picked?.subject ?? parts[0]?.subject?.id ?? '')
  const focusAmount = (): void => focusOn(() => form.current?.querySelector<HTMLElement>('[data-field=amount] input'))
  useEffect(() => {
    if (picked === null) return
    setSubject(picked.subject)
    focusAmount()
  }, [picked])
  const all = partsOf(budget)
  const part = budget.each === null ? all[0] : all.find((one) => one.subject?.id === subject)
  const limit = part?.limit ?? budget.each?.limit ?? budget.limit
  const refusal = state.kind === 'error' ? state.error : null
  /** The limit that was on the page when it was sent. As long as it stands there, the page has not heard yet what somebody else made of it. */
  const seen = useRef<string | null>(null)
  const isOff = isBlocked(state, at)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (isOff) return
    const read = readAmount(budget.what, written.amount)
    const reason = written.reason.trim()
    const problems = { amount: read.ok ? null : t(amountProblem(budget.what, read.problem)), reason: reason === '' ? t('reason.missing') : null }
    setWrong(problems)
    if (!read.ok) return focusAmount()
    if (reason === '') return focusOn(() => form.current?.querySelector<HTMLElement>('[data-field=reason] textarea'))
    const body = { ...(subject !== '' && { subject }), amount: read.amount, reason, limit, until: budget.end }
    seen.current = limit
    const sent: Sent = { budget, subject, amount: read.amount, reason, before: givenIds(budget) }
    void send(
      async () => {
        onSend(sent)
        try {
          return await client('budgets.give', { params: { area, budget: budget.id }, body }, { idempotencyKey: nameOfRequest(body) })
        } catch (error) {
          if (error instanceof ApiError) onSend(null)
          throw error
        }
      },
      async () => {
        setWritten({ amount: '', reason: '' })
        onGiven(sent)
        await refresh()
      },
    )
  }
  const word = refusal?.reason != null && Object.hasOwn(REFUSED, refusal.reason) ? REFUSED[refusal.reason]! : null
  const isOld = refusal?.reason === 'changed' && seen.current === limit
  // the Runtime has a rule for amounts that the page does not know
  const amountWrong = wrong.amount ?? (refusal?.fields.some(({ field }) => field === 'amount') ? t(amountProblem(budget.what, 'wrong')) : null)
  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-3 space-y-3">
      {budget.each !== null && (
        <Field field="subject" label={t('budgets.give.whose')} error={null}>
          {(shared) => (
            <select {...shared} value={subject} onChange={(event) => setSubject(event.target.value)}>
              {all.map((one) => (
                <option key={one.subject!.id} value={one.subject!.id}>
                  {one.waiting > 0 ? t('budgets.give.whose.waits', { name: subjectName(texts, one), waits: t('budgets.waiting', { count: one.waiting }) }) : subjectName(texts, one)}
                </option>
              ))}
              <option value="">{t(`budgets.give.all.${budget.for as 'person' | 'access_key'}`)}</option>
            </select>
          )}
        </Field>
      )}
      <Field field="amount" label={t('budgets.give')} hint={t('budgets.give.hint', { unit: t(`budgets.unit.${budget.what}`), only: t(`budgets.only.${budget.per}`) })} error={amountWrong}>
        {(shared) => <input {...shared} inputMode={budget.what === 'money' ? 'decimal' : 'numeric'} autoComplete="off" maxLength={20} value={written.amount} onChange={(event) => setWritten({ ...written, amount: event.target.value })} />}
      </Field>
      <Field field="reason" label={t('budgets.give.why')} error={wrong.reason}>
        {(shared) => <textarea {...shared} rows={2} maxLength={2000} value={written.reason} onChange={(event) => setWritten({ ...written, reason: event.target.value })} />}
      </Field>
      <Button type="submit" look="main" disabled={isOff}>
        {t('budgets.give.now')}
      </Button>
      {word !== null || refusal?.fields.some(({ field }) => field === 'amount') ? (
        <div role="alert" className="empty:hidden">
          {word !== null && !isOld && <Notice kind="bad">{t(word, { limit: limitIn(texts, budget, limit) })}</Notice>}
        </div>
      ) : (
        <SendingNotice state={state} at={at} sent="other" became="nothing" />
      )}
    </form>
  )
}
