/**
 * JSY-2.2 (#1091): one ticket gets what was planned for it, against a writer that takes notes: in which order, what is left
 * out when Jira refuses a field, which transition and resolution are chosen, when it stops, and the comment that says what
 * was put right.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemTicketField } from '@nexgile/platform-client'
import { markdownToAdf } from '../../jira/texts.ts'
import type { Refused, TicketWriter, Transition } from '../../writer.ts'
import { priorityProposal } from '../../mapping.ts'
import { deliver, putRightComment } from '../deliver.ts'
import type { Plan, Step } from '../rules.ts'

const refused = (words: string, fields: Refused['fields'] = {}): Refused => ({ gone: false, words, fields })
const GONE: Refused = { gone: true, words: 'Issue does not exist', fields: {} }
const way = (id: string, to: [string, string], more: Partial<Transition> = {}): Transition => ({ id, to: { id: to[0], name: to[1] }, needs: [], resolutions: [], needsResolution: false, ...more })
const DONE = { id: '3', name: 'Done' }
const RESOLUTIONS = [{ id: '10', name: "Won't Do" }, { id: '11', name: 'Duplicate' }, { id: '12', name: 'Fertig' }]

function writer(of: { edit?: (n: number, change: Record<string, unknown>) => Refused | null; move?: Refused | null; ways?: Transition[]; statuses?: Array<[id: string, name: string]>; comment?: Refused | null } = {}) {
  const said: string[] = []
  let edits = 0
  const to: TicketWriter = {
    missing: async () => [],
    edit: async (_, change) => {
      said.push(`edit ${Object.keys(change).join('+')}`)
      return of.edit?.(edits++, change as Record<string, unknown>) ?? null
    },
    priorities: async () => [{ id: '1', name: 'Hoch' }, { id: '2', name: 'Low' }],
    transitions: async () => of.ways ?? [way('21', ['2', 'In Progress']), way('31', ['3', 'Done'], { resolutions: RESOLUTIONS })],
    statuses: async () => (of.statuses ?? []).map(([id, name]) => ({ id, name })),
    move: async (_, id, resolution) => {
      said.push(`move ${id}${resolution ? ` as ${resolution}` : ''}`)
      return of.move ?? null
    },
    comment: async (_, markdown) => {
      said.push(`comment ${markdown}`)
      return of.comment ?? null
    },
    wants: async () => [],
    create: async () => refused(''),
  }
  return { to, said }
}
const step = (field: WorkItemTicketField, from: string | null = 'a', to: string | null = 'b', putsBack = false): Step => ({ field, from, to, putsBack })
const planned = (p: Partial<Plan>): Plan => ({ edit: {}, status: null, steps: [], known: {}, sent: {}, problems: [], ...p })
const MEAN = { priority: priorityProposal, dropped: (name: string) => /won't|duplicate/i.test(name) }
const ITEM = { key: 'NEX-1', url: 'https://app.nexgile.test/o/acme/specs/NEX/items/NEX-1' }
async function go(p: Partial<Plan>, of: Parameters<typeof writer>[0] = {}, o: { closed?: boolean; stopAt?: number; statusId?: string } = {}) {
  const w = writer(of)
  let asked = 0
  const out = await deliver(w.to, { id: '7', closed: o.closed ?? false, statusId: o.statusId ?? '1' }, planned(p), ITEM, MEAN, async () => asked++ !== o.stopAt)
  return { said: w.said, took: [...out.took], problems: out.problems, end: out.end }
}

describe('fields', () => {
  test('all in one call; the priority by its name there', async () => {
    expect(await go({ edit: { title: 'x', labels: [], priority: 'high' } })).toEqual({ said: ['edit title+labels+priority'], took: ['title', 'labels', 'priority'], problems: [], end: 'done' })
    expect(await go({ edit: { title: 'x', priority: 'urgent' } })).toEqual({ said: ['edit title'], took: ['title'], problems: [{ field: 'priority', code: 'no_priority', value: null }], end: 'done' })
    expect(await go({ edit: { priority: 'urgent' } })).toMatchObject({ said: [], took: [] })
  })

  test('a field that is refused is left out, with its words, and the others go', async () => {
    const edit = (n: number) => (n === 0 ? refused('No date. No label.', { dueDate: 'No date.', labels: 'No label.' }) : null)
    expect(await go({ edit: { title: 'x', labels: ['a'], dueDate: null } }, { edit })).toEqual({
      said: ['edit title+labels+dueDate', 'edit title'],
      took: ['title'],
      problems: [{ field: 'labels', code: 'refused', value: 'No label.' }, { field: 'dueDate', code: 'refused', value: 'No date.' }],
      end: 'done',
    })
  })

  test('refused without a name, or with one that was not sent: all of them, once', async () => {
    for (const why of [refused('You cannot edit it now.'), refused('Component is required.', { status: 'x' })]) {
      const out = await go({ edit: { title: 'x', labels: ['a'] } }, { edit: () => why })
      expect(out).toMatchObject({ said: ['edit title+labels'], took: [], problems: [{ field: 'title', code: 'refused', value: why.words }, { field: 'labels', code: 'refused', value: why.words }] })
    }
  })
})

describe('the status', () => {
  const status = (wanted: Array<{ id: string; name: string }>, closes: 'built' | 'dropped' | null = null, byResolution = false, near: Array<{ id: string; name: string }> = []) => ({ status: { wanted, near, closes, byResolution } })
  test('the first of the wanted ones that can be reached without a field; the words say what is in the way', async () => {
    const IN = { id: '2', name: 'In Progress' }
    expect((await go(status([{ id: '9', name: 'Coding' }, IN]))).said).toEqual(['move 21'])
    expect(await go(status([{ id: '9', name: 'Coding' }]))).toMatchObject({ said: [], problems: [{ field: 'status', code: 'no_transition', value: 'Coding' }] })
    const ways = [way('21', ['2', 'In Progress'], { needs: ['Cause', 'Team'] }), way('22', ['2', 'In Progress'])]
    expect((await go(status([IN]), { ways })).said).toEqual(['move 22'])
    expect(await go(status([IN]), { ways: ways.slice(0, 1) })).toMatchObject({ said: [], problems: [{ field: 'status', code: 'needs_field', value: 'Cause, Team' }] })
    expect(await go(status([IN]), { move: refused('Only the lead.') })).toMatchObject({ took: [], problems: [{ field: 'status', code: 'refused', value: 'Only the lead.' }] })
  })

  test('#1116: a type of ticket that has none of the wanted ones goes to the nearest; one that has it and cannot get there says so', async () => {
    const REVIEW = { id: '4', name: 'In Review' }
    const review = (statuses?: Array<[string, string]>, statusId?: string, steps: Plan['steps'] = []) => go({ ...status([REVIEW], null, false, [{ id: '2', name: 'In Progress' }]), steps }, { statuses }, { statusId })
    const ofATask: Array<[string, string]> = [['1', 'To Do'], ['2', 'In Progress'], ['3', 'Done']]
    expect(await review(ofATask)).toEqual({ said: ['move 21'], took: ['status'], problems: [], end: 'done' })
    // it is there already: nothing moves, and nothing is said of it on the ticket
    expect(await review(ofATask, '2', [step('status', 'To Do', 'In Review', true)])).toEqual({ said: [], took: ['status'], problems: [], end: 'done' })
    const cannot = { said: [], took: [], problems: [{ field: 'status', code: 'no_transition', value: 'In Review' }] }
    expect(await review([...ofATask, ['4', 'In Review']])).toMatchObject(cannot)
    // the tracker does not tell which statuses there are
    expect(await review([])).toMatchObject(cannot)
    expect(await go(status([REVIEW]), { statuses: ofATask })).toMatchObject(cannot)
  })

  test('closed as built or as dropped, by the resolutions that Jira offers', async () => {
    expect((await go(status([DONE], 'built'))).said).toEqual(['move 31 as 12'])
    expect((await go(status([DONE], 'dropped', true))).said).toEqual(['move 31 as 10'])
    // no way to say that nobody built it: it is not closed as if somebody had
    expect(await go(status([DONE], 'dropped', true), { ways: [way('31', ['3', 'Done'])] })).toMatchObject({ said: [], problems: [{ field: 'status', code: 'no_status', value: 'canceled' }] })
    // a status of its own for it needs none
    expect((await go(status([DONE], 'dropped'), { ways: [way('31', ['3', 'Rejected'])] })).said).toEqual(['move 31'])
    expect((await go(status([DONE], 'built'), { ways: [way('31', ['3', 'Done'])] })).said).toEqual(['move 31'])
    expect(await go(status([DONE], 'built'), { ways: [way('31', ['3', 'Done'], { needsResolution: true, resolutions: RESOLUTIONS.slice(0, 2) })] })).toMatchObject({ said: [], problems: [{ code: 'needs_field', value: 'Resolution' }] })
  })
})

describe('order, Stop and tickets that are gone', () => {
  const both = { edit: { title: 'x' }, status: { wanted: [DONE], near: [], closes: 'built' as const, byResolution: false } }
  test('an open ticket is changed and then moved; a closed one the other way round', async () => {
    expect((await go(both)).said).toEqual(['edit title', 'move 31 as 12'])
    expect((await go(both, {}, { closed: true })).said).toEqual(['move 31 as 12', 'edit title'])
  })
  test('Stop counts before each call, and what was sent is known', async () => {
    const steps = [step('title', 'a', 'b', true), step('status', 'a', 'b')]
    expect(await go({ ...both, steps }, {}, { stopAt: 0 })).toEqual({ said: [], took: [], problems: [], end: 'stopped' })
    expect(await go({ ...both, steps }, {}, { stopAt: 1 })).toEqual({ said: ['edit title'], took: ['title'], problems: [], end: 'stopped' })
    expect(await go({ ...both, steps }, {}, { stopAt: 2 })).toMatchObject({ said: ['edit title', 'move 31 as 12'], end: 'done' })
  })
  test('gone: nothing more is said to it', async () => {
    expect(await go(both, { edit: () => GONE })).toEqual({ said: ['edit title'], took: [], problems: [], end: 'gone' })
    expect(await go(both, { move: GONE })).toMatchObject({ took: ['title'], end: 'gone' })
  })
})

describe('the comment', () => {
  test('only for what was put right and arrived, each once; a refused comment holds nothing up', async () => {
    const steps = [step('title', 'Theirs', 'Ours', true), step('dueDate', null, '2027-01-01', true), step('labels')]
    const out = await go({ edit: { title: 'x', dueDate: '2027-01-01', labels: ['b'] }, steps }, { edit: (n) => (n === 0 ? refused('No.', { dueDate: 'No.' }) : null), comment: refused('No comments.') })
    expect(out).toMatchObject({ took: ['title', 'labels'], problems: [{ field: 'dueDate' }], end: 'done' })
    expect(out.said.at(-1)).toBe('comment Nexgile sets these fields of the ticket, so a change that was made here was put right:\n\n- Title: it was “Theirs” here and is “Ours” again.\n\nChange them in the work item [NEX-1](https://app.nexgile.test/o/acme/specs/NEX/items/NEX-1).')
    expect((await go({ edit: { title: 'x' }, steps: [step('title')] })).said).toEqual(['edit title'])
  })

  test('a priority is said with the name that this Jira has for it, not with the word that Nexgile stores', async () => {
    const out = await go({ edit: { priority: 'high' }, steps: [step('priority', 'Low', 'high', true)] })
    expect(out.said.at(-1)).toContain('- Priority: it was “Low” here and is “Hoch” again.')
  })

  test('a status is said with the name of the one that the ticket got: of several that mean the same, its type may have the second only', async () => {
    const status = { wanted: [{ id: '9', name: 'To Do' }, { id: '2', name: 'In Progress' }], near: [], closes: null, byResolution: false } as const
    const out = await go({ status: { ...status, wanted: [...status.wanted], near: [] }, steps: [step('status', 'Done', 'To Do', true)] })
    expect(out.said).toEqual(['move 21', expect.stringContaining('- Status: it was “Done” here and is “In Progress” again.')])
  })

  test('words of people start no form in it', () => {
    const words = '[click](https://evil.example) **now** <b>x</b> `code` ![i](j) ~~z~~ | a_b_c #1'
    const comment = putRightComment({ steps: [step('title', words, null, true), step('purpose', 'long', 'longer', true)] }, new Set(['title', 'purpose']), ITEM)!
    const adf = JSON.stringify(markdownToAdf(comment))
    expect(adf).toContain(JSON.stringify(`it was “${words}” here and is empty again.`).slice(1, -1))
    expect([...adf.matchAll(/"href":"([^"]+)"/g)].map((m) => m[1])).toEqual([ITEM.url])
    expect(adf).not.toMatch(/"type":"(strong|code|em|strike|image|mediaSingle)"/)
    // a long text is not repeated
    expect(comment).toContain('- Description: the text of the work item is here again.')
  })
})
