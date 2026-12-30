/** A package to run: the entries of the example "refund", some more, and the workflows of a test. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'

const EXAMPLE = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund')
const filesOf = (folder: string): Array<[string, Uint8Array]> =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(path => join(folder, path))
    .filter(path => statSync(path).isFile())
    .map(path => [relative(folder, path).replaceAll('\\', '/'), readFileSync(path)])

const APPROVED = `state: approved
source: { kind: document, ref: made-up.pdf }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`

/** Beside those of the example. */
const MORE: Record<string, string> = {
  // `small`: the model of the steps that work with scores
  'models.yaml': `models:
  main:
    description: Reads letters and fills in a form.
    reserve: reserve
  reserve:
    description: Used when the main model cannot be reached.
  small:
    description: Decides and ranks.
`,
  'connections.yaml': `connections:
  ledgerly:
    kind: http
    title: Ledgerly, the finance system
    access: itself
  solved:
    kind: knowledge
    title: What has helped before
    access: itself
    base: solutions
`,
  'ontology/reads/find-invoices.yaml': `id: find-invoices
title: Find invoices
connection: ledgerly
call: { method: GET, path: /invoices }
input: { type: object, properties: { customerId: { type: string } } }
output:
  type: object
  properties:
    invoices: { type: array, maxItems: 100000, items: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] } }
  required: [invoices]
${APPROVED}`,
  'ontology/rules/goodwill.yaml': `id: goodwill
title: Whether the shop pays out of goodwill
description: Finance decides whether this customer gets the money all the same.
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { allowed: { type: boolean } }, required: [allowed] }
decided_by: role:finance-lead
${APPROVED}`,
}

/** One workflow as its file. `steps` is the YAML of the list, each step on a line of its own. */
export function workflowFile(id: string, steps: string, more = ''): [path: string, text: string] {
  return [
    `workflows/${id}.yaml`,
    `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: []
input:
  type: object
  properties:
    invoiceId: { type: string }
    amount: { type: string, format: decimal }
    day: { type: string, format: date }
    file: { type: string, format: file }
    list: { type: array, maxItems: 100000, items: { type: string } }
steps:
${steps.trim().split('\n').map(line => `  ${line}`).join('\n')}
${/^deadline:/m.test(more) ? '' : 'deadline: 30d'}
${more}
`,
  ]
}

export function packageWith(...workflows: Array<[path: string, content: string | Uint8Array]>): AgentPackage {
  const files = new Map<string, Uint8Array>(filesOf(EXAMPLE))
  for (const [path, content] of [...Object.entries(MORE), ...workflows]) files.set(path, typeof content === 'string' ? new TextEncoder().encode(content) : content)
  const result = readPackage(files)
  if (!result.ok) throw new Error(result.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return result.package.model
}

/** A workflow with the id `flow`, alone in its package. */
export const flow = (steps: string, more?: string): AgentPackage => packageWith(workflowFile('flow', steps, more))

const FIXTURES = resolve(EXAMPLE, '..')
/** A package of the examples of the format, with other texts in some of its files. Null takes a file away. */
export function fixtureWith(name: string, changes: Record<string, string | null | ((text: string) => string)> = {}): AgentPackage {
  const files = new Map<string, Uint8Array>(filesOf(join(FIXTURES, name)))
  for (const [path, change] of Object.entries(changes)) {
    const before = files.has(path) ? new TextDecoder().decode(files.get(path)) : ''
    const text = typeof change === 'function' ? change(before) : change
    if (typeof change === 'function' && text === before) throw new Error(`Nothing changed in ${path}`)
    if (text === null) files.delete(path)
    else files.set(path, new TextEncoder().encode(text))
  }
  const result = readPackage(files)
  if (!result.ok) throw new Error(result.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return result.package.model
}
