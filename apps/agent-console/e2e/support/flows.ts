/** Workflows without a model, for the page with ready code (TLK-3): each test puts its own ones into an area of `CODE_AREAS` (`apps/agent-runtime/src/__tests__/bench.ts`). */
import type { Bench } from './bench.ts'

const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const TRIGGERS = `triggers:
  - { id: by-hand, title: By hand, kind: manual, open_to: [role:shop-floor] }
  - { id: by-program, title: By a program, kind: api }
`
interface Flow {
  /** What stands after its triggers. */
  rest: string
  /** Of its one test: what goes in, and what comes of it. */
  test: string
}
/** A workflow without a model. */
export const flow = (id: string, name: string, { rest, test: tried }: Flow, triggers = TRIGGERS): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}\ntitle: ${JSON.stringify(name)}\ntime_zone: Europe/Berlin\ncase: { key: "\${run.id}" }\n${triggers}${rest}deadline: 3d\n`,
  'tests/comes-back.yaml': `id: comes-back\ntitle: It goes well\nworkflow: ${id}\nmust: true\n${tried}`,
})
/** `who`: the name of its first field. */
export const parcel = (who = 'receiver'): Flow => ({
  test: `input: { ${who}: Kim, day: "2027-01-04", lines: [{ article: Lamp, count: 1 }] }\nexpect: { result: sent }\n`,
  rest: `input:
  type: object
  properties:
    ${who}: { type: string, maxLength: 60 }
    day: { type: string, format: date }
    lines: { type: array, minItems: 1, items: { type: object, properties: { article: { type: string, maxLength: 60 }, count: { type: integer, minimum: 1 } }, required: [article, count] } }
    note: { type: string, maxLength: 200 }
  required: [${who}, day, lines]
output: { to: "\${input.${who}}" }
steps:
  - { id: over, title: Over, kind: end, result: sent }
`,
})
export const ASKS: Flow = {
  test: 'input: { order: A-1 }\nanswers: [{ step: sure, by: role:shop-floor, value: { note: Broken } }]\nexpect: { result: answered }\n',
  rest: `input: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }
output: { why: "\${steps.sure.output.note}" }
steps:
  - { id: sure, title: Is it sure?, kind: ask, to: role:shop-floor, question: "Take back \${input.order}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }
  - { id: over, title: Over, kind: end, result: answered }
`,
}

/** A workflow of its own for this test. */
export async function own(bench: Bench, rest = parcel(), { name = 'Send a parcel', area = 'syntax', triggers = TRIGGERS } = {}): Promise<{ id: string; pkg: string; path: string }> {
  const [id, pkg] = [unique('send'), unique('parcels')]
  await bench.tell('flows', { area, name: pkg, files: flow(id, name, rest, triggers) })
  return { id, pkg, path: `starts/${pkg}.${id}` }
}
