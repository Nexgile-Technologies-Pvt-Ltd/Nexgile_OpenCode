/** What attack tests need from the process (SCN-6). Behind `cloud.attack_tests`, together with the list of findings. */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { KeyServices } from '../../modules/keys/index.ts'
import type { Logger } from '../../observability/logger.ts'
import type { DomainTxtResolver } from '../../modules/sso/dns.ts'
import { resolverFor } from '../../modules/sso/dns.ts'
import { FINDINGS_FLAG, findingsEnv, type FindingsEnv } from '../findings/index.ts'
import type { AttackTestCheck } from '@nexgile/platform-client'
import type { AttackModel as AttackRunModel, Probe as AttackProbe, ProbeResponse as AttackProbeResponse } from './engine.ts'
import { ATTACK_MODEL_USE, attackModelFor } from './model.ts'
import type { AgainRow } from './store.ts'
import { wikiModels } from '../../wiki/model.ts'

export const ATTACK_TESTS_FLAG = 'cloud.attack_tests' as const

/** The label the proof token is encrypted under, bound to its target row. */
export const PROOF_KEY_LABEL = 'attack-test-proof'

/** The label the per-account sign-in credentials of an agreement are encrypted under, bound to the target row. Write-only: never read back to a person. */
export const ACCOUNT_KEY_LABEL = 'attack-test-account'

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
  /** The list that the holes of a run go into. */
  findings: FindingsEnv
  /**
   * The model that drives a run, built per run: the organisation's own one. `null`, as in a test that sets none: the run
   * ends with `model_unavailable`. That the organisation has no model is found at the first step (`ModelUnavailable`).
   */
  attackModel?: (run: { orgId: string; address: string; checks: readonly AttackTestCheck[]; limitUsd: number; accounts?: readonly string[]; again?: readonly AgainRow[] }) => AttackRunModel | null
  /** How a run's admitted request reaches the target: `safe-fetch`, which refuses metadata and inner addresses even after the gateway admitted the host. Tests stand in for it. */
  attackFetch?: (probe: AttackProbe, addresses?: readonly string[]) => Promise<AttackProbeResponse>
  /** How a run waits for its pace; a fake one in tests. */
  sleep?: (ms: number) => Promise<void>
}

export function attackTestEnv(deps: AppDeps, reach: Partial<TargetReach> = deps.attackTestReach ?? {}): AttackTestEnv {
  const txt = reach?.txt ?? resolverFor(deps.config.sso)
  const models = wikiModels(deps, ATTACK_MODEL_USE)
  const rules = deps.attackTestRules ?? {}
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    keys: deps.keys,
    enabled: (orgId) => deps.flags.isEnabled(ATTACK_TESTS_FLAG, { orgId }) && deps.flags.isEnabled(FINDINGS_FLAG, { orgId }),
    reach: {
      resolve: reach?.resolve ?? rules.resolve ?? (async (host) => (await import('node:dns')).promises.lookup(host, { all: true }).then((rs) => rs.map((r) => r.address))),
      readText:
        reach?.readText ??
        (async (url) => {
          const { safeFetch } = await import('../../http/safe-fetch.ts')
          const answer = await safeFetch(url, { out: 'addresses', method: 'GET', ...rules })
          return { status: answer.status, text: await answer.text() }
        }),
      txt,
    },
    findings: findingsEnv(deps),
    attackModel: (run) => attackModelFor(models, { orgId: run.orgId, checks: run.checks, target: run.address, accounts: run.accounts, again: run.again }),
    attackFetch: async (probe, addresses) => {
      const { safeFetch } = await import('../../http/safe-fetch.ts')
      const hasBody = probe.body !== undefined && probe.method !== 'GET' && probe.method !== 'HEAD'
      const answer = await safeFetch(`https://${probe.host}${probe.path}`, {
        out: 'addresses',
        method: probe.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'HEAD',
        headers: { ...(hasBody ? { 'content-type': 'application/json' } : {}), ...probe.headers },
        ...(hasBody ? { body: JSON.stringify(probe.body) } : {}),
        // a redirect is an answer to look at, and nobody follows it: where it leads to is another request, which the gateway admits or not
        answerRedirect: true,
        // to the address that was checked, not to what the name says a moment later. A made-up network has names only
        pinned: !rules.fetch,
        ...rules,
        ...(addresses && { resolve: async () => addresses }),
      })
      const headers: Record<string, string> = {}
      answer.headers.forEach((value, key) => { headers[key] = value })
      return { status: answer.status, headers, text: await answer.text() }
    },
  }
}
