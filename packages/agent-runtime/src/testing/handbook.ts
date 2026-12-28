/** A small package whose workflow searches in the documents that came with it, for tests of the search by meaning (#1994). */
import type { SearchWay } from '@nexgile/agent-spec/schema'

/** The words of `madeUpMeaning` stand in them, so a question can name one thing by another word. */
export const HANDBOOK: Readonly<Record<string, string>> = {
  money: '---\nid: money\ntitle: Money back\n---\n\n# Money back\n\n## Erstattung\n\nDie Erstattung kommt nach 14 Tagen.\n\n## Parts\n\nThe pump P-20 is sent back in its box.\n',
  leave: '---\nid: leave\ntitle: Leave\n---\n\n# Leave\n\n## Days\n\nEverybody has 30 days of vacation in a year.\n',
  outage: '---\nid: outage\ntitle: When something stands still\n---\n\n# When something stands still\n\n## Whom to call\n\nEin Ausfall wird sofort gemeldet, Telefon 4711.\n',
}

export interface HandbookOptions {
  /** How the read compares a question. Null: the field is not there, as in every package from before. */
  by?: SearchWay | null
  /** Instead of `HANDBOOK`, by their ids. */
  documents?: Readonly<Record<string, string>>
  /** The knowledge base of the area in which it searches, in place of documents of its own. */
  base?: string
  /** What the workflow does with what it finds. */
  use?: 'explain' | 'decide'
  /** Another package beside `handbook`. Its workflow is `ask-<name>`. */
  name?: string
}

/** The files of the package. Its workflow `ask` takes a `question` and ends with what was `found`. */
export function handbookFiles({ by = 'both', base, documents = base === undefined ? HANDBOOK : {}, use = 'explain', name = 'handbook' }: HandbookOptions = {}): Map<string, Uint8Array> {
  const workflow = name === 'handbook' ? 'ask' : `ask-${name}`
  const files: Record<string, string> = {
    'agent-package.yaml': `format: nexgile.agents/v1\nname: ${name}\nversion: "1.0.0"\ntitle: Handbook\ndescription: Looks into the handbook of a company.\nowner: role:finance-lead\n`,
    'connections.yaml': `connections:\n  papers: { kind: ${base === undefined ? 'documents' : `knowledge, base: ${base}`}, title: The handbook, access: itself }\n`,
    'ontology/reads/look-up.yaml': `id: look-up
title: Look into the handbook
connection: papers
call: { search: "\${input.question}"${by === null ? '' : `, by: ${by}`}, limit: 3 }
use: ${use}
input: { type: object, properties: { question: { type: string, maxLength: 1000 } }, required: [question] }
output:
  type: array
  maxItems: 3
  items:
    type: object
    properties: { title: { type: string }, address: { type: string }, version: { type: string }, place: { type: string }, text: { type: string } }
    required: [title, address, version, place, text]
state: approved
source: { kind: document, ref: documents/ }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`,
    [`workflows/${workflow}.yaml`]: `id: ${workflow}
title: Ask the handbook
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
deadline: 1d
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties: { number: { type: string, maxLength: 80 }, question: { type: string, maxLength: 1000 } }
  required: [number, question]
steps:
  - { id: look, title: Look into the handbook, kind: read, read: look-up, with: { question: "\${input.question}" } }
output:
  found: \${steps.look.output}
`,
    'tests/somebody-asks.yaml': `id: somebody-asks\ntitle: Somebody asks\nworkflow: ${workflow}\ninput: { number: t-1, question: How many days of vacation? }\nmust: true\nexpect: { state: done }\n`,
    'policies/handbook.cedar': `@id("ask-looks-up")\npermit (principal == Workflow::"${workflow}", action == Action::"look-up", resource);\n`,
    ...Object.fromEntries(Object.entries(documents).map(([id, text]) => [`documents/${id}.md`, text])),
  }
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
