/**
 * CTL-8 (#2388): the own secrets of a person, the runner's side (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/personal-secrets   runner.personalSecrets   what the commands of one person get in this workspace
 *
 * The platform looks each time whether the person works in the workspace now, and what the organisation allows. The runner asks at the start of a person's
 * work and again when `personalSecretsVersion` of the heartbeat is another one.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { ENV_SECRET_NAME, SECRET_VALUE_MAX_BYTES } from '../schemas/secrets.ts'

export const PERSONAL_SECRETS_ROUTE = 'personal-secrets'

export const RunnerPersonalSecretsRequest = z.strictObject({ person: z.uuid() })
export type RunnerPersonalSecretsRequest = z.infer<typeof RunnerPersonalSecretsRequest>

const Name = z.string().regex(ENV_SECRET_NAME)

export const RunnerPersonalSecrets = z.object({
  /** Another one whenever something else is in here. */
  version: z.string().min(1).max(64),
  env: z.record(Name, z.string().max(SECRET_VALUE_MAX_BYTES)),
  /** When the first of them ends; null: none does. */
  nextEnd: z.iso.datetime({ offset: true }).nullable(),
  /** False: the person has no place in the workspace any more, so a shell of theirs that is open there ends. True also for somebody who was not there today. */
  isHere: z.boolean().optional(),
})
export type RunnerPersonalSecrets = z.infer<typeof RunnerPersonalSecrets>
