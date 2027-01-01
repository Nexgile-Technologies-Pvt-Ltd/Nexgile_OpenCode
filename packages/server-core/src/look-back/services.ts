/** The databases beside a cloud workspace (MCH-6), as a proposal of a look back turns one on and off (WIS-6). */
import { type ServicesHere, usualChoice } from '@nexgile/shared/look-back/node'
import type { ISideServicesHost } from '../handlers/side-services-host-interface'

/** Undefined: the organisation has none. */
export function servicesOf(host: Pick<ISideServicesHost, 'state' | 'set'>): ServicesHere | undefined {
  const { isOffered, services } = host.state()
  if (!isOffered) return undefined
  const choiceOf = (kind: Parameters<ServicesHere['isOn']>[0]) => {
    const one = host.state().services.find(one => one.kind === kind) ?? services.find(one => one.kind === kind)
    return one ? { isOn: one.isOn, version: one.version, port: one.port, fill: one.fill, variables: one.variables } : usualChoice(kind)
  }
  return { isOn: kind => choiceOf(kind).isOn, set: (kind, isOn, by) => void host.set(kind, { ...choiceOf(kind), isOn }, by) }
}
