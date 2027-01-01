/**
 * `/account/deputies` (SGN-8): who stands in for the person while they are away, and for whom they stand in, one card for
 * each organisation. A personal space has nobody else in it, so it is not listed. The list and the form are the Specs
 * area's (`specs/deputies/`), as on the Members pages.
 */
import { useTranslation } from 'react-i18next'
import { UserRoundCheck } from 'lucide-react'
import { SettingsCard } from '../settings/components/SettingsCard'
import { useFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import { useSession, type Membership } from '../shell/session'
import { organisationsOf } from '../shell/spaces'
import { DeputiesBlock, DeputiesCard } from '../specs/deputies/DeputiesBlock'
import { DEPUTIES_FLAG, type DeputyPerson } from '../specs/deputies/model'

export default function DeputiesTab() {
  const { t } = useTranslation()
  const { session } = useSession()
  if (!session) return null
  const orgs = organisationsOf(session.memberships).filter((m) => !m.suspended)
  const me = { userId: session.user.id, displayName: session.user.displayName }
  return (
    <div className="grid min-w-0 gap-4 sm:gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(32rem, 100%), 1fr))' }} data-account-deputies={orgs.length}>
      {orgs.length === 0 && (
        <SettingsCard id="account-deputies" icon={UserRoundCheck} title={t('specs.deputies.title')} subtitle={t('specs.deputies.description')}>
          <p className="text-label-sm text-foreground/70">{t('specs.deputies.nobodyElse')}</p>
        </SettingsCard>
      )}
      {orgs.map((org) => <OrgDeputies key={org.orgId} org={org} me={me} alone={orgs.length === 1} />)}
    </div>
  )
}

function OrgDeputies({ org, me, alone }: { org: Membership; me: DeputyPerson; alone: boolean }) {
  const { t } = useTranslation()
  const on = useFlag(DEPUTIES_FLAG, org.orgId)
  return (
    <div className="min-w-0 [&>section]:h-full" data-account-deputies-of={org.slug}>
      <DeputiesCard id={`account-deputies-${org.slug}`} title={alone ? t('specs.deputies.title') : t('specs.deputies.titleOf', { org: org.name })} subtitle={t('specs.deputies.description')}>
        {on ? <DeputiesBlock client={platform} orgId={org.orgId} me={me} scope={{ kind: 'mine' }} /> : <p className="text-label-sm text-foreground/70" data-deputies-off="">{t('specs.deputies.off')}</p>}
      </DeputiesCard>
    </div>
  )
}
