import { describe, expect, test } from 'bun:test'
import { ACTION, AGENT, WORKFLOW, between, edit, only, refund, without, type Files } from './helpers.ts'

const limit = (files: Files, from: string, to: string) => edit(files, ACTION, `max: "${from}"`, `max: "${to}"`)
const makers = (versions: Files[], key: string, from: number | null = 1, to = versions.length) => {
  const { by, sure } = only(between(versions, from, to), key)
  return [by, sure]
}

describe('which version changed it', () => {
  test('one version changed the file: it is that one, also when it did several things', () => {
    const second = limit(edit(refund, ACTION, 'title: Book a refund', 'title: Pay back'), '5000.00', '8000.00')
    expect(makers([refund, second, edit(second, AGENT, 'timeout: 5m', 'timeout: 6m')], 'action.limit')).toEqual([[2], true])
    expect(makers([refund, second, edit(second, AGENT, 'timeout: 5m', 'timeout: 6m')], 'agent.timeout')).toEqual([[3], true])
  })

  test('several versions changed the file: only those that touched this value are named, the newest first', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    const v3 = edit(v2, ACTION, 'title: Book a refund', 'title: Pay back')
    const v4 = limit(v3, '6000.00', '8000.00')
    const v5 = edit(v4, ACTION, 'deadline: 48h', 'deadline: 72h')
    const all = [refund, v2, v3, v4, v5]
    expect(makers(all, 'action.limit')).toEqual([[4, 2], true])
    expect(makers(all, 'entry.title')).toEqual([[3], true])
    expect(makers(all, 'approval.deadline')).toEqual([[5], true])
    // from version 3 on, version 2 has nothing to do with it
    expect(makers(all, 'action.limit', 3)).toEqual([[4], true])
  })

  test('three steps of one value: the one in between counts too', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    const v3 = limit(v2, '6000.00', '7000.00')
    expect(makers([refund, v2, v3, limit(v3, '7000.00', '8000.00')], 'action.limit')).toEqual([[4, 3, 2], true])
  })

  test('a limit that was away in between', () => {
    const v2 = edit(refund, ACTION, 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }', 'limit: { max: none, reason: Only for the test. }')
    const v3 = edit(v2, ACTION, 'limit: { max: none, reason: Only for the test. }', 'limit: { sum_of: "${input.amount}", currency: EUR, max: "8000.00", per: day, for: agent }')
    expect(makers([refund, v2, v3], 'action.limit')).toEqual([[3, 2], true])
  })

  test('two values of one list: each has its own version', () => {
    const v2 = edit(refund, AGENT, '  - read:get-invoice\nknows', '  - read:get-invoice\n  - action:book-refund\nknows')
    const v3 = edit(v2, AGENT, '  - action:book-refund\nknows', '  - action:book-refund\n  - read:get-refund\nknows')
    const compared = between([refund, v2, v3], 1, 3)
    expect(compared.changes.filter(({ key }) => key === 'agent.tools').map(({ after, by, sure }) => [after, by, sure])).toEqual([['action:book-refund', [2], true], ['read:get-refund', [3], true]])
  })

  test('a step that got another name again and again: every version of it, and no name in between is lost', () => {
    const v2 = edit(refund, WORKFLOW, 'id: ask-finance', 'id: ask-the-lead')
    const v3 = edit(v2, WORKFLOW, 'title: Look at the invoice', 'title: Read the invoice')
    const v4 = edit(v3, WORKFLOW, 'id: ask-the-lead', 'id: ask-somebody')
    const v5 = edit(v4, WORKFLOW, 'id: ask-somebody', 'id: ask-anybody')
    const all = [refund, v2, v3, v4, v5]
    expect(makers(all, 'step')).toEqual([[5, 4, 2], true])
    expect(only(between(all, 5, 1), 'step')).toMatchObject({ kind: 'renamed', before: 'ask-anybody', after: 'ask-finance', by: [5, 4, 2], sure: true })
  })

  test('a file with another name has the past of both names', () => {
    const v2 = edit(refund, ACTION, 'state: approved', `state: approved\napproved: { by: "person:mia@acme.test", at: 2027-01-02T10:00:00Z, digest: sha256:${'a'.repeat(64)}, tested: true }`)
    const PAID = 'ontology/actions/pay-back.yaml'
    const v3: Files = { ...without(v2, ACTION), [PAID]: v2[ACTION]!.replace('id: book-refund', 'id: pay-back') }
    const v4 = edit(v3, 'agent-package.yaml', 'title: ', 'title: New ')
    const compared = between([refund, v2, v3, v4], 1, 4)
    const mine = compared.changes.filter(({ file }) => file === PAID).map(({ key, kind, by, sure }) => [key, kind, by, sure])
    expect(mine).toEqual([['action', 'renamed', [3], true], ['entry.approved', 'added', [2], true]])
    expect(between([refund, v2, v3, v4], 4, 1).changes.filter(({ file }) => file === ACTION).map(({ key, kind, by }) => [key, kind, by])).toEqual([['action', 'renamed', [3]], ['entry.approved', 'removed', [2]]])
  })

  test('something inside of a step that is new, or that was away in between', () => {
    const ask = "  - id: check\n    title: Look at it\n    kind: ask\n    to: role:clerk\n    question: Is it right?\n    form:\n      - { id: note, label: Note, kind: text }\n    deadline: 1h\n    stand_in: role:clerk\n"
    const v2 = edit(refund, WORKFLOW, 'output:\n  refundId', `${ask}output:\n  refundId`)
    const v3 = edit(v2, WORKFLOW, 'label: Note,', 'label: Your note,')
    const v4 = edit(v3, WORKFLOW, 'title: Refund a customer', 'title: Pay a customer')
    // the label belongs to the step that version 2 made
    expect(makers([refund, v2, v3, v4], 'step')).toEqual([[3, 2], true])
    const away = edit(v2, WORKFLOW, ask, '')
    const back = edit(away, WORKFLOW, 'output:\n  refundId', `${ask.replace('label: Note,', 'label: Your note,')}output:\n  refundId`)
    expect(makers([v2, away, back], 'form_field.label')).toEqual([[3, 2], true])
  })

  test('something new: who made it, and who worked on it later', () => {
    const v2 = edit(refund, WORKFLOW, 'output:\n  refundId', '  - id: tell\n    title: Tell the customer\n    kind: agent\n    agent: letter-reader\n    timeout: 5m\noutput:\n  refundId')
    const v3 = edit(v2, WORKFLOW, 'time_zone: Europe/Berlin', 'time_zone: Europe/Paris')
    const v4 = edit(v3, WORKFLOW, 'timeout: 5m', 'timeout: 8m')
    const all = [refund, v2, v3, v4]
    expect(makers(all, 'step')).toEqual([[4, 2], true])
    expect(makers(all, 'step.timeout', 2)).toEqual([[4], true])
    // a whole file: everybody who wrote in it
    expect(makers([without(refund, ACTION), refund, limit(refund, '5000.00', '1.00')], 'action')).toEqual([[3, 2], true])
  })

  test('something deleted: only who deleted it', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    expect(makers([refund, v2, without(v2, ACTION)], 'action')).toEqual([[3], true])
  })

  test('a step that was deleted and put back with another deadline', () => {
    const one = '\n  - id: invoice\n    title: Look at the invoice\n    kind: read\n    read: get-invoice\n    with:\n      invoiceId: ${input.invoiceId}\n'
    const v2 = edit(refund, WORKFLOW, one, '')
    const v3 = edit(v2, WORKFLOW, '\n  - id: decide', `${one}    timeout: 7m\n\n  - id: decide`)
    expect(makers([refund, v2, v3], 'step.timeout')).toEqual([[3, 2], true])
  })

  test('a version in which nobody could read the file: both that could have done it are named, and it is not sure', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    const broken = { ...v2, [ACTION]: `${v2[ACTION]}nothing: here\n` }
    const v4 = limit(edit(v2, ACTION, 'deadline: 48h', 'deadline: 72h'), '6000.00', '8000.00')
    expect(makers([refund, v2, broken, v4], 'action.limit')).toEqual([[4, 3, 2], false])
    expect(makers([refund, v2, broken, v4], 'approval.deadline')).toEqual([[4, 3], false])
  })

  test('the texts are too long to look into: every version that changed the file is named', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    const v3 = edit(v2, ACTION, 'title: Book a refund', 'title: Pay back')
    expect(only(between([refund, v2, v3], 1, 3, false), 'action.limit')).toMatchObject({ by: [3, 2], sure: false })
  })

  test('back to an older version: who did what would be taken back', () => {
    const v2 = limit(refund, '5000.00', '6000.00')
    const v3 = edit(v2, ACTION, 'title: Book a refund', 'title: Pay back')
    const v4 = edit(v3, WORKFLOW, 'deadline: 48h', 'deadline: 72h')
    const v5 = edit(v4, WORKFLOW, 'deadline: 72h', 'deadline: 96h')
    const all = [refund, v2, v3, v4, v5]
    expect(only(between(all, 5, 1), 'action.limit')).toMatchObject({ risk: 'safer', before: expect.objectContaining({ max: '6000.00' }), after: expect.objectContaining({ max: '5000.00' }), by: [2], sure: true })
    expect(only(between(all, 5, 1), 'step.deadline')).toMatchObject({ before: '96h', after: '48h', by: [5, 4], sure: true })
    // the action is new in version 2; without it, one version less
    expect(only(between([without(refund, ACTION), refund, v2], 3, 1), 'action')).toMatchObject({ kind: 'removed', by: [2], sure: true })
  })

  test('new prices in a table with 1,000 rows, over three versions: each row has the versions that changed it, in seconds', () => {
    const PRICES = 'ontology/rules/prices.yaml'
    // version 2 changes every row, version 3 those with an even number, and version 4 every fourth one
    const table = (version: number) => {
      const price = (row: number) => 1_000 * row + (version >= 2 ? 1 : 0) + (version >= 3 && row % 2 === 0 ? 10 : 0) + (version >= 4 && row % 4 === 0 ? 100 : 0)
      const columns = ['small', 'middle', 'large', 'heavy', 'cold']
      const output = { type: 'object', properties: Object.fromEntries(columns.map((name) => [name, { type: 'integer' }])), required: columns }
      const rows = Array.from({ length: 1_000 }, (_, row) => ({ id: `r${row}`, when: { zone: row }, then: Object.fromEntries(columns.map((name) => [name, price(row)])) }))
      return JSON.stringify({ id: 'prices', title: 'Prices', description: 'What a parcel costs.', state: 'draft', source: { kind: 'document', ref: 'a.pdf' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null }, input: { type: 'object', properties: { zone: { type: 'integer' } }, required: ['zone'] }, output, table: { fits: 'one', rows, otherwise: Object.fromEntries(columns.map((name) => [name, 0])) } })
    }
    const all = [1, 2, 3, 4].map((version) => ({ ...refund, [PRICES]: table(version) }))
    const began = performance.now()
    const { changes, total, unreadable } = between(all, 1, 4)
    // half a second. When each change is compared with every other one it takes half a minute, and the person gets nothing after 20 seconds
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(unreadable).toEqual([])
    expect(total).toEqual({ riskier: 0, unclear: 5_000, neutral: 0, safer: 0 })
    expect(changes).toHaveLength(2_000)
    const by = (row: number) => changes.filter(({ inside }) => inside[0]!.id === `r${row}`).map(({ by, sure }) => `${by.join()} ${sure}`)
    expect([1, 2, 4].map(by)).toEqual([Array(5).fill('2 true'), Array(5).fill('3,2 true'), Array(5).fill('4,3,2 true')])
  })
})
