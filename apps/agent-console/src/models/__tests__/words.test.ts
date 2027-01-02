import { expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import { makeTexts } from '../../i18n/index.ts'
import type { Connection, Role } from '../draft.ts'
import { whereOf } from '../where.ts'
import { canText, numberIn, priceText, problemText, roleUse, secondsIn, valueNames, whenText } from '../words.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)

test('when a model steps in names the ones before it', () => {
  expect([0, 1, 2, 3, 9].map((index) => whenText(en, index, ['away', 'slow']))).toEqual(['First', '1 is away or too slow', '1 and 2 are away or too slow', '1 to 3 are away or too slow', '1 to 9 are away or too slow'])
  expect([1, 2].map((index) => whenText(en, index, ['away', 'slow', 'limit']))).toEqual(['1 is away, too slow or at its limit', '1 and 2 are away, too slow or at their limit'])
  expect([0, 1, 2, 4].map((index) => whenText(de, index, ['away', 'limit']))).toEqual(['Erstes', '1 ausgefallen oder am Limit ist', '1 und 2 ausgefallen oder am Limit sind', '1 bis 4 ausgefallen oder am Limit sind'])
})
test('how long an answer took', () => {
  expect([4, 940, 1100, 9_949, 14_400].map((ms) => secondsIn('en', ms))).toEqual(['0.1 s', '0.9 s', '1.1 s', '9.9 s', '14 s'])
  expect(secondsIn('de', 1100)).toBe('1,1 s')
  expect([numberIn('en', 0.25), numberIn('de', 0.25), numberIn('en', 1)]).toEqual(['0.25', '0,25', '1'])
})
test('where a model works', () => {
  const at = (kind: string, place: string) => whereOf(en, { kind, at: place } as Connection)
  expect([at('azure-openai', 'example.openai.azure.com'), at('amazon-bedrock', 'eu-central-1'), at('openai-compatible', '10.0.0.7:8000'), at('kind-of-later', 'x\u202Ey')]).toEqual(['Azure, example.openai.azure.com', 'Bedrock, eu-central-1', 'at 10.0.0.7:8000', 'x[U+202E]y'])
  expect(whereOf(en, undefined)).toBe('')
})
test('what went wrong in a test, and a problem that this page does not know in the words of the Runtime', () => {
  expect(problemText(en, { code: 'model_gone', message: 'x' })).toBe('The vendor has no such model.')
  for (const code of ['constructor', 'code_of_later']) expect(problemText(en, { code, message: 'It said <b>no</b>.' })).toBe('It said <b>no</b>.')
  expect(valueNames(en, ['temperature', 'top_p'])).toBe('Temperature and Top-p')
})
test('a test that fails without a key says nothing about one', () => {
  const said = (code: string, connection: Pick<Connection, 'signIn' | 'key'>) => problemText(en, { code, message: 'x' }, connection)
  const [byKey, byIdentity, withoutKey] = [{ signIn: 'key', key: 'kept' }, { signIn: 'machine', key: 'none' }, { signIn: 'client', key: 'missing' }] as const
  expect([said('not_allowed', byKey), said('not_allowed', byIdentity)]).toEqual(['The vendor refuses the key.', 'It is not allowed in.'])
  expect([said('not_set_up', withoutKey), said('not_set_up', byIdentity)]).toEqual(['The key of its connection is missing.', 'Its connection is not set up completely.'])
  expect(said('model_gone', byIdentity)).toBe('The vendor has no such model.')
})
test('what somebody may use there', () => {
  const said = (texts: typeof en, kind: string, signsInAs: string | null, good: number) => canText(texts, { kind, signsInAs, good })
  expect([said(en, 'azure-openai', 'agents-finance', 3), said(en, 'azure-openai', 'a', 1), said(en, 'google-vertex', 'x\u202Ey', 2), said(en, 'anthropic', null, 1), said(en, 'azure-openai', null, 2)]).toEqual([
    'The identity “agents-finance” may use 3 deployments.', 'The identity “a” may use 1 deployment.', 'The identity “x[U+202E]y” may use 2 models.', '1 model answers.', '2 deployments answer.',
  ])
  expect(said(de, 'azure-openai', 'agents-finance', 1)).toBe('Die Identität „agents-finance“ darf 1 Bereitstellung nutzen.')
})
test('what a role is for', () => {
  const use = (more: Partial<Role>, hasMainList = false) => roleUse(en, { role: 'main', agents: 0, writes: true, pictures: null, ...more } as Role, hasMainList)
  expect([use({}), use({ agents: 1 }), use({ agents: 6 }), use({ role: 'judge' }), use({ role: 'judge', agents: 2 }), use({ role: 'reserve' }), use({ role: 'reserve' }, true), use({ role: 'embedding', writes: false }), use({ role: 'search-sorting', writes: false }), use({ role: 'search-draft' })]).toEqual([
    'no agent uses it yet', 'used by 1 agent', 'used by 6 agents', 'judges answers in tests, and looks for subjects in texts', 'used by 2 agents', 'steps in for “main” when it is away', 'is not asked any more, because “main” has a list of its own', 'makes the numbers with which the search finds texts by their meaning',
    'reads what a search has found once more, and puts the best first', 'writes a possible answer before a search, for knowledge bases that want one',
  ])
  const pictures = { price: '0.04', quality: null, mostAtOnce: 4 }
  expect([use({ role: 'picture', writes: false, pictures }), use({ role: 'picture', writes: false, pictures, agents: 1 }), use({ role: 'picture', writes: false, agents: 2 })]).toEqual([
    'makes pictures for agents, and no agent asks for them yet', 'makes pictures for 1 agent', 'makes pictures for 2 agents',
  ])
  // a role with this name from before writes texts, as every other one
  expect(use({ role: 'picture', agents: 1 })).toBe('used by 1 agent')
})

test('a price says where it comes from and of which day it is, and nothing of it is rounded', () => {
  const price = { input: '2.50', output: '10', from: 'list' as const, changed: null }
  // 23:30 in the evening in UTC is the next day in Berlin
  const changed = { at: '2026-12-27T23:30:00.000Z', by: { id: 'p-1', name: 'Ada' } }
  const both = (one: Parameters<typeof priceText>[1]) => [en, de].map((texts) => priceText(texts, one, '2026-12-21', 'Europe/Berlin').replaceAll('\u00a0', ' '))
  expect(both(price)).toEqual(['USD 2.50 in, 10.00 out (list of 21 Dec 2026)', 'USD 2,50 Eingabe, 10,00 Ausgabe (Liste vom 21.12.2026)'])
  expect(both({ ...price, from: 'settings', changed })).toEqual(['USD 2.50 in, 10.00 out (changed by hand, 28 Dec 2026)', 'USD 2,50 Eingabe, 10,00 Ausgabe (von Hand geändert, 28.12.2026)'])
  expect(both({ ...price, from: 'settings' })).toEqual(['USD 2.50 in, 10.00 out (settings file)', 'USD 2,50 Eingabe, 10,00 Ausgabe (Einstellungsdatei)'])
  expect(both({ ...price, input: '0.0375', output: '123456789.123456789', from: 'new' })).toEqual(['USD 0.0375 in, 123,456,789.123456789 out (not saved yet)', 'USD 0,0375 Eingabe, 123.456.789,123456789 Ausgabe (noch nicht gespeichert)'])
  expect(both({ ...price, input: '0', output: '0.00' })).toEqual(['costs nothing (list of 21 Dec 2026)', 'kostet nichts (Liste vom 21.12.2026)'])
  expect(both({ ...price, input: '0' })[0]).toBe('USD 0.00 in, 10.00 out (list of 21 Dec 2026)')
  // a model of the search writes nothing: it is paid for what it reads, in tokens or in letters, or for each search
  const listed = (one: Partial<Parameters<typeof priceText>[1]>) => both({ ...price, input: '0', output: '0', ...one })
  expect(listed({ input: '0.13' })).toEqual(['USD 0.13 for a million tokens that it reads (list of 21 Dec 2026)', 'USD 0,13 für eine Million Tokens, die es liest (Liste vom 21.12.2026)'])
  expect(listed({ letters: '0.025' })[0]).toBe('USD 0.025 for a million letters that it reads (list of 21 Dec 2026)')
  expect(listed({ searches: '2' })).toEqual(['USD 2.00 for a thousand searches (list of 21 Dec 2026)', 'USD 2,00 für tausend Suchen (Liste vom 21.12.2026)'])
  expect(listed({ searches: '2', input: '0.05' })[0]).toBe('USD 2.00 for a thousand searches, USD 0.05 for a million tokens that it reads (list of 21 Dec 2026)')
  // no line ends between an amount and its words
  expect(priceText(de, price, '2026-12-21', 'Europe/Berlin')).toStartWith('USD\u00a02,50\u00a0Eingabe, 10,00\u00a0Ausgabe (')
})
