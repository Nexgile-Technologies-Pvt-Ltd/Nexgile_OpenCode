/**
 * What one Runtime costs that has many areas (docs/agents/sizing.md): the real program with one area and with many of them, each with every new part on and a
 * signed release of its own, one installation after the other. How long a start takes, what the program and its database do in a quiet time, how quick an
 * administrator of all areas gets a page, how long a case takes alone, and when every area begins one at the same moment, and after how long a second copy
 * of the program says a changed setting of the last area, and new rules of the organisation.
 *
 *     AGENTS_LOAD_DATABASE_URL=postgres://<administrator>@127.0.0.1:5432/postgres bun infra/load/agents/many-areas.ts [--areas=1,30,300] [--minutes=10] [--rest=2] [--parts=all|none] [--out=<file>.json]
 *
 * The server needs `shared_preload_libraries = 'pg_stat_statements'`, and nobody else may work on this machine meanwhile.
 */
import { SQL } from 'bun'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { AREA_PARTS } from '@nexgile/agent-spec/parts'
import { letterOf } from './cases.ts'
import { AREA, Installation, loadFiles, ownDatabase } from './installation.ts'

const given = (name: string): string | undefined => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const COUNTS = (given('areas') ?? '1,30,300').split(',').map(Number)
const MINUTES = Number(given('minutes') ?? 10)
const REST = Number(given('rest') ?? 2)
const PARTS = given('parts') === 'none' ? [] : Object.keys(AREA_PARTS)
const MOST = Number(given('most') ?? 40)
const OUT = given('out')
if (![...COUNTS, MINUTES, REST].every((one) => Number.isFinite(one) && one >= 0) || COUNTS.some((one) => one < 1)) throw new Error('--areas, --minutes and --rest need numbers')

const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
const round = (value: number, digits = 1): number => Number(value.toFixed(digits))
const sorted = (list: readonly number[]): number[] => [...list].sort((a, b) => a - b)
const middle = (list: readonly number[]): number => sorted(list)[Math.floor((list.length - 1) / 2)]!
const p95 = (list: readonly number[]): number => sorted(list)[Math.ceil(list.length * 0.95) - 1]!

/** The same area, as often as it is asked for: `finance`, and then `area-002`, `area-003` and so on. */
const idOf = (at: number): string => (at === 1 ? AREA : `area-${String(at).padStart(3, '0')}`)
const withAreas = (count: number) => (settings: string): string => {
  const own = settings.slice(settings.indexOf(`  ${AREA}:\n    name: Finance\n`)).replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n${PARTS.length > 0 ? `    features: [${PARTS.join(', ')}]\n` : ''}`)
  const model = settings.split('\n').find((line) => line.includes('main: { connection: fixed'))!
  const more = Array.from({ length: count - 1 }, (_, at) => idOf(at + 2))
  return settings
    .slice(0, settings.indexOf(`  ${AREA}:\n    name: Finance\n`))
    .replace(`${model}\n`, `${model}\n${more.map((id) => `    ${id}:\n${model}\n`).join('')}`)
    .concat(own, ...more.map((id) => own.replace(`  ${AREA}:\n    name: Finance\n`, `  ${id}:\n    name: Department ${id.slice(5)}\n`)))
}

/**
 * Each area with one of these keys begins one case at the same moment. Whoever is sent away comes again as it was told, with the same key of the request, as
 * our own libraries do. Seconds from the first request of each to the end of its case, in the order of the areas, and how many were sent away.
 */
async function caseInEach(installation: Installation, { address }: { address: string }, keys: ReadonlyMap<string, string>, name: string): Promise<{ seconds: number[]; sentAway: number }> {
  const from = Date.now()
  const sentAway = new Set<string>()
  const runs = await Promise.all([...keys].map(async ([area, key], at) => {
    // none of them is so dear that a person has to say yes
    const invoiceId = `inv-${name}${at}1`
    for (const until = from + 10 * 60_000; ; ) {
      const answer = await fetch(`${address}/api/v1/areas/${area}/workflows/refund/runs`, {
        method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': invoiceId }, body: JSON.stringify({ input: { invoiceId, letter: letterOf(invoiceId) } }),
      })
      if (answer.status === 201 || answer.status === 200) return ((await answer.json()) as { runId: string }).runId
      const again = Number(answer.headers.get('retry-after'))
      if (answer.status !== 503 || !again || Date.now() > until) throw new Error(`A case in ${area} was answered with ${answer.status}: ${await answer.text()}`)
      sentAway.add(area)
      await Bun.sleep(again * 1_000)
    }
  }))
  for (const until = Date.now() + 10 * 60_000; ; await Bun.sleep(200)) {
    const rows = await installation.owner<Array<{ id: string; seconds: number | null; state: string }>>`
      select id, extract(epoch from ended_at)::float8 - ${from / 1_000} as seconds, state from runs where id in (select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))`
    const wrong = rows.find(({ state }) => state === 'failed')
    if (wrong) throw new Error(`The run ${wrong.id} failed`)
    const took = new Map(rows.map(({ id, seconds }) => [id, seconds]))
    if (runs.every((id) => typeof took.get(id) === 'number')) return { seconds: runs.map((id) => took.get(id)!), sentAway: sentAway.size }
    if (Date.now() > until) throw new Error(`${runs.filter((id) => typeof took.get(id) !== 'number').length} of ${runs.length} cases have not ended after 10 minutes`)
  }
}

/**
 * Somebody changes a setting of the last area, and after that the rules of the whole organisation, at one copy of the program. Seconds until the other copy
 * says so, which hears of it from the database alone. What works in the background there looks for itself every two seconds.
 */
async function changes(installation: Installation, last: string): Promise<{ setting: number[]; rules: number[] }> {
  const second = await installation.addProgram()
  const first = installation.programs[0]!
  const headers = installation.headersOf('operator')
  const send = async (method: string, path: string, body: unknown): Promise<void> => {
    const isFile = body instanceof Uint8Array
    const answer = await fetch(`${first.address}/api/v1/areas/${last}${path}`, {
      method, headers: { ...headers, 'content-type': isFile ? 'application/vnd.nexgile.organization-rules+json' : 'application/json' }, body: isFile ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
    })
    if (!answer.ok) throw new Error(`${path} was answered with ${answer.status}: ${await answer.text()}`)
  }
  interface Content { own: unknown[]; organization: { number: number } | null }
  const secondsUntil = async (change: () => Promise<void>, holds: (content: Content) => boolean): Promise<number> => {
    const from = performance.now()
    await change()
    for (; ; await Bun.sleep(10)) {
      const { content } = (await (await fetch(`${second.address}/api/v1/areas/${last}`, { headers })).json()) as { content: Content }
      if (holds(content)) return (performance.now() - from) / 1_000
      if (performance.now() - from > 60_000) throw new Error('The other program does not know of a change after a minute')
    }
  }
  // each change is stricter than the one before, so nobody else has to say yes
  const words = (count: number) => Array.from({ length: count }, (_, at) => ({ name: `Project ${at + 1}`, words: [`made-up-${at + 1}`], then: 'refuse' as const }))
  const [setting, rules]: [number[], number[]] = [[], []]
  for (let number = 1; number <= 10; number++) {
    setting.push(await secondsUntil(() => send('PUT', '/settings/content', { value: { own: words(number) }, replaces: number === 1 ? null : number - 1, reason: 'The load test.' }), ({ own }) => own.length === number))
  }
  for (let number = 1; number <= 5; number++) {
    const file = await installation.rules(number, { content: { own: words(number) } })
    rules.push(await secondsUntil(() => send('POST', '/organization-rules/versions', file), ({ organization }) => organization?.number === number))
  }
  return { setting, rules }
}

/** The memory that is this program's own part, in MiB, and how long a processor worked for it. */
const memoryOf = (pid: number): number => Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))![1]) / 1024
const processorOf = (pid: number): number => {
  const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')
  return (Number(fields[11]) + Number(fields[12])) / 100
}

const admin = new SQL(ownDatabase(), { max: 2 })
const [{ libraries }] = (await admin`select current_setting('shared_preload_libraries') as libraries`) as [{ libraries: string }]
if (!libraries.includes('pg_stat_statements')) throw new Error("The server needs shared_preload_libraries = 'pg_stat_statements'.")
await admin`create extension if not exists pg_stat_statements`

const results = []
for (const count of COUNTS) {
  const ids = Array.from({ length: count }, (_, at) => idOf(at + 1))
  const installation = await Installation.open({ settings: withAreas(count) })
  try {
    const [program] = installation.programs as [Installation['programs'][number]]
    const emptySeconds = program.startedInSeconds
    for (const id of ids.slice(1)) for (const role of ['operator', 'administrator']) await installation.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${id}, 'otto', ${role}, 'hand', 'load', now())`
    for (const id of ids.slice(1)) await installation.release(loadFiles(), '1.0.0', id)
    log(`${count} areas: ready after ${round(emptySeconds, 2)} s, each has its release`)
    const fullSeconds = await installation.restart(0)
    log(`${count} areas: started again in ${round(fullSeconds, 2)} s`)
    await Bun.sleep(REST * 60_000)

    const database = installation.databaseName
    const connections: number[] = []
    await admin`select pg_stat_statements_reset()`
    const [began, worked] = [Date.now(), processorOf(program.pid)]
    while (Date.now() - began < MINUTES * 60_000) {
      await Bun.sleep(Math.min(5_000, MINUTES * 60_000))
      const [{ open }] = (await admin`select count(*)::int as open from pg_stat_activity where datname = ${database} and usename = ${database}`) as [{ open: number }]
      connections.push(open)
    }
    const minutes = (Date.now() - began) / 60_000
    const rows = (await admin`
      select s.calls::int as calls, s.total_exec_time as ms, regexp_replace(s.query, '\\s+', ' ', 'g') as query from pg_stat_statements s
      join pg_database d on d.oid = s.dbid join pg_roles r on r.oid = s.userid
      where d.datname = ${database} and r.rolname <> current_user order by s.calls desc`) as Array<{ calls: number; ms: number; query: string }>
    const real = rows.filter(({ query }) => !/^(begin|commit|rollback|savepoint|release)\b/i.test(query))
    const quiet = {
      questionsInAnHour: round((real.reduce((sum, { calls }) => sum + calls, 0) / minutes) * 60, 0),
      databaseSecondsInAnHour: round((rows.reduce((sum, { ms }) => sum + ms, 0) / 1000 / minutes) * 60),
      processor: round((processorOf(program.pid) - worked) / (minutes * 60), 3),
      connections: { middle: middle(connections), most: Math.max(...connections) },
      memoryMiB: round(memoryOf(program.pid)),
      most: real.slice(0, MOST).map(({ calls, ms, query }) => ({ calls, ms: round(ms), query: query.slice(0, 1_000) })),
      longest: [...real].sort((a, b) => b.ms - a.ms).slice(0, 15).map(({ calls, ms, query }) => ({ calls, ms: round(ms), query: query.slice(0, 1_000) })),
    }
    log(`${count} areas: ${quiet.questionsInAnHour} questions in a quiet hour, ${quiet.processor} of a processor, ${quiet.databaseSecondsInAnHour} s of the database, ${quiet.connections.most} connections, ${quiet.memoryMiB} MiB`)

    const last = ids.at(-1)!
    const asks: Record<string, { middleMs: number; p95Ms: number; bytes: number }> = {}
    for (const path of ['/api/v1/me', `/api/v1/areas/${last}`, `/api/v1/areas/${last}/runs`, `/api/v1/areas/${last}/agents`]) {
      const [times, bytes]: [number[], number[]] = [[], []]
      for (let at = 0; at < 20; at++) {
        const from = performance.now()
        const answer = await fetch(`${program.address}${path}`, { headers: installation.headersOf('operator') })
        bytes.push((await answer.arrayBuffer()).byteLength)
        if (!answer.ok) throw new Error(`${path} answered ${answer.status}`)
        times.push(performance.now() - from)
      }
      asks[path.replace(last, 'last')] = { middleMs: round(middle(times)), p95Ms: round(p95(times)), bytes: bytes[0]! }
    }
    log(`${count} areas: ${Object.entries(asks).map(([path, { middleMs, p95Ms }]) => `${path} ${middleMs}/${p95Ms} ms`).join(', ')}`)

    const keys = new Map<string, string>()
    for (const id of ids) keys.set(id, await installation.keyFor(id, 'each'))
    const alone: number[] = []
    for (let at = 0; at < 5; at++) alone.push(...(await caseInEach(installation, program, new Map([...keys].slice(0, 1)), `alone-${at}-`)).seconds)
    const { seconds: together, sentAway } = await caseInEach(installation, program, keys, 'together-')
    const cases = { aloneSeconds: round(middle(alone), 2), together: { middle: round(middle(together), 2), p95: round(p95(together), 2), longest: round(Math.max(...together), 2), lastArea: round(together.at(-1)!, 2), sentAway } }
    log(`${count} areas: a case alone ${cases.aloneSeconds} s; one in each at the same moment: ${cases.together.middle} s in the middle, ${cases.together.longest} s the longest, ${cases.together.lastArea} s in the last area, ${sentAway} of them were sent away and came again`)

    const held = await changes(installation, last)
    const changed = { setting: { middle: round(middle(held.setting), 2), longest: round(Math.max(...held.setting), 2) }, rules: { middle: round(middle(held.rules), 2), longest: round(Math.max(...held.rules), 2) } }
    log(`${count} areas: a second program says a changed setting after ${changed.setting.middle} s, ${changed.setting.longest} s at the most; new rules of the organisation after ${changed.rules.middle} s, ${changed.rules.longest} s at the most`)

    results.push({ areas: count, start: { emptySeconds: round(emptySeconds, 2), fullSeconds: round(fullSeconds, 2) }, quiet, asks, cases, changed })
  } finally {
    await installation.close()
  }
}
await admin.close()
const result = { what: 'One Runtime with many areas', at: new Date().toISOString(), parts: PARTS, minutes: MINUTES, restMinutes: REST, machine: { processors: cpus().length, model: cpus()[0]?.model ?? 'unknown', memoryGiB: round(totalmem() / 1024 ** 3) }, results }
if (OUT) writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
else console.log(JSON.stringify(result, null, 2))
