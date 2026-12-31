/** What attack tests need from the process (SCN-6). Behind `cloud.attack_tests`, together with the list of findings. */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { KeyServices } from '../../modules/keys/index.ts'
import type { Logger } from '../../observability/logger.ts'
import type { DomainTxtResolver } from '../../modules/sso/dns.ts'
import { resolverFor } from '../../modules/sso/dns.ts'
import { FINDINGS_FLAG } from '../findings/index.ts'
import type { AttackTestCheck } from '@nexgile/platform-client'
import type { AttackModel as AttackRunModel, Probe as AttackProbe, ProbeResponse as AttackProbeResponse } from './engine.ts'

export const ATTACK_TESTS_FLAG = 'cloud.attack_tests' as const

/** The label the proof token is encrypted under, bound to its target row. */
export const PROOF_KEY_LABEL = 'attack-test-proof'

/** How a target's address is resolved and reached, so tests and the made-up shop can stand in for the network. */
export interface TargetReach {
  /** The addresses a host resolves to (IPv4/IPv6). Throws when it does not resolve. */
  resolve(host: string): Promise<readonly string[]>
  /** Reads the text at an https URL, through the same guards as any outward call (metadata and inner addresses refused). */
  readText(url: string): Promise<{ status: number; text: string }>
  /** TXT records of a name, for DNS proof. */
  txt: DomainTxtResolver
}

export interface AttackTestEnv {
  db: Db
  logger: Logger
  audit: AuditSink
  now(): number
  keys: KeyServices
  /** Both switches, for the organisation: without the list of findings there is nowhere to write a finding. */
  enabled(orgId: string): boolean
  reach: TargetReach
  /** Whether a workspace can be made at all; without one a run stands still. */
  hasRunners: boolean
  /**
   * The model that drives a run, built per run (SCN-6). A real one runs in the runner workspace; left unset here until
   * that adapter lands, so a run stands still with `model_unavailable`. Tests pass a made-up one.
   */
  attackModel?: (run: { address: string; checks: readonly AttackTestCheck[]; limitUsd: number }) => AttackRunModel | null
  /** How a run's admitted request reaches the target (through the runner's egress gateway in a real run). Tests stand in for it. */
  attackFetch?: (probe: AttackProbe) => Promise<AttackProbeResponse>
}

export function attackTestEnv(deps: AppDeps, reach: Partial<TargetReach> = deps.attackTestReach ?? {}): AttackTestEnv {
  const txt = reach?.txt ?? resolverFor(deps.config.sso)
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    keys: deps.keys,
    enabled: (orgId) => deps.flags.isEnabled(ATTACK_TESTS_FLAG, { orgId }) && deps.flags.isEnabled(FINDINGS_FLAG, { orgId }),
    reach: {
      resolve: reach?.resolve ?? (async (host) => (await import('node:dns')).promises.lookup(host, { all: true }).then((rs) => rs.map((r) => r.address))),
      readText:
        reach?.readText ??
        (async (url) => {
          const { safeFetch } = await import('../../http/safe-fetch.ts')
          const answer = await safeFetch(url, { method: 'GET' })
          return { status: answer.status, text: await answer.text() }
        }),
      txt,
    },
    hasRunners: deps.runners.provider !== null,
  }
}
