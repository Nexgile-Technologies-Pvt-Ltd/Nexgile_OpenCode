/** The words of the page that proposes a model (BLD-2), where it stands in the address, and what a press on a model writes into the draft. */
import { expect, test } from 'bun:test'
import { CONDITIONS, LEVEL_REASONS, PICKED_AS, TASK_LEVELS, withModel } from '@nexgile/agent-spec/pick-model'
import { type PackageFiles, readPackage } from '@nexgile/agent-spec/files'
import { PlatformApiError, type StudioModelChoice } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { isInDraft, takeOf, yamlOf } from '../into'
import { modelPath, modelPlaceOf } from '../place'
import { AS, costWords, LEVEL_NAMES, LEVELS, mustWords, pickProblem, reasonWords, unsaidWords, whyOf } from '../words'

setupI18n()
const { t } = i18n
const NEEDS: StudioModelChoice['needs'] = {
  tools: 3, actions: 1, helpers: 0, looksUp: true, files: 2, pictures: 'must', readsTokens: 40_000, answerTokens: 4_096, language: 'de', beginsWithinMs: 2_000, labels: ['eu', 'on-site'], calls: 12, usual: { calls: 4, reads: 9_000, writes: 500 }, budget: { amount: '0.50', currency: 'EUR' },
}
const level = (...reasons: Array<[string, number]>) => ({ needs: NEEDS, level: { level: 'middle', byRules: 'middle', reasons: reasons.map(([reason, count]) => ({ reason, count })) } })

test('each word that comes from the rules has a sentence, and one that is newer than this page is left out', () => {
  const isWord = (words: string) => expect([words, words !== '' && !words.includes('studio.') && !words.includes('{{')]).toEqual([words, true])
  for (const reason of LEVEL_REASONS) for (const count of [1, 2_000]) isWord(reasonWords(t, level([reason, count])))
  for (const condition of CONDITIONS) {
    isWord(mustWords(t, condition, NEEDS))
    isWord(unsaidWords(t, [condition]))
  }
  for (const one of [...TASK_LEVELS.flatMap((name) => [LEVELS[name], LEVEL_NAMES[name]]), ...PICKED_AS.map((as) => AS[as])]) isWord(t(one))
  expect(reasonWords(t, level(['tools', 3], ['looks_up', 1], ['tomorrow', 1], ['language', 1], ['talks', 2_000]))).toBe('3 tools, looks things up, instructions in German, and must begin within 2 s.')
  expect(reasonWords(t, level(['tools', 1]))).toBe('1 tool.')
  expect(reasonWords(t, level(['tomorrow', 1]))).toBe('')
})

test('what must be so names its number', () => {
  expect((['reads', 'answers', 'labels'] as const).map((one) => mustWords(t, one, NEEDS))).toEqual(['Reads 40,000 tokens at once', 'Writes 4,096 tokens in one answer', 'Its connection has the label: eu and on-site'])
  expect(unsaidWords(t, ['tools', 'reads'])).toBe('can call tools and reads enough at once')
})

test('a cost says where it comes from', () => {
  expect(costWords(t, { costOf1000: { usd: 4.1, from: 'tests' }, priceFrom: 'list' })).toEqual({ cost: '$4.10', from: 'as in the tests' })
  expect(costWords(t, { costOf1000: { usd: 0.0042, from: 'prices' }, priceFrom: 'list' })).toEqual({ cost: '$0.0042', from: 'by a price list' })
  expect(costWords(t, { costOf1000: { usd: 12, from: 'prices' }, priceFrom: 'runtime' })).toEqual({ cost: '$12.00', from: 'by its price' })
  expect(costWords(t, { costOf1000: null, priceFrom: null })).toEqual({ cost: 'not known', from: null })
})

test('each reason of the service has a sentence of its own', () => {
  const refused = (status: number, code: string, reason?: string) => pickProblem(null, new PlatformApiError({ status, code, message: 'English words of the service', details: reason && { reason } } as ConstructorParameters<typeof PlatformApiError>[0]))
  const reasons = ['newer_version', 'unreadable', 'no_model', 'does_not_fit', 'asking', 'trying', 'no_tests', 'order_not_taken', 'runtime_silent', 'runtime_not_connected', 'runtime_too_old', 'too_many_orders', 'other_unit', 'area_unknown', 'area_not_for_tests']
  for (const reason of reasons) {
    const { key, isRefusal } = refused(409, 'conflict', reason)
    expect([reason, isRefusal, i18n.exists(key)]).toEqual([reason, true, true])
  }
  expect(refused(400, 'validation_failed', 'too_long').key).toBe('studio.pick.refused.tooLong')
  expect(refused(400, 'validation_failed').key).toBe('studio.pick.refused.fields')
  expect(refused(404, 'not_found').key).toBe('studio.pick.refused.gone')
  expect(refused(500, 'internal_error').isRefusal).toBeUndefined()
})

const RUNTIME = '0190f1b2-0000-7000-8000-000000000001'
test('the address names the agent and the area, and one that somebody typed is the one of the picture', () => {
  const at = { runtimeId: RUNTIME, area: 'try-out' }
  expect(modelPlaceOf(modelPath('acme-dev', RUNTIME, 'help-desk', at).split('?')[1]!)).toEqual({ agent: 'help-desk', at })
  expect(modelPlaceOf('?model=help-desk')).toEqual({ agent: 'help-desk', at: null })
  expect(modelPlaceOf(`?model=help-desk&runtime=${RUNTIME}&area=../x`)).toEqual({ agent: 'help-desk', at: null })
  for (const search of ['', '?workflow=a', '?model=', '?model=../a', '?model=A B', `?model=${'a'.repeat(101)}`]) expect([search, modelPlaceOf(search)]).toEqual([search, null])
})

const HEAD = 'id: letters\ntitle: Letters\ndescription: Reads letters.\nrole: You read letters.\ninstructions: Read it.\nmode: read\ntools: []\nbudget: { money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 5\noutput: { type: object, properties: { a: { type: boolean } }, required: [a] }\n'
const packageWith = (role: string, models: string) => {
  const files: PackageFiles = new Map(Object.entries({ 'agents/letters.yaml': `${HEAD}model: ${role}\n`, 'models.yaml': models }).map(([path, text]) => [path, new TextEncoder().encode(text)]))
  return { files, model: readPackage(files).package.model }
}
const choice = (roles: string[], reserve: string | null) => ({ picked: roles.map((role) => ({ role })), reserve: reserve === null ? null : { role: reserve, model: 'x', isApart: true } }) as unknown as StudioModelChoice
test('what the page shows is what the service writes: the role, its reserve, and a reserve that somebody has written stays', () => {
  const plain = packageWith('small', 'models:\n  small: {}\n')
  const kept = packageWith('main', 'models:\n  main: { reserve: spare }\n  spare: {}\n')
  const shown = (one: ReturnType<typeof packageWith>, all: StudioModelChoice, role: string) => {
    const take = takeOf(all, { role }, one.model)
    const changed = withModel(one.files, 'letters', take)!
    const after = readPackage(new Map([...one.files, ...changed.map(({ path, content }) => [path, new TextEncoder().encode(content)] as const)])).package.model
    expect(after.agents.letters!.model).toBe(take.role)
    expect(after.models!.models[role]!.reserve ?? null).toBe(take.reserve)
    expect(isInDraft(take, 'letters', one.model)).toBe(changed.length === 0)
    return take
  }
  expect(shown(plain, choice(['main', 'small'], 'large'), 'main')).toEqual({ role: 'main', reserve: 'large', isKept: false })
  // the one that would step in cannot step in for itself, and then it is the proposal
  expect(shown(plain, choice(['main', 'small', 'large'], 'large'), 'large')).toEqual({ role: 'large', reserve: 'main', isKept: false })
  expect(shown(plain, choice(['small'], null), 'small')).toEqual({ role: 'small', reserve: null, isKept: false })
  expect(shown(kept, choice(['main', 'small'], 'small'), 'main')).toEqual({ role: 'main', reserve: 'spare', isKept: true })
  expect(yamlOf('letters', { role: 'main', reserve: 'spare', isKept: true })).toBe('# agents/letters.yaml\nmodel: main\n\n# models.yaml\nmodels:\n  main:\n    reserve: spare')
  expect(yamlOf('letters', { role: 'main', reserve: null, isKept: false })).toBe('# agents/letters.yaml\nmodel: main')
})

test('tests that ran and were right with no model are not called "not run yet"', () => {
  const picked = (...rights: Array<number | null>) => rights.map((right) => ({ result: right === null ? null : { right, tests: 12 } })) as StudioModelChoice['picked']
  const says = (by: StudioModelChoice['by'], ...rights: Array<number | null>): string => t(whyOf({ by, picked: picked(...rights) }) ?? '', { right: 11, all: 12 })
  expect(says('level', null, null)).toStartWith('No test has run with these models yet.')
  expect(says('level', 0, null, 0)).toStartWith('The tests ran, and none of them was right with any of these models')
  expect(says('tests', 11, 0)).toStartWith('The tests decide: 11 of 12')
  expect(whyOf({ by: null, picked: [] })).toBeNull()
})
