/** Small packages for tests that start runs. */

/** A workflow of one step, `returns` unless `text` says another id. The key of its cases is the number of an order. `more`: lines with more fields of its input. */
export const workflow = ({ id = 'returns', key = '${input.order}', keep = '', triggers = '- { id: by-hand, kind: manual }\n  - { id: from-shop, kind: api }', zone = 'Europe/Berlin', about = '', more = '', needs = 'order' } = {}): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: Take back an order
${about && `description: ${about}\n`}time_zone: ${zone}
case: { key: "${key}"${keep && `, keep: ${keep}`} }
triggers:
  ${triggers}
input:
  type: object
  properties:
    order: { type: string, maxLength: 2000 }
    pieces: { type: integer, minimum: 1 }
    note: { type: string, maxLength: 100000 }
${more}  required: [${needs}]
steps:
  - { id: done, title: Done, kind: end, result: taken }
deadline: 1d
`,
})

/** The files of a package with these workflows and nothing else, for `testRelease`. Its one test is a must, as a release needs one before it can be active. */
export function packageOf(files: Record<string, string> = workflow(), name = 'orders'): Map<string, Uint8Array> {
  const manifest = `format: nexgile.agents/v1\nname: ${name}\nversion: "0.0.0"\ntitle: Orders\ndescription: What comes back to the shop.\nowner: role:shop-lead\n`
  const id = Object.keys(files)[0]!.slice('workflows/'.length, -'.yaml'.length)
  const test = `id: comes-back\ntitle: An order comes back\nworkflow: ${id}\ninput: { order: "A-1" }\nmust: true\nexpect: { result: taken }\n`
  return new Map(Object.entries({ 'agent-package.yaml': manifest, 'tests/comes-back.yaml': test, ...files }).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
