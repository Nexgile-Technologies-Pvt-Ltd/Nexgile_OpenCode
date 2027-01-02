/**
 * The "Approvals" tab of a project's settings (SGN-1 step 7): the approval template the project's new specs start with,
 * and the organisation's approval templates.
 *
 * - The project's choice: Standard (one approval by an Owner or Admin) or one of the templates. Everyone who sees the
 *   project reads it; project admins and owners change it (`project.manage`), saved as it is chosen. A new spec gets a
 *   copy, so nothing here changes a spec that exists.
 * - The templates: every member reads them; the organisation's owners and admins make, change and delete them, with the
 *   same fields as a spec's Approval settings (`PolicyFields`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_TEMPLATE_LIMITS, type ApprovalPolicy, type ApprovalTemplate, canWorkIn, DEFAULT_APPROVAL_POLICY, memberAllows, SPEC_PHASES, type SpecProjectDetail } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { settingsNow } from '../../settings/merge-settings'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useStable } from '../../shell/use-stable'
import { NotRead, useChoices } from '../components/choices'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { SPECS_CONTROL, SPECS_FIELD } from '../components/SpecsScreen'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople } from '../org-people'
import { projectAllows } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import { PolicySummary } from './ApprovalsPanel'
import { approvalProblem } from './model'
import { draftComplete, draftOf, policyOfBoth, policyOfDraft, shortOf, stepIdsOf, type PolicyCandidate, type PolicyDraft } from './policy-draft'
import { PeopleNotRead, PolicyFields } from './PolicyFields'

const STANDARD = 'standard'
/** Who can be named in a template: the organisation's roles that may approve in a project at all. */

/** The sentence of a failed call about a template. */
export function templateProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict' && reasonOf(error) === 'name_taken') return { key: 'specs.approvals.templates.errors.nameTaken' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'approval_templates') return { key: 'specs.approvals.templates.errors.full', values: { max: APPROVAL_TEMPLATE_LIMITS.perOrg } }
  return approvalProblem(error)
}

type Loaded = { status: 'loading' } | { status: 'ready'; templates: ApprovalTemplate[]; chosen: string | null } | { status: 'error'; problem: SpecsProblem }
type Open = { kind: 'edit'; template: ApprovalTemplate | null } | { kind: 'delete'; template: ApprovalTemplate } | null

export function ApprovalsSettings({ org, project, client, onNotAllowed: tellNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const onNotAllowed = useStable(tellNotAllowed)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const round = useRef(0)
  const running = useRef(false)

  const failed = useCallback((error: unknown) => {
    const found = templateProblem(error)
    if (found.notAllowed) onNotAllowed()
    return found
  }, [onNotAllowed])

  const load = useCallback(async (quiet: boolean) => {
    const mine = ++round.current
    if (!quiet) setLoaded({ status: 'loading' })
    try {
      const [list, chosen] = await Promise.all([
        client.call('specs.approvalTemplates.list', { params: { orgId: org.orgId } }),
        client.call('specs.approvalDefault.get', { params: { orgId: org.orgId, projectId: project.id } }),
      ])
      if (mine === round.current) setLoaded({ status: 'ready', templates: list.items, chosen: chosen.templateId })
    } catch (error) {
      if (mine !== round.current) return
      const problem = failed(error)
      // what is on the screen stays when only a later read fails
      setLoaded((now) => (quiet && now.status === 'ready' ? now : { status: 'error', problem }))
    }
  }, [client, failed, org.orgId, project.id])

  useEffect(() => {
    void load(false)
  }, [load])
  useChangedSettings(org.orgId, project.id, ['specs.approval_default.changed'], () => void load(true))

  async function choose(value: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setSaved(false)
    setProblem(null)
    try {
      await client.call('specs.approvalDefault.put', { params: { orgId: org.orgId, projectId: project.id }, body: { templateId: value === STANDARD ? null : value } })
      setSaved(true)
    } catch (error) {
      // another window deleted it
      setProblem(codeOf(error) === 'validation_failed' ? { key: 'specs.approvals.templates.errors.gone' } : failed(error))
    } finally {
      await load(true)
      running.current = false
      setBusy(false)
    }
  }

  /** `changed`: the template as it is saved now. The page has it at once, not only with its next answer: the dialog opened again shows it. */
  const done = (changed?: ApprovalTemplate) => {
    if (changed) setLoaded((now) => (now.status === 'ready' ? { ...now, templates: now.templates.map((each) => (each.id === changed.id ? changed : each)) } : now))
    setOpen(null)
    setSaved(false)
    void load(true)
  }

  return (
    <div className="flex min-w-0 flex-col gap-4" data-approvals-settings="">
      <ProjectSettingsHeading title={t('specs.approvals.templates.title')} description={t('specs.approvals.templates.description')} />
      {loaded.status === 'loading' && <SkeletonRows rows={4} label={t('specs.approvals.templates.loading')} />}
      {loaded.status === 'error' && <SpecsProblemNotice problem={loaded.problem} onRetry={() => void load(false)} />}
      {loaded.status === 'ready' && (
        <ApprovalsSettingsView
          templates={loaded.templates}
          chosen={loaded.chosen}
          canChoose={projectAllows(project, 'project.manage')}
          canManage={memberAllows(org, 'specs.manage')}
          busy={busy}
          saved={saved}
          problem={problem}
          onChoose={(value) => void choose(value)}
          onOpen={setOpen}
        />
      )}
      {open?.kind === 'edit' && <TemplateDialog org={org} client={client} template={open.template} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'delete' && <DeleteTemplateDialog orgId={org.orgId} client={client} template={open.template} onClose={() => setOpen(null)} onDone={done} />}
    </div>
  )
}

/** The tab once it is read (unit tests render it with `react-dom/server`). */
export function ApprovalsSettingsView({ templates, chosen, canChoose, canManage, busy = false, saved = false, problem = null, onChoose, onOpen }: {
  templates: readonly ApprovalTemplate[]
  chosen: string | null
  canChoose: boolean
  canManage: boolean
  busy?: boolean
  saved?: boolean
  problem?: SpecsProblem | null
  onChoose(value: string): void
  onOpen(open: Open): void
}) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const full = templates.length >= APPROVAL_TEMPLATE_LIMITS.perOrg
  const current = templates.find((x) => x.id === chosen)
  return (
    <>
      <section className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-2`} data-approval-default={chosen ?? STANDARD}>
        <label htmlFor={`${id}-default`} className="text-label-sm font-medium">{t('specs.approvals.templates.default')}</label>
        <select
          id={`${id}-default`}
          value={chosen ?? STANDARD}
          disabled={!canChoose || busy}
          aria-describedby={`${id}-default-hint`}
          onChange={(event) => onChoose(event.target.value)}
          className={`${SPECS_FIELD} max-w-md`}
          data-approval-default-choice=""
        >
          <option value={STANDARD}>{t('specs.approvals.templates.standard')}</option>
          {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        {current ? <PolicySummary policy={current.policy} phases={SPEC_PHASES} /> : <p className="text-label-sm text-muted-foreground">{t('specs.approvals.templates.standardNote')}</p>}
        <p id={`${id}-default-hint`} className="text-label-sm text-muted-foreground">
          {t('specs.approvals.templates.defaultHint')}
          {!canChoose && ` ${who('specs.approvals.templates.defaultReadOnly')}`}
        </p>
        <div role="status" data-press-result="" className="text-label-sm empty:hidden">{saved && t('specs.approvals.templates.chosen')}</div>
        <SpecsProblemNotice problem={problem} />
      </section>
      <section aria-labelledby={`${id}-list`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`} data-approval-templates={templates.length}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
            <h3 id={`${id}-list`} className="text-label font-semibold">{t('specs.approvals.templates.list')}</h3>
            <p className="text-label-sm text-muted-foreground">{t('specs.approvals.templates.listHint')}</p>
          </div>
          {canManage && (
            <PrimaryButton className={SPECS_CONTROL} disabled={full} aria-describedby={full ? `${id}-full` : undefined} onClick={() => onOpen({ kind: 'edit', template: null })} data-approval-template-new="">
              {t('specs.approvals.templates.add')}
            </PrimaryButton>
          )}
        </div>
        {/* the button is off at the limit: say why, as the server would */}
        {canManage && full && <p id={`${id}-full`} className="text-label-sm text-muted-foreground" data-approval-templates-full="">{t('specs.approvals.templates.errors.full', { max: APPROVAL_TEMPLATE_LIMITS.perOrg })}</p>}
        {templates.length === 0 && <p className="text-label-sm text-muted-foreground" data-approval-templates-empty="">{t('specs.approvals.templates.none')}</p>}
        {templates.length > 0 && (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {templates.map((x) => (
              <li key={x.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-3" data-approval-template={x.id}>
                <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                  <p className="break-words text-label-sm font-medium">{x.name}</p>
                  <PolicySummary policy={x.policy} phases={SPEC_PHASES} />
                  {x.projects > 0 && <p className="text-label-sm text-muted-foreground">{t('specs.approvals.templates.usedBy', { count: x.projects })}</p>}
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <SecondaryButton className={SPECS_CONTROL} aria-label={t('specs.approvals.templates.editLabel', { name: x.name })} onClick={() => onOpen({ kind: 'edit', template: x })} data-approval-template-edit="">{t('specs.approvals.templates.edit')}</SecondaryButton>
                    <SecondaryButton className={SPECS_CONTROL} aria-label={t('specs.approvals.templates.deleteLabel', { name: x.name })} onClick={() => onOpen({ kind: 'delete', template: x })} data-approval-template-delete="">{t('specs.approvals.templates.delete')}</SecondaryButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

/** Make a template, or change one: its name and the fields of a policy. */
function TemplateDialog({ org, client, template, onClose, onDone }: { org: CurrentOrg; client: SpecsClient; template: ApprovalTemplate | null; onClose(): void; onDone(changed?: ApprovalTemplate): void }) {
  const { t } = useTranslation()
  const id = useId()
  const stepsAllowed = useFlag('specs.approval_steps', org.orgId)
  const openPoints = useFlag('specs.open_points', org.orgId)
  const impact = useFlag('specs.impact', org.orgId)
  const signatures = useFlag('specs.signatures', org.orgId)
  const plans = useFlag('specs.api_callers', org.orgId)
  const [name, setName] = useState(template?.name ?? '')
  // the policy the draft is made from; another one once somebody else saved meanwhile
  const [before, setBefore] = useState(template?.policy ?? DEFAULT_APPROVAL_POLICY)
  const [draft, setDraft] = useState<PolicyDraft>(() => draftOf(before))
  const [changedMeanwhile, setChangedMeanwhile] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  // without the list, roles can still be chosen
  const people = useChoices<PolicyCandidate>('people', useCallback(async () => {
    const answer = await loadOrgPeople(client, org.orgId)
    return answer.people.filter((p) => !p.accountDeleted && canWorkIn(p, 'specs')).map((p) => ({ userId: p.userId, displayName: p.displayName || (p.email ?? null) }))
  }, [client, org.orgId]))
  const candidates = people.items

  const short = useMemo(() => (candidates && candidates.length > 0 ? shortOf(draft, candidates) : []), [draft, candidates])
  const savedStepIds = useMemo(() => (template ? stepIdsOf(before) : []), [template, before])
  const trimmed = name.trim()
  const nameTooLong = trimmed.length > APPROVAL_TEMPLATE_LIMITS.nameChars
  const ready = trimmed !== '' && !nameTooLong && draftComplete(draft) && short.length === 0

  async function save() {
    if (running.current || !ready) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setChangedMeanwhile(false)
    const body = { name: trimmed, policy: policyOfDraft(draft) }
    try {
      let changed: ApprovalTemplate | undefined
      if (template) changed = await client.call('specs.approvalTemplates.update', { params: { orgId: org.orgId, templateId: template.id }, body: { ...body, expected: before } })
      else await client.call('specs.approvalTemplates.create', { params: { orgId: org.orgId }, body })
      if (open.current) onDone(changed)
    } catch (error) {
      if (!open.current) return
      const now = settingsNow<ApprovalPolicy>(error)
      if (now) {
        setDraft(policyOfBoth(draft, before, now))
        setBefore(now)
        setChangedMeanwhile(true)
      } else setProblem(templateProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="approval-template"
      title={t(template ? 'specs.approvals.templates.editTitle' : 'specs.approvals.templates.createTitle')}
      description={<p>{t(template ? 'specs.approvals.templates.editDescription' : 'specs.approvals.templates.defaultHint')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.templates.back')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy} data-approval-template-save="">
            {busy ? t('specs.approvals.templates.saving') : t('specs.approvals.templates.save')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.approvals.templates.name')}</label>
        <input
          id={`${id}-name`}
          autoFocus
          value={name}
          disabled={busy}
          maxLength={APPROVAL_TEMPLATE_LIMITS.nameChars + 20}
          aria-invalid={nameTooLong ? true : undefined}
          aria-describedby={`${id}-name-hint`}
          onChange={(event) => setName(event.target.value)}
          className={`h-9 w-full rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${nameTooLong ? 'border-destructive' : 'border-border'}`}
          data-approval-template-name=""
        />
        <p id={`${id}-name-hint`} className={`text-label-sm ${nameTooLong ? 'text-destructive' : 'text-foreground/70'}`}>{t('specs.approvals.templates.nameHint', { max: APPROVAL_TEMPLATE_LIMITS.nameChars })}</p>
      </div>
      <PeopleNotRead.Provider value={people.problem && <NotRead choices={people} />}>
        <PolicyFields draft={draft} onChange={(next) => { setDraft(next); setProblem(null) }} openPoints={openPoints} candidates={candidates} phases={SPEC_PHASES} short={short} stepsAllowed={stepsAllowed} savedStepIds={savedStepIds} contracts impact={impact} signatures={signatures} plans={plans} busy={busy} peopleHint={t('specs.approvals.templates.peopleHint')} alone={org.personal} />
      </PeopleNotRead.Provider>
      {changedMeanwhile && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function DeleteTemplateDialog({ orgId, client, template, onClose, onDone }: { orgId: string; client: SpecsClient; template: ApprovalTemplate; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  async function remove() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.approvalTemplates.delete', { params: { orgId, templateId: template.id } })
      onDone()
    } catch (error) {
      // someone else deleted it: it is gone, as asked
      if (codeOf(error) === 'not_found') return onDone()
      setProblem(templateProblem(error))
      setBusy(false)
      running.current = false
    }
  }
  return (
    <SettingsDialog
      name="approval-template-delete"
      title={t('specs.approvals.templates.deleteTitle', { name: template.name })}
      description={<p>{template.projects > 0 ? t('specs.approvals.templates.deleteTextUsed', { count: template.projects }) : t('specs.approvals.templates.deleteText')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.templates.back')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-approval-template-delete-confirm="">
            {busy ? t('specs.approvals.templates.deleting') : t('specs.approvals.templates.deleteConfirm')}
          </DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
