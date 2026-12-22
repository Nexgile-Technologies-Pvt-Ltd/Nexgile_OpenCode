/**
 * A spec's approval policy (SPC-07 step 1), for the project's owners and admins: the roles whose people may approve,
 * the project's editors and up named as approvers, how many approvals a phase needs (1 to 5, and not more than the
 * people who may approve: 422 `not_enough_approvers`), and whether open comments or pending suggestions block an
 * approval. RPL-2: for a spec that moves data, whether its last approval waits for a rehearsal in which every check
 * held. Save sends only what changed. Lowering the number approves nothing by itself (Finish approval does);
 * taking someone out withdraws their open approvals.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, APPROVER_ROLES, type ApprovalPolicy, type SpecProjectMember, type UpdateApprovalPolicyBody } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ROLE_KEYS, SpecsProblemNotice } from '../components/parts'
import type { ApprovalCallTarget } from './ApproveDialog'
import { approvalProblem, nameOf, type ApprovalProblem } from './model'

const EDITOR_AND_UP = new Set(['owner', 'admin', 'editor'])

/** The fields that differ from `before` (an empty object when nothing changed). */
export function policyChanges(before: ApprovalPolicy, after: ApprovalPolicy): Partial<ApprovalPolicy> {
  const out: Partial<ApprovalPolicy> = {}
  const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))
  if (!sameSet(before.approverRoles, after.approverRoles)) out.approverRoles = after.approverRoles
  if (!sameSet(before.approvers, after.approvers)) out.approvers = after.approvers
  if (before.required !== after.required) out.required = after.required
  if (before.blockOnOpenComments !== after.blockOnOpenComments) out.blockOnOpenComments = after.blockOnOpenComments
  if (before.requireRehearsal !== after.requireRehearsal) out.requireRehearsal = after.requireRehearsal
  if ((before.requireBreakingChangeReasons ?? false) !== (after.requireBreakingChangeReasons ?? false)) out.requireBreakingChangeReasons = after.requireBreakingChangeReasons ?? false
  if (before.blockOnPendingSuggestions !== after.blockOnPendingSuggestions) out.blockOnPendingSuggestions = after.blockOnPendingSuggestions
  return out
}

export function ApprovalPolicyDialog({ target, projectId, policy, movesData, hasContracts = false, onClose, onDone }: { target: ApprovalCallTarget; projectId: string; policy: ApprovalPolicy; movesData: boolean; hasContracts?: boolean; onClose(): void; onDone(policy: ApprovalPolicy): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState<ApprovalPolicy>({ ...policy, approverRoles: [...policy.approverRoles], approvers: [...policy.approvers] })
  const [members, setMembers] = useState<SpecProjectMember[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  // the project's editors and up, who can be named as approvers
  useEffect(() => {
    let alive = true
    void (async () => {
      const out: SpecProjectMember[] = []
      let cursor: string | undefined
      try {
        for (let page = 0; page < 5; page += 1) {
          const answer = await target.client.call('specs.members.list', { params: { orgId: target.orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
          out.push(...answer.items.filter((m) => EDITOR_AND_UP.has(m.role)))
          if (!answer.nextCursor) break
          cursor = answer.nextCursor
        }
      } catch {
        // the named approvers stay as they are; the list is only for adding people
      }
      if (alive) setMembers(out)
    })()
    return () => {
      alive = false
    }
  }, [target.client, target.orgId, projectId])

  const required = Number.isInteger(values.required) && values.required >= APPROVAL_LIMITS.requiredMin && values.required <= APPROVAL_LIMITS.requiredMax
  const changes = policyChanges(policy, values)
  const someone = t('specs.approvals.someone')
  const known = new Map((members ?? []).map((m) => [m.userId, m]))
  // people named who are not listed (no longer editors): shown so they can be taken out
  const people = [...(members ?? []), ...values.approvers.filter((u) => !known.has(u)).map((userId) => ({ userId, displayName: null, role: null }))]

  async function save() {
    if (running.current || !required) return
    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const saved = await target.client.call('specs.approvals.updatePolicy', { params: { orgId: target.orgId, specId: target.specId }, body: changes as UpdateApprovalPolicyBody })
      if (open.current) onDone(saved)
    } catch (error) {
      if (open.current) setProblem(approvalProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const toggle = <T extends string>(list: readonly T[], item: T, on: boolean): T[] => (on ? [...list.filter((x) => x !== item), item] : list.filter((x) => x !== item))
  return (
    <SettingsDialog
      name="approval-policy"
      title={t('specs.approvals.policy.title')}
      description={<p>{t('specs.approvals.policy.description')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !required} aria-disabled={busy} data-approval-policy-save="">
            {busy ? t('specs.approvals.policy.saving') : t('specs.approvals.policy.save')}
          </PrimaryButton>
        </>
      }
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.roles')}</legend>
        {APPROVER_ROLES.map((role) => (
          <label key={role} className="flex items-center gap-2 text-label-sm">
            <input type="checkbox" checked={values.approverRoles.includes(role)} disabled={busy} onChange={(event) => setValues({ ...values, approverRoles: toggle(values.approverRoles, role, event.target.checked) })} data-policy-role={role} />
            {t(ROLE_KEYS[role])}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.people')}</legend>
        <p className="text-label-sm text-foreground/70">{t('specs.approvals.policy.peopleHint')}</p>
        {members === null && <p className="text-label-sm text-foreground/70">{t('specs.approvals.policy.loadingPeople')}</p>}
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
          {people.map((person) => (
            <label key={person.userId} className="flex items-center gap-2 text-label-sm">
              <input
                type="checkbox"
                checked={values.approvers.includes(person.userId)}
                disabled={busy || (!person.role && !values.approvers.includes(person.userId))}
                onChange={(event) => setValues({ ...values, approvers: toggle(values.approvers, person.userId, event.target.checked) })}
                data-policy-person={person.userId}
              />
              <span>
                {nameOf(person.displayName, someone)}
                {person.role ? <span className="text-foreground/70"> · {t(ROLE_KEYS[person.role])}</span> : <span className="text-foreground/70"> · {t('specs.approvals.policy.notEditor')}</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-required`} className="text-label-sm font-medium">{t('specs.approvals.policy.required')}</label>
        <input
          id={`${id}-required`}
          type="number"
          inputMode="numeric"
          min={APPROVAL_LIMITS.requiredMin}
          max={APPROVAL_LIMITS.requiredMax}
          value={Number.isFinite(values.required) ? values.required : ''}
          disabled={busy}
          aria-invalid={required ? undefined : true}
          aria-describedby={`${id}-required-hint`}
          onChange={(event) => setValues({ ...values, required: event.target.value === '' ? Number.NaN : Number(event.target.value) })}
          className={`h-9 w-24 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${required ? 'border-border' : 'border-destructive'}`}
          data-policy-required=""
        />
        <p id={`${id}-required-hint`} className={`text-label-sm ${required ? 'text-foreground/70' : 'text-destructive'}`}>
          {t('specs.approvals.policy.requiredHint', { min: APPROVAL_LIMITS.requiredMin, max: APPROVAL_LIMITS.requiredMax })}
        </p>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.blocks')}</legend>
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={values.blockOnPendingSuggestions} disabled={busy} onChange={(event) => setValues({ ...values, blockOnPendingSuggestions: event.target.checked })} data-policy-block="suggestions" />
          {t('specs.approvals.policy.blockSuggestions')}
        </label>
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={values.blockOnOpenComments} disabled={busy} onChange={(event) => setValues({ ...values, blockOnOpenComments: event.target.checked })} data-policy-block="comments" />
          {t('specs.approvals.policy.blockComments')}
        </label>
        {/* RPL-2: only for a spec that moves data; one whose table of checks was taken out can still turn it off */}
        {(movesData || policy.requireRehearsal) && (
          <label className="flex items-center gap-2 text-label-sm">
            <input type="checkbox" checked={values.requireRehearsal} disabled={busy} onChange={(event) => setValues({ ...values, requireRehearsal: event.target.checked })} data-policy-block="rehearsal" />
            {t('specs.migration.policy.require')}
          </label>
        )}
        {/* DSI-1: only for a spec with an API contract; one whose contracts were deleted can still turn it off */}
        {(hasContracts || policy.requireBreakingChangeReasons) && (
          <label className="flex items-center gap-2 text-label-sm">
            <input type="checkbox" checked={values.requireBreakingChangeReasons === true} disabled={busy} onChange={(event) => setValues({ ...values, requireBreakingChangeReasons: event.target.checked })} data-policy-block="breaking-changes" />
            {t('specs.contracts.approval.policy')}
          </label>
        )}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
