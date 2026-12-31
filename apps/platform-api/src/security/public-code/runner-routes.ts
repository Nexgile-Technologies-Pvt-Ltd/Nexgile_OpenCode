/**
 * SCN-7, on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client` internal/public-code.ts):
 *
 * POST /internal/v1/runner/public-code         runner.publicCode        600 an hour per runner instance
 * POST /internal/v1/runner/public-code/check   runner.publicCodeCheck   300 an hour per runner instance
 * POST /internal/v1/runner/public-code/lines   runner.publicCodeLines   300 an hour per runner instance
 *
 * The workspace and the organisation come from the runner's credential, never from the request, and a check is about a repository of that workspace. No
 * answer and no log line holds code.
 */
import type { OrgTx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import type { RunnerPublicCode, RunnerPublicCodeCheck } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { maskWith, secretsIn } from '../../review/secrets.ts'
import { checkCode } from './check.ts'
import { publicCodeEnv } from './env.ts'
import { hitsHeld, putHits, readSettings, repositoryIn } from './store.ts'

type Routes = typeof ROUTES
const LINE_CHARS = 400

export function publicCodeRunnerHandlers(deps: AppDeps): {
  'runner.publicCode': HandlerDef<Routes['runner.publicCode']>
  'runner.publicCodeCheck': HandlerDef<Routes['runner.publicCodeCheck']>
  'runner.publicCodeLines': HandlerDef<Routes['runner.publicCodeLines']>
} {
  const env = publicCodeEnv(deps)
  const who = (ctx: RequestContext): { orgId: string; workspaceId: string } => {
    const p = runnerPrincipal(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { orgId: p.orgId, workspaceId: p.homeWorkspaceId }
  }
  const wanted = async (tx: OrgTx): Promise<RunnerPublicCode> => {
    const s = await readSettings(tx)
    return { isOn: s.isOn, service: s.isOn && s.serviceAddress !== null, waits: s.isOn && s.waitsForCheck }
  }

  return {
    'runner.publicCode': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 }, audit: { none: 'it changes nothing' },
      async handle(ctx, { body }): Promise<RunnerPublicCode> {
        const { orgId, workspaceId } = who(ctx)
        if (!env.enabled(orgId)) return { isOn: false, service: false }
        return deps.db.withOrg(orgId, async (tx) => ((await repositoryIn(tx, workspaceId, body.repositoryId)) ? wanted(tx) : { isOn: false, service: false }), { name: 'publicCode.runner' })
      },
    },
    'runner.publicCodeCheck': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 300, windowSeconds: 3600 }, audit: { none: 'the check itself is the record (public_code_checks), which the page shows' },
      handle: (ctx, { body }): Promise<RunnerPublicCodeCheck> => checkCode(env, who(ctx), body),
    },
    'runner.publicCodeLines': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 300, windowSeconds: 3600 }, audit: { none: 'it completes the record of a check (public_code_checks)' },
      async handle(ctx, { body }): Promise<RunnerPublicCode> {
        const { orgId, workspaceId } = who(ctx)
        return deps.db.withOrg(orgId, async (tx) => {
          const hits = await hitsHeld(tx, workspaceId, body.checkId)
          if (!hits) throw new ApiError('not_found', 'The check was not found.')
          const texts = body.lines.flatMap(({ hit, text }) => (hits[hit] ? [{ path: hits[hit].path, text: text.join('\n') }] : []))
          const mask = maskWith(secretsIn(texts))
          for (const { hit, text } of body.lines) if (hits[hit]) hits[hit] = { ...hits[hit], lines: text.map((line) => mask(line.replaceAll('\u0000', '')).slice(0, LINE_CHARS)) }
          await putHits(tx, body.checkId, hits, body.pullRequest)
          return wanted(tx)
        }, { name: 'publicCode.lines' })
      },
    },
  }
}
