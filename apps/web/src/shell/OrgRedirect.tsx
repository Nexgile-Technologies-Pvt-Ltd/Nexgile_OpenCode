/**
 * The two short addresses of an organisation, which hold no page of their own and send the tab on:
 *
 * - `/o/<slug>`, the address the General settings show as the organisation's URL name: the product the person last used
 *   there, as `/` does for the organisation they are in (`orgHomePathFor`).
 * - `/o/<slug>/settings`: the first settings page.
 *
 * Both are organisation routes, so somebody who is no member finds nothing and a guest goes to what is shared with them
 * (`OrgRoute`).
 */
import { useEffect } from 'react'
import { settingsPath } from '../settings/registry'
import { LoadingScreen } from './LoadingScreen'
import { useCurrentOrg } from './OrgRoute'
import { orgHomePathFor } from './product-area'
import { currentPath, navigateShell } from './router'
import { useSession } from './session'

export function OrgHomeRedirect() {
  const org = useCurrentOrg()
  const { session } = useSession()
  const userId = session?.user.id
  useEffect(() => {
    if (!userId) return
    const from = currentPath()
    let live = true
    void orgHomePathFor(userId, org).then((path) => {
      // only while this address still shows: the person may have followed a link meanwhile
      if (live && currentPath() === from) navigateShell(path, { replace: true })
    })
    return () => {
      live = false
    }
  }, [userId, org])
  return <LoadingScreen />
}

export function OrgSettingsRedirect() {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(settingsPath(org.slug, 'general'), { replace: true }), [org.slug])
  return <LoadingScreen />
}
