/**
 * `codeIndex.search` (WIS-1, packages/platform-client `schemas/hosted-code-index.ts`): a question to the code of all repositories that the caller may open, for programs
 * and for pages. Neither the words nor what was found go into a log.
 */
import { HOSTED_CODE_SEARCH_LIMITS as LIMITS, type HostedCodeAnswer, type HostedCodeName, type ROUTES } from '@nexgile/platform-client'
import type { CodebaseSymbolMatch } from '@nexgile/shared/codebase-index'
import { isServiceToken, memberIdOf } from '../../../authz/authorize.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { codeUsesAnswer } from '../../../specs/code-uses/answer.ts'
import { filePage } from '../../../specs/repo-sync/host-pages.ts'
import type { Answer, SearchedRepository } from './service.ts'

export function codeSearchHandler(deps: Pick<AppDeps, 'hostedCode'>): HandlerDef<(typeof ROUTES)['codeIndex.search']> {
  const code = deps.hostedCode
  return {
    authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
    rateLimit: { key: 'user', limit: LIMITS.perMinute, windowSeconds: 60 },
    audit: { none: 'a question: nothing is changed' },
    async handle(ctx, { params: { orgId }, body }): Promise<HostedCodeAnswer> {
      ctx.responseHeaders.set('Cache-Control', 'no-store')
      const who = { orgId, userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal) }
      const { query, limit, repositoryIds = null } = body
      // One that is not there and one that the caller may not open are the same
      if (repositoryIds && !(await code.knows(who, repositoryIds))) throw new ApiError('not_found')
      if (body.of === 'words') {
        const found = await code.words(who, { query, repositoryIds, maxHits: limit })
        const passages = found.hits.map(({ repositoryId, path, startLine, endLine, line = startLine, symbols, matched = 0, text }) => ({
          repositoryId, path, startLine, endLine, line, symbols: symbols.slice(0, 5), matched, text: text.slice(0, LIMITS.textChars), url: pageOf(found.searched.get(repositoryId), path, line),
        }))
        return { of: body.of, words: found.words, passages, ...about(found) }
      }
      if (body.of === 'names') {
        const found = await code.names(who, { text: query, repositoryIds, limit })
        return { of: body.of, names: found.hits.map((hit) => nameOf(hit, found.searched)), ...about(found) }
      }
      const found = await code.callers(who, { symbol: query, repositoryIds, limit, steps: body.steps, tests: body.tests, offset: body.offset })
      const callers = found.hits.flatMap(({ repositoryId, answer: raw }) => {
        const answer = codeUsesAnswer(raw, { url: (path, line) => pageOf(found.searched.get(repositoryId), path, line, 2_048), pendingCommit: null })
        return answer?.state === 'answered' ? [{ repositoryId, answer }] : []
      })
      return { of: body.of, callers, similar: found.similar.map((hit) => nameOf(hit, found.searched)), ...about(found) }
    },
  }
}

const pageOf = (r: SearchedRepository | undefined, path: string, line: number | null, max: number = LIMITS.urlChars): string | null =>
  r ? filePage({ provider: r.provider as never, htmlUrl: r.htmlUrl }, { path, commit: r.commit, branch: r.defaultBranch, from: line }, max) : null

function nameOf({ repositoryId, name, kind, path, line, of }: CodebaseSymbolMatch & { repositoryId: string }, searched: Answer<unknown>['searched']): HostedCodeName {
  return { repositoryId, name, kind, path, line, of: of ?? null, url: pageOf(searched.get(repositoryId), path, line) }
}

const about = ({ searched, searchedCount, notSearched, problem }: Answer<unknown>) => ({
  repositories: [...searched.values()].map(({ id, fullName, htmlUrl, commit, builtAt, isPartly }) => ({ repositoryId: id, fullName, htmlUrl, commit, builtAt: builtAt.toISOString(), isPartly })),
  searched: searchedCount,
  notSearched: notSearched.slice(0, LIMITS.named).map(({ id, fullName, why }) => ({ repositoryId: id, fullName, why })),
  problem,
})
