/** Areas of the browser tests with files of many cases (FIL-7): what came in and what was written, of today and of long ago. The rows are those that work leaves behind, and only their days are made up. */
import { giveFilesToRun } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { handIn, writeIn } from './handed-in.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { scopeOf } from './recorded-run.ts'

/** What the settings say of each. The files of `hatbox` may take one megabyte together, and those of `casket` stay for no more than 90 days. */
export const DRAWER_AREAS: Readonly<Record<string, string>> = { drawer: '', dresser: '', bookcase: '', commode: '', credenza: '', bureaus: '', sideboard: '', armoire: '', cubby: '', wardrobe: '', satchel: '', hatbox: '    files: { spaceGb: 0.001 }\n', casket: '    fileDays: 90\n    locked: [fileDays]\n' }

export interface CaseOfFiles {
  key: string
  /** It ended so many days ago, and its files are as old. */
  daysAgo?: number
  isOpen?: boolean
  files: Array<{
    name: string
    text?: string
    /** The person who has given it. Without one, somebody whom nobody knows any more. */
    by?: string
    /** An agent has written it, or the workflow. */
    writtenBy?: 'agent' | 'workflow'
    /** And words of a model stand in it: all of them, or a part. */
    words?: 'all' | 'part'
    /** What the checks of the content have found in it. */
    personal?: string[]
  }>
}
type Owner = (parts: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>

export async function filesOfDrawer(program: Program, owner: Owner, { area, cases = [], many = 0 }: { area: string; cases?: CaseOfFiles[]; /** So many more like the last one, each of a case of its own. Nobody can open them: there are no bytes. */ many?: number }): Promise<Array<{ run: string; files: string[] }>> {
  const made: Array<{ run: string; files: string[] }> = []
  const release = { id: await installedRelease(program, {}, area), package: 'refund' }
  for (const { key, daysAgo = 0, isOpen = false, files } of cases) {
    const run = await openRun(program, { area, caseKey: key, startedBy: { kind: 'person', id: files[0]?.by ?? 'person-1' }, release })
    const { caseId } = await scopeOf(program, run, area)
    const ids: string[] = []
    for (const [at, { name, text = `The text of ${name}`, by = 'person-1', writtenBy, words, personal }] of files.entries()) {
      let id: string
      if (writtenBy) id = (await writeIn(program, run, text, { area, name: name.replace(/\.docx$/, ''), ...(writtenBy === 'agent' && { agent: 'clerk' }), ...(words && { words }) })).id
      else {
        id = (await handIn(program, name, new TextEncoder().encode(text), { id: by, headers: {} }, true, area)).id
        await program.runtime.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id, field: `papers.${at + 1}` }], { runId: run, caseId }), 'test')
      }
      if (personal) await owner`update files set personal = array(select jsonb_array_elements_text(${JSON.stringify(personal)}::text::jsonb)) where id = ${id}`
      ids.push(id)
    }
    // whoever stands first in the case stands first in the list
    await owner`update files f set added_at = now() - ${daysAgo}::int * interval '1 day' - n * interval '1 millisecond' from (select value as id, ordinality as n from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) with ordinality) i where f.id = i.id`
    if (!isOpen) await owner`update runs set state = 'done', ended_at = now() - ${daysAgo}::int * interval '1 day' where id = ${run}`
    made.push({ run, files: ids })
  }
  if (many > 0) {
    const { run, files } = made.at(-1)!
    // a case, a run and a file for each
    await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, data_key, created_at, spans, is_try)
      select c.area_id, c.id || '-' || i, c.package, c.workflow, c.key || '-' || i, c.run_id || '-' || i, c.key_until, c.data_key, c.created_at, c.spans, c.is_try
      from cases c join runs r on r.area_id = c.area_id and r.case_id = c.id, generate_series(1, ${many}::int) i where r.id = ${run}`
    await owner`insert into runs select (jsonb_populate_record(r, jsonb_build_object('id', r.id || '-' || i, 'case_id', r.case_id || '-' || i))).* from runs r, generate_series(1, ${many}::int) i where r.id = ${run}`
    await owner`insert into files select (jsonb_populate_record(f, jsonb_build_object('id', 'file-' || md5(f.id || i)::uuid, 'case_id', f.case_id || '-' || i, 'run_id', f.run_id || '-' || i, 'name', 'receipt ' || i || '.txt', 'search_name', 'receipt ' || i || '.txt', 'added_at', f.added_at - i * interval '1 minute'))).* from files f, generate_series(1, ${many}::int) i where f.id = ${files[0]!}`
    await owner`analyze files`
  }
  return made
}
