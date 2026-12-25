/** The whole package in code. */
import { PACKAGE, WRITES, type PackageDescription, type PackageSpec } from './agent.ts'
import { writeProject } from './build.ts'
import { DescriptionError, isGroup } from './entry.ts'
import { callerPlace } from './place.ts'

/**
 * The package: its head, its connections, its models and what it holds. A project exports it as its default, and `build` writes the files.
 *
 * @example
 * export default agentPackage({
 *   name: 'refund', version: '1.0.0', title: 'Refund a customer', description: 'A customer asks for money back in a letter.',
 *   owner: role('finance-head'),
 *   connections: { ledgerly: { kind: 'http', access: 'itself' } }, models: { main: {} },
 *   contents: [refund, largeRefund, refundPolicy],
 * })
 */
export function agentPackage(spec: PackageSpec): PackageDescription {
  if (!isGroup(spec)) throw new DescriptionError('agentPackage() takes an object with the head of the package: name, version, title, description, owner and contents.')
  const description: PackageDescription = Object.freeze({ name: spec.name, [PACKAGE]: Object.freeze({ spec, place: callerPlace() }), [WRITES]: () => writeProject(description) })
  return description
}
