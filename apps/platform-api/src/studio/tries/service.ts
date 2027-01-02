/**
 * Tries of a draft (STU-10, docs/agents/try-a-draft.md): what a person does. `told.ts` is the other side, what the Runtime tells.
 *
 * A try is an order for a connected Runtime (`../runtimes/orders.ts`), one for each model. The Runtime decides by its own settings where a
 * draft may run and what it reaches; the refusals here are so that nobody waits for an answer that is known. Studio runs nothing itself.
 *
 * What a person typed in, what the steps gave and what was said is encrypted with the organisation's key, and is deleted with the order after
 * 30 days. The files that were handed in for a try are in files.ts.
 */
import type { OrgTx } from '@nexgile/db'
import { type StudioLinkAnswer, type StudioLinkFile, StudioLinkOrder, TRY_LIMITS, TrySaid, writingModels } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS as L, type StudioNewTry, type StudioTry, type StudioTryFile, StudioTryFiles, type StudioTryList, type StudioTryLook } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { makeOrder, ORDER_LABEL, readOrder, stopOrder, tellRuntime, type OrderEnv } from '../runtimes/orders.ts'
import { usableRuntime } from '../runtimes/store.ts'
import { filesForOrder, filesForPage } from './files.ts'
import { keepPins, pinsForOrder } from './pins.ts'
import { findTry, insertTry, isOver, listSaid, listTogether, listTries, openStep, SAID_LABEL, SAID_PROBLEM_LABEL, type SaidRow, startOf, stateOfTry, stepsAfter, tryJson, type TryRow } from './store.ts'

export interface TryEnv extends OrderEnv {
  decryptForOrg: DecryptForOrg
}

export function refuse(reason: string, message: string): never {
  throw new ApiError('conflict', message, { details: { reason } })
}

const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

async function oneTry(tx: OrgTx, projectId: string, tryId: string): Promise<TryRow> {
  const row = await findTry(tx, projectId, tryId)
  if (!row) throw new ApiError('not_found', `There is no such try. A try is deleted after ${L.days} days.`)
  return row
}

/** What the person typed in when the try was started, and the files beside it. */
async function typedIn(env: TryEnv, tx: OrgTx, tryId: string): Promise<{ input: unknown; files: StudioLinkFile[] }> {
  const order = await readTry(env, tx, tryId)
  return { input: order?.input ?? null, files: order?.files ?? [] }
}

/** The order as it was given. */
export async function readTry(env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, tryId: string): Promise<Extract<StudioLinkOrder, { do: 'try' }> | null> {
  const [row] = await tx.named('studio.tries.order')<{ order: Uint8Array }>`select order_encrypted as "order" from studio_runtime_orders where org_id = ${tx.orgId} and id = ${tryId}`
  const order = StudioLinkOrder.parse(JSON.parse(textOf(await env.decryptForOrg(tx, { label: ORDER_LABEL, id: tryId }, unpackEncrypted(new Uint8Array(row!.order))))))
  return order.do === 'try' ? order : null
}

export async function tryList(tx: OrgTx, projectId: string, before: string | null): Promise<StudioTryList> {
  await openProject(tx, projectId)
  const rows = await listTries(tx, projectId, before, L.list + 1)
  // Those that were started together stand in one line of the page, so this part ends before them when one of them did not fit
  const end = rows.findIndex(({ groupId }) => groupId === rows[L.list]?.groupId)
  return { tries: rows.slice(0, end > 0 ? end : L.list).map(tryJson), more: rows.length > L.list }
}

/** One try for each model, all of them or none. */
export async function startTries(env: TryEnv, tx: OrgTx, actor: StudioActor, projectId: string, body: Omit<StudioNewTry, 'chat'>): Promise<StudioTry[]> {
  const { runtimeId, area, version, start, models, from } = body
  let { input, files } = body
  if ((input === undefined) === (from === undefined)) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'input', message: from ? 'has to be left out: the try goes on with the input of the one before it' : 'is missing' }] })
  }
  if (from && files) throw new ApiError('validation_failed', undefined, { details: [{ path: 'files', message: 'has to be left out: the try goes on with the input of the one before it' }] })
  const runtime = await usableRuntime(tx, runtimeId)
  const said = runtime && 'areas' in runtime.said ? runtime.said.areas.find(({ id }) => id === area) : undefined
  if (from) {
    await openProject(tx, projectId)
    const before = await oneTry(tx, projectId, from.tryId)
    const state = stateOfTry(before)
    if (!isOver(state)) refuse('try_not_over', 'The try before this one is still running. Wait for its end, or stop it.')
    if (state === 'not_run') refuse('nothing_to_go_on_from', 'No run came of the try before this one, so nothing of it can be taken over. Start from the beginning.')
    if (before.runtimeId !== runtimeId || before.area !== area) refuse('other_place', `Only the Runtime "${before.runtimeName}" knows what the steps of the try before this one gave, in its area "${before.area}". Start there, or from the beginning.`)
    if (!Bun.deepEquals(startOf(before), start)) refuse('other_start', 'The try before this one was one of another workflow, agent or step. Start from the beginning.')
    const typed = await typedIn(env, tx, before.id)
    input = typed.input
    files = filesForPage(typed.files)
  }
  const missing = said?.isTest ? models.find((role) => role !== null && !writingModels(said.models ?? []).some((model) => model.role === role)) : undefined
  if (missing) refuse('model_unknown', `This area has no model "${missing}". Its administrator names the models in the settings of the Runtime.`)

  const given = await filesForOrder(tx, projectId, files, { runtimeId, area })
  const ofStep = await filesForOrder(tx, projectId, from?.files, { runtimeId, area })
  const pins = await pinsForOrder(env, tx, actor, projectId, body.pins, start)
  const ids: string[] = []
  for (const model of models) {
    const { orderId } = await makeOrder(env, tx, actor, {
      do: 'try', runtimeId, area, projectId, version, start: start.kind === 'agent' ? { agent: start.id } : start.kind === 'step' ? { step: { workflow: start.id, step: start.step } } : { workflow: start.id }, input, ...(given && { files: given }),
      ...(model !== null && { model }), ...(from && { from: { order: from.tryId, step: from.step, ...(from.input && { input: from.input }), ...(ofStep && { files: ofStep }) } }), ...(pins && { pins }),
    })
    ids.push(orderId)
    await insertTry(tx, { id: orderId, projectId, groupId: ids[0]!, start, model, from: from ?? null, pins: body.pins?.length ?? 0 })
  }
  await keepPins(env, tx, body.pins)
  return Promise.all(ids.map(async (id) => tryJson(await oneTry(tx, projectId, id))))
}

export async function lookAtTry(env: TryEnv, tx: OrgTx, projectId: string, tryId: string, after: number): Promise<StudioTryLook> {
  const project = await openProject(tx, projectId)
  // the row first: what is written meanwhile comes with the next look, and never is a number told whose step was not
  const row = await oneTry(tx, projectId, tryId)
  const rows = await stepsAfter(tx, tryId, after, L.lookBytes)
  const steps = await Promise.all(rows.map(async ({ keyHash, place, step }) => ({ place, step: (await openStep(env.decryptForOrg, tx, tryId, keyHash, step)) as unknown as Record<string, unknown> })))
  const at = Math.max(after, rows.at(-1)?.change ?? 0)
  const answer = isOver(stateOfTry(row)) ? ((await readOrder(env.decryptForOrg, tx, tryId))?.answer ?? null) : null
  return {
    try: tryJson(row),
    together: await listTogether(tx, projectId, row.groupId),
    steps: steps.sort((a, b) => a.place - b.place),
    at,
    more: at < row.changes,
    isCut: row.isCut,
    said: await saidForLook(env, tx, await listSaid(tx, [tryId])),
    ...endOfTry(row, answer),
    newestVersion: project.version,
  }
}

/** How it ended, or why no run came of it. `answer`: what the Runtime said about the order. */
export function endOfTry(row: TryRow, answer: StudioLinkAnswer | null): Pick<StudioTryLook, 'result' | 'failure'> {
  const isRun = stateOfTry(row) !== 'not_run'
  return {
    result: isRun && isOver(stateOfTry(row)) && answer && 'result' in answer ? (answer.result as Record<string, unknown>) : null,
    failure: isRun ? null : { reason: row.failed ?? 'answer_not_understood', message: answer && 'message' in answer ? answer.message : null },
  }
}

/** What people said to a try, and what the Runtime said about it. */
export const saidForLook = (env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, rows: readonly SaidRow[]): Promise<StudioTryLook['said']> => Promise.all(rows.map(async (one) => ({
  number: one.number,
  what: saidForPage(await readSaid(env, tx, one.tryId, one)),
  by: person(one.by, one.byName),
  at: one.at.toISOString(),
  heardAt: one.heardAt?.toISOString() ?? null,
  problem: one.problem && textOf(await env.decryptForOrg(tx, { label: SAID_PROBLEM_LABEL, id: `${one.tryId}:${one.number}` }, unpackEncrypted(new Uint8Array(one.problem)))),
})))

const readSaid = async (env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, tryId: string, { number, said }: Pick<SaidRow, 'number' | 'said'>): Promise<TrySaid> =>
  JSON.parse(textOf(await env.decryptForOrg(tx, { label: SAID_LABEL, id: `${tryId}:${number}` }, unpackEncrypted(new Uint8Array(said))))) as TrySaid
const saidForPage = (what: TrySaid): Record<string, unknown> => (what.do !== 'decide' && what.files ? { ...what, files: filesForPage(what.files) } : what)

/** Whether a try that a Runtime works on has this file: in its input, in that of the step at which it began, in its message to an agent, in an answer to it, or in an event. */
export async function isFileOfTry(env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, tryId: string, fileId: string): Promise<boolean> {
  const has = (files: ReadonlyArray<Pick<StudioLinkFile, 'kept'>> | undefined) => files?.some(({ kept }) => kept?.id === fileId) ?? false
  const order = await readTry(env, tx, tryId)
  if (order && (has(order.files) || has(order.from?.files) || has(order.chat?.files))) return true
  for (const one of await listSaid(tx, [tryId])) {
    const what = await readSaid(env, tx, tryId, one)
    if (what.do !== 'decide' && has(what.files)) return true
  }
  return false
}

export async function inputOfTry(env: TryEnv, tx: OrgTx, projectId: string, tryId: string): Promise<{ input: unknown; files: StudioTryFile[] }> {
  await openProject(tx, projectId)
  await oneTry(tx, projectId, tryId)
  const { input, files } = await typedIn(env, tx, tryId)
  return { input, files: filesForPage(files) }
}

/** The Runtime hears it with the question that it has open, and says with its next steps whether it took it. */
export async function sayToTry(env: TryEnv, tx: OrgTx, actor: StudioActor, projectId: string, tryId: string, body: Record<string, unknown>): Promise<{ number: number }> {
  await openProject(tx, projectId)
  const { files, ...rest } = body as Record<string, unknown>
  const chosen = StudioTryFiles.optional().safeParse(files)
  const what = TrySaid.safeParse(rest)
  if (!chosen.success) throw new ApiError('validation_failed', undefined, { details: chosen.error.issues.map(({ path, message }) => ({ path: ['what', 'files', ...path].join('.'), message })) })
  if (!what.success) throw new ApiError('validation_failed', undefined, { details: what.error.issues.map(({ path, message }) => ({ path: ['what', ...path].join('.'), message })) })
  await tx.named('studio.tries.lock')`select 1 from studio_tries where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${tryId} for update`
  const row = await oneTry(tx, projectId, tryId)
  const state = stateOfTry(row)
  if (state !== 'running') refuse(state === 'waiting' ? 'try_not_running' : 'try_over', state === 'waiting' ? 'The try has not begun yet.' : 'This try is over.')
  const [last] = await tx.named('studio.tries.last_said')<{ number: number }>`select coalesce(max(number), 0)::int as number from studio_try_said where org_id = ${tx.orgId} and try_id = ${tryId}`
  if (last!.number >= TRY_LIMITS.said) throw new ApiError('limit_reached', `A try takes at most ${TRY_LIMITS.said} answers.`, { details: { limit: 'studio_try_answers', max: TRY_LIMITS.said } })
  const given = what.data.do === 'decide' ? undefined : await filesForOrder(tx, projectId, chosen.data, row)
  const text = JSON.stringify({ ...what.data, ...(given && { files: given }) })
  if (Buffer.byteLength(text) > L.sayBytes) throw new ApiError('limit_reached', 'The answer is too large: it can have at most 1 MB.', { details: { limit: 'studio_try_answer_bytes', max: L.sayBytes } })
  const number = last!.number + 1
  const encrypted = packEncrypted(await env.encryptForOrg(tx, { label: SAID_LABEL, id: `${tryId}:${number}` }, text))
  await tx.named('studio.tries.say')`insert into studio_try_said (org_id, try_id, number, said_encrypted, said_by, said_at) values (${tx.orgId}, ${tryId}, ${number}, ${encrypted}, ${actor.userId}, ${new Date(env.now())})`
  await tellRuntime(tx, row.runtimeId)
  return { number }
}

export async function stopTry(env: TryEnv, tx: OrgTx, actor: StudioActor, projectId: string, tryId: string): Promise<StudioTry> {
  await openProject(tx, projectId)
  await oneTry(tx, projectId, tryId)
  await stopOrder(env, tx, actor, tryId)
  return tryJson(await oneTry(tx, projectId, tryId))
}
