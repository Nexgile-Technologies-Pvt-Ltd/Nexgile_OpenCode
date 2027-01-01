/** JSY-1.2 (#1088): what tickets become: the first proposal in several languages, a mapping in another project, and the numbers. */
import { describe, expect, test } from 'bun:test'
import { TrackerMapping, type TrackerFieldRef, type TrackerNumbers } from '@nexgile/platform-client'
import { groupsOf, ticketKeyOf, ticketNameOf, UNGROUPED, type TicketCount } from './groups.ts'
import { count, droppedProposal, fieldsProposal, keptOf, noNumbers, outcomeOf, resolveMapping, statusProposal, typeProposal, type Found, type MappedTicket } from './mapping.ts'

const FOUND: Found = {
  types: [
    { id: '1', name: 'Epic', level: 'epic' },
    { id: '2', name: 'Anforderung', level: 'item' },
    { id: '3', name: 'Fehler', level: 'item' },
    { id: '4', name: 'Aufgabe', level: 'item' },
    { id: '5', name: 'Unteraufgabe', level: 'part' },
  ],
  statuses: [
    { id: '10', name: 'Offen', category: 'todo' },
    { id: '11', name: 'In Arbeit', category: 'doing' },
    { id: '12', name: 'Erledigt', category: 'done' },
    { id: '13', name: 'Verworfen', category: 'done' },
  ],
  resolutions: ['Fertig', 'Duplikat'],
  copied: [{ id: 'customfield_1', name: 'Akzeptanzkriterien', kind: 'text' }],
}
const targets = (m: ReturnType<typeof resolveMapping>) => Object.fromEntries([...m.types, ...m.statuses].map((x) => [x.name, x.to]))
const NO_FIELDS = { acceptance: null, estimate: null, requirement: null }

describe('the first proposal', () => {
  test('a type "Anforderung" and a status "Erledigt" are mapped by what the tracker says they are', () => {
    expect(targets(resolveMapping(FOUND, null))).toEqual({ Epic: 'feature', Anforderung: 'story', Fehler: 'bug', Aufgabe: 'task', Unteraufgabe: 'task', Offen: 'backlog', 'In Arbeit': 'in_progress', Erledigt: 'done', Verworfen: 'canceled' })
    // the same category under words nobody foresaw
    expect(statusProposal({ name: 'Ab ins Archiv', category: 'done' })).toBe('done')
    expect(statusProposal({ name: 'Schublade', category: 'todo' })).toBe('backlog')
    expect(statusProposal({ name: 'Irgendwas', category: null })).toBe('backlog')
    expect(typeProposal({ name: 'Wunsch', level: 'item' })).toBe('story')
    expect(typeProposal({ name: 'Themenpaket', level: 'epic' })).toBe('feature')
  })

  const types: Array<[string, string]> = [
    ['Bug', 'bug'], ['Defect', 'bug'], ['Störung', 'bug'], ['Anomalie', 'bug'], ['Incident', 'bug'], ['バグ', 'bug'], ['Error', 'bug'],
    ['Task', 'task'], ['Tâche', 'task'], ['Tarea', 'task'], ['Technical chore', 'task'],
    ['Story', 'story'], ['New Feature', 'story'], ['Improvement', 'story'], ['Exigence', 'story'], ['Debugging', 'story'], ['Multitasking', 'story'],
    ['Epic', 'feature'], ['Initiative', 'feature'],
  ]
  test.each(types)('the type %s: %s', (name, to) => expect(typeProposal({ name, level: 'item' })).toBe(to as never))

  const statuses: Array<[string, 'todo' | 'doing' | 'done', string]> = [
    ['To Do', 'todo', 'backlog'], ['Selected for Development', 'todo', 'ready'], ['Bereit', 'todo', 'ready'], ['On Hold', 'todo', 'blocked'], ["Won't Do", 'todo', 'canceled'],
    ['In Progress', 'doing', 'in_progress'], ['Code Review', 'doing', 'in_review'], ['In Prüfung', 'doing', 'in_review'], ['QA', 'doing', 'in_review'], ['Blocked', 'doing', 'blocked'], ['Wartet auf Kunde', 'doing', 'blocked'], ['Umsetzung', 'doing', 'in_progress'],
    ['Done', 'done', 'done'], ['Closed', 'done', 'done'], ['Tested', 'done', 'done'], ['Terminé', 'done', 'done'], ['Abgelehnt', 'done', 'canceled'], ['Cancelled', 'done', 'canceled'], ['Annulé', 'done', 'canceled'],
  ]
  test('a status that the tracker calls closed without being built is dropped, whatever a team named it; a person may decide otherwise', () => {
    const found: Found = { types: [], statuses: [{ id: 'a', name: 'Ab ins Archiv', category: 'done' }, { id: 'b', name: 'Fertig', category: 'done' }], resolutions: [], copied: [], dropped: ['a'] }
    expect(resolveMapping(found, null).statuses.map((x) => x.to)).toEqual(['canceled', 'done'])
    const kept = { ...keptOf(resolveMapping(found, null)), statuses: [{ id: 'a', name: 'Ab ins Archiv', to: 'done' as const }] }
    expect(resolveMapping(found, kept).statuses.map((x) => x.to)).toEqual(['done', 'done'])
  })
  test.each(statuses)('the status %s (%s): %s', (name, category, to) => expect(statusProposal({ name, category })).toBe(to as never))

  test('a resolution that says a ticket was closed without being built', () => {
    for (const name of ["Won't Do", 'Won’t Fix', 'Duplicate', 'Cannot Reproduce', "Can't Reproduce", 'Obsolete', 'Declined', 'Wird nicht erledigt', 'Nicht reproduzierbar', 'Duplikat', 'Doublon', 'Not a Bug']) expect([name, droppedProposal(name)]).toEqual([name, true])
    for (const name of ['Done', 'Fixed', 'Fertig', 'Erledigt', 'Resolved', 'Résolu', 'Delivered']) expect([name, droppedProposal(name)]).toEqual([name, false])
  })

  test('own fields by their names, each for one thing, and only of a kind that fits', () => {
    const field = (id: string, name: string, kind: TrackerFieldRef['kind']): TrackerFieldRef => ({ id, name, kind })
    expect(fieldsProposal([field('a', 'Story Points', 'number'), field('b', 'Akzeptanzkriterien', 'text'), field('c', 'Anforderung (lang)', 'text')])).toEqual({
      acceptance: { id: 'b', name: 'Akzeptanzkriterien' }, estimate: { id: 'a', name: 'Story Points' }, requirement: { id: 'c', name: 'Anforderung (lang)' },
    })
    expect(fieldsProposal([field('a', 'Acceptance criteria', 'date'), field('b', 'Customer', 'text')])).toEqual(NO_FIELDS)
    // a field that could be two things is one of them
    expect(fieldsProposal([field('a', 'Requirement and acceptance criteria', 'text')])).toEqual({ ...NO_FIELDS, acceptance: { id: 'a', name: 'Requirement and acceptance criteria' } })
  })
})

describe('a mapping that a person kept', () => {
  const kept = TrackerMapping.parse({
    ...keptOf(resolveMapping(FOUND, null)),
    types: [{ id: '2', name: 'Anforderung', to: 'left_out' }, { id: '3', name: 'Fehler', to: 'story' }],
    statuses: [{ id: '11', name: 'In Arbeit', to: 'in_review' }],
    resolutions: [{ name: 'Fertig', dropped: true }],
    notChangedSince: '2024-01-01',
    groupBy: 'component',
  })

  test('counts for what it names; what Jira got later is proposed and said to be so', () => {
    const m = resolveMapping(FOUND, kept)
    expect(targets(m)).toMatchObject({ Anforderung: 'left_out', Fehler: 'story', 'In Arbeit': 'in_review', Epic: 'feature', Erledigt: 'done' })
    expect([...m.types, ...m.statuses].filter((x) => x.decided).map((x) => x.name)).toEqual(['Anforderung', 'Fehler', 'In Arbeit'])
    expect(m.resolutions).toEqual([{ name: 'Fertig', dropped: true, decided: true }, { name: 'Duplikat', dropped: true, decided: false }])
    expect(m).toMatchObject({ notChangedSince: '2024-01-01', groupBy: 'component' })
  })

  test('a type with a new name keeps what was said of it; in another Jira the names count, not the ids', () => {
    const renamed = resolveMapping({ ...FOUND, types: [{ id: '2', name: 'Requirement', level: 'item' }] }, kept)
    expect(renamed.types[0]).toMatchObject({ to: 'left_out', decided: true })
    // the ids of the other Jira: 2 is the bug there, 7 the requirement
    const other = resolveMapping({ ...FOUND, types: [{ id: '2', name: 'FEHLER', level: 'item' }, { id: '7', name: ' anforderung', level: 'item' }] }, kept)
    expect(other.types.map((t) => [t.name, t.to])).toEqual([['FEHLER', 'story'], [' anforderung', 'left_out']])
    // 3 is a story there, and Fehler is somewhere else: nothing was said of it
    const strange = resolveMapping({ ...FOUND, types: [{ id: '3', name: 'Story', level: 'item' }, { id: '8', name: 'Fehler', level: 'item' }] }, kept)
    expect(strange.types.map((t) => [t.name, t.to, t.decided])).toEqual([['Story', 'story', false], ['Fehler', 'story', true]])
  })

  test('a field that is not copied any more is not used; one with another id is found by its name', () => {
    const withField = { ...kept, fields: { ...NO_FIELDS, acceptance: { id: 'customfield_1', name: 'Akzeptanzkriterien' } } }
    expect(resolveMapping(FOUND, withField).fields.acceptance).toEqual({ id: 'customfield_1', name: 'Akzeptanzkriterien' })
    expect(resolveMapping({ ...FOUND, copied: [] }, withField).fields.acceptance).toBeNull()
    expect(resolveMapping({ ...FOUND, copied: [{ id: 'customfield_9', name: 'akzeptanzkriterien', kind: 'text' }] }, withField).fields.acceptance).toEqual({ id: 'customfield_9', name: 'akzeptanzkriterien' })
    // a person who chose no field gets none proposed
    expect(resolveMapping(FOUND, { ...kept, fields: NO_FIELDS }).fields.acceptance).toBeNull()
  })

  test('a set names a field that this project does not have: the one that is here stays proposed', () => {
    const size = { id: 'size', name: 'Estimate', kind: 'number' } as const
    const set = { ...kept, fields: { ...NO_FIELDS, estimate: { id: 'points', name: 'Story Points' } } }
    expect(resolveMapping({ ...FOUND, copied: [size] }, set, { ofSet: true }).fields).toEqual({ ...NO_FIELDS, estimate: { id: 'size', name: 'Estimate' } })
    // what is kept for this project itself stays as it was saved
    expect(resolveMapping({ ...FOUND, copied: [size] }, set).fields.estimate).toBeNull()
  })
})

describe('a ticket', () => {
  const mapping = resolveMapping(FOUND, null)
  const ticket = (over: Partial<MappedTicket> = {}): MappedTicket => ({ typeId: '2', type: 'Anforderung', statusId: '10', status: 'Offen', category: 'todo', resolution: null, old: false, imported: false, ...over })
  const is = (over: Partial<MappedTicket>) => outcomeOf(mapping)(ticket(over))

  test('is in one number, whatever is true of it at once', () => {
    expect(is({})).toEqual({ is: 'propose', type: 'feature', startIn: 'backlog' })
    expect(is({ typeId: '3', type: 'Fehler', statusId: '11' })).toEqual({ is: 'propose', type: 'bug', startIn: 'in_progress' })
    expect(is({ typeId: '5' })).toMatchObject({ is: 'propose', type: 'chore' })
    expect(is({ statusId: '12', resolution: 'Fertig' })).toEqual({ is: 'done' })
    expect(is({ statusId: '12', resolution: 'Duplikat' })).toEqual({ is: 'left_out', why: 'dropped' })
    expect(is({ statusId: '10', resolution: 'Duplikat' })).toEqual({ is: 'left_out', why: 'dropped' })
    expect(is({ statusId: '13' })).toEqual({ is: 'left_out', why: 'dropped' })
    expect(is({ typeId: '1', old: true, statusId: '13' })).toEqual({ is: 'feature' })
    expect(is({ old: true, statusId: '12' })).toEqual({ is: 'left_out', why: 'old' })
    // a work item that is there counts as that, whatever the mapping says now
    expect(is({ imported: true, old: true, statusId: '13' })).toEqual({ is: 'imported' })
    // a type and a status that the project does not list any more go by the ticket's own words
    expect(is({ typeId: '99', type: 'Bug', statusId: '99', status: 'Review', category: 'doing' })).toEqual({ is: 'propose', type: 'bug', startIn: 'in_review' })
    expect(is({ resolution: 'Wird nicht behoben' })).toMatchObject({ why: 'dropped' })
  })

  const sum = (n: TrackerNumbers) => n.propose + n.imported + n.done + n.features + n.leftOut.type + n.leftOut.old + n.leftOut.dropped

  test('the numbers add up in each group and in the end, for every mix of what a ticket can be', () => {
    const rows: TicketCount[] = []
    let n = 0
    for (const typeId of ['1', '2', '3', '5', '99'])
      for (const statusId of ['10', '11', '12', '13', '98'])
        for (const resolution of [null, 'Fertig', 'Duplikat'])
          for (const [old, imported] of [[false, false], [true, false], [false, true], [true, true]] as const) rows.push({ ...ticket({ typeId, statusId, resolution, old, imported }), group: [null, 'SHOP-10', 'SHOP-9', 'Zahlung'][n % 4]!, tickets: ++n })
    for (const kept of [null, { ...keptOf(mapping), types: [{ id: '2', name: 'Anforderung', to: 'left_out' as const }] }]) {
      const { groups, numbers } = groupsOf(rows, resolveMapping(FOUND, kept))
      expect(groups.map((g) => g.id)).toEqual(['SHOP-9', 'SHOP-10', 'Zahlung', UNGROUPED])
      for (const g of groups) expect([g.id, sum(g.numbers)]).toEqual([g.id, g.numbers.read])
      expect(sum(numbers)).toBe(numbers.read)
      expect(numbers.read).toBe(rows.reduce((a, r) => a + r.tickets, 0))
      expect(groups.reduce((a, g) => a + g.numbers.propose, 0)).toBe(numbers.propose)
      expect(numbers.leftOut.type > 0).toBe(kept !== null)
    }
    const one = noNumbers()
    count(one, { is: 'left_out', why: 'old' }, 7)
    expect(one).toEqual({ ...noNumbers(), read: 7, leftOut: { type: 0, old: 7, dropped: 0 } })
  })

  test("the ticket a work item's link leads to", () => {
    const at = 'https://jira.fabrikam.test/tracker'
    expect(ticketKeyOf(at, `${at}/browse/SHOP-12`)).toBe('SHOP-12')
    expect(ticketKeyOf(at, `${at}/browse/shop-12?focusedId=7#comment`)).toBe('SHOP-12')
    // capitals say nothing in an address of GitLab or GitHub, but a page shows the name as it is written there
    const issue = 'https://gitlab.com/contoso/Web-shop/-/issues/12'
    expect([ticketKeyOf('https://gitlab.com', issue), ticketNameOf('https://gitlab.com', issue)]).toEqual(['CONTOSO/WEB-SHOP#12', 'contoso/Web-shop#12'])
    for (const url of ['https://jira.fabrikam.test/browse/SHOP-12', `${at}/browse/`, `${at}/browse/SHOP-12/attachments`, 'https://other.test/tracker/browse/SHOP-12', `${at}/browse/%E0%A4%A`]) expect(ticketKeyOf(at, url)).toBeNull()
  })
})
