/**
 * The pages of a site in the made-up SharePoint (ACT-3, #2137), over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/sitepage and the pages of its methods
 * - https://learn.microsoft.com/en-us/graph/api/resources/canvaslayout
 *
 * A new page is checked out to whoever has made it, and a changed one is a draft. Whoever only reads in the site sees the last published version, and
 * no page at all that was never published.
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, personOf, textIn, type Person, type Refusal } from '../core.ts'
import { FILE_HOSTS, GRAPH } from './entra.ts'
import type { FilesArea, Site } from './files.ts'
import { DOCS, GraphError, type Area, type GraphBase, type GraphCall } from './graph.ts'

type Json = Record<string, unknown>
interface Content { title: string; about: string; layout: Json; titleArea: Json; news: boolean; comments: boolean }
export interface Page {
  id: string
  site: Site
  name: string
  /** `de` for the German version of a page, which lies in a folder of its own. */
  language: string | null
  now: Content
  /** What everybody sees. */
  shown: Content | null
  version: [number, number]
  changes: number
  created: string
  createdBy: Person | null
  modified: string
  modifiedBy: Person | null
  /** Whoever works on it. */
  out: Person | null
  isOut: boolean
}
export interface PagesArea extends Area {
  of(site: Site): Page[]
  /** By its path on the server: "/sites/finance/SitePages/de/Limits.aspx". */
  at(path: string): Page | undefined
  pathOf(page: Page): string
  /** Everybody who only reads sees the page no more: https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn450841(v=office.15)#unpublish-method */
  unpublish(page: Page, person: Person | null): void
  maySee(page: Page, person: Person | null): boolean
  /** The words that a search finds. */
  textOf(page: Page): string
}

const failure = (status: number, code: string, message: string) => new GraphError(status, code, message)
/** The parts that Graph takes: https://learn.microsoft.com/en-us/graph/api/resources/standardwebpart */
const KNOWN_PARTS: Record<string, string> = {
  'd1d91016-032f-456d-98a4-721247c305e8': 'Image', 'e377ea37-9047-43b9-8cdb-a761be2f8e09': 'Bing maps', '0f087d7f-520e-42b7-89c0-496aaf979d58': 'Button', 'df8e44e7-edd5-46d5-90da-aca1539313b8': 'Call to action', '2161a1c6-db61-4731-b97c-3cdb303f7cbb': 'Divider',
  '8654b779-4886-46d4-8ffb-b5ed960ee986': 'Spacer', 'b7dd04e1-19ce-4b24-9132-b60a1c2b910d': 'Document embed', '868ac3c3-cad7-4bd6-9a1c-14dc5cc8e823': 'Title area', 'c4bd7b2f-7b6e-4599-8485-16504575f590': 'Hero', '490d7c76-1824-45b2-9de3-676421c997fa': 'Embed',
}
/** "Unsupported tags are removed": what a text part may hold. */
const TAGS = new Set(['p', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'em', 'u', 's', 'a', 'br', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'blockquote', 'span', 'div', 'pre', 'figure', 'sub', 'sup', 'b', 'i'])
const harmless = (html: string) => html.replace(/<(script|style|iframe|object)\b[\s\S]*?<\/\1>/gi, '').replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, name: string) => (TAGS.has(name.toLowerCase()) ? tag.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '') : ''))
const LAYOUTS: Record<string, number[]> = { oneColumn: [12], twoColumns: [6, 6], threeColumns: [4, 4, 4], oneThirdLeftColumn: [4, 8], oneThirdRightColumn: [8, 4], fullWidth: [12], none: [12] }

export function createPages(base: GraphBase, files: FilesArea): PagesArea {
  const { around } = base
  let pages: Page[] = []
  const nowText = () => around.now().toISOString().replace(/\.\d+Z$/, 'Z')
  const pathOf = (page: Page) => `/sites/${page.site.key}/SitePages/${page.language === null ? '' : `${page.language}/`}${page.name}`
  const maySee = (page: Page, person: Person | null) => person === null || files.rights.may(files.placeOf(page.site), person.key, 'write') || (page.shown !== null && files.rights.may(files.placeOf(page.site), person.key, 'read'))
  const contentFor = (page: Page, person: Person | null): Content => (person === null || files.rights.may(files.placeOf(page.site), person.key, 'write') ? page.now : page.shown!)

  const etag = (page: Page) => `"{${page.id.toUpperCase()}},${page.changes}"`
  const isShownNow = (page: Page) => page.version[1] === 0 && page.shown !== null
  function shown(page: Page, c: GraphCall): Json {
    const content = contentFor(page, c.person)
    const withContent = /canvasLayout/i.test(c.query.get('$expand') ?? '')
    return {
      '@odata.type': '#microsoft.graph.sitePage', '@odata.etag': etag(page), eTag: etag(page), id: page.id, name: page.name, title: content.title, description: content.about, webUrl: `https://${FILE_HOSTS[1]}${encodeURI(pathOf(page))}`, pageLayout: 'article',
      promotionKind: content.news ? 'newsPost' : 'page', showComments: content.comments, showRecommendedPages: false, createdDateTime: page.created, lastModifiedDateTime: page.modified, createdBy: files.who({ person: page.createdBy }), lastModifiedBy: files.who({ person: page.modifiedBy }),
      parentReference: { siteId: page.site.id }, contentType: { id: '0x0101009D1CB255DA76424F860D91F20E6C4118', name: 'Site Page' }, titleArea: content.titleArea,
      publishingState: { level: page.isOut ? 'checkout' : isShownNow(page) ? 'published' : 'draft', versionId: page.version.join('.'), ...(page.isOut ? { checkedOutBy: files.who({ person: page.out }) } : {}) },
      ...(withContent ? { canvasLayout: content.layout } : {}),
    }
  }

  // ── What somebody writes ──────────────────────────────────────────────────────────

  const wrong = (text: string) => failure(400, 'invalidRequest', text)
  function partFrom(given: unknown): Json {
    if (!isRecord(given)) throw wrong('A web part is a record.')
    const type = String(given['@odata.type'] ?? '')
    if (type === '#microsoft.graph.textWebPart') {
      if (typeof given.innerHtml !== 'string') throw wrong("A text web part has 'innerHtml'.")
      return { '@odata.type': type, id: randomUUID(), innerHtml: harmless(given.innerHtml) }
    }
    if (type !== '#microsoft.graph.standardWebPart') throw wrong(`'${type.slice(0, 80)}' is no web part that can be written.`)
    if (typeof given.webPartType !== 'string' || KNOWN_PARTS[given.webPartType] === undefined || !isRecord(given.data)) throw wrong(`The web part type '${String(given.webPartType).slice(0, 60)}' is not supported.`)
    return { '@odata.type': type, id: randomUUID(), containerTextWebPartId: null, webPartType: given.webPartType, data: given.data }
  }
  function layoutFrom(given: unknown): Json {
    if (given === undefined || given === null) return { horizontalSections: [], verticalSection: null }
    if (!isRecord(given)) throw wrong("'canvasLayout' is a record.")
    const sections = given.horizontalSections ?? []
    if (!Array.isArray(sections)) throw wrong("'horizontalSections' is a list.")
    const side = isRecord(given.verticalSection) ? given.verticalSection : null
    return {
      horizontalSections: sections.map((section: unknown, at) => {
        const widths = isRecord(section) ? LAYOUTS[String(section.layout)] : undefined
        if (!isRecord(section) || !widths || !Array.isArray(section.columns) || section.columns.length !== widths.length) throw wrong('A section has a layout and as many columns as that has.')
        return {
          layout: section.layout, id: String(section.id ?? at + 1), emphasis: section.emphasis ?? 'none',
          columns: section.columns.map((column: unknown, place) => {
            if (!isRecord(column) || (column.webparts !== undefined && !Array.isArray(column.webparts))) throw wrong("A column has 'webparts'.")
            return { id: String(column.id ?? place + 1), width: widths[place], webparts: ((column.webparts ?? []) as unknown[]).map(partFrom) }
          }),
        }
      }),
      verticalSection: side && { emphasis: side.emphasis ?? 'none', webparts: (Array.isArray(side.webparts) ? side.webparts : []).map(partFrom) },
    }
  }
  function write(content: Content, body: Json): Content {
    if (body['@odata.type'] !== '#microsoft.graph.sitePage') throw wrong("'@odata.type' is required: #microsoft.graph.sitePage.")
    if (body.title !== undefined && (typeof body.title !== 'string' || body.title === '')) throw wrong("'title' is a text.")
    return {
      title: typeof body.title === 'string' ? body.title : content.title, about: typeof body.description === 'string' ? body.description : content.about, layout: body.canvasLayout === undefined ? content.layout : layoutFrom(body.canvasLayout),
      titleArea: isRecord(body.titleArea) ? body.titleArea : content.titleArea, news: body.promotionKind === undefined ? content.news : body.promotionKind === 'newsPost', comments: typeof body.showComments === 'boolean' ? body.showComments : content.comments,
    }
  }
  function free(page: Page, person: Person | null): void {
    if (page.isOut && page.out?.key !== person?.key) throw failure(423, 'resourceLocked', 'The resource you are attempting to access is locked.')
  }
  function changed(page: Page, person: Person | null, content: Content): void {
    page.now = content
    page.changes++
    page.version = [page.version[0], page.version[1] + 1]
    page.modified = nowText()
    page.modifiedBy = person
  }
  function published(page: Page): void {
    page.shown = page.now
    page.version = [page.version[0] + 1, 0]
    page.isOut = false
    page.out = null
    page.changes++
  }
  const EMPTY: Content = { title: '', about: '', layout: { horizontalSections: [], verticalSection: null }, titleArea: {}, news: false, comments: true }
  function add(site: Site, name: string, language: string | null, content: Content, person: Person | null): Page {
    const at = nowText()
    const made: Page = { id: randomUUID(), site, name, language, now: content, shown: null, version: [0, 1], changes: 1, created: at, createdBy: person, modified: at, modifiedBy: person, out: person, isOut: true }
    pages.push(made)
    return made
  }

  function pageIn(c: GraphCall, need: 'read' | 'write'): Page {
    const site = files.site(c, need)
    const found = pages.find(p => p.site === site && p.id === c.at.page!.toLowerCase())
    if (!found || !maySee(found, c.person)) throw failure(404, 'itemNotFound', 'The specified page was not found.')
    return found
  }
  const READ = { person: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  const WRITE = { person: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  const list = (c: GraphCall) => {
    const site = files.site(c, 'read')
    return base.list(c, pages.filter(p => p.site === site && maySee(p, c.person)).map(p => shown(p, c)), { usual: 100, context: 'pages' })
  }
  const one = (c: GraphCall) => base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#sites('${encodeURIComponent(c.at.site!)}')/pages/microsoft.graph.sitePage/$entity`, ...shown(pageIn(c, 'read'), c) })

  return {
    speaks: 'files',
    limit: c => files.pay(c.call.method === 'GET' && c.at.page !== undefined ? 1 : 2),
    of: site => pages.filter(p => p.site === site),
    at: path => pages.find(p => pathOf(p).toLowerCase() === path.toLowerCase()),
    pathOf, maySee,
    unpublish(page, person) {
      page.shown = null
      page.version = [page.version[0], 1]
      page.changes++
      page.modified = nowText()
      page.modifiedBy = person
    },
    textOf: page => JSON.stringify(page.now.layout).replace(/<[^>]*>/g, ' '),
    routes: [
      { on: 'GET /sites/{site}/pages', ...READ, run: list },
      { on: 'GET /sites/{site}/pages/microsoft.graph.sitePage', ...READ, run: list },
      { on: 'POST /sites/{site}/pages', ...WRITE, run(c) {
        const site = files.site(c, 'write')
        const { name } = c.body
        if (typeof name !== 'string' || !/^[^"*:<>?/\\|#%]+\.aspx$/i.test(name)) throw wrong("'name' is required and ends with .aspx.")
        const content = write(EMPTY, c.body)
        if (content.title === '') throw wrong("'title' is required.")
        if (pages.some(p => p.site === site && p.language === null && p.name.toLowerCase() === name.toLowerCase())) throw failure(409, 'nameAlreadyExists', 'A page with this name exists already.')
        return { status: 201, body: shown(add(site, name, null, content, c.person), c) }
      } },
      { on: 'GET /sites/{site}/pages/{page}', ...READ, run: one },
      { on: 'GET /sites/{site}/pages/{page}/microsoft.graph.sitePage', ...READ, run: one },
      { on: 'PATCH /sites/{site}/pages/{page}/microsoft.graph.sitePage', ...WRITE, run(c) {
        const page = pageIn(c, 'write')
        free(page, c.person)
        changed(page, c.person, write(page.now, c.body))
        return { status: 200, body: shown(page, c) }
      } },
      { on: 'POST /sites/{site}/pages/{page}/microsoft.graph.sitePage/publish', person: [...WRITE.person, 'Files.ReadWrite', 'Files.ReadWrite.All'], app: [...WRITE.app, 'Files.ReadWrite.All'], run(c) {
        const page = pageIn(c, 'write')
        free(page, c.person)
        published(page)
        return { status: 204 }
      } },
      { on: 'DELETE /sites/{site}/pages/{page}', ...WRITE, run(c) {
        const page = pageIn(c, 'write')
        free(page, c.person)
        pages = pages.filter(p => p !== page)
        files.throwAway(page.site, {
          name: page.name, title: page.now.title, folder: pathOf(page).slice(1).split('/').slice(0, -1).join('/'), type: 1, size: JSON.stringify(page.now).length, by: c.person,
          back() {
            if (pages.some(p => pathOf(p).toLowerCase() === pathOf(page).toLowerCase())) return `A file or folder with the name ${page.name} already exists.`
            pages.push(page)
            return null
          },
        })
        return { status: 204 }
      } },
    ],
    commands: {
      page: {
        takes: '`{ site: "Finance", name: "Limits.aspx", title?, html?: "<p>…</p>", parts?: [web parts], by?: "adam", language?: "de", published?: true, out?: true, id? }` a person writes a page, or changes the one with this id; `out`: they still work on it',
        run(input) {
          onlyFields(input, 'site', 'name', 'title', 'html', 'parts', 'by', 'language', 'published', 'out', 'id')
          const person = personOf(input.by ?? 'olivia')
          const site = files.sites().find(s => s.name === input.site || s.key === input.site)
          const there = input.id === undefined ? undefined : pages.find(p => p.id === input.id)
          if (!there && !site) throw new BadCommand(`there is no site ${JSON.stringify(input.site)}`)
          const before = there?.now ?? { ...EMPTY, title: textIn(input, 'title', 'A page') }
          const parts = [...(typeof input.html === 'string' ? [{ '@odata.type': '#microsoft.graph.textWebPart', id: randomUUID(), innerHtml: input.html }] : []), ...(Array.isArray(input.parts) ? input.parts.map(part => ({ id: randomUUID(), ...(part as Json) })) : [])]
          const content: Content = { ...before, title: textIn(input, 'title', before.title), ...(parts.length > 0 ? { layout: { horizontalSections: [{ layout: 'oneColumn', id: '1', emphasis: 'none', columns: [{ id: '1', width: 12, webparts: parts }] }], verticalSection: null } } : {}) }
          const page = there ?? add(site!, textIn(input, 'name'), typeof input.language === 'string' ? input.language : null, content, person)
          if (there) changed(page, person, content)
          page.isOut = input.out === true
          page.out = page.isOut ? person : null
          if (input.published === true) published(page)
          return { id: page.id, address: `https://${FILE_HOSTS[1]}${encodeURI(pathOf(page))}`, version: page.version.join('.') }
        },
      },
    },
    state: () => ({ pages: pages.map(p => ({ site: p.site.name, id: p.id, path: pathOf(p), title: p.now.title, version: p.version.join('.'), everybody_sees: p.shown?.title ?? null, by: p.modifiedBy?.key ?? 'app', layout: p.now.layout })) }),
    reset() {
      pages = []
    },
  }
}

export const PAGES_FOLLOWS: readonly string[] = ['resources/sitepage', 'sitepage-create', 'sitepage-list', 'sitepage-get', 'sitepage-update', 'sitepage-publish', 'basesitepage-delete', 'resources/standardwebpart', 'resources/textwebpart'].map(page => `${DOCS}/api/${page}`)
export const PAGES_REFUSALS: readonly Refusal[] = [
  { what: 'A page without `@odata.type`, a name with .aspx or a title, or a web part that Graph cannot write', answer: '400 invalidRequest', document: `${DOCS}/api/sitepage-create` },
  { what: 'A page with a name that is there already', answer: '409 nameAlreadyExists', document: `${DOCS}/api/sitepage-create` },
  { what: 'A page that somebody else has checked out', answer: '423 resourceLocked', document: `${DOCS}/errors` },
  { what: 'A page that was never published, for somebody who only reads in the site', answer: '404 itemNotFound', document: `${DOCS}/api/resources/publicationfacet` },
]
