/**
 * "Which data about me do you have? Send me a copy. Then delete it." (RTM-8, #1637), with the real program and its commands, as an administrator goes
 * through it with docs/agents/record.md. Ada Example has a case at each place at which one can wait, and Bo has some too.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { OpenCases } from '../../agent-runtime/every-kind/cases.ts'
import { type Company, openCompany } from '../../agent-runtime/every-kind/company.ts'
import { ALL_PLACES, everyKind, type Place } from '../../agent-runtime/every-kind/package.ts'
import { AREA, Installation } from './installation.ts'

const IBAN = 'DE89 3704 0044 0532 0130 00'
/** The cases of which somebody writes something. The others have her number, `<place>-adanr17-1`, and no more. */
const WITH_WORDS: readonly Place[] = ['event', 'form', 'child', 'rounds', 'beside', 'changed', 'line']

let company: Company
let world: Installation
beforeAll(async () => {
  company = openCompany()
  const connections = `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }\n      own: { kind: worker }\n`
  world = await Installation.open({ files: everyKind(), around: { connections, modelUrl: `${company.url}/model/v1`, env: {} } })
}, 120_000)
afterAll(async () => {
  await world?.close()
  await company?.stop()
}, 60_000)

const find = (...texts: string[]) => {
  const { status, said } = world.command(['record', 'find'], undefined, texts.join('\n'))
  const lines = said.trim().split('\n')
  // each case begins at the margin: its id, its area, its workflow and what it is called
  const cases = new Map(lines.flatMap((line) => [...line.matchAll(/^(\S+) {2}finance {2}every-kind\/\S+ {2}"(.*)"$/g)].map(([, id, key]): [string, string] => [key!, id!])))
  return { status, last: lines.at(-1)!, cases }
}
const keysOf = (places: readonly string[], person: string) => places.map((place) => `${place}-${person}-1`).sort()

/** Every row of every table with one of the words, also those of the engine, and every file. Bytes are looked at as they are and as text. */
async function whereIs(...words: string[]): Promise<string[]> {
  const forms = words.flatMap((word) => [word, Buffer.from(word).toString('hex'), Buffer.from(word).toString('base64').replace(/=+$/, '').slice(0, -1)])
  const found: string[] = []
  const tables = (await world.owner`select format('%I.%I', table_schema, table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1`) as Array<{ name: string }>
  for (const { name } of tables) {
    const [row] = (await world.owner.unsafe(`select count(*)::int as rows from ${name} x where exists (select from jsonb_array_elements_text($1::text::jsonb) word where position(word in x::text) > 0)`, [JSON.stringify(forms)])) as [{ rows: number }]
    if (row.rows > 0) found.push(name)
  }
  const objects = join(world.folder, 'objects')
  for (const path of readdirSync(objects, { recursive: true, encoding: 'utf8' })) if (statSync(join(objects, path)).isFile() && forms.some((form) => path.includes(form) || readFileSync(join(objects, path)).includes(form))) found.push(path)
  for (const { logFile } of world.programs) if (forms.some((form) => readFileSync(logFile, 'utf8').includes(form))) found.push('the log')
  return found
}

test('an administrator finds every case of a person, copies one and deletes them all, and nothing is left of her and nothing changed for the other', async () => {
  const words = (name: string) => (place: Place) => `${name} says so${place === 'form' ? `, ${IBAN}` : ''}`
  const [ada, bo] = [new OpenCases(world, company, { words: words('Ada Example') }), new OpenCases(world, company, { words: words('Bo Nother') })]
  await Promise.all([ada.begin('adanr17', ALL_PLACES, 2), bo.begin('bonr22', ['form', 'agent'], 2)])
  await Promise.all([ada.finish(['adanr17']), bo.finish(['bonr22'])])
  await ada.finishTheLine()
  // one that is still open: the parcel has not come
  await ada.begin('adanr18', ['event'], 2)
  await ada.settle(['adanr18'])

  // by her name, however it is written: what people and systems wrote
  const byName = find('ADA  example', 'ada@example.test')
  expect([byName.status, [...byName.cases.keys()].sort()]).toEqual([0, keysOf(WITH_WORDS, 'adanr17')])
  expect(byName.last).toMatch(/^7 cases in 1 area, out of \d+ runs\.$/)
  expect([...find(IBAN).cases.keys()].sort()).toEqual(['form-adanr17-1', 'form-bonr22-1'])
  // by her number in the business: all, also where nobody wrote a word
  const all = find('adanr17', 'adanr18')
  expect([...all.cases.keys()].sort()).toEqual([...keysOf(ALL_PLACES, 'adanr17'), 'event-adanr18-1'].sort())
  expect(all.last).toContain('Not over yet: 1.')
  expect(await whereIs('Ada Example', 'adanr17')).toContain('public.runs')

  const form = all.cases.get('form-adanr17-1')!
  const [out, files] = [join(world.folder, 'copy.jsonl'), join(world.folder, 'copy-files')]
  expect(world.command(['record', 'export', '--area', AREA, '--case', form, '--with-personal-data', '--files', files, '--out', out])).toMatchObject({ status: 0, said: expect.stringContaining('1 file that people gave') })
  const copy = readFileSync(out, 'utf8')
  expect(copy).toContain('Ada Example says so, [iban 1 ')
  expect(copy).toContain('"value":"DE89370400440532013000"')
  expect(readdirSync(files).map((name) => readFileSync(join(files, name), 'utf8').slice(0, 8))).toEqual(['%PDF-1.4'])

  // all at once: the open one stays, and the others go
  const open = all.cases.get('event-adanr18-1')!
  const forget = () => world.command(['record', 'forget', '--area', AREA, '--reason', 'Request 17', ...[...all.cases.values()].flatMap((id) => ['--case', id])])
  const { status, said } = forget()
  expect([status, said.match(/is deleted, in \d run/g)?.length]).toEqual([1, ALL_PLACES.length])
  expect(said).toContain(`A run of the case "${open}" is not over. End it first.`)
  expect([...find('adanr17', 'adanr18', 'Ada Example').cases.keys()]).toEqual(['event-adanr18-1'])
  await ada.finish(['adanr18'])
  expect(forget().status).toBe(0)

  // a program cleans up at its start, and else once a minute
  await world.restart(0)
  for (const end = performance.now() + 30_000; performance.now() < end && ((await world.owner`select 1 from runs where cleanup_due is not null limit 1`) as unknown[]).length > 0; ) await Bun.sleep(200)
  expect(await whereIs('Ada Example', 'adanr17', 'adanr18')).toEqual([])
  expect(find('adanr17', 'adanr18', 'Ada Example')).toMatchObject({ status: 0, last: expect.stringMatching(/^0 cases in 1 area/) })

  // the other one has everything, and nobody changed the record
  expect([...find('Bo Nother').cases.keys()]).toEqual(['form-bonr22-1'])
  expect([...find(IBAN).cases.keys()]).toEqual(['form-bonr22-1'])
  expect(world.command(['record', 'check', '--area', AREA])).toMatchObject({ status: 0, said: expect.stringContaining('Nothing was changed, added or taken away.') })
}, 180_000)
