/**
 * The look at the places where skills came from (BLD-7), once a day and when a person asks for it: is there a newer version, how many lines of it are
 * different, does what somebody changed here stand against it, and is the repository still what it was. Nothing of the newer version comes in: a person
 * compares it and takes it (`newer.ts`), and then somebody else approves it.
 *
 * On a day on which nothing changed it is one request for each repository, however many skills came from it.
 */
import { isMarked } from '@nexgile/agent-spec/skills'
import type { StudioSkillRef, StudioSourceProblem } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import { ApiError } from '../../../http/errors.ts'
import { ConnectedPlace, repositoryOf, type RepositoryEnv } from '../connected-place.ts'
import { incoming, type Incoming } from '../incoming.ts'
import type { SkillPlace } from '../place.ts'
import { licenceNotices, SkillsInRepository, sumIn } from '../repository.ts'
import { readAddress, type KnownRef } from './address.ts'
import { nameNow, OpenPlace, ownerOf, type OpenRules } from './open-place.ts'
import { isAllowed, ruleOf } from './rule.ts'
import * as db from './store.ts'
import { versus, type SkillFiles } from './versus.ts'

export interface LookEnv extends RepositoryEnv {
  db: Db
  /** How requests to addresses outside leave the service. */
  open: () => OpenRules
}

const HOUR = 3_600_000
export const LOOK_EVERY_MS = 24 * HOUR
/** The page of a repository says that it has another name now. It is asked when something changed, and else once a month in place of the names of its branches. */
const NAME_EVERY_MS = 30 * LOOK_EVERY_MS
const SHORTEST_WAIT_MS = 5 * 60_000

type Followed = db.Follow & { standing: db.Standing }
type Found = Pick<db.Follow, 'newestCommit' | 'newestSum' | 'newer' | 'problem' | 'problemSince'>

/** What keeps everybody from looking there now. */
class NoLook extends Error {
  override readonly name = 'NoLook'
  constructor(readonly code: StudioSourceProblem, readonly waitMs: number | null = null) {
    super(code)
  }
}

export const filesOfIncoming = (folder: Pick<Incoming, 'file' | 'files'>): SkillFiles => new Map([['SKILL.md', folder.file], ...folder.files.map(({ path, content }): [string, string] => [path, content])])

/** Looks at one source. `asked`: a person wants to know it now, so all of it is asked again. */
export async function lookAtSource(env: LookEnv, orgId: string, sourceId: string, asked = false): Promise<'looked' | 'failed' | 'gone'> {
  const at = new Date(env.now())
  const read = await env.db.withOrg(orgId, async (tx) => {
    const source = await db.findSource(tx, sourceId)
    if (!source) return null
    const follows = await db.followsAt(tx, sourceId)
    if (follows.length === 0) {
      await db.forgetSource(tx, sourceId)
      return null
    }
    // it was connected, and is not any more
    const repository = source.repositoryId === null ? null : await repositoryOf(tx, source.repositoryId).catch((err: unknown) => {
      if (err instanceof ApiError) return null
      throw err
    })
    return { source, follows, repository, rule: await ruleOf(tx) }
  }, { name: 'studio.skills.read_source' })
  if (!read) return 'gone'
  const { source, follows, repository, rule } = read
  const looked: db.SourceLooked = { problem: null, problemSince: null, problemTo: null, tries: 0, lookedAt: at, namedAt: source.namedAt, cloneUrl: source.cloneUrl, abilities: source.abilities, next: new Date(at.getTime() + LOOK_EVERY_MS) }
  const say = (code: StudioSourceProblem, to: string | null = null) => Object.assign(looked, { problem: code, problemTo: to, problemSince: source.problem === code && source.problemTo === to ? source.problemSince : at })

  const found = new Map<string, Found>()
  try {
    if (source.repositoryId !== null) {
      if (!repository) throw new NoLook('not_connected')
      await lookThere(env, new ConnectedPlace(env, { orgId }, repository), follows, orgId, asked, found)
      if (repository.fullName !== source.name) say(ownerOf(repository.fullName) === ownerOf(source.name) ? 'renamed' : 'other_owner', repository.htmlUrl)
    } else {
      const address = readAddress(source.address)
      if (!address.ok) throw new NoLook('gone')
      if (!isAllowed(rule, source.address)) throw new NoLook('not_allowed')
      const place = new OpenPlace(env.open(), address.address, source.cloneUrl === null ? null : { cloneUrl: source.cloneUrl, abilities: source.abilities })
      const isNameDue = source.namedAt === null || at.getTime() - source.namedAt.getTime() >= NAME_EVERY_MS
      // one request a day: once a month it asks for the name, when the last look found all in order
      const isOnlyName = !asked && isNameDue && source.problem === null && source.lookedAt !== null && at.getTime() - source.lookedAt.getTime() < 2 * LOOK_EVERY_MS
      const isChanged = isOnlyName ? false : await lookThere(env, place, follows, orgId, asked, found)
      Object.assign(looked, { cloneUrl: place.cloneUrl, abilities: place.abilities })
      const wasNamed = source.problem === 'renamed' || source.problem === 'other_owner'
      if (asked || isNameDue || isChanged) {
        const now = await nameNow(env.open(), address.address)
        if (now !== undefined) looked.namedAt = at
        if (now) say(ownerOf(now.repository) === ownerOf(source.address) ? 'renamed' : 'other_owner', now.repository)
        else if (now === undefined && wasNamed) say(source.problem!, source.problemTo)
      } else if (wasNamed) say(source.problem!, source.problemTo)
    }
  } catch (err) {
    const no = err instanceof NoLook ? err : noLookOf(err)
    if (no === null) throw err
    say(no.code)
    const tries = source.tries + 1
    // the longer nobody answers, the seldomer somebody asks: after 1, 2, 4, … hours, and then once a day
    const wait = no.code === 'not_allowed' ? LOOK_EVERY_MS : no.waitMs ?? HOUR * 2 ** Math.min(tries - 1, 5)
    Object.assign(looked, { tries, lookedAt: source.lookedAt, next: new Date(at.getTime() + Math.min(LOOK_EVERY_MS, Math.max(SHORTEST_WAIT_MS, wait))) })
  }
  await env.db.withOrg(orgId, async (tx) => {
    await db.keepSource(tx, sourceId, looked)
    for (const follow of follows) if (found.has(follow.textId)) await db.keepFollow(tx, follow, found.get(follow.textId)!)
  }, { name: 'studio.skills.keep_look' })
  return looked.tries === 0 ? 'looked' : 'failed'
}

function noLookOf(err: unknown): NoLook | null {
  if (!(err instanceof ApiError)) return null
  const { reason, retryAfterSeconds } = (err.details ?? {}) as { reason?: string; retryAfterSeconds?: number }
  const wait = typeof retryAfterSeconds === 'number' ? retryAfterSeconds * 1000 : null
  if (reason === 'address_busy') return new NoLook('busy', wait)
  if (reason === 'not_open' || reason === 'own_network' || reason === 'no_git' || err.code === 'not_found') return new NoLook('gone')
  // a part that is switched off, a sign-in that is over, a right that is missing
  if (err.code === 'feature_disabled' || err.code === 'conflict') return new NoLook('not_connected')
  return new NoLook('away', reason === 'address_away' ? null : wait)
}

// ── what is there ────────────────────────────────────────────────────────────

/** Where a branch, a tag or the default branch stands now. */
interface Target {
  commit: string
  /** Another tag than the one that was taken. */
  tag: string | null
}

/** Whether something is different from the last look. */
async function lookThere(env: LookEnv, place: SkillPlace, follows: readonly Followed[], orgId: string, asked: boolean, found: Map<string, Found>): Promise<boolean> {
  const at = new Date(env.now())
  const targets = place instanceof OpenPlace ? await targetsByName(place, follows) : await targetsOneByOne(place, follows)
  const keep = (follow: Followed, now: Partial<Found>) => {
    const problem = now.problem ?? null
    found.set(follow.textId, {
      newestCommit: follow.newestCommit, newestSum: follow.newestSum, newer: null, ...now,
      problem, problemSince: problem === null ? null : follow.problem === problem ? follow.problemSince : at,
    })
  }
  const waiting: Array<Followed & { target: Target }> = []
  for (const follow of follows) {
    const target = targets.get(follow.textId) ?? null
    if (target === null) keep(follow, { problem: 'no_ref', newer: follow.newer })
    else if (asked || target.commit !== follow.newestCommit || target.tag !== (follow.newer?.tag ?? null) || follow.problem === 'no_ref' || (follow.newer !== null && follow.newer.ownOf !== follow.standing.version)) waiting.push({ ...follow, target })
  }
  const skills = new SkillsInRepository(place)
  for (const [commit, group] of Map.groupBy(waiting, ({ target }) => target.commit)) {
    const sums = await sumsAt(skills, commit, [...new Set(group.map(({ folder }) => folder))])
    for (const follow of group) {
      const { standing, target } = follow
      const newestSum = sums.get(follow.folder) ?? null
      const seen = { newestCommit: commit, newestSum }
      if (newestSum === null) {
        keep(follow, { ...seen, problem: 'no_folder' })
        continue
      }
      if (newestSum === follow.leftSum || standing.sums.includes(newestSum)) {
        keep(follow, seen)
        continue
      }
      const skill = await skills.one(commit, follow.folder)
      if (skill.mistakes.length > 0) {
        keep(follow, { ...seen, problem: 'unreadable' })
        continue
      }
      const folder = await incoming(skill, standing.name, licenceNotices(skill.licence))
      const { base, mine } = await env.db.withOrg(orgId, (tx) => db.sidesOf(tx, follow.textId, standing), { name: 'studio.skills.sides' })
      const { files, own } = await versus(standing.name, base, mine, filesOfIncoming(folder))
      if (files.length === 0) {
        keep(follow, seen)
        continue
      }
      const newer: db.Newer = {
        commit, tag: target.tag, sum: newestSum, since: follow.newer?.sum === newestSum ? follow.newer.since : at.toISOString(), files: files.length, lines: files.reduce((sum, { added, removed }) => sum + added + removed, 0),
        own, ownOf: standing.version, marked: new Set(folder.notices.filter(isMarked).map(({ code }) => code)).size,
      }
      const isTag = follow.ref.kind === 'tag'
      const isOther = !isTag && standing.originCommit !== null && (await place.isAbove(standing.originCommit, commit)) === 'gone'
      keep(follow, { ...seen, newer, ...(isOther && { problem: 'other_history' as const }), ...(isTag && target.tag === null && { problem: 'tag_moved' as const }) })
    }
  }
  return waiting.length > 0
}

/** The sums of folders of one commit. Of many folders the whole repository is listed at once. */
async function sumsAt(skills: SkillsInRepository, commit: string, folders: readonly string[]): Promise<Map<string, string | null>> {
  if (folders.length > 2) {
    const all = await skills.place.tree(commit, '').catch((err: unknown) => {
      if (err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === 'repository_too_large') return null
      throw err
    })
    if (all) return new Map(folders.map((folder) => [folder, sumIn(all.entries, folder)]))
  }
  const out = new Map<string, string | null>()
  for (const folder of folders) out.set(folder, await skills.sumOf(commit, folder))
  return out
}

/** All with one question: at which commits the branches and tags are. */
async function targetsByName(place: OpenPlace, follows: readonly Followed[]): Promise<Map<string, Target>> {
  const prefixes = new Set(['HEAD'])
  for (const { ref } of follows) {
    if (ref.kind === 'branch') prefixes.add(`refs/heads/${ref.name}`)
    if (ref.kind === 'tag') prefixes.add(`refs/tags/${numbered(ref.name!)?.before ?? ref.name}`)
  }
  const refs = await place.names([...prefixes])
  const byName = new Map(refs.map(({ name, sha }) => [name, sha]))
  return new Map(follows.flatMap(({ textId, ref }): Array<[string, Target]> => {
    if (ref.kind === 'tag') {
      const newest = newestTag(ref.name!, refs)
      const commit = byName.get(`refs/tags/${newest ?? ref.name}`)
      return commit === undefined ? [] : [[textId, { commit, tag: newest }]]
    }
    const commit = byName.get(ref.kind === 'branch' ? `refs/heads/${ref.name}` : 'HEAD')
    return commit === undefined ? [] : [[textId, { commit, tag: null }]]
  }))
}

/** A connected repository is asked for each branch by its host's own interface. Which tags it has nobody asks there. */
async function targetsOneByOne(place: SkillPlace, follows: readonly Followed[]): Promise<Map<string, Target>> {
  const keyOf = ({ kind, name }: StudioSkillRef) => (kind === 'branch' || kind === 'tag' ? `${kind} ${name}` : 'default')
  const commits = new Map<string, string | null>()
  for (const { ref } of follows) {
    if (commits.has(keyOf(ref))) continue
    const behind = ref.kind === 'branch' || ref.kind === 'tag' ? { is: 'ref' as const, kind: ref.kind, name: ref.name!, path: '' } : { is: 'nothing' as const }
    commits.set(keyOf(ref), await place.choose(behind).then(({ commit }) => commit, (err: unknown) => {
      if (err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === 'no_ref') return null
      throw err
    }))
  }
  return new Map(follows.flatMap(({ textId, ref }): Array<[string, Target]> => { const commit = commits.get(keyOf(ref))!; return commit === null ? [] : [[textId, { commit, tag: null }]] }))
}

// ── tags ─────────────────────────────────────────────────────────────────────

/** `v1.4.2`: what stands before its number, and the number. Null: it has none. */
function numbered(tag: string): { before: string; number: number[]; after: string } | null {
  const [, before, number, after] = /^(.*?)(\d+(?:\.\d+)*)(.*)$/s.exec(tag) ?? []
  // a name such as `release-2026-12-30` counts by all of its numbers
  if (number === undefined) return null
  const dates = /^((?:-\d+)+)$/.exec(after!)?.[1]
  return { before: before!, number: `${number}${dates ?? ''}`.split(/[.-]/).map(Number), after: dates === undefined ? after! : '' }
}
/** The newest tag that is written like this one, when it is another one: of `v1.4` neither `v2.0-beta` nor `docs-v2`. */
export function newestTag(tag: string, refs: ReadonlyArray<Pick<KnownRef, 'name'>>): string | null {
  const own = numbered(tag)
  if (!own) return null
  const later = (a: readonly number[], b: readonly number[]): number => {
    for (let at = 0; at < Math.max(a.length, b.length); at++) if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) - (b[at] ?? 0)
    return 0
  }
  let [best, number] = [null as string | null, own.number]
  for (const { name } of refs) {
    if (!name.startsWith('refs/tags/')) continue
    const other = numbered(name.slice('refs/tags/'.length))
    if (!other || other.before !== own.before || other.after !== own.after || later(other.number, number) <= 0) continue
    ;[best, number] = [name.slice('refs/tags/'.length), other.number]
  }
  return best
}
