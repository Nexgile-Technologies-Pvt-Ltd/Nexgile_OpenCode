/**
 * The project's Agent page, `/o/:orgSlug/specs/:projectKey/ask` (SAG-09 step 8; AGT-1 step 5 named its tab **Agent**):
 * the person's own chats in the project, newest first, with the chat open beside them from 768 px (above it on a
 * phone). Everyone with a role on the project may ask; the chats are theirs alone (nobody else, project admins
 * included, sees them).
 *
 * It shares its store with the agent drawer (`chatStoreFor`, the project's chats): a chat opened here is the one the
 * drawer shows on the project's other pages, and an answer still being written goes on when the person leaves. The
 * list is read again each time the page opens (a chat started in another tab shows). The drawer itself is not on this
 * page, which shows the same chats in full.
 *
 * AGT-2.4: `?chat=<id>` (the Suggestions panel's **Open the chat** on a suggestion the person's agent made) opens that
 * chat. The address then names whichever chat is open, so that a reload, or Back from a document, shows it again: also one
 * that is not in the list, such as the chat of an area of a long recovery run.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ProjectFrame } from '../../components/ProjectFrame'
import { SPECS_PANEL } from '../../components/SpecsScreen'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/ProjectHomePage'
import { canManageKnowledge } from '../../knowledge/model'
import { seesLess } from '../../permissions'
import { AskAgent } from './AskAgentPanel'
import { chatStoreFor, type ChatClient } from './store'

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The chat the address asks for (`?chat=<id>`), or null without one or for a value that is not an id. */
export function chatToOpen(search: string): string | null {
  const value = new URLSearchParams(search).get('chat')
  return value && CHAT_ID.test(value) ? value.toLowerCase() : null
}

/** The page's address once `chatId` is open (null: a new chat), or null when it says so already. */
export function addressOfChat(href: string, chatId: string | null): string | null {
  const url = new URL(href)
  if (chatId === null ? !url.searchParams.has('chat') : chatToOpen(url.search) === chatId.toLowerCase()) return null
  if (chatId === null) url.searchParams.delete('chat')
  else url.searchParams.set('chat', chatId)
  return `${url.pathname}${url.search}${url.hash}`
}

export default function AskAgentPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient & ChatClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectChats key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function ProjectChats({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ChatClient }) {
  // the drawer's store: every chat of the person in the project, and the one open there
  const store = useMemo(() => chatStoreFor(client, { orgId: org.orgId, projectId: project.id }), [client, org.orgId, project.id])
  useEffect(() => {
    // a store made just now is reading its list already; one made before reads it again
    if (store.snapshot().chats !== undefined) void store.load()
  }, [store])
  // AGT-2.4: `?chat=<id>` (Open the chat), also when it changes while this page is open
  const asked = chatToOpen(useShellSearch())
  useEffect(() => {
    // a chat that is not the person's (or is gone) shows the chat's usual problem
    if (asked !== null && asked !== store.snapshot().chatId) void store.open(asked)
  }, [store, asked])
  // after the effect above, so that the address asks before it is told
  const openChat = useSyncExternalStore(store.subscribe, () => store.snapshot().chatId)
  useEffect(() => {
    const address = addressOfChat(window.location.href, store.snapshot().chatId)
    // told to `useShellSearch` as well: else it reads the new address only with the next render, that of New chat, and
    // the effect above takes it for a chat that is asked for
    if (address !== null) navigateShell(address, { replace: true })
  }, [store, openChat])
  // ACC-2: the setup card instead of the question box while the agent has no AI connection it can use
  const readiness = useMemo(() => ({ client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id }), [client, org.orgId, org.slug, project.id])
  const place = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  // EDT-1.2: the open chat's Agent changes box
  const changes = useMemo(() => ({ client, orgId: org.orgId, projectId: project.id }), [client, org.orgId, project.id])
  // AGT-4.3: the @ picker and the files; AGT-3.2: the "/" menu of the project's skills (no page suggests any here);
  // AGT-7: the Model picker's list
  const { t } = useTranslation()
  const pick = useMemo(() => ({ client, orgId: org.orgId, projectId: project.id }), [client, org.orgId, project.id])
  const skills = pick
  // AGT-6: Share on work item, for a role that may comment on the whole project (SGN-7)
  const part = seesLess(project)
  const share = useMemo(() => ({ client, orgId: org.orgId, canShare: project.allowed.includes('document.comment') && !part, canAsk: project.allowed.includes('document.edit') && !part }), [client, org.orgId, project.allowed, part])
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="ask" own={{ fact: t('specs.agent.chat.fact') }}>
      <div className={`${SPECS_PANEL} min-w-0`} data-project-ask="">
        <AskAgent store={store} place={place} readiness={readiness} layout="split" changes={changes} pick={pick} skills={skills} share={share} part={part} mayKeep={canManageKnowledge({ projectRole: project.myRole }) && !part} models={pick} canDownload={typeof client.download === 'function'} />
      </div>
    </ProjectFrame>
  )
}
