/**
 * MCH-13 (#2338): the runner's side of the sign-in to a cloud account (under PLT-15's rules for runner routes; docs/cloud/cloud-sign-in.md):
 *
 * POST /internal/v1/runner/identity-tokens   runner.identityTokens   the tokens for one piece of work: for every audience that it may have, or for one
 *
 * The heartbeat says `cloudSignInsVersion`: left out while the switch is off, another one when a sign-in that can count in the workspace changed. The runner
 * says whose work it is; organisation and workspace come from its credential, and the platform looks again whether these people are still there.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only.
 */
import { z } from 'zod'
import { CLOUD_SIGN_IN_LIMITS, CloudSettings } from '../schemas/cloud-sign-ins.ts'

/** The part of the route after `/internal/v1/runner/`. */
export const IDENTITY_TOKENS_ROUTE = 'identity-tokens'
/** The version while the switch is on and no sign-in can count. */
export const NO_CLOUD_SIGN_INS = 'none'

export const RunnerIdentityTokensRequest = z.strictObject({
  /** The chat or thread; null for a command of none. */
  thread: z.string().min(1).max(200).nullable(),
  /** What the work comes from (`SessionWork.from`): `person:<id>`, `task:<id>`, `automation:<id>`, `door:<name>`. */
  from: z.array(z.string().min(1).max(300)).max(400),
  /** In which repository it is done, and from which branch it began; null: in none, or in several. */
  repository: z.strictObject({ id: z.uuid(), branch: z.string().min(1).max(255).nullable() }).nullable(),
  /** Only for this audience. Left out: for every one that this work may have. */
  audience: z.string().min(1).max(CLOUD_SIGN_IN_LIMITS.audience).optional(),
})
export type RunnerIdentityTokensRequest = z.infer<typeof RunnerIdentityTokensRequest>

/** Why there is none: nobody allowed this audience for this work, a sign-in is not for work from outside, or somebody who asked for it is not there any more. */
export const IDENTITY_REFUSALS = ['not_allowed', 'outside', 'person_gone'] as const
export const RunnerIdentityTokens = z.object({
  items: z.array(z.object({
    name: z.string().max(CLOUD_SIGN_IN_LIMITS.name),
    settings: CloudSettings,
    audience: z.string(),
    token: z.string().max(20_000),
    /** Seconds since 1970, by the platform's clock, and for how many seconds from now. */
    expiresAt: z.number().int(),
    seconds: z.number().int(),
  })),
  /** With no items: why, and a sentence for whoever reads the command's answer. */
  refusal: z.object({ code: z.enum(IDENTITY_REFUSALS).or(z.string().max(40)), message: z.string().max(1_000) }).optional(),
})
export type RunnerIdentityTokens = z.infer<typeof RunnerIdentityTokens>
