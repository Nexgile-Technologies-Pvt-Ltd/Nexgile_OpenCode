/**
 * Where words stand on the side of Studio: the tables of the stack's database, also in bytes, and the logs of its programs. For the words of a case, which
 * no table and no log of Studio may have (GRD-1). The deed `find` of apps/agent-runtime/src/__tests__/company-runtime-program.ts is the same for a Runtime.
 *
 * Ask for a word that has to be there as well: a search that finds nothing at all proves nothing. What a column holds encrypted is not found.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { platformScript, stackSetting } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'

const LOGS = join(REPO_ROOT, 'infra/.data/logs')

/** `org`: of a table that tells the organisation of a row, only its rows. Tests of other organisations run beside this one. */
export async function whereTheyStand(org: { id: string }, words: readonly string[]): Promise<Record<string, string[]>> {
  // the owner of the database, whom no rule for rows keeps out
  const [, username, password] = /^postgres(?:ql)?:\/\/([^:@/]+):([^@/]+)@/.exec(stackSetting('TEST_DATABASE_URL') ?? '') ?? []
  const said = await platformScript(['-e', `
    const { org, words, username, password } = ${JSON.stringify({ org: org.id, words, username, password })}
    const sql = new Bun.SQL(Object.assign(new URL(process.env.DATABASE_URL), { username, password }).href, { max: 1 })
    const tables = await sql\`select n.nspname as schema, c.relname as name, exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id') as of_org from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%'\`
    const found = Object.fromEntries(words.map((word) => [word, []]))
    for (const { schema, name, of_org } of tables) {
      const columns = words.map((_, i) => 'bool_or(position(lower($' + (2 * i + 1) + ') in lower(x::text)) > 0 or position($' + (2 * i + 2) + ' in x::text) > 0) as w' + i).join(', ')
      const [row] = await sql.unsafe('select ' + columns + ' from "' + schema + '"."' + name + '" x' + (of_org ? ' where org_id::text = $' + (2 * words.length + 1) : ''), [...words.flatMap((word) => [word, Buffer.from(word).toString('hex')]), ...(of_org ? [org] : [])])
      words.forEach((word, i) => { if (row['w' + i]) found[word].push(name) })
    }
    await sql.end()
    console.log(JSON.stringify(found))
  `], { timeout: 300_000 }) // the tables that belong to no organisation have what every test of this stack left there
  const found = JSON.parse(said) as Record<string, string[]>
  for (const file of readdirSync(LOGS, { withFileTypes: true })) {
    // a folder there is of the tests with a database, and not of the programs of the stack
    if (!file.isFile()) continue
    const { name } = file
    const text = readFileSync(join(LOGS, name), 'utf8')
    for (const word of words) if (text.includes(word)) found[word]!.push(name)
  }
  return found
}
