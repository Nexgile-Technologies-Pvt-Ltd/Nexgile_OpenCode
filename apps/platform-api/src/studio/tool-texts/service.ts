/**
 * Better texts for the tools out of a service (TOL-3, docs/agents/tool-texts.md): what a person starts, stops and takes over. A model proposes (work.ts),
 * and nothing of it is in the map or in the project before a person takes it.
 *
 * - One round for a source at a time. Its work is an answer of Studio's assistant, with the limits, the place in line and the record of every other one.
 * - What a person wrote is never asked about and never replaced, whichever way a round is started.
 * - Texts that are taken over are a change by that person, as any other: a draft again where the entry was approved, one version of the project for those in
 *   the package, a decision and an audit row for each.
 * - A call gets another name only while nothing calls it by the old one. Everything that names it follows in the same transaction.
 */
import { changesTexts, estimateTexts, followNames, isTooLong, languageOf, mayBeRenamed, questionsFor, textsOf, withTexts, type TextChange } from '@nexgile/agent-ontology/better-texts'
import type { MapEntry } from '@nexgile/agent-ontology/entry'
import { IdSchema, textProblem } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_TOOL_TEXTS_LIMITS as L, type StudioPerson, type StudioToolTextsAnswer, type StudioToolTextsCalls, type StudioToolTextsCallsQuery, type StudioToolTextsConflict, type StudioToolTextsEstimate, type StudioToolTextsFor,
  type StudioToolTextsKey, type StudioToolTextsLeave, type StudioToolTextsQuery, type StudioToolTextsSource, type StudioToolTextsStart, type StudioToolTextsStarted, type StudioToolTextsTake, type StudioToolTextsTaken,
  type StudioToolTextsWork, type StudioToolTextsWritten,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { priceOfModel } from '../../modules/ai-settings/model-price.ts'
import { modelForWork, offerOf } from '../../modules/ai-settings/model-words.ts'
import { beginWork, startAnswer, stopWork, type AssistantActor, type AssistantEnv, type AssistantTurn } from '../assistant/service.ts'
import { refuseChange } from '../branches/check.ts'
import { currentMap, fileOf, holdMap, personOf, writtenAs } from '../ontology/catch-up.ts'
import { record, rewriteAll } from '../ontology/service.ts'
import { callsOfSource, namesOfCalls, readEntries, renameEntries, sourcesOfCalls, writeAbout, writeEntries, type MapRow, type NewRow } from '../ontology/store.ts'
import { holdProject, openProject } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { decideProposals, deleteRound, insertProposals, insertRound, nameOfKey, peopleOf, proposalsOf, renameInRounds, roundOf, roundWithId, setWork, type RoundRow } from './store.ts'
import { findings, isAllWritten, isWeak, keyOf, listed, roundJson, toName, workOut, type Calls, type Worked } from './view.ts'

const SENTENCES: Partial<Record<StudioToolTextsConflict['reason'], string>> = {
  changed: 'This call says something else now.',
  not_there: 'This call is not in the map any more.',
  no_proposal: 'There is no proposal for this call any more.',
  other_number: 'There are more or fewer proposals than you saw.',
  running: 'The model still works on the texts of this service. Stop it, or wait until it is done.',
  not_running: 'The model does not work on these texts now.',
  nothing_to_ask: 'There is nothing to ask the model.',
  nothing_to_measure: 'There are no new texts yet that could be compared.',
  name_taken: 'Another call has this name.',
  name_stays: 'Agents call it by this name already, so it stays.',
  no_name: 'A name has small letters, digits and hyphens.',
  says_nothing_new: 'These texts are there already.',
}
function refuse(reason: StudioToolTextsConflict['reason'], entry?: StudioToolTextsKey): never {
  throw new ApiError('conflict', SENTENCES[reason] ?? 'This cannot be done like this.', { details: { reason, ...(entry && { entry }) } satisfies StudioToolTextsConflict })
}

// ── reading ──────────────────────────────────────────────────────────────────

/** Names that something in the package has: an agent, a rule, a test. Whatever has the word counts, so a name stays rather once too often. */
async function wordsOfPackage(tx: OrgTx, project: ProjectRow): Promise<Set<string>> {
  const words = new Set<string>()
  for (const { content } of await readFiles(tx, project.id, project.version)) for (const [word] of content.matchAll(/[a-z0-9]+(?:-[a-z0-9]+)*/g)) words.add(word)
  return words
}

/** The calls of a source, with the round about it. The caller has brought the map up to date. */
export async function callsOf(tx: OrgTx, project: ProjectRow, source: StudioToolTextsSource): Promise<Calls> {
  const round = await roundOf(tx, project.id, source)
  const rows = await callsOfSource(tx, project.id, source)
  const proposals = new Map((round ? await proposalsOf(tx, round.id) : []).map((one) => [nameOfKey(one.key), one]))
  // only a proposal can give another name
  const isAsked = [...proposals.values()].some(({ state }) => state === 'open' || state === 'left')
  const words = isAsked ? await wordsOfPackage(tx, project) : new Set<string>()
  return { rows, round, proposals, taken: isAsked ? await namesOfCalls(tx, project.id) : { read: new Set(), action: new Set() }, inUse: new Set(rows.map(keyOf).filter(({ id }) => words.has(id)).map(nameOfKey)) }
}

async function written(tx: OrgTx, calls: readonly Worked[]): Promise<{ texts: number; people: StudioPerson[] }> {
  const by = calls.filter(({ mine }) => mine.size > 0)
  const ids = new Set(by.flatMap(({ row: { entry: { writtenBy } } }) => (writtenBy.kind === 'person' ? [writtenBy.id.replace(/^person:/, '')] : [])))
  return { texts: by.reduce((sum, { mine }) => sum + mine.size, 0), people: await peopleOf(tx, [...ids]) }
}

export async function look(tx: OrgTx, projectId: string, { kind, ref }: z.output<typeof StudioToolTextsQuery>): Promise<StudioToolTextsAnswer> {
  const project = await openProject(tx, projectId)
  await currentMap(tx, project)
  const sources = (await sourcesOfCalls(tx, projectId, ['service', 'tool'], L.sources)) as StudioToolTextsAnswer['sources']
  const asked = kind && ref !== undefined ? sources.find((one) => one.kind === kind && one.ref === ref) : sources[0]
  if (!asked) return { sources, look: null }
  const source: StudioToolTextsSource = { kind: asked.kind, ref: asked.ref }
  const found = await callsOf(tx, project, source)
  const calls = workOut(found)
  return {
    sources,
    look: { source, calls: calls.length, weak: calls.filter(isWeak).length, written: await written(tx, calls), round: found.round && roundJson(found.round, calls, found.proposals.values()), ...findings(calls) },
  }
}

export async function list(tx: OrgTx, projectId: string, { kind, ref, ...query }: z.output<typeof StudioToolTextsCallsQuery>): Promise<StudioToolTextsCalls> {
  const project = await openProject(tx, projectId)
  await currentMap(tx, project)
  return listed(workOut(await callsOf(tx, project, { kind, ref })), query)
}

// ── a round ──────────────────────────────────────────────────────────────────

/** The model of the round: the one behind Quick, or the one that the assistant's workspace has. */
export async function modelOfRound(tx: OrgTx) {
  const [workspace] = await tx.named('studio.tool_texts.workspace')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and kind = 'studio_agent' and desired_state <> 'deleted' and state <> 'deleted' order by created_at limit 1`
  const chosen = await modelForWork(tx, workspace?.id ?? null, 'quick', 'read')
  if (!chosen) return null
  const connection = (await offerOf(tx, workspace?.id ?? null)).connections.get(chosen.connection)
  return { connection: chosen.connection, model: chosen.model, price: connection ? priceOfModel(connection, chosen.model) : null }
}

/** Which calls are asked about. In bulk an approved one stays as it is: with other words somebody would have to approve it again. */
function chosenOf(calls: readonly Worked[], which: StudioToolTextsFor): { asked: Worked[]; written: number } {
  const by = new Map(calls.map((call) => [call.key, call]))
  const wanted = typeof which === 'string'
    ? calls.filter((call) => call.row.entry.state !== 'approved' && (which === 'all' || isWeak(call)))
    : [...new Set(which.map(nameOfKey))].map((key, index) => by.get(key) ?? refuse('not_there', which[index]))
  const asked = wanted.filter((call) => !isAllWritten(call))
  if (asked.length > L.calls) throw new ApiError('limit_reached', `A round can have at most ${L.calls} calls. Choose fewer.`, { details: { limit: 'studio_tool_texts_calls', max: L.calls } })
  return { asked, written: wanted.length - asked.length }
}

/** The language of what the file says, or else of the project. */
const languageFor = (calls: readonly Worked[], project: ProjectRow): 'en' | 'de' =>
  languageOf(calls.map(({ told: { texts } }) => [texts.title, texts.when, ...Object.values(texts.fields)].filter(Boolean).join('. ')).join('\n')) ?? languageOf(`${project.title}\n${project.description}`) ?? 'en'

export async function estimate(env: AssistantEnv, tx: OrgTx, projectId: string, { source, calls: which }: z.output<typeof StudioToolTextsStart>): Promise<StudioToolTextsEstimate> {
  const project = await openProject(tx, projectId)
  await currentMap(tx, project)
  const calls = workOut(await callsOf(tx, project, source))
  const { asked, written: byPeople } = chosenOf(calls, which)
  const model = await modelOfRound(tx)
  const parts = questionsFor(asked.map(toName), calls.map(toName), { name: source.ref, language: languageFor(calls, project) })
  const { modelQuestions, cost } = estimateTexts(parts, calls.length, model?.price ? { currency: 'USD', input: String(model.price.read), output: String(model.price.written) } : null)
  return { calls: asked.length, written: byPeople, questions: modelQuestions, costUsd: cost && Number(cost.amount), mostUsd: env.config.chatWorkflowMaxCostUsd, model: model?.model ?? null }
}

const isRunning = (round: RoundRow | null): boolean => round?.answer?.status === 'streaming'
const nameOfSource = ({ ref }: StudioToolTextsSource): string => ref.slice(ref.lastIndexOf('/') + 1) || ref

async function startedJson(tx: OrgTx, project: ProjectRow, source: StudioToolTextsSource): Promise<StudioToolTextsStarted> {
  const found = await callsOf(tx, project, source)
  return { round: roundJson(found.round!, workOut(found), found.proposals.values()) }
}

/** A new round takes the place of the one before, with its proposals. */
export async function start(env: AssistantEnv, orgId: string, actor: AssistantActor, projectId: string, { source, calls: which }: z.output<typeof StudioToolTextsStart>): Promise<StudioToolTextsStarted> {
  const { turn, answer } = await env.db.withOrg(orgId, async (tx) => {
    const project = await holdProject(tx, projectId)
    await holdMap(tx, project)
    // it costs money, and nothing of it could be taken
    await refuseChange(env, tx, actor, projectId, 'project')
    const found = await callsOf(tx, project, source)
    if (isRunning(found.round)) refuse('running')
    // what the round before proposes is not what the calls say
    const calls = workOut({ ...found, round: null, proposals: new Map() })
    const { asked } = chosenOf(calls, which)
    if (asked.length === 0) refuse('nothing_to_ask')
    if (found.round) await deleteRound(tx, found.round.id)
    const turn = await beginWork(env, tx, actor, projectId, { purpose: 'texts', title: `Texts for the tools of ${nameOfSource(source)}` })
    const id = Bun.randomUUIDv7()
    await insertRound(tx, { id, projectId, source, language: languageFor(calls, project), chatId: turn.chatId, userId: actor.userId, at: new Date(env.now()) })
    await insertProposals(tx, id, asked.map(({ row, content, told }) => ({ key: keyOf(row), before: { id: content.id, texts: told.texts } })))
    await record(env, tx, actor, 'studio.tool_texts.started', projectId, { round: id, chatId: turn.chatId, does: 'propose', calls: asked.length })
    return { turn, answer: await startedJson(tx, project, source) }
  }, { userId: actor.userId, name: 'studio.tool_texts.start' })
  startAnswer(env, turn)
  return answer
}

export async function work(env: AssistantEnv, orgId: string, actor: AssistantActor, projectId: string, roundId: string, { do: what }: z.output<typeof StudioToolTextsWork>): Promise<StudioToolTextsStarted> {
  if (what === 'stop') {
    const running = await env.db.withOrg(orgId, async (tx) => {
      await openProject(tx, projectId)
      const round = await knownRound(tx, projectId, roundId)
      return isRunning(round) ? round.answer!.id : refuse('not_running')
    }, { userId: actor.userId, name: 'studio.tool_texts.running' })
    // the answer writes its own audit row; false: it has just ended by itself
    await stopWork(env, orgId, running)
    return env.db.withOrg(orgId, async (tx) => startedJson(tx, await openProject(tx, projectId), (await knownRound(tx, projectId, roundId)).source), { userId: actor.userId, name: 'studio.tool_texts.stopped' })
  }
  const { turn, answer } = await env.db.withOrg(orgId, async (tx) => {
    const project = await holdProject(tx, projectId)
    await holdMap(tx, project)
    await refuseChange(env, tx, actor, projectId, 'project')
    const round = await knownRound(tx, projectId, roundId)
    if (isRunning(round)) refuse('running')
    const proposals = await proposalsOf(tx, round.id)
    const count = (...states: string[]): number => proposals.filter(({ state }) => states.includes(state)).length
    if (what === 'go_on' && count('waiting') === 0) refuse('nothing_to_ask')
    if (what === 'measure' && count('open', 'taken') === 0) refuse('nothing_to_measure')
    const turn: AssistantTurn = await beginWork(env, tx, actor, projectId, { purpose: 'texts', title: `Texts for the tools of ${nameOfSource(round.source)}` })
    const does = what === 'measure' ? 'measure' : 'propose'
    await setWork(tx, round.id, { work: does, chatId: turn.chatId, userId: actor.userId, at: new Date(env.now()) })
    await record(env, tx, actor, 'studio.tool_texts.started', projectId, { round: round.id, chatId: turn.chatId, does, calls: does === 'measure' ? 0 : count('waiting') })
    return { turn, answer: await startedJson(tx, project, round.source) }
  }, { userId: actor.userId, name: 'studio.tool_texts.go_on' })
  startAnswer(env, turn)
  return answer
}

async function knownRound(tx: OrgTx, projectId: string, roundId: string): Promise<RoundRow> {
  const round = await roundWithId(tx, projectId, roundId)
  if (!round) throw new ApiError('not_found', 'These proposals are gone. Another round took their place.')
  return round
}

// ── taking over ──────────────────────────────────────────────────────────────

interface Chosen { call: Worked; change: TextChange; name: string }

const invalid = (key: StudioToolTextsKey, place: string, message: string): never => {
  throw new ApiError('validation_failed', undefined, { details: [{ path: `body.calls.${nameOfKey(key)}.${place}`, message }] })
}
const oneLine = (text: string): string => text.toWellFormed().replace(/[\p{Cc}\s\u2028\u2029]+/gu, ' ').trim()

/** What a person wrote, as the map takes it. */
function changeWritten(call: Worked, { name, fields, words, ...texts }: z.output<typeof StudioToolTextsWritten>): Chosen {
  const key = keyOf(call.row)
  const clean = (place: string, text: string): string => {
    const line = oneLine(text)
    const problem = line === '' ? null : textProblem(line, 'one')
    return problem === null ? line : invalid(key, place, problem)
  }
  const places = new Set(Object.keys(call.told.texts.fields))
  const change: TextChange = {
    ...Object.fromEntries(Object.entries(texts).map(([place, text]) => [place, clean(place, text) || (place === 'title' ? '' : null)])), ...(words && { words: [...new Set(words.map((word) => clean('words', word)).filter((word) => word !== ''))] }),
    ...(fields && { fields: Object.fromEntries(fields.map(({ place, text }) => [places.has(place) ? place : invalid(key, place, 'This call has no such field.'), clean(place, text)])) }),
  }
  if (change.title === '') invalid(key, 'title', 'must not be empty')
  if (isTooLong({ ...textsOf(withTexts(call.content, change)) })) invalid(key, 'texts', 'is too long')
  if (name !== undefined && name !== call.content.id && !IdSchema.safeParse(name).success) refuse('no_name', key)
  return { call, change, name: name ?? call.content.id }
}

function chosenToTake(calls: readonly Worked[], round: RoundRow | null, body: z.output<typeof StudioToolTextsTake>): Chosen[] {
  const offeredBy = (call: Worked): Chosen => {
    if (call.proposal?.state !== 'open' || !call.offered) return refuse('no_proposal', keyOf(call.row))
    return { call, change: call.offered.change, name: call.offered.name }
  }
  if ('round' in body) {
    if (round?.id !== body.round) refuse('no_proposal')
    const open = calls.filter(({ proposal }) => proposal?.state === 'open')
    if (open.length !== body.open) refuse('other_number')
    return open.map(offeredBy)
  }
  const by = new Map(calls.map((call) => [call.key, call]))
  const seen = new Set<string>()
  return body.calls.flatMap(({ kind, id, revision, written: said }) => {
    const key = nameOfKey({ kind, id })
    if (seen.has(key)) return []
    seen.add(key)
    const call = by.get(key)
    if (!call) return refuse('not_there', { kind, id })
    if (call.row.revision !== revision) return refuse('changed', { kind, id })
    return [said ? changeWritten(call, said) : offeredBy(call)]
  })
}

/** Refuses a name that stays, or that another call has. */
function checkNames(chosen: readonly Chosen[], { taken }: Calls, isUsed: (call: Worked) => boolean): void {
  const given = { read: new Set(taken.read), action: new Set(taken.action) }
  for (const { call, name } of chosen) {
    if (name === call.content.id) continue
    const key = keyOf(call.row)
    if (isUsed(call)) refuse('name_stays', key)
    if (given[key.kind].has(name)) refuse('name_taken', key)
    given[key.kind].add(name)
  }
}

/** Every other entry of the map that names one of these calls. */
async function others(tx: OrgTx, projectId: string, changed: ReadonlySet<string>, names: ReadonlyMap<string, string>): Promise<{ rows: NewRow[]; abouts: NewRow[] }> {
  const [rows, abouts]: [NewRow[], NewRow[]] = [[], []]
  for (const row of await readEntries(tx, projectId)) {
    if (changed.has(`${row.entry.kind}/${row.entry.content.id}`)) continue
    const entry = await followNames(row.entry, names)
    if (entry === row.entry) continue
    // what stands in the package names none of them, only a find beside it can
    if (entry.content === row.entry.content) abouts.push({ ...row, entry })
    else rows.push({ ...row, entry, restart: true })
  }
  return { rows, abouts }
}

export async function take(env: AssistantEnv, tx: OrgTx, actor: AssistantActor, projectId: string, body: z.output<typeof StudioToolTextsTake>): Promise<StudioToolTextsTaken> {
  const project = await holdProject(tx, projectId)
  await holdMap(tx, project)
  const at = new Date(env.now())
  const found = await callsOf(tx, project, body.source)
  const chosen = chosenToTake(workOut(found), found.round, body)
  await refuseChange(env, tx, actor, projectId, chosen.map(({ call }) => fileOf(call.row.entry.kind, call.content.id)))
  await checkUse(tx, project, found, chosen)

  const by = personOf(actor.userId)
  const news = chosen.filter(({ call, change, name }) => name !== call.content.id || changesTexts(call.content, change))
  if (news.length === 0 && !chosen.some(({ call }) => call.proposal?.state === 'open')) refuse('says_nothing_new')
  const renamed = news.flatMap(({ call, name }) => (name === call.content.id ? [] : [{ ...keyOf(call.row), to: name }]))
  const names = new Map(renamed.map((one) => [nameOfKey(one), one.to]))
  const changed: Array<{ row: MapRow; entry: MapEntry }> = []
  for (const { call, change } of news) {
    const entry = writtenAs(call.row.entry, withTexts(call.content, change), by, at.toISOString())
    changed.push({ row: call.row, entry: names.size > 0 ? await followNames(entry, names) : entry })
  }
  const { rows, version } = await rewriteAll(env, tx, actor, project, changed, at, (titled, more) => (more === 0 ? `New texts for the tool ${titled}` : `New texts for ${more + 1} tools, such as ${titled}`))
  if (names.size > 0) {
    const named = await others(tx, projectId, new Set(news.map(({ call }) => call.key)), names)
    await renameEntries(tx, projectId, renamed)
    await renameInRounds(tx, projectId, renamed)
    rows.push(...named.rows)
    await writeAbout(tx, projectId, named.abouts)
  }
  await writeEntries(tx, projectId, rows, at)
  if (found.round) {
    const keys = chosen.map(({ call, name }) => ({ ...keyOf(call.row), id: name }))
    for (const from of ['open', 'left'] as const) await decideProposals(tx, found.round.id, keys, { from, to: 'taken' }, actor.userId, at)
  }
  return { taken: chosen.length, version, renamed: renamed.map(({ kind, id, to }) => ({ kind, from: id, to })) }
}

/** What a person writes can ask for another name without a proposal, so what is in use is looked up for it. */
async function checkUse(tx: OrgTx, project: ProjectRow, found: Calls, chosen: readonly Chosen[]): Promise<void> {
  if (chosen.every(({ call, name }) => name === call.content.id)) return
  const words = await wordsOfPackage(tx, project)
  checkNames(chosen, { ...found, taken: await namesOfCalls(tx, project.id) }, ({ row, content }) => row.inPackage || words.has(content.id) || !mayBeRenamed(row.entry))
}

export async function leave(env: AssistantEnv, tx: OrgTx, actor: AssistantActor, projectId: string, { source, calls, leave: isLeft }: z.output<typeof StudioToolTextsLeave>): Promise<{ changed: number }> {
  await holdProject(tx, projectId)
  const round = await roundOf(tx, projectId, source)
  if (!round) return refuse('no_proposal')
  const changed = await decideProposals(tx, round.id, calls, isLeft ? { from: 'open', to: 'left' } : { from: 'left', to: 'open' }, actor.userId, new Date(env.now()))
  if (changed > 0) await record(env, tx, actor, isLeft ? 'studio.tool_texts.left' : 'studio.tool_texts.opened', projectId, { round: round.id, calls: changed })
  return { changed }
}
