/** SAF-8: the ready sets of rules for laws, and what an organisation holds when it has switched some of them on. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addRules, addsOf, asksPerson, changesOfRules, changesOfWritten, findLawSet, howItStands, isSameWritten, isLongEnough, isOlderEdition, keeps, LAW_SET_IDS, LAW_SETS, type LawSetId, NOTHING_SEEN, OrganizationRulesSchema, PROOF_IDS, proofIn, PROOFS, RuleExampleSchema, seenOutside, type SeenOutside, setsInUse, stateOfRule,
  stricterElsewhere, switchedOff, switchedOn, withSets, type WrittenRules, WrittenRulesSchema,
} from '../index.ts'

const ROOT = join(import.meta.dir, '../../../../..')
const on = (...ids: LawSetId[]): WrittenRules => ids.reduce<WrittenRules>((rules, id) => switchedOn(rules, findLawSet(id)), {})
const ruleOf = (set: LawSetId, id: string) => findLawSet(set).rules.find((rule) => rule.id === id)!

describe('each set', () => {
  test('there is one for each id, in the same order', () => {
    expect(LAW_SETS.map(({ id }) => id)).toEqual([...LAW_SET_IDS])
  })

  test.each([...LAW_SETS])('$id: every rule has a place in the law with its page, a proof that a Runtime knows, and a test that is there', ({ rules }) => {
    expect(new Set(rules.map(({ id }) => id)).size).toBe(rules.length)
    for (const { id, place, url, proof, test: { file, name } } of rules) {
      expect(id.length).toBeLessThanOrEqual(41)
      expect(id).toMatch(/^[a-z][a-z0-9-]*$/)
      expect(place).toMatch(/\d/)
      expect(url).toStartWith('https://')
      expect(proof.filter((one) => !PROOF_IDS.includes(one))).toEqual([])
      expect({ file, isThere: existsSync(join(ROOT, file)) }).toEqual({ file, isThere: true })
      expect({ file, name, isThere: readFileSync(join(ROOT, file), 'utf8').includes(`'${name}'`) }).toEqual({ file, name, isThere: true })
    }
  })

  test.each([...LAW_SETS])('$id: what it adds is something that an organisation may write, and its examples are examples', (set) => {
    expect(OrganizationRulesSchema.safeParse(addsOf(set)).error?.issues ?? []).toEqual([])
    for (const { held } of set.rules) {
      if (held.by !== 'texts') continue
      expect(changesOfRules({}, held.adds).length).toBeGreaterThan(0)
      expect(held.examples.length).toBeGreaterThanOrEqual(2)
      for (const example of held.examples) expect(RuleExampleSchema.safeParse(example).error?.issues ?? []).toEqual([])
    }
  })

  test('all of them together are something that an organisation may write too', () => {
    const all = on(...LAW_SET_IDS)
    expect(OrganizationRulesSchema.safeParse(withSets(all)).error?.issues ?? []).toEqual([])
    expect(WrittenRulesSchema.safeParse(all).error?.issues ?? []).toEqual([])
  })
})

describe('a set that is on', () => {
  const own: WrittenRules = { content: { places: { input: { name: 'hide' }, to_model: { name: 'refuse' } }, readable: ['Nordwind'] }, models: { names: ['m-*'] } }

  test('adds exactly what its rules say, and leaves the own rules as they are', () => {
    const rules = switchedOn(own, findLawSet('gdpr'))
    const { sets, ...others } = rules
    expect(others).toEqual(own)
    expect(Object.keys(sets!)).toEqual(['gdpr'])
    const came = changesOfRules(own, withSets(rules))
    const said = changesOfRules({}, addsOf(findLawSet('gdpr')))
    // the name on its way to a model is refused already, which is stricter
    expect(came.length).toBe(said.length - 1)
    expect(came.every(({ part, what, place }) => said.some((line) => line.part === part && line.what === what && line.place === place))).toBe(true)
    expect(withSets(rules).content?.places?.to_model?.name).toBe('refuse')
    expect(withSets(rules).content?.readable).toEqual(['Nordwind'])
    expect(withSets(rules).models).toEqual({ names: ['m-*'] })
  })

  test('switched off again leaves nothing behind, whatever else is on', () => {
    for (const id of LAW_SET_IDS) {
      expect(switchedOff(switchedOn(own, findLawSet(id)), id)).toEqual(own)
      const others = LAW_SET_IDS.filter((one) => one !== id)
      expect(switchedOff(on(...LAW_SET_IDS), id)).toEqual(on(...others))
    }
  })

  test('the order in which sets are switched on makes no difference', () => {
    const both = [on('gdpr', 'hipaa'), on('hipaa', 'gdpr')].map(withSets)
    expect(changesOfRules(both[0]!, both[1]!)).toEqual([])
    expect(setsInUse(on('hipaa', 'gdpr'))).toEqual(['gdpr', 'hipaa'])
  })

  test('two sets that want something different: the stricter holds, and it is said whose it is', () => {
    const rules = on('eu-ai-act', 'fair')
    const { held } = ruleOf('fair', 'sentences')
    if (held.by !== 'texts') throw new Error('it is about texts')
    // both refuse hate of the middle level, and only one of them notes the low one
    expect(stricterElsewhere(rules, 'fair', held.adds)).toEqual([])
    const strict: WrittenRules = { ...on('gdpr'), content: { places: { to_system: { passport: 'refuse' }, to_model: { name: 'ask' } } } }
    const leaves = ruleOf('gdpr', 'leaves').held
    const minimise = ruleOf('gdpr', 'minimise').held
    if (leaves.by !== 'texts' || minimise.by !== 'texts') throw new Error('they are about texts')
    expect(stricterElsewhere(strict, 'gdpr', leaves.adds)).toEqual([{ part: 'kind', what: 'passport', place: 'to_system', asks: 'ask', holds: 'refuse', because: ['own'] }])
    expect(stricterElsewhere(strict, 'gdpr', minimise.adds)).toEqual([{ part: 'kind', what: 'name', place: 'to_model', asks: 'hide', holds: 'ask', because: ['own'] }])
    const other: WrittenRules = { sets: { fair: { edition: 1, adds: { content: { harm: { places: { to_system: { hate: 'refuse' } } } } } }, 'eu-ai-act': on('eu-ai-act').sets!['eu-ai-act']! } }
    const watch = ruleOf('eu-ai-act', 'watch').held
    if (watch.by !== 'texts') throw new Error('it is about texts')
    expect(stricterElsewhere(other, 'eu-ai-act', watch.adds)).toEqual([{ part: 'harm', what: 'hate', place: 'to_system', level: 'low', asks: 'let_through', holds: 'refuse', because: ['fair'] }])
  })

  test('a newer edition of the program changes nothing by itself, and is seen', () => {
    const { adds: _, ...set } = on('gdpr').sets!.gdpr!
    const old: WrittenRules = { sets: { gdpr: { ...set, edition: 0, adds: { content: { places: { to_model: { name: 'hide' } } } } } } }
    expect(changesOfRules({}, withSets(old))).toHaveLength(1)
    expect(isOlderEdition('gdpr', old.sets!.gdpr!)).toBe(true)
    expect(isOlderEdition('gdpr', on('gdpr').sets!.gdpr!)).toBe(false)
    // an older one that adds the same, and one that a newer program has written
    expect(isOlderEdition('gdpr', { ...on('gdpr').sets!.gdpr!, edition: 0 })).toBe(false)
    expect(isOlderEdition('gdpr', { ...old.sets!.gdpr!, edition: findLawSet('gdpr').edition + 1 })).toBe(false)
    const answered = { ...old, sets: { gdpr: { ...old.sets!.gdpr!, answers: { special: { says: 'yes' as const } } } } }
    const renewed = switchedOn(answered, findLawSet('gdpr'))
    expect(renewed.sets!.gdpr!.answers).toEqual({ special: { says: 'yes' } })
    expect(withSets(renewed)).toEqual(withSets(on('gdpr')))
  })

  test('what else could stand there is refused', () => {
    const gdpr = on('gdpr').sets!.gdpr!
    const wrong = (sets: unknown) => WrittenRulesSchema.safeParse({ sets }).error?.issues.map(({ path }) => path.join('.')) ?? []
    expect(wrong({ gdpr })).toEqual([])
    expect(wrong({ gdpr: { ...gdpr, answers: { special: { says: 'maybe' } } } })).toEqual(['sets.gdpr.answers.special.says'])
    expect(wrong({ gdpr: { ...gdpr, answers: { special: { says: 'yes', words: 'x'.repeat(1_000) } } } })).toEqual([])
    expect(wrong({ gdpr: { ...gdpr, answers: { special: { says: 'yes', words: 'x'.repeat(1_001) } } } })).toEqual(['sets.gdpr.answers.special.words'])
    expect(wrong({ gdpr: { ...gdpr, lawyer: { name: 'Lena Fischer', on: '2026-12-29' } } })).toEqual([])
    expect(wrong({ gdpr: { ...gdpr, lawyer: { name: ' ', on: '29.12.2026' } } })).toEqual(['sets.gdpr.lawyer.name', 'sets.gdpr.lawyer.on'])
    expect(wrong({ gdpr: { ...gdpr, lawyer: { name: 'Lena\nFischer', on: '2026-12-29' } } })).toEqual(['sets.gdpr.lawyer.name'])
    expect(wrong({ 'made-up-act': gdpr })).toEqual(['sets'])
    expect(wrong({ gdpr: { ...gdpr, adds: { sets: {} } } })).toEqual(['sets.gdpr.adds'])
  })
})

describe('how it stands with a rule', () => {
  const state = (set: LawSetId, id: string, rules: WrittenRules, seen = NOTHING_SEEN) => stateOfRule(ruleOf(set, id), withSets(rules), rules.sets?.[set]?.answers, seen)

  test('about texts: kept when what it adds holds, or something stricter, whoever wrote it', () => {
    expect(state('gdpr', 'minimise', {})).toBe('not_kept')
    expect(state('gdpr', 'minimise', on('gdpr'))).toBe('kept')
    // the other law wants the same and more
    expect(state('gdpr', 'minimise', on('hipaa'))).toBe('kept')
    expect(state('hipaa', 'identifiers', on('gdpr'))).toBe('not_kept')
    expect(state('gdpr', 'leaves', { content: { places: { to_system: { passport: 'refuse', national_id: 'refuse', health_id: 'refuse', tax_id: 'refuse', us_ssn: 'refuse', driving_licence: 'refuse', secret: 'refuse' } } } })).toBe('kept')
  })

  test('a question that nobody has answered is never counted as kept', () => {
    for (const { id: set, rules } of LAW_SETS) {
      for (const { id, held } of rules) {
        if (held.by !== 'person') continue
        expect({ set, id, state: state(set, id, on(set)) }).toEqual({ set, id, state: 'needs_answer' })
        const answered = (says: 'yes' | 'no' | 'not_ours'): WrittenRules => ({ sets: { [set]: { ...on(set).sets![set]!, answers: { [id]: { says } } } } })
        expect([answered('yes'), answered('no'), answered('not_ours')].map((written) => state(set, id, written))).toEqual(['kept', 'not_kept', 'not_ours'])
      }
    }
    // a name that every object has is no answer
    expect(stateOfRule({ ...ruleOf('gdpr', 'special'), id: 'constructor' }, {}, {}, NOTHING_SEEN)).toBe('needs_answer')
  })

  test('the days of a record: an area that keeps it too short, or for ever, is named', () => {
    const areas = (...days: Array<number | null | undefined>): SeenOutside => ({ ...NOTHING_SEEN, areas: days.map((keepsDays, at) => ({ name: `area ${at + 1}`, keepsDays })) })
    const log = (seen: SeenOutside) => state('eu-ai-act', 'keep-log', on('eu-ai-act'), seen)
    expect([log(NOTHING_SEEN), log(areas(null)), log(areas(183)), log(areas(182)), log(areas(null, 30))]).toEqual(['not_known', 'kept', 'kept', 'not_kept', 'not_kept'])
    const ends = (seen: SeenOutside) => state('gdpr', 'ends', on('gdpr'), seen)
    expect([ends(NOTHING_SEEN), ends(areas(null)), ends(areas(3_650)), ends(areas(365, null))]).toEqual(['not_known', 'not_kept', 'kept', 'not_kept'])
    // one that has not said it is nobody's proof, and one that is wrong counts more than one that is silent
    expect([log(areas(183, undefined)), log(areas(undefined, 30))]).toEqual(['not_known', 'not_kept'])
    const why = (...days: Array<number | null | undefined>) => howItStands(ruleOf('eu-ai-act', 'keep-log'), {}, undefined, areas(...days))
    expect(why(400, 30, undefined, 90)).toEqual({ state: 'not_kept', why: 'too_short', where: ['area 2', 'area 4'] })
    expect(why(400, undefined)).toEqual({ state: 'not_known', why: 'area_not_told', where: ['area 2'] })
    expect(howItStands(ruleOf('gdpr', 'ends'), {}, undefined, areas(null, 30))).toEqual({ state: 'not_kept', why: 'for_ever', where: ['area 1'] })
    expect(howItStands(ruleOf('gdpr', 'ends'), {}, undefined, NOTHING_SEEN)).toEqual({ state: 'not_known', why: 'no_area', where: [] })
    const { held } = ruleOf('hipaa', 'six-years')
    if (held.by !== 'days') throw new Error('it is about days')
    expect([2_191, 2_192, null].map((keepsDays) => isLongEnough(held, { keepsDays }))).toEqual([false, true, true])
  })

  test('groups: kept when every project compares them and none was treated differently. Of a project without such a test only a person can say something', () => {
    type Groups = SeenOutside['projects'][number]['groups']
    const groups = (said: 'yes' | 'no' | 'not_ours' | null, ...projects: Groups[]) =>
      howItStands(ruleOf('fair', 'groups'), withSets(on('fair')), said === null ? undefined : { groups: { says: said } }, { ...NOTHING_SEEN, projects: projects.map((one, at) => ({ title: `Project ${at + 1}`, groups: one })) })
    expect(groups(null)).toEqual({ state: 'not_known', why: 'no_project', where: [] })
    expect(groups(null, 'alike', 'alike')).toEqual({ state: 'kept', why: null, where: [] })
    expect(groups(null, 'alike', 'not_compared')).toEqual({ state: 'needs_answer', why: 'not_compared', where: ['Project 2'] })
    expect(groups('yes', 'alike', 'not_compared')).toEqual({ state: 'kept', why: null, where: [] })
    expect(groups('no', 'alike', 'not_compared')).toEqual({ state: 'not_kept', why: 'said_no', where: ['Project 2'] })
    expect(groups('not_ours', 'not_compared').state).toBe('not_ours')
    // no word of a person makes a difference go away
    for (const said of [null, 'yes', 'no', 'not_ours'] as const) expect(groups(said, 'alike', 'different', 'not_compared')).toEqual({ state: 'not_kept', why: 'different', where: ['Project 2'] })
  })

  test('only what a person has to say, and what no test can, waits for a person', () => {
    const those = LAW_SETS.flatMap(({ id, rules }) => rules.filter(asksPerson).map((rule) => `${id} ${rule.held.by}`))
    expect([...new Set(those.map((one) => one.split(' ')[1]))].toSorted()).toEqual(['groups', 'person'])
    expect(LAW_SETS.flatMap(({ rules }) => rules.filter((rule) => !asksPerson(rule)).map(({ held }) => held.by)).toSorted().filter((by, at, all) => all.indexOf(by) === at)).toEqual(['days', 'fact', 'program', 'texts'])
  })

  test('what others have told, as the rules look at it', () => {
    const areas = [[null], [{ keepsDays: null }], [{ keepsDays: 365 }]].map(([proofs], at) => ({ runtime: { name: 'Kiel' }, area: `a${at + 1}`, proofs: proofs! }))
    const project = (alike: number, different: number, notKnown: number) => ({ title: `${alike}/${different}/${notKnown}`, alike, different, notKnown })
    expect(seenOutside({ now: '2026-12-30T10:00:00.000Z', areas, projects: [project(1, 0, 0), project(3, 1, 0), project(2, 0, 1), project(0, 0, 0), project(0, 0, 2)] })).toEqual({
      now: '2026-12-30T10:00:00.000Z',
      areas: [{ name: 'Kiel, a1', keepsDays: undefined }, { name: 'Kiel, a2', keepsDays: null }, { name: 'Kiel, a3', keepsDays: 365 }],
      projects: [{ title: '1/0/0', groups: 'alike' }, { title: '3/1/0', groups: 'different' }, { title: '2/0/1', groups: 'not_compared' }, { title: '0/0/0', groups: 'not_compared' }, { title: '0/0/2', groups: 'not_compared' }],
    })
  })

  test('a proof in the record: how many and from when to when, nothing yet, and what is gone because its time was over', () => {
    const [EARLY, LATE] = ['2026-03-01T08:00:00+02:00', '2026-03-01T07:00:00Z']
    const events = [{ type: 'approval.said', count: 2, first: LATE, last: LATE }, { type: 'content.checked', count: 7, first: LATE, last: '2026-12-01T00:00:00Z' }, { type: 'run.failed', count: 0, first: EARLY, last: LATE }]
    const record = (over: Partial<Parameters<typeof proofIn>[1]> = {}) => ({ events, deletedRuns: 0, list: null, ...over })
    expect(proofIn('texts', record())).toEqual({ state: 'there', count: 7, first: LATE, last: '2026-12-01T00:00:00Z' })
    const NONE = { state: 'none', count: 0, first: null, last: null } as const
    expect([proofIn('stops', record()), proofIn('stops', record({ deletedRuns: 1 })), proofIn('releases', record({ deletedRuns: 1 }))]).toEqual([NONE, { ...NONE, state: 'deleted' }, NONE])
    // more than one kind of entry can prove the same: the first of them all and the last of them all, whatever zone the clock says
    const [one, other] = PROOFS.stops
    expect(other).toBeDefined()
    expect(proofIn('stops', record({ events: [{ type: one, count: 1, first: LATE, last: LATE }, { type: other!, count: 4, first: EARLY, last: EARLY }] }))).toEqual({ state: 'there', count: 5, first: EARLY, last: LATE })
    expect([proofIn('lists', record({ deletedRuns: 5 })), proofIn('lists', record({ list: { number: 41, at: LATE } }))]).toEqual([NONE, { state: 'there', count: 41, first: null, last: LATE }])
  })

  test('what holds already without a set is seen before somebody switches it on', () => {
    const { held } = ruleOf('eu-ai-act', 'attacks')
    if (held.by !== 'texts') throw new Error('it is about texts')
    expect(keeps({}, held.adds)).toBe(false)
    expect(keeps(withSets(on('hipaa')), held.adds)).toBe(true)
    expect(keeps(addRules({ content: { marks: { speaks_to_model: 'note' } } }, held.adds), held.adds)).toBe(true)
  })
})

describe('the difference of two versions with sets', () => {
  const answered = (says: 'yes' | 'no', words?: string): WrittenRules => ({ sets: { gdpr: { ...on('gdpr').sets!.gdpr!, answers: { special: { says, ...(words !== undefined && { words }) } } } } })

  test('says first which set came or went, and then everything that holds differently by it', () => {
    const [first, ...others] = changesOfWritten({}, on('gdpr'))
    expect(first).toEqual({ part: 'set', what: 'gdpr', before: null, after: 'on' })
    expect(others).toEqual(changesOfRules({}, addsOf(findLawSet('gdpr'))))
    expect(changesOfWritten(on('gdpr'), {})[0]).toEqual({ part: 'set', what: 'gdpr', before: 'on', after: null })
  })

  test('names an answer, other words beside it, and a lawyer', () => {
    expect(changesOfWritten(on('gdpr'), answered('yes'))).toEqual([{ part: 'set_answer', what: 'gdpr/special', before: null, after: 'yes' }])
    expect(changesOfWritten(answered('yes'), answered('no', 'We asked our own lawyer.'))).toEqual([{ part: 'set_answer', what: 'gdpr/special', before: 'yes', after: 'no', fields: ['words'] }])
    expect(changesOfWritten(answered('yes', 'a'), answered('yes', 'b'))).toEqual([{ part: 'set_answer', what: 'gdpr/special', before: 'yes', after: 'yes', fields: ['words'] }])
    // a number of the organisation and the day of an answer are changes too: else a page would not save them, and nobody would approve them knowingly
    const with_ = (more: object): WrittenRules => ({ sets: { soc2: { edition: 1, adds: {}, answers: { 'session-hours': { says: 'yes', ...more } } } } })
    expect(changesOfWritten(with_({ value: 8 }), with_({ value: 6, on: '2026-12-01' }))).toEqual([{ part: 'set_value', what: 'soc2/session-hours', before: '8', after: '6' }, { part: 'set_day', what: 'soc2/session-hours', before: null, after: '2026-12-01' }])
    expect([isSameWritten(with_({ value: 8 }), with_({ value: 6 })), isSameWritten(with_({ on: '2026-12-01' }), with_({})), isSameWritten(with_({ value: 8 }), with_({ value: 8 }))]).toEqual([false, false, true])
    const checked: WrittenRules = { sets: { gdpr: { ...on('gdpr').sets!.gdpr!, lawyer: { name: 'Lena Fischer', on: '2026-12-29' } } } }
    expect(changesOfWritten(on('gdpr'), checked)).toEqual([{ part: 'set_lawyer', what: 'gdpr', before: null, after: 'Lena Fischer, 2026-12-29' }])
  })

  test('who wrote an answer and when is no difference: the server says it', () => {
    const by: WrittenRules = { sets: { gdpr: { ...on('gdpr').sets!.gdpr!, by: 'u1', at: '2026-12-29T10:00:00.000Z', answers: { special: { says: 'yes', words: ' ', by: 'u1', at: '2026-12-29T10:00:00.000Z' } } } } }
    expect(isSameWritten(answered('yes'), by)).toBe(true)
    expect(isSameWritten(answered('no'), by)).toBe(false)
  })
})
