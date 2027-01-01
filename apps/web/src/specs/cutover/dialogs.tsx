/**
 * RPL-5: the dialogs of a plan for a switch-over: the plan with its window, a step, what is deleted, and the start of a
 * rehearsal or of the run itself.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CUTOVER_KINDS, CUTOVER_LIMITS, type CutoverKind, type CutoverPerson, type CutoverPlan, type CutoverPlanList, type CutoverRun, type CutoverRunKind, type CutoverStep } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { presetTimeZone, timeZoneChoices } from '../../cloud/agents/new-workspace'
import { formatNumber, zoneName } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useLastLook } from '../components/last-look'
import { PeopleNotRead } from '../components/lists-not-read'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useEditVersion } from '../edit-version'
import { sendUnlessSo } from '../hooks/already-so'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { insideCutover, insideStep } from '../inside'
import type { Members } from '../open-points/parts'
import { describedBy, Field } from '../parity/parts'
import { KIND_HINT_KEYS, KIND_KEYS, minutesOf, placeOf, samePerson } from './model'
import { useSend, useStepNames } from './parts'

const AREA = `${SPECS_FIELD} min-h-16 py-2`

export interface ProjectParams {
  orgId: string
  projectId: string
}
interface DialogProps {
  client: SpecsClient
  onClose(): void
  /** What the page shows is no longer what is there: it reads the plan again, and the dialog stays with what was typed. */
  onStale(): void
}

export function Buttons({ busy, onClose, save, children }: { busy: boolean; onClose(): void; save: string; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      {children ?? <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-cutover-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>}
    </>
  )
}

/** The fault of a text that is needed, or too long. */
function useTextFaults() {
  const { t } = useTranslation()
  return {
    needed: (value: string, max: number, missing: string) => (value.trim() === '' ? missing : value.trim().length > max ? t('specs.cutover.form.tooLong', { max: formatNumber(max) }) : null),
    short: (value: string, max: number) => (value.trim().length > max ? t('specs.cutover.form.tooLong', { max: formatNumber(max) }) : null),
  }
}

// ---- the plan ----

export function PlanDialog({ client, params, plan, parityPlans, parity = null, onClose, onStale, onSaved }: DialogProps & { params: ProjectParams; plan?: CutoverPlan; parityPlans: CutoverPlanList['parityPlans']; parity?: string | null; onSaved(plan: CutoverPlan): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const faultOf = useTextFaults()
  const keyFor = useRequestKey()
  // what the person changed is told from the plan as it was when the dialog opened
  const first = useRef(plan)
  const versionOf = useEditVersion(plan)
  const [touched, setTouched] = useState(false)
  const [move, setMove] = useState(true)
  const [form, setForm] = useState({
    name: plan?.name ?? '',
    timeZone: plan?.timeZone ?? presetTimeZone(),
    startsAt: plan?.startsAt ?? '',
    endsAt: plan?.endsAt ?? '',
    contacts: plan?.contacts ?? '',
    parity: plan ? (plan.parityPlan?.id ?? '') : (parityPlans.find((p) => p.id === parity)?.id ?? ''),
  })
  const [zones] = useState(() => timeZoneChoices(form.timeZone))
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm((now) => ({ ...now, [field]: event.target.value }))
  const days = (Date.parse(`${form.endsAt}:00Z`) - Date.parse(`${form.startsAt}:00Z`)) / 86_400_000
  const faults = {
    name: faultOf.needed(form.name, CUTOVER_LIMITS.nameChars, t('specs.cutover.plan.nameMissing')),
    startsAt: form.startsAt === '' ? t('specs.cutover.plan.timeMissing') : null,
    endsAt: form.endsAt === '' ? t('specs.cutover.plan.timeMissing') : days <= 0 ? t('specs.cutover.plan.endFirst') : days > CUTOVER_LIMITS.windowDays ? t('specs.cutover.plan.windowTooLong', { max: CUTOVER_LIMITS.windowDays }) : null,
    contacts: faultOf.short(form.contacts, CUTOVER_LIMITS.contactsChars),
  }
  const wrong = (['name', 'startsAt', 'endsAt', 'contacts'] as const).find((f) => faults[f] !== null)
  const shown = (f: keyof typeof faults) => (touched ? faults[f] : null)
  const moved = plan !== undefined && form.startsAt !== plan.startsAt && plan.steps.some((s) => s.startsAt !== null)

  const save = () =>
    send(async () => {
      const contacts = form.contacts.trim() || null
      if (!plan) return onSaved(await client.call('specs.cutover.create', { params, body: { name: form.name.trim(), timeZone: form.timeZone, startsAt: form.startsAt, endsAt: form.endsAt, contacts, parityPlanId: form.parity || null } }, { idempotencyKey: keyFor(form) }))
      const was = first.current!
      const body = {
        ...(form.name.trim() !== was.name ? { name: form.name.trim() } : {}),
        ...(form.timeZone !== was.timeZone ? { timeZone: form.timeZone } : {}),
        ...(form.startsAt !== was.startsAt || form.endsAt !== was.endsAt ? { startsAt: form.startsAt, endsAt: form.endsAt, ...(moved ? { moveSteps: move } : {}) } : {}),
        ...(contacts !== was.contacts ? { contacts } : {}),
        ...((form.parity || null) !== (was.parityPlan?.id ?? null) ? { parityPlanId: form.parity || null } : {}),
      }
      if (Object.keys(body).length === 0) return onClose()
      const at = { ...params, planId: plan.id }
      // the steps move with the day in one change: where the day stands there, they were moved
      const asked = { ...body, moveSteps: undefined }
      onSaved(
        await sendUnlessSo(
          asked,
          () => client.call('specs.cutover.update', { params: at, body: { version: versionOf(was, plan, body), ...body } }),
          () => client.call('specs.cutover.get', { params: at }),
          (now) => ({ ...now, parityPlanId: now.parityPlan }),
        ),
      )
    })

  return (
    <SettingsDialog
      name="cutover-plan"
      title={t(plan ? 'specs.cutover.plan.changeTitle' : 'specs.cutover.plan.newTitle')}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(plan ? 'specs.parity.form.save' : 'specs.cutover.plan.create')} />}
    >
      <Field id={`${id}-name`} label={t('specs.cutover.plan.name')} fault={shown('name')}>
        <input id={`${id}-name`} autoFocus className={SPECS_FIELD} value={form.name} disabled={busy} onChange={set('name')} aria-invalid={shown('name') ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, shown('name') !== null)} data-cutover-name="" />
      </Field>
      <Field id={`${id}-zone`} label={t('specs.cutover.plan.timeZone')} hint={t('specs.cutover.plan.timeZoneHint')}>
        <select id={`${id}-zone`} className={`${SPECS_FIELD} max-w-full`} value={form.timeZone} disabled={busy} onChange={set('timeZone')} aria-describedby={describedBy(`${id}-zone`, true, false)} data-cutover-zone="">
          {zones.map((z) => <option key={z} value={z}>{zoneName(z)}</option>)}
        </select>
      </Field>
      <div className="flex min-w-0 flex-wrap gap-3">
        {([['startsAt', 'specs.cutover.plan.startsAt'], ['endsAt', 'specs.cutover.plan.endsAt']] as const).map(([f, label]) => (
          <Field key={f} id={`${id}-${f}`} label={t(label)} fault={shown(f)}>
            <input id={`${id}-${f}`} type="datetime-local" min="2000-01-01T00:00" max="2099-12-31T23:59" className={`${SPECS_FIELD} max-w-full`} value={form[f]} disabled={busy} onChange={set(f)} aria-invalid={shown(f) ? true : undefined} aria-describedby={describedBy(`${id}-${f}`, false, shown(f) !== null)} data-cutover-window={f} />
          </Field>
        ))}
      </div>
      {moved && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={move} disabled={busy} onChange={(event) => setMove(event.target.checked)} data-cutover-move="" />
          {t('specs.cutover.plan.moveSteps')}
        </label>
      )}
      <Field id={`${id}-contacts`} label={t('specs.cutover.contacts')} hint={t('specs.cutover.plan.contactsHint')} fault={faults.contacts}>
        <textarea id={`${id}-contacts`} rows={3} className={AREA} value={form.contacts} disabled={busy} onChange={set('contacts')} aria-invalid={faults.contacts ? true : undefined} aria-describedby={describedBy(`${id}-contacts`, true, faults.contacts !== null)} data-cutover-contacts="" />
      </Field>
      {(parityPlans.length > 0 || form.parity) && (
        <Field id={`${id}-parity`} label={t('specs.cutover.plan.parity')} hint={t('specs.cutover.plan.parityHint')}>
          <select id={`${id}-parity`} className={`${SPECS_FIELD} max-w-full`} value={form.parity} disabled={busy} onChange={set('parity')} aria-describedby={describedBy(`${id}-parity`, true, false)} data-cutover-parity="">
            <option value="">{t('specs.cutover.plan.parityNone')}</option>
            {parityPlans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- a step ----

const OTHER = 'other'
/** What the form holds for a person: the account, a typed name, or nobody. */
interface Named {
  choice: string
  typed: string
}
const namedOf = (person: CutoverPerson | null): Named => (person === null ? { choice: '', typed: '' } : person.userId ? { choice: person.userId, typed: '' } : { choice: OTHER, typed: person.name ?? '' })
const personOf = (named: Named): CutoverPerson | null => (named.choice === '' ? null : named.choice === OTHER ? { userId: null, name: named.typed.trim() } : { userId: named.choice, name: null })
const bodyOf = (person: CutoverPerson | null) => (person === null ? null : person.userId ? { userId: person.userId } : { name: person.name! })

function PersonField({ id, label, hint, members, value, was, busy, fault, onChange }: { id: string; label: string; hint?: string | undefined; members: Members; value: Named; was: CutoverPerson | null; busy: boolean; fault: string | null; onChange(next: Named): void }) {
  const { t } = useTranslation()
  const unnamed = t('specs.members.unnamed')
  const left = was?.userId && !members.some((m) => m.userId === was.userId) ? was : null
  return (
    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
      <Field id={id} label={label} hint={hint}>
        <select id={id} className={`${SPECS_FIELD} w-full max-w-full`} value={value.choice} disabled={busy} onChange={(event) => onChange({ ...value, choice: event.target.value })} aria-describedby={describedBy(id, hint !== undefined, false)} data-cutover-person="">
          <option value="">{t('specs.cutover.file.nobody')}</option>
          {left && <option value={left.userId!}>{left.name ?? unnamed}</option>}
          {members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? unnamed}</option>)}
          <option value={OTHER}>{t('specs.cutover.step.otherPerson')}</option>
        </select>
      </Field>
      {value.choice === OTHER && (
        <Field id={`${id}-typed`} label={t('specs.cutover.step.personName')} fault={fault}>
          <input id={`${id}-typed`} className={SPECS_FIELD} value={value.typed} disabled={busy} onChange={(event) => onChange({ ...value, typed: event.target.value })} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(`${id}-typed`, false, fault !== null)} data-cutover-person-name="" />
        </Field>
      )}
    </div>
  )
}

const conditionsOf = (typed: string) => typed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

export function StepDialog({ client, params, plan, step, members, onClose, onStale, onSaved }: DialogProps & { params: ProjectParams; plan: CutoverPlan; step?: CutoverStep; members: Members; onSaved(plan: CutoverPlan): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const faultOf = useTextFaults()
  const keyFor = useRequestKey()
  const first = useRef(step)
  const versionOf = useEditVersion(step)
  const names = useStepNames(plan.steps)
  const others = plan.steps.filter((s) => s.id !== step?.id)
  const [touched, setTouched] = useState(false)
  const [q, setQ] = useState('')
  const [form, setForm] = useState({
    kind: step?.kind ?? ('work' as CutoverKind),
    name: step?.name ?? '',
    length: step ? String(step.minutes) : '',
    startsAt: step?.startsAt ?? '',
    check: step?.check ?? '',
    undo: step?.undo ?? '',
    conditions: step?.conditions.join('\n') ?? '',
    after: step ? placeOf(plan.steps, step.id) : (plan.steps.at(-1)?.id ?? ''),
  })
  const [owner, setOwner] = useState(() => namedOf(step?.owner ?? null))
  const [deputy, setDeputy] = useState(() => namedOf(step?.deputy ?? null))
  // a new step follows the last one, until somebody says otherwise
  const [waits, setWaits] = useState<ReadonlySet<string>>(() => new Set(step ? step.waitsFor : plan.steps.slice(-1).map((s) => s.id)))
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm((now) => ({ ...now, [field]: event.target.value }))
  const minutes = minutesOf(form.length)
  const conditions = form.kind === 'decision' ? conditionsOf(form.conditions) : []
  const typedName = (p: Named) => (p.choice === OTHER ? faultOf.needed(p.typed, CUTOVER_LIMITS.nameChars, t('specs.cutover.step.personMissing')) : null)
  const faults = {
    name: faultOf.needed(form.name, CUTOVER_LIMITS.nameChars, t('specs.cutover.step.nameMissing')),
    'owner-typed': typedName(owner),
    'deputy-typed': typedName(deputy),
    length: minutes === null ? t('specs.cutover.step.lengthWrong', { days: CUTOVER_LIMITS.stepMinutes / 1440 }) : null,
    check: faultOf.short(form.check, CUTOVER_LIMITS.textChars),
    undo: faultOf.short(form.undo, CUTOVER_LIMITS.textChars),
    conditions: conditions.length > CUTOVER_LIMITS.conditions ? t('specs.cutover.step.tooManyConditions', { max: CUTOVER_LIMITS.conditions }) : conditions.some((c) => c.length > CUTOVER_LIMITS.conditionChars) ? t('specs.cutover.form.tooLong', { max: formatNumber(CUTOVER_LIMITS.conditionChars) }) : null,
    waits: waits.size > CUTOVER_LIMITS.waitsFor ? t('specs.cutover.step.tooManyWaits', { max: CUTOVER_LIMITS.waitsFor }) : null,
  }
  const wrong = (Object.keys(faults) as (keyof typeof faults)[]).find((f) => faults[f] !== null)
  const shown = (f: keyof typeof faults) => (touched ? faults[f] : null)
  const words = q.trim().toLowerCase()
  const offered = others.filter((s) => words === '' || waits.has(s.id) || names.get(s.id)!.toLowerCase().includes(words))

  const save = () =>
    send(async () => {
      const text = (value: string) => value.trim() || null
      const now = {
        kind: form.kind,
        name: form.name.trim(),
        minutes: minutes!,
        owner: personOf(owner),
        deputy: personOf(deputy),
        startsAt: form.startsAt || null,
        waitsFor: others.filter((s) => waits.has(s.id)).map((s) => s.id),
        check: text(form.check),
        undo: text(form.undo),
        conditions,
      }
      if (!step) return onSaved(await client.call('specs.cutover.addStep', { params: { ...params, planId: plan.id }, body: { ...now, owner: bodyOf(now.owner), deputy: bodyOf(now.deputy), after: form.after || null } }, { idempotencyKey: keyFor([now, form.after]) }))
      const was = first.current!
      const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))
      const body = {
        ...(now.kind !== was.kind ? { kind: now.kind } : {}),
        ...(now.name !== was.name ? { name: now.name } : {}),
        ...(now.minutes !== was.minutes ? { minutes: now.minutes } : {}),
        ...(samePerson(now.owner, was.owner) ? {} : { owner: bodyOf(now.owner) }),
        ...(samePerson(now.deputy, was.deputy) ? {} : { deputy: bodyOf(now.deputy) }),
        ...(now.startsAt !== was.startsAt ? { startsAt: now.startsAt } : {}),
        ...(same(now.waitsFor, was.waitsFor) ? {} : { waitsFor: now.waitsFor }),
        ...(now.check !== was.check ? { check: now.check } : {}),
        ...(now.undo !== was.undo ? { undo: now.undo } : {}),
        ...(now.conditions.join('\n') !== was.conditions.join('\n') ? { conditions: now.conditions } : {}),
        ...(form.after !== placeOf(plan.steps, step.id) ? { after: form.after || null } : {}),
      }
      if (Object.keys(body).length === 0) return onClose()
      const at = { ...params, planId: plan.id }
      onSaved(
        await sendUnlessSo(
          body,
          () => client.call('specs.cutover.updateStep', { params: { ...at, stepId: step.id }, body: { version: versionOf(was, step, body), ...body } }),
          () => client.call('specs.cutover.get', { params: at }),
          (now) => ({ ...now.steps.find((s) => s.id === step.id), after: placeOf(now.steps, step.id) || null }),
        ),
      )
    })

  return (
    <SettingsDialog
      name="cutover-step"
      title={t(step ? 'specs.cutover.step.changeTitle' : 'specs.cutover.step.addTitle')}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(step ? 'specs.parity.form.save' : 'specs.cutover.step.add')} />}
    >
      <Field id={`${id}-name`} label={t('specs.cutover.step.name')} fault={shown('name')}>
        <input id={`${id}-name`} autoFocus className={SPECS_FIELD} value={form.name} disabled={busy} onChange={set('name')} aria-invalid={shown('name') ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, shown('name') !== null)} data-cutover-step-name="" />
      </Field>
      <Field id={`${id}-kind`} label={t('specs.cutover.step.kind')} hint={t(KIND_HINT_KEYS[form.kind])}>
        <select id={`${id}-kind`} className={`${SPECS_FIELD} max-w-full`} value={form.kind} disabled={busy} onChange={set('kind')} aria-describedby={describedBy(`${id}-kind`, true, false)} data-cutover-step-kind="">
          {CUTOVER_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
        </select>
      </Field>
      {form.kind === 'decision' && (
        <Field id={`${id}-conditions`} label={t('specs.cutover.step.conditions')} hint={t('specs.cutover.step.conditionsHint')} fault={faults.conditions}>
          <textarea id={`${id}-conditions`} rows={3} className={AREA} value={form.conditions} disabled={busy} onChange={set('conditions')} aria-invalid={faults.conditions ? true : undefined} aria-describedby={describedBy(`${id}-conditions`, true, faults.conditions !== null)} data-cutover-step-conditions="" />
        </Field>
      )}
      <div className="flex min-w-0 flex-wrap gap-3">
        <PersonField id={`${id}-owner`} label={t(form.kind === 'decision' ? 'specs.cutover.step.decider' : 'specs.cutover.step.owner')} hint={form.kind === 'decision' ? t('specs.cutover.step.deciderHint') : undefined} members={members} value={owner} was={step?.owner ?? null} busy={busy} fault={shown('owner-typed')} onChange={setOwner} />
        <PersonField id={`${id}-deputy`} label={t('specs.cutover.step.deputy')} members={members} value={deputy} was={step?.deputy ?? null} busy={busy} fault={shown('deputy-typed')} onChange={setDeputy} />
      </div>
      <PeopleNotRead client={client} orgId={params.orgId} projectId={params.projectId} />
      <div className="flex min-w-0 flex-wrap gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <Field id={`${id}-length`} label={t('specs.cutover.step.length')} hint={t('specs.cutover.step.lengthHint')} fault={shown('length')}>
            <input id={`${id}-length`} className={SPECS_FIELD} value={form.length} disabled={busy} onChange={set('length')} aria-invalid={shown('length') ? true : undefined} aria-describedby={describedBy(`${id}-length`, true, shown('length') !== null)} data-cutover-step-length="" />
          </Field>
        </div>
        <div className="min-w-0 flex-1 basis-60">
          <Field id={`${id}-starts`} label={t('specs.cutover.step.startsAt')} hint={t('specs.cutover.step.startsAtHint', { zone: zoneName(plan.timeZone) })}>
            <input id={`${id}-starts`} type="datetime-local" min="2000-01-01T00:00" max="2099-12-31T23:59" className={`${SPECS_FIELD} max-w-full`} value={form.startsAt} disabled={busy} onChange={set('startsAt')} aria-describedby={describedBy(`${id}-starts`, true, false)} data-cutover-step-starts="" />
          </Field>
        </div>
      </div>
      {others.length > 0 && (
        <fieldset id={`${id}-waits`} tabIndex={-1} className="flex min-w-0 flex-col gap-1.5" aria-describedby={describedBy(`${id}-waits`, false, shown('waits') !== null)} data-cutover-step-waits={waits.size}>
          <legend className="mb-1.5 text-label-sm font-medium">{t('specs.cutover.step.waitsFor')}</legend>
          {others.length > 8 && <input type="search" className={SPECS_FIELD} value={q} disabled={busy} aria-label={t('specs.cutover.step.search')} placeholder={t('specs.cutover.step.search')} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-cutover-step-search="" />}
          <div className="flex max-h-48 min-w-0 flex-col overflow-y-auto rounded-md border border-border p-1">
            {offered.map((s) => (
              <label key={s.id} className="flex min-w-0 items-start gap-2 rounded px-1 py-1 text-label-sm hover:bg-foreground/5">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={waits.has(s.id)}
                  disabled={busy}
                  onChange={(event) => {
                    const next = new Set(waits)
                    if (event.target.checked) next.add(s.id)
                    else next.delete(s.id)
                    setWaits(next)
                  }}
                  data-cutover-wait={s.id}
                />
                <span className="min-w-0 wrap-anywhere">{names.get(s.id)}</span>
              </label>
            ))}
            {offered.length === 0 && <p className="px-1 py-1 text-label-sm text-foreground/70">{t('specs.parity.pair.noMatch', { words: q.trim() })}</p>}
          </div>
          {shown('waits') && <p id={`${id}-waits-fault`} className="text-label-sm text-destructive">{shown('waits')}</p>}
        </fieldset>
      )}
      {(['check', 'undo'] as const).map((f) => (
        <Field key={f} id={`${id}-${f}`} label={t(f === 'check' ? 'specs.cutover.step.check' : 'specs.cutover.step.undo')} fault={faults[f]}>
          <textarea id={`${id}-${f}`} rows={2} className={AREA} value={form[f]} disabled={busy} onChange={set(f)} aria-invalid={faults[f] ? true : undefined} aria-describedby={describedBy(`${id}-${f}`, false, faults[f] !== null)} data-cutover-step-text={f} />
        </Field>
      ))}
      {others.length > 0 && (
        <Field id={`${id}-after`} label={t('specs.cutover.step.place')}>
          <select id={`${id}-after`} className={`${SPECS_FIELD} max-w-full`} value={form.after} disabled={busy} onChange={set('after')} data-cutover-step-after="">
            <option value="">{t('specs.cutover.step.placeFirst')}</option>
            {others.map((s) => <option key={s.id} value={s.id}>{t('specs.cutover.step.placeAfter', { step: names.get(s.id) })}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- deleting ----

export function DeleteDialog({ client, params, plan, step, onClose, onStale, onDone }: DialogProps & { params: ProjectParams; plan: CutoverPlan; step?: CutoverStep; onDone(plan: CutoverPlan | null): void }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend(onStale)
  const at = { ...params, planId: plan.id }
  const read = async () => {
    const now = await client.call('specs.cutover.get', { params: at })
    const left = step && now.steps.find((s) => s.id === step.id)
    return step && !left ? null : { plan: now, step: left }
  }
  const { look, since } = useLastLook({ plan, step }, read, (row) => (row.step ? insideStep(row.step) : insideCutover(row.plan)))
  const remove = () =>
    send(async () => {
      await look()
      if (step) {
        const now = await unlessGone(client.call('specs.cutover.deleteStep', { params: { ...at, stepId: step.id } }))
        if (now) return onDone(now)
        onStale()
        return onClose()
      }
      await unlessGone(client.call('specs.cutover.delete', { params: at }))
      onDone(null)
    })
  return (
    <SettingsDialog
      name="cutover-delete"
      title={t(step ? 'specs.cutover.step.deleteTitle' : 'specs.cutover.plan.deleteTitle', { name: step ? step.name : plan.name })}
      description={<p>{t(step ? 'specs.cutover.step.deleteText' : 'specs.cutover.plan.deleteText')}</p>}
      busy={busy}
      onClose={onClose}
      actions={<Buttons busy={busy} onClose={onClose} save=""><DangerButton onClick={() => void remove()} disabled={busy} aria-disabled={busy} data-cutover-delete-confirm="">{busy ? t('specs.transition.deleting') : t('specs.parity.head.delete')}</DangerButton></Buttons>}
    >
      {since}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- the start of a run ----

/** `open`: what does not fit in the plan yet; `early`: when its window begins, if that is still to come. */
export function StartRunDialog({ client, params, plan, kind, open, early, onClose, onStale, onStarted }: DialogProps & { params: ProjectParams; plan: CutoverPlan; kind: CutoverRunKind; open: number; early: string | null; onStarted(run: CutoverRun): void }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend(onStale)
  const keyFor = useRequestKey()
  const real = kind === 'real'
  return (
    <SettingsDialog
      name="cutover-start"
      title={t(real ? 'specs.cutover.start.realTitle' : 'specs.cutover.start.rehearsalTitle', { name: plan.name })}
      description={
        <>
          <p>{t(real ? 'specs.cutover.start.realText' : 'specs.cutover.start.rehearsalText')}</p>
          {real && early && <p className="font-medium" data-cutover-start-early="">{t('specs.cutover.start.early', { time: early })}</p>}
          {open > 0 && <p className="font-medium" data-cutover-start-open={open}>{t('specs.cutover.start.open', { count: open, formatted: formatNumber(open) })}</p>}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void send(async () => onStarted(await client.call('specs.cutover.startRun', { params: { ...params, planId: plan.id }, body: { kind } }, { idempotencyKey: keyFor(kind) })))}
      actions={<Buttons busy={busy} onClose={onClose} save=""><PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-cutover-start-confirm={kind}>{busy ? t('specs.cutover.start.starting') : t(real ? 'specs.cutover.start.real' : 'specs.cutover.start.rehearsal')}</PrimaryButton></Buttons>}
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
