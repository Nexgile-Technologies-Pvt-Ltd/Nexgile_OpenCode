/** A small package whose workflow searches in the documents that came with it, for tests of the search by meaning (#1994). */
import type { DocumentCondition, SearchAge, SearchWay } from '@nexgile/agent-spec/schema'

/** The words of `madeUpMeaning` stand in them, so a question can name one thing by another word. */
export const HANDBOOK: Readonly<Record<string, string>> = {
  money: '---\nid: money\ntitle: Money back\n---\n\n# Money back\n\n## Erstattung\n\nDie Erstattung kommt nach 14 Tagen.\n\n## Parts\n\nThe pump P-20 is sent back in its box.\n',
  leave: '---\nid: leave\ntitle: Leave\n---\n\n# Leave\n\n## Days\n\nEverybody has 30 days of vacation in a year.\n',
  outage: '---\nid: outage\ntitle: When something stands still\n---\n\n# When something stands still\n\n## Whom to call\n\nEin Ausfall wird sofort gemeldet, Telefon 4711.\n',
}

export interface HandbookOptions {
  /** What the read searches for, in place of the question. */
  search?: string
  /** How the read compares a question. Null: the field is not there, as in every package from before. */
  by?: SearchWay | null
  /** Instead of `HANDBOOK`, by their ids. */
  documents?: Readonly<Record<string, string>>
  /** The knowledge base of the area in which it searches, in place of documents of its own. */
  base?: string
  /** Several bases that are searched as one: these, or all with a label. */
  group?: { bases: readonly string[] } | { label: string }
  /** Only the documents for which these are true. The workflow has a `country` in its input, too. */
  where?: readonly DocumentCondition[]
  /** How much newer documents count more. Left out: as the base says it. */
  age?: SearchAge
  /** Null: the read leaves it out, so the base says how many parts there are. */
  limit?: number | null
  /** What the workflow does with what it finds. */
  use?: 'explain' | 'decide'
  /** `person`: it searches for the person who asks, so that they find in a base what is only for them. */
  access?: 'itself' | 'person'
  /** People with these roles may start its workflow, and may write to its agent `advisor`, which looks into the same handbook. */
  openTo?: readonly string[]
  /** Another package beside `handbook`. Its workflow is `ask-<name>`. */
  name?: string
}

/** The files of the package. Its workflow `ask` takes a `question` and ends with what was `found`. */
export function handbookFiles({ by = 'both', base, group, documents = base === undefined && group === undefined ? HANDBOOK : {}, use = 'explain', name = 'handbook', access = 'itself', where, age, limit = 3, search = '${input.question}', openTo = [] }: HandbookOptions = {}): Map<string, Uint8Array> {
  const workflow = name === 'handbook' ? 'ask' : `ask-${name}`
  const roles = `[${openTo.map((role) => `role:${role}`).join(', ')}]`
  const place = base !== undefined ? `knowledge, base: ${base}` : group === undefined ? 'documents' : 'label' in group ? `knowledge, label: ${group.label}` : `knowledge, bases: [${group.bases.join(', ')}]`
  const files: Record<string, string> = {
    'agent-package.yaml': `format: nexgile.agents/v1\nname: ${name}\nversion: "1.0.0"\ntitle: Handbook\ndescription: Looks into the handbook of a company.\nowner: role:finance-lead\n`,
    'connections.yaml': `connections:\n  papers: { kind: ${place}, title: The handbook, access: ${access} }\n`,
    'ontology/reads/look-up.yaml': `id: look-up
title: Look into the handbook
connection: papers
call: { search: ${JSON.stringify(search)}${by === null ? '' : `, by: ${by}`}${limit === null ? '' : `, limit: ${limit}`}${where ? `, where: ${JSON.stringify(where)}` : ''}${age ? `, age: ${JSON.stringify(age)}` : ''} }
use: ${use}
input: { type: object, properties: { question: { type: string, maxLength: 1000 }${where ? ', country: { type: string, maxLength: 80 }' : ''} }, required: [question] }
output:
  type: array
  maxItems: ${limit ?? 50}
  items:
    type: object
    properties: { title: { type: string }, address: { type: string }, version: { type: string }, place: { type: string }, text: { type: string }${group ? ', base: { type: string }' : ''} }
    required: [title, address, version, place, text${group ? ', base' : ''}]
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
  - { id: by-hand, kind: manual${openTo.length > 0 ? `, open_to: ${roles}` : ''} }
input:
  type: object
  properties: { number: { type: string, maxLength: 80 }, question: { type: string, maxLength: 1000 }${where ? ', country: { type: string, maxLength: 80 }' : ''} }
  required: [number, question]
steps:
  - { id: look, title: Look into the handbook, kind: read, read: look-up, with: { question: "\${input.question}"${where ? ', country: "\${input.country}"' : ''} } }
output:
  found: \${steps.look.output}
`,
    'tests/somebody-asks.yaml': `id: somebody-asks\ntitle: Somebody asks\nworkflow: ${workflow}\ninput: { number: t-1, question: How many days of vacation? }\nmust: true\nexpect: { state: done }\n`,
    'policies/handbook.cedar': `@id("ask-looks-up")\npermit (principal == Workflow::"${workflow}", action == Action::"look-up", resource);\n${access === 'person' ? 'permit (principal is Person, action == Action::"look-up", resource);\n' : ''}`,
    ...(openTo.length > 0 && {
      'models.yaml': 'models:\n  main: { description: Answers people }\n',
      'agents/advisor.yaml': `id: advisor
title: Advisor
role: You help the people of a company.
instructions: Look into the handbook before you answer.
model: main
mode: read
tools: [read:look-up]
input: { type: object, properties: {} }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
chat: { open_to: ${roles}, time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "1.00", currency: EUR } } }
`,
      'policies/advisor.cedar': '@id("advisor-looks-up")\npermit (principal == Agent::"advisor", action == Action::"look-up", resource);\n',
    }),
    ...Object.fromEntries(Object.entries(documents).map(([id, text]) => [`documents/${id}.md`, text])),
  }
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
