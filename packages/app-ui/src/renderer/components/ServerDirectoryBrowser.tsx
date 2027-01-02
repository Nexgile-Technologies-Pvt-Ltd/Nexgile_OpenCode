import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRegisterModal } from '@/context/ModalContext'
import type { DirectoryListingResult } from '../../shared/types'
import { FolderIcon, FolderSymlinkIcon, ChevronRightIcon } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { directoryProblemKey, directoryToSelect, openStartFolder } from './server-directory'

/**
 * Detect paths that are clearly from the wrong platform.
 * The server directory browser runs against the server's filesystem,
 * so Windows-style paths are invalid when the server is macOS/Linux and vice versa.
 * We infer the server platform from the home directory path.
 */
function isWrongPlatformPath(path: string, serverHomePath: string | null): boolean {
  if (!serverHomePath) return false
  const serverIsUnix = serverHomePath.startsWith('/')
  if (serverIsUnix) {
    return /^[A-Za-z]:[/\\]/.test(path) || path.startsWith('\\\\')
  }
  // Server is Windows — reject Unix absolute paths
  return path.startsWith('/')
}

interface ServerDirectoryBrowserProps {
  open: boolean
  mode: 'browse' | 'manual'
  onSelect: (path: string) => void
  onCancel: () => void
  initialPath?: string
}

export function ServerDirectoryBrowser({
  open,
  mode,
  onSelect,
  onCancel,
  initialPath,
}: ServerDirectoryBrowserProps) {
  useRegisterModal(open, onCancel)
  const { t } = useTranslation()

  const [listing, setListing] = useState<DirectoryListingResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pathInput, setPathInput] = useState('')
  const [selectedEntry, setSelectedEntry] = useState<string | null>(null)
  const [serverHomePath, setServerHomePath] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // The folder that was asked for last is the one that opens: a slow one answers after the next was pressed in the path
  const asked = useRef(0)

  const wordsOf = useCallback((err: unknown) => {
    const message = err instanceof Error ? err.message : ''
    const key = directoryProblemKey(message)
    return key ? t(key) : message || t('settings.server.directory.failed')
  }, [t])

  // Navigate to a directory (for browse mode); what it holds, or null when it could not be listed
  const navigateTo = useCallback(async (dirPath: string): Promise<DirectoryListingResult | null> => {
    const mine = ++asked.current
    setLoading(true)
    setError(null)
    setSelectedEntry(null)
    try {
      const result = await window.electronAPI.listServerDirectory(dirPath)
      if (mine !== asked.current) return null
      setListing(result)
      setPathInput(result.currentPath)
      return result
    } catch (err) {
      if (mine === asked.current) setError(wordsOf(err))
      return null
    } finally {
      if (mine === asked.current) setLoading(false)
    }
  }, [wordsOf])

  // Load initial directory when opened
  useEffect(() => {
    const mine = ++asked.current
    if (!open) {
      // Reset state when closed
      setListing(null)
      setError(null)
      setSelectedEntry(null)
      setPathInput('')
      setServerHomePath(null)
      return
    }

    const init = async () => {
      if (mode === 'browse') {
        setLoading(true)

        const tryNavigate = async (path: string) => {
          const result = await window.electronAPI.listServerDirectory(path)
          setServerHomePath(result.currentPath)
          if (mine !== asked.current) return
          setListing(result)
          setPathInput(result.currentPath)
        }

        try {
          await openStartFolder(initialPath, tryNavigate, () => window.electronAPI.getServerHomeDir())
        } catch (err) {
          if (mine === asked.current) setError(wordsOf(err))
        } finally {
          if (mine === asked.current) setLoading(false)
        }
      } else {
        // Manual mode — fetch home dir for platform detection
        const homeDir = await window.electronAPI.getHomeDir()
        setServerHomePath(homeDir)
      }
    }
    void init()
  }, [open, mode, initialPath, navigateTo, wordsOf])

  // Handle path input submission (Enter key or navigate button)
  const handlePathSubmit = useCallback(() => {
    const trimmed = pathInput.trim()
    if (!trimmed) return

    // Client-side rejection of wrong-platform paths (avoids round-trip)
    if (isWrongPlatformPath(trimmed, serverHomePath)) {
      setError(t('serverFolders.thisLooksLikeAPathFrom'))
      return
    }

    if (mode === 'browse') {
      void navigateTo(trimmed)
    } else {
      // Manual mode — just select the path
      onSelect(trimmed)
    }
  }, [pathInput, mode, navigateTo, onSelect, serverHomePath])

  const wanted = directoryToSelect({
    highlighted: selectedEntry,
    typed: pathInput,
    listed: listing?.currentPath ?? null,
    onTheWay: path => (path === listing?.currentPath ? listing.onTheWay : listing?.entries.find(entry => entry.path === path)?.onTheWay) === true,
  })

  // Handle selecting the current directory (or highlighted entry)
  const handleSelect = useCallback(() => {
    if (mode === 'manual') {
      handlePathSubmit()
      return
    }

    if (!wanted) return
    if (!wanted.open) onSelect(wanted.path)
    else void navigateTo(wanted.path).then(opened => { if (opened && wanted.take !== false && !opened.onTheWay) onSelect(opened.currentPath) })
  }, [mode, wanted, onSelect, handlePathSubmit, navigateTo])

  // Handle double-click on an entry to navigate into it
  const handleEntryDoubleClick = useCallback((entryPath: string) => {
    void navigateTo(entryPath)
  }, [navigateTo])

  // Handle single-click to select an entry
  const handleEntryClick = useCallback((entryPath: string) => {
    setSelectedEntry(prev => prev === entryPath ? null : entryPath)
  }, [])

  // Browse mode content
  const renderBrowseMode = () => (
    <>
      {/* Path input */}
      <div className="flex gap-2">
        <Input
          spellCheck={false}
          ref={inputRef}
          value={pathInput}
          onChange={e => {
            setPathInput(e.target.value)
            setSelectedEntry(null)
          }}
          enterKeyHint="go"
          onKeyDown={e => {
            if (e.key === 'Enter') handlePathSubmit()
          }}
          placeholder={t("common.enterPath")}
          className="flex-1 font-mono md:text-mono-ui"
        />
        <Button variant="secondary" size="lg" onClick={handlePathSubmit} disabled={loading}>
          {t('serverFolders.go')}
        </Button>
      </div>

      {/* Breadcrumbs */}
      {listing && (
        <div className="flex items-center gap-0.5 text-label-sm text-tertiary overflow-x-auto py-1 min-h-6">
          {listing.breadcrumbs.map((crumb, i) => (
            <span key={crumb.path} className="flex items-center gap-0.5 shrink-0">
              {i > 0 && <ChevronRightIcon className="size-3 text-tertiary" />}
              <button
                type="button"
                onClick={() => navigateTo(crumb.path)}
                className="hover:text-foreground hover:underline px-0.5"
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Directory listing */}
      <div className="border border-subtle rounded-md overflow-hidden flex-1 min-h-0">
        <div className="overflow-y-auto max-h-[300px]">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-8 text-label text-secondary">
              <Spinner className="text-label" />
              {t('serverFolders.loading')}
            </div>
          )}

          {error && (
            <div className="px-3 py-4 text-label text-destructive">
              {error}
            </div>
          )}

          {!loading && !error && listing?.truncated && (
            <div className="border-b border-subtle px-3 py-2 text-label-sm text-tertiary">
              {t('serverFolders.first', { shown: listing.entries.length, all: listing.totalEntries })}
            </div>
          )}

          {!loading && !error && listing?.onTheWay && (
            <div className="border-b border-subtle px-3 py-2 text-label-sm text-tertiary">
              {t('settings.server.directory.onTheWay')}
            </div>
          )}

          {!loading && !error && listing && listing.entries.length === 0 && (
            <div className="px-3 py-4 text-label text-secondary">
              {t('serverFolders.noSubdirectoriesUseThePathInput')}
            </div>
          )}

          {!loading && !error && listing && listing.entries.map(entry => (
            <button
              key={entry.path}
              type="button"
              onClick={() => handleEntryClick(entry.path)}
              onDoubleClick={() => handleEntryDoubleClick(entry.path)}
              className={`w-full flex items-center gap-2 px-3 min-h-row-menu text-label text-left -outline-offset-2 ${
                selectedEntry === entry.path ? 'bg-fill-selected' : 'hover:bg-fill-hover'
              }`}
            >
              {entry.isSymlink
                ? <FolderSymlinkIcon className="size-4 shrink-0 text-tertiary" />
                : <FolderIcon className="size-4 shrink-0 text-tertiary" />
              }
              <span className="truncate">{entry.name}</span>
              {entry.isSymlink && (
                <span className="text-label-sm text-tertiary shrink-0">{t('serverFolders.symlink')}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </>
  )

  // Manual mode content
  const renderManualMode = () => (
    <>
      <p className="text-label text-secondary">
        {t('serverFolders.enterTheFullPathOnThe')}
      </p>
      <Input
        spellCheck={false}
        ref={inputRef}
        value={pathInput}
        onChange={e => setPathInput(e.target.value)}
        enterKeyHint="go"
        onKeyDown={e => {
          if (e.key === 'Enter') handleSelect()
        }}
        placeholder="/Users/username/code/my-app"
        className="font-mono md:text-mono-ui"
        autoFocus
      />
    </>
  )

  return (
    <Dialog open={open} onOpenChange={isOpen => { if (!isOpen) onCancel() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("settings.server.selectDirectory")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {mode === 'browse' ? renderBrowseMode() : renderManualMode()}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={handleSelect}
            disabled={mode === 'manual' ? !pathInput.trim() : !wanted}
          >
            {t('serverFolders.select')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
