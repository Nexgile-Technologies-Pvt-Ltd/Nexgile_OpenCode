/**
 * Where the owners of documents say which of them may be used for decisions (KDL-5, docs/agents/knowledge.md). A person looks for a document,
 * reads it as an agent would get it, and approves this version for some days and cases. They read it with their own account, so nobody sees
 * here what they may not read in the document system.
 */
import type { Clock, DocumentPart, FoundDocument, Stops, ToolConnector } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type ApprovedPageRow, type AreaTx, deleteApprovedPage, getArea, getPersonInArea, listApprovedPages, listConnections, listSourceAnswers, type PageName, putApprovedPage, type SourceAnswerRow, type Store } from '../store/index.ts'
import { versionsOf } from './found.ts'
import type { HoldsFor } from './holds.ts'
import type { ApprovedPages } from './pages.ts'

export const ADMINISTRATOR_ROLE = 'administrator'
/** Who may see every approved page. The owners of pages see their own. */
export const SEE_ALL_PAGES: readonly string[] = ['builder', 'operator', 'auditor', ADMINISTRATOR_ROLE]
const TIMEOUT_MS = 30_000
/** One look of a person, and no list of everything. */
const MOST_FOUND = 25

/**
 * - `no_connection`: there is no such connection, or it leads to no documents
 * - `stopped`: somebody has stopped the connection or the area
 * - `needs_access`: the person has to connect their own account first
 * - `no_answer`: the document system does not answer now
 * - `not_there`: there is no such document, or this person may not read it
 * - `not_usable`: a draft, a document without a version, or one that nobody can read as text
 * - `changed`: it has another version than the one that the person has read
 * - `not_owner`: the person has none of the roles that may own pages, or not this one
 * - `of_others`: another role owns the page, and has to withdraw it first
 */
export type DeskRefusal = 'no_connection' | 'stopped' | 'needs_access' | 'no_answer' | 'not_there' | 'not_usable' | 'changed' | 'not_owner' | 'of_others'

export class DeskRefused extends Error {
  override readonly name = 'DeskRefused'
  constructor(
    readonly code: DeskRefusal,
    message: string,
  ) {
    super(message)
  }
}

/**
 * - `used`: agents decide with it
 * - `newer`: somebody has seen another version. It is not used until its owner has looked at that one
 * - `over`: its last day has passed
 * - `later`: its first day is still to come
 */
export type PageState = 'used' | 'newer' | 'over' | 'later'

export interface PageOnDesk extends Omit<ApprovedPageRow, 'messageId'> {
  state: PageState
  /** Whether this person may approve it again, and whether they may withdraw it. */
  mayApprove: boolean
  mayWithdraw: boolean
}

export interface FoundOnDesk extends Pick<FoundDocument, 'page' | 'title' | 'address' | 'version' | 'changedAt'> {
  isDraft: boolean
  /** What stands about it here. Null: nobody has approved it. */
  approved: Pick<ApprovedPageRow, 'version' | 'owner' | 'until'> | null
}

export interface ReadOnDesk extends FoundOnDesk {
  connection: string
  parts: DocumentPart[]
}

export interface NewApproval extends PageName {
  /** The version that the person has read. */
  version: string
  owner: string
  from: string
  until: string
  holdsFor: HoldsFor
  note: string | null
}

export interface DeskParts {
  store: Store
  clock: Pick<Clock, 'now'>
  connectors: { of(areaId: string, connection: string): Promise<ToolConnector | null> }
  stops: Pick<Stops, 'covering'>
  pages: Pick<ApprovedPages, 'seen'>
  /** The roles that may own pages, as the settings of the area name them. */
  ownersOf(areaId: string): readonly string[]
}

export class PageDesk {
  constructor(private readonly parts: DeskParts) {}

  /** The approved pages that this person may see, the ways to documents, and the roles for which they may approve some. */
  async list(areaId: string, personId: string): Promise<{ pages: PageOnDesk[]; connections: string[]; owners: string[] }> {
    const { pages, names, owners } = await this.parts.store.inArea(
      areaId,
      async (tx) => {
        const roles = await this.rolesOf(tx, personId)
        const owners = this.parts.ownersOf(areaId).filter((role) => roles.includes(role))
        const day = dayOf(this.parts.clock.now(), (await getArea(tx))!.timeZone)
        const seesAll = roles.some((role) => SEE_ALL_PAGES.includes(role))
        const rows = (await listApprovedPages(tx)).filter(({ owner }) => seesAll || roles.includes(owner))
        const pages = rows.map(({ messageId: _, ...row }): PageOnDesk => ({ ...row, state: stateOf(row, day), mayApprove: owners.includes(row.owner), mayWithdraw: mayWithdraw(row, roles) }))
        return { pages, owners, names: owners.length === 0 ? [] : (await listConnections(tx)).map(({ name }) => name) }
      },
      'desk.list',
    )
    const ways = await Promise.all(names.map(async (name) => (await this.parts.connectors.of(areaId, name))?.document !== undefined))
    return { pages, owners, connections: names.filter((_, at) => ways[at]) }
  }

  /** The documents that this person finds with these words, the best ones first. */
  async find(areaId: string, personId: string, connection: string, question: string, signal?: AbortSignal): Promise<FoundOnDesk[]> {
    const connector = await this.connector(areaId, personId, connection)
    const outcome = await connector.read(
      // the words of a person are an input, and never a part of the call that the connector fills in
      { areaId, connection, operation: { search: '${input.question}', limit: MOST_FOUND }, input: { question }, outputSchema: null, forPerson: personId, attemptId: null, key: null, expectVersion: null, timeoutMs: TIMEOUT_MS },
      signal,
    )
    if (outcome.kind !== 'done') throw refusalOf(outcome, connection)
    const documents = outcome.documents ?? []
    await this.parts.pages.seen(areaId, connection, versionsOf(documents))
    return this.withApprovals(areaId, connection, documents)
  }

  /** One document as an agent gets it. */
  async read(areaId: string, personId: string, { connection, page }: PageName, signal?: AbortSignal): Promise<ReadOnDesk> {
    const document = await this.document(areaId, personId, { connection, page }, true, signal)
    const [found] = await this.withApprovals(areaId, connection, [document])
    return { ...found!, connection, parts: document.parts }
  }

  /** From now on agents decide with this version. It takes the place of the version that was approved before. */
  async approve(areaId: string, personId: string, { version, owner, from, until, holdsFor, note, ...name }: NewApproval, signal?: AbortSignal): Promise<void> {
    // asked once before anything leaves, and once more when it is written: a role can be taken in between
    await this.parts.store.inArea(areaId, (tx) => this.mayOwn(tx, areaId, personId, name, owner), 'desk.may_approve')
    // the name and the address are the system's own, and what is approved is what is there now
    const now = await this.document(areaId, personId, name, false, signal)
    if (now.why === 'draft') throw new DeskRefused('not_usable', 'This is a draft that only its writers see. Publish it first.')
    if (now.version === 'unknown') throw new DeskRefused('not_usable', 'The document system does not tell the version of this document, so nobody could notice a new one.')
    if (now.version !== version) throw new DeskRefused('changed', `The document has version ${now.version} now, and you have read version ${version}. Read the new one first.`)
    await this.parts.store.inArea(
      areaId,
      async (tx) => {
        await this.mayOwn(tx, areaId, personId, name, owner)
        const at = this.parts.clock.now()
        await putApprovedPage(tx, { ...name, version, title: now.title, address: now.address, owner, from, until, holdsFor: { ...holdsFor } as Record<string, string[]>, note, approvedBy: personId, approvedAt: at })
        // the title stays out of the record, which nobody can delete: it can say something about a person
        await addAreaEvent(tx, this.parts.clock, { type: 'page.approved', v: 1, actor: { kind: 'person', id: personId }, details: { ...name, version, owner, from, until, holdsFor: { ...holdsFor } as Record<string, string[]> } })
      },
      'desk.approve',
    )
  }

  /** From now on nobody decides with it. An administrator may do that too: it is the careful direction. */
  async withdraw(areaId: string, personId: string, name: PageName): Promise<void> {
    await this.parts.store.inArea(
      areaId,
      async (tx) => {
        const [row] = await listApprovedPages(tx, name)
        const roles = await this.rolesOf(tx, personId)
        if (!row || !(roles.includes(row.owner) || roles.some((role) => SEE_ALL_PAGES.includes(role)))) throw new DeskRefused('not_there', 'This page is not approved, so there is nothing to withdraw.')
        if (!mayWithdraw(row, roles)) throw new DeskRefused('not_owner', `Only its owner (${row.owner}) or an administrator can withdraw this page.`)
        await deleteApprovedPage(tx, name)
        await addAreaEvent(tx, this.parts.clock, { type: 'page.withdrawn', v: 1, actor: { kind: 'person', id: personId }, details: { connection: name.connection, page: name.page, version: row.version, owner: row.owner } })
      },
      'desk.withdraw',
    )
  }

  /**
   * What people have said about two sources that disagree, the newest first: those of the person, or all of them. `showsPassages`: a document
   * was read with the account of somebody, so its words are for the owners of one of the two, who were asked with them, and for auditors.
   */
  answers(areaId: string, personId: string): Promise<Array<SourceAnswerRow & { showsPassages: boolean }>> {
    return this.parts.store.inArea(
      areaId,
      async (tx) => {
        const roles = await this.rolesOf(tx, personId)
        const seesAll = roles.some((role) => SEE_ALL_PAGES.includes(role))
        return (await listSourceAnswers(tx)).flatMap((row) => {
          const isTheirs = row.said.some(({ owner }) => roles.includes(owner.replace(/^role:/, '')))
          // a rule of the business map has no address, and everybody reads the package
          const showsPassages = isTheirs || roles.includes('auditor') || row.said.every(({ address }) => address === null)
          return isTheirs || seesAll ? [{ ...row, showsPassages }] : []
        })
      },
      'desk.answers',
    )
  }

  private async rolesOf(tx: AreaTx, personId: string): Promise<string[]> {
    const person = await getPersonInArea(tx, personId)
    return person?.active ? person.roles : []
  }

  private async mayOwn(tx: AreaTx, areaId: string, personId: string, name: PageName, owner: string): Promise<void> {
    const roles = await this.rolesOf(tx, personId)
    if (!this.parts.ownersOf(areaId).includes(owner)) throw new DeskRefused('not_owner', `The settings of this area do not name "${owner}" as an owner of pages.`)
    if (!roles.includes(owner)) throw new DeskRefused('not_owner', `Only somebody who is "${owner}" can approve a page for this role.`)
    const [before] = await listApprovedPages(tx, name)
    if (before && before.owner !== owner && !roles.includes(before.owner)) throw new DeskRefused('of_others', `This page belongs to "${before.owner}". They or an administrator have to withdraw it first.`)
  }

  private async connector(areaId: string, personId: string, connection: string): Promise<ToolConnector & Required<Pick<ToolConnector, 'document'>>> {
    const mayOwnSome = await this.parts.store.inArea(areaId, async (tx) => (await this.rolesOf(tx, personId)).some((role) => this.parts.ownersOf(areaId).includes(role)), 'desk.may_read')
    if (!mayOwnSome) throw new DeskRefused('not_owner', 'You have none of the roles that may own pages in this area.')
    const connector = await this.parts.connectors.of(areaId, connection)
    if (!connector?.document) throw new DeskRefused('no_connection', 'There is no such connection to documents in this area.')
    if ((await this.parts.stops.covering({ areaId, connection })) !== null) throw new DeskRefused('stopped', 'Somebody has stopped this connection. Nothing is read through it until the stop is taken away.')
    return connector as ToolConnector & Required<Pick<ToolConnector, 'document'>>
  }

  private async document(areaId: string, personId: string, { connection, page }: PageName, withText: boolean, signal?: AbortSignal): Promise<FoundDocument> {
    const connector = await this.connector(areaId, personId, connection)
    const outcome = await connector.document({ areaId, connection, page, withText, forPerson: personId, timeoutMs: TIMEOUT_MS }, signal)
    if (outcome.kind !== 'done') throw refusalOf(outcome, connection)
    const { document } = outcome
    if (document === null) throw new DeskRefused('not_there', 'There is no such document, or you may not read it.')
    if (withText && document.why === 'not_read') throw new DeskRefused('not_usable', 'Nobody can read this document as text, so no agent can use it.')
    await this.parts.pages.seen(areaId, connection, versionsOf([document]))
    return document
  }

  private async withApprovals(areaId: string, connection: string, documents: readonly FoundDocument[]): Promise<FoundOnDesk[]> {
    const rows = await this.parts.store.inArea(areaId, (tx) => listApprovedPages(tx, { connection }), 'desk.approvals')
    return documents.map(({ page, title, address, version, changedAt, why }) => {
      const row = rows.find((one) => one.page === page)
      return { page, title, address, version, changedAt, isDraft: why === 'draft', approved: row ? { version: row.version, owner: row.owner, until: row.until } : null }
    })
  }
}

/** The day comes last: a page with a newer version stays one after its last day. */
function stateOf({ newerVersion, from, until }: Pick<ApprovedPageRow, 'newerVersion' | 'from' | 'until'>, day: string): PageState {
  if (newerVersion !== null) return 'newer'
  return day > until ? 'over' : day < from ? 'later' : 'used'
}

const mayWithdraw = ({ owner }: Pick<ApprovedPageRow, 'owner'>, roles: readonly string[]): boolean => roles.includes(owner) || roles.includes(ADMINISTRATOR_ROLE)

/** `NO_PERSON_ACCESS` of the connectors: only the gateway may import them. */
const NO_PERSON_ACCESS = 'no_person_access'

/** Never the words of the document system: they come from outside. The code says enough for an operator. */
function refusalOf({ kind, code }: { kind: string; code: string }, connection: string): DeskRefused {
  if (code === NO_PERSON_ACCESS) return new DeskRefused('needs_access', `Connect your own account of "${connection}" first. Documents are read with it.`)
  if (code === 'bad_input') return new DeskRefused('not_there', 'There is no word in what you look for.')
  if (kind === 'refused') return new DeskRefused('no_answer', `The document system has refused it (${code}).`)
  return new DeskRefused('no_answer', `The document system does not answer now (${code}). Try again in a moment.`)
}
