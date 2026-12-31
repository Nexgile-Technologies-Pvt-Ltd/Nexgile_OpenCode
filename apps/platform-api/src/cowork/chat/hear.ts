/**
 * What a chat program sends (DOR-4): `POST /api/v1/webhooks/chat/:programId`. Its proof is checked first, and nothing else is believed before. An event
 * is written down once by its key and answered at once; `desk.ts` works on it. Of what people write in channels only that is kept which names the bot or
 * stands in a conversation with it.
 */
import type { OrgTx } from '@nexgile/db'
import type { Read } from '@nexgile/agent-runtime/chat'
import { ApiError } from '../../http/errors.ts'
import { channelOf, type ChatEnv } from './env.ts'
import { enqueueHear } from './queue.ts'
import { isKnownPlace, keepEvent, readProgram, type ProgramRow } from './store.ts'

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
      select p.org_id as "orgId" from cowork_chat_programs p join organizations o on o.id = p.org_id where p.id = ${programId} and o.deleted_at is null and o.suspended_at is null`)[0]?.orgId ?? null,
    { name: 'cowork_chat.org_of_program' },
  )

/** Asides of a conversation that nobody has with the bot are other people's words: they are not written down. */
async function keep(env: ChatEnv, tx: OrgTx, program: ProgramRow, read: Extract<Read, { kind: 'event' }>): Promise<string> {
  const { event } = read
  const { place } = event
  if (event.key.length > 500 || place.id.length > 1_000) return 'too_long'
  if ((event.isAside || event.kind === 'changed' || event.kind === 'deleted') && !(await isKnownPlace(tx, program.id, place.id))) return 'aside'
  if (!(await keepEvent(tx, program.id, event, place.id, new Date(env.now())))) return 'again'
  await enqueueHear(tx, { programId: program.id, place: place.id })
  return 'kept'
}

export async function hearProgram(env: ChatEnv, input: HearInput): Promise<Heard> {
  const { programId } = input
  const orgId = await orgOfProgram(env, programId)
  // one that is not there and one that is switched off sound the same
  if (orgId === null || !env.enabled(orgId)) throw new ApiError('not_found')
  if (await input.overLimit()) throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': '30' } })
  const found = await env.db.withOrg(orgId, async (tx) => {
    const program = await readProgram(tx, programId)
    return program && { program, channel: await channelOf(env, tx, program) }
  }, { name: 'cowork_chat.program' })
  if (!found?.channel) throw new ApiError('not_found')
  const { program, channel } = found
  const raw = { headers: input.headers, body: input.body }
  const proof = await channel.check(raw)
  if (proof !== 'right') {
    env.heard.inc({ kind: program.kind, result: `proof_${proof}` })
    if (await input.mayNote()) env.logger.warn('A chat program sent something without a proof', { event: 'cowork_chat.refused', org_id: orgId, program_id: programId, proof })
    throw new ApiError('unauthenticated', 'The proof of the chat program is missing, too old or wrong.')
  }
  const read = channel.read(raw)
  if (read.kind === 'answer') return { body: read.body, type: read.type, status: read.status ?? 200 }
  if (read.kind !== 'event') return NOTHING
  const result = await env.db.withOrg(orgId, (tx) => keep(env, tx, program, read), { name: 'cowork_chat.keep' })
  env.heard.inc({ kind: program.kind, result })
  return read.atOnce ? { body: read.atOnce.body, type: read.atOnce.type, status: read.atOnce.status ?? 200 } : NOTHING
}
