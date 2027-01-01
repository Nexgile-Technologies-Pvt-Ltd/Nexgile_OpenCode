/**
 * The search over SharePoint and OneDrive, and the kinds of content of a site, in the made-up Microsoft 365 (ACT-3, #2137).
 *
 * - https://learn.microsoft.com/en-us/graph/api/search-query and https://learn.microsoft.com/en-us/graph/api/resources/searchrequest
 * - https://learn.microsoft.com/en-us/graph/search-concept-files
 * - https://learn.microsoft.com/en-us/sharepoint/dev/general-development/keyword-query-language-kql-syntax-reference
 * - https://learn.microsoft.com/en-us/graph/api/site-list-contenttypes
 */
import { isRecord, type Refusal } from '../core.ts'
import { FILE_HOSTS } from './entra.ts'
import type { FilesArea, Item, Site } from './files.ts'
import { DOCS, GraphError, type Area, type GraphBase, type GraphCall, type Route } from './graph.ts'
import type { ListsArea } from './lists.ts'
import type { PagesArea } from './pages.ts'

interface Hit { kind: 'driveItem' | 'listItem' | 'list'; id: string; address: string; words: string; text: string; changed: string; isDocument: boolean; resource: Record<string, unknown> }
const wrong = (text: string) => new GraphError(400, 'BadRequest', text)
const EVERY_SITE = ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All']
const EVERY_FILE = ['Files.Read.All', 'Files.ReadWrite.All', ...EVERY_SITE]
const KINDS = [
  ['0x01', 'Item', 'List Content Types'], ['0x0101', 'Document', 'Document Content Types'], ['0x0120', 'Folder', 'Folder Content Types'], ['0x0101009D1CB255DA76424F860D91F20E6C4118', 'Site Page', 'Document Content Types'], ['0x0102', 'Event', 'List Content Types'],
] as const

export function createSearch(base: GraphBase, files: FilesArea, lists: ListsArea, pages: PagesArea): Area {
  const { around } = base
  /** Kinds that the company has made itself. */
  let kinds = new Map<string, { id: string; name: string; about: string }[]>()

  function everything(c: GraphCall): Hit[] {
    const seen = (site: Site) => c.person === null || files.rights.may(files.placeOf(site), c.person.key, 'read')
    // each folder is asked once, or a library with 100,000 files takes minutes
    const inside = new Map<Item, Set<Item>>()
    const isIn = (i: Item) => {
      const folder = i.parent!
      if (!inside.has(folder)) inside.set(folder, new Set(files.inFolder(folder, c.person)))
      return inside.get(folder)!.has(i)
    }
    const document = files.drives().flatMap(drive => drive.items).filter(i => i.parent !== null && !i.gone).filter((i) => {
      if (c.person === null) return i.drive.site !== null
      return i.drive.owner?.person?.key === c.person.key || (i.drive.site !== null && files.rights.may(files.placeOf(i), c.person.key, 'read') && isIn(i))
    }).map((i): Hit => {
      // what a file looks like is worked out for the hits only: a library can hold 100,000 files
      let made: ReturnType<typeof files.shown> | undefined
      const shown = () => (made ??= files.shown(i, true))
      const text = /^(text\/|application\/json)/.test(i.type) && i.bytes ? Buffer.from(i.bytes).toString('utf8') : ''
      return { kind: 'driveItem', id: i.id, get address() { return String(shown().webUrl) }, words: `${i.name} ${text}`, text, changed: i.modified, isDocument: i.bytes !== null, get resource() { return { '@odata.type': '#microsoft.graph.driveItem', ...shown() } } }
    })
    const inSites = files.sites().filter(seen).flatMap((site): Hit[] => [
      ...lists.of(site).filter(list => list.drive?.name !== 'Site Assets').map((list): Hit => {
        const address = `https://${FILE_HOSTS[1]}/sites/${site.key}/${list.drive ? encodeURIComponent(list.leaf === 'Documents' ? 'Shared Documents' : list.leaf) : `Lists/${encodeURIComponent(list.leaf)}`}`
        return { kind: 'list', id: list.id, address, words: `${list.name} ${list.about}`, text: list.about, changed: list.modified, isDocument: false, resource: { '@odata.type': '#microsoft.graph.list', id: list.id, name: list.leaf, displayName: list.name, webUrl: address, lastModifiedDateTime: list.modified, parentReference: { siteId: site.id } } }
      }),
      ...lists.of(site).filter(list => list.drive === null).flatMap(list => list.entries.map((entry): Hit => {
        const shown = lists.shown(list, entry, null)
        const text = Object.values(entry.fields).filter(value => typeof value === 'string').join(' ')
        return { kind: 'listItem', id: entry.id, address: String(shown.webUrl), words: text, text, changed: entry.modified, isDocument: false, resource: { '@odata.type': '#microsoft.graph.listItem', ...shown, fields: { title: String(entry.fields.Title ?? '') } } }
      })),
      ...pages.of(site).filter(page => pages.maySee(page, c.person)).map((page): Hit => {
        const address = `https://${FILE_HOSTS[1]}${encodeURI(pages.pathOf(page))}`
        const text = pages.textOf(page)
        return {
          kind: 'listItem', id: page.id, address, words: `${page.now.title} ${text}`, text, changed: page.modified, isDocument: true,
          resource: { '@odata.type': '#microsoft.graph.listItem', id: page.id, webUrl: address, lastModifiedDateTime: page.modified, lastModifiedBy: files.who({ person: page.modifiedBy }), fields: { title: page.now.title } },
        }
      }),
    ])
    return [...document, ...inSites]
  }

  /** `"travel" "limit"* path:"https://…" IsDocument:true LastModifiedTime>=2026-12-01`: all parts have to be met. */
  function meets(text: string): (hit: Hit) => boolean {
    const tests = [...text.matchAll(/(?:(\w+)\s*(:|>=|<=|=|>|<)\s*)?(?:"([^"]*)"(\*)?|(\S+))/g)].map(([, name, sign, quoted, star, bare]) => {
      const value = (quoted ?? bare ?? '').toLowerCase()
      switch (name?.toLowerCase()) {
        // "path" is met by everything whose address begins so
        case 'path': return (hit: Hit) => decodeURIComponent(hit.address).toLowerCase().startsWith(decodeURIComponent(value))
        case 'isdocument': return (hit: Hit) => String(hit.isDocument) === value
        case 'lastmodifiedtime': {
          const [at, asked] = [(hit: Hit) => Date.parse(hit.changed.slice(0, 10)), Date.parse(value)]
          if (Number.isNaN(asked)) throw wrong('LastModifiedTime is a day such as 2026-12-28.')
          return (hit: Hit) => (sign === '>=' ? at(hit) >= asked : sign === '<=' ? at(hit) <= asked : sign === '>' ? at(hit) > asked : sign === '<' ? at(hit) < asked : at(hit) === asked)
        }
        // "exact matches of your words", and with a * behind it also longer ones:
        // https://learn.microsoft.com/en-us/sharepoint/dev/general-development/keyword-query-language-kql-syntax-reference
        case undefined: {
          const words = (words: string) => ` ${words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`
          const [asked, isBeginning] = [words(value), star !== undefined || bare?.endsWith('*') === true]
          return (hit: Hit) => `${words(hit.words)} `.includes(isBeginning ? asked : `${asked} `)
        }
        default: return (hit: Hit) => hit.words.toLowerCase().includes(`${name}${sign}${value}`)
      }
    })
    return hit => tests.every(test => test(hit))
  }
  const summaryOf = ({ text }: Hit, query: string): string => {
    const word = /(?:^|\s)"([^"]+)"/.exec(query)?.[1]
    const at = word === undefined ? -1 : text.toLowerCase().indexOf(word.toLowerCase())
    return at < 0 ? `${text.slice(0, 120)}<ddd/>` : `${text.slice(Math.max(0, at - 60), at)}<c0>${text.slice(at, at + word!.length)}</c0>${text.slice(at + word!.length, at + 60)}<ddd/>`
  }

  return {
    speaks: 'files',
    limit: () => files.pay(2),
    routes: [
      { on: 'POST /search/query', when: body => !body.includes('"chatMessage"'), person: EVERY_FILE, app: EVERY_FILE, run(c) {
        const { requests } = c.body
        if (!Array.isArray(requests) || requests.length !== 1 || !isRecord(requests[0])) throw wrong("'requests' has one request.")
        const { entityTypes, query, from = 0, size = 25, sortProperties } = requests[0] as Record<string, unknown>
        if (!Array.isArray(entityTypes) || entityTypes.length === 0 || entityTypes.some(type => !['driveItem', 'listItem', 'list', 'site', 'drive'].includes(String(type)))) throw wrong('These entity types cannot be searched together.')
        if (entityTypes.some(type => type !== 'driveItem' && type !== 'drive') && !EVERY_SITE.some(p => c.permissions.includes(p))) throw new GraphError(403, 'Forbidden', 'Access to ListItem in Graph API requires the following permissions: Sites.Read.All or Sites.ReadWrite.All.')
        // "In delegated mode … region is not needed", an app has to say it
        if (c.person === null && typeof (requests[0] as Record<string, unknown>).region !== 'string') throw wrong('SearchRequest Invalid (Region is required when request with application permission.)')
        if (!isRecord(query) || typeof query.queryString !== 'string') throw wrong("'query' has a 'queryString'.")
        const [start, count] = [Number(from), Number(size)]
        if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count) || count < 1 || count > 500) throw wrong("'from' and 'size' say the page, with at most 500 hits.")
        const text = query.queryString
        let hits = everything(c).filter(hit => entityTypes.includes(hit.kind)).filter(meets(text))
        const order = Array.isArray(sortProperties) && isRecord(sortProperties[0]) ? sortProperties[0] : null
        if (order) hits = hits.sort((a, b) => a.changed.localeCompare(b.changed) * (order.isDescending === true ? -1 : 1))
        const page = hits.slice(start, start + Math.min(count, c.call.pageSize ?? Infinity))
        const isMore = start + page.length < hits.length
        return { status: 200, body: { value: [{ searchTerms: text.split(/\s+/).slice(0, 5), hitsContainers: [{ ...(page.length > 0 ? { hits: page.map((hit, at) => ({ hitId: hit.id, rank: start + at + 1, summary: summaryOf(hit, text), resource: hit.resource })) } : {}), total: hits.length, moreResultsAvailable: isMore }] }] } }
      } },
      ...['/sites/{site}/contentTypes', '/sites/{site}:/{*place}:/contentTypes'].map((on): Route => ({ on: `GET ${on}`, person: [...EVERY_SITE, 'Sites.Selected'], app: [...EVERY_SITE, 'Sites.Selected'], run(c) {
        const site = files.site(c, 'read')
        const own = kinds.get(site.key) ?? []
        return base.list(c, [
          ...KINDS.map(([id, name, group]) => ({ id, name, description: '', group, hidden: false, readOnly: false, isBuiltIn: true, sealed: false })),
          { id: '0x', name: 'System', description: '', group: '_Hidden', hidden: true, readOnly: false, isBuiltIn: true, sealed: true },
          ...own.map(one => ({ id: one.id, name: one.name, description: one.about, group: 'Custom Content Types', hidden: false, readOnly: false, isBuiltIn: false, sealed: false })),
        ], { context: 'contentTypes' })
      } })),
    ],
    commands: {
      content_kind: {
        takes: '`{ site: "Finance", name: "Contract", about?: "…" }` the company makes a kind of content of its own',
        run(input) {
          const site = files.sites().find(s => s.name === input.site || s.key === input.site)
          const all = kinds.get(site?.key ?? '') ?? []
          const made = { id: `0x0101${String(all.length + 1).padStart(34, '0')}`, name: String(input.name), about: String(input.about ?? '') }
          if (site) kinds.set(site.key, [...all, made])
          return { id: site ? made.id : null, at: around.now().toISOString() }
        },
      },
    },
    state: () => ({}),
    reset() {
      kinds = new Map()
    },
  }
}

export const SEARCH_FOLLOWS: readonly string[] = [`${DOCS}/api/search-query`, `${DOCS}/search-concept-files`, `${DOCS}/api/site-list-contenttypes`]
export const SEARCH_REFUSALS: readonly Refusal[] = [
  { what: 'A search in SharePoint with the yes of one site (`Sites.Selected`), or for entries of lists with a right for files only', answer: '403', document: `${DOCS}/api/search-query#permissions` },
  { what: 'A search in the name of an app without its region', answer: '400 BadRequest', document: `${DOCS}/search-concept-searchall` },
  { what: 'More than 500 hits in one page', answer: '400 BadRequest', document: `${DOCS}/api/resources/searchrequest` },
]
