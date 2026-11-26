/**
 * Threads settings (THR-01, issue #142): the Coding Agent's `nexgile-code.threads.*` settings,
 * stored in the app's config.json under `threads`. First look is opt-in.
 *
 * `threadsLocation` (full view or side bar) does not apply: threads live on each OpenCode
 * Project's page (Chat, Threads and Overview), not in a view of their own.
 *
 * Pure and browser-safe: the renderer reads the defaults and the limits too.
 */

import { z } from 'zod'

/** Where a thread that changes code works: a git worktree and branch of its own, or the project's folder. */
export const THREAD_ISOLATIONS = ['worktree', 'folder'] as const
export type ThreadIsolation = (typeof THREAD_ISOLATIONS)[number]

/** The number settings' ranges, as the reference declares them. */
export const THREADS_SETTING_LIMITS = {
  maxAtOnce: { min: 1, max: 64 },
  dailyCap: { min: 1, max: 10_000 },
  prPollMinutes: { min: 1, max: 60 },
} as const

const int = (key: keyof typeof THREADS_SETTING_LIMITS) =>
  z.number().int().min(THREADS_SETTING_LIMITS[key].min).max(THREADS_SETTING_LIMITS[key].max)

export const threadsSettingsSchema = z.object({
  /** `threads.enabled`: a project page shows Chat, Threads and Overview, and their commands. */
  enabled: z.boolean(),
  /** `threads.maxAtOnce`: how many threads of a new project work at once; more wait as Queued. */
  maxAtOnce: int('maxAtOnce'),
  /** `threads.dailyCap`: the most new threads all projects together can start in one day. */
  dailyCap: int('dailyCap'),
  /** `threads.prPollMinutes`: minutes between two checks of a thread's open pull request. */
  prPollMinutes: int('prPollMinutes'),
  /** `threads.defaultIsolation`: where a thread that changes code works, unless its project says otherwise. */
  defaultIsolation: z.enum(THREAD_ISOLATIONS),
  /** `threads.exploreOnFirstOpen`: a new project's coordinator takes a first look when it first opens. */
  exploreOnFirstOpen: z.boolean(),
  /** `threads.condenseIdle`: a thread's large conversation is condensed while it sits idle. */
  condenseIdle: z.boolean(),
})
export type ThreadsSettings = z.infer<typeof threadsSettingsSchema>

/** App defaults: automatic first-look exploration requires opting in. */
export const DEFAULT_THREADS_SETTINGS: ThreadsSettings = {
  enabled: true,
  maxAtOnce: 3,
  dailyCap: 1000,
  prPollMinutes: 2,
  defaultIsolation: 'worktree',
  exploreOnFirstOpen: false,
  condenseIdle: true,
}

/** Stored settings, with every missing or invalid field taken from the defaults. */
export function normalizeThreadsSettings(stored: unknown): ThreadsSettings {
  const out: ThreadsSettings = { ...DEFAULT_THREADS_SETTINGS }
  if (!stored || typeof stored !== 'object') return out
  const record = stored as Record<string, unknown>
  const shape = threadsSettingsSchema.shape
  for (const key of Object.keys(DEFAULT_THREADS_SETTINGS) as Array<keyof ThreadsSettings>) {
    const parsed = shape[key].safeParse(record[key])
    if (parsed.success) (out as Record<string, unknown>)[key] = parsed.data
  }
  return out
}

/**
 * A patch from Settings → Workstreams merged into `current`. Throws on a field that is not valid
 * (a number out of range, an unknown isolation), so a bad value is never saved.
 */
export function applyThreadsSettingsPatch(current: ThreadsSettings, patch: unknown): ThreadsSettings {
  if (!patch || typeof patch !== 'object') throw new Error('Invalid threads settings')
  return threadsSettingsSchema.parse({ ...current, ...threadsSettingsSchema.partial().strict().parse(patch) })
}
