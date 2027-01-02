/**
 * The routes of the pictures in a knowledge file (DRD-8): the list with what is known of each, the picture itself, the
 * agent job that proposes descriptions, and what a person confirms, writes or takes away. Reading needs
 * `knowledge.read` on the file, everything else `knowledge.manage`; only who may confirm sees what the agent proposed.
 * The kill switch `specs.knowledge_drawings` stops the three changes (the route gate).
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { fileReaderOf, orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { PAGE_KEY } from '@nexgile/file-readers/pictures'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { agentReadiness } from '../../specs/agent-jobs/readiness.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { jobJson, readJob } from '../../specs/agent-jobs/store.ts'
import { mayManageOrgAi } from '../../specs/authz.ts'
import { actorOf, OWN_AUDIT } from '../../specs/http.ts'
import { ensureOrgKnowledgeProject, findOrgKnowledgeProject } from '../../specs/org-knowledge-project.ts'
import { KNOWLEDGE_FILE_RESOURCE, mayOnKnowledgeFile } from '../authz.ts'
import { ExtractError, ExtractUnavailable } from '../extractor.ts'
import { awayRefusal, OriginalAway } from '../originals.ts'
import { pictureReader, pictureSource } from './bytes.ts'
import { DESCRIBE_DRAWINGS_KIND, lastDescribeJob, registerDescribeDrawingsKind, switchedOff } from './describe-kind.ts'
import { describePicture, describePicturesAllowed, forgetDescription, listPictures, pictureFile, type PictureChange } from './store.ts'

type Routes = Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, `specs.knowledge.pictures.${'list' | 'describe' | 'view' | 'confirm' | 'forget'}`>

const PICTURE_NUMBER = /^number-([1-9]\d{0,2})$/

/** The dialog asks again every few seconds while the agent works. */
const LISTS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each reads the file and takes the picture out of it. */
const VIEWS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const DESCRIBES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
/** Stands for the organisation's knowledge project, whose agent workspace is made with its first job. */
const NO_PROJECT = '00000000-0000-0000-0000-000000000000'

const oneFile = (i: { params: { orgId: string; fileId: string } }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })
const OWN_ROW = { none: 'writes specs.knowledge.picture_described or picture_description_removed in the transaction of the change (never the words)' } as const

export function pictureHandlers(deps: AppDeps): Routes {
  registerDescribeDrawingsKind()
  const read = pictureReader(deps)
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const jobsEnv = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  const changeOf = (ctx: Parameters<typeof actorOf>[0]): PictureChange => {
    const { userId, meta } = actorOf(ctx)
    return { audit: deps.auditSink, actor: { userId, ...(meta ? { meta } : {}) }, now: new Date(deps.now()) }
  }

  return {
    'specs.knowledge.pictures.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: LISTS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const file = await pictureFile(tx, params.fileId)
        if (!file) throw new ApiError('not_found')
        const manages = await mayOnKnowledgeFile(tx, userId, params.fileId, 'knowledge.manage')
        const pictures = await listPictures(tx, file, { proposals: manages })
        if (!manages) return { pictures, agent: null }
        const env = jobsEnv()
        const who = { orgId: params.orgId, userId }
        const jobId = await lastDescribeJob(tx, params.fileId)
        const job = jobId === null ? null : await readJob(tx, jobId)
        return {
          pictures,
          agent: {
            allowed: await describePicturesAllowed(tx),
            enabled: switchedOff(env, who) === null,
            readiness: await agentReadiness(tx, file.projectId ?? (await findOrgKnowledgeProject(tx))?.id ?? NO_PROJECT, {
              flagOn: env.flagEnabled('specs.agent_drafting', who),
              canFix: mayManageOrgAi(standing),
              hosted: env.hostedModel ?? null,
            }),
            job: job && jobJson(job),
          },
        }
      },
    },

    'specs.knowledge.pictures.describe': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: DESCRIBES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId, meta } = actorOf(ctx)
        const file = await pictureFile(tx, params.fileId)
        if (!file) throw new ApiError('not_found')
        const job = await createAgentJobWith(jobsEnv(), tx, {
          projectId: file.projectId ?? (await ensureOrgKnowledgeProject(tx, { now: new Date(deps.now()) })).id,
          kind: DESCRIBE_DRAWINGS_KIND,
          knowledgeFileId: file.id,
          requestedBy: userId,
          source: 'person',
          ...(meta ? { meta } : {}),
        })
        return { job: jobJson(job) }
      },
    },

    'specs.knowledge.pictures.view': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: VIEWS,
      audit: null,
      async handle(ctx, { params }) {
        const source = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const file = await pictureFile(tx, params.fileId)
            // DPH-8: a whole page of a PDF, or a picture by its number in the file's text
            const isPage = PAGE_KEY.test(params.key) && file?.contentType === 'application/pdf'
            const number = Number(PICTURE_NUMBER.exec(params.key)?.[1])
            const found = file?.pictures.find((p) => (number ? p.number === number : p.key === params.key) && p.viewable)
            return file && (isPage || found) ? pictureSource(tx, file, found?.key ?? params.key) : null
          },
          { name: 'knowledge.pictures.source', files: fileReaderOf(ctx.principal) },
        )
        const picture = source && (await read(params.orgId, source, ctx.signal).catch(refusal))
        if (!picture) throw new ApiError('not_found')
        return { body: picture.bytes, contentType: picture.info.contentType }
      },
    },

    'specs.knowledge.pictures.confirm': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: OWN_ROW,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const file = await describePicture(tx, changeOf(ctx), params.fileId, params.key, body.text, body.was)
        return { picture: (await listPictures(tx, file, { proposals: true })).find((p) => p.key === params.key)! }
      },
    },

    'specs.knowledge.pictures.forget': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: OWN_ROW,
      async handle(ctx, { params }) {
        await forgetDescription(orgScope(ctx).tx, changeOf(ctx), params.fileId, params.key)
        return undefined
      },
    },
  }
}

/** A file that cannot be read has no picture to show; a converter that does not answer is worth another try. */
function refusal(err: unknown): null {
  if (err instanceof ExtractError) return null
  if (err instanceof ExtractUnavailable) throw new ApiError('unavailable')
  // SRC-11: only the text of the file is here
  if (err instanceof OriginalAway) throw awayRefusal(err)
  throw err
}
