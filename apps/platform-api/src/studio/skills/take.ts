/**
 * What stands at a place outside, and several of its skills into the library with one press (BLD-7). A person sees each with its files, its licence and
 * what the look has found. All that they tick comes in with one transaction, from the commit that they saw, and waits: nothing of it can be taken into a
 * project before somebody else has approved it.
 */
import { idProblem } from '@nexgile/agent-spec/schema'
import type { FoundSkill, SkillNotice } from '@nexgile/agent-spec/skills'
import { noBidiControls, STUDIO_SKILL_LIMITS as L, type StudioSkillFound, type StudioSkillLookFor, type StudioSkillRef, type StudioSkillsFound, type StudioSkillsTake, type StudioSkillsTaken } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { tellKeptWaits } from '../second-person.ts'
import { noText, type Writer } from '../texts/service.ts'
import * as texts from '../texts/store.ts'
import { requireIn, unitForNew } from '../units/rights.ts'
import { holdTree } from '../units/store.ts'
import { ConnectedPlace } from './connected-place.ts'
import { incoming, listOfFiles, type Incoming } from './incoming.ts'
import { conflict, followThem, insertNew, insertNext, nameTaken, ownerFrom, sumOf, type Came, type Given } from './put.ts'
import { licenceNotices, SkillsInRepository, type SkillHere } from './repository.ts'
import type { SkillsEnv } from './service.ts'
import * as db from './store.ts'
import { isElsewhere, sourceOf, whereIs } from './where.ts'

const ELSEWHERE: SkillNotice = { code: 'commit_elsewhere', file: 'SKILL.md' }
/** What a person has to know of a place, beside what the look at the files finds. */
export const noticesOf = (skill: Pick<SkillHere, 'licence' | 'files' | 'folder'>, isApart: boolean): SkillNotice[] => [...(isApart ? [ELSEWHERE] : []), ...licenceNotices(skill)]

/** A branch can have a name that reads as another one on a page. Nobody follows it, and the default branch is followed without its name. */
function readableRef(ref: StudioSkillRef): StudioSkillRef {
  if (ref.name === null || noBidiControls(ref.name)) return ref
  if (ref.kind === 'default') return { ...ref, name: null }
  throw new ApiError('not_found', 'The name of this branch or tag holds signs that change the order of its letters, so nobody follows it.', { details: { reason: 'no_ref' } })
}

/** What stands there, before anything of it comes in. */
export async function lookAt(env: SkillsEnv, orgId: string, by: Writer, { repositoryId, address, ref: said, folder }: z.output<typeof StudioSkillLookFor>): Promise<StudioSkillsFound> {
  const where = await whereIs(env, orgId, by, repositoryId !== undefined ? { repositoryId } : { address: address! }, true)
  const { place } = where
  const { ref: there, commit, path } = place instanceof ConnectedPlace && repositoryId !== undefined ? { ...(await place.chooseNamed(said)), path: folder } : await place.choose(where.behind)
  const ref = readableRef(there)
  const here = await new SkillsInRepository(place).skills(commit, path, L.found)
  const [isApart, changes, has] = await Promise.all([
    isElsewhere(place, ref, commit), place.changes(commit, here.skills.map((skill) => skill.folder)),
    env.db.withOrg(orgId, (tx) => db.skillsNamed(tx, here.skills.map(({ name }) => name)), { userId: by.userId, name: 'studio.skills.found' }),
  ])
  const found: StudioSkillFound[] = []
  for (const skill of here.skills) {
    const there = has.get(skill.name)
    const folderOfIt = skill.mistakes.length > 0 ? null : await incoming(skill, skill.name, noticesOf(skill, isApart))
    const files = [...skill.files].map(([at, bytes]) => ({ path: at, sizeBytes: bytes.byteLength, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') }))
    const changed = changes.get(skill.folder)
    found.push({
      folder: skill.folder, name: skill.name, description: skill.description, notes: skill.notes, mistakes: skill.mistakes, notices: folderOfIt?.notices ?? [],
      list: listOfFiles(files), sizeBytes: files.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0), licence: skill.licence, changed: changed ? { at: changed.at.toISOString(), isOlder: changed.isOlder } : null,
      has: there?.isSeen ? { id: there.id, title: there.title, newest: there.newest, same: folderOfIt !== null && there.sum === sumOf(folderOfIt) } : null,
    })
  }
  return { commit, url: place.pageOf(commit), repository: { id: where.repositoryId, name: place.name, url: where.page, host: place.host, before: where.before }, ref, folder: here.folder, skills: found, isMore: here.isMore }
}

/** A skill that nobody can take in says why, with its folder. */
export function refuseMistakes({ folder, mistakes }: Pick<FoundSkill, 'folder' | 'mistakes'>): void {
  const [first] = mistakes
  if (!first) return
  throw new ApiError('validation_failed', first.file === '' ? first.message : `${first.file}: ${first.message}`, { details: { reason: 'skill', folder, mistakes: mistakes.slice(0, 100), total: mistakes.length } })
}
/** Names the skill about which an answer speaks, because several were asked for. */
async function about<T>(which: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    throw new ApiError(err.code, err.message, { details: { ...(err.details as object | undefined), ...which } })
  }
}

export async function takeSkills(env: SkillsEnv, orgId: string, by: Writer, { from, ref, commit, skills, owner, note, unitId: said }: z.output<typeof StudioSkillsTake>): Promise<StudioSkillsTaken> {
  const where = await whereIs(env, orgId, by, from.kind === 'git' ? { repositoryId: from.repositoryId } : { address: from.address })
  const isApart = await isElsewhere(where.place, ref, commit)
  const read = await new SkillsInRepository(where.place).these(commit, skills.map(({ folder }) => folder))
  const wanted: Array<(typeof skills)[number] & Given & { came: Came; wish: string; named: (name: string) => Promise<Incoming> }> = []
  for (const [at, one] of skills.entries()) {
    const skill = read[at]!
    refuseMistakes(skill)
    const wish = one.name ?? skill.name
    const problem = one.version ? null : idProblem(wish)
    if (problem !== null) throw new ApiError('validation_failed', problem, { details: { reason: 'skill', folder: one.folder, field: `skills.${at}.name` } })
    wanted.push({
      ...one, wish, named: (name) => incoming(skill, name, noticesOf(skill, isApart)), source: sourceOf(where, skill, ref, commit),
      came: { where, ref, commit, folder: one.folder, sum: skill.sum },
    })
  }
  const names = wanted.filter(({ version }) => !version).map(({ wish }) => wish)
  const twice = names.findIndex((name, at) => names.indexOf(name) !== at)
  if (twice >= 0) throw conflict('name_twice', `Two of these skills have the name "${names[twice]}". Give one of them another name.`, { name: names[twice] })
  const ids = wanted.flatMap(({ version }) => (version ? [version.id] : []))
  if (new Set(ids).size !== ids.length) throw new ApiError('validation_failed', 'Two of these would be the next version of the same skill.', { details: { reason: 'one_skill_twice' } })

  // of one moment: by it the page finds what came in together
  const at = env.now()
  const once = { ...env, now: () => at }
  return env.db.withOrg(orgId, async (tx) => {
    // the units first, as whoever closes one: a skill of it belongs to the unit above then. Then the texts in one order, then the names of the library
    await holdTree(tx, 'use')
    const held = new Map<string, texts.HeldText>()
    for (const { folder, version } of [...wanted].sort((a, b) => ((a.version?.id ?? '') < (b.version?.id ?? '') ? -1 : 1))) {
      if (!version) continue
      await about({ folder }, async () => {
        const text = await texts.lockText(tx, version.id, 'change')
        if (!text) throw noText()
        await requireIn(tx, by, text.unitId, 'change', 'studio.package.edit')
        held.set(version.id, text)
      })
    }
    const isNew = names.length > 0
    const unitId = isNew ? await unitForNew(tx, by, said, 'studio.package.edit') : null
    const answers = !isNew || owner === undefined ? { id: by.userId, role: null } : await ownerFrom(tx, owner)
    const taken = await texts.namesInUse(tx)
    const there = await db.skillsNamed(tx, [...names, ...[...held.values()].map(({ name }) => name)])

    const out: StudioSkillsTaken['skills'] = []
    const followed: Array<{ id: string; came: Came }> = []
    for (const { folder, title, version, wish, named, source, came } of wanted) {
      await about({ folder }, async () => {
        const text = version && held.get(version.id)!
        if (version && text) {
          const own = await named(text.name)
          const now = there.get(text.name)!
          const isSame = now.sum === sumOf(own)
          if (!isSame && version.base !== text.newest) throw conflict('newer_version', 'Somebody wrote a newer version of this skill.', { base: version.base, currentVersion: text.newest, id: version.id })
          // the same files are no new version, and from now on it is known where they come from
          if (isSame) await texts.setOrigin(tx, version.id, text.newest, came.sum)
          const number = isSame ? text.newest : await insertNext(once, tx, by, version.id, text, own, { title: now.title, note, from: text.newest, source, came, tellsLater: true })
          out.push({ folder, id: version.id, name: text.name, version: number, wasThere: isSame })
          followed.push({ id: version.id, came })
          return
        }
        const other = there.get(wish)
        if (other) {
          // also the same request once more, whose answer never came back
          if (!other.isSeen || other.sum !== sumOf(await named(wish))) throw nameTaken(wish, other)
          out.push({ folder, id: other.id, name: wish, version: other.newest, wasThere: true })
          return
        }
        const { id, name } = await insertNew(once, tx, by, taken, { title, note, unitId, owner: answers, name: wish, named, source, came, tellsLater: true })
        out.push({ folder, id, name, version: 1, wasThere: false })
        followed.push({ id, came })
      })
    }
    await followThem(once, tx, followed)
    // in the order in which they were asked for
    await tellKeptWaits(once, tx, by.userId, 'skill', out.filter(({ wasThere }) => !wasThere).map(({ id }) => id))
    return { skills: out }
  }, { userId: by.userId, name: 'studio.skills.take' })
}
