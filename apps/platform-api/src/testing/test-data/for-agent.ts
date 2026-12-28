/**
 * What the test agent gets of the rows that a test case uses (OLD-8, docs/specs/test-data.md, "In a test run"): the same CSV that a person
 * downloads, and what should happen with each row. Real data never goes to a model: a case that uses some is for a person.
 */
import type { TestExecutionPromptData } from '@nexgile/shared/specs/test-execution-prompt'
import type { OrgTx } from '@nexgile/db'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { chosenRows, csvOf } from './rows.ts'
import { dataOfCase, readSet, tablesOf } from './store.ts'

export async function usesRealData(tx: OrgTx, caseId: string): Promise<boolean> {
  const [found] = await tx.named('test_data.real_of_case')<{ found: boolean }>`
    select exists (
      select 1 from test_case_data d join test_data_sets s on s.org_id = d.org_id and s.id = d.set_id
      where d.org_id = ${tx.orgId} and d.case_id = ${caseId} and s.way = 'real'
    ) as found`
  return found!.found
}

export async function dataForAgent(tx: OrgTx, objects: Pick<ObjectsService, 'read'>, caseId: string): Promise<TestExecutionPromptData[]> {
  const out: TestExecutionPromptData[] = []
  for (const item of await dataOfCase(tx, caseId)) {
    const set = await readSet(tx, item.setId)
    // it can become a case with real rows after the turn began
    if (!set || set.way === 'real') continue
    const table = (await tablesOf(tx, [set.id])).find((t) => t.position === item.table)
    if (!table) continue
    const rows = await chosenRows(tx, objects, set, table, item.rows)
    const idAt = Math.max(0, set.plan?.tables[item.table]?.columns.findIndex((c) => c.type === 'id') ?? 0)
    out.push({
      table: table.name,
      rows: rows.length,
      csv: new TextDecoder().decode(csvOf(table.columns, rows.map((r) => r.cells))),
      expected: rows.flatMap((r) => (r.case?.expected ? [{ row: r.cells[idAt] ?? '', outcome: r.case.expected }] : [])),
    })
  }
  return out
}
