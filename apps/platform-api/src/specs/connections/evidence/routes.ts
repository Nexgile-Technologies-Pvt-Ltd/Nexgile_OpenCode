/**
 * **Download as evidence** (LNK-4): everything connected to a page or to one requirement as a PDF that somebody outside can keep.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/connections/evidence          specs.connections.evidence        specs.document.read
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/connections/evidence/check    specs.connections.checkEvidence   specs.document.read
 *
 * - It is read as the person who asks (`facts.ts`) and made from these words alone (`document.ts`), as the export of a list of controls is
 *   (`controls/auditor-export.ts`): in the maker's own process, one at a time, kept nowhere. What the text says later changes no file.
 * - A page that rests on restricted sources asks first, and words that look like a credential stop it, as for every download.
 * - The project's activity and the audit log keep who made it and when, the number at its end and the SHA-256 of its bytes. With the sum,
 *   which the browser works out itself, anybody of the project can ask whether a file is still the one that was made.
 */
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { EVIDENCE_MEDIA_TYPE, EVIDENCE_PER_MINUTE, type EvidenceMade, type SPECS_CONNECTION_ROUTES } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import type { DocFileMade } from '../../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker } from '../../../doc-files/run-maker.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from '../../activity.ts'
import { inTurn } from '../../doc-files/returned.ts'
import { translator } from '../../doc-files/words.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject } from '../../http.ts'
import { assertNoSecrets } from '../../repo-sync/export.ts'
import { readerOf } from '../../requirement-sources.ts'
import { askBeforeSending, askEnv } from '../../restricted/ways-out.ts'
import { commitsHost } from './commits.ts'
import { evidenceFile, type EvidenceFile } from './document.ts'
import { readEvidence } from './facts.ts'

const MADE: RateLimitRule = { key: 'user', limit: EVIDENCE_PER_MINUTE, windowSeconds: 60 }
const MAKER_MS = 60_000

/** Makes the PDF in a process of its own, one at a time in this service. */
async function pdfOf({ job, document }: EvidenceFile): Promise<Uint8Array> {
  const failed = () => new ApiError('unavailable', 'The file could not be made. Try again in a moment.')
  return inMakerFolder(async (folder) => {
    await Promise.all([Bun.write(join(folder, 'job.json'), JSON.stringify(job)), Bun.write(join(folder, job.items[0]!.file), JSON.stringify(document))])
    const answer = await inTurn(() => runMaker<DocFileMade>(folder, 'make', { timeoutMs: MAKER_MS })).catch((err: unknown) => {
      if (err instanceof MakerFailed) throw failed()
      throw err
    })
    if (!('ok' in answer)) throw failed()
    return Bun.file(join(folder, 'out')).bytes()
  })
}

/** The file with these bytes, as the project's activity knows it. */
async function madeWith(tx: OrgTx, projectId: string, sha256: string): Promise<EvidenceMade | null> {
  const [row] = await tx.named('specs.connections.evidence_check')<{ number: string; parts: number; at: Date; by: string | null }>`
    select a.data ->> 'number' as number, (a.data ->> 'parts')::int as parts, a.at, u.display_name as by from spec_activity a left join users u on u.id = a.actor_user_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.verb = 'specs.connections.evidence_made' and a.data ->> 'sha256' = ${sha256} order by a.id limit 1`
  return row ? { number: row.number, parts: row.parts, madeAt: row.at.toISOString(), madeBy: row.by } : null
}

export function evidenceHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_CONNECTION_ROUTES, 'specs.connections.evidence' | 'specs.connections.checkEvidence'>> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } as const
  return {
    'specs.connections.evidence': {
      authz: read,
      rateLimit: MADE,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const scope = ctx.org
        const t = translator()
        const env = { db: deps.db, flags: deps.flags, git: deps.git, host: commitsHost(deps), log: ctx.log, now: deps.now }
        const evidence = await readEvidence(env, { ...params, of: query.of, who: readerOf(ctx.principal), ...(scope ? { orgRole: scope.projectGuest ? null : scope.role } : {}) }, t, (tx, documentId) =>
          askBeforeSending(tx, askEnv(deps), actor, 'download', params.projectId, { documentIds: [documentId] }, query.acceptRestricted),
        )
        const file = evidenceFile(evidence, query.paper, { t, timeZone: query.timeZone ?? 'UTC' })
        const place = evidence.of ? writtenAnchorId(evidence.of.id).id : null
        const fileName = `${[evidence.project.key.toLowerCase(), slugifySpecName(evidence.name) || evidence.page.kind, ...(place ? [place] : []), 'evidence', evidence.madeAt.toISOString().slice(0, 10)].join('-')}.pdf`
        assertNoSecrets([{ path: fileName, content: file.words, documentId: null, specId: null, revision: null }])
        const body = await pdfOf(file)
        const sha256 = new Bun.CryptoHasher('sha256').update(body).digest('hex')
        await deps.db.withOrg(
          params.orgId,
          (tx) =>
            recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId: params.projectId,
              verb: 'specs.connections.evidence_made',
              objectType: 'spec_document',
              objectId: evidence.page.id,
              ...(evidence.page.spec ? { specId: evidence.page.spec.id } : {}),
              ...eventActor(actor),
              data: { projectId: params.projectId, documentId: evidence.page.id, revision: evidence.page.revision, parts: evidence.parts.length, paper: query.paper, number: file.number, sha256 },
              meta: actor.meta,
            }),
          { userId: actor.userId, name: 'specs.connections.evidence_made' },
        )
        return { body, fileName, contentType: EVIDENCE_MEDIA_TYPE }
      },
    },

    'specs.connections.checkEvidence': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return { made: await deps.db.withOrg(params.orgId, (tx) => madeWith(tx, params.projectId, query.sha256), { userId: actorOf(ctx).userId, name: 'specs.connections.evidence_check' }) }
      },
    },
  }
}
