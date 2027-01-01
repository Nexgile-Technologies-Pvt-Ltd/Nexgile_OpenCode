/**
 * `data_ask` and `data_explain` (USE-8). A question goes the one way that every other one goes (company-map/across/ask.ts): with the rights, the rows, the limits and the record of the person, and with
 * the same last look before its answer is given. Here it gets its time, its place among those of this caller, and a page.
 *
 * No row is kept, so each page asks once more. The mark of a page holds how far it is and a digest of the question and its whole answer: when a system says something else by then, the caller begins
 * again, and never puts two halves of different answers together.
 */
import { MAP_MCP_LIMITS, MAP_ROWS_NOTE, MAP_SAID_NOTE, type MapMcpToolInput, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import { DATA_LIMITS } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { type AcrossAnswer, askAcross } from '../../company-map/across/ask.ts'
import { acrossById, acrossView } from '../../company-map/across/asked.ts'
import { answerFor } from '../../company-map/across/runner-routes.ts'
import { countingEntries, type CountingEntry } from '../../company-map/counting.ts'
import { nameOf } from '../../company-map/needs.ts'
import { oneLine } from '../../company-map/notes/saying.ts'
import type { Viewer } from '../../company-map/access.ts'
import { memberAllows } from '../../authz/policy.ts'
import { dataEnv, isThere } from '../../data-connections/env.ts'
import { connectionsFor } from '../../data-connections/store.ts'
import { InflightRefusal } from '../inflight.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { enter, named, stillLetIn } from './access.ts'
import { meansOf, saysOf } from './find.ts'
import { answeredNext, answeredText, CUT, DIFFERS, explainedText, noAnswer, partsWords, seconds, SIGNED_OUT, stepsOf, TOO_MANY_AT_ONCE, TOOK_TOO_LONG, WAITS_FOR_PLACE } from './words.ts'

type Answer<N extends 'data_ask' | 'data_explain'> = { result: MapMcpToolOutput<N>; text: string }
type Rows = AcrossAnswer['rows']

const MEANS = 600
/** So long without a stream: the whole request has 65 seconds, and its answer is one. */
const SECONDS_WITHOUT_STREAM = 50

const inOrg = <T>({ app }: McpToolDeps, orgId: string, userId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => app.db.withOrg(orgId, run, { userId, name: `mcp.company_map.${name}` })

export async function askData(deps: McpToolDeps, { question, title, rows: wanted = MAP_MCP_LIMITS.rowsUsually, page, organisation }: MapMcpToolInput<'data_ask'>, ctx: McpToolContext): Promise<Answer<'data_ask'>> {
  const org = named(ctx, organisation, 'sources')
  const from = page === undefined ? null : markOf(page)
  const { userId } = ctx.principal
  const viewer = await inOrg(deps, org.id, userId, 'asks', (tx) => enter(deps, tx, ctx, org, 'data.ask'))
  const { asks } = ctx.companyMap ?? {}
  const limit = asks ? MAP_MCP_LIMITS.askSeconds : SECONDS_WITHOUT_STREAM
  const time = AbortSignal.timeout(limit * 1000)
  const signal = AbortSignal.any([ctx.signal, time, ...(asks ? [asks.signal] : [])])
  const leave = asks && (await asks.place(() => asks.tell(WAITS_FOR_PLACE)).catch((error: unknown) => { throw error instanceof InflightRefusal ? TOO_MANY_AT_ONCE : signal.aborted ? SIGNED_OUT : error }))
  try {
    const id = Bun.randomUUIDv7()
    ctx.scope.questionId = id
    const env = dataEnv(deps.app)
    const asked = await askAcross(env, {
      orgId: org.id, id, userId, workspaceId: null, sessionId: null, isHere: (tx) => stillLetIn(deps, tx, ctx, org.id), title: title ?? oneLine(question).slice(0, DATA_LIMITS.titleChars).toWellFormed(), question, lines: MAP_MCP_LIMITS.rowsOfQuestion,
      onParts: (parts) => asks?.tell(partsWords(parts)),
    }, signal)
    const { answer } = asked
    const seen = answerFor(asked, { userId, manages: memberAllows(viewer.standing, 'data.manage') })
    if (!answer || !seen.rows) {
      if (seen.reason === 'stopped' && time.aborted) throw TOOK_TOO_LONG(limit)
      if (seen.reason === 'stopped' && asks?.signal.aborted) throw SIGNED_OUT
      throw noAnswer(asked.question)
    }
    const all = inOneOrder(answer, answer.rows.length > wanted || from !== null)
    const mark = digestOf(question, answer, all)
    if (from && from.digest !== mark) throw new McpToolFailure('conflict', 'The systems answer something else now than when the first page was given. Begin again without page, and do not put the two together.', { question: id })
    const begin = from?.offset ?? 0
    if (begin > 0 && begin >= all.length) throw new McpToolFailure('invalid_input', 'There is no such page. Take page as the answer before has it.')
    const { rows, isShort } = onPage(all.slice(begin, begin + wanted))
    const then = begin + rows.length
    const { version, uses } = await inOrg(deps, org.id, userId, 'means', async (tx) => {
      const { version, entries } = await countingEntries(tx, viewer, { now: asked.question.at, keys: asked.question.uses, ...(asked.question.mapVersionAt && { at: asked.question.mapVersionAt.toISOString() }) })
      const byName = new Map(entries.map((entry) => [nameOf(entry), entry]))
      return { version, uses: asked.question.uses.flatMap((use) => { const entry = byName.get(nameOf(use)); return entry ? [{ entry: nameOf(entry), title: entry.title, means: meansOf(entry, MEANS) }] : [] }) }
    })
    const isCut = answer.isCut && !isWhole(question, all.length)
    const said = {
      question: id, title: asked.question.title, askedAt: seen.at, version, sources: [...new Set(seen.parts.flatMap(({ source }) => (source === null ? [] : [oneLine(source)])))], from: answer.from.map((one) => ({ ...one, source: oneLine(one.source), about: oneLine(one.about) })), columns: seen.rows.columns.map(({ name, kind, unit, number }) => ({ name, kind, unit, number: number ? nameOf({ kind: 'number', id: number }) : null })), rows,
      of: { rows: all.length, isCut }, page: then < all.length ? `${then}-${mark}` : null, facts: seen.rows.facts,
      say: [...(isCut ? [CUT] : []), ...(seen.rows.differs?.length ? [DIFFERS] : []), ...seen.rows.notes, ...(isShort ? [`A value of more than ${MAP_MCP_LIMITS.cellChars.toLocaleString('en-US')} letters is cut here.`] : [])],
      uses, seconds: seconds(seen.ms ?? 0), next: answeredNext(id, all.length),
    }
    return { result: { organisation: org.slug, note: MAP_ROWS_NOTE, ...said }, text: answeredText(said, { from: begin, parts: seen.parts.length }) }
  } finally {
    leave?.()
  }
}

/** "The five largest": whoever asks for five gets all that they asked for, also when there are more. */
export const isWhole = (question: string, rows: number): boolean => rows >= Number(/\blimit\s+(\d{1,6})\s*;?\s*$/i.exec(question)?.[1] ?? Infinity)

// ---- pages ----

function markOf(page: string): { offset: number; digest: string } {
  const [, offset, digest] = /^(\d{1,6})-([A-Za-z0-9_-]{16})$/.exec(page) ?? []
  if (offset === undefined || digest === undefined) throw new McpToolFailure('invalid_input', 'There is no such page. Take page as the answer before has it.')
  return { offset: Number(offset), digest }
}
export const digestOf = (question: string, { columns, isCut }: Pick<AcrossAnswer, 'columns' | 'isCut'>, rows: Rows): string =>
  new Bun.CryptoHasher('sha256').update(JSON.stringify([question, columns.map(({ title, unit }) => [title, unit]), isCut, rows])).digest('base64url').slice(0, 16)

type Ordered = Pick<AcrossAnswer, 'rows' | 'columns' | 'orderedBy'>
/** Two answers with the same rows in the same order, also where the question says none, or leaves it open which of two equal ones comes first. */
export function inOneOrder({ rows, columns, orderedBy }: Ordered, hasPages: boolean): Rows {
  if (!hasPages || orderedBy === null) return rows
  const isNumber = columns.map(({ kind }) => kind === 'number' || kind === 'whole')
  const compare = (a: Rows[number], b: Rows[number]): number => {
    for (const [at, one] of a.entries()) {
      const other = b[at] ?? null
      if (one === other) continue
      if (one === null || other === null) return one === null ? 1 : -1
      const by = isNumber[at] ? Number(one) - Number(other) : 0
      return by || (one < other ? -1 : 1)
    }
    return 0
  }
  const same = (a: Rows[number], b: Rows[number]): boolean => orderedBy.every((at) => a[at] === b[at])
  const groups: Array<Rows> = []
  for (const row of rows) { const last = groups.at(-1); if (last && same(last[0]!, row)) last.push(row); else groups.push([row]) }
  return groups.flatMap((group) => (group.length === 1 ? group : group.toSorted(compare)))
}
/** What fits on a page, at least one row. */
export function onPage(rows: Rows): { rows: Rows; isShort: boolean } {
  const page: Rows = []
  let [chars, isShort] = [0, false]
  for (const row of rows) {
    const short = row.map((value) => { if (value === null || value.length <= MAP_MCP_LIMITS.cellChars) return value; isShort = true; return `${value.slice(0, MAP_MCP_LIMITS.cellChars).toWellFormed()}…` })
    chars += short.reduce((sum, value) => sum + (value?.length ?? 4) + 1, 0)
    if (page.length > 0 && chars > MAP_MCP_LIMITS.rowChars) break
    page.push(short)
  }
  return { rows: page, isShort }
}

// ---- how it was worked out ----

export async function explainData(deps: McpToolDeps, { question: id, organisation }: MapMcpToolInput<'data_explain'>, ctx: McpToolContext): Promise<Answer<'data_explain'>> {
  const org = named(ctx, organisation, 'sources')
  const { userId } = ctx.principal
  return inOrg(deps, org.id, userId, 'explains', async (tx) => {
    const viewer = await enter(deps, tx, ctx, org, 'data.ask')
    const row = await acrossById(tx, id)
    // what somebody else asked is looked at in Nexgile, where it stands who may
    if (!row || row.person.id !== userId) throw new McpToolFailure('not_found', 'There is no such question of this person. Take question as data_ask gave it.')
    ctx.scope.questionId = id
    const env = dataEnv(deps.app)
    const manages = memberAllows(viewer.standing, 'data.manage')
    const open = new Set((await connectionsFor(tx, { userId, manages })).filter((one) => isThere(env, org.id, one)).map((one) => one.id))
    const seen = acrossView(row, { userId, manages, open })
    const keys = seen.map.uses.map(({ kind, id: entry }) => ({ kind, id: entry }))
    const then = keys.length === 0 || !row.mapVersionAt ? { version: seen.map.version, entries: [] as CountingEntry[] } : await countingEntries(tx, viewer, { now: row.at, keys, at: row.mapVersionAt.toISOString() })
    const now = new Map(keys.length === 0 ? [] : (await entriesNow(tx, viewer, deps.app.now(), keys)).map((entry) => [nameOf(entry), entry.digest]))
    const uses = then.entries.map((entry) => ({ entry: nameOf(entry), title: entry.title, means: meansOf(entry, MEANS), says: saysOf(entry.content, MAP_MCP_LIMITS.entryChars).says, changedSince: now.get(nameOf(entry)) !== entry.digest }))
    const isChanged = uses.some(({ changedSince }) => changedSince)
    const said = {
      title: seen.title, asked: seen.question, askedAt: seen.at, state: seen.state, why: seen.message, version: then.version, uses, steps: stepsOf(seen.parts, seen.together), rows: seen.rows,
      next: `${isChanged ? 'The company map says something else today, so the same question can give another number now. ' : ''}The rows are not kept: ask again with data_ask when you need them.`,
    }
    return { result: { organisation: org.slug, question: id, note: MAP_SAID_NOTE, ...said }, text: explainedText(said) }
  })
}
const entriesNow = async (tx: OrgTx, viewer: Viewer, now: number, keys: Parameters<typeof countingEntries>[2]['keys'] & object): Promise<CountingEntry[]> => (await countingEntries(tx, viewer, { now, keys })).entries
