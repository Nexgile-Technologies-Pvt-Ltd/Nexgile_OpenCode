import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import WorkspaceAppPage from '../../pages/WorkspaceAppPage'
import { ErrorScreen } from '../../shell/ErrorScreen'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell, whenWorkspaceActive } from '../../shell/router'
import { sessionStore, useKnownSession } from '../../shell/session'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { agentsPath, canCreateWorkspace, workspacePath } from './agents-model'
import { PersonalComposer } from './PersonalComposer'
import { openPersonalWorkspace } from './personal-workspace'
import { createWorkspaceMenu } from './workspace-menu'
import { workspacesStoreFor } from './workspaces-store'

type Entry = { workspace: Workspace | null } | { problem: AgentsProblem }

/** Reserve the default only when the person enters Cowork. No other product starts a runner. */
export default function CoworkPage() {
  const { t } = useTranslation()
  const { orgId, slug, role } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id
  const creationOn = useFlag('cloud.workspace.create', orgId)
  const [entry, setEntry] = useState<Entry>()
  useEffect(() => {
    if (!userId) return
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
  }, [userId, orgId, slug, role, creationOn])

  if (!userId || !entry) return <LoadingScreen label={t('cloud.cowork.opening')} />
  if ('problem' in entry) {
    return (
      <ErrorScreen title={t('cloud.cowork.unavailable')} message={t(entry.problem.key, entry.problem.values)} onRetry={() => window.location.reload()}>
        <a className="text-accent underline" href={agentsPath(slug)}>{t('cloud.agents.switcher.all')}</a>
      </ErrorScreen>
    )
  }
  return <CoworkApp workspace={entry.workspace} userId={userId} canAddRepository={creationOn && canCreateWorkspace(role)} />
}

function CoworkApp({ workspace, userId, canAddRepository }: { workspace: Workspace | null; userId: string; canAddRepository: boolean }) {
  const { orgId, slug, role } = useCurrentOrg()
  const workspaceMenu = useMemo(() => {
    const menu = createWorkspaceMenu({
      orgId, orgSlug: slug, role, currentId: workspace?.id ?? null, notRunning: { personal: workspace }, accountHref: '/account',
      signOut: () => void sessionStore.signOut(),
    })
    if (workspace) {
      // Keep the unsent draft in this tab's app while navigating other panes.
      const draft = { text: '', input: null as HTMLTextAreaElement | null, focus: false }
      menu.Composer = () => <PersonalComposer workspace={workspace} orgId={orgId} slug={slug} userId={userId} draft={draft} canAddRepository={canAddRepository} />
      menu.focusComposer = () => {
        if (draft.input) draft.input.focus()
        else draft.focus = true
      }
    }
    return menu
  }, [orgId, slug, role, workspace, userId, canAddRepository])
  return <WorkspaceAppPage cowork connection={null} workspaceMenu={workspaceMenu} memberId={userId} />
}
