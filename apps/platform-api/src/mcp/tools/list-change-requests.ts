/**
 * `list_change_requests` (SCP-3): what people asked to change after a version was frozen, so that an agent that is told
 * "put CR-12 into this document" knows what the request says. The newest first, in pages; `state` for those of one state,
 * `request` (`CR-12`) for the whole of one: why, what should change, the places it names with their words as they were
 * when it was sent, its suggestions, the decisions with their reasons, and the phases that the change opens again.
 *
 * - Reading only: an agent never writes, sends, decides or finishes a request (docs/specs/change-requests.md).
 * - The person's own rights count, as on the page Changes: a guest has the project's documents that were shared, not
 *   its requests, and a demand of a list for named people is not in here at all.
 * - `feature_disabled`, and not listed, while the kill switch `specs.change_requests` is off.
 * - Nothing of a request goes into a log line or an audit entry.
 */
import type { OrgTx } from '@nexgile/db'
import type { ChangeRequest, ChangeRequestSummary } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { CHANGE_REQUESTS_FLAG, listRequests, readRequest, requestJson, summaryJson, uuidArray, verdictsOf } from '../../specs/change-requests/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tool answers while `specs.change_requests` is off. */
export const CHANGE_REQUESTS_OFF = "The project's change requests are turned off for now in this organisation."

export const changeRequestsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(CHANGE_REQUESTS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const STATE_WORDS = { draft: 'a draft', in_review: 'waits for a decision', decided: 'decided', done: 'accepted, and the change is made' } as const
const CHANGE_WORDS = { changed: 'Changed', added: 'New', removed: 'Dropped' } as const
const PHASE_WORDS = { approved: 'approved, so a person has to reopen it first', open: 'open, so it can be changed', approved_again: 'approved again since' } as const

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
/** What people wrote in several lines, set in under its label. */
const block = (label: string, s: string | null) => (s ? [`${label}:`, ...s.split(/\r?\n/).map((l) => `> ${l}`)] : [])
const stateWords = (r: Pick<ChangeRequestSummary, 'state' | 'decision'>) => (r.state === 'decided' && r.decision ? r.decision : STATE_WORDS[r.state])

/**
 * The phases of its specs that were approved when it was sent, as they are now. Reopening one withdraws the later ones
 * too, so a phase counts as opened for the request when it or an earlier one was reopened for it.
 */
async function phasesOf(tx: OrgTx, r: ChangeRequest) {
  const specs = (r.effect?.specs ?? []).filter((s) => s.phases.length > 0)
  if (specs.length === 0) return []
  const rows = await tx.named('mcp.change_requests.phases_now')<{ id: string; approved: string[] }>`
    select id, array(select jsonb_object_keys(coalesce(workflow -> 'approvals', '{}'::jsonb))) as approved
    from specs where org_id = ${tx.orgId} and id = any(${uuidArray(specs.map((s) => s.id))}::uuid[]) and deleted_at is null`
  const approved = new Map(rows.map((s) => [s.id, s.approved]))
  return specs.flatMap((s) => {
    const now = approved.get(s.id)
    if (!now) return []
    const first = s.phases.findIndex((phase) => r.reopens.some((p) => p.specId === s.id && p.phase === phase))
    return s.phases.map((phase, i) => ({
      spec: s.slug,
      title: s.title,
      phase,
      state: !now.includes(phase) ? ('open' as const) : first >= 0 && i >= first ? ('approved_again' as const) : ('approved' as const),
    }))
  })
}

export const listChangeRequestsTool = defineSpecsTool('list_change_requests', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => changeRequestsToolOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', CHANGE_REQUESTS_OFF, { flag: CHANGE_REQUESTS_FLAG })
  const found = await findOne(deps, ctx, orgs, 'list_change_requests', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { id: projectId, key: projectKey, name } = found.hit

  const read = await inOrg(deps, ctx, found.org, 'list_change_requests', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId })
    if (input.request !== undefined) {
      const row = await readRequest(tx, projectId, Number(input.request.slice('CR-'.length)))
      if (!row) throw new McpToolFailure('not_found', `The project ${projectKey} has no change request ${input.request}.`)
      const whole = await requestJson(tx, row, (await verdictsOf(tx, [row.id])).get(row.id) ?? [], false)
      return { items: [whole as ChangeRequestSummary], whole, phases: await phasesOf(tx, whole), total: 1, nextCursor: null }
    }
    const state = input.state ?? 'all'
    const page = await listRequests(tx, projectId, { state, limit: SPECS_MCP_LIMITS.changeRequestsPage, cursor: input.cursor }).catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'validation_failed') throw new McpToolFailure('invalid_input', 'cursor is not a nextCursor of this list.')
      throw err
    })
    const total = state === 'all' ? Object.values(page.counts).reduce((a, b) => a + b, 0) : page.counts[state]
    return { items: page.rows.map((r) => summaryJson(r, false)), whole: null, phases: [], total, nextCursor: page.nextCursor }
  })

  const base = `${projectUrl(deps, found.org.slug, projectKey)}/changes`
  const requests = read.items.map((r) => ({
    key: r.key,
    url: `${base}/${r.key}`,
    state: r.state,
    decision: r.decision,
    title: r.title,
    askedBy: r.askedBy,
    effortDays: r.effortDays,
    cost: r.cost,
    newDate: r.newDate,
    dateStays: r.dateStays,
    sentAt: r.sentAt,
    decidedAt: r.decidedAt,
  }))

  const detailOf = (r: ChangeRequest) => {
    const documents = new Map(r.documents.map((d) => [d.id, d]))
    const words = new Map((r.effect?.documents ?? []).flatMap((d) => d.requirements.flatMap((q) => q.criteria.map((c) => [`${d.document.id} ${c.id}`, c.text ?? null] as const))))
    return {
      why: r.why,
      what: r.what,
      risk: r.risk,
      frozenVersion: r.release?.name ?? null,
      copiedFrom: r.copiedFrom?.key ?? null,
      changes: r.places.map((p) => {
        const d = documents.get(p.documentId)
        return {
          change: p.change,
          documentId: p.documentId,
          document: d ? (d.specTitle ? `${d.specTitle}: ${d.title}` : d.title) : null,
          spec: d?.specSlug ?? null,
          place: p.anchor,
          text: p.anchor === null ? null : (words.get(`${p.documentId} ${p.anchor}`) ?? null),
          how: p.words,
          url: d ? documentUrl(deps, found.org.slug, projectKey, d.specSlug, d.kind, d.id, d.name) : null,
        }
      }),
      suggestions: r.suggestions,
      decisions: r.verdicts.map((v) => ({ decision: v.decision, reason: v.reason, by: v.by.name, at: v.at })),
      phases: read.phases,
    }
  }
  const detail = read.whole ? detailOf(read.whole) : null

  const line = (r: (typeof requests)[number]) =>
    `- **${r.key}** ${oneLine(r.title)} (${[stateWords(r), ...(r.askedBy ? [`asked by ${oneLine(r.askedBy)}`] : []), ...(r.effortDays === null ? [] : [`${r.effortDays} person days`]), ...(r.newDate ? [`new date ${r.newDate}`] : r.dateStays ? ['the date stays'] : [])].join(', ')}) ${r.url}`
  const text = requests.length === 0 ? [`${projectKey} has no change request${input.state && input.state !== 'all' ? ` in the state ${input.state}` : ''}.`] : detail ? requests.map(line) : [`Change requests of ${projectKey} (${read.total}):`, ...requests.map(line)]
  if (detail) {
    text.push(
      ...block('Why', detail.why),
      ...block('What should change', detail.what),
      ...block('Risk', detail.risk),
      ...(detail.frozenVersion ? [`Measured against the frozen version ${oneLine(detail.frozenVersion)}.`] : []),
      ...(detail.copiedFrom ? [`A copy of ${detail.copiedFrom}.`] : []),
      ...(detail.changes.length > 0 ? ['What it changes:'] : []),
      ...detail.changes.map((c) => `- ${CHANGE_WORDS[c.change]}: ${oneLine(c.document ?? 'a document that is gone')}${c.place ? `, ${c.place}` : c.change === 'added' ? '' : ', the document as a whole'} (document ${c.documentId})${c.text ? `: “${oneLine(c.text)}”` : ''}${c.how ? ` → ${oneLine(c.how)}` : ''}`),
      ...detail.suggestions.map((s) => `- Suggestion ${s.id} (${s.state}) in document ${s.documentId}: “${oneLine(s.before)}” → “${oneLine(s.after)}”`),
      ...detail.decisions.map((d) => `${d.decision[0]!.toUpperCase()}${d.decision.slice(1)} by ${oneLine(d.by ?? 'someone')} on ${d.at.slice(0, 10)}: ${oneLine(d.reason)}`),
      ...detail.phases.map((p) => `- ${oneLine(p.title)}, ${p.phase}: ${PHASE_WORDS[p.state]}`),
    )
    if (requests[0]!.decision !== 'accepted') text.push('Nobody has accepted this request, so no document may say yet that it holds.')
  }
  if (read.nextCursor) text.push(`${read.total} in all: call again with cursor ${read.nextCursor} for older ones.`)
  return { result: { project: { id: projectId, key: projectKey, name }, requests, total: read.total, nextCursor: read.nextCursor, ...(detail ? { detail } : {}) }, text: text.join('\n') }
})
