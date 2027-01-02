/** The page "Rule sets" (CTL-6): what is typed becomes the rules that are sent and back again, two sets are compared by the same order as the platform joins them, and every rule has its words. */
import { describe, expect, test } from 'bun:test'
import {
  AI_PERMISSION_MODES, PACKAGE_HOSTS, PREVIEW_REACHES, READY_SET_RULES, RESOURCE_CLASS_NAMES, RULE_APPROVALS, RULE_DOORS, RULE_KINDS, RULE_PLACES, RULE_SET_LIMITS, SetRules,
  type OrganizationRules, type RuleKind, type RuleSet, type RuleSetList,
} from '@nexgile/platform-client'
import { BOTH } from '@nexgile/shared/managed-settings/match'
import en from '@nexgile/shared/i18n/locales/en.json'
import { joinRules, type HeldRules } from '@nexgile/shared/rule-sets'
import { PlatformApiError } from '@nexgile/platform-client'
import { changesOf, formOf, freeName, isTaken, kindsOf, looserThan, matches, problemsOf, readyLeft, READY_WORDS, ruleSetProblem, rulesOf, startOf, stricterOf, type SetForm } from '../model'
import { DOOR_WORDS, heldWords, KIND_WORDS, namesInWords, organizationWords, PERIOD_WORDS, placeName, PLACE_WORDS, setWords, type Words } from '../words'

const strings = en as Record<string, string>
/** The English words, and an error for a key that has none. */
const t: Words['t'] = (key, values = {}) => {
  const count = values.count as number | undefined
  const text = strings[count === undefined ? key : `${key}_${count === 1 ? 'one' : 'other'}`] ?? strings[key]
  if (text === undefined) throw new Error(`no words for ${key}`)
  return text.replaceAll(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (values[name] === undefined) throw new Error(`${key} has no value for ${name}`)
    return String(values[name])
  })
}
const words: Words = { t, locale: 'en', org: 'Acme' }

const EVERYTHING: SetRules = {
  models: { words: ['recommended', 'quick'], names: ['claude-*'] },
  mode: 'ask',
  approvals: ['push', 'web'],
  network: { packages: true, hosts: ['api.example.com', '*.example.org:8443'] },
  sources: ['tickets'],
  skills: [],
  plugins: ['house-*'],
  givenPlugins: ['house-style'],
  secrets: ['NPM_*'],
  threadsAtOnce: 4,
  threadsADay: 0,
  mergeWhenReady: false,
  sharing: 'workspace',
  size: 'medium',
}
const SAYS: OrganizationRules = { models: null, mode: 'guarded', network: { usual: 40, hosts: [] }, sources: null, threadsAtOnce: null, threadsADay: null, sharing: 'org', size: 'large' }
const set = (over: Partial<RuleSet> = {}): RuleSet => ({
  id: Bun.randomUUIDv7(), name: 'Strict', description: '', ready: null, rules: EVERYTHING, version: 3, places: { counts: {}, first: [] },
  createdBy: null, createdAt: '2026-12-31T10:00:00.000Z', updatedBy: null, updatedAt: '2026-12-31T10:00:00.000Z', ...over,
})
const listOf = (...items: RuleSet[]): RuleSetList => ({ items, organization: SAYS, limit: 200 })
const typed = (over: Partial<SetForm>, rules: SetRules = {}): SetForm => ({ ...formOf({ name: 'One', description: '', rules }), ...over })

describe('the form', () => {
  test('a set that is opened and saved without a change is the same, for every kind of rule', () => {
    expect(kindsOf(EVERYTHING)).toEqual([...RULE_KINDS])
    for (const rules of [EVERYTHING, {}, READY_SET_RULES.strict, READY_SET_RULES.trying]) {
      expect(rulesOf(formOf({ name: 'x', description: '', rules }))).toEqual(rules)
      expect(changesOf(formOf(set({ rules })), set({ rules }))).toBeNull()
      expect(SetRules.parse(rulesOf(formOf({ name: 'x', description: '', rules })))).toEqual(rules)
    }
  })

  test('only what was changed is sent; a rule of a newer platform stays', () => {
    const was = set({ rules: { ...EVERYTHING, weather: 'sunny' } as never })
    expect(changesOf({ ...formOf(was), name: ' Other ' }, was)).toEqual({ expectedVersion: 3, name: 'Other' })
    const { mode: _mode, ...rest } = EVERYTHING
    expect(changesOf({ ...formOf(was), mode: '' }, was)).toEqual({ expectedVersion: 3, rules: { ...rest, weather: 'sunny' } as never })
  })

  test('a list that is switched off says nothing, and what was typed is there again when it is on', () => {
    const form = formOf(set())
    const off = { ...form, lists: form.lists.filter((kind) => kind !== 'secrets') }
    expect(rulesOf(off)).not.toHaveProperty('secrets')
    expect(rulesOf({ ...off, lists: [...off.lists, 'secrets'] }).secrets).toEqual(['NPM_*'])
  })

  test('lines are trimmed, empty and double ones go, and an address is written small', () => {
    expect(rulesOf(typed({ lists: ['network', 'skills'], packages: false, names: { ...typed({}).names, network: ' API.example.com \n\napi.example.com\n', skills: 'a\r\n b \n' } }))).toEqual({
      network: { packages: false, hosts: ['api.example.com'] }, skills: ['a', 'b'],
    })
  })

  test('what is wrong is said at its field', () => {
    const list = listOf(set({ id: 'a', name: 'Strict' }))
    const wrong = (over: Partial<SetForm>, id?: string) => problemsOf(typed(over), list, id)
    expect(wrong({})).toEqual({})
    expect(Object.keys(wrong({ name: '  ' }))).toEqual(['name'])
    expect(wrong({ name: 'ſtrict ' }).name).toBeUndefined()
    expect(wrong({ name: ' STRICT ' }).name!.key).toEndWith('nameTaken')
    expect(wrong({ name: 'strict' }, 'a').name).toBeUndefined()
    for (const threadsAtOnce of ['-1', '1.5', 'four', '1001', '1e3']) expect(Object.keys(wrong({ threadsAtOnce }))).toEqual(['threadsAtOnce'])
    for (const threadsADay of ['', ' 0 ', '1000']) expect(wrong({ threadsADay })).toEqual({})
    const names = typed({}).names
    for (const network of ['https://example.com', 'example.com/a', 'localhost', '10.0.0.1:x', '*']) expect(wrong({ lists: ['network'], names: { ...names, network } }).network!.values).toEqual({ host: network })
    expect(wrong({ lists: ['skills'], names: { ...names, skills: Array.from({ length: RULE_SET_LIMITS.list + 1 }, (_, i) => `s${i}`).join('\n') } }).skills!.values).toEqual({ max: 100, n: '101' })
    // What is switched off is not looked at
    expect(wrong({ names: { ...names, network: 'https://' } })).toEqual({})
  })

  test('a new set starts from nothing, a ready one or a copy, with a name that is free', () => {
    const list = listOf(set({ id: 'a', name: 'Strict', ready: 'strict', description: 'For payments' }), set({ id: 'b', name: 'Strict 2' }))
    expect(startOf('', list, t)).toMatchObject({ name: '', lists: [] })
    expect(startOf('strict', list, t)).toMatchObject({ name: 'Strict 3', mode: 'ask' })
    expect(startOf('trying', list, t)).toMatchObject({ name: 'Trying things out', sharing: 'org' })
    expect([startOf('trying', list, t, true).sharing, startOf('strict', list, t, true).sharing]).toEqual(['', 'nobody'])
    expect(startOf('a', list, t)).toMatchObject({ name: 'Strict 3', description: 'For payments', mode: 'ask' })
    expect(startOf('gone', list, t).name).toBe('')
    expect([readyLeft(list), readyLeft(listOf())]).toEqual([['trying'], ['strict', 'trying']])
    const long = '😀'.repeat(RULE_SET_LIMITS.name / 2)
    expect(freeName(long, listOf(set({ name: long }))).length).toBeLessThanOrEqual(RULE_SET_LIMITS.name)
    expect([isTaken('strict', list), isTaken('strict', list, 'a')]).toEqual([true, false])
  })

  test('the search finds a set by its name, by what it is for, and by who has it', () => {
    const one = set({ description: 'Money', places: { counts: { repository: 1 }, first: [{ kind: 'repository', name: 'acme/pay' }] } })
    for (const text of ['', ' STR', 'money', 'acme/p']) expect(matches(one, text)).toBe(true)
    expect(matches(one, 'website')).toBe(false)
  })
})

describe('which of two is the stricter one', () => {
  const VALUES: { [K in RuleKind]: Array<NonNullable<SetRules[K]>> } = {
    models: [{ words: ['quick'], names: [] }, { words: ['quick', 'strong'], names: [] }, { words: ['quick', 'strong'], names: ['claude-*'] }],
    mode: [...AI_PERMISSION_MODES],
    approvals: [[...RULE_APPROVALS], ['push', 'web'], ['push']],
    network: [{ packages: false, hosts: [] }, { packages: false, hosts: ['a.example.com'] }, { packages: true, hosts: ['*.example.com'] }],
    sources: [[], ['tickets'], ['tick*']],
    skills: [[], ['review'], ['review', 'deploy']],
    plugins: [[], ['house-style'], ['house-*']],
    givenPlugins: [['house-style', 'ticket-helper'], ['ticket-helper']],
    secrets: [[], ['NPM_TOKEN'], ['NPM_*'], ['*']],
    threadsAtOnce: [0, 1, 1000],
    threadsADay: [0, 20],
    mergeWhenReady: [false],
    sharing: [...PREVIEW_REACHES],
    size: [...RESOURCE_CLASS_NAMES],
  }
  test.each([...RULE_KINDS])('%s: each value of the row is stricter than the next one, and than nothing', (kind) => {
    const says = (at: number): SetRules => (at < VALUES[kind].length ? { [kind]: VALUES[kind][at] } : {})
    for (let i = 0; i <= VALUES[kind].length; i++) {
      for (let j = 0; j <= VALUES[kind].length; j++) expect([i, j, stricterOf(kind, says(i), says(j))]).toEqual([i, j, i === j ? 'same' : i < j ? 'first' : 'second'])
    }
  })

  test('it says the same as the function that the platform and the runner join them with', () => {
    for (const kind of RULE_KINDS) {
      if (kind === 'models' || kind === 'network') continue // held in other words
      for (const a of VALUES[kind]) for (const b of VALUES[kind]) {
        const joined = joinRules([{ [kind]: a }, { [kind]: b }] as HeldRules[])[kind]
        const stricter = stricterOf(kind, { [kind]: a }, { [kind]: b })
        const bare = (value: unknown) => (Array.isArray(value) ? [...value].sort() : value)
        if (stricter !== 'each') expect(bare(joined)).toEqual(bare(stricter === 'second' ? b : a))
      }
    }
  })

  test('two that each allow something else', () => {
    expect(stricterOf('secrets', { secrets: ['A', 'B'] }, { secrets: ['B', 'C'] })).toBe('each')
    expect(stricterOf('network', { network: { packages: true, hosts: [] } }, { network: { packages: false, hosts: ['a.test'] } })).toBe('each')
    expect(stricterOf('approvals', { approvals: ['push'] }, { approvals: ['web'] })).toBe('each')
  })
})

test('a rule that is looser than the organisation is said to change nothing', () => {
  const says: OrganizationRules = { ...SAYS, models: ['claude-*'], sources: ['tickets'], threadsAtOnce: 3, network: { usual: 40, hosts: ['api.acme.test'] } }
  const looser: SetRules = { models: { words: [], names: ['gpt-6', 'claude-small'] }, mode: 'allow-all', sources: ['wiki'], threadsAtOnce: 4, sharing: 'public', size: 'gpu', network: { packages: true, hosts: ['api.acme.test', 'other.test', 'github.com'] } }
  expect(Object.fromEntries(RULE_KINDS.map((kind) => [kind, looserThan(says, kind, looser)]).filter(([, lost]) => lost !== null))).toEqual({
    models: ['gpt-6'], mode: [], network: ['other.test'], sources: ['wiki'], threadsAtOnce: [], sharing: [], size: [],
  })
  for (const rules of [READY_SET_RULES.strict, READY_SET_RULES.trying]) for (const kind of RULE_KINDS) expect(looserThan(SAYS, kind, rules)).toBeNull()
})

describe('the words', () => {
  test('every kind of rule, place, door, period and ready set has some, for what a set says, what the organisation says and what holds', () => {
    for (const kind of RULE_KINDS) {
      expect(t(KIND_WORDS[kind].name) + t(KIND_WORDS[kind].hint)).not.toBe('')
      expect(setWords(kind, EVERYTHING, words)).not.toBe('')
      expect(organizationWords(kind, SAYS, words)).not.toBe('')
      const held = { ...EVERYTHING, models: ['claude-5'], network: ['a.test'] }[kind]
      for (const value of [held, null]) for (const says of [SAYS, null]) for (const isOnly of [true, false]) {
        if (value === null && ['mode', 'sharing', 'size'].includes(kind)) continue // the organisation always says one
        expect([kind, value, heldWords(kind, value, says, isOnly, words)]).not.toEqual([kind, value, ''])
      }
    }
    // the registries of packages are one word, as the set says them
    expect(heldWords('network', [...PACKAGE_HOSTS], null, false, words)).toBe('Only packages and the Git host')
    expect(heldWords('network', [...PACKAGE_HOSTS, 'a.test'], null, false, words)).toBe('Only packages, a.test and the Git host')
    expect(heldWords('network', [PACKAGE_HOSTS[0], 'a.test'], null, false, words)).toBe(`Only ${PACKAGE_HOSTS[0]} and a.test and the Git host`)
    expect(heldWords('network', [], null, false, words)).toBe('Only the Git host')
    for (const place of RULE_PLACES) for (const count of [1, 2]) expect(t(PLACE_WORDS[place].one) + t(PLACE_WORDS[place].count, { count, number: count }) + t(PLACE_WORDS[place].named, { name: 'x' })).not.toBe('')
    for (const door of RULE_DOORS) expect(placeName({ kind: 'door', name: door }, words)).toBe(t(DOOR_WORDS[door]))
    for (const key of [...Object.values(PERIOD_WORDS), ...Object.values(READY_WORDS).flatMap(({ name, about }) => [name, about])]) expect(t(key)).not.toBe('')
  })

  test('a long list says its first ones and how many more, and a list that allows nothing says so', () => {
    expect(namesInWords(['a', 'b', 'c', 'd'], words, 3)).toBe('a, b, c, and d')
    expect(namesInWords(['a', 'b', 'c', 'd', 'e'], words, 3)).toBe('a, b, c, and 2 more')
    expect(namesInWords([`claude-*${BOTH}*-small`], words, 3)).toBe('claude-* that is also *-small')
    expect([setWords('secrets', { secrets: [] }, words), setWords('threadsADay', { threadsADay: 0 }, words)]).toEqual(['None', 'None'])
    expect(setWords('network', { network: { packages: false, hosts: [] } }, words)).toBe('Only the Git host')
    expect(setWords('network', READY_SET_RULES.strict, words)).toBe('Only packages and the Git host')
  })
})

test('each refusal of the platform has its words', () => {
  const problem = (status: number, code: string, details: Record<string, unknown> = {}) => ruleSetProblem(new PlatformApiError({ status, code, message: 'x', details } as never))
  expect(problem(409, 'conflict', { reason: 'version_conflict', currentVersion: 4 })).toMatchObject({ isConflict: true })
  expect(problem(409, 'conflict', { reason: 'name_taken' })).toMatchObject({ isName: true })
  expect(problem(404, 'not_found', { reason: 'place_not_found' })).toMatchObject({ gone: true })
  expect(problem(404, 'not_found', { reason: 'place_gone' })).toMatchObject({ gone: true })
  expect(problem(403, 'forbidden', { reason: 'right_missing', rights: ['organisation.change'] }).key).toBe('web.settings.ruleSets.problem.opensSystems')
  expect(problem(403, 'forbidden', { reason: 'right_missing', rights: ['organisation.change', 'secrets.manage'] }).key).toBe('web.settings.ruleSets.problem.opensAccounts')
  for (const found of [problem(404, 'not_found'), problem(403, 'feature_disabled'), problem(422, 'limit_reached'), problem(409, 'conflict', { reason: 'version_conflict' })]) expect(t(found.key, found.values)).not.toBe('')
})
