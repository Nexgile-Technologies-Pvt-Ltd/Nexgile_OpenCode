/** An area in the database in which work went wrong, for the looks at it (EVA-7, #2192): runs, errors, messages, low scores and what people said no to. The model is a program here. */
import { SQL } from 'bun'
import { type GroupsOrder, type GroupsReport, GroupsReportSchema, SIGNS_OF_WORK } from '@nexgile/agent-spec/improve'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, processMeaningFinder } from '../../content-checks/index.ts'
import type { Json, ModelAnswer, ModelClient } from '../../contracts/index.ts'
import { closeWords } from '../../quality/reasons.ts'
import { newCaseKey, readRuntimeKeys, wrapCaseKey } from '../../record/case-keys.ts'
import { addTestRelease, createTestStore } from '../../store/testing/index.ts'
import { WrongGroupsDesk } from '../groups.ts'
import { saidNoIn } from './said-no.ts'

const DAY = 86_400_000
const TABLES = ['wrong_cases', 'wrong_groups', 'wrong_group_joins', 'quality_pieces', 'quality_scores', 'quality_runs', 'studio_agent_days', 'conversation_turns', 'conversations', 'limit_reservations', 'limit_counters', 'action_attempts', 'decisions', 'approvals', 'run_events', 'run_facts', 'runs', 'cases']
const keys = readRuntimeKeys([{ id: 'k', key: Buffer.alloc(32, 7).toString('base64') }])

export interface MadeRun { days?: number; state?: string; agent?: string; release?: number; error?: string; isTest?: boolean }
/** What a question for groups holds: the names that are there, and each case with its number. */
export interface GroupsAsked { known: string[]; cases: Array<{ n: number; says: string }> }
export type SaidGroup = { cases: number[]; name: string; kind?: string; cause?: string }

export async function openLooksWorld() {
  const t = await createTestStore()
  const owner = new SQL(t.ownerUrl, { max: 1 })
  const releases = [await addTestRelease(t.store, 'finance', '1.7.0'), await addTestRelease(t.store, 'finance', '1.8.0')]
  const meanings = processMeaningFinder()
  let made = 0
  const w = {
    now: new Date('2026-12-28T09:00:00Z'),
    /** Questions to the model since the world was cleared. */
    asked: 0,
    /** For what a case says, the name of its group and what kind it is. */
    answers: {} as Record<string, { name: string; kind?: string }>,
    groups: null as null | ((asked: GroupsAsked) => SaidGroup[]),
    /** Which of these names are the same mistake, by their numbers, and whether two of them are when it reads them alone. */
    same: (_names: string[]): number[][] => [],
    sure: (_names: string[]): boolean => true,
  }
  const at = (days: number, more = 0) => new Date(w.now.getTime() - days * DAY + more)
  const byAnswers = ({ cases }: GroupsAsked): SaidGroup[] =>
    [...Map.groupBy(cases, ({ says }) => Object.keys(w.answers).find((word) => says.includes(word)) ?? says)].map(([word, its]) => ({ cases: its.map(({ n }) => n), ...(w.answers[word] ?? { name: 'Something else', kind: 'other' }) }))
  const models: ModelClient = {
    highestCost: async () => ({ kind: 'cost', usd: '0.01', model: { connection: 'house', model: 'large', version: null } }) as never,
    async call({ instructions, messages }) {
      w.asked++
      const text = messages.map((message) => ('text' in message ? message.text : '')).join('\n')
      const names = (part: string) => [...part.matchAll(/^\d+\. (.*) \(\w+\)$/gm)].map(([, name]) => name!)
      let said: Json
      if (instructions.includes('names of two groups')) said = { reason: 'x', same: w.sure(names(text)) }
      else if (instructions.includes('names of groups')) said = { same: w.same(names(text)) }
      else {
        const known = names(text.slice(0, text.indexOf('The cases:')))
        const cases = [...text.slice(text.indexOf('The cases:')).matchAll(/^(\d+)\. ((?:.*\n(?!\d+\. |<))*.*)$/gm)].map(([, n, says]) => ({ n: Number(n), says: says! }))
        said = { groups: (w.groups ?? byAnswers)({ known, cases }).map(({ cases: its, name, kind, cause = 'instructions' }) => {
          const there = known.indexOf(name)
          return { cases: its, cause, ...(kind && { kind }), ...(there >= 0 ? { group: there + 1 } : { name }) }
        }) } as Json
      }
      return { kind: 'answer', message: { role: 'assistant', text: JSON.stringify(said), calls: [] }, ended: 'finished', model: { connection: 'house', model: 'large', version: null }, usage: { inputTokens: 1, outputTokens: 1 }, costUsd: '0.001', tries: [] } as unknown as ModelAnswer
    },
  }
  const desk = new WrongGroupsDesk({
    store: t.store, keys, clock: { now: () => w.now } as never, record: { each: async function* () {} } as never, models, meanings,
    content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings }), modelOf: () => 'made-up-judge', policyOf: async () => ({ own: [], readable: [] }),
  })
  return Object.assign(w, {
    t, owner, releases, at,
    async clear(): Promise<void> {
      await owner`set session_replication_role = replica`
      for (const table of TABLES) await owner`delete from ${owner(table)}`
      Object.assign(w, { asked: 0, answers: {}, groups: null })
    },
    async close(): Promise<void> {
      await meanings.close()
      await owner.close()
      await t.drop()
    },
    async addRun({ days = 1, state = 'done', agent = 'refunds', release = 1, error, isTest = false }: MadeRun = {}): Promise<string> {
      const [id, when] = [`look-${++made}`, at(days, made)]
      await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${id}, 'refunds', 'refund', ${id}, ${id}, ${when}, ${when})`
      await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, is_test, started_by_kind, started_by, input, error, created_at, started_at, ended_at)
        values ('finance', ${id}, ${id}, ${releases[release]!}, 'refunds', 'refund', ${state}, ${isTest}, 'api', 'x', '{}', ${error ? JSON.stringify({ code: 'x', message: error }) : null}::text::jsonb, ${when}, ${when}, ${when})`
      await owner`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses)
        values ('finance', ${id}, ${id}, ${when}, 'refunds', 'refund', ${releases[release]!}, ${state}, 'api', 'x', 1, array['agent:' || ${agent}::text])`
      return id
    },
    addEvent: (run: string, type: string, days = 1) =>
      owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${run}, 1, 'k', ${at(days)}, ${type}, 1, 'system', ${'d'.repeat(64)}, '{}', ${'d'.repeat(64)})`,
    async addTurn(talk: string, number: number, run: string, sign: string | null, days = 1): Promise<void> {
      await owner`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, sign) values ('finance', ${talk}, ${number}, ${run}, ${`${talk}-${number}`}, 'b', '\\x00', ${at(days)}, ${sign})`
    },
    /** What a judge wrote about these runs, each with the key of its case. */
    async addLow(runs: string | readonly string[], severity: string | null, { agent = 'refunds', days = 1, says = 'The amount is wrong.' }: { agent?: string; days?: number; says?: string } = {}): Promise<void> {
      const rows = await Promise.all((typeof runs === 'string' ? [runs] : runs).map(async (run) => {
        const key = newCaseKey()
        const reason = await closeWords(t.store.objects, { areaId: 'finance', runId: run }, { agent, judge: 'judge:right' }, key, says)
        return { run, key: Buffer.from(wrapCaseKey(keys, { areaId: 'finance', caseId: run }, key)).toString('hex'), reason: Buffer.from(reason!).toString('hex') }
      }))
      const given = owner`select * from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as g (run text, key text, reason text)`
      await owner`update cases c set data_key = decode(g.key, 'hex') from (${given}) g where c.area_id = 'finance' and c.id = g.run and c.data_key is null`
      await owner`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, chosen_at, ended_at)
        select 'finance', run, ${agent}, 'refunds', ${at(days)}::timestamptz::date, '1.8.0', 'sample', run, 'judged', 1, true, ${severity}, ${w.now}, ${w.now} from (${given}) g`
      await owner`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, reason, severity, at) select 'finance', run, ${agent}, 'judge:right', 'Right', 1, 1, 5, 4, decode(reason, 'hex'), ${severity}, ${w.now} from (${given}) g`
    },
    addLowCall: (run: string, severity: string | null, isLow = true) =>
      owner`insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, event, tool, came, why, place, state, score, is_low, severity, chosen_at, ended_at)
        values ('finance', ${`c/${run}/${++made}`}, 'call', 'refunds', 'refunds', ${at(1)}::timestamptz::date, '1.8.0', ${run}, 3, 'read:get-invoice', 'done', 'sample', ${run}, 'judged', ${isLow ? 1 : 5}, ${isLow}, ${severity}, ${w.now}, ${w.now})`,
    look: async (more: Partial<GroupsOrder> = {}): Promise<GroupsReport> =>
      GroupsReportSchema.parse(JSON.parse(JSON.stringify(await desk.look('finance', { package: 'refunds', days: 30, usd: '5', tests: [], signs: [...SIGNS_OF_WORK], ...more }, { signal: new AbortController().signal })))),
    saidNo: (reasons: readonly string[], more: Parameters<typeof saidNoIn>[4] & { release?: number } = {}) => saidNoIn(owner, w.now, releases[more.release ?? 1]!, reasons, more),
    kindsOf: async () => (await owner`select run_id, kind, agent from wrong_cases order by kind, run_id`).map(({ run_id: run, kind, agent }: { run_id: string; kind: string; agent: string }) => [kind, run, agent]),
  })
}
export type LooksWorld = Awaited<ReturnType<typeof openLooksWorld>>
