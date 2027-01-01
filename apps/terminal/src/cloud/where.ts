/** Where a command works: the organisation, the repository there, and the thread that a person named by the first characters of its id. */
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadPlace } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { UsageError } from '../args'
import { FailedError } from '../exit-codes'
import { clean } from '../screen/text'
import { CloudRefusedError, surely, type CloudClient } from './client'
import type { Remote } from './folder'

export type Organisation = CoworkThreadPlace['organisation']

/** Of the organisation itself, for everybody and everything. */
export const ORGANISATION_REFUSED = {
  suspended: 'it is suspended',
  own_key: 'its own key, under which its data lies, cannot be used at the moment',
  sso_required: 'it wants the sign-in of the company: open it in the browser once',
  address_refused: 'it does not let anybody in from the network address of this computer',
}
const REFUSED: Record<NonNullable<CoworkThreadPlace['refused']>, string> = {
  off: 'threads from outside the app are not switched on there',
  rights: 'you may not start threads there, or no workspace was named for the token',
  closed: 'an administrator has closed this way in. What is there can still be read and stopped',
  ...ORGANISATION_REFUSED,
}

export const named = ({ organisation }: Pick<CoworkThreadPlace, 'organisation'>): string => `${clean(organisation.name)} (${clean(organisation.slug)})`
const reasons = (places: CoworkThreadPlace[]): string => places.map((one) => `${named(one)}: ${REFUSED[one.refused!]}.`).join('\n')

/** The organisations of the caller, or the one that was asked for by its id, its short name or its name. */
export async function placesOf(cloud: CloudClient, org: string | undefined, remotes: string[] = []): Promise<CoworkThreadPlace[]> {
  const { items } = await surely(() => cloud.call('threads.places', { query: { remote: remotes } }))
  if (org === undefined) {
    if (!items.length) throw new FailedError('You belong to no organisation there yet.')
    return items
  }
  return called(items, org)
}

/** The ones with this id, short name or name. */
export function called<T extends Pick<CoworkThreadPlace, 'organisation'>>(items: T[], org: string): T[] {
  const wanted = org.toLowerCase()
  const found = items.filter(({ organisation: { id, slug, name } }) => [id, slug, name].some((one) => one.toLowerCase() === wanted))
  if (!found.length) throw new UsageError(`You do not belong to an organisation ${clean(org)}.${items.length ? ` There are: ${items.map((one) => clean(one.organisation.slug)).join(', ')}.` : ''}`)
  return found
}

/** Those where the caller may start something. Where there is none, the error says for each why. */
export function open(places: CoworkThreadPlace[], isUsable = (one: CoworkThreadPlace) => one.refused === null): CoworkThreadPlace[] {
  const usable = places.filter(isUsable)
  if (!usable.length) throw new CloudRefusedError(`No thread can be started${places.some((one) => one.refused === 'closed') ? '' : ' or followed'} from here:\n${reasons(places)}`, { status: 403, code: 'forbidden' })
  return usable
}

/** Looks into each organisation. Whoever may start nothing there may still follow the threads that they may see: a viewer, for one, or everybody while an administrator keeps this way in closed. */
export async function inEach<T>(places: CoworkThreadPlace[], look: (organisation: Organisation) => Promise<T[]>): Promise<T[]> {
  const readable = open(places, (one) => one.refused === null || one.refused === 'rights' || one.refused === 'closed')
  let refusal: CloudRefusedError | null = null
  const found = await Promise.all(readable.map(async ({ organisation, refused }) => {
    try {
      return await look(organisation)
    } catch (error) {
      if (refused === null || !(error instanceof CloudRefusedError) || error.refusal.status !== 403) throw error
      refusal = error
      return null
    }
  }))
  if (refusal !== null && found.every((one) => one === null)) throw refusal as CloudRefusedError
  return found.flatMap((one) => one ?? [])
}

export interface Target {
  organisation: Organisation
  /** As the API takes it; null: the one of the workspace that was named */
  repository: string | null
  /** Its name for a person */
  name: string | null
  /** The branch that the repository begins with */
  usual: string | null
  /** Which of the folder's hosts it is; null: none, or nobody looked */
  remote: Remote | null
}

/** One of several organisations: a person says which, a script names it. */
export type Choose = (title: string, options: string[]) => Promise<number | null>

export async function one<T extends Pick<CoworkThreadPlace, 'organisation'>>(places: T[], what: string, choose: Choose | null): Promise<T> {
  if (places.length === 1) return places[0]!
  const at = choose ? await choose(`${what} In which organisation?`, places.map(named)) : null
  if (at === null) throw new UsageError(`${what} Say in which organisation: --org ${places.map((one) => clean(one.organisation.slug)).join(' or --org ')}`)
  return places[at]!
}

/** The repository of a name (`owner/name`) or of the folder's hosts, in the organisation that has it connected. */
export async function targetOf(cloud: CloudClient, { org, repo, remotes, workspaceId, choose }: { org?: string; repo?: string; remotes: Remote[]; workspaceId?: string; choose: Choose | null }): Promise<Target> {
  if (repo === undefined && !remotes.length) {
    const { organisation } = await one(open(await placesOf(cloud, org)), 'You belong to several organisations.', choose)
    return { organisation, repository: null, name: null, usual: null, remote: null }
  }
  // One host after the other: a fork and the original may both be connected, and the one of the branch is meant
  const asked: Array<{ address: string; remote: Remote | null }> = repo === undefined ? remotes.map((remote) => ({ address: remote.url, remote })) : [{ address: repo, remote: null }]
  let places: CoworkThreadPlace[] = []
  for (const { address, remote } of asked) {
    places = await placesOf(cloud, org, [address])
    const found = places.filter((place) => place.repository !== null)
    if (!found.length) continue
    const { organisation, repository } = await one(open(found), `${clean(found[0]!.repository!.fullName)} is connected in several of your organisations.`, choose)
    return { organisation, repository: repository!.id, name: clean(repository!.fullName), usual: repository!.defaultBranch, remote: remote ?? remotes[0] ?? null }
  }
  const usable = open(places)
  const what = repo === undefined ? `The repository of this folder (${asked.map((one) => clean(one.address)).join(', ')})` : `The repository ${clean(repo)}`
  const where = usable.length === 1 ? named(usable[0]!) : `any of your organisations (${usable.map((one) => clean(one.organisation.slug)).join(', ')})`
  throw new FailedError(`${what} is not connected in ${where}, or you may not use it there. Whoever looks after the Git connections adds it in the settings, under Git.${repo === undefined && workspaceId === undefined ? ' When it is connected under another address, name it: --repo owner/name.' : ''}`)
}

export interface Found {
  organisation: Organisation
  thread: CoworkThread
}

const ID = /^[0-9a-f]{4}[0-9a-f-]{0,32}$/i
/** What a person reads and types of an id: with the time it was made at, so one never stands for two in practice. */
export const SHOWN = 13
export const shortId = (id: string): string => id.slice(0, SHOWN)

export async function threadOf(cloud: CloudClient, wanted: string, org: string | undefined): Promise<Found> {
  if (!ID.test(wanted)) throw new UsageError(`${clean(wanted)} is no id of a thread: they begin like 0198a1b2-c3d4, and four characters are enough. nexgile cloud list shows them.`)
  const found = await inEach(await placesOf(cloud, org), async (organisation) =>
    (await surely(() => cloud.call('threads.list', { params: { orgId: organisation.id }, query: { id: wanted, limit: 5 } }))).items.map((thread) => ({ organisation, thread })))
  if (!found.length) throw new FailedError(`There is no thread ${wanted} that you may see. nexgile cloud list shows yours.`)
  const [first, ...others] = found
  if (others.length) throw new UsageError(`Several threads begin with ${wanted}:\n${found.map(({ thread }) => `  ${thread.id}  ${clean(thread.title)}`).join('\n')}`)
  return first!
}
