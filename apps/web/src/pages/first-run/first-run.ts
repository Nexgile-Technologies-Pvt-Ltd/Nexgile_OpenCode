/**
 * The rules of the first page after a first sign-in, apart from the page so they are unit-tested: which way in is offered
 * first (join the company, ask it to let one in, set it up, or a space of one's own; only waiting, when the company keeps its
 * people in its own organisation and has not let this one in), which other ways there are, and what "start" does.
 *
 * Everything the page asked for is sent by the one button, in this order: the acceptance of the terms, the person's name
 * and area, then the way in. Each step may be sent again, so a second press after a failure goes on where it stopped.
 */
import type { Company, CompanyAsk, CompanyOrg, LegalRequirement, PlatformClient, WorkArea } from '@nexgile/platform-client'
import { codeOf, isHandledBySession, reasonOf, requestIdOf, retryAfterOf } from '../../shell/errors'
import type { CreateOrgForm, FieldFaults, CreateOrgProblem } from '../create-org'
import { nameProblem, type NameProblem } from '../display-name'
import type { PersonalSpaceStarter } from '../personal-space'

export type Way = { kind: 'join'; org: CompanyOrg } | { kind: 'ask' } | { kind: 'create' } | { kind: 'personal' } | { kind: 'wait' }

/** Nothing is known about the person's company: their address is a private one, or the server could not say. */
export const NO_COMPANY: Company = { domain: null, suggestedName: null, isHere: false, ask: null, mayStart: true, organisations: [] }

/** Whether the person may set up a company: not when an organisation has confirmed their domain already. */
export const mayCreate = (company: Company) => !company.isHere && company.mayStart

/** What the page offers first. */
export function firstWay(company: Company): Way {
  const org = company.organisations.find(o => o.seatFree)
  if (org) return { kind: 'join', org }
  if (company.ask?.state === 'open') return { kind: 'ask' }
  const [full] = company.organisations
  if (full && !company.ask) return { kind: 'join', org: full }
  if (!company.mayStart) return { kind: 'wait' }
  return company.domain && mayCreate(company) ? { kind: 'create' } : { kind: 'personal' }
}

/**
 * The way after the company became known to a page that could not ask at first. What somebody has begun meanwhile stays, where the company allows it: the press
 * below their hand must not become another one.
 */
export function wayOnceKnown(company: Company, way: Way, hasBegun: boolean): Way {
  const isOpen = way.kind === 'personal' ? company.mayStart : way.kind === 'create' && mayCreate(company)
  return hasBegun && isOpen ? way : firstWay(company)
}

/** The other ways, as the links under the button. */
export function otherWays(company: Company, way: Way): Way[] {
  // one without a free seat is no way in while its administrators can be asked, or were
  const ways: Way[] = company.organisations.filter(org => (org.seatFree || !company.ask) && (way.kind !== 'join' || org.orgId !== way.org.orgId)).map(org => ({ kind: 'join', org }))
  if (way.kind !== 'ask' && company.ask?.state === 'open') ways.push({ kind: 'ask' })
  if (way.kind !== 'create' && mayCreate(company)) ways.push({ kind: 'create' })
  if (way.kind !== 'personal' && company.mayStart) ways.push({ kind: 'personal' })
  return ways
}

export interface FirstRunValues {
  name: string
  /** Null: not said. */
  area: WorkArea | null
  /** Of the company to set up. */
  /** `isMadeUp`: the address came from the name; nobody typed it. */
  company: { name: string; slug: string; isMadeUp?: boolean }
  /** To the administrators, when they are asked. */
  note: string
}

/** A message above the button. */
export interface FirstRunProblem {
  key: string
  values?: Record<string, string | number>
}

export type FirstRunOutcome =
  | { kind: 'opened'; slug: string }
  /** The administrators were asked; until they decide, a space of one's own is there. */
  | { kind: 'asked'; ask: CompanyAsk }
  /** Something on the page has to be put right first. */
  | { kind: 'invalid'; name?: NameProblem; company?: FieldFaults }
  /** The terms changed while the page was open: they are listed again, and the box is empty again. */
  | { kind: 'terms'; documents: LegalRequirement[] }
  /** The organisation is not one to join any more: the page asks again which there are. */
  | { kind: 'gone' }
  | { kind: 'company'; problem: CreateOrgProblem }
  | { kind: 'failed'; problem: FirstRunProblem }
  /** The session ended, or it is a member already: the shell goes on. */
  | { kind: 'handled' }
  | { kind: 'busy' }

export interface FirstRunDeps {
  client: Pick<PlatformClient, 'call'>
  create: Pick<CreateOrgForm, 'submit'>
  personal: Pick<PersonalSpaceStarter, 'start'>
  /** `sessionStore.setCurrentOrg`. */
  setCurrentOrg(orgId: string): Promise<void>
  /** `sessionStore.refresh`. */
  refresh(): Promise<void>
}

export function unexpected(error: unknown): FirstRunProblem {
  if (codeOf(error) === 'rate_limited') return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

/** What joining and asking may end with, on the first page and on the card of a personal space. */
export type CompanyOutcome = Extract<FirstRunOutcome, { kind: 'opened' | 'asked' | 'gone' | 'failed' | 'handled' }>

/** Asks the administrators of the company to let the person in. Any refusal that is not about that is thrown. */
export async function askCompany({ client }: Pick<FirstRunDeps, 'client'>, note: string): Promise<CompanyOutcome> {
  try {
    return { kind: 'asked', ask: await client.call('me.company.ask', { body: note.trim() ? { note: note.trim() } : {} }) }
  } catch (error) {
    // the company lets them in by now, or declined them in another tab: the page asks again how it stands
    if (codeOf(error) === 'not_found' || (codeOf(error) === 'conflict' && reasonOf(error) === 'declined')) return { kind: 'gone' }
    throw error
  }
}

/** Joins an organisation that the person's address lets them join. */
export async function joinCompany({ client, setCurrentOrg, refresh }: Pick<FirstRunDeps, 'client' | 'setCurrentOrg' | 'refresh'>, org: CompanyOrg): Promise<CompanyOutcome> {
  try {
    const { orgId, slug } = await client.call('me.company.join', { body: { orgId: org.orgId } })
    // A member all the same when this fails: its page makes it the current one (OrgRoute)
    await setCurrentOrg(orgId).catch(() => {})
    return { kind: 'opened', slug }
  } catch (error) {
    const code = codeOf(error)
    if (code === 'quota_exceeded') return { kind: 'failed', problem: { key: 'web.firstRun.problem.full', values: { name: org.name } } }
    if (code === 'not_found') return { kind: 'gone' }
    if (code === 'conflict' && reasonOf(error) === 'already_member') {
      // Joined in another tab: the session has the organisation now
      await refresh()
      return { kind: 'handled' }
    }
    throw error
  }
}

export class FirstRun {
  private busy = false
  /** The documents that were accepted on this page, by `document:version`. */
  private readonly accepted = new Set<string>()

  constructor(private readonly deps: FirstRunDeps) {}

  async start(way: Way, values: FirstRunValues, before: { name: string | null; area: WorkArea | null }, documents: readonly LegalRequirement[]): Promise<FirstRunOutcome> {
    if (this.busy) return { kind: 'busy' }
    const problem = nameProblem(values.name)
    if (problem) return { kind: 'invalid', name: problem }
    this.busy = true
    try {
      const terms = await this.accept(documents)
      if (terms) return { kind: 'terms', documents: terms }
      await this.introduce(values, before)
      return await this.enter(way, values)
    } catch (error) {
      return isHandledBySession(error) ? { kind: 'handled' } : { kind: 'failed', problem: unexpected(error) }
    } finally {
      this.busy = false
    }
  }

  /** The documents that have a newer version than the page listed, or null when all are accepted. */
  private async accept(documents: readonly LegalRequirement[]): Promise<LegalRequirement[] | null> {
    const key = (d: LegalRequirement) => `${d.document}:${d.version}`
    const open = documents.filter(d => !this.accepted.has(key(d)))
    if (open.length === 0) return null
    try {
      await this.deps.client.call('legal.accept', { body: open.map(({ document, version }) => ({ document, version })) })
    } catch (error) {
      if (codeOf(error) !== 'legal_version_outdated') throw error
      return (await this.deps.client.call('legal.required', {})).required
    }
    for (const document of open) this.accepted.add(key(document))
    return null
  }

  private async introduce(values: FirstRunValues, before: { name: string | null; area: WorkArea | null }): Promise<void> {
    const name = values.name.trim()
    const body = { ...(name !== before.name ? { displayName: name } : {}), ...(values.area !== before.area ? { workArea: values.area } : {}) }
    if (Object.keys(body).length > 0) await this.deps.client.call('me.update', { body })
  }

  private async enter(way: Way, values: FirstRunValues): Promise<FirstRunOutcome> {
    if (way.kind === 'wait') return { kind: 'handled' }
    if (way.kind === 'join') return joinCompany(this.deps, way.org)
    if (way.kind === 'ask') return askCompany(this.deps, values.note)
    if (way.kind === 'personal') {
      const outcome = await this.deps.personal.start()
      if (outcome.kind === 'opened') return { kind: 'opened', slug: outcome.slug }
      return outcome.kind === 'failed' ? { kind: 'failed', problem: outcome.problem } : { kind: outcome.kind }
    }
    const outcome = await this.deps.create.submit(values.company)
    if (outcome.kind === 'created') return { kind: 'opened', slug: outcome.slug }
    if (outcome.kind === 'invalid') return { kind: 'invalid', company: outcome.faults }
    return outcome.kind === 'failed' ? { kind: 'company', problem: outcome.problem } : { kind: outcome.kind }
  }
}
