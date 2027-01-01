/**
 * "Are we affected?" (SCN-4) on the local stack: lock files of made-up projects, and the made-up open database of weaknesses (`infra/dev/fake-advisories.ts`), which
 * the whole stack shares. So a test gives its packages and weaknesses names of their own, and takes its weaknesses away at its end.
 */
import { randomInt } from 'node:crypto'
import type { MadeUpAdvisory } from '../../../../infra/dev/fake-advisories.ts'
import { stack } from './stack.ts'

/** A `package-lock.json` with these packages: `name@version`, with a `!` at the end for those that the project asks for; `a@1>b@2` says that `a` needs `b`. */
export function npmLock(...packages: string[]): string {
  const root: Record<string, string> = {}
  const all: Record<string, { version: string; dependencies?: Record<string, string> }> = {}
  for (const entry of packages) {
    const [one, needs] = entry.replace('!', '').split('>') as [string, string | undefined]
    const split = (text: string) => [text.slice(0, text.lastIndexOf('@')), text.slice(text.lastIndexOf('@') + 1)] as const
    const [name, version] = split(one)
    if (entry.includes('!')) root[name] = `^${version}`
    all[`node_modules/${name}`] = { version, ...(needs && { dependencies: { [split(needs)[0]]: `^${split(needs)[1]}` } }) }
  }
  return `${JSON.stringify({ name: 'made-up', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'made-up', version: '1.0.0', dependencies: root }, ...all } }, null, 2)}\n`
}

const LETTERS = '23456789cfghjmpqrvwx'
const four = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
/** The number of a weakness that nobody else has. */
export const ownNumber = (): string => `GHSA-${four()}-${four()}-${four()}`

/** A weakness of one package, from `from` on until `fixed`. */
export function weakness(name: string, fixed: string | null, { id = ownNumber(), from = '0', level = 'HIGH', system = 'npm', summary = `A made-up weakness of ${name}`, ...more }: Partial<MadeUpAdvisory> & { from?: string; level?: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW'; system?: string } = {}): MadeUpAdvisory {
  return {
    id, published: new Date().toISOString(), modified: new Date().toISOString(), summary, affected: [{ package: { ecosystem: system, name }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: from }, ...(fixed ? [{ fixed }] : [])] }] }], database_specific: { severity: level }, ...more,
  }
}

interface Said {
  state: string
  entries: string[]
  asked: Array<{ method: string; path: string; headers: Record<string, string> }>
}
export async function advisories(change?: { put?: readonly MadeUpAdvisory[]; remove?: readonly string[]; state?: 'ok' | 'away' | 'broken' | 'half' | 'emptied'; system?: string }): Promise<Said> {
  const answer = await fetch(`${stack.fakeOauthMcp}/_dev/advisories`, change && { method: 'POST', body: JSON.stringify(change) })
  if (!answer.ok) throw new Error(`the made-up database of weaknesses refused it: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as Said
}
