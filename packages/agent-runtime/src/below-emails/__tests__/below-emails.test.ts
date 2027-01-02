import { describe, expect, test } from 'bun:test'
import { parseContentPolicy } from '../../content-checks/index.ts'
import type { Json, RunScope } from '../../contracts/index.ts'
import { BelowEmails } from '../index.ts'

const [GERMAN, ENGLISH] = ['Example GmbH, Musterstadt, HRB 12345', 'Example GmbH, registered in Musterstadt, Germany, HRB 12345']
const SCOPE = { areaId: 'finance', caseId: 'c', runId: 'r', releaseDigest: 'd' } as RunScope
const of = (text: string, to: Json[] = [['eva@weber.test']], belowEmails: unknown = { text: { de: GERMAN, any: ENGLISH }, except: ['acme.com', 'eva@partner.example'] }, isOn = true) =>
  new BelowEmails({ isOn: () => isOn, policyOf: async () => parseContentPolicy({ belowEmails }) }).of(SCOPE, { text, to })
const DE = 'Guten Tag Frau Weber,\n\nIhre Lampe kommt morgen zwischen neun und zwölf Uhr. Bitte seien Sie zu Hause.\n\nMit freundlichen Grüßen'
const EN = 'Dear Ms Weber,\n\nyour lamp will come tomorrow between nine and twelve. Please be at home.\n\nKind regards'

describe('the language of the letter', () => {
  test('has the words, and where nobody can tell or there are none in it, those for all others', async () => {
    expect(await Promise.all([DE, EN, 'Dzień dobry, Pani lampa przyjedzie jutro między dziewiątą a dwunastą.', 'OK', ''].map((text) => of(text)))).toEqual([GERMAN, ENGLISH, ENGLISH, ENGLISH, ENGLISH])
  })
  test('is the one of our own text, and not of the letter that is quoted below it', async () => {
    const quoted = `${DE}\n\nOn 3 May 2027 at 10:00, Eva Weber <eva@weber.test> wrote:\n> ${EN.repeat(4).replaceAll('\n', '\n> ')}`
    expect(await of(quoted)).toBe(GERMAN)
  })
})

describe('who gets it', () => {
  test('only when everybody is left out, nothing stands there', async () => {
    const to = (...all: Json[]) => of(DE, all)
    expect(await to(['max@acme.com'], ['lea@sales.acme.com', 'EVA@partner.example'])).toBeNull()
    expect(await to('Max <max@acme.com>; eva+news@partner.example')).toBeNull()
    expect(await Promise.all([to(['max@acme.com', 'eva@weber.test']), to(['max@acme.com'], ['eva@weber.test']), to(['max@notacme.com']), to(['other@partner.example'])])).toEqual([GERMAN, GERMAN, GERMAN, GERMAN])
  })
  test('where only the system knows who it is, it can be a customer', async () => {
    expect(await of(DE, [])).toBe(GERMAN)
    expect(await of(DE, [[]])).toBe(GERMAN)
  })
})

test('nothing stands there without a rule, without the part, and where the text has it already', async () => {
  expect(await of(DE, undefined, null)).toBeNull()
  expect(await of(DE, undefined, undefined, false)).toBeNull()
  expect(await of(`${DE}\n\nExample GmbH\nMusterstadt · HRB 12345`)).toBeNull()
  // and the words in another language are not the same
  expect(await of(`${EN}\n\n${GERMAN}`)).toBe(ENGLISH)
})
