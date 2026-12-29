/**
 * OBS-6: questions about made-up runs with a known reason. A model that only repeats what the tools put first has to say the right thing, so this measures
 * the tools and the way of the answer, not a model. Every number in an answer is counted again with the filter that is behind it.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ModelAnswer, ModelRequest } from '@nexgile/agent-runtime/contracts'
import { type Fact, Facts, RunQuestionDesk, USUAL_RUN_QUESTIONS } from '@nexgile/agent-runtime/run-questions'
import { giveRole, numbersOfRuns, putArea, putPerson } from '@nexgile/agent-runtime/store'
import { addTestRelease, createTestStore, type TestStore } from '@nexgile/agent-runtime/store/testing'
import { z } from 'zod'
import { FINDER, finderOf } from '../../runs/finder.ts'
import { looksFor, type LooksParts } from '../looks.ts'
import { type MadeRuns, makeRuns, NOW, USUAL } from './made-up-runs.ts'

const ZONE = 'Europe/Berlin'
const wordsOf = (fact: Fact): string => new Facts(ZONE).words(fact)

let t: TestStore
let owner: SQL
let parts: LooksParts
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator((tx) => putPerson(tx, { id: 'olga', issuer: 'https://id.example.com', subject: 'olga', email: 'olga@acme.test', name: 'Olga', at: NOW }))
  const titled = (title: string) => ({ title })
  const pkg = {
    manifest: { name: 'refunds', title: 'Refunds' }, workflows: { refund: titled('Refund a customer'), letters: titled('Answer letters') }, agents: { clerk: titled('Invoice clerk') },
    reads: { 'list-invoices': titled('List invoices'), 'get-order': titled('Get an order') }, actions: { 'book-refund': titled('Book a refund') },
  }
  parts = { store: t.store, releases: { inUse: async () => [pkg] }, log: { warn() {} } } as unknown as LooksParts
}, 30_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

let areas = 0
async function areaWith(runs: readonly MadeRuns[], role = 'auditor'): Promise<string> {
  const area = `area-${++areas}`
  await t.store.asAdministrator((tx) => putArea(tx, { id: area, name: area, timeZone: ZONE, at: NOW }))
  await t.store.inArea(area, (tx) => giveRole(tx, { personId: 'olga', role, by: 'test', at: NOW }))
  for (const version of ['1.7.2', '1.8.0']) await addTestRelease(t.store, area, version)
  await makeRuns(owner, area, runs)
  return area
}

type Look = [tool: string, input: JsonObject]
/** Looks up what it is told, and then says what the tools have put first, word for word. */
function repeats(looks: readonly Look[], seen: ModelRequest[], facts: () => Fact[]) {
  const answer = (toolCalls: Array<{ name: string; input: JsonObject }>): ModelAnswer => ({
    kind: 'answer', ended: 'tool_calls', model: { connection: 'house', model: 'large', version: null }, usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.01', tries: [],
    message: { role: 'assistant', text: '', toolCalls: toolCalls.map((call, at) => ({ callId: `call-${seen.length}-${at}`, ...call })) },
  }) as unknown as ModelAnswer
  return {
    async highestCost() { return { kind: 'cost' as const, usd: '0.05' } },
    async call(request: ModelRequest): Promise<ModelAnswer> {
      seen.push(structuredClone(request))
      const said = request.messages.flatMap((message) => (message.role === 'tool' ? message.text.split('\n') : []))
      if (said.length === 0) return answer(looks.map(([name, input]) => ({ name, input })))
      // the marks alone, as it is told to
      const marksOf = (line: string): string => facts().reduce((so, fact) => so.replaceAll(`{${fact.id}}=${wordsOf(fact)}`, `{${fact.id}}`), line)
      const sentences = said.filter((line) => line.includes('{f')).slice(0, 6).map((line) => marksOf(line).replace(/^(?:- |\d\. )/, ''))
      return answer([{ name: 'answer', input: { language: 'en', sentences } }])
    },
  }
}

async function ask(area: string, question: string, looks: readonly Look[]) {
  const seen: ModelRequest[] = []
  let found = new Facts(ZONE)
  const errors: unknown[] = []
  const desk = new RunQuestionDesk({
    store: t.store, keys: { current: 'k1', keys: new Map([['k1', new Uint8Array(32).fill(7)]]) }, clock: { now: () => NOW } as never, models: repeats(looks, seen, () => found.all()), stops: { covering: async () => null } as never, program: 'test',
    settingOf: () => USUAL_RUN_QUESTIONS, labelsOf: async () => [], checksWith: () => ({ check: async ({ value }: { value: unknown }) => ({ verdict: 'pass', value }) }) as never, looksFor: (wanted) => looksFor(parts, { ...wanted, facts: (found = wanted.facts) }), onError: (error) => errors.push(error),
  })
  expect(await desk.ask({ areaId: area, personId: 'olga', id: `q-${crypto.randomUUID()}`, text: question, filter: { last: '30d' }, seesAll: true })).toBe('asked')
  await desk.idle()
  expect(errors).toEqual([])
  const { questions } = await desk.list(area, { personId: 'olga', seesAll: true })
  const asked = questions.at(-1)!
  const told = seen.at(-1)!.messages.flatMap((message) => (message.role === 'tool' ? [message.text] : [])).join('\n')
  const text = (asked.answer?.sentences ?? []).map((sentence) => sentence.replaceAll(/\{(f\d+)\}/g, (_, id: string) => wordsOf(asked.answer!.facts.find((fact) => fact.id === id)!)))
  return { asked, told, text, seen }
}

/** Each number of runs in what a tool said is the number of runs that the page shows with the filter behind it. */
async function countsAgain(area: string, facts: readonly Fact[]): Promise<number> {
  let counted = 0
  for (const fact of facts) {
    if (fact.kind !== 'count') continue
    const { from, to, ...finder } = finderOf(z.object(FINDER).parse(fact.filter), { caller: { kind: 'person', id: 'olga', areas: new Map([[area, new Set(['auditor'])]]) } as never, area, timeZone: ZONE, now: NOW })
    const { total } = await t.store.inArea(area, (tx) => numbersOfRuns(tx, finder, [from ?? new Date('2026-01-01'), to!]))
    expect([fact.id, fact.filter, total.runs]).toEqual([fact.id, fact.filter, Number(fact.value)])
    counted += 1
  }
  return counted
}
/** All facts that the tools have found for these looks, also those that no sentence has. */
async function allFacts(area: string, looks: readonly Look[]): Promise<Fact[]> {
  const facts = new Facts(ZONE)
  const found = (await looksFor(parts, { areaId: area, personId: 'olga', now: NOW, timeZone: ZONE, seesAll: true, filter: {}, facts }))!
  for (const [tool, input] of looks) await found.look(tool as never, input)
  return facts.all()
}

const slow = { ...USUAL, 'list-invoices': { ms: 10_000 } }
const before: MadeRuns = { days: [14, 3], perDay: 10 }
const since = '2026-12-25 16:00'

interface Asked {
  question: string
  runs: MadeRuns[]
  looks: Look[]
  /** What the first reason in the answer has to say. */
  says: RegExp
  /** What must not stand in it. */
  never?: RegExp
}
const QUESTIONS: Asked[] = [
  {
    question: 'Why are refunds slower since the new version?', runs: [before, { days: [3, 0], perDay: 10, version: '1.8.0', uses: slow }, { days: [3, 0], perDay: 4 }], looks: [['compare_times', { what: 'time', since }]],
    says: /A run works longer than before: [\d.]+ s on average, before 7\.5 s\.[^]*The tool "List invoices": one call takes 9 s to 11 s in Refunds 1\.8\.0, before 720 ms to 880 ms\. This makes 100 % of the difference\.[^]*the change came with this release/,
  },
  {
    question: 'Is version 1.8.0 slower?', runs: [before, { days: [3, 0], perDay: 5, version: '1.8.0', uses: slow }, { days: [3, 0], perDay: 5, uses: slow }], looks: [['compare_times', { what: 'time', since }]],
    says: /The tool "List invoices": one call takes 9[^]*The runs of other releases changed too, so this release is not the reason/, never: /came with this release/,
  },
  {
    question: 'Why do runs take so much longer?', runs: [before, { days: [3, 0], perDay: 10, uses: { ...USUAL, 'list-invoices': { ms: 800, times: 9 } } }], looks: [['compare_times', { what: 'time', since }]],
    says: /The tool "List invoices": a run calls it 9 times, before 1 times\. This makes 100 % of the difference/,
  },
  {
    question: 'What is new since Friday that makes it slow?', runs: [before, { days: [3, 0], perDay: 10, version: '1.8.0', uses: { ...USUAL, 'get-order': { ms: 6_000 } } }], looks: [['compare_times', { what: 'time', since }]],
    says: /The tool "Get an order": it is new\. A run calls it 1 times, and before no run did\. This makes 100 % of the difference[^]*All runs since are of this release/,
  },
  {
    question: 'Is the model slower?', runs: [before, { days: [3, 0], perDay: 10, uses: { ...USUAL, 'claude/large': { kind: 'model', ms: 9_000, times: 2, usd: 0.01 } } }], looks: [['compare_times', { what: 'time', since }]],
    says: /The answers of the model "large": one call takes [\d.]+ s to [\d.]+ s, before [\d.]+ s to [\d.]+ s\. This makes 100 % of the difference/,
  },
  {
    question: 'Did the other model make it slower?', runs: [before, { days: [3, 0], perDay: 10, uses: { 'list-invoices': { ms: 800 }, 'book-refund': { kind: 'action', ms: 500 }, 'claude/huge': { kind: 'model', ms: 8_000, times: 2, usd: 0.05 } } }], looks: [['compare_times', { what: 'time', since }]],
    says: /The answers of the model "huge": it is new/,
  },
  {
    question: 'Why did the average time go up?', looks: [['compare_times', { what: 'time', since }]],
    runs: [before, { days: [14, 3], perDay: 1, workflow: 'letters', uses: { 'claude/large': { kind: 'model', ms: 20_000, times: 2, usd: 0.05 } } }, { days: [3, 0], perDay: 10 }, { days: [3, 0], perDay: 20, workflow: 'letters', uses: { 'claude/large': { kind: 'model', ms: 20_000, times: 2, usd: 0.05 } } }],
    says: /The mix of the runs: 67 % of them are now of the workflow "Answer letters", before 9\.4 %\. This makes 100 % of the difference/,
  },
  {
    question: 'Why is it faster now?', runs: [{ ...before, uses: { ...USUAL, 'get-order': { ms: 6_000 } } }, { days: [3, 0], perDay: 10 }], looks: [['compare_times', { what: 'time', since }]],
    says: /A run works shorter than before[^]*The tool "Get an order": no run calls it any more\. Before, a run did it 1 times/,
  },
  {
    question: 'Something is slow. Since when, and why?', runs: [{ days: [20, 6], perDay: 10 }, { days: [6, 0], perDay: 10, uses: slow }], looks: [['compare_times', { what: 'time' }]],
    says: /The largest change of the last weeks begins on Wed, 23 Dec 2026[^]*The tool "List invoices": one call takes 9/,
  },
  {
    question: 'Why do more runs fail since Friday?', looks: [['compare_times', { what: 'errors', since }]],
    runs: [before, { days: [3, 0], perDay: 10, fails: { each: 3, error: 'unavailable' }, uses: { ...USUAL, 'list-invoices': { ms: 800, errors: 1 } } }],
    says: /More runs end with an error than before: 33 % *, before 0 %\.[^]*The error unavailable: 33 % of the runs \(10 runs\), before 0 %\. This makes 100 % of the difference\.[^]*The tool "List invoices": 33 % of its calls fail, before 0 %/,
  },
  {
    question: 'Which error is new in the letters?', looks: [['compare_times', { filter: { workflow: 'letters' }, what: 'errors', since }]],
    runs: [{ ...before, fails: { each: 4, error: 'invalid_output' } }, { days: [14, 3], perDay: 5, workflow: 'letters' }, { days: [3, 0], perDay: 10, fails: { each: 2, error: 'invalid_output' } }, { days: [3, 0], perDay: 5, workflow: 'letters', fails: { each: 5, error: 'unavailable' } }],
    says: /The error unavailable: 20 % of the runs \(3 runs\)/, never: /invalid_output/,
  },
  {
    question: 'Did 1.8.0 fix the errors?', runs: [{ ...before, fails: { each: 4, error: 'invalid_output' } }, { days: [3, 0], perDay: 10, version: '1.8.0' }, { days: [3, 0], perDay: 8, fails: { each: 4, error: 'invalid_output' } }], looks: [['compare_times', { what: 'errors', since }]],
    says: /Fewer runs end with an error than before[^]*The error invalid_output[^]*the change came with this release/,
  },
  {
    question: 'Why does a refund cost more?', runs: [before, { days: [3, 0], perDay: 10, uses: { ...USUAL, 'claude/large': { kind: 'model', ms: 3_000, times: 2, usd: 0.04 } } }], looks: [['compare_times', { what: 'cost', since }]],
    says: /A run costs more than before: 0\.08 USD on average, before 0\.02 USD\.[^]*The answers of the model "large": one call costs 0\.04 USD, before 0\.01 USD\. This makes 100 % of the difference/,
  },
  {
    question: 'Why is it so dear since Friday?', runs: [before, { days: [3, 0], perDay: 10, uses: { ...USUAL, 'claude/large': { kind: 'model', ms: 300, times: 20, usd: 0.01 } } }], looks: [['compare_times', { what: 'cost', since }]],
    says: /The answers of the model "large": a run calls it 20 times, before 2 times\. This makes 100 % of the difference/,
  },
  {
    question: 'Why are there so many more runs?', runs: [before, { days: [3, 0], perDay: 10 }, { days: [3, 0], perDay: 40, start: 'schedule', startedBy: 'night' }], looks: [['compare_times', { what: 'count', since }]],
    says: /There are more runs than before: 50 a day, before 10\.[^]*Runs begun by a schedule: 40 runs a day, before 0\. This makes 100 % of the difference/,
  },
  {
    question: 'Where have the letters gone?', runs: [before, { days: [14, 3], perDay: 30, workflow: 'letters' }, { days: [3, 0], perDay: 10 }], looks: [['compare_times', { what: 'count', since }]],
    says: /There are fewer runs than before: 10 a day, before 40\.[^]*The workflow "Answer letters": 0 runs a day, before 30\. This makes 100 % of the difference/,
  },
  { question: 'Why are the refunds slower since Friday?', runs: [before, { days: [3, 0], perDay: 10 }], looks: [['compare_times', { what: 'time', since }]], says: /Nothing has changed|That is almost no change/ },
  { question: 'Why is it slower than in autumn?', runs: [{ days: [3, 0], perDay: 10 }], looks: [['compare_times', { what: 'time', since }]], says: /There were no such runs before, so nothing can be compared|from 18 December 2026 on: 0 runs/ },
  {
    question: 'Why does everything take longer?', runs: [before, { days: [3, 0], perDay: 10, ownMs: 9_000 }], looks: [['compare_times', { what: 'time', since }]],
    says: /A run works longer than before/, never: /The tool "|The model "/,
  },
  { question: 'How many runs failed yesterday?', runs: [{ days: [3, 0], perDay: 24, fails: { each: 6, error: 'unavailable' } }], looks: [['count_runs', { filter: { from: '2026-12-27', to: '2026-12-27', state: 'bad' } }]], says: /These runs: 4 runs;/ },
  {
    question: 'Which workflow costs the most?', runs: [{ days: [7, 0], perDay: 10 }, { days: [7, 0], perDay: 3, workflow: 'letters', uses: { 'claude/large': { kind: 'model', ms: 20_000, times: 2, usd: 0.2 } } }], looks: [['count_runs', { filter: { last: '30d' }, by: 'workflow' }]],
    says: /workflow "Refund a customer" of refunds: 70 runs[^]*workflow "Answer letters" of refunds: 21 runs, [^]*cost 0\.4 USD for one/,
  },
  {
    question: 'Which tool is the slowest?', runs: [{ days: [7, 0], perDay: 10, uses: { ...USUAL, 'get-order': { ms: 6_000 } } }], looks: [['count_runs', { filter: { last: '30d' }, by: 'tool' }]],
    says: /The tool "Get an order": 70 calls in 70 runs, one call takes 6 s in the middle/,
  },
  {
    question: 'Show me the slowest runs of this week.', runs: [{ days: [7, 0], perDay: 10 }, { days: [1, 0], perDay: 1, uses: slow, ownMs: 60_000 }], looks: [['find_runs', { filter: { last: '7d' }, order: 'slowest', most: 3 }]],
    says: /There are 68 such runs\. Those that worked the longest:[^]*of "Refund a customer", release Refunds 1\.7\.2, made Mon, 28 Dec 2026, 04:00, state done, worked 74\.9 s, cost 0\.02 USD/,
  },
  {
    question: 'Why did BAD-4711 fail?', runs: [{ days: [3, 0], perDay: 10 }, { days: [1, 0], perDay: 1, keys: 'BAD', fails: { each: 1, error: 'unavailable' }, uses: { ...USUAL, 'get-order': { ms: 6_000, times: 3, errors: 3 } } }], looks: [['open_run', { search: 'BAD-' }]],
    says: /state failed with the error unavailable in the step read, [^]*What it used: The tool "Get an order" 3 times, 16\.2 s together, 3 failed/,
  },
  {
    question: 'On which day were there the most runs?', runs: [{ days: [7, 0], perDay: 10 }, { days: [4, 3], perDay: 50 }], looks: [['count_runs', { filter: { last: '7d' }, by: 'day' }]],
    says: /Thu, 24 Dec 2026: 27 runs[^]*Fri, 25 Dec 2026: 43 runs/,
  },
  {
    question: 'Which release has fewer errors?', runs: [{ days: [7, 0], perDay: 10, fails: { each: 5, error: 'unavailable' } }, { days: [7, 0], perDay: 10, version: '1.8.0' }], looks: [['count_runs', { filter: { last: '30d' }, by: 'release' }]],
    says: /release Refunds 1\.7\.2: 70 runs, 14 with an error \(20 %\)[^]*release Refunds 1\.8\.0: 70 runs, half/,
  },
  {
    question: 'Why is it slower? Tell me everything.', looks: [['compare_times', { what: 'time', since }]],
    runs: [before, { days: [3, 0], perDay: 10, uses: { ...USUAL, 'list-invoices': { ms: 6_800 }, 'claude/large': { kind: 'model', ms: 5_000, times: 2, usd: 0.01 } } }],
    says: /1\. The tool "List invoices"[^]*This makes 60 % of the difference\.\n2\. The answers of the model "large"[^]*This makes 40 % of the difference/,
  },
]

describe('a question with a known reason', () => {
  test.each(QUESTIONS.map((one, at) => [at + 1, one.question, one] as const))('%i. %s', async (_, question, { runs, looks, says, never }) => {
    const area = await areaWith(runs)
    const { asked, told, text } = await ask(area, question, looks)
    // what the tools say, without the marks
    const plain = told.replaceAll(/\{f\d+\}=/g, '')
    if (process.env.SHOW) console.log(`${question}\n${plain}\n=> ${asked.state} ${asked.reason ?? ''} ${text.join(' | ')}\n`)
    expect(plain).toMatch(says)
    if (never) expect(plain).not.toMatch(never)
    expect([asked.state, asked.reason, asked.answer?.leftOut]).toEqual(['answered', null, 0])
    const counted = await countsAgain(area, await allFacts(area, looks))
    if (looks[0]![0] !== 'open_run') expect(counted).toBeGreaterThan(0)
  })
})
