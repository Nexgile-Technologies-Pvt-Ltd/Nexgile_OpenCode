/** A small package with a script (SBX-2) that asks no system and no model: its tests need a sealed box and nothing else. */
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/deliveries')
export const SCRIPT = 'scripts/days-late.py'
/** The sums of the example in a workflow of their own. */
export const SUMS = `id: sums
title: Work out the days late
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { due: { type: string, format: date }, came: { type: string, format: date } }, required: [due, came] }
steps:
  - id: late
    title: Days late
    kind: script
    language: python
    script: days-late
    input: { type: object, properties: { due: { type: string, format: date }, came: { type: string, format: date }, value: { type: string, format: decimal } }, required: [due, came, value] }
    with: { due: "\${input.due}", came: "\${input.came}", value: "100.00" }
    output: { type: object, properties: { days: { type: integer }, claim: { type: string, format: decimal } }, required: [days, claim] }
output: { days: "\${steps.late.output.days}" }
deadline: 1h
`
const OUTER = `id: outer
title: Start the sums
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: {} }
steps:
  - { id: sums, title: The sums, kind: workflow, workflow: sums, with: { due: "2027-03-01", came: "2027-03-03" } }
output: { days: "\${steps.sums.output.days}" }
deadline: 1h
`
const PLAIN = `id: plain
title: Nothing to work out
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: {} }
steps:
  - { id: end, title: Done, kind: end, result: fine }
deadline: 1h
`
export const TESTS: Readonly<Record<string, string>> = {
  'four-days': 'id: four-days\ntitle: Four days late\nworkflow: sums\ninput: { due: "2027-02-26", came: "2027-03-02" }\nexpect: { output: ["${output.days} == 4"] }\n',
  outer: 'id: outer\ntitle: Another workflow starts the sums\nworkflow: outer\ninput: {}\nexpect: { output: ["${output.days} == 2"] }\n',
  plain: 'id: plain\ntitle: Without a script\nworkflow: plain\ninput: {}\nexpect: { result: fine }\n',
}

/** Writes it into this folder. `script`: another text for `scripts/days-late.py`. */
export function writeScriptPackage(folder: string, { script, tests = Object.keys(TESTS) }: { script?: string; tests?: readonly string[] } = {}): void {
  for (const part of ['tests', 'workflows']) mkdirSync(join(folder, part), { recursive: true })
  for (const part of ['agent-package.yaml', SCRIPT]) cpSync(join(EXAMPLE, part), join(folder, part))
  for (const [name, text] of Object.entries({ sums: SUMS, outer: OUTER, plain: PLAIN })) writeFileSync(join(folder, `workflows/${name}.yaml`), text)
  for (const name of tests) writeFileSync(join(folder, `tests/${name}.yaml`), TESTS[name]!)
  if (script !== undefined) writeFileSync(join(folder, SCRIPT), script)
}
