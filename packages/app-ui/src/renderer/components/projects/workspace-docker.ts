/** The rules behind the card "Docker" of a workstream's Environment (MCH-5): sizes, the packages that somebody typed, and the sign-in to registries. */
import { isSystemPackageName, SYSTEM_PACKAGES_MAX, type WorkspaceMachineState } from '@nexgile/shared/protocol'

/** The secret of a workstream that `docker`, Compose, Buildx and Testcontainers read the sign-ins from. */
export const REGISTRY_SECRET = 'DOCKER_AUTH_CONFIG'
/** How Docker calls its own registry in that text. */
const DOCKER_HUB = 'https://index.docker.io/v1/'

const GIB = 1024 ** 3
const MIB = 1024 ** 2

/** "3.1 GB", "412 MB": 1024-based, as the limits of memory and disk are. */
export function machineBytes(bytes: number, locale?: string): string {
  const [value, unit] = bytes >= GIB ? [bytes / GIB, 'gigabyte'] : [bytes / MIB, 'megabyte']
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: unit === 'gigabyte' && value < 100 ? 1 : 0 }).format(value)
}

/** Nothing is shown where the host has no such state, and while the organisation has neither. */
export function showsMachine(state: WorkspaceMachineState | null): state is WorkspaceMachineState {
  return state !== null && !(state.docker.status === 'off' && state.packages.status === 'off')
}

export interface TypedPackages {
  names: string[]
  /** The first word that is not the name of a package. */
  wrong?: string
  tooMany?: boolean
}

/** What somebody typed or pasted, also a whole `sudo apt-get install -y libvips postgresql-client`. */
export function typedPackages(text: string): TypedPackages {
  const words = text.replace(/^\s*(sudo\s+)?(apt-get|apt)\s+install\s/, ' ').split(/[\s,;]+/).filter((word) => word !== '' && !/^-{1,2}[a-z]/.test(word))
  const names = [...new Set(words)]
  const wrong = names.find((name) => !isSystemPackageName(name))
  return { names, ...(wrong !== undefined ? { wrong } : {}), ...(names.length > SYSTEM_PACKAGES_MAX ? { tooMany: true } : {}) }
}

export interface RegistrySignIn {
  /** Stable React key */
  key: string
  registry: string
  user: string
  token: string
}

let counter = 0
export const newSignIn = (): RegistrySignIn => ({ key: `registry-${++counter}`, registry: '', user: '', token: '' })

/** The registry as Docker names it: `ghcr.io`, `registry.example.com:5000`; null: no address. */
export function registryKey(typed: string): string | null {
  const host = typed.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (['docker.io', 'index.docker.io', 'hub.docker.com', 'registry-1.docker.io', 'www.docker.com'].includes(host)) return DOCKER_HUB
  return host.length <= 253 && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(host) && (host.includes('.') || host.includes(':') || host === 'localhost') ? host : null
}

export type SignInProblem = 'registry' | 'user' | 'token' | 'twice'

/** Why a line cannot be saved, or null. A user's name with a colon would end at the colon. */
export function signInProblem(line: RegistrySignIn, lines: readonly RegistrySignIn[]): SignInProblem | null {
  const key = registryKey(line.registry)
  if (!key) return 'registry'
  if (!line.user.trim() || line.user.includes(':')) return 'user'
  if (!line.token) return 'token'
  return lines.some((other) => other !== line && registryKey(other.registry) === key) ? 'twice' : null
}

/** The value of the secret, in the only form that Docker takes from a variable. */
export function registrySecret(lines: readonly RegistrySignIn[]): string {
  const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
  return JSON.stringify({ auths: Object.fromEntries(lines.map((line) => [registryKey(line.registry)!, { auth: base64(`${line.user.trim()}:${line.token.trim()}`) }])) })
}
