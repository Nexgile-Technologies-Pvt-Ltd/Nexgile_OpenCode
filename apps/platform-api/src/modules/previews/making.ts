/** A new preview address (SHW-2): asked for by a person, or by the workspace's runner for a thread whose pull request is open. */
import type { OrgTx } from '@nexgile/db'
import { audiencesWithin, placeIn, PREVIEW_MAX_DAYS, type PreviewAudience, PREVIEWS_PER_WORKSPACE, type ROUTES, withoutBidiControls } from '@nexgile/platform-client'
import { personOfEditor, type RunnerPreviewResponse } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { rulesFor, within } from '../rule-sets/hold.ts'
import { getWorkspace } from '../runners/store.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { PREVIEWS_LINKS_JOB } from './links.ts'
import { newPreviewName } from './names.ts'
import { endPreview, type EndedBy, PREVIEWS_FLAG } from './service.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import { findPreview, insertPreview, type KeptRules, openPreviewOfApp, openPreviews, type PreviewRow, reachOf, readRules } from './store.ts'

/** A name that is taken is made up again. */
const NAME_TRIES = 8

export interface AppToShare {
  owner: string
  port: number
  chat: string | null
  title: string | null
  command: string | null
  branch: string | null
}

export const mostDays = ({ rules }: KeptRules, config: Pick<PreviewsConfig, 'days'>): number => Math.min(rules.days, config.days, PREVIEW_MAX_DAYS)

/** One after another, so that two who share at once see each other. Then the app's address as it is now, if it has one. */
export async function lookBeforeMaking(tx: OrgTx, workspaceId: string, app: Pick<AppToShare, 'owner' | 'port'>): Promise<PreviewRow | null> {
  await tx.named('previews.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`previews:${workspaceId}`}, 0))`
  return openPreviewOfApp(tx, workspaceId, app.port, app.owner)
}

/** Makes it, with its row in the audit log. `there`: what `lookBeforeMaking` said, when it ran out. */
export async function makePreview(deps: Pick<AppDeps, 'auditSink'>, tx: OrgTx, of: {
  workspaceId: string
  app: AppToShare
  there: PreviewRow | null
  audience: PreviewAudience
  people: readonly string[]
  passwordHash: string | null
  namesVisitors: boolean
  inPullRequest: boolean
  /** The runner asked, so it need not be told. */
  isTold?: boolean
  days: number
  at: Date
  /** In whose name the address stands: it ends when they may not share any more. */
  maker: string
  by: EndedBy
}): Promise<PreviewRow> {
  const { workspaceId, app, at, by } = of
  if (of.there) await endPreview(deps.auditSink, tx, of.there.id, at, 'expired', { actor: { type: 'system', id: 'previews.create' } })
  if ((await openPreviews(tx, workspaceId, at)).length >= PREVIEWS_PER_WORKSPACE) throw new ApiError('limit_reached', `A workspace shares at most ${PREVIEWS_PER_WORKSPACE} apps at once. End one first.`, { details: { limit: 'previews_per_workspace', max: PREVIEWS_PER_WORKSPACE } })
  const id = Bun.randomUUIDv7(undefined, at.getTime())
  const said = (text: string | null, most: number): string | null => withoutBidiControls(text ?? '').trim().slice(0, most) || null
  for (let tries = 0; ; tries++) {
    const isMade = await insertPreview(tx, {
      id, workspaceId, name: newPreviewName(), port: app.port, appOwner: app.owner, sessionId: app.chat, title: said(app.title, 200), command: said(app.command, 500), branch: said(app.branch, 300),
      audience: of.audience, people: of.people, passwordHash: of.passwordHash, namesVisitors: of.namesVisitors, inPullRequest: of.inPullRequest, linkDue: of.inPullRequest && !of.isTold, createdBy: of.maker, createdAt: at, expiresAt: new Date(at.getTime() + of.days * 86_400_000),
    })
    if (isMade) break
    if (tries >= NAME_TRIES) throw new ApiError('unavailable', 'No free name was found. Try again.')
  }
  await deps.auditSink.record({
    orgId: tx.orgId, actor: by.actor, action: 'preview.created', target: { type: 'preview', id }, outcome: 'success',
    details: { workspace_id: workspaceId, port: app.port, audience: of.audience, names_visitors: of.namesVisitors, days: of.days }, requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null,
  }, tx)
  return (await findPreview(tx, workspaceId, id))!
}

/** Threads of one workspace that open their pull requests. */
const ASKS: RateLimitRule = { key: 'org', limit: 120, windowSeconds: 60 }

export function runnerPreviewHandlers(deps: AppDeps): { 'runner.previews.create': HandlerDef<(typeof ROUTES)['runner.previews.create']> } {
  return {
    'runner.previews.create': {
      authz: runnerRoute,
      rateLimit: ASKS,
      audit: { none: 'the previews module writes its own audit row (preview.created) in the transaction of the change' },
      async handle(ctx, { body }): Promise<RunnerPreviewResponse> {
        // The app of a thread on a machine of its own is shared for its workspace, which hears of it: the address ends there, and stands in its texts
        const { orgId, homeWorkspaceId: workspaceId, workspaceId: from } = runnerPrincipal(ctx)
        const isTold = from === workspaceId
        const config = deps.config.previews
        // A person's editor is nobody's app, whatever a runner says
        if (!config || !deps.flags.isEnabled(PREVIEWS_FLAG, { orgId }) || personOfEditor(body.owner) !== null) return { preview: null }
        const made = await deps.db.withOrg(orgId, async (tx) => {
          const app: AppToShare = { owner: body.owner, port: body.port, chat: body.sessionId, title: body.title, command: body.command, branch: body.branch ?? null }
          const there = await lookBeforeMaking(tx, workspaceId, app)
          const at = new Date(deps.now())
          // Somebody shared it by hand. What they chose stands, also when the link was not to be in the pull request
          if (there && there.expiresAt > at) return there.inPullRequest ? there : null
          const workspace = await getWorkspace(tx, workspaceId)
          const rules = await readRules(tx)
          // For the workspace's owner, whose workstream says so, and with their right
          if (!workspace || workspace.state === 'deleted') return null
          const audiences = audiencesWithin(within(reachOf(rules.rules, placeIn('owner', { role: 'editor' })), await rulesFor(tx, { workspaceId, people: [workspace.ownerUserId] })))
          if (audiences.length === 0) return null
          const made = await makePreview(deps, tx, {
            workspaceId, app, there, audience: audiences.includes('org') ? 'org' : 'workspace', people: [], passwordHash: null, namesVisitors: false, inPullRequest: true, isTold, days: mostDays(rules, config), at,
            maker: workspace.ownerUserId, by: { actor: { type: 'system', id: 'previews.runner' }, requestId: ctx.requestId },
          })
          if (!isTold) await deps.runners.queue.enqueue({ kind: PREVIEWS_LINKS_JOB, orgId, payload: {} }, tx)
          return made
        }, { name: 'previews.runner_create' })
        return { preview: made && { url: `${previewOrigin(config, made.name)}/`, until: made.expiresAt.toISOString() } }
      },
    },
  }
}
