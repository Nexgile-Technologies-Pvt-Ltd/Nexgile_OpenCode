/**
 * The package `contract-changes` with two workflows more, which collect what a bank puts on a server for files (docs/agents/file-places.md). The package
 * names each file by the input, as most people write it: no read and no action names an object, so no rule about data that was read holds any of this.
 */
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'

const OF_ALL = `state: approved
source: { kind: person, ref: "role:legal-lead" }
owner: role:legal-lead
valid: { from: 2026-12-01, until: null }
`
const INPUT = 'input: { type: object, properties: { name: { type: string, title: Name, maxLength: 200 } }, required: [name] }'
const REST = `key: ["\${run.caseId}", "\${input.name}"]
key_sent_as: none
check: { read: look-in-archive, with: { name: nothing }, expect: "len(\${output}) >= 0" }
limit: { count_of: actions, max: 200, per: day, for: area }
approval: { when: never, reason: "It is in the archive." }
`
const FILES: Record<string, string> = {
  'ontology/reads/payment.yaml': `id: payment
title: Fetch a payment
connection: archive
call: { fetch: "in/\${input.name}" }
${INPUT}
output: { type: object, properties: { file: { type: string, title: The file, format: file, types: [application/pdf], max_bytes: 25000000 } }, required: [file] }
${OF_ALL}`,
  'ontology/reads/payments-in.yaml': `id: payments-in
title: Look which payments are in a folder
object: document
connection: archive
call: { files_in: "\${input.folder}", limit: 20 }
input: { type: object, properties: { folder: { type: string, title: Folder, maxLength: 200 } }, required: [folder] }
output: { type: array, maxItems: 20, items: { type: object, properties: { id: { type: string, title: Its path }, size: { type: integer, title: Its size } }, required: [id, size] } }
${OF_ALL}`,
  'ontology/actions/take-payment.yaml': `id: take-payment
title: Take a payment away
object: document
connection: archive
call: { remove_file: "in/\${input.name}" }
${INPUT}
output: { type: object, properties: { id: { type: string, title: Its path } } }
effect: final
undo: null
${REST}${OF_ALL}`,
  'ontology/actions/keep-payment.yaml': `id: keep-payment
title: Keep a payment
object: document
connection: archive
call: { put: "\${input.file}", into: kept, when_there: rename }
input: { type: object, properties: { name: { type: string, title: Name, maxLength: 200 }, file: { type: string, title: The file, format: file } }, required: [name, file] }
output: { type: object, properties: { id: { type: string, title: Its path } }, required: [id] }
effect: reversible
undo: drop-payment
${REST}${OF_ALL}`,
  'ontology/actions/drop-payment.yaml': `id: drop-payment
title: Do not keep a payment
object: document
connection: archive
call: { remove_file: "\${input.id}" }
input: { type: object, properties: { name: { type: string, title: Name, maxLength: 200 }, id: { type: string, title: Its path, maxLength: 400 } }, required: [name, id] }
output: { type: object, properties: { id: { type: string, title: Its path } } }
effect: reversible
undo: keep-payment
${REST}${OF_ALL}`,
}
const flow = (id: string, keeps: boolean): string => `id: ${id}
title: Collect a payment
time_zone: Europe/Berlin
case: { key: "\${input.name}", keep: 365d }
triggers: [{ id: by-hand, kind: manual }]
${INPUT}
steps:
  - { id: payment, title: Fetch it, kind: read, read: payment, with: { name: "\${input.name}" } }
${keeps ? `  - { id: keep, title: Keep it, kind: action, action: keep-payment, with: { name: "\${input.name}", file: "\${steps.payment.output.file}" }, on_failure: stop }
  - { id: take, title: Take it away, kind: action, action: take-payment, with: { name: "\${input.name}" }, on_failure: continue }
` : `  - { id: look, title: Look at it, kind: data, results: { is_there: "not is_missing(\${steps.payment.output.file})" } }
  - { id: take, title: Take it away, kind: action, action: take-payment, when: "\${steps.look.output.is_there}", with: { name: "\${input.name}" }, on_failure: stop }
`}  - { id: done, title: Done, kind: end, result: collected, message: Done. }
deadline: 1d
`

/** `collect` keeps what it has fetched and takes it away over there. `only-take` has changed nothing before it takes it away. */
export function paymentFiles(more: Readonly<Record<string, string>> = {}): Map<string, Uint8Array> {
  const [files, text] = [new Map(exampleFiles('contract-changes')), new TextEncoder()]
  for (const [name, content] of Object.entries({ ...FILES, 'workflows/collect.yaml': flow('collect', true), 'workflows/only-take.yaml': flow('only-take', false), ...more })) files.set(name, text.encode(content))
  const allowed = (who: string) => `\npermit (\n  ${who},\n  action in [Action::"payment", Action::"take-payment", Action::"look-in-archive", Action::"keep-payment", Action::"drop-payment"],\n  resource\n);\n`
  const policies = 'policies/files.cedar'
  files.set(policies, text.encode(new TextDecoder().decode(files.get(policies)) + ['principal == Workflow::"collect"', 'principal == Workflow::"only-take"', 'principal in Role::"legal-desk"'].map(allowed).join('')))
  return files
}
