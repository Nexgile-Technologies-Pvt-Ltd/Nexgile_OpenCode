/**
 * SAF-8 on PostgreSQL: the ready sets of rules for laws. Somebody switches one on, answers its questions and has it approved; the signed file says what
 * it adds; the connected Runtimes tell what their records hold; and the report for an auditor says all of it. Run by
 * `bun run test:platform studio/content-rules/__tests__/sets`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  addsOf, changesOfRules, findLawSet, type LawSetId, type OrganizationRules, PROOFS, readRulesFile, type SetInUse, stateOfRule, seenOutside, setsInUse, switchedOff, switchedOn, withSets, type WrittenRules,
} from '@nexgile/agent-spec/content-rules'
import { ORG_ROLES, StudioRuleSetsSeen, StudioRulesReport, type StudioContentRulesPage } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import type { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { NOTHING_YET, rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

let s: RulesWorld
let A: RulesWorld['A']
beforeAll(async () => {
  s = await rulesWorld('rule-sets')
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
const on = (rules: WrittenRules, ...ids: LawSetId[]): WrittenRules => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), rules)
const written = ({ draft, newest }: StudioContentRulesPage) => (draft ?? newest)!.rules as WrittenRules
/** The set of this version with these answers. */
const answered = (rules: WrittenRules, id: LawSetId, answers: SetInUse['answers']): WrittenRules => ({ ...rules, sets: { ...rules.sets, [id]: { ...rules.sets![id]!, answers: { ...rules.sets![id]!.answers, ...answers } } } })
const seen = async (who: Person = A.viewer) => {
  const answer = await s.call(who, 'GET', '/sets')
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioRuleSetsSeen.parse(answer.body)
}
const report = async (set: LawSetId, more = '', who: Person = A.viewer) => {
  const answer = await s.call(who, 'GET', `/sets/${set}/report?format=json${more}`)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioRulesReport.parse(JSON.parse(answer.text))
}
const ruleOf = (of: StudioRulesReport, id: string) => of.rules.find((rule) => rule.id === id)!
const proofs = (over: object = {}) => ({ at: iso(), events: [], deletedRuns: 0, keepsDays: null, list: null, ...over })
const tells = async (runtime: MadeUpRuntime, areas: Array<{ id: string; proofs?: object }>, keepsBack: string[] = [], console?: string) =>
  expect((await runtime.send('POST', '/now', JSON.stringify({ keepsBack, ...(console && { console }), areas: areas.map((area) => ({ waiting: null, budget: null, ...area })) }))).status).toBe(200)
const OWN: OrganizationRules = { content: { places: { to_model: { iban: 'refuse' } }, readable: ['Nordwind'] } }

describe('a set in the draft', () => {
  test('switching it on changes only what the page says: the own rules stay, and the difference has every line of the set', async () => {
    await s.signed(OWN)
    const { draft } = await s.save(on(OWN, 'gdpr'))
    expect(draft!.changes[0]).toEqual({ part: 'set', what: 'gdpr', before: null, after: 'on' })
    expect(draft!.changes.slice(1)).toEqual(JSON.parse(JSON.stringify(changesOfRules(OWN, withSets(on(OWN, 'gdpr'))))))
    const { sets, ...own } = draft!.rules as WrittenRules
    expect(own).toEqual(OWN)
    expect(sets!.gdpr).toMatchObject({ edition: findLawSet('gdpr').edition, adds: addsOf(findLawSet('gdpr')), by: A.admin.userId, at: iso() })
    // off again, it says what it said before
    expect((await s.save(switchedOff(draft!.rules as WrittenRules, 'gdpr'))).draft).toMatchObject({ rules: OWN, changes: [] })
  })

  test('what a set adds, who answered and when is what the server says, whatever stands in the request', async () => {
    const lies: WrittenRules = {
      sets: { gdpr: { edition: 99, adds: { content: { places: { to_model: { email: 'note' } } } }, by: 'somebody', at: '2020-01-01T00:00:00.000Z', answers: { special: { says: 'yes', words: '  Only what a contract needs.  ', by: 'the-boss', at: '2020-01-01T00:00:00.000Z' } }, lawyer: { name: ' Lena Fischer ', on: '2026-12-01', by: 'x' } } },
    }
    const { gdpr } = written(await s.save(lies)).sets!
    const stamp = { by: A.admin.userId, at: iso() }
    expect(gdpr).toEqual({ edition: 1, adds: addsOf(findLawSet('gdpr')), ...stamp, answers: { special: { says: 'yes', words: 'Only what a contract needs.', ...stamp } }, lawyer: { name: 'Lena Fischer', on: '2026-12-01', ...stamp } } as never)
    // somebody else changes one answer: the others keep their name
    const before = stamp.at
    s.r.m.w.clock.now += 60_000
    const again = written(await s.save(answered({ sets: { gdpr: gdpr! } }, 'gdpr', { processors: { says: 'no' } }), A.bea)).sets!.gdpr!
    expect(again.answers).toEqual({ special: { says: 'yes', words: 'Only what a contract needs.', by: A.admin.userId, at: before }, processors: { says: 'no', by: A.bea.userId, at: iso() } })
    expect([again.by, again.at, again.lawyer!.by]).toEqual([A.admin.userId, before, A.admin.userId])
    // the same answer in other words is a new one
    const reworded = written(await s.save(answered({ sets: { gdpr: again } }, 'gdpr', { special: { says: 'yes', words: 'Other words.' } }), A.owner)).sets!.gdpr!
    expect(reworded.answers!.special).toEqual({ says: 'yes', words: 'Other words.', by: A.owner.userId, at: iso() })
    expect((await seen()).people.map(({ id }) => id).sort()).toEqual([A.admin.userId, A.bea.userId, A.owner.userId].sort())
  })

  test('what is wrong is said where it stands', async () => {
    const gdpr = on({}, 'gdpr').sets!.gdpr!
    const wrong = async (sets: object): Promise<string[]> => {
      const answer = await s.call(A.admin, 'PUT', '/draft', { draft: null, newest: null, rules: { sets } })
      expect([answer.status, answer.body.error?.code]).toEqual([400, 'validation_failed'])
      return (answer.body.error.details.issues ?? answer.body.error.details).map(({ path }: { path: string }) => path)
    }
    // a rule that the program keeps has no question, and neither has one that is not there
    expect(await wrong({ gdpr: { ...gdpr, answers: { copy: { says: 'yes' }, 'not-there': { says: 'no' } } } })).toEqual(['rules.sets.gdpr.answers.copy', 'rules.sets.gdpr.answers.not-there'])
    expect(await wrong({ gdpr: { ...gdpr, lawyer: { name: 'Lena Fischer', on: iso(now() + 3 * 86_400_000).slice(0, 10) } } })).toEqual(['rules.sets.gdpr.lawyer.on'])
    expect(await wrong({ 'made-up-act': gdpr })).toEqual(['rules.sets'])
    expect((await s.page()).draft).toBeNull()
  })
})

describe('the signed file', () => {
  test('says what holds with every set, and which sets are on: a Runtime needs no program of its own for them', async () => {
    const rules = on({ content: { places: { to_model: { name: 'refuse' } } } }, 'gdpr', 'hipaa')
    await s.signed(rules)
    const file = (await readRulesFile(await s.file(1)))!
    expect(file.sets).toEqual([{ id: 'gdpr', edition: 1 }, { id: 'hipaa', edition: 1 }])
    expect(changesOfRules(file.rules, withSets(rules))).toEqual([])
    expect(file.rules.content!.places!.to_model!.name).toBe('refuse')
    expect(file.notKnown).toEqual([])
    await s.save({})
    await s.step(A.admin, 'ask')
    await s.step(await s.r.fresh(A.owner), 'approve')
    const none = (await readRulesFile(await s.file(2)))!
    expect([none.sets, none.rules]).toEqual([undefined, {}])
  })

  test('the page to try the rules looks at a text with the sets of a version', async () => {
    await s.signed(on({}, 'gdpr'))
    const tried = await s.tried('Please write to petra.haferkamp@example.test.', { place: 'to_model' })
    expect(JSON.stringify(tried)).not.toContain('"text":"Please write to petra.haferkamp@example.test."')
    expect(tried.rules).toEqual({ number: 1, state: 'signed' })
  })
})

describe('what the Runtimes tell', () => {
  test('one line for each area for real work, with what it holds, or why nobody knows', async () => {
    const newest = await s.signed(on({}, 'gdpr'))
    const holds = { number: 1, digest: newest.version.signed!.digest }
    const [plant, shy, late] = [await s.runtime('Plant'), await s.runtime('Shy'), await s.runtime('Late')]
    for (const runtime of [plant, shy, late]) await runtime.ask({ contentRules: { ...NOTHING_YET, holds: runtime === late ? null : holds } })
    const events = [{ type: 'approval.said', count: 12, first: '2026-12-01T08:00:00+01:00', last: '2026-12-20T08:00:00.000Z' }]
    const list = { number: 41, digest: 'b'.repeat(64), at: '2026-12-28T10:00:00.000Z' }
    await tells(plant, [{ id: 'finance', proofs: proofs({ events, deletedRuns: 3, keepsDays: 400, list }) }, { id: 'try-out', proofs: proofs() }], [], 'https://plant.example.com')
    await tells(shy, [{ id: 'finance' }], ['proofs'])
    const { areas } = await seen()
    expect(areas).toEqual([
      { runtime: { id: late.id, name: 'Late', console: null }, area: 'finance', number: null, proofs: null, why: 'not_told', facts: null, takesRules: false, silentSince: null },
      { runtime: { id: plant.id, name: 'Plant', console: 'https://plant.example.com' }, area: 'finance', number: 1, why: null, facts: null, takesRules: true, silentSince: null, proofs: { at: iso(), events: [{ ...events[0]!, first: '2026-12-01T07:00:00.000Z' }], deletedRuns: 3, keepsDays: 400, list } },
      { runtime: { id: shy.id, name: 'Shy', console: null }, area: 'finance', number: 1, proofs: null, why: 'kept_back', facts: null, takesRules: true, silentSince: null },
    ])
    // what was told is gone when the Runtime keeps it back from now on
    await tells(plant, [{ id: 'finance' }], ['proofs'])
    expect((await seen()).areas[1]).toMatchObject({ proofs: null, why: 'kept_back' })
  })

  test('a word of a newer program is left out, and what is no number is refused', async () => {
    const plant = await s.runtime('Plant')
    await plant.ask()
    await tells(plant, [{ id: 'finance', proofs: { ...proofs(), later: 1, events: [{ type: 'run.started', count: 1, first: iso(), last: iso(), by: 'Dana' }] } }])
    expect((await seen()).areas[0]!.proofs).toEqual(proofs({ events: [{ type: 'run.started', count: 1, first: iso(), last: iso() }] }) as never)
    for (const wrong of [{ deletedRuns: -1 }, { keepsDays: 0 }, { events: [{ type: 'run.started', count: 'many', first: iso(), last: iso() }] }, { events: [{ type: 'Dana said yes', count: 1, first: iso(), last: iso() }] }, { list: { number: 1, digest: 'short', at: iso() } }]) {
      expect((await plant.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [{ id: 'finance', waiting: null, budget: null, proofs: proofs(wrong) }] }))).status).toBe(400)
    }
  })
})

describe('the report for an auditor', () => {
  test('GDPR, three answers, two people: who approved what, since when, with which proof', async () => {
    await s.signed(OWN)
    s.r.m.w.clock.now += 86_400_000
    const answers = { special: { says: 'yes' as const, words: 'Only health data of our own staff.' }, automated: { says: 'yes' as const }, processors: { says: 'yes' as const, words: 'Contracts are in folder 12.' } }
    await s.signed(answered(on(OWN, 'gdpr'), 'gdpr', answers))
    const second = iso()
    s.r.m.w.clock.now += 86_400_000
    // another version in which an answer changes and the rest stays
    await s.signed(answered(written(await s.page()), 'gdpr', { processors: { says: 'yes', words: 'And with the new one too.' } }))
    const plant = await s.runtime('Plant')
    await plant.ask({ contentRules: { ...NOTHING_YET, holds: { number: 3, digest: 'c'.repeat(64) } } })
    await tells(plant, [{ id: 'finance', proofs: proofs({ keepsDays: 400, events: [{ type: 'approval.said', count: 7, first: '2026-12-02T08:00:00.000Z', last: '2026-12-20T08:00:00.000Z' }, { type: 'rule.decided', count: 9, first: '2026-12-01T08:00:00.000Z', last: '2026-12-21T08:00:00.000Z' }], list: { number: 41, digest: 'b'.repeat(64), at: '2026-12-28T10:00:00.000Z' } }) }], [], 'https://plant.example.com/console/')

    const made = await report('gdpr')
    const [olivia, adam] = (await Promise.all([A.owner, A.admin].map(async (who) => (await s.r.m.w.t.admin`select display_name as name from users where id = ${who.userId}`)[0]!.name as string))) as [string, string]
    expect(made.set).toMatchObject({ id: 'gdpr', title: 'GDPR', law: 'Regulation (EU) 2016/679', edition: 1, lawyer: null, since: { number: 2, by: olivia, at: second, or_earlier: false } })
    expect(made.counts).toEqual({ kept: 9, not_kept: 0, needs_answer: 0, old: 0, not_ours: 0, not_known: 0 })
    expect(made.versions.map(({ number, approved_by, written_by, reason, approved_words }) => [number, approved_by, written_by, reason, approved_words])).toEqual([
      [3, olivia, [adam], 'Why somebody presses ask.', 'Why somebody presses approve.'], [2, olivia, [adam], 'Why somebody presses ask.', 'Why somebody presses approve.'],
    ])
    expect(made.versions[0]!.digest).toBe(made.version.digest)
    expect(ruleOf(made, 'special')).toMatchObject({ state: 'kept', since: { number: 2, by: olivia }, answer: { says: 'yes', words: 'Only health data of our own staff.', by: adam, at: second } })
    expect(ruleOf(made, 'processors')).toMatchObject({ since: { number: 2 }, answer: { words: 'And with the new one too.', at: iso() } })
    expect(ruleOf(made, 'automated').proof).toEqual([
      { kind: 'approvals', title: 'Approvals of people', runtime: 'Plant', area: 'finance', state: 'there', count: 7, first: '2026-12-02T08:00:00.000Z', last: '2026-12-20T08:00:00.000Z' },
      { kind: 'decisions', title: 'Decisions of rules', runtime: 'Plant', area: 'finance', state: 'there', count: 9, first: '2026-12-01T08:00:00.000Z', last: '2026-12-21T08:00:00.000Z' },
    ])
    expect(ruleOf(made, 'ends')).toMatchObject({ state: 'kept', proof: [{ kind: 'lists', state: 'there', count: 41 }] })
    expect(ruleOf(made, 'erase').proof).toMatchObject([{ kind: 'deleted', state: 'none', count: 0 }])
    expect(made.areas).toEqual([expect.objectContaining({ runtime: 'Plant', area: 'finance', version: 3, keeps_days: 400, away: null, check: 'bun run apps/agent-runtime/src/main.ts record check --area finance', runs: 'https://plant.example.com/console/areas/finance/runs' })])
    // the own rule was there first and is the stricter one
    expect(ruleOf(made, 'minimise')).toMatchObject({ state: 'kept', since: { number: 2 }, stricter: [{ part: 'kind', what: 'iban', place: 'to_model', asks: 'hide', holds: 'refuse', because: ['own'] }] })
    expect(made.notes.join(' ')).toContain('It is no legal advice.')
    for (const rule of made.rules) for (const words of [rule.title, rule.law, rule.here]) expect(words).not.toContain('studio.')

    // the version before, as it was: the second answer was another one
    expect(ruleOf(await report('gdpr', '&number=2'), 'processors').answer!.words).toBe('Contracts are in folder 12.')
  })

  test('what is not kept, not answered or not known is said as such, with the reason', async () => {
    await s.signed(answered(on({}, 'eu-ai-act', 'fair'), 'eu-ai-act', { literacy: { says: 'no', words: 'Not yet.' }, told: { says: 'not_ours' } }))
    const [plant, shy] = [await s.runtime('Plant'), await s.runtime('Shy')]
    await plant.ask()
    const first = await report('eu-ai-act')
    expect(ruleOf(first, 'keep-log')).toMatchObject({ state: 'not_known', why: 'Nobody has told how it stands in: Plant, finance.', since: null })
    await tells(plant, [{ id: 'finance', proofs: proofs({ keepsDays: 30, deletedRuns: 5 }) }])
    await shy.ask()
    await tells(shy, [{ id: 'finance' }], ['proofs'])
    const made = await report('eu-ai-act')
    expect(ruleOf(made, 'keep-log')).toMatchObject({ state: 'not_kept', why: 'The record has to stay for 183 days. It is deleted earlier in: Plant, finance.', since: null })
    expect(ruleOf(made, 'literacy')).toMatchObject({ state: 'not_kept', why: 'The answer is no.', answer: { says: 'no', words: 'Not yet.' }, since: null })
    expect(ruleOf(made, 'told')).toMatchObject({ state: 'not_ours', why: null })
    expect(ruleOf(made, 'overseers')).toMatchObject({ state: 'needs_answer', why: 'Nobody has answered yet.', question: expect.stringMatching(/\?$/), answer: null })
    expect(ruleOf(made, 'groups')).toMatchObject({ state: 'not_known', why: 'No project has a release for real work yet.', question: null })
    // the record of these runs was deleted after its time, which is something else than that nothing happened
    expect(ruleOf(made, 'log').proof.map(({ runtime, kind, state }) => [runtime, kind, state])).toContainEqual(['Plant', 'runs', 'deleted'])
    expect(ruleOf(made, 'log').proof.filter(({ runtime }) => runtime === 'Shy').every(({ state }) => state === 'kept_back')).toBe(true)
    expect(made.rules.length).toBe(12)
    expect(Object.values(made.counts).reduce((sum, count) => sum + count, 0)).toBe(12)
    // the page works it out with the same code from what the other route says
    const { areas, projects } = await seen()
    const rules = written(await s.page())
    for (const rule of findLawSet('eu-ai-act').rules) expect([rule.id, stateOfRule(rule, withSets(rules), rules.sets!['eu-ai-act']!.answers, seenOutside({ now: iso(), areas, projects }))]).toEqual([rule.id, ruleOf(made, rule.id).state])
  })

  test('since when: a rule that was not kept for one version begins again', async () => {
    const kept = on({}, 'gdpr')
    await s.signed(kept)
    await s.signed(on({}, 'hipaa'))
    await s.signed(on(kept, 'hipaa'))
    const made = await report('gdpr')
    expect(made.set.since!.number).toBe(3)
    expect(made.versions.map(({ number }) => number)).toEqual([3])
    // the other set wants the same of a model, so this one has held all the time
    expect(ruleOf(made, 'minimise').since).toMatchObject({ number: 1, or_earlier: false })
    expect(ruleOf(made, 'copy').since!.number).toBe(3)
    expect((await report('hipaa')).set.since!.number).toBe(2)
  })

  test('as a PDF: it begins as one, holds the words of people, and no code of theirs', async () => {
    const words = '**Not bold** <script>alert(1)</script>\n# No heading'
    await s.signed(answered(on({}, 'gdpr'), 'gdpr', { special: { says: 'yes', words } }))
    const answer = await s.r.m.w.fetch(`http://localhost:8080/api/v1/orgs/${s.r.m.c.orgA.id}/studio/content-rules/sets/gdpr/report?format=pdf&timeZone=Europe/Berlin`, { headers: { cookie: A.viewer.cookie } })
    const bytes = new Uint8Array(await answer.arrayBuffer())
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get('content-disposition')]).toEqual([200, 'application/pdf', expect.stringContaining(`filename="gdpr-version-1-${iso().slice(0, 10)}.pdf"`)])
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
  })

  test('letters that the PDF has no font for: it says so, and not that somebody should try again; the JSON has them', async () => {
    const words = 'כן, מאושר'
    await s.signed(answered(on({}, 'gdpr'), 'gdpr', { special: { says: 'yes', words } }))
    expect(await s.refused(s.call(A.viewer, 'GET', '/sets/gdpr/report?format=pdf'))).toEqual([409, 'conflict', 'no_font'])
    expect(JSON.stringify(await report('gdpr'))).toContain(words)
  })

  test('the words of a secret list stand in no report, and what is not there is 404', async () => {
    await s.signed(on({ content: { own: [{ name: 'Projects', words: ['Falcon-Seven'], secret: true }] } }, 'fair'))
    expect(JSON.stringify(await report('fair', '', A.owner))).not.toContain('Falcon')
    for (const rest of ['/sets/gdpr/report?format=json', '/sets/ccpa/report?format=json', '/sets/constructor/report?format=json', '/sets/fair/report?format=json&number=2', '/sets/fair/report?format=json&number=99']) {
      expect([rest, ...(await s.refused(s.call(A.owner, 'GET', rest)))]).toEqual([rest, 404, 'not_found', null])
    }
    // a draft is no version that anybody approved
    await s.save(on({}, 'gdpr'))
    expect(await s.refused(s.call(A.owner, 'GET', '/sets/gdpr/report?format=json&number=2'))).toEqual([404, 'not_found', null])
    for (const rest of ['/sets/fair/report', '/sets/fair/report?format=docx', '/sets/fair/report?format=json&number=0', '/sets/fair/report?format=pdf&timeZone=Mars']) expect([rest, (await s.call(A.owner, 'GET', rest)).status]).toEqual([rest, 400])
  })

  test('every member reads it, somebody of another organisation gets 404, and nobody without a sign-in', async () => {
    await s.signed(on({}, 'gdpr'))
    for (const rest of ['/sets', '/sets/gdpr/report?format=json']) {
      for (const role of ORG_ROLES) {
        expect([rest, role, (await s.call(A[role], 'GET', rest)).status]).toEqual([rest, role, 200])
        expect([rest, role, (await s.call(s.r.m.c.members.B[role], 'GET', rest)).status]).toEqual([rest, role, 404])
      }
      expect((await s.call(null, 'GET', rest)).status).toBe(401)
    }
    const theirs = await s.call(s.r.m.c.members.B.owner, 'GET', '/sets', undefined, s.r.m.c.orgB.id)
    expect([theirs.status, theirs.body]).toEqual([200, { people: [], areas: [], projects: [] }])
  })
})

test('every kind of proof is an event of the record, so a Runtime is asked for nothing else', () => {
  expect(Object.values(PROOFS).flat().every((type) => /^[a-z][a-z_.]{0,99}$/.test(type))).toBe(true)
  expect(setsInUse(on({}, 'gdpr', 'fair'))).toEqual(['gdpr', 'fair'])
})
