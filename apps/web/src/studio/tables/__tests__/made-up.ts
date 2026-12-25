/** Tables for the tests of the editor (STU-9). Every name and amount is made up. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { ruleIn } from '../rule-file'

/** As a person writes it, with a comment and flow style. */
export const FILE = `# Asked for by finance
id: who-approves
title: Who approves an invoice
input:
  type: object
  properties:
    country: { type: string, enum: [DE, AT, CH] }
    amount: { type: string, format: decimal, currency: EUR, minimum: "0.00" }
  required: [country, amount]
output:
  type: object
  properties:
    by: { type: string, enum: [team, finance, board] }
    days: { type: integer }
  required: [by]
table:
  fits: one
  rows:
    - id: small
      when: { amount: { less: "1000.00" } }
      then: { by: team }
    # the large ones
    - id: large
      when: { country: [DE, AT], amount: { at_least: "1000.00" } }
      then: { by: finance, days: 3 }
    - id: swiss
      when: { country: CH, amount: { at_least: "1000.00" } }
      then: { by: board }
state: approved
source: { kind: person, ref: Maja Lindqvist }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
approved: { by: "person:maja@acme.test", at: "2026-12-20T10:00:00Z", digest: "sha256:${'0'.repeat(64)}", tested: true }
`
export const PATH = 'ontology/rules/who-approves.yaml'
const encoder = new TextEncoder()
export const filesWith = (text: string): PackageFiles => new Map([[PATH, encoder.encode(text)]])
export const madeUp = (version = 1, text = FILE) => ({ version, ...ruleIn(filesWith(text), 'who-approves')! })
