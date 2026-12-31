/**
 * The rules of a Git server behind a relay on the Git settings page (RPO-9, #983), without React: which servers can be chosen, the
 * request, the words for each refusal, and what a connection's card says.
 *
 * What the relay signs in with, the repositories and which of them may be pushed to stand in the relay's own file, so nothing of
 * that is asked here.
 */
import type { CreateConnectionBody, GitConnection, GitInstallation, GitRelay, RotateTokenBody } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import type { FieldProblems } from '../components/use-checked-form'
import { hookState, type ConnectionFunction, type WebhookUse } from './git-model'
import { hostRefusal, type HostRefusal } from './host-connection-model'

export interface RelayGitForm {
  /** `<connectionId>/<ref>`, or empty. */
  server: string
  /** The server's name, for the connection. */
  label: string
}
export type RelayGitField = 'server'

export const emptyRelayGitForm: RelayGitForm = { server: '', label: '' }
export const RELAY_GIT_LABELS: Readonly<Record<RelayGitField, string>> = { server: 'web.settings.git.relay.server' }

export const SERVER_KIND_KEYS: Readonly<Record<GitRelay['servers'][number]['kind'], string>> = {
  gitlab: 'web.settings.git.type.gitlab',
  bitbucket: 'web.settings.git.type.bitbucketServer',
  generic: 'web.settings.git.type.generic',
}

export interface ServerChoice {
  value: string
  name: string
  kind: GitRelay['servers'][number]['kind']
  address: string
  relay: string
  /** The relay was not heard of for a while. */
  relayIsAway: boolean
  lastSeenAt: string | null
  /** What the relay says is wrong with it. */
  problem: string | null
}

export interface ServerChoices {
  /** Relays that were connected, with a Git server or without. */
  relays: number
  servers: ServerChoice[]
  /** The names of those that are connected already. */
  connected: string[]
}

/**
 * The servers to choose from. For a connection that gets another relay (`replacing`) only those with its own address: a relay to another
 * server would be a new connection.
 */
export function serverChoices(relays: readonly GitRelay[], replacing?: Pick<GitInstallation, 'id' | 'provider' | 'connection'>): ServerChoices {
  const servers: ServerChoice[] = []
  const connected: string[] = []
  for (const relay of relays) {
    for (const server of relay.servers) {
      if (replacing && (server.kind !== replacing.provider || !isSameAddress(server.address, replacing.connection?.baseUrl))) continue
      if (server.installationId !== null && server.installationId !== replacing?.id) connected.push(server.name)
      else servers.push({ value: `${relay.connectionId}/${server.ref}`, name: server.name, kind: server.kind, address: server.address, relay: relay.name, relayIsAway: relay.isAway, lastSeenAt: relay.lastSeenAt, problem: server.problem })
    }
  }
  return { relays: relays.length, servers, connected }
}

/** An address as the relay's file has it, and as the platform keeps it. */
function isSameAddress(address: string, baseUrl: string | undefined): boolean {
  const plain = (text: string) => (URL.canParse(text) ? new URL(text).href.replace(/\/+$/, '') : text)
  return baseUrl !== undefined && plain(address) === plain(baseUrl)
}

/** As the server takes a connection's label. */
const LABEL_MAX_CHARS = 80

/** As much of a name as that, without half a character at its end. */
export function labelOf(name: string): string {
  let label = ''
  for (const char of name) {
    if (label.length + char.length > LABEL_MAX_CHARS) break
    label += char
  }
  return label
}

export const relayGitProblems = (form: RelayGitForm): FieldProblems<RelayGitField> => (form.server ? {} : { server: { key: 'web.settings.git.relay.serverMissing' } })

function sourceOf(form: RelayGitForm): { connectionId: string; source: string } {
  const at = form.server.indexOf('/')
  return { connectionId: form.server.slice(0, at), source: form.server.slice(at + 1) }
}
export const connectRelayBody = (form: RelayGitForm): CreateConnectionBody => ({ provider: 'relay', ...sourceOf(form), label: labelOf(form.label) })
export const changeRelayBody = (form: RelayGitForm): RotateTokenBody => ({ relay: sourceOf(form) })

const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  relay_unknown: 'web.settings.git.relay.problem.relayUnknown',
  relay_away: 'web.settings.git.relay.problem.relayAway',
  relay_missing: 'web.settings.git.relay.problem.relayAway',
  busy: 'web.settings.git.relay.problem.cut',
  cut: 'web.settings.git.relay.problem.cut',
  source_not_listed: 'cloud.gitRelay.problem.notNamed',
  host_not_listed: 'cloud.gitRelay.problem.hostNotListed',
  credential_refused: 'cloud.gitRelay.problem.refused',
  address_unknown: 'cloud.gitRelay.problem.addressUnknown',
  unreachable: 'cloud.gitRelay.problem.unreachable',
  wrong_answer: 'cloud.gitRelay.problem.wrongAnswer',
  sent_on: 'cloud.gitRelay.problem.wrongAnswer',
  other_target: 'web.settings.git.relay.problem.otherTarget',
  no_repository: 'web.settings.git.relay.problem.noRepository',
}

/** The words for a refused connection or change; all of them are about the server that was chosen. */
export function relayGitRefusal(error: unknown): HostRefusal<RelayGitField> {
  const server = (key: string): HostRefusal<RelayGitField> => ({ key: 'web.settings.invalid', fieldProblems: { server: { key } } })
  if (reasonOf(error) === 'already_connected') return server('web.settings.git.relay.problem.alreadyConnected')
  const found = hostRefusal<RelayGitField>(error, REFUSAL_KEYS, () => 'server')
  // the relay's connection was removed while this was open
  return codeOf(error) === 'not_found' ? server('web.settings.git.relay.problem.relayUnknown') : found
}

// ── the card ─────────────────────────────────────────────────────────────────

/** What a person does about it, after what is wrong (`shell/relay-state.ts`). */
export function relayHelpKey(reason: string): string {
  if (reason === 'relay_away') return 'web.settings.git.relay.help.away'
  if (reason === 'relay_missing') return 'web.settings.git.relay.help.missing'
  if (reason === 'source_not_listed' || reason === 'host_not_listed' || reason === 'credential_refused') return 'web.settings.git.relay.help.file'
  return 'web.settings.git.relay.help.server'
}

/** Each thing with whether it needs to push, and whether it needs the webhook or is only faster with it. A server without a REST API is for workspaces alone. */
const CLONE = { key: 'web.settings.git.functions.clone' }
const PUSH = { key: 'web.settings.git.functions.push', push: true } as const
const REVIEWS = (follow: string, exports: string, drift: string, ...more: ReadonlyArray<{ key: string }>) =>
  [
    { key: 'web.settings.git.functions.code' },
    { key: 'web.settings.git.functions.pushes', webhook: 'faster' },
    { key: follow, webhook: 'hourly' },
    ...more,
    { key: exports, push: true },
    { key: drift, push: true, webhook: 'needed' },
  ] as const
const FUNCTIONS: Readonly<Record<string, ReadonlyArray<{ key: string; push?: true; webhook?: WebhookUse }>>> = {
  gitlab: [CLONE, PUSH, ...REVIEWS('web.settings.git.functions.follow', 'web.settings.git.functions.export', 'web.settings.git.functions.drift', { key: 'web.settings.git.functions.checks' })],
  bitbucket: [CLONE, { ...PUSH, key: 'web.settings.git.azure.functions.push' }, ...REVIEWS('web.settings.git.azure.functions.follow', 'web.settings.git.azure.functions.export', 'web.settings.git.azure.functions.drift')],
}

/** What the relay's file needs while the relay itself answers; every other problem ends when the relay or the server is reached again. */
const FILE_NEEDS: Readonly<Record<string, string>> = {
  credential_refused: 'web.settings.git.relay.functions.needsToken',
  source_not_listed: 'web.settings.git.relay.functions.needsServer',
  host_not_listed: 'web.settings.git.relay.functions.needsServer',
}

/** What works with a server behind a relay, and what each other thing needs in the relay's file. */
export function relayFunctions(provider: string, connection: Pick<GitConnection, 'canPush' | 'relay'>): ConnectionFunction[] {
  const problem = connection.relay?.problem
  const needs = problem ? FILE_NEEDS[problem] : undefined
  return (FUNCTIONS[provider] ?? [CLONE, PUSH]).map(({ key, push, webhook }) => {
    if (problem) return { key, state: 'token', ...(needs ? { needs } : {}) }
    const hasWebhook = connection.relay?.webhooks === true
    if (push && !connection.canPush) return { key, state: webhook === 'needed' && !hasWebhook ? 'both' : 'scope' }
    return { key, ...hookState(webhook, hasWebhook) }
  })
}
