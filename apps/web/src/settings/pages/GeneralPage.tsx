/**
 * `/o/<slug>/settings/general` (WEB-07 step 2): the organisation's name and URL name (owners and admins change them;
 * everyone else reads them), its time zone (TRC-4, `OrgTimeZonePanel.tsx`), what a message on a phone shows (EVR-1, `OrgPushPanel.tsx`), Transfer ownership (owners), Leave (every member) and Delete (owners, after typing the URL
 * name). The rules and the words of each refusal are in `general-model.ts`.
 *
 * After a new URL name is saved, the session is read again and the page moves to the new address; after a delete,
 * the owner lands on `/welcome`, which says so. A 401 `reauth_required` (transfer, delete) goes through WEB-03's
 * platform client: the person signs in again and comes back here.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from '../components/SettingsLoading'
import { Building2, CheckCircle2, LogOut, Shield, Trash2, UserRound, UserRoundCog } from 'lucide-react'
import { memberAllows, type Member } from '@nexgile/platform-client'
import { ORG_NAME_MAX } from '../../pages/create-org'
import { useErrorSummary } from '../../pages/error-summary'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { TakeFreeSlug } from '../../pages/TakeFreeSlug'
import { orDoneAllTheSame } from '../../shell/done-all-the-same'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { currentPath, navigateShell } from '../../shell/router'
import { sessionStore, useSession } from '../../shell/session'
import { SLUG_MAX_CHARS } from '../../shell/slug'
import { allMembers } from '../all-members'
import { ConfirmByTyping } from '../components/ConfirmByTyping'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LeaveOrgDialog } from '../components/LeaveOrgDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { OrgPushPanel } from '../OrgPushPanel'
import { OrgTimeZonePanel } from '../OrgTimeZonePanel'
import { settingsPath } from '../registry'
import { deletedWelcomePath } from '../deleted-notice'
import { checkGeneral, generalControls, generalProblem, type GeneralProblem } from './general-model'

const ORG_URL_PREFIX = '/o/'

const NAME_FAULT_KEYS = {
  required: 'web.orgs.create.nameRequired',
  tooLong: 'web.orgs.create.nameTooLong',
  invalid: 'web.orgs.create.nameInvalid',
} as const
const SLUG_FAULT_KEYS = {
  required: 'web.orgs.create.slugRequired',
  invalid: 'web.orgs.create.slugInvalid',
} as const

/** The organisation whose URL name was just changed: the page starts again at its new address, and says there that it was saved. */
let movedOrg: string | null = null

export default function GeneralPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const controls = generalControls(org, org.personal)
  const [dialog, setDialog] = useState<'leave' | 'delete' | null>(null)
  // Kept here: after a transfer the person is an admin and the Transfer section is gone
  const [transferredTo, setTransferredTo] = useState<string | null>(null)
  // Kept here too: a new name comes back through the session, which gives the form its new values
  const [saved, setSaved] = useState(() => movedOrg === org.orgId)
  useEffect(() => {
    movedOrg = null
  }, [])
  const userId = session?.user.id ?? ''

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.general.title')}>{t('web.settings.general.description')}</SettingsPageHeading>
        {!org.personal && (
          <div className="flex items-center gap-2.5 text-label-sm text-tertiary">
            {t('web.settings.general.role')}
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-3 py-1 font-medium text-accent">
              <Shield className="size-3.5" aria-hidden="true" />
              {roleLabel(org.role)}
            </span>
          </div>
        )}
      </div>
      {org.personal ? (
        // ADR 0014: nothing to rename, hand over, leave or delete; the page says whose it is and where the rest lives
        <SettingsCard
          id="settings-general-personal"
          icon={UserRound}
          title={t('web.settings.general.personal.title')}
          accent
          action={<SecondaryButton className="min-h-9 max-sm:w-full" onClick={() => navigateShell('/account')}>{t('web.settings.general.personal.accountAction')}</SecondaryButton>}
        >
          <p className="text-label-sm text-secondary" data-personal-space="">{t('web.settings.general.personal.onlyYou')}</p>
          <p className="text-label-sm text-secondary">{t('web.settings.general.personal.account')}</p>
        </SettingsCard>
      ) : (
        <SettingsCard id="settings-general-details" icon={Building2} title={t('web.settings.general.details')}>
          {controls.canEdit ? <DetailsForm key={`${org.orgId}:${org.name}:${org.slug}`} saved={saved} onSaved={setSaved} /> : <DetailsReadOnly />}
        </SettingsCard>
      )}
      <OrgTimeZonePanel key={org.orgId} canEdit={memberAllows(org, 'org.update')} />
      <OrgPushPanel key={`${org.orgId}:push`} canEdit={memberAllows(org, 'org.update')} />
      {transferredTo && <Notice tone="info">{t('web.settings.general.transferred', { name: transferredTo })}</Notice>}
      {controls.canTransfer && (
        <SettingsCard id="settings-general-transfer" icon={UserRoundCog} title={t('web.settings.general.transferTitle')}>
          <TransferOwnership userId={userId} onTransferred={setTransferredTo} />
        </SettingsCard>
      )}
      {controls.canLeave && (
        <SettingsCard
          id="settings-general-leave"
          icon={LogOut}
          title={t('web.settings.general.leaveTitle')}
          action={<SecondaryButton className="min-h-9 max-sm:w-full" onClick={() => setDialog('leave')} disabled={!userId}>{t('web.settings.general.leaveAction')}</SecondaryButton>}
        >
          <p className="text-label-sm text-tertiary">{t('web.settings.general.leaveDescription')}</p>
        </SettingsCard>
      )}
      {controls.canDelete && (
        <SettingsCard
          id="settings-general-delete"
          icon={Trash2}
          title={t('web.settings.general.deleteTitle')}
          danger
          action={<DangerButton className="min-h-9 max-sm:w-full" onClick={() => setDialog('delete')}>{t('web.settings.general.deleteAction')}</DangerButton>}
        >
          <p className="text-label-sm text-tertiary">{t('web.settings.general.deleteDescription')}</p>
        </SettingsCard>
      )}
      {dialog === 'leave' && <LeaveOrgDialog org={org} userId={userId} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmByTyping
          name="delete-org"
          title={t('web.settings.general.deleteConfirmTitle', { org: org.name })}
          description={<p>{t('web.settings.general.deleteDescription')}</p>}
          expected={org.slug}
          typeLabel={t('web.settings.general.deleteTypeLabel')}
          confirmLabel={t('web.settings.general.deleteAction')}
          busyLabel={t('web.settings.general.deleting')}
          onClose={() => setDialog(null)}
          onConfirm={async (typed) => {
            // OPS-07 adds `hardDeleteAfter` to PLT-04's `{ deletedAt }`; read it when the answer has it
            const answer: object = await orDoneAllTheSame(platform.call('orgs.delete', { params: { orgId: org.orgId }, body: { confirmSlug: typed } }), (mine) => mine.every(({ orgId }) => orgId !== org.orgId)) ?? {}
            await sessionStore.refresh().catch(() => {})
            navigateShell(deletedWelcomePath(org.name, answer), { replace: true })
          }}
        />
      )}
    </SettingsColumn>
  )
}

/** Name and URL name, read only (editors and viewers). */
function DetailsReadOnly() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-4 text-label-sm lg:grid-cols-2">
        <div className="min-w-0">
          <dt className="mb-1.5 font-medium">{t('web.orgs.create.name')}</dt>
          <dd className="break-words rounded-md bg-sunken px-3 py-2" data-org-name="">{org.name}</dd>
        </div>
        <div className="min-w-0">
          <dt className="mb-1.5 font-medium">{t('web.orgs.create.slug')}</dt>
          <dd className="break-all rounded-md bg-sunken px-3 py-2" data-org-slug="">{org.slug}</dd>
        </div>
      </dl>
      <p className="text-label-sm text-foreground/70">{t('web.settings.general.readOnly')}</p>
    </div>
  )
}

/** Rename and change the URL name (`org.update`). */
function DetailsForm({ saved, onSaved }: { saved: boolean; onSaved(saved: boolean): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [name, setName] = useState(org.name)
  const [slug, setSlug] = useState(org.slug)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GeneralProblem | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const slugRef = useRef<HTMLInputElement>(null)
  const { faults, body } = checkGeneral({ name, slug }, { name: org.name, slug: org.slug })
  const nameError = faults.name ? t(NAME_FAULT_KEYS[faults.name], { max: ORG_NAME_MAX }) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const slugError = faults.slug ? t(SLUG_FAULT_KEYS[faults.slug], { max: SLUG_MAX_CHARS }) : problem?.field === 'slug' ? t(problem.key, problem.values) : null
  const errors = useErrorSummary([
    { id: 'settings-org-name', label: t('web.orgs.create.name'), message: nameError },
    { id: 'settings-org-slug', label: t('web.orgs.create.slug'), message: slugError },
  ])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (faults.name || faults.slug) {
      errors.show()
      ;(faults.name ? nameRef : slugRef).current?.focus()
      return
    }
    if (!body) return
    setBusy(true)
    setProblem(null)
    onSaved(false)
    try {
      const answer = await platform.call('orgs.update', { params: { orgId: org.orgId }, body })
      await sessionStore.refresh().catch(() => {})
      onSaved(true)
      if (answer.org.slug === org.slug) return
      // whoever has gone on to another page of the organisation by then stays on it, at its new address
      const at = currentPath()
      if (at === settingsPath(org.slug, 'general')) movedOrg = org.orgId
      const before = `/o/${org.slug}/`
      if (at.startsWith(before)) navigateShell(`/o/${answer.org.slug}/${at.slice(before.length)}${window.location.search}`, { replace: true })
    } catch (error) {
      const found = generalProblem(error)
      setProblem(found)
      if (found.field) errors.show()
      if (found.field === 'slug') slugRef.current?.focus()
      else if (found.field === 'name') nameRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const dirty = name !== org.name || slug !== org.slug
  const disabled = busy || !body || !!faults.name || !!faults.slug

  function discard() {
    setName(org.name)
    setSlug(org.slug)
    setProblem(null)
    onSaved(false)
    nameRef.current?.focus()
  }

  return (
    <form noValidate onSubmit={event => void submit(event)} className="flex min-w-0 flex-col gap-5" aria-labelledby="settings-general-details" data-general-form="">
      {errors.summary}
      <div className="grid min-w-0 gap-5 lg:grid-cols-2 lg:gap-6 [&>div]:min-w-0">
        <TextField
          ref={nameRef}
          id="settings-org-name"
          name="name"
          autoComplete="organization"
          label={t('web.orgs.create.name')}
          hint={nameError ? undefined : t('web.settings.general.nameHint')}
          readOnly={busy}
          value={name}
          error={nameError}
          onChange={(event) => {
            setName(event.target.value)
            onSaved(false)
            if (problem?.field === 'name') setProblem(null)
          }}
        />
        <div className="flex flex-col gap-2">
          <TextField
            ref={slugRef}
            id="settings-org-slug"
            name="slug"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            label={t('web.orgs.create.slug')}
            inputPrefix={
              <>
                <span className="hidden truncate sm:block" title={window.location.host}>{window.location.host}</span>
                {ORG_URL_PREFIX}
              </>
            }
            hint={t('web.settings.general.slugHint')}
            readOnly={busy}
            value={slug}
            error={slugError}
            onChange={(event) => {
              setSlug(event.target.value)
              onSaved(false)
              if (problem?.field === 'slug') setProblem(null)
            }}
          />
          <TakeFreeSlug slug={slugError ? problem?.freeSlug : undefined} field={slugRef} disabled={busy} onTake={(free) => { setSlug(free); setProblem(null) }} />
        </div>
      </div>
      {problem && !problem.field && <ProblemNotice problem={problem} />}
      <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 rounded-b-lg border-t border-border bg-sunken px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
        <span role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden">
          {saved && <><CheckCircle2 aria-hidden="true" className="size-4 text-success" />{t('web.settings.general.saved')}</>}
          {dirty && !busy && !saved && t('web.settings.general.unsaved')}
        </span>
        <div className="ml-auto flex flex-wrap gap-2 max-sm:w-full">
          {dirty && <SecondaryButton className="min-h-9 max-sm:flex-1" disabled={busy} onClick={discard}>{t('web.settings.general.discard')}</SecondaryButton>}
          <PrimaryButton type="submit" className="min-h-9 max-sm:flex-1" disabled={disabled} aria-disabled={disabled}>{busy ? t('web.settings.general.saving') : t('web.settings.general.save')}</PrimaryButton>
        </div>
      </div>
    </form>
  )
}

/** Every other member, for Transfer ownership. */
async function otherMembers(orgId: string, userId: string): Promise<Member[]> {
  return (await allMembers(orgId)).filter(m => m.userId !== userId && !m.accountDeleted)
}

function memberName(member: Pick<Member, 'displayName' | 'email' | 'userId'>): string {
  return member.displayName || member.email || member.userId
}

/** Transfer ownership (owners): pick a member; they become an owner, the person an admin. */
function TransferOwnership({ userId, onTransferred }: { userId: string; onTransferred(name: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<GeneralProblem | null>(null)
  const [round, setRound] = useState(0)
  const [to, setTo] = useState('')
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    setLoadProblem(null)
    otherMembers(org.orgId, userId).then(
      (found) => { if (!cancelled) setMembers(found) },
      (error: unknown) => { if (!cancelled) setLoadProblem(generalProblem(error)) },
    )
    return () => {
      cancelled = true
    }
  }, [org.orgId, userId, round])

  const target = useMemo(() => members?.find(m => m.userId === to) ?? null, [members, to])

  if (loadProblem) {
    return (
      <div className="flex flex-col items-start gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <SecondaryButton onClick={() => setRound(r => r + 1)}>{t('cloud.common.retry')}</SecondaryButton>
      </div>
    )
  }
  if (!members) return <SettingsLoading />
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label-sm text-foreground/70">{t('web.settings.general.transferDescription')}</p>
      {members.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('web.settings.general.transferNoMembers')}</p>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-col gap-1.5 sm:flex-1">
            <label htmlFor={`${id}-to`} className="text-label-sm font-medium">{t('web.settings.general.transferTo')}</label>
            <select
              id={`${id}-to`}
              value={to}
              onChange={event => setTo(event.target.value)}
              className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
            >
              <option value="">{t('web.settings.general.transferChoose')}</option>
              {members.map(m => <option key={m.userId} value={m.userId}>{memberName(m)}</option>)}
            </select>
          </div>
          <SecondaryButton className="min-h-9" onClick={() => setConfirming(true)} disabled={!target} aria-disabled={!target}>{t('web.settings.general.transferAction')}</SecondaryButton>
        </div>
      )}
      {confirming && target && (
        <ConfirmDialog
          name="transfer"
          title={t('web.settings.general.transferTitle')}
          description={<p>{t('web.settings.general.transferConfirm', { name: memberName(target), org: org.name })}</p>}
          confirmLabel={t('web.settings.general.transferAction')}
          busyLabel={t('web.settings.general.transferring')}
          describe={generalProblem}
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await orDoneAllTheSame(platform.call('orgs.transfer', { params: { orgId: org.orgId }, body: { toUserId: target.userId } }), (mine) => mine.some((one) => one.orgId === org.orgId && !memberAllows(one, 'org.transfer')))
            setConfirming(false)
            onTransferred(memberName(target))
            // The person is an admin now: the session gives the new role, and the page drops this section
            await sessionStore.refresh().catch(() => {})
          }}
        />
      )}
    </div>
  )
}
