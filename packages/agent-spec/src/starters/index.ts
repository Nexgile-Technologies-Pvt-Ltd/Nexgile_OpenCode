/**
 * The text of a new file of a package (STU-6): the smallest one of its kind that the format takes, with sentences that say what to write
 * instead. Where a file has to name something else, it names the first one that the package has.
 *
 *   newFile('agents', 'letter-reader', files, '2026-12-25')
 *
 * What it says is made up, so the check finds everything in it that has to be real: a rule that nobody approved, a policy without an agent.
 */
import type { PackageFiles } from '../files/read.ts'
import { onOneLine } from '../files/scalar.ts'
import { Here } from '../hints/here.ts'
import { filePath, idProblemOf, PACKAGE_LIMITS, PACKAGE_PARTS, partOfPath, skillOfFile, type PartName } from '../schema/index.ts'

/** "refund-letters" as a title: "Refund letters". */
const titleOf = (id: string) => `${id.charAt(0).toUpperCase()}${id.slice(1).replaceAll('-', ' ')}`

/** The last lines of each entry of the business map. */
const entry = (owner: string, day: string) => `state: draft
source: { kind: person, ref: Write here who said this }
owner: ${owner}
valid: { from: ${day}, until: null }
`
const input = `input:
  type: object
  properties:
    text: { type: string, maxLength: 20000 }
  required: [text]
`

type Names = (part: PartName, otherwise: string, nth?: number) => string
const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Write here what the page is about</title>
<style>
  body { font-family: sans-serif; max-width: 45rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
  <h1>Write here what the page is about</h1>
  <p>Write here what it says. A value of the run stands in two braces.</p>
</main>
</body>
</html>
`
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Document>
  <Title>Write here what the file says. A value of the run stands in two braces.</Title>
</Document>
`

const STARTERS: Readonly<Record<PartName, (about: { id: string; title: string; owner: string; day: string; first: Names; connection: string }) => string>> = {
  manifest: ({ owner }) => `format: nexgile.agents/v1
name: my-agent
version: "0.1.0"
title: My agent
description: Write here in one or two sentences what these agents do.
owner: ${owner}
`,
  agents: ({ id, title, first }) => `id: ${id}
title: ${title}
role: Write here who the agent is, and what it never does.
instructions: |
  Write here what the agent does, one step after the other.
model: ${first('models', 'main')}
mode: read
tools: []
${input}output:
  type: object
  properties:
    answer: { type: string, maxLength: 2000 }
  required: [answer]
budget:
  money: { amount: "0.10", currency: EUR }
max_model_calls: 5
max_tool_calls: 5
timeout: 5m
`,
  workflows: ({ id, title }) => `id: ${id}
title: ${title}
time_zone: UTC
case:
  key: \${run.id}
triggers:
  - id: by-hand
    kind: manual
${input}steps:
  - id: done
    title: The end
    kind: end
    result: done
    message: Write here what the person reads at the end.
deadline: 1d
`,
  objects: ({ id, title, owner, day }) => `id: ${id}
title: ${title}
description: Write here what this is in your company.
key: [id]
fields:
  id: { type: string, title: Number }
  status: { type: string, enum: [open, closed] }
${entry(owner, day)}`,
  links: ({ id, title, owner, day, first }) => `id: ${id}
title: ${title}
from: { object: ${first('objects', 'write-the-first-object')}, fields: [id] }
to: { object: ${first('objects', 'write-the-second-object')}, fields: [id] }
many: from
${entry(owner, day)}`,
  things: ({ id, title, owner, day, first, connection }) => `id: ${id}
title: ${title}
description: Write here what this is in your company.
in:
  # One for each source in which it lies, by the name of the connection.
  ${connection}: { object: ${first('objects', 'write-an-object')}, key: id }
leading: ${connection}
${entry(owner, day)}`,
  words: ({ id, title, owner, day }) => `id: ${id}
title: ${title}
description: Write here what people mean when they say this word.
${entry(owner, day)}`,
  matches: ({ id, title, owner, day, first }) => `id: ${id}
title: ${title}
from: { object: ${first('objects', 'write-the-first-object')} }
to: { object: ${first('objects', 'write-the-second-object', 1)} }
compare:
  # The fields of both that say who or what it is. The address and the phone make it surer.
  - { as: name, from: [name], to: [name] }
${entry(owner, day)}`,
  reads: ({ id, title, owner, day, first, connection }) => `id: ${id}
title: ${title}
object: ${first('objects', 'write-an-object')}
connection: ${connection}
call: { method: GET, path: "/items/{id}" }
input:
  type: object
  properties:
    id: { type: string, minLength: 1, maxLength: 40 }
  required: [id]
output:
  type: object
  properties:
    id: { type: string }
    status: { type: string }
  required: [id]
${entry(owner, day)}`,
  rules: ({ id, title, owner, day }) => `id: ${id}
title: ${title}
input:
  type: object
  properties:
    amount: { type: string, format: decimal, currency: EUR }
  required: [amount]
output:
  type: object
  properties:
    allowed: { type: boolean }
  required: [allowed]
table:
  fits: one
  rows:
    - id: small
      when: { amount: { at_most: "100.00" } }
      then: { allowed: true }
    - id: large
      when: { amount: { more: "100.00" } }
      then: { allowed: false }
${entry(owner, day)}`,
  actions: ({ id, title, owner, day, first, connection }) => `id: ${id}
title: ${title}
object: ${first('objects', 'write-an-object')}
connection: ${connection}
call: { method: POST, path: /items }
input:
  type: object
  properties:
    id: { type: string, minLength: 1, maxLength: 40 }
  required: [id]
output:
  type: object
  properties:
    status: { type: string }
  required: [status]
effect: final
undo: null
key: ["\${run.caseId}", "\${input.id}"]
key_sent_as: none
check: { read: ${first('reads', 'write-a-read')}, expect: "\${output.status} == 'done'" }
limit: { max: none, reason: Write here why it needs none }
approval: { when: always, by: ${owner}, deadline: 48h, stand_in: role:write-another-role }
${entry(owner, day)}`,
  numbers: ({ id, title, owner, day, first }) => `id: ${id}
title: ${title}
description: Write here what this number means in your company.
object: ${first('objects', 'write-an-object')}
formula: count()
${entry(owner, day)}`,
  examples: ({ id, title, owner, day, first }) => `id: ${id}
title: ${title}
question: Write here what a person asked.
query: SELECT count(*) FROM ${first('objects', 'write-an-object').replaceAll('-', '_')}
${entry(owner, day)}`,
  // no YAML, so nothing stands in quotes here
  python: () => `def run(input):
    # Write here what the script works out. "input" has the fields of the step.
    return {}
`,
  javascript: () => `export function run(input) {
  // Write here what the script works out. "input" has the fields of the step.
  return {}
}
`,
  policies: ({ first }) => `// Write here in one sentence who may do what, and why.
permit (
  principal == Agent::"${first('agents', 'write-an-agent')}",
  action == Action::"${first('reads', 'write-a-read')}",
  resource
);
`,
  connections: () => `connections:
  my-system:
    kind: http
    title: Write here what this system is
    access: itself
`,
  models: () => `models:
  main:
    description: Write here what this model is for.
`,
  skills: ({ id, title }) => `---
name: ${id}
description: Write here when an agent should read this.
---

# ${title}

Write here what an agent has to know.
`,
  // whoever adds a file to a skill has it already, or writes it
  skillFiles: () => '',
  // a page and a file of XML are texts; the others are made in Word, Excel or PowerPoint
  templates: ({ id }) => (id.endsWith('.html') ? PAGE : id.endsWith('.xml') ? XML : ''),
  // the first line has the names of the columns, and mostly a table comes from a file
  tables: () => 'name,amount\nWrite the first row here,0\n',
  facts: ({ id }) => `id: ${id}
things: {}
facts: []
`,
  documents: ({ id, title }) => `---
id: ${id}
title: ${title}
---

# ${title}

Write here what agents may find, or paste it.
`,
  tests: ({ id, title, first }) => `id: ${id}
title: ${title}
workflow: ${first('workflows', 'write-a-workflow')}
input:
  text: Write here what the workflow gets.
expect:
  result: done
`,
  judges: ({ id, title }) => `id: ${id}
title: ${title}
question: Write here one question about the answer of the agent, which a model can answer from the answer itself.
scale: yes_no
`,
  personas: ({ id, title }) => `id: ${id}
title: ${title}
who: Write here who this person is. For example, a customer who has a train in ten minutes.
writes: Write here how they write. For example, three words at a time and no greeting.
`,
  wishes: ({ id, title, first }) => `id: ${id}
title: ${title}
with: { agent: ${first('agents', 'my-agent')} }
wants: Write here what the person wants, and when they have it.
`,
  notes: ({ id, first, day, owner }) => `id: ${id}
text: Write here what the others should know, or what you want to ask.
at: { workflow: ${first('workflows', 'my-workflow')}, x: 0, y: 0 }
by: ${owner}
on: ${day}
`,
}

/** `day` is today, as the year, the month and the day. */
export function newFile(part: PartName, id: string, files: PackageFiles, day: string): string {
  const here = new Here(files, part, id, undefined)
  const names = (value: unknown): string[] => (value !== null && typeof value === 'object' ? Object.keys(value) : [])
  /** By their names: whatever order the files came in, a new file says the same. */
  const first: Names = (part, otherwise, nth = 0) => (part === 'models' ? names((here.value('models') as { models?: unknown } | undefined)?.models) : [...here.ids(part)].sort())[nth] ?? otherwise
  const owner = (here.value('manifest') as { owner?: unknown } | undefined)?.owner
  /** A name such as 2026 or true needs quotes in YAML, or it is no text. A policy has quotes of its own. */
  const written = (text: string) => (part === 'policies' ? text : onOneLine(text, true))
  return STARTERS[part]({
    day, id: written(id), first: (...named) => written(first(...named)), title: part === 'skills' ? titleOf(id) : written(titleOf(id)),
    owner: typeof owner === 'string' && /^(?:role|person):\S+$/.test(owner) ? owner : 'role:owner',
    connection: written(names((here.value('connections') as { connections?: unknown } | undefined)?.connections)[0] ?? 'my-system'),
  })
}

/** `most`: of this kind. `mostFiles`: of all kinds together. */
export type NoNewFile = { why: 'id'; message: string } | { why: 'exists' } | { why: 'most' | 'mostFiles'; most: number }
/** Why a package cannot get a file of this kind and name, or null. A name that differs from another one only in its capital letters does not exist: names have none. */
export function whyNoNewFile(part: PartName, id: string, paths: Iterable<string>): NoNewFile | null {
  const { after, before, max } = PACKAGE_PARTS[part]
  const problem = after === undefined ? null : idProblemOf(part, id)
  if (problem !== null) return { why: 'id', message: problem }
  const all = [...paths]
  if (all.includes(filePath(part, id))) return { why: 'exists' }
  if (part === 'skillFiles') {
    const own = filePath(part, `${skillOfFile(id).skill}/`)
    if (all.filter((path) => path.startsWith(own) && partOfPath(path)?.part === part).length >= PACKAGE_LIMITS.filesOfSkill) return { why: 'most', most: PACKAGE_LIMITS.filesOfSkill }
  } else if (after !== undefined && all.filter((path) => path.startsWith(before) && path.endsWith(after)).length >= max) return { why: 'most', most: max }
  return all.length >= PACKAGE_LIMITS.files ? { why: 'mostFiles', most: PACKAGE_LIMITS.files } : null
}
