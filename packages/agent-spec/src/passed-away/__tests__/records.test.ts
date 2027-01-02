/** A system that says itself that its person has died, in its own way. */
import { expect, test } from 'bun:test'
import { deadRecords, diedIn, diedWords } from '../index.ts'
import type { Json } from '../../schema/values.ts'
import { checkIn } from '../../content-rules/judged/without.ts'
import { DIED_CHECK } from '../check.ts'

const fields = (value: unknown): string[] => deadRecords(value as never, { year: 2027 }).map(({ field }) => field)

test.each([
  [{ deceased: true }], [{ isDeceased: 'true' }], [{ is_deceased: 1 }], [{ Deceased__c: 'Yes' }], [{ date_of_death: '2026-12-03' }], [{ dateOfDeath: '2026-12-03' }], [{ deathDate: '2026-12-03' }], [{ deceasedDateTime: '2026-12-03T00:00:00Z' }], [{ deceased_at: '2026-12-03' }], [{ died_on: '2026-12-03' }],
  [{ verstorben: 'ja' }], [{ verstorbenAm: '03.12.2026' }], [{ Sterbedatum: '03.12.2026' }], [{ Todestag: '03.12.2026' }], [{ date_deces: '2026-12-03' }], [{ 'décédé': true }], [{ fechaDefuncion: '2026-12-03' }], [{ fecha_de_fallecimiento: '2026-12-03' }], [{ data_decesso: '2026-12-03' }], [{ overlijdensdatum: '2026-12-03' }], [{ data_obito: '2026-12-03' }], [{ data_zgonu: '2026-12-03' }],
  [{ status: 'deceased' }], [{ customer_status: 'Verstorben' }], [{ blockReason: 'Kunde verstorben' }], [{ tags: ['vip', 'Deceased'] }], [{ statut: 'décédé' }],
  [{ note: 'Customer has passed away on 3 December, see ticket 812.' }], [{ Bemerkung: 'Kunde verstorben, Tochter ruft an.' }],
])('it says so: %j', (one) => {
  expect(fields(one)).toEqual([Object.keys(one)[0]!])
})

test.each([
  [{ deceased: false }], [{ deceased: null }], [{ isDeceased: 'No' }], [{ date_of_death: '' }], [{ date_of_death: null }], [{ dateOfDeath: '0001-01-01T00:00:00' }], [{ verstorben: 'nein' }], [{ deceased: 0 }], [{ status: 'active' }], [{ status: 'not deceased' }], [{ status: 'dead lead' }],
  [{ deadline: '2026-12-03' }], [{ date: '2026-12-03' }], [{ dead_letter: true }], [{ deadStock: 12 }], [{ death_benefit: 20000 }], [{ note: 'The battery is dead.' }], [{ note: 'Haustier verstorben, Hund Bello ist tot.' }], [{ name: 'Karl Verstorben' }], [{ title: 'Status of the deceased estate' }], [{ diet: 'vegan' }], [{ type: 'estate' }], [{ gestorben_wurde: false }],
])('it does not: %j', (one) => {
  expect(fields(one)).toEqual([])
})

test('what somebody has written of somebody else is a letter, and no record of whoever wrote it', () => {
  const words = 'My husband died on 3 December. Please end the contract.'
  expect(fields({ from: 'anna@weber.test', description: words })).toEqual([])
  expect(fields({ requester: { email: 'anna@weber.test' }, notes: [words] })).toEqual([])
  expect(fields({ from: null, description: words })).toEqual(['description'])
  // what a system says stays so, whoever has written beside it
  expect(fields({ author: 'petra', deceased: true })).toEqual(['deceased'])
})

test('of a list only the records that say it, each with what stands beside it', () => {
  const answer: Json = { customers: [{ id: 'K-1', email: 'anna@weber.test' }, { id: 'K-2', email: 'karl@weber.test', person: { deceased: true, born: '1950-01-01' } }], total: 2 }
  expect(deadRecords(answer, { year: 2027 })).toEqual([{ field: 'deceased', about: { id: 'K-2', email: 'karl@weber.test', deceased: true, born: '1950-01-01' } }])
  expect(deadRecords([['deceased', true]], { year: 2027 })).toEqual([])
  expect(deadRecords('deceased', { year: 2027 })).toEqual([])
})

test('an answer with a hundred thousand rows holds nobody up', () => {
  const rows = Array.from({ length: 100_000 }, (_, at) => ({ id: at, name: `Customer ${at}`, note: 'My husband called, it was too late and the widow shop is closed.', status: 'active', city: 'Kiel' }))
  const began = performance.now()
  expect(deadRecords(rows, { year: 2027 })).toEqual([])
  expect(performance.now() - began).toBeLessThan(1_000)
})

test('whoever decides reads it in their language', () => {
  expect(diedIn('de', diedWords(null))).toContain('dass jemand verstorben ist')
  expect(diedIn('de', diedWords('date_of_death $&'))).toContain('(Feld „date_of_death $&“)')
  expect(diedIn('en', diedWords('deceased'))).toBe(diedWords('deceased'))
  expect(diedIn('de', 'something else')).toBe('something else')
  expect(checkIn('de', DIED_CHECK, diedWords(null))).toMatchObject({ name: 'Jemand ist verstorben', isOurs: true })
})
