/** EAS-5: what the tests of the one search share: an organisation with projects, pages, files of Knowledge and messages, all indexed. */
import type { SearchEverywhereItem, SearchEverywherePage, SearchTab } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../../test/helpers/knowledge-file.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../../flags/flags.ts'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../../../../http/middleware/rate-limit.ts'
import { createLogger } from '../../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../../server.ts'
import { applyServerChange, startCollab } from '../../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../../store.ts'
import { indexDocument, indexFeedback, indexSpec } from '../../indexer.ts'

export interface Made {
  projectId: string
  key: string
  specId: string
  /** The documents of its spec, by kind. */
  docs: Record<string, string>
}

export interface SearchWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  owner: Person
  /** With the switch on. */
  app: WorldApp
  /** An app with these switches off (or on). */
  withFlags(flags: Record<string, boolean>, deps?: Partial<WorldApp['deps']>): Promise<WorldApp>
  project(name: string, options?: { visibility?: 'private' | 'organisation'; orgId?: string; by?: Person }): Promise<Made>
  write(documentId: string, text: string, orgId?: string): Promise<void>
  file(projectId: string | null, name: string, chunks: Array<{ path: string[]; text: string }>): Promise<string>
  message(projectId: string, title: string, body: string, options?: { at?: Date; source?: string }): Promise<{ id: string; key: string }>
  search(who: Person, q: string, extra?: Record<string, string>, options?: { via?: WorldApp; orgId?: string }): Promise<SearchEverywherePage>
  close(): Promise<void>
}

export const newId = () => Bun.randomUUIDv7()

export async function searchWorld(prefix: string): Promise<SearchWorld> {
  const w = await orgsWorld()
  const c = await twoOrgs(w, prefix)
  const A = c.orgA.id
  const owner = c.members.A.owner
  const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const services: FlagService[] = []
  const withFlags = async (flags: Record<string, boolean>, deps: Partial<WorldApp['deps']> = {}): Promise<WorldApp> => {
    const service = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries(flags).map(([key, enabled]) => [key, { enabled, percent: 100 }]))), logger: quiet })
    await service.start()
    services.push(service)
    return w.app({ deps: { ...deps, flags: service, rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), 1_000) } })
  }
  const app = await withFlags({ 'specs.full_depth': true })
  const collab = await startCollab({ db: w.t.db, config: app.config.specsCollab, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  let n = 0
  const numbers = new Map<string, number>()
  return {
    w, c, A, owner, app, withFlags,
    async project(name, options = {}) {
      const by = options.by ?? owner
      const key = `E${(++n).toString(36).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X').slice(0, 6)
      return w.t.db.withOrg(
        options.orgId ?? A,
        async (tx) => {
          const project = await createProject(tx, sctx, { userId: by.userId, source: 'person' }, { name, key, description: '', visibility: options.visibility ?? 'private' })
          const { spec, documents } = await createSpec(tx, sctx, { userId: by.userId, source: 'person' }, project.id, { name: 'Sign in', type: 'feature', flow: 'requirements-first' })
          await indexSpec(tx, spec.id)
          return { projectId: project.id, key, specId: spec.id, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])) }
        },
        { userId: by.userId },
      )
    },
    async write(documentId, text, orgId = A) {
      await applyServerChange(orgId, documentId, { kind: 'api', actorUserId: owner.userId, ref: 'everywhere-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'everywhere-test'))
      await w.t.db.withOrg(orgId, (tx) => indexDocument(tx, documentId), { userId: owner.userId })
    },
    file: (projectId, name, chunks) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: owner.userId, chunks }),
    async message(projectId, title, body, options = {}) {
      const id = newId()
      const number = (numbers.get(projectId) ?? 0) + 1
      numbers.set(projectId, number)
      await w.t.admin`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
        values (${id}, ${A}, ${projectId}, ${number}, ${title}, ${body}, ${options.source ?? 'member'}, '{"kind":"member"}'::jsonb, ${options.at ?? new Date()})`
      await w.t.db.withOrg(A, (tx) => indexFeedback(tx, id), { userId: owner.userId })
      return { id, key: `FB-${number}` }
    },
    async search(who, q, extra = {}, options = {}) {
      const via = options.via ?? app
      const res = await via.call(who, 'GET', `/api/v1/orgs/${options.orgId ?? A}/specs-search/everywhere?${new URLSearchParams({ q, ...extra })}`)
      if (res.status !== 200) throw new Error(`search "${q}" answered ${res.status} ${res.text} ${via.lines.filter((l) => l.includes('"err')).at(-1)?.slice(0, 1_500)}`)
      return res.body as SearchEverywherePage
    },
    async close() {
      for (const service of services) await service.stop()
      await collab.close()
      await w.close()
    },
  }
}

export const countOf = (page: SearchEverywherePage, tab: SearchTab): number | null => page.tabs.find((t) => t.tab === tab)?.count ?? null

/** What an item is of, for a test that names it. */
export function idOf(item: SearchEverywhereItem): string {
  if (item.kind === 'passage' || item.kind === 'named') return item.hit.objectId
  return item.kind === 'knowledge' ? item.hit.fileId : item.id
}

export const markedOf = (item: SearchEverywhereItem): string[] => {
  const snippet = item.kind === 'named' ? null : item.kind === 'passage' ? item.hit.snippet : item.snippet
  return snippet ? snippet.marks.map(([a, b]) => snippet.text.slice(a, b)) : []
}
