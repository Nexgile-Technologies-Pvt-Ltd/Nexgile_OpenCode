/**
 * The dialogs of change requests (SCP-3): **Send for decision** (with who decides), **Decide** (the organisation's
 * people and a person from outside use the same one), and the project's settings.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHANGE_REQUEST_DECISIONS, CHANGE_REQUEST_LIMITS, type ApprovalTemplate, type ChangeRequestDetail, type ChangeRequestList, type ChangeRequestOutcome, type ChangeRequestSettings } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { saveSettings } from '../../settings/merge-settings'
import { nameOf } from '../approvals/model'
import { SpecsProblemNotice } from '../components/parts'
import { useOpenedWith } from '../components/SavedMeanwhile'
import { FIELD } from '../demands/parts'
import { dayWords } from '../deputies/model'
import { useOneAction } from '../hooks/useOneAction'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { changeProblem, DECISION_KEYS, sendProblem } from './model'
import { AskedOtherwise, type AskedRequest, type ChangesClient } from './parts'

const L = CHANGE_REQUEST_LIMITS

/** Who decides by the project's rule: "Legal: Ada, Bo (1 approval)", or the names without steps. One of them is "Ada or Bo", two are "2 of Ada and Bo". */
export function Deciders({ steps }: { steps: NonNullable<ChangeRequestDetail['deciders']>['steps'] }) {
  const { t, i18n } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col gap-1 text-label-sm text-foreground/70" data-change-deciders={steps.length}>
      {steps.map((step, i) => {
        const names = step.people.map((name) => name ?? t('specs.members.unnamed'))
        const who = names.length === 0 ? t('specs.changes.send.nobody') : formatList(step.more > 0 ? [...names, t('specs.changes.send.more', { count: step.more })] : names, { locale: i18n.language || 'en', type: step.required > 1 ? 'conjunction' : 'disjunction' })
        return (
          <li key={i} className="min-w-0 wrap-anywhere" dir="auto">
            {step.name && <span className="font-medium">{step.name}: </span>}
            {step.required > 1 ? t('specs.changes.send.several', { count: step.required, who }) : who}
          </li>
        )
      })}
    </ul>
  )
}

export interface SendDialogProps {
  detail: ChangeRequestDetail
  /** The request as it is now: the first press sends the one that was there when the dialog opened, or nothing. */
  request: AskedRequest
  onClose(): void
  onSend(outsideUserId: string | null, version: number): Promise<void>
}

export function SendDialog({ detail, request, onClose, onSend }: SendDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(changeProblem)
  const { send } = useOpenedWith(request.version)
  const deciders = detail.deciders
  const outside = deciders?.outside ?? []
  const [who, setWho] = useState<'project' | 'outside'>('project')
  const [person, setPerson] = useState('')
  const [tried, setTried] = useState(false)
  const fault = tried && who === 'outside' && !person ? t('specs.changes.send.choosePerson') : null
  return (
    <SettingsDialog
      name="send-change-request"
      title={t('specs.changes.send.title', { key: detail.request.key })}
      description={<p>{t('specs.changes.send.intro')}</p>}
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (who === 'outside' && !person) return document.getElementById(`${id}-person`)?.focus()
        void run(() => send((version) => onSend(who === 'outside' ? person : null, version)))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-change-send-confirm="">{t(busy ? 'specs.changes.send.busy' : 'specs.changes.send.submit')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={busy}>
        <legend className="mb-2 text-label-sm font-medium">{t('specs.changes.send.who')}</legend>
        <div className="flex min-w-0 flex-col gap-1">
          {outside.length > 0 ? (
            <label className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-who`} autoFocus checked={who === 'project'} onChange={() => setWho('project')} data-change-who="project" />
              {t('specs.changes.send.project')}
            </label>
          ) : (
            <p className="text-label-sm">{t('specs.changes.send.project')}</p>
          )}
          <div className={outside.length > 0 ? 'pl-6' : ''}><Deciders steps={deciders?.steps ?? []} /></div>
        </div>
        {outside.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-who`} checked={who === 'outside'} onChange={() => setWho('outside')} data-change-who="outside" />
              {t('specs.changes.send.outside')}
            </label>
            {who === 'outside' && (
              <div className="flex min-w-0 flex-col gap-1 pl-6">
                <label htmlFor={`${id}-person`} className="sr-only">{t('specs.changes.send.person')}</label>
                <select id={`${id}-person`} value={person} onChange={(e) => setPerson(e.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={`${id}-person-said`} className={FIELD} data-change-outside="">
                  <option value="">{t('specs.changes.send.person')}</option>
                  {outside.map((p) => <option key={p.id} value={p.id}>{t('specs.guests.nameWithMark', { name: p.name ?? t('specs.members.unnamed'), domain: p.domain })}</option>)}
                </select>
                <p id={`${id}-person-said`} role={fault ? 'alert' : undefined} className={`text-label-sm ${fault ? 'text-destructive' : 'text-foreground/70'}`}>{fault ?? t('specs.changes.send.outsideNote')}</p>
              </div>
            )}
          </div>
        )}
      </fieldset>
      <AskedOtherwise request={request} />
      <SpecsProblemNotice problem={sendProblem(problem, who === 'outside')} />
    </SettingsDialog>
  )
}

export interface DecideDialogProps {
  /** The request as it is now: the decision is about the one that was there when the dialog opened, or the first press stores nothing. */
  request: AskedRequest
  /** SGN-8: whom the reader decides it for, when it is not their own turn. */
  standsInFor?: ChangeRequestDetail['standsInFor'] | undefined
  onClose(): void
  onDecide(decision: ChangeRequestOutcome, reason: string, version: number): Promise<void>
}

export function DecideDialog({ request, standsInFor, onClose, onDecide }: DecideDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(changeProblem)
  const { send } = useOpenedWith(request.version)
  const [decision, setDecision] = useState<ChangeRequestOutcome | null>(null)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const text = reason.trim()
  const reasonFault = Array.from(text).length > L.reasonChars ? t('specs.changes.form.tooLong', { max: L.reasonChars }) : tried && !text ? t('specs.changes.decide.reasonMissing') : null
  const noDecision = tried && decision === null
  return (
    <SettingsDialog
      name="decide-change-request"
      title={t('specs.changes.decide.title', { key: request.key })}
      description={
        <>
          <p>{t('specs.changes.decide.intro')}</p>
          {standsInFor && (
            <p dir="auto" data-change-decide-for={standsInFor.userId}>
              {t('specs.deputies.decide.explain', { name: nameOf(standsInFor.displayName, t('specs.approvals.someone')), until: dayWords(standsInFor.until, i18n.language || 'en') })}
            </p>
          )}
        </>
      }
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (decision === null) return document.getElementById(`${id}-accepted`)?.focus()
        if (!text || Array.from(text).length > L.reasonChars) return document.getElementById(`${id}-reason`)?.focus()
        void run(() => send((version) => onDecide(decision, text, version)))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-change-decide-confirm="">{t(busy ? 'specs.changes.decide.busy' : 'specs.changes.decide.submit')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-describedby={noDecision ? `${id}-decision-fault` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.changes.decide.decision')}</legend>
        {CHANGE_REQUEST_DECISIONS.map((d) => (
          <label key={d} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input id={`${id}-${d}`} type="radio" name={`${id}-decision`} className="mt-1 shrink-0" autoFocus={d === 'accepted'} checked={decision === d} onChange={() => setDecision(d)} data-change-decision={d} />
            <span className="flex min-w-0 flex-col"><span className="font-medium">{t(DECISION_KEYS[d].choose)}</span><span className="text-foreground/70">{t(DECISION_KEYS[d].note)}</span></span>
          </label>
        ))}
        {noDecision && <p id={`${id}-decision-fault`} role="alert" className="text-label-sm text-destructive">{t('specs.changes.decide.decisionMissing')}</p>}
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.changes.decide.reason')}</label>
        <textarea id={`${id}-reason`} rows={4} dir="auto" value={reason} disabled={busy} aria-invalid={reasonFault ? true : undefined} aria-describedby={reasonFault ? `${id}-reason-fault` : undefined} onChange={(e) => setReason(e.target.value)} className={`${FIELD} aria-[invalid]:border-destructive`} data-change-reason-input="" />
        {reasonFault && <p id={`${id}-reason-fault`} role="alert" className="text-label-sm text-destructive">{reasonFault}</p>}
        <PersonalDataHint text={reason} onHide={setReason} />
      </div>
      <AskedOtherwise request={request} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export interface ChangeSettingsDialogProps {
  client: ChangesClient
  orgId: string
  projectId: string
  settings: ChangeRequestList['settings']
  hasFrozen: boolean
  onClose(): void
  onSaved(settings: ChangeRequestList['settings']): void
}

/** What the project asks for after a frozen version, and who decides. */
export function ChangeSettingsDialog({ client, orgId, projectId, settings, hasFrozen, onClose, onSaved }: ChangeSettingsDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(changeProblem)
  const [before] = useState<ChangeRequestSettings>({ required: settings.required, templateId: settings.templateId })
  const [form, setForm] = useState(before)
  const [templates, setTemplates] = useState<readonly ApprovalTemplate[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    client.call('specs.approvalTemplates.list', { params: { orgId } }).then(
      (answer) => live && setTemplates(answer.items),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [client, orgId])
  // the one that is set stays a choice while the list is on its way, or cannot be read
  const listed = templates ?? []
  const own = settings.templateId && settings.templateName && !listed.some((x) => x.id === settings.templateId) ? [{ id: settings.templateId, name: settings.templateName }] : []
  return (
    <SettingsDialog
      name="change-request-settings"
      title={t('specs.changes.settings.title')}
      description={<p>{t('specs.changes.settings.intro')}</p>}
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          const saved = await saveSettings(form, before, (next, expected) => client.call('specs.changeRequests.settings', { params: { orgId, projectId }, body: { ...next, expected } }))
          onSaved({ ...saved, templateName: [...own, ...listed].find((x) => x.id === saved.templateId)?.name ?? null })
        })
      }
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-change-settings-save="">{t(busy ? 'specs.changes.saving' : 'specs.changes.save')}</PrimaryButton>
        </>
      }
    >
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" autoFocus className="mt-1 shrink-0" checked={form.required} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, required: e.target.checked }))} aria-describedby={`${id}-required`} data-change-required="" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">{t('specs.changes.settings.required')}</span>
          <span id={`${id}-required`} className="text-foreground/70">{t('specs.changes.settings.requiredNote')}{!hasFrozen && ` ${t('specs.changes.settings.noFrozen')}`}</span>
        </span>
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-template`} className="text-label-sm font-medium">{t('specs.changes.settings.template')}</label>
        <select id={`${id}-template`} value={form.templateId ?? ''} disabled={busy} aria-describedby={`${id}-template-hint`} onChange={(e) => setForm((f) => ({ ...f, templateId: e.target.value || null }))} className={FIELD} data-change-template="">
          <option value="">{t('specs.changes.settings.standard')}</option>
          {[...own, ...listed].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <p id={`${id}-template-hint`} className="text-label-sm text-foreground/70">{t(failed ? 'specs.changes.settings.templatesFailed' : 'specs.changes.settings.templateNote')}</p>
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
