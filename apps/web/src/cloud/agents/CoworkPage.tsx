import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { ErrorScreen } from '../../shell/ErrorScreen'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell, whenWorkspaceActive } from '../../shell/router'
import { sessionStore, useKnownSession } from '../../shell/session'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { agentsPath, canCreateWorkspace, canInstallApp, workspacePath } from './agents-model'
import { PersonalComposer } from './PersonalComposer'
import { HomeChat, useHomeChatEntry } from './HomeChat'
import { useHomeChat } from './chat-launch'
import type { ChatStartState } from './chat-start'
import { openPersonalWorkspace } from './personal-workspace'
import { createWorkspaceMenu } from './workspace-menu'
import { workspacesStoreFor } from './workspaces-store'

type Entry = { workspace: Workspace | null } | { problem: AgentsProblem }
const WorkspaceAppPage = lazy(() => import('../../pages/WorkspaceAppPage'))

/** Reserve the default only when the person enters Cowork. No other product starts a runner. */
export default function CoworkPage() {
  const { t } = useTranslation()
  const { orgId, slug, role } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id
  const creationOn = useFlag('cloud.workspace.create', orgId)
  const [entry, setEntry] = useState<Entry>()
  const chat = useHomeChatEntry()
  const fromHome = !!chat
  useEffect(() => {
    // Home already owns the workspace lookup and the send, even if the runner is warm.
    if (!userId || fromHome) return
    const controller = new AbortController()
    void openPersonalWorkspace(platform, workspacesStoreFor(orgId), userId, canCreateWorkspace(role) && creationOn).then(async workspace => {
      await whenWorkspaceActive(controller.signal)
      if (controller.signal.aborted) return
      if (workspace?.cowork?.canRun && workspace.state === 'running') {
        navigateShell(workspacePath(slug, workspace.id), { replace: true })
        return
      }
      setEntry({ workspace })
    }, error => {
      if (!controller.signal.aborted) setEntry({ problem: agentsProblem(error) })
    })
    return () => controller.abort()
  }, [userId, orgId, slug, role, creationOn, fromHome])

  if (!userId) return <LoadingScreen label={t('cloud.cowork.opening')} />
  // Mounting the disconnected app here would bind this document to a temporary
  // host and force a full reload to install the real runner a moment later.
  if (chat && !entry) return <HomeChat key={chat.request.key} chat={chat} slug={slug} orgId={orgId} userId={userId} />
  if (!entry) return <LoadingScreen label={t('cloud.cowork.opening')} />
  if (!chat && entry && 'problem' in entry) {
    return (
      <ErrorScreen title={t('cloud.cowork.unavailable')} message={t(entry.problem.key, entry.problem.values)} onRetry={() => window.location.reload()}>
        <a className="text-accent underline" href={agentsPath(slug)}>{t('cloud.agents.switcher.all')}</a>
      </ErrorScreen>
    )
  }
  return <CoworkApp workspace={entry && 'workspace' in entry ? entry.workspace : null} chat={chat} userId={userId} canAddRepository={creationOn && canCreateWorkspace(role)} />
}

function CoworkApp({ workspace, chat, userId, canAddRepository }: { workspace: Workspace | null; chat: ChatStartState | null; userId: string; canAddRepository: boolean }) {
  const { t } = useTranslation()
  const { orgId, slug, role } = useCurrentOrg()
  const hasComposer = !!workspace || !!chat
  const workspaceMenu = useMemo(() => {
    const menu = createWorkspaceMenu({
      orgId, orgSlug: slug, role, currentId: workspace?.id ?? null, notRunning: { personal: workspace }, accountHref: '/account',
      signOut: () => void sessionStore.signOut(),
    })
    if (hasComposer) {
      // Keep the unsent draft in this tab's app while navigating other panes.
      const draft = { text: '', input: null as HTMLTextAreaElement | null, focus: false }
      // The app is mounted once in a second React root. Observe new Home submissions here too.
      menu.Composer = function Composer() {
        const pending = useHomeChat(orgId, userId)
        if (pending) return <HomeChat embedded key={pending.request.key} chat={pending} slug={slug} orgId={orgId} userId={userId} />
        return workspace && <PersonalComposer workspace={workspace} orgId={orgId} slug={slug} userId={userId} draft={draft} canAddRepository={canAddRepository} mayConnectModel={canInstallApp(role)} />
      }
      menu.focusComposer = () => {
        if (draft.input) draft.input.focus()
        else draft.focus = true
      }
    }
    return menu
  }, [orgId, slug, role, workspace, userId, canAddRepository, hasComposer])
  const pending = chat && <HomeChat key={chat.request.key} chat={chat} slug={slug} orgId={orgId} userId={userId} />
  return (
    <Suspense fallback={pending ?? <LoadingScreen label={t('cloud.cowork.opening')} />}>
      <WorkspaceAppPage cowork connection={null} workspaceMenu={workspaceMenu} memberId={userId} connectingFallback={pending || undefined} />
    </Suspense>
  )
}
