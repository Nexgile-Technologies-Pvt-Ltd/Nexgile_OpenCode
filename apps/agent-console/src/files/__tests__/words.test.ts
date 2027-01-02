/** What the page says about files, in both languages. */
import { describe, expect, test } from 'bun:test'
import type { NoteCode, Unreadable } from '@nexgile/agent-runtime/documents'
import { textsOf } from '../../i18n/all.ts'
import type { Texts } from '../../i18n/index.ts'
import type { FileProblem } from '../sending.ts'
import { aboutFileOfCase, holdsText, noticedTexts, standingOf, whyText } from '../holds.ts'
import { problemOfCode } from '../sending.ts'
import { howFarText, limitsText, problemOfFile, wentOnText } from '../sending-words.ts'
import { iconOf, recognisedText } from '../words.ts'

const MB = 1024 * 1024
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const INVOICE = { types: ['application/pdf', 'image/*', EXCEL, 'application/vnd.ms-excel'], most: 25 * MB }
const [en, de] = [textsOf('en'), textsOf('de')]

test('what a field takes stands there as people say it, each kind once', () => {
  expect(limitsText(en, INVOICE, 1)).toBe('A PDF, a picture, or an Excel file · up to 25 MB')
  expect(limitsText(de, INVOICE, 30)).toBe('Ein PDF, ein Bild oder eine Excel-Datei · bis 25 MB · höchstens 30 Dateien')
  expect(limitsText(en, { types: null, most: 10_000_000 }, Infinity)).toBe('Any file that is no program · up to 10 MB')
  expect(limitsText(en, { types: ['application/x-made-up'], most: 1500 }, 1)).toBe('Application/x-made-up · up to 2 kB')
})

test('how far it is: in percent, and of a large one how much is there and how long it still takes', () => {
  const far = (texts: Texts, sent: number, secondsLeft: number | null = null, size = 96_000_000) => howFarText(texts, { size, sent, secondsLeft })
  expect([far(en, 262_144, 1, 512_000), far(de, 5_000, null, 10_000)].map((text) => text.replace('\u00a0', ' '))).toEqual(['51%', '50 %'])
  expect([far(en, 0), far(en, 68_400_000, 38), far(en, 68_400_000, 2), far(en, 1_000_000, 90), far(en, 1_000_000, 91), far(de, 95_900_000, 3600)]).toEqual([
    '0 of 96 MB', '68 of 96 MB · 40 s more', '68 of 96 MB · 5 s more', '1 of 96 MB · 90 s more', '1 of 96 MB · 2 min more', '95 von 96 MB · noch 60 min',
  ])
  // 102.7 MB stands beside its name, and as long as something is missing not all of it is there
  expect([far(de, 102_600_000, null, 102_663_934), far(en, 20_971_519, null, 20_971_520)]).toEqual(['102 von 103 MB', '20 of 21 MB'])
  expect([wentOnText(en, 41_943_040, false), wentOnText(de, 262_144, false)]).toEqual(['The line was away for a moment. It went on at 41 MB.', 'Die Verbindung war kurz weg. Es ging bei 262 kB weiter.'])
  expect([wentOnText(en, 94_371_840, true), wentOnText(de, 262_144, true)]).toEqual(['A part of it was here already. It went on at 94 MB.', 'Ein Teil davon war schon hier. Es ging bei 262 kB weiter.'])
})

describe('why a file is not taken', () => {
  test('names what to take instead', () => {
    expect(problemOfFile(en, { problem: 'kind', size: 5 }, INVOICE)).toBe('This kind of file is not taken. Take a PDF, a picture, or an Excel file.')
    expect(problemOfFile(de, { problem: 'kind', size: 5 }, { ...INVOICE, types: ['video/*'] })).toBe('Diese Art von Datei wird nicht angenommen. Nehmen Sie einen Film.')
    expect(problemOfFile(en, { problem: 'kind', size: 5 }, { types: null, most: 5 })).toBe('This file holds a program, and none is taken here.')
    expect(problemOfFile(en, { problem: 'too_large', size: 31_400_000 }, INVOICE)).toBe('This file has 31.4 MB. At most 25 MB are taken here.')
    expect(problemOfFile(de, { problem: 'too_large', size: 31_400_000 }, INVOICE)).toContain('31,4 MB')
    // as a link it would come: only then somebody hears of the other way
    const byLink = 'Hand in a link to it instead.'
    expect(problemOfFile(en, { problem: 'too_large', size: 412_000_000 }, { ...INVOICE, mostOfLink: Infinity })).toBe(`This file has 412.0 MB. At most 25 MB are taken here. ${byLink}`)
    expect(problemOfFile(en, { problem: 'too_large', size: 31_400_000 }, { ...INVOICE, mostOfLink: 25 * MB })).not.toContain(byLink)
    const linked = { place: 'Store · Plans', path: 'Hall 2/plans.pdf', stays: true }
    expect(problemOfFile(en, { problem: 'too_large', size: 412_000_000, linked }, { ...INVOICE, mostOfLink: 25 * MB })).toBe('This file has 412.0 MB. At most 25 MB are taken here.')
    expect(problemOfFile(en, { problem: 'too_large', size: 120e9, linked }, { ...INVOICE, mostOfLink: Infinity })).toBe('This file is larger than 100 GB. That is too much, also for a link.')
    const area = { types: null, most: 100 * 1024 * 1024, isOfArea: true, together: 500 * 1024 * 1024 }
    expect(problemOfFile(en, { problem: 'too_large', size: 412_000_000 }, area)).toBe('This file has 412.0 MB. This area takes up to 100 MB for a file.')
    expect(problemOfFile(en, { problem: 'together', size: 12_000_000 }, area)).toBe('With this file, all of them together have more than 500 MB, and that is the most that can come at once here.')
  })

  test('is a sentence of its own for every reason', () => {
    const all: FileProblem[] = ['empty', 'too_large', 'together', 'kind', 'two_kinds', 'unreadable', 'name', 'virus', 'changed', 'not_looked_at', 'not_taken', 'lost', 'used', 'gone', 'too_many', 'may_not', 'way', 'other']
    for (const texts of [en, de]) {
      const said = all.map((problem) => problemOfFile(texts, { problem, size: 5 }, { ...INVOICE, together: 50 * 1024 * 1024 }))
      expect(new Set(said).size).toBe(all.length)
      for (const text of said) expect(text).toMatch(/\.$/)
    }
  })

  test('comes from the code of the field when the Runtime says it', () => {
    expect(['file_unknown', 'file_not_whole', 'file_used', 'file_kind', 'file_too_large', 'files_too_large', 'file_new_one', 'constructor'].map(problemOfCode)).toEqual(['gone', 'lost', 'used', 'kind', 'too_large', 'together', 'other', 'other'])
  })
})

describe('a file of a case', () => {
  const [PDF, JPEG] = ['application/pdf', 'image/jpeg']
  const read = (pages: number, words: number, unsure = 0, unread = 0) => ({ pages, words, unsure, unread })
  const file = { type: JPEG, size: 177_221, read: null, recognised: null, hasPassword: false, state: 'ready' as const, hasPictures: true, madeBy: null, papersLeft: null }

  test('has something for a person to do, or was read, or neither is known', () => {
    expect([null, read(1, 55, 1), read(1, 55), read(0, 0, 0, 1), read(0, 0)].map((recognised) => standingOf({ recognised, read: null, state: 'ready' }))).toEqual([null, 'look', 'read', 'look', 'read'])
    expect(standingOf({ recognised: read(1, 55, 1), read: null, state: 'refused' })).toBeNull()
  })

  test.each([
    ['a photo with one word to check', JPEG, read(1, 55, 1), 'Text recognised, 98% sure · 1 word to check', 'Text erkannt, 98 % sicher · 1 Wort zu prüfen'],
    ['a photo that is sure', JPEG, read(1, 55), 'Text recognised', 'Text erkannt'],
    ['a scan', PDF, read(3, 400), 'Scan, 3 pages, text recognised', 'Scan, 3 Seiten, Text erkannt'],
    ['a scan of one page', PDF, read(1, 40), 'Scan, 1 page, text recognised', 'Scan, 1 Seite, Text erkannt'],
    ['a scan with a page that nobody could read', PDF, read(2, 1000, 1, 1), 'Scan, 3 pages, text recognised, 99% sure · 1 word to check · 1 page could not be read', 'Scan, 3 Seiten, Text erkannt, 99 % sicher · 1 Wort zu prüfen · 1 Seite konnte nicht gelesen werden'],
    ['handwriting', JPEG, read(0, 0, 0, 1), '1 page could not be read', '1 Seite konnte nicht gelesen werden'],
    ['a photo of nothing', JPEG, read(1, 0), 'No text stands on it', 'Es steht kein Text darauf'],
  ])('%s says what was read in it', (_, type, recognised, inEnglish, inGerman) => {
    expect([recognisedText(en, { type, recognised }), recognisedText(de, { type, recognised })?.replace(/\u00a0/g, ' ')]).toEqual([inEnglish, inGerman])
  })

  test('that nobody has read says what it is, and why nobody can', () => {
    expect(aboutFileOfCase(en, file)).toBe('Picture · 177 kB · no agent has read it yet')
    expect(aboutFileOfCase(en, { ...file, type: PDF })).toBe('PDF · 177 kB')
    expect(aboutFileOfCase(en, { ...file, type: PDF, hasPassword: true })).toBe('PDF · 177 kB · opens only with a password')
    expect(aboutFileOfCase(en, { ...file, hasPictures: false })).toBe('Picture · 177 kB')
    expect(aboutFileOfCase(en, { ...file, state: 'refused' })).toBe('Was refused. Nobody gets it.')
    // nobody has to be afraid of what our own step has made: it does not fit
    expect(aboutFileOfCase(en, { ...file, state: 'refused', madeBy: { agent: null, step: 'write', template: null, drawn: null } })).toBe('What came does not fit its shape, so it was not written.')
    expect(aboutFileOfCase(en, { ...file, state: 'waiting' })).toBe('Is being looked at')
    expect(aboutFileOfCase(en, { ...file, recognised: read(1, 55) })).toBe('Text recognised')
  })
})

describe('what an agent got of a file', () => {
  const XLSX = EXCEL
  const [PPTX, ZIP, PDF] = ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip', 'application/pdf']
  const holds = (all: Record<string, number>) => Object.entries(all).map(([what, count]) => ({ what, count }))
  const noticed = (all: Partial<Record<NoteCode, number>>) => Object.entries(all).map(([code, count]) => ({ code, count }))
  const file = { size: 48_000, recognised: null, hasPassword: false, state: 'ready' as const, hasPictures: false, madeBy: null, papersLeft: null }

  test.each([
    ['a workbook', XLSX, { why: null, holds: holds({ sheets: 4, rows: 212, formulas: 30 }), noticed: [] }, 'read', '4 sheets, 212 rows, formulas read as values', '4 Blätter, 212 Zeilen, Formeln als Werte gelesen'],
    ['a workbook without formulas', XLSX, { why: null, holds: holds({ sheets: 1, rows: 1, formulas: 0 }), noticed: noticed({ hidden_sheets: 1, comments: 3 }) }, 'read', '1 sheet, 1 row · 1 hidden sheet', '1 Blatt, 1 Zeile · 1 ausgeblendetes Blatt'],
    ['one that is too long', XLSX, { why: null, holds: holds({ sheets: 1, rows: 200_000 }), noticed: noticed({ cells_left_out: 1 }) }, 'look', '1 sheet, 200,000 rows · too long, cells are missing', '1 Blatt, 200.000 Zeilen · zu lang, es fehlen Zellen'],
    ['slides', PPTX, { why: null, holds: holds({ slides: 18, notes: 4 }), noticed: noticed({ pictures: 2 }) }, 'read', '18 slides, with notes · 2 pictures without a text', '18 Folien, mit Notizen · 2 Bilder ohne Text'],
    ['an email', 'message/rfc822', { why: null, holds: holds({ files: 2 }), noticed: noticed({ attachments_left_out: 2 }) }, 'look', '2 files inside · 2 files inside were not read', '2 Dateien darin · 2 Dateien darin wurden nicht gelesen'],
    ['one with a password', ZIP, { why: 'password', holds: [], noticed: [] }, 'look', 'ZIP file · 48 kB · opens only with a password', 'ZIP-Datei · 48 kB · öffnet sich nur mit einem Passwort'],
    ['an archive', ZIP, { why: null, holds: holds({ files: 7 }), noticed: noticed({ files_password: 1 }) }, 'look', '7 files inside · 1 file has a password', '7 Dateien darin · 1 Datei hat ein Passwort'],
    ['an archive of which all is read', ZIP, { why: null, holds: holds({ files: 1 }), noticed: noticed({ files_empty: 2 }) }, 'read', '1 file inside', '1 Datei darin'],
    ['an archive of kinds that nobody reads', ZIP, { why: null, holds: holds({ files: 3 }), noticed: noticed({ files_other: 3 }) }, 'look', '3 files inside · 3 files of a kind that is not read', '3 Dateien darin · 3 Dateien einer Art, die nicht gelesen wird'],
    ['an archive that wants out of its folder', ZIP, { why: 'archive_names', holds: [], noticed: [] }, 'look', 'ZIP file · 48 kB · a file in it wants to lie outside of its folder, so nobody opens it', 'ZIP-Datei · 48 kB · eine Datei darin will außerhalb ihres Ordners liegen, darum öffnet sie niemand'],
    ['one that holds nothing to count', 'text/plain', { why: null, holds: [], noticed: [] }, 'read', 'Text file · 48 kB', 'Textdatei · 48 kB'],
  ] as const)('%s', (_, type, read, standing, inEnglish, inGerman) => {
    const one = { ...file, type, read: read as Parameters<typeof aboutFileOfCase>[1]['read'] }
    expect([standingOf(one), aboutFileOfCase(en, one), aboutFileOfCase(de, one).replace(/\u00a0/g, ' ')]).toEqual([standing, inEnglish, inGerman])
  })

  test('a scan says what was recognised, and what is missing beside it', () => {
    const one = { ...file, type: PDF, hasPictures: true, recognised: { pages: 2, words: 40, unsure: 0, unread: 0 }, read: { why: null, holds: holds({ pages: 3 }), noticed: noticed({ hidden_text: 1 }) } }
    expect([standingOf(one), aboutFileOfCase(en, one)]).toEqual(['read', 'Scan, 2 pages, text recognised · 1 hidden text left out'])
  })

  test('the scan of a pile says how many documents lie in it, and with how many of them nothing was done yet', () => {
    const pile = { ...file, type: PDF, hasPictures: true, read: { why: null, holds: holds({ pages: 5, documents: 4 }), noticed: [] } }
    const both = (papersLeft: Array<{ from: number; to: number }> | null, more = {}) => [en, de].map((texts) => aboutFileOfCase(texts, { ...pile, papersLeft, ...more }))
    const two = [{ from: 2, to: 3 }, { from: 5, to: 5 }]
    expect(both(two)).toEqual(['5 pages, 4 documents, one behind the other · nothing was done yet with 2 of them', '5 Seiten, 4 Dokumente hintereinander · mit 2 davon ist noch nichts geschehen'])
    expect(both(two, { recognised: { pages: 5, words: 90, unsure: 0, unread: 0 } })[0]).toBe('4 documents, one behind the other · nothing was done yet with 2 of them · Scan, 5 pages, text recognised')
    // nothing was done with any of them so far, or something with each
    for (const none of [null, []]) expect(both(none)[0]).toBe('5 pages, 4 documents, one behind the other')
  })

  test('an archive says first how much is in it, and then what was recognised in its pictures', () => {
    const recognised = { pages: 3, words: 40, unsure: 1, unread: 0 }
    const one = { ...file, type: ZIP, hasPictures: true, hasPassword: true, recognised, read: { why: null, holds: holds({ files: 7 }), noticed: noticed({ files_password: 1 }) } }
    expect([standingOf(one), aboutFileOfCase(en, one)]).toEqual(['look', '7 files inside · Text in 3 pictures recognised, 97% sure · 1 word to check · 1 file has a password'])
    // all that is in it are photos: it says the same, and none of them is a page of the archive
    const photos = { ...one, hasPassword: false, read: { ...one.read, why: 'scan', noticed: [] } }
    expect([aboutFileOfCase(en, photos), aboutFileOfCase(de, photos)]).toEqual(['7 files inside · Text in 3 pictures recognised, 97% sure · 1 word to check', '7 Dateien darin · Text in 3 Bildern erkannt, 97\u00a0% sicher · 1 Wort zu prüfen'])
  })

  test('there is a word for everything that a reader can say, and none for what a later Runtime says', () => {
    const codes: Record<NoteCode, true> = {
      struck_text: true, open_changes: true, comments: true, form_answers: true, signatures: true, put_on_top: true, hidden_sheets: true, hidden_cells: true, hidden_slides: true, hidden_text: true, macros: true, encoding_guessed: true, cells_left_out: true,
      formulas_left_out: true, attachments_left_out: true, files_attached: true, pictures: true, charts: true, unseen: true, recognised: true, unsure_words: true,
      files_password: true, files_refused: true, files_damaged: true, files_left_out: true, files_other: true, files_empty: true, pages_missing: true,
    }
    const whys: Record<Unreadable | 'lost', true> = { password: true, scan: true, empty: true, damaged: true, old_word: true, old_office: true, other_kind: true, other_file: true, too_much: true, unclear: true, archive_size: true, archive_depth: true, archive_names: true, lost: true }
    for (const texts of [en, de]) {
      const all = (count: number) => noticedTexts(texts, Object.keys(codes).map((code) => ({ code, count })))
      expect([new Set(all(1)).size, new Set(all(2)).size]).toEqual([Object.keys(codes).length, Object.keys(codes).length])
      const other = whyText(texts, 'something new')
      for (const why of Object.keys(whys)) expect(whyText(texts, why)).not.toBe(other)
    }
    expect([noticedTexts(en, [{ code: 'something_new', count: 2 }]), holdsText(en, [{ what: 'something_new', count: 2 }])]).toEqual([[], ''])
  })
})

test('a picture, an archive and every other file have each their drawing', () => {
  expect(['image/png', 'image/heic', 'application/zip', 'application/pdf', 'message/rfc822', 'application/x-unknown', null].map(iconOf)).toEqual(['picture', 'picture', 'archive', 'file', 'file', 'file', 'file'])
})
