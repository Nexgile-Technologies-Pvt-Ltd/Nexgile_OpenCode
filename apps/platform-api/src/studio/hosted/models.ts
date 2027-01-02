/**
 * The models of the trials (HST-1). The Runtime of a trial asks for one here, at Studio's address, as it would ask their maker, with a key of its machine alone. The key of the
 * maker is only here, and so is the limit: before each call the most that it can cost is set aside, and after it the bill is what the maker counted. So many calls at once do not
 * go over the limit together, and no setting in the machine changes it.
 *
 * Only what the Runtime sends passes, and only for the models of the settings: no tool that works at the maker, such as a search in the internet, no address
 * that the maker would open, no other model, no thread whose beginning is not in the request. Nothing of a text is written down.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppDeps } from '../../http/deps.ts'
import { leave } from '../../modules/installation/gate.ts'
import { isSameKey, openKeys, trialOfModelsKey } from './keys.ts'
import type { TrialModel, TrialsConfig } from './settings.ts'
import { CALL_MS, readTrial } from './store.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

/** The Runtime adds `/v1/messages`. */
export const TRIAL_MODELS_PATH = '/api/v1/studio-trial-models'
export const TRIAL_MODEL_BYTES = 32 * 1024 * 1024
/** Of one trial. */
export const TRIAL_MODEL_CALLS = { limit: 600, windowSeconds: 60 }
/** The most that the maker counts for one picture, as in packages/agent-runtime/src/models/highest-use.ts. */
const PICTURE_TOKENS = 6_500
/** What the maker adds around a request. */
const AROUND_TOKENS = 1_000
/** Of the price of a token in: what is written into the maker's store, for five minutes and for an hour, and what is read from it (at most). */
const STORED = { short: 1.25, long: 2, read: 0.1 }
/** What changes the form of an answer, and not what it costs or where it goes. */
const FORMS = /^(?:fine-grained-tool-streaming|inline-tools|interleaved-thinking|mid-conversation-[a-z-]+|thinking-binding-controls)-\d{4}-\d{2}-\d{2}$/

/** A tool that the Runtime itself runs. Those with another type run at the maker. */
const OwnTool = z.looseObject({ type: z.literal('custom').optional() })
/** One that a conversation adds later: the tool itself, or the name of one of `tools`. */
const AddedTool = z.discriminatedUnion('type', [z.looseObject({ type: z.literal('tool_definition'), definition: OwnTool }), z.looseObject({ type: z.literal('tool_reference') })])
const Asked = z
  .strictObject({
    model: z.string(),
    max_tokens: z.number().int().min(1).max(1_000_000),
    messages: z.array(z.looseObject({ content: z.unknown() })),
    stream: z.literal(true),
    system: z.unknown().optional(),
    tools: z.array(OwnTool).optional(),
    tool_choice: z.unknown().optional(),
    temperature: z.unknown().optional(),
    top_p: z.unknown().optional(),
    top_k: z.unknown().optional(),
    stop_sequences: z.unknown().optional(),
    thinking: z.unknown().optional(),
    output_config: z.unknown().optional(),
    metadata: z.unknown().optional(),
    /** Another model that answers in its place: one that the limit does not know. The Runtime hears of the refusal instead. */
    fallbacks: z.unknown().optional(),
  })
  .transform(({ fallbacks: _, ...rest }) => rest)
type Asked = z.infer<typeof Asked>

const Count = z.number().int().min(0).nullish().transform((n) => n ?? 0)
const Usage = z.looseObject({
  input_tokens: Count.optional(), output_tokens: Count.optional(), cache_read_input_tokens: Count.optional(), cache_creation_input_tokens: Count.optional(),
  cache_creation: z.looseObject({ ephemeral_1h_input_tokens: Count.optional() }).nullish(),
})
export type Usage = z.infer<typeof Usage>

const usd = (model: TrialModel, tokensIn: number, tokensOut: number): number => (tokensIn * model.inputUsd + tokensOut * model.outputUsd) / 1_000_000

/** What the maker takes for it. */
export function costOf(model: TrialModel, usage: Usage): number {
  const written = usage.cache_creation_input_tokens ?? 0
  const long = Math.min(written, usage.cache_creation?.ephemeral_1h_input_tokens ?? 0)
  return usd(model, (usage.input_tokens ?? 0) + (written - long) * STORED.short + long * STORED.long + (usage.cache_read_input_tokens ?? 0) * STORED.read, usage.output_tokens ?? 0)
}

interface Block {
  type?: unknown
  tool?: unknown
  content?: unknown
  source?: { type?: unknown; data?: unknown } | null
}

/** All blocks of the conversation, also those inside of an answer of a tool. */
function* blocksOf(content: unknown): Generator<Block> {
  if (!Array.isArray(content)) return
  for (const block of content as (Block | null)[]) {
    if (typeof block !== 'object' || block === null) continue
    yield block
    yield* blocksOf(block.content)
  }
}

/** The most that it can cost: no text has more tokens than bytes. */
export function mostOf(model: TrialModel, asked: Asked): number {
  const text = JSON.stringify(asked)
  let tokens = Buffer.byteLength(text) + AROUND_TOKENS
  for (const { content } of asked.messages) for (const { source } of blocksOf(content)) if (typeof source?.data === 'string') tokens += PICTURE_TOKENS - Buffer.byteLength(source.data)
  return usd(model, tokens * (text.includes('"ttl":"1h"') ? STORED.long : STORED.short), asked.max_tokens)
}

/** Reads what the maker counts out of the pieces of an answer that go by. */
export class Meter {
  private readonly text = new TextDecoder()
  private rest = ''
  usage: Usage = {}
  /** The maker said that nothing more comes. */
  isOver = false

  read(piece: Uint8Array): void {
    const lines = (this.rest + this.text.decode(piece, { stream: true })).split('\n')
    this.rest = lines.pop()!
    for (const line of lines) {
      if (!line.startsWith('data:') || !/"type"\s*:\s*"(?:message_(?:start|delta|stop)|error)"/.test(line)) continue
      const event = Event.safeParse(parsed(line.slice(5))).data
      if (!event) continue
      this.usage = { ...this.usage, ...known(event.message?.usage), ...known(event.usage) }
      this.isOver ||= event.type === 'message_stop' || event.type === 'error'
    }
  }
}
const Event = z.looseObject({ type: z.string(), message: z.looseObject({ usage: Usage.nullish() }).nullish(), usage: Usage.nullish() })
/** The last piece repeats only some of the numbers. */
const known = (usage: Usage | null | undefined): Usage => Object.fromEntries(Object.entries(usage ?? {}).filter(([, value]) => value !== undefined && value !== null && value !== 0))

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** As the maker would say it, so that the Runtime tells its people why. */
const no = (status: number, type: string, message: string, headers: Record<string, string> = {}): Response =>
  Response.json({ type: 'error', error: { type, message } }, { status, headers: { 'cache-control': 'no-store', ...headers } })

export interface TrialModelsOf {
  deps: Pick<AppDeps, 'db' | 'keys' | 'logger' | 'now' | 'rateLimitStore'>
  trials: TrialsConfig
  isOn(orgId: string): boolean
}

export async function answerForModel(of: TrialModelsOf, request: Request, meta: { clientIp: string; allowSilence(seconds: number): void }): Promise<Response> {
  const { deps, trials } = of
  const { pathname } = new URL(request.url)
  if (pathname !== `${TRIAL_MODELS_PATH}/v1/messages` || request.method !== 'POST') return no(404, 'not_found_error', 'There is nothing at this address.')
  const key = request.headers.get('x-api-key') ?? ''
  const trialId = trialOfModelsKey(key)
  for (const who of [`ip:${networkOf(meta.clientIp)}`, ...(trialId ? [trialId] : [])]) {
    const { allowed, resetAt } = await deps.rateLimitStore.hit(`trial-models:${who}`, who === trialId ? TRIAL_MODEL_CALLS.limit : TRIAL_MODEL_CALLS.limit * 10, TRIAL_MODEL_CALLS.windowSeconds)
    if (!allowed) return no(429, 'rate_limit_error', 'These are too many calls in a minute.', { 'retry-after': String(Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))) })
  }
  const orgId = trialId && (await orgOfKey(of, trialId, key))
  if (!trialId || !orgId) return no(401, 'authentication_error', 'This key does not hold, or its trial is over.')

  if (Number(request.headers.get('content-length') ?? 0) > TRIAL_MODEL_BYTES) return no(413, 'request_too_large', 'The request is larger than 32 MB.')
  const body = await request.arrayBuffer()
  if (body.byteLength > TRIAL_MODEL_BYTES) return no(413, 'request_too_large', 'The request is larger than 32 MB.')
  const read = Asked.safeParse(parsed(new TextDecoder().decode(body)))
  if (!read.success) return no(400, 'invalid_request_error', `${read.error.issues[0]?.path.join('.') || 'The request'}: ${read.error.issues[0]?.message ?? 'cannot be read'}`)
  const asked = read.data
  const model = trials.models.list.find((one) => one.model === asked.model)
  if (!model) return no(404, 'not_found_error', `model: a trial has no model ${JSON.stringify(asked.model.slice(0, 100))}`)
  const stranger = strangerIn(asked)
  if (stranger) return no(400, 'invalid_request_error', stranger)

  const callId = randomUUID()
  if (!(await setAside(of, orgId, trialId, callId, mostOf(model, asked)))) {
    const [row] = await deps.db.withOrg(orgId, (tx) => tx.named('studio.trials.limit')<{ usd: string }>`select trim_scale(limit_usd)::text as usd from studio_trials where org_id = ${tx.orgId} and id = ${trialId}`, { name: 'studio.trials.limit' })
    return no(403, 'permission_error', `The ${row?.usd ?? ''} US dollars for the models of this trial are used up. Install a Runtime in your network to go on with models of your own.`)
  }
  const settle = (cost: number) => settleCall(of, orgId, trialId, callId, cost)

  const headers = new Headers({ 'content-type': 'application/json', accept: 'text/event-stream', 'x-api-key': trials.models.key, 'anthropic-version': request.headers.get('anthropic-version') ?? '2023-06-01' })
  const forms = (request.headers.get('anthropic-beta') ?? '').split(',').map((one) => one.trim()).filter((one) => FORMS.test(one))
  if (forms.length > 0) headers.set('anthropic-beta', forms.join(','))
  const ending = AbortSignal.any([request.signal, AbortSignal.timeout(CALL_MS)])
  let answer: Response
  try {
    leave('model')
    answer = await fetch(`${trials.models.address}/v1/messages`, { method: 'POST', headers, body: JSON.stringify(asked), redirect: 'manual', signal: ending })
  } catch (err) {
    // it can have begun to work
    await settle(request.signal.aborted ? mostOf(model, asked) : 0)
    deps.logger.warn('The maker of the models did not answer a trial', { event: 'studio_trial_model_away', trial_id: trialId, org_id: orgId, err })
    return no(503, 'api_error', 'The models of the trials do not answer.')
  }
  if (!answer.ok || !answer.body) {
    const said = (await answer.text().catch(() => '')).slice(0, 4_000)
    await settle(0)
    // it is our account, and not the trial's fault
    if ([401, 402, 403].includes(answer.status) || answer.status < 400) {
      deps.logger.error('The maker of the models refuses the key of the trials', { event: 'studio_trial_model_refused', trial_id: trialId, status: answer.status })
      return no(503, 'api_error', 'The models of the trials are not there at the moment.')
    }
    const retry = answer.headers.get('retry-after')
    return new Response(said, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store', ...(retry && { 'retry-after': retry }) } })
  }
  meta.allowSilence(255)
  return new Response(metered(answer.body, model, asked, settle), { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

/** The same pieces, and the bill as soon as there are no more. Whoever goes away in the middle pays as if it had written on: the maker does not say what it cost. */
function metered(body: ReadableStream<Uint8Array>, model: TrialModel, { max_tokens }: Asked, settle: (cost: number) => Promise<void>): ReadableStream<Uint8Array> {
  const meter = new Meter()
  const reader = body.getReader()
  let settled: Promise<void> | null = null
  const end = () => (settled ??= settle(costOf(model, meter.isOver ? meter.usage : { ...meter.usage, output_tokens: max_tokens })))
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          await end()
          return out.close()
        }
        meter.read(value)
        out.enqueue(value)
      } catch (err) {
        await end()
        out.error(err)
      }
    },
    async cancel(why) {
      await reader.cancel(why).catch(() => {})
      await end()
    },
  })
}

/** What the Runtime never sends: a tool that works at the maker, which a conversation can also add later, or a file that is not a picture in the request itself. */
function strangerIn({ messages }: Asked): string | null {
  for (const { content } of messages)
    for (const block of blocksOf(content)) {
      if (block.type === 'tool_addition' && !AddedTool.safeParse(block.tool).success) return 'tools: a trial has only tools of its own'
      if (block.source !== undefined && !(block.type === 'image' && block.source?.type === 'base64' && typeof block.source.data === 'string')) return 'messages: a trial sends only pictures, and each in the request itself'
    }
  return null
}

/** The organisation whose trial has this key now. */
async function orgOfKey({ deps, isOn }: TrialModelsOf, trialId: string, key: string): Promise<string | null> {
  const [row] = await deps.db.system('studio.trials', (tx) => tx.named('studio.trials.org_of')<{ orgId: string }>`select org_id as "orgId" from studio_trials where id = ${trialId} and state in ('making', 'ready', 'waking') and machine_id is not null`, { name: 'studio.trials.org_of' })
  if (!row || !isOn(row.orgId)) return null
  const isRight = await deps.db.withOrg(
    row.orgId,
    async (tx) => {
      const trial = await readTrial(tx, trialId)
      return trial?.machineId && trial.keys ? isSameKey(key, (await openKeys(deps.keys, tx, trial.machineId, trial.keys)).models) : false
    },
    { name: 'studio.trials.models_key' },
  )
  return isRight ? row.orgId : null
}

/** False: with it, the trial could cost more than its limit. */
const setAside = ({ deps }: TrialModelsOf, orgId: string, trialId: string, callId: string, most: number): Promise<boolean> =>
  deps.db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(deps.now())
      // the calls of a trial wait for each other here, and each sees in the next statement what those before it have set aside
      const [row] = await tx.named('studio.trials.use_model')<{ left: number }>`
        update studio_trials set last_used_at = greatest(last_used_at, ${at}) where org_id = ${tx.orgId} and id = ${trialId} returning (limit_usd - spent_usd)::float8 as left`
      const [others] = await tx.named('studio.trials.other_calls')<{ usd: number }>`select coalesce(sum(usd), 0)::float8 as usd from studio_trial_calls where org_id = ${tx.orgId} and trial_id = ${trialId}`
      if (!row || row.left - others!.usd < most) return false
      await tx.named('studio.trials.set_aside')`insert into studio_trial_calls (org_id, trial_id, id, usd, at) values (${tx.orgId}, ${trialId}, ${callId}, ${most}, ${at})`
      return true
    },
    { name: 'studio.trials.set_aside' },
  )

/** What it cost in place of what was set aside. When it was counted already, because it took too long or the trial ended, it stays so. */
async function settleCall({ deps }: TrialModelsOf, orgId: string, trialId: string, callId: string, cost: number): Promise<void> {
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      // the trial comes before its calls, as where it ends
      await tx.named('studio.trials.hold_for_call')`select 1 from studio_trials where org_id = ${tx.orgId} and id = ${trialId} for no key update`
      await tx.named('studio.trials.settle_call')`
        with gone as (delete from studio_trial_calls where org_id = ${tx.orgId} and trial_id = ${trialId} and id = ${callId} returning 1)
        update studio_trials set spent_usd = spent_usd + ${cost.toFixed(9)}::numeric where org_id = ${tx.orgId} and id = ${trialId} and exists (select 1 from gone)`
    },
    { name: 'studio.trials.settle_call' },
  )
}
