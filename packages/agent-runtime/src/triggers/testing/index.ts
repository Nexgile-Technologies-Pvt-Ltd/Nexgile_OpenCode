/** Small packages for tests that start runs. */

/** A workflow of one step, `returns` unless `text` says another id. The key of its cases is the number of an order. `more`: lines with more fields of its input. */
export const workflow = ({ id = 'returns', key = '${input.order}', keep = '', triggers = '- { id: by-hand, kind: manual }\n  - { id: from-shop, kind: api }', zone = 'Europe/Berlin', about = '', more = '', needs = 'order', again = '' } = {}): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: Take back an order
${about && `description: ${about}\n`}time_zone: ${zone}
case: { key: "${key}"${keep && `, keep: ${keep}`}${again && `, again: ${again}`} }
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

/** The one test of the package. It is a must, as a release needs one before it can be active. `input`: what the workflow takes. */
export const packageTest = (workflow = 'returns', input = '{ order: "A-1" }'): Record<string, string> => ({
  'tests/comes-back.yaml': `id: comes-back\ntitle: An order comes back\nworkflow: ${workflow}\ninput: ${input}\nmust: true\nexpect: { result: taken }\n`,
})

/** The files of a package with these workflows and nothing else, for `testRelease`. `head`: more lines of `agent-package.yaml`, such as its `content_rules`. */
export function packageOf(files: Record<string, string> = workflow(), name = 'orders', head = ''): Map<string, Uint8Array> {
  const manifest = `format: nexgile.agents/v1\nname: ${name}\nversion: "0.0.0"\ntitle: Orders\ndescription: What comes back to the shop.\nowner: role:shop-lead\n${head}`
  const id = Object.keys(files)[0]!.slice('workflows/'.length, -'.yaml'.length)
  return new Map(Object.entries({ 'agent-package.yaml': manifest, ...packageTest(id), ...files }).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
