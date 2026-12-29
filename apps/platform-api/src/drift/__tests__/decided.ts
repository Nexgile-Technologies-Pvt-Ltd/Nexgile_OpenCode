/** QAL-2: a difference with its answer, for tests of other modules that only need it to be there. */
import type { SQL } from 'bun'

export interface DecidedPlace {
  documentId: string
  anchor: string
  says: string
  value: string | null
}

/** Writes the difference as its answer left it; the first text is the right side. */
export async function writeDecided(
  admin: SQL,
  o: { orgId: string; projectId: string; userId: string; number?: number; state?: 'code_wrong' | 'text_wrong' | 'open'; texts: readonly DecidedPlace[]; code: { repositoryId: string; path: string; line: number; says: string; value: string | null } },
): Promise<string> {
  const id = Bun.randomUUIDv7()
  const { state = 'code_wrong', number = 1 } = o
  const [at, by] = state === 'open' ? [null, null] : [new Date(), o.userId]
  await admin`
    insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, decided_by, decided_at, right_position, created_at, updated_at)
    values (${id}, ${o.orgId}, ${o.projectId}, ${number}, 'Which value is right?', ${state}, '{requirement,code}', now(), ${by}, ${at}, ${state === 'code_wrong' ? 1 : null}, now(), now())`
  for (const [i, t] of o.texts.entries())
    await admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, says, value) values (${o.orgId}, ${o.projectId}, ${id}, ${i + 1}, 'requirement', ${t.documentId}, ${t.anchor}, ${t.says}, ${t.value})`
  const { code } = o
  await admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says, value)
    values (${o.orgId}, ${o.projectId}, ${id}, ${o.texts.length + 1}, 'code', ${code.repositoryId}, ${'a'.repeat(40)}, ${code.path}, ${code.line}, ${code.line}, ${code.says}, ${code.value})`
  return id
}
