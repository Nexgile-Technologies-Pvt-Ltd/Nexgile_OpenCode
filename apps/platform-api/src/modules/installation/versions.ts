/**
 * The versions of an installation (CTL-10, docs/cloud/single-customer.md#versions). A version is a state of `main` with a name, the year, the month and the
 * repairs since: `versions.json` has them, the oldest first, with the commit whose images and files they are. It gets repairs for six months.
 *
 * `bun scripts/deploy/installation-versions.ts name <name>` gives the next one its name, after it took a database with data in it from each of the three versions
 * before to this one, and back by one. The web app serves the file as `/installation-versions.json`: that is our update service.
 */
import { z } from 'zod'
import { InstallationVersionName, type InstallationVersion } from '@nexgile/platform-client'
import list from './versions.json' with { type: 'json' }

/** A version can follow each of the so many before it. */
export const VERSIONS_BACK = 3
/** So many months it gets repairs. */
export const SUPPORTED_MONTHS = 6

const Named = z.object({
  name: InstallationVersionName,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(day))),
  /** The oldest PostgreSQL that it runs on. */
  postgres: z.number().int().min(16).max(99),
})
export type NamedVersion = z.infer<typeof Named>
/** What is not known here, of a later version of this file, is left out. */
export const VersionList = z.object({ versions: z.array(Named).max(500) })

export const KNOWN_VERSIONS: readonly NamedVersion[] = VersionList.parse(list).versions

/** The same day so many months later; the last day of that month where it has no such day. */
export function monthsAfter(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10)
}

export const supportedUntil = (version: Pick<NamedVersion, 'from'>): string => monthsAfter(version.from, SUPPORTED_MONTHS)
export const isSupported = (version: Pick<NamedVersion, 'from'>, now: Date): boolean => now.toISOString().slice(0, 10) <= supportedUntil(version)
export const shown = (version: NamedVersion): InstallationVersion => ({ name: version.name, from: version.from, supportedUntil: supportedUntil(version) })

const parts = (name: string): number[] => name.split('.').map(Number)
export function byName(a: Pick<NamedVersion, 'name'>, b: Pick<NamedVersion, 'name'>): number {
  const [one, other] = [parts(a.name), parts(b.name)]
  return one.map((part, at) => part - other[at]!).find((by) => by !== 0) ?? 0
}

/** All that are known, each once, the oldest first. What this build knows itself counts before what came from outside. */
export const together = (own: readonly NamedVersion[], heard: readonly NamedVersion[]): NamedVersion[] =>
  [...new Map([...heard, ...own].map((one) => [one.name, one])).values()].sort(byName)

/** What runs here: by the name that the installation was given, else by the commit that it was built from. */
export const runningOf = (all: readonly NamedVersion[], given: string | null, build: string): NamedVersion | null =>
  all.find((one) => (given === null ? one.commit === build : one.name === given)) ?? null

/** Which version has to be taken first before `to` can follow `from`; null: none. */
export function firstOnTheWay(all: readonly NamedVersion[], from: NamedVersion, to: NamedVersion): NamedVersion | null {
  const [start, end] = [all.findIndex((one) => one.name === from.name), all.findIndex((one) => one.name === to.name)]
  return end - start > VERSIONS_BACK ? all[start + VERSIONS_BACK]! : null
}
