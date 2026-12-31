/**
 * WLK-6: the page of a feature begins with its name (`newFeatureHeading`), its design too, and the name on the page and the first line of its text are
 * one thing for whoever reads it, also in a file that was downloaded. So with another name the first line follows, as the person who gave
 * the name, as long as it still says the old one; a first line that says something else stays as it is, and so does an approved page.
 *
 * It is a change of its own after the name is stored: a document's room has its own transaction. When it cannot be made, the name holds
 * all the same.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_PROJECT_DOCS_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import type { Logger } from '../observability/logger.ts'
import { applyServerChange, ServerChangeStoredError } from './collab/index.ts'
import { fullDepthOn } from './full-depth.ts'
import { actorOf, documentResource, OWN_AUDIT, specsContext, traceProject, WRITES } from './http.ts'
import { designOf, projectDocSummary, requireProjectDoc, updateProjectDoc, type ProjectDocRow, type UpdateProjectDocInput } from './project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from './store.ts'
import { SpoiledDocument, writeHeadings } from './word-changes/document.ts'

export interface NameInTextEnv {
  logger: Logger
  applyServerChange?: typeof applyServerChange
}

/** The page is approved: its text stays. */
class PageIsApproved extends Error {}

/** A page that has another name since. */
export interface RenamedPage {
  documentId: string
  was: string
  now: string
}

const plain = (title: string) => title.replace(/\s+/g, ' ').trim()

async function nameInText(env: NameInTextEnv, orgId: string, userId: string, page: RenamedPage): Promise<void> {
  const { documentId } = page
  const [was, now] = [plain(page.was), plain(page.now)]
  if (was === now || now === '') return
  try {
    await (env.applyServerChange ?? applyServerChange)(
      orgId,
      documentId,
      { kind: 'api', actorUserId: userId, ref: 'name' },
      (live) => {
        writeHeadings(live, [{ id: documentId, now: was, right: now, saved: null }], { first: true })
      },
      {
        async precondition(tx) {
          const [page] = await tx.named('specs.name_in_text.lock')<{ approved: boolean }>`select lock is not distinct from 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
          if (page?.approved) throw new PageIsApproved()
        },
      },
    )
  } catch (err) {
    // stored, and its copy as Markdown follows; or nothing was to be written
    if (err instanceof ServerChangeStoredError || err instanceof PageIsApproved || err instanceof SpoiledDocument) return
    env.logger.warn('The first line of a page did not follow its name', { event: 'specs.name_in_text.failed', org_id: orgId, document_id: documentId, err })
  }
}

/** One after the other, after the transaction that gave the names. */
export async function namesInText(env: NameInTextEnv, orgId: string, userId: string, pages: readonly RenamedPage[]): Promise<void> {
  for (const page of pages) await nameInText(env, orgId, userId, page)
}

/** `updateProjectDoc`, with the pages that have another name since: their text follows after the transaction (`namesInText`). A skill's text is its own. */
export async function updateAndName(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, input: UpdateProjectDocInput): Promise<{ doc: ProjectDocRow; renamed: RenamedPage[] }> {
  const { title: was } = await requireProjectDoc(tx, documentId, { lock: true })
  const doc = await updateProjectDoc(tx, ctx, actor, documentId, input)
  if (doc.title === was || doc.kind === 'skill') return { doc, renamed: [] }
  // the design of a feature took the name over
  const design = doc.kind === 'feature' ? await designOf(tx, documentId) : null
  return { doc, renamed: [doc, ...(design?.title === doc.title ? [design] : [])].map((d) => ({ documentId: d.id, was, now: doc.title })) }
}

// ---- handlers ----

type R = Pick<typeof SPECS_PROJECT_DOCS_ROUTES, 'specs.projectDocs.update'>

export function projectDocNameHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.projectDocs.update': {
      // the text of the page has a transaction of its own, after the name's
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const { doc, renamed } = await deps.db.withOrg(params.orgId, (tx) => updateAndName(tx, specsContext(deps, ctx), actor, params.documentId, body), { userId: actor.userId, name: 'specs.project_docs.change' })
        traceProject(ctx, doc.projectId)
        if (fullDepthOn(deps.flags, params.orgId, actor.userId)) await namesInText({ logger: ctx.log }, params.orgId, actor.userId, renamed)
        return projectDocSummary(doc)
      },
    },
  }
}
