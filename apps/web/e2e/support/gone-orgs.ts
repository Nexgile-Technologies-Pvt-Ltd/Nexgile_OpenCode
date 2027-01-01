/**
 * The organisations that the tests of a run deleted. The seeded people are shared, so a page that another test has open at that moment may still ask for one of
 * them and gets a 404, which is no mistake of that page (`ConsoleGuard` of guards.ts). Noted wherever the deletion comes from: a request of a test
 * (`requestContextFetch` of platform.ts) or a press in a page (`consoleGuard` of fixtures.ts).
 *
 * One line for each, in a file of the run that all its workers write to.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dirname, '..', '.auth')
const file = (): string => join(folder, `orgs-gone-${process.env.NEXGILE_E2E_RUN_ID ?? 'no-run-id'}.jsonl`)

/** Called before the request goes: afterwards is too late for a page that asks in between. */
export function noteGoneOrg(method: string, url: string): void {
  const orgId = method.toUpperCase() === 'DELETE' ? /^\/api\/v1\/orgs\/([^/]+)$/.exec(new URL(url).pathname)?.[1] : undefined
  if (!orgId) return
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  appendFileSync(file(), `${JSON.stringify({ id: orgId, by: process.pid })}\n`, { mode: 0o600 })
}

/** The organisations that tests in other processes deleted. What this process deleted is not among them: its own pages must have left it. */
export function orgsGoneElsewhere(): ReadonlySet<string> {
  if (!existsSync(file())) return new Set()
  const gone = readFileSync(file(), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as { id: string; by: number })
  return new Set(gone.filter(({ by }) => by !== process.pid).map(({ id }) => id))
}
