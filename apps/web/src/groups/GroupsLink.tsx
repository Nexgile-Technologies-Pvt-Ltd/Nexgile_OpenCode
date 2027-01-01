/** Under "there is no group yet" in the dialogs that give something to one (CTL-15): the way to the page that makes one, for whoever may open it. */
import { useTranslation } from 'react-i18next'
import { memberAllows } from '@nexgile/platform-client'
import { settingsPath } from '../settings/registry'
import { useCurrentOrg } from '../shell/OrgRoute'
import { ShellLink } from '../shell/ShellLink'

export function GroupsLink({ words = 'web.groups.open' }: { words?: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  if (org.personal || !memberAllows(org, 'studio.people.manage')) return null
  return <ShellLink href={settingsPath(org.slug, 'groups')} className="self-start text-label-sm font-medium text-accent underline-offset-2 hover:underline" data-to-groups="">{t(words)}</ShellLink>
}
