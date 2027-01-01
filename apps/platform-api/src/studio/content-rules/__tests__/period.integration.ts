/**
 * GRD-1 on PostgreSQL: how it stood with the ready sets in a time. Runtimes tell how their settings stand and what each day held, the page hears of a setting
 * that breaks a rule, and an auditor reads and saves the report about a month. Run by `bun run test:platform studio/content-rules/__tests__/period`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answerOfPoint, dayAfter, daysBetween, findLawSet, howItStands, type LawSetId, pointsOfSet, readRulesFile, seenOutside, type SetInUse, stateOfRule, switchedOff, switchedOn, withSets, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { STUDIO_LINK_LIMITS, STUDIO_LINK_PROOF_DAYS } from '@nexgile/agent-spec/studio-link'
import { type STUDIO_RULE_SETS_ROUTES, type STUDIO_RULES_PERIOD_ROUTES, StudioRuleSetsSeen, StudioRulesPeriod, type StudioPeriodRule } from '@nexgile/platform-client'
import type { JSONContent } from '@tiptap/core'
import { strFromU8, unzipSync } from 'fflate'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { translator } from '../../../specs/doc-files/words.ts'
import { closePackageReading } from '../../reading/index.ts'
import type { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { STUDIO_RUNTIMES_JOB, watchRuntimes } from '../../runtimes/jobs.ts'
import { periodPdf } from '../period-pdf.ts'
import { NOTHING_YET, rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

let s: RulesWorld
let A: RulesWorld['A']
beforeAll(async () => {
  s = await rulesWorld('period')
  A = s.A
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.close()
})

const now = () => s.r.m.w.clock.now
const iso = (at = now()) => new Date(at).toISOString()
/** So many days ago. */
const day = (ago = 0) => dayAfter(iso().slice(0, 10), -ago)
const sql = () => s.r.m.w.t.admin
const on = (rules: WrittenRules, ...ids: LawSetId[]): WrittenRules => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), rules)
const answered = (rules: WrittenRules, id: LawSetId, answers: SetInUse['answers']): WrittenRules => ({ ...rules, sets: { ...rules.sets, [id]: { ...rules.sets![id]!, answers: { ...rules.sets![id]!.answers, ...answers } } } })

const GOOD: Record<string, [number | null, number | null]> = {
  rules_version: [1, 1], record_days: [3650, 3650], session_hours: [8, 8], idle_minutes: [15, 15], plain_lines: [0, 0], key_age_days: [3, 3], secret_age_days: [10, 10], access_key_days: [30, 30], unused_keys: [0, 0], unused_people: [0, 0],
  administrators: [2, 2], mixed_duties: [0, 0], record_copies: [1, 1], record_stream: [1, 1], alerts_on: [4, 4], budgets_on: [2, 2], files_unscanned: [0, 0], network_limited: [1, 1], clock_off_seconds: [0, 0],
}
const COUNTS: Record<string, [number, number | null]> = { runs: [30, null], texts: [12, 0], approvals: [3, 0], decisions: [9, null], settings: [1, 0], keys: [0, null], roles: [0, null], releases: [1, 0], lists: [24, 0], sign_ins: [5, 0], faults: [0, 0], stops: [0, null], answers: [0, null], deleted: [0, null] }
interface Told {
  day: string
  area?: string
  counts?: object | null
  facts?: object | null
  requests?: object | null
  whole?: boolean
}
const dayOf = (one: Told) => ({ area: 'finance', counts: COUNTS, facts: GOOD, whole: true, ...one })
const told = async (runtime: MadeUpRuntime, days: Told[], status = 200) => {
  const answer = await runtime.send('POST', '/proofs', JSON.stringify({ days: days.map(dayOf) }))
  expect([answer.status, JSON.stringify(answer.body).slice(0, 300)]).toEqual([status, expect.any(String)])
  return answer.body
}
/** The days from so many days ago until yesterday. `more`: what is different on one. Null: nobody tells of it. */
const from = (ago: number, more: (day: string) => Partial<Told> | null = () => ({})): Told[] => Array.from({ length: ago }, (_, at) => day(ago - at)).flatMap((one) => {
  const is = more(one)
  return is === null ? [] : [{ day: one, ...is }]
})
const factsNow = (over: Record<string, number | null> = {}, changed: object | null = null) => Object.entries(GOOD).map(([fact, [value]]) => ({ fact, value: fact in over ? over[fact]! : value, changed: fact in over ? changed : null }))
const PROOFS = () => ({ at: iso(), events: [], deletedRuns: 0, keepsDays: 3650, list: null })
const says = async (runtime: MadeUpRuntime, areas: Array<{ id: string; facts?: object[] }>, { keepsBack = [] as string[], console }: { keepsBack?: string[]; console?: string } = {}) =>
  expect((await runtime.send('POST', '/now', JSON.stringify({ keepsBack, ...(console && { console }), areas: areas.map((area) => ({ waiting: null, budget: null, proofs: PROOFS(), ...area })) }))).status).toBe(200)
/** A Runtime that holds this version, and of which Studio has known for so many days. */
async function plant(name = 'Plant', { knownFor = 60, number = 1, areas = ['finance'], console = 'https://plant.example.com/console/' } = {}): Promise<MadeUpRuntime> {
  const runtime = await s.runtime(name)
  runtime.areas = areas.map((id) => ({ id, isTest: id === 'try-out', open: 0, active: [] }))
  await runtime.ask({ contentRules: { ...NOTHING_YET, holds: { number, digest: 'c'.repeat(64) } } })
  await says(runtime, areas.map((id) => ({ id })), { console })
  await sql()`update studio_runtime_areas set known_since = known_since - ${knownFor} * interval '1 day' where runtime_id = ${runtime.id}`
  return runtime
}
/** Signs these rules, as if it had been so many days ago. */
async function signed(rules: WrittenRules, ago = 40) {
  const newest = await s.signed(rules)
  await sql()`update studio_content_rules set signed_at = signed_at - ${ago} * interval '1 day', approved_at = approved_at - ${ago} * interval '1 day' where id = ${newest.version.id}`
  return newest
}
const ask = (query: string, who: Person = A.owner, org?: string) => s.call(who, 'GET', `/report?${query}`, undefined, org)
async function report(query = `from=${day(30)}&to=${day(1)}`, who: Person = A.owner): Promise<StudioRulesPeriod> {
  const answer = await ask(query, who)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return StudioRulesPeriod.parse(answer.body)
}
const long = (one: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${one}T12:00:00.000Z`))
/** The words of the PDF from this heading to the next one that begins like the second. */
function printed(made: StudioRulesPeriod, first: string, until: string): string {
  const words = (node: JSONContent): string => node.text ?? (node.content ?? []).map(words).join(node.type === 'paragraph' || node.type === 'heading' ? '' : '\n')
  const blocks = (periodPdf(made, translator(), 'UTC').document.text as { json: JSONContent }).json.content!
  const at = blocks.findIndex((block) => block.type === 'heading' && words(block) === first)
  const end = blocks.findIndex((block, i) => i > at && block.type === 'heading' && words(block).startsWith(until))
  expect([first, at >= 0, until, end > at]).toEqual([first, true, until, true])
  return blocks.slice(at, end).map(words).join('\n')
}
const ruleOf = (made: StudioRulesPeriod, id: string, set = 0): StudioPeriodRule => made.sets[set]!.rules.find((rule) => rule.id === id)!
const ruleWith = (id: LawSetId, by: string, fact?: string): string => findLawSet(id).rules.find(({ held }) => held.by === by && (fact === undefined || ('fact' in held && held.fact === fact)))!.id
async function saved(query: string, who: Person = A.owner): Promise<{ status: number; type: string | null; name: string; bytes: Uint8Array }> {
  const answer = await s.r.m.w.fetch(`http://localhost:8080/api/v1/orgs/${s.r.m.c.orgA.id}/studio/content-rules/report/file?${query}`, { headers: { cookie: who.cookie } })
  return { status: answer.status, type: answer.headers.get('content-type'), name: /filename="([^"]+)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1] ?? '', bytes: new Uint8Array(await answer.arrayBuffer()) }
}

describe('how the settings stand now', () => {
  const seen = async (who: Person = A.viewer) => StudioRuleSetsSeen.parse((await s.call(who, 'GET', '/sets')).body)
  const changed = (over: object = {}) => ({ at: iso(now() - 30_000), how: 'page', event: 812, by: 'Dana Osei', ...over })

  test('a setting that breaks a rule is there with the next word of the Runtime, with when and how it was changed', async () => {
    await s.signed(on({}, 'pci-dss'))
    const runtime = await plant()
    await says(runtime, [{ id: 'finance', facts: factsNow() }])
    const idle = findLawSet('pci-dss').rules.find(({ held }) => held.by === 'fact' && held.fact === 'idle_minutes')!
    const stateNow = async () => {
      const { areas, projects } = await seen()
      return howItStands(idle, {}, {}, seenOutside({ now: iso(), areas, projects }))
    }
    expect(await stateNow()).toEqual({ state: 'kept', why: null, where: [] })
    await says(runtime, [{ id: 'finance', facts: factsNow({ idle_minutes: 90 }, changed()) }])
    expect(await stateNow()).toEqual({ state: 'not_kept', why: 'not_so', where: ['Plant, finance'] })
    const fact = async (who: Person) => (await seen(who)).areas[0]!.facts!.find((one) => one.fact === 'idle_minutes')
    expect(await fact(A.owner)).toEqual({ fact: 'idle_minutes', value: 90, changed: changed() as never })
    // the name of a person is for whoever may read the audit log
    for (const who of [A.viewer, A.editor]) expect(await fact(who)).toEqual({ fact: 'idle_minutes', value: 90, changed: changed({ by: null }) as never })
    // the number of the version is no setting
    expect((await seen()).areas[0]!.facts!.map((one) => one.fact)).not.toContain('rules_version')
  })

  test('without end is a number of its own, a number of a newer program is left out, and a clock that is ahead dates nothing into the future', async () => {
    const runtime = await plant()
    await says(runtime, [{ id: 'finance', facts: [{ fact: 'session_hours', value: null, changed: changed({ at: iso(now() + 86_400_000), how: 'a_new_way', by: null }) }, { fact: 'of_tomorrow', value: 3, changed: null }] }])
    expect((await seen()).areas[0]!.facts).toEqual([{ fact: 'session_hours', value: null, changed: { at: iso(), how: 'other', event: 812, by: null } }])
  })

  test('a Runtime that was not heard for a day says nothing about now', async () => {
    const runtime = await plant()
    await says(runtime, [{ id: 'finance', facts: factsNow() }])
    await sql()`update studio_runtimes set last_seen_at = ${new Date(now() - 25 * 3_600_000)} where id = ${runtime.id}`
    expect((await seen()).areas[0]).toMatchObject({ facts: null, silentSince: iso(now() - 25 * 3_600_000) })
    const { areas, projects } = await seen()
    expect(stateOfRule(findLawSet('soc2').rules.find(({ id }) => id === ruleWith('soc2', 'fact'))!, {}, {}, seenOutside({ now: iso(), areas, projects }))).toBe('not_known')
  })

  test('what is kept back is gone, now and for every day before', async () => {
    const runtime = await plant()
    await says(runtime, [{ id: 'finance', facts: factsNow() }])
    await told(runtime, from(3))
    await says(runtime, [{ id: 'finance' }], { keepsBack: ['proofs'] })
    expect((await seen()).areas[0]).toMatchObject({ facts: null, why: 'kept_back' })
    expect((await sql()`select count(*)::int as days from studio_proof_days`)[0]!.days).toBe(0)
    // days that were on their way when somebody kept them back
    expect(await told(runtime, from(3))).toEqual({})
    expect((await sql()`select count(*)::int as days from studio_proof_days`)[0]!.days).toBe(0)
  })
})

describe('the days that a Runtime tells', () => {
  const days = async () => Array.from(await sql()`select area, day::text as day, counts, facts, is_whole as whole from studio_proof_days order by area, day`) as unknown as Array<Record<string, unknown>>

  test('a day that comes twice is there once, the later word holds, and only what this program knows is kept', async () => {
    const runtime = await plant()
    await told(runtime, [{ day: day(1), whole: false, counts: null, facts: { rules_version: [1, 1], of_tomorrow: [1, 2] } }])
    expect(await days()).toEqual([{ area: 'finance', day: day(1), counts: null, facts: { rules_version: [1, 1] }, whole: false }])
    await Promise.all([1, 2, 3].map(() => told(runtime, [{ day: day(1), counts: { runs: [7, null], of_tomorrow: [1, 1] }, facts: { record_days: [null, null] } }])))
    expect(await days()).toEqual([{ area: 'finance', day: day(1), counts: { runs: [7, null] }, facts: { record_days: [null, null] }, whole: true }])
  })

  test('a day of another year is no day of a Runtime, and a wrong body changes nothing', async () => {
    const runtime = await plant()
    await told(runtime, [{ day: '2019-01-01' }, { day: day(801) }, { day: day(-3) }, { day: day(799) }])
    expect((await days()).map((one) => one.day)).toEqual([day(799)])
    for (const body of ['', '{}', '[]', '{"days":[]}', '{"days":', JSON.stringify({ days: [{ ...dayOf({ day: day(1) }), counts: { runs: [-1, null] } }] }), JSON.stringify({ days: [{ ...dayOf({ day: day(1) }), area: 'Dana Osei' }] }), JSON.stringify({ days: [dayOf({ day: 'today' })] }), JSON.stringify({ days: [{ ...dayOf({ day: day(1) }), facts: { 'Dana Osei': [1, 1] } }] })]) {
      expect([body.slice(0, 60), (await runtime.send('POST', '/proofs', body)).status]).toEqual([body.slice(0, 60), 400])
    }
    expect((await runtime.send('POST', '/proofs', JSON.stringify({ days: from(3).map(dayOf) }), { nonce: 'short' })).status).toBe(401)
    expect((await runtime.send('POST', '/proofs', JSON.stringify({ days: from(3).map(dayOf) }), { signed: { body: 'another' } })).status).toBe(401)
    expect((await days()).length).toBe(1)
    expect(STUDIO_LINK_PROOF_DAYS).toBe(500)
    // the largest request that a Runtime sends fits
    expect(JSON.stringify({ days: Array.from({ length: STUDIO_LINK_PROOF_DAYS }, () => dayOf({ day: day(1), area: 'a'.repeat(60) })) }).length * 1.5).toBeLessThan(STUDIO_LINK_LIMITS.proofsBytes)
  })

  test('a day has room for the areas that a Runtime can have, and one that is there is always written again', async () => {
    const runtime = await plant()
    const many = (count: number, more: Partial<Told> = {}) => Array.from({ length: count }, (_, at) => ({ day: day(1), area: `area-${at}`, ...more }))
    expect(await told(runtime, many(230))).toEqual({ leftOut: 30 })
    expect(await told(runtime, many(200, { counts: null }))).toEqual({})
    expect((await sql()`select count(*)::int as all, count(counts)::int as counted from studio_proof_days`)[0]).toMatchObject({ all: 200, counted: 0 })
  })

  test('they go with their Runtime, and after 800 days', async () => {
    const [one, other] = [await plant('One'), await plant('Other')]
    await told(one, from(2))
    await told(other, from(2))
    await sql()`update studio_proof_days set day = ${day(801)}::date where runtime_id = ${one.id} and day = ${day(2)}::date`
    await watchRuntimes(s.r.m.w.t.db, now())
    expect((await days()).length).toBe(3)
    expect((await s.r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/runtimes/${other.id}`)).status).toBe(204)
    expect((await days()).length).toBe(1)
    expect(STUDIO_RUNTIMES_JOB).toBe('studio.runtimes.watch')
  })
})

describe('the report for a time', () => {
  test('a month in which everything was right: PCI DSS proves with the runs of the month that numbers of cards were found', async () => {
    await signed(on({}, 'pci-dss'))
    const runtime = await plant()
    await told(runtime, from(40))
    const made = await report()
    expect(made).toMatchObject({ format: 'nexgile.rules-period/v1', from: day(30), to: day(1), runtime: null, version: { number: 1 }, versions: [{ number: 1, sets: ['pci-dss'], reason: 'Why somebody presses ask.', approved_words: 'Why somebody presses approve.' }] })
    const [set] = made.sets
    const law = findLawSet('pci-dss')
    expect(set).toMatchObject({ id: 'pci-dss', title: 'PCI DSS', edition: law.edition, standard: law.points!.edition, as_of: law.asOf, read_by: 'the team of Nexgile OpenCode', lawyer: null, in_use: { number: 1, or_earlier: false }, first_day: day(30) })
    // two days ago at the latest is over everywhere, and yesterday is so 14 hours after midnight
    const lastWhole = new Date(now()).getUTCHours() >= 14 ? day(1) : day(2)
    expect(made.last_whole_day).toBe(lastWhole)
    for (const rule of set!.rules) expect([rule.id, rule.verdict, rule.why]).toEqual([rule.id, rule.held_by === 'person' ? 'needs_answer' : 'held', rule.held_by === 'person' ? 'Nobody has answered yet.' : null])
    const texts = set!.rules.find((rule) => rule.held_by === 'texts' && rule.proof.some(({ kind }) => kind === 'texts'))!
    expect(texts.proof).toContainEqual({ kind: 'texts', title: 'Texts in which something was found', count: 360, exceptions: 0 })
    expect(texts.areas).toEqual([expect.objectContaining({ runtime: 'Plant', area: 'finance', right: 30, wrong: 0, missing: 0, wrong_days: [], value: null, evidence: expect.stringMatching(new RegExp(`^https://plant\\.example\\.com/console/areas/finance/evidence\\?from=${day(30)}&to=${day(1)}&kind=\\w+$`)) })])
    expect(Object.values(set!.counts).reduce((sum, count) => sum + count, 0)).toBe(law.rules.length)
    expect(set!.lists).toEqual(Object.fromEntries(['product', 'to_set', 'yours', 'not_touched'].map((list) => [list, pointsOfSet(law).filter((point) => point.list === list).length])) as never)
    expect(set!.points.length).toBe(279)
    expect(made.areas).toEqual([{ runtime: { id: runtime.id, name: 'Plant' }, area: 'finance', is_there: true, kept_back: false, first_day: day(30), days: 30, missing: [], evidence: expect.any(String), check: 'bun run apps/agent-runtime/src/main.ts record check --area finance' }])
    // every word is there
    expect(JSON.stringify(made)).not.toContain('studio.contentRules')
  })

  test('a setting that was wrong on one day: the day, what it was, and who changed it', async () => {
    await signed(on({}, 'pci-dss', 'soc2'))
    const runtime = await plant()
    await told(runtime, from(40, (one) => (one === day(9) ? { facts: { ...GOOD, idle_minutes: [15, 45] } } : {})))
    const changed = { at: iso(now() - 9 * 86_400_000), how: 'file', event: 91, by: 'Dana Osei' }
    await says(runtime, [{ id: 'finance', facts: factsNow({ idle_minutes: 15 }, changed) }])
    const made = await report()
    expect(made.sets.map(({ id }) => id)).toEqual(['soc2', 'pci-dss'])
    const strict = ruleOf(made, ruleWith('pci-dss', 'fact', 'idle_minutes'), 1)
    expect(strict).toMatchObject({ verdict: 'broken', why: 'On one day or more it was not so in: Plant, finance.', wanted: 'after 15 minutes at the latest', is_own: false })
    expect(strict.areas[0]).toMatchObject({ right: 29, wrong: 1, wrong_days: [day(9)], value: { least: 15, most: 45 }, words: 'between “after 15 minutes” and “after 45 minutes”', changed: { at: changed.at, how: 'file', by: 'Dana Osei' } })
    // the other set allows more
    expect(ruleOf(made, ruleWith('soc2', 'fact', 'idle_minutes'))).toMatchObject({ verdict: 'broken' })
    const mild = await report(`from=${day(30)}&to=${day(10)}`)
    expect(ruleOf(mild, ruleWith('pci-dss', 'fact', 'idle_minutes'), 1)).toMatchObject({ verdict: 'held' })
    // beside "Did not hold" stands what an exception would be, and that others may have changed it before
    const said = printed(made, 'What did not hold, and what nobody has proven', 'Who approved what')
    expect(said).toContain('Exceptions (by another settings file, without the name of a person): 0')
    expect(said).toContain('by Dana Osei, in the settings file. The page “Evidence” of its Console has those before it.')
    expect(said).not.toContain('0 exceptions')
    expect(said).not.toContain('more rules held on every day')
    // the points that stand on it did not hold either
    for (const point of strict.points) expect(made.sets[1]!.points.find(({ id }) => id === point)!.verdict).toBe('broken')
  })

  test('a Runtime that has not reported for two days: this time is not proven, and the days are named', async () => {
    await signed(on({}, 'soc2'))
    await told(await plant(), from(40, (one) => ([day(12), day(13)].includes(one) ? null : {})))
    const made = await report()
    expect(made.areas[0]).toMatchObject({ days: 28, missing: [{ from: day(13), to: day(12) }] })
    expect(made.sets[0]!.counts).toMatchObject({ held: 0, broken: 0 })
    for (const rule of made.sets[0]!.rules) if (rule.held_by !== 'person') expect([rule.id, rule.verdict, rule.why]).toEqual([rule.id, 'not_proven', 'It held on every day of which somebody told. Nobody told of every day in: Plant, finance.'])
    // the document names the days once, and then every rule that misses nothing else
    const open = printed(made, 'What did not hold, and what nobody has proven', 'SOC 2')
    const held = made.sets[0]!.rules.filter(({ verdict }) => verdict === 'not_proven')
    expect(open).toContain(`${held.length} more rules held on every day of which somebody told.`)
    expect(open.split(`Plant, finance: ${long(day(13))} to ${long(day(12))}`)).toHaveLength(2)
    for (const { title } of held) expect(open).toContain(title)
    expect(printed(made, 'Summary', 'What did not hold')).toContain(`${held.length} of them held on every day of which somebody told`)
    expect(printed(made, 'The rules', 'The points of the standard')).toContain(`2 days of which nobody told: ${long(day(13))} to ${long(day(12))}`)
  })

  test('whoever pairs the Runtime anew does not make the days go away of which nobody told', async () => {
    await signed(on({}, 'soc2'))
    const old = await plant()
    await told(old, from(40).filter((one) => one.day < day(5)))
    const { code } = (await s.r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/runtimes/${old.id}/code`)).body
    expect((await old.pair(code)).status).toBe(200)
    await old.ask({ contentRules: { ...NOTHING_YET, holds: { number: 1, digest: 'c'.repeat(64) } } })
    await says(old, [{ id: 'finance' }])
    expect((await report()).areas[0]!.missing[0]).toMatchObject({ from: day(5) })
  })

  test('a set that came into use in the middle of the month: days before it are no part, right or wrong', async () => {
    await signed(on({}, 'gdpr'), 40)
    await signed(on({}, 'gdpr', 'soc2'), 15)
    await told(await plant('Plant', { number: 2 }), from(40, (one) => ({ facts: { ...GOOD, rules_version: one < day(15) ? [1, 1] : one === day(15) ? [1, 2] : [2, 2], ...(one < day(15) && { plain_lines: [3, 3] }) } })))
    const made = await report()
    expect(made.versions.map(({ number, sets }) => [number, sets])).toEqual([[2, ['soc2', 'gdpr']], [1, ['gdpr']]])
    const [soc2, gdpr] = made.sets as [StudioRulesPeriod['sets'][number], StudioRulesPeriod['sets'][number]]
    expect([soc2.in_use.number, soc2.first_day, gdpr.in_use.number, gdpr.first_day]).toEqual([2, day(15), 1, day(30)])
    expect(ruleOf(made, ruleWith('soc2', 'fact', 'plain_lines'))).toMatchObject({ verdict: 'held', areas: [{ right: 15, wrong: 0, missing: 0 }] })
    expect(ruleOf(made, ruleWith('soc2', 'texts'))).toMatchObject({ verdict: 'held', areas: [{ right: 15 }] })
    // the month before: nothing of it was in use
    expect((await ask(`from=${day(39)}&to=${day(20)}&sets=soc2`)).body.error).toMatchObject({ code: 'not_found', message: expect.stringContaining('does not have the set "soc2"') })
  })

  test('a set that was off for a week begins again', async () => {
    const both = on({}, 'gdpr', 'soc2')
    await signed(both, 40)
    await signed(switchedOff(both, 'soc2'), 20)
    await signed(both, 10)
    await told(await plant('Plant', { number: 3 }), from(40, (one) => ({ facts: { ...GOOD, rules_version: one < day(20) ? [1, 1] : one < day(10) ? [2, 2] : [3, 3] } })))
    const made = await report()
    expect(made.sets.map(({ id, first_day, in_use }) => [id, first_day, in_use.number])).toEqual([['soc2', day(10), 3], ['gdpr', day(30), 1]])
  })

  test('an area that does not take the rules: what the rules for texts add did not hold there, and a setting did', async () => {
    await signed(on({}, 'pci-dss'))
    const runtime = await plant('Plant', { areas: ['finance', 'sales'] })
    await told(runtime, [...from(40), ...from(40, () => ({ area: 'sales', facts: { ...GOOD, rules_version: [0, 0] } }))])
    const made = await report()
    expect(ruleOf(made, ruleWith('pci-dss', 'texts'))).toMatchObject({ verdict: 'broken', why: 'On one day or more it was not so in: Plant, sales.', areas: [{ area: 'sales', wrong: 30 }, { area: 'finance', right: 30 }] })
    expect(ruleOf(made, ruleWith('pci-dss', 'fact', 'plain_lines')).verdict).toBe('held')
  })

  test('an area that held an older version than any of this time is looked at with that one', async () => {
    await signed(on({}, 'pci-dss'), 60)
    await signed(on({ content: { readable: ['Nordwind'] } }, 'pci-dss'), 45)
    // nobody at the Runtime has taken the second one
    await told(await plant(), from(40))
    expect(ruleOf(await report(), ruleWith('pci-dss', 'texts')).verdict).toBe('held')
  })

  test('answers, reasons, own numbers and points of the standard', async () => {
    const own = findLawSet('soc2').rules.find(({ held }) => held.by === 'fact' && held.own && held.fact === 'session_hours')!
    const asked = findLawSet('soc2').rules.find(({ held }) => held.by === 'person' && held.again !== undefined)!
    const point = pointsOfSet(findLawSet('soc2')).find(({ list, rules }) => list === 'yours' && rules.length === 0)!
    const apart = ruleWith('soc2', 'fact', 'record_copies')
    await signed(answered(on({}, 'soc2'), 'soc2', {
      [own.id]: { says: 'yes', value: 6 }, [asked.id]: { says: 'yes', words: 'Done in the office.', on: day(3) }, [apart]: { says: 'not_ours', words: 'The database is run by another company.' }, [answerOfPoint(point.id)]: { says: 'yes', words: 'The board meets each quarter.' },
    }), 0)
    await sql()`update studio_content_rules set signed_at = signed_at - interval '40 days'`
    await told(await plant(), from(40))
    const made = await report()
    expect(ruleOf(made, own.id)).toMatchObject({ verdict: 'broken', wanted: 'after 6 hours at the latest', is_own: true, answer: { says: 'yes', value: 6 } })
    expect(ruleOf(made, asked.id)).toMatchObject({ verdict: 'said', question: expect.stringMatching(/\?$/), answer: { says: 'yes', words: 'Done in the office.', on: day(3), by: expect.any(String) }, areas: [] })
    expect(ruleOf(made, apart)).toMatchObject({ verdict: 'not_ours', answer: { words: 'The database is run by another company.' } })
    expect(made.sets[0]!.points.find(({ id }) => id === point.id)).toMatchObject({ list: 'yours', verdict: 'said', answer: { words: 'The board meets each quarter.' } })

    // in the table, a time is by the clock of whoever saves it, as a spreadsheet takes it for a time. A program gets it as it is
    const table = async (more = '') => new TextDecoder().decode((await saved(`from=${day(30)}&to=${day(1)}&format=csv${more}`)).bytes)
    const times = (text: string, like: RegExp): string[] => text.match(like) ?? []
    const [inUtc, here] = [await table(), await table('&timeZone=Asia/Kolkata')]
    const before = times(inUtc, /\d{4}-\d\d-\d\dT[\d:.]+Z/g)
    expect(before.length).toBeGreaterThan(0)
    expect(times(here, /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g)).toEqual(before.map((at) => new Date(Date.parse(at) + 5.5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')))
    expect([times(here, /T[\d:.]+Z/g), times(here.split('\r\n')[0]!, /\(Asia\/Kolkata\)/g).length]).toEqual([[], 2])
    expect(here).toContain(`,${day(3)},`)
  })

  test('an empty month: nothing happened in the record, and the settings held all the same', async () => {
    await signed(on({}, 'pci-dss'))
    await told(await plant(), from(40, () => ({ counts: Object.fromEntries(Object.entries(COUNTS).map(([kind, [, exceptions]]) => [kind, [0, exceptions === null ? null : 0]])) })))
    const made = await report()
    expect(made.sets[0]!.rules.filter(({ held_by: by }) => by !== 'person').every(({ verdict, proof }) => verdict === 'held' && proof.every(({ count }) => count === 0))).toBeTrue()
  })

  test('no Runtime, or none that Studio knew of in this time: nothing is proven', async () => {
    await signed(on({}, 'soc2'))
    const none = await report()
    expect(ruleOf(none, ruleWith('soc2', 'program'))).toMatchObject({ verdict: 'not_proven', why: 'No Runtime with real work was connected in this time.' })
    await plant('Late', { knownFor: 0 })
    const made = await report(`from=${day(30)}&to=${day(5)}`)
    expect([made.areas, made.sets[0]!.counts.held]).toEqual([[], 0])
  })

  test('an area for tests has no part in it, and one that is gone stands there until its last day', async () => {
    await signed(on({}, 'soc2'))
    const runtime = await plant('Plant', { areas: ['finance', 'try-out', 'claims'] })
    await told(runtime, [...from(40), ...from(40, () => ({ area: 'try-out' })), ...from(40, (one) => (one > day(12) ? null : { area: 'claims' }))])
    runtime.areas = [{ id: 'finance', isTest: false, open: 0, active: [] }, { id: 'try-out', isTest: true, open: 0, active: [] }]
    await runtime.ask({ contentRules: { ...NOTHING_YET, holds: { number: 1, digest: 'c'.repeat(64) } } })
    await says(runtime, [{ id: 'finance' }, { id: 'try-out' }])
    const made = await report()
    expect(made.areas.map(({ area, is_there, days, missing }) => [area, is_there, days, missing])).toEqual([['claims', false, 19, []], ['finance', true, 30, []]])
    expect(ruleOf(made, ruleWith('soc2', 'program')).verdict).toBe('held')
  })

  test('one Runtime of several, and the names of the first areas when many are wrong', async () => {
    await signed(on({}, 'soc2'))
    const areas = Array.from({ length: 60 }, (_, at) => `area-${String(at).padStart(2, '0')}`)
    const [big, small] = [await plant('Big', { areas }), await plant('Small')]
    for (const some of [areas.slice(0, 30), areas.slice(30)]) await told(big, some.flatMap((area) => from(12, () => ({ area, facts: { ...GOOD, plain_lines: [1, 1] } }))))
    await told(small, from(12))
    const time = `from=${day(10)}&to=${day(3)}`
    const wrong = ruleOf(await report(time), ruleWith('soc2', 'fact', 'plain_lines'))
    expect(wrong).toMatchObject({ verdict: 'broken', why: 'On one day or more it was not so in: Big, area-00; Big, area-01; Big, area-02; Big, area-03; Big, area-04; and 55 more.', more_areas: 11 })
    expect(wrong.areas.length).toBe(50)
    const one = await report(`${time}&runtime=${small.id}`)
    expect([one.runtime, one.areas.length, ruleOf(one, wrong.id).verdict]).toEqual(['Small', 1, 'held'])
    expect((await ask(`${time}&runtime=${Bun.randomUUIDv7()}`)).status).toBe(404)
  })

  test('a time that says nothing is refused with the field, and before anything is read', async () => {
    await signed(on({}, 'soc2'))
    const refused = async (query: string) => {
      const { status, body } = await ask(query)
      return [status, body.error.code, JSON.stringify(body.error.details ?? body.error.message)]
    }
    expect(await refused('')).toEqual([400, 'validation_failed', expect.stringContaining('from')])
    expect(await refused(`from=${day(3)}`)).toEqual([400, 'validation_failed', expect.stringContaining('to')])
    expect(await refused(`from=yesterday&to=${day(1)}`)).toEqual([400, 'validation_failed', expect.stringContaining('from')])
    expect(await refused(`from=${day(1)}&to=${day(3)}`)).toEqual([400, 'validation_failed', expect.stringContaining('before the first one')])
    expect(await refused(`from=${day(-5)}&to=${day(-9)}`)).toEqual([400, 'validation_failed', expect.any(String)])
    expect(await refused(`from=${day(-5)}&to=${day(-7)}`)).toEqual([400, 'validation_failed', expect.stringContaining('still to come')])
    expect(await refused(`from=${day(900)}&to=${day(700)}`)).toEqual([400, 'validation_failed', expect.stringContaining('800 days')])
    expect(await refused(`from=${day(700)}&to=${day(1)}`)).toEqual([400, 'validation_failed', expect.stringContaining('400 days')])
    expect(await refused(`from=${day(3)}&to=${day(1)}&sets=soc2;drop`)).toEqual([400, 'validation_failed', expect.stringContaining('sets')])
    expect(await refused(`from=${day(3)}&to=${day(1)}&more=1`)).toEqual([400, 'validation_failed', expect.any(String)])
    expect(await refused(`from=${day(3)}&to=${day(1)}&sets=soc2,hipaa`)).toEqual([404, 'not_found', expect.stringContaining('hipaa')])
    expect(await refused(`from=${day(70)}&to=${day(60)}`)).toEqual([404, 'not_found', expect.stringContaining('was signed until the end of this time')])
    // the last day of this month is still to come, and the report says until when it is proven
    await told(await plant(), from(40))
    expect((await report(`from=${day(5)}&to=${day(-3)}`)).last_whole_day).not.toBeNull()
    expect((await report(`from=${day(0)}&to=${day(0)}`)).last_whole_day).toBeNull()
  })

  test('behind its switch: while it is off, nothing of the sets is there, no report and no file', async () => {
    await signed(switchedOn({}, findLawSet('pci-dss')))
    const source = staticFlagSource()
    source.rows.set('studio.enabled', { enabled: true, percent: 100 })
    const flags = new FlagService({ env: 'test', source, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
    await flags.start()
    const app = s.r.m.w.app({ deps: { flags } })
    const time = `from=${day(3)}&to=${day(1)}`
    const CALLS: Record<keyof typeof STUDIO_RULE_SETS_ROUTES | keyof typeof STUDIO_RULES_PERIOD_ROUTES, string> = {
      'studio.contentRules.setsSeen': '/sets', 'studio.contentRules.setReport': '/sets/pci-dss/report?format=json', 'studio.contentRules.timeReport': `/report?${time}`, 'studio.contentRules.timeFile': `/report/file?${time}&format=pdf`,
    }
    for (const rest of Object.values(CALLS)) {
      expect([rest, (await s.r.m.w.fetch(`http://localhost:8080/api/v1/orgs/${s.r.m.c.orgA.id}/studio/content-rules${rest}`, { headers: { cookie: A.owner.cookie } })).status]).toEqual([rest, 200])
      const { status, body } = await app.call(A.owner, 'GET', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/content-rules${rest}`)
      expect([rest, status, body.error?.code]).toEqual([rest, 403, 'feature_disabled'])
    }
  })

  test('Owners, Admins and auditors read it, everybody else is refused, and another organisation gets no hint', async () => {
    await signed(on({}, 'soc2'))
    const time = `from=${day(30)}&to=${day(1)}`
    for (const path of [`/report?${time}`, `/report/file?${time}&format=json`]) {
      for (const who of [A.owner, A.admin]) expect([path, (await s.call(who, 'GET', path)).status]).toEqual([path, 200])
      for (const who of [A.editor, A.viewer]) expect([path, (await s.call(who, 'GET', path)).status]).toEqual([path, 403])
      for (const who of Object.values(s.r.m.c.members.B)) expect([path, (await s.call(who, 'GET', path)).status]).toEqual([path, 404])
      expect((await s.call(null, 'GET', path)).status).toBe(401)
    }
    await sql()`update memberships set auditor = true where user_id = ${A.viewer.userId} and org_id = ${s.r.m.c.orgA.id}`
    try {
      expect((await report(time, A.viewer)).sets.length).toBe(1)
    } finally {
      await sql()`update memberships set auditor = false where user_id = ${A.viewer.userId}`
    }
  })
})

describe('the files', () => {
  const time = () => `from=${day(30)}&to=${day(1)}`
  async function month(): Promise<MadeUpRuntime> {
    await signed(on({ content: { own: [{ name: 'project-words', words: ['Aurora-7'], secret: true }] as never } }, 'soc2', 'pci-dss'))
    const runtime = await plant('=Plant "Nord", 1')
    await told(runtime, from(40, (one) => (one === day(9) ? { counts: { ...COUNTS, texts: [12, 2] }, facts: { ...GOOD, plain_lines: [1, 1] } } : {})))
    return runtime
  }

  test('a table: a line for each rule in each area, and no cell that a spreadsheet would run', async () => {
    await month()
    const { type, name, bytes } = await saved(`${time()}&format=csv`)
    expect([type, name]).toEqual(['text/csv', `content-rules-${day(30)}-${day(1)}.csv`])
    const lines = new TextDecoder().decode(bytes).split('\r\n')
    expect(lines[0]).toStartWith('Set,Rule,Point,In our words,State,Why,Wanted,Runtime,Area,Days on which it was so')
    expect(lines.length - 2).toBe(findLawSet('soc2').rules.length + findLawSet('pci-dss').rules.length)
    const plain = lines.find((line) => line.startsWith(`PCI DSS,${ruleWith('pci-dss', 'fact', 'plain_lines')},`))!
    expect(plain).toContain(`Did not hold,"On one day or more it was not so in: =Plant ""Nord"", 1, finance.",every line encrypted,"'=Plant ""Nord"", 1",finance,29,1,0,${day(9)}`)
    expect(new TextDecoder().decode((await saved(`${time()}&format=csv&separator=semicolon&sets=soc2`)).bytes)).toStartWith('Set;Rule;')
  })

  test('the archive: every file is in the list of digests, every day is there, and the signed files only for whoever may read every word', async () => {
    const runtime = await month()
    const { type, name, bytes } = await saved(`${time()}&format=zip`)
    expect([type, name]).toEqual(['application/zip', `content-rules-${day(30)}-${day(1)}.zip`])
    const files = unzipSync(bytes)
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'SHA256SUMS', 'days.csv', 'points.csv', 'report.json', 'report.pdf', 'rules.csv', 'signed/content-rules-1.json', 'versions.csv'])
    const sums = strFromU8(files.SHA256SUMS!).trimEnd().split('\n').map((line) => line.split('  ') as [string, string])
    expect(sums.map(([, file]) => file).sort()).toEqual(Object.keys(files).filter((file) => file !== 'SHA256SUMS').sort())
    for (const [digest, file] of sums) expect(new Bun.CryptoHasher('sha256').update(files[file]!).digest('hex')).toBe(digest)
    expect(strFromU8(files['report.pdf']!.slice(0, 5))).toBe('%PDF-')
    expect(StudioRulesPeriod.parse(JSON.parse(strFromU8(files['report.json']!))).sets.length).toBe(2)
    const days = strFromU8(files['days.csv']!).split('\r\n')
    expect([days.length - 2, days[0]!.split(',').slice(0, 6)]).toEqual([daysBetween(day(30), day(1)), ['runtime', 'area', 'day', 'whole', 'runs', 'approvals']])
    // a spreadsheet reads the letters of every language by this mark
    for (const file of ['days.csv', 'rules.csv', 'points.csv', 'versions.csv']) expect([file, [...files[file]!.slice(0, 3)]]).toEqual([file, [0xef, 0xbb, 0xbf]])
    expect((await readRulesFile(files['signed/content-rules-1.json']!))!.number).toBe(1)
    // an auditor gets the same without the words of a secret list
    await sql()`update memberships set auditor = true where user_id = ${A.viewer.userId} and org_id = ${s.r.m.c.orgA.id}`
    try {
      const theirs = unzipSync((await saved(`${time()}&format=zip`, A.viewer)).bytes)
      expect(Object.keys(theirs)).not.toContain('signed/content-rules-1.json')
      expect(strFromU8(theirs['README.txt']!)).toContain('only Owners and Admins can take them')
      for (const [file, content] of Object.entries(theirs)) expect([file, strFromU8(content, true).includes('Aurora-7')]).toEqual([file, false])
    } finally {
      await sql()`update memberships set auditor = false where user_id = ${A.viewer.userId}`
    }
    expect(runtime.id).toBeTruthy()
  })

  test('a PDF, and each saving is in the audit log; one that was refused is not', async () => {
    await month()
    const count = async () => ((await sql()`select count(*)::int as n from audit_events where action = 'studio.rules.report_saved'`) as Array<{ n: number }>)[0]!.n
    const before = await count()
    const { type, name, bytes } = await saved(`${time()}&format=pdf&sets=pci-dss&timeZone=Europe/Berlin`)
    expect([type, name, new TextDecoder().decode(bytes.slice(0, 5))]).toEqual(['application/pdf', `pci-dss-${day(30)}-${day(1)}.pdf`, '%PDF-'])
    expect((await saved(`${time()}&format=pdf&sets=hipaa`)).status).toBe(404)
    const rows = await sql()`select action, details from audit_events where action = 'studio.rules.report_saved' order by occurred_at desc, id desc limit 1`
    expect(await count()).toBe(before + 1)
    expect(rows[0]).toMatchObject({ action: 'studio.rules.report_saved', details: { sets: ['pci-dss'], from: day(30), to: day(1), format: 'pdf', number: 1 } })
  })
})

/** What a Runtime tells of a request of a person: a number, a kind, laws and days. */
const requestOf = (number: number, more: object = {}) => ({ number, what: 'delete', laws: ['ccpa'], came: day(20), due: day(-25), answered: null, answer: null, done: null, ...more })
describe('requests of people about their own data', () => {
  const requests = (...list: object[]) => ({ requests: { list, left: 0 } })
  const seen = async (query?: string) => (await report(query)).requests

  test('each stands as it was told last until the end of the time, the late ones first, with the day it came and the day it was done', async () => {
    await signed(on({}, 'ccpa'))
    const runtime = await plant()
    await told(runtime, from(40, (one) => (one === day(20) ? requests(requestOf(1), requestOf(2, { due: day(5) })) : one === day(35) ? requests(requestOf(3, { came: day(35), due: day(10), what: 'know' })) : one === day(12)
      ? requests(requestOf(1, { answered: day(12), answer: 'done', done: day(12) }), requestOf(4, { came: day(38), due: day(15), answered: day(12), answer: 'partly' })) : {})))
    const made = (await seen())!
    const list = [
      { runtime: 'Plant', area: 'finance', number: 3, what: 'know', title: 'See what is there', laws: ['ccpa'], came: day(35), due: day(10), answered: null, answer: null, done: null, late: true },
      { runtime: 'Plant', area: 'finance', number: 2, what: 'delete', title: 'Delete their data', laws: ['ccpa'], came: day(20), due: day(5), answered: null, answer: null, done: null, late: true },
      { runtime: 'Plant', area: 'finance', number: 4, what: 'delete', title: 'Delete their data', laws: ['ccpa'], came: day(38), due: day(15), answered: day(12), answer: 'partly', done: null, late: true },
      { runtime: 'Plant', area: 'finance', number: 1, what: 'delete', title: 'Delete their data', laws: ['ccpa'], came: day(20), due: day(-25), answered: day(12), answer: 'done', done: day(12), late: false },
    ]
    expect(made).toEqual({ count: 4, late: 3, open: 2, list, more: 0, untold: 0 } as never)
    // an answer after the end of the time is not there yet. One that was noted late stands in the time in which it came, and one that was over before the time is no part of it
    expect((await seen(`from=${day(30)}&to=${day(15)}`))!.list.map(({ number, late, answered: at, done }) => [number, late, at, done])).toEqual([[4, true, null, null], [3, false, null, null], [1, false, null, null], [2, false, null, null]])
    expect((await seen(`from=${day(11)}&to=${day(1)}`))!.list.map(({ number }) => number)).toEqual([3, 2, 4])
    expect(await seen(`from=${day(39)}&to=${day(39)}`)).toEqual({ count: 0, late: 0, open: 0, list: [], more: 0, untold: 0 })
  })

  test('only those of the laws in the report, of the Runtime that was asked for, and none of a report about a standard', async () => {
    await signed(on({}, 'ccpa', 'gdpr', 'soc2'))
    const [one, other] = [await plant('One'), await plant('Other', { areas: ['care'] })]
    await told(one, from(3, () => requests(requestOf(1), requestOf(2, { laws: ['gdpr'] }), requestOf(3, { laws: ['hipaa'] }), requestOf(4, { laws: [] }), requestOf(5, { laws: ['ccpa', 'gdpr', 'of-a-newer-program'] }))))
    await told(other, from(3, () => requests(requestOf(1))).map((of) => ({ ...of, area: 'care' })))
    const time = `from=${day(10)}&to=${day(1)}`
    const numbers = async (query: string) => (await seen(`${time}&${query}`))?.list.map(({ runtime, number, laws }) => `${runtime} ${number} ${laws.join(' ')}`).sort()
    expect(await numbers('sets=ccpa')).toEqual(['One 1 ccpa', 'One 5 gdpr ccpa', 'Other 1 ccpa'])
    expect(await numbers('sets=gdpr')).toEqual(['One 2 gdpr', 'One 5 gdpr ccpa'])
    expect(await numbers(`runtime=${other.id}`)).toEqual(['Other 1 ccpa'])
    expect(await seen(`${time}&sets=soc2`)).toBeNull()
  })

  test('a kind of a newer Runtime is counted and not named, a day that comes again takes the place of the first, and what is kept back is gone', async () => {
    await signed(on({}, 'ccpa'))
    const runtime = await plant()
    await told(runtime, [{ day: day(2), requests: { list: [requestOf(1), requestOf(2, { what: 'of_tomorrow' })], left: 7 } }])
    expect(await seen()).toMatchObject({ count: 1, untold: 8 })
    await told(runtime, [{ day: day(2), requests: null }])
    expect(await seen()).toMatchObject({ count: 0, untold: 0 })
    await told(runtime, [{ day: day(2), ...requests(requestOf(1)) }])
    const wrong = [{ number: 0 }, { came: '2026-02-30' }, { answer: 'maybe' }, { laws: ['Dana Osei'] }]
    for (const more of wrong) expect((await runtime.send('POST', '/proofs', JSON.stringify({ days: [dayOf({ day: day(2), ...requests(requestOf(1, more)) })] }))).status).toBe(400)
    // what nobody asked for is not kept: a Runtime cannot send a name by mistake
    await told(runtime, [{ day: day(2), ...requests(requestOf(1, { who: 'Dana Osei' })) }])
    expect(JSON.stringify(await sql()`select * from studio_proof_days`)).not.toContain('Dana Osei')
    expect(await seen()).toMatchObject({ count: 1 })
    await says(runtime, [{ id: 'finance' }], { keepsBack: ['proofs'] })
    expect(await seen()).toMatchObject({ count: 0 })
  })

  test('more than the page names: they are counted, and the archive has every one, in the table and in the list of digests', async () => {
    await signed(on({}, 'ccpa'))
    const runtime = await plant('=Plant')
    const many = (start: number) => requests(...Array.from({ length: 400 }, (_, at) => requestOf(start + at, at === 7 ? { due: day(3), answered: day(2), answer: 'refused' } : {})))
    await told(runtime, [{ day: day(2), ...many(1) }, { day: day(3), ...many(401) }])
    const made = (await seen())!
    expect([made.count, made.late, made.open, made.list.length, made.more, made.list[0]!.late]).toEqual([800, 2, 798, 500, 300, true])
    const files = unzipSync((await saved(`from=${day(30)}&to=${day(1)}&format=zip`)).bytes)
    expect(strFromU8(files.SHA256SUMS!)).toContain('  requests.csv\n')
    expect(strFromU8(files['README.txt']!)).toContain('requests.csv: ')
    const lines = strFromU8(files['requests.csv']!).split('\r\n')
    expect([lines[0], lines.length - 2]).toEqual(['Runtime,Area,Request,What was asked,Laws,Came on,Answer due by,Answered on,Answer,Done on,In time', 800])
    expect(lines).toContain(`'=Plant,finance,8,Delete their data,CCPA,${day(20)},${day(3)},${day(2)},Refused,,Late`)
    expect((await saved(`from=${day(30)}&to=${day(1)}&format=pdf`)).status).toBe(200)
  })
})

test('many areas over a year: the report about 200,000 days of areas is there in less than half a minute, and one more is refused', async () => {
  await signed(on({}, 'soc2', 'iso-27001', 'pci-dss'), 420)
  const areas = Array.from({ length: 200 }, (_, at) => `area-${at}`)
  const runtimes = [await plant('One', { areas, knownFor: 430 }), await plant('Two', { areas, knownFor: 430 })]
  for (const { id } of runtimes) {
    await sql()`
      insert into studio_proof_days (org_id, runtime_id, area, day, counts, facts, is_whole, told_at)
      select ${s.r.m.c.orgA.id}, ${id}, 'area-' || a, ${day(1)}::date - d, ${JSON.stringify(COUNTS)}::text::jsonb, ${JSON.stringify(GOOD)}::text::jsonb, true, now() from generate_series(0, 199) a, generate_series(0, 399) d`
  }
  await sql()`analyze studio_proof_days`
  // 400 areas on 400 days are 160,000 days of areas; a day of an area has about seven runs, so this is a million
  const began = performance.now()
  const made = await report(`from=${day(400)}&to=${day(1)}`)
  const took = performance.now() - began
  console.info(`160,000 days of 400 areas against three standards: ${Math.round(took)} ms`)
  expect(made.areas.length).toBe(400)
  expect(made.sets.map(({ counts }) => counts.broken + counts.not_proven)).toEqual([0, 0, 0])
  expect(took).toBeLessThan(30_000)
  const three = await plant('Three', { areas, knownFor: 430 })
  expect(await ask(`from=${day(400)}&to=${day(1)}`)).toMatchObject({ status: 400, body: { error: { code: 'validation_failed', message: expect.stringContaining('600 areas on 400 days') } } })
  expect(three.id).toBeTruthy()
})
