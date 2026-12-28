/** Which files of a sent package say again that somebody approved them (OPN-1). Without a database: `approvals.integration.ts` has the rest. */
import { describe, expect, test } from 'bun:test'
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
const approved: ApprovedFile = { path: PATH, part: 'objects', id: 'invoice', content, approval: { state: 'approved', approved: { by: 'person:owner@acme.test', at: '2026-12-28T08:00:00Z', digest: `sha256:${'a'.repeat(64)}`, tested: true } } }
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
