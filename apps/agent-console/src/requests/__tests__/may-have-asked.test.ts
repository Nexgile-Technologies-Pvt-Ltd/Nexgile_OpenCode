import { expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import { askIn, pathToDeath, pathToNewFrom } from '../ask-paths.ts'
import { askName, groupOf } from '../may-have-asked.ts'

const ID = '0198a7c2-1f3e-7d44-9a10-5be2c7f0a311'
const said = (language: 'en' | 'de') => (key: string, values: Record<string, string> = {}) => (LOCALES[language] as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!)

test('a letter about a death is named by whoever wrote it, and never by whoever has died', () => {
  const name = (language: 'en' | 'de', ask: { asks: string; what: string | null; name: string | null }) => askName(said(language) as never, ask as never)
  expect(['en', 'de'].map((language) => name(language as 'en', { asks: 'died', what: null, name: 'Anna Muster' }))).toEqual(['A letter of Anna Muster', 'Ein Brief von Anna Muster'])
  expect(name('en', { asks: 'died', what: null, name: null })).toBe('A letter')
  // a name that turns the line around is shown with its sign
  expect(name('en', { asks: 'died', what: null, name: 'Anna\u202eretsuM' })).not.toContain('\u202e')
  expect(name('en', { asks: 'delete', what: 'delete', name: 'Rosa Beispiel' })).not.toContain('Rosa')
})

test('the address of the form names the letter, and nothing else is taken for one', () => {
  expect(pathToDeath('credit', ID)).toBe(`areas/credit/requests/said-no/new?ask=${ID}`)
  expect(pathToNewFrom('credit', ID)).toBe(`areas/credit/requests/new?ask=${ID}`)
  expect(askIn(new URLSearchParams(pathToDeath('credit', ID).split('?')[1]!))).toBe(ID)
  for (const ask of ['', '12', '../said-no', ID.toUpperCase(), `${ID}0`]) expect(askIn(new URLSearchParams({ ask }))).toBeNull()
  expect(askIn(new URLSearchParams())).toBeNull()
})

test('a letter that wants a person is named by whoever wrote it, and stands in a group of its own', () => {
  const ask = { asks: 'person', what: null, name: 'Anna Muster' }
  expect((['en', 'de'] as const).map((language) => askName(said(language) as never, ask as never))).toEqual(['A letter of Anna Muster', 'Ein Brief von Anna Muster'])
  expect(['person', 'died', 'delete', 'no_ads'].map((asks) => groupOf({ asks } as never))).toEqual(['person', 'died', 'may', 'may'])
})
