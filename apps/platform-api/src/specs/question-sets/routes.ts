/**
 * The routes of question sets (SCP-6, `SPECS_QUESTION_SET_ROUTES`; docs/specs/question-sets.md). Who may edit the
 * project's documents writes and sends them and reads the answers. Whoever is asked reads and answers their own: a member
 * of the organisation without a role on the project, a guest with an access to exactly these questions. While
 * `specs.question_sets` is off every route answers 403 `feature_disabled`; nothing is deleted.
 */
import type { SPECS_QUESTION_SET_ROUTES } from '@nexgile/platform-client'
import { asPlatform } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf, OWN_AUDIT, projectRecordResource, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { answerQuestion, mySet, setsOfGuest, type Answered } from './answers.ts'
import { questionSetsEnv } from './env.ts'
import { mergedJson, readMerged, requirementDocuments, toSettle } from './merge.ts'
import { askPerson, changeUntil, closeSet, createSet, deleteSet, mayAskOutside, projectOf, remindPerson, removePerson, saveSet, sendSets } from './sets.ts'
import { keysOfSet, raiseDifferences, settleQuestion } from './settle.ts'
import { listSets, setDetail } from './store.ts'
import { QUESTION_SET_LIMITS } from '@nexgile/platform-client'
import { guestBlockOf, readGuestSettings } from '../guests/store.ts'

export function questionSetHandlers(deps: AppDeps): Handlers<typeof SPECS_QUESTION_SET_ROUTES> {
  const now = () => new Date(deps.now())
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } } as const
  const read = { authz: { ...edit.authz, resource: projectRecordResource }, rateLimit: READS, audit: null } as const
  const write = { ...edit, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  // answers that differ become open points in transactions of their own, after the change they follow from
  const writeAlone = { ...write, authz: { ...edit.authz, transaction: 'authz-only' } } as const
  const member = { action: 'org.read', orgFrom: 'params.orgId' } as const
  const memberAlone = { ...member, transaction: 'authz-only' } as const
  const guest = { ...memberAlone, guests: true } as const

  const one = (ctx: RequestContext, projectId: string) => {
    traceProject(ctx, projectId)
    return { tx: orgScope(ctx).tx, env: questionSetsEnv(deps, ctx), actor: actorOf(ctx) }
  }
  const alone = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: Parameters<Parameters<AppDeps['db']['withOrg']>[1]>[0]) => Promise<T>): Promise<T> => deps.db.withOrg(orgId, run, { userId: actorOf(ctx).userId, name })
  const answered = async (ctx: RequestContext, orgId: string, done: Answered) => {
    await raiseDifferences(questionSetsEnv(deps, ctx), orgId, done.projectId, [done.sameKey])
    return done.question
  }
  /**
   * A member may see a part of the project only (SGN-7), and a guest a role on another project (SGN-10): the database then hides
   * what others were asked and said, or the questions themselves. Whether all have answered, and whether two answers differ, is
   * worked out from everything; back goes what answers.ts finds for the person who asks, by their id.
   */
  const ofEverything: typeof alone = (_ctx, orgId, name, run) => asPlatform(() => deps.db.withOrg(orgId, run, { name }))
  /** These pages are a guest's; a member has their own. */
  const asGuest: typeof alone = (ctx, orgId, name, run) => {
    if (!ctx.org?.guest) throw new ApiError('not_found')
    return ofEverything(ctx, orgId, name, run)
  }

  return {
    'specs.questionSets.list': {
      ...read,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        const project = await projectOf(tx, params.projectId)
        const mayInvite = await mayAskOutside(tx, project, actor)
        const guestsOff = !env.guestsOn(params.orgId) || (await guestBlockOf(tx, await readGuestSettings(tx))) !== null
        const { items } = await readMerged(tx, params.projectId, {}, now())
        return {
          items: await listSets(tx, params.projectId, now(), QUESTION_SET_LIMITS.perProject),
          outside: guestsOff ? 'off' : mayInvite ? 'yes' : 'not_you',
          toSettle: items.filter(toSettle).length,
          documents: [...(await requirementDocuments(tx, params.projectId))],
        }
      },
    },

    'specs.questionSets.create': {
      ...write,
      handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return createSet(tx, env, actor, params.projectId, body)
      },
    },

    'specs.questionSets.send': {
      ...write,
      handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return sendSets(tx, env, actor, params.projectId, body)
      },
    },

    'specs.questionSets.get': {
      ...read,
      async handle(ctx, { params }) {
        const { tx } = one(ctx, params.projectId)
        const set = await setDetail(tx, params.projectId, params.setId, now())
        if (!set) throw new ApiError('not_found')
        return set
      },
    },

    'specs.questionSets.save': {
      ...write,
      audit: { none: 'a draft that nobody was asked yet: what becomes of it is recorded as specs.question_set.sent or specs.question_set.deleted' },
      handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return saveSet(tx, env, actor, params.projectId, params.setId, body)
      },
    },

    'specs.questionSets.delete': {
      ...write,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        await deleteSet(tx, env, actor, params.projectId, params.setId)
        return undefined
      },
    },

    'specs.questionSets.close': {
      ...writeAlone,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const env = questionSetsEnv(deps, ctx)
        const keys = await alone(ctx, params.orgId, 'specs.question_sets.close', async (tx) => {
          await closeSet(tx, env, actorOf(ctx), params.projectId, params.setId)
          return keysOfSet(tx, params.setId)
        })
        await raiseDifferences(env, params.orgId, params.projectId, keys)
        return alone(ctx, params.orgId, 'specs.question_sets.closed', async (tx) => (await setDetail(tx, params.projectId, params.setId, now()))!)
      },
    },

    'specs.questionSets.until': {
      ...write,
      handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return changeUntil(tx, env, actor, params.projectId, params.setId, body.dueOn)
      },
    },

    'specs.questionSets.addPerson': {
      ...write,
      handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return askPerson(tx, env, actor, params.projectId, params.setId, body)
      },
    },

    'specs.questionSets.removePerson': {
      ...writeAlone,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const env = questionSetsEnv(deps, ctx)
        const { set, keys } = await alone(ctx, params.orgId, 'specs.question_sets.remove_person', async (tx) => ({
          set: await removePerson(tx, env, actorOf(ctx), params.projectId, params.setId, params.personId),
          keys: await keysOfSet(tx, params.setId),
        }))
        // nobody is left to wait for
        await raiseDifferences(env, params.orgId, params.projectId, keys)
        return set
      },
    },

    'specs.questionSets.remind': {
      ...write,
      handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return remindPerson(tx, env, actor, params.projectId, params.setId, params.personId)
      },
    },

    'specs.questionAnswers.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const { tx } = one(ctx, params.projectId)
        const { items, more } = await readMerged(tx, params.projectId, query, now())
        return { items: items.map(mergedJson), more, documents: [...(await requirementDocuments(tx, params.projectId))] }
      },
    },

    'specs.questionAnswers.settle': {
      ...writeAlone,
      handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return settleQuestion(questionSetsEnv(deps, ctx), ctx.principal, actorOf(ctx), params.orgId, params.projectId, body)
      },
    },

    'specs.questionSets.mine': {
      authz: member,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => mySet(orgScope(ctx).tx, { userId: actorOf(ctx).userId, guest: false }, params.setId, now()),
    },

    'specs.questionSets.answer': {
      authz: memberAlone,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const done = await ofEverything(ctx, params.orgId, 'specs.question_answers.answer', (tx) => answerQuestion(tx, questionSetsEnv(deps, ctx), actorOf(ctx), false, params.askId, body))
        return asPlatform(() => answered(ctx, params.orgId, done))
      },
    },

    'guest.questionSets.list': {
      authz: guest,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => asGuest(ctx, params.orgId, 'guest.questionSets.list', (tx) => setsOfGuest(tx, actorOf(ctx).userId, now())),
    },

    'guest.questionSets.get': {
      authz: guest,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => asGuest(ctx, params.orgId, 'guest.questionSets.get', (tx) => mySet(tx, { userId: actorOf(ctx).userId, guest: true }, params.setId, now())),
    },

    'guest.questionSets.answer': {
      authz: guest,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const done = await asGuest(ctx, params.orgId, 'guest.questionSets.answer', (tx) => answerQuestion(tx, questionSetsEnv(deps, ctx), actorOf(ctx), true, params.askId, body))
        return asPlatform(() => answered(ctx, params.orgId, done))
      },
    },
  }
}
