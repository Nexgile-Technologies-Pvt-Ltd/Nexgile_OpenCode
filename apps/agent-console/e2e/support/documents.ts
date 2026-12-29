/** Document systems that a knowledge base reads, for the browser tests (KBS-8, #2001): the made-up SharePoint, Google Drive, Confluence and Notion of `infra/dev/fake-document-company.ts`. Each test has a library, a drive or a space of its own there. */
import type { BrowserContext } from '@playwright/test'
import { type GivenBase, madeBase } from './bases.ts'
import type { Bench } from './bench.ts'
import { SITE_AREA } from './sites.ts'

/** Its area has the connections `company-sharepoint`, `company-drive`, `company-wiki` and `company-notes`. */
export const DOCUMENT_AREA = SITE_AREA
const SITE = '/sites/it-service'
const own = (): string => crypto.randomUUID().slice(0, 8)

export interface Library {
  name: string
  /** Something else about a file or a folder in it: `content`, `rename`, `moveTo`, `remove`, or `grants` for who may open it. */
  change(path: string, more: Record<string, unknown>): Promise<{ id: string | null }>
}
/** The owner of the site, who can open everything there. It takes one, or nobody could say who may. */
const OWNER = { person: 'owner@acme.test', role: 'owner' }
export const only = (...people: string[]) => [OWNER, ...people.map((person) => ({ person }))]

/** A library of the site "IT Service". `readers`: who may open its files, by their address. Without them everybody at Acme may. */
export async function madeLibrary(bench: Bench, files: Record<string, string>, { readers }: { readers?: string[] } = {}): Promise<Library> {
  const name = `Library ${own()}`
  const at = { command: 'file', site: SITE, library: name }
  for (const [path, content] of Object.entries(files)) await bench.tell('documents', { ...at, path, content })
  const change: Library['change'] = (path, more) => bench.tell('documents', { ...at, path, ...more })
  if (readers) for (const top of new Set(Object.keys(files).map((path) => path.split('/')[0]!))) await change(top, { grants: only(...readers) })
  return { name, change }
}

/** A shared drive that everybody of the IT may read. */
export async function madeDrive(bench: Bench, files: Record<string, string>): Promise<string> {
  const drive = `Drive ${own()}`
  await bench.tell('documents', { command: 'drive', drive, account: 'nexgile-runtime', role: 'writer', members: [{ group: 'Everybody of the IT' }] })
  for (const [path, content] of Object.entries(files)) await bench.tell('documents', { command: 'drivefile', drive, path, content })
  return drive
}

export interface DocumentBase {
  id: string
  get(path?: string): Promise<any>
  send(method: string, path: string, data?: unknown): Promise<any>
  /** The place with these names from the top, one after the other, as an administrator is shown it. */
  placeOf(connection: string, ...names: string[]): Promise<string>
  /** Adds the source and waits until it is read. Whoever is signed in has to be an administrator. */
  add(connection: string, names: string[], more?: object): Promise<any>
  /** Nobody reads it any more, and its documents answer. `within` seconds: each document is read by a process of its own, 20 to 50 ms for each. */
  isRead(source: string, within?: number): Promise<any>
}
/** A base of the area, for the person who is signed in in `context`. */
export async function documentBase(bench: Bench, context: BrowserContext, given: GivenBase = {}): Promise<DocumentBase> {
  const id = await madeBase(bench, { area: DOCUMENT_AREA, title: 'IT help', ...given })
  const api = `${bench.address}/api/v1/areas/${DOCUMENT_AREA}/knowledge-bases/${id}`
  const send = async (method: string, path: string, data?: unknown): Promise<any> => {
    const answer = await context.request.fetch(`${api}${path}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data !== undefined && { data }) })
    if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
    return answer.status() === 204 ? null : answer.json()
  }
  const get = (path = ''): Promise<any> => send('GET', path)
  const isRead = async (source: string, within = 30): Promise<any> => {
    for (let i = 0; i < within * 10; i++) {
      const now = await get(`/sources/${source}`)
      if (now.open === null && (await get()).waiting === 0) return now
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`The source is not read after ${within} seconds: ${JSON.stringify(await get(`/sources/${source}`))}`)
  }
  const placeOf = async (connection: string, ...names: string[]): Promise<string> => {
    let within: string | null = null
    for (const name of names) {
      let found: string | undefined
      for (let page: string | null = null; found === undefined; ) {
        const { places, next }: { places: Array<{ id: string; name: string }>; next: string | null } = await get(`/source-places?${new URLSearchParams({ connection, ...(within !== null && { within }), ...(page !== null && { page }) })}`)
        found = places.find((place) => place.name === name)?.id
        if (found === undefined && next === null) throw new Error(`There is no "${name}" among ${places.map((place) => place.name).join(', ')}.`)
        page = next
      }
      within = found
    }
    return within!
  }
  return {
    id, get, send, placeOf, isRead,
    async add(connection, names, { rights, ...more }: { rights?: string } = {}) {
      const made = await send('POST', '/sources', { system: { connection, place: await placeOf(connection, ...names), ...(rights && { rights }) }, ...more })
      return isRead(made.id)
    },
  }
}
