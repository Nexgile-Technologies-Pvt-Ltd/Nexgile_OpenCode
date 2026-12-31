/** The settings behind the card "Larger files by a link" (#2175). */
import { expect, test } from 'bun:test'
import { draftOf, emptyDraft, type LinkWay, missingIn, nameOfPlace, valueOf } from '../link-places.ts'

const WAYS: readonly LinkWay[] = [{ connection: 'plans', needsFolder: false }, { connection: 'office', needsFolder: true }]
const FULL = { title: 'SharePoint · Plans', connection: 'office', below: 'https://acme.example/sites/plans', looksItself: false }

test('what is missing: a name, a connection that is there, and the folder where the system has more than one drive', () => {
  expect(missingIn(FULL, WAYS)).toEqual([])
  expect(missingIn(emptyDraft(WAYS), WAYS)).toEqual(['title', 'connection'])
  expect(missingIn({ ...FULL, title: '  ', below: ' ' }, WAYS)).toEqual(['title', 'below'])
  expect(missingIn({ ...FULL, connection: 'plans', below: '' }, WAYS)).toEqual([])
  // somebody has taken the connection away meanwhile
  expect(missingIn({ ...FULL, connection: 'gone' }, WAYS)).toEqual(['connection'])
})

test('one connection is chosen already, and nobody guesses between two', () => {
  expect([emptyDraft(WAYS.slice(0, 1)).connection, emptyDraft(WAYS).connection, emptyDraft([]).connection]).toEqual(['plans', '', ''])
})

test('the setting holds what somebody has said, and what stands in the fields is the setting', () => {
  expect(valueOf({ title: ' Store ', connection: 'plans', below: '  ', looksItself: false })).toEqual({ title: 'Store', connection: 'plans' })
  expect(valueOf({ ...FULL, looksItself: true })).toEqual({ title: 'SharePoint · Plans', connection: 'office', below: 'https://acme.example/sites/plans', looksItself: true })
  const place = { place: 'sharepoint-plans', ...FULL }
  expect(valueOf(draftOf(place))).toEqual({ title: place.title, connection: place.connection, below: place.below })
  expect(draftOf({ ...place, below: null }).below).toBe('')
})

test('the name for programs is made from the one for people, and never is one that was there before', () => {
  const none = new Set<string>()
  expect([nameOfPlace('SharePoint · Plans', none), nameOfPlace('Größe & Maße', none), nameOfPlace('Éléphant', none), nameOfPlace('倉庫', none), nameOfPlace(' -- ', none)]).toEqual(['sharepoint-plans', 'grosse-masse', 'elephant', 'place', 'place'])
  expect(nameOfPlace('Plans', new Set(['plans', 'plans-2']))).toBe('plans-3')
  const long = nameOfPlace(`${'a'.repeat(39)} b`, none)
  expect(long).toBe('a'.repeat(39))
  expect(nameOfPlace('x'.repeat(200), none)).toMatch(/^x{40}$/)
})
