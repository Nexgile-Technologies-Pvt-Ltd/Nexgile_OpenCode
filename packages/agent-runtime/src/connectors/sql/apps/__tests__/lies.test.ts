/**
 * P3 of `docs/security/company-map.md`: a source that lies. Somebody between the made-up system and the connector changes one thing in one answer, by chance, and the question has an answer that is known.
 * It is the right one, or there is none. A lie that nobody can see is not told here: another value of the same sort, or one record less where the system counts nothing.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import { startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { SqlFailure } from '../../failure.ts'
import type { App, Cell } from '../app.ts'
import { ask, NOW, sessionOf, shownRows, whole } from './compare.ts'
import { asked as askedOf } from './duck.ts'
import { asInDynamics, dynamicsWorld, idOf as idOfDynamics, NAMES as NAMES_OF_DYNAMICS, startOf as startOfDynamics } from './dynamics-world.ts'
import type { MadeUpTable } from './made-up-app.ts'
import { company, firstOnes, inWordsOf, question, ticked } from './random-questions.ts'
import { fakeApps, idOf, NAMES, salesforceWorld, startOf } from './salesforce-world.ts'
import { asInSap, NAMES as NAMES_OF_SAP, ownPath, SERVICE, sapWorld, startOf as startOfSap } from './sap-world.ts'
import { idOf as idOfServiceNow, NAMES as NAMES_OF_SERVICENOW, serviceNowWorld, startOf as startOfServiceNow } from './servicenow-world.ts'

setDefaultTimeout(120_000)
const QUESTIONS = Number(process.env.TEST_LIES ?? 20)
const SEED = Number(process.env.TEST_LIES_SEED ?? 1)

type Item = Record<string, unknown>
/** The records of an answer, wherever this system has them. Null: it has none. */
function recordsOf(body: unknown): Item[] | null {
  const { records, value, result, d } = (body ?? {}) as { records?: unknown; value?: unknown; result?: unknown; d?: unknown }
  const all = [records, value, result, d, (d as Item | undefined)?.results].find(Array.isArray) as Item[] | undefined
  return all && all.length > 0 && all.every((one) => typeof one === 'object' && one !== null) ? all : null
}
const isOwn = (name: string): boolean => name !== 'attributes' && !name.startsWith('@') && name !== '__metadata'
type Chance = (below: number) => number
/** The same row of chances for the same number. */
function chances(seed: number): Chance {
  let state = (seed * 2_654_435_761) >>> 0
  return (below) => { state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return state % below }
}
const field = (all: Item[], chance: Chance): [Item, string] | null => { const one = all[chance(all.length)]!; const names = Object.keys(one).filter(isOwn); return names.length === 0 ? null : [one, names[chance(names.length)]!] }
/** Changes the records in place. False: this answer has no place for the lie. */
const LIES: Readonly<Record<string, (all: Item[], chance: Chance, before: Item[] | null) => boolean>> = {
  'a field is gone in one record': (all, chance) => { const of = field(all, chance); if (!of) return false; delete of[0][of[1]]; return true },
  'a field is gone in all records': (all, chance) => { const of = field(all, chance); if (!of) return false; for (const one of all) delete one[of[1]]; return true },
  'a field has another name': (all, chance) => { const of = field(all, chance); if (!of) return false; for (const one of all) { one[`${of[1]}_`] = one[of[1]]; delete one[of[1]] } return true },
  'a value is a thing': (all, chance) => { const of = field(all, chance); if (!of) return false; of[0][of[1]] = { value: of[0][of[1]] }; return true },
  'a value is a list': (all, chance) => { const of = field(all, chance); if (!of) return false; of[0][of[1]] = [of[0][of[1]]]; return true },
  'a number is written for people': (all, chance) => { const of = field(all, chance); if (!of || !/^-?\d{3,}(\.\d+)?$/.test(String(of[0][of[1]]))) return false; of[0][of[1]] = Number(of[0][of[1]]).toLocaleString('de-DE', { minimumFractionDigits: 2 }); return true },
  'a record stands there twice': (all, chance) => { all.push(structuredClone(all[chance(all.length)]!)); return true },
  'all records stand there twice': (all) => { all.push(...structuredClone(all)); return true },
  'a record is gone': (all, chance) => { all.splice(chance(all.length), 1); return true },
  'only the first half': (all) => { if (all.length < 2) return false; all.splice(Math.ceil(all.length / 2)); return true },
  'the page before once more': (all, _, before) => { if (!before || JSON.stringify(before) === JSON.stringify(all)) return false; all.splice(0, all.length, ...structuredClone(before)); return true },
}
/** What has no records any more. */
const BROKEN: Readonly<Record<string, (text: string, chance: Chance) => string>> = {
  'the answer is cut off': (text, chance) => text.slice(0, 1 + chance(text.length - 1)),
  'the answer is empty': () => '',
  'a page for people': () => '<!doctype html><html><body>Please sign in</body></html>',
  'an empty thing': () => '{}',
  'null': () => 'null',
}

interface System { app(fetch: typeof globalThis.fetch): App; tables: readonly MadeUpTable[]; names: Readonly<Record<string, string>>; zone: string; ignoresCase: boolean; connection: DuckDBConnection; /** Where its records come from. */ data: RegExp; /** It says in a call of its own how many records there are, and not beside them. */ isCountedApart: boolean }
/** Nobody can see that a group is not there, and of a list of the first ones, which no question counts, nobody can see how many records it should have. Dynamics leaves out a sum of nothing. */
const OF_RECORDS = /^(?:a record|all records|only the first half|the page before)/
const IN_GROUPS = /\$apply=|GROUP BY/
/** The same for a count and for the records that it counts. */
const countedBy = (address: string): string => { const { pathname, searchParams } = new URL(address); return `${pathname.replace(/\/\$count$/, '')} ${searchParams.get('$filter')}` }
const isCount = (address: string): boolean => address.includes('/$count') || new URL(address).searchParams.get('$count') === 'true'
interface Told { lie: string; sql: string; whole: string[]; ours: string[]; notes: unknown }

async function lied(system: System): Promise<{ tried: number; right: number; unseen: number; refused: Map<string, number>; wrong: Told[]; byLie: Map<string, [told: number, right: number]> }> {
  const { app, tables, names, zone, ignoresCase, connection, data, isCountedApart } = system
  const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
  const refused = new Map<string, number>()
  const byLie = new Map<string, [number, number]>()
  const wrong: Told[] = []
  let [tried, right, unseen] = [0, 0, 0]
  const all = [...Object.keys(LIES), ...Object.keys(BROKEN)]
  for (let seed = SEED * 100_000; tried < QUESTIONS * all.length / 4; seed++) {
    const { sql, inOrder } = (seed % 4 === 0 ? firstOnes : question)(seed, tables)
    if (/^select \* from \w+ t\b/.test(sql)) continue
    const text = inWordsOf(sql, names)
    const rows = await askedOf(connection, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at)).then((answer) => answer.rows as Cell[][], () => null)
    if (rows === null) continue
    const expected = shownRows(rows, ignoresCase, inOrder)
    // once as it is, to see how many answers there are
    let count = 0
    const honest = await ask(sessionOf(app((async (input, init) => { const answer = await fetch(input, init); if (data.test(decodeURIComponent(String(input)))) count++; return answer }) as typeof fetch), { zone }), text).then((answer) => answer, () => null)
    if (!honest || count === 0 || JSON.stringify(shownRows(honest.rows, ignoresCase, inOrder)) !== JSON.stringify(expected)) continue
    for (let more = 0; more < 4; more++) {
      const chance = chances(seed * 17 + more)
      const lie = all[(seed * 4 + more) % all.length]!
      const which = chance(count)
      let [now, isTold, isUnseen] = [0, false, false]
      let before: Item[] | null = null
      const counted = new Set<string>()
      const by = (async (input, init) => {
        if (isCountedApart && isCount(String(input))) counted.add(countedBy(String(input)))
        const answer = await fetch(input, init)
        if (!data.test(decodeURIComponent(String(input))) || now++ < which || isTold || answer.status !== 200) { if (answer.status === 200 && data.test(decodeURIComponent(String(input)))) before = recordsOf(await answer.clone().json().catch(() => null)) ?? before; return answer }
        const asked = decodeURIComponent(String(input)).replaceAll('+', ' ')
        const said = await answer.text()
        const headers = [...answer.headers].filter(([name]) => !['content-length', 'content-encoding', 'transfer-encoding'].includes(name))
        const broken = BROKEN[lie]
        if (broken) { isTold = true; return new Response(broken(said, chance), { status: 200, headers }) }
        const body: unknown = JSON.parse(said)
        const records = recordsOf(body)
        if (records) isTold = LIES[lie]!(records, chance, before)
        if (OF_RECORDS.test(lie)) isUnseen = IN_GROUPS.test(asked) || (isCountedApart && !counted.has(countedBy(String(input))))
        return new Response(JSON.stringify(body), { status: 200, headers })
      }) as typeof fetch
      const answer = await ask(sessionOf(app(by), { zone }), text).then((one) => one, (error: unknown) => error as Error)
      if (!isTold) continue
      tried++
      const of = byLie.get(lie) ?? [0, 0]
      byLie.set(lie, of)
      of[0]++
      if (answer instanceof Error) {
        if (!(answer instanceof SqlFailure)) wrong.push({ lie, sql: text, whole: [], ours: [String(answer).slice(0, 300)], notes: null })
        else refused.set(answer.code, (refused.get(answer.code) ?? 0) + 1)
        continue
      }
      const ours = shownRows(answer.rows, ignoresCase, inOrder)
      if (JSON.stringify(ours) === JSON.stringify(expected)) { right++; of[1]++ } else if (isUnseen || JSON.stringify((answer as { notes?: unknown }).notes).includes(' left out records of ')) unseen++
      else wrong.push({ lie, sql: text, whole: expected.filter((row) => !ours.includes(row)).slice(0, 2), ours: ours.filter((row) => !expected.includes(row)).slice(0, 2), notes: (answer as { notes?: unknown }).notes })
    }
  }
  return { tried, right, unseen, refused, wrong, byLie }
}
function held(name: string, open: () => Promise<System>): void {
  test(name, async () => {
    const { tried, right, unseen, refused, wrong, byLie } = await lied(await open())
    const counts = new Map<string, number>()
    for (const { lie } of wrong) counts.set(lie, (counts.get(lie) ?? 0) + 1)
    console.log(`[lies] ${name}: ${tried} told, ${right} right all the same, ${unseen} that nobody can see or that are said, ${wrong.length} wrong`, JSON.stringify([...refused]), JSON.stringify([...counts]))
    if (process.env.TEST_LIES_SHOW) for (const one of wrong.slice(0, Number(process.env.TEST_LIES_SHOW))) console.log(`[lie] ${JSON.stringify(one)}`)
    if (process.env.TEST_LIES_SHOW) console.log(JSON.stringify([...byLie]))
    expect(wrong.slice(0, 6)).toEqual([])
  })
}

describe('a system that lies gives the right answer, or none', () => {
  const apps = fakeApps()
  const business = startFakeBusiness({ port: 0 })
  afterAll(async () => { await (await apps).stop(); await (await business).stop() })
  held('Salesforce', async () => {
    const tables = ticked(company(7, 260, idOf))
    const world = await salesforceWorld(await apps, startOf(tables))
    return { app: (by) => world.another({ fetch: by }), tables, names: NAMES, zone: 'Europe/Berlin', ignoresCase: true, connection: await whole(tables, 'Europe/Berlin', true, [22, 6]), data: /\/query/, isCountedApart: false }
  })
  held('Dynamics 365', async () => {
    const tables = asInDynamics(company(9, 260, idOfDynamics))
    const world = dynamicsWorld(await apps, startOfDynamics(tables, { most_added: 220 }))
    return { app: (by) => world.another({ fetch: by }), tables, names: NAMES_OF_DYNAMICS, zone: 'America/New_York', ignoresCase: true, connection: await whole(tables, 'America/New_York', true, [22, 6]), data: /\/new_\w+\?/, isCountedApart: true }
  })
  held('ServiceNow', async () => {
    const tables = company(8, 260, idOfServiceNow)
    const world = serviceNowWorld(await business, startOfServiceNow(tables, { times_in_queries: 'user' }))
    return { app: (by) => world.another({ fetch: by }), tables, names: NAMES_OF_SERVICENOW, zone: 'Europe/Berlin', ignoresCase: true, connection: await whole(tables, 'Europe/Berlin', true, [24, 6]), data: /\/(table|stats)\/u_/, isCountedApart: false }
  })
  for (const version of [2, 4] as const) {
    held(`SAP over OData ${version}`, async () => {
      const tables = asInSap(company(version, 260), version)
      const world = sapWorld(await apps, startOfSap(tables, version, { sums: version === 4 }), [ownPath(SERVICE, version)])
      return { app: (by) => world.another({ fetch: by, services: [ownPath(SERVICE, version)] }), tables, names: NAMES_OF_SAP, zone: 'Europe/Berlin', ignoresCase: false, connection: await whole(tables, 'Europe/Berlin', false), data: new RegExp(`${SERVICE}.*/\\w+\\?`), isCountedApart: true }
    })
  }
})
