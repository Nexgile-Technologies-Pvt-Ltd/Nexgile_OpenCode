/**
 * What exports hold of the changes that people took over or refused (QUA-5). The table has them encrypted, so they are read here:
 * `studio-improve-decisions.jsonl` of the organisation, one line for each, and `studio-improve-decisions.json` of the person who decided, with their words.
 */
import type { OrgTx } from '@nexgile/db'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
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
  body: Uint8Array
  by: string | null
  at: Date
}

async function pageOf(decryptForOrg: DecryptForOrg, tx: OrgTx, after: string | null, by: string | null) {
  const rows = await tx.named('studio.improve.export')<Row>`
    select d.id, d.project_id as "projectId", case when ${by}::uuid is not null and studio_project_shut_to(p.org_id, p.id::text, ${by}) then null else p.title end as title,
      d.area, d.decision, d.version, d.body_encrypted as body, d.decided_by as by, d.decided_at as at
    from studio_improve_decisions d join studio_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${tx.orgId} and (${by}::uuid is null or d.decided_by = ${by}::uuid) and (${after}::uuid is null or d.id > ${after}::uuid) order by d.id limit ${PAGE}`
  return Promise.all(rows.map(async ({ body, at, ...row }) => ({
    ...row, at: at.toISOString(), ...(JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: DECISION_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(body))))) as DecisionBody),
  })))
}

export function improveDecisionsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  return async (ctx) => {
    let [count, after]: [number, string | null] = [0, null]
    const encoder = new TextEncoder()
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page = await ctx.db.withOrg(ctx.orgId!, (tx) => pageOf(decryptForOrg, tx, after, null), { name: 'studio.export_improve', userId: ctx.userId })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map((one) => `${JSON.stringify(redactExportValue(one))}\n`).join('')))
        count += page.length
        after = page.at(-1)?.id ?? null
        if (page.length < PAGE) controller.close()
      },
    })
    await ctx.archive.addStream(IMPROVE_DECISIONS_FILE, lines, ctx.signal)
    ctx.count('studioImproveDecisions', count)
  }
}

/** What the person decided, and why they said no. The group and the change belong to the organisation, and a project that is shut to them has no title. */
export function myImproveDecisionsPart(decryptForOrg: DecryptForOrg): ExportPartFn {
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
        const page = await ctx.db.withOrg(orgId, (tx) => pageOf(decryptForOrg, tx, after, ctx.userId), { name: 'studio.export_improve' })
        mine.push(...page.map(({ projectId, title, decision, version, at, reason }) => ({ orgId, projectId, project: title, decision, version, at, words: reason })))
        ;[after, isMore] = [page.at(-1)?.id ?? null, page.length === PAGE]
      }
    }
    ctx.archive.addRedactedJson(MY_IMPROVE_DECISIONS_FILE, mine)
    ctx.count('studioImproveDecisions', mine.length)
  }
}
