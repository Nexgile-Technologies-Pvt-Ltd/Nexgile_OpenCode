/**
 * Gives a role to people, groups of the organisation, groups of the company's directory and service tokens (CTL-3), several in one step. Who has it already
 * is shown and cannot be chosen. For people: "This role only" puts it in the place of everything that they have now.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, KeyRound, User, Users, X, type LucideIcon } from 'lucide-react'
import { memberAllows, OWN_ROLE_LIMITS, type OwnRole, type RoleCandidate, type RoleHolder, type RoleHolderKind } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { GroupsLink } from '../groups/GroupsLink'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { useSettled } from '../settings/components/use-settled'
import { apart, nameProps } from '../shell/display'
import { useCurrentOrg } from '../shell/OrgRoute'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { platform } from '../shell/platform'
import { holderName } from './model'
import { RoleProblemNotice, useRoleRequest } from './RoleDialogs'

export const HOLDER_ICONS: Record<RoleHolderKind, LucideIcon> = { person: User, group: Users, directory: Building2, token: KeyRound }

/** What stands under the name of who has a role or can get it: an address and a role, or what they are. */
export function useHolderLine(): (holder: Pick<RoleHolder, 'kind' | 'name' | 'email' | 'people' | 'role'>) => string {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  return holder => {
    if (holder.kind === 'group') return t('web.roles.holder.group', { count: holder.people ?? 0 })
    if (holder.kind === 'directory') return t('web.roles.holder.directory', { count: holder.people ?? 0 })
    const role = holder.role ? roleLabel(holder.role) : ''
    if (holder.kind === 'token') return role ? t('web.roles.holder.token', { role }) : t('web.roles.holder.tokenOnly')
    return [holder.name && holder.email ? holder.email : '', role].filter(Boolean).join(' · ')
  }
}

const keyOf = (one: Pick<RoleCandidate, 'kind' | 'id'>) => `${one.kind}:${one.id}`

export function GiveDialog({ orgId, role, onGiven, onReadAgain, onClose }: { orgId: string; role: OwnRole; onGiven(given: number, to: readonly RoleCandidate[]): void; onReadAgain(): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const line = useHolderLine()
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const { state, reload } = useLoaded(`role-candidates:${role.id}:${asked}`, () => platform.call('roles.candidates', { params: { orgId, roleId: role.id }, query: { q: asked } }))
  // While the next answer is read, the one before stays: the list does not jump under the pointer
  const before = useRef<{ found: RoleCandidate[]; more: boolean } | null>(null)
  if (state.status === 'ready') before.current = state.data
  const answer = state.status === 'error' ? null : before.current
  const [chosen, setChosen] = useState<readonly RoleCandidate[]>([])
  const [isOnly, setOnly] = useState(false)
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const { busy, problem, setProblem, run } = useRoleRequest()
  const mayReplace = memberAllows(org, 'member.role.update')
  const isPeople = chosen.length > 0 && chosen.every(one => one.kind === 'person')
  const isFull = chosen.length >= OWN_ROLE_LIMITS.give
  useEffect(() => { if (!isPeople) setOnly(false) }, [isPeople])

  function toggle(one: RoleCandidate) {
    setMissing(false)
    if (problem) setProblem(null)
    setChosen(now => (now.some(other => keyOf(other) === keyOf(one)) ? now.filter(other => keyOf(other) !== keyOf(one)) : [...now, one]))
  }

  function submit() {
    if (chosen.length === 0) {
      setMissing(true)
      field.current?.focus()
      return
    }
    void run(async () => {
      const { given } = await platform.call('roles.give', { params: { orgId, roleId: role.id }, body: { to: chosen.map(({ kind, id }) => ({ kind, id })), only: isOnly } })
      onGiven(given, chosen)
    }).then(found => {
      if (!found?.gone) return
      onReadAgain()
      reload()
    })
  }

  const nameOf = (one: RoleCandidate) => holderName(one) || t('web.settings.members.unnamed')
  return (
    <SettingsDialog
      name="role-give"
      wide
      scrollBody
      title={<span className="wrap-anywhere">{t('web.roles.give.title', { role: apart(role.name) })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-role-give-confirm="">{busy ? t('web.roles.give.busy') : chosen.length > 0 ? t('web.roles.give.confirmTo', { count: chosen.length }) : t('web.roles.give.confirm')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('web.roles.give.search')}</label>
        <input
          ref={field}
          id={`${id}-search`}
          type="search"
          dir="auto"
          value={search}
          readOnly={busy}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={isMissing ? true : undefined}
          aria-describedby={isMissing ? `${id}-missing` : undefined}
          onChange={event => setSearch(event.target.value)}
          // Enter in the search field would give the role to those chosen before the answer is there
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-role-give-search=""
        />
        {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('web.roles.give.missing')}</p>}
      </div>
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('web.roles.give.chosen')} data-role-chosen={chosen.length}>
          {chosen.map(one => {
            const Icon = HOLDER_ICONS[one.kind]
            const { children, ...props } = nameProps(nameOf(one), 60)
            return (
              <li key={keyOf(one)} className="inline-flex max-w-full items-center gap-1 rounded-full bg-fill-selected py-0.5 pe-0.5 ps-2 text-label-sm">
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-tertiary" />
                <span className="min-w-0 truncate" {...props}>{children}</span>
                <button type="button" disabled={busy} onClick={() => { toggle(one); field.current?.focus() }} aria-label={t('web.roles.give.remove', { name: apart(nameOf(one)) })} className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-fill-hover">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {state.status === 'error' ? <LoadFailed error={state.error} onRetry={reload} name="role-candidates" /> : !answer ? <SettingsLoading /> : (
        <>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border empty:hidden" aria-label={t('web.roles.give.found')} aria-busy={state.status === 'loading'} data-role-found={answer.found.length}>
            {answer.found.map(one => {
              const Icon = HOLDER_ICONS[one.kind]
              const isChosen = chosen.some(other => keyOf(other) === keyOf(one))
              return (
                <li key={keyOf(one)}>
                  <label className={`flex min-h-11 items-center gap-3 px-3 py-2 ${one.has || busy || (isFull && !isChosen) ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-fill-hover'}`}>
                    <input type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={one.has || isChosen} disabled={one.has || busy || (isFull && !isChosen)} onChange={() => toggle(one)} data-role-candidate={keyOf(one)} />
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-label-sm font-medium wrap-anywhere" {...nameProps(nameOf(one))} />
                      <span className="text-caption text-secondary wrap-anywhere">{line(one)}</span>
                    </span>
                    {one.has && <span className="shrink-0 text-caption text-secondary">{t('web.roles.give.has')}</span>}
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-caption text-secondary" role="status">{answer.found.length === 0 ? t(asked ? 'web.roles.give.nobodyFound' : 'web.roles.give.nobody') : isFull ? t('web.roles.give.full', { max: OWN_ROLE_LIMITS.give }) : answer.more ? t('web.roles.give.more') : null}</p>
          {!asked && !answer.more && !answer.found.some(one => one.kind === 'group' || one.kind === 'directory') && <GroupsLink words="web.groups.openForRole" />}
        </>
      )}
      {isPeople && mayReplace && (
        <div className="rounded-lg border border-border p-3">
          <label className="flex cursor-pointer items-start gap-3" htmlFor={`${id}-only`}>
            <input id={`${id}-only`} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={isOnly} disabled={busy} aria-describedby={`${id}-only-about`} onChange={event => setOnly(event.target.checked)} data-role-only="" />
            <span className="min-w-0 text-body-sm font-medium">{t('web.roles.give.only')}</span>
          </label>
          <p id={`${id}-only-about`} className="mt-1 ps-7 text-label-sm text-secondary">{t('web.roles.give.onlyAbout')}</p>
        </div>
      )}
      <RoleProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
