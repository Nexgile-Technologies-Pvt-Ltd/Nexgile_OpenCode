/** The trials of an installation (HST-1), made from its settings: docs/agents/trial-runtime-operators.md. */
import type { PlatformConfig } from '../../config.ts'
import type { AppDeps } from '../../http/deps.ts'
import { providerFor } from '../../modules/runners/index.ts'
import type { Logger } from '../../observability/logger.ts'
import { caFileReader } from '../../modules/runners/tls-ca-file.ts'
import type { Calls } from './call.ts'
import { MadeUpMachines } from './made-up.ts'
import { machinesOf, type TrialMachines } from './machines.ts'
import { TRIALS_FLAG } from './routes.ts'
import type { TrialsConfig } from './settings.ts'
import type { TrialEnv } from './steps.ts'

/** The place where they run. */
export function trialMachinesFor(config: PlatformConfig, trials: TrialsConfig, logger: Logger): TrialMachines {
  if (trials.provider === 'made-up' || !trials.runners) return new MadeUpMachines({ database: trials.database!, logger })
  return machinesOf(providerFor({ ...config, runners: trials.runners }, logger)!, trials.runners.image)
}

export const trialCalls = (trials: TrialsConfig): Calls => ({
  tlsCa: caFileReader(trials.runners?.tlsCaFile ?? null, () => new Error('STUDIO_TRIALS_RUNNER_TLS_CA_FILE cannot be read')),
  proxy: trials.runners?.dialProxy ?? null,
})

export function trialEnv(deps: Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'flags' | 'keys' | 'logger' | 'notifier' | 'now'>, trials: TrialsConfig, machines: TrialMachines, calls = trialCalls(trials)): TrialEnv {
  return {
    db: deps.db, config: trials, machines, calls, studioAddress: deps.config.publicOrigin, audit: deps.auditSink, notifier: deps.notifier, logger: deps.logger, now: deps.now,
    isOn: (orgId) => deps.flags.isEnabled('studio.enabled', { orgId }) && deps.flags.isEnabled(TRIALS_FLAG, { orgId }),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
}
