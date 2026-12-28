/**
 * "Agents at work" of a project (SHL-4): `GET …/agents-at-work` (`specs.projects.agentsAtWork`), which an open home reads again
 * when the project's event stream says that something of it changed, and the first entries for the home itself.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AGENT_WORK_KINDS, AGENT_WORK_LIMITS, type AgentsAtWork, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import { automationActionsOf } from '../../automations/authz.ts'
import type { FlagKey } from '../../flags/registry.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { AGENT_JOB_ACTIONS } from '../agent-jobs/handlers.ts'
import { allowedSpecsActions, findLiveProject, type SpecsAction, type SpecsRole } from '../authz.ts'
import { actorOf, projectResource, READS, traceProject } from '../http.ts'
import { readAgentsAtWork, type WorkEnv, type WorkReader } from './read.ts'

/** What the person may see and have done again; null for somebody with a part of the project and for a guest, who have no such list. */
export function workReader(deps: Pick<AppDeps, 'flags' | 'now'>, orgId: string, who: { userId: string; role: SpecsRole; allowed: ReadonlySet<SpecsAction>; areas?: boolean | undefined; guest?: boolean | undefined }): WorkReader | null {
  if (who.areas || who.guest) return null
  const { userId, role, allowed } = who
  const on = (flag: FlagKey) => deps.flags.isEnabled(flag, { orgId, userId })
  return {
    userId,
    role,
    now: deps.now(),
    chats: on('specs.agent_chat'),
    steps: on('specs.run_steps'),
    mayRun: {
      items: allowed.has('workItem.write') && on('specs.run_in_cloud'),
      automations: automationActionsOf(role)?.has('automations.manage') === true && on('specs.automations'),
      recovery: allowed.has('document.edit') && on('specs.recovery_runs'),
      jobs: (kind) => allowed.has(AGENT_JOB_ACTIONS[kind]) && on('specs.agent_drafting'),
    },
  }
}

/** The first of the list for the home: in a transaction of its own, so that nothing else of the page waits for it or fails with it. */
export async function homeAgentsAtWork(env: WorkEnv & { db: Pick<Db, 'withOrg'> }, orgId: string, projectId: string, reader: WorkReader): Promise<AgentsAtWork> {
  try {
    return await env.db.withOrg(orgId, (tx) => readAgentsAtWork(env, tx, projectId, reader, AGENT_WORK_LIMITS.shown), { userId: reader.userId, name: 'specs.projects.home.agents_at_work' })
  } catch (err) {
    env.logger.warn('What agents do in a project could not be read', { event: 'specs.agents_at_work.failed', project_id: projectId, err })
    return { total: 0, active: 0, items: [], automations: { on: 0, nextAt: null }, missing: [...AGENT_WORK_KINDS] }
  }
}

export function agentsAtWorkHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.agentsAtWork'>> {
  return {
    'specs.projects.agentsAtWork': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const read = async (tx: OrgTx) => {
          const project = await findLiveProject(tx, params.projectId)
          if (!project) throw new ApiError('not_found')
          const { role, allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
          const reader = role && workReader(deps, tx.orgId, { userId: actor.userId, role, allowed: new Set(allowed), areas, guest })
          if (!reader) throw new ApiError('not_found')
          return readAgentsAtWork({ logger: ctx.log }, tx, project.id, reader, query.limit)
        }
        return deps.db.withOrg(params.orgId, read, { userId: actor.userId, name: 'specs.projects.agents_at_work' })
      },
    },
  }
}
