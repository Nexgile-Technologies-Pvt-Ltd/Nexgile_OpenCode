/**
 * A text that somebody tries in the network of the company (SAF-2, docs/agents/connect-studio.md#a-text-that-somebody-tries): a connected Runtime looks at
 * it with the servers of the company and with the model of its area, which Studio cannot reach.
 *
 * It is an order like a try of a draft (`../runtimes/orders.ts`), with two differences. The text in it is locked for the Runtime alone, and the answer for
 * this one request: the key of the request stays in its memory. And the order is deleted as soon as the request ends, however it ended.
 */
import { type ComparedLanguage, type TriedText, TriedTextSchema } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, StudioLinkTriedText, type TextToTry } from '@nexgile/agent-spec/studio-link'
import type { Db, OrgTx } from '@nexgile/db'
import { STUDIO_RULE_TRY_LIMITS as L, type STUDIO_RULE_TRY_REFUSALS, type StudioRuleCompared, type StudioRuleTried, type StudioRuleTry } from '@nexgile/platform-client'
import { type Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { PackagePlaces } from '../reading/places.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { requireInProjects } from '../rights.ts'
import { makeOrder, type OrderFailure, type OrderState, readOrder, stopOrder } from '../runtimes/orders.ts'
import { usableRuntime } from '../runtimes/store.ts'
import type { RulesActor } from './env.ts'
import { type HeadOfProject, headOfProject, organizationRules, rulesOfHead } from './which-rules.ts'

export interface RuntimeTryEnv extends ReleaseEnv {
  db: Db
  places: PackagePlaces
  /** For tests: how long somebody waits, and the pauses between two looks. */
  waitMs?: number
  lookMs?: readonly [first: number, longest: number]
}

const WAIT_MS = L.runtimeSeconds * 1000
const LOOK_MS = [100, 1_000] as const

const refuse = (reason: (typeof STUDIO_RULE_TRY_REFUSALS)[number], message: string) => new ApiError('conflict', message, { details: { reason } })
const tooSlow = () => refuse('too_slow', `The Runtime did not answer within ${L.runtimeSeconds} seconds. Look whether its program runs, and try again.`)

const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the text. Look whether its program runs and reaches Studio, and try again.',
  lost: 'The program of the Runtime stopped while it looked at the text. Its log says more.',
  key_taken_back: 'The Runtime was disconnected meanwhile.',
}

export interface AskedOfRuntime extends Omit<StudioRuleTry, 'projectId'> {
  projectId: string
  runtimeId: string
  area: string
}

export async function tryInRuntime(env: RuntimeTryEnv, orgId: string, actor: RulesActor & Standing, asked: AskedOfRuntime, signal: AbortSignal): Promise<StudioRuleTried> {
  const { place, text, read, before, unsaved, ...where } = asked
  return askRuntime(env, orgId, actor, where, signal, (head) => rulesOfHead(head, unsaved), { text, place, ...(read !== undefined && { read }), ...(before !== undefined && { before }) })
}

/** The model of the area judges the next texts of one rule of the organisation (GRD-4). What a package asks for has no say in it. */
export const measureInRuntime = (env: RuntimeTryEnv, orgId: string, actor: RulesActor & Standing, asked: WhereToAsk, measure: TextToTry['measure'], signal: AbortSignal): Promise<TriedInRuntime> =>
  askRuntime(env, orgId, actor, asked, signal, async () => null, { text: '', place: 'input', measure })

/** What the services of clouds of the area find beside our own check, in a made-up text (GRD-7). What a package asks for has no say in it. */
export async function compareInRuntime(env: RuntimeTryEnv, orgId: string, actor: RulesActor & Standing, { language, ...asked }: WhereToAsk & { language: ComparedLanguage }, signal: AbortSignal): Promise<StudioRuleCompared> {
  const { rules, compared } = await askRuntime(env, orgId, actor, asked, signal, async () => null, { text: '', place: 'input', compare: { language } })
  if (!compared) throw new ApiError('conflict', 'This Runtime cannot compare the services of clouds with the own check. Install a newer version of it.', { details: { reason: 'runtime_too_old' } })
  return { rules, services: compared }
}

interface TriedInRuntime extends StudioRuleTried, Pick<TriedText, 'measured' | 'compared'> {}

type WhereToAsk = Pick<AskedOfRuntime, 'projectId' | 'runtimeId' | 'area' | 'rules'>
async function askRuntime(
  env: RuntimeTryEnv, orgId: string, actor: RulesActor & Standing, asked: WhereToAsk, signal: AbortSignal, ofHead: (head: HeadOfProject) => Promise<TextToTry['ofPackage']>, what: Omit<TextToTry, 'organization' | 'ofPackage'>,
): Promise<TriedInRuntime> {
  const { projectId, runtimeId, area } = asked
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: actor.userId, name })

  const { rules, head, textKey } = await inOrg('studio.content_rules.try_in_runtime', async (tx) => {
    await requireInProjects(tx, 'studio.package.edit', [projectId], actor)
    const said = (await usableRuntime(tx, runtimeId))?.said
    return { head: await headOfProject(tx, projectId), rules: await organizationRules(env, tx, asked.rules), textKey: said && 'areas' in said ? said.textKey : undefined }
  })
  const ofPackage = await env.places.hold({ orgId, userId: actor.userId, signal }, () => ofHead(head))
  const [mine, orderId] = [await newTextKeys(), Bun.randomUUIDv7()]
  const toTry = { ...what, organization: rules.rules as TextToTry['organization'], ofPackage } satisfies TextToTry
  // without its key nothing leaves this server, and `makeOrder` says what is wrong with the Runtime
  const locked = textKey === undefined ? '-' : await lockText({ mine, other: textKey, way: 'to-runtime', order: orderId }, toTry)
  await inOrg('studio.content_rules.order', async (tx) => {
    await makeOrder(env, tx, actor, { do: 'text', runtimeId, projectId, version: head.version, area, key: mine.publicKey, text: locked }, orderId)
    if (textKey === undefined) throw new ApiError('conflict', 'This Runtime has not said yet with which key a text is locked for it. Try again in a minute.', { details: { reason: 'runtime_silent' } })
  })
  let ended: { order: OrderState; result: unknown; message: string | null } | null = null
  try {
    ended = await waitForIt(env, inOrg, orderId, signal)
  } finally {
    await inOrg('studio.content_rules.order_over', async (tx) => {
      if (!ended) await stopOrder(env, tx, actor, orderId)
      await tx.named('studio.orders.delete_text')`delete from studio_runtime_orders where org_id = ${tx.orgId} and id = ${orderId} and kind = 'text'`
    })
  }
  if (!ended) throw tooSlow()
  if (ended.order.state !== 'done') throw refuse('not_answered', ended.message ?? WHY[ended.order.failed!] ?? 'The Runtime could not look at the text.')
  const answer = StudioLinkTriedText.safeParse(ended.result)
  const tried = answer.success ? TriedTextSchema.safeParse(await openText({ mine, other: textKey!, way: 'to-studio', order: orderId }, answer.data.locked)) : null
  if (!tried?.success) throw refuse('not_answered', 'The answer of the Runtime cannot be read. Install the same version of Studio and of the Runtime, and try again.')
  const { measured, compared, ...text } = tried.data
  return { rules: rules.shown, tried: text, ...(measured && { measured }), ...(compared && { compared }) }
}

/** Null: the time is over, or whoever asked has gone. */
async function waitForIt(env: RuntimeTryEnv, inOrg: <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>, orderId: string, signal: AbortSignal): Promise<{ order: OrderState; result: unknown; message: string | null } | null> {
  const until = performance.now() + (env.waitMs ?? WAIT_MS)
  let [pause, longest] = env.lookMs ?? LOOK_MS
  while (performance.now() < until && !signal.aborted) {
    await Bun.sleep(pause)
    pause = Math.min(pause * 1.5, longest)
    const found = await inOrg('studio.content_rules.look_at_order', (tx) => readOrder(env.decryptForOrg, tx, orderId))
    // somebody deleted the project or the Runtime, and the order with it
    if (!found) throw refuse('not_answered', WHY.key_taken_back!)
    const { order, answer } = found
    if (order.state === 'waiting' || order.state === 'taken') continue
    return { order, result: answer && 'result' in answer ? answer.result : null, message: answer && 'failed' in answer ? answer.message : null }
  }
  return null
}
