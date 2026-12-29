/**
 * Search view (E2-3, KR-11): find and replace across the files of the session's folder.
 *
 * The search runs on the workspace server with ripgrep (workbench:searchText); a newer query
 * cancels the running one there. Selecting a result opens the file at that line. Replace runs
 * on the server too (workbench:replaceText), per match, per file or for every result; per file
 * and all show a preview to confirm first. Files with unsaved edits in the editor are left alone.
 *
 * Multi-root sessions (E2-10): every folder of the session is searched, and the results are
 * grouped under each folder.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Regex,
  Replace,
  ReplaceAll,
  RotateCw,
  WholeWord,
  X,
} from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import type {
  WorkbenchReplaceRequest,
  WorkbenchReplaceResult,
  WorkbenchSearchFileResult,
  WorkbenchSearchMatch,
  WorkbenchSearchQuery,
  WorkbenchSearchResult,
} from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useRoleAllows } from '@/host'
import { getPathBasename, isMac } from '@/lib/platform'
import { openFileInWorkbench } from '@/atoms/workbench'
import { SEARCH_VIEW_FOCUS_EVENT, takeSearchViewFocusRequest } from './search-view-events'
import type { SideViewProps } from './side-views'


/** Paths with unsaved edits in the editor (loads the editor's model store only when needed). */
async function unsavedPaths(): Promise<string[]> {
  const { fileModels } = await import('./file-models')
  return fileModels.dirtyPaths()
}

async function reloadOpenFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const { fileModels } = await import('./file-models')
  await fileModels.handleDiskChanges(paths)
}

function splitPath(relativePath: string): { name: string; folder: string } {
  const slash = relativePath.lastIndexOf('/')
  return slash < 0 ? { name: relativePath, folder: '' } : { name: relativePath.slice(slash + 1), folder: relativePath.slice(0, slash) }
}

const REPLACE_KEYS = isMac ? 'Meta+Shift+1' : 'Control+Shift+1'

type Row =
  | { kind: 'file'; file: WorkbenchSearchFileResult }
  | { kind: 'match'; file: WorkbenchSearchFileResult; match: WorkbenchSearchMatch }

interface PendingReplace {
  scope: 'file' | 'all'
  paths: string[]
  preview: WorkbenchReplaceResult
  /** Files left out because they have unsaved edits */
  unsaved: string[]
}

function ToggleButton({ pressed, label, onToggle, children }: { pressed: boolean; label: string; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground',
        pressed && 'bg-accent-tint-strong text-foreground hover:bg-accent-tint-strong',
      )}
    >
      {children}
    </button>
  )
}

function IconAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
    >
      {children}
    </button>
  )
}

function MatchText({ match, showReplacement }: { match: WorkbenchSearchMatch; showReplacement: boolean }) {
  return (
    <span className="min-w-0 flex-1 truncate whitespace-pre">
      <span className="text-secondary">{match.before}</span>
      {showReplacement ? (
        <>
          <del className="bg-destructive-tint text-foreground">{match.text}</del>
          <ins className="bg-success-tint text-foreground no-underline">{match.replacement ?? ''}</ins>
        </>
      ) : (
        <mark className="rounded-[2px] bg-accent-tint-strong text-foreground">{match.text}</mark>
      )}
      <span className="text-secondary">{match.after}</span>
    </span>
  )
}

/** Root: the focused chat's working directory, else its session folder (use-workbench-root.ts). */
export default function SearchView({ root, roots: rawRoots, sessionId }: SideViewProps) {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  const [replacement, setReplacement] = React.useState('')
  const [replaceOpen, setReplaceOpen] = React.useState(false)
  const mayReplace = useRoleAllows('workbench:replaceText')
  const [matchCase, setMatchCase] = React.useState(false)
  const [wholeWord, setWholeWord] = React.useState(false)
  const [isRegex, setIsRegex] = React.useState(false)
  const [detailsOpen, setDetailsOpen] = React.useState(false)
  const [include, setInclude] = React.useState('')
  const [exclude, setExclude] = React.useState('')
  const [result, setResult] = React.useState<WorkbenchSearchResult | null>(null)
  /** The query that `result` answers: until the answer to a changed one is there, nothing is replaced from the old list. */
  const [answered, setAnswered] = React.useState<WorkbenchSearchQuery | null>(null)
  const [failure, setFailure] = React.useState<string | null>(null)
  const [searching, setSearching] = React.useState(false)
  const [refreshToken, setRefreshToken] = React.useState(0)
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const [pending, setPending] = React.useState<PendingReplace | null>(null)
  const [busy, setBusy] = React.useState(false)
  // The second press of a double click comes before `busy` is drawn: it replaced again, in the text just written
  const working = React.useRef(false)
  /** The matches and the confirmed previews that were replaced: each only once, also while the list still shows it. */
  const replaced = React.useRef(new WeakSet<object>())
  const [focusIndex, setFocusIndex] = React.useState(0)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLUListElement>(null)
  const searchSeq = React.useRef(0)

  const showReplacement = replaceOpen && replacement.length > 0
  // Multi-root (E2-10): the other folders of the session are searched too
  const rootsKey = (rawRoots ?? []).join('\n')
  const multiRoot = (rawRoots?.length ?? 0) > 1
  const baseQuery = React.useMemo((): WorkbenchSearchQuery | null => (root && query
    ? { root, ...(multiRoot ? { roots: rootsKey.split('\n') } : {}), query, isRegex, matchCase, wholeWord, include, exclude, ...(replaceOpen ? { replacement } : {}) }
    : null), [root, multiRoot, rootsKey, query, isRegex, matchCase, wholeWord, include, exclude, replaceOpen, replacement])

  const outdated = answered !== baseQuery

  // Search as you type (debounced); a newer search cancels the older one on the server.
  const runSearch = React.useCallback(async (q: WorkbenchSearchQuery | null) => {
    const seq = ++searchSeq.current
    if (!q) {
      setResult(null)
      setFailure(null)
      setSearching(false)
      return
    }
    setSearching(true)
    try {
      const next = await window.electronAPI.workbenchSearchText(q)
      if (seq !== searchSeq.current || next.cancelled) return
      setResult(next)
      setAnswered(q)
      setFailure(next.error ?? null)
    } catch (error) {
      if (seq !== searchSeq.current) return
      setResult(null)
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === searchSeq.current) setSearching(false)
    }
  }, [])

  React.useEffect(() => {
    if (!baseQuery) {
      void runSearch(null)
      // Stop a search still running on the server
      if (root) void window.electronAPI.workbenchSearchText({ root, query: '' }).catch(() => {})
      return
    }
    const timer = setTimeout(() => { void runSearch(baseQuery) }, 250)
    return () => clearTimeout(timer)
  }, [baseQuery, refreshToken, runSearch, root])

  // Cmd/Ctrl+Shift+F: focus the query (seeded with the editor's selection, if any)
  React.useEffect(() => {
    const apply = () => {
      const request = takeSearchViewFocusRequest()
      if (!request) return
      if (request.seed) setQuery(request.seed)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
    apply()
    window.addEventListener(SEARCH_VIEW_FOCUS_EVENT, apply)
    return () => window.removeEventListener(SEARCH_VIEW_FOCUS_EVENT, apply)
  }, [])

  const rows = React.useMemo((): Row[] => {
    const out: Row[] = []
    for (const file of result?.files ?? []) {
      out.push({ kind: 'file', file })
      if (!collapsed.has(file.path)) for (const match of file.matches) out.push({ kind: 'match', file, match })
    }
    return out
  }, [result, collapsed])
  const activeIndex = Math.min(focusIndex, Math.max(0, rows.length - 1))

  const toggleFile = (path: string, open?: boolean) => setCollapsed(prev => {
    const next = new Set(prev)
    const isOpen = !next.has(path)
    if (open ?? !isOpen) next.delete(path)
    else next.add(path)
    return next
  })

  const openMatch = (file: WorkbenchSearchFileResult, match: WorkbenchSearchMatch) => {
    openFileInWorkbench(file.path, { line: match.line, column: match.column, length: match.length, preserveFocus: true })
  }

  const finishReplace = async (outcome: WorkbenchReplaceResult) => {
    await reloadOpenFiles(outcome.files.map(f => f.path))
    if (outcome.error) {
      toast.error(t('search.replaceFailed', { error: outcome.error }))
    } else if (outcome.totalReplacements > 0) {
      toast.success(t('search.replaced', {
        results: t('search.resultCount', { count: outcome.totalReplacements }),
        files: t('search.fileCount', { count: outcome.files.length }),
      }))
    }
    sayLeftAlone(outcome)
    setRefreshToken(n => n + 1)
  }

  const replaceRequest = (extra: Partial<WorkbenchReplaceRequest>, skipPaths: string[]): WorkbenchReplaceRequest | null =>
    baseQuery ? { ...baseQuery, replacement, skipPaths, ...extra } : null

  const exclusively = async (task: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await task()
    } catch (error) {
      toast.error(t('search.replaceFailed', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const replaceMatch = (file: WorkbenchSearchFileResult, match: WorkbenchSearchMatch) => exclusively(async () => {
    if (outdated || replaced.current.has(match)) return
    const skip = await unsavedPaths()
    if (skip.includes(file.path)) {
      toast.warning(t('search.skippedUnsaved', { count: 1 }))
      return
    }
    const request = replaceRequest({ matches: [{ path: file.path, line: match.line, column: match.column, text: match.text }] }, skip)
    if (!request) return
    const outcome = await window.electronAPI.workbenchReplaceText(request)
    replaced.current.add(match)
    await finishReplace(outcome)
  })

  /** What a replace left alone, and why. */
  const sayLeftAlone = (outcome: WorkbenchReplaceResult) => {
    const unsaved = outcome.skipped.filter(s => s.reason === 'unsaved').length
    const changed = outcome.skipped.filter(s => s.reason === 'changed').length + (outcome.staleMatches > 0 ? 1 : 0)
    if (unsaved > 0) toast.warning(t('search.skippedUnsaved', { count: unsaved }))
    if (changed > 0) toast.warning(t('search.skippedChanged'))
    const refused = outcome.skipped.filter(s => s.reason === 'error').map(s => getPathBasename(s.path))
    if (refused.length > 0) toast.warning(t('search.skippedNotWritten', { count: refused.length, files: refused.slice(0, 5).join(', ') }))
    const charsets = outcome.skipped.filter(s => s.reason === 'characters')
    if (charsets.length > 0) {
      toast.warning(t('search.skippedCharacters', { count: charsets.length, charset: [...new Set(charsets.map(s => s.message))].join(', ') }))
    }
  }

  // Per file and all: preview first (dry run), then confirm.
  const previewReplace = (scope: PendingReplace['scope'], paths: string[]) => exclusively(async () => {
    if (outdated || paths.length === 0) return
    const skip = await unsavedPaths()
    const request = replaceRequest({ paths, dryRun: true }, skip)
    if (!request) return
    const preview = await window.electronAPI.workbenchReplaceText(request)
    if (preview.error) {
      toast.error(t('search.replaceFailed', { error: preview.error }))
      return
    }
    const unsaved = preview.skipped.filter(s => s.reason === 'unsaved').map(s => s.path)
    // Nothing to confirm: say why (unsaved, another character set), and search again when the files hold no match any more
    if (preview.totalReplacements === 0) {
      sayLeftAlone(preview)
      if (preview.skipped.length === 0) setRefreshToken(n => n + 1)
      return
    }
    setPending({ scope, paths, preview, unsaved })
  })

  const confirmReplace = () => exclusively(async () => {
    if (!pending || replaced.current.has(pending)) return
    replaced.current.add(pending)
    setPending(null)
    const request = replaceRequest({ paths: pending.paths }, await unsavedPaths())
    if (request) await finishReplace(await window.electronAPI.workbenchReplaceText(request))
  })

  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(rows.length - 1, index))
    setFocusIndex(clamped)
    listRef.current?.querySelector<HTMLElement>(`[data-row-index="${clamped}"]`)?.focus()
  }

  const onRowKeyDown = (e: React.KeyboardEvent, index: number) => {
    const row = rows[index]
    if (!row) return
    if (e.key === 'ArrowDown') { e.preventDefault(); focusRow(index + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusRow(index - 1) }
    else if (e.key === 'Home') { e.preventDefault(); focusRow(0) }
    else if (e.key === 'End') { e.preventDefault(); focusRow(rows.length - 1) }
    else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      if (row.kind === 'file') toggleFile(row.file.path, false)
      else focusRow(rows.findIndex(r => r.kind === 'file' && r.file.path === row.file.path))
    } else if (e.key === 'ArrowRight' && row.kind === 'file') {
      e.preventDefault()
      toggleFile(row.file.path, true)
    } else if (replaceOpen && e.shiftKey && (isMac ? e.metaKey : e.ctrlKey) && (e.key === '1' || e.code === 'Digit1')) {
      // Replace this match, or every match in this file (the row buttons are for the mouse)
      e.preventDefault()
      if (row.kind === 'match') void replaceMatch(row.file, row.match)
      else void previewReplace('file', [row.file.path])
    }
  }

  const totalFiles = result?.files.length ?? 0
  const status = !root
    ? t('search.noFolder')
    : failure
      ? failure
      : searching && !result
        ? t('search.searching')
        : result && query
          ? (result.totalMatches === 0
            ? t('search.noResults')
            : t('search.summary', {
              results: t('search.resultCount', { count: result.totalMatches }),
              files: t('search.fileCount', { count: totalFiles }),
            }))
          : ''
  const emptyResults = rows.length === 0 && (!root || (query && result?.totalMatches === 0 && !failure))
  const limitNote = result?.limitHit === 'timeout' ? t('search.timedOut') : result?.limitHit ? t('search.limitHit')
    : query && result?.totalMatches === 0 && !failure ? t('search.largeFiles') : ''

  let rowIndex = -1
  return (
    <div role="search" aria-label={t('search.title')} data-testid="search-view" data-session-id={sessionId ?? undefined} className="flex h-full min-h-0 flex-col bg-background text-label">
      <div className="flex h-9 shrink-0 items-center gap-1 pl-3 pr-1.5">
        <h2 className="min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-secondary">{t('search.title')}</h2>
        {searching && <Spinner className="text-[0.75rem] text-secondary" />}
        <IconAction label={t('search.refresh')} onClick={() => setRefreshToken(n => n + 1)} disabled={!baseQuery}>
          <RotateCw className="size-3.5" />
        </IconAction>
        <IconAction
          label={t('search.clear')}
          onClick={() => { setQuery(''); setReplacement(''); inputRef.current?.focus() }}
          disabled={!query && !replacement}
        >
          <X className="size-4" />
        </IconAction>
      </div>

      <div className="flex shrink-0 gap-1 px-1.5 pb-2">
        {/* Finding is for everybody; who may only view a cloud workspace is not offered to replace */}
        {mayReplace && (
          <button
            type="button"
            aria-expanded={replaceOpen}
            aria-label={t('search.toggleReplace')}
            title={t('search.toggleReplace')}
            onClick={() => setReplaceOpen(open => !open)}
            // Spans the query row, and the replace row when it is shown
            className={cn('flex w-6 shrink-0 self-start items-center justify-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground', replaceOpen ? 'h-[60px]' : 'h-7')}
          >
            {replaceOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="field-surface flex h-7 items-center gap-0.5 rounded-md pl-2 pr-0.5">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void runSearch(baseQuery) }
                if (e.key === 'ArrowDown' && rows.length > 0) { e.preventDefault(); focusRow(0) }
              }}
              aria-label={t('search.query')}
              placeholder={t('search.query')}
              spellCheck={false}
              data-testid="search-query"
              className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-tertiary"
            />
            <ToggleButton pressed={matchCase} label={t('search.matchCase')} onToggle={() => setMatchCase(v => !v)}>
              <CaseSensitive className="size-4" />
            </ToggleButton>
            <ToggleButton pressed={wholeWord} label={t('search.wholeWord')} onToggle={() => setWholeWord(v => !v)}>
              <WholeWord className="size-4" />
            </ToggleButton>
            <ToggleButton pressed={isRegex} label={t('search.useRegex')} onToggle={() => setIsRegex(v => !v)}>
              <Regex className="size-3.5" />
            </ToggleButton>
          </div>
          {replaceOpen && (
            <div className="flex items-center gap-0.5">
              <input
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                aria-label={t('search.replacement')}
                placeholder={t('search.replacement')}
                spellCheck={false}
                data-testid="search-replacement"
                className="field-surface h-7 min-w-0 flex-1 rounded-md px-2 text-label outline-none placeholder:text-tertiary"
              />
              <IconAction
                label={t('search.replaceAll')}
                onClick={() => { void previewReplace('all', (result?.files ?? []).map(f => f.path)) }}
                disabled={busy || outdated || !result || result.totalMatches === 0}
              >
                <ReplaceAll className="size-4" />
              </IconAction>
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-label={t('search.toggleDetails')}
              title={t('search.toggleDetails')}
              onClick={() => setDetailsOpen(open => !open)}
              className="flex size-6 items-center justify-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground"
            >
              <Ellipsis className="size-3.5" />
            </button>
          </div>
          {detailsOpen && (
            <div className="flex flex-col gap-1.5">
              <label className="flex flex-col gap-0.5 text-[0.6875rem] text-secondary">
                {t('search.include')}
                <input
                  value={include}
                  onChange={(e) => setInclude(e.target.value)}
                  placeholder={t('search.includePlaceholder')}
                  spellCheck={false}
                  data-testid="search-include"
                  className="field-surface h-7 rounded-md px-2 text-label text-foreground outline-none placeholder:text-tertiary"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[0.6875rem] text-secondary">
                {t('search.exclude')}
                <input
                  value={exclude}
                  onChange={(e) => setExclude(e.target.value)}
                  placeholder={t('search.excludePlaceholder')}
                  spellCheck={false}
                  data-testid="search-exclude"
                  className="field-surface h-7 rounded-md px-2 text-label text-foreground outline-none placeholder:text-tertiary"
                />
              </label>
            </div>
          )}
        </div>
      </div>

      <div role="status" aria-live="polite" data-testid="search-status" className={cn('px-3 text-[0.75rem]', emptyResults ? 'pane-empty py-2' : 'shrink-0 pb-1.5', failure ? 'text-destructive whitespace-pre-wrap break-words' : 'text-secondary')}>
        {status}
        {limitNote && <span className="block text-secondary">{limitNote}</span>}
      </div>

      <div className={cn("min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-2", emptyResults && "hidden")}>
        {rows.length > 0 && (
          <ul ref={listRef} aria-label={t('search.results')} data-testid="search-results">
            {(result?.files ?? []).map((file, i, files) => {
              const fileIndex = ++rowIndex
              const open = !collapsed.has(file.path)
              const { name, folder } = splitPath(file.relativePath)
              // Multi-root: a heading for each folder, before its first file
              const folderHeading = multiRoot && file.root && file.root !== files[i - 1]?.root ? file.root : null
              return (
                <React.Fragment key={file.path}>
                {folderHeading && (
                  <li data-testid="search-folder" data-root={folderHeading}>
                    <h3 title={folderHeading} className="truncate px-2 pb-0.5 pt-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-secondary">
                      {getPathBasename(folderHeading) || folderHeading}
                    </h3>
                  </li>
                )}
                <li>
                  <div className="group/row flex items-center pr-1 hover:bg-fill-hover">
                    <button
                      type="button"
                      data-row-index={fileIndex}
                      data-testid="search-file"
                      data-path={file.path}
                      tabIndex={fileIndex === activeIndex ? 0 : -1}
                      aria-expanded={open}
                      aria-keyshortcuts={replaceOpen ? REPLACE_KEYS : undefined}
                      title={file.relativePath}
                      onFocus={() => setFocusIndex(fileIndex)}
                      onKeyDown={(e) => onRowKeyDown(e, fileIndex)}
                      onClick={() => toggleFile(file.path)}
                      className="flex h-6 min-w-0 flex-1 items-center gap-1 pl-1.5 text-left -outline-offset-2"
                    >
                      {open ? <ChevronDown className="size-3.5 shrink-0 text-secondary" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-secondary" aria-hidden />}
                      <span className="max-w-[calc(100%-4rem)] shrink-0 truncate text-foreground">{name}</span>
                      {folder && <span className="min-w-0 truncate text-[0.6875rem] text-secondary">{folder}</span>}
                      <span className="ml-auto shrink-0 rounded-full bg-fill-hover px-1.5 text-[0.625rem] tabular-nums text-secondary">{file.matches.length}</span>
                    </button>
                    {replaceOpen && (
                      // Mouse shortcut; the keyboard uses Cmd/Ctrl+Shift+1 on the row
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-hidden="true"
                        title={t('search.replaceInFile')}
                        data-testid="search-replace-file"
                        disabled={busy || outdated}
                        onClick={() => { void previewReplace('file', [file.path]) }}
                        className="ml-0.5 hidden size-6 shrink-0 items-center justify-center rounded-sm text-secondary hover:bg-fill-pressed hover:text-foreground group-hover/row:flex"
                      >
                        <ReplaceAll className="size-3.5" />
                      </button>
                    )}
                  </div>
                  {open && (
                    <ul>
                      {file.matches.map(match => {
                        const index = ++rowIndex
                        return (
                          <li key={`${match.line}:${match.column}`} className="group/row flex items-center pr-1 hover:bg-fill-hover">
                            <button
                              type="button"
                              data-row-index={index}
                              data-testid="search-match"
                              data-line={match.line}
                              tabIndex={index === activeIndex ? 0 : -1}
                              aria-keyshortcuts={replaceOpen ? REPLACE_KEYS : undefined}
                              title={t('search.matchTitle', { line: match.line, column: match.column })}
                              onFocus={() => setFocusIndex(index)}
                              onKeyDown={(e) => onRowKeyDown(e, index)}
                              onClick={() => openMatch(file, match)}
                              className="flex h-6 min-w-0 flex-1 items-center pl-7 text-left -outline-offset-2"
                            >
                              <MatchText match={match} showReplacement={showReplacement} />
                            </button>
                            {replaceOpen && (
                              <button
                                type="button"
                                tabIndex={-1}
                                aria-hidden="true"
                                title={t('search.replaceMatch')}
                                data-testid="search-replace-match"
                                disabled={busy || outdated}
                                onClick={() => { void replaceMatch(file, match) }}
                                className="ml-0.5 hidden size-6 shrink-0 items-center justify-center rounded-sm text-secondary hover:bg-fill-pressed hover:text-foreground group-hover/row:flex"
                              >
                                <Replace className="size-3.5" />
                              </button>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
                </React.Fragment>
              )
            })}
          </ul>
        )}
      </div>

      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) setPending(null) }}>
        <DialogContent className="sm:max-w-[560px]" data-testid="search-replace-dialog">
          <DialogHeader>
            <DialogTitle>{t('search.confirmTitle')}</DialogTitle>
            <DialogDescription>
              {pending && t('search.confirmMessage', {
                results: t('search.resultCount', { count: pending.preview.totalReplacements }),
                files: t('search.fileCount', { count: pending.preview.files.length }),
                replacement,
              })}
            </DialogDescription>
          </DialogHeader>
          {pending && (
            <div className="max-h-[50vh] overflow-y-auto rounded-md border border-separator text-[0.75rem]" aria-label={t('search.preview')} role="group">
              {pending.preview.files.map(file => (
                <div key={file.path} className="border-b border-separator last:border-b-0">
                  <div className="sticky top-0 flex items-center gap-2 bg-background px-2 py-1 font-medium">
                    <span className="min-w-0 flex-1 truncate">{multiRoot && file.root ? `${getPathBasename(file.root)}/${file.relativePath}` : file.relativePath}</span>
                    <span className="shrink-0 tabular-nums text-secondary">{file.replacements}</span>
                  </div>
                  {file.lines.map(line => (
                    <div key={line.line} className="px-2 pb-1 font-mono text-[0.6875rem]">
                      <div className="flex gap-2 bg-destructive-tint"><span className="w-8 shrink-0 text-right text-secondary">{line.line}</span><span className="min-w-0 truncate whitespace-pre">- {line.before}</span></div>
                      <div className="flex gap-2 bg-success-tint"><span className="w-8 shrink-0" /><span className="min-w-0 truncate whitespace-pre">+ {line.after}</span></div>
                    </div>
                  ))}
                  {(file.moreLines ?? file.lines.length < file.replacements) && file.lines.length > 0 && (
                    <div className="px-2 pb-1 text-secondary">{t('search.previewMore')}</div>
                  )}
                </div>
              ))}
            </div>
          )}
          {pending && pending.unsaved.length > 0 && (
            <p className="text-[0.75rem] text-secondary">{t('search.unsavedNotice', { count: pending.unsaved.length })}</p>
          )}
          {pending?.preview.limitHit && <p className="text-[0.75rem] text-secondary">{t('search.limitHit')}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPending(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={() => { void confirmReplace() }} data-testid="search-replace-confirm">{t('search.replace')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
