/**
 * Somebody talks with an agent of a draft (CHT-6, docs/agents/try-a-draft.md, "Talk with an agent"). Each message is one try for each model that answers it,
 * so all that holds for a try holds here: which Runtime takes it, who may start it, what the page sees of it, and that it is gone after 30 days.
 *
 * What the agent remembers is kept by the Runtime: Studio names the try before with each message, and the Runtime goes on with its conversation. The
 * version can be another one with each message, so a sentence that was changed counts from the next message on.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioLinkAnswer, TryChat } from '@nexgile/agent-spec/studio-link'
import { CHAT_STEP } from '@nexgile/agent-spec/chats'
import { TRY_TOLD, trySheetKey, TrySheetsOfPerson, writingModels } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS as L, type StudioTryMessageFile, type StudioTryMessage, type StudioNewTry, type StudioTry, type StudioTryChat, type StudioTryChats } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { folded, holdsWords } from '../agents/service.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { ANSWER_LABEL, makeOrder } from '../runtimes/orders.ts'
import { LINK_OF_CHAT, usableRuntime } from '../runtimes/store.ts'
import { filesForOrder, filesForPage } from './files.ts'
import { endOfTry, readTry, refuse, saidForLook, type TryEnv } from './service.ts'
import { CHAT_TITLE_LABEL, hashOfKey, insertTry, isOver, listSaid, openStep, startOf, stateOfTry, triesOfChat, tryJson, type TryRow } from './store.ts'

/** No file of a message has a place in a value. The list of the order has one for each, because the files of an input do. */
const NO_PLACE = ['message']
const forOrder = async (tx: OrgTx, projectId: string, files: readonly StudioTryMessageFile[] | undefined, where: { runtimeId: string; area: string }) =>
  (await filesForOrder(tx, projectId, files?.map((file) => ({ ...file, path: NO_PLACE })), where))?.map(({ path: _, ...file }) => file)
const filesOfMessage = (files: TryChat['files'] = []): StudioTryMessageFile[] => filesForPage(files.map((file) => ({ ...file, path: NO_PLACE }))).map(({ path: _, ...file }) => file)

/** Two people, or one with two windows, write at the same moment: the second one waits here, and then sees the message of the first. */
async function holdChat(tx: OrgTx, projectId: string, group: string): Promise<TryRow[]> {
  const [of] = await tx.named('studio.tries.chat_of')<{ chatId: string }>`select chat_id as "chatId" from studio_tries where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${group} and chat_id is not null`
  if (!of) throw new ApiError('not_found', `There is no such conversation. A message is deleted after ${L.days} days.`)
  await tx.named('studio.tries.hold_chat')`select pg_advisory_xact_lock(hashtextextended(${`studio-chat:${of.chatId}`}, 0))`
  return triesOfChat(tx, projectId, of.chatId)
}

/** The message goes to each of these models, or to none of them. */
export async function sendMessage(env: TryEnv, tx: OrgTx, actor: StudioActor, projectId: string, body: StudioNewTry & { chat: StudioTryMessage }): Promise<StudioTry[]> {
  const { runtimeId, area, version, start, models, chat } = body
  const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
  for (const field of ['input', 'files', 'from', 'pins'] as const) if (body[field] !== undefined) throw wrong(field, 'has to be left out: a message to an agent has none')
  if (start.kind !== 'agent') throw wrong('start.kind', 'must be "agent": nobody else answers a message')
  if (models.length > L.chatModels) throw wrong('models', `at most ${L.chatModels} models answer a message side by side`)

  const before = chat.after === undefined ? [] : await holdChat(tx, projectId, chat.after)
  const last = before.at(-1)
  if (last) checkGoesOn(before, last, body, chat.after!)
  const played = last ? (await readTry(env, tx, last.id))?.chat?.as : chat.as
  if (!played) throw new ApiError('not_found', 'There is no such conversation.')

  const runtime = await usableRuntime(tx, runtimeId)
  const said = runtime && 'areas' in runtime.said ? runtime.said.areas.find(({ id }) => id === area) : undefined
  // an older Runtime does not say it, and is refused for its age
  if (said?.isTest && !said.chat && runtime!.link! >= LINK_OF_CHAT) refuse('chat_not_taken', `In the area "${area}" nobody can talk with an agent. Whoever runs the Runtime can add "chat" to "features" of the area in its settings.`)
  const missing = said?.isTest ? models.find((role) => role !== null && !writingModels(said.models ?? []).some((model) => model.role === role)) : undefined
  if (missing) refuse('model_unknown', `This area has no model "${missing}". Its administrator names the models in the settings of the Runtime.`)

  const files = await forOrder(tx, projectId, chat.files, { runtimeId, area })
  const sheets = sheetsFor(chat.sheets, models, last !== undefined, wrong)
  const turn = (last?.chatTurn ?? 0) + 1
  const ids: string[] = []
  for (const model of models) {
    // the newest message that reached this model: one that no Runtime began with is in no conversation
    const after = before.findLast((row) => row.model === model && row.changes > 0)?.id
    const { orderId } = await makeOrder(env, tx, actor, {
      do: 'try', runtimeId, area, projectId, version, start: { agent: start.id }, input: {}, ...(model !== null && { model }),
      chat: { text: chat.text, ...(files && { files }), ...(after !== undefined && { after }), as: played, ...(after !== undefined && sheets.has(model) && { sheets: sheets.get(model)! }) },
    })
    ids.push(orderId)
    const isFirst = ids.length === 1
    const title = isFirst ? packEncrypted(await env.encryptForOrg(tx, { label: CHAT_TITLE_LABEL, id: orderId }, titleOf(chat.text))) : null
    await insertTry(tx, { id: orderId, projectId, groupId: ids[0]!, start, model, from: null, pins: 0, chat: { id: last?.chatId ?? ids[0]!, turn, title } })
  }
  const rows = new Map((await triesOfChat(tx, projectId, last?.chatId ?? ids[0]!)).map((row) => [row.id, row]))
  return ids.map((id) => tryJson(rows.get(id)!))
}

/** By their model. Each one has its own conversation in the Runtime, and so its own sheets. */
function sheetsFor(given: StudioTryMessage['sheets'], models: readonly (string | null)[], goesOn: boolean, wrong: (path: string, message: string) => ApiError): Map<string | null, TrySheetsOfPerson> {
  if (given?.length && !goesOn) throw wrong('chat.sheets', 'has to be left out: a new conversation has no sheet yet')
  return new Map((given ?? []).map(({ model, ...sheets }, index) => {
    if (!models.includes(model)) throw wrong(`chat.sheets.${index}.model`, 'has to be one of "models"')
    const read = TrySheetsOfPerson.safeParse(sheets)
    if (!read.success) throw new ApiError('validation_failed', undefined, { details: read.error.issues.map(({ path, message }) => ({ path: ['chat', 'sheets', index, ...path].join('.'), message })) })
    return [model, read.data]
  }))
}

const titleOf = (text: string): string => [...text.replace(/\s+/g, ' ').trim()].slice(0, L.chatTitle).join('')

function checkGoesOn(before: readonly TryRow[], last: TryRow, { runtimeId, area, start, models }: StudioNewTry, after: string): void {
  if (last.groupId !== after) refuse('chat_went_on', 'Somebody has written in this conversation since. Look at it again, and then send your message.')
  if (before.some((row) => !isOver(stateOfTry(row)))) refuse('chat_busy', 'An answer in this conversation is still being written. Wait for it, or stop it.')
  if (last.runtimeId !== runtimeId || last.area !== area) refuse('other_place', `Only the Runtime "${last.runtimeName}" knows what was said before, in its area "${last.area}". Go on there, or begin a new conversation.`)
  if (!Bun.deepEquals(startOf(last), start)) refuse('other_start', `This conversation is one with the agent "${last.startId}". Begin a new one with the other agent.`)
  if (models.some((model) => !before.some((row) => row.model === model))) refuse('other_models', 'One of these models has not read what was said before. Begin a new conversation to compare it.')
  if (last.chatTurn! >= L.chatTurns) throw new ApiError('limit_reached', `A conversation takes at most ${L.chatTurns} messages here. Begin a new one.`, { details: { limit: 'studio_chat_messages', max: L.chatTurns } })
}

// ── For the page ─────────────────────────────────────────────────────────────

interface ChatRow {
  id: string
  /** The group of its newest message. */
  last: string
  messages: number
  isOpen: boolean
  costUsd: string | null
  models: Array<string | null>
}

/** The one with the newest message first, and only those behind `before`, the newest message of the last one that is known already. */
const chatRows = (tx: OrgTx, projectId: string, { before, only, limit }: { before: string | null; only: readonly string[] | null; limit: number }) => tx.named('studio.tries.chats')<ChatRow>`
  select c.id, c.last, c.messages, c.models, exists (
    select 1 from studio_tries t join studio_runtime_orders o on o.org_id = t.org_id and o.id = t.id where t.org_id = ${tx.orgId} and t.chat_id = c.id and t.project_id = ${projectId} and o.state in ('waiting', 'taken')) as "isOpen",
    c.cost as "costUsd"
  from (
    select chat_id as id, (array_agg(group_id order by id desc))[1] as last, count(distinct chat_turn)::int as messages, trim_scale(sum(cost_usd))::text as cost, array_agg(model order by id) as models
    from studio_tries where org_id = ${tx.orgId} and project_id = ${projectId} and chat_id is not null ${only === null ? tx.fragment`` : tx.fragment`and chat_id = any(${textArray(only)}::uuid[])`} group by chat_id) c
  ${before === null ? tx.fragment`` : tx.fragment`where c.last < ${before}`} order by c.last desc limit ${limit}`

const readTitle = async (env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, { id, title }: { id: string; title: Uint8Array }): Promise<string> =>
  new TextDecoder().decode(await env.decryptForOrg(tx, { label: CHAT_TITLE_LABEL, id }, unpackEncrypted(new Uint8Array(title))))

/** The oldest message that is left of each of them. */
const firstMessages = (tx: OrgTx, projectId: string, only: readonly string[] | null) => tx.named('studio.tries.chat_titles')<{ chatId: string; id: string; title: Uint8Array }>`
  select distinct on (chat_id) chat_id as "chatId", id, chat_title_encrypted as title from studio_tries
  where org_id = ${tx.orgId} and project_id = ${projectId} and chat_title_encrypted is not null ${only === null ? tx.fragment`` : tx.fragment`and chat_id = any(${textArray(only)}::uuid[])`} order by chat_id, id`

export async function listChats(env: TryEnv, tx: OrgTx, projectId: string, { q = '', before = null }: { q?: string; before?: string | null }): Promise<StudioTryChats> {
  await openProject(tx, projectId)
  let found: string[] | null = null
  if (q.trim() !== '') {
    const holds = holdsWords(q)
    const titles = await Promise.all((await firstMessages(tx, projectId, null)).map(async (row) => ({ chatId: row.chatId, text: await readTitle(env, tx, row) })))
    found = titles.filter(({ text }) => holds(folded(text))).map(({ chatId }) => chatId)
    if (found.length === 0) return { chats: [], more: false }
  }
  const rows = await chatRows(tx, projectId, { before, only: found, limit: L.chats + 1 })
  const shown = rows.slice(0, L.chats)
  const ids = shown.map(({ id }) => id)
  const titles = new Map(await Promise.all((await firstMessages(tx, projectId, ids)).map(async (row) => [row.chatId, { id: row.id, text: await readTitle(env, tx, row) }] as const)))
  const about = new Map((await triesOfChat(tx, projectId, ids, [...titles.values()].map(({ id }) => id).concat(shown.map(({ last }) => last)))).map((row) => [row.id, row]))
  return {
    chats: shown.map(({ id, last, messages, isOpen, costUsd, models }) => {
      const [title, newest] = [titles.get(id), about.get(last)!]
      const first = (title && about.get(title.id)) ?? newest
      return {
        id, last, title: title?.text ?? '', agent: first.startId, runtime: { id: first.runtimeId, name: first.runtimeName }, area: first.area, models: [...new Set(models)],
        startedBy: person(first.createdBy, first.createdByName, first.tokenName), startedAt: first.createdAt.toISOString(), lastAt: newest.createdAt.toISOString(), messages, isOpen, costUsd,
      }
    }),
    more: rows.length > L.chats,
  }
}

const TOLD_HASH = hashOfKey(TRY_TOLD)

/** The entries that a page asks for only when somebody wants to read them: what each model was told, and what stands in each sheet that the answers name. */
async function besideSteps(env: Pick<TryEnv, 'decryptForOrg'>, tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  const answer = hashOfKey(CHAT_STEP)
  const rows = await tx.named('studio.tries.chat_talks')<{ id: string; step: Uint8Array }>`
    select try_id as id, step_encrypted as step from studio_try_steps where org_id = ${tx.orgId} and try_id = any(${textArray(ids)}::uuid[]) and key_hash = decode(${answer}, 'hex')`
  const talks = await Promise.all(rows.map(async ({ id, step }) => (await openStep(env.decryptForOrg, tx, id, answer, step)).talk))
  return [...new Set([TOLD_HASH, ...talks.flatMap((talk) => talk?.sheets ?? []).map((sheet) => hashOfKey(trySheetKey(sheet)))])]
}

/** All that was said, and how far each answer is. The newest messages have what their tools gave with them, as many as fit into one answer. */
export async function readChat(env: TryEnv, tx: OrgTx, projectId: string, chatId: string): Promise<StudioTryChat> {
  const project = await openProject(tx, projectId)
  const rows = await triesOfChat(tx, projectId, chatId)
  const [first] = rows
  const last = first && (await readTry(env, tx, rows.at(-1)!.id))?.chat
  if (!last) throw new ApiError('not_found', `There is no such conversation. A message is deleted after ${L.days} days.`)

  const ids = textArray(rows.map(({ id }) => id))
  const beside = textArray(await besideSteps(env, tx, rows.map(({ id }) => id)))
  const sizes = new Map((await tx.named('studio.tries.chat_sizes')<{ id: string; bytes: number }>`
    select try_id as id, sum(octet_length(step_encrypted))::float8 as bytes from studio_try_steps where org_id = ${tx.orgId} and try_id = any(${ids}::uuid[]) and key_hash <> all(select decode(hash, 'hex') from unnest(${beside}::text[]) as hash) group by try_id`).map(({ id, bytes }) => [id, bytes]))
  let left: number = L.lookBytes
  const whole = new Set(rows.toReversed().filter(({ id }) => (left -= sizes.get(id) ?? 0) >= 0).map(({ id }) => id))
  const steps = await tx.named('studio.tries.chat_steps')<{ id: string; keyHash: string; place: number; step: Uint8Array }>`
    select try_id as id, encode(key_hash, 'hex') as "keyHash", place, step_encrypted as step from studio_try_steps
    where org_id = ${tx.orgId} and try_id = any(${textArray([...whole])}::uuid[]) and key_hash <> all(select decode(hash, 'hex') from unnest(${beside}::text[]) as hash) order by try_id, place`
  const answers = new Map((await tx.named('studio.tries.chat_answers')<{ id: string; answer: Uint8Array }>`
    select id, answer_encrypted as answer from studio_runtime_orders where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) and answer_encrypted is not null`).map(({ id, answer }) => [id, answer]))
  const said = Map.groupBy(await listSaid(tx, rows.map(({ id }) => id)), ({ tryId }) => tryId)

  const lookOf = async (row: TryRow): Promise<StudioTryChat['turns'][number]['tries'][number]['look']> => {
    if (!whole.has(row.id)) return null
    const kept = answers.get(row.id)
    const answer = kept ? (JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: ANSWER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(kept))))) as StudioLinkAnswer) : null
    return {
      steps: await Promise.all(steps.filter(({ id }) => id === row.id).map(async ({ keyHash, place, step }) => ({ place, step: (await openStep(env.decryptForOrg, tx, row.id, keyHash, step)) as unknown as Record<string, unknown> }))),
      // what the model was told is not here, and the page asks for it when somebody wants to read it
      at: row.changes, more: false, isCut: row.isCut, said: await saidForLook(env, tx, said.get(row.id) ?? []), ...endOfTry(row, answer),
    }
  }
  const groups = Map.groupBy(rows, ({ groupId }) => groupId)
  return {
    id: chatId, agent: first!.startId, runtime: { id: rows.at(-1)!.runtimeId, name: rows.at(-1)!.runtimeName }, area: first!.area, models: [...new Set(rows.map(({ model }) => model))], as: last.as,
    turns: await Promise.all([...groups].map(async ([group, tries]) => {
      const { text, files } = (await readTry(env, tx, tries[0]!.id))!.chat!
      return { group, turn: tries[0]!.chatTurn!, text, files: filesOfMessage(files), tries: await Promise.all(tries.map(async (row) => ({ try: tryJson(row), look: await lookOf(row) }))) }
    })),
    newestVersion: project.version,
  }
}
