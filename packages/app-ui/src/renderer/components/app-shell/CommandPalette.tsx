/**
 * CommandPalette — the command palette, Quick Open and Go to line in one box, as in VS Code
 * (KR-14, KR-15). It looks and behaves like the Search palette (⌘K / Ctrl+K).
 *
 * What the query starts with picks the mode:
 *   ">"  commands: every action in actions/definitions.ts with its current shortcut. Only the
 *        actions that could run where you were when the palette opened can be run.
 *   ":"  go to line: `:<line>[:<col>]` in the active editor.
 *   else files: fuzzy search on the paths in the focused session's folder (its working
 *        directory, else the session folder); `name:<line>[:<col>]` opens at that line.
 *        A multi-root session (E2-10) lists the files of all its folders, each under its
 *        folder's name.
 *
 * Opened with ⌘⇧P / Ctrl+Shift+P (">"), ⌘P / Ctrl+P (files) and Ctrl+G (":").
 *
 * Keys: ↑ / ↓ move · ↵ run or open · Esc close.
 */

import * as React from "react"
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from "react-i18next"
import { CornerDownLeft, File, Hash, Search, SquareChevronRight, X } from "lucide-react"
import type { WorkbenchFileList } from "@nexgile/shared/protocol"
import { cn } from "@/lib/utils"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { actions, isActionHidden, useAction, useActionRegistry, type ActionId } from "@/actions"
import { useAllWork } from "@/hooks/useAllWork"
import { useThreadsEnabled } from "@/hooks/useThreadsSettings"
import { ACTION_LABEL_KEYS, actionCategoryKey } from "@/actions/labels"
import { openFileInWorkbench } from "@/atoms/workbench"
import { useWorkbenchRoot } from "@/components/workbench/use-workbench-root"
import { opensInPreview } from "@/components/workbench/explorer/explorer-tree"
import { useAppShellContext } from "@/context/AppShellContext"
import { comparePathMatches, fuzzyMatch, fuzzyMatchPath, highlightRuns, type PathMatch } from "@/lib/fuzzy-match"
import { requestReveal } from "@/lib/editor-status"
import { focusEditorWhenReady, getActiveEditor } from "@/lib/workbench-bridge"
import { joinPath, mergeFileLists, setQuickOpen } from "./quick-open-files"

export type CommandPaletteMode = "files" | "commands" | "line"

const COMMAND_PREFIX = ">"
const LINE_PREFIX = ":"
/** Rows shown at once in files mode (the list is searched in full) */
const FILE_ROWS = 50

/** Mode for a query, and the query without its prefix. */
export function parsePaletteQuery(query: string): { mode: CommandPaletteMode; text: string } {
  if (query.startsWith(COMMAND_PREFIX)) return { mode: "commands", text: query.slice(1).trim() }
  if (query.startsWith(LINE_PREFIX)) return { mode: "line", text: query.slice(1).trim() }
  return { mode: "files", text: query.trim() }
}

/** `12`, `12:4`, `12,4` → line and column; null when it is not a position. */
export function parseLinePosition(text: string): { line: number; column?: number } | null {
  const match = /^(\d+)(?:[:,](\d+))?$/.exec(text.trim())
  if (!match) return null
  const line = Number(match[1])
  if (!Number.isFinite(line) || line < 1) return null
  const column = match[2] ? Number(match[2]) : undefined
  return { line, column: column && column >= 1 ? column : undefined }
}

/** Splits a Quick Open query into the file part and an optional `:line[:col]` suffix. */
export function splitFileQuery(text: string): { name: string; line?: number; column?: number } {
  const match = /^(.*?):(\d+)(?::(\d+))?$/.exec(text)
  if (!match || !match[1]) return { name: text }
  return { name: match[1], line: Number(match[2]), column: match[3] ? Number(match[3]) : undefined }
}

/** Recently run commands, most recent first (this window, this run). */
const recentCommands: ActionId[] = []

/** Last file list per folder: shown right away while a fresh one loads. */
const fileListCache = new Map<string, WorkbenchFileList>()

/** Mounted once in the shell: owns the palette's shortcuts and dialog. */
export function CommandPalette() {
  const { t } = useTranslation()
  const { canExecute } = useActionRegistry()
  const [open, setOpen] = React.useState(false)
  const [initialQuery, setInitialQuery] = React.useState("")
  // Bumped on every show so the body starts over (e.g. ⌘P while the commands are showing)
  const [showCount, setShowCount] = React.useState(0)
  const [enabled, setEnabled] = React.useState<ReadonlySet<ActionId>>(new Set())
  const openRef = React.useRef(false)
  openRef.current = open
  const afterCloseRef = React.useRef<(() => void) | null>(null)
  // The same folder(s) as the editor's Explorer: the focused session's working directory, else its folder
  const { root, roots } = useWorkbenchRoot()

  const show = (query: string) => {
    // Which actions can run is decided where you were, before the palette took focus.
    if (!openRef.current) {
      setEnabled(new Set((Object.keys(actions) as ActionId[]).filter(id => canExecute(id))))
    }
    setInitialQuery(query)
    setShowCount(n => n + 1)
    setOpen(true)
  }

  useAction("app.commandPalette", () => show(COMMAND_PREFIX))
  useAction("app.quickOpen", () => show(""))
  useAction("editor.goToLine", () => show(LINE_PREFIX))
  const showRef = React.useRef(show)
  showRef.current = show
  React.useEffect(() => {
    setQuickOpen(query => showRef.current(query))
    return () => setQuickOpen(null)
  }, [])

  /** Close, then run `fn` once focus is back where it was (actions act on the focused panel). */
  const runAfterClose = React.useCallback((fn: () => void) => {
    afterCloseRef.current = fn
    setOpen(false)
  }, [])

  const mode = parsePaletteQuery(initialQuery).mode
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        data-testid="command-palette"
        className="top-[14vh] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[680px]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={() => {
          const fn = afterCloseRef.current
          afterCloseRef.current = null
          if (fn) setTimeout(fn, 0)
        }}
      >
        <DialogTitle className="sr-only">
          {mode === "commands" ? t("shortcuts.action.commandPalette") : mode === "line" ? t("shortcuts.action.goToLine") : t("shortcuts.action.quickOpen")}
        </DialogTitle>
        <DialogDescription className="sr-only">{t("commandPalette.description")}</DialogDescription>
        {open && (
          <CommandPaletteBody
            key={showCount}
            initialQuery={initialQuery}
            enabled={enabled}
            root={root}
            roots={roots}
            onClose={() => setOpen(false)}
            runAfterClose={runAfterClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

type PaletteRow =
  | { kind: "command"; key: string; id: ActionId; label: string; category: string; enabled: boolean; positions: number[] }
  | { kind: "file"; key: string; path: string; match: PathMatch | null }
  | { kind: "line"; key: string; line: number; column?: number }

interface BodyProps {
  initialQuery: string
  enabled: ReadonlySet<ActionId>
  root: string | null
  /** Every folder of the session, `root` first (multi-root, E2-10) */
  roots: string[]
  onClose: () => void
  runAfterClose: (fn: () => void) => void
}

type FilesState =
  | { status: "loading" }
  | { status: "ready"; list: WorkbenchFileList; toPath: (file: string) => string }
  | { status: "error"; message: string }

/** The listed files ready to pick: one folder's, or (multi-root) every folder's under its name. */
function readyFiles(roots: string[], lists: WorkbenchFileList[]): FilesState {
  if (roots.length <= 1) {
    const list = lists[0]!
    return { status: "ready", list, toPath: (file) => joinPath(roots[0] ?? list.root, file) }
  }
  const { list, paths } = mergeFileLists(roots, lists)
  return { status: "ready", list, toPath: (file) => paths.get(file) ?? file }
}

function useFileList(root: string | null, roots: string[]): FilesState | null {
  const key = (roots.length > 0 ? roots : root ? [root] : []).join("\n")
  const [state, setState] = React.useState<FilesState | null>(() => {
    if (!key) return null
    const all = key.split("\n")
    const cached = all.map(dir => fileListCache.get(dir))
    return cached.every(Boolean) ? readyFiles(all, cached as WorkbenchFileList[]) : { status: "loading" }
  })
  React.useEffect(() => {
    if (!key) return
    const all = key.split("\n")
    let cancelled = false
    Promise.all(all.map(dir => window.electronAPI.workbenchListFiles(dir).then((list) => {
      fileListCache.set(dir, list)
      return list
    }))).then(
      (lists) => {
        if (!cancelled) setState(readyFiles(all, lists))
      },
      (error: unknown) => {
        if (!cancelled && !all.every(dir => fileListCache.has(dir))) {
          setState({ status: "error", message: error instanceof Error ? error.message : String(error) })
        }
      },
    )
    return () => { cancelled = true }
  }, [key])
  return state
}

function CommandPaletteBody({ initialQuery, enabled, root, roots, onClose, runAfterClose }: BodyProps) {
  const { t } = useTranslation()
  const { onOpenFile } = useAppShellContext()
  // Commands of a feature that is turned off are not listed (the Threads commands, THR-01).
  const threadsEnabled = useThreadsEnabled()
  const hasAllWork = useAllWork() !== null
  const { execute, getHotkeyKeys } = useActionRegistry()
  const [query, setQuery] = React.useState(initialQuery)
  const deferredQuery = React.useDeferredValue(query)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const listId = React.useId()
  const { mode, text } = parsePaletteQuery(deferredQuery)
  const files = useFileList(root, roots)
  // The editor is read when the palette opens and as you type (it can't change meanwhile).
  const editor = getActiveEditor()

  // Caret after the prefix, as VS Code does.
  React.useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [])

  const commandRows = React.useMemo((): PaletteRow[] => {
    if (mode !== "commands") return []
    const rows: (PaletteRow & { kind: "command"; score: number })[] = []
    for (const id of Object.keys(actions) as ActionId[]) {
      if (isActionHidden(actions[id], { threads: threadsEnabled, allWork: hasAllWork })) continue
      const label = t(ACTION_LABEL_KEYS[id])
      const category = t(actionCategoryKey(actions[id].category))
      const match = fuzzyMatch(text, label) ?? (fuzzyMatch(text, `${category} ${label}`) ? { score: -1000, positions: [] } : null)
      if (!match) continue
      rows.push({ kind: "command", key: `command:${id}`, id, label, category, enabled: enabled.has(id), positions: match.positions, score: match.score })
    }
    const recent = (id: ActionId) => {
      const i = recentCommands.indexOf(id)
      return i === -1 ? Number.MAX_SAFE_INTEGER : i
    }
    return rows.sort((a, b) =>
      Number(b.enabled) - Number(a.enabled)
      || (text ? b.score - a.score : recent(a.id) - recent(b.id))
      || a.label.localeCompare(b.label, shownLocale()),
    )
  }, [mode, text, enabled, t, threadsEnabled, hasAllWork])

  const fileQuery = mode === "files" ? splitFileQuery(text) : { name: "" }
  const fileRows = React.useMemo((): PaletteRow[] => {
    if (mode !== "files" || files?.status !== "ready") return []
    const all = files.list.files
    if (!fileQuery.name) {
      // Shallow files first: the folder's own files before deep ones.
      return [...all]
        .sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0))
        .slice(0, FILE_ROWS)
        .map(path => ({ kind: "file", key: `file:${path}`, path, match: null }))
    }
    const matches: { path: string; match: PathMatch }[] = []
    for (const path of all) {
      const match = fuzzyMatchPath(fileQuery.name, path)
      if (match) matches.push({ path, match })
    }
    return matches.sort(comparePathMatches).slice(0, FILE_ROWS).map(({ path, match }) => ({ kind: "file", key: `file:${path}`, path, match }))
  }, [mode, files, fileQuery.name])

  const position = mode === "line" ? parseLinePosition(text) : null
  const lineRows: PaletteRow[] = mode === "line" && editor && position
    ? [{ kind: "line", key: "line", line: position.line, column: position.column }]
    : []

  const rows = mode === "commands" ? commandRows : mode === "files" ? fileRows : lineRows

  React.useEffect(() => { setActiveIndex(0) }, [deferredQuery])
  const enterPendingRef = React.useRef(false)
  React.useEffect(() => {
    if (!enterPendingRef.current || query !== deferredQuery) return
    enterPendingRef.current = false
    activate(rows[0])
  })
  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])

  const activate = (row: PaletteRow | undefined) => {
    if (!row) return
    switch (row.kind) {
      case "command": {
        if (!row.enabled) return
        const index = recentCommands.indexOf(row.id)
        if (index !== -1) recentCommands.splice(index, 1)
        recentCommands.unshift(row.id)
        runAfterClose(() => { execute(row.id) })
        break
      }
      case "file": {
        if (!root || files?.status !== "ready") return
        const path = files.toPath(row.path)
        const { line, column } = fileQuery
        runAfterClose(() => {
          // A picture or a PDF has nothing to show in the editor: its preview, as a click in the explorer opens it
          if (opensInPreview(row.path)) {
            onOpenFile(path)
            return
          }
          openFileInWorkbench(path)
          if (line) requestReveal({ path, line, column: column ?? 1 })
          else focusEditorWhenReady(path)
        })
        break
      }
      case "line":
        runAfterClose(() => {
          const active = getActiveEditor()
          if (active) requestReveal({ path: active.path, line: row.line, column: row.column ?? 1 })
        })
        break
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        setActiveIndex(i => (rows.length === 0 ? 0 : (i + 1) % rows.length))
        break
      case "ArrowUp":
        e.preventDefault()
        setActiveIndex(i => (rows.length === 0 ? 0 : (i - 1 + rows.length) % rows.length))
        break
      case "Enter":
        e.preventDefault()
        // Results still catching up with the typing: act once they show what was typed.
        if (query !== deferredQuery) enterPendingRef.current = true
        else activate(rows[activeIndex])
        break
    }
  }

  // What to say when there is nothing to pick.
  let message: string | null = null
  if (mode === "line") {
    if (!editor) message = t("commandPalette.noEditor")
    else if (!position) message = t("commandPalette.lineHint", { max: editor.getLineCount().toLocaleString(shownLocale()) })
  } else if (mode === "files") {
    if (!root) message = t("commandPalette.noFolder")
    else if (!files || files.status === "loading") message = t("commandPalette.loadingFiles")
    else if (files.status === "error") message = t("commandPalette.filesFailed", { error: files.message })
    else if (rows.length === 0) message = t("commandPalette.noFiles")
  } else if (rows.length === 0) {
    message = t("commandPalette.noCommands")
  }

  const placeholder = mode === "commands"
    ? t("commandPalette.commandsPlaceholder")
    : mode === "line" ? t("commandPalette.linePlaceholder") : t("commandPalette.filesPlaceholder")
  const listLabel = mode === "commands" ? t("commandPalette.commands") : mode === "line" ? t("shortcuts.action.goToLine") : t("commandPalette.files")
  const activeRow = rows[activeIndex]
  const truncated = mode === "files" && files?.status === "ready" && files.list.truncated

  return (
    <div className="flex max-h-[min(640px,72vh)] flex-col">
      {/* Query */}
      <div className="flex items-center gap-2 border-b border-subtle px-5 pt-4 pb-3">
        <Search className="size-4 shrink-0 text-tertiary" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          enterKeyHint="search"
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded={!message}
          aria-autocomplete="list"
          aria-controls={message ? undefined : listId}
          aria-activedescendant={!message && activeRow ? `${listId}-${activeIndex}` : undefined}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[1rem] text-foreground outline-none placeholder:text-tertiary"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Results, or why there are none (outside the listbox: it may hold only options) */}
      {message ? (
        <p role="status" className="px-3 py-6 text-center text-label text-tertiary">{message}</p>
      ) : (
        <div ref={listRef} id={listId} role="listbox" aria-label={listLabel} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {rows.map((row, index) => (
            <Row
              key={row.key}
              id={`${listId}-${index}`}
              row={row}
              index={index}
              active={index === activeIndex}
              hotkeyKeys={row.kind === "command" ? getHotkeyKeys(row.id) : []}
              onHover={() => setActiveIndex(index)}
              onActivate={() => activate(row)}
            />
          ))}
        </div>
      )}
      {truncated && !message && (
        <p className="px-5 pb-2 text-label-sm text-tertiary">{t("commandPalette.filesTruncated", { limit: files.list.files.length.toLocaleString(shownLocale()) })}</p>
      )}

      {/* Key hints */}
      <div className="flex items-center gap-5 border-t border-subtle px-5 py-2.5 text-label text-tertiary">
        <Hint label={t("searchPalette.hintClose")} keys={["Esc"]} />
        <Hint label={mode === "commands" ? t("commandPalette.hintRun") : mode === "line" ? t("commandPalette.hintGo") : t("commandPalette.hintOpen")} keys={["↵"]} />
        <span className="flex-1" />
        {mode === "files" && <Hint label={t("commandPalette.commands")} keys={[COMMAND_PREFIX]} />}
        {mode === "files" && <Hint label={t("shortcuts.action.goToLine")} keys={[LINE_PREFIX]} />}
      </div>
    </div>
  )
}

function Hint({ label, keys }: { label: string; keys: string[] }) {
  return (
    <span className="flex items-center gap-1.5">
      {label}
      <span className="flex items-center gap-0.5">
        {keys.map(k => <Kbd key={k}>{k}</Kbd>)}
      </span>
    </span>
  )
}

function Highlighted({ text, positions, offset = 0 }: { text: string; positions: readonly number[]; offset?: number }) {
  return (
    <>
      {highlightRuns(text, positions, offset).map((run, i) =>
        run.match ? <mark key={i} className="bg-transparent font-semibold text-foreground">{run.text}</mark> : <React.Fragment key={i}>{run.text}</React.Fragment>,
      )}
    </>
  )
}

function Row({
  id,
  row,
  index,
  active,
  hotkeyKeys,
  onHover,
  onActivate,
}: {
  id: string
  row: PaletteRow
  index: number
  active: boolean
  hotkeyKeys: string[]
  onHover: () => void
  onActivate: () => void
}) {
  const { t } = useTranslation()
  const disabled = row.kind === "command" && !row.enabled
  return (
    // The option holds text only: no buttons inside a listbox option (docs/quality.md).
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={disabled || undefined}
      data-palette-index={index}
      data-action-id={row.kind === "command" ? row.id : undefined}
      onMouseMove={onHover}
      onClick={onActivate}
      className={cn(
        "flex h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[0.9375rem] text-foreground",
        active && "bg-fill-selected",
        disabled && "text-tertiary",
      )}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-secondary" aria-hidden="true">
        {row.kind === "command" ? <SquareChevronRight className="size-[18px]" /> : row.kind === "file" ? <File className="size-[18px]" /> : <Hash className="size-[18px]" />}
      </span>
      {row.kind === "command" && (
        <>
          <span className="min-w-0 truncate"><Highlighted text={row.label} positions={row.positions} /></span>
          <span className="min-w-0 flex-1 truncate text-label text-tertiary">
            {row.category}
            {disabled && <> · {t("commandPalette.unavailable")}</>}
          </span>
          {hotkeyKeys.length > 0 && (
            <KbdGroup data-testid="command-shortcut">
              {hotkeyKeys.map((key, i) => <Kbd key={i}>{key}</Kbd>)}
            </KbdGroup>
          )}
        </>
      )}
      {row.kind === "file" && <FileRowText path={row.path} match={row.match} />}
      {row.kind === "line" && (
        <span className="min-w-0 flex-1 truncate">
          {row.column ? t("commandPalette.goToLineColumn", { line: row.line, column: row.column }) : t("commandPalette.goToLineNumber", { line: row.line })}
        </span>
      )}
      <CornerDownLeft className={cn("size-4 shrink-0 text-secondary", !active && "invisible")} aria-hidden="true" />
    </div>
  )
}

function FileRowText({ path, match }: { path: string; match: PathMatch | null }) {
  const slash = path.lastIndexOf("/")
  const name = path.slice(slash + 1)
  const dir = slash === -1 ? "" : path.slice(0, slash)
  const positions = match?.positions ?? []
  return (
    <>
      <span className="min-w-0 shrink-0 truncate max-w-[60%]"><Highlighted text={name} positions={positions} offset={slash + 1} /></span>
      <span className="min-w-0 flex-1 truncate text-label text-tertiary">
        <Highlighted text={dir} positions={positions.filter(p => p < slash)} />
      </span>
    </>
  )
}
