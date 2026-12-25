/** Requests of the local stacks to this machine itself, on a machine that sends everything else through a proxy. */
import { PROXY_VARIABLES } from '../local-dev-tunnel.ts'

const LOOPBACK_NO_PROXY = ['127.0.0.1', 'localhost', '::1']

/**
 * With a proxy in the environment, Bun's fetch sends a request for 127.0.0.1 to the proxy too, which cannot reach
 * this machine. Returns the NO_PROXY value that keeps the loopback out of it, or null when nothing needs to change.
 */
export function loopbackNoProxy(env: Readonly<Record<string, string | undefined>>): string | null {
  if (!PROXY_VARIABLES.some(name => env[name])) return null
  const entries = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map(e => e.trim()).filter(Boolean)
  if (entries.includes('*')) return null
  const missing = LOOPBACK_NO_PROXY.filter(host => !entries.includes(host))
  return missing.length > 0 ? [...entries, ...missing].join(',') : null
}
