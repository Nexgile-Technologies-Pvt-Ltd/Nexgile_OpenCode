/**
 * MCH-? #2419: what a member set up that outlives their membership. When an owner or admin is about to remove
 * somebody (or has), the things that person created keep working on their own: the secret addresses that start a
 * task (`cowork_task_starts`), the invitations they sent that nobody has accepted yet, the addresses that raise
 * a feedback alarm, and the steps of the setup that they handed to somebody. This dialog lists those four kinds with a Withdraw on each, so the one removing a member can
 * turn off what should not stay. It is its own action on the member's row (`member.remove` rights), separate from the
 * SGN-9 pass-on, because withdrawing is not handing over.
 *
 * It reads `orgs.members.createdAccess` and withdraws with `orgs.members.withdrawAccess`; both answer with the list
 * as it now stands, so the view refreshes from the server rather than from a guess. No secret or whole address is
 * ever shown: only the last four characters, enough to tell two apart.
 *
 * `MemberLeftoversView` is the body on its own, with no data of its own, so a test renders it with the four kinds,
 * an empty list, a refusal and a row mid-withdrawal.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MemberCreatedAccess, WithdrawCreatedAccessBody } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

/** The steps by the names that they have on the Setup page. */
const HANDED = { sign_in: 'web.home.setup.signIn.name', git: 'web.home.setup.git.name', limits: 'web.home.setup.limits.name' } as const satisfies Record<MemberCreatedAccess['handovers'][number]['step'], string>

export function MemberLeftovers({ orgId, userId, name, onClose }: { orgId: string; userId: string; name: string; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="member-leftovers"
      wide
      scrollBody
      title={t('web.settings.members.leftovers.title', { name })}
      description={<p>{t('web.settings.members.leftovers.description', { name })}</p>}
      actions={<SecondaryButton onClick={onClose}>{t('web.settings.members.leftovers.close')}</SecondaryButton>}
      onClose={onClose}
    >
      <MemberLeftoversPanel orgId={orgId} userId={userId} name={name} />
    </SettingsDialog>
  )
}

/**
 * The list on its own, with its own loading, refusal and per-row busy. Used as the whole body of the standalone
 * dialog and, in `remove` mode, inside the removal dialog so the one removing a member sees what they set up and can
 * withdraw it there (#2419).
 */
export function MemberLeftoversPanel({ orgId, userId, name }: { orgId: string; userId: string; name: string }) {
  const [access, setAccess] = useState<MemberCreatedAccess | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    setProblem(null)
    platform.call('orgs.members.createdAccess', { params: { orgId, userId } }).then(setAccess, (error) => setProblem(settingsProblem(error)))
  }, [orgId, userId])
  useEffect(load, [load])

  async function onWithdraw(key: string, body: WithdrawCreatedAccessBody) {
    if (busy) return
    setBusy(key)
    setProblem(null)
    try {
      setAccess(await platform.call('orgs.members.withdrawAccess', { params: { orgId, userId }, body }))
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(null)
    }
  }

  return <MemberLeftoversView name={name} access={access} problem={problem} busy={busy} onWithdraw={onWithdraw} />
}

export function MemberLeftoversView({
  name,
  access,
  problem,
  busy,
  onWithdraw,
}: {
  name: string
  access: MemberCreatedAccess | null
  problem: SettingsProblem | null
  busy: string | null
  onWithdraw(key: string, body: WithdrawCreatedAccessBody): void
}) {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const empty = access !== null && Object.values(access).every((kind) => kind.length === 0)
  const withdrawLabel = t('web.settings.members.leftovers.withdraw')
  const busyLabel = t('web.settings.members.leftovers.withdrawing')

  return (
    <div data-member-leftovers={access === null ? 'loading' : empty ? 'empty' : 'loaded'}>
      <ProblemNotice problem={problem} />
      {access === null && problem === null && <p className="text-label-sm text-muted-foreground">{t('web.settings.members.leftovers.loading')}</p>}
      {empty && <p className="text-label-sm text-muted-foreground">{t('web.settings.members.leftovers.none', { name })}</p>}
      {access && !empty && (
        <div className="flex flex-col gap-4">
          {access.taskStarts.length > 0 && (
            <Section title={t('web.settings.members.leftovers.taskStarts')}>
              {access.taskStarts.map((it) => {
                const key = `task:${it.workspaceId}:${it.taskId}`
                return (
                  <Row
                    key={key}
                    primary={t('web.settings.members.leftovers.taskStart', { task: it.taskId })}
                    secondary={t('web.settings.members.leftovers.ends', { ends: it.ends })}
                    busy={busy === key}
                    withdrawLabel={withdrawLabel}
                    busyLabel={busyLabel}
                    onWithdraw={() => onWithdraw(key, { kind: 'task_start', workspaceId: it.workspaceId, taskId: it.taskId })}
                  />
                )
              })}
            </Section>
          )}
          {access.invitations.length > 0 && (
            <Section title={t('web.settings.members.leftovers.invitations')}>
              {access.invitations.map((it) => {
                const key = `invite:${it.id}`
                return (
                  <Row
                    key={key}
                    primary={it.email}
                    secondary={t('web.settings.members.leftovers.invitedAs', { role: roleLabel(it.role) })}
                    busy={busy === key}
                    withdrawLabel={withdrawLabel}
                    busyLabel={busyLabel}
                    onWithdraw={() => onWithdraw(key, { kind: 'invitation', invitationId: it.id })}
                  />
                )
              })}
            </Section>
          )}
          {access.alarms.length > 0 && (
            <Section title={t('web.settings.members.leftovers.alarms')}>
              {access.alarms.map((it) => {
                const key = `alarm:${it.projectId}`
                return (
                  <Row
                    key={key}
                    primary={it.projectName ?? t('web.settings.members.leftovers.alarm')}
                    secondary={t('web.settings.members.leftovers.ends', { ends: it.ends })}
                    busy={busy === key}
                    withdrawLabel={withdrawLabel}
                    busyLabel={busyLabel}
                    onWithdraw={() => onWithdraw(key, { kind: 'alarm', projectId: it.projectId })}
                  />
                )
              })}
            </Section>
          )}
          {access.handovers.length > 0 && (
            <Section title={t('web.settings.members.leftovers.handovers')}>
              {access.handovers.map((it) => {
                const key = `handover:${it.id}`
                return (
                  <Row
                    key={key}
                    primary={it.email}
                    secondary={t(HANDED[it.step])}
                    busy={busy === key}
                    withdrawLabel={withdrawLabel}
                    busyLabel={busyLabel}
                    onWithdraw={() => onWithdraw(key, { kind: 'handover', handoverId: it.id })}
                  />
                )
              })}
            </Section>
          )}
        </div>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-label-sm font-medium text-muted-foreground">{title}</h3>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">{children}</ul>
    </section>
  )
}

function Row({
  primary,
  secondary,
  busy,
  withdrawLabel,
  busyLabel,
  onWithdraw,
}: {
  primary: string
  secondary: string
  busy: boolean
  withdrawLabel: string
  busyLabel: string
  onWithdraw(): void
}) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0">
        <div className="truncate text-label-sm">{primary}</div>
        <div className="truncate text-caption text-muted-foreground">{secondary}</div>
      </div>
      <button type="button" className="btn-ghost shrink-0" disabled={busy} onClick={onWithdraw}>
        {busy ? busyLabel : withdrawLabel}
      </button>
    </li>
  )
}
