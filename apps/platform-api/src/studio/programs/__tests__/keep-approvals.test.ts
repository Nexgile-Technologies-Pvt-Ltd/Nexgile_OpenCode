/** Which files of a sent package say again that somebody approved them (OPN-1). Without a database: `approvals.integration.ts` has the rest. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { entriesInFile } from '@nexgile/agent-ontology/entry'
import { keepApprovals, type ApprovedFile } from '../keep-approvals.ts'

const PATH = 'ontology/objects/invoice.yaml'
const WORDS = `# from the repository
id: invoice
title: Invoice
key: [invoiceId]
fields:
  invoiceId: { type: string, title: Number of the invoice } # the number on the paper
state: draft
source: { kind: person, ref: Eddie Editor }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
const { state: _state, ...content } = Bun.YAML.parse(WORDS) as ApprovedFile['content'] & { state: string }
const approved: ApprovedFile = { path: PATH, part: 'objects', kind: 'object', id: 'invoice', content, approval: { state: 'approved', approved: { by: 'person:owner@acme.test', at: '2026-12-28T08:00:00Z', digest: `sha256:${'a'.repeat(64)}`, tested: true } } }
const kept = (text: string, path = PATH) => keepApprovals({ files: [[path, text]], approved: [approved] })

describe('an approval stays with its words', () => {
  test('and the file keeps its comments and the order of its lines', () => {
    const [[path, text] = ['', '']] = kept(WORDS)
    expect(path).toBe(PATH)
    expect(Bun.YAML.parse(text)).toEqual({ ...content, ...approved.approval })
    expect(text).toMatch(/^# from the repository\nid: invoice\n[\s\S]*# the number on the paper\nstate: approved\n/)
  })

  test('whatever the file says about its own state, and in whatever order it says its words', () => {
    for (const text of [
      WORDS.replace('state: draft', 'state: approved'),
      WORDS.replace('state: draft\n', ''),
      WORDS.replace('state: draft', 'state: approved\napproved: { by: [somebody@else.test], on: 2020-01-01 }'),
      WORDS.replace('title: Invoice\nkey: [invoiceId]', 'key: [invoiceId]\ntitle: Invoice'),
    ]) {
      expect(Bun.YAML.parse(kept(text)[0]![1])).toEqual({ ...content, ...approved.approval })
    }
  })
})

describe('no approval', () => {
  test('for other words, however small the difference', () => {
    for (const [from, to] of [['title: Invoice\n', 'title: invoice\n'], ['until: null', 'until: 2027-12-31'], ['owner: role:finance-head\n', ''], ['Number of the invoice', 'Number of the invoice.']] as const) {
      expect(WORDS).toContain(from)
      expect(kept(WORDS.replace(from, to))).toEqual([])
    }
  })

  test('for a file that nobody can read, an empty one, a list, and a file with another name', () => {
    for (const text of ['', '\u0000', 'id: [', '- id: invoice\n', 'null']) expect(kept(text)).toEqual([])
    expect(kept(WORDS, 'ontology/objects/invoices.yaml')).toEqual([])
    expect(kept(WORDS, 'skills/invoice/SKILL.md')).toEqual([])
  })
})

describe('of a decision table with variants (STP-2), each part has an approval of its own', () => {
  const RULE = 'ontology/rules/refund-by-country.yaml'
  const source = readFileSync(join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/countries', RULE), 'utf8')
  const DRAFT = source.replaceAll(/^( *)state: approved$/gm, '$1state: draft').replaceAll(/^ *approved: \{.*\}\n/gm, '')
  const approvedBy = (who: string): ApprovedFile['approval'] => ({ state: 'approved', approved: { by: `person:${who}@acme.test`, at: '2026-12-28T08:00:00Z', digest: `sha256:${'a'.repeat(64)}`, tested: false } })
  const parts = entriesInFile('rule', Bun.YAML.parse(DRAFT) as Parameters<typeof entriesInFile>[1]).map(({ kind, content }): ApprovedFile =>
    ({ path: RULE, part: 'rules', kind, id: content.id, content, approval: approvedBy(content.id.split('.')[1] ?? 'owner') }))
  const says = (text: string, approved = parts) => {
    const [[, written] = ['', text]] = keepApprovals({ files: [[RULE, text]], approved })
    const { state, table } = Bun.YAML.parse(written) as { state: string; table: { variants: { of: { id: string; state: string; approved?: { by: string } }[] } } }
    return { written, states: [state, ...table.variants.of.map((one) => `${one.id} ${one.state} ${one.approved?.by.slice(7).split('@')[0] ?? ''}`.trim())] }
  }

  test('all of them come back, and the comments of the file stay', () => {
    const { written, states } = says(DRAFT)
    expect(states).toEqual(['approved', 'austria approved austria', 'switzerland approved switzerland', 'france approved france'])
    expect(written).toContain('# Whatever a variant does not say comes from the rows above.')
    expect(written).toContain('# what stood there when Austria got a value of its own')
  })

  test('a changed variant is a draft and the others are not, a changed basis is one and its variants are not', () => {
    expect(says(DRAFT.replace('at_most: "300.00"', 'at_most: "301.00"')).states).toEqual(['approved', 'austria draft', 'switzerland approved switzerland', 'france approved france'])
    expect(says(DRAFT.replace('who: the board', 'who: the owner')).states).toEqual(['draft', 'austria approved austria', 'switzerland approved switzerland', 'france approved france'])
    // for whom a variant holds is a matter of both
    expect(says(DRAFT.replace('values: [FR]', 'values: [FR, MC]')).states).toEqual(['draft', 'austria approved austria', 'switzerland approved switzerland', 'france draft'])
    expect(says(DRAFT.replace('by: customer.region', 'by: reason')).states).toEqual(['draft', 'austria draft', 'switzerland draft', 'france draft'])
  })

  test('one approved part says nothing about another one, whatever the file claims', () => {
    expect(says(DRAFT, parts.slice(1, 2)).states).toEqual(['draft', 'austria approved austria', 'switzerland draft', 'france draft'])
    // the word in the file stays as it was sent, and the map takes it as one that nobody here knows
    expect(says(source.replace('who: the board', 'who: the owner'), parts.slice(0, 1)).written).toBe(source.replace('who: the board', 'who: the owner'))
  })
})
