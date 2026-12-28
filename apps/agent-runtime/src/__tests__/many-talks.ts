import type { SQL } from 'bun'

/**
 * So many conversations like this one, each a minute older than the one before, and with a case and a run of its own, as a real one has them. The key of a case holds for
 * it alone, so nobody can read their names.
 */
export async function manyTalks(owner: SQL, model: string, count: number): Promise<void> {
  // with a name of their own for each model: a second person can have as many
  const id = `'many-${model.slice(-6)}-' || n`
  await owner.begin(async (sql) => {
    await sql`create temporary table one on commit drop as select c.*, r.id as run from conversations c join runs r on r.id = c.first_run_id where c.id = ${model}`
    await sql.unsafe(`create temporary table many on commit drop as select ${id} as id, now() - n * interval '1 minute' as at from generate_series(1, ${count}) n`)
    const like = async (table: string, from: string, change: Record<string, string>) => {
      const names = ((await sql.unsafe(`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = '${table}' and is_generated = 'NEVER' order by ordinal_position`)) as Array<{ name: string }>).map(({ name }) => name)
      await sql.unsafe(`insert into ${table} (${names.join(', ')}) select ${names.map((name) => change[name] ?? `x.${name}`).join(', ')} from ${table} x cross join many where ${from}`)
    }
    await like('cases', 'x.id = (select case_id from one)', { id: `'case-' || many.id`, key: `'key-' || many.id`, run_id: `'run-' || many.id`, data_key: 'null' })
    await like('runs', 'x.id = (select run from one)', { id: `'run-' || many.id`, case_id: `'case-' || many.id`, created_at: 'many.at', started_at: 'many.at', ended_at: 'many.at', state: `'done'` })
    await like('conversations', `x.id = '${model}'`, { id: 'many.id', case_id: `'case-' || many.id`, first_run_id: `'run-' || many.id`, begin_key: 'null', created_at: 'many.at', last_at: 'many.at' })
    await like('conversation_turns', `x.conversation_id = '${model}' and x.number = 1`, { conversation_id: 'many.id', run_id: `'run-' || many.id`, key: `'key-' || many.id`, said_at: 'many.at' })
  })
  await owner.unsafe('analyze conversations, conversation_turns, runs, cases')
}
