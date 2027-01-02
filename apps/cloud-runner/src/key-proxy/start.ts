/**
 * RUN-20: starts the runner's key proxy and sets the broker the agent backends ask for grants
 * (`@nexgile/shared/agent/key-broker`). From then on no agent process the runner starts holds a provider key: Pi and
 * the Claude Code CLI get a per-session token and the proxy's address, and the proxy puts the key in.
 */
import { setAgentKeyBroker } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import { createRunnerKeyBroker, type RunnerKeyBrokerOptions } from './broker.ts'
import { startKeyProxy, type AwsCredentials, type KeyProxy, type KeyProxyOptions, type KeyProxyOutcome, type PeerEnviron } from './proxy.ts'
import { withStandIns, type StandIns } from './stand-ins.ts'

export interface RunnerKeyProxyOptions {
  connection: (slug: string) => LlmConnection | null
  loadKey: (slug: string) => Promise<string | null>
  keyRefused?: RunnerKeyBrokerOptions['keyRefused']
  /** A Bedrock connection's access keys (RUN-23). */
  loadAwsCredentials?: (slug: string) => Promise<(AwsCredentials & { region?: string }) | null>
  /** A Vertex AI connection's pasted service account key (RUN-23). */
  loadServiceAccount?: (slug: string) => Promise<string | null>
  piBaseUrls: (provider: string) => readonly string[]
  /** Subscription sign-ins the runner keeps (RUN-23): what the policy offers, and each connection's sign-in. */
  signIns?: RunnerKeyBrokerOptions['signIns']
  httpHosts?: readonly string[]
  /** RUN-23 tests: provider hosts answered by local stand-ins (`NEXGILE_TEST_PROVIDER_STANDINS`). */
  standIns?: StandIns
  onOutcome?: (outcome: KeyProxyOutcome) => void
  /** Budgets in money (CTL-1) and the limits of tasks (AUT-5): `isOn` while connections without a key have to come this way too. */
  spending?: { isOn: () => boolean; pass: NonNullable<KeyProxyOptions['spending']> }
  /** The rules for messages (CTL-13): `isOn` while the workspace has some, for the same reason. */
  look?: { isOn: () => boolean; pass: NonNullable<KeyProxyOptions['look']> }
  /** For tests: how a connection's process is found (default: `/proc` on Linux). */
  peerEnviron?: PeerEnviron | false
}

export interface RunnerKeyProxy {
  readonly proxy: KeyProxy
  /** Ends a session's grants (the session was deleted or its agent stopped). */
  revokeSession(sessionId: string): void
  /** Unsets the broker and closes the proxy: agent processes started after this hold no grant. */
  stop(): Promise<void>
}

export async function startRunnerKeyProxy(opts: RunnerKeyProxyOptions): Promise<RunnerKeyProxy> {
  const proxy = await startKeyProxy({
    ...(opts.standIns?.size ? { fetch: withStandIns(fetch, opts.standIns) } : {}),
    ...(opts.onOutcome ? { onOutcome: opts.onOutcome } : {}),
    ...(opts.spending ? { spending: opts.spending.pass } : {}),
    ...(opts.look ? { look: opts.look.pass } : {}),
    ...(opts.peerEnviron !== undefined ? { peerEnviron: opts.peerEnviron } : {}),
  })
  const broker = createRunnerKeyBroker({
    proxy,
    connection: opts.connection,
    loadKey: opts.loadKey,
    ...(opts.keyRefused ? { keyRefused: opts.keyRefused } : {}),
    ...(opts.loadAwsCredentials ? { loadAwsCredentials: opts.loadAwsCredentials } : {}),
    ...(opts.loadServiceAccount ? { loadServiceAccount: opts.loadServiceAccount } : {}),
    piBaseUrls: opts.piBaseUrls,
    ...(opts.httpHosts ? { httpHosts: opts.httpHosts } : {}),
    ...(opts.standIns ? { standIns: opts.standIns } : {}),
    ...(opts.signIns ? { signIns: opts.signIns } : {}),
    keyless: () => (opts.spending?.isOn() ?? false) || (opts.look?.isOn() ?? false),
  })
  setAgentKeyBroker(broker)
  let stopped = false
  return {
    proxy,
    revokeSession: sessionId => broker.revokeSession(sessionId),
    async stop() {
      if (stopped) return
      stopped = true
      setAgentKeyBroker(null)
      await proxy.stop()
    },
  }
}
