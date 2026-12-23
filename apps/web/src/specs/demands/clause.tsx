/**
 * What a clause of a contract says besides its words, and how far it is (SCP-2): the numbers above the list, a line in a
 * demand's row, and the fields of its dialog. Whether something is delivered follows from the work on the requirements that
 * answer it; that the customer accepted it is said by a person, with a day and a proof.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CLAUSE_DELIVERIES, DEMAND_LIMITS, type ClauseDelivery, type ContractClause, type Demand, type DemandList } from '@nexgile/platform-client'
import { useVersionTimes } from '../versions/parts'
import { characters, DELIVERY_KEYS, isOverdue, saysMore, todayOf, type DeliveryFilter } from './model'
import { describedBy, FIELD, Labelled, SELECT } from './parts'

const DELIVERY_LOOKS: Readonly<Record<ClauseDelivery, string>> = {
  not_started: 'border-border text-foreground/70',
  in_work: 'border-accent/40 text-accent',
  done: 'border-success/40 text-success',
  accepted: 'border-success/40 bg-success/10 text-success',
}

export function DeliveryBadge({ delivery }: { delivery: ClauseDelivery }) {
  const { t } = useTranslation()
  return <span className={`shrink-0 rounded border px-1.5 py-0.5 text-label-sm ${DELIVERY_LOOKS[delivery]}`} data-clause-delivery={delivery}>{t(DELIVERY_KEYS[delivery])}</span>
}

/** Clauses that hand something over, by how far they are; each number shows them. */
export function DeliveryCounts({ counts, chosen, onChoose }: { counts: NonNullable<DemandList['delivery']>; chosen: DeliveryFilter | null; onChoose(next: DeliveryFilter | null): void }) {
  const { t } = useTranslation()
  if (counts.total === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={t('specs.demands.delivery.label')} data-delivery-counts="">
      {(['named', ...CLAUSE_DELIVERIES] as const).map((d) => {
        const n = d === 'named' ? counts.total : counts[d]
        const isOn = chosen === d
        return (
          <button
            key={d}
            type="button"
            aria-pressed={isOn}
            onClick={() => onChoose(isOn ? null : d)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isOn ? 'border-accent/40 bg-accent-tint text-accent' : 'border-border bg-raised hover:bg-fill-hover'}`}
            data-delivery-count={d}
          >
            {t(d === 'named' ? 'specs.demands.delivery.named' : DELIVERY_KEYS[d])}
            <span className="font-semibold tabular-nums" data-count={n}>{n}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The line under a clause's words: what is handed over, how far it is, what stands on it. */
export function ClauseLine({ demand: d, today = todayOf() }: { demand: Demand; today?: string }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { clause } = d
  if (!clause || !saysMore(d)) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm" data-clause="">
      <DeliveryBadge delivery={clause.delivery} />
      {isOverdue(d, today) && <span className="font-medium text-destructive" data-clause-overdue="">{t('specs.demands.delivery.overdue')}</span>}
      {clause.deliverable !== null && <span className="min-w-0 font-medium wrap-anywhere" dir="auto" data-clause-deliverable="">{clause.deliverable}</span>}
      {clause.accepted && <span className="text-foreground/70">{t('specs.demands.clause.acceptedOn', { day: day(clause.accepted.on) })}</span>}
      {clause.hasPenalty && <span className="text-foreground/70" data-clause-penalty="">{t('specs.demands.clause.withPenalty')}</span>}
    </p>
  )
}

/** Whether a clause names anything besides its words. */
export const clauseSays = ({ clause: c }: Pick<Demand, 'clause'>): boolean => c !== null && (c.deliverable !== null || c.acceptance !== null || c.hasPenalty !== null)

/** The facts of a clause that waits for a decision, or that the person only reads. */
export function ClauseFacts({ demand: d, isWaiting = false }: { demand: Demand; isWaiting?: boolean }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { clause } = d
  if (!clause) return null
  const facts: Array<[key: string, label: string, value: string]> = [
    ...(clause.deliverable === null ? [] : [['deliverable', t('specs.demands.clause.deliverable'), clause.deliverable] as [string, string, string]]),
    // in the dialog the day stands with the answer
    ...(isWaiting && d.dueOn !== null ? [['due', t('specs.demands.field.due'), day(d.dueOn)] as [string, string, string]] : []),
    ...(clause.acceptance === null ? [] : [['acceptance', t('specs.demands.clause.acceptance'), clause.acceptance] as [string, string, string]]),
    ...(clause.hasPenalty === null ? [] : [['penalty', t('specs.demands.clause.penalty'), t(clause.hasPenalty ? 'specs.demands.penalty.yes' : 'specs.demands.penalty.no')] as [string, string, string]]),
  ]
  if (facts.length === 0) return isWaiting ? null : <p className="text-label-sm text-foreground/70">{t('specs.demands.clause.none')}</p>
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[auto_1fr]" data-clause-facts="">
      {facts.map(([key, label, value]) => (
        <div key={key} className="contents">
          <dt className="text-foreground/70">{label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto" data-clause-fact={key}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** How far the work is, and since when the customer accepted it. */
export function DeliveryState({ clause }: { clause: ContractClause }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { work, accepted } = clause
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-clause-state="">
      <DeliveryBadge delivery={clause.delivery} />
      <span className="min-w-0 text-foreground/70" data-clause-work={work.total}>{work.total === 0 ? t('specs.demands.delivery.noWork') : t('specs.demands.delivery.work', { count: work.total, done: work.done })}</span>
      {accepted && (
        <span className="min-w-0 basis-full whitespace-pre-wrap wrap-anywhere" data-clause-accepted={accepted.on}>
          {accepted.byName === null ? t('specs.demands.clause.acceptedOn', { day: day(accepted.on) }) : t('specs.demands.clause.acceptedBy', { day: day(accepted.on), name: accepted.byName })}
          <span dir="auto">{` ${accepted.proof}`}</span>
        </span>
      )}
    </div>
  )
}

// ---- the fields of the dialog ----

export interface ClauseForm {
  deliverable: string
  acceptance: string
  penalty: '' | 'yes' | 'no'
  acceptedOn: string
  proof: string
}
export const clauseFormOf = (clause: ContractClause | null): ClauseForm => ({
  deliverable: clause?.deliverable ?? '',
  acceptance: clause?.acceptance ?? '',
  penalty: clause === null || clause.hasPenalty === null ? '' : clause.hasPenalty ? 'yes' : 'no',
  acceptedOn: clause?.accepted?.on ?? '',
  proof: clause?.accepted?.proof ?? '',
})
export const CLAUSE_FIELDS = ['deliverable', 'acceptance', 'penalty', 'acceptedOn', 'proof'] as const satisfies ReadonlyArray<keyof ClauseForm>

export interface ClauseFaults {
  deliverable: string | null
  acceptance: string | null
  acceptedOn: string | null
  proof: string | null
}
type Fault = { key: string; max?: number } | null
/** What is wrong with a field, as an i18n key. An acceptance has a day and a proof, or neither. */
export function clauseFaults(form: ClauseForm, tried: boolean): Record<keyof ClauseFaults, Fault> {
  const long = (text: string, max: number): Fault => (characters(text.trim()) > max ? { key: 'specs.demands.answer.tooLong', max } : null)
  const [on, proof] = [form.acceptedOn !== '', form.proof.trim() !== '']
  return {
    deliverable: long(form.deliverable, DEMAND_LIMITS.deliverableChars),
    acceptance: long(form.acceptance, DEMAND_LIMITS.acceptanceChars),
    acceptedOn: tried && proof && !on ? { key: 'specs.demands.clause.dayMissing' } : null,
    proof: long(form.proof, DEMAND_LIMITS.proofChars) ?? (tried && on && !proof ? { key: 'specs.demands.clause.proofMissing' } : null),
  }
}
/** The first field with a fault, as the dialog's order has them. */
export const firstFault = (form: ClauseForm): keyof ClauseFaults | null => (['deliverable', 'acceptance', 'acceptedOn', 'proof'] as const).find((f) => clauseFaults(form, true)[f] !== null) ?? null

export function ClauseFields({ id, form, busy, tried, onChange }: { id: string; form: ClauseForm; busy: boolean; tried: boolean; onChange(next: Partial<ClauseForm>): void }) {
  const { t } = useTranslation()
  const group = useId()
  const faults = clauseFaults(form, tried)
  const said = (f: keyof ClauseFaults) => (faults[f] ? t(faults[f]!.key, { max: faults[f]!.max }) : null)
  const deliverableHint = t('specs.demands.clause.deliverableHint')
  return (
    <>
      <Labelled id={`${id}-deliverable`} label={t('specs.demands.clause.deliverable')} hint={deliverableHint} fault={said('deliverable')}>
        <input id={`${id}-deliverable`} dir="auto" autoComplete="off" className={FIELD} value={form.deliverable} disabled={busy} onChange={(event) => onChange({ deliverable: event.target.value })} {...describedBy(`${id}-deliverable`, { hint: deliverableHint, fault: said('deliverable') })} data-clause-field="deliverable" />
      </Labelled>
      <div className="flex min-w-0 flex-wrap gap-3">
        <Labelled id={`${id}-acceptance`} label={t('specs.demands.clause.acceptance')} fault={said('acceptance')} className="flex-1 basis-56">
          <input id={`${id}-acceptance`} dir="auto" autoComplete="off" className={FIELD} value={form.acceptance} disabled={busy} onChange={(event) => onChange({ acceptance: event.target.value })} {...describedBy(`${id}-acceptance`, { fault: said('acceptance') })} data-clause-field="acceptance" />
        </Labelled>
        <Labelled id={`${id}-penalty`} label={t('specs.demands.clause.penalty')}>
          <select id={`${id}-penalty`} className={SELECT} value={form.penalty} disabled={busy} onChange={(event) => onChange({ penalty: event.target.value as ClauseForm['penalty'] })} data-clause-field="penalty">
            <option value="">{t('specs.demands.penalty.unknown')}</option>
            <option value="yes">{t('specs.demands.penalty.yes')}</option>
            <option value="no">{t('specs.demands.penalty.no')}</option>
          </select>
        </Labelled>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${group}-hint`}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.demands.clause.accepted')}</legend>
        <div className="flex min-w-0 flex-wrap gap-3">
          <Labelled id={`${id}-acceptedOn`} label={t('specs.demands.clause.acceptedDay')} fault={said('acceptedOn')}>
            <input id={`${id}-acceptedOn`} type="date" className={SELECT} value={form.acceptedOn} disabled={busy} onChange={(event) => onChange({ acceptedOn: event.target.value })} {...describedBy(`${id}-acceptedOn`, { fault: said('acceptedOn') })} data-clause-field="acceptedOn" />
          </Labelled>
          <Labelled id={`${id}-proof`} label={t('specs.demands.clause.proof')} fault={said('proof')} className="flex-1 basis-56">
            <input id={`${id}-proof`} dir="auto" autoComplete="off" className={FIELD} value={form.proof} disabled={busy} onChange={(event) => onChange({ proof: event.target.value })} {...describedBy(`${id}-proof`, { fault: said('proof') })} data-clause-field="proof" />
          </Labelled>
        </div>
        <p id={`${group}-hint`} className="text-label-sm text-foreground/70">{t('specs.demands.clause.acceptedHint')}</p>
      </fieldset>
    </>
  )
}
