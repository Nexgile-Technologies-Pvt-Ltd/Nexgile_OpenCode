/**
 * Status bar along the bottom of the window (issue #24, KR-16 / KR-132).
 *
 * Left: the focused session's git branch (with changes and ahead/behind; opens Source Control),
 * the problems in the workspace (opens the Problems view), and the agent's
 * state. Right: the editor's file, cursor and language, and the sandbox and network state agent
 * commands run with (opens Settings > App, where the sandbox is set up).
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  GitBranch,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  XCircle,
} from 'lucide-react'
import type { SourceControlStatus } from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { workbenchOpenAtom, openFileInWorkbench, showWorkbenchSideView } from '@/atoms/workbench'
import { useAppShellContext } from '@/context/AppShellContext'
import { useEditorStatus } from '@/lib/editor-status'
import { useSandboxStatus } from '@/lib/sandbox-status'
import { useExtensionWorkspaceFolder } from '@/lib/extensions'
import { useOptionalActionRegistry } from '@/actions'
import type { SandboxStatus } from '../../../shared/types'
import { agentStateOf, displayPath, languageName, sandboxIndicatorOf } from './status-bar-state'

export const STATUS_BAR_HEIGHT = 24

/** How often the branch refreshes while the window is focused */
const GIT_POLL_MS = 10_000

/** The repository status of `dir`, refreshed on focus, every few seconds and when `refreshKey` changes. */
function useGitStatus(dir: string | undefined, refreshKey: unknown): SourceControlStatus | null {
  const [status, setStatus] = React.useState<SourceControlStatus | null>(null)
  const dirRef = React.useRef(dir)
  dirRef.current = dir

  const refresh = React.useCallback(async () => {
    const current = dirRef.current
    const api = window.electronAPI
    if (!current || typeof api?.sourceControlStatus !== 'function') {
      setStatus(null)
      return
    }
    try {
      const result = await api.sourceControlStatus(current)
      if (dirRef.current === current) setStatus(result.kind === 'repo' ? result.status : null)
    } catch {
      if (dirRef.current === current) setStatus(null)
    }
  }, [])

  // A new folder: forget the old branch
  React.useEffect(() => {
    setStatus(null)
  }, [dir])

  React.useEffect(() => {
    void refresh()
  }, [dir, refreshKey, refresh])

  React.useEffect(() => {
    if (!dir) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) void refresh()
    }, GIT_POLL_MS)
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [dir, refresh])

  return status
}

const ITEM = 'flex items-center gap-1 h-full px-1.5 rounded-[4px] whitespace-nowrap min-w-0'
const BUTTON = 'hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent'

/** Errors and warnings in the workspace; opens the Problems view beside the editor (#28). */
function ProblemsItem() {
  const { t } = useTranslation()
  const { errors, warnings } = useEditorStatus()
  const hotkey = useOptionalActionRegistry()?.getHotkeyDisplay('view.showProblems')
  const title = t('statusBar.showProblems')
  // Read as "Problems: 1 error, 0 warnings"; the bare counts are for the eye (named by its text, not a label it would not show)
  const label = t('statusBar.problems', {
    errors: t('statusBar.problemsErrors', { count: errors }),
    warnings: t('statusBar.problemsWarnings', { count: warnings }),
  })
  return (
    <button
      type="button"
      className={cn(ITEM, BUTTON)}
      title={hotkey ? `${title} (${hotkey})` : title}
      data-testid="status-bar-problems"
      data-errors={errors}
      data-warnings={warnings}
      onClick={() => showWorkbenchSideView('problems')}
    >
      <span className="sr-only">{label}</span>
      <XCircle className={cn('h-3.5 w-3.5', errors > 0 && 'text-destructive')} aria-hidden />
      <span aria-hidden>{errors}</span>
      <AlertTriangle className={cn('h-3.5 w-3.5 ml-1', warnings > 0 && 'text-info')} aria-hidden />
      <span aria-hidden>{warnings}</span>
    </button>
  )
}

function SandboxItem({ status, onOpenSettings }: { status: SandboxStatus | null; onOpenSettings: () => void }) {
  const { t } = useTranslation()
  if (!status) return null
  const indicator = sandboxIndicatorOf(status)
  const network = t(`settings.sandbox.network.${status.network}`)
  const text = indicator === 'on'
    ? t('statusBar.sandboxOn', { network })
    : indicator === 'off'
      ? t('statusBar.sandboxOff')
      : indicator === 'refusing'
        ? t('statusBar.sandboxRefusing')
        : t('statusBar.sandboxUnavailable')
  const Icon = indicator === 'on' ? ShieldCheck : indicator === 'off' ? ShieldOff : ShieldAlert
  const title = [text, status.reason].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      onClick={onOpenSettings}
      className={cn(ITEM, BUTTON, (indicator === 'unavailable' || indicator === 'refusing') && 'text-destructive')}
      aria-label={t('statusBar.sandboxLabel', { state: text })}
      title={title}
      data-testid="status-bar-sandbox"
      data-sandbox={indicator}
      data-network={indicator === 'on' ? status.network : 'host'}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{text}</span>
    </button>
  )
}

export interface StatusBarProps {
  /** The session shown in the focused panel */
  sessionId: string | null
  onToggleSourceControl: () => void
  onOpenSandboxSettings: () => void
}

export function StatusBar({ sessionId, onToggleSourceControl, onOpenSandboxSettings }: StatusBarProps) {
  const { t } = useTranslation()
  const metaMap = useAtomValue(sessionMetaMapAtom)
  const workbenchOpen = useAtomValue(workbenchOpenAtom)
  const { pendingPermissions } = useAppShellContext()
  const { activeFile } = useEditorStatus()
  const sandbox = useSandboxStatus()

  const meta = sessionId ? metaMap.get(sessionId) : undefined
  const workingDirectory = meta?.workingDirectory
  useExtensionWorkspaceFolder(workingDirectory)
  const agent = sessionId ? agentStateOf(meta, (pendingPermissions.get(sessionId)?.length ?? 0) > 0) : null
  // Other sessions the agent is working in
  let othersWorking = 0
  for (const [id, other] of metaMap) {
    if (id !== sessionId && other.isProcessing) othersWorking += 1
  }

  // The agent may have changed the branch or files: refresh when a turn ends
  const git = useGitStatus(workingDirectory, meta?.isProcessing)
  const changes = git ? git.staged.length + git.unstaged.length + git.conflicts.length : 0
  const branchName = git ? (git.branch ?? (git.head ? t('statusBar.detached', { head: git.head }) : null)) : null

  const file = workbenchOpen ? activeFile : null

  return (
    <footer
      role="contentinfo"
      aria-label={t('statusBar.label')}
      data-testid="status-bar"
      className="relative z-panel shrink-0 flex items-center justify-between gap-2 px-2 text-[11px] leading-none text-secondary border-t border-separator bg-background select-none"
      style={{ height: STATUS_BAR_HEIGHT }}
    >
      <div className="flex items-center gap-1 h-full min-w-0">
        {git && branchName && (
          <button
            type="button"
            onClick={onToggleSourceControl}
            className={cn(ITEM, BUTTON)}
            aria-label={t('statusBar.branchLabel', { branch: branchName, count: changes })}
            title={git.upstream ? t('statusBar.branchTracking', { upstream: git.upstream }) : undefined}
            data-testid="status-bar-branch"
            data-branch={git.branch ?? ''}
            data-changes={changes}
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate max-w-[200px]">{branchName}{changes > 0 ? '*' : ''}</span>
            {git.ahead > 0 && <span className="flex items-center"><ArrowUp className="h-3 w-3" aria-hidden />{git.ahead}</span>}
            {git.behind > 0 && <span className="flex items-center"><ArrowDown className="h-3 w-3" aria-hidden />{git.behind}</span>}
          </button>
        )}
        <ProblemsItem />
        {agent && (
          <span
            role="status"
            className={cn(ITEM, agent === 'error' && 'text-destructive', agent === 'attention' && 'text-accent')}
            data-testid="status-bar-agent"
            data-agent={agent}
          >
            {agent === 'working' && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />}
            {agent === 'attention' && <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            {agent === 'error' && <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            {agent === 'idle' && <CircleCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{t(`statusBar.agent.${agent}`)}</span>
            {othersWorking > 0 && <span className="text-muted-foreground">{t('statusBar.othersWorking', { count: othersWorking })}</span>}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 h-full min-w-0">
        {file && (
          <>
            <button
              type="button"
              onClick={() => openFileInWorkbench(file.path)}
              className={cn(ITEM, BUTTON)}
              title={file.path}
              data-testid="status-bar-file"
            >
              <span className="truncate max-w-[320px]">{displayPath(file.path, workingDirectory)}</span>
            </button>
            <span className={ITEM} data-testid="status-bar-cursor">
              {t('statusBar.cursor', { line: file.line, column: file.column })}
              {file.selected > 0 && ` ${t('statusBar.selected', { count: file.selected })}`}
            </span>
            <span className={ITEM} data-testid="status-bar-language">{languageName(file.languageId)}</span>
          </>
        )}
        <SandboxItem status={sandbox} onOpenSettings={onOpenSandboxSettings} />
      </div>
    </footer>
  )
}
