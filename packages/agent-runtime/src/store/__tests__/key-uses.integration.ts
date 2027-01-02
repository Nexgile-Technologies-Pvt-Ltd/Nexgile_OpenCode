/**
 * Every place that keeps something under a key of the settings is one that `keys renew` counts. One that it does not know goes with the old key,
 * and the command has said before that nobody needs that one any more.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestStore, type TestStore } from '../testing/index.ts'

const OF_THE_CASE = 'encrypted with the key of its case, which is counted in `cases`'
/** Bytes, or a name of a key, that no key of the settings has to open. Each with its reason: a new table is counted, or stands here. */
const NOT_COUNTED: Readonly<Record<string, string>> = {
  case_tests: OF_THE_CASE,
  computers: OF_THE_CASE,
  conversation_events: OF_THE_CASE,
  conversation_heard: OF_THE_CASE,
  conversation_sheets: OF_THE_CASE,
  conversation_summaries: OF_THE_CASE,
  conversation_turns: OF_THE_CASE,
  danger_reports: OF_THE_CASE,
  conversations: OF_THE_CASE,
  letters_out: OF_THE_CASE,
  page_pieces: OF_THE_CASE,
  person_asks: OF_THE_CASE,
  promises: OF_THE_CASE,
  quality_piece_scores: OF_THE_CASE,
  quality_round_scores: OF_THE_CASE,
  quality_scores: OF_THE_CASE,
  read_pages: OF_THE_CASE,
  recheck_runs: OF_THE_CASE,
  run_events: OF_THE_CASE,
  run_marks: OF_THE_CASE,
  workbench_repositories: OF_THE_CASE,
  workbenches: OF_THE_CASE,
  observations: 'the answer lies in the object store, encrypted with the key of its case, and the column is empty',
  run_file_parts: 'encrypted with a key of its own, which is counted in `run_files`',
  start_list_lines: 'encrypted with the key of their list, which is counted in `start_lists`',
  outside_computer_acts: 'gone after ten minutes, and whoever waits for one asks again',
  record_lists: 'a signature: `countListsBySigner` counts it',
  mail_designs: 'a picture for everybody who gets an email',
  receivers: 'a salt, which is no secret',
}

let t: TestStore
beforeAll(async () => {
  t = await createTestStore({ connections: 1 })
})
afterAll(async () => {
  await t?.drop()
})

/** The words of a function of the store, up to its end. */
function wordsOf(file: string, name: string): string {
  const text = readFileSync(join(import.meta.dir, '..', file), 'utf8')
  const from = text.indexOf(`export async function ${name}(`)
  expect(from).toBeGreaterThan(-1)
  return text.slice(from, text.indexOf('\n}\n', from))
}

test('a table with something under a key is counted, or says why not', async () => {
  const owner = new SQL(t.ownerUrl, { max: 1 })
  const tables = (await owner`
    select distinct c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where table_schema = 'public' and table_type = 'BASE TABLE' and (data_type = 'bytea' or column_name ~ '(^|_)key_id$') order by 1`) as Array<{ name: string }>
  await owner.close()
  const words = wordsOf('encrypted.ts', 'countKeyUses') + wordsOf('admin.ts', 'countKeyUsesBesides')
  const isCounted = (name: string): boolean => new RegExp(`\\bfrom ${name}\\b`).test(words)
  expect(tables.length).toBeGreaterThan(40)
  expect(tables.map(({ name }) => name).filter((name) => !isCounted(name))).toEqual(Object.keys(NOT_COUNTED).toSorted())
})
