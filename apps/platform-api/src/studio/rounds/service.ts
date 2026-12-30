/**
 * Rounds of simulated users (QUA-4, docs/agents/simulated-users.md): what a person does. `told.ts` is the other side, what the Runtime tells.
 *
 * A round is an order for a connected Runtime (`../runtimes/orders.ts`). The Runtime plays the users, judges, and holds the limit of money; Studio
 * has no model. What was said is encrypted with the organisation's key, and is deleted with the order after 30 days.
 */
import type { OrgTx } from '@nexgile/db'
import { PersonaSchema, type Wish, WishSchema } from '@nexgile/agent-spec/schema'
import { READY, RoundReportSchema, userOf } from '@nexgile/agent-spec/simulate'
import { STUDIO_LINK_TAKEN_AS } from '@nexgile/agent-spec/studio-link'
import {
  STUDIO_RELEASE_LIMITS, STUDIO_ROUND_LIMITS as L, STUDIO_RUNTIME_LIMITS, type StudioRound, type StudioRoundList, type StudioRoundLook, type StudioRoundNew, type StudioRoundPlace, type StudioRoundTalk,
  type StudioRoundVerdict,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { knownVersion, openProject, type StudioActor } from '../projects/service.ts'
import { person, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { LINK_OF, makeOrder, readOrder, stopOrder, type OrderEnv, type OrderFailure } from '../runtimes/orders.ts'
import { costOfEach, findRound, findTalk, insertRound, listRounds, listTalks, NOTE_LABEL, roundJson, type RoundRow, setVerdict, talkId } from './store.ts'
import { openTalk } from './told.ts'

export interface RoundEnv extends OrderEnv {
  decryptForOrg: DecryptForOrg
}

const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

async function oneRound(tx: OrgTx, projectId: string, roundId: string): Promise<RoundRow> {
  const row = await findRound(tx, projectId, roundId)
  if (!row) throw new ApiError('not_found', `There is no such round. A round is deleted after ${L.days} days.`)
  return row
}

/** Why a round failed, when its Runtime said nothing. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the round within 15 minutes. Look whether its program runs and reaches Studio, and start again.',
  lost: 'The program of the Runtime stopped in the middle of the round, again and again. Its log says more. The conversations that were over by then are here.',
  key_taken_back: 'The Runtime was disconnected in the middle of the round. The conversations that were over by then are here.',
}

async function shown(env: Pick<RoundEnv, 'decryptForOrg'>, tx: OrgTx, row: RoundRow): Promise<{ round: StudioRound; common: string | null; models: Record<string, string> }> {
  const answer = row.order === 'done' || row.order === 'failed' ? ((await readOrder(env.decryptForOrg, tx, row.id))?.answer ?? null) : null
  const report = answer && 'result' in answer ? RoundReportSchema.safeParse(answer.result) : null
  const why = answer && 'message' in answer ? answer.message : (WHY[row.failed ?? 'lost'] ?? 'The Runtime could not do this round.')
  return { round: roundJson(row, why), common: report?.success ? report.data.common : null, models: report?.success ? report.data.models : {} }
}

/** The areas for tests of connected Runtimes whose settings take tests. */
async function placesOf({ now }: Pick<RoundEnv, 'now'>, tx: OrgTx): Promise<StudioRoundPlace[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return await tx.named('studio.rounds.places')<StudioRoundPlace>`
    select r.id as "runtimeId", r.name, a.value->>'id' as area, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere", coalesce(r.link, 0) < ${LINK_OF.simulate} as "isTooOld",
      case when jsonb_typeof(a.value->'models') = 'array' then (select coalesce(jsonb_agg(m->>'role' order by m->>'role'), '[]') from jsonb_array_elements(a.value->'models') m) end as roles
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.said->'takes' ?| ${textArray([...STUDIO_LINK_TAKEN_AS.simulate])}::text[] and (a.value->>'isTest')::boolean
    order by lower(r.name), r.id, area limit ${STUDIO_RELEASE_LIMITS.testPlaces}`
}

export async function roundList(env: RoundEnv, tx: OrgTx, projectId: string, before: string | null): Promise<StudioRoundList> {
  await openProject(tx, projectId)
  const rows = await listRounds(tx, projectId, before, L.list + 1)
  const rounds = await Promise.all(rows.slice(0, L.list).map(async (row) => (row.order === 'failed' ? (await shown(env, tx, row)).round : roundJson(row))))
  return { rounds, more: rows.length > L.list, places: await placesOf(env, tx), eachUsd: await costOfEach(tx, projectId) }
}

/** The users and the wishes of a round, as the files of this version have them. A Runtime would say the same after a minute. */
async function namedIn(tx: OrgTx, projectId: string, { version, users, wishes }: Pick<StudioRoundNew, 'version' | 'users' | 'wishes'>): Promise<Pick<StudioRound, 'users' | 'wishes'>> {
  const own = users.filter((name) => !name.startsWith(READY))
  const paths = [...own.map((id) => `personas/${id}.yaml`), ...wishes.map((id) => `wishes/${id}.yaml`)]
  const files = await readFiles(tx, projectId, version, paths)
  const values = await packageReading().values(files)
  const said = new Map(files.map(({ path }, index) => [path, values[index]]))
  const read = <T>(field: string, folder: string, id: string, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): T => {
    const path = `${folder}/${id}.yaml`
    if (!said.has(path)) throw wrong(field, `There is no file ${path} in version ${version}.`)
    const found = schema.safeParse(said.get(path))
    if (!found.success) throw wrong(field, `The file ${path} cannot be read. Repair it first: the page Code says what is wrong.`)
    return found.data
  }
  const wanted = wishes.map((id, index): Wish => read(`wishes.${index}`, 'wishes', id, WishSchema))
  return {
    users: users.map((name, index) => {
      const user = name.startsWith(READY) ? userOf(name, {}) : read(`users.${index}`, 'personas', name, PersonaSchema)
      if (!user) throw wrong(`users.${index}`, `There is no ready user "${name.slice(READY.length)}".`)
      return { name, title: user.title, attacks: user.attacks ?? false }
    }),
    wishes: wanted.map(({ id, title, refused = false }) => ({ id, title, refused })),
  }
}

export async function startRound(env: RoundEnv, tx: OrgTx, actor: StudioActor, projectId: string, body: StudioRoundNew): Promise<StudioRound> {
  const { runtimeId, area, version, users, wishes, turns, usd, atOnce, seed } = body
  await openProject(tx, projectId)
  await knownVersion(tx, projectId, version)
  const named = await namedIn(tx, projectId, body)
  const { orderId } = await makeOrder(env, tx, actor, { do: 'simulate', runtimeId, area, projectId, version, round: { users, wishes, turns, usd, atOnce, seed } })
  // what the page has said before the start, from a round that is over. Without one the Runtime works it out, and it only guesses how much is written
  const each = await costOfEach(tx, projectId)
  const expectedUsd = each && (Number(each) * users.length * wishes.length).toFixed(6)
  await insertRound(tx, projectId, { id: orderId, ...named, turns, atOnce, seed, usd, expectedUsd })
  return roundJson(await oneRound(tx, projectId, orderId))
}

export async function lookAtRound(env: RoundEnv, tx: OrgTx, projectId: string, roundId: string): Promise<StudioRoundLook> {
  const project = await openProject(tx, projectId)
  // the round first: a conversation that is over meanwhile is at most one more than the counts say, and the next look has both
  const row = await oneRound(tx, projectId, roundId)
  return { ...(await shown(env, tx, row)), talks: await listTalks(tx, roundId), newestVersion: project.version }
}

export async function stopRound(env: RoundEnv, tx: OrgTx, actor: StudioActor, projectId: string, roundId: string): Promise<StudioRound> {
  await openProject(tx, projectId)
  await oneRound(tx, projectId, roundId)
  await stopOrder(env, tx, actor, roundId)
  return (await shown(env, tx, await oneRound(tx, projectId, roundId))).round
}

const noTalk = () => new ApiError('not_found', 'This conversation is not over yet, or the round has none at this place.')

export async function talkOf(env: RoundEnv, tx: OrgTx, projectId: string, roundId: string, place: number): Promise<StudioRoundTalk> {
  await openProject(tx, projectId)
  await oneRound(tx, projectId, roundId)
  const row = await findTalk(tx, roundId, place)
  if (!row) throw noTalk()
  const talk = await openTalk(env.decryptForOrg, tx, roundId, place, row.talk)
  const note = row.note && textOf(await env.decryptForOrg(tx, { label: NOTE_LABEL, id: talkId(roundId, place) }, unpackEncrypted(new Uint8Array(row.note))))
  return {
    talk: talk as unknown as Record<string, unknown>,
    isCut: talk.messages.length === 0 && talk.turns > 0,
    verdict: row.verdict && { verdict: row.verdict, note: note ?? '', by: person(row.by, row.byName), at: row.at!.toISOString() },
  }
}

/** What a person says of a conversation counts, and not the judge. */
export async function judgeTalk(env: RoundEnv, tx: OrgTx, by: StudioActor & { userId: string }, projectId: string, roundId: string, place: number, said: StudioRoundVerdict): Promise<StudioRoundTalk> {
  await openProject(tx, projectId)
  await oneRound(tx, projectId, roundId)
  const row = await findTalk(tx, roundId, place, { hold: true })
  if (!row) throw noTalk()
  // said once more after an answer that got lost: it stands there already
  if (said.verdict === null ? !row.at : row.by === by.userId && row.verdict === said.verdict && (await talkOf(env, tx, projectId, roundId, place)).verdict?.note === said.note) {
    return talkOf(env, tx, projectId, roundId, place)
  }
  if ((row.at?.getTime() ?? null) !== (said.seen === null ? null : Date.parse(said.seen))) throw new ApiError('conflict', 'Somebody else has said something about this conversation since. Look at it first.', { details: { reason: 'changed' } })
  const note = said.verdict === null ? null : packEncrypted(await env.encryptForOrg(tx, { label: NOTE_LABEL, id: talkId(roundId, place) }, said.note))
  await setVerdict(tx, roundId, place, said.verdict === null ? null : { verdict: said.verdict, note: note!, by: by.userId, at: new Date(env.now()) })
  return talkOf(env, tx, projectId, roundId, place)
}
