/**
 * `/welcome` (WEB-03 step 6): where `/` sends a signed-in person with no organisation. It offers
 * "Create an organisation" and says that a teammate's invitation link works too. Someone who
 * already has organisations sees them listed, each a link to its Agents home.
 */
import { useTranslation } from 'react-i18next'
import { nameProps } from '../shell/display'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { usePageHeadingFocus } from '../shell/page-heading'
import { navigateShell } from '../shell/router'
import { useSession } from '../shell/session'
import { PageColumn, PrimaryButton } from './page-parts'

export default function WelcomePage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const name = session?.user.displayName || session?.user.email || ''
  const memberships = session?.memberships ?? []
  return (
    <PageColumn>
      <div className="flex flex-col gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
          {name ? <>{t('web.welcome.titleNamed')} <span {...nameProps(name)} /></> : t('web.welcome.title')}
        </h1>
        <p className="text-label-sm text-foreground/70">{memberships.length === 0 ? t('web.welcome.noOrg') : t('web.welcome.hasOrgs')}</p>
      </div>
      {memberships.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label={t('web.welcome.yourOrgs')}>
          {memberships.map(org => (
            <li key={org.orgId}>
              <a
                href={`/o/${encodeURIComponent(org.slug)}/agents`}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                  event.preventDefault()
                  navigateShell(`/o/${encodeURIComponent(org.slug)}/agents`)
                }}
                className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-label text-foreground no-underline hover:bg-foreground/5"
              >
                <span className="min-w-0 truncate" {...nameProps(org.name)} />
                <span className="text-label-sm text-foreground/60">{roleLabel(org.role)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <div>
        <PrimaryButton onClick={() => navigateShell('/orgs/new')}>{t('web.welcome.createOrg')}</PrimaryButton>
      </div>
      <p className="text-label-sm text-foreground/70">{t('web.welcome.invitationHint')}</p>
    </PageColumn>
  )
}
