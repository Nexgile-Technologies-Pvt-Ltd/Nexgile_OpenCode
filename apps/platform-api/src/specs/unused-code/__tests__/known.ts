/** DBR-8 (#1019): stores that these programs of a repository are probably never used, for the tests of what a run does with them: a look at the code, and a list of production that did not see them. */
import type { OrgTx } from '@nexgile/db'
import { insertList, lockProject, writeLook } from '../store.ts'

/** Each file holds one program with nothing beside it; `period`: the days of the list. */
export async function saysUnused(tx: OrgTx, of: { projectId: string; connectionId: string; userId: string; at: Date }, files: readonly string[], period = { from: '2025-01-01', to: '2026-06-30' }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await lockProject(tx, of.projectId)
  const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1).replace(/\.\w+$/, '')
  await insertList(tx, of.projectId, { id, name: 'Production', kind: 'programs', format: 'table', ...period, entries: [{ name: 'PAYROLL', file: null, calls: 12 }, ...files.map((file) => ({ name: nameOf(file), file: null, calls: 0 }))], importedBy: of.userId, importedAt: of.at })
  await writeLook(
    tx,
    of.projectId,
    of.connectionId,
    {
      state: 'answered',
      commit: 'c0de'.repeat(10),
      files: files.length + 1,
      cut: false,
      found: files.map((file) => ({ name: nameOf(file), what: 'program', sort: 'program', in: null, file, line: 1, lines: 40, why: 'nothing_uses', by: null, whole: true })),
      foundTotal: files.length,
      startable: [{ name: 'PAYROLL', what: 'program', sort: 'program', in: null, file: 'cobol/PAYROLL.cbl', line: 1, used: true, runs: null }],
      startableTotal: 1,
      named: [],
      namedTotal: 0,
    },
    { userId: of.userId, at: of.at },
  )
  return id
}
