/**
 * The routes of SPC-09 step 3 that read system design documents, the links of any document and a connected
 * repository's paths (the create and patch of a system design document are SPC-08's project document routes).
 *
 * - The list, links and backlinks need `specs.document.read` on the project or document: a Viewer reads links and
 *   their status. The links route says `paused` while the `specs.repo_sync` kill switch is off for the organisation.
 * - "Check again" (`specs.designDocs.check`, `specs.document.read`) queues a check now (jobs.ts) and answers 202 with
 *   the check as it stands; 6 a minute per person.
 * - The path picker (`specs.designDocs.paths`, `specs.project.view` on the project) searches the files and folders of
 *   one of the project's connected repositories (404 for any other) at its default branch head; 60 searches a minute
 *   per person (429 `rate_limited`).
 *
 * Both of the last two read GitHub (PLT-05's `spec_link_check` tokens: contents and metadata read), so the binder
 * refuses them with 403 `feature_disabled` while `specs.repo_sync` is off, and they answer 503 when the GitHub App is
 * not configured or GitHub does not answer (`githubUnavailable`).
 *
 * BRN-2's code coverage (`specs.designDocs.coverage`, `specs.project.view` on the project: every project member) counts
 * the files of each connected repository that the documents' code links cover (coverage.ts). It reads the trees the
 * link checks read (cached), 30 a minute per person; while `specs.repo_sync` is off it answers `paused` instead of a
 * 403, and a repository GitHub cannot read answers why beside the others' counts, so the panel always has an answer.
 * CIX-1's Show files (`specs.designDocs.coverageLeftOut`, the same permission and limit) names at most 200 of the files
 * one row of its `leftOut` counts; it answers like the path picker (403 while the switch is off, 503 for GitHub).
 * CIX-5's folder choices of a repository (`specs.codeRules.*`) are in code-rules-routes.ts, RPO-6's folders that are
 * indexed first (`specs.codeAreas.*`) in code-areas-routes.ts.
 *
 * RPO-10: `specs.designDocs.setRelease` (`specs.document.edit`) sets the release a project document describes
 * (document-release.ts), whose code its links are checked at, and the two coverage routes take a `release` and count its
 * documents against its code. All three answer 403 `feature_disabled` while `specs.code_releases` is off; the links
 * route then says `paused` for a document that has a release.
 *
 * RPO-1's check of links that are missing in the document's own repository (`specs.designDocs.elsewhere`,
 * `specs.document.suggest` on the project; elsewhere.ts) looks in the project's other repositories and suggests what it
 * finds, 6 a minute per person. It needs GitHub and `specs.repo_sync` like the path picker.
 *
 * DOC-4's mentions (mentions.ts), for anyone who can read the documents (`specs.document.read`, Viewers too): a
 * document's mentions with what they name now (its chips), the documents of a project that mention one of its items
 * ("Mentioned in"), and what `@` offers for a query (the picker, which searches as the person types: 120 a minute
 * per person). They read only the database, so `specs.repo_sync` does not turn them off.
 *
 * DOC-3: the component registry (registry.ts) for anyone who reads the documents: every block of the project, and one
 * name's definitions (the component's page; an empty list for a name no live document defines, so its "Mentioned in"
 * still shows). The project's design categories (categories.ts): listed for readers (the new document dialog offers
 * them), added, changed and deleted by the project's admins (`specs.project.manage`).
 */
import { CODE_COVERAGE_LIMITS, DESIGN_DOC_LIMITS, ELSEWHERE_LIMITS, MENTION_TARGET_KINDS, REPOSITORY_PATH_LIMITS, type SPECS_DESIGN_DOCS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { specsCheckOf } from '../authz.ts'
import { commentsEnv } from '../comments.ts'
import { codeOwnersOn, refreshOwners } from '../code-owners/files.ts'
import { actorOf, categoryResource, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { hostUnavailable } from '../repo-sync/host-refusals.ts'
import { hostOn, repoSyncHost } from '../repo-sync/hosts.ts'
import { connectedRepository, readsFilesOf } from '../repo-sync/store.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { codeAreaHandlers } from './code-areas-routes.ts'
import { codePageHandlers } from './code-page-routes.ts'
import { codeRuleHandlers } from './code-rules-routes.ts'
import { projectCoverage, projectLeftOut, type CoverageEnv } from './coverage.ts'
import { CODE_RELEASES_FLAG } from '../releases/code.ts'
import { documentReleaseOf, setDocumentRelease } from './document-release.ts'
import { checkElsewhere, missingHere } from './elsewhere.ts'
import { enqueueLinkCheck } from './jobs.ts'
import { defaultBranchTree, searchPaths, sharedTrees, type LinkCheckEnv } from './link-check.ts'
import { createCategory, deleteCategory, listCategories, updateCategory } from './categories.ts'
import { documentMentions, mentionedIn, mentionTargets } from './mentions.ts'
import { followMissingLinks, type MovedLinksEnv } from './moved-links.ts'
import { queueChecksOfTree } from './push-rechecks.ts'
import { componentDefinitions, listComponents } from './registry.ts'
import { backlinksOf, documentFileOf, documentLinks, documentRepositoryOf, linkCheckOf, linksOutsideGitHub, listDesignDocs } from './store.ts'
import type { TreeReadJobDeps } from './tree-store.ts'

type R = typeof SPECS_DESIGN_DOCS_ROUTES

/**
 * The picker searches as the person types: 60 a minute per person, below the read limit (600). One rule only: two
 * rules with the same key and window share one bucket, so each search would count twice.
 */
const PATH_SEARCHES: readonly RateLimitRule[] = [{ key: 'user', limit: REPOSITORY_PATH_LIMITS.searchesPerMinute, windowSeconds: 60 }]

/** The mention picker searches as the person types: 120 a minute per person. */
const MENTION_SEARCHES: readonly RateLimitRule[] = [{ key: 'user', limit: 120, windowSeconds: 60 }]

/** "Check again": 6 a minute per person (a check is queued at most once a minute per document anyway). */
const CHECKS_ON_REQUEST: readonly RateLimitRule[] = [{ key: 'user', limit: DESIGN_DOC_LIMITS.checksPerMinute, windowSeconds: 60 }]

/** Code coverage: 30 a minute per person (each may ask GitHub for each repository's default branch head). */
const COVERAGE_READS: readonly RateLimitRule[] = [{ key: 'user', limit: CODE_COVERAGE_LIMITS.requestsPerMinute, windowSeconds: 60 }]

/** Links looked up in the other repositories: 6 a minute per person (each may read every connected repository and suggest). */
const ELSEWHERE_CHECKS: readonly RateLimitRule[] = [{ key: 'user', limit: ELSEWHERE_LIMITS.requestsPerMinute, windowSeconds: 60 }]

/** BRN-2's code coverage: the link checks' access to the Git hosts and trees, read only while `specs.repo_sync` is on. */
export function coverageEnv(deps: AppDeps): CoverageEnv {
  return {
    db: deps.db,
    host: repoSyncHost(deps, 'spec_link_check'),
    trees: sharedTrees,
    now: deps.now,
    logger: deps.logger,
    enabled: (orgId) => deps.flags.isEnabled('specs.repo_sync', { orgId }),
    codeRules: (orgId) => deps.flags.isEnabled('specs.code_rules', { orgId }),
    codeFiles: (orgId) => deps.flags.isEnabled('specs.code_files', { orgId }),
    submodules: (orgId) => deps.flags.isEnabled('specs.submodules', { orgId }),
    githubConfigured: deps.git.app !== null,
    hostOn: hostOn(deps),
    metrics: { treeCache: deps.metrics.specsLinkTreeCache },
  }
}

/** BRN-3's follow-up of links a push made `missing`: SPC-04's suggestions and SPC-05's comments as the spec agent. */
export function movedLinksEnv(deps: AppDeps): MovedLinksEnv {
  return { db: deps.db, suggestions: suggestionsEnv(deps), comments: commentsEnv(deps), check: specsCheckOf(deps), logger: deps.logger }
}

/**
 * The link checks' environment: GitHub through PLT-05's `spec_link_check` tokens, GitLab through its connection's token
 * (RPO-2.1), the instance's trees, the metrics, and BRN-3's follow-up of links a push made `missing`.
 */
export function linkCheckEnv(deps: AppDeps): LinkCheckEnv {
  const m = deps.metrics
  let moved: MovedLinksEnv | undefined
  const on = hostOn(deps)
  return {
    db: deps.db,
    host: repoSyncHost(deps, 'spec_link_check'),
    trees: sharedTrees,
    now: deps.now,
    logger: deps.logger,
    submodules: (orgId) => deps.flags.isEnabled('specs.submodules', { orgId }),
    releases: (orgId) => deps.flags.isEnabled(CODE_RELEASES_FLAG, { orgId }),
    supported: (orgId, repo) => readsFilesOf(repo.provider) && on(orgId, repo.provider),
    metrics: { duration: m.specsLinkCheckSeconds, githubCalls: m.specsLinkCheckGithubCalls, gitlabCalls: m.specsLinkCheckGitlabCalls, azureCalls: m.specsLinkCheckAzureCalls, bitbucketCalls: m.specsLinkCheckBitbucketCalls, treeCache: m.specsLinkTreeCache, statuses: m.specsLinkStatuses },
    follow: (input) => followMissingLinks((moved ??= movedLinksEnv(deps)), input),
    owners: (input) => refreshOwners({ db: deps.db, now: deps.now, logger: deps.logger, codeOwners: codeOwnersOn(deps) }, input),
  }
}

/** RPO-2.1 and RPO-6: the job that reads the file lists that a host does not give in one call (tree-store.ts). */
export function treeReadDeps(deps: AppDeps): TreeReadJobDeps {
  const on = hostOn(deps)
  return {
    env: () => ({ db: deps.db, now: deps.now, logger: deps.logger }),
    host: repoSyncHost(deps, 'spec_link_check'),
    // GitLab gives every list in pages; of the others only a list that is too large for one call is read in parts
    enabled: (orgId, repo) =>
      readsFilesOf(repo.provider) && deps.flags.isEnabled('specs.repo_sync', { orgId }) && on(orgId, repo.provider) && (repo.provider === 'gitlab' || deps.flags.isEnabled('specs.code_areas', { orgId })),
    queueChecks: (tx, o) => queueChecksOfTree(deps.db, tx, o),
  }
}

export function designDocHandlers(deps: AppDeps): Handlers<R> {
  const paused = (orgId: string) => !deps.flags.isEnabled('specs.repo_sync', { orgId })
  const releasesOn = (orgId: string) => deps.flags.isEnabled(CODE_RELEASES_FLAG, { orgId })
  const requireReleases = (orgId: string) => {
    if (!releasesOn(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: CODE_RELEASES_FLAG } })
  }
  /** DSI-3: whether the registry answers the sheets of outside systems. */
  const integrationSheets = (orgId: string) => deps.flags.isEnabled('specs.integration_sheets', { orgId })
  return {
    ...codeRuleHandlers(deps, () => coverageEnv(deps)),
    ...codeAreaHandlers(deps, () => coverageEnv(deps)),
    ...codePageHandlers(deps),

    'specs.designDocs.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const tx = orgScope(ctx).tx
        const items = await listDesignDocs(tx, params.projectId, query.scope)
        // while the switch is off nothing can be looked up, so there is nothing to offer
        const missing = paused(params.orgId) ? null : await missingHere(tx, params.projectId, (['github', 'gitlab', 'azure_devops', 'bitbucket', 'import'] as const).filter((p) => (p === 'github' ? deps.git.app !== null : hostOn(deps)(params.orgId, p))))
        return { items, ...(missing ? { missingHere: missing } : {}) }
      },
    },

    'specs.designDocs.links': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        // one query at a time on the transaction (Bun's SQL could hang on queries sent together)
        const items = await documentLinks(tx, params.documentId)
        const check = await linkCheckOf(tx, params.documentId)
        const filePath = await documentFileOf(tx, params.documentId)
        const repositoryId = (await documentRepositoryOf(tx, params.documentId))?.repositoryId ?? null
        const release = await documentReleaseOf(tx, params.documentId)
        const on = releasesOn(params.orgId)
        return { items, check: { ...check, paused: paused(params.orgId) || (release !== null && !on) }, ...(release || on ? { release } : {}), filePath, repositoryId }
      },
    },

    'specs.designDocs.backlinks': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const items = await backlinksOf(orgScope(ctx).tx, params.documentId)
        if (!items) throw new ApiError('not_found')
        return { items }
      },
    },

    'specs.designDocs.check': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: CHECKS_ON_REQUEST,
      audit: { none: "a link check changes no document: it reads the repository and records the links' statuses" },
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        if (!deps.git.app && !(await linksOutsideGitHub(tx, params.documentId))) throw githubNotConfigured()
        if (await documentReleaseOf(tx, params.documentId)) requireReleases(params.orgId)
        await enqueueLinkCheck(deps.db, tx, params.documentId, deps.now(), 'request')
        return { check: { ...(await linkCheckOf(tx, params.documentId)), paused: false } }
      },
    },

    'specs.designDocs.setRelease': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        requireReleases(params.orgId)
        const { projectId, release } = await setDocumentRelease(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body.releaseId)
        traceProject(ctx, projectId)
        return { release }
      },
    },

    'specs.designDocs.paths': {
      // the tree is read from the Git host: the decision has its own transaction, and the repository row its own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: PATH_SEARCHES,
      audit: null,
      async handle(ctx, { params, query }) {
        const repo = await deps.db.withOrg(params.orgId, (tx) => connectedRepository(tx, params.projectId, params.repositoryId), { name: 'specs.design_docs.paths.repository' })
        if (repo.removed) throw new ApiError('not_found', 'The repository is not connected to this project.')
        const env = linkCheckEnv(deps)
        if (repo.provider === 'github' && !deps.git.app) throw githubNotConfigured()
        if (!env.supported!(params.orgId, repo)) throw new ApiError('conflict', 'The files of this repository are not read here.', { details: { reason: 'provider_not_supported' } })
        try {
          const ref = { orgId: params.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
          const tree = await defaultBranchTree(env, env.host(params.orgId, repo), ref, repo, { cachedHead: true, stale: true })
          return searchPaths(env.trees, tree, query.q)
        } catch (err) {
          hostUnavailable(err, deps.now())
        }
      },
    },

    'specs.designDocs.coverage': {
      // the Git hosts are read: the decision has its own transaction, and the project's rows their own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: COVERAGE_READS,
      audit: null,
      async handle(_ctx, { params, query }) {
        if (query.release) requireReleases(params.orgId)
        return projectCoverage(coverageEnv(deps), params.orgId, params.projectId, { releaseId: query.release })
      },
    },

    'specs.designDocs.coverageLeftOut': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: COVERAGE_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        try {
          const { release, ...row } = query
          if (release) requireReleases(params.orgId)
          const found = await projectLeftOut(coverageEnv(deps), params.orgId, params.projectId, row, release)
          if (!found) throw new ApiError('not_found', 'The repository is not connected to this project.')
          return found
        } catch (err) {
          hostUnavailable(err, deps.now())
        }
      },
    },

    'specs.designDocs.elsewhere': {
      // the Git hosts are read and suggestions are written, each in its own transaction
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: ELSEWHERE_CHECKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = { ...coverageEnv(deps), suggestions: suggestionsEnv(deps), check: specsCheckOf(deps) }
        return checkElsewhere(env, { orgId: params.orgId, projectId: params.projectId, userId: actorOf(ctx).userId! })
      },
    },

    'specs.designDocs.mentions': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const items = await documentMentions(orgScope(ctx).tx, params.documentId)
        if (!items) throw new ApiError('not_found')
        return { items }
      },
    },

    'specs.designDocs.mentionedIn': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return { items: await mentionedIn(orgScope(ctx).tx, params.projectId, query.kind, query.ref) }
      },
    },

    'specs.designDocs.mentionTargets': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: MENTION_SEARCHES,
      audit: null,
      async handle(ctx, { params, query }) {
        // `@` offers documents and items; `#` asks for components (DOC-3)
        const kinds = query.kind ? [query.kind] : AT_KINDS
        return { items: await mentionTargets(orgScope(ctx).tx, params.projectId, query.q, kinds) }
      },
    },

    'specs.designDocs.components': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const integrations = integrationSheets(params.orgId)
        return { items: await listComponents(orgScope(ctx).tx, params.projectId, { integrations }), integrations }
      },
    },

    'specs.designDocs.component': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const name = params.name.normalize('NFC')
        return { name, definitions: await componentDefinitions(orgScope(ctx).tx, params.projectId, name, { integrations: integrationSheets(params.orgId) }) }
      },
    },

    'specs.designCategories.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listCategories(orgScope(ctx).tx, params.projectId) }
      },
    },

    'specs.designCategories.create': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return createCategory(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.designCategories.update': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: categoryResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const category = await updateCategory(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.categoryId, body)
        traceProject(ctx, category.projectId)
        return category
      },
    },

    'specs.designCategories.delete': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: categoryResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteCategory(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.categoryId)
        return undefined
      },
    },
  }
}

/** What `@` offers without a kind: everything but the registry's components, which `#` offers (DOC-3). */
const AT_KINDS = MENTION_TARGET_KINDS.filter((k) => k !== 'component')
