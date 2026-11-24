/**
 * The hooks of `@nexgile/artifact` (ART-70, #312). Each reads `window.nexgile` when it runs, never when
 * the module loads; writes resolve to `false`/`null` on a refusal instead of rejecting, and the refusal
 * is the hook's `error` and the app's `useCapabilityError()`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AiRequest, CapabilityErrorCode, CapabilityRefusal, HookCapability, OfferedFile, ProjectFileListing, ProjectFileRead, Row } from './types'
import { attempt, blocksWrites, type Bridge, bridgeFor, clearRefusal, lastRefusal, noteRefusal, refusalOf, subscribeRefusals } from './internal'

// ── Rows ─────────────────────────────────────────────────────────────────────

/** What `useRows(collection)` gives: the rows now, and the writes that change them. */
export interface RowsState<T = Record<string, unknown>> {
  /** Oldest first. Drawn again after every change: from this app, another open view or the agent. */
  rows: Row<T>[]
  /** True until the first rows arrive (never with no viewer). */
  loading: boolean
  /** The last refusal of this hook's calls, or null. */
  error: CapabilityRefusal | null
  /** True with no viewer (an export, a card, the render check) or once saving was refused here. */
  readOnly: boolean
  /** Adds a row; its id, or null when refused. The first write asks the person once. */
  add(data: T): Promise<string | null>
  /** Replaces a row's data (or makes the row with that id). */
  set(id: string, data: T): Promise<boolean>
  /** Merges top-level fields into a row's data. */
  update(id: string, fields: Partial<T>): Promise<boolean>
  remove(id: string): Promise<boolean>
}

interface RowsSnapshot {
  collection: string
  rows: Row<unknown>[]
  loading: boolean
  error: CapabilityRefusal | null
}

/**
 * The rows of one collection, kept beside the app (`db`): read without asking, written after the
 * person allows it once. Never write on load (no "add the examples when the list is empty"): the first
 * write asks, so the app would open on that question. Put starting rows in with `write_rows`.
 */
export function useRows<T = Record<string, unknown>>(collection: string): RowsState<T> {
  const [snapshot, setSnapshot] = useState<RowsSnapshot>(() => ({ collection, rows: [], loading: !!bridgeFor('db'), error: null }))
  useEffect(() => {
    const db = bridgeFor('db')
    if (!db) {
      setSnapshot({ collection, rows: [], loading: false, error: null })
      return
    }
    let live = true
    let stop: (() => void) | undefined
    setSnapshot(previous => (previous.collection === collection ? previous : { collection, rows: [], loading: true, error: null }))
    const draw = (rows: unknown[]) => {
      if (live) setSnapshot({ collection, rows: Array.isArray(rows) ? (rows as Row<unknown>[]) : [], loading: false, error: null })
    }
    let watching: Promise<() => void>
    try {
      watching = Promise.resolve(db.watch(collection, draw))
    } catch (error) {
      watching = Promise.reject(error)
    }
    watching.then(
      stopper => {
        if (typeof stopper !== 'function') return
        if (live) stop = stopper
        else stopper()
      },
      error => {
        const refusal = noteRefusal(refusalOf(error, 'db'))
        if (live) setSnapshot({ collection, rows: [], loading: false, error: refusal })
      },
    )
    return () => {
      live = false
      stop?.()
    }
  }, [collection])

  const [writeError, setWriteError] = useState<CapabilityRefusal | null>(null)
  const write = useCallback(
    async <R,>(call: (db: Bridge['db']) => Promise<R>): Promise<{ ok: true; value: R } | { ok: false }> => {
      const done = await attempt('db', call)
      setWriteError(done.ok ? null : done.refusal)
      return done.ok ? done : { ok: false }
    },
    [],
  )
  const add = useCallback(
    async (data: T) => {
      const done = await write(db => db.add(collection, data))
      if (!done.ok) return null
      const id = (done.value as { id?: unknown } | null)?.id
      return typeof id === 'string' ? id : null
    },
    [collection, write],
  )
  const set = useCallback(async (id: string, data: T) => (await write(db => db.set(collection, id, data))).ok, [collection, write])
  const update = useCallback(async (id: string, fields: Partial<T>) => (await write(db => db.update(collection, id, fields))).ok, [collection, write])
  const remove = useCallback(async (id: string) => (await write(db => db.delete(collection, id))).ok, [collection, write])

  const current = snapshot.collection === collection ? snapshot : { collection, rows: [], loading: !!bridgeFor('db'), error: null }
  const error = writeError ?? current.error
  return {
    rows: current.rows as Row<T>[],
    loading: current.loading,
    error,
    readOnly: !bridgeFor('db') || blocksWrites(error),
    add,
    set,
    update,
    remove,
  }
}

/** What `useRow(collection, id)` gives: one row, or null while it does not exist. */
export interface RowState<T = Record<string, unknown>> {
  row: Row<T> | null
  /** The row's data, or null. */
  data: T | null
  loading: boolean
  error: CapabilityRefusal | null
  readOnly: boolean
  /** Writes the row's data (makes the row when it does not exist yet). */
  set(data: T): Promise<boolean>
  update(fields: Partial<T>): Promise<boolean>
  remove(): Promise<boolean>
}

/** One row by its id (a settings row, a document's state), kept current like `useRows`. */
export function useRow<T = Record<string, unknown>>(collection: string, id: string): RowState<T> {
  const rows = useRows<T>(collection)
  const row = useMemo(() => rows.rows.find(item => item.id === id) ?? null, [rows.rows, id])
  const { set: setRow, update: updateRow, remove: removeRow } = rows
  const set = useCallback((data: T) => setRow(id, data), [setRow, id])
  const update = useCallback((fields: Partial<T>) => updateRow(id, fields), [updateRow, id])
  const remove = useCallback(() => removeRow(id), [removeRow, id])
  return { row, data: row ? row.data : null, loading: rows.loading, error: rows.error, readOnly: rows.readOnly, set, update, remove }
}

// ── Downloads ────────────────────────────────────────────────────────────────

export interface DownloadState {
  /**
   * Shows a Save dialog for one file; true once it is saved. Asked once, the first time; call it from
   * a click, never on load. False when the person closed the dialog or it was refused (`error`).
   */
  offer(file: OfferedFile): Promise<boolean>
  /** True while a Save dialog is open. */
  busy: boolean
  error: CapabilityRefusal | null
}

/** Offers files to save (`downloads`): a CSV of the rows, a report, a picture. */
export function useDownload(): DownloadState {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CapabilityRefusal | null>(null)
  const mounted = useMounted()
  const offer = useCallback(
    async (file: OfferedFile) => {
      if (mounted.current) setBusy(true)
      const done = await attempt('downloads', downloads => downloads.offer({ name: file?.name, mime: file?.mime ?? 'application/octet-stream', bytes: file?.bytes }))
      if (mounted.current) {
        setBusy(false)
        setError(done.ok || done.refusal.code === 'cancelled' ? null : done.refusal)
      }
      return done.ok
    },
    [mounted],
  )
  return { offer, busy, error }
}

// ── Project files ────────────────────────────────────────────────────────────

export interface ProjectFilesState {
  /**
   * Lists the project's folder (`path` under it; `recursive` skips hidden, `node_modules`, `dist` and
   * similar folders). Null when refused. `.env`, keys and anything under `keys/`, `secrets/` or `.ssh/`
   * are never listed.
   */
  list(options?: { path?: string; recursive?: boolean }): Promise<ProjectFileListing | null>
  /** Reads at most 1 MiB of a file from `offset`; null when refused or missing (`not_found`). */
  read(path: string, options?: { offset?: number; length?: number }): Promise<ProjectFileRead | null>
  /** A text file's first 1 MiB as text (UTF-8); null when refused or missing. */
  readText(path: string): Promise<string | null>
  /** False with no viewer or no folder behind the app (`list` and `read` then answer null). */
  available: boolean
  error: CapabilityRefusal | null
}

/** Reads the project's folder, read-only (`files`): asked once, at first use. */
export function useProjectFiles(): ProjectFilesState {
  const [error, setError] = useState<CapabilityRefusal | null>(null)
  const mounted = useMounted()
  const settle = useCallback(
    <T,>(done: { ok: true; value: T } | { ok: false; refusal: CapabilityRefusal }): T | null => {
      if (mounted.current) setError(done.ok ? null : done.refusal)
      return done.ok ? done.value : null
    },
    [mounted],
  )
  const list = useCallback(
    async (options?: { path?: string; recursive?: boolean }) => settle(await attempt('files', files => files.list(options ?? {}) as Promise<ProjectFileListing>)),
    [settle],
  )
  const read = useCallback(
    async (path: string, options?: { offset?: number; length?: number }) => settle(await attempt('files', files => files.read(path, options ?? {}) as Promise<ProjectFileRead>)),
    [settle],
  )
  const readText = useCallback(
    async (path: string) => {
      const file = await read(path)
      if (!file) return null
      try {
        return new TextDecoder().decode(file.bytes)
      } catch {
        return null
      }
    },
    [read],
  )
  return { list, read, readText, available: !!bridgeFor('files') && !blocksWrites(error), error }
}

// ── The AI model ─────────────────────────────────────────────────────────────

export interface AiState {
  /**
   * Asks the person's AI model (ART-76) and resolves to its answer's text, or null when refused (`error`).
   * Asked once, the first time: call it from the person's action (a click, a submit), never on load.
   * A string is the prompt.
   */
  complete(request: AiRequest | string): Promise<string | null>
  /** True while a call is waiting for its answer. */
  busy: boolean
  error: CapabilityRefusal | null
  /** False with no viewer behind the app (an export, a card, the render check) or once asking was refused here. */
  available: boolean
}

/** Asks the AI model on the person's connection (`ai`): text in, text out. */
export function useAi(): AiState {
  const [pending, setPending] = useState(0)
  const [error, setError] = useState<CapabilityRefusal | null>(null)
  const mounted = useMounted()
  const complete = useCallback(
    async (request: AiRequest | string) => {
      const asked = typeof request === 'string' ? { prompt: request } : request
      if (mounted.current) setPending(count => count + 1)
      const done = await attempt('ai', ai =>
        ai.complete({ prompt: asked?.prompt, ...(asked?.system !== undefined ? { system: asked.system } : {}), ...(asked?.maxTokens !== undefined ? { maxTokens: asked.maxTokens } : {}) }),
      )
      if (mounted.current) {
        setPending(count => Math.max(0, count - 1))
        setError(done.ok ? null : done.refusal)
      }
      if (!done.ok) return null
      const text = (done.value as { text?: unknown } | null)?.text
      return typeof text === 'string' ? text : ''
    },
    [mounted],
  )
  return { complete, busy: pending > 0, error, available: !!bridgeFor('ai') && !blocksWrites(error) }
}

// ── The last refusal ─────────────────────────────────────────────────────────

export interface CapabilityErrorState {
  /** The code of the app's last refusal (any hook), or null. A call of the same capability that works clears it. */
  code: CapabilityErrorCode | null
  message: string | null
  capability: HookCapability | null
  clear(): void
}

/**
 * The app's last refusal, so it can say what saving needs: `not_granted` (allow it in the artifact's
 * Permissions), `read_only` (open it in Nexgile Code), `stale` (reload), `rate_limited` (wait a moment;
 * for the AI model, also its daily limit).
 */
export function useCapabilityError(): CapabilityErrorState {
  const refusal = useSyncExternalStore(subscribeRefusals, lastRefusal, lastRefusal)
  return { code: refusal?.code ?? null, message: refusal?.message ?? null, capability: refusal?.capability ?? null, clear: clearRefusal }
}

/** Whether the component is still mounted (a dialog can close after it went). */
function useMounted(): { readonly current: boolean } {
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return mounted
}
