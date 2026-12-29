/**
 * What company D of the acceptance has beside the systems of the others (docs/agents/acceptance.md): a claims desk whose work begins with files.
 * The recognition of the photos, the reader of archives and the program that writes the letters are the real ones. Only the model and the archive
 * are made up.
 */
import { SQL } from 'bun'
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { DEV_FILELY } from '../dev/fake-business.ts'

export const CLAIMS_SECRETS = { ACCEPTANCE_ARCHIVE_KEY: DEV_FILELY.apiKeys.clerk }

/** Olivia looks after the server and says yes to a claim, Adam looks after the agents, Mia stands at the goods desk, Victor reads the records. Eddie has nothing to do with it. */
export const claimsArea = (businessUrl: string) => ({
  features: ['files', 'memory'],
  connections: { archive: { kind: 'http', settings: { url: `${businessUrl}/filely`, sign_in: { header: 'X-Api-Key' } }, secret: { env: 'ACCEPTANCE_ARCHIVE_KEY' }, test: { worlds: `${businessUrl}/_dev/worlds`, system: 'filely' } } },
  roles: {
    administrator: { people: ['owner@acme.test', 'admin@acme.test'] },
    operator: { people: ['admin@acme.test'] },
    builder: { people: ['admin@acme.test'] },
    auditor: { people: ['viewer@acme.test'] },
    'goods-desk': { people: ['member@acme.test'] },
    'purchasing-lead': { people: ['admin@acme.test'] },
    'finance-lead': { people: ['owner@acme.test'] },
    'finance-head': { people: ['admin@acme.test'] },
    employee: { people: ['editor@acme.test'] },
  },
})

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Plays the reader at the claims desk. It says what stands in the papers, and nothing else: a number that nobody could read is missing in its answer. */
export const playReader: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Array<{ role: string; content: unknown }>
  if (!messages.some((message) => message.role !== 'user' && messageText(message).includes('You read the papers of a delivery for the goods desk.'))) return undefined
  const text = messages.filter(({ role }) => role === 'user').map(messageText).join('\n')
  const [, day, month, year] = /Date\W+(\d{1,2}) (\w+) (\d{4})/.exec(text) ?? []
  const [, name, street, city] = /^(.+ (?:GmbH|Ltd))\n+([^\n,]*), (\d{5} [^\n]+)$/m.exec(text) ?? []
  // the list of the order: number, name, price, as a table or as lines
  const parts = [...text.matchAll(/^(?:\| \d+ \| )?(P-\d+) \| ([^|\n]+) \| (\d+\.\d\d)(?: \|)?$/gm)].map(([, part, name, price]) => ({ part: part!, name: name!.trim(), price: price! }))
  // a photo has no columns: "Hose, | 5m | 36 | 36" is the hose of 5 m, of which 36 were ordered
  const plain = (words: string) => words.toLowerCase().replace(/[^a-z0-9]/g, '')
  const rows = text.split('\n').map((line) => line.split(' | ')).filter((cells) => cells.length > 2).map((cells) => ({ name: plain(cells.slice(0, -2).join(' ')), numbers: cells.slice(-2) }))
  const lines = parts.flatMap(({ part, name, price }) => {
    const row = rows.find((one) => one.name === plain(name))
    if (!row) return []
    const [ordered, came] = row.numbers.map((one) => Number(/\d+/.exec(one)?.[0] ?? Number.NaN)) as [number, number]
    return Number.isNaN(ordered) ? [] : [{ part, name, ordered, came: Number.isNaN(came) ? 0 : came, price, ...(row.numbers.some((one) => one.includes('not sure')) && { note: 'not sure' }) }]
  })
  // "2 files in it are damaged, and were not read: "a.docx", "b.pdf".", and so on for each reason
  const unread = [...text.matchAll(/not read: ((?:"[^"\n]+"(?:, )?)+)/g)].flatMap(([, names]) => [...names!.matchAll(/"([^"]+)"/g)].map(([, name]) => name!))
  return {
    content: JSON.stringify({
      supplier: { name: name ?? 'unknown', ...(street && { street: street.trim() }), city: city?.trim() ?? 'unknown' }, order: /\bPO-\d+/.exec(text)?.[0] ?? 'unknown',
      delivered: day ? `${year}-${String(MONTHS.indexOf(month!) + 1).padStart(2, '0')}-${day.padStart(2, '0')}` : '2026-01-01', lines, unread: [...new Set(unread)],
    }),
  }
}

/** So many days go by in a moment: everything that the Runtime has written down happened so much earlier. The program must not run meanwhile. */
export async function daysGoBy(ownerUrl: string, days: number): Promise<void> {
  const inside = new SQL(ownerUrl, { max: 1 })
  try {
    // the record refuses each change, so this happens behind its back, as time does
    await inside`set session_replication_role = replica`
    const columns = await inside<Array<{ place: string; names: string[] }>>`
      select format('%I.%I', c.table_schema, c.table_name) as place, array_agg(c.column_name::text) as names
      from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where t.table_type = 'BASE TABLE' and c.table_schema not in ('pg_catalog', 'information_schema') and c.data_type = 'timestamp with time zone' and c.is_generated = 'NEVER'
      group by 1`
    for (const { place, names } of columns) await inside.unsafe(`update ${place} set ${names.map((name) => `"${name}" = "${name}" - interval '${Number(days)} days'`).join(', ')}`)
  } finally {
    await inside.close()
  }
}
