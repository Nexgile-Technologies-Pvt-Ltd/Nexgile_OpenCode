/**
 * RPO-12: who owns the code of a project, and who that is here (docs/specs/code-owners.md).
 *
 * - An owner is a name in a CODEOWNERS file. A person of the project says once who it is (`spec_code_owner_people`). Without
 *   that, a GitHub name is the person who linked that account (`user_git_identities`), and an address the person with that
 *   address. Only people of the project count, whoever chose them: somebody who left is nobody's owner any more.
 * - Linked accounts belong to their people alone (row-level security), so the names that a GitHub file has are looked up by
 *   the system task `specs.code_owners`, among the people of the project only.
 * - Owners are proposed: as experts for the rules of a feature (rule-checks/read.ts) and where review of a spec is asked for.
 *   Nothing here tells anybody anything, gives a right or enforces a review.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CODE_OWNER_LIMITS, type CodeOwner, type CodeOwnerMatch, type CodeOwnerRepository, type CodeOwners as CodeOwnersAnswer, type SetCodeOwnerPeopleBody, type SpecCodeOwners } from '@nexgile/platform-client'
import { codeOwnerKey, type CodeOwners } from '@nexgile/shared/codebase-index/code-owners'
import { ApiError } from '../../http/errors.ts'
import { registerOnMemberRemoved } from '../../modules/orgs/hooks.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { projectPeople, type ProjectPerson, type SpecsProjectRef } from '../authz.ts'
import { hostIn, projectRepositories, readProject, type ProjectLinks } from '../design-docs/coverage.ts'
import type { SpecsChangeActor } from '../store.ts'
import { keptOwners } from './files.ts'
import { forgetPerson, readChosen, readFiles, writeChosen, type OwnersFileRow } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

export type People = ReadonlyMap<string, ProjectPerson>
type Repositories = ProjectLinks['repositories']

/** The owners that the files of a project name, and the people behind them. */
export interface ProjectOwners {
  repositories: Repositories
  files: ReadonlyMap<string, OwnersFileRow>
  /** What each repository's file says, by the connection. */
  said: ReadonlyMap<string, CodeOwners>
  people: People
  /** By the owner's name in lower case. */
  matches: ReadonlyMap<string, { match: CodeOwnerMatch; people: ProjectPerson[] }>
}

/** The people of the project who linked one of these GitHub accounts, by the account's name in lower case. */
export async function byAccount(db: Db, logins: readonly string[], people: People): Promise<Map<string, string>> {
  if (logins.length === 0 || people.size === 0) return new Map()
  const rows = await db.system(
    'specs.code_owners',
    (tx) => tx.named('specs.code_owners.accounts')<{ login: string; userId: string }>`
      select lower(i.login) as login, i.user_id as "userId" from user_git_identities i
      where i.provider = 'github' and i.user_id = any(array(select id::uuid from jsonb_array_elements_text((${{ v: [...people.keys()] }}::jsonb) -> 'v') as p(id)))
        and lower(i.login) = any(array(select login from jsonb_array_elements_text((${{ v: logins }}::jsonb) -> 'v') as l(login)))
      order by i.updated_at, i.user_id`,
    { name: 'specs.code_owners.accounts' },
  )
  // an account that was renamed leaves its name to somebody else: whoever was seen with it last has it
  return new Map(rows.map((r) => [r.login, r.userId]))
}

/** The people of the project with one of these addresses, by the address in lower case. One that nobody proved makes no owner. */
async function byEmail(tx: OrgTx, emails: readonly string[], people: People): Promise<Map<string, string>> {
  if (emails.length === 0) return new Map()
  const rows = await tx.named('specs.code_owners.emails')<{ email: string; userId: string }>`
    select lower(u.primary_email::text) as email, u.id as "userId" from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and u.email_verified and lower(u.primary_email::text) = any(array(select email from jsonb_array_elements_text((${{ v: emails }}::jsonb) -> 'v') as e(email)))`
  return new Map(rows.filter((r) => people.has(r.userId)).map((r) => [r.email, r.userId]))
}

/** Reads the files and looks up everybody they name. */
export async function projectOwners(db: Db, tx: OrgTx, project: SpecsProjectRef, known: { people?: People; repositories?: Repositories } = {}): Promise<ProjectOwners> {
  const repositories = known.repositories ?? (await projectRepositories(tx, project.id))
  const files = new Map((await readFiles(tx, project.id)).map((f) => [f.repositoryId, f]))
  const byId = new Map(repositories.map((r) => [r.id, r]))
  const said = await keptOwners(tx, [...files.values()], byId)
  const people = known.people ?? (await projectPeople(tx, project))
  const matches = new Map<string, { match: CodeOwnerMatch; people: ProjectPerson[] }>()
  for (const [owner, ids] of await readChosen(tx, project.id)) {
    const chosen = ids.flatMap((id) => people.get(id) ?? [])
    if (chosen.length > 0) matches.set(owner, { match: 'chosen', people: chosen })
  }
  const logins = new Set<string>()
  const emails = new Set<string>()
  for (const [id, owners] of said) {
    const onGithub = byId.get(id)!.provider === 'github'
    for (const name of owners.file.owners) {
      const key = codeOwnerKey(name)
      if (matches.has(key)) continue
      if (!key.startsWith('@')) emails.add(key)
      // `@acme/billing` is a team, whose members no linked account names
      else if (onGithub && !key.includes('/') && !key.startsWith('@@')) logins.add(key.slice(1))
    }
  }
  for (const [login, userId] of await byAccount(db, [...logins], people)) matches.set(`@${login}`, { match: 'account', people: [people.get(userId)!] })
  for (const [email, userId] of await byEmail(tx, [...emails], people)) matches.set(email, { match: 'email', people: [people.get(userId)!] })
  return { repositories, files, said, people, matches }
}

// ---- answers ----

const personJson = ({ id, name }: Pick<ProjectPerson, 'id' | 'name'>) => ({ id, name })
const byPersonName = (a: Pick<ProjectPerson, 'id' | 'name'>, b: Pick<ProjectPerson, 'id' | 'name'>) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1)

export function repositoryJson(repo: Repositories[number], file: OwnersFileRow | undefined, said: CodeOwners | undefined): CodeOwnerRepository {
  return {
    id: repo.id,
    fullName: repo.fullName,
    ...hostIn(repo),
    state: !file ? 'not_read' : file.path === null ? 'none' : said ? 'read' : 'too_large',
    path: file?.path ?? null,
    commitSha: file?.commitSha ?? null,
    readAt: file?.readAt.toISOString() ?? null,
    rules: said?.file.rules ?? 0,
    notRead: said?.file.notRead ?? 0,
  }
}

function ownerJson(o: Pick<ProjectOwners, 'matches'>, name: string, repositoryIds: string[]): CodeOwner {
  const match = o.matches.get(codeOwnerKey(name))
  return { name, repositoryIds, match: match?.match ?? null, people: (match?.people ?? []).slice(0, CODE_OWNER_LIMITS.people).map(personJson) }
}

/** Everybody the files name, each once, in the order of the repositories and their files. */
function namesIn(o: Pick<ProjectOwners, 'repositories' | 'said'>): Map<string, { name: string; repositoryIds: string[] }> {
  const names = new Map<string, { name: string; repositoryIds: string[] }>()
  for (const r of o.repositories) {
    for (const name of o.said.get(r.id)?.file.owners ?? []) {
      const known = names.get(codeOwnerKey(name))
      if (known) known.repositoryIds.push(r.id)
      else names.set(codeOwnerKey(name), { name, repositoryIds: [r.id] })
    }
  }
  return names
}

export async function ownersView(db: Db, tx: OrgTx, project: SpecsProjectRef, may: { enabled: boolean; choose: boolean }): Promise<CodeOwnersAnswer> {
  const o = await projectOwners(db, tx, project)
  const names = namesIn(o)
  return {
    enabled: may.enabled,
    mayChoose: may.choose,
    repositories: o.repositories.map((r) => repositoryJson(r, o.files.get(r.id), o.said.get(r.id))),
    owners: [...names.values()].slice(0, CODE_OWNER_LIMITS.owners).map(({ name, repositoryIds }) => ownerJson(o, name, repositoryIds)),
    total: names.size,
    people: may.choose ? [...o.people.values()].sort(byPersonName).slice(0, CODE_OWNER_LIMITS.choices).map(personJson) : [],
  }
}

/** Says who an owner is in this project, in place of the people that the person saw; with nobody, the linked account or the address counts again. */
export async function setPeople(db: Db, tx: OrgTx, ctx: SpecsEventContext & { now: () => number }, actor: SpecsChangeActor, project: SpecsProjectRef, body: SetCodeOwnerPeopleBody): Promise<CodeOwner> {
  // two people who choose for one owner at a time: the second one sees what the first one wrote
  await tx.named('specs.code_owners.people_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.code_owners:${project.id}`}, 0))`
  const before = await projectOwners(db, tx, project)
  const key = codeOwnerKey(body.owner)
  const named = namesIn(before).get(key)
  if (!named) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.owner', message: 'is named by no CODEOWNERS file of this project' }] })
  const userIds = body.userIds.map((id) => id.toLowerCase())
  if (userIds.some((id) => !before.people.has(id))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.userIds', message: 'names somebody who has no role in this project' }] })
  const seen = new Set(body.previous.map((id) => id.toLowerCase()))
  const now = ownerJson(before, named.name, []).people
  if (now.length !== seen.size || now.some((p) => !seen.has(p.id))) throw new ApiError('conflict', 'Somebody chose other people for this owner meanwhile. Read the owners again, then choose.', { details: { reason: 'changed' } })
  await writeChosen(tx, project.id, key, userIds, actor.userId, new Date(ctx.now()))
  await recordSpecsEvent(tx, ctx, {
    projectId: project.id,
    verb: 'specs.code_owner.people_changed',
    objectType: 'spec_project',
    objectId: project.id,
    ...eventActor(actor),
    // never the name: it is text from a repository, and may be an address
    data: { project_id: project.id, people: userIds.length },
    meta: actor.meta,
  })
  return ownerJson(await projectOwners(db, tx, project, before), named.name, named.repositoryIds)
}

/** main.ts: whoever leaves the organisation is nobody's owner in it any more. Returns what takes the hook away (tests). */
export const startCodeOwners = (): (() => void) => registerOnMemberRemoved('specs.code_owners', (tx, e) => forgetPerson(tx, e.userId))

// ---- whose code a document speaks of ----

/** The owners of what a code link names. A link does not say whether that is a file or a folder: a name with a point in it is tried as a file first. */
function ownersOfLink(said: CodeOwners, path: string): readonly string[] {
  const [first, second] = path.slice(path.lastIndexOf('/') + 1).includes('.') ? [said.of(path), () => said.ofFolder(path)] : [said.ofFolder(path), () => said.of(path)]
  return first.length > 0 ? first : second()
}

/** For each document that speaks of code: the owners of that code, with how many of its links and sources are to theirs, the most first. */
export function ownersOfDocuments(said: ProjectOwners['said'], links: ProjectLinks['links']): Map<string, Array<{ name: string; links: number }>> {
  const counts = new Map<string, Map<string, { name: string; links: number }>>()
  for (const l of links) {
    const file = l.repositoryId ? said.get(l.repositoryId) : undefined
    if (!file) continue
    for (const name of ownersOfLink(file, l.targetPath)) {
      let of = counts.get(l.documentId)
      if (!of) counts.set(l.documentId, (of = new Map()))
      const known = of.get(codeOwnerKey(name))
      if (known) known.links++
      else of.set(codeOwnerKey(name), { name, links: 1 })
    }
  }
  return new Map([...counts].map(([id, of]) => [id, [...of.values()].sort((a, b) => b.links - a.links || compareNames(a.name, b.name))]))
}

/**
 * The code that the project's documents speak of: what they link to, and what their rules name as a source. A feature that a
 * recovery run wrote has only the latter; the links are in the design document beside it.
 */
async function codeSpokenOf(tx: OrgTx, projectId: string): Promise<Pick<ProjectLinks, 'repositories' | 'links'>> {
  const { repositories, links } = await readProject(tx, projectId)
  if (repositories.length === 0) return { repositories, links }
  const sources = await tx.named('specs.code_owners.rule_sources')<ProjectLinks['links'][number]>`
    with code as materialized (
      select source_id, path, repository_id from requirement_source_code where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id is not null
    ), sources as materialized (
      select id, document_id from requirement_sources
      where org_id = ${tx.orgId} and id = any(array(select source_id from code)) and activated_at is not null and removed_at is null and anchor_gone_at is null
    )
    select s.document_id as "documentId", c.path as "targetPath", c.repository_id as "repositoryId"
    from code c join sources s on s.id = c.source_id
    join spec_documents d on d.org_id = ${tx.orgId} and d.id = s.document_id
    left join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id
    where d.deleted_at is null and d.retired_at is null and d.code_release_id is null and (d.spec_id is null or sp.deleted_at is null)`
  return { repositories, links: [...links, ...sources] }
}

/** Who may know each document because its code is theirs: the people behind its owners, those with the most of it first. */
export async function peopleOfDocuments(db: Db, tx: OrgTx, project: SpecsProjectRef, people: People): Promise<Map<string, string[]>> {
  const { repositories, links } = await codeSpokenOf(tx, project.id)
  if (repositories.length === 0) return new Map()
  const o = await projectOwners(db, tx, project, { repositories, people })
  const out = new Map<string, string[]>()
  for (const [documentId, owners] of ownersOfDocuments(o.said, links)) {
    const ids = [...new Set(owners.flatMap(({ name }) => (o.matches.get(codeOwnerKey(name))?.people ?? []).map((p) => p.id)))]
    if (ids.length > 0) out.set(documentId, ids)
  }
  return out
}

const OWNERS_OF_SPEC = 50

/** The owners of the code that a spec speaks of: its own documents, and the features it changes. */
export async function ownersOfSpec(db: Db, tx: OrgTx, project: SpecsProjectRef, specId: string): Promise<SpecCodeOwners['owners']> {
  const { repositories, links } = await codeSpokenOf(tx, project.id)
  if (repositories.length === 0) return []
  const rows = await tx.named('specs.code_owners.spec_documents')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null
    union select document_id from spec_feature_links where org_id = ${tx.orgId} and spec_id = ${specId}`
  const documents = new Set(rows.map((r) => r.id))
  const own = links.filter((l) => documents.has(l.documentId)).map((l) => ({ ...l, documentId: specId }))
  if (own.length === 0) return []
  const o = await projectOwners(db, tx, project, { repositories })
  return (ownersOfDocuments(o.said, own).get(specId) ?? []).slice(0, OWNERS_OF_SPEC).map(({ name, links: n }) => ({ name, links: n, people: (o.matches.get(codeOwnerKey(name))?.people ?? []).slice(0, CODE_OWNER_LIMITS.people).map(personJson) }))
}
