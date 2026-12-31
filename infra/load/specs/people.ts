/**
 * The people of the walk (WLK-4), each with a role of their own: they open pages, read for some seconds, search, comment, move
 * features, change work items, write in one document with others, and ask the agent. What each one wrote stands in a list, so
 * that afterwards nothing of it may be missing or there twice.
 */
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { isEventAbout, subscribeProjectEvents, type ProjectEvent } from '@nexgile/spec-editor/collab/events'
import type * as Y from 'yjs'
import { connectClient, ownText, until, type Client, type CollabStack, type StackPerson } from '../../../apps/platform-api/scripts/collab-harness.ts'
import { LARGE_PRODUCT_SEARCHES } from '../../../apps/platform-api/test/helpers/large-product-pages.ts'
import { authHeaders } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { lookSoon } from '../../../apps/web/src/specs/hooks/looks-in-a-row.ts'
import { pickWeighted } from '../driver/pace.ts'
import { eventSourceOf } from './event-source.ts'
import type { Book, Side } from './measure.ts'
import { aboutOf, filled, isSum, weightOf, type Places, type RecordedPage, type RecordedRequest } from './pages.ts'
import type { Product } from './product.ts'

/** So many routes at once when somebody looks around. */
const AT_ONCE = 6
/** As the web app's client: a page that did not come is asked for twice more, and a new thing with its key. */
const TRIES = 3
const REQUEST_MS = 30_000
/** One page in ten comes in a new tab, from a link in a mail or a bookmark; to the others people go inside the app. */
const NEW_TAB = 0.1
/** What an answer may take: the scripted agent needs about ten seconds. */
const ANSWER_MS = 120_000
/** So long somebody looks at what they wrote before they go to another page. */
const READ_AGAIN_MS = 3_000

export type Act = 'read' | 'search' | 'comment' | 'item' | 'move' | 'write' | 'ask'
/** Of a hundred things that somebody does. */
const ACTS: Readonly<Record<'owner' | 'admin' | 'editor' | 'viewer', Record<Act, number>>> = {
  owner: { read: 66, search: 10, comment: 8, item: 6, move: 3, write: 3, ask: 4 },
  admin: { read: 66, search: 10, comment: 8, item: 6, move: 3, write: 3, ask: 4 },
  editor: { read: 62, search: 10, comment: 9, item: 8, move: 2, write: 5, ask: 4 },
  viewer: { read: 85, search: 15, comment: 0, item: 0, move: 0, write: 0, ask: 0 },
}

export type WalkRole = keyof typeof ACTS

/** Something that somebody wrote, under words that stand nowhere else. */
export interface Written {
  kind: 'comment' | 'item' | 'question'
  mark: string
  /** The answer said that it is kept. Without one it may be there or not, but never twice. */
  isKept: boolean
}
/** What somebody typed into a document, and whether all of it was taken. */
export interface Typed {
  documentId: string
  text: string
  isKept: boolean
  /** When the last letter was taken, or nobody waited any longer. */
  takenAt: Date
}

export class Ledger {
  readonly written: Written[] = []
  readonly typed: Typed[] = []
  readonly answersMs: number[] = []
  readonly unanswered: string[] = []
  private n = 0
  mark(who: string): string {
    return `walk-${who}-${(++this.n).toString(36)}`
  }
}

export interface Answered<T = unknown> {
  status: number
  body: T
}

export interface WalkerInput {
  person: StackPerson
  role: WalkRole
  side: Side
  name: string
  product: Product
  pages: readonly RecordedPage[]
  /** The address of platform-api and the origin of the web app. */
  address: string
  origin: string
  book: Book
  ledger: Ledger
  random: () => number
  /** The address that the person's requests come from. */
  ip: string
  /** How long somebody reads before the next thing, in milliseconds. */
  readMs: readonly [least: number, most: number]
}

/** Which address belongs to a route that a program names, with the ids of the product. */
export const addressOf = (route: keyof typeof ROUTES, params: Record<string, string>): string => ROUTES[route].path.replace(/:([a-zA-Z]+)/g, (_, name: string) => {
  const value = params[name]
  if (value === undefined) throw new Error(`${route} needs ${name}`)
  return encodeURIComponent(value)
})

/** Every place of an address, for these things of a product. */
export function placesIn(product: Product, of: { me: string; feature: string; design: string; specAt: number; item: { key: string; id: string }; file: string; chat: string }): Places {
  const spec = product.specIds[of.specAt]!
  return {
    org: product.orgId, project: product.projectId, key: product.key, me: of.me,
    feature: of.feature, featureName: product.nameOf.get(of.feature)!, design: of.design, designName: product.nameOf.get(of.design)!,
    spec, specSlug: product.nameOf.get(spec)!, specDocument: product.specDocumentIds[of.specAt]!,
    item: of.item.key, itemId: of.item.id, file: of.file, chat: of.chat,
  }
}

/** Nobody turns away from a page of the walk, and no computer sleeps. */
const ALWAYS_SEEN = { visibility: { hidden: () => false, onChange: () => () => {} }, downloads: { onStart: () => () => {} }, comesBack: () => () => {} }

export class Walker {
  /** The page that is open, with the things that it shows. */
  private shown: { page: RecordedPage; places: Places } | null = null
  /** The document of the page, open to write in it. */
  private document: { id: string; client: Client } | null = null
  /** Routes that this role may not use: a page leaves them out from then on, as the browser of such a person does. */
  readonly notMine = new Set<string>()

  constructor(private readonly input: WalkerInput) {}

  get name(): string {
    return this.input.name
  }

  get role(): WalkRole {
    return this.input.role
  }

  /** What signs this person in; nobody else may ever read it. */
  get secrets(): string[] {
    const { cookie, csrfToken } = this.input.person
    return [...cookie.split('; ').map((one) => one.slice(one.indexOf('=') + 1)), csrfToken]
  }

  get mayWrite(): boolean {
    return this.input.role !== 'viewer'
  }

  get userId(): string {
    return this.input.person.userId
  }

  private readonly pick = <T>(all: readonly T[]): T => all[Math.floor(this.input.random() * all.length)]!

  /**
   * One request with the tries of the web app. `expected`: answers that are right besides those below 400. `isUnread`: all of the
   * answer is waited for, but nobody reads it: forty browsers do that on forty machines, not on this one.
   */
  async ask<T = any>(route: string, method: string, path: string, options: { body?: unknown; expected?: readonly number[]; isUnread?: boolean; side?: Side } = {}): Promise<Answered<T> | null> {
    const { person, address, origin, book, ip } = this.input
    const { body, expected = [], isUnread = false, side = this.input.side } = options
    const key = method === 'POST' && (ROUTES as Record<string, AnyRouteDef | undefined>)[route]?.idempotency === 'supported' ? Bun.randomUUIDv7() : null
    const tries = method === 'GET' || key ? TRIES : 1
    for (let n = 1; ; n++) {
      const from = performance.now()
      let answer: Answered<T> | null = null
      let problem: string | null = null
      try {
        const got = await fetch(`${address}${path}`, {
          method,
          headers: { ...authHeaders(person, origin), 'x-forwarded-for': ip, ...(key ? { 'idempotency-key': key } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(REQUEST_MS),
        })
        const isRead = !isUnread || got.status >= 400
        const text = isRead && got.headers.get('content-type')?.includes('json') ? await got.json() : await got.arrayBuffer().then((bytes) => bytes.byteLength)
        answer = { status: got.status, body: text as T }
        if (got.status >= 400 && !expected.includes(got.status)) problem = `${got.status} ${(text as { error?: { reason?: string; code?: string } }).error?.reason ?? (text as { error?: { code?: string } }).error?.code ?? ''}`.trim()
      } catch (error) {
        problem = error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 120) : 'no answer'
      }
      book.asked(side, route, from, problem)
      const mayTryAgain = answer === null || [502, 503, 504].includes(answer.status)
      if (!problem || !mayTryAgain || n >= tries) return answer
      await Bun.sleep(n === 1 ? 200 : 1_000)
    }
  }

  /** The things that a page is opened for; the same feature stands in the whole page. */
  places(chosen: { feature?: string } = {}): Places {
    const { product, person } = this.input
    const at = Math.floor(this.input.random() * product.specIds.length)
    return placesIn(product, {
      me: person.userId, feature: chosen.feature ?? this.pick(product.featureIds), design: this.pick(product.designIds), specAt: at,
      item: this.pick(product.items), file: this.pick(product.fileIds), chat: this.pick(product.chatIds.get(person.userId) ?? ['none']),
    })
  }

  /** Opens a page as the browser does, each request after the one that it waited for: in a new tab, or from the page before. Answers whether all of it came. */
  async open(page: RecordedPage, chosen: { feature?: string } = {}, side: Side = this.input.side): Promise<boolean> {
    const places = this.places(chosen)
    const from = performance.now()
    let isWhole = true
    const isNewTab = this.shown === null || this.input.random() < NEW_TAB
    // the page before is gone, and asks for nothing any more
    this.shown = null
    const requests = isNewTab ? page.requests : page.inside
    const ended: Array<Promise<void>> = []
    for (const one of requests) {
      const before = one.after === null ? null : ended[one.after]
      ended.push((async () => {
        await before
        if (!(await this.askFor(one, places, side))) isWhole = false
      })())
    }
    await Promise.all(ended)
    this.input.book.opened(side, page.name, from, isWhole)
    this.shown = { page, places }
    this.hold(page.document === null ? null : places[page.document])
    return isWhole
  }

  /** What an open page does all the time: it hears of each change in the project, and asks again for what it shows. Answers how to end it. */
  private listen(): () => void {
    const { product: { orgId, projectId }, person, origin, address, ip } = this.input
    // one connection for all that the page shows, as in the browser: `subscribeProjectEvents` shares it
    const EventSource = eventSourceOf({ ...authHeaders(person, origin), 'x-forwarded-for': ip })
    const isAbout = (event: ProjectEvent) => {
      const about = this.shown && aboutOf(this.shown.page, this.shown.places)
      return !about || isEventAbout(event, about)
    }
    const ends = [false, true].map((forSums) => {
      let isLooking = false
      const looks = lookSoon(() => {
        // one that comes while the last one goes on looks after it
        if (isLooking) return looks.soon()
        isLooking = true
        void this.lookAgain(forSums).finally(() => {
          isLooking = false
        })
      })
      let wasDropped = false
      const stream = subscribeProjectEvents(orgId, projectId, looks.soon, {
        ...ALWAYS_SEEN, baseUrl: address, EventSource, random: this.input.random, isAbout: forSums ? () => false : isAbout,
        onStatus: (status) => {
          if (status === 'reconnecting') wasDropped = true
          else if (status === 'open' && wasDropped) {
            wasDropped = false
            looks.soon()
          }
        },
      })
      return () => {
        looks.stop()
        stream.close()
      }
    })
    return () => {
      for (const end of ends) end()
      this.hold(null)
    }
  }

  private async lookAgain(forSums: boolean): Promise<void> {
    if (!this.shown) return
    const { page, places } = this.shown
    await Promise.all(page.again.filter(({ route }) => isSum(page, route) === forSums).map((one) => this.askFor(one, places)))
  }

  /** The editor of a page keeps its document open, also for somebody who only reads. */
  private hold(documentId: string | null): void {
    if (this.document?.id === documentId) return
    this.document?.client.provider.destroy()
    this.document = documentId === null ? null : { id: documentId, client: connectClient(this.stack(), this.input.person, { id: documentId, kind: 'feature' as never }) }
  }

  /** What a page holds its documents open with. */
  private stack(): CollabStack {
    const { origin, address, product } = this.input
    const stack: Pick<CollabStack, 'ticket' | 'origin'> = {
      origin,
      ticket: async (_, id) => {
        const answer = await this.ask<any>('specs.collab.ticket', 'POST', `/api/v1/orgs/${product.orgId}/documents/${id}/collab-ticket`)
        if (answer?.status !== 201) throw Object.assign(new Error(`ticket request answered ${answer?.status ?? 'nothing'}`), { status: answer?.status ?? 503 })
        return { ...answer.body, url: String(answer.body.url).replace(/^wss?:\/\/[^/]+/, address.replace(/^http/, 'ws')) }
      },
    }
    return stack as CollabStack
  }

  /** One question of a page. Answers whether it came; what is not for this role is left out, and that is right. */
  private async askFor({ route, path }: RecordedRequest, places: Places, side?: Side): Promise<boolean> {
    if (this.notMine.has(route)) return true
    const answer = await this.ask(route, 'GET', filled(path, places), { isUnread: true, side })
    return answer !== null && answer.status < 400
  }

  /** Opens every page once and learns which routes are not for this role. Answers what else was refused. */
  async lookAround(): Promise<string[]> {
    const strange: string[] = []
    const places = this.places()
    const all = new Map(this.input.pages.flatMap((page) => page.requests).map((one) => [one.route, one]))
    const left = [...all.values()]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let one = left.shift(); one; one = left.shift()) {
        const answer = await this.ask(one.route, 'GET', filled(one.path, places), { expected: [403, 404, 409] })
        if (answer?.status === 403 && this.input.role !== 'owner') this.notMine.add(one.route)
        else if (!answer || answer.status >= 400) {
          this.notMine.add(one.route)
          strange.push(`${this.name}: ${one.route} answered ${answer?.status ?? 'nothing'}`)
        }
      }
    }))
    if (this.notMine.size > all.size / 2) throw new Error(`${this.name} (${this.input.role}) is refused at ${this.notMine.size} of ${all.size} routes: that is no role, something else is wrong.`)
    return strange
  }

  async act(): Promise<void> {
    const { product, pages, role, ledger } = this.input
    const { orgId, projectId } = product
    switch (pickWeighted(ACTS[role], this.input.random())) {
      case 'read': {
        const names = Object.fromEntries(pages.map((page) => [page.name, weightOf(page)]))
        const name = pickWeighted(names, this.input.random())
        await this.open(pages.find((page) => page.name === name)!)
        return
      }
      case 'search': {
        const words = this.pick(LARGE_PRODUCT_SEARCHES)
        await this.ask('specs.search.query', 'GET', `${addressOf('specs.search.query', { orgId })}?${new URLSearchParams({ q: `project:${product.key} ${words}`, partly: 'true' })}`)
        return
      }
      case 'comment': {
        const mark = ledger.mark(this.name)
        const answer = await this.ask('specs.comments.createThread', 'POST', addressOf('specs.comments.createThread', { orgId, documentId: this.pick(product.featureIds) }), { body: { anchor: { type: 'document' }, body: `Does this hold abroad too? ${mark}` } })
        ledger.written.push({ kind: 'comment', mark, isKept: answer?.status === 201 })
        return
      }
      case 'item': {
        if (this.input.random() < 0.3) {
          const mark = ledger.mark(this.name)
          const answer = await this.ask('specs.workItems.create', 'POST', addressOf('specs.workItems.create', { orgId, projectId }), { body: { title: `Look at the entry ${mark}` } })
          ledger.written.push({ kind: 'item', mark, isKept: answer?.status === 201 })
          return
        }
        const { key } = this.pick(product.items)
        const item = await this.ask<{ version: number }>('specs.workItems.get', 'GET', addressOf('specs.workItems.get', { orgId, key }))
        // somebody else was faster: the second one is told, and that is right
        if (item?.status === 200) await this.ask('specs.workItems.update', 'PATCH', addressOf('specs.workItems.update', { orgId, key }), { body: { version: item.body.version, priority: this.pick(['urgent', 'high', 'medium', 'low']) }, expected: [409] })
        return
      }
      case 'move':
        return this.move()
      case 'write':
        return this.write(this.pick(product.featureIds), 10_000)
      case 'ask':
        return this.question()
    }
  }

  /** Puts a feature beside another one, below the same parent. */
  async move(featureId = this.pick(this.input.product.featureIds), beside = this.pick(this.input.product.featureIds)): Promise<void> {
    const { product, random } = this.input
    if (featureId === beside || product.held.has(featureId)) return
    const parentId = product.parentOf.get(beside) ?? null
    // into itself, or deeper than the tree may be: refused, and nothing is changed
    await this.ask('specs.features.move', 'PATCH', addressOf('specs.features.move', { orgId: product.orgId, documentId: featureId }), { body: { parentId, [random() < 0.5 ? 'before' : 'after']: beside }, expected: [400, 409, 422] })
  }

  /** Puts a feature below another one, at the end. */
  async moveBelow(featureId: string, parentId: string): Promise<boolean> {
    const answer = await this.ask('specs.features.move', 'PATCH', addressOf('specs.features.move', { orgId: this.input.product.orgId, documentId: featureId }), { body: { parentId } })
    return answer?.status === 200
  }

  /** Writes a line into a document, letter by letter, while others may write there too. */
  async write(documentId: string, ms: number): Promise<void> {
    const { person, ledger, book, side } = this.input
    const prefix = `${ledger.mark(this.name)} `
    const from = performance.now()
    let editor: Client | null = null
    try {
      editor = connectClient(this.stack(), person, { id: documentId, kind: 'feature' as never })
      const { provider } = editor
      await until(() => provider.status() === 'synced', 'the document', 60_000)
      book.asked(side, 'writing: open the document', from, null)
      const text: Y.XmlText = ownText(provider.doc(), prefix)
      const end = performance.now() + ms
      let typed = prefix
      while (performance.now() < end) {
        const letter = 'abcdefghij'[typed.length % 10]!
        text.insert(text.length, letter)
        typed += letter
        await Bun.sleep(200)
      }
      const isTaken = () => until(() => provider.status() === 'synced' && provider.pendingUpdates() === 0, 'every letter', 60_000).then(() => true, () => false)
      // somebody reads what they wrote before they leave. A server that ends before it stored the last letters gets them again from the open page;
      // a browser keeps them for the next time as well, this program does not
      const isKept = (await isTaken()) && (await Bun.sleep(READ_AGAIN_MS), await isTaken())
      if (!isKept) book.asked(side, 'writing: every letter is taken', end, 'not taken after a minute')
      ledger.typed.push({ documentId, text: typed, isKept, takenAt: new Date() })
    } catch (error) {
      book.asked(side, 'writing: open the document', from, error instanceof Error ? error.message.slice(0, 120) : 'not opened')
    } finally {
      editor?.provider.destroy()
    }
  }

  /** Asks the agent in a new talk and waits for the answer. */
  async question(): Promise<void> {
    const { product: { orgId, projectId }, ledger, book } = this.input
    const chat = await this.ask<{ chat: { id: string } }>('specs.agentChats.create', 'POST', addressOf('specs.agentChats.create', { orgId, projectId }), { body: {} })
    if (chat?.status !== 201) return
    const chatId = chat.body.chat.id
    const mark = ledger.mark(this.name)
    const from = performance.now()
    const sent = await this.ask<{ answer: { id: string } }>('specs.agentChats.send', 'POST', addressOf('specs.agentChats.send', { orgId, chatId }), { body: { text: `How long is an entry kept? ${mark}` } })
    ledger.written.push({ kind: 'question', mark, isKept: sent?.status === 202 })
    if (sent?.status !== 202) return
    while (performance.now() - from < ANSWER_MS) {
      await Bun.sleep(1_000)
      const now = await this.ask<{ messages: Array<{ id: string; status: string }> }>('specs.agentChats.get', 'GET', addressOf('specs.agentChats.get', { orgId, chatId }))
      const status = now?.body.messages?.find((one) => one.id === sent.body.answer.id)?.status
      if (status === undefined || status === 'streaming') continue
      if (status === 'done') ledger.answersMs.push(performance.now() - from)
      else if (!book.wasAway(from, performance.now())) ledger.unanswered.push(`${mark}: ended as ${status}`)
      return
    }
    if (!book.wasAway(from, performance.now())) ledger.unanswered.push(`${mark}: no answer within ${ANSWER_MS / 1000} s`)
  }

  /** The day of this person, until `isOver`. */
  async live(isOver: () => boolean): Promise<void> {
    const [least, most] = this.input.readMs
    // not everybody comes in at the same second
    await Bun.sleep(this.input.random() * most)
    const leave = this.listen()
    try {
      while (!isOver()) {
        await this.act()
        await Bun.sleep(least + this.input.random() * (most - least))
      }
    } finally {
      leave()
    }
  }
}

/** Somebody of another organisation, who tries the ids of the product on every route of its pages. Anything but 404 (or 403) is a leak, and in lists of one's own things, such as the notifications, anything of the product. */
export async function strangerTries(walker: Walker, input: Pick<WalkerInput, 'pages' | 'book'>, product: Product): Promise<number> {
  const all = new Map(input.pages.flatMap((page) => page.requests).filter((one) => one.path.includes('{org}') || one.path.includes('{feature}')).map((one) => [one.route, one]))
  const places = placesIn(product, { me: walker.userId, feature: product.featureIds[0]!, design: product.designIds[0]!, specAt: 0, item: product.items[0]!, file: product.fileIds[0]!, chat: [...product.chatIds.values()][0]![0]! })
  const ids = new RegExp([product.orgId, product.projectId, product.featureIds[0]!].join('|'))
  for (const one of all.values()) {
    const answer = await walker.ask(one.route, 'GET', filled(one.path, places), { expected: [403, 404] })
    const isOwnList = one.path.startsWith('/api/v1/me/')
    if (answer && answer.status < 400 && !(isOwnList && !ids.test(JSON.stringify(answer.body)))) input.book.leaks.push(`${one.route}: ${answer.status}`)
  }
  return all.size
}
