/** Why somebody is asked for a small one, on the page of an approval and in a conversation: what went out before for the same customer, without anybody's yes (#2215). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { AddedUp } from '../pages/AddedUp.tsx'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
const parts = { before: { sum: '998', count: 2, since: AT }, over: '500.00', currency: 'EUR', same: ['C-1042'] }

function read(language: Language, inParts: Approval['inParts']): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <AddedUp view={{ inParts }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('it says for whom, how many, since when, how much, and from where on a person is asked', () => {
  expect(read('en', parts)).toBe('Small ones are added up Since 5 Jan 2027, 2 others for C-1042 went out without a yes: EUR 998.00 together. With this one it is more than EUR 500.00.')
  expect(read('de', parts)).toBe('Kleine Beträge werden addiert Seit dem 5. Jan. 2027 ging für C-1042 schon 2-mal etwas ohne ein Ja hinaus, zusammen 998,00 EUR. Mit diesem ist es mehr als 500,00 EUR.')
  expect(read('en', { ...parts, before: { ...parts.before, sum: '499.00', count: 1 }, same: ['C-1042', 'Berlin'] })).toContain('one other for C-1042 and Berlin went out without a yes: EUR 499.00. With')
  expect(read('de', { ...parts, before: { ...parts.before, sum: '499.00', count: 1 } })).toContain('schon einmal etwas ohne ein Ja hinaus: 499,00 EUR. Mit')
})

test('what is no money has no currency, and it says so when this one alone is too much, or nobody can tell', () => {
  expect(read('en', { ...parts, currency: null, over: '20', before: { sum: '1019.5', count: 3, since: AT } })).toContain('1,019.5 together. With this one it is more than 20.')
  expect(read('en', { ...parts, before: { sum: '0', count: 0, since: null } })).toBe('Small ones are added up Nothing above EUR 500.00 goes out without a yes.')
  expect(read('de', { ...parts, before: null })).toContain('Niemand kann sagen, wozu dieser gehört')
})

test('nothing stands there when that is not why, and a name from outside cannot turn the text around', () => {
  expect(read('en', null)).toBe('')
  expect(read('en', { ...parts, same: ['C‮1042'] })).not.toContain('‮')
})
