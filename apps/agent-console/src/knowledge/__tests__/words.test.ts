/** What the pages say about a knowledge base: how it stands, what a version changed, and who may do what. */
import { describe, expect, test } from 'bun:test'
import type { Unreadable } from '@nexgile/agent-runtime/documents'
import { type BaseRights, rightsOf } from '@nexgile/agent-runtime/knowledge-bases'
import { textsOf } from '../../i18n/all.ts'
import type { Adding } from '../adding.ts'
import { agentsOf, allowedIn, type Base, makerName, readerName, stateOf, whatChanged, whyUnreadable } from '../words.ts'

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

test('a version says what it changed: one document by its title, more by their numbers', () => {
  const said = (more: Partial<Parameters<typeof whatChanged>[1]>) => whatChanged(en, { what: 'change', backTo: null, added: 0, changed: 0, removed: 0, named: [], ...more })
  expect([
    said({ changed: 1, named: [{ name: 'a.pdf', what: 'changed', title: 'VPN on a new laptop' }] }), said({ added: 6, removed: 1, named: [{ name: 'a.pdf', what: 'added', title: 'One' }] }), said({}), said({ what: 'settings' }),
    said({ what: 'back', backTo: 4, removed: 2 }), said({ what: 'back', backTo: 4 }), said({ what: 'refused', backTo: 2, removed: 1, named: [{ name: 'a.pdf', what: 'removed', title: 'Prices' }] }),
  ] as string[]).toEqual([
    '“VPN on a new laptop” changed', '6 documents added, 1 document taken out', 'No document is different', 'How it is searched', 'Back to version 4: 2 documents taken out', 'Back to version 4', 'Refused, so again as version 2: “Prices” taken out',
  ])
})

test('a title from outside that hides signs is shown with them', () => {
  expect(whatChanged(en, { what: 'change', backTo: null, added: 1, changed: 0, removed: 0, named: [{ name: 'a.pdf', what: 'added', title: 'a\u202Efdp.exe' }] })).not.toContain('\u202E')
})

test('whoever made it has a name, also a key, a source, and somebody who is gone', () => {
  expect([{ kind: 'person', id: 'p1', name: 'Mia Member' }, { kind: 'person', id: 'p1', name: null }, { kind: 'access_key', id: 'nightly', name: null }, { kind: 'system', id: 'x', name: null }].map((one) => makerName(en, one as Base['madeBy']))).toEqual(['Mia Member', 'p1', 'the access key nightly', 'the Runtime by itself'])
  expect([readerName(en, 'role:board'), readerName(en, 'person:p1', [{ id: 'p1', name: 'Mia Member' }]), readerName(en, 'person:p2', [{ id: 'p1', name: 'Mia Member' }])]).toEqual(['board', 'Mia Member', 'A person whom nobody knows here any more (p2)'])
  expect(agentsOf(en, { users: [{ title: 'Refunds' }, { title: 'Goodwill' }, { title: 'Refunds' }] as Base['users'] })).toBe('Refunds, Goodwill')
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

describe('the table of who may do what', () => {
  const roles = ['administrator', 'approver', 'auditor', 'builder', 'operator', 'finance-head', 'clerk', 'editors', 'employee']
  const bases = roles.slice(0, 7).flatMap((owner) =>
    [[], ['editors'], ['administrator', 'clerk'], ['finance-head', 'builder']].flatMap((editors) => [[], ['clerk', 'employee'], ['administrator', 'auditor', 'editors']].flatMap((searchers) => [[], ['*'], ['refunds']].map((agents) => ({ owner, editors, searchers, agents })))),
  )

  test('says for every role what the Runtime decides, whatever the base names', () => {
    for (const one of bases) {
      const table = allowedIn(one)
      for (const role of roles) {
        const rights: BaseRights = rightsOf(one, { kind: 'person', roles: new Set([role]) })
        const lines = table.filter((line) => line.roles.includes(role) && line.who !== 'agents')
        const { see, ...may } = rights
        expect({ one, role, lines: lines.map((line) => line.may) }).toEqual({ one, role, lines: see ? [may] : [] })
      }
    }
  })

  test('says of agents only that some may search, and ends with everybody else', () => {
    const table = (agents: string[]) => allowedIn({ owner: 'finance-head', editors: [], searchers: [], agents }).map(({ who, roles: named }) => [who, ...named])
    expect(table([])).toEqual([['owner', 'finance-head'], ['administrator', 'administrator'], ['watchers', 'builder', 'operator', 'auditor'], ['others']])
    expect(table(['*'])[1]).toEqual(['everyAgent'])
    expect(table(['refunds', 'goodwill'])[1]).toEqual(['agents', 'refunds', 'goodwill'])
  })
})
