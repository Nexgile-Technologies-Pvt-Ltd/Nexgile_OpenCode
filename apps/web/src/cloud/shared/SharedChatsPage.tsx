/** `/o/:orgSlug/agents/shared/*` (SHW-4, docs/cloud/share-a-chat.md): the chats that are shared, and one of them for whom it is shared with. */
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import NotFoundPage from '../../shell/NotFoundPage'
import type { ShellPageProps } from '../../shell/routes'
import type { VisitClient } from '../published/visit'
import { SharedChatList } from './SharedChatList'
import { SharedChatPage } from './SharedChatPage'

export default function SharedChatsPage({ params, client = platform }: ShellPageProps & { client?: VisitClient }) {
  // Another organisation starts anew: nothing of the one before shows
  const { orgId } = useCurrentOrg()
  const [id, ...more] = (params['*'] ?? '').split('/').filter((part) => part !== '')
  if (more.length > 0) return <NotFoundPage />
  return id === undefined ? <SharedChatList key={orgId} client={client} /> : <SharedChatPage key={`${orgId} ${id}`} client={client} sharedChatId={id} />
}
