/** `/o/:orgSlug/agents/published/*` (SHW-3, docs/cloud/published-creations.md): the list, one published creation, and a creation that somebody wants to publish. */
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import NotFoundPage from '../../shell/NotFoundPage'
import type { ShellPageProps } from '../../shell/routes'
import { OnePublished } from './OnePublished'
import { placeOf } from './paths'
import { PublishedList } from './PublishedList'
import type { VisitClient } from './visit'

export default function PublishedPagesPage({ params, client = platform }: ShellPageProps & { client?: VisitClient }) {
  // Another organisation starts anew: nothing of the one before shows
  const { orgId } = useCurrentOrg()
  const place = placeOf(params['*'] ?? '')
  if (place.at === 'nowhere') return <NotFoundPage />
  return (
    <div className="mx-auto w-full max-w-[100rem] min-w-0 px-4 pt-4 pb-8 font-sans text-foreground sm:px-8 sm:pt-6" data-published-area="">
      {place.at === 'list' && <PublishedList key={orgId} client={client} />}
      {/* One element for both: a creation that is published gets the other address while its cards stay as they are */}
      {place.at !== 'list' && <OnePublished key={orgId} client={client} of={place.at === 'one' ? { publicationId: place.publicationId } : { workspaceId: place.workspaceId, creationId: place.creationId }} />}
    </div>
  )
}
