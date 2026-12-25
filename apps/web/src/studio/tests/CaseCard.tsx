/** One settled case (EVL-4): what went in, what people decided, what the rule says today, and who was right. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { StudioTestCase, StudioTested } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { dayWords } from '../words'
import { FIELD, LABEL, Refused, SUMMARY, ValueField, Values } from './parts'
import { asTyped, decisionWords, fromPlaces, placesIn, typedValue, type Field, type Fields } from './values'

interface CaseCardProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  one: StudioTestCase
  number: number
  fields: { input: readonly Field[]; decision: readonly Field[] }
  kind: StudioTested['kind']
  mayDecide: boolean
  onChanged(one: StudioTestCase, words: string): void
  /** Reads the list again: somebody else was faster. */
  onAgain(): void
}

export function CaseCard({ client, params, one, number, fields, kind, mayDecide, onChanged, onAgain }: CaseCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isDeciding, setDeciding] = useState(one.state === 'open')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { now } = one
  const lock = async () => {
    setBusy(true)
    setError(null)
    try {
      await client.call('studio.tests.lock', { params, body: { cases: [one.id], locked: !one.locked } })
      onChanged({ ...one, locked: !one.locked, revision: one.revision + 1 }, t(one.locked ? 'studio.tests.done.oneOpened' : 'studio.tests.done.oneLocked'))
    } catch (caught) {
      setError(caught)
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
          <summary className={SUMMARY}>{t('studio.tests.case.start')}</summary>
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
        {now?.decision && <p dir="auto" className="wrap-anywhere" data-case-now={now.row ?? ''}>{t('studio.tests.case.now', { decision: decisionWords(t, now.decision, fields.decision) })}{now.row && ` ${t('studio.tests.case.row', { row: now.row })}`}</p>}
        {now && !now.decision && <p dir="auto" className="wrap-anywhere" data-case-silent="">{t('studio.tests.case.silent')} {now.message}</p>}
      </div>
      {one.state === 'open' && one.because && <p className="font-medium" data-case-because={one.because}>{t(`studio.tests.case.because.${one.because}`)}</p>}
      {one.state === 'ready' && one.right && (
        <p dir="auto" className="wrap-anywhere" data-case-right="">
          <span className="font-medium">{t('studio.tests.case.right', { decision: decisionWords(t, one.right, fields.decision) })}</span>{' '}
          {now?.result && <span className={now.result === 'passed' ? '' : 'text-destructive'} data-case-result={now.result}>{t(`studio.tests.case.result.${now.result}`)}</span>}
        </p>
      )}
      {one.decidedAt && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-case-decided={one.whoWasRight ?? 'nobody'}>
          {t(`studio.tests.case.decided.${one.whoWasRight ?? 'nobody'}`, { name: one.decidedBy?.name ?? t('studio.tests.somebody'), time: formatDateTime(one.decidedAt) })}{one.note && ` ${t('studio.tests.case.note', { note: one.note })}`}
        </p>
      )}
      {one.state === 'open' && !mayDecide && <p className="text-secondary">{t('studio.tests.case.whoDecides')}</p>}
      {mayDecide && isDeciding && (
        <Decide
          client={client} params={params} one={one} fields={fields.decision} withRule={kind === 'rule' && now?.decision !== null && now !== null} describedBy={`${id}-title`}
          onCancel={one.state === 'open' ? null : () => setDeciding(false)} onAgain={onAgain}
          onDecided={(next) => {
            setDeciding(false)
            onChanged(next, t(next.state === 'left_out' ? 'studio.tests.done.leftOut' : 'studio.tests.done.decided'))
            heading.current?.focus()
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

interface DecideProps {
  client: StudioClient
  params: CaseCardProps['params']
  one: StudioTestCase
  fields: readonly Field[]
  /** Today's rule decides this case, so its answer can be taken. */
  withRule: boolean
  describedBy: string
  onDecided(one: StudioTestCase): void
  onCancel: (() => void) | null
  onAgain(): void
}

/** Who was right: one of the people, today's rule, neither of them, or nobody, so that the case is no test. */
function Decide({ client, params, one, fields, withRule, describedBy, onDecided, onCancel, onAgain }: DecideProps) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<string | null>(null)
  // the fields that the people decided: the test expects a value for each
  const places = one.said[0] ? placesIn(one.said[0].decision) : []
  const asked = places.map(([place, value]): Field => fields.find((field) => field.id === place) ?? { id: place, title: place, type: typeof value === 'boolean' ? 'boolean' : typeof value === 'object' ? (Array.isArray(value) ? 'array' : 'object') : typeof value === 'number' ? 'integer' : 'string', values: [] })
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(placesIn(one.right ?? {}).map(([place, value]) => [place, asTyped(value)])))
  const [note, setNote] = useState(one.note)
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const values = asked.map((field) => [field.id, (typed[field.id] ?? '') === '' ? undefined : typedValue(field.type, typed[field.id]!)] as const)
  const isWrong = (place: string) => isTouched && chosen === 'other' && values.find(([name]) => name === place)?.[1] === undefined

  const save = async () => {
    setTouched(true)
    if (busy || chosen === null || (chosen === 'other' && values.some(([, value]) => value === undefined))) return
    const said = /^said-(\d+)$/.exec(chosen)?.[1]
    setBusy(true)
    setError(null)
    try {
      onDecided(await client.call('studio.tests.decide', {
        params: { ...params, caseId: one.id },
        body: { revision: one.revision, note, ...(said !== undefined ? { who: 'person' as const, said: Number(said) } : { who: chosen as 'rule' | 'other' | 'nobody', ...(chosen === 'other' && { right: fromPlaces(values) as Fields }) }) },
      }))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      if (reasonOf(caught) === 'changed') onAgain()
    }
  }
  const choices = [
    ...one.said.map((said, index) => ({ value: `said-${index}`, words: t('studio.tests.decide.person', { decision: decisionWords(t, said.decision, fields) }) })),
    ...(withRule ? [{ value: 'rule', words: t('studio.tests.decide.rule', { decision: decisionWords(t, one.now!.decision!, fields) }) }] : []),
    { value: 'other', words: t('studio.tests.decide.other') },
    { value: 'nobody', words: t('studio.tests.decide.nobody') },
  ]
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void save() }} aria-describedby={describedBy} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-decide-case="">
      <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={isTouched && chosen === null ? `${id}-none` : undefined}>
        <legend className="mb-1 font-medium">{t('studio.tests.decide.title')}</legend>
        {choices.map(({ value, words }) => (
          <label key={value} className="flex min-w-0 items-start gap-2">
            <input type="radio" name={`${id}-who`} value={value} checked={chosen === value} disabled={busy} onChange={() => setChosen(value)} className="mt-1 shrink-0 accent-[var(--color-accent-solid)]" data-who={value} />
            <span dir="auto" className="min-w-0 wrap-anywhere">{words}</span>
          </label>
        ))}
        {isTouched && chosen === null && <p id={`${id}-none`} className="text-label-sm text-destructive">{t('studio.tests.decide.none')}</p>}
      </fieldset>
      {chosen === 'other' && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {asked.map((field) => <ValueField key={field.id} id={`${id}-${field.id}`} field={field} label={field.title} value={typed[field.id] ?? ''} disabled={busy} isWrong={isWrong(field.id)} onChange={(value) => setTyped({ ...typed, [field.id]: value })} />)}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('studio.tests.decide.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={1_000} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} className={`${FIELD} py-1.5`} data-decide-note="" />
      </div>
      <Refused error={error} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-save-decision="">{t('studio.tests.decide.save')}</PrimaryButton>
        {onCancel && <SecondaryButton onClick={onCancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>}
      </div>
    </form>
  )
}
