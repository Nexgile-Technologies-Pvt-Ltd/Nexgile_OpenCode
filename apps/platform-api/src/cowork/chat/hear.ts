/**
 * What a chat program sends (DOR-4): `POST /api/v1/webhooks/chat/:programId`. Its proof is checked first, and nothing else is believed before. An event
 * is written down once by its key and answered at once; `desk.ts` works on it. Of what people write in channels only that is kept which names the bot or
 * stands in a conversation with it. A task of a workspace can wait for a word or a sign in a channel (AUT-2, `cowork/task-triggers/chats.ts`): then the
 * number of such a message goes to it, and nothing more is kept here either.
 *
 * What comes over a line that the platform opened itself (`lines.ts`) takes the same way from `takeRead` on.
 */
import type { OrgTx } from '@nexgile/db'
import type { AtOnce, Read } from '@nexgile/agent-runtime/chat'
import { ApiError } from '../../http/errors.ts'
import { tellMessage } from '../task-triggers/chats-queue.ts'
import { channelOf, type ChatEnv } from './env.ts'
import { enqueueHear } from './queue.ts'
import { isKnownPlace, keepEvent, noteProblem, readProgram, type ProgramRow } from './store.ts'

const NOTHING = { body: '', type: 'text/plain', status: 200 }
export interface Heard {
  body: string
  type: string
  status: number
}

export interface HearInput {
  programId: string
  headers: Headers
  body: Uint8Array
  /** Too many of this program within a minute. */
  overLimit(): Promise<boolean>
  /** Whether a wrong proof is written down now: one is enough for a minute. */
  mayNote(): Promise<boolean>
}

const orgOfProgram = (env: ChatEnv, programId: string): Promise<string | null> =>
  env.db.system(
    'webhook.route',
    async (tx) => (await tx.named('cowork_chat.org_of_program')<{ orgId: string }>`
      select p.org_id as "orgId" from cowork_chat_programs p join organizations o on o.id = p.org_id where p.id = ${programId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`)[0]?.orgId ?? null,
    { name: 'cowork_chat.org_of_program' },
  )

/** Asides of a conversation that nobody has with the bot are other people's words: they are not written down. */
async function keep(env: ChatEnv, tx: OrgTx, program: ProgramRow, read: Extract<Read, { kind: 'event' }>): Promise<string> {
  const { event } = read
  const { place } = event
  if (event.key.length > 500 || place.id.length > 1_000) return 'too_long'
  const isTold = program.pausedAt === null && (await tellMessage(tx, program.id, event, env.now()))
  // what another program writes, and a sign on a message, belong to no conversation with the bot
  if (event.kind === 'marked' || (event.isAside && event.stranger === 'bot')) return isTold ? 'told' : 'aside'
  // a change or a deletion can be here before its message, which the chat program brings once more when nobody has taken it
  const isForBot = place.isPrivate || event.isCall === true
  if ((event.kind === 'changed' || event.kind === 'deleted' ? !isForBot : event.isAside) && !(await isKnownPlace(tx, program.id, place.id))) return isTold ? 'told' : 'aside'
  if (!(await keepEvent(tx, program.id, event, place.id, new Date(env.now())))) return 'again'
  await enqueueHear(tx, { programId: program.id, place: place.id })
  return 'kept'
}

/** What a chat program said, once it is known that it did. What is to be answered at once; null: nothing. */
export async function takeRead(env: ChatEnv, orgId: string, program: ProgramRow, read: Read): Promise<AtOnce | null> {
  if (read.kind === 'ended') {
    // somebody took the bot out there: the page says so at once
    await env.db.withOrg(orgId, (tx) => noteProblem(tx, program.id, { code: 'login', word: read.word }, new Date(env.now())), { name: 'cowork_chat.ended' })
    env.heard.inc({ kind: program.kind, result: 'ended' })
    env.logger.warn('A chat program took the bot out', { event: 'cowork_chat.ended', org_id: orgId, program_id: program.id, word: read.word })
    return null
  }
  if (read.kind === 'answer') return read
  if (read.kind !== 'event') return null
  const result = await env.db.withOrg(orgId, (tx) => keep(env, tx, program, read), { name: 'cowork_chat.keep' })
  env.heard.inc({ kind: program.kind, result })
  return read.atOnce ?? null
}

export async function hearProgram(env: ChatEnv, input: HearInput): Promise<Heard> {
  const { programId } = input
  const raw = { headers: input.headers, body: input.body }
  const orgId = await orgOfProgram(env, programId)
  if (orgId === null) {
    // an address is asked before its program is connected, because its app has to be made first. The answer says nothing that was not asked
    for (const kind of env.kinds.values()) {
      const greeting = kind.greets?.(raw) ?? null
      if (greeting !== null) return { ...NOTHING, body: greeting }
    }
  }
  // one that is not there and one that is switched off sound the same
  if (orgId === null || !env.enabled(orgId)) throw new ApiError('not_found')
  if (await input.overLimit()) throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': '30' } })
  const found = await env.db.withOrg(orgId, async (tx) => {
    const program = await readProgram(tx, programId)
    return program && { program, channel: await channelOf(env, tx, program) }
  }, { name: 'cowork_chat.program' })
  if (!found?.channel) throw new ApiError('not_found')
  const { program, channel } = found
  const proof = await channel.check(raw)
  if (proof !== 'right') {
    env.heard.inc({ kind: program.kind, result: `proof_${proof}` })
    if (await input.mayNote()) env.logger.warn('A chat program sent something without a proof', { event: 'cowork_chat.refused', org_id: orgId, program_id: programId, proof })
    throw new ApiError('unauthenticated', 'The proof of the chat program is missing, too old or wrong.')
  }
  // the question that an address is asked first comes again when somebody changes the app, and it has a proof too
  const greeting = env.kinds.get(program.kind)?.greets?.(raw) ?? null
  const answer = greeting === null ? await takeRead(env, orgId, program, channel.read(raw)) : { body: greeting, type: 'text/plain' }
  return answer ? { body: answer.body, type: answer.type, status: answer.status ?? 200 } : NOTHING
}
