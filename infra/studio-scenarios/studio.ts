/** Studio's API for the scenarios: projects that are made for one scenario and deleted after it. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { owner, Person, type Ask } from './people.ts'

export const ROOT = resolve(import.meta.dir, '../..')
export const ORG = process.env.NEXGILE_SCENARIO_ORG ?? 'acme-dev'

export interface TextFile { path: string; content: string }
export function filesIn(...place: string[]): TextFile[] {
  const folder = join(ROOT, ...place)
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { path: relative(folder, path).split(sep).join('/'), content: readFileSync(path, 'utf8') }
  })
}
export const fixture = (name: 'refund' | 'everything' | 'smallest' | 'complaints' | 'credit') => filesIn('packages/agent-spec/fixtures/v1', name)
export const runnable = () => filesIn('packages/agent-runtime/examples', 'refund')

export const studio = async (who: Person | Promise<Person> = owner()): Promise<string> => `/api/v1/orgs/${(await who).org(ORG).orgId}/studio`

export interface Project { id: string; title: string; description: string; version: number; files: number }

const made: string[] = []
let count = 0
export async function project(files: TextFile[] = [], title = `Scenario ${process.pid}-${++count}`, who: Person | Promise<Person> = owner()): Promise<Project> {
  const by = await who
  const body = await by.take(`${await studio(by)}/projects`, { method: 'POST', body: { title, files } })
  const found = (body.project ?? body) as Project
  made.push(found.id)
  return found
}
export const cleanLater = (id: string) => void made.push(id)

const closing: Array<() => Promise<unknown>> = []
/** What a helper has to close when the last scenario is over. */
export const atTheEnd = (close: () => Promise<unknown>) => void closing.push(close)

export async function cleanUp(): Promise<void> {
  await Promise.all(closing.splice(0).map(close => close().catch(() => {})))
  await deleteProjects()
}

/** An organisation has at most 500 projects, and all scenarios together make more. One that cannot go yet, since a release of it is out, goes with `cleanUp`. */
export async function deleteProjects(): Promise<void> {
  const by = await owner()
  const base = await studio(by)
  await Promise.all(made.splice(0).map(async id => {
    const gone = await by.ask(`${base}/projects/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!gone || gone.status >= 300) made.push(id)
  }))
}

/** A token for programs, in the name of this person. It goes away when the last scenario is over. Making one needs a sign-in that is at most 15 minutes old. */
export async function personalToken(who: Person, scopes: string[]): Promise<{ id: string; token: string }> {
  const tokens = `/api/v1/orgs/${who.org(ORG).orgId}/me/api-tokens`
  const justNow = await new Person(who.email).signIn()
  const { token, apiToken: { id } } = await justNow.take<{ token: string; apiToken: { id: string } }>(tokens, { method: 'POST', body: { name: `Scenario ${Date.now().toString(36)}`, scopes, expiresInDays: 1 } })
  atTheEnd(() => who.ask(`${tokens}/${id}`, { method: 'DELETE' }))
  return { id, token }
}

export const at = async (id: string, rest = '') => `${await studio()}/projects/${id}${rest}`
export const save = async (who: Person, id: string, base: number, files: TextFile[], more: Record<string, unknown> = {}, ask: Ask = {}) =>
  who.ask(await at(id, '/versions'), { method: 'POST', body: { base, files, ...more }, ...ask })
