/**
 * The browser tests once more with every new part on (apps/web/e2e/README.md#with-every-part-on): with `NEXGILE_TEST_PARTS=cowork`
 * each switch of Cowork and Settings that is delivered off is on for everybody while the run goes on. Two parts that want the same place, a page that got one line
 * more, a request that comes earlier than another one: nobody sees such things who turns on one part alone.
 *
 * A test that is about a part says how it is without it first, and turns it on and off itself. So a switch that the file of the test names, or a helper that it
 * imports, is off for the organisation of that test until the test turns it on.
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import * as platform from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import { platformClient } from './platform.ts'

/** Studio has its own word for its own parts (`all`, studio/support/studio.ts). */
export const COWORK_PARTS_ON = process.env.NEXGILE_TEST_PARTS === 'cowork'

/** Written by `global-setup.ts`, and read by the workers that begin after it. */
const ON = 'NEXGILE_TEST_PARTS_ON'
export const noteParts = (keys: readonly string[]): void => { process.env[ON] = keys.join(' ') }
export const partsOn = (): readonly string[] => (process.env[ON] ?? '').split(' ').filter(Boolean)

/** They name a switch for what is cleared away after a test, or as an example, as this file does, and every second file imports them. */
const FOR_ALL = new Set(['fixtures.ts', 'workspace.ts', 'admin.ts', 'parts.ts'])
/** Switches that the platform's client names for everybody: `PERSONAL_SECRETS_FLAG`. A test that says this word is about that part too. */
const WORDS = new Map(Object.entries(platform).flatMap(([word, key]) => (/_FLAG$/.test(word) && typeof key === 'string' ? [[word, key] as const] : [])))
const texts = new Map<string, { names: readonly string[]; imports: readonly string[] }>()

function read(file: string): { names: readonly string[]; imports: readonly string[] } {
  const known = texts.get(file)
  if (known) return known
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const said = {
    names: [...text.matchAll(/['"`]((?:cloud|specs)\.[a-z_]+)['"`]/g)].map((one) => one[1]!).concat([...text.matchAll(/\b[A-Z_]+_FLAG\b/g)].flatMap(([word]) => WORDS.get(word) ?? [])),
    imports: [...text.matchAll(/from '(\.{1,2}\/[^']+)'/g)].map((one) => join(dirname(file), one[1]!)),
  }
  texts.set(file, said)
  return said
}

/** Those of `parts` that a test file, or a helper that it imports, names. */
export function partsNamedBy(file: string, parts: readonly string[] = partsOn()): string[] {
  const named = new Set<string>()
  const seen = new Set<string>()
  const look = (one: string): void => {
    if (seen.has(one) || FOR_ALL.has(basename(one))) return
    seen.add(one)
    const { names, imports } = read(one)
    for (const name of names) named.add(name)
    for (const next of imports) look(next)
  }
  look(file)
  return parts.filter((part) => named.has(part))
}

/**
 * The parts that the test in `file` turns on itself are off for its organisation, and so are those of `others` (`test.use({ partsOff: […] })`), for a test that says
 * how something is without a part which it is not about. The platform reads its switches again every few seconds: the test begins when it knows (`request`: somebody
 * of the organisation), for a page that still has a part on asks for it and is refused. The answer puts that in order again, before the organisation is deleted.
 */
export async function leaveToTheTest(request: APIRequestContext, org: { id: string; slug: string }, file: string, others: readonly platform.FlagKey[] = []): Promise<() => Promise<void>> {
  const own = partsNamedBy(file)
  const named = [...own, ...partsOn().filter((part) => others.some((one) => one === part) && !own.includes(part))]
  for (const part of named) await setFlag(part, '--deny-org', org.slug)
  for (const until = Date.now() + 60_000; named.length > 0;) {
    const { flags } = await platformClient(request).call('flags.org', { params: { orgId: org.id } })
    const still = named.filter((part) => (flags as Record<string, boolean>)[part])
    if (still.length === 0) break
    if (Date.now() > until) throw new Error(`${still.join(', ')}: still on for ${org.slug} after a minute`)
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return async () => { for (const part of named) await setFlag(part, '--remove-deny-org', org.slug) }
}
