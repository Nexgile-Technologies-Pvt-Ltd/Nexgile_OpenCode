/**
 * The runner's AI provider variables (RUN-11), read by config.ts at start. config.ts must load no engine module, so
 * this file imports only `cloud-endpoint-url.ts`, which imports nothing, and a type.
 *
 * - `NEXGILE_DEV_ENDPOINT_HOSTS`: a comma list of exact `host:port` entries (lower case, port required, no `*`) whose
 *   addresses the provider setup accepts although they are local or private and not `https:` (the local stack's fake
 *   model, `checkCloudEndpointUrl`'s `allowHosts`). Only in `development` and `test`; unset in `development` means
 *   {@link DEV_ENDPOINT_HOSTS_DEFAULT} (OPS-01's `runner-fake-llm`), unset in `test` means none. Set in `staging` or
 *   `production`, the runner stops at start with exit code 78 and {@link DEV_ENDPOINT_HOSTS_ONLY}.
 * - `NEXGILE_TEST_ENABLED_SIGNINS`: a comma list of `claude`, `chatgpt` and `copilot` that a test build turns on
 *   whatever `CLOUD_SIGNIN_POLICY` says (`signin-policy.ts`); only with `NEXGILE_ENV=test`.
 */
import { parseAllowHosts } from '@nexgile/shared/config/cloud-endpoint-url'
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'

export const DEV_ENDPOINT_HOSTS_ENV = 'NEXGILE_DEV_ENDPOINT_HOSTS'
/** The local stack's fake model, on the runner's machine and from inside a container. */
export const DEV_ENDPOINT_HOSTS_DEFAULT: readonly string[] = Object.freeze(['127.0.0.1:4120', 'host.docker.internal:4120'])
export const DEV_ENDPOINT_HOSTS_ONLY = 'NEXGILE_DEV_ENDPOINT_HOSTS is allowed only in development and test'
export const DEV_ENDPOINT_HOSTS_FORMAT = 'NEXGILE_DEV_ENDPOINT_HOSTS must be a comma list of host:port entries (lower case, with a port, no *)'

export const TEST_SIGNINS_ENV = 'NEXGILE_TEST_ENABLED_SIGNINS'
export const TEST_SIGNINS_ONLY = 'NEXGILE_TEST_ENABLED_SIGNINS is allowed only when NEXGILE_ENV is test'
export const TEST_SIGNINS_FORMAT = 'NEXGILE_TEST_ENABLED_SIGNINS must be a comma list of claude, chatgpt and copilot'

const KINDS: readonly CloudSignInKind[] = ['claude', 'chatgpt', 'copilot']

/** The variable's value as a list (empty entries dropped). */
const listOf = (raw: string | undefined): string[] => (raw ?? '').split(',').map(part => part.trim()).filter(Boolean)

/**
 * `NEXGILE_DEV_ENDPOINT_HOSTS` for `environment`: the entries, or the problem line config.ts prints (never the
 * value). An unknown environment (config.ts names that problem itself) gets none.
 */
export function readDevEndpointHosts(raw: string | undefined, environment: string | undefined): { hosts: string[]; problem?: string } {
  const set = raw !== undefined && raw.trim() !== ''
  if (environment !== 'development' && environment !== 'test') return set ? { hosts: [], problem: DEV_ENDPOINT_HOSTS_ONLY } : { hosts: [] }
  if (!set) return { hosts: environment === 'development' ? [...DEV_ENDPOINT_HOSTS_DEFAULT] : [] }
  const hosts = listOf(raw)
  try {
    parseAllowHosts(hosts)
  } catch {
    return { hosts: [], problem: DEV_ENDPOINT_HOSTS_FORMAT }
  }
  return { hosts: [...new Set(hosts)] }
}

/** `NEXGILE_TEST_ENABLED_SIGNINS` as kinds; throws on an unknown name (config.ts turns that into a start refusal). */
export function parseTestSignIns(raw: string | undefined): CloudSignInKind[] {
  const out: CloudSignInKind[] = []
  for (const part of listOf(raw)) {
    if (!KINDS.includes(part as CloudSignInKind)) throw new Error(`${TEST_SIGNINS_ENV}: ${JSON.stringify(part.slice(0, 40))} is not claude, chatgpt or copilot`)
    if (!out.includes(part as CloudSignInKind)) out.push(part as CloudSignInKind)
  }
  return out
}

/** `NEXGILE_TEST_ENABLED_SIGNINS` for `environment`: the kinds, or the problem line config.ts prints. */
export function readTestSignIns(raw: string | undefined, environment: string | undefined): { kinds: CloudSignInKind[]; problem?: string } {
  if (raw === undefined || raw.trim() === '') return { kinds: [] }
  if (environment !== 'test') return { kinds: [], problem: TEST_SIGNINS_ONLY }
  try {
    return { kinds: parseTestSignIns(raw) }
  } catch {
    return { kinds: [], problem: TEST_SIGNINS_FORMAT }
  }
}
