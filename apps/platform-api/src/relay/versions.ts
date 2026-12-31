/**
 * SRC-10 (#913): which versions of the relay are served. A customer's administrator installs a new one when they have the
 * time, so each release serves the ones before it for a while:
 *
 * - the newest one, and any that is newer than this service knows: nothing is said;
 * - the one before it: it is told to update, and works on;
 * - older ones: until `SERVED_DAYS` after the release that made them two versions old. Then they get no work any more.
 *
 * A release adds its line to `RELAY_RELEASES`, in the change that raises `RELAY_VERSION`; one that changes what the relay and
 * this service say to each other has to be understood from both sides for those days.
 */
import { RELAY_VERSION } from '@nexgile/platform-client'

export interface RelayRelease {
  version: string
  /** The day it was published, `YYYY-MM-DD`. */
  releasedOn: string
}

/** Oldest first. */
export const RELAY_RELEASES: readonly RelayRelease[] = [
  { version: '1.0.0', releasedOn: '2026-12-23' },
  // Git servers (RPO-9)
  { version: '1.1.0', releasedOn: '2026-12-24' },
  // Jira Data Center
  { version: '1.2.0', releasedOn: '2026-12-28' },
  // specs published to a Confluence Data Center
  { version: '1.3.0', releasedOn: '2026-12-28' },
  // systems that programs in a workspace reach (MCH-12)
  { version: RELAY_VERSION, releasedOn: '2026-12-30' },
]

/** How long a version works on once it is two versions old. */
export const SERVED_DAYS = 90

export interface VersionStanding {
  newest: string
  /** There is a newer one. */
  isOld: boolean
  /** When it stops being served, or stopped; null: it is served for as long as nothing newer comes. */
  endsAt: Date | null
}

const partsOf = (version: string): number[] => version.split('.').map(Number)
/** Negative when `a` is the older one. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [partsOf(a), partsOf(b)]
  for (let i = 0; i < 3; i++) if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) - (right[i] ?? 0)
  return 0
}

export function standingOf(version: string, releases: readonly RelayRelease[] = RELAY_RELEASES): VersionStanding {
  const newer = releases.filter((r) => compareVersions(r.version, version) > 0).sort((a, b) => compareVersions(a.version, b.version))
  const newest = newer.at(-1)?.version ?? version
  const second = newer[1]
  return { newest, isOld: newer.length > 0, endsAt: second ? new Date(Date.parse(`${second.releasedOn}T00:00:00Z`) + SERVED_DAYS * 86_400_000) : null }
}

export const isServed = (standing: VersionStanding, now: number): boolean => standing.endsAt === null || standing.endsAt.getTime() > now
