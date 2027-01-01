/** The tab Drafts, behind `files`: files of the map come in (USE-9). What somebody compared stays while they look at an entry, and until they close the tab. Nobody else who signs in here sees it. */
import { useSyncExternalStore } from 'react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { useSayCounts } from '../drafts/say-counts'
import { mapPath } from '../paths'
import { BringFiles } from './BringFiles'
import { FilesStore } from './files-store'

let kept: { of: string; store: FilesStore } | null = null

export default function FilesIn() {
  const org = useCurrentOrg()
  const of = `${sessionStore.snapshot().session?.user.id ?? ''} ${org.orgId}`
  if (kept?.of !== of) kept = { of, store: new FilesStore(platform, org.orgId) }
  const { store } = kept
  useSayCounts(useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot).taken)
  return <BringFiles store={store} org={org} backHref={mapPath(org.slug, 'drafts')} />
}
