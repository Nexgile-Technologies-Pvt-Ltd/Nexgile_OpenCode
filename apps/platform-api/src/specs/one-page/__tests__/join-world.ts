/** What the tests of joining a feature with its second page share: the service with what follows a new text of a page, and the calls. */
import { FeaturePairs } from '@nexgile/platform-client'
import { commentsEnv, startComments } from '../../comments.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { startDocumentFacts } from '../../document-facts.ts'
import { startFeatureRules } from '../../feature-rules.ts'
import { fullDepthOn } from '../../full-depth.ts'
import { startRuleNumbers } from '../../rule-numbers.ts'
import { startSearchIndex } from '../../search/index.ts'
import { startWorkItems, workItemsEnv } from '../../work-items/sync.ts'
import type { JoinEnv } from '../join.ts'
import { good, onePageWorld, PAY, requirementsOf, SHIP } from './one-page-world.ts'

export async function joinWorld(name: string) {
  const o = await onePageWorld(name)
  // what follows each new text of a page, as in the running service (main.ts)
  const { db } = o.w.t
  const { logger, flags } = o.w.deps
  const now = () => o.w.clock.now
  const stops = [
    startComments(commentsEnv(o.w.deps)),
    startDesignDocs({ db, logger, now }),
    startRuleNumbers({ db, logger, now, enabled: (orgId: string) => fullDepthOn(flags, orgId) }),
    startFeatureRules({ db, logger, now, enabled: () => true }),
    startDocumentFacts({ db, logger }),
    startSearchIndex({ db, logger, now }),
    startWorkItems(workItemsEnv(o.w.deps)),
  ]
  return {
    ...o,
    async close(): Promise<void> {
      for (const stop of stops) stop()
      await o.close()
    },
    listOf: async (projectId: string, who = o.P.editor): Promise<FeaturePairs> => FeaturePairs.parse(good(await o.call(who, 'GET', `/spec-projects/${projectId}/feature-pairs`)).body),
    join: (projectId: string, featureId: string, specId: string, who = o.P.editor) => o.call(who, 'POST', `/spec-projects/${projectId}/feature-pairs/join`, { featureId, specId }),
    takeBack: (projectId: string, joinId: string, who = o.P.editor) => o.call(who, 'POST', `/spec-projects/${projectId}/feature-pairs/take-back`, { joinId }),
    bySlug: (projectId: string, slug: string, who = o.P.viewer) => o.call(who, 'GET', `/spec-projects/${projectId}/specs/by-slug/${slug}`),
    comment: async (documentId: string, body: string, exact?: string): Promise<{ id: string }> =>
      good(await o.call(o.P.editor, 'POST', `/documents/${documentId}/comment-threads`, { anchor: exact === undefined ? { type: 'document' } : { type: 'quote', quote: { exact, prefix: '', suffix: '' } }, body }), 201).body,
    documentsOf: async (specId: string) => Object.fromEntries(((await o.w.t.admin`select kind, id from spec_documents where spec_id = ${specId}`) as Array<{ kind: string; id: string }>).map((d) => [d.kind, d.id])) as Record<'requirements' | 'design' | 'tasks', string>,
    /** The parts of the service, for a stop between two steps. */
    env: (after?: JoinEnv['after']): JoinEnv => ({ db, specs: o.sctx, comments: commentsEnv(o.w.deps), maxDocumentBytes: o.sctx.limits.maxDocumentBytes, logger, ...(after ? { after } : {}) }),
    editor: () => ({ userId: o.P.editor.userId, source: 'person' as const }),
    /** A feature with its second page, and nothing else. */
    async pair(projectId: string, title: string, opts: { name?: string; spec?: string; requirements?: string; page?: string } = {}) {
      const feature = await o.feature(projectId, title, opts.page ?? `# ${title}\n\n## Overview\n\nWhat it is for.\n\n## Requirements\n\n`, opts.name ?? title.toLowerCase().replaceAll(' ', '-'))
      const spec = await o.spec(projectId, opts.spec ?? title, opts.requirements ?? requirementsOf(title, [PAY, SHIP]))
      return { feature, spec }
    },
  }
}
export type JoinWorld = Awaited<ReturnType<typeof joinWorld>>
export const times = (text: string, words: string) => text.split(words).length - 1
