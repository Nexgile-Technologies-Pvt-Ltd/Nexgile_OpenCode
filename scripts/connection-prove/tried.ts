/** Writes into the description of a system that a real account was tried, and leaves everything else of the file as it is, with its comments (RDY-3). */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { parse } from 'yaml'

export interface Tried {
  /** `2027-01-04` */
  on: string
  version: string | null
  /** What nobody has seen work there. */
  without: readonly string[]
}

const DAY_MS = 86_400_000
/** So long a check with another sign-in still counts for what this one cannot do, such as what only a person may. */
const TOGETHER_DAYS = 90

export function withTried(text: string, { on, version, without }: Tried): string {
  const { tried } = parse(text) as Pick<AppDescription, 'tried'>
  const isTogether = tried !== undefined && (tried.version ?? null) === version && Date.parse(on) - Date.parse(tried.on) <= TOGETHER_DAYS * DAY_MS
  const before = new Set(tried?.without ?? [])
  const open = isTogether ? without.filter((name) => before.has(name)) : without
  const said = `tried_with: real_account\ntried: { on: ${on}${version === null ? '' : `, version: ${JSON.stringify(version)}`}${open.length === 0 ? '' : `, without: [${open.join(', ')}]`} }`
  const lines = text.replace(/^tried:.*\n/m, '')
  if (!/^tried_with: \w+\b.*$/m.test(lines)) throw new Error('The description has no line "tried_with".')
  return lines.replace(/^tried_with: \w+\b.*$/m, () => said)
}
