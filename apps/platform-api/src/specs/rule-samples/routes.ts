/**
 * OLD-5: the `specs.ruleSamples.*` routes (`packages/platform-client/src/schemas/specs-rule-samples.ts`). Everyone who reads the
 * project's documents reads how sure the team is; who edits them draws samples; who was asked grades, with `specs.document.suggest`.
 * While `specs.rule_samples`, `specs.rule_checks` or `specs.rule_certainty` is off every route answers 403 `feature_disabled`; nothing is deleted.
 */
import { RULE_SAMPLE_FILE_LIMITS, type SPECS_RULE_SAMPLE_ROUTES } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { VERDICT_FILE_WORDS } from '@nexgile/spec-model/verdict-words'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, OWN_AUDIT, projectRecordResource, projectResource, READS, WRITES } from '../http.ts'
import { readSystem } from '../old-system/store.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'
import { ruleChecksEnv, ruleChecksOn } from '../rule-checks/service.ts'
import { drawFrom, rulesToDraw } from './draw.ts'
import { RULE_SAMPLES_FLAG } from './events.ts'
import { listRules, sampleNow } from './read.ts'
import { newWordsOf } from '../rule-verdicts/marks.ts'
import { createSample, gradeRule, nextRule, placeOf, repositoriesOfSystem, sampleOf, samplesView, systemOf, updateSample, type RuleSamplesEnv } from './service.ts'
import { bringFile, decideFile, dropFile, listFiles, takeFile, takeFileBack, viewFile } from './verdict-files/files.ts'
import { fileToSend, writeVerdictFile } from './verdict-files/send.ts'

/** Each reads a file of up to 10 MB. */
const FILES: RateLimitRule = { key: 'user', limit: RULE_SAMPLE_FILE_LIMITS.filesPerMinute, windowSeconds: 60 }

type R = typeof SPECS_RULE_SAMPLE_ROUTES

export function ruleSamplesEnv(deps: AppDeps): RuleSamplesEnv {
  const checks = ruleChecksEnv(deps)
  return { db: deps.db, now: deps.now, events: checks.events, notifier: checks.notifier, checks }
}

/** Samples are graded as single rules are checked: nothing without those (RUL-3), nor without the states of rules (RUL-2). */
export const ruleSamplesOn = (deps: Pick<AppDeps, 'flags'>, who: { orgId: string; userId?: string }): boolean => deps.flags.isEnabled(RULE_SAMPLES_FLAG, who) && ruleChecksOn(deps, who)

const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** "Rules to check, Garden Lane, sample 2.xlsx", without the signs that a file name may not have. */
const fileNameOf = (language: SpecLanguage, system: string, number: number): string => {
  const name = VERDICT_FILE_WORDS[language].fileName(system, number).replace(/[\p{Cc}\\/:*?"<>|]+/gu, ' ').replace(/\s+/g, ' ').replace(/ (?=,)/g, '').trim()
  return `${Array.from(name).slice(0, 120).join('').trim()}.xlsx`
}

/** The seed of a plan: what a goal asks for does not depend on which rules are drawn, but for a rule or two. */
const PLAN_SEED = '0'.repeat(32)

export function ruleSampleHandlers(deps: AppDeps): Handlers<R> {
  const env = () => ruleSamplesEnv(deps)
  /** Who asks, once the switches are on for them. */
  const actorIn = (ctx: RequestContext, orgId: string) => {
    const actor = actorOf(ctx)
    if (!ruleSamplesOn(deps, { orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_SAMPLES_FLAG } })
    return actor
  }
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const
  const record = { ...edit, resource: projectRecordResource } as const
  const suggest = { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource } as const
  return {
    'specs.ruleSamples.get': {
      authz: read,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => samplesView(orgScope(ctx).tx, params.projectId, actorIn(ctx, params.orgId).userId, query, new Date(deps.now())),
    },
    'specs.ruleSamples.plan': {
      authz: edit,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => {
        const { userId } = actorIn(ctx, params.orgId)
        const { tx } = orgScope(ctx)
        await placeOf(tx, params.projectId, userId)
        const rules = await rulesToDraw(tx, params.projectId, await repositoriesOfSystem(tx, params.projectId, query.system), new Date(deps.now()))
        if (rules.length === 0) return { population: 0, money: 0, size: 0, toAccept: 0 }
        const { population, money, first } = drawFrom(rules, { share: query.share, within: query.within }, PLAN_SEED)
        const newWords = await newWordsOf(tx, params.projectId, [...new Set(rules.map((r) => r.documentId))])
        return { population, money, size: first, toAccept: rules.filter((r) => newWords.has(r.id)).length }
      },
    },
    'specs.ruleSamples.create': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => createSample(orgScope(ctx).tx, env(), actorIn(ctx, params.orgId), params.projectId, body),
    },
    'specs.ruleSamples.update': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => updateSample(orgScope(ctx).tx, env(), actorIn(ctx, params.orgId), params.projectId, params.sampleId, body),
    },
    'specs.ruleSamples.next': {
      authz: suggest,
      rateLimit: WRITES,
      audit: { none: 'It keeps a rule for the person for a quarter of an hour, and changes nothing that anybody decided.' },
      handle: async (ctx, { params }) => nextRule(orgScope(ctx).tx, env(), actorIn(ctx, params.orgId), params.projectId, params.sampleId),
    },
    'specs.ruleSamples.grade': {
      // what an answer does in a document has transactions of its own
      authz: { ...suggest, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => gradeRule(env(), ctx.principal, actorIn(ctx, params.orgId), params.orgId, params.projectId, params.sampleId, params.ruleId, body),
    },
    'specs.ruleSamples.rules': {
      authz: read,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => {
        const { userId } = actorIn(ctx, params.orgId)
        const { tx } = orgScope(ctx)
        const { viewer } = await placeOf(tx, params.projectId, userId)
        if (query.show !== 'mine' && !viewer.seesAll) throw new ApiError('forbidden')
        return listRules(tx, params.projectId, await sampleNow(tx, await sampleOf(tx, params.projectId, params.sampleId)), viewer, query, new Date(deps.now()))
      },
    },
    'specs.ruleSamples.workbook': {
      authz: { ...suggest, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => {
        const actor = actorIn(ctx, params.orgId)
        const { file, system, sample } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await placeOf(tx, params.projectId, actor.userId)
            const now = await sampleNow(tx, await sampleOf(tx, params.projectId, params.sampleId))
            const file = await fileToSend(tx, now, { rules: query.rules, withCode: query.code === 'true', language: query.language }, new Date(deps.now()))
            const leaves = { documentIds: [...new Set(file.rules.flatMap((r) => r.documentId ?? []))], fileIds: [...new Set([...file.handbook.values()].flatMap((h) => h.files))] }
            await askBeforeSending(tx, askEnv(deps), actor, 'download', params.projectId, leaves, query.acceptRestricted)
            const systemId = await systemOf(tx, now.sample)
            return { file, sample: now.sample, system: (systemId && (await readSystem(tx, systemId, { projectId: params.projectId }))?.name) || '' }
          },
          { userId: actor.userId, name: 'specs.rule_samples.workbook' },
        )
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: writeVerdictFile(file, { system, drawnAt: sample.createdAt }), contentType: EXCEL_TYPE, fileName: fileNameOf(file.language, system, sample.number) }
      },
    },
    'specs.ruleSamples.files': {
      authz: record,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => {
        const { userId } = actorIn(ctx, params.orgId)
        const { tx } = orgScope(ctx)
        await placeOf(tx, params.projectId, userId)
        return { items: await listFiles(tx, params.projectId, params.sampleId) }
      },
    },
    'specs.ruleSamples.bringFile': {
      // the file is read before a transaction is opened
      authz: { ...edit, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: 'It reads a table and keeps what it says; nothing counts before somebody takes it over, which has an entry.' },
      handle: async (ctx, { params, query, bodyStream }) => {
        const actor = actorIn(ctx, params.orgId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return bringFile(env(), actor, params, query, new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()))
      },
    },
    'specs.ruleSamples.file': {
      authz: record,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => {
        const { userId } = actorIn(ctx, params.orgId)
        const { tx } = orgScope(ctx)
        await placeOf(tx, params.projectId, userId)
        return viewFile(tx, env(), userId, params.projectId, params.sampleId, params.fileId, query)
      },
    },
    'specs.ruleSamples.decideFile': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: 'It says what rows of a file mean before it is taken over; nothing counts yet.' },
      handle: async (ctx, { params, body }) => decideFile(orgScope(ctx).tx, env(), actorIn(ctx, params.orgId), params.projectId, params.sampleId, params.fileId, body),
    },
    'specs.ruleSamples.takeFile': {
      // what the verdicts do in the documents has transactions of its own
      authz: { ...edit, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => takeFile(env(), ctx.principal, actorIn(ctx, params.orgId), params, params.fileId, body.seen),
    },
    'specs.ruleSamples.takeFileBack': {
      authz: { ...edit, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params }) => takeFileBack(env(), ctx.principal, actorIn(ctx, params.orgId), params, params.fileId),
    },
    'specs.ruleSamples.dropFile': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: 'It deletes what was read from a table that nobody took over; nothing of it ever counted.' },
      handle: async (ctx, { params }) => {
        actorIn(ctx, params.orgId)
        await dropFile(orgScope(ctx).tx, params.projectId, params.sampleId, params.fileId)
        return undefined
      },
    },
  }
}
