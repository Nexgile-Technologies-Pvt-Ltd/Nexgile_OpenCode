/** What the pages say about a knowledge base: how it stands, what a version changed, and who may do what. */
import { describe, expect, test } from 'bun:test'
import type { Unreadable } from '@nexgile/agent-runtime/documents'
import { textsOf } from '../../i18n/all.ts'
import type { Adding } from '../adding.ts'
import { agentsOf, allowedIn, type Base, fromText, makerName, rangesOf, readerName, recognisedIn, stateOf, whatChanged, whyUnreadable } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const base = (more: Partial<Base> = {}): Base => ({ state: 'ready', waiting: 0, unreadable: 0, latest: 3, users: [], ...more }) as Base

describe('how a knowledge base stands', () => {
  test('is one short sentence for each state, with its number', () => {
    expect([base(), base({ state: 'reads', waiting: 1 }), base({ state: 'reads', waiting: 1_200 }), base({ state: 'waits' }), base({ state: 'unreadable', unreadable: 2 }), base({ state: 'empty', latest: 0 })].map((one) => [stateOf(en, one).text, stateOf(de, one).text])).toEqual([
      ['Ready', 'Bereit'], ['Reads 1 document', 'Liest 1 Dokument'], ['Reads 1,200 documents', 'Liest 1.200 Dokumente'], ['Version 3 waits for its owner', 'Version 3 wartet auf die Freigabe'], ['2 files could not be read', '2 Dateien nicht lesbar'], ['Nothing in it yet', 'Noch leer'],
    ])
  })

  test('says first what this browser is still sending, without the files that nobody takes', () => {
    const sending = (count: Partial<Adding['count']>, files = 30, isOver = false) => ({ isOver, files: Array.from({ length: files }), count: { waits: 0, sends: 0, broken: 0, reads: 0, refused: 0, unreadable: 0, added: 0, ...count } }) as unknown as Adding
    const now = (adding: Adding) => stateOf(en, base({ state: 'empty' }), adding).text
    expect(now(sending({ waits: 18, sends: 2, broken: 1, refused: 2 }))).toBe('Sends 7 of 28')
    // all of them are there, so the Runtime says how it goes on
    expect(now(sending({ reads: 30 }))).toBe('Nothing in it yet')
    expect(now(sending({ added: 30 }, 30, true))).toBe('Nothing in it yet')
    expect(now(sending({ refused: 3 }, 3))).toBe('Nothing in it yet')
  })
})

test('where the documents of a base come from: its systems, the website, and what people have brought', () => {
  const said = (...from: string[]) => [en, de].map((texts) => fromText(texts, { from }))
  expect(said()).toEqual(['–', '–'])
  expect(said('uploads')).toEqual(['Uploads', 'Hochgeladen'])
  expect(said('website')).toEqual(['Website', 'Website'])
  expect(said('sharepoint', 'website')).toEqual(['SharePoint, website', 'SharePoint, Website'])
  expect(said('confluence', 'google_drive', 'uploads')).toEqual(['Confluence, Google Drive, uploads', 'Confluence, Google Drive und hochgeladen'])
  // a newer Runtime can know a system that this page does not
  expect(said('constructor')[0]).toContain('onstructor')
})

test('a version says what it changed: one document by its title, more by their numbers', () => {
  const said = (more: Partial<Parameters<typeof whatChanged>[1]>) => whatChanged(en, { what: 'change', backTo: null, added: 0, changed: 0, removed: 0, named: [], ...more })
  expect([
    said({ changed: 1, named: [{ name: 'a.pdf', what: 'changed', title: 'VPN on a new laptop' }] }), said({ added: 6, removed: 1, named: [{ name: 'a.pdf', what: 'added', title: 'One' }] }), said({}), said({ what: 'settings' }),
    said({ what: 'back', backTo: 4, removed: 2 }), said({ what: 'back', backTo: 4 }), said({ what: 'refused', backTo: 2, removed: 1, named: [{ name: 'a.pdf', what: 'removed', title: 'Prices' }] }),
  ] as string[]).toEqual([
    '“VPN on a new laptop” changed', '6 documents added, 1 document taken out', 'No document is different', 'How it is searched', 'Back to version 4: 2 documents taken out', 'Back to version 4', 'Refused, so again as version 2: “Prices” taken out',
  ])
})

test('older documents that were read again are told as that, with how many came out in other parts', () => {
  const said = (texts: typeof en, changed: number | null) => whatChanged(texts, { what: 'read_again', backTo: null, added: changed === null ? null : 0, changed, removed: changed === null ? null : 0, named: [] }) as string
  expect([1, 1_200, null].map((changed) => said(en, changed))).toEqual(['Older documents read again, 1 with other parts', 'Older documents read again, 1,200 with other parts', 'Older documents were read again'])
  expect(said(de, 3)).toBe('Ältere Dokumente noch einmal gelesen, 3 mit anderen Teilen')
})

test('whoever only searches in a base hears of no number, and still what a version is', () => {
  const said = (more: Partial<Parameters<typeof whatChanged>[1]>) => whatChanged(en, { what: 'change', backTo: null, added: null, changed: null, removed: null, named: [], ...more })
  expect([said({}), said({ what: 'back', backTo: 4 }), said({ what: 'refused', backTo: 2 }), said({ what: 'settings' })] as string[]).toEqual(['Documents came, changed or went', 'Back to version 4', 'Refused, so again as version 2', 'How it is searched'])
  expect([en, de].map((texts) => stateOf(texts, base({ state: 'reads' })).text) as string[]).toEqual(['Reads documents', 'Liest Dokumente'])
})

test('a title from outside that hides signs is shown with them', () => {
  expect(whatChanged(en, { what: 'change', backTo: null, added: 1, changed: 0, removed: 0, named: [{ name: 'a.pdf', what: 'added', title: 'a\u202Efdp.exe' }] })).not.toContain('\u202E')
})

test('whoever made it has a name, also a key, a source, and somebody who is gone', () => {
  expect([{ kind: 'person', id: 'p1', name: 'Mia Member' }, { kind: 'person', id: 'p1', name: null }, { kind: 'access_key', id: 'nightly', name: null }, { kind: 'system', id: 'x', name: null }].map((one) => makerName(en, one as Base['madeBy']))).toEqual(['Mia Member', 'p1', 'the access key nightly', 'the Runtime by itself'])
  expect([readerName(en, 'role:board'), readerName(en, 'person:p1', [{ id: 'p1', name: 'Mia Member' }]), readerName(en, 'person:p2', [{ id: 'p1', name: 'Mia Member' }])]).toEqual(['board', 'Mia Member', 'A person whom nobody knows here any more (p2)'])
  expect(agentsOf(en, { users: [{ title: 'Refunds' }, { title: 'Goodwill' }, { title: 'Refunds' }] as Base['users'] })).toBe('Refunds, Goodwill')
})

describe('packages whose workflows bring documents', () => {
  const settings = { owner: 'hr', editors: [], searchers: ['employee'], agents: ['refunds'], writers: ['closed-tickets'] }
  test('stand in a line of their own, and one that searches does not bring by that', () => {
    const named = (more: Partial<typeof settings>) => allowedIn({ ...settings, ...more }).flatMap(({ who, roles }) => (who === 'agents' || who === 'writers' ? [[who, ...roles]] : []))
    expect(named({})).toEqual([['agents', 'refunds'], ['writers', 'closed-tickets']])
    expect(named({ writers: [] })).toEqual([['agents', 'refunds']])
    expect(allowedIn({ ...settings, agents: ['*'], writers: [] }).some(({ who }) => who === 'writers')).toBe(false)
  })
  test('are no agents that search, and what they have brought has their name', () => {
    expect(agentsOf(en, { users: [{ title: 'Refunds' }, { title: 'Closed tickets', brings: true }] as Base['users'] })).toBe('Refunds')
    expect([en, de].map((texts) => fromText(texts, { from: ['uploads', 'workflows'] }))).toEqual(['Uploads, workflows', 'Hochgeladen, Abläufe'])
    const maker = (name: string | null) => [en, de].map((texts) => makerName(texts, { kind: 'system', id: 'workflow:closed-tickets/close-ticket', name }))
    expect(maker('Close a ticket')).toEqual(['the workflow “Close a ticket”', 'der Ablauf „Close a ticket“'])
    // no release has it any more
    expect(maker(null)).toEqual(['the workflow “close-ticket”', 'der Ablauf „close-ticket“'])
  })
  test('are allowed at the place that the sentences of the Runtime, of the command line and of a release name', async () => {
    const root = `${import.meta.dir}/../../../../..`
    const place = `under "${en.t('bases.tab.who')}", at "${en.t('bases.form.writers')}"`
    for (const file of ['packages/agent-runtime/src/knowledge-bases/from-runs.ts', 'packages/adk/src/cli/releases.ts']) expect({ file, isThere: (await Bun.file(`${root}/${file}`).text()).includes(place) }).toEqual({ file, isThere: true })
    for (const { t } of [en, de]) for (const word of [t('bases.tab.who'), t('bases.form.writers')]) expect(t('agents.release.bases.takesNothing.who')).toContain(word)
  })
})

test('each reason why a file could not be read says what somebody does about it', () => {
  const whys: Record<Unreadable | 'lost' | 'virus' | 'two_kinds' | 'changed' | 'not_looked_at' | 'not_taken', true> = {
    password: true, scan: true, empty: true, damaged: true, old_word: true, old_office: true, other_kind: true, other_file: true, too_much: true, unclear: true, archive_size: true, archive_depth: true, archive_names: true,
    lost: true, virus: true, two_kinds: true, changed: true, not_looked_at: true, not_taken: true,
  }
  for (const texts of [en, de]) {
    const unknown = whyUnreadable(texts, 'something new')
    for (const why of Object.keys(whys)) {
      const said = whyUnreadable(texts, why)
      expect({ why, said }).not.toEqual({ why, said: unknown })
      // a whole sentence, or two of them
      expect(said).toMatch(/^\p{Lu}.*\.$/u)
    }
  }
})

describe('what a program has recognised in a document', () => {
  const said = (texts: typeof en, more: Partial<NonNullable<Parameters<typeof recognisedIn>[1]['recognised']>>) => recognisedIn(texts, { recognised: { pages: 3, on: [1, 2, 3], words: 200, unsure: 0, certainty: 98.4, ...more } })
  test('names the pages, how sure the program was, and the words to check', () => {
    expect([said(en, {}), said(en, { pages: 1, on: [7], unsure: 1 }), said(de, { on: [1, 2, 3, 7], pages: 4, unsure: 12 })]).toEqual([
      'Text recognised on pages 1–3, 98% sure', 'Text recognised on page 7, 98% sure · 1 word to check', 'Text auf den Seiten 1–3, 7 erkannt, 98\u00A0% sicher · 12 Wörter zu prüfen',
    ])
    expect(recognisedIn(en, { recognised: null })).toBeNull()
  })
  test('counts them for a photo, an archive, and pages that stand far apart', () => {
    expect([said(en, { pages: 1, on: [] }), said(en, { pages: 12, on: Array.from({ length: 12 }, (_, at) => at * 2 + 1) })]).toEqual(['Text in 1 picture recognised, 98% sure', 'Text in 12 pictures recognised, 98% sure'])
  })
  test('never says a hundred while a word has to be looked at', () => {
    expect([said(en, { certainty: 100, unsure: 1 }), said(en, { certainty: 100 })]).toEqual(['Text recognised on pages 1–3, 99% sure · 1 word to check', 'Text recognised on pages 1–3, 100% sure'])
  })
  test('puts pages that follow each other together', () => {
    expect([rangesOf([]), rangesOf([4]), rangesOf([1, 2, 4, 5, 6, 9]), rangesOf(Array.from({ length: 1_000 }, (_, at) => at + 1))]).toEqual(['', '4', '1–2, 4–6, 9', '1–1000'])
  })
})
