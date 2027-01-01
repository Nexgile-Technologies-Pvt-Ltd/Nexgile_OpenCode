import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useAtomValue } from 'jotai'

import { projectsAtom } from '@/atoms/projects'
import { useDirectoryPicker } from '@/hooks/useDirectoryPicker'
import { getPathBasename } from '@/lib/platform'

import {
  addRecentWorkingDir,
  getRecentWorkingDirs,
  removeRecentWorkingDir,
} from './working-directory-history'

/** Threshold above which the surface should render a filter input. */
export const WORKING_DIR_FILTER_THRESHOLD = 5

export interface UseWorkingDirectoryStateInput {
  workingDirectory: string | undefined
  onWorkingDirectoryChange: (path: string) => void
  sessionFolderPath: string | undefined
  workspaceId: string | undefined
  /** Whether the consumer's surface (popover / drawer) is currently open.
   *  The hook uses this to refresh history + reset the filter on every open. */
  isOpen: boolean
  /** Called when the hook wants the consumer's surface to close
   *  (after select-recent, reset, or choose-folder). */
  onClose: () => void
}

/**
 * Shows the branch of the folder; returns what stops a late answer. A chat of a finished thread names a folder that is
 * gone, which the cloud refuses to read: then there is no branch, and never that of the chat before.
 */
export function showBranchOf(
  folder: string | undefined,
  read: (folder: string) => Promise<string | null> | undefined,
  show: (branch: string | null) => void,
): () => void {
  show(null)
  let isShown = true
  if (folder) {
    read(folder)?.then(
      (branch) => {
        if (isShown) show(branch)
      },
      () => {},
    )
  }
  return () => {
    isShown = false
  }
}

type ServerBrowserBridge = ReturnType<typeof useDirectoryPicker>

export interface UseWorkingDirectoryStateResult {
  recentDirs: string[]
  homeDir: string
  gitBranch: string | null
  filter: string
  setFilter: (next: string) => void

  /** The recent folders and the workstreams' ones, minus the current one, alphabetically sorted by basename. */
  sortedRecent: string[]
  /** Whether a folder can be taken off the list: a recent one, not a workstream's that was never chosen. */
  isRecent: (path: string) => boolean
  /** Whether a non-session-root folder is currently selected. */
  hasFolder: boolean
  /** Display name for the trigger badge — basename of the selected folder,
   *  or `undefined` when nothing is selected. Consumers localise their own
   *  fallback so the hook stays i18n-free. */
  folderName: string | undefined
  /** Whether the Reset action should be offered. */
  showReset: boolean
  /** Whether the surface should show a search/filter input
   *  (true when more than {@link WORKING_DIR_FILTER_THRESHOLD} sortedRecent entries). */
  showFilter: boolean

  handleSelectRecent: (path: string) => void
  handleReset: () => void
  handleRemoveRecent: (e: React.MouseEvent, path: string) => void
  handleChooseFolder: () => void

  serverBrowser: Pick<
    ServerBrowserBridge,
    'showServerBrowser' | 'serverBrowserMode' | 'cancelServerBrowser' | 'confirmServerBrowser'
  >
}

/**
 * Shared state machine for the working-directory selector. Powers both the
 * desktop popover (FreeFormInput.WorkingDirectoryBadge) and the compact
 * drawer (CompactWorkingDirectorySelector) so they cannot drift.
 *
 * The hook owns: recent-dirs list, home dir, git branch fetch, filter input
 * state, and all mutation handlers. The hook does **not** own: surface open
 * state, autofocus behaviour, or path-display formatting — those stay in
 * the consumer because they differ intentionally between surfaces.
 */
export function useWorkingDirectoryState(
  input: UseWorkingDirectoryStateInput,
): UseWorkingDirectoryStateResult {
  const {
    workingDirectory,
    onWorkingDirectoryChange,
    sessionFolderPath,
    workspaceId,
    isOpen,
    onClose,
  } = input

  const [recentDirs, setRecentDirs] = React.useState<string[]>([])
  const [homeDir, setHomeDir] = React.useState<string>('')
  const [gitBranch, setGitBranch] = React.useState<string | null>(null)
  const [filter, setFilter] = React.useState('')

  React.useEffect(() => {
    setRecentDirs(getRecentWorkingDirs(workspaceId))
    window.electronAPI?.getHomeDir?.().then((dir: string) => {
      if (dir) setHomeDir(dir)
    })
  }, [workspaceId])

  React.useEffect(() => {
    return showBranchOf(workingDirectory, (dir) => window.electronAPI?.getGitBranch?.(dir), setGitBranch)
  }, [workingDirectory])

  React.useEffect(() => {
    if (isOpen) {
      setFilter('')
      setRecentDirs(getRecentWorkingDirs(workspaceId))
    }
  }, [isOpen, workspaceId])

  const handleFolderSelected = React.useCallback((selectedPath: string) => {
    setRecentDirs(addRecentWorkingDir(selectedPath, workspaceId))
    onWorkingDirectoryChange(selectedPath)
  }, [onWorkingDirectoryChange, workspaceId])

  const {
    pickDirectory,
    showServerBrowser,
    serverBrowserMode,
    cancelServerBrowser,
    confirmServerBrowser,
  } = useDirectoryPicker(handleFolderSelected)

  const handleSelectRecent = React.useCallback((path: string) => {
    setRecentDirs(addRecentWorkingDir(path, workspaceId))
    onWorkingDirectoryChange(path)
    onClose()
  }, [onWorkingDirectoryChange, onClose, workspaceId])

  const handleReset = React.useCallback(() => {
    if (sessionFolderPath) {
      onWorkingDirectoryChange(sessionFolderPath)
      onClose()
    }
  }, [onWorkingDirectoryChange, onClose, sessionFolderPath])

  const handleRemoveRecent = React.useCallback((e: React.MouseEvent, path: string) => {
    e.stopPropagation()
    setRecentDirs(removeRecentWorkingDir(path, workspaceId))
  }, [workspaceId])

  const handleChooseFolder = React.useCallback(() => {
    onClose()
    pickDirectory()
  }, [onClose, pickDirectory])

  const projects = useAtomValue(projectsAtom)
  const sortedRecent = React.useMemo(
    () => deriveSortedRecent(withWorkstreamFolders(recentDirs, projects.map(project => project.config.workingDirectory)), workingDirectory),
    [recentDirs, projects, workingDirectory],
  )
  const isRecent = React.useCallback((path: string) => recentDirs.includes(path), [recentDirs])

  const { hasFolder, folderName, showReset } = React.useMemo(
    () => deriveSelectionFlags(workingDirectory, sessionFolderPath),
    [workingDirectory, sessionFolderPath],
  )

  const showFilter = sortedRecent.length > WORKING_DIR_FILTER_THRESHOLD

  return {
    recentDirs,
    homeDir,
    gitBranch,
    filter,
    setFilter,
    sortedRecent,
    isRecent,
    hasFolder,
    folderName,
    showReset,
    showFilter,
    handleSelectRecent,
    handleReset,
    handleRemoveRecent,
    handleChooseFolder,
    serverBrowser: {
      showServerBrowser,
      serverBrowserMode,
      cancelServerBrowser,
      confirmServerBrowser,
    },
  }
}

// — Pure helpers (exported for testing) —

/**
 * The folders the selector offers: the ones chosen before, and those of the workspace's workstreams. A cloud workspace's
 * repositories are workstreams, so each one can be picked without looking for it in the folder browser.
 */
export function withWorkstreamFolders(recentDirs: readonly string[], workstreamFolders: readonly (string | undefined)[]): string[] {
  return [...new Set([...recentDirs, ...workstreamFolders.flatMap(folder => folder ?? [])])]
}

/**
 * Filter out the current directory and sort alphabetically by basename.
 * Pure derivation; the surfaces use this to render their recent-folder lists.
 */
export function deriveSortedRecent(
  recentDirs: readonly string[],
  workingDirectory: string | undefined,
): string[] {
  return recentDirs
    .filter((p) => p !== workingDirectory)
    .slice()
    .sort((a, b) => {
      const nameA = getPathBasename(a).toLowerCase()
      const nameB = getPathBasename(b).toLowerCase()
      return nameA.localeCompare(nameB, shownLocale())
    })
}

export interface SelectionFlags {
  hasFolder: boolean
  /** Basename of the selected folder, or undefined when nothing is selected. */
  folderName: string | undefined
  showReset: boolean
}

/**
 * Derive the selection flags used to label and configure the trigger badge.
 * "No folder selected" means either no working directory at all, or the
 * working directory equals the session root.
 */
export function deriveSelectionFlags(
  workingDirectory: string | undefined,
  sessionFolderPath: string | undefined,
): SelectionFlags {
  const hasFolder = !!workingDirectory && workingDirectory !== sessionFolderPath
  const folderName = hasFolder
    ? (getPathBasename(workingDirectory!) || undefined)
    : undefined
  const showReset = hasFolder
    && !!sessionFolderPath
    && sessionFolderPath !== workingDirectory
  return { hasFolder, folderName, showReset }
}
