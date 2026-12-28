import { expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import { makeTexts } from '../../i18n/index.ts'
import type { Connection, Role } from '../draft.ts'
import { numberIn, problemText, roleUse, secondsIn, valueNames, whenText, whereOf } from '../words.ts'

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
  const at = (kind: string, place: string) => whereOf(en, { name: 'x', kind, labels: [], at: place, mostTemperature: 2 } as Connection)
  expect([at('azure-openai', 'example.openai.azure.com'), at('amazon-bedrock', 'eu-central-1'), at('openai-compatible', '10.0.0.7:8000'), at('kind-of-later', 'x\u202Ey')]).toEqual(['Azure, example.openai.azure.com', 'Bedrock, eu-central-1', 'at 10.0.0.7:8000', 'x[U+202E]y'])
  expect(whereOf(en, undefined)).toBe('')
})
test('what went wrong in a test, and a problem that this page does not know in the words of the Runtime', () => {
  expect(problemText(en, { code: 'model_gone', message: 'x' })).toBe('The vendor has no such model.')
  for (const code of ['constructor', 'code_of_later']) expect(problemText(en, { code, message: 'It said <b>no</b>.' })).toBe('It said <b>no</b>.')
  expect(valueNames(en, ['temperature', 'top_p'])).toBe('Temperature and Top-p')
})
test('what a role is for', () => {
  const use = (more: Partial<Role>, hasMainList = false) => roleUse(en, { role: 'main', agents: 0, writes: true, ...more } as Role, hasMainList)
  expect([use({}), use({ agents: 1 }), use({ agents: 6 }), use({ role: 'judge' }), use({ role: 'judge', agents: 2 }), use({ role: 'reserve' }), use({ role: 'reserve' }, true), use({ role: 'embedding', writes: false })]).toEqual([
    'no agent uses it yet', 'used by 1 agent', 'used by 6 agents', 'judges answers in tests, and looks for subjects in texts', 'used by 2 agents', 'steps in for “main” when it is away', 'is not asked any more, because “main” has a list of its own', 'makes the numbers with which the search finds texts by their meaning',
  ])
})
