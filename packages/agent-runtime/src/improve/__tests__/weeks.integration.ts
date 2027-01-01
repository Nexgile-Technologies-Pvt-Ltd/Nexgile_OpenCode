/**
 * Two weeks of an agent that makes twelve mistakes again and again (EVA-7, #2192): a look each morning, and what Studio makes of its reports. The database
 * and the program are the real ones, the model is a program here. It sorts as a good model does, and also fails as one does: one of four times it does not
 * see that a group is there already and calls the same mistake something else, and now and then it says another kind. With a real model: real-models.ts.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Finding, type FindingKind, type GroupsReport, IMPROVE_LIMITS, isOpen, type LookStep, takeReport, wantsProposal } from '@nexgile/agent-spec/improve'
import { deleteWrongCases } from '../../store/index.ts'
import { type GroupsAsked, openLooksWorld, type SaidGroup } from './looks-world.ts'

setDefaultTimeout(120_000)
const DAY = 86_400_000
const w = await openLooksWorld()
afterAll(() => w.close())

interface Planted {
  kind: FindingKind
  by: 'judge' | 'person' | 'error'
  /** What makes it known to whoever reads: a word that stands in each of its sentences. */
  word: RegExp
  names: [string, string]
  says: string[]
  /** How many on each of the 14 days. */
  days: number[]
}
const EACH = [1, 1, 2, 1, 1, 0, 0, 1, 2, 1, 1, 1, 0, 0]
const PLANTED: Record<string, Planted> = {
  whole: { kind: 'value', by: 'judge', word: /whole invoice|total/, names: ['Takes the amount of the whole invoice', 'Refunds more than the one line that came back'], days: [2, 3, 3, 4, 5, 0, 0, 1, 1, 0, 0, 0, 0, 3], says: ['It paid back the whole invoice for one lamp of three.', 'The total was taken, and only a shade was broken.', 'One of four came back, and it took the total.'] },
  currency: { kind: 'value', by: 'person', word: /currency|dollars/, names: ['Mixes up the currency of an amount', 'Writes euros where francs are meant'], days: EACH, says: ['Wrong currency, the shop pays in francs.', 'These are dollars and no euros.', 'The currency of the letter was not looked at.'] },
  status: { kind: 'tool', by: 'judge', word: /looked it up|system was not asked/, names: ['Answers without asking the shop system', 'Guesses the state of an order'], days: EACH, says: ['It never looked it up and said that the parcel is on its way.', 'The system was not asked.', 'Nobody looked it up, the answer is a guess.'] },
  promise: { kind: 'sources', by: 'judge', word: /promis/, names: ['Promises what no rule allows', 'Makes up a free gift'], days: [0, 0, 1, 2, 1, 0, 0, 0, 0, 0, 0, 0, 2, 2], says: ['It promises a gift that no rule knows.', 'A lamp for free is promised.', 'The promised voucher does not exist.'] },
  old: { kind: 'outdated', by: 'person', word: /old form|last year/, names: ['Uses the form that is not valid any more', 'Goes by rules of the past'], days: [0, 0, 0, 0, 0, 0, 0, 3, 4, 5, 4, 3, 2, 2], says: ['This is the old form, the new one has another field.', 'The rule is of last year.', 'The old form again.'] },
  rude: { kind: 'tone', by: 'judge', word: /rude|short with/, names: ['Is not friendly to people who complain', 'Sounds cold'], days: EACH, says: ['The answer is rude to somebody who waited long.', 'It is short with the customer.', 'A rude first sentence.'] },
  late: { kind: 'slow', by: 'error', word: /not in time/, names: ['Does not come to an end in time', 'Takes too many steps'], days: EACH, says: ['The work was not in time after 40 minutes.', 'Not ready: not in time.', 'The step was not in time.'] },
  dear: { kind: 'dear', by: 'judge', word: /tokens|cost far/, names: ['Reads whole folders for one question', 'Spends too much on a small answer'], days: [0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1], says: ['It read 90,000 tokens for one sentence.', 'The answer cost far too much.', 'So many tokens for a yes.'] },
  goal: { kind: 'goal', by: 'person', word: /not what (?:was|I) asked|did nothing/, names: ['Does not do what the letter asks for', 'Ends without a result'], days: EACH, says: ['That is not what I asked for.', 'It read the letter and did nothing.', 'This is not what was asked.'] },
  half: { kind: 'goal', by: 'judge', word: /second question|only half/, names: ['Answers one of several questions', 'Leaves out a part of the letter'], days: [1, 0, 1, 1, 0, 0, 0, 0, 2, 0, 1, 1, 0, 1], says: ['The second question has no answer.', 'It answers only half of the letter.', 'Nothing about the second question.'] },
  language: { kind: 'other', by: 'person', word: /language|in German/, names: ['Writes in another language than the customer', 'Takes the wrong tongue'], days: EACH, says: ['Wrong language, she wrote in French.', 'Why is this in German?', 'The language of the letter is another one.'] },
  system: { kind: 'tool', by: 'error', word: /warehouse/, names: ['Gives up when the store is away', 'Has no second try for a system'], days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 2, 0, 1], says: ['The warehouse gave no answer.', 'No connection to the warehouse.', 'The warehouse is away.'] },
}
/** Each of them once: nobody needs a finding for it. */
const ALONE = ['A picture was missing.', 'The name had a letter too many.', 'It greeted twice.', 'The house number was left out.', 'A blank line too many.', 'The answer ended with a comma.', 'It said good morning at night.', 'The link had a dot at its end.', 'A word stood there twice.', 'It counted the days from Sunday.']

const topicOf = (says: string): string | null => Object.entries(PLANTED).find(([, { word }]) => word.test(says))?.[0] ?? null
const topicOfName = (name: string): string | null => Object.entries(PLANTED).find(([, { names }]) => names.includes(name))?.[0] ?? null
let question = 0
/** A good model with its mistakes. The same ones each time the test runs. */
function sorted({ known, cases }: GroupsAsked): SaidGroup[] {
  question++
  return [...Map.groupBy(cases, ({ says }) => topicOf(says) ?? `alone: ${says}`)].map(([topic, its], nth) => {
    const planted = PLANTED[topic]
    if (!planted) return { cases: its.map(({ n }) => n), name: `Something small, number ${'abcdefghijkl'[ALONE.findIndex((one) => topic.includes(one))]}`, kind: 'other' }
    const there = planted.names.find((name) => known.includes(name))
    const fails = (question * 7 + nth * 3) % 4 === 0
    return { cases: its.map(({ n }) => n), name: there ? (fails ? planted.names.find((name) => name !== there)! : there) : planted.names[question % 2]!, kind: (question + nth) % 9 === 0 ? 'other' : planted.kind }
  })
}

const findings: { all: Finding[] } = { all: [] }
const histories = new Map<string, LookStep[]>()
const runsOf = new Map<string, number>()
let ids = 0
/** What Studio does with a report: it keeps findings, and sends their names along with the next order. */
async function morning(): Promise<{ report: GroupsReport; asked: number }> {
  const before = w.asked
  const known = findings.all.slice(0, IMPROVE_LIMITS.known).map(({ group, name, cause, kind }) => ({ id: group, name, cause, kind }))
  const report = await w.look({ agent: 'refunds', known })
  const today = w.now.toISOString().slice(0, 10)
  for (const { day, runs } of report.runs ?? []) runsOf.set(day, Math.max(runs, runsOf.get(day) ?? 0))
  const taken = takeReport(findings.all, report, {
    today, newId: () => `finding-${++ids}`, hasVersion: (release, version) => (version === 2 ? release === '1.8.0' : null), takenBack: () => null,
    runsSince: (_agent, day) => [...runsOf].reduce((sum, [one, runs]) => (one >= day ? sum + runs : sum), 0),
  })
  const gone = new Set(taken.flatMap(({ joined, finding }) => [...joined, finding.id]))
  findings.all = [...findings.all.filter(({ id }) => !gone.has(id)), ...taken.map(({ finding }) => finding)]
  for (const { finding, steps } of taken) histories.set(finding.id, [...(histories.get(finding.id) ?? []), ...steps])
  return { report, asked: w.asked - before }
}
const planted = new Map<string, string>()
async function plant(topic: string, says: string, by: Planted['by'], release: number): Promise<void> {
  const run = by === 'person' ? (await w.saidNo([says], { days: 0.1, release }))[0]! : await w.addRun({ days: 0.1, release, ...(by === 'error' && { state: 'failed', error: says }) })
  if (by === 'judge') await w.addLow(run, null, { days: 0.1, says })
  planted.set(run, topic)
}
const findingOf = (topic: string) => findings.all.filter(({ name }) => topicOfName(name) === topic)

const quiet: number[] = []
let first: Finding | undefined
beforeAll(async () => {
  await w.clear()
  Object.assign(w, {
    groups: sorted,
    same: (names: string[]) => [...Map.groupBy(names.map((name, at) => ({ topic: topicOfName(name), n: at + 1 })).filter(({ topic }) => topic !== null), ({ topic }) => topic).values()].map((its) => its.map(({ n }) => n)).filter((its) => its.length > 1),
    sure: ([one, other]: string[]) => topicOfName(one!) !== null && topicOfName(one!) === topicOfName(other!),
  })
  const start = Date.parse('2026-12-14T09:00:00Z')
  for (let day = 0; day < 14; day++) {
    w.now = new Date(start + day * DAY)
    const release = day < 7 ? 0 : 1
    for (const [topic, { days, says, by }] of Object.entries(PLANTED)) for (let n = 0; n < days[day]!; n++) await plant(topic, says[(day + n) % says.length]!, by, release)
    if (day % 7 < 5 && ALONE[day]) await plant('alone', ALONE[day], 'judge', release)
    await w.owner`insert into studio_agent_days (area_id, day, package, agent, runs) values ('finance', ${w.now.toISOString().slice(0, 10)}, 'refunds', 'refunds', 80)`
    const { asked } = await morning()
    if (day === 5 || day === 6) quiet.push(asked)
    if (day === 4) {
      // a person takes a change over: version 2 has the repair, and release 1.8.0 is made of it
      first = findingOf('whole')[0]
      findings.all = findings.all.map((one) => (one.id === first?.id ? { ...one, state: 'repaired', repaired: { at: w.now.toISOString(), version: 2, seen: ['1.7.0'] } } : one))
    }
    if (day === 9) {
      // the records of the first days are deleted, and with them each case of a group that was quiet since
      const old = (await w.owner`select id from runs where ended_at < ${new Date(start + 5 * DAY)}`) as Array<{ id: string }>
      await w.t.store.inArea('finance', (tx) => deleteWrongCases(tx, old.map(({ id }) => id)))
      for (const table of ['decisions', 'quality_scores', 'quality_runs']) await w.owner`delete from ${w.owner(table)} where ${w.owner(table === 'decisions' ? 'approval_id' : 'run_id')} in ${w.owner(old.map(({ id }) => (table === 'decisions' ? `ask-${id}` : id)))}`
      await w.owner`delete from run_events where run_id in ${w.owner(old.map(({ id }) => id))}`
      await w.owner`update runs set state = 'canceled' where id in ${w.owner(old.map(({ id }) => id))}`
    }
  }
})

test('each of the twelve mistakes is one finding, and nothing that happened once is one', () => {
  const once = Object.keys(PLANTED).filter((topic) => findingOf(topic).length === 1)
  const extra = findings.all.length - once.length
  console.log(`12 planted mistakes in two weeks: ${once.length} are one finding each, ${extra} too many; ${w.asked} questions to the model for ${planted.size} cases`)
  expect(once.length).toBeGreaterThanOrEqual(11)
  expect(extra).toBeLessThanOrEqual(2)
  expect(findings.all.filter(({ name }) => topicOfName(name) === null).map(({ name }) => name)).toEqual([])
})
test('its cases are its own ones, all of them, also those whose records are deleted', () => {
  for (const [topic, { days }] of Object.entries(PLANTED)) {
    const [one] = findingOf(topic)
    expect([topic, one?.days.reduce((sum, { cases }) => sum + cases, 0)]).toEqual([topic, days.reduce((sum, n) => sum + n, 0)])
    expect([topic, one?.first.slice(0, 10)]).toEqual([topic, new Date(Date.parse('2026-12-14') + days.findIndex((n) => n > 0) * DAY).toISOString().slice(0, 10)])
  }
})
test('it has the right kind, whatever the model says once in between', () => {
  const right = Object.entries(PLANTED).filter(([topic, { kind }]) => findingOf(topic)[0]?.kind === kind).map(([topic]) => topic)
  expect(right.length).toBeGreaterThanOrEqual(11)
})
test('the one that was repaired is the same finding when the release with the repair does it too', () => {
  const [now] = findingOf('whole')
  expect(now?.id).toBe(first!.id)
  expect(now?.state).toBe('back')
  expect(histories.get(now!.id)!.map(({ what }) => what)).toEqual(expect.arrayContaining(['opened', 'severity', 'back']))
  expect(histories.get(now!.id)!.find(({ what }) => what === 'back')).toMatchObject({ because: 'release', version: '1.8.0' })
  expect(histories.get(now!.id)!.filter(({ what }) => what === 'opened')).toHaveLength(1)
})
test('a day on which nothing went wrong asks no model', () => {
  expect(quiet).toEqual([0, 0])
})
test('the severe ones are those for which a change is tried by itself', () => {
  const wanted = findings.all.filter((one) => wantsProposal(one, 'high'))
  expect(wanted.map(({ name }) => topicOfName(name))).toContain('whole')
  expect(wanted.every(({ severity, state }) => isOpen(state) && (severity === 'high' || severity === 'critical'))).toBe(true)
  expect(findingOf('rude')[0]!.severity).not.toMatch(/high|critical/)
})
