/**
 * **Extra rights** of a member (docs/cloud/organisations-and-roles.md): what an owner or admin lets somebody do on top of their role,
 * so that nobody becomes an administrator of everything to approve one release or to read the audit log. Only the rights that the
 * role does not give already are offered, and only what changed is sent.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Member } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { changedRights, membersProblem, type ExtraRight, type MembersProblem } from './members-model'

const RIGHT_KEYS: Record<ExtraRight, { title: string; about: string; ends: string }> = {
  studioApprover: { title: 'web.settings.members.rights.studio.title', about: 'web.settings.members.rights.studio.about', ends: 'web.settings.members.rights.studio.ends' },
  auditor: { title: 'web.settings.members.rights.auditor.title', about: 'web.settings.members.rights.auditor.about', ends: 'web.settings.members.rights.auditor.ends' },
}

export interface MemberRightsDialogProps {
  orgId: string
  member: Member
  name: string
  /** The rights that can be ticked for this member (`extraRightsFor`). */
  offered: readonly ExtraRight[]
  onClose(): void
  onSaved(member: Member): void
}

export function MemberRightsDialog({ orgId, member, name, offered, onClose, onSaved }: MemberRightsDialogProps) {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const id = useId()
  const [has, setHas] = useState<Readonly<Record<ExtraRight, boolean>>>({ studioApprover: member.studioApprover === true, auditor: member.auditor === true })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MembersProblem | null>(null)

  async function save() {
    if (busy) return
    const body = changedRights(member, has)
    if (!body) return onClose()
    setBusy(true)
    setProblem(null)
    try {
      onSaved(await platform.call('orgs.members.update', { params: { orgId, userId: member.userId }, body }))
    } catch (failure) {
      setProblem(membersProblem(failure))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="member-rights"
      title={t('web.settings.members.rights.title', { name })}
      description={
        <>
          {member.displayName && member.email && <p className="[overflow-wrap:anywhere]">{member.email}</p>}
          <p>{t('web.settings.members.rights.description', { role: roleLabel(member.role) })}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-member-rights-save="">{busy ? t('web.settings.members.rights.saving') : t('common.save')}</PrimaryButton>
        </>
      }
    >
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {offered.map(right => {
          const keys = RIGHT_KEYS[right]
          const taken = member[right] === true && !has[right]
          return (
            <li key={right} className="p-3">
              <label className="flex cursor-pointer items-start gap-3" htmlFor={`${id}-${right}`}>
                <input
                  id={`${id}-${right}`}
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-accent-solid"
                  checked={has[right]}
                  disabled={busy}
                  aria-describedby={`${id}-${right}-about`}
                  onChange={event => setHas(before => ({ ...before, [right]: event.target.checked }))}
                  data-member-right={right}
                />
                <span className="min-w-0 text-body-sm font-medium">{t(keys.title)}</span>
              </label>
              <p id={`${id}-${right}-about`} className="mt-1 ps-7 text-label-sm text-secondary">{t(taken ? keys.ends : keys.about)}</p>
            </li>
          )
        })}
      </ul>
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
