/**
 * The routes of a model that the company has in another program (DRF-4; schemas: `@nexgile/platform-client` schemas/company-map-models.ts; docs/cloud/company-map-models.md). Whoever may write in the map
 * uses them, a person in front of the page. A source that they may not ask is not connected for them, and a repository that they may not read is not there.
 */
import type { COMPANY_MODEL_ROUTES, CompanyModel } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { dataEnv } from '../../data-connections/env.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { repositoriesByIds } from '../../modules/git/github/store.ts'
import { assertHostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { openSources } from '../access.ts'
import { namesOfPeople } from '../people.ts'
import { deciderOf } from '../routes.ts'
import type { MapEnv } from '../service.ts'
import { sourcesEnv } from '../sources/env.ts'
import { viewerOf } from '../viewer.ts'
import { compareModel } from './compare.ts'
import { modelFolder, type FolderEnv } from './folder.ts'
import { visibleModels } from './store.ts'
import { tablesOfModel } from './tables.ts'
import { takeModel } from './take.ts'
import { tryNumbers } from './try.ts'

const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
/** What goes on for longer than one transaction. */
const WRITE_BY_ITSELF = { ...WRITE, transaction: 'authz-only' } as const
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Changes nothing, and is a POST because the names of thousands of tables do not fit into an address. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** A file with thousands of entries each time. */
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** The page tries hundreds of numbers, five at a time. */
const TRIES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const FOLDERS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const NO_ROW = { none: 'changes nothing: it says where tables are, or what a model would change' } as const
const OWN_ROWS = { none: 'writes its own company_map.* and data.asked rows, each in the transaction of what it is about' } as const

export function companyModelHandlers(deps: AppDeps): Handlers<typeof COMPANY_MODEL_ROUTES> {
  const env: MapEnv = { audit: deps.auditSink, now: deps.now }
  const sources = sourcesEnv(deps)
  const folders: FolderEnv = {
    db: deps.db, rights: deps.rights, now: deps.now, host: repoSyncHost(deps, 'repository_read'),
    assertHost(who, provider) {
      if (provider === 'github' && !deps.git.app) throw githubNotConfigured()
      if (provider === 'gitlab' || provider === 'azure_devops' || provider === 'bitbucket') assertHostOn(deps, who, provider)
    },
  }
  return {
    'companyMapModels.list': {
      authz: WRITE, rateLimit: READS, audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const rows = await visibleModels(tx, await openSources(tx, viewerOf(ctx)))
        const person = await namesOfPeople(tx, rows.map(({ takenBy }) => takenBy))
        // one that this person may not read at its host is not among them
        const repositories = new Map((await repositoriesByIds(tx, [...new Set(rows.flatMap(({ repositoryId }) => repositoryId ?? []))])).filter(({ removedAt }) => removedAt === null).map((one) => [one.id, one.fullName]))
        return {
          models: rows.map((row): CompanyModel => {
            const name = row.repositoryId === null ? undefined : repositories.get(row.repositoryId)
            return {
              name: row.name, format: row.format, takenAt: row.takenAt.toISOString(), takenBy: person(row.takenBy), numbers: { taken: row.numbersTaken, left: row.numbersLeft },
              from: row.repositoryId === null ? { kind: 'files' } : { kind: 'repository', repository: name === undefined ? null : { id: row.repositoryId, name, branch: row.branch!, path: row.path!, commit: row.commit! } },
            }
          }),
        }
      },
    },
    'companyMapModels.tables': { authz: WRITE, rateLimit: LOOKS, audit: NO_ROW, handle: (ctx, { body }) => tablesOfModel({ isDataOn: sources.isDataOn, now: deps.now }, orgScope(ctx).tx, viewerOf(ctx), body.tables) },
    'companyMapModels.compare': { authz: WRITE, rateLimit: FILES, audit: NO_ROW, handle: (ctx, { body }) => compareModel(env, orgScope(ctx).tx, viewerOf(ctx), body) },
    'companyMapModels.take': { authz: WRITE, rateLimit: FILES, audit: OWN_ROWS, handle: (ctx, { body }) => takeModel(env, orgScope(ctx).tx, deciderOf(ctx), body) },
    'companyMapModels.try': { authz: WRITE_BY_ITSELF, rateLimit: TRIES, audit: OWN_ROWS, handle: (ctx, { params, body }) => tryNumbers(dataEnv(deps), env, params.orgId, deciderOf(ctx), body.numbers, ctx.signal) },
    'companyMapModels.folder': {
      authz: WRITE_BY_ITSELF, rateLimit: FOLDERS, audit: null,
      handle: (ctx, { params, query }) => { ctx.responseHeaders.set('Cache-Control', 'no-store'); return modelFolder(folders, { orgId: params.orgId, userId: deciderOf(ctx).person.userId, ...query }) },
    },
  }
}
