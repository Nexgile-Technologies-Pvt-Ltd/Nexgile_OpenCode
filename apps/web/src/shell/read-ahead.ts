/**
 * What a project's page asks for first, asked for while its code is still on the way (SHL-6).
 *
 * The page of a spec needs three answers one after the other: the project of the key in the address, the spec of that
 * project, the document of that spec. Each waited for the code of the area and then for the one before it, so on a
 * slow line the text came four round trips after the page. The address and the session name all three. So the route
 * table asks for them as it fetches the area's code (`shell/routes.tsx`), and the page takes what is there. Every other
 * page of a project begins with the project alone, also when it is opened from another page (`components/lazy-page.tsx`).
 * With the document goes the ticket of its live connection, which brings the text (`collab-ticket.ts`). The list of work
 * items reads the phases next and then what each of them counts, both by the project alone: they follow the project here.
 *
 * - An answer is taken once and is at most `KEPT_MS` old (counts `COUNTS_KEPT_MS`): whoever asks again (Retry, an event, coming back to the page)
 *   asks the server.
 * - A failure is forgotten. The page then asks by itself, and says what is wrong as it always does.
 * - Only for a member at the current organisation: the page of a guest, of another organisation and of a suspended one
 *   comes after answers of its own (`OrgRoute.tsx`).
 */
import type { PlatformClient, Spec, SpecDocument, SpecProjectDetail, WorkItemGroups, WorkItemPhases } from '@nexgile/platform-client'
import { askTicketSoon, forgetTickets } from './collab-ticket'
import { platform } from './platform'
import { sessionStore, type SessionSnapshot } from './session'

/** An answer older than this is not shown any more. */
export const KEPT_MS = 30_000
/** The same for what counts work items: somebody may finish one before the page is there to hear of it. */
export const COUNTS_KEPT_MS = 3_000

export interface Answers {
  /** `<orgId>:<KEY>` */
  project: SpecProjectDetail
  /** `<projectId>:<slug>` */
  spec: Spec
  /** `<documentId>` */
  document: SpecDocument
  /** `<projectId>` */
  phases: WorkItemPhases
  /** `<projectId>`: the counts of the list By phase without a filter */
  phaseGroups: WorkItemGroups
}

type Kind = keyof Answers
const keptFor = (kind: Kind): number => (kind === 'phases' || kind === 'phaseGroups' ? COUNTS_KEPT_MS : KEPT_MS)
type Kept = { answer: Promise<unknown>; value?: unknown; at: number }
type Client = Pick<PlatformClient, 'call'>

export class ReadAhead {
  private readonly kept = new Map<string, Kept>()
  /** The address that the answers were asked for. */
  private address = ''
  /** What its page asks for by itself, since it was not asked for when the page was there. */
  private readonly missed = new Set<string>()

  constructor(private readonly client: () => Client, private readonly now: () => number = Date.now, private readonly askTicket: (orgId: string, documentId: string) => void = () => undefined) {}

  private ask<K extends Kind>(kind: K, id: string, read: () => Promise<Answers[K]>): Promise<Answers[K]> {
    const key = `${kind}:${id}`
    const kept: Kept = { answer: read(), at: this.now() }
    this.kept.set(key, kept)
    kept.answer.then(
      (value) => { kept.value = value },
      () => { if (this.kept.get(key) === kept) this.kept.delete(key) },
    )
    return kept.answer as Promise<Answers[K]>
  }

  private find(kind: Kind, id: string): Kept | undefined {
    const kept = this.kept.get(`${kind}:${id}`)
    return kept && this.now() - kept.at <= keptFor(kind) ? kept : undefined
  }

  /** The answer when it is there already, for what a page draws first. It stays until it is taken. */
  look<K extends Kind>(kind: K, id: string): Answers[K] | undefined {
    return this.find(kind, id)?.value as Answers[K] | undefined
  }

  /** When the server was asked for the answer that `look` finds. */
  askedAt(kind: Kind, id: string): number | undefined {
    const kept = this.find(kind, id)
    return kept?.value === undefined ? undefined : kept.at
  }

  /** The answer, or the one that is on the way, for the one who asks first; null when the page has to ask by itself. */
  take<K extends Kind>(kind: K, id: string): Promise<Answers[K] | null> | null {
    const kept = this.find(kind, id)
    this.kept.delete(`${kind}:${id}`)
    if (!kept) this.missed.add(`${kind}:${id}`)
    return kept ? (kept.answer as Promise<Answers[K]>).catch(() => null) : null
  }

  forget(): void {
    this.kept.clear()
  }

  private askProject(orgId: string, key: string): Promise<SpecProjectDetail> {
    return this.ask('project', `${orgId}:${key}`, () => this.client().call('specs.projects.getByKey', { params: { orgId, key } }))
  }

  /** Another page begins. */
  private at(address: string): void {
    this.address = address
    this.missed.clear()
  }

  /** The project, and for the list of its work items what that reads before its rows. The page itself says what went wrong with one of them. */
  private async askPage(orgId: string, key: string, isList: boolean): Promise<SpecProjectDetail> {
    const list = isList ? import('../specs/views/list-ahead') : null
    list?.catch(() => undefined)
    const project = await this.askProject(orgId, key)
    if (!list) return project
    const questions = (await list).listQuestions(this.client(), orgId, project.id)
    for (const kind of ['phases', 'phaseGroups'] as const) if (!this.missed.has(`${kind}:${project.id}`)) this.ask(kind, project.id, questions[kind] as () => Promise<never>).catch(() => undefined)
    return project
  }

  /** A page of a project is opened from another page: its project is asked for while its code is still on the way. */
  async open(path: string, session: SessionSnapshot, search = ''): Promise<void> {
    const at = projectAddress(path)
    const orgId = at && ownOrg(at.org, session)
    if (!at || !orgId) return
    // React begins the page anew once its code is there: what was asked for it, and not taken yet, is for that very page
    if (this.address === path + search && this.find('project', `${orgId}:${at.project}`)) return
    this.at(path + search)
    try {
      await this.askPage(orgId, at.project, isWorkList(path, search))
    } catch {
      // the page asks by itself, and says what is wrong
    }
  }

  /** Asks for what the page at `path` needs. Resolves when all of it was asked for, whatever the answers. */
  async start(path: string, session: SessionSnapshot, search = ''): Promise<void> {
    const at = projectAddress(path)
    const orgId = at && ownOrg(at.org, session)
    if (!at || !orgId) return
    this.at(path + search)
    try {
      const project = await this.askPage(orgId, at.project, isWorkList(path, search))
      const slug = at.spec
      if (slug === null) return
      const spec = await this.ask('spec', `${project.id}:${slug}`, () => this.client().call('specs.specs.getBySlug', { params: { orgId, projectId: project.id, slug } }))
      const documentId = spec.documents.find(item => item.kind === at.document)?.id
      if (!documentId) return
      void this.ask('document', documentId, () => this.client().call('specs.document.get', { params: { orgId, documentId } }))
      this.askTicket(orgId, documentId)
    } catch {
      // the page asks again and says what is wrong
    }
  }
}

/** The organisation of an address when it is the current one of a member. */
export function ownMembership(slug: string, { state, session }: SessionSnapshot) {
  const org = state === 'signed-in' ? session?.memberships.find(item => item.slug === slug) : undefined
  return org && org.suspended !== true && session?.currentOrgId === org.orgId ? org : null
}
const ownOrg = (slug: string, session: SessionSnapshot): string | null => ownMembership(slug, session)?.orgId ?? null

/**
 * The parts of the address of a project's page (`/o/<org>/specs/<KEY>…`), with `spec` for a spec's page
 * (`…/s/<spec>/<document>`); null for any other. Only a key in capitals, as links have it: `/o/<org>/specs/search` is no project.
 */
export function projectAddress(path: string): { org: string; project: string; spec: string | null; document: string | null } | null {
  const parts = /^\/o\/([^/]+)\/specs\/([A-Z][A-Z0-9]{1,9})(?:\/(?:s\/([^/]+)(?:\/([^/]+))?\/?$)?|$)/.exec(path)
  if (!parts) return null
  try {
    return { org: decodeURIComponent(parts[1]!), project: parts[2]!, spec: parts[3] === undefined ? null : decodeURIComponent(parts[3]), document: parts[4] ?? null }
  } catch {
    // an address that is cut in the middle of a letter
    return null
  }
}

/** The list of a project's work items as its link opens it, By phase: with anything after the `?` it may read something else. */
const isWorkList = (path: string, search: string): boolean => search === '' && /\/items\/?$/.test(path)

// The session's module reaches this one through the route table: both of its things are named when they are used, not here
const readAhead = new ReadAhead(() => platform, Date.now, (orgId, documentId) => askTicketSoon(orgId, documentId))
let isWatching = false

/** Signing out (or a 401) forgets what was read for the person. */
function watchSession(): void {
  if (!isWatching) sessionStore.subscribe(() => {
    if (sessionStore.snapshot().state === 'signed-in') return
    readAhead.forget()
    forgetTickets()
  })
  isWatching = true
}

/** Asks for what the page at `path` needs, for the person of the tab. */
export function startReadAhead(path: string): void {
  watchSession()
  void readAhead.start(path, sessionStore.snapshot(), window.location.search)
}

/** Asks for what the page at the address begins with: it is opened inside the app. */
export function openReadAhead(): void {
  watchSession()
  void readAhead.open(window.location.pathname, sessionStore.snapshot(), window.location.search)
}

/** The answer that is there already, for the first draw of a page (never for the client of a test). */
export const lookAhead = <K extends Kind>(client: Client, kind: K, id: string): Answers[K] | undefined => (client === platform ? readAhead.look(kind, id) : undefined)

/** When the server was asked for the answer that `lookAhead` finds: what came since then, the page has to hear. */
export const aheadAskedAt = (client: Client, kind: Kind, id: string): number | undefined => (client === platform ? readAhead.askedAt(kind, id) : undefined)

/** The answer that was asked for ahead, or null: the page asks by itself. */
export const takeAhead = <K extends Kind>(client: Client, kind: K, id: string): Promise<Answers[K] | null> | null => (client === platform ? readAhead.take(kind, id) : null)

/** The answer that was asked for ahead, else what `read` answers. */
export async function aheadOr<K extends Kind>(client: Client, kind: K, id: string, read: () => Promise<Answers[K]>): Promise<Answers[K]> {
  const early = takeAhead(client, kind, id)
  const ahead = early && (await early)
  return ahead ?? await read()
}
