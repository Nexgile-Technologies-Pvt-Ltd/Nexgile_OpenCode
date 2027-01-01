/**
 * The plan for the changes of a contract that break a client (IMP-4 step 5): the version that brings them, the day, and who is
 * told. It is written for the changes that the person sees; one that comes later asks for another look at the plan.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { API_CALLER_LIMITS, type ApiChangeCallers, type ApiPlanAnswer } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { unlessGone } from '../specs-errors'
import { formatDateTime, formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameOf } from '../approvals/model'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { callersProblem, currentOf, dayWords, todayOf, type CallersProblem } from './model'
import { MeanwhileNotice } from './MeanwhileNotice'
import { AREA, FAULT, HINT, LABEL } from './parts'

const L = API_CALLER_LIMITS

export const PLAN_KEYS = {
  none_needed: 'specs.apiCallers.plan.noneNeeded',
  missing: 'specs.apiCallers.plan.missing',
  incomplete: 'specs.apiCallers.plan.incomplete',
  ready: 'specs.apiCallers.plan.ready',
  unknown: 'specs.apiCallers.plan.unknown',
} as const satisfies Record<ApiPlanAnswer['state'], string>

/** One name each line, each once: two that differ in capitals only are the same. */
export const toldOf = (text: string): string[] => {
  const names = new Map<string, string>()
  for (const line of text.split('\n').map((l) => l.trim())) if (line && !names.has(line.toLowerCase())) names.set(line.toLowerCase(), line)
  return [...names.values()]
}

/** Those whom the changes touch, for a plan that nobody wrote yet. */
export function whomTouched(callers: ApiChangeCallers | null): string[] {
  const all = (callers?.changes ?? []).flatMap((c) => [...c.calls.flatMap((call) => call.owners), ...c.callers.map((caller) => caller.contact ?? caller.name)])
  return [...new Set(all.map((one) => one.trim()).filter(Boolean))].slice(0, L.planTold)
}

type Plan = NonNullable<ApiPlanAnswer['plan']>

/** The version, the day and those who are told. */
export function PlanWords({ plan }: { plan: Pick<Plan, 'version' | 'due' | 'told'> }) {
  const { t } = useTranslation()
  return <span className="wrap-anywhere" data-api-plan-words="">{t('specs.apiCallers.plan.words', { version: plan.version, day: dayWords(plan.due), told: formatList(plan.told) })}</span>
}

/** What a plan says, and who wrote it. */
function PlanFacts({ plan }: { plan: Plan }) {
  const { t } = useTranslation()
  return (
    <>
      <p><PlanWords plan={plan} /></p>
      {plan.note && <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{plan.note}</p>}
      <p className={HINT}>{t('specs.apiCallers.plan.by', { person: nameOf(plan.updatedByName, t('specs.approvals.someone')), when: formatDateTime(plan.updatedAt) })}</p>
    </>
  )
}

export interface ChangePlanProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  documentId: string
  answer: ApiPlanAnswer
  callers: ApiChangeCallers | null
  /** The breaking changes that the page shows (`ContractChangeJson.id`). */
  changeIds: readonly string[]
  mayEdit: boolean
  /** The plan changed: the comparison is asked for again. */
  onChanged(): void
}

export function ChangePlan({ client, orgId, documentId, answer, callers, changeIds, mayEdit, onChanged }: ChangePlanProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'edit' | 'remove' | null>(null)
  const { plan, state } = answer
  if (state === 'none_needed' && !plan) return null
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" aria-label={t('specs.apiCallers.plan.title')} data-api-plan={state}>
      <h3 className="font-semibold">{t('specs.apiCallers.plan.title')}</h3>
      {state !== 'ready' && <p data-api-plan-state={state}>{t(PLAN_KEYS[state])}</p>}
      {plan && <PlanFacts plan={plan} />}
      {mayEdit && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => setOpen('edit')} data-api-plan-edit="">{t(plan ? 'specs.apiCallers.plan.change' : 'specs.apiCallers.plan.write')}</SecondaryButton>
          {plan && <SecondaryButton onClick={() => setOpen('remove')} data-api-plan-remove="">{t('specs.apiCallers.plan.remove')}</SecondaryButton>}
        </div>
      )}
      {open === 'edit' && (
        <PlanDialog client={client} orgId={orgId} documentId={documentId} plan={plan} told={whomTouched(callers)} changeIds={changeIds} onSaved={() => { setOpen(null); onChanged() }} onClose={(isOld) => { setOpen(null); if (isOld) onChanged() }} />
      )}
      {open === 'remove' && (
        <ConfirmDialog
          name="remove-api-plan"
          title={t('specs.apiCallers.plan.removeTitle')}
          description={t('specs.apiCallers.plan.removeText')}
          confirmLabel={t('specs.apiCallers.plan.remove')}
          busyLabel={t('specs.apiCallers.removing')}
          danger
          describe={callersProblem}
          onConfirm={async () => {
            await unlessGone(client.call('specs.apiCallers.deletePlan', { params: { orgId, documentId } }))
            setOpen(null)
            onChanged()
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}

interface PlanDialogProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  documentId: string
  plan: ApiPlanAnswer['plan']
  told: readonly string[]
  changeIds: readonly string[]
  onSaved(): void
  /** `isOld`: the plan that the page shows is not the one there is. */
  onClose(isOld: boolean): void
}

export function PlanDialog({ client, orgId, documentId, plan, told, changeIds, onSaved, onClose }: PlanDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [version, setVersion] = useState(plan?.version ?? '')
  const [due, setDue] = useState(plan?.due ?? '')
  const [names, setNames] = useState(() => (plan?.told ?? told).join('\n'))
  const [note, setNote] = useState(plan?.note ?? '')
  const [pressed, setPressed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CallersProblem | null>(null)
  /** What somebody else wrote since the dialog was opened, null when they took the plan away. */
  const [theirs, setTheirs] = useState<Plan | null | undefined>(undefined)
  /** The plan that this one takes the place of, as far as the person has seen it. */
  const seenAt = useRef(plan?.updatedAt ?? null)
  const running = useRef(false)
  const close = () => onClose(theirs !== undefined)
  const [today] = useState(() => todayOf(new Date(serverNow())))
  const people = toldOf(names)
  const tooLong = people.find((one) => one.length > L.contactChars)
  const faults = {
    version: version.trim() === '' ? 'specs.apiCallers.plan.versionMissing' : null,
    due: due === '' ? 'specs.apiCallers.plan.dueMissing' : due < today && due !== plan?.due ? 'specs.apiCallers.plan.duePast' : null,
    told: people.length === 0 ? 'specs.apiCallers.plan.toldMissing' : people.length > L.planTold ? 'specs.apiCallers.plan.toldMany' : tooLong ? 'specs.apiCallers.plan.toldLong' : null,
  }
  const fault = (field: keyof typeof faults) => (pressed && faults[field] ? t(faults[field], { max: field === 'told' && tooLong ? L.contactChars : L.planTold }) : null)

  async function save() {
    if (running.current) return
    setPressed(true)
    const first = (['version', 'due', 'told'] as const).find((field) => faults[field])
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.apiCallers.setPlan', { params: { orgId, documentId }, body: { version: version.trim(), due, told: people, note: note.trim() || null, changeIds: [...changeIds], seenAt: seenAt.current } })
      onSaved()
    } catch (error) {
      const now = currentOf<Plan>(error)
      setTheirs((before) => (now === undefined ? before : now))
      if (now === undefined) setProblem(callersProblem(error))
      else seenAt.current = now?.updatedAt ?? null
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="api-plan"
      wide="lg"
      scrollBody
      title={t(plan ? 'specs.apiCallers.plan.changeTitle' : 'specs.apiCallers.plan.writeTitle')}
      description={<p>{t('specs.apiCallers.plan.help')}</p>}
      busy={busy}
      onClose={close}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={close} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-api-plan-save="">{t(busy ? 'specs.apiCallers.saving' : 'specs.apiCallers.save')}</PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField id={`${id}-version`} label={t('specs.apiCallers.plan.version')} hint={t('specs.apiCallers.plan.versionHint')} error={fault('version')} value={version} maxLength={L.planVersionChars} disabled={busy} autoComplete="off" onChange={(event) => setVersion(event.target.value)} data-api-plan-version="" />
        <TextField id={`${id}-due`} type="date" label={t('specs.apiCallers.plan.due')} hint={t('specs.apiCallers.plan.dueHint')} error={fault('due')} value={due} disabled={busy} onChange={(event) => setDue(event.target.value)} data-api-plan-due="" />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-told`} className={LABEL}>{t('specs.apiCallers.plan.told')}</label>
        <textarea id={`${id}-told`} className={AREA} dir="auto" rows={4} value={names} disabled={busy} aria-describedby={`${id}-told-hint${fault('told') ? ` ${id}-told-fault` : ''}`} aria-invalid={fault('told') ? true : undefined} onChange={(event) => setNames(event.target.value)} data-api-plan-told="" />
        <p id={`${id}-told-hint`} className={HINT}>{t('specs.apiCallers.plan.toldHint')}</p>
        {fault('told') && <p id={`${id}-told-fault`} className={FAULT}>{fault('told')}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('specs.apiCallers.plan.note')}</label>
        <textarea id={`${id}-note`} className={AREA} dir="auto" value={note} maxLength={L.planNoteChars} disabled={busy} onChange={(event) => setNote(event.target.value)} data-api-plan-note="" />
      </div>
      {!plan && told.length > 0 && <Notice tone="info">{t('specs.apiCallers.plan.proposed')}</Notice>}
      {theirs !== undefined && !busy && (
        <MeanwhileNotice words={t(theirs ? 'specs.apiCallers.plan.theirs' : 'specs.apiCallers.plan.theirsGone')}>{theirs && <PlanFacts plan={theirs} />}</MeanwhileNotice>
      )}
      <SpecsProblemNotice problem={problem && { ...problem, field: undefined }} />
    </SettingsDialog>
  )
}
