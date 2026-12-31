/**
 * The form of a made-up past (`seed.ts`). On its own, so that the browser tests can name it: they type check without the service.
 */
import type { PastWorkLeftOut } from '@nexgile/platform-client'

export interface SeedSource {
  /** A pull request with this number; without one a commit. */
  request?: number
  /** A finished ticket with this key. */
  ticket?: string
  title: string
  /** `2024-03-05`, or a moment. */
  day: string
  files?: string[]
  url?: string
  /** Which repository of the project, in the order of their names; the first without it. */
  repository?: number
}
export interface SeedItem {
  title: string
  phase?: string
  /** A feature's id, or only a name. */
  feature?: { id?: string; name: string }
  sources: SeedSource[]
}
export interface SeedPastWork {
  projectId: string
  startedBy: string
  at: Date
  items: readonly SeedItem[]
  leftOut?: ReadonlyArray<SeedSource & { reason: PastWorkLeftOut }>
}
