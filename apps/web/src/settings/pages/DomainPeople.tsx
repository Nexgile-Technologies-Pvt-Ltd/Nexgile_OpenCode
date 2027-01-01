/**
 * The people with an address at the organisation's verified domains who have an account and are not in it: who works in an
 * organisation or a personal space of their own, or never came further than signing in. An administrator invites them from
 * here, one by one or all that are listed (docs/cloud/organisations-and-roles.md#people-of-your-domains-who-are-not-here).
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, UserRoundSearch } from 'lucide-react'
import { INVITABLE_ROLES, type DomainPerson, type InvitableRole } from '@nexgile/platform-client'
import { accountInitials } from '../../cloud/agents/new-workspace'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../specs/components/parts'
import { focusPlace } from '../components/focus-place'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { usePagedList } from '../components/use-paged-list'
import { inviteAll } from '../invite/invite-all'
import { settingsPath } from '../registry'
import { InviteForm, type MembersProblem } from './members-model'

const nameOf = (person: DomainPerson) => person.name || person.email

export function DomainPeople() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const [people, list] = usePagedList<DomainPerson>(`domain-people:${org.orgId}`, cursor =>
    platform.call('orgs.domainPeople.list', { params: { orgId: org.orgId }, query: cursor ? { cursor } : {} }))
  const [form] = useState(() => new InviteForm({ client: platform, orgId: org.orgId }))
  const [role, setRole] = useState<InvitableRole>('editor')
  /** The address that is being invited, or `all`. */
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const running = useRef(false)

  const uninvited = people.items.filter(person => person.open === null)

  async function invite(what: string, who: readonly DomainPerson[]) {
    if (running.current) return
    running.current = true
    const pressed = focusPlace(document.activeElement)
    setBusy(what)
    setSaid(null)
    setProblem(null)
    const result = await inviteAll(form, who, { role, start: null, sendEmail: true })
    const sent = new Set(result.sent.map(one => one.email.toLowerCase()))
    list.update(all => all.map(person => (sent.has(person.email.toLowerCase()) ? { ...person, open: 'invited' as const } : person)))
    if (sent.size > 0) {
      setSaid([
        t('web.sso.domainPeople.sent', { count: sent.size }),
        // Without its email an invitation is a link that somebody has to pass on
        ...(result.sent.some(one => !one.emailed) ? [t('web.sso.domainPeople.notEmailed')] : []),
      ].join(' '))
    }
    setProblem(result.stopped ?? result.kept.find(one => one.problem)?.problem ?? null)
    running.current = false
    setBusy(null)
    pressed.restore()
  }

  const has = (person: DomainPerson) => [
    t('web.sso.domainPeople.since', { date: formatDate(person.since) }),
    ...(person.organisations > 0 ? [t('web.sso.domainPeople.organisations', { count: person.organisations })] : []),
    ...(person.personalSpace ? [t('web.sso.domainPeople.personalSpace')] : []),
  ].join(' · ')

  return (
    <SettingsCard
      id="settings-domain-people"
      icon={UserRoundSearch}
      title={<>{t('web.sso.domainPeople.title')}{people.items.length > 0 && <ListCount count={people.items.length} more={people.hasMore} />}</>}
      subtitle={t('web.sso.domainPeople.description')}
      toolbar={uninvited.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={role}
            aria-label={t('web.sso.domainPeople.role')}
            disabled={busy !== null}
            onChange={event => setRole(event.target.value as InvitableRole)}
            className="h-9 rounded-md border border-control bg-background px-2 text-label-sm"
          >
            {INVITABLE_ROLES.map(one => <option key={one} value={one}>{roleLabel(one)}</option>)}
          </select>
          {uninvited.length > 1 && (
            <SecondaryButton disabled={busy !== null} onClick={() => void invite('all', uninvited)} className="min-h-9 gap-2" data-domain-people-all="">
              {busy === 'all' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {t('web.sso.domainPeople.inviteAll', { count: uninvited.length })}
            </SecondaryButton>
          )}
        </div>
      ) : undefined}
    >
      <p role="status" data-press-result="" className="text-label-sm empty:hidden">{said}</p>
      <ProblemNotice problem={problem} />
      {people.status === 'loading' && people.items.length === 0 && <SettingsLoading />}
      {people.status === 'error' && people.items.length === 0 && <LoadFailed error={people.error} onRetry={() => void list.refresh()} />}
      {people.status === 'ready' && people.items.length === 0 && <p className="text-label-sm text-secondary" data-domain-people="0">{t('web.sso.domainPeople.none')}</p>}
      {people.items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-domain-people={people.items.length}>
          {people.items.map(person => {
            const name = nameOf(person)
            return (
              <li key={person.email} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 py-3" data-domain-person={person.email} data-open={person.open ?? undefined}>
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{accountInitials(name)}</span>
                <div className="min-w-0 flex-1 basis-56 text-label-sm [overflow-wrap:anywhere]">
                  <p className="font-medium" dir="auto">{name}</p>
                  {person.name && <p className="text-secondary">{person.email}</p>}
                  <p className="text-secondary">{has(person)}</p>
                </div>
                {person.open === null ? (
                  <SecondaryButton className="min-h-9 gap-2" disabled={busy !== null} onClick={() => void invite(person.email, [person])} aria-label={t('web.sso.domainPeople.inviteOf', { name })} data-domain-person-invite="">
                    {busy === person.email && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
                    {t('web.sso.domainPeople.invite')}
                  </SecondaryButton>
                ) : (
                  <ShellLink href={settingsPath(org.slug, 'members')} className="text-label-sm text-accent underline underline-offset-2">
                    {t(person.open === 'invited' ? 'web.sso.domainPeople.invited' : 'web.sso.domainPeople.asks')}
                  </ShellLink>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {people.hasMore && <SecondaryButton className="mt-3 min-h-9 self-start" disabled={people.loadingMore} onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton>}
    </SettingsCard>
  )
}
