/** The trials of an installation (HST-1), made from its settings: docs/agents/trial-runtime-operators.md. */
import type { PlatformConfig } from '../../config.ts'
import type { AppDeps } from '../../http/deps.ts'
import { providerFor } from '../../modules/runners/index.ts'
import type { Logger } from '../../observability/logger.ts'
import { caFileReader } from '../../modules/runners/tls-ca-file.ts'
import type { Calls } from './call.ts'
import { type DoorMeta, type DoorOf, TrialDoor } from './door.ts'
import { MadeUpMachines } from './made-up.ts'
import { type HostedMachines, machinesOf } from './machines.ts'
import { answerForModel, TRIAL_MODELS_PATH } from './models.ts'
import { TRIALS_FLAG } from './service.ts'
import type { TrialsConfig } from './settings.ts'
import type { TrialEnv } from './steps.ts'

/** The place where they run. */
export function trialMachinesFor(config: PlatformConfig, trials: TrialsConfig, logger: Logger): HostedMachines {
  if (trials.provider === 'made-up' || !trials.runners) return new MadeUpMachines({ database: trials.database!, logger })
  // what the end deletes has no copy anywhere
  const fly = trials.runners.fly && { ...trials.runners.fly, withoutCopies: true as const }
  return machinesOf(providerFor({ ...config, runners: { ...trials.runners, fly } }, logger)!, trials.runners.image)
}

export const trialCalls = (trials: TrialsConfig): Calls => ({
  tlsCa: caFileReader(trials.runners?.tlsCaFile ?? null, () => new Error('STUDIO_TRIALS_RUNNER_TLS_CA_FILE cannot be read')),
  proxy: trials.runners?.dialProxy ?? null,
})

const isOnWith = ({ flags }: Pick<AppDeps, 'flags'>) => (orgId: string): boolean => flags.isEnabled('studio.enabled', { orgId }) && flags.isEnabled(TRIALS_FLAG, { orgId })

/**
 * What the public listener answers before its own routes: whoever comes to the address of a trial, and the machines of the trials that ask for a model. Null: the request is for
 * somebody else. It needs no program that makes trials (`worker`), and is not there without a place for them.
 */
export function trialFront(deps: AppDeps, { trials } = deps.config, more: Pick<DoorOf, 'streamMs'> = {}): ((request: Request, meta: DoorMeta) => Promise<Response> | null) | null {
  if (!trials) return null
  const isOn = isOnWith(deps)
  const door = new TrialDoor({ deps, trials, calls: trialCalls(trials), isOn, ...more })
  return (request, meta) => door.answer(request, meta) ?? (new URL(request.url).pathname.startsWith(`${TRIAL_MODELS_PATH}/`) ? answerForModel({ deps, trials, isOn }, request, meta) : null)
}

export function trialEnv(deps: Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'flags' | 'keys' | 'logger' | 'notifier' | 'now'>, trials: TrialsConfig, machines: HostedMachines, calls = trialCalls(trials)): TrialEnv {
  return {
    db: deps.db, config: trials, machines, calls, studioAddress: deps.config.publicOrigin, nexgileEnv: deps.config.env, audit: deps.auditSink, notifier: deps.notifier, logger: deps.logger, now: deps.now,
    isOn: isOnWith(deps),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
}
