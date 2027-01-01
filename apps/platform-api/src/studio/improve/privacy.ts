/**
 * What exports hold of the changes that people took over or refused (QUA-5). The table has them encrypted, so they are read here:
 * `studio-improve-decisions.jsonl` of the organisation, one line for each, and `studio-improve-decisions.json` of the person who decided, with their words.
 * The findings of EVA-7 are the same: `studio-findings.jsonl` has their sentences and what was said about them, `studio-findings.json` what the person said.
 */
import type { OrgTx } from '@nexgile/db'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
import { uuidList } from '../lists.ts'
import { EVENT_LABEL, type EventBody, NAME_LABEL, type Needs, NEEDS_LABEL } from './findings-store.ts'
import { open } from './sealed.ts'
import { DECISION_LABEL, type DecisionBody } from './store.ts'

export const IMPROVE_DECISIONS_EXPORT_PART = 'studio-improve-decisions'
export const IMPROVE_DECISIONS_FILE = 'studio-improve-decisions.jsonl'
export const MY_IMPROVE_DECISIONS_FILE = 'studio-improve-decisions.json'
const PAGE = 100

interface Row {
  id: string
  projectId: string
  /** Of the project. Null: it is shut to the person now. */
  title: string | null
  area: string
  decision: string
  version: number | null
  arrivedIn: number | null
  body: Uint8Array
  by: string | null
  at: Date
}

async function pageOf(decryptForOrg: DecryptForOrg, tx: OrgTx, after: string | null, by: string | null) {
  const rows = await tx.named('studio.improve.export')<Row>`
    select d.id, d.project_id as "projectId", case when ${by}::uuid is not null and studio_project_shut_to(p.org_id, p.id::text, ${by}) then null else p.title end as title,
      d.area, d.decision, d.version, d.arrived_version as "arrivedIn", d.body_encrypted as body, d.decided_by as by, d.decided_at as at
    from studio_improve_decisions d join studio_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${tx.orgId} and (${by}::uuid is null or d.decided_by = ${by}::uuid) and (${after}::uuid is null or d.id > ${after}::uuid) order by d.id limit ${PAGE}`
  return Promise.all(rows.map(async ({ body, at, ...row }) => ({
    ...row, at: at.toISOString(), ...(JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: DECISION_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(body))))) as DecisionBody),
  })))
}

export function improveDecisionsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  return linesOf(IMPROVE_DECISIONS_FILE, 'studioImproveDecisions', (tx, after) => pageOf(decryptForOrg, tx, after, null))
}

/** A file with a line for each. */
function linesOf(file: string, counted: string, read: (tx: OrgTx, after: string | null) => Promise<ReadonlyArray<{ id: string }>>): ExportPartFn {
  return async (ctx) => {
    let [count, after]: [number, string | null] = [0, null]
    const encoder = new TextEncoder()
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page = await ctx.db.withOrg(ctx.orgId!, (tx) => read(tx, after), { name: 'studio.export_improve', userId: ctx.userId })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map((one) => `${JSON.stringify(redactExportValue(one))}\n`).join('')))
        count += page.length
        after = page.at(-1)?.id ?? null
        if (page.length < PAGE) controller.close()
      },
    })
    await ctx.archive.addStream(file, lines, ctx.signal)
    ctx.count(counted, count)
  }
}

/** What the person decided, and why they said no. The group and the change belong to the organisation, and a project that is shut to them has no title. */
export function myImproveDecisionsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  return mineOf(MY_IMPROVE_DECISIONS_FILE, 'studioImproveDecisions', async (tx, after, userId) =>
    (await pageOf(decryptForOrg, tx, after, userId)).map(({ id, projectId, title, decision, version, branch = null, at, reason }) => ({ id, orgId: tx.orgId, projectId, project: title, decision, version, branch, at, words: reason })))
}

/** A file with what one person did in all their organisations. The `id` only leads to the next page. */
function mineOf(file: string, counted: string, read: (tx: OrgTx, after: string | null, userId: string) => Promise<ReadonlyArray<{ id: string }>>): ExportPartFn {
  return async (ctx) => {
    const orgs = await ctx.db.withUser(
      ctx.userId,
      (tx) => tx.named('studio.improve.export_orgs')<{ id: string }>`
        select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
      { name: 'studio.export_improve_orgs' },
    )
    const mine: object[] = []
    for (const { id: orgId } of orgs) {
      for (let after: string | null = null, isMore = true; isMore;) {
        const page = await ctx.db.withOrg(orgId, (tx) => read(tx, after, ctx.userId), { name: 'studio.export_improve' })
        mine.push(...page.map(({ id: _, ...one }) => one))
        ;[after, isMore] = [page.at(-1)?.id ?? null, page.length === PAGE]
      }
    }
    ctx.archive.addRedactedJson(file, mine)
    ctx.count(counted, mine.length)
  }
}

// ── findings (EVA-7) ─────────────────────────────────────────────────────────

export const FINDINGS_EXPORT_PART = 'studio-findings'
export const FINDINGS_FILE = 'studio-findings.jsonl'
export const MY_FINDINGS_FILE = 'studio-findings.json'

interface EventExport {
  id: string
  findingId: string
  projectId: string
  /** Of the project. Null: it is shut to the person now. */
  title: string | null
  what: string
  /** Such as the state that they gave it. */
  details: object
  body: Uint8Array | null
  at: Date
  /** Somebody else did it, and gave the finding to this person. */
  toMe: boolean
}

/** Each finding with its sentence, what is missing, and what people wrote about it. */
export function findingsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  const env = { decryptForOrg }
  return linesOf(FINDINGS_FILE, 'studioFindings', async (tx, after) => {
    const rows = await tx.named('studio.findings.export')<{ id: string; projectId: string; area: string; agent: string | null; name: Uint8Array; needs: Uint8Array | null }>`
      select id, project_id as "projectId", area, agent, name_encrypted as name, needs_encrypted as needs from studio_findings
      where org_id = ${tx.orgId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`
    const events = await tx.named('studio.findings.export_words')<{ id: string; findingId: string; what: string; at: Date; body: Uint8Array }>`
      select id, finding_id as "findingId", what, at, body_encrypted as body from studio_finding_events
      where org_id = ${tx.orgId} and body_encrypted is not null and finding_id = any(${uuidList(tx, rows.map(({ id }) => id))}) order by at, id`
    const words = await Promise.all(events.map(async ({ id, findingId, what, at, body }) => ({ findingId, what, at: at.toISOString(), ...(await open<EventBody>(env, tx, EVENT_LABEL, id, body)) })))
    return Promise.all(rows.map(async ({ name, needs, ...row }) => ({
      ...row, name: await open<string>(env, tx, NAME_LABEL, row.id, name), needs: needs && (await open<Needs>(env, tx, NEEDS_LABEL, row.id, needs)),
      words: words.filter(({ findingId }) => findingId === row.id).map(({ findingId: _, ...one }) => one),
    })))
  })
}

/** What the person said about findings, and which ones were given to them. The sentence of a finding belongs to the organisation, and a project that is shut to them has no title. */
export function myFindingsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  return mineOf(MY_FINDINGS_FILE, 'studioFindings', async (tx, after, userId) => {
    const rows = await tx.named('studio.findings.export_mine')<EventExport>`
      select e.id, e.finding_id as "findingId", e.project_id as "projectId", case when studio_project_shut_to(p.org_id, p.id::text, ${userId}) then null else p.title end as title,
        e.what, e.details, case when e.by_user = ${userId} then e.body_encrypted end as body, e.at, e.by_user is distinct from ${userId} as "toMe"
      from studio_finding_events e join studio_projects p on p.org_id = e.org_id and p.id = e.project_id
      where e.org_id = ${tx.orgId} and (e.by_user = ${userId} or e.to_user = ${userId}) and (${after}::uuid is null or e.id > ${after}::uuid) order by e.id limit ${PAGE}`
    return Promise.all(rows.map(async ({ title, body, at, ...row }) => ({
      ...row, orgId: tx.orgId, project: title, at: at.toISOString(), words: body ? ((await open<EventBody>({ decryptForOrg }, tx, EVENT_LABEL, row.id, body)).why ?? null) : null,
    })))
  })
}
