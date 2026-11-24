/**
 * What the hooks of `@nexgile/artifact` share (ART-70, #312): the way to `window.nexgile` and the last
 * refusal. Not exported from the module: nothing in a public type refers to it, so
 * `nexgile-artifact.d.ts` leaves this file out.
 */
import type { CapabilityErrorCode, CapabilityRefusal, HookCapability } from './types'

/** The functions of `window.nexgile` the hooks call (the viewer's script, `capabilityShimScript`). */
export interface Bridge {
  db: {
    watch(collection: string, onRows: (rows: unknown[]) => void): Promise<() => void>
    add(collection: string, data: unknown): Promise<{ id: string }>
    set(collection: string, id: string, data: unknown): Promise<unknown>
    update(collection: string, id: string, fields: unknown): Promise<unknown>
    delete(collection: string, id: string): Promise<unknown>
  }
  downloads: { offer(file: unknown): Promise<unknown> }
  files: {
    list(options: unknown): Promise<unknown>
    read(path: string, options: unknown): Promise<unknown>
  }
  ai: { complete(request: unknown): Promise<unknown> }
}

/**
 * The namespace of `window.nexgile` for `capability`, read at call time (never when the module loads),
 * or undefined with no viewer behind the page, or a bridge without it (the render check's stub has only
 * `db`).
 */
export function bridgeFor<K extends HookCapability>(capability: K): Bridge[K] | undefined {
  try {
    const api = (globalThis as { nexgile?: Partial<Bridge> }).nexgile
    const part = api?.[capability]
    return part && typeof part === 'object' ? (part as Bridge[K]) : undefined
  } catch {
    return undefined
  }
}

const CODES: ReadonlySet<string> = new Set<CapabilityErrorCode>([
  'not_declared',
  'unknown_method',
  'not_granted',
  'disabled',
  'not_found',
  'read_only',
  'bad_request',
  'too_large',
  'rate_limited',
  'busy',
  'stale',
  'cancelled',
  'refused',
  'unavailable',
  'failed',
])

/** A rejection of `window.nexgile` (an Error with `code`) as a refusal; anything else is `failed`. */
export function refusalOf(error: unknown, capability: HookCapability): CapabilityRefusal {
  const raw = error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown }) : {}
  const code = typeof raw.code === 'string' && CODES.has(raw.code) ? (raw.code as CapabilityErrorCode) : 'failed'
  const message = typeof raw.message === 'string' && raw.message ? raw.message : String(error ?? 'The call failed.')
  return { code, message, capability }
}

const NOT_HERE: Record<Exclude<HookCapability, 'db'>, string> = {
  files: 'The project\'s files can be read only when the app is open in Nexgile Code.',
  downloads: 'Files can be offered only when the app is open in Nexgile Code.',
  ai: 'The AI model can be asked only when the app is open in Nexgile Code, by a person.',
}

/** The refusal with no viewer behind the page: rows are read-only, the rest is not here. */
export function withoutViewer(capability: HookCapability): CapabilityRefusal {
  return capability === 'db'
    ? { code: 'read_only', message: 'This copy of the app cannot save: open it in Nexgile Code to keep changes.', capability }
    : { code: 'unavailable', message: NOT_HERE[capability], capability }
}

// ── The last refusal, for useCapabilityError ─────────────────────────────────

let last: CapabilityRefusal | null = null
const listeners = new Set<() => void>()

function changed(): void {
  for (const listener of [...listeners]) listener()
}

/**
 * Keeps `refusal` as the app's last one and returns it. A closed Save dialog (`cancelled`) is the
 * person's choice, not something saving needs, so it is not kept.
 */
export function noteRefusal(refusal: CapabilityRefusal): CapabilityRefusal {
  if (refusal.code === 'cancelled') return refusal
  last = refusal
  changed()
  return refusal
}

/** A call of `capability` worked: a refusal it had left no longer holds. */
export function noteSuccess(capability: HookCapability): void {
  if (last?.capability !== capability) return
  last = null
  changed()
}

export function clearRefusal(): void {
  if (last === null) return
  last = null
  changed()
}

export const lastRefusal = (): CapabilityRefusal | null => last

export function subscribeRefusals(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; refusal: CapabilityRefusal }

/**
 * Runs one call of `capability`: never throws or rejects (an app's click handler often does not catch,
 * and an unhandled rejection would show the app's error panel). A refusal is kept for useCapabilityError.
 */
export async function attempt<K extends HookCapability, T>(capability: K, call: (api: Bridge[K]) => Promise<T>): Promise<Attempt<T>> {
  const api = bridgeFor(capability)
  if (!api) return { ok: false, refusal: noteRefusal(withoutViewer(capability)) }
  try {
    const value = await call(api)
    noteSuccess(capability)
    return { ok: true, value }
  } catch (error) {
    return { ok: false, refusal: noteRefusal(refusalOf(error, capability)) }
  }
}

/** Whether a refusal means writes cannot work here until something changes (the person, the viewer, Settings). */
export function blocksWrites(refusal: CapabilityRefusal | null): boolean {
  return !!refusal && (refusal.code === 'read_only' || refusal.code === 'not_granted' || refusal.code === 'disabled' || refusal.code === 'unavailable')
}
