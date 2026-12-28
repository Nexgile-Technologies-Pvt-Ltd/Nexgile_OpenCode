/**
 * **Urgent fix** (IMP-5): a button and the dialog it opens. One line says what was fixed; the pull request and who
 * writes the spec are optional, so a fix is recorded in seconds. From a work item, the line starts with its title and
 * the item itself is marked instead of a new bug. Recording opens the fix's page.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Siren } from 'lucide-react'
import { URGENT_FIX_LIMITS, type CreateUrgentFixBody, type SpecProjectDetail, type UrgentFix, type UrgentFixList } from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { urgentFixesPath, urgentFixPath } from '../paths'
import { projectAllows } from '../permissions'
import { Submitter } from '../submission'
import { dayWords, urgentFixProblem, type OwnerChoice, type UrgentFixProblem } from './model'
import { FIELD, Labelled } from './parts'
import { useOwners } from './useOwners'

export interface RecordValues {
  text: string
  pullRequestUrl: string
  ownerId: string
}

export interface RecordFormProps {
  orgSlug: string
  projectKey: string
  values: RecordValues
  owners: readonly OwnerChoice[]
  /** The project's settings and open debts; null until they are read (recording does not wait for them). */
  list: Pick<UrgentFixList, 'settings' | 'counts' | 'blocked'> | null
  /** The key of the work item that is marked; null: a new bug is made. */
  itemKey: string | null
  now: number
  problem: UrgentFixProblem | null
  onChange(values: RecordValues): void
}

export function RecordForm({ orgSlug, projectKey, values, owners, list, itemKey, now, problem, onChange }: RecordFormProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const set = (change: Partial<RecordValues>) => onChange({ ...values, ...change })
  return (
    <>
      {list?.blocked && <p className="rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-urgent-blocked="">{t('specs.urgentFixes.blocked', { count: list.counts.open })}</p>}
      <TextField
        id={`${id}-text`}
        label={t('specs.urgentFixes.field.text')}
        value={values.text}
        maxLength={URGENT_FIX_LIMITS.textChars}
        autoComplete="off"
        autoFocus
        placeholder={t('specs.urgentFixes.record.textExample')}
        onChange={event => set({ text: event.target.value.replace(/[\r\n]+/g, ' ') })}
        data-urgent-text=""
      />
      <TextField
        id={`${id}-pr`}
        type="url"
        label={t('specs.urgentFixes.field.pullRequestOptional')}
        value={values.pullRequestUrl}
        maxLength={URGENT_FIX_LIMITS.urlChars}
        autoComplete="off"
        spellCheck={false}
        hint={t('specs.urgentFixes.record.pullRequestHint')}
        onChange={event => set({ pullRequestUrl: event.target.value })}
        data-urgent-pr=""
      />
      <Labelled id={`${id}-owner`} label={t('specs.urgentFixes.field.owner')}>
        <select id={`${id}-owner`} className={FIELD} value={values.ownerId} onChange={event => set({ ownerId: event.target.value })} data-urgent-owner="">
          {owners.map(o => <option key={o.userId} value={o.userId}>{o.name}</option>)}
        </select>
      </Labelled>
      <p className="text-label-sm text-foreground/70" data-urgent-due="">
        {itemKey ? t('specs.urgentFixes.record.marks', { key: itemKey }) : t('specs.urgentFixes.record.makes')}{' '}
        {list && t('specs.urgentFixes.owedBy', { date: dayWords(addWorkingDays(new Date(now).toISOString().slice(0, 10), list.settings.workingDays), i18n.language) })}
      </p>
      <SpecsProblemNotice problem={problem} />
      {problem?.fixId && <ShellLink href={urgentFixPath(orgSlug, projectKey, problem.fixId)} className="w-fit text-label-sm underline underline-offset-2" data-urgent-recorded-already="">{t('specs.urgentFixes.record.openRecorded')}</ShellLink>}
    </>
  )
}

export function RecordUrgentFixDialog({ org, project, client, item, onClose }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; item?: { id: string; key: string; title: string }; onClose(): void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? ''
  const owners = useOwners(client, org.orgId, project, me)
  const [values, setValues] = useState<RecordValues>({ text: item?.title.slice(0, URGENT_FIX_LIMITS.textChars) ?? '', pullRequestUrl: '', ownerId: me })
  const [list, setList] = useState<UrgentFixList | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<UrgentFixProblem | null>(null)
  const submitter = useMemo(
    () => new Submitter<CreateUrgentFixBody, UrgentFix>((body, idempotencyKey) => client.call('specs.urgentFixes.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )

  useEffect(() => {
    let live = true
    client.call('specs.urgentFixes.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 1 } }).then(
      value => live && setList(value),
      () => {},
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id])

  const ready = values.text.trim() !== '' && !list?.blocked
  async function record() {
    if (submitter.busy || !ready) return
    setBusy(true)
    setProblem(null)
    const url = values.pullRequestUrl.trim()
    const outcome = await submitter.submit({ text: values.text.trim(), ...(url ? { pullRequestUrl: url } : {}), ...(values.ownerId !== me ? { ownerId: values.ownerId } : {}), ...(item ? { workItemId: item.id } : {}) })
    if (outcome.kind === 'done') {
      onClose()
      navigateShell(urgentFixPath(org.slug, project.key, outcome.value.id))
    } else if (outcome.kind === 'failed') {
      setProblem(urgentFixProblem(outcome.error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="urgent-fix"
      wide
      busy={busy}
      title={t('specs.urgentFixes.record.title')}
      description={<p>{t('specs.urgentFixes.record.description')}</p>}
      onClose={onClose}
      onSubmit={() => void record()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-urgent-record="">{busy ? t('specs.urgentFixes.record.saving') : t('specs.urgentFixes.record.save')}</PrimaryButton>
        </>
      }
    >
      <RecordForm orgSlug={org.slug} projectKey={project.key} values={values} owners={owners} list={list} itemKey={item?.key ?? null} now={serverNow()} problem={problem} onChange={setValues} />
    </SettingsDialog>
  )
}

/** Beside a project's work items: the way to its urgent fixes, and the button. */
export function UrgentFixActions({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  if (!useFlag('specs.urgent_fixes', org.orgId)) return null
  return (
    <>
      <ShellLink href={urgentFixesPath(org.slug, project.key)} className="text-label-sm underline underline-offset-2" data-urgent-fixes-link="">{t('specs.urgentFixes.title')}</ShellLink>
      <UrgentFixButton org={org} project={project} client={client} className="h-9 !px-3 text-label-sm" />
    </>
  )
}

/** The button with its dialog, for people who may change work items, while `specs.urgent_fixes` is on. */
interface UrgentFixButtonProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  item?: { id: string; key: string; title: string }
  className?: string
}

/** The same for a menu of the page: null for who may not record one, or while it is switched off. */
export function useUrgentFix({ org, project, client, item }: Omit<UrgentFixButtonProps, 'className'>) {
  const on = useFlag('specs.urgent_fixes', org.orgId)
  const [open, setOpen] = useState(false)
  if (!on || !projectAllows(project, 'workItem.write')) return null
  return { start: () => setOpen(true), dialog: open && <RecordUrgentFixDialog org={org} project={project} client={client} item={item} onClose={() => setOpen(false)} /> }
}

export function UrgentFixButton({ className = '', ...props }: UrgentFixButtonProps) {
  const { t } = useTranslation()
  const fix = useUrgentFix(props)
  if (!fix) return null
  return (
    <>
      <SecondaryButton className={`gap-2 ${className}`} onClick={fix.start} data-urgent-fix-open="">
        <Siren aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t('specs.urgentFixes.record.title')}
      </SecondaryButton>
      {fix.dialog}
    </>
  )
}
