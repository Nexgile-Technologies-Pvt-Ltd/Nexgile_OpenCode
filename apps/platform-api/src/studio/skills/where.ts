/**
 * Where a skill comes from (LIB-2, BLD-7): a connected repository, named or behind the address that a person gave, or one that everybody can read. An
 * address is asked only when the organisation allows it. A repository that is connected is read with its connection, whatever the rule says.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioSkillRef, StudioSkillSource } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Writer } from '../texts/service.ts'
import { ConnectedPlace, connectedAt, repositoryOf } from './connected-place.ts'
import type { LookEnv } from './from/follow.ts'
import { ADDRESS_MAX, readAddress, type AddressProblem, type Behind, type SkillAddress } from './from/address.ts'
import { nameNow, OpenPlace } from './from/open-place.ts'
import { requireAllowed, ruleOf } from './from/rule.ts'
import { putSource } from './from/store.ts'
import type { SkillPlace } from './place.ts'
import type { SkillHere } from './repository.ts'

export interface Where {
  place: SkillPlace
  /** Null: it is not connected. */
  repositoryId: string | null
  /** The page of the repository. */
  page: string
  behind: Behind
  /** How it was called in the address that somebody gave, when it has another name now. */
  before: string | null
}
export type Said = { repositoryId: string } | { address: string }

const WRONG: Readonly<Record<AddressProblem, string>> = {
  no_address: 'This is no address of a repository, such as https://github.com/acme/skills.',
  password: 'A password or a token stands in this address. Leave it out: a repository that needs one has to be connected.',
  no_repository: 'This address names a person or a company. Name one of their repositories.',
  other_page: 'This page is none of the files of a repository. Open the repository or the folder of the skill, and copy that address.',
}

export function addressOf(said: string): SkillAddress {
  const read = readAddress(said.slice(0, ADDRESS_MAX))
  if (!read.ok) throw new ApiError('validation_failed', WRONG[read.why], { details: { reason: read.why, field: 'address' } })
  return read.address
}

const connected = (env: LookEnv, orgId: string, by: Writer, repo: Awaited<ReturnType<typeof repositoryOf>>, behind: Behind, before: string | null = null): Where =>
  ({ place: new ConnectedPlace(env, { orgId, userId: by.userId }, repo), repositoryId: repo.gitRepositoryId, page: repo.htmlUrl, behind, before })

/** `isLook`: also under which name the repository goes now. */
export async function whereIs(env: LookEnv, orgId: string, by: Writer, said: Said, isLook = false): Promise<Where> {
  const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { userId: by.userId, name: 'studio.skills.repository' })
  if ('repositoryId' in said) return connected(env, orgId, by, await inOrg((tx) => repositoryOf(tx, said.repositoryId)), { is: 'nothing' })
  const address = addressOf(said.address)
  const { repo, rule } = await inOrg(async (tx) => ({ repo: await connectedAt(tx, address.repository), rule: await ruleOf(tx) }))
  if (repo) return connected(env, orgId, by, repo, address.behind)
  // before anybody is asked
  requireAllowed(rule, address.repository)
  const now = isLook ? await nameNow(env.open(), address) : null
  if (!now) return { place: new OpenPlace(env.open(), address), repositoryId: null, page: address.repository, behind: address.behind, before: null }
  const moved = await inOrg((tx) => connectedAt(tx, now.repository))
  if (moved) return connected(env, orgId, by, moved, address.behind, address.name)
  requireAllowed(rule, now.repository)
  return { place: new OpenPlace(env.open(), now), repositoryId: null, page: now.repository, behind: address.behind, before: address.name }
}

const behindOf = ({ kind, name }: StudioSkillRef): Behind => (kind === 'default' || name === null ? { is: 'nothing' } : { is: 'ref', kind, name, path: '' })

/**
 * Whether this commit stands where the person says. Git hosts give out the commits of every copy of a repository under its own address, so a commit alone
 * proves nothing. True: it is one that a person named by its id, and it is not in the default branch.
 */
export async function isElsewhere(place: SkillPlace, ref: StudioSkillRef, commit: string): Promise<boolean> {
  if (place.isConnected) return false
  if (ref.kind === 'commit' && ref.name !== commit) throw otherCommit()
  const { commit: now } = await place.choose(ref.kind === 'commit' ? { is: 'nothing' } : behindOf(ref))
  if (now === commit || (await place.isAbove(commit, now)) === 'yes') return false
  if (ref.kind === 'commit') return true
  throw otherCommit()
}
const otherCommit = () => new ApiError('conflict', 'This commit does not belong to the branch or the tag any more. Look at the address again.', { details: { reason: 'other_commit' } })

/** What a version says about where it came from. */
export const sourceOf = ({ place, repositoryId, page }: Pick<Where, 'place' | 'repositoryId' | 'page'>, { folder, licence }: Pick<SkillHere, 'folder' | 'licence'>, ref: StudioSkillRef, commit: string): StudioSkillSource => ({
  kind: 'git', repository: place.name, commit, folder, url: place.pageOf(commit), ref, ...(repositoryId === null && { address: page, ...(licence && { licence }) }),
})

/** The row of the repository from which skills have just come in. Its next look is in a day. */
export const keepWhere = (tx: OrgTx, { place, repositoryId, page }: Pick<Where, 'place' | 'repositoryId' | 'page'>, at: Date, next: Date): Promise<string> =>
  putSource(tx, { address: page, name: place.name, host: place.host, repositoryId, ...(place instanceof OpenPlace ? { cloneUrl: place.cloneUrl, abilities: place.abilities } : { cloneUrl: null, abilities: null }), at, next })
