/** A table for refunds with variants for some countries, for the tests of the editor (STP-2). Every name and amount is made up. */
import { filePath } from '@nexgile/agent-spec/schema'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { ruleIn } from '../../rule-file'

export const FILE = `# Asked for by finance
id: refund-needs-person
title: Which refund needs a person?
input:
  type: object
  properties:
    customer: { type: object, properties: { region: { type: string, enum: [DE, AT, CH, FR, MC, IT], title: Region } } }
    amount: { type: string, format: decimal, currency: EUR, title: Amount, minimum: "0.00" }
    broken: { type: boolean, title: Broken }
  required: [amount, broken]
output:
  type: object
  properties:
    result: { type: string, enum: [pay, ask, refuse], title: Result }
    role: { type: string, title: Role }
  required: [result]
table:
  rows:
    - id: small
      when: { amount: { at_most: "500.00" }, broken: true }
      then: { result: pay }
    - id: large
      when: { amount: { more: "500.00" }, broken: true }
      then: { result: ask, role: finance-head }
    - id: whole
      when: { broken: false }
      then: { result: refuse }
  variants:
    by: customer.region
    of:
      # Agreed with Vienna
      - id: austria
        title: Austria
        values: [AT]
        cells:
          small: { when: { amount: { at_most: "300.00" } }, basis: { when: { amount: { at_most: "400.00" } } } }
          large: { when: { amount: { more: "300.00" } }, basis: { when: { amount: { more: "500.00" } } } }
        owner: role:head-of-austria
        state: approved
        approved: { by: "person:anna@acme.test", at: "2026-12-20T10:00:00Z", digest: "sha256:${'1'.repeat(64)}", tested: true }
      - id: switzerland
        title: Switzerland
        values: [CH]
        note: Goods that are whole go back, too.
        rows:
          - { id: whole-small, when: { amount: { at_most: "50.00" }, broken: false }, then: { result: pay }, before: whole }
        cells:
          whole: { when: { amount: { more: "50.00" } }, basis: { when: { amount: any } } }
        state: draft
      - id: france
        title: France
        values: [FR, MC]
        without: [whole]
        otherwise: { then: { result: ask, role: head-of-france } }
        state: draft
state: approved
source: { kind: person, ref: Maja Lindqvist }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
approved: { by: "person:maja@acme.test", at: "2026-12-20T10:00:00Z", digest: "sha256:${'0'.repeat(64)}", tested: true }
`
export const RULE = 'refund-needs-person'
export const PATH = filePath('rules', RULE)
const encoder = new TextEncoder()
export const filesWith = (text: string): PackageFiles => new Map([[PATH, encoder.encode(text)]])
export const madeUp = (version = 1, text = FILE) => ({ version, ...ruleIn(filesWith(text), RULE)! })
