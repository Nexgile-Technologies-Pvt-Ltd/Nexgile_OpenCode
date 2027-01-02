/** Equal small approvals that a person can decide at once, because the package says so (`approval.together`). */
import type { ApprovalRequest, JsonObject } from '@nexgile/agent-runtime/contracts'
import { filesShown, votesOf } from '@nexgile/agent-runtime/people'
import { cameAgainOf, listApprovalsAlike, listDecisions, listRuns, type ApprovalRow, type PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { packageOf } from '../runs/packages.ts'
import { FileBehind, filesBehind } from './begun-with.ts'
import { asOpenTo } from './files-of-others.ts'
import { Fields, fieldsOfRequest, inOrder } from './fields.ts'
import { hasMoved } from './moving.ts'
import { notNowFor } from './not-now.ts'
import { mayDecideNow } from './sight.ts'
import { withTrueValues } from './true-values.ts'

export const AlikeLine = z.object({
  id: Id,
  title: z.string(),
  amount: z.object({ value: z.string(), currency: z.string() }).nullable(),
  input: z.record(z.string(), z.unknown()),
  inputFields: Fields,
  files: z.array(FileBehind),
  until: Time,
  run: Id,
  ...RunNames,
})
export type AlikeLine = z.input<typeof AlikeLine>

/**
 * With `approvalId` first. Empty: the package does not allow it, this person cannot decide it now, or it is far above the ones before, comes from an email to somebody else or has a day in it that is
 * another one by now, which is for somebody who looks at it alone. The others are open, for the same
 * action of the same workflow, asked for by the same rule in the same currency, and this person can decide each of them.
 */
export async function alikeOf(runtime: Runtime, area: string, person: PersonInArea, approvalId: string, most: number): Promise<{ reason: string | null; approvals: AlikeLine[]; more: boolean }> {
  const { store, clock } = runtime
  const now = clock.now()
  const { rows, runs } = await store.inArea(area, async (tx) => {
    const rows: ApprovalRow[] = []
    for (const row of await listApprovalsAlike(tx, approvalId)) {
      if (row.endsAt <= now || !mayDecideNow(row, person).may || row.farAbove?.length || row.mailSender === 'failed' || row.mailSender === 'not_proven' || row.mailInCopy || (await cameAgainOf(tx, row.runId))?.toRead) continue
      if (votesOf(await listDecisions(tx, row.id)).some((d) => d.person === person.id)) continue
      rows.push(row)
    }
    const found = await listRuns(tx, { ids: [...new Set(rows.map(({ runId }) => runId))] })
    return { rows, runs: new Map(found.map((run) => [run.id, run])) }
  }, 'inbox.alike')
  const loaded = await Promise.all(rows.map(async (row) => ({ row, request: (await store.load(area, row.request)) as unknown as ApprovalRequest })))
  const all = (await Promise.all(loaded.map(async (one) => ((await isMovedBy(runtime, area, one, now)) ? [] : [one])))).flat()
  const first = all.find(({ row }) => row.id === approvalId)
  if (!first?.request.together) return { reason: null, approvals: [], more: false }
  const alike = all.filter(({ row, request }) => row !== first.row && Boolean(request.together) && request.actionId === first.request.actionId && row.amount?.currency === first.row.amount?.currency)
  const shown = [first, ...alike].slice(0, most)
  const files = await store.inArea(area, async (tx) => {
    const ofRuns = new Map<string, FileBehind[]>()
    for (const runId of new Set(shown.map(({ row }) => row.runId))) ofRuns.set(runId, await filesBehind(tx, runtime.files, runId))
    return ofRuns
  }, 'inbox.alike')
  // each as its own release has it: a new one can wait beside one of the release before
  const digests = [...new Set(shown.map(({ request }) => request.scope.releaseDigest))]
  const packages = new Map(await Promise.all(digests.map(async (digest) => [digest, await packageOf(runtime, area, digest)] as const)))
  const schemaOf = ({ scope, actionId }: ApprovalRequest) => {
    const actions = packages.get(scope.releaseDigest)?.actions ?? {}
    return Object.hasOwn(actions, actionId) ? actions[actionId]!.input : undefined
  }
  return {
    reason: first.request.together,
    more: alike.length + 1 > most,
    approvals: await Promise.all(shown.map(async ({ row, request }): Promise<AlikeLine> => {
      const { title, input } = (await withTrueValues(runtime, { area, caseId: row.caseId }, { title: row.title, input: request.input })).view
      return { id: row.id, title, amount: row.amount, input: inOrder(schemaOf(request), input) as JsonObject, inputFields: fieldsOfRequest(schemaOf(request), request), files: await asOpenTo(runtime, area, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') }, filesShown(files.get(row.runId) ?? [], request.input), request.input, true), until: row.standInAskedAt === null ? row.deadlineAt : row.endsAt, run: row.runId, ...runNames(runs.get(row.runId)) }
    })),
  }
}

/** Its days are read for the morning when it would wait for that after a yes of now. */
async function isMovedBy(runtime: Runtime, area: string, { row, request }: { row: ApprovalRow; request: ApprovalRequest }, now: Date): Promise<boolean> {
  if (!request.moving?.words.length) return false
  const notNow = await notNowFor(runtime, area, row, request, await packageOf(runtime, area, request.scope.releaseDigest), false)
  return hasMoved(request, notNow ? new Date(notNow.until) : now)
}
