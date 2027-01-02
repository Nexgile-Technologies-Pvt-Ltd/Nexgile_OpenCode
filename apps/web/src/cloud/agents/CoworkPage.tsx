import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { AskForEditor } from '../../pages/AskForEditor'
import { ErrorScreen } from '../../shell/ErrorScreen'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlag, useFlagOffByDefault } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell, whenWorkspaceActive } from '../../shell/router'
import { sessionStore, useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { UsesNoAiPage } from '../../shell/UsesNoAiPage'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { agentsPath, canCreateWorkspace, canInstallApp, workspacePath } from './agents-model'
import { PersonalComposer } from './PersonalComposer'
import { addDirectChat } from './DirectChatMenu'
import { HomeChat, useHomeChatEntry } from './HomeChat'
import { CoworkFallback } from './HomeChatFrame'
import { useHomeChat } from './home-chat-state'
import type { ChatStartState } from './chat-start'
import { openPersonalWorkspace } from './personal-workspace'
import { createWorkspaceMenu } from './workspace-menu'
import { hostAllWork } from '../all-work/waiting'
import { CoworkTours } from '../tours'
import { hostOverviews } from './cowork-places'
import { workspacesStoreFor } from './workspaces-store'
import { closedWorkspaceOf } from '../repository-rights/my-rights'

type Entry = { workspace: Workspace | null } | { problem: AgentsProblem }
const WorkspaceAppPage = lazy(() => import('../../pages/WorkspaceAppPage'))

/** Direct chat needs no workspace. Keep the runner-only entry for deployments without it. */
export default function CoworkPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayCreate = canCreateWorkspace(org)
  const userId = useKnownSession().session?.user.id
  const creationOn = useFlag('cloud.workspace.create', orgId)
  const usesAi = useFlag('cloud.ai', orgId)
  const direct = useFlagOffByDefault('cloud.cowork.direct', orgId)
  const useDirect = direct === 'on' && mayCreate
  const [entry, setEntry] = useState<Entry>()
  const chat = useHomeChatEntry()
  const fromHome = !!chat
  useEffect(() => {
    // Home already owns the workspace lookup and the send, even if the runner is warm.
    if (!userId || fromHome || direct === 'wait' || !usesAi) return
    if (useDirect) {
      // Populate the switcher and prior chats without reserving or starting a machine.
      void workspacesStoreFor(orgId).refresh()
      return
    }
    const controller = new AbortController()
    void openPersonalWorkspace(platform, workspacesStoreFor(orgId), userId, mayCreate && creationOn).then(async workspace => {
      await whenWorkspaceActive(controller.signal)
      if (controller.signal.aborted) return
      if (workspace?.cowork?.canRun && workspace.state === 'running') {
        navigateShell(workspacePath(slug, workspace.id), { replace: true })
        return
      }
      setEntry({ workspace })
    }, error => {
      if (controller.signal.aborted) return
      // CTL-5: the page of that workspace says why it is closed for them, and what opens it
      const closed = closedWorkspaceOf(error)
      if (closed) navigateShell(workspacePath(slug, closed), { replace: true })
      else setEntry({ problem: agentsProblem(error) })
    })
    return () => controller.abort()
  }, [userId, orgId, slug, mayCreate, creationOn, fromHome, direct, useDirect, usesAi])

  if (!userId) return <LoadingScreen label={t('cloud.cowork.opening')} />
  if (!usesAi) return <UsesNoAiPage text={t('web.noAi.cowork')}><ShellLink className="text-accent underline underline-offset-2" href={agentsPath(slug)}>{t('web.noAi.workspaces')}</ShellLink></UsesNoAiPage>
  // Mounting the disconnected app here would bind this document to a temporary
  // host and force a full reload to install the real runner a moment later.
  if (chat && !entry) return <HomeChat key={chat.request.key} chat={chat} slug={slug} orgId={orgId} userId={userId} />
  if (useDirect) return <CoworkApp direct workspace={null} chat={null} userId={userId} canAddRepository={creationOn} />
  if (!entry) return <LoadingScreen label={t('cloud.cowork.opening')} />
  if (!chat && entry && 'problem' in entry) {
    return (
      <ErrorScreen title={t('cloud.cowork.unavailable')} message={t(entry.problem.key, entry.problem.values)} onRetry={() => window.location.reload()}>
        <a className="text-accent underline" href={agentsPath(slug)}>{t('cloud.agents.switcher.all')}</a>
      </ErrorScreen>
    )
  }
  return <CoworkApp workspace={entry && 'workspace' in entry ? entry.workspace : null} chat={chat} userId={userId} canAddRepository={creationOn && mayCreate} />
}

function CoworkApp({ workspace, chat, userId, canAddRepository, direct }: { workspace: Workspace | null; chat: ChatStartState | null; userId: string; canAddRepository: boolean; direct?: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const hasComposer = !!workspace || !!chat
  const workspaceMenu = useMemo(() => {
    const menu = createWorkspaceMenu({
      orgId, orgSlug: slug, who: org, currentId: workspace?.id ?? null, notRunning: { personal: workspace }, accountHref: '/account',
      signOut: () => void sessionStore.signOut(),
    })
    if (direct) {
      addDirectChat(menu, { org, orgId, slug, userId, mayCreate: canAddRepository, mayConnect: canInstallApp(org) })
    } else if (hasComposer) {
      // Keep the unsent draft in this tab's app while navigating other panes.
      const draft = { text: '', input: null as HTMLTextAreaElement | null, focus: false }
      // The app is mounted once in a second React root. Observe new Home submissions here too.
      menu.Composer = function Composer() {
        const pending = useHomeChat(orgId, userId)
        if (pending) return <HomeChat embedded key={pending.request.key} chat={pending} slug={slug} orgId={orgId} userId={userId} />
        return workspace && <PersonalComposer workspace={workspace} org={org} slug={slug} userId={userId} draft={draft} canAddRepository={canAddRepository} mayConnectModel={canInstallApp(org)} />
      }
      menu.focusComposer = () => {
        if (draft.input) draft.input.focus()
        else draft.focus = true
      }
    } else if (!canCreateWorkspace(org)) {
      menu.Composer = function Composer() {
        return <ReaderStart orgId={orgId} line={menu.withoutWorkspace?.() ?? ''} />
      }
      // New has no message to put the cursor in: it answers with the reason
      menu.focusComposer = () => { toast.info(menu.withoutWorkspace?.() ?? '', { id: 'no-workspace' }) }
    }
    return menu
  }, [org, orgId, slug, workspace, userId, canAddRepository, hasComposer, direct])
  const allWork = useMemo(() => hostAllWork(orgId, slug), [orgId, slug])
  const overviews = useMemo(() => hostOverviews(org), [org])
  const pending = direct ? <CoworkFallback orgId={orgId} userId={userId} />
    : chat && <HomeChat key={chat.request.key} chat={chat} slug={slug} orgId={orgId} userId={userId} />
  return (
    <Suspense fallback={pending ?? <LoadingScreen label={t('cloud.cowork.opening')} />}>
      <WorkspaceAppPage cowork connection={null} workspaceMenu={workspaceMenu} memberId={userId} connectingFallback={pending || undefined} allWork={allWork} overviews={overviews} />
      <CoworkTours orgId={orgId} userId={userId} />
    </Suspense>
  )
}

/** A viewer starts no chat of their own: they open what is shared with them, or ask for the role that starts one. */
function ReaderStart({ orgId, line }: { orgId: string; line: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 overflow-y-auto p-4 sm:p-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="font-serif text-display text-foreground text-balance">{t('session.emptyTitleFirst')}</h1>
        <p className="max-w-prose text-copy text-secondary text-balance">{line}</p>
      </div>
      <div className="w-full max-w-xl"><AskForEditor orgId={orgId} title={t('cloud.start.askTitle')} /></div>
    </div>
  )
}
