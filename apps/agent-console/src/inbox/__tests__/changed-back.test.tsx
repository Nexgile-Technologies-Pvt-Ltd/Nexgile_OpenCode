/** Why somebody is asked about what was done here before, on the page of an approval: somebody has put it right by hand since, and a yes changes that back (#2215). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { fieldsOf } from '@nexgile/agent-spec/values'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { ChangedBack } from '../pages/ChangedBack.tsx'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
type Back = NonNullable<Approval['putsBack']>
const back: Back = { at: '2026-12-03T10:00:00.000Z', about: 'value', fields: [{ field: 'limit', now: '5000.00', wanted: '10000.00' }], isTheirs: false, takenBack: null, saidNo: null, runId: 'run-7', inTurns: null }
const FIELDS = fieldsOf({
  type: 'object',
  properties: {
    limit: { type: 'string', title: 'Credit limit', format: 'decimal', currency: 'EUR' },
    address: { type: 'object', title: 'Address', properties: { street: { type: 'string', title: 'Street' } } },
  },
})

function markup(language: Language, more: Partial<Back> = {}, isOpen = true): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <ChangedBack area="finance" back={{ ...back, ...more }} isOpen={isOpen} fields={FIELDS} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...given: Parameters<typeof markup>) => markup(...given).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('it says when it was done, and sets what stands there now beside what would stand there', () => {
  const en = read('en')
  expect(en).toStartWith('Somebody has changed this since This was done here on 3 Dec 2026, 11:00, and it has been changed in the system since then. A yes changes it back.')
  expect(en).toContain('Credit limit There now: EUR 5,000.00 After a yes: EUR 10,000.00 Find out who changed it, and why.')
  const de = read('de')
  expect(de).toStartWith('Das hat seitdem jemand geändert Das wurde hier am 3. Dez. 2026, 11:00 schon ausgeführt, und seitdem wurde es im System geändert.')
  expect(de).toMatch(/Credit limit Jetzt: 5\.000,00\sEUR Nach der Zustimmung: 10\.000,00\sEUR Finden Sie heraus/u)
})

test('a field inside another has the name of the package, and a field with nothing in it says so', () => {
  const inside = read('en', { fields: [{ field: 'address.street', now: null, wanted: 'Hafenweg 4' }] })
  expect(inside).toContain('Street There now: nothing After a yes: Hafenweg 4')
  expect(read('en', { fields: [{ field: 'state', now: 'closed', wanted: null }] })).toContain('There now: closed After a yes: nothing')
})

test('on a list, and read with the access of a person, no value stands there', () => {
  expect(read('en', { fields: [] })).toContain('What had been done is not there any more.')
  const theirs = read('en', { fields: [], isTheirs: true })
  expect(theirs).toContain('was read with the access of a person')
  expect(theirs).not.toContain('is not there any more')
})

test('a person took it back here, or somebody has said no to the same before', () => {
  expect(read('en', { takenBack: { person: 'Mia', at: '2026-12-04T10:00:00.000Z' } as Back['takenBack'] })).toContain('and Mia took it back on 4 Dec 2026')
  expect(read('en', { takenBack: { person: null, at: '2026-12-04T10:00:00.000Z' } as Back['takenBack'] })).toContain('and somebody took it back on')
  const saidNo = markup('en', { saidNo: { approvalId: 'asks-3', at: '2026-12-04T10:00:00.000Z' } })
  expect(saidNo).toContain('said no, so that it stays as it is now.')
  expect(saidNo).toContain('/finance/inbox/asks-3')
})

test('whoever may not open the run sees no link, and once it is decided the advice goes', () => {
  expect(markup('en')).toContain('/finance/runs/run-7')
  expect(markup('en', { runId: null })).not.toContain('/runs/')
  expect(read('en', {}, false)).not.toContain('Find out who changed it')
})

describe('another one of ours sets it to something else', () => {
  const turn = { at: '2027-01-04T01:00:00.000Z', isSame: false, isAgreed: false, package: 'collections', kind: 'agent', id: 'limits', title: 'Collections helper', within: 'Late payers', isTalk: false, runId: 'run-9' } as const
  const inTurns: NonNullable<Back['inTurns']> = { times: 2, by: [{ ...turn, isAgreed: true }, { ...turn, at: '2027-01-03T01:00:00.000Z', isSame: true, package: 'refunds', kind: 'workflow', id: 'nightly', title: 'Nightly limits', within: null, runId: null }] }

  test('who it was, how often it goes to and fro, and everybody in order with their run', () => {
    const en = read('en', { inTurns })
    expect(en).toStartWith('Your agents set this differently The agent “Collections helper” in the workflow “Late payers” has set something else here on 4 Jan 2027, 02:00. In the last seven days it went to and fro 2 times.')
    expect(en).toContain('There now: EUR 5,000.00 After a yes: EUR 10,000.00 Who has set it, the newest first 4 Jan 2027, 02:00 : The agent “Collections helper” in the workflow “Late payers” ( collections ) , to something else, after somebody had said yes 3 Jan 2027, 02:00: The workflow “Nightly limits” ( refunds ) , to what is asked for here')
    expect(en).toContain('nobody is asked about this one again for 30 days')
    expect(en).not.toContain('Find out who changed it')
    const page = markup('en', { inTurns })
    expect(page).toContain('/finance/runs/run-9')
    // the run before stands in the list, and only there
    expect(page).not.toContain('/finance/runs/run-7')
    expect(read('de', { inTurns })).toStartWith('Ihre Agenten setzen das unterschiedlich Der Agent „Collections helper“ im Ablauf „Late payers“ hat hier am 4. Jan. 2027, 02:00 etwas anderes gesetzt. In den letzten sieben Tagen ging es 2-mal hin und her.')
  })

  test('the first time it does not speak of to and fro, and once it is decided the advice goes', () => {
    const first = read('en', { inTurns: { ...inTurns, times: 1 } }, false)
    expect(first).toContain('A yes sets it back to what stood there before.')
    expect(first).not.toMatch(/to and fro|30 days/)
    const talk = { ...turn, within: null, isTalk: true }
    expect(read('en', { inTurns: { times: 1, by: [talk] } })).toContain('The agent “Collections helper” in a conversation has set something else here')
    expect(read('de', { inTurns: { times: 1, by: [talk] } })).toContain('Der Agent „Collections helper“ in einem Gespräch hat hier')
  })

  test('the title of a package cannot turn the text around', () => {
    expect(read('en', { inTurns: { times: 2, by: [{ ...turn, title: 'Lim\u202eits' }] } })).not.toContain('\u202e')
  })
})

test('nothing from outside can turn the text around', () => {
  expect(read('en', { fields: [{ field: 'state', now: 'op\u202een', wanted: 'x' }], takenBack: { person: 'M\u202eia', at: AT } as Back['takenBack'] })).not.toContain('\u202e')
})
