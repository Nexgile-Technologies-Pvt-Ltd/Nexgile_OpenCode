/** What a package says about flows and agents of other packages, as far as it can be read here (docs/agents/other-packages.md). Whether the other package gives it is compared where both are: in Studio, and in the Runtime. */
import { otherCalls } from '../others/index.ts'
import { filePath } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

export function checkOthers({ pkg }: Known, add: Add): void {
  // a package without its head has no name yet
  const name = (pkg.manifest as Partial<typeof pkg.manifest> | undefined)?.name
  for (const { package: other, kind, id, file, path } of otherCalls(pkg)) {
    if (other !== name) continue
    add({
      code: 'OTHER_PACKAGE_IS_THIS', file, path: [...path, 'package'],
      message: `"${name}" is this package, and not another one.`,
      fix: `Take "package", "release" and "expects" out ${HERE}: then "${id}" is ${kind === 'agent' ? 'an agent' : 'a workflow'} of this package.`,
    })
  }
  for (const part of ['workflows', 'agents'] as const) {
    for (const { id, open_to: openTo = [] } of Object.values(pkg[part])) {
      const index = name === undefined ? -1 : openTo.indexOf(name)
      if (index >= 0) {
        add({
          code: 'OTHER_PACKAGE_IS_THIS', file: filePath(part, id), path: ['open_to', index],
          message: `"${name}" is this package. It uses its own ${part} without "open_to".`,
          fix: openTo.length === 1 ? 'Take "open_to" out, or write the name of the package that may use it.' : `Take "${name}" out ${HERE}.`,
        })
      }
    }
  }
  for (const { id, input, open_to: openTo } of Object.values(pkg.agents)) {
    if (!openTo || input) continue
    add({
      code: 'HELPER_WITHOUT_INPUT', file: filePath('agents', id), path: [],
      message: `Agents of other packages may ask "${id}", and "${id}" does not say what it needs to know.`,
      fix: `Add "input" to ${filePath('agents', id)}: { type: object, properties: { orderId: { type: string } }, required: [orderId] }, with the fields that it needs.`,
    })
  }
}
