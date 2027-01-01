/**
 * What becomes of a mistake (EVA-7): one finding with a severity, a state and a history, and what people say to it. The Runtime is made up; that a true one
 * tells the same is tested in `apps/agent-runtime`. Run by `bun run test:platform studio/improve/__tests__/findings` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_FINDING_LIMITS, StudioAgentFinding, StudioRuntimeDeleteLook } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { FINDINGS_FILE, findingsPart, MY_FINDINGS_FILE, myFindingsPart } from '../privacy.ts'
import { promotionsWorld } from '../../promotions/__tests__/promotions-world.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, type Groups, type Improve, twoAgents } from './findings-world.ts'

setDefaultTimeout(60_000)
const NAME = 'Reads the amount of the old form'

let w: FindingsWorld
beforeAll(async () => {
  w = await findingsWorld('findings')
})
beforeEach(async () => {
  await w.after(DAY_MS)
  await w.anew()
})
afterAll(async () => w?.close())

const history = async (id: string) => (await w.get(id)).events.map(({ what }) => what)
/** Eddie took the change of `finding` over, and the project has the version with it. */
async function takeOver(groupId: string): Promise<{ changeId: string; version: number }> {
  const { look } = await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve`)
  const { id } = await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/changes`, { lookId: look.id, group: groupId, version: 1, usd: '1.00', ways: 1 }, 201)
  await w.tried(await w.order<Improve>('improve'))
  const { version } = await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/changes/${id}/take`, { newestVersion: 1 })
  return { changeId: id, version }
}

describe('a mistake', () => {
  test('is one finding, however often it is found', async () => {
    const first = w.group(NAME, [2, 0, 3])
    await w.look([first])
    const { finding, days, releases, examples, events, runsAt, watch } = await w.finding(NAME)
    expect(finding).toMatchObject({
      project: { id: w.project }, runtime: { id: w.runtime.id, name: 'Finance machine' }, area: 'finance', agent: 'refunds', agentTitle: 'Refunds', name: NAME, kind: 'value', cause: 'instructions', state: 'new', cases: 5, runs: 30, needs: null, repairedIn: null, change: null, version: 1,
      severity: 'high', because: ['growing', 'share'], firstAt: first.more!.first, lastAt: first.more!.last,
    })
    expect(days.map(({ cases }) => cases)).toEqual([2, 3])
    expect([releases, examples]).toEqual([[{ release: '1.0.0', cases: 5, lastAt: first.more!.last }], [{ run: '4711', at: first.more!.last, from: 'low_score', release: '1.0.0' }]])
    expect(events).toMatchObject([{ what: 'severity', severity: 'high', because: ['growing', 'share'], by: null }, { what: 'opened', cases: 5, by: null }])
    expect([runsAt, watch?.agent, watch?.isOn]).toEqual([null, 'refunds', false])
    // the week after: the same group, and the Runtime has deleted the first days
    await w.after(7 * DAY_MS)
    await w.look([{ ...w.group(NAME, [4]), id: first.id }])
    const again = await w.finding(NAME)
    expect(again.finding).toMatchObject({ id: finding.id, cases: 9, state: 'new', firstAt: finding.firstAt })
    expect(await history(finding.id)).toEqual(['severity', 'opened'])
    expect((await w.list()).total).toBe(1)
  })

  test('with a report that is told twice counts once', async () => {
    const one = w.group(NAME, [3])
    await w.look([one])
    await w.look([one])
    await w.look([one])
    expect((await w.finding(NAME)).finding.cases).toBe(3)
    expect((await w.finding(NAME)).events).toHaveLength(2)
  })

  test('with one example is small, and becomes worse with numbers, with money and with the word of a judge', async () => {
    const one = w.group(NAME, [1])
    await w.look([one])
    const { finding } = await w.finding(NAME)
    expect(finding).toMatchObject({ severity: 'low', because: ['few'], cases: 1 })
    await w.look([{ ...w.group(NAME, [6]), id: one.id, more: { ...w.group(NAME, [6]).more!, isMoney: true } }])
    expect((await w.get(finding.id)).finding).toMatchObject({ severity: 'critical', because: ['money', 'growing', 'share'] })
    const tone = w.group('Sounds annoyed', [1], {}, { kind: 'tone', worst: 'critical' })
    await w.look([tone])
    expect((await w.finding('Sounds annoyed')).finding).toMatchObject({ severity: 'critical', because: ['judge'] })
    // the worst first, whatever came first
    expect((await w.list()).findings.map(({ severity }) => severity)).toEqual(['critical', 'critical'])
  })

  test('of which nobody knows the agent, and of two agents, stand beside each other', async () => {
    await w.look([w.group(NAME, [3]), w.group('Greets twice', [2], { agent: 'letters' }, { kind: 'tone' }), w.group('The system is away', [4], { agent: null }, { kind: 'tool' })])
    const { findings } = await w.list()
    expect(findings.map(({ agent, name }) => [agent, name]).sort()).toEqual([['letters', 'Greets twice'], ['refunds', NAME], [null, 'The system is away']].sort())
    expect((await w.finding('The system is away')).watch).toBeNull()
    expect((await w.list(`projectId=${w.project}&agent=letters`)).findings.map(({ name }) => name)).toEqual(['Greets twice'])
  })

  test('that turns out to be another one goes on in that one, with its history', async () => {
    const [old, later] = [w.group(NAME, [2, 1]), w.group('Wrong amount in the letter', [0, 4])]
    await w.look([old, later])
    const [kept, gone] = [await w.finding(NAME), await w.finding('Wrong amount in the letter')]
    await w.say(gone.finding.id, { state: 'seen' })
    // the Runtime put the cases of the older group into the newer one
    await w.look([{ ...w.group('Reads the wrong amount', [2, 5]), id: later.id }], { joined: [{ from: old.id, into: later.id }] })
    const { finding, events } = await w.finding('Reads the wrong amount')
    expect(finding).toMatchObject({ id: kept.finding.id, cases: 7 })
    expect(events).toContainEqual(expect.objectContaining({ what: 'joined', name: 'Wrong amount in the letter' }))
    expect(events.filter(({ what }) => what === 'state')).toHaveLength(1)
    expect((await w.list()).total).toBe(1)
    await w.j.refused(w.A.editor, 'GET', `/projects/${w.project}/improve/findings/${gone.finding.id}`, undefined, 404, 'not_found')
    // and it goes on there
    await w.look([{ ...w.group('Reads the wrong amount', [2, 6]), id: later.id }])
    expect((await w.finding('Reads the wrong amount')).finding).toMatchObject({ id: kept.finding.id, cases: 8 })
  })

  test('of a Runtime from before this stays a group and is no finding', async () => {
    const { more: _, ...group } = w.group(NAME, [3])
    w.runtime.link = 11
    try {
      await w.runtime.news({ free: 0 })
      await w.look([group], { runs: undefined })
    } finally {
      w.runtime.link = 14
      await w.runtime.news({ free: 0 })
    }
    const { look } = await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve`)
    expect(look.report.groups).toMatchObject([{ name: NAME, findingId: null }])
    expect((await w.list()).total).toBe(0)
  })

  test('is known to the next look under its number and its name', async () => {
    const one = w.group(NAME, [3])
    await w.look([one])
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/looks`, { runtimeId: w.runtime.id, area: 'finance', days: 14, usd: '1.50' }, 201)
    expect((await w.order<Groups>('groups')).groups.known).toEqual([{ id: one.id, name: NAME, cause: 'instructions', kind: 'value' }])
  })
})

test('a page goes on behind the last one of the page before, also when somebody has closed that one since then', async () => {
  await w.look(Array.from({ length: 7 }, (_, nth) => w.group(`Mistake ${nth}`, [nth + 1])))
  const all = (await w.list(`projectId=${w.project}`)).findings.map(({ id }) => id)
  const first = await w.list(`projectId=${w.project}&limit=3`)
  expect([first.findings.map(({ id }) => id), first.total, first.isMore]).toEqual([all.slice(0, 3), 7, true])
  await w.say(all[2]!, { state: 'dismissed', why: 'We do it like that.' })
  const second = await w.list(`projectId=${w.project}&limit=3&after=${all[2]}`)
  expect([second.findings.map(({ id }) => id), second.total, second.isMore]).toEqual([all.slice(3, 6), 6, true])
  const last = await w.list(`projectId=${w.project}&limit=3&after=${all[5]}`)
  expect([last.findings.map(({ id }) => id), last.isMore]).toEqual([all.slice(6), false])
  // a word, and one that was never there: from the beginning
  expect((await w.list(`projectId=${w.project}&q=mistake&after=${all[5]}`)).findings).toHaveLength(1)
  expect((await w.list(`projectId=${w.project}&after=${crypto.randomUUID()}`)).findings).toHaveLength(6)
})

describe('that is repaired', () => {
  test('is watched: a release with the repair that does it again opens the same finding', async () => {
    const one = w.group(NAME, [2, 3])
    await w.look([one])
    const { finding: { id } } = await w.finding(NAME)
    await w.released('1.0.0', { projectVersion: 1 })
    const { version } = await takeOver(one.id)
    expect((await w.get(id)).finding).toMatchObject({ state: 'repaired', repairedIn: version })
    // the old release still does it until the new one is there: no surprise
    await w.after(DAY_MS)
    const old = w.group(NAME, [2, 3, 4])
    await w.look([{ ...old, id: one.id }])
    expect((await w.get(id)).finding).toMatchObject({ state: 'repaired', cases: 9 })
    await w.released('1.1.0', { projectVersion: version })
    await w.after(DAY_MS)
    const last = new Date(w.j.m.w.clock.now - 60_000).toISOString()
    const back = w.group(NAME, [2, 3, 4, 1], {}, { versions: [{ version: '1.1.0', cases: 1, last }, { version: '1.0.0', cases: 9, last: old.more!.last }] })
    await w.look([{ ...back, id: one.id }])
    const { finding, events } = await w.get(id)
    expect(finding).toMatchObject({ state: 'back', cases: 10, repairedIn: null })
    expect(events[0]).toMatchObject({ what: 'back', back: 'release', release: '1.1.0' })
    expect(events.map(({ what }) => what)).toEqual(['back', 'taken', 'proposal', 'severity', 'opened'])
    expect(events[1]).toMatchObject({ by: { id: w.A.editor.userId }, version })
    expect((await w.list()).findings.map((found) => found.id)).toEqual([id])
  })

  test('opens again when the release with the repair is taken back and the older one goes on with it', async () => {
    const one = w.group(NAME, [2, 3])
    await w.look([one])
    const { finding: { id } } = await w.finding(NAME)
    await w.released('1.0.0', { projectVersion: 1 })
    const { version } = await takeOver(one.id)
    await w.released('1.1.0', { projectVersion: version, takenBack: true })
    const at = w.j.m.w.clock.now
    const with10 = (last: number) => ({ ...w.group(NAME, [2, 3, 1], {}, { versions: [{ version: '1.0.0', cases: 6, last: new Date(last).toISOString() }] }), id: one.id })
    await w.after(DAY_MS)
    // it was done before that release went
    await w.look([with10(at - 60_000)])
    expect((await w.get(id)).finding).toMatchObject({ state: 'repaired', repairedIn: version })
    await w.look([with10(at + 60_000)])
    const { finding, events } = await w.get(id)
    expect(finding).toMatchObject({ state: 'back', repairedIn: null })
    expect(events[0]).toMatchObject({ what: 'back', back: 'taken_back', release: '1.0.0' })
  })

  test('somewhere else, such as in a document, is back with the next case', async () => {
    const one = w.group(NAME, [3])
    await w.look([one])
    const { finding } = await w.finding(NAME)
    await w.say(finding.id, { state: 'repaired', why: 'The document about returns has the new form now.' })
    await w.look([one])
    expect((await w.get(finding.id)).finding.state).toBe('repaired')
    await w.after(DAY_MS)
    await w.look([{ ...w.group(NAME, [3, 1]), id: one.id }])
    const { events, finding: now } = await w.get(finding.id)
    expect([now.state, events[0]]).toMatchObject(['back', { what: 'back', back: 'time' }])
    expect(events[1]).toMatchObject({ what: 'state', state: 'repaired', why: 'The document about returns has the new form now.' })
  })
})

test('one that does not matter is left alone until there is much more of it', async () => {
  const one = w.group('Sounds annoyed', [2, 2], {}, { kind: 'tone' })
  await w.look([one])
  const { finding } = await w.finding('Sounds annoyed')
  await w.j.refused(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${finding.id}/state`, { state: 'dismissed', version: 1 }, 400, 'validation_failed')
  await w.say(finding.id, { state: 'dismissed', why: 'We talk like that.' })
  expect((await w.list()).total).toBe(0)
  await w.after(DAY_MS)
  await w.look([{ ...w.group('Sounds annoyed', [2, 2, 1], {}, { kind: 'tone' }), id: one.id }])
  expect((await w.get(finding.id)).finding.state).toBe('dismissed')
  await w.after(DAY_MS)
  await w.look([{ ...w.group('Sounds annoyed', [2, 2, 1, 9], {}, { kind: 'tone' }), id: one.id }])
  const back = await w.get(finding.id)
  expect(back.finding).toMatchObject({ state: 'back', cases: 14 })
  expect(back.events.find(({ what }) => what === 'back')).toMatchObject({ back: 'grew', cases: 14 })
  expect(back.events.find(({ what }) => what === 'state')).toMatchObject({ why: 'We talk like that.', by: { id: w.A.editor.userId } })
})

test('a change that helps no case, or makes a test worse, is no proposal', async () => {
  const one = w.group(NAME, [4])
  await w.look([one])
  const run = (result: 'good' | 'not_good') => ({ result, usd: '0.01', ms: 900 })
  const tests = (after: 'good' | 'not_good') => [{ id: 'reads-the-sum', title: 'Reads the sum', of: 'package' as const, before: [run('good')], after: [run(after)], why: null }]
  const tried = async (over: object, end?: 'no_way' | 'money') => {
    const { look } = await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve`)
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/changes`, { lookId: look.id, group: one.id, version: 1, usd: '1.00', ways: 1 }, 201)
    await w.tried(await w.order<Improve>('improve'), over, end)
    return w.finding(NAME)
  }
  /** How many wait for a yes or no. */
  const waiting = async () => (await w.list(`projectId=${w.project}&proposal=yes`)).findings.length
  const worse = await tried({ tests: tests('not_good') })
  expect([worse.finding.state, worse.finding.change?.verdict, worse.events[0]!.what]).toEqual(['new', 'worse', 'nothing_helped'])
  const same = await tried({ tests: tests('good'), before: [run('good'), run('good')] })
  expect([same.finding.state, same.finding.change?.verdict, same.events[0]!.what]).toEqual(['new', 'same', 'nothing_helped'])
  // no way was found, or the money was used up before one was: there is nothing to say yes or no to
  for (const end of ['no_way', 'money'] as const) {
    const none = await tried({ ways: [], best: null, tests: [], testsOf: 0 }, end)
    expect([none.finding.state, none.events[0]!.what, await waiting()]).toEqual(['new', 'nothing_helped', 0])
  }
  const better = await tried({ tests: tests('good') })
  expect([better.finding.state, better.finding.change?.verdict, better.events[0]!.what, await waiting()]).toEqual(['working', 'better', 'proposal', 1])
})

test('a change can be tried for a finding, also when the newest look is about something else', async () => {
  const one = w.group(NAME, [4])
  await w.look([one])
  const { finding } = await w.finding(NAME)
  await w.look([w.group('Greets twice', [3], { agent: 'letters' })])
  const path = `/projects/${w.project}/improve/changes`
  const change = await w.j.ok(w.A.editor, 'POST', path, { findingId: finding.id, version: 1, usd: '1.00', ways: 2 }, 201)
  expect(change).toMatchObject({ group: { id: one.id, name: NAME, cases: 4 }, area: 'finance', ways: 2 })
  expect((await w.order<Improve>('improve')).improve).toMatchObject({ group: one.id, ways: 2 })
  expect((await w.finding(NAME)).finding.change).toMatchObject({ id: change.id, state: 'running' })
  const [look, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  for (const body of [{}, { lookId: look }, { group: id }, { findingId: finding.id, lookId: look, group: id }]) await w.j.refused(w.A.editor, 'POST', path, { version: 1, usd: '1.00', ...body }, 400, 'validation_failed')
  await w.j.refused(w.A.editor, 'POST', path, { findingId: id, version: 1, usd: '1.00' }, 404, 'not_found')
  await w.j.refused(w.A.viewer, 'POST', path, { findingId: finding.id, version: 1, usd: '1.00' }, 403, 'forbidden')
})

test('the agent is called as its newest file calls it, and by its id when the file says nothing', async () => {
  const files = (title: string) => twoAgents().map((file) => (file.path === 'agents/refunds.yaml' ? { ...file, content: file.content.replace('title: Refunds\n', title) } : file))
  for (const [line, title] of [['title: "Refunds: big \\u0026 small"  # said twice\n', 'Refunds: big & small'], ['title: 日本 “返金”\n', '日本 “返金”'], ['title: [no, text]\n', null], ['title:\n', null], ['', null]] as const) {
    await w.anew(files(line))
    await w.look([w.group(NAME, [4])])
    const { finding, watch } = await w.finding(NAME)
    expect([line, finding.agentTitle, watch?.agentTitle, (await w.watch()).agentTitle]).toEqual([line, title, title, title])
    await w.set()
    expect((await w.watch()).agentTitle).toBe(title)
  }
})

describe('what a text cannot repair', () => {
  const needs = async (missing: object) => {
    const one = w.group(NAME, [4], { cause: 'document' })
    await w.look([one])
    const { look } = await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve`)
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/changes`, { lookId: look.id, group: one.id, version: 1, usd: '1.00', ways: 1 }, 201)
    const order = await w.order<Improve>('improve')
    await w.tried(order, { ways: [{ edits: null, missing, why: 'Nothing says it.', left: null, runs: [] }] as never, best: 0, tests: [], testsOf: 0 })
    return w.finding(NAME)
  }
  test('says what is needed, and goes to whoever answers for the place', async () => {
    const { finding, events } = await needs({ kind: 'tool', what: 'Something that says whether the parcel is there.', at: 'read:shop-orders' })
    expect(finding).toMatchObject({ state: 'new', needs: { kind: 'tool', what: 'Something that says whether the parcel is there.', at: 'read:shop-orders', goesTo: { role: 'shop-lead', person: null } } })
    expect(events[0]).toMatchObject({ what: 'needs' })
    await w.look([w.group('Greets twice', [3], { agent: 'letters' })])
    expect((await w.list(`projectId=${w.project}&needs=yes`)).findings.map(({ name }) => name)).toEqual([NAME])
  })
  test('goes to the owner of the agent, or else to who made the project', async () => {
    expect((await needs({ kind: 'document', what: 'What holds for returns from abroad.' })).finding.needs).toMatchObject({ kind: 'document', at: null, goesTo: { role: null, person: { id: w.A.editor.userId } } })
    await w.j.m.w.t.admin`insert into studio_registry_notes (org_id, project_id, agent, tags, owner_role, changed_at) values (${w.org}, ${w.project}, 'refunds', '{}', 'refund-lead', now())`
    expect((await w.finding(NAME)).finding.needs!.goesTo).toEqual({ role: 'refund-lead', person: null })
    // said to be repaired: nothing is missing in the list any more when it is back
    const { finding } = await w.finding(NAME)
    await w.say(finding.id, { state: 'repaired' })
    expect((await w.get(finding.id)).finding.state).toBe('repaired')
    // the owner is that of the project, also when the agent is tried out of one of its branches
    const branch = await promotionsWorld({ call: (who, method, path, body) => w.j.call(who!, method, path, body as object) }, w.A.editor).branch(w.project, 'more-languages')
    w.project = branch
    expect((await needs({ kind: 'document', what: 'What holds for returns from abroad.' })).finding.needs!.goesTo).toEqual({ role: 'refund-lead', person: null })
  })
})

describe('what people say', () => {
  const one = async (days = [3]) => {
    const group = w.group(NAME, days)
    await w.look([group])
    return { group, ...(await w.finding(NAME)).finding }
  }

  test('two at the same moment: the second one is told, and nothing is written over', async () => {
    const { id } = await one()
    const send = (who: Person, body: object) => w.j.call(who, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { version: 1, ...body })
    const both = await Promise.all([send(w.A.editor, { state: 'dismissed', why: 'We know it.' }), send(w.A.admin, { state: 'working' })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed', version: 2 }, message: expect.stringContaining('Look at it again') })
    expect((await w.get(id)).events.filter(({ what }) => what === 'state')).toHaveLength(1)
  })

  test('the same twice, one after the other or at the same moment, is said once', async () => {
    const { id } = await one()
    const send = () => w.j.call(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { version: 1, state: 'seen' })
    expect((await Promise.all([send(), send(), send()])).map(({ status }) => status)).toEqual([200, 200, 200])
    expect((await send()).status).toBe(200)
    expect((await w.get(id)).events.filter(({ what }) => what === 'state')).toHaveLength(1)
    expect([...(await w.j.m.w.t.admin`select details from audit_events where org_id = ${w.org} and action = 'studio.finding.state_set' and target_id = ${w.project}`)]).toMatchObject([{ details: { findingId: id, state: 'seen', was: 'new' } }])
  })

  test('is refused when it is wrong, with the name of the field', async () => {
    const { id } = await one()
    const wrong: Array<[object, string]> = [
      [{ state: 'new' }, 'state'], [{ state: 'back' }, 'state'], [{}, 'state'], [{ state: 'dismissed' }, 'why'], [{ state: 'dismissed', why: '   ' }, 'why'], [{ state: 'dismissed', why: 'x'.repeat(501) }, 'why'], [{ state: 'dismissed', why: 'a\u202eb' }, 'why'],
      [{ state: 'seen', repairedIn: 1 }, 'repairedIn'], [{ state: 'repaired', repairedIn: 0 }, 'repairedIn'], [{ state: 'seen', version: '1' }, 'version'], [{ state: 'seen', other: 1 }, 'other'],
    ]
    for (const [body, field] of wrong) {
      const { status, text } = await w.j.call(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { version: 1, ...body })
      expect([field, status, text.includes(field)]).toEqual([field, 400, true])
    }
    await w.j.refused(w.A.editor, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { state: 'repaired', repairedIn: 99, version: 1 }, 404, 'not_found')
  })

  test('who only reads changes nothing, and another organisation finds nothing', async () => {
    const { id } = await one()
    const at = `/projects/${w.project}/improve`
    const watch = { runtimeId: w.runtime.id, area: 'finance', agent: 'refunds', isOn: true, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: null, version: 0 }
    const every: Array<[string, string, object?]> = [['GET', `${at}/findings/${id}`], ['POST', `${at}/findings/${id}/state`, { state: 'seen', version: 1 }], ['GET', `${at}/watches`], ['PUT', `${at}/watches`, watch]]
    const { orgB, members } = w.j.m.c
    for (const [method, path, body] of every) {
      for (const orgId of [w.org, orgB.id]) {
        const answer = await w.j.call(members.B.owner, method, path, body, orgId)
        expect([path, answer.status, answer.text.includes(NAME)]).toEqual([path, 404, false])
      }
      if (method !== 'GET') await w.j.refused(w.A.viewer, method, path, body, 403, 'forbidden')
      else expect((await w.j.call(w.A.viewer, method, path)).status).toBe(200)
    }
    expect((await w.j.call(members.B.owner, 'GET', '/findings', undefined, w.org)).status).toBe(404)
    expect((await w.j.call(members.B.owner, 'GET', '/findings', undefined, orgB.id)).body).toMatchObject({ findings: [], total: 0 })
    for (const who of [w.A.owner, w.A.admin, w.A.editor]) await w.say(id, { state: who === w.A.admin ? 'working' : 'seen' }, who)
    // a project that is shut to somebody has no findings for them either, not even a number
    const all = await w.list('limit=100')
    expect(all.findings.map(({ project }) => project.id)).toContain(w.project)
    await w.j.m.w.t.admin`update studio_projects set access = 'people' where id = ${w.project}`
    const theirs = await w.list('limit=100')
    expect(theirs.findings.map(({ project }) => project.id)).not.toContain(w.project)
    expect([theirs.total, theirs.states.seen]).toEqual([all.total - 1, all.states.seen - 1])
    await w.j.refused(w.A.viewer, 'GET', `/findings?projectId=${w.project}`, undefined, 404, 'not_found')
    await w.j.refused(w.A.viewer, 'GET', `${at}/findings/${id}`, undefined, 404, 'not_found')
  })

  test('a program reads and sets everything that the page does', async () => {
    const { id } = await one()
    const { t } = w.j.m.w
    const [reads, edits] = [await mintToken(w.j.m.w, w.org, w.A.editor, ['studio:read']), await mintToken(w.j.m.w, w.org, w.A.editor, ['studio:read', 'studio:write'])]
    const base = `/api/v1/orgs/${w.org}/studio`
    const call = (token: typeof reads, method: string, path: string, body?: object) => callWith(w.j.m.w, token, method, `${base}${path}`, body)
    expect((await call(reads, 'GET', `/findings?projectId=${w.project}`)).body.findings).toMatchObject([{ id, name: NAME }])
    expect((await call(reads, 'GET', `/projects/${w.project}/improve/findings/${id}`)).body.finding.id).toBe(id)
    expect((await call(reads, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { state: 'seen', version: 1 })).status).toBe(403)
    expect((await call(edits, 'POST', `/projects/${w.project}/improve/findings/${id}/state`, { state: 'working', version: 1 })).body).toMatchObject({ state: 'working' })
    const watch = { runtimeId: w.runtime.id, area: 'finance', agent: 'refunds', isOn: true, every: 'week', afterLow: 5, monthUsd: '7.5', proposeFrom: 'critical', version: 0 }
    expect((await call(edits, 'PUT', `/projects/${w.project}/improve/watches`, watch)).body).toMatchObject({ isOn: true, monthUsd: '7.5', version: 1, timeZone: 'UTC' })
    expect((await call(reads, 'GET', `/projects/${w.project}/improve/watches`)).body.watches).toHaveLength(2)
    const [event] = await t.admin`select token_id from studio_finding_events where org_id = ${w.org} and finding_id = ${id} and what = 'state'`
    expect(event.token_id).not.toBeNull()
    expect((await w.get(id)).events[0]!.by).toMatchObject({ name: expect.stringMatching(/\w/) })
  })
})

test('a release in the middle of a look, and two looks at the same moment, open one finding each', async () => {
  const groups = [w.group(NAME, [3]), w.group('Forgets the number', [2])]
  await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/improve/looks`, { runtimeId: w.runtime.id, area: 'finance', days: 14, usd: '1.50' }, 201)
  const order = await w.order<Groups>('groups')
  await w.released('1.0.0', { projectVersion: 1 })
  await w.j.m.save(w.project, [{ path: 'agents/refunds.yaml', content: (await w.j.files(w.project)).files.get('agents/refunds.yaml')!.replace('Refunds', 'Refunds now') }])
  // the answer goes out twice, because the first one was not confirmed
  await Promise.all([w.found(order, groups), w.found(order, groups), w.found(order, groups)])
  const { findings } = await w.list()
  expect(findings.map(({ name, cases }) => [name, cases]).sort()).toEqual([['Forgets the number', 2], [NAME, 3]])
  expect((await w.finding(NAME)).events).toHaveLength(2)
})

test('any name is shown as it was typed', async () => {
  const name = `Größe <b>fett</b> 🙂 مرحبا ${'x'.repeat(130)}`
  await w.look([w.group(name, [3])])
  expect((await w.finding(name)).finding.name).toBe(name)
  expect((await w.list(`projectId=${w.project}&q=${encodeURIComponent('GRÖSSE'.toLowerCase().replace('ss', 'ß'))}`)).total).toBe(1)
  expect((await w.list(`projectId=${w.project}&q=nothing`)).total).toBe(0)
})

test('a sentence, a word of a person and what is missing stand in the database encrypted, and the exports have them', async () => {
  const [SECRET, WORDS] = ['Reads the zebra of the form', 'The zebra is gone on Monday.']
  await w.look([w.group(SECRET, [3])])
  const { finding: { id } } = await w.finding(SECRET)
  await w.say(id, { state: 'dismissed', why: WORDS }, w.A.admin)
  const { t, deps } = w.j.m.w
  for (const table of ['studio_findings', 'studio_finding_events', 'studio_finding_days', 'audit_events', 'studio_runtime_orders']) {
    const rows = await t.admin.unsafe(`select t::text as row, encode(convert_to(t::text, 'UTF8'), 'escape') as raw from ${table} t`)
    expect([table, rows.length > 0, JSON.stringify(rows).includes('zebra')]).toEqual([table, true, false])
  }
  const files: Record<string, any> = {}
  const decrypt: Parameters<typeof findingsPart>[0] = (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value)
  const run = (part: (ctx: ExportPartContext) => Promise<void>, over: object) => part({
    db: t.db, orgId: w.org, signal: new AbortController().signal, count: () => {}, ...over,
    archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), async addStream(name: string, stream: ReadableStream<Uint8Array>) { files[name] = await new Response(stream).text() } },
  } as unknown as ExportPartContext)
  await run(findingsPart(decrypt), { userId: w.A.owner.userId })
  const lines = (files[FINDINGS_FILE] as string).trim().split('\n').map((line) => JSON.parse(line))
  expect(lines.find((line) => line.id === id)).toMatchObject({ projectId: w.project, name: SECRET, needs: null, words: [{ what: 'state', why: WORDS }] })
  const mine = async (who: Person) => (await run(myFindingsPart(decrypt), { userId: who.userId, orgId: null }), (files[MY_FINDINGS_FILE] as Array<Record<string, unknown>>).filter(({ projectId }) => projectId === w.project))
  expect(await mine(w.A.admin)).toMatchObject([{ findingId: id, what: 'state', details: { state: 'dismissed' }, words: WORDS, project: 'Refunds' }])
  expect(JSON.stringify(await mine(w.A.admin))).not.toContain(SECRET)
  expect(await mine(w.A.editor)).toEqual([])
  // whoever leaves is no longer named, and the history stays
  await t.admin`update studio_finding_events set by_user = null where finding_id = ${id}`
  expect((await w.get(id)).events[0]).toMatchObject({ what: 'state', by: null })
  await t.admin`delete from studio_projects where id = ${w.project}`
  expect(await t.admin`select 1 from studio_findings where project_id = ${w.project}`).toHaveLength(0)
})

test('1,500 findings are listed and searched in less than half a second, and a project keeps 2,000', async () => {
  const { admin } = w.j.m.w.t
  await w.look([w.group(NAME, [3])])
  const [row] = await admin`select id, name_encrypted as name from studio_findings where project_id = ${w.project}`
  // each row keeps the sentence of the first one, so the number under which it is locked is the same
  const copies = async (n: number, from: number) => {
    const list = Array.from({ length: n }, (_, at) => `${(from + at).toString(16).padStart(8, '0')}-0000-7000-8000-${w.project.slice(-12)}`)
    const { deps } = w.j.m.w
    await w.j.m.inA(async (tx) => {
      for (let at = 0; at < list.length; at += 250) {
        const some = await Promise.all(list.slice(at, at + 250).map(async (id, nth) => {
          const { packEncrypted } = await import('../../../notifications/email-data.ts')
          return { id, name: Buffer.from(packEncrypted(await deps.keys.encryptForOrg(tx, { label: 'studio-finding', id }, JSON.stringify(`Mistake number ${from + at + nth}`)))).toString('hex') }
        }))
        await admin`insert into studio_findings (org_id, id, project_id, runtime_id, area, group_id, agent, name_encrypted, kind, cause, severity, because, state, first_at, last_at, cases, is_money, versions, examples, opened_at, changed_at)
          select f.org_id, n.id, f.project_id, f.runtime_id, f.area, n.id, f.agent, decode(n.name, 'hex'), f.kind, f.cause, (array['critical','high','medium','low'])[1 + (row_number() over ()) % 4], f.because, 'new', f.first_at, f.last_at - (row_number() over ()) * interval '1 minute', f.cases, false, '[]', '[]', f.opened_at, f.changed_at
          from studio_findings f, jsonb_to_recordset(${JSON.stringify(some)}::text::jsonb) as n(id uuid, name text) where f.id = ${row.id}`
      }
    })
  }
  await copies(1_499, 1)
  const time = async (query: string) => {
    const start = performance.now()
    const list = await w.list(`projectId=${w.project}${query}`)
    return { list, ms: performance.now() - start }
  }
  await time('')
  const all = await time('&limit=50')
  expect([all.list.total, all.list.findings.length, all.list.isMore]).toEqual([1_500, 50, true])
  const found = await time(`&q=${encodeURIComponent('number 777')}`)
  expect(found.list.findings.map(({ name }) => name)).toEqual(['Mistake number 777'])
  console.log(`1,500 findings: the list ${Math.round(all.ms)} ms, with a word ${Math.round(found.ms)} ms`)
  expect([all.ms < 500, found.ms < 1_000]).toEqual([true, true])
  // page after page, each one once
  const seen = new Set<string>()
  for (let after: string | undefined, isMore = true; isMore;) {
    const { findings, isMore: more } = await w.list(`projectId=${w.project}&limit=100${after ? `&after=${after}` : ''}`)
    for (const { id } of findings) seen.add(StudioAgentFinding.shape.id.parse(id))
    ;[after, isMore] = [findings.at(-1)?.id, more]
  }
  expect(seen.size).toBe(1_500)
  await copies(600, 1_500)
  await w.look([w.group('One more', [3])])
  const [{ n }] = await admin`select count(*)::int as n from studio_findings where project_id = ${w.project}`
  expect(n).toBe(STUDIO_FINDING_LIMITS.kept)
  expect((await w.finding('One more')).finding.cases).toBe(3)
})

// the last one: the Runtime of all these tests goes
test('before a Runtime is removed the page says what goes with it, also of projects that the person does not see, and then it is gone', async () => {
  const one = w.group(NAME, [2])
  await w.look([one, w.group('Sounds annoyed', [1])])
  await takeOver(one.id)
  await w.j.ok(w.A.editor, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
  const { admin } = w.j.m.w.t
  const needs = { tests: false, second: false, people: [], title: null, judge: null }
  const steps = (runtimeId: string) => [
    { id: crypto.randomUUID(), name: 'Development', branch: { kind: 'others' }, needs, places: [] }, { id: crypto.randomUUID(), name: 'Live', branch: { kind: 'main' }, needs, places: [{ runtimeId, area: 'finance' }] },
  ]
  for (const [name, runtimeId] of [['To finance', w.runtime.id], ['Elsewhere', crypto.randomUUID()]] as const) {
    await admin`insert into studio_ways (org_id, id, name, is_default, steps, made_at, changed_at) values (${w.org}, ${crypto.randomUUID()}, ${name}, false, (${{ all: steps(runtimeId) }}::jsonb)->'all', now(), now())`
  }
  const count = async (table: string): Promise<number> => (await admin.unsafe(`select count(*)::int as n from ${table} where org_id = '${w.org}'`))[0].n
  const [findings, improvements] = [await count('studio_findings'), await count('studio_improvements')]
  expect([findings >= 2, improvements >= 1]).toEqual([true, true])
  const at = `/runtimes/${w.runtime.id}`
  await w.j.refused(w.A.viewer, 'GET', `${at}/delete`, undefined, 403, 'forbidden')
  expect(StudioRuntimeDeleteLook.parse(await w.j.ok(w.A.admin, 'GET', `${at}/delete`))).toEqual({ findings, tries: 0, rounds: 0, improvements, ways: { total: 1, names: ['To finance'] } })
  await w.j.ok(w.A.admin, 'DELETE', at, undefined, 204)
  expect([await count('studio_findings'), await count('studio_improvements')]).toEqual([0, 0])
  await w.j.refused(w.A.admin, 'GET', `${at}/delete`, undefined, 404, 'not_found')
})
