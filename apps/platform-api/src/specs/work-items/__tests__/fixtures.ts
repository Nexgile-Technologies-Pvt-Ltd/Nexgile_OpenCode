/**
 * The work items test fixture (SPC-10 step 11), on SPC-01's `createSpecsFixture`. Later issues' tests (HND-01, HND-03,
 * SAG-08 and others) use it:
 *
 *   const t = await createTestDatabase()
 *   const f = await createSpecsFixture(t.db)
 *   const w = await createWorkItemsFixture(t.db, f)
 *   w.items['NEX-3']   // task 2.1 "Create the User model", Done, parent NEX-2 (an empty box gives Ready)
 *
 * It writes the `PLAN` sample of the `spec-work-items` seed (infra/dev/seed/spec-project/demo-tasks.md) into the
 * fixture spec's live `tasks.md` (a server change as the fixture's owner) and runs SPC-10's generation on it as the
 * owner, through `withLiveDocuments` (this process's co-editing service when a test started one, otherwise one of its
 * own for the call). The five items are the task lines 1, 2, 2.1, 2.2 and 3, keyed `<project key>-1` to `-5` (the
 * project is new, so its numbers start at 1), each with its `_Item:` line in the document.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Db } from '@nexgile/db'
import type { SpecsFixture } from '../../__tests__/fixtures.ts'
import { createLogger, type Logger } from '../../../observability/logger.ts'
import { specTasksOf } from '../live.ts'
import { findItem, readItem, type WorkItemRow } from '../records.ts'
import { generateWorkItems } from '../generate.ts'
import { withLiveDocuments } from '../standalone.ts'

/** The seed's tasks.md: tasks 1, 2, 2.1, 2.2 and 3 (spec-project's demo spec). */
export const WORK_ITEMS_PLAN = readFileSync(resolve(import.meta.dir, '../../../../../../infra/dev/seed/spec-project/demo-tasks.md'), 'utf8')

/** The task line of each item, in the order the fixture's keys are numbered. */
export const WORK_ITEMS_PLAN_TASKS = ['1', '2', '2.1', '2.2', '3'] as const

export interface WorkItemsFixture {
  /** The fixture spec's `tasks.md`. */
  documentId: string
  /** The five keys in task order (`NEX-1` … `NEX-5` on the first fixture of a run). */
  keys: string[]
  /** Each item as the records hold it, by key. */
  items: Record<string, WorkItemRow>
  /** The item of a task line ('1', '2', '2.1', '2.2', '3'). */
  byTask: Record<(typeof WORK_ITEMS_PLAN_TASKS)[number], WorkItemRow>
}

const quietLogger = (): Logger => createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

/** See the file comment. `logger` receives the co-editing service's lines (none by default). */
export async function createWorkItemsFixture(db: Db, fixture: SpecsFixture, options: { logger?: Logger } = {}): Promise<WorkItemsFixture> {
  const owner = fixture.people.owner
  const orgId = fixture.orgA.id
  const specId = fixture.spec.id
  const logger = options.logger ?? quietLogger()
  const spec = await fixture.inA((tx) => specTasksOf(tx, specId), owner.userId)
  if (!spec) throw new Error(`createWorkItemsFixture: the spec ${fixture.spec.slug} has no tasks.md`)
  const made = await withLiveDocuments({ db, audit: fixture.ctx.audit, logger, now: fixture.ctx.now }, async (env) => {
    await env.applyServerChange(orgId, spec.documentId, { kind: 'api', actorUserId: owner.userId, ref: 'fixture:work-items' }, ({ doc, adapter, kind }) =>
      adapter.applyMarkdown(doc, WORK_ITEMS_PLAN, kind, 'fixture'),
    )
    return generateWorkItems(env, orgId, specId, owner)
  })
  if (made.created.length !== WORK_ITEMS_PLAN_TASKS.length) throw new Error(`createWorkItemsFixture: expected 5 new items, made ${made.created.length} (${made.created.join(', ')})`)
  const rows = await fixture.inA(async (tx) => {
    const out: WorkItemRow[] = []
    for (const key of made.created) {
      const at = await findItem(tx, key)
      const row = at && (await readItem(tx, at.id))
      if (!row) throw new Error(`createWorkItemsFixture: ${key} was made but cannot be read`)
      out.push(row)
    }
    return out
  }, owner.userId)
  const items = Object.fromEntries(made.created.map((key, i) => [key, rows[i] as WorkItemRow]))
  const byTask = Object.fromEntries(WORK_ITEMS_PLAN_TASKS.map((task, i) => [task, rows[i] as WorkItemRow])) as WorkItemsFixture['byTask']
  return { documentId: spec.documentId, keys: made.created, items, byTask }
}
