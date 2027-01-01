/**
 * Where Git may speak plain HTTP. In development and test everywhere (`true`), because the made-up hosts do. Otherwise at one origin at most: the platform's own, where that one is plain. So it is
 * on a machine of a customer (MCH-9): `http://platform.machine.internal:4101` is a name of the workspace's closed network, which leads into the machine's encrypted connection. Imported code, a
 * server behind a relay and what is pushed in a person's name are found there.
 */
export type PlainHttp = boolean | string

export function plainHttpFor(cfg: { environment: string; platformUrl?: string }): PlainHttp {
  if (cfg.environment === 'development' || cfg.environment === 'test') return true
  const platform = cfg.platformUrl ? new URL(cfg.platformUrl) : null
  return platform?.protocol === 'http:' ? platform.origin : false
}

/** Whether an address is HTTPS, or may be plain. */
export function isHttpAllowed(allow: PlainHttp, address: URL): boolean {
  return address.protocol === 'https:' || (address.protocol === 'http:' && (allow === true || address.origin === allow))
}

/**
 * Git's own rule for it, which knows protocols and no hosts. `user`: for the address that a command names, and for none that something else names, such as a submodule or the answer of a server that
 * sends it on.
 */
export const gitRuleFor = (allow: PlainHttp): 'always' | 'user' | null => (allow === true ? 'always' : allow ? 'user' : null)
