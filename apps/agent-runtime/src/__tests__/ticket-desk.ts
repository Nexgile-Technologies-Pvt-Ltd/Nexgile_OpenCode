/** The package `closed-tickets` of the format for tests of the whole program (KNW-10): it keeps what has helped in the base `solutions`, where the next ticket finds it. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const FIXTURE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/closed-tickets')
const FILES = new Map([...new Bun.Glob('**/*').scanSync(FIXTURE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(FIXTURE, file), 'utf8')]))
export const AREA = '/api/v1/areas/finance'
export const BASES = `${AREA}/knowledge-bases`

/** Papers of a case: one step for each way, so that a test chooses by the input. No `on_failure`: a step that fails stops there. */
const PAPERS = `id: keep-paper
title: Keep a paper
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 90d }
triggers: [{ id: by-hand, kind: manual }, { id: from-the-desk, kind: api }]
input:
  type: object
  properties:
    number: { type: string, title: Number, minLength: 1, maxLength: 200 }
    paper: { type: string, format: file, title: Paper, nullable: true }
    text: { type: string, title: Text, nullable: true, maxLength: 5000 }
    name: { type: string, title: Name, maxLength: 1000 }
    many: { type: array, title: Many, maxItems: 201, items: { type: object, properties: { id: { type: string, maxLength: 40 }, text: { type: string, maxLength: 200 } }, required: [id, text] }, nullable: true }
    hides: { type: boolean, title: Hides, nullable: true }
    question: { type: string, title: Question, nullable: true, maxLength: 200 }
  required: [number, name]
steps:
  - { id: paper, title: The paper, kind: keep-in-knowledge, when: "not is_missing(\${input.paper}) and is_missing(\${input.hides})", connection: solutions, key: "\${input.number}", file: "\${input.paper}" }
  - { id: words, title: Its words, kind: keep-in-knowledge, when: "not is_missing(\${input.paper}) and not is_missing(\${input.hides})", connection: solutions, key: "\${input.number}", file: "\${input.paper}", hide: [name, email] }
  - { id: text, title: The text, kind: keep-in-knowledge, when: "not is_missing(\${input.text})", connection: solutions, key: "\${input.number}", name: "\${input.name}", text: "\${input.text}" }
  - { id: many, title: Many, kind: keep-in-knowledge, when: "not is_missing(\${input.many})", connection: solutions, items: "\${input.many}", key: "\${input.number}-\${item.id}", text: "\${item.text}" }
  - { id: found, title: Is it found, kind: read, when: "not is_missing(\${input.question})", read: find-solution, with: { problem: "\${input.question}" } }
  - { id: done, title: Done, kind: end, result: done }
output: { found: "\${steps.found.output}" }
deadline: 10d
`

/** What the package says of its own, and what a test needs: it holds today, and the same ticket can be closed more than once. */
const OF_TESTS: Record<string, (text: string) => string> = {
  'policies/solutions.cedar': (text) => `${text}permit (principal == Workflow::"keep-paper", action == Action::"find-solution", resource);\n`,
  'ontology/reads/find-solution.yaml': (text) => text.replace('2027-01-01', '2026-01-01'),
  'workflows/close-ticket.yaml': (text) => text.replace('case: { key: "${input.number}"', 'case: { key: "${run.id}"'),
}

/** `change` gets the text of each file, and gives another one. */
export const ticketFiles = (change: (file: string, text: string) => string = (_, text) => text): Map<string, Uint8Array> =>
  new Map([...FILES, ['workflows/keep-paper.yaml', PAPERS] as const].map(([file, text]) => [file, new TextEncoder().encode(change(file, (OF_TESTS[file] ?? String)(text)))] as const))

export const TICKET = { number: 2091, product: 'Scanner', subject: 'The scanner makes stripes', problem: 'Each page from the scanner has a grey stripe on the left side.', solution: 'Clean the narrow glass beside the large one with a dry cloth.' }

/** The base as an administrator makes it. */
export const SOLUTIONS = { id: 'solutions', title: 'Solutions of the help desk', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['closed-tickets'], writers: ['closed-tickets'] }
