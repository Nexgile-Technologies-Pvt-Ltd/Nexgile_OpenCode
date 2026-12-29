/** IMP-11: the dialogs of retiring a feature: the plan, the answer to it, withdrawing it, bringing the feature back, and what happens to open work. */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RETIREMENT_LIMITS as L, RETIREMENT_WORK_DECISIONS, type FeatureRetirement, type PlanRetirementBody, type RetirementPlan, type RetirementWorkAnswer, type RetirementWorkDecision } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSession } from '../../shell/session'
import { byName, documentsApart } from '../by-name'
import { SpecsProblemNotice } from '../components/parts'
import { SavedMeanwhile, useOpenedWith } from '../components/SavedMeanwhile'
import { describedBy, FIELD, Labelled, SELECT } from '../demands/parts'
import { useEditVersion } from '../edit-version'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { useToldApart } from '../use-told-apart'
import { useVersionTimes } from '../versions/parts'
import { DECISION_KEYS, lastDay, PLAN_FIELDS, planBody, planChange, planFaults, planForm, retirementProblem, textFault, type PlanField, type Words } from './model'

const AREA = `${FIELD} min-h-16`

export interface RetirementParams {
  orgId: string
  documentId: string
}
export interface DialogProps {
  client: SpecsClient
  params: RetirementParams
  answer: FeatureRetirement
  onClose(): void
  /** `said`: the key of what the page says then. */
  onDone(answer: FeatureRetirement, said: string): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}

function useSend(onStale: () => void) {
  return useOneAction((error) => {
    const problem = retirementProblem(error)
    if (problem.stale) onStale()
    return problem
  })
}
const focus = (id: string) => document.getElementById(id)?.focus()

function TextField({ id, label, hint, fault, value, busy, autoFocus = false, onChange }: { id: string; label: string; hint?: string; fault: string | null; value: string; busy: boolean; autoFocus?: boolean; onChange(value: string): void }) {
  return (
    <Labelled id={id} label={label} hint={hint} fault={fault}>
      <textarea id={id} rows={2} dir="auto" className={AREA} value={value} disabled={busy} autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} {...describedBy(id, { hint, fault })} />
    </Labelled>
  )
}

const TEXTS = {
  reason: { label: 'specs.retirement.field.reason', hint: 'specs.retirement.field.reasonHint' },
  touched: { label: 'specs.retirement.field.touched', hint: 'specs.retirement.field.touchedHint' },
  told: { label: 'specs.retirement.field.told', hint: 'specs.retirement.field.toldHint' },
} as const

/** The project's other features, one of which may replace this one. */
export type OtherFeatures = ReadonlyArray<{ id: string; title: string; name: string }>

export function PlanFields({ id, form, faults, answer, others, busy, onChange }: { id: string; form: ReturnType<typeof planForm>; faults: Partial<Record<PlanField, Words>>; answer: FeatureRetirement; others: OtherFeatures; busy: boolean; onChange(field: PlanField, value: string): void }) {
  const { t } = useTranslation()
  const said = (field: PlanField) => (faults[field] ? t(faults[field].key, faults[field].values) : null)
  const set = (field: PlanField) => (value: string) => onChange(field, value)
  const { plan } = answer
  const unnamed = t('specs.members.unnamed')
  // whoever is named already stays to be seen, also when they cannot be chosen any more
  const approvers = byName([...answer.approvers, ...(plan?.approver.userId && !answer.approvers.some((p) => p.userId === plan.approver.userId) ? [plan.approver] : [])], (p) => p.name)
  // the server names whoever asks only when nobody else may approve
  const isOnlyMe = useSession().session?.user.id === answer.approvers[0]?.userId && answer.approvers.length === 1
  const features = [...others, ...(plan?.replacedBy && !others.some((o) => o.id === plan.replacedBy!.id) ? [plan.replacedBy] : [])]
  const words = (field: PlanField) => ({ id: `${id}-${field}`, fault: said(field) })
  const text = (field: keyof typeof TEXTS, autoFocus = false) => (
    <TextField {...words(field)} label={t(TEXTS[field].label)} hint={t(TEXTS[field].hint)} value={form[field]} busy={busy} autoFocus={autoFocus} onChange={set(field)} />
  )
  const hints = { retireOn: t('specs.retirement.field.dayHint'), replacedById: t('specs.retirement.field.replacedByHint'), approverId: t(isOnlyMe ? 'specs.retirement.field.approverYou' : 'specs.retirement.field.approverHint') }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-retirement-form="">
      {text('reason', true)}
      <Labelled {...words('retireOn')} label={t('specs.retirement.field.day')} hint={hints.retireOn}>
        <input id={`${id}-retireOn`} type="date" className={SELECT} min={answer.today} max={lastDay(answer.today)} value={form.retireOn} disabled={busy} onChange={(event) => set('retireOn')(event.target.value)} {...describedBy(`${id}-retireOn`, { hint: hints.retireOn, fault: said('retireOn') })} />
      </Labelled>
      <Labelled {...words('replacedById')} label={t('specs.retirement.field.replacedBy')} hint={hints.replacedById}>
        <select id={`${id}-replacedById`} className={SELECT} value={form.replacedById} disabled={busy} onChange={(event) => set('replacedById')(event.target.value)} {...describedBy(`${id}-replacedById`, { hint: hints.replacedById })}>
          <option value="">{t('specs.retirement.field.nothing')}</option>
          {Array.from(documentsApart(features), ([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select>
      </Labelled>
      {text('touched')}
      {text('told')}
      <Labelled {...words('approverId')} label={t('specs.retirement.field.approver')} hint={hints.approverId}>
        <select id={`${id}-approverId`} className={SELECT} value={form.approverId} disabled={busy} onChange={(event) => set('approverId')(event.target.value)} {...describedBy(`${id}-approverId`, { hint: hints.approverId, fault: said('approverId') })}>
          <option value="">{t('specs.retirement.field.approverChoose')}</option>
          {approvers.map((p) => <option key={p.userId} value={p.userId!}>{p.name ?? unnamed}</option>)}
        </select>
      </Labelled>
    </div>
  )
}

/** A new plan, or another one in place of `answer.plan`. */
export function PlanDialog({ client, params, projectId, answer, onClose, onDone, onStale }: DialogProps & { projectId: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSend(onStale)
  // what the person changed is told from the plan as it was when the dialog opened
  const [opened] = useState<RetirementPlan | null>(answer.plan)
  const named = useToldApart(client, params.orgId, { id: projectId }, answer)
  const versionOf = useEditVersion(opened ?? undefined, (plan) => planBody(planForm(plan)))
  const [form, setForm] = useState(() => (opened || answer.approvers.length !== 1 ? planForm(opened) : { ...planForm(null), approverId: answer.approvers[0]!.userId! }))
  const [tried, setTried] = useState(false)
  const [others, setOthers] = useState<OtherFeatures | 'failed'>([])
  const { orgId, documentId } = params
  useEffect(() => {
    let closed = false
    client.call('specs.features.tree', { params: { orgId, projectId } }).then(
      (tree) => void (closed || setOthers(tree.items.filter((f) => f.id !== documentId))),
      () => void (closed || setOthers('failed')),
    )
    return () => {
      closed = true
    }
  }, [client, orgId, projectId, documentId])
  const make = useMemo(() => new Submitter((body: PlanRetirementBody, idempotencyKey) => client.call('specs.retirement.plan', { params: { orgId, documentId }, body }, { idempotencyKey })), [client, orgId, documentId])
  const faults = planFaults(form, answer.today, opened)

  function submit() {
    setTried(true)
    const wrong = PLAN_FIELDS.find((f) => faults[f])
    if (wrong) return focus(`${id}-${wrong}`)
    void run(async () => {
      if (opened) {
        const body = planChange(opened, form)
        if (!body) return onClose()
        return onDone(await client.call('specs.retirement.change', { params, body: { ...body, version: versionOf(opened, answer.plan ?? opened, body) } }), 'specs.retirement.said.saved')
      }
      const outcome = await make.submit(planBody(form))
      if (outcome.kind === 'failed') throw outcome.error
      if (outcome.kind === 'done') onDone(outcome.value, 'specs.retirement.said.planned')
    })
  }
  return (
    <SettingsDialog
      name="retirement-plan"
      title={t(opened ? 'specs.retirement.plan.changeTitle' : 'specs.retirement.plan.newTitle', { title: answer.feature.title })}
      description={<p>{t(opened ? 'specs.retirement.plan.changeIntro' : 'specs.retirement.plan.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-retirement-save="">{t(busy ? 'specs.retirement.plan.busy' : opened ? 'specs.retirement.plan.save' : 'specs.retirement.plan.ask')}</PrimaryButton>
        </>
      }
    >
      <PlanFields id={id} form={form} faults={tried ? faults : {}} answer={named} others={others === 'failed' ? [] : others} busy={busy} onChange={(field, value) => setForm((now) => ({ ...now, [field]: value }))} />
      {others === 'failed' && <p className="text-label-sm text-foreground/70" data-retirement-no-features="">{t('specs.retirement.plan.featuresFailed')}</p>}
      {answer.approvers.length === 0 && <p role="status" className="text-label-sm text-destructive" data-retirement-nobody="">{t('specs.retirement.plan.nobody')}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ── one answer with a note ──────────────────────────────────────────────────

export type AnswerKind = 'approve' | 'refuse' | 'withdraw' | 'back'
const ANSWERS = {
  approve: { title: 'specs.retirement.answer.approveTitle', save: 'specs.retirement.action.approve', said: 'specs.retirement.said.approved', note: 'specs.retirement.answer.note', needed: false, max: L.noteChars },
  refuse: { title: 'specs.retirement.answer.refuseTitle', save: 'specs.retirement.action.refuse', said: 'specs.retirement.said.refused', note: 'specs.retirement.answer.reason', needed: true, max: L.noteChars },
  withdraw: { title: 'specs.retirement.withdraw.title', save: 'specs.retirement.action.withdraw', said: 'specs.retirement.said.withdrawn', note: null, needed: false, max: 0 },
  back: { title: 'specs.retirement.back.title', save: 'specs.retirement.action.bringBack', said: 'specs.retirement.said.back', note: 'specs.retirement.back.reason', needed: true, max: L.reasonChars },
} as const satisfies Record<AnswerKind, { title: string; save: string; said: string; note: string | null; needed: boolean; max: number }>

/** `plan`: the one the person has read. When it is another one meanwhile the server refuses, and they read that one first. */
export function AnswerDialog({ client, params, answer, plan, kind, onClose, onDone, onStale }: DialogProps & { plan: RetirementPlan; kind: AnswerKind }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const id = useId()
  const { busy, problem, run } = useSend(onStale)
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const of = ANSWERS[kind]
  const wrong = of.needed || note.trim() !== '' ? textFault(note, of.max) : null
  const text: Record<AnswerKind, ReactNode> = {
    approve: plan.retireOn > answer.today ? t('specs.retirement.answer.approveText', { day: day(plan.retireOn) }) : t('specs.retirement.answer.approveNow'),
    refuse: t('specs.retirement.answer.refuseText', { name: plan.askedBy.name ?? t('specs.members.unnamed') }),
    withdraw: t('specs.retirement.withdraw.text'),
    back: t('specs.retirement.back.text'),
  }
  const { version } = plan
  const send = () => {
    if (kind === 'withdraw') return client.call('specs.retirement.withdraw', { params, body: { version } })
    if (kind === 'back') return client.call('specs.retirement.bringBack', { params, body: { version, reason: note.trim() } })
    return client.call('specs.retirement.decide', { params, body: { version, decision: kind, note: note.trim() || null } })
  }
  const Save = kind === 'withdraw' || kind === 'refuse' ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name={`retirement-${kind}`}
      title={t(of.title, { title: answer.feature.title })}
      description={<p>{text[kind]}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (wrong) return focus(`${id}-note`)
        void run(async () => onDone(await send(), of.said))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <Save type="submit" disabled={busy} aria-disabled={busy} data-retirement-save="">{t(busy ? 'specs.retirement.plan.busy' : of.save)}</Save>
        </>
      }
    >
      {of.note && <TextField id={`${id}-note`} label={t(of.note)} fault={tried && wrong ? t(wrong.key, wrong.values) : null} value={note} busy={busy} autoFocus onChange={setNote} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ── open work ───────────────────────────────────────────────────────────────

export interface OpenWork {
  kind: 'spec' | 'work_item'
  id: string
  title: string
  answer: RetirementWorkAnswer | null
}

/** What stands behind the form: somebody else may answer while it is open. */
const answerNow = ({ specs }: FeatureRetirement, work: OpenWork): RetirementWorkAnswer | null =>
  (work.kind === 'spec' ? specs : specs.flatMap((s) => s.items)).find((one) => one.id === work.id)?.answer ?? null

export function WorkDialog({ client, params, answer, work, onClose, onDone, onStale }: DialogProps & { work: OpenWork }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSend(onStale)
  const now = answerNow(answer, work)
  const { send, isTold } = useOpenedWith(now?.at ?? null)
  const [decision, setDecision] = useState<RetirementWorkDecision | null>(work.answer?.decision ?? null)
  const [note, setNote] = useState(work.answer?.note ?? '')
  const wrong = decision && note.trim() !== '' ? textFault(note, L.noteChars) : null
  const none = work.kind === 'spec' ? 'specs.retirement.work.undecided' : 'specs.retirement.work.followsSpec'
  return (
    <SettingsDialog
      name="retirement-work"
      title={t('specs.retirement.work.dialogTitle', { title: work.title })}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (wrong) return focus(`${id}-note`)
        void run(async () => {
          const body = { kind: work.kind, id: work.id, decision, note: decision ? note.trim() || null : null }
          onDone(await send((expectedUpdatedAt) => client.call('specs.retirement.decideWork', { params, body: { ...body, expectedUpdatedAt } })), 'specs.retirement.said.saved')
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-retirement-save="">{t(busy ? 'specs.retirement.plan.busy' : 'specs.retirement.work.save')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.retirement.work.choice')}</legend>
        {[...RETIREMENT_WORK_DECISIONS, null].map((d) => (
          <label key={d ?? 'none'} className="inline-flex items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-decision`} value={d ?? ''} className="size-4 shrink-0" checked={decision === d} disabled={busy} onChange={() => setDecision(d)} />
            {t(d ? DECISION_KEYS[d] : none)}
          </label>
        ))}
      </fieldset>
      {decision && <TextField id={`${id}-note`} label={t('specs.retirement.work.note')} fault={wrong ? t(wrong.key, wrong.values) : null} value={note} busy={busy} onChange={setNote} />}
      <SpecsProblemNotice problem={problem} />
      {isTold && <SavedMeanwhile by={now?.by.name}>{now && [t(DECISION_KEYS[now.decision]), now.note].filter(Boolean).join('\n')}</SavedMeanwhile>}
    </SettingsDialog>
  )
}
