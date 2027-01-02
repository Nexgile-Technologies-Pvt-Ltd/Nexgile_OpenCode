/** One settled case (EVL-4): what went in, what people decided, what the rule says today, and who was right. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { StudioSetTests, StudioTestCase } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { isGroup, isText, isTyped, keepUnsent, unsentOf } from '../unsent'
import { decidedBy } from '../row-words'
import { dayWords } from '../words'
import { FIELD, LABEL, Refused, SUMMARY, ValueField, Values } from './parts'
import { testsProblem } from './problems'
import { LastTests } from './WithRelease'
import { asTyped, decisionWords, fromPlaces, placesIn, typedValue, type Field, type Fields } from './values'

interface CaseCardProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  one: StudioTestCase
  number: number
  fields: { input: readonly Field[]; decision: readonly Field[] }
  kind: StudioSetTests['kind']
  mayDecide: boolean
  onChanged(one: StudioTestCase, words: string): void
  /** Somebody else was faster: the page shows what is true now. */
  onOutdated(focus: TakeFocus): void
}

export function CaseCard({ client, params, one, number, fields, kind, mayDecide, onChanged, onOutdated }: CaseCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const place = `tests.case.${one.id}`
  // who wrote something about a decided case and did not send it, goes on with it
  const [isDeciding, setDeciding] = useState(() => one.state === 'open' || (mayDecide && unsentAbout(place, one) !== null))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { now } = one
  const press = usePress(testsProblem)
  const once = useOnce()
  const lock = async () => {
    const pressed = press()
    setBusy(true)
    setError(null)
    try {
      await once(['lock', !one.locked], (idempotencyKey) => client.call('studio.tests.lock', { params, body: { cases: [one.id], locked: !one.locked } }, { idempotencyKey }))
      onChanged({ ...one, locked: !one.locked, revision: one.revision + 1 }, t(one.locked ? 'studio.tests.done.oneOpened' : 'studio.tests.done.oneLocked'))
    } catch (caught) {
      setError(caught)
      pressed.failed(caught)
    }
    setBusy(false)
  }
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:p-4" data-case={one.id} data-case-state={one.state} data-case-locked={one.locked || undefined}>
      <h4 ref={heading} tabIndex={-1} id={`${id}-title`} className="flex min-w-0 flex-wrap items-center gap-x-2 font-semibold outline-none">
        {one.day ? t('studio.tests.case.titleDay', { number, day: dayWords(one.day) }) : t('studio.tests.case.title', { number })}
        {one.locked && <span className="inline-flex items-center gap-1 text-label-sm font-medium text-secondary"><Lock aria-hidden="true" className="size-4 shrink-0" />{t('studio.tests.case.locked')}</span>}
      </h4>
      <Values values={one.input} fields={fields.input} />
      {one.start && (
        <details>
          <summary aria-describedby={`${id}-title`} className={SUMMARY}>{t('studio.tests.case.start')}</summary>
          <div className="mt-2"><Values values={one.start} fields={[]} /></div>
        </details>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        {one.said.map((said, index) => (
          <p key={index} dir="auto" className="wrap-anywhere" data-said={index}>
            {t('studio.tests.case.said', { decision: decisionWords(t, said.decision, fields.decision) })}
            {said.times > 1 && ` ${t('studio.tests.case.times', { count: said.times })}`}
          </p>
        ))}
        {now?.decision && <p dir="auto" className="wrap-anywhere" data-case-now={now.row ?? ''}>{t('studio.tests.case.now', { decision: decisionWords(t, now.decision, fields.decision) })}{decidedBy(t, now)}</p>}
        {now && !now.decision && <p dir="auto" className="wrap-anywhere" data-case-silent="">{t('studio.tests.case.silent')} {now.message}</p>}
      </div>
      {one.state === 'open' && one.because && <p className="font-medium" data-case-because={one.because}>{t(`studio.tests.case.because.${one.because}`)}</p>}
      {one.state === 'ready' && one.right && (
        <p dir="auto" className="wrap-anywhere" data-case-right="">
          <span className="font-medium">{t('studio.tests.case.right', { decision: decisionWords(t, one.right, fields.decision) })}</span>{' '}
          {now?.result && <span className={now.result === 'passed' ? '' : 'text-destructive'} data-case-result={now.result}>{t(`studio.tests.case.result.${now.result}`)}</span>}
        </p>
      )}
      {one.lastTests && <LastTests tests={one.lastTests} />}
      {one.decidedAt && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-case-decided={one.whoWasRight ?? 'nobody'}>
          {t(`studio.tests.case.decided.${one.whoWasRight ?? 'nobody'}`, { name: one.decidedBy?.name ?? t('studio.tests.somebody'), time: formatDateTime(one.decidedAt) })}{one.note && ` ${t('studio.tests.case.note', { note: one.note })}`}
        </p>
      )}
      {one.state === 'open' && !mayDecide && <p className="text-secondary">{t('studio.tests.case.whoDecides')}</p>}
      {mayDecide && isDeciding && (
        <Decide
          client={client} params={params} one={one} fields={fields.decision} withRule={kind === 'rule' && now?.decision !== null && now !== null} describedBy={`${id}-title`}
          place={place} onCancel={one.state === 'open' ? null : () => setDeciding(false)} onOutdated={onOutdated}
          onDecided={(next, focus) => {
            setDeciding(false)
            onChanged(next, t(next.state === 'left_out' ? 'studio.tests.done.leftOut' : 'studio.tests.done.decided'))
            focus(heading.current)
          }}
        />
      )}
      {mayDecide && !isDeciding && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => setDeciding(true)} disabled={busy} aria-describedby={`${id}-title`} data-decide-again="">{t('studio.tests.case.again')}</SecondaryButton>
          {one.state === 'ready' && <SecondaryButton onClick={() => void lock()} disabled={busy} aria-describedby={`${id}-title`} data-lock-one="">{t(one.locked ? 'studio.tests.case.open' : 'studio.tests.case.lock')}</SecondaryButton>}
        </div>
      )}
      <Refused error={error} />
    </li>
  )
}

/** What somebody chose and wrote about a case and did not send. */
interface Unsent {
  /** Of the case they wrote it about. */
  revision: number
  chosen: string | null
  /** What today's rule said when they chose it. */
  rule?: string | undefined
  /** The fields they wrote into, with what stands there. */
  typed: Readonly<Record<string, string>>
  /** Null: the note as the case has it. */
  note: string | null
}
const isUnsent = (kept: unknown): kept is Unsent =>
  isGroup(kept) && typeof kept.revision === 'number' && (kept.chosen === null || isText(kept.chosen)) && (kept.rule === undefined || isText(kept.rule)) && isTyped(kept.typed) && (kept.note === null || isText(kept.note))

/** Of a case that somebody else changed meanwhile, the words come back, and who was right is chosen again. */
function unsentAbout(place: string, { revision }: StudioTestCase): Unsent | null {
  const kept = unsentOf(place, isUnsent)
  if (!kept || kept.revision === revision) return kept
  return kept.note === null && Object.keys(kept.typed).length === 0 ? null : { ...kept, chosen: null }
}

interface DecideProps {
  client: StudioClient
  params: CaseCardProps['params']
  one: StudioTestCase
  fields: readonly Field[]
  /** Today's rule decides this case, so its answer can be taken. */
  withRule: boolean
  describedBy: string
  /** Where unsent words about this case stay. */
  place: string
  onDecided(one: StudioTestCase, focus: TakeFocus): void
  onCancel: (() => void) | null
  onOutdated(focus: TakeFocus): void
}

/** Who was right: one of the people, today's rule, neither of them, or nobody, so that the case is no test. */
function Decide({ client, params, one, fields, withRule, describedBy, place, onDecided, onCancel, onOutdated }: DecideProps) {
  const { t } = useTranslation()
  const id = useId()
  // the fields that the people decided: the test expects a value for each. One may have said more than another, such as a reason for a "no"
  const said = one.said.map(({ decision }) => new Map(placesIn(decision)))
  const places = [...new Map(said.flatMap((decision) => [...decision]))]
  const mayBeEmpty = (field: string) => !said.every((decision) => decision.has(field))
  const asked = places.map(([name, value]): Field => fields.find((field) => field.id === name) ?? { id: name, title: name, type: typeof value === 'boolean' ? 'boolean' : typeof value === 'object' ? (Array.isArray(value) ? 'array' : 'object') : typeof value === 'number' ? 'integer' : 'string', values: [] })
  const choices = [
    ...one.said.map((said, index) => ({ value: `said-${index}`, words: t('studio.tests.decide.person', { decision: decisionWords(t, said.decision, fields) }) })),
    ...(withRule ? [{ value: 'rule', words: t('studio.tests.decide.rule', { decision: decisionWords(t, one.now!.decision!, fields) }) }] : []),
    { value: 'other', words: t('studio.tests.decide.other') },
    { value: 'nobody', words: t('studio.tests.decide.nobody') },
  ]
  const [unsent, setUnsent] = useState<Unsent>(() => unsentAbout(place, one) ?? { revision: one.revision, chosen: null, typed: {}, note: null })
  const typed = { ...Object.fromEntries(placesIn(one.right ?? {}).map(([name, value]) => [name, asTyped(value, fields.find(({ id }) => id === name)?.type)])), ...unsent.typed }
  const note = unsent.note ?? one.note
  // what today's rule says may be no choice any more, or something else than what they chose
  const rule = withRule ? JSON.stringify(one.now!.decision!) : undefined
  const chosen = choices.some(({ value }) => value === unsent.chosen) && (unsent.chosen !== 'rule' || unsent.rule === rule) ? unsent.chosen : null
  const write = (next: Partial<Unsent>) => {
    const written = { ...unsent, ...next }
    setUnsent(written)
    keepUnsent(place, written)
  }
  const once = useOnce()
  const press = usePress(testsProblem)
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const values = asked.map((field) => [field.id, (typed[field.id] ?? '') === '' ? undefined : typedValue(field, typed[field.id]!)] as const)
  const isMissing = isTouched && chosen === null
  const isEmpty = values.every(([, value]) => value === undefined)
  /** Nothing is written, or something that does not fit. */
  const isWrongAt = (field: string) => values.find(([name]) => name === field)?.[1] === undefined && (isEmpty || !mayBeEmpty(field) || (typed[field] ?? '') !== '')
  const isWrong = (field: string) => isTouched && chosen === 'other' && isWrongAt(field)

  const save = async () => {
    setTouched(true)
    if (busy || chosen === null || (chosen === 'other' && asked.some(({ id: field }) => isWrongAt(field)))) return
    const person = /^said-(\d+)$/.exec(chosen)?.[1]
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const body = { revision: one.revision, note, ...(person !== undefined ? { who: 'person' as const, said: Number(person) } : { who: chosen as 'rule' | 'other' | 'nobody', ...(chosen === 'other' && { right: fromPlaces(values.filter(([, value]) => value !== undefined)) as Fields }), ...(chosen === 'rule' && { right: one.now!.decision! }) }) }
      const decided = await once(body, (idempotencyKey) => client.call('studio.tests.decide', { params: { ...params, caseId: one.id }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onDecided(decided, now.focus)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
      if (['changed', 'rule_changed'].includes(reasonOf(caught) ?? '')) onOutdated(now.focus)
    }
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void save() }} aria-describedby={describedBy} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-decide-case="">
      {one.state !== 'open' && unsent.revision !== one.revision && <Notice tone="info"><span data-written-before="">{t('studio.tests.decide.older')}</span></Notice>}
      <fieldset role="radiogroup" aria-required="true" aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined} className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 font-medium">{t('studio.tests.decide.title')}</legend>
        {choices.map(({ value, words }) => (
          <label key={value} className="flex min-w-0 items-start gap-2">
            <input type="radio" name={`${id}-who`} value={value} checked={chosen === value} disabled={busy} onChange={() => write({ chosen: value, rule: value === 'rule' ? rule : undefined })} aria-describedby={isMissing ? `${id}-missing` : undefined} className="mt-1 shrink-0 accent-[var(--color-accent-solid)]" data-who={value} />
            <span dir="auto" className="min-w-0 wrap-anywhere">{words}</span>
          </label>
        ))}
        {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.tests.decide.none')}</p>}
      </fieldset>
      {chosen === 'other' && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {asked.map((field) => <ValueField key={field.id} id={`${id}-${field.id}`} field={field} label={mayBeEmpty(field.id) ? t('studio.tests.decide.notAll', { field: field.title }) : field.title} value={typed[field.id] ?? ''} disabled={busy} isWrong={isWrong(field.id)} onChange={(value) => write({ typed: { ...unsent.typed, [field.id]: value } })} />)}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('studio.tests.decide.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={1_000} value={note} disabled={busy} onChange={(event) => write({ note: event.target.value })} className={`${FIELD} py-1.5`} data-decide-note="" />
      </div>
      <Refused error={error} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-save-decision="">{t('studio.tests.decide.save')}</PrimaryButton>
        {onCancel && <SecondaryButton onClick={() => { keepUnsent(place, null); onCancel() }} disabled={busy}>{t('common.cancel')}</SecondaryButton>}
      </div>
    </form>
  )
}
