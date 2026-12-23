/**
 * The routes of the topics (SCP-12): packages/platform-client/src/schemas/specs-topics.ts. Kill switch
 * `specs.missing_topics`: while off nothing is changed, and what was found and said stays readable.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_TOPIC_ROUTES } from '@nexgile/platform-client'
import { PROJECT_TOPICS } from '@nexgile/spec-model/topic-catalogue'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { createOwnTopic, deleteOwnTopic, ownTopics, putOwnTopic } from './own.ts'
import { excludeTopic, includeTopic, projectTopics, setSystems, setTopicPoint } from './project.ts'

export const TOPICS_FLAG = 'specs.missing_topics'

/** Whether topics can be checked and changed for this person; the agent's tools ask the same. */
export const topicsOn = (flags: AppDeps['flags'], orgId: string | undefined, userId: string) => flags.isEnabled(TOPICS_FLAG, { ...(orgId ? { orgId } : {}), userId })

export function topicHandlers(deps: AppDeps): Handlers<typeof SPECS_TOPIC_ROUTES> {
  const requireOn = (orgId: string, userId: string) => {
    if (!topicsOn(deps.flags, orgId, userId)) throw new ApiError('feature_disabled', 'The check for missing topics is turned off at the moment.', { details: { flag: TOPICS_FLAG } })
  }
  const own = { authz: { action: 'org.update', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const ofProject = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  /** A person's change of a project's topics; the answer is the whole list. */
  const change = async (ctx: RequestContext, params: { orgId: string; projectId: string }, event: string, run: (tx: OrgTx, env: SpecsContext, actor: SpecsChangeActor) => Promise<void>) => {
    const actor = actorOf(ctx)
    requireOn(params.orgId, actor.userId)
    const { tx } = orgScope(ctx)
    await run(tx, specsContext(deps, ctx), actor)
    ctx.log.info('Topics of a project changed', { event, project_id: params.projectId })
    return projectTopics(tx, params.projectId, true)
  }
  return {
    'specs.ownTopics.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return {
          enabled: topicsOn(deps.flags, params.orgId, actorOf(ctx).userId),
          product: PROJECT_TOPICS.map(({ id, name, question, examples, systems }) => ({ id, name, question, examples: [...examples], systems: [...systems] })),
          own: await ownTopics(orgScope(ctx).tx),
        }
      },
    },

    'specs.ownTopics.create': {
      ...own,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const made = await createOwnTopic(orgScope(ctx).tx, specsContext(deps, ctx), actor, body.topic)
        ctx.log.info('Topic added', { event: 'specs.own_topic.created', topic_id: made.id })
        return made
      },
    },

    'specs.ownTopics.put': {
      ...own,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const saved = await putOwnTopic(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.topicId, body)
        ctx.log.info('Topic saved', { event: 'specs.own_topic.updated', topic_id: saved.id })
        return saved
      },
    },

    'specs.ownTopics.delete': {
      ...own,
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await deleteOwnTopic(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.topicId)
        ctx.log.info('Topic deleted', { event: 'specs.own_topic.deleted', topic_id: params.topicId })
        return undefined
      },
    },

    'specs.topics.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return projectTopics(orgScope(ctx).tx, params.projectId, topicsOn(deps.flags, params.orgId, actorOf(ctx).userId))
      },
    },

    'specs.topics.setSystems': {
      ...ofProject,
      handle: (ctx, { params, body }) => change(ctx, params, 'specs.topics.systems_set', (tx, env, actor) => setSystems(tx, env, actor, params.projectId, body.systems)),
    },

    'specs.topics.exclude': {
      ...ofProject,
      handle: (ctx, { params, body }) => change(ctx, params, 'specs.topic.excluded', (tx, env, actor) => excludeTopic(tx, env, actor, params.projectId, params.topic, body.reason)),
    },

    'specs.topics.include': {
      ...ofProject,
      handle: (ctx, { params }) => change(ctx, params, 'specs.topic.included', (tx, env, actor) => includeTopic(tx, env, actor, params.projectId, params.topic)),
    },

    'specs.topics.setPoint': {
      ...ofProject,
      handle: (ctx, { params, body }) => change(ctx, params, 'specs.topic.point_set', (tx, env, actor) => setTopicPoint(tx, env, actor, params.projectId, params.topic, body.point)),
    },
  }
}
