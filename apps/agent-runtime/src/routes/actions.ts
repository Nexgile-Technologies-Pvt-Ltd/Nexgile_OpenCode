/**
 * What was done in a business system, and taking it back (GTW-1). An action is named by its receipt. The gateway takes it back as an action
 * of its own, with its own policy, limit, approval and check, in the name of the operator (docs/agents/gateway.md).
 */
import { findActions, getPersonInArea, listRuns, namesOfIds } from '@nexgile/agent-runtime/store'
import { ATTEMPT_STATES } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { ContradictionKind } from '../inbox/unknown-view.ts'
import { ActionView, actionView } from '../runs/action-view.ts'
import { STARTS } from '../runs/finder.ts'
import { runsOf } from '../runs/may-see.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { personOf } from './people.ts'

const ActionPath = z.object({ area: z.string(), action: Id })

const Outcome = z.enum([
  'done',
  /** Somebody was faster: it is taken back already, or that is on its way. */
  'done_before',
  /** Another person has to approve it first. Then ask again. */
  'waiting',
  /** It was sent, and nobody knows whether it happened: a person has to look. */
  'unknown',
  /** Nothing happened. `problem` says why. */
  'refused',
])

async function viewOf({ runtime, area, caller }: Pick<RouteContext, 'runtime' | 'area' | 'caller'>, attemptId: string): Promise<ActionView> {
  const look = await runtime.gateway.lookAtUndo({ areaId: area, attemptId })
  // the roles as they are now, which can be fewer than at the sign-in
  const person = look && (await runtime.store.inArea(area, (tx) => getPersonInArea(tx, personOf(caller).id), 'actions.person'))
  const view = look && (await actionView(runtime, area, look, person?.roles.includes('operator') ?? false))
  if (!view) throw new HttpError('not_found', 'There is no such action in this area.')
  return view
}

/** So many of them help somebody who looks for one. Of more, the newest. */
const MOST_FOUND = 20

const Named = z.object({ id: z.string(), name: z.string().nullable() })

export const actionRoutes = [
  route({
    id: 'actions.find',
    method: 'GET',
    path: '/api/v1/areas/:area/actions',
    who: { kind: 'any_role' },
    summary: 'The actions with a number that another system shows, the newest first: a key field of the action, a number in the answer of the system, the key against repeats that it got, or the receipt here. Whoever has only a role that a package names gets those of the runs in their name.',
    query: z.object({ number: z.string().trim().min(1).max(200) }),
    answer: z.object({
      actions: z.array(z.object({
        /** Its receipt. */
        id: Id,
        action: z.string(),
        /** As a release in use has it. Null: none of them has this action any more. */
        title: z.string().nullable(),
        state: z.enum(ATTEMPT_STATES),
        /** What the system showed later against `state`: it counted as not done and was done, a person saw it and it is not there, or it was done several times. */
        contradiction: ContradictionKind.nullable(),
        /** When it ended, or else when it was called. */
        at: Time,
        isUndone: z.boolean(),
        /** The agent that wanted it. Null: a step of a workflow did it, or its values were deleted. */
        agent: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
        /** In whose name its run works. Null: in nobody's. */
        forPerson: Named.nullable(),
        /** Who said yes to it, the first one first. Empty: nobody was asked. */
        approvedBy: z.array(Named.extend({ at: Time })),
        run: z.object({
          id: Id, ...RunNames, package: z.string(), workflow: z.string(), workflowTitle: z.string().nullable(), isTest: z.boolean(), createdAt: Time,
          startedBy: z.object({ kind: z.enum(STARTS), id: z.string(), name: z.string().nullable() }),
        }),
      })),
      /** There are older ones. */
      hasMore: z.boolean(),
    }),
    async handle({ runtime, area, caller, query: { number } }) {
      const titleOf = titlesIn(await packagesForTitles(runtime, area))
      return runtime.store.inArea(area, async (tx) => {
        const all = await findActions(tx, { ...runsOf(caller, area), number, limit: MOST_FOUND + 1 })
        const found = all.slice(0, MOST_FOUND)
        if (found.length === 0) return { actions: [], hasMore: false }
        const runs = new Map((await listRuns(tx, { ids: [...new Set(found.map(({ runId }) => runId))], limit: MOST_FOUND })).map((run) => [run.id, run]))
        const starters = (kind: string) => [...runs.values()].flatMap(({ startedBy }) => (startedBy.kind === kind ? [startedBy.id] : []))
        const { people, keys } = await namesOfIds(tx, {
          people: [...new Set([...starters('person'), ...found.flatMap(({ forPerson, approvedBy }) => [...(forPerson === null ? [] : [forPerson]), ...approvedBy.map(({ person }) => person)])])], keys: [...new Set(starters('api'))],
        })
        const named = (id: string) => ({ id, name: people[id] ?? null })
        return {
          actions: found.flatMap(({ runId, package: name, agent, forPerson, approvedBy, ...one }) => {
            const run = runs.get(runId)
            if (!run) return []
            return [{
              ...one, contradiction: one.contradiction as ContradictionKind | null, title: titleOf.tool(name, one.action), agent: agent === null ? null : { id: agent, title: titleOf.agent(name, agent) }, forPerson: forPerson === null ? null : named(forPerson),
              approvedBy: approvedBy.map(({ person, at }) => ({ ...named(person), at })),
              run: { id: run.id, ...runNames(run), package: name, workflow: run.workflow, workflowTitle: titleOf.workflow(name, run.workflow), isTest: run.isTest, createdAt: run.createdAt, startedBy: { ...run.startedBy, name: (run.startedBy.kind === 'person' ? people : run.startedBy.kind === 'api' ? keys : {})[run.startedBy.id] ?? null } },
            }]
          }),
          hasMore: all.length > MOST_FOUND,
        }
      }, 'actions.find')
    },
  }),
  route({
    id: 'actions.get',
    method: 'GET',
    path: '/api/v1/areas/:area/actions/:action',
    who: { kind: 'roles', roles: ['operator', 'auditor'], people: true },
    summary: 'One action by its receipt: what was sent and answered, whether it can be taken back and with which values, and who has done so already.',
    params: ActionPath,
    answer: ActionView,
    handle: (ctx) => viewOf(ctx, ctx.params.action),
  }),
  route({
    id: 'actions.undo',
    method: 'POST',
    path: '/api/v1/areas/:area/actions/:action/undo',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Takes back what an action did, with the action that its package names for that, in the name of the person who asks. It happens once. When it needs an approval, ask again after the yes.',
    params: ActionPath,
    errors: ['conflict'],
    answer: z.object({ outcome: Outcome, problem: z.object({ code: z.string(), message: z.string() }).nullable(), action: ActionView }),
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      // also: it exists
      await viewOf(ctx, params.action)
      const person = personOf(caller).id
      // whoever goes away does not stop it: what is at the business system cannot be called back
      const result = await runtime.gateway.undo({ areaId: area, attemptId: params.action, person })
      const action = await viewOf(ctx, params.action)
      runtime.log.info('undo_asked', { action: params.action, by: person, result: result.kind, ...('code' in result ? { code: result.code } : {}) })
      switch (result.kind) {
        case 'done':
          return { outcome: 'done' as const, problem: null, action }
        case 'undone_before':
          return { outcome: 'done_before' as const, problem: null, action }
        case 'waiting':
          return { outcome: 'waiting' as const, problem: null, action }
        case 'unknown':
          return { outcome: 'unknown' as const, problem: null, action }
        case 'refused':
        case 'failed':
          return { outcome: 'refused' as const, problem: { code: result.code, message: result.message }, action }
        case 'needs_access':
          throw new HttpError('conflict', 'Taking this back needs an account of your own. Connect it first.', { reason: 'needs_access' })
      }
    },
  }),
]
