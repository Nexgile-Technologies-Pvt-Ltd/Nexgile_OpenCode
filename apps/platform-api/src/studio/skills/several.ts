/**
 * Skills that came in together are looked at together (BLD-7): one page shows them, and one press decides about all of them. The rules are those of one
 * skill (`decide`): nobody approves what they wrote or what they have not seen, and when one of them cannot be decided about, none is.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_SKILL_SOURCE_LIMITS, type StudioSkillsDecide, type StudioSkillsDecided, type StudioSkillsTogether } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { type ForPeople, type TellEnv, tellKeptDecided } from '../second-person.ts'
import { noText } from '../texts/service.ts'
import { decideOne, mayDecide, type Caller } from './service.ts'
import * as db from './store.ts'

export async function decideAll(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, { decision, skills, reason }: z.output<typeof StudioSkillsDecide>): Promise<StudioSkillsDecided> {
  const concerns: ForPeople[] = []
  // held in one order, so that two people do not wait for each other in a circle
  for (const { id, version, seen } of [...skills].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    try {
      const one = await decideOne(env, tx, by, id, version, { decision, seen, reason })
      if (one) concerns.push(one)
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      // which one, by its place in the request: an answer never says an id back that may belong to somebody else
      throw new ApiError(err.code, err.message, { details: { ...(err.details as object | undefined), at: skills.findIndex((one) => one.id === id) } })
    }
  }
  // each writer once, about everything of theirs
  await tellKeptDecided(env, tx, by.userId, 'skill', decision, concerns)
  return { skills: skills.map(({ id, version }) => ({ id, version, state: decision === 'approve' ? 'open' : 'refused' })) }
}

export async function togetherWith(tx: OrgTx, by: Caller, id: string): Promise<StudioSkillsTogether> {
  const row = await db.findSkill(tx, id)
  if (!row) throw noText()
  const versions = await db.versionsOf(tx, id)
  // the newest one, whatever became of it: those that came with it may still wait when it is decided about
  const own = versions[0]!
  const source = own.source?.kind === 'git' ? own.source : null
  const others = source === null ? [] : await db.waitingWith(tx, { id, version: own.version }, STUDIO_SKILL_SOURCE_LIMITS.atOnce - 1)
  const skills = []
  // in the order of their titles, wherever a person came from
  const titleOf = ({ version }: (typeof others)[number]) => version.title.toLowerCase()
  for (const one of [{ row, version: own }, ...others].sort((a, b) => (titleOf(a) < titleOf(b) ? -1 : 1))) {
    const text = (await db.textAt(tx, one.row.id, one.version.version))!
    const { title, description, version, files, sizeBytes } = one.version
    skills.push({
      id: one.row.id, name: one.row.name, title, description, version, before: one.row.state === 'open' && one.row.version !== version ? one.row.version : null, files, programs: await db.programsAt(tx, one.row.id, version), sizeBytes: Number(sizeBytes),
      notices: text.notices, licence: (one.version.source?.kind === 'git' && one.version.source.licence) || null, mayDecide: await mayDecide(tx, by, one.row, one.version, one.row.waiting ?? version),
    })
  }
  return { from: source && { repository: source.repository, url: source.url, commit: source.commit }, writtenBy: person(own.writtenBy, own.writtenByName), writtenAt: own.writtenAt.toISOString(), skills }
}
