/**
 * TRC-2: `GET …/spec-projects/:projectId/sources-to-check`: the sources of a project's requirements whose file, lines of
 * code, frame in Figma, value in a configuration table or requirement of another project changed, or whose file was withdrawn (TRC-3), since somebody last
 * looked, as the reader may see them, and what they may do with each. Approved documents come first: nobody edits those by the way, so a change there
 * stays unseen the longest.
 *
 * Read by people with a role on the project. One whose file the reader may not open is listed with its place and the
 * date only (`sourcesFor`), and with names of people who can open it.
 */
import { SPEC_PHASES, type SourceCheckAction, type SourcesToCheck, type SourceToCheck, type SpecPhase, type SPECS_SOURCES_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { policyOf } from '../approval-policy.ts'
import { mayReopen, projectPeople, type SpecPolicyRef } from '../approvals.ts'
import { documentActionsOf, type SpecsActor } from '../authz.ts'
import { deputiesNow, type DeputiesAt } from '../deputies/store.ts'
import { actorOf, projectResource, READS, traceProject } from '../http.ts'
import { mayConfirmSources, mayReadKnowledge, readerOf, readRows, sourcesFor, type SourceReader } from '../requirement-sources.ts'
import { sourceDifferencesShown } from './switch.ts'
import { openSourcesByFile, openSourcesPage, ownerOf, type OpenSourcesAfter } from './rows.ts'

const OPENERS = 5
const NONE: SourcesToCheck = { items: [], counts: { all: 0, approved: 0, hidden: 0 }, nextCursor: null }

const encode = (after: OpenSourcesAfter) => Buffer.from(JSON.stringify([after.approved, after.changedAt, after.id]), 'utf8').toString('base64url')
function decode(cursor: string | undefined): OpenSourcesAfter | null {
  if (cursor === undefined) return null
  try {
    const [approved, changedAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof approved === 'boolean' && typeof changedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(changedAt) && !Number.isNaN(Date.parse(changedAt)) && typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)) {
      return { approved, changedAt, id }
    }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

interface DocumentRow extends Omit<SourceToCheck['document'], 'phase'> {
  policy: unknown
  steps: unknown
}

const phaseOf = (kind: string): SpecPhase | null => (kind === 'contract' ? 'design' : (SPEC_PHASES.find((p) => p === kind) ?? null))

async function documentsOf(tx: OrgTx, ids: readonly string[]): Promise<DocumentRow[]> {
  return tx.named('specs.source_changes.documents')<DocumentRow>`
    select d.id, d.kind, d.name, d.title, d.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", d.lock = 'approved' as approved, s.approval_policy as policy, s.approval_steps as steps, u.display_name as "ownerName"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id left join users u on u.id = ${ownerOf(tx)} where d.org_id = ${tx.orgId} and d.id = any(${`{${[...new Set(ids)].join()}}`}::uuid[])`
}

interface Listed {
  document: SourceToCheck['document']
  actions: ReadonlySet<SourceCheckAction>
}

/** The documents of a page, with what the reader may do in each. */
async function listedDocuments(tx: OrgTx, principal: Principal, actor: SpecsActor, projectId: string, ids: readonly string[], deputies: DeputiesAt): Promise<Map<string, Listed>> {
  const out = new Map<string, Listed>()
  if (ids.length === 0) return out
  for (const { policy, steps, ...d } of await documentsOf(tx, ids)) {
    const phase = d.specId === null ? null : phaseOf(d.kind)
    const access = await documentActionsOf(tx, principal, d.id)
    const actions = new Set<SourceCheckAction>()
    if (access) {
      if (mayConfirmSources(access)) actions.add('confirm')
      if (access.actions.has('specs.workItem.write') && sourceDifferencesShown(tx.orgId)) actions.add('code_wrong')
      if (access.actions.has('specs.document.suggest')) actions.add('suggest')
      if (access.actions.has('specs.document.edit')) actions.add('replace').add('remove')
      const spec: SpecPolicyRef | null = d.specId ? { id: d.specId, projectId, approvalPolicy: policyOf(policy, steps) } : null
      if (d.approved && phase && spec && (await mayReopen(tx, actor, spec, phase, deputies))) actions.add('reopen')
    }
    out.set(d.id, { document: { ...d, phase }, actions })
  }
  return out
}

/** The names of people who can open a file the reader cannot: the owners and admins of its project. */
async function openersOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (fileIds.length === 0) return out
  const files = await tx.named('specs.source_changes.hidden_files')<{ id: string; projectId: string | null }>`
    select id, project_id as "projectId" from knowledge_files where org_id = ${tx.orgId} and id = any(${`{${[...new Set(fileIds)].join()}}`}::uuid[]) and status <> 'deleted'`
  const names = new Map<string, string[]>()
  for (const { id, projectId } of files) {
    if (!projectId) continue
    if (!names.has(projectId)) {
      const people = await projectPeople(tx, projectId)
      names.set(projectId, people.flatMap((p) => ((p.role === 'owner' || p.role === 'admin') && p.displayName ? [p.displayName] : [])).slice(0, OPENERS))
    }
    out.set(id, names.get(projectId)!)
  }
  return out
}

/** What is left of a document's actions for one source: the words of today can be taken over only where the reader sees them. */
function allowedFor(source: SourceToCheck['source'], actions: ReadonlySet<SourceCheckAction>): SourceCheckAction[] {
  if (!source.readable) return []
  const hasNow = source.code ? source.code.state === 'changed' && source.code.now !== null : source.frame ? source.frame.now !== null : source.configRow ? source.configRow.now !== null : source.measurement ? source.measurement.now !== null : source.shared ? source.shared.state !== 'same' : source.change?.now != null
  // TRC-3: the same words, in a file that does not count any more
  const isWithdrawn = !source.change && source.withdrawn !== null
  // TRC-4: the same words, that hold no more soon, or already
  const ends = !source.change && source.validity?.asks != null
  // QAL-2: of lines that are known to say something else than the rule, the difference is where it is decided
  const differs = source.code?.difference !== undefined
  return [...actions].filter((a) => (a === 'confirm' ? !differs && (hasNow || isWithdrawn || ends) : a === 'code_wrong' ? !differs && source.code?.now != null : a !== 'replace' || source.withdrawn !== null || source.validity?.asks != null))
}

export interface SourcesToCheckInput {
  projectId: string
  document?: string | undefined
  limit: number
  cursor?: string | undefined
  /** SGN-8: the moment at which deputies count: whoever stands in for an approver may reopen like them. */
  deputies?: DeputiesAt
}

export async function sourcesToCheck(tx: OrgTx, principal: Principal, actor: SpecsActor, input: SourcesToCheckInput): Promise<SourcesToCheck> {
  const { projectId, limit } = input
  const documentId = input.document ?? null
  const reader: SourceReader = readerOf(principal)
  const page = await openSourcesPage(tx, { projectId, documentId, after: decode(input.cursor), limit })
  const byFile = await openSourcesByFile(tx, projectId, documentId)
  const readable = mayReadKnowledge(reader) ? await readableKnowledgeFiles(tx, reader.userId, byFile.flatMap((f) => (f.fileId ? [f.fileId] : [])), { countingIn: projectId }) : new Map<string, unknown>()
  const sum = (of: (f: (typeof byFile)[number]) => number) => byFile.reduce((n, f) => n + of(f), 0)
  const counts = { all: sum((f) => f.all), approved: sum((f) => f.approved), hidden: sum((f) => (f.fileId && !readable.has(f.fileId) ? f.all : 0)) }
  if (page.ids.length === 0) return { ...NONE, counts }

  const rows = await readRows(tx, page.ids.map((r) => r.id))
  const sources = new Map((await sourcesFor(tx, reader, page.ids[0]!.documentId, projectId, rows)).map((s) => [s.id, s]))
  const documents = await listedDocuments(tx, principal, actor, projectId, page.ids.map((r) => r.documentId), input.deputies ?? null)
  const fileOf = new Map(rows.map((r) => [r.id, r.fileId]))
  const openers = await openersOf(tx, [...sources.values()].flatMap((s) => (s.readable ? [] : [fileOf.get(s.id)].filter((id) => id != null))))
  return {
    items: page.ids.flatMap(({ id, documentId: of }): SourceToCheck[] => {
      const source = sources.get(id)
      const listed = documents.get(of)
      if (!source || !listed) return []
      return [{ source, document: listed.document, openers: source.readable ? [] : (openers.get(fileOf.get(id) ?? '') ?? []), allowed: allowedFor(source, listed.actions) }]
    }),
    counts,
    nextCursor: page.next && encode(page.next),
  }
}

export function sourcesToCheckHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_SOURCES_ROUTES, 'specs.sources.toCheck'>> {
  return {
    'specs.sources.toCheck': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        if (!deps.flags.isEnabled('specs.requirement_sources', { orgId: params.orgId, userId: readerOf(ctx.principal).userId })) return NONE
        return sourcesToCheck(orgScope(ctx).tx, ctx.principal, actorOf(ctx), { projectId: params.projectId, document: query.document, limit: query.limit, cursor: query.cursor, deputies: deputiesNow(deps, params.orgId) })
      },
    },
  }
}
