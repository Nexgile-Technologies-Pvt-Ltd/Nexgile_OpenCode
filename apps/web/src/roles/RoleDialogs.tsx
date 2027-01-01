/** The dialogs of the page "Roles" (CTL-3): a new role, taking a role away from somebody, and deleting one. Giving a role is in `GiveDialog.tsx`. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OWN_ROLE_LIMITS, type OwnRole, type OwnRoleList, type RightId, type RoleHolder } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { reportSettingsProblem } from '../settings/settings-crash'
import { apart } from '../shell/display'
import { platform } from '../shell/platform'
import { BUILT_IN_WORDS, createBody, holderName, isTaken, lackedOf, roleProblem, startOf, type NewRoleForm, type RoleProblem } from './model'

/** WebKit lays a select's text out at its longest option's width, and a long name of a role then widens the page: `contain-paint` keeps it in. */
export const SELECT = 'h-9 w-full min-w-0 contain-paint rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The words of a refusal, with the rights that the person does not have. */
export function RoleProblemNotice({ problem }: { problem: RoleProblem | null }) {
  const { t, i18n } = useTranslation()
  if (!problem?.lacked) return <ProblemNotice problem={problem} inline />
  return <ProblemNotice inline problem={{ key: problem.key, values: { rights: rightNames(problem.lacked, t, i18n.language || 'en') } }} />
}

export const rightNames = (rights: readonly RightId[], t: (key: string) => string, locale: string): string => formatList(rights.map(id => `“${t(`web.roles.right.${id}.name`)}”`), { locale })

/** One request at a time, and what is said when it is refused. */
export function useRoleRequest(): { busy: boolean; problem: RoleProblem | null; setProblem(problem: RoleProblem | null): void; run(work: () => Promise<void>): Promise<RoleProblem | null> } {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RoleProblem | null>(null)
  const running = useRef(false)
  async function run(work: () => Promise<void>): Promise<RoleProblem | null> {
    if (running.current) return null
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
      return null
    } catch (error) {
      const found = roleProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'roles')
      if (found.silent) return null
      setProblem(found)
      return found
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}

export function NewRoleDialog({ orgId, isMapOn, list, from, onMade, onClose }: { orgId: string; isMapOn: boolean; list: OwnRoleList; /** The role that it starts from. */ from: string; onMade(role: OwnRole): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<NewRoleForm>({ name: '', description: '', from })
  const [asked, setAsked] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  const { busy, problem, setProblem, run } = useRoleRequest()
  const { rights, leftOut } = startOf(form.from, list, isMapOn)
  const wrong = form.name.trim() === '' ? 'web.roles.problem.name' : isTaken(form.name, list) ? 'web.roles.problem.nameTaken' : null
  const change = (next: Partial<NewRoleForm>) => {
    setForm(before => ({ ...before, ...next }))
    if (problem) setProblem(null)
  }

  function submit() {
    setAsked(true)
    if (wrong) return name.current?.focus()
    void run(async () => onMade(await platform.call('roles.create', { params: { orgId }, body: createBody(form, rights) }))).then(found => {
      if (found?.isName) name.current?.focus()
    })
  }

  return (
    <SettingsDialog
      name="role-new"
      wide
      title={t('web.roles.new.title')}
      description={<p className="text-secondary">{t('web.roles.new.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-role-create="">{busy ? t('web.roles.new.busy') : t('web.roles.new.confirm')}</PrimaryButton>
        </>
      }
    >
      <TextField ref={name} id={`${id}-name`} label={t('web.roles.form.name')} value={form.name} maxLength={OWN_ROLE_LIMITS.name} autoComplete="off" readOnly={busy} onChange={event => change({ name: event.target.value })} error={asked && wrong ? t(wrong) : problem?.isName ? t(problem.key) : null} data-role-name="" />
      <Description id={`${id}-description`} value={form.description} busy={busy} onChange={description => change({ description })} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-from`} className="text-label-sm font-medium">{t('web.roles.new.from')}</label>
        <select id={`${id}-from`} value={form.from} disabled={busy} onChange={event => change({ from: event.target.value })} aria-describedby={`${id}-start`} className={SELECT} data-role-from="">
          <option value="">{t('web.roles.new.fromNothing')}</option>
          <optgroup label={t('web.roles.list.builtIn')}>{list.builtIn.map(role => <option key={role.id} value={role.id}>{t(BUILT_IN_WORDS[role.id].name)}</option>)}</optgroup>
          {list.own.length > 0 && <optgroup label={t('web.roles.list.own')}>{list.own.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}</optgroup>}
        </select>
        <p id={`${id}-start`} className="text-caption text-secondary" role="status" data-role-start={rights.length}>
          {t('web.roles.new.starts', { count: rights.length })}
          {leftOut.length > 0 && <> {t('web.roles.new.leftOut', { count: leftOut.length, rights: rightNames(leftOut, t, i18n.language || 'en') })}</>}
        </p>
      </div>
      {!problem?.isName && <RoleProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

export function Description({ id, value, busy, onChange }: { id: string; value: string; busy: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t('web.roles.form.description')}</label>
      <textarea
        id={id}
        dir="auto"
        rows={2}
        value={value}
        maxLength={OWN_ROLE_LIMITS.description}
        readOnly={busy}
        onChange={event => onChange(event.target.value)}
        className="min-h-16 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-role-description=""
      />
    </div>
  )
}

export function TakeDialog({ orgId, role, holder, onDone, onGone, onClose }: { orgId: string; role: OwnRole; holder: RoleHolder; onDone(): void; /** They do not have it any more, or the role is gone. */ onGone(): void; onClose(): void }) {
  const { t } = useTranslation()
  const isGroup = holder.kind === 'group' || holder.kind === 'directory'
  return (
    <ConfirmDialog
      name="role-take"
      danger
      title={t('web.roles.take.title', { role: apart(role.name) })}
      description={<p className="wrap-anywhere">{t(isGroup ? 'web.roles.take.group' : holder.kind === 'token' ? 'web.roles.take.token' : 'web.roles.take.person', { name: apart(holderName(holder)) || t('web.settings.members.unnamed'), role: apart(role.name) })}</p>}
      confirmLabel={t('web.roles.take.confirm')}
      busyLabel={t('web.roles.take.busy')}
      describe={roleProblem}
      onConfirm={async () => {
        try {
          await platform.call('roles.take', { params: { orgId, roleId: role.id, grantId: holder.grantId! } })
        } catch (error) {
          if (roleProblem(error).gone) onGone()
          throw error
        }
        onDone()
      }}
      onClose={onClose}
    />
  )
}

/** A role that somebody has is not deleted before it is said what they get instead. */
export function DeleteDialog({ orgId, list, role, onDone, onReadAgain, onClose }: { orgId: string; list: OwnRoleList; role: OwnRole; onDone(): void; onReadAgain(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { busy, problem, setProblem, run } = useRoleRequest()
  const [instead, setInstead] = useState<string>('')
  const [asked, setAsked] = useState(false)
  const choice = useRef<HTMLSelectElement>(null)
  const { people, groups, tokens, reach } = role.holders
  const isHeld = people + groups + tokens > 0 || problem?.isInUse === true
  const others = list.own.filter(other => other.id !== role.id && lackedOf(other.rights, list.mine).length === 0)

  function submit() {
    setAsked(true)
    if (isHeld && instead === '') return choice.current?.focus()
    void run(async () => {
      await platform.call('roles.delete', { params: { orgId, roleId: role.id }, query: { expectedVersion: role.version, ...(isHeld ? { instead } : {}) } })
      onDone()
    }).then(found => {
      // What stands in the question is not true any more: the next press is about what is there now
      if (found?.isConflict || found?.isInUse || found?.gone || found?.key === 'web.roles.problem.insteadGone') onReadAgain()
    })
  }

  return (
    <SettingsDialog
      name="role-delete"
      title={<span className="wrap-anywhere">{t('web.roles.delete.title', { role: apart(role.name) })}</span>}
      description={<p>{isHeld ? t('web.roles.delete.held', { who: heldBy(role, t, locale), count: reach }) : t('web.roles.delete.unheld')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-busy={busy} data-role-delete-confirm="">{busy ? t('web.roles.delete.busy') : t('web.roles.delete.confirm')}</DangerButton>
        </>
      }
    >
      {isHeld && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-instead`} className="text-label-sm font-medium">{t('web.roles.delete.instead')}</label>
          <select
            ref={choice}
            id={`${id}-instead`}
            value={instead}
            disabled={busy}
            aria-invalid={asked && instead === '' ? true : undefined}
            aria-describedby={asked && instead === '' ? `${id}-missing` : undefined}
            onChange={event => { setInstead(event.target.value); if (problem && !problem.isInUse) setProblem(null) }}
            className={SELECT}
            data-role-instead=""
          >
            <option value="" disabled>{t('web.roles.delete.choose')}</option>
            <option value="nothing">{t('web.roles.delete.nothing')}</option>
            {others.length > 0 && <optgroup label={t('web.roles.list.own')}>{others.map(other => <option key={other.id} value={other.id}>{other.name}</option>)}</optgroup>}
          </select>
          {asked && instead === '' && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('web.roles.delete.missing')}</p>}
        </div>
      )}
      <RoleProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** "2 people, 1 group and 1 API token": who has a role, as it was given. */
export function heldBy({ holders: { people, groups, tokens } }: Pick<OwnRole, 'holders'>, t: (key: string, values: Record<string, unknown>) => string, locale: string): string {
  const parts = [
    ...(people > 0 ? [t('web.roles.held.people', { count: people, number: formatNumber(people, { locale }) })] : []),
    ...(groups > 0 ? [t('web.roles.held.groups', { count: groups, number: formatNumber(groups, { locale }) })] : []),
    ...(tokens > 0 ? [t('web.roles.held.tokens', { count: tokens, number: formatNumber(tokens, { locale }) })] : []),
  ]
  return parts.length === 0 ? t('web.roles.held.nobody', {}) : formatList(parts, { locale })
}
