/**
 * The runs of one filter in all places where their numbers stand (epic SEE, #2124), through HTTP: the numbers above the list, the list as the page asks for it, the
 * list as a program asks for it with its key, and the file. For 500 filters that nobody has thought of, no number differs.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { COLUMN_IDS, COLUMNS, type Column } from '../runs/columns.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Known, knownRuns, type MadeUpFilter, madeUpFilters } from './found-runs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

/** A person has three files on their way at most. */
const [FILTERS, PEOPLE] = [500, 4]
const AREA = '/api/v1/areas/finance'
const WITH = 'firstWord,tokens,talks,waited,toolCalls,saved'

let t: TestInstallation
let program: Program
let known: Known[]
let people: TestCaller[]
let machine: TestCaller

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: ({ runFiles }) => [runFiles], runFileTimes: { rowsOfPart: 50, roundMs: 20 } })
  people = await Promise.all(Array.from({ length: PEOPLE }, (_, index) => addPerson(program, `auditor-${index}`, { finance: ['auditor'] })))
  machine = await addKey(program, 'finance', 'auditor')
  known = await knownRuns(t, program, { person: people[0]!.id })
}, 60_000)
afterAll(() => t?.drop())

async function answer(caller: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const { status, body: said } = await call(program, caller, method, `${AREA}${path}`, body)
  expect([path, status < 300, said.error?.message]).toEqual([path, true, undefined])
  return said
}
async function rowsFor(caller: TestCaller, words: string): Promise<any[]> {
  const rows: any[] = []
  for (let after: string | null = ''; after !== null; ) {
    const page: { rows: any[]; next: string | null } = await answer(caller, 'GET', `/runs/rows?${words}&limit=100${after && `&after=${encodeURIComponent(after)}`}`)
    rows.push(...page.rows)
    after = page.next
  }
  return rows
}
async function fileFor(caller: TestCaller, filter: Record<string, string>, rows: string, columns: readonly Column[]): Promise<any[]> {
  let { id, state } = await answer(caller, 'POST', '/run-files', { filter, rows, sort: 'at', order: 'desc', columns, format: 'jsonl' })
  for (const last = Date.now() + 20_000; state !== 'done'; await Bun.sleep(10)) {
    if (state === 'failed' || Date.now() > last) throw new Error(`The file is ${state}`)
    state = (await answer(caller, 'GET', `/run-files/${id}`)).state
  }
  const text = await (await fetch(`${program.url}${AREA}/run-files/${id}/content`, { headers: caller.headers })).text()
  return text.split('\n').slice(0, -1).map((line) => JSON.parse(line))
}

/** What a row of the list says, by the names of the file. */
const inFile = ({ id, runs, errors, firstAt, lastAt, numbers, costUsd, savedUsd, files, caseId, conversation }: any) => ({
  id, runs, errors, begun_at: firstAt, last_at: lastAt, worked_ms: numbers.worked, waited_ms: numbers.waited, first_word_ms: numbers.first_word, tokens: numbers.tokens, tokens_in: numbers.tokens_in, tokens_cached: numbers.tokens_cached,
  tokens_out: numbers.tokens_out, tokens_thinking: numbers.tokens_thinking, tool_calls: numbers.tool_calls, cost_usd: costUsd, saved_usd: savedUsd, files, case_id: caseId, conversation: conversation?.id ?? null,
})
/** Where two values differ first, and how. Null: nowhere. */
function firstDifference(one: any, other: any, path = ''): string | null {
  if (one === null || other === null || typeof one !== 'object' || typeof other !== 'object') return one === other ? null : `${path} ${JSON.stringify(one)} and ${JSON.stringify(other)}`
  if (Array.isArray(one) && one.length !== other.length) return `${path} ${one.length} and ${other.length} entries`
  for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) {
    const first = firstDifference(one[key], other[key], `${path}/${key}`)
    if (first !== null) return first
  }
  return null
}
/** The numbers without the moment in which they were asked for: the last seven days begin a little later for whoever asks second. */
const withoutTimes = ({ at: _, from: __, to: ___, bars, ...told }: any) => ({ ...told, bars: bars.map(({ from: ____, ...bar }: any) => bar) })
/** Hundredths of a cent are enough to see a mistake, and no sum of numbers with a point is exact. */
const round = (sum: number): number => Math.round(sum * 1e6) / 1e6
const sumOf = (rows: readonly any[], value: (row: any) => number | string | null): number => round(rows.reduce((sum, row) => sum + Number(value(row) ?? 0), 0))

test(`${FILTERS} filters: the numbers above the list, the page, a program with a key and the file say the same`, async () => {
  const { pick } = randomFrom(2124)
  const filters = madeUpFilters(known, 2124)
  const asked = Array.from({ length: FILTERS }, (_, index) => ({ ...(filters.next().value as MadeUpFilter), by: (['run', 'conversation', 'case'] as const)[index % 3]!, person: pick(people) }))
  const differ: string[] = []
  let [some, next] = [0, 0]
  const work = async (person: TestCaller): Promise<void> => {
    for (let index = next++; index < asked.length; index = next++) {
      const { query, by } = asked[index]!
      const words = new URLSearchParams(query).toString()
      const columns = COLUMN_IDS.filter((id) => by !== 'run' || !('only' in COLUMNS[id]))
      const [above, page, single, byKey, aboveByKey, file] = await Promise.all([
        answer(person, 'GET', `/runs/numbers?${words}&with=${WITH}`), rowsFor(person, `${words}&rows=${by}`), rowsFor(person, `${words}&rows=run`),
        rowsFor(machine, `${words}&rows=${by}`), answer(machine, 'GET', `/runs/numbers?${words}&with=${WITH}`), fileFor(person, query, by, columns),
      ])
      if (single.length > 0 && single.length < known.length) some++
      const say = (where: string, is: unknown, other: unknown): void => {
        const first = firstDifference(is, other)
        if (first !== null) differ.push(`${where}, by ${by}, ${words}: ${first}`)
      }
      const shown = page.map(inFile)
      say('the page and a program', shown, byKey.map(inFile))
      const names = Object.keys(file[0] ?? {})
      say('the page and the file', shown.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => names.includes(name)))), file.map((row) => Object.fromEntries(Object.keys(shown[0]!).filter((name) => names.includes(name)).map((name) => [name, row[name]]))))
      say('the numbers for a person and for a program', withoutTimes(above), withoutTimes(aboveByKey))
      say('the numbers above the list and the list', {
        runs: above.runs, errors: above.errors, cost: round(Number(above.costUsd)), input: above.more.tokens.input, output: above.more.tokens.output, calls: above.more.toolCalls.calls, saved: round(Number(above.more.saved.usd)),
        talks: above.more.talks.talks, waited: above.more.waited.runs, firstWord: above.more.firstWord.runs,
      }, {
        runs: single.length, errors: sumOf(single, ({ errors }) => errors), cost: sumOf(single, ({ costUsd }) => costUsd), input: sumOf(single, ({ numbers }) => numbers.tokens_in), output: sumOf(single, ({ numbers }) => numbers.tokens_out),
        calls: sumOf(single, ({ numbers }) => numbers.tool_calls), saved: sumOf(single, ({ savedUsd }) => savedUsd), talks: new Set(single.flatMap(({ conversation }) => conversation?.id ?? [])).size,
        waited: single.filter(({ numbers }) => (numbers.waited ?? 0) > 0).length, firstWord: single.filter(({ numbers }) => numbers.first_word !== null).length,
      })
    }
  }
  await Promise.all(people.flatMap((person) => [work(person), work(person)]))
  expect(differ.slice(0, 12)).toEqual([])
  expect(differ).toHaveLength(0)
  // most of them find some of the runs and not all: otherwise this would say little
  expect(some).toBeGreaterThan(FILTERS / 2)
}, 240_000)
