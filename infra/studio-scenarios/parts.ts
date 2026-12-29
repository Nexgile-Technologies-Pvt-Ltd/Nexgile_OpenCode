/**
 * The new parts of an area (docs/agents/runtime.md#new-parts-of-an-area): talk, knowledge bases, connections, budgets, programs. They are played in the area `finance` of the
 * Runtime of `agents:dev`, because the made-up systems, sign-ins and indexes that they need stand beside it. Without a part that a scenario needs it is not run, and its row says so.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentsPorts } from '../../scripts/agents-dev.ts'
import { areaPath, releaseTo, newVersion, Visitor } from './runtime.ts'
import { must } from './scenario.ts'
import { filesIn, ROOT, type TextFile } from './studio.ts'

export const ports = agentsPorts(process.env, existsSync(join(ROOT, 'infra/.env.local')) ? readFileSync(join(ROOT, 'infra/.env.local'), 'utf8') : null)
/** The Console, which passes all of the Runtime on: people sign in there. */
export const DESK_URL = `http://127.0.0.1:${ports.console}`
export const FINANCE = 'finance'
export const at = (rest = ''): string => areaPath(FINANCE, rest)

const people = new Map<string, Promise<Visitor>>()
export const atDesk = (email: string): Promise<Visitor> => {
  if (!people.has(email)) people.set(email, new Visitor(email, DESK_URL).signIn())
  return people.get(email)!
}
/** Administrator and approver of the area, and the lead of finance. */
export const lead = () => atDesk('owner@acme.test')
/** Administrator, approver and operator, and the head of finance. */
export const head = () => atDesk('admin@acme.test')
/** Has no other role than `employee`. */
export const employee = () => atDesk('member@acme.test')
/** Looks at the record, and is an employee. */
export const auditor = () => atDesk('viewer@acme.test')

interface Me { areas: Array<{ id: string; features?: string[] }> }
/** Why a scenario cannot run: null when the area has all of these parts. */
export const parts = (...names: string[]) => async (): Promise<string | null> => {
  const by = await lead().catch((error: Error) => error)
  if (by instanceof Error) return `the Runtime of agents:dev does not answer at ${DESK_URL}`
  const { areas } = await by.take<Me>('/api/v1/me')
  const missing = names.filter((name) => !areas.find(({ id }) => id === FINANCE)?.features?.includes(name))
  return missing.length === 0 ? null : `the area "${FINANCE}" of agents:dev has no ${missing.join(', ')}: start it as docs/test-scenarios/studio/README.md says`
}

const released = new Map<string, Promise<string>>()
/** A package of the examples, at work in the area. */
export const atWork = (...place: string[]): Promise<string> => {
  const key = place.join('/')
  if (!released.has(key)) released.set(key, releaseTo(FINANCE, newVersion(filesIn(...place)), head()))
  return released.get(key)!
}
export const atWorkWith = (files: TextFile[]): Promise<string> => releaseTo(FINANCE, newVersion(files), head())

export async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, seconds = 60): Promise<T> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const found = await look()
    if (found) return found
    must(Date.now() < end, `${what}: not after ${seconds} seconds`)
    await Bun.sleep(300)
  }
}
