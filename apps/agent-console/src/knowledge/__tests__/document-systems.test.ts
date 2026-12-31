/** The places in document systems that a base reads by itself: what the table and the page of one say, and what somebody writes about one (KBS-8, #2001). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import {
  canBeChosen, changedPlace, newPlace, opens, pathText, type Place, placeText, standsText, systemsWithRights, whatText, whoText, whyClosed, writtenPlace, wrongPlace,
} from '../document-systems.ts'
import { groupName, nameOf, type Reading, type SystemSource, whyOfPage, whyOfReading } from '../sources.ts'
import { systemCalled, systemOfDocument } from '../systems.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const NOW = Date.parse('2026-12-29T09:40:00Z')
const ZONE = 'Europe/Berlin'
const SYSTEM: SystemSource['system'] = { connection: 'company', place: 'p1', placeKind: 'folder', names: ['IT Service', 'Documents', 'Guides'], url: null, rights: 'there' }
const reading = (more: Partial<Reading> = {}): Reading => ({ number: 3, state: 'done', begunAt: '2026-12-29T08:39:00Z', endedAt: '2026-12-29T08:40:00Z', restsUntil: null, why: null, aboutWhy: null, message: null, isCut: false, pages: { same: 806 }, marked: 0, change: null, ...more }) as Reading
const source = ({ system, ...more }: Omit<Partial<SystemSource>, 'system'> & { system?: Partial<SystemSource['system']> } = {}): SystemSource =>
  ({ id: 's1', kind: 'sharepoint', title: 'IT Service / Guides', repeats: '0 * * * *', website: null, system: { ...SYSTEM, ...system }, open: null, last: reading(), pausedAt: null, pausedBy: null, failures: 0, documents: 806, closed: [], ...more }) as SystemSource
const stands = (one: SystemSource) => [en, de].map((texts) => standsText(texts, one, NOW, ZONE))

test('each kind of place is said in words, in both languages', () => {
  const all: Array<[string, string, string[], string, string]> = [
    ['sharepoint', 'folder', ['IT Service', 'Documents', 'Guides'], 'Site “IT Service”, folder “Guides” and all below', 'Website „IT Service“, Ordner „Guides“ und alles darunter'],
    ['sharepoint', 'library', ['IT Service', 'Documents'], 'Site “IT Service”, library “Documents”', 'Website „IT Service“, Bibliothek „Documents“'],
    ['sharepoint', 'list', ['IT Service', 'Devices'], 'Site “IT Service”, list “Devices”', 'Website „IT Service“, Liste „Devices“'],
    ['sharepoint', 'pages', ['IT Service', 'Site Pages'], 'The pages of the site “IT Service”', 'Die Seiten der Website „IT Service“'],
    ['google_drive', 'drive', ['Laptops'], 'Shared drive “Laptops”', 'Geteilte Ablage „Laptops“'],
    ['google_drive', 'folder', ['Laptops', 'New', '2026'], 'Shared drive “Laptops”, folder “2026” and all below', 'Geteilte Ablage „Laptops“, Ordner „2026“ und alles darunter'],
    ['confluence', 'space', ['IT Help'], 'Space “IT Help”', 'Bereich „IT Help“'],
    ['confluence_data_center', 'page', ['IT Help', 'VPN'], 'Space “IT Help”, page “VPN” and all below', 'Bereich „IT Help“, Seite „VPN“ und alles darunter'],
    ['notion', 'page', ['Handbook'], 'Page “Handbook” and all below', 'Seite „Handbook“ und alles darunter'],
    ['notion', 'database', ['Handbook', 'Laptops'], 'Database “Laptops”', 'Datenbank „Laptops“'],
    // a kind that this page does not know yet, of a newer Runtime
    ['sharepoint', 'notebook', ['IT Service', 'Notes'], 'Site “IT Service”', 'Website „IT Service“'],
  ]
  for (const [kind, placeKind, names, inEnglish, inGerman] of all) {
    const one = source({ kind, system: { placeKind, names } })
    expect([kind, placeKind, whatText(en, one), whatText(de, one)]).toEqual([kind, placeKind, inEnglish, inGerman])
  }
  expect(pathText(['A', 'B\u202Eb'])).toBe('A / B[U+202E]b')
})

test('a value that looks like a place for another one is put in as it is', () => {
  expect(whatText(en, source({ system: { names: ['{{below}}', '{{top}}'] } }))).toBe('Site “{{below}}”, folder “{{top}}” and all below')
})

describe('how a source stands', () => {
  test('is a number when nothing is wrong, of files or of pages', () => {
    expect(stands(source())).toEqual([{ tone: 'good', text: '806 files', isWrong: false }, { tone: 'good', text: '806 Dateien', isWrong: false }])
    expect(stands(source({ documents: 12_345 })).map(({ text }) => text)).toEqual(['12,345 files', '12.345 Dateien'])
    expect(stands(source({ kind: 'confluence', documents: 1 })).map(({ text }) => text)).toEqual(['1 page', '1 Seite'])
  })
  test('names what could not be read, what nobody finds, and what does not fit', () => {
    const [english, german] = stands(source({ kind: 'confluence', documents: 25, last: reading({ state: 'in_part', pages: { same: 25, unreadable: 1 } }) }))
    expect([english, german]).toEqual([{ tone: 'info', text: '25 of 26 pages: 1 could not be read', isWrong: true }, { tone: 'info', text: '25 von 26 Seiten: 1 nicht lesbar', isWrong: true }])
    const [all] = stands(source({ closed: [{ why: 'no_right', message: '', count: 4 }, { why: 'nobody_named', message: '', count: 2 }], last: reading({ isCut: true, pages: { same: 800, unreadable: 3, broken: 1 } }) }))
    expect(all).toEqual({ tone: 'info', text: '806 of 810 files: 4 could not be read, nobody finds 6 of them for now, there are more than fit', isWrong: true })
    // what was not reached this time still has its document
    expect(stands(source({ documents: 10, last: reading({ pages: { same: 9, missing: 1 } }) }))[0]!.text).toBe('10 files: 1 not reached this time')
  })
  test('says that it is read, rests, is paused or could not be read', () => {
    const open = { ...reading({ state: 'open', endedAt: null, pages: null }), asked: 120, known: 806 }
    expect(stands(source({ open }))[0]).toEqual({ tone: 'info', text: 'Being read: 120 of 806 so far', isWrong: false })
    expect(stands(source({ open: { ...open, restsUntil: '2026-12-29T09:45:00Z' } })).map(({ text }) => text)).toEqual(['Rests until 29 December 2026 at 10:45', 'Pause bis 29. Dezember 2026 um 10:45'])
    expect(stands(source({ pausedAt: '2026-12-29T08:00:00Z', pausedBy: { id: 'olga', name: 'Olga' } }))[0]).toEqual({ tone: 'none', text: 'Paused by Olga', isWrong: false })
    expect(stands(source({ last: reading({ state: 'failed', why: 'refused' }) }))[0]).toEqual({ tone: 'bad', text: 'Not read today, 09:40', isWrong: true })
    expect(stands(source({ last: null, documents: 0 }))[0]).toEqual({ tone: 'none', text: 'Not read yet', isWrong: false })
  })
})

test('who may see it, and from which systems the rights come', () => {
  expect([whoText(en, source()), whoText(de, source({ kind: 'google_drive' })), whoText(en, source({ system: { rights: 'base' } }))]).toEqual(['As in SharePoint', 'Wie in Drive', 'Everybody who may search here'])
  const all = [source(), source({ kind: 'google_drive' }), source(), source({ kind: 'confluence' }), source({ kind: 'notion', system: { rights: 'base' } })]
  expect([systemsWithRights(en, all), systemsWithRights(de, all), systemsWithRights(en, all.slice(4)), systemsWithRights(en, all.slice(0, 1))]).toEqual(['SharePoint, Google Drive or Confluence', 'SharePoint, Google Drive oder Confluence', null, 'SharePoint'])
})

test('a document says by its name from which system it comes', () => {
  expect(['sharepoint:0123456789abcdef/01ABC', 'google_drive:1a2B', 'confluence:wiki.example.test/12', 'notion:12ab', 'https://help.example.test/a', 'sharepoint', 'toString:x', 'Guide.docx', ''].map(systemOfDocument)).toEqual(['sharepoint', 'google_drive', 'confluence', 'notion', null, null, null, null, null])
  expect(systemCalled('constructor')).toMatchObject({ title: 'constructor', letters: 'CO' })
})

test('why something went wrong is said in the words of a system, and not of a website', () => {
  const why = (more: Partial<Reading>) => [whyOfReading(en, reading(more), true), whyOfReading(de, reading(more), true)]
  expect(why({ why: 'no_answer', aboutWhy: 'unreachable' })).toEqual(['The system gave no good answer. It does not answer.', 'Das System hat keine brauchbare Antwort gegeben. Es antwortet nicht.'])
  expect(why({ why: 'refused', aboutWhy: 'credential_refused' })[0]).toBe('The system does not let the account of the connection in. The test of the connection says what is wrong. It does not take the secret, for example because it has ended.')
  expect(why({ why: 'connection', aboutWhy: 'held' })[0]).toEndWith('A person holds the connection back, so nothing leaves over it.')
  expect([whyOfPage(en, 'status', true), whyOfPage(en, 'status'), whyOfPage(en, 'blocked', true)!.startsWith('The system does not give it away now')]).toEqual(['The system answers with an error for this one, for example because somebody has locked it.', 'The site answers with an error.', true])
  expect([groupName(en, 'unreadable', true), groupName(en, 'unreadable'), groupName(de, 'new', true)]).toEqual(['Not read', 'No text in it', 'Neu'])
  expect(whyClosed(en, { why: 'only_anyone_link', message: 'x', count: 1 })).toStartWith('They are open only to whoever has a link.')
  expect(whyClosed(en, { why: 'tomorrow', message: 'Something new.', count: 1 })).toBe('Something new.')
  expect([nameOf(source()), nameOf({ title: 'help.example.test', website: { start: ['https://help.example.test/'] } as never })]).toEqual(['IT Service / Guides', 'https://help.example.test'])
})

describe('what somebody chooses', () => {
  const place = (more: Partial<Place>): Place => ({ id: 'p', kind: 'folder', name: 'Guides', url: null, access: 'read', ...more })
  test('a site is only looked into, a list is only chosen, and what the account may not read is neither', () => {
    const all = ['site', 'space', 'library', 'folder', 'drive', 'page', 'list', 'pages', 'database'].map((kind) => [kind, opens(place({ kind })), canBeChosen(place({ kind }))])
    expect(all).toEqual([['site', true, false], ['space', true, true], ['library', true, true], ['folder', true, true], ['drive', true, true], ['page', true, true], ['list', false, true], ['pages', false, true], ['database', false, true]])
    expect([opens(place({ access: 'none' })), canBeChosen(place({ access: 'none' }))]).toEqual([false, false])
  })
  test('each place says what it is and how much is in it', () => {
    expect([placeText(en, place({})), placeText(en, place({ kind: 'list', holds: { count: 1, more: false } })), placeText(de, place({ kind: 'list', holds: { count: 5_000, more: true } })), placeText(en, place({ kind: 'pages', holds: { count: 12, more: false } })), placeText(en, place({ access: 'none', kind: 'site' }))]).toEqual([
      'Folder', 'List, 1 row', 'Liste, 5.000+ Zeilen', 'The pages of the site, 12 pages', 'Site, the account may not read it',
    ])
  })
  test('a new one begins with what is usual for its system', () => {
    expect(newPlace({ connection: 'company', system: 'sharepoint' })).toEqual({ connection: 'company', place: null, rights: 'there', title: '', repeats: '0 * * * *', atOnce: true })
    expect(newPlace({ connection: 'notes', system: 'notion' })).toEqual({ connection: 'notes', place: null, rights: 'base', title: '', repeats: '0 2 * * *', atOnce: true })
  })
  test('a place has to be chosen, and one that is there needs a name', () => {
    const one = newPlace({ connection: 'company', system: 'sharepoint' })
    expect(wrongPlace(one, { isNew: true })).toEqual({ place: 'bases.sources.place.none' })
    expect(wrongPlace({ ...writtenPlace(source()), title: ' ', repeats: '' }, { isNew: false })).toEqual({ title: 'bases.sources.wrong.title', repeats: 'bases.sources.wrong.time' })
    expect(wrongPlace(writtenPlace(source()), { isNew: false })).toEqual({})
  })
  test('only what is another one is sent', () => {
    const now = (more: object) => changedPlace(source(), { ...writtenPlace(source()), ...more })
    expect([now({}), now({ title: ' Guides ' }), now({ repeats: null }), now({ rights: 'base' }), now({ place: { id: 'p2', names: ['Other'] }, connection: 'new-app' }), now({ place: { id: 'p1', names: ['Renamed'] } })]).toEqual([
      null, { title: 'Guides' }, { repeats: null }, { system: { rights: 'base' } }, { system: { connection: 'new-app', place: 'p2' } }, null,
    ])
  })
})
