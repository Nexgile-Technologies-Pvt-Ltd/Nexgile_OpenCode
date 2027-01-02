/**
 * SourceControlPanel — the session's Source Control pane, docked beside the transcript (desktop),
 * for the repository that contains the session's folder (gap analysis E2-4: KR-12, KR-21).
 *
 * Header: title, refresh, ··· (fetch, pull, push, stage / unstage / discard all), close.
 * Branch row: the branch picker (switch to a local or remote branch, or create one) and sync
 * (pull then push, with the counts; "Publish" for a branch the remote does not have yet).
 * Commit box: the message, "Generate commit message" (the session's model writes a Conventional
 * Commits message from the staged changes), and Commit (⌘/Ctrl+Enter).
 * Lists: merge conflicts, staged changes and changes; a row opens the file's diff, its buttons
 * stage, unstage or discard it; "Open" shows the file in the code editor beside the chat.
 * Multi-root sessions (E2-10): a folder picker under the header chooses which of the session's
 * folders' repository the pane shows. A folder that only holds repositories, such as a cloud
 * workspace's own with `<owner>/<name>` in it, is replaced by those.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Folder,
  ChevronRight,
  CloudUpload,
  FileText,
  GitBranch,
  GitBranchPlus,
  Minus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  SourceControlBranch,
  SourceControlFileChange,
  SourceControlFileStatus,
  SourceControlStatus,
} from '@nexgile/shared/protocol'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { classifyFile, MultiDiffPreviewOverlay, Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { emptyAtOnce, writtenSince } from '@nexgile/ui/after-sending'
import { useComputerEditor, useRoleAllows, useWebEditor } from '@/host'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FileName } from '@/components/ui/file-path'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { useRowsInView } from '@/hooks/useRowsInView'
import { useTheme } from '@/hooks/useTheme'
import { useTrustFolder } from '@/hooks/useTrustFolder'
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { openFileInWorkbench } from '@/atoms/workbench'
import { folderName } from '@/components/app-shell/input/FolderTrustBanner'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { isEditorTextFile } from '@/components/workbench/editor-files'
import { branchNameParts, CREATE_BRANCH_VALUE, currentFirst, rankBranchRow } from './branch-match'
import { keepDrafts, keptDrafts, withDraft } from './commit-drafts'
import { commitHintKey } from './commit-hint'
import { OwnChecks } from './OwnChecks'
import { sameSidesKey } from './same-sides'
import { choiceName, repositoryChoices, shownFolder, useSourceControl, type RepositoriesInside } from './use-source-control'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

export interface SourceControlPanelProps {
  sessionId: string
  /** The session's folder; the pane shows the repository that contains it */
  workingDirectory: string | undefined
  /**
   * Multi-root (E2-10): every folder of the session whose repository the pane can show,
   * `workingDirectory` first. With more than one, the user picks which.
   */
  folders?: string[]
  onClose: () => void
  /** Opens a file (absolute path) the way the transcript's file links do */
  onOpenFile: (path: string) => void
}

/** Code and text open in the editor beside the chat; other files in their in-app preview. */
function openChangedFile(path: string, onOpenFile: (path: string) => void): void {
  if (isEditorTextFile(path.slice(path.lastIndexOf('/') + 1))) openFileInWorkbench(path)
  else onOpenFile(path)
}

/** A file with conflicts opens as text, Markdown too: its preview would hide the lines to choose from. */
function openConflictedFile(path: string, onOpenFile: (path: string) => void): void {
  if (classifyFile(path.toLowerCase()).type === 'markdown') openFileInWorkbench(path)
  else openChangedFile(path, onOpenFile)
}

/** One letter per status, as git and VS Code show them */
const STATUS_LETTER: Record<SourceControlFileStatus, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  'type-changed': 'T',
  untracked: 'U',
  conflicted: '!',
}

const STATUS_COLOR: Record<SourceControlFileStatus, string> = {
  modified: 'text-info',
  added: 'text-success',
  deleted: 'text-destructive',
  renamed: 'text-info',
  copied: 'text-info',
  'type-changed': 'text-info',
  untracked: 'text-success',
  conflicted: 'text-destructive',
}

/** Paths a git command needs for one change (a rename also needs its old name) */
function changePaths(change: SourceControlFileChange): string[] {
  return change.origPath ? [change.path, change.origPath] : [change.path]
}

function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? { name: path, folder: '' } : { name: path.slice(slash + 1), folder: path.slice(0, slash) }
}

function joinRepoPath(root: string, path: string): string {
  return `${root.replace(/[\\/]+$/, '')}/${path}`
}

type DiscardTarget = { kind: 'file'; change: SourceControlFileChange } | { kind: 'all' } | { kind: 'merge' }

interface OpenDiff {
  change: SourceControlFileChange
  staged: boolean
  original: string
  modified: string
}

export function SourceControlPanel({ sessionId, workingDirectory, folders, onClose, onOpenFile }: SourceControlPanelProps) {
  const { t } = useTranslation()
  const { isDark } = useTheme()
  // Whoever may not change files reads the branch, the changes and each comparison
  const mayChange = useRoleAllows('sourceControl:stage')
  const inVsCode = [useWebEditor(), useComputerEditor()].some(Boolean)
  // Multi-root: the folder whose repository is shown (the working directory until another is picked)
  const roots = folders && folders.length > 0 ? folders : workingDirectory ? [workingDirectory] : []
  const [picked, setPicked] = React.useState<string | null>(null)
  // A folder that only holds repositories (a cloud workspace's own) is replaced by them
  const [inside, setInside] = React.useState<RepositoriesInside>({})
  const choices = repositoryChoices(roots, inside)
  const dir = shownFolder(roots, inside, picked)
  const { result, busy, refresh, said, forget, run } = useSourceControl(dir, (folder, repositories) => {
    setInside(known => ((known[folder] ?? []).join('\n') === repositories.join('\n') ? known : { ...known, [folder]: repositories }))
  })
  const [drafts, setDrafts] = React.useState(keptDrafts)
  React.useEffect(() => keepDrafts(drafts), [drafts])
  const message = (dir && drafts[dir]) || ''
  const setMessage = (next: string | ((now: string) => string)) => {
    if (dir) setDrafts(now => withDraft(now, dir, next))
  }
  const [discardTarget, setDiscardTarget] = React.useState<DiscardTarget | null>(null)
  const [diff, setDiff] = React.useState<OpenDiff | null>(null)

  const status = result?.kind === 'repo' ? result.status : null

  const stagePaths = (paths: string[] | 'all') => dir && run('stage', () => window.electronAPI.sourceControlStage(dir, paths))
  const unstagePaths = (paths: string[] | 'all') => dir && run('unstage', () => window.electronAPI.sourceControlUnstage(dir, paths))

  const confirmDiscard = async () => {
    const target = discardTarget
    setDiscardTarget(null)
    if (!dir || !target) return
    const done = await run('discard', async () => {
      await window.electronAPI.sourceControlDiscard(dir, target.kind === 'file' ? changePaths(target.change) : target.kind)
      return true
    })
    if (done && target.kind === 'merge') toast.success(t('sourceControl.mergeGivenUp'))
  }

  // A merge brings its own message, and needs its commit also when nothing of it is left to stage
  const canCommit = !!status && !busy && (status.merging ? status.conflicts.length === 0 : status.staged.length > 0 && !!message.trim())

  const commit = async () => {
    if (!dir || !canCommit) return
    const done = await run('commit', () => window.electronAPI.sourceControlCommit(dir, message))
    if (done) {
      // the hooks of a repository can take their time: the message of the next commit may stand there by now
      emptyAtOnce(() => setMessage(now => writtenSince(message, now)))
      toast.success(t('sourceControl.committed', { commit: done.commit, summary: done.summary }))
    }
  }

  const generate = async () => {
    if (!dir) return
    const generated = await run('generate', () => window.electronAPI.sourceControlGenerateCommitMessage(sessionId, dir))
    if (generated) setMessage(generated.message)
  }

  const openDiff = async (change: SourceControlFileChange, staged: boolean) => {
    if (!dir || !status) return
    try {
      const sides = await window.electronAPI.sourceControlFileDiff(dir, change.path, staged, change.origPath)
      if (sides.binary) toast.info(t('sourceControl.binaryFile', { file: change.path }))
      else if (sides.tooLarge) toast.info(t('sourceControl.fileTooLarge', { file: change.path }))
      // an empty comparison would leave the person guessing
      else if (sides.original === sides.modified) toast.info(t(sameSidesKey(change, sides.modified), { file: change.path, from: change.origPath }))
      else setDiff({ change, staged, original: sides.original, modified: sides.modified })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const network = (operation: 'fetch' | 'pull' | 'push', done: string) => async () => {
    if (!dir) return
    const call = operation === 'fetch'
      ? window.electronAPI.sourceControlFetch
      : operation === 'pull' ? window.electronAPI.sourceControlPull : window.electronAPI.sourceControlPush
    const ok = await run(operation, async () => { await call(dir); return true })
    if (ok) toast.success(done)
  }

  const counts = status ? status.counts ?? { staged: status.staged.length, unstaged: status.unstaged.length, conflicts: status.conflicts.length } : null
  const changeCount = counts ? counts.staged + counts.unstaged + counts.conflicts : 0
  // While a merge is open its own line says what to do, and its commit needs no message
  const commitHint = status && !status.merging
    ? commitHintKey({ staged: status.staged.length, unstaged: status.unstaged.length + status.conflicts.length, message })
    : null

  return (
    <div
      role="region"
      aria-label={t('sourceControl.title')}
      // Beside the transcript; under it when the chat page is too narrow for both (ChatPage)
      className="flex h-full w-[340px] min-w-[300px] shrink-0 flex-col border-l border-subtle bg-background @max-[719px]/chatpage:h-2/5 @max-[719px]/chatpage:min-h-[180px] @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-t"
    >
      {/* Header */}
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-subtle pl-3 pr-2">
        <GitBranch className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[0.875rem] font-medium">
          {t('sourceControl.title')}
          {changeCount > 0 && <span className="ml-1.5 tabular-nums text-tertiary">{changeCount.toLocaleString(shownLocale())}</span>}
        </span>
        <PaneButton label={t('sourceControl.refresh')} onClick={() => { void refresh() }} disabled={!dir}>
          <RotateCcw className="size-4" strokeWidth={1.75} />
        </PaneButton>
        {status && (mayChange || inVsCode) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('sourceControl.moreActions')}
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover"
              >
                <MoreHorizontal className="size-[18px]" />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" minWidth="min-w-52">
              {mayChange && (
                <>
                  <StyledDropdownMenuItem disabled={!!busy || status.remotes.length === 0} onClick={network('fetch', t('sourceControl.fetched'))}>
                    <RefreshCw />
                    <span className="flex-1">{t('sourceControl.fetch')}</span>
                  </StyledDropdownMenuItem>
                  <StyledDropdownMenuItem disabled={!!busy || !status.upstream} onClick={network('pull', t('sourceControl.pulled'))}>
                    <ArrowDown />
                    <span className="flex-1">{t('sourceControl.pull')}</span>
                  </StyledDropdownMenuItem>
                  <StyledDropdownMenuItem disabled={!!busy || status.remotes.length === 0 || !status.branch || !status.head} onClick={network('push', t(status.upstream && status.ahead === 0 ? 'sourceControl.nothingToPush' : 'sourceControl.pushed'))}>
                    <ArrowUp />
                    <span className="flex-1">{t('sourceControl.push')}</span>
                  </StyledDropdownMenuItem>
                  <StyledDropdownMenuSeparator />
                  <StyledDropdownMenuItem disabled={!!busy || status.unstaged.length === 0} onClick={() => { void stagePaths('all') }}>
                    <Plus />
                    <span className="flex-1">{t('sourceControl.stageAll')}</span>
                  </StyledDropdownMenuItem>
                  <StyledDropdownMenuItem disabled={!!busy || status.staged.length === 0} onClick={() => { void unstagePaths('all') }}>
                    <Minus />
                    <span className="flex-1">{t('sourceControl.unstageAll')}</span>
                  </StyledDropdownMenuItem>
                  <StyledDropdownMenuItem variant="destructive" disabled={!!busy || status.unstaged.length === 0} onClick={() => setDiscardTarget({ kind: 'all' })}>
                    <Undo2 />
                    <span className="flex-1">{t('sourceControl.discardAll')}</span>
                  </StyledDropdownMenuItem>
                </>
              )}
              <OpenInVsCodeItem place={dir ? { folder: dir } : null} />
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
        <PaneButton label={t('sourceControl.closePane')} onClick={onClose}>
          <X className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>
      </div>

      {/* Multi-root: which folder's repository */}
      {choices.length > 1 && dir && choices.includes(dir) && (
        <div className="flex h-9 shrink-0 items-center border-b border-subtle px-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="source-control-folder"
                aria-label={t('sourceControl.folderPicker', { name: choiceName(dir, roots) })}
                title={dir}
                className="flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-label text-foreground hover:bg-fill-hover data-[state=open]:bg-fill-hover"
              >
                <Folder className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
                <span className="truncate">{choiceName(dir, roots)}</span>
                <ChevronDown className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="start" minWidth="min-w-52">
              {choices.map(folder => (
                <StyledDropdownMenuItem key={folder} onClick={() => setPicked(folder)} title={folder}>
                  <Folder />
                  <span className="flex-1 truncate">{choiceName(folder, roots)}</span>
                  {folder === dir && <Check />}
                </StyledDropdownMenuItem>
              ))}
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Body */}
      {!dir ? (
        <EmptyState>{t('sourceControl.noFolder')}</EmptyState>
      ) : result === null ? (
        <div className="flex flex-1 items-center justify-center"><Spinner className="text-label" /></div>
      ) : result.kind === 'unavailable' ? (
        result.toTrust
          ? <NotTrusted {...result.toTrust} onTrusted={refresh} />
          : <EmptyState>{t('sourceControl.unavailable', { reason: result.reason })}</EmptyState>
      ) : result.kind === 'not-a-repo' && result.repositories?.length ? (
        <EmptyState>
          <p>{t('sourceControl.pickRepository')}</p>
          <div className="mt-3 flex w-full flex-col items-stretch gap-1.5">
            {result.repositories.map(folder => (
              <Button key={folder} variant="secondary" className="min-w-0 justify-start gap-2" title={folder} onClick={() => setPicked(folder)}>
                <GitBranch className="size-4 shrink-0 text-secondary" aria-hidden="true" />
                <span className="truncate">{choiceName(folder, roots)}</span>
              </Button>
            ))}
          </div>
        </EmptyState>
      ) : result.kind === 'not-a-repo' ? (
        <EmptyState>
          <p>{t('sourceControl.notARepo')}</p>
          {mayChange && (
            <Button
              variant="secondary"
              className="mt-3"
              disabled={!!busy}
              onClick={() => { void run('init', () => window.electronAPI.sourceControlInit(dir)) }}
            >
              {t('sourceControl.initRepo')}
            </Button>
          )}
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <BranchRow dir={dir} status={result.status} busy={busy} run={run} mayChange={mayChange} />

          {/* Commit box */}
          {mayChange && (
            <div className="shrink-0 space-y-2 border-b border-subtle px-3 pb-3">
              <div className="relative">
                <Textarea
                  aria-label={t('sourceControl.commitMessage')}
                  placeholder={t('sourceControl.commitPlaceholder', { shortcut: isMac ? '⌘↵' : `${ctrlKeyName()}+Enter` })}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey)) {
                      e.preventDefault()
                      void commit()
                    }
                  }}
                  disabled={busy === 'generate'}
                  className="max-h-48 min-h-[68px] resize-none pr-9 text-label"
                />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={t('sourceControl.generateMessage')}
                      onClick={() => { void generate() }}
                      disabled={!!busy || result.status.staged.length === 0}
                      className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
                    >
                      {busy === 'generate' ? <Spinner className="text-label-sm" /> : <Sparkles className="size-4" strokeWidth={1.75} />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="left">
                    {result.status.staged.length === 0 ? t('sourceControl.generateNeedsStaged') : t('sourceControl.generateMessage')}
                  </TooltipContent>
                </Tooltip>
              </div>
              <Button
                className="w-full"
                onClick={() => { void commit() }}
                disabled={!canCommit}
              >
                {busy === 'commit' ? <Spinner className="text-label-sm" /> : <Check />}
                {t('sourceControl.commit')}
              </Button>
              {commitHint && <p className="text-label-sm text-tertiary">{t(commitHint)}</p>}
            </div>
          )}

          {mayChange && <OwnChecks busy={busy} said={said} onStop={() => window.electronAPI.sourceControlStop(dir)} onClose={forget} />}

          {/* Changed files */}
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {result.status.merging && (
              <div className="flex flex-col items-start gap-1.5 px-3 py-2">
                <p role="status" className="text-label-sm text-secondary">
                  {t(result.status.conflicts.length > 0 ? 'sourceControl.merging' : 'sourceControl.mergeReady')}
                </p>
                {mayChange && (
                  <Button variant="ghost" size="sm" className="-ml-2" disabled={!!busy} onClick={() => setDiscardTarget({ kind: 'merge' })}>
                    {t('sourceControl.giveUpMerge')}
                  </Button>
                )}
              </div>
            )}
            {result.status.truncated && <p className="px-3 pb-2 text-label-sm text-tertiary">{t('sourceControl.truncated')}</p>}
            {changeCount === 0 && !result.status.merging && <p className="pane-empty min-h-full px-3 py-6 text-label text-tertiary">{t('sourceControl.noChanges')}</p>}
            {result.status.conflicts.length > 0 && (
              <ChangeGroup
                title={t('sourceControl.mergeChanges')}
                changes={result.status.conflicts}
                count={counts?.conflicts}
                repoRoot={result.status.repoRoot}
                onOpen={change => openConflictedFile(joinRepoPath(result.status.repoRoot, change.path), onOpenFile)}
                rowActions={change => mayChange && (
                  <RowButton label={t('sourceControl.stageFile', { file: change.path })} onClick={() => { void stagePaths([change.path]) }}>
                    <Plus className="size-4" />
                  </RowButton>
                )}
              />
            )}
            {result.status.staged.length > 0 && (
              <ChangeGroup
                title={t('sourceControl.stagedChanges')}
                changes={result.status.staged}
                count={counts?.staged}
                repoRoot={result.status.repoRoot}
                onOpen={change => { void openDiff(change, true) }}
                groupActions={mayChange && (
                  <RowButton label={t('sourceControl.unstageAll')} onClick={() => { void unstagePaths('all') }}>
                    <Minus className="size-4" />
                  </RowButton>
                )}
                rowActions={change => (
                  <>
                    <OpenFileButton change={change} repoRoot={result.status.repoRoot} onOpenFile={onOpenFile} />
                    {mayChange && (
                      <RowButton label={t('sourceControl.unstageFile', { file: change.path })} onClick={() => { void unstagePaths(changePaths(change)) }}>
                        <Minus className="size-4" />
                      </RowButton>
                    )}
                  </>
                )}
              />
            )}
            {result.status.unstaged.length > 0 && (
              <ChangeGroup
                title={t('sourceControl.changes')}
                changes={result.status.unstaged}
                count={counts?.unstaged}
                repoRoot={result.status.repoRoot}
                onOpen={change => { void openDiff(change, false) }}
                groupActions={mayChange && (
                  <>
                    <RowButton label={t('sourceControl.discardAll')} onClick={() => setDiscardTarget({ kind: 'all' })}>
                      <Undo2 className="size-4" />
                    </RowButton>
                    <RowButton label={t('sourceControl.stageAll')} onClick={() => { void stagePaths('all') }}>
                      <Plus className="size-4" />
                    </RowButton>
                  </>
                )}
                rowActions={change => (
                  <>
                    <OpenFileButton change={change} repoRoot={result.status.repoRoot} onOpenFile={onOpenFile} />
                    {mayChange && (
                      <>
                        <RowButton label={t('sourceControl.discardFile', { file: change.path })} onClick={() => setDiscardTarget({ kind: 'file', change })}>
                          <Undo2 className="size-4" />
                        </RowButton>
                        <RowButton label={t('sourceControl.stageFile', { file: change.path })} onClick={() => { void stagePaths(changePaths(change)) }}>
                          <Plus className="size-4" />
                        </RowButton>
                      </>
                    )}
                  </>
                )}
              />
            )}
          </div>
        </div>
      )}

      <Dialog open={!!discardTarget} onOpenChange={(open) => { if (!open) setDiscardTarget(null) }}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{t(discardTarget?.kind === 'merge' ? 'sourceControl.giveUpMergeTitle' : 'sourceControl.discardTitle')}</DialogTitle>
            <DialogDescription>
              {discardTarget?.kind === 'file'
                ? t('sourceControl.discardFileMessage', { file: discardTarget.change.path })
                : t(discardTarget?.kind === 'merge' ? 'sourceControl.giveUpMergeMessage' : 'sourceControl.discardAllMessage')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDiscardTarget(null)}>{t('common.cancel')}</Button>
            <Button variant="danger-solid" onClick={() => { void confirmDiscard() }}>{t(discardTarget?.kind === 'merge' ? 'sourceControl.giveUpMerge' : 'sourceControl.discard')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {diff && status && (
        <MultiDiffPreviewOverlay
          isOpen={true}
          onClose={() => setDiff(null)}
          changes={[{
            id: `${diff.staged ? 'staged' : 'unstaged'}:${diff.change.path}`,
            filePath: joinRepoPath(status.repoRoot, diff.change.path),
            toolType: 'Edit',
            original: diff.original,
            modified: diff.modified,
          }]}
          theme={isDark ? 'dark' : 'light'}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Branch row: picker and sync
// ---------------------------------------------------------------------------

/** The threads of one agent share the front of their branches' names: when a row is too narrow, that part is cut. */
function BranchName({ name }: { name: string }) {
  const { folders, last } = branchNameParts(name)
  return (
    <span className="flex min-w-0 flex-1" title={name}>
      {folders && <span className="min-w-6 truncate">{folders}</span>}
      <span className="max-w-[85%] shrink-0 truncate">{last}</span>
    </span>
  )
}

function BranchRow({ dir, status, busy, run, mayChange }: {
  dir: string
  status: SourceControlStatus
  busy: ReturnType<typeof useSourceControl>['busy']
  run: ReturnType<typeof useSourceControl>['run']
  mayChange: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const [branches, setBranches] = React.useState<SourceControlBranch[] | null>(null)
  const [query, setQuery] = React.useState('')

  React.useEffect(() => {
    if (!open) return
    setQuery('')
    setBranches(null)
    let cancelled = false
    window.electronAPI.sourceControlBranches(dir)
      .then(list => { if (!cancelled) setBranches(list) })
      .catch(error => {
        if (cancelled) return
        setBranches([])
        toast.error(error instanceof Error ? error.message : String(error))
      })
    return () => { cancelled = true }
  }, [open, dir])

  const switchTo = async (branch: SourceControlBranch) => {
    setOpen(false)
    if (branch.current) return
    const ok = await run('branch', async () => { await window.electronAPI.sourceControlSwitchBranch(dir, branch.name, branch.remote); return true })
    if (ok) toast.success(t('sourceControl.branch.switched', { name: branch.remote ? branch.name.slice(branch.name.indexOf('/') + 1) : branch.name }))
  }

  const create = async (name: string) => {
    setOpen(false)
    const ok = await run('branch', async () => { await window.electronAPI.sourceControlCreateBranch(dir, name); return true })
    if (ok) toast.success(t('sourceControl.branch.created', { name }))
  }

  const sync = async () => {
    const done = await run('sync', () => window.electronAPI.sourceControlSync(dir))
    if (!done) return
    if (done.published) toast.success(t('sourceControl.published', { branch: status.branch ?? '' }))
    else toast.success(t('sourceControl.synced'))
  }

  const trimmed = query.trim()
  const local = currentFirst(branches?.filter(branch => !branch.remote) ?? [])
  const remote = branches?.filter(branch => branch.remote) ?? []
  const canCreate = !!trimmed && !local.some(branch => branch.name === trimmed)
  const label = status.branch ?? t('sourceControl.branch.detached', { commit: status.head ?? '' })
  const canSync = status.remotes.length > 0 && !!status.branch && !!status.head

  if (!mayChange) {
    return (
      <p className="flex h-12 shrink-0 items-center gap-1.5 px-4 text-label" title={label}>
        <GitBranch className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 truncate">{label}</span>
      </p>
    )
  }

  return (
    <div className="flex shrink-0 items-center gap-1 px-2 py-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('sourceControl.branch.pick', { branch: label })}
            disabled={!!busy}
            className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-label transition-[background-color] duration-micro hover:bg-fill-hover disabled:text-disabled data-[state=open]:bg-fill-hover"
          >
            {busy === 'branch' ? <Spinner className="text-label-sm" /> : <GitBranch className="size-4 shrink-0 text-secondary" />}
            <span className="min-w-0 truncate">{label}</span>
            <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[300px] p-0">
          <Command className="bg-transparent" label={t('sourceControl.branch.title')} filter={rankBranchRow}>
            <CommandInput placeholder={t('sourceControl.branch.search')} value={query} onValueChange={setQuery} autoFocus />
            <CommandList className="max-h-[320px]">
              {branches === null ? (
                <div className="flex justify-center py-4"><Spinner className="text-label-sm" /></div>
              ) : (
                <>
                  {/* The create row is always shown, so "no match" would contradict it */}
                  {!canCreate && <CommandEmpty>{t('sourceControl.branch.none')}</CommandEmpty>}
                  {local.length > 0 && (
                    <CommandGroup heading={t('sourceControl.branch.local')}>
                      {local.map(branch => (
                        <CommandItem key={branch.name} value={branch.name} onSelect={() => { void switchTo(branch) }}>
                          <GitBranch className="size-4 shrink-0" />
                          <BranchName name={branch.name} />
                          {branch.current && <Check className="size-4 shrink-0 text-accent" aria-label={t('sourceControl.branch.current')} />}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {remote.length > 0 && (
                    <CommandGroup heading={t('sourceControl.branch.remote')}>
                      {remote.map(branch => (
                        <CommandItem key={branch.name} value={branch.name} onSelect={() => { void switchTo(branch) }}>
                          <CloudUpload className="size-4 shrink-0" />
                          <BranchName name={branch.name} />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {/* Last: the row appears while the person types, and Enter must keep to a branch that fits */}
                  {canCreate && (
                    <CommandGroup>
                      <CommandItem value={CREATE_BRANCH_VALUE} onSelect={() => { void create(trimmed) }}>
                        <GitBranchPlus className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{t('sourceControl.branch.create', { name: trimmed })}</span>
                      </CommandItem>
                    </CommandGroup>
                  )}
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {canSync && (status.upstream ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('sourceControl.sync', { behind: status.behind, ahead: status.ahead })}
              onClick={() => { void sync() }}
              disabled={!!busy}
              className="tabular-nums"
            >
              {busy === 'sync' ? <Spinner className="text-label-sm" /> : <RefreshCw className="size-3.5" />}
              {status.behind > 0 && <span className="flex items-center"><ArrowDown className="size-3" />{status.behind}</span>}
              {status.ahead > 0 && <span className="flex items-center"><ArrowUp className="size-3" />{status.ahead}</span>}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('sourceControl.syncWith', { upstream: status.upstream })}</TooltipContent>
        </Tooltip>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => { void sync() }} disabled={!!busy}>
          {busy === 'sync' ? <Spinner className="text-label-sm" /> : <CloudUpload className="size-3.5" />}
          {t('sourceControl.publish')}
        </Button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// File lists
// ---------------------------------------------------------------------------

function ChangeGroup({ title, changes, count = changes.length, repoRoot, onOpen, groupActions, rowActions }: {
  title: string
  changes: SourceControlFileChange[]
  /** How many there are, where the list holds only the first of them */
  count?: number
  repoRoot: string
  onOpen: (change: SourceControlFileChange) => void
  groupActions?: React.ReactNode
  rowActions: (change: SourceControlFileChange) => React.ReactNode
}) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = React.useState(false)
  const { ref, from, to, style } = useRowsInView<HTMLUListElement>(changes.length)
  const isCut = to - from < changes.length
  return (
    <section aria-label={title} className="mb-1">
      <div className="group/header flex h-7 items-center gap-1 pl-1.5 pr-2">
        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-1 text-label-sm font-medium text-secondary"
        >
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          <span className="truncate">{title}</span>
          <span className="ml-1 rounded-full bg-fill-hover px-1.5 text-[0.6875rem] tabular-nums text-tertiary">{count.toLocaleString(shownLocale())}</span>
        </button>
        <div className="flex items-center opacity-0 transition-opacity duration-micro focus-within:opacity-100 group-hover/header:opacity-100">
          {groupActions}
        </div>
      </div>
      {!collapsed && (
        <ul ref={ref} role="list" aria-label={title} style={style}>
          {changes.slice(from, to).map((change, i) => {
            const { name, folder } = splitPath(change.path)
            return (
              <li
                key={`${change.path}:${change.origPath ?? ''}`}
                aria-label={change.path}
                aria-setsize={isCut ? changes.length : undefined}
                aria-posinset={isCut ? from + i + 1 : undefined}
                className="group/row flex h-7 items-center gap-1 pl-5 pr-2 hover:bg-fill-hover"
              >
                <button
                  type="button"
                  onClick={() => onOpen(change)}
                  title={change.origPath ? `${change.origPath} → ${change.path}` : joinRepoPath(repoRoot, change.path)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-label"
                >
                  <FileText className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
                  {/* the name says which file it is: a long folder gives way before it does */}
                  <span className={cn('flex max-w-[85%] shrink-0', change.status === 'deleted' && 'line-through')} data-source-control-name=""><FileName name={name} /></span>
                  {folder && <span className="min-w-0 truncate text-label-sm text-tertiary">{folder}</span>}
                </button>
                <div className="flex shrink-0 items-center opacity-0 transition-opacity duration-micro focus-within:opacity-100 group-hover/row:opacity-100">
                  {rowActions(change)}
                </div>
                <span
                  className={cn('w-4 shrink-0 text-center font-mono text-[0.6875rem] font-semibold', STATUS_COLOR[change.status])}
                  title={t(`sourceControl.status.${change.status}`)}
                >
                  {STATUS_LETTER[change.status]}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function OpenFileButton({ change, repoRoot, onOpenFile }: { change: SourceControlFileChange; repoRoot: string; onOpenFile: (path: string) => void }) {
  const { t } = useTranslation()
  if (change.status === 'deleted') return null
  return (
    <RowButton label={t('sourceControl.openFile', { file: change.path })} onClick={() => openChangedFile(joinRepoPath(repoRoot, change.path), onOpenFile)}>
      <FileText className="size-3.5" />
    </RowButton>
  )
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClick() }}
          aria-label={label}
          className="flex size-6 shrink-0 items-center justify-center rounded text-secondary hover:bg-fill-pressed hover:text-foreground"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

function PaneButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Git rests, because the repository names a program of its own and nobody trusts it. It is trusted here: the notice at the message box speaks of the chat's folder alone,
 * which can be one inside the repository, and trusted already.
 */
function NotTrusted({ folder, program, onTrusted }: { folder: string; program: string; onTrusted: () => Promise<void> }) {
  const { t } = useTranslation()
  const { busy, trust } = useTrustFolder(React.useCallback(() => { void onTrusted() }, [onTrusted]))
  // or at another place, such as the notice at the message box or a colleague's page
  React.useEffect(() => window.electronAPI.onTrustChanged?.(() => { void onTrusted() }), [onTrusted])
  return (
    <EmptyState>
      <p className="max-w-full [overflow-wrap:anywhere]" title={folder}>{t('sourceControl.trustFirst', { folder: folderName(folder), program })}</p>
      <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => { void trust(folder) }}>
        {t('chat.folderTrust.action')}
      </Button>
    </EmptyState>
  )
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-label text-secondary">
      {children}
    </div>
  )
}
