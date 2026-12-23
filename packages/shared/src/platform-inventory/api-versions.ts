/**
 * Which versions of Salesforce's API still answer (IMP-9 step 3), as Salesforce publishes it. Changed by hand when the
 * vendor's page changes: `checkedOn` is the day somebody last compared the two.
 *
 * Two different things have such a version:
 * - **A call** to an address with a version (`/services/data/v30.0/`): it stops when that version is retired.
 * - **What a class, a page or a flow was saved with** (`apiVersion`): Salesforce says that the retirement does not concern it. It
 *   goes on running as that version did, without what came later. So an old one is worth a look, and no reason for alarm.
 *
 * Browser-safe and free of Node imports.
 */
export const SALESFORCE_API_VERSIONS = {
  /** Salesforce's table of versions, and what it says of classes, pages and flows. */
  source: 'https://developer.salesforce.com/docs/atlas.en-us.api_meta.meta/api_meta/meta_api_eol.htm',
  codeSource: 'https://help.salesforce.com/s/articleView?id=000389618&language=en_US&type=1',
  checkedOn: '2026-12-23',
  /** The last version the table knows. */
  newest: 68,
  ranges: [
    { from: 7, to: 20, state: 'retired', since: "Summer '22" },
    { from: 21, to: 30, state: 'retired', since: "Summer '25" },
    { from: 31, to: 40, state: 'ending', since: "Summer '28" },
  ],
} as const

/** `retired`: it does not answer any more. `ending`: Salesforce has said from which release on. `unknown`: newer than the table. */
export type ApiVersionState = 'retired' | 'ending' | 'supported' | 'unknown'

/** Below this one a version does not answer any more, or Salesforce has said until when. */
export const API_VERSIONS_LEAVING_BELOW: number = Math.max(...SALESFORCE_API_VERSIONS.ranges.map(r => r.to)) + 1

export interface ApiVersionAnswer {
  state: ApiVersionState
  /** The release in which it stopped, or will. */
  since: string | null
}

export function apiVersionState(version: number): ApiVersionAnswer {
  const range = SALESFORCE_API_VERSIONS.ranges.find(r => version >= r.from && version < r.to + 1)
  if (range) return { state: range.state, since: range.since }
  if (version < SALESFORCE_API_VERSIONS.ranges[0].from) return { state: 'retired', since: SALESFORCE_API_VERSIONS.ranges[0].since }
  return { state: version < SALESFORCE_API_VERSIONS.newest + 1 ? 'supported' : 'unknown', since: null }
}

/** `58.0` of an element or an address as a number; null for anything else. */
export function versionNumber(text: string): number | null {
  return /^\d{1,3}(?:\.\d)?$/.test(text) ? Number(text) : null
}

export interface ApiCall {
  version: number
  line: number
}

/** Kept of one file. */
export const API_CALLS_MAX = 20

/** `/services/data/v30.0`, `/services/Soap/u/30.0`, `/services/async/30.0`, `/soap/ajax/30.0/connection.js`, `/services/apexrest` has none. */
const CALL_RE = /\/(?:services\/data\/v|services\/soap\/[a-z]\/|services\/async\/v?|soap\/ajax\/)(\d{1,3}(?:\.\d)?)(?![\d.]*\d)/gi

/** The versions of the API that a file calls, each with the first line that does. */
export function apiCallsIn(lines: readonly string[]): ApiCall[] {
  const found = new Map<number, number>()
  lines.forEach((text, i) => {
    for (const [, version] of text.matchAll(CALL_RE)) {
      const number = versionNumber(version!)
      if (number !== null && number > 0 && !found.has(number)) found.set(number, i + 1)
    }
  })
  return [...found].map(([version, line]) => ({ version, line })).sort((a, b) => a.version - b.version).slice(0, API_CALLS_MAX)
}
