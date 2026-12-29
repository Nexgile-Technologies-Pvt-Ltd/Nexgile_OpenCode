/**
 * What a project's page asks for first, asked for while its code is still on the way (SHL-6).
 *
 * The page of a spec needs three answers one after the other: the project of the key in the address, the spec of that
 * project, the document of that spec. Each waited for the code of the area and then for the one before it, so on a
 * slow line the text came four round trips after the page. The address and the session name all three. So the route
 * table asks for them as it fetches the area's code (`shell/routes.tsx`), and the page takes what is there. Every other
 * page of a project begins with the project alone. With the document goes the ticket of its live connection, which
 * brings the text (`collab-ticket.ts`).
 *
 * - An answer is taken once and is at most `KEPT_MS` old: whoever asks again (Retry, an event, coming back to the page)
 *   asks the server.
 * - A failure is forgotten. The page then asks by itself, and says what is wrong as it always does.
 * - Only for a member at the current organisation: the page of a guest, of another organisation and of a suspended one
 *   comes after answers of its own (`OrgRoute.tsx`).
 */
import type { PlatformClient, Spec, SpecDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { askTicketSoon, forgetTickets } from './collab-ticket'
import { platform } from './platform'
import { sessionStore, type SessionSnapshot } from './session'

/** The page of a document once its code is there: the area then draws it at once (`lazy-page.tsx`). */
export const documentPage: { there: typeof import('../specs/editor/SpecPage') | null } = { there: null }

/** An answer older than this is not shown any more. */
export const KEPT_MS = 30_000

export interface Answers {
  /** `<orgId>:<KEY>` */
  project: SpecProjectDetail
  /** `<projectId>:<slug>` */
  spec: Spec
  /** `<documentId>` */
  document: SpecDocument
}

type Kind = keyof Answers
type Kept = { answer: Promise<unknown>; value?: unknown; at: number }
type Client = Pick<PlatformClient, 'call'>

export class ReadAhead {
  private readonly kept = new Map<string, Kept>()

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
    return kept && this.now() - kept.at <= KEPT_MS ? kept : undefined
  }

  /** The answer when it is there already, for what a page draws first. It stays until it is taken. */
  look<K extends Kind>(kind: K, id: string): Answers[K] | undefined {
    return this.find(kind, id)?.value as Answers[K] | undefined
  }

  /** The answer, or the one that is on the way, for the one who asks first; null when the page has to ask by itself. */
  take<K extends Kind>(kind: K, id: string): Promise<Answers[K] | null> | null {
    const kept = this.find(kind, id)
    this.kept.delete(`${kind}:${id}`)
    return kept ? (kept.answer as Promise<Answers[K]>).catch(() => null) : null
  }

  forget(): void {
    this.kept.clear()
  }

  /** Asks for what the page at `path` needs. Resolves when all of it was asked for, whatever the answers. */
  async start(path: string, { state, session }: SessionSnapshot): Promise<void> {
    const at = projectAddress(path)
    const org = state === 'signed-in' && at ? session?.memberships.find(item => item.slug === at.org) : undefined
    if (!at || !org || org.suspended === true || session?.currentOrgId !== org.orgId) return
    const { orgId } = org
    try {
      const project = await this.ask('project', `${orgId}:${at.project}`, () => this.client().call('specs.projects.getByKey', { params: { orgId, key: at.project } }))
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

// The session's module reaches this one through the route table: both of its things are named when they are used, not here
const readAhead = new ReadAhead(() => platform, Date.now, (orgId, documentId) => askTicketSoon(orgId, documentId))
let isWatching = false

/** Asks for what the page at `path` needs, for the person of the tab. */
export function startReadAhead(path: string): void {
  // Signing out (or a 401) forgets what was read for the person
  if (!isWatching) sessionStore.subscribe(() => {
    if (sessionStore.snapshot().state === 'signed-in') return
    readAhead.forget()
    forgetTickets()
  })
  isWatching = true
  void readAhead.start(path, sessionStore.snapshot())
}

/** The answer that is there already, for the first draw of a page (never for the client of a test). */
export const lookAhead = <K extends Kind>(client: Client, kind: K, id: string): Answers[K] | undefined => (client === platform ? readAhead.look(kind, id) : undefined)

/** The answer that was asked for ahead, else what `read` answers. */
export async function aheadOr<K extends Kind>(client: Client, kind: K, id: string, read: () => Promise<Answers[K]>): Promise<Answers[K]> {
  const ahead = client === platform ? await readAhead.take(kind, id) : null
  return ahead ?? await read()
}
