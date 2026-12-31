/** What the parts of the organisation's content rules share (SAF-1): who asks, how the rules lie in the database, and the no of a step. */
import { type OrganizationRules, withSets, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { OrgTx } from '@nexgile/db'
import type { StudioContentRulesConflict, StudioContentRulesRefusal } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { actorOf } from '../projects/routes.ts'
import type { StudioActor } from '../projects/service.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { sealedRules } from './store.ts'

export interface RulesActor extends StudioActor {
  userId: string
  /** The right to write the rules, which is that of whoever connects Runtimes. */
  mayWrite: boolean
  mayApprove: boolean
  /** They, and the program that acts for them, may read the audit log, so also who changed a setting of a Runtime (GRD-1). */
  seesNames: boolean
  /** A person at a page, and no program with a token of theirs: whoever may write or approve sees the words of a secret list there. */
  isAtPage: boolean
}

/** Also on a route without a transaction of its own. */
export function rulesActor(ctx: RequestContext): RulesActor {
  const member = ctx.org!.standing
  return { ...actorOf(ctx), mayWrite: memberAllows(member, 'studio.runtime.manage'), mayApprove: memberAllows(member, 'studio.release.approve'), seesNames: memberAllows(member, 'audit.read') && (!('scopes' in ctx.principal) || scopesCover(ctx.principal.scopes, 'audit.read')), isAtPage: ctx.principal.kind === 'user' }
}

export const seesSecrets = (actor: Pick<RulesActor, 'isAtPage' | 'mayWrite' | 'mayApprove'>): boolean => actor.isAtPage && (actor.mayWrite || actor.mayApprove)

export const RULES_LABEL = 'studio-content-rules'
export const RULES_FILE_LABEL = 'studio-content-rules-file'

export async function seal(env: Pick<ReleaseEnv, 'encryptForOrg'>, tx: OrgTx, label: string, id: string, bytes: Uint8Array): Promise<Uint8Array> {
  return packEncrypted(await env.encryptForOrg(tx, { label, id }, bytes))
}
export async function unseal(env: Pick<ReleaseEnv, 'decryptForOrg'>, tx: OrgTx, label: string, id: string, sealed: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(sealed)))
}
/** As somebody wrote them, with the ready sets beside them (SAF-8). */
export async function rulesOf(env: Pick<ReleaseEnv, 'decryptForOrg'>, tx: OrgTx, { id }: { id: string }): Promise<WrittenRules> {
  return JSON.parse(new TextDecoder().decode(await unseal(env, tx, RULES_LABEL, id, await sealedRules(tx, id)))) as WrittenRules
}
/** What holds with this version: its own rules and those of its sets. That is what a text is looked at with, and what is signed. */
export const holdsOf = async (env: Pick<ReleaseEnv, 'decryptForOrg'>, tx: OrgTx, row: { id: string }): Promise<OrganizationRules> => withSets(await rulesOf(env, tx, row))

/** 409 of a step. The page reads the reason, and shows how the version is now. */
export const refuseStep = (reason: StudioContentRulesRefusal, message: string, more: Omit<StudioContentRulesConflict, 'reason'> = {}): ApiError =>
  new ApiError('conflict', message, { details: { reason, ...more } satisfies StudioContentRulesConflict })
