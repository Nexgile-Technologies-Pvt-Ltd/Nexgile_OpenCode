/**
 * Whether a chat program still takes the login of the bot, and what its app may do there (DOR-5). It is asked when somebody presses "Check again", and by
 * itself every few minutes: a chat program says that it was taken out, but nobody hears that while the address is closed or the line is down.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { type Channel, ChannelProblem, problemOf, wordOf } from '@nexgile/agent-runtime/chat'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import { uuidList } from '../../studio/lists.ts'
import { channelOf, type ChatEnv } from './env.ts'
import { enqueueCheck } from './queue.ts'
import { knownRooms, noteChecked, noteNames, noteProblem, noteRights, readProgram } from './store.ts'

export interface Health {
  names: Awaited<ReturnType<Channel['about']>> | null
  problem: ChannelProblem | null
}

/** Asks the chat program. Null: there is no login. */
export async function healthOf(channel: Channel | null, known: readonly string[] = []): Promise<Health> {
  try {
    if (!channel) throw new ChannelProblem('login', 'no_login')
    return { names: await channel.about(known), problem: null }
  } catch (error) {
    return { names: null, problem: problemOf(error) }
  }
}

export async function noteHealth(tx: OrgTx, id: string, { names, problem }: Health, at: Date): Promise<void> {
  if (names) await noteNames(tx, id, names)
  if (names?.missing) await noteRights(tx, id, { all: names.missing })
  if (problem?.right) await noteRights(tx, id, { one: problem.right })
  // it asks to be left alone for a moment: that says nothing about the login
  if (problem?.code !== 'busy') await noteProblem(tx, id, problem && { code: problem.code, word: wordOf(problem) }, at)
  await noteChecked(tx, id, at)
}

const AGAIN_MS = 5 * 60_000
const MOST = 500

/** Programs that nobody has asked for some minutes. */
export async function checksDue(db: Db, now: number, enabled: (orgId: string) => boolean): Promise<number> {
  const due = await dueWhereOn(MOST, enabled, (without) => db.system(
    'cowork_chat.due',
    (tx) => tx.named('cowork_chat.checks_due')<{ orgId: string; programId: string }>`
      select p.org_id as "orgId", p.id as "programId" from cowork_chat_programs p join organizations o on o.id = p.org_id
      where o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.paused_at is null and p.credential_encrypted is not null and coalesce(p.checked_at, '-infinity') < ${new Date(now - AGAIN_MS)}
        and p.org_id <> all(${uuidList(tx, without)})
      order by p.checked_at nulls first limit ${MOST}`,
    { name: 'cowork_chat.checks_due' },
  ))
  for (const { orgId, programId } of due) await db.withOrg(orgId, (tx) => enqueueCheck(tx, programId, new Date(now)), { name: 'cowork_chat.check_soon' })
  return due.length
}

export async function checkNow(env: ChatEnv, orgId: string, programId: string): Promise<void> {
  const { channel, known } = await env.db.withOrg(orgId, async (tx) => {
    const program = env.enabled(orgId) ? await readProgram(tx, programId) : null
    return { channel: program && (await channelOf(env, tx, program)), known: await knownRooms(tx, programId) }
  }, { name: 'cowork_chat.program' })
  if (!channel) return
  const health = await healthOf(channel, known)
  if (health.problem) env.logger.warn('A chat program does not take the bot', { event: 'cowork_chat.unhealthy', org_id: orgId, program_id: programId, code: health.problem.code, word: wordOf(health.problem) })
  await env.db.withOrg(orgId, (tx) => noteHealth(tx, programId, health, new Date(env.now())), { name: 'cowork_chat.health' })
}
