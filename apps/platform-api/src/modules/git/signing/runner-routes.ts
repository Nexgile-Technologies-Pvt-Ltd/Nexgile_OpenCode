/**
 * PRQ-7, on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client`
 * internal/commit-signing.ts):
 *
 * POST /internal/v1/runner/commit-signing        runner.commitSigning          600 an hour per runner instance
 * POST /internal/v1/runner/commit-signing/sign   runner.commitSigningSign    6,000 an hour per runner instance (a rebase signs each commit again)
 *
 * The workspace and the organisation come from the runner's credential, never from the request. A no has `details.reason`
 * (`SIGN_REFUSALS`): 404 for a repository of another workspace, 400 for a text that is no commit, 409 for another committer and for a key that is gone. What a
 * workspace asked that it may not is in the audit log, about once in ten minutes for each workspace and reason, with the person whom it named while they work
 * there: a runner that was taken over puts nobody else's name there.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { SIGNED_COMMIT_MAX, type SignRefusal } from '@nexgile/platform-client/internal'
import { worksHere } from '../../../cowork/access.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../../runners/control-handlers.ts'
import { commitSigningOf, signCommit } from './workspace.ts'

type Routes = typeof ROUTES
const TOLD_SECONDS = 600

const WORDS: Record<SignRefusal, string> = {
  not_here: 'This repository is not one of this workspace.',
  not_a_commit: 'Only commits are signed here.',
  committer: 'The committer of this commit is not the account that signs here.',
  no_key: 'No key signs commits here now.',
}

export function commitSigningRunnerHandlers(deps: AppDeps): {
  'runner.commitSigning': HandlerDef<Routes['runner.commitSigning']>
  'runner.commitSigningSign': HandlerDef<Routes['runner.commitSigningSign']>
} {
  const { commitSigning: signing, personGit: people, db } = deps
  return {
    'runner.commitSigning': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it changes nothing, and answers public halves only' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId, ownMachineId = null } = runnerPrincipal(ctx)
        const provider = deps.runners.providerOf({ orgId, ownMachineId })
        const userId = body.userId?.toLowerCase() ?? null
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return db.withOrg(
          orgId,
          (tx) => commitSigningOf({ config: deps.config, people, signing, now: deps.now(), reachable: (url) => provider?.reachableFromRunner(url) ?? url }, tx, homeWorkspaceId, userId),
          { ...(userId ? { userId } : {}), name: 'git.signing.runner' },
        )
      },
    },
    'runner.commitSigningSign': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 6000, windowSeconds: 3600 },
      audit: { none: 'the commits stand under Settings, Git; what is refused is audited as git.commit_signature_refused' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        const userId = body.userId?.toLowerCase() ?? null
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const commit = Buffer.from(body.commit, 'base64')
        const signed = commit.byteLength > SIGNED_COMMIT_MAX
          ? { refused: 'not_a_commit' as const }
          : await db.withOrg(orgId, (tx) => signCommit({ people, signing, now: deps.now() }, tx, { orgId, workspaceId }, { userId, repositoryId: body.repositoryId.toLowerCase(), commit }), { ...(userId ? { userId } : {}), name: 'git.signing.sign' })
        if ('signature' in signed) return { signature: signed.signature }
        const { refused: reason } = signed
        ctx.log.warn('A commit was not signed', { event: 'git.commit_signature_refused', org_id: orgId, workspace_id: workspaceId, reason })
        // nobody tried anything when the key was taken away a moment ago
        if (reason !== 'no_key' && (await deps.rateLimitStore.hit(`git.signing.refused:${workspaceId}:${reason}`, 1, TOLD_SECONDS)).allowed) {
          await db.withOrg(
            orgId,
            async (tx) => deps.auditSink.record({
              action: 'git.commit_signature_refused', orgId: tx.orgId, actor: userId && (await worksHere(tx, workspaceId, userId, new Date(deps.now()))) ? { type: 'user', id: userId } : { type: 'system', id: null }, target: { type: 'workspace', id: workspaceId }, outcome: 'denied',
              details: { reason }, requestId: ctx.requestId,
            }, tx),
            { name: 'git.signing.refused' },
          )
        }
        throw new ApiError(reason === 'not_here' ? 'not_found' : reason === 'not_a_commit' ? 'validation_failed' : 'conflict', WORDS[reason], { details: { reason } })
      },
    },
  }
}
