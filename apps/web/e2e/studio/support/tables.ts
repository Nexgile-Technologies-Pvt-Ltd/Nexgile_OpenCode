/** Decision tables for the browser tests of their editor (STU-9). Every name and amount is made up. */
import type { Locator, Page } from '@playwright/test'
import type { StudioProject } from '@nexgile/platform-client'
import { projectPath, type TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export const tablesPath = (org: StudioOrg, project: Pick<StudioProject, 'id'>, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `${projectPath(org, project)}/tables${search && `?${search}`}`
}

export const APPROVERS = 'ontology/rules/who-approves.yaml'

/** Who approves an invoice: a country, an amount and a group of customers. `rows` as they stand in the file. */
export const approvers = (rows: readonly string[], more = ''): TextFile => ({
  path: APPROVERS,
  content: `id: who-approves
title: Who approves an invoice
description: The country, the amount and the group of the customer say who approves.
input:
  type: object
  properties:
    country: { type: string }
    amount: { type: string, format: decimal, currency: EUR, minimum: "0.00" }
    group: { type: string, enum: [new, known, partner] }
  required: [country, amount, group]
output:
  type: object
  properties:
    by: { type: string, enum: [team, finance, board] }
    days: { type: integer, minimum: 0 }
  required: [by]
table:
  fits: one
  rows:${rows.length === 0 ? ' []' : `\n${rows.map((row) => `    - ${row}`).join('\n')}`}
${more}state: draft
source: { kind: person, ref: Maja Lindqvist }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`,
})

export const ROWS = [
  '{ id: small, when: { amount: { less: "1000.00" } }, then: { by: team } }',
  '{ id: middle, when: { amount: { at_least: "1000.00", less: "5000.00" } }, then: { by: finance, days: 3 } }',
  '{ id: large, when: { amount: { at_least: "5000.00" } }, then: { by: board } }',
]

export const editor = (page: Page): Locator => page.locator('[data-table-editor]')
export const grid = (page: Page): Locator => page.locator('[data-table-grid]')
/** The cell with the focus. */
export const active = (page: Page): Locator => page.locator('[data-active-cell]')
/** What stands in a row, cell by cell: the conditions, the results and the note. */
export const cells = (page: Page, row: string): Promise<string[]> =>
  page.locator(`[data-table-row="${row}"] [role="gridcell"]`).evaluateAll((all) => all.map((one) => one.querySelector('textarea')?.value ?? one.textContent ?? ''))
/** Waits until the check has answered for what stands in the table. */
export const checked = (page: Page): Promise<void> => page.locator('[data-table-editor][data-table-checked]').waitFor()

/** A rule with another table, for what `approvers` has not. */
export const tableWith = (id: string, input: string, required: readonly string[], output: string, rows: readonly string[], more = ''): TextFile => ({
  path: `ontology/rules/${id}.yaml`,
  content: `id: ${id}
title: ${id}
input: { type: object, properties: { ${input} }, required: [${required.join(', ')}] }
output: { type: object, properties: { ${output} } }
table:
  fits: one
  rows:${rows.length === 0 ? ' []' : `\n${rows.map((row) => `    - ${row}`).join('\n')}`}
${more}state: draft
source: { kind: person, ref: Maja Lindqvist }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`,
})
