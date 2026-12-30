/**
 * A newer version of a skill from the place where it came from (BLD-7). A person compares it with what the library has, line by line, and takes it: then
 * it is the next version, and waits like every other. What somebody changed here stays. Where the newer version changes the same lines, the person says
 * for each file which ones count.
 */
import { bytesOfWords, isNoText } from '@nexgile/agent-spec/files'
import { isProgram } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_SKILL_SOURCE_LIMITS, type StudioSkill, type StudioSkillChange, type StudioSkillNewer, type StudioSkillRef, type StudioSkillTakeNewer } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../../http/errors.ts'
import type { StudioEnv } from '../../projects/service.ts'
import { noText, type Writer } from '../../texts/service.ts'
import * as texts from '../../texts/store.ts'
import { noUnitRight, requireIn } from '../../units/rights.ts'
import { mayInUnit } from '../../units/store.ts'
import { repositoryOf } from '../connected-place.ts'
import { incoming, skillOf } from '../incoming.ts'
import { conflict, followThem, insertNext } from '../put.ts'
import { SkillsInRepository, type SkillHere } from '../repository.ts'
import { getSkill, type Caller, type SkillsEnv } from '../service.ts'
import { findSkill, skillsAmong } from '../store.ts'
import { noticesOf, refuseMistakes } from '../take.ts'
import { addressOf, sourceOf, whereIs, type Where } from '../where.ts'
import { filesOfIncoming, lookAtSource } from './follow.ts'
import { requireAllowed, ruleOf } from './rule.ts'
import * as db from './store.ts'
import { filesAfter, upstreamOf, versus, type SkillFiles, type Versus } from './versus.ts'

const noSource = () => conflict('no_source', 'Nobody looks for a newer version of this skill: it does not come from a repository.')
const noNewer = () => new ApiError('not_found', 'There is no newer version of this skill where it came from.', { details: { reason: 'no_newer' } })

interface Compared {
  title: string
  follow: db.Follow
  newer: db.Newer
  standing: db.Standing
  where: Where
  ref: StudioSkillRef
  theirs: SkillHere
  /** The newer version under the name that the skill has here. */
  files: SkillFiles
  notices: StudioSkillNewer['notices']
  sides: Awaited<ReturnType<typeof db.sidesOf>>
  versus: Versus
}
async function compared(env: SkillsEnv, orgId: string, by: Writer, id: string): Promise<Compared> {
  const { title, follow, source, standing, sides } = await env.db.withOrg(orgId, async (tx) => {
    const row = await findSkill(tx, id)
    if (!row) throw noText()
    if (!mayInUnit(row, 'change')) throw noUnitRight('studio.package.edit', row.unitId)
    const follow = await db.findFollow(tx, id)
    if (!follow) throw noSource()
    if (!follow.newer) throw noNewer()
    const standing = (await db.standingOf(tx, id))!
    return { title: row.title, follow, source: (await db.findSource(tx, follow.sourceId))!, standing, sides: await db.sidesOf(tx, id, standing) }
  }, { userId: by.userId, name: 'studio.skills.newer' })
  const newer = follow.newer!
  const where = await whereIs(env, orgId, by, source.repositoryId === null ? { address: source.address } : { repositoryId: source.repositoryId })
  const theirs = await new SkillsInRepository(where.place).one(newer.commit, follow.folder)
  refuseMistakes(theirs)
  const folder = await incoming(theirs, standing.name, noticesOf(theirs, false))
  const files = filesOfIncoming(folder)
  // a newer version of a commit stands on the default branch
  const ref: StudioSkillRef = follow.ref.kind === 'tag' ? { kind: 'tag', name: newer.tag ?? follow.ref.name } : follow.ref.kind === 'commit' ? { kind: 'default', name: null } : follow.ref
  return { title, follow, newer, standing, where, ref, theirs, files, notices: folder.notices, sides, versus: await versus(standing.name, sides.base, sides.mine, files) }
}

export async function newerOf(env: SkillsEnv, orgId: string, by: Writer, id: string): Promise<StudioSkillNewer> {
  const { newer, standing, where, ref, theirs, notices, sides, versus: { files, own } } = await compared(env, orgId, by, id)
  return {
    commit: newer.commit, url: where.place.pageOf(newer.commit), ref, since: newer.since, version: standing.version, base: standing.newest, own, notices, licence: theirs.licence, licenceBefore: sides.licence,
    files: shownFiles(files),
  }
}

/** The files of a comparison as the page gets them: a text for which the answer has no room stays out, and says so. */
export function shownFiles(files: Versus['files']): StudioSkillNewer['files'] {
  let room: number = STUDIO_SKILL_SOURCE_LIMITS.shownCharacters
  return files.map(({ path, change, added, removed, own, before, after, kept }) => {
    const texts = [before, after, kept]
    const [isText, length] = [texts.every((text) => text === null || !isNoText(text)), texts.reduce((sum, text) => sum + (text?.length ?? 0), 0)]
    const isLong = isText && length > room
    const isShown = isText && !isLong
    if (isShown) room -= length
    return { path, change, added, removed, own, isProgram: isProgram(path), before: isShown ? before : null, after: isShown ? after : null, kept: isShown ? kept : null, isLong }
  })
}
/** Whose places count in each file, as the person said it. Refuses when they said nothing about one in which both sides changed the same place. */
export function sidesSaid({ files }: Versus, choices: z.output<typeof StudioSkillTakeNewer>['choices']): (path: string) => boolean {
  const said = new Map(choices.map(({ path, side }) => [path, side]))
  const open = files.filter(({ path, own }) => own === 'against' && !said.has(path)).map(({ path }) => path)
  if (open.length > 0) throw conflict('own_changes', 'Somebody changed the same lines here. Say for each of these files which ones count.', { files: open.slice(0, 100), total: open.length })
  return (path) => said.get(path) === 'own'
}

export async function takeNewer(env: SkillsEnv, orgId: string, by: Caller, id: string, { base, commit, choices, note }: z.output<typeof StudioSkillTakeNewer>): Promise<StudioSkill> {
  const { title, newer, standing, where, ref, theirs, files, sides, versus: found } = await compared(env, orgId, by, id)
  if (base !== standing.newest) throw newerVersion(base, standing.newest)
  if (commit !== newer.commit) throw conflict('newer_source', 'A still newer version is there. Look at that one.', { commit: newer.commit })
  const after = filesAfter(sides.mine, found, sidesSaid(found, choices))
  // it is read once more like the folder of a stranger: put together, it can be something that neither of the two was
  const folder = await incoming(skillOf(new Map([...after].map(([path, content]) => [path, bytesOfWords(content)]))), standing.name, noticesOf(theirs, false))
  const here = filesOfIncoming(folder)
  const isSame = here.size === sides.mine.size && [...here].every(([path, content]) => sides.mine.get(path) === content)
  const came = { where, ref, commit, folder: theirs.folder, sum: theirs.sum }

  return env.db.withOrg(orgId, async (tx) => {
    const held = await texts.lockText(tx, id, 'change')
    if (!held) throw noText()
    await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
    // somebody was faster, perhaps with this same press
    if (held.newest !== standing.newest) throw newerVersion(base, held.newest)
    if ((await db.findFollow(tx, id))?.newer?.commit !== commit) throw noNewer()
    // the own places count everywhere, and nothing else is new
    if (isSame) await db.leaveNewer(tx, id, theirs.sum)
    else {
      await insertNext(env, tx, by, id, held, folder, { title, note, from: standing.version, source: sourceOf(where, theirs, ref, commit), came, upstream: upstreamOf(here, files) })
      await followThem(env, tx, [{ id, came }])
    }
    return getSkill(tx, by, id)
  }, { userId: by.userId, name: 'studio.skills.take_newer' })
}
const newerVersion = (base: number, currentVersion: number) => conflict('newer_version', 'Somebody wrote a newer version of this skill.', { base, currentVersion })

/** Now, and not once a day. */
export async function lookAgain(env: SkillsEnv, orgId: string, by: Caller, id: string): Promise<StudioSkill> {
  const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { userId: by.userId, name: 'studio.skills.look_again' })
  const sourceId = await inOrg(async (tx) => {
    const row = await findSkill(tx, id)
    if (!row) throw noText()
    if (!mayInUnit(row, 'change')) throw noUnitRight('studio.package.edit', row.unitId)
    return (await db.findFollow(tx, id))?.sourceId
  })
  if (sourceId === undefined) throw noSource()
  await lookAtSource(env, orgId, sourceId, true)
  return inOrg((tx) => getSkill(tx, by, id))
}

/** What a person says about the place where a skill came from. The caller holds the skill, and has asked for the right to change it. */
export async function changeSource(env: Pick<StudioEnv, 'now'>, tx: OrgTx, id: string, said: NonNullable<z.output<typeof StudioSkillChange>['source']>): Promise<void> {
  const follow = await db.findFollow(tx, id)
  if (said.do === 'stop') {
    if (follow) await db.stopFollowing(tx, id)
    return
  }
  if (!follow) throw noSource()
  if (said.do === 'leave') {
    if (!follow.newer) throw noNewer()
    if (follow.newer.commit !== said.commit) throw conflict('newer_source', 'A still newer version is there. Look at that one.', { commit: follow.newer.commit })
    await db.leaveNewer(tx, id, follow.newer.sum)
    return
  }
  const source = (await db.findSource(tx, follow.sourceId))!
  if (source.problemTo === null) throw conflict('not_moved', 'This repository has the same address as before.')
  const at = new Date(env.now())
  const to = await (async () => {
    if (source.repositoryId !== null) {
      const { htmlUrl, fullName } = await repositoryOf(tx, source.repositoryId)
      return { address: htmlUrl, name: fullName }
    }
    const { repository, name } = addressOf(source.problemTo!)
    requireAllowed(await ruleOf(tx), repository)
    return { address: repository, name }
  })()
  const toId = await db.putSource(tx, { ...source, ...to, cloneUrl: null, at, next: at })
  // it is one repository: all of its skills go along that this person may change
  const others = (await db.followsAt(tx, source.id)).map(({ textId }) => textId)
  await db.moveFollows(tx, source.id, toId, (await skillsAmong(tx, others)).filter((row) => mayInUnit(row, 'change')).map((row) => row.id))
  if (toId !== source.id) await db.forgetSource(tx, source.id)
}
