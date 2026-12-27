import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldQuestion } from 'lucide-react'
import { RPC_CHANNELS, type HookTrustItem, type TrustSummary } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import { useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'

/** How many commands or files the question itself names; the rest is one press away. */
const NAMED = 3
const LATER_KEY = 'nexgile.trustLater:'

function tabStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

/** What a repository would have the agent do or read, by kind: the commands of its hooks first. */
export function whatItBrings({ hooks, agents, steering, skills, contextFiles, other }: TrustSummary['wouldLoad']): { commands: string[]; files: string[] } {
  return {
    commands: [...new Set(hooks.flatMap(hook => hook.commands))],
    files: [...new Set([...hooks.map(hook => hook.file), ...contextFiles, ...skills, ...steering, ...agents, ...other])],
  }
}

/**
 * The hooks whose exact command was on screen. Whoever allowed it read them, so they are approved with it (MSH-15);
 * one of another kind, or whose command was cut, is reviewed by itself.
 */
export function hooksShown(hooks: readonly HookTrustItem[], commands: readonly string[]): string[] {
  const shown = new Set(commands)
  return hooks
    .filter(hook => hook.state === 'pending' && hook.actionType === 'shell' && hook.executable !== undefined
      && (shown.has([hook.executable, ...(hook.args ?? [])].join(' ')) || (hook.args?.length === 2 && hook.args[0] === '-c' && shown.has(hook.args[1]!))))
    .map(hook => hook.id)
}

export interface RepositoryTrustViewProps {
  summary: TrustSummary
  mayTrust: boolean
  busy: boolean
  /** It moved on after it was shown: what it brings now is on screen, and needs another look. */
  isChanged: boolean
  hasFailed: boolean
  /** With the commands that were on screen then. */
  onAllow(commands: string[]): void
  onLater(): void
  className?: string
}

/** The question about one repository. Everything it names was written by whoever wrote the repository, and is text. */
export function RepositoryTrustView({ summary, mayTrust, busy, isChanged, hasFailed, onAllow, onLater, className }: RepositoryTrustViewProps) {
  const { t } = useTranslation()
  const id = React.useId()
  const [isOpen, setOpen] = React.useState(false)
  const { commands, files } = whatItBrings(summary.wouldLoad)
  const blocked = summary.outsideLinks.length > 0
  const repository = summary.nameWithOwner
  const [title, line] = commands.length > 0
    ? [t('chat.repositoryTrust.commandTitle', { repository }), t('chat.repositoryTrust.commandLine')]
    : files.length > 0
      ? [t('chat.repositoryTrust.filesTitle', { repository }), t('chat.repositoryTrust.filesLine')]
      : [t('chat.repositoryTrust.plainTitle', { repository }), t('chat.repositoryTrust.plainLine')]
  const named = (blocked ? summary.outsideLinks : commands.length > 0 ? commands : files).slice(0, NAMED)
  const more = commands.length + files.length > named.length && !blocked
  const list = (items: readonly string[], label: string) => (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
      {items.map(item => <li key={item} className="max-w-full rounded-sm bg-background px-2 py-0.5 font-mono text-label-sm break-all">{item}</li>)}
    </ul>
  )
  return (
    <section aria-labelledby={`${id}-title`} className={cn('flex max-h-[45vh] shrink-0 items-start gap-3 overflow-y-auto rounded-lg border border-info/30 bg-info-tint p-3 text-label', className)} data-testid="repository-trust">
      <ShieldQuestion aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 id={`${id}-title`} className="font-semibold break-words">{title}</h3>
        {isChanged && <p role="status">{t('chat.repositoryTrust.changed')}</p>}
        {named.length > 0 && list(named, blocked ? t('chat.repositoryTrust.links') : commands.length > 0 ? t('chat.repositoryTrust.commands') : t('chat.repositoryTrust.files'))}
        <p className="text-label-sm text-secondary">
          {blocked ? t('chat.repositoryTrust.blocked') : line}
          {!blocked && !mayTrust && ` ${t('chat.folderTrust.ownerOnly')}`}
          {more && (
            <>
              {' '}
              <button type="button" className="font-medium text-foreground underline underline-offset-2" aria-expanded={isOpen} onClick={() => setOpen(now => !now)}>
                {isOpen ? t('chat.repositoryTrust.less') : t('chat.repositoryTrust.more')}
              </button>
            </>
          )}
        </p>
        {isOpen && more && (
          <div className="flex flex-col gap-2">
            {commands.length > NAMED && list(commands, t('chat.repositoryTrust.commands'))}
            {files.length > 0 && list(files, t('chat.repositoryTrust.files'))}
            {(summary.truncated || summary.searchLimited) && <p className="text-label-sm text-secondary">{t('chat.repositoryTrust.cut')}</p>}
          </div>
        )}
        {hasFailed && <p role="alert" className="text-label-sm text-destructive">{t('chat.repositoryTrust.failed')}</p>}
        <div className="flex flex-wrap gap-2">
          {mayTrust && !blocked && <Button size="md" variant="primary" onClick={() => onAllow(isOpen ? commands : commands.slice(0, NAMED))} disabled={busy}>{busy ? t('chat.repositoryTrust.allowing') : t('chat.repositoryTrust.allow')}</Button>}
          <Button size="md" variant="secondary" onClick={onLater}>{mayTrust && !blocked ? t('chat.repositoryTrust.later') : t('common.dismiss')}</Button>
        </div>
      </div>
    </section>
  )
}

/**
 * In a cloud workspace, above the message box of a chat whose repository nobody trusted yet (docs/cloud/home.md): what the
 * repository would run or tell the agent, and whether it may. The chat works without an answer; "Not now" is for this
 * chat in this tab. `fallback` shows when the runner cannot say what the repository brings.
 */
export function RepositoryTrustCard({ path, workspaceId, chatId, onTrusted, onAnswered, fallback, className }: {
  /** The checkout of the repository. */
  path: string
  workspaceId: string
  chatId: string
  onTrusted(): void
  /** Allowed or put off: the question goes, and the focus with it unless it is put somewhere. */
  onAnswered?(): void
  fallback: React.ReactNode
  className?: string
}) {
  const mayTrust = useRoleAllows(RPC_CHANNELS.cloudWorkspace.TRUST_REPOSITORY)
  const [summary, setSummary] = React.useState<TrustSummary | 'failed' | null>(null)
  const [state, setState] = React.useState({ busy: false, isChanged: false, hasFailed: false })
  const [isLater, setLater] = React.useState(() => tabStorage()?.getItem(LATER_KEY + chatId) === path)
  const read = React.useCallback(async () => {
    const answer = await window.electronAPI.getRepositoryTrust(path)
    setSummary(answer)
    return answer
  }, [path])
  React.useEffect(() => {
    let isLeft = false
    window.electronAPI.getRepositoryTrust(path).then(answer => { if (!isLeft) setSummary(answer) }, () => { if (!isLeft) setSummary('failed') })
    return () => { isLeft = true }
  }, [path])
  if (isLater || summary === null) return null
  if (summary === 'failed') return fallback
  const allow = async (commands: string[]) => {
    setState({ busy: true, isChanged: false, hasFailed: false })
    try {
      await window.electronAPI.trustRepository(path, summary.headSha)
      if (commands.length > 0) {
        // Without this the next line above the box asks about the same commands again
        try {
          const ids = hooksShown((await window.electronAPI.getHookTrust(workspaceId, path)).hooks, commands)
          if (ids.length > 0) await window.electronAPI.approveHooks(workspaceId, path, ids)
        } catch {
          // The hooks stay off, and their own review says so
        }
      }
      onTrusted()
      onAnswered?.()
    } catch (error) {
      const isChanged = (error as { code?: unknown } | null)?.code === 'TRUST_STALE_HEAD'
      if (isChanged) await read().catch(() => undefined)
      setState({ busy: false, isChanged, hasFailed: !isChanged })
    }
  }
  return (
    <RepositoryTrustView
      summary={summary} mayTrust={mayTrust} {...state} className={className}
      onAllow={commands => void allow(commands)}
      onLater={() => {
        setLater(true)
        onAnswered?.()
        try {
          tabStorage()?.setItem(LATER_KEY + chatId, path)
        } catch {
          // A browser that keeps nothing asks again after a reload
        }
      }}
    />
  )
}
