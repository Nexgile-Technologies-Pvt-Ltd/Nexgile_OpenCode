/**
 * 50 letters with numbers of made-up cards while PCI DSS holds and the program is killed again and again (GRD-1). What Studio hears of each day is what the
 * record of the Runtime holds: no day is lost, none is counted twice, and no number of a card stays anywhere.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { digestOfRules, rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { countProofs, type ProofCounts } from '@nexgile/agent-runtime/store'
import { pairRuntime } from '@nexgile/agent-runtime/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { addsOf, findLawSet } from '@nexgile/agent-spec/content-rules'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { RELEASE_KEY } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)
const PCI = findLawSet('pci-dss')
/** So many days before today somebody began to note: more than a program counts at once. */
const DAYS = 100
const DAY = 86_400_000
/** A number of a card that a check of its last digit takes, another one for each letter. */
const cardOf = (i: number): string => {
  const first = `4000007${String(i).padStart(3, '0')}00000`
  const sum = [...first].reverse().reduce((all, digit, at) => all + (at % 2 === 0 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(digit)]! : Number(digit)), 0)
  return `${first}${(10 - (sum % 10)) % 10}`
}
const letterOf = (i: number) => `Good morning,\n\nplease take the money from my card ${i % 2 ? cardOf(i) : cardOf(i).replaceAll(/(.{4})(?=.)/g, '$1 ')} as before.`

const studio = new MadeUpStudio(systemClock)
const letters = new KilledLetters()
let server: ReturnType<MadeUpStudio['serve']>
/** The two systems beside it that hear the record and the traces. */
const receivers: TestReceiver[] = []
beforeAll(async () => {
  server = studio.serve()
  receivers.push(startReceiver(), startReceiver())
  await letters.open({ area: '    features: [organization_rules]\n', finds: false, more: `telemetry:\n  record: { url: "${receivers[0]!.url}" }\n  openTelemetry: { url: "${receivers[1]!.url}", requireTls: false }\n`, change: (text) => text.replace('https://studio.example.com', `${server.url}\n  contentRules: true`) })
  const { t } = letters
  const program = await t.start({ env: t.env, parts: () => [] })
  studio.codes.set('AAAA-BBBB-CCCC-EEEE', 'Acme')
  await pairRuntime({ store: program.runtime.store, clock: systemClock, keys: program.runtime.settings.encryptionKeys, fetch: fetch as never, address: server.url }, { code: 'AAAA-BBBB-CCCC-EEEE', version: '1.0.0', by: 'sam' })
  await program.stop()
  const file = await rulesFile(RELEASE_KEY.signer, 1, addsOf(PCI), { sets: [{ id: PCI.id, edition: PCI.edition }] })
  studio.offerRules(1, await digestOfRules(file), file)
  const first = await letters.start()
  await until('the rules hold', async () => ((await t.owner`select number from organization_rules`) as unknown[]).length === 1, 40_000)
  await letters.stop(first)
  // a hundred days on which people signed in and nobody counted
  await t.owner`insert into proof_days (area_id, day) values ('finance', current_date - ${DAYS}::int)`
  const [{ id }] = (await t.owner`select person_id as id from area_roles where area_id = 'finance' limit 1`) as [{ id: string }]
  await t.owner`
    insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at)
    select 'old-' || d || '-' || n, ${id}, 'old-' || d || '-' || n, at, at, at, at + interval '1 hour'
    from generate_series(1, ${DAYS}::int) d, generate_series(0, d % 5) n, lateral (select (current_date - d)::timestamp at time zone 'UTC' + interval '12 hours' as at) x`
}, 90_000)
afterAll(async () => {
  await letters.close()
  await server?.stop()
  for (const receiver of receivers) await receiver.stop()
})

test('50 letters with numbers of cards, and the program is killed at random: each day is told as the record holds it, and no number stays anywhere', async () => {
  const last = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2179))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  await letters.stop(last)

  // a day is counted once an hour, and when a program begins
  const program = await letters.start()
  const { t } = letters
  const [{ found }] = (await t.owner`select count(*)::int as found from run_events where area_id = 'finance' and type = 'content.checked'`) as [{ found: number }]
  expect(found).toBeGreaterThanOrEqual(LETTERS)
  const today = new Date().toISOString().slice(0, 10)
  const reader = await t.start({ env: t.env, parts: () => [] })
  const inRecord = (day: string) => {
    const from = new Date(`${day}T00:00:00Z`)
    return reader.runtime.store.inArea('finance', (tx) => countProofs(tx, { from, to: new Date(from.getTime() + DAY) }))
  }
  // the program that has just counted today signs a list of the record afterwards. All else is at rest
  const atRest = ({ lists: _, ...counts }: ProofCounts) => counts
  const now = atRest(await inRecord(today))
  expect(now).toMatchObject({ approvals: [LETTERS, 0], texts: [found, 0] })
  const told = (day: string) => studio.proofDays.get(`${day} finance`)?.counts as ProofCounts | undefined
  await until('Studio has the last word about today', () => Bun.deepEquals(atRest(told(today) ?? {}), now), 40_000)
  await until('Studio has every day', () => studio.proofDays.size > DAYS, 30_000)

  const rows = (await t.owner`select to_char(day, 'YYYY-MM-DD') as day, counts::text as counts, is_whole as whole from proof_days where area_id = 'finance' order by day`) as Array<{ day: string; counts: string; whole: boolean }>
  expect(rows).toHaveLength(DAYS + 1)
  for (const { day, counts, whole } of rows) {
    const seen = day === today ? atRest : (all: ProofCounts) => all
    const record = seen(await inRecord(day))
    expect({ day, whole, noted: seen(JSON.parse(counts) as ProofCounts), told: seen(told(day)!) }).toEqual({ day, whole: day !== today, noted: record, told: record })
  }
  // each way of a letter is found once in each run, whoever took the run over
  const twice = await t.owner`select run_id, key, count(*) from run_events where area_id = 'finance' and type = 'content.checked' group by 1, 2 having count(*) > 1`
  expect([...twice]).toEqual([])
  await reader.stop()

  const digits = Array.from({ length: LETTERS }, (_, i) => cardOf(i))
  const holds = (text: string) => digits.filter((card) => text.replaceAll(/[ -]/g, '').includes(card))
  for (const one of letters.heard) expect(holds(one)).toEqual([])
  for await (const { table, text } of letters.rows()) expect([table, holds(text)]).toEqual([table, []])
  expect(holds(JSON.stringify([...studio.proofDays.values()]))).toEqual([])
  expect(letters.programs.length).toBeGreaterThan(8)
  for (const { lines } of letters.programs) {
    expect(lines.some(({ event }) => event === 'listening')).toBe(true)
    expect(holds(JSON.stringify(lines))).toEqual([])
  }
  // the record and the traces outside have the runs, and no number
  const run = [...letters.runs.values()][0]!
  for (const { got } of receivers) {
    const all = got.map(({ body }) => body).join('\n')
    expect(all).toContain(run)
    expect(holds(all)).toEqual([])
  }
  await letters.stop(program)
})

test('PostgreSQL is away for half a minute: the program goes on, Studio hears of the next change, and the day keeps what it was before and after', async () => {
  const { t } = letters
  const program = await letters.start()
  const mixed = () => [...studio.areasNow.values()].flatMap(({ areas }) => areas).find(({ id }) => id === 'finance')?.facts?.find(({ fact }) => fact === 'mixed_duties')?.value
  await until('Studio knows how many people check what they do themselves', () => typeof mixed() === 'number', 40_000)
  const before = mixed() as number

  const name = decodeURIComponent(new URL(t.env.DB_URL!).pathname.slice(1))
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try {
    await outside.unsafe(`alter database "${name}" allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    await Bun.sleep(30_000)
    expect(program.child.exitCode).toBeNull()
  } finally {
    await outside.unsafe(`alter database "${name}" allow_connections true`)
    await outside.end()
  }
  const owner = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
  await owner`insert into people (id, issuer, subject, name, created_at, last_seen_at) values ('new-one', 'x', 'new-one', 'Nora', now(), now())`
  await owner`insert into area_roles (area_id, person_id, role, source, given_at) values ('finance', 'new-one', 'administrator', 'hand', now()), ('finance', 'new-one', 'auditor', 'hand', now())`
  await until('Studio hears of one more', () => mixed() === before + 1, 90_000)
  const [{ facts }] = (await owner`select facts::text as facts from proof_days where area_id = 'finance' order by day desc limit 1`) as [{ facts: string }]
  expect(JSON.parse(facts)).toMatchObject({ mixed_duties: [before, before + 1] })
  await owner.end()
  await letters.stop(program)
})
