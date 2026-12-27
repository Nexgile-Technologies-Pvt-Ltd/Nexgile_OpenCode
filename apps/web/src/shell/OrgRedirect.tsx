/**
 * The two short addresses of an organisation, which hold no page of their own and send the tab on:
 *
 * - `/o/<slug>`, the address the General settings show as the organisation's URL name: its first page, as `/` does for the
 *   organisation the person is in.
 * - `/o/<slug>/settings`: the first settings page.
 *
 * Both are organisation routes, so somebody who is no member finds nothing and a guest goes to what is shared with them
 * (`OrgRoute`).
 */
import { useEffect } from 'react'
import { settingsPath } from '../settings/registry'
import { LoadingScreen } from './LoadingScreen'
import { useCurrentOrg } from './OrgRoute'
import { navigateShell } from './router'
import { orgHomePath } from './session'

export function OrgHomeRedirect() {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(orgHomePath(org.slug), { replace: true }), [org.slug])
  return <LoadingScreen />
}

export function OrgSettingsRedirect() {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(settingsPath(org.slug, 'general'), { replace: true }), [org.slug])
  return <LoadingScreen />
}
