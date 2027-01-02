/** The card of one's own secrets with the space that the address names, else the one that is open; nothing where no space has them. */
import { PERSONAL_SECRETS_FLAG } from '@nexgile/platform-client'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { useSpacesWith } from '../../shell/flags'
import { currentPath, navigateShell, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { OwnSecretsCard } from './OwnSecretsCard'

/** `quiet`: beside other things, where nothing says that it may still come. */
export function OwnSecrets({ quiet = false }: { quiet?: boolean }) {
  const { session } = useKnownSession()
  const all = (session?.memberships ?? []).filter((one) => !one.suspended)
  const { ids, isKnown } = useSpacesWith(PERSONAL_SECRETS_FLAG, all.map((one) => one.orgId))
  const search = new URLSearchParams(useShellSearch())
  const asked = search.get('org')
  const spaces = all.filter((one) => ids.includes(one.orgId))
  const chosen = spaces.find((one) => one.orgId === asked) ?? spaces.find((one) => one.orgId === session?.currentOrgId) ?? spaces[0]
  if (!chosen) return isKnown || quiet ? null : <SettingsTableSkeleton />
  return (
    <OwnSecretsCard
      key={chosen.orgId}
      spaces={spaces}
      chosen={chosen}
      onChoose={(orgId) => {
        search.set('org', orgId)
        navigateShell(`${currentPath().split(/[?#]/)[0]}?${search}`, { replace: true })
      }}
    />
  )
}
