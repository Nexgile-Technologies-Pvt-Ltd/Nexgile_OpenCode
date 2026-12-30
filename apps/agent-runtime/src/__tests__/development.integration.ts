/** The Runtime in development (ADK-3): how people come in without a sign-in service, and which database it does not touch. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { listAreas } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import type { Program } from '../program.ts'
import { TestBrowser } from './browser.ts'
import { activate } from './orders.ts'
import { DEVELOPMENT, ENV, SOUND } from './sound-settings.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KEY = ENV.DEVELOPMENT_KEY!
/** The address of the settings, which a browser names as the origin of a form. The test itself comes in at the port that was free. */
const ORIGIN = 'http://127.0.0.1:4170'
const PEOPLE = ['developer@localhost', 'colleague@localhost', 'second-colleague@localhost']

let t: TestInstallation
let program: Program
let page: string
beforeAll(async () => {
  t = await createInstallation(undefined, DEVELOPMENT)
  program = await t.start({ parts: () => [] })
  page = `${program.url}/sign-in/development`
})
afterAll(() => t.drop())

const form = (fields: Record<string, string>, origin: string | null = ORIGIN): RequestInit => ({ method: 'POST', body: new URLSearchParams(fields), headers: origin === null ? {} : { origin } })
const me = async (browser: TestBrowser) => {
  const response = await browser.send(`${program.url}/api/v1/me`)
  return { status: response.status, body: (await response.json()) as { name?: string; development?: boolean; areas?: Array<{ id: string; roles: string[] }> } }
}

describe('coming in', () => {
  test('without the link nobody is told who there is, also not with a wrong key', async () => {
    for (const address of [`${program.url}/sign-in`, page, `${page}?key=`, `${page}?key=wrong`, `${page}?key=${KEY}x`, `${page}?key=${KEY.slice(1)}`]) {
      const browser = new TestBrowser()
      const visit = await browser.open(address)
      expect({ address, status: visit.status }).toEqual({ address, status: 403 })
      expect(visit.text).toContain('Open the link of the command')
      expect(visit.text).not.toContain('localhost')
      expect(browser.lines).toEqual([])
    }
    const guesser = new TestBrowser()
    for (const fields of [{ person: PEOPLE[0]! }, { person: PEOPLE[0]!, key: '' }, { person: PEOPLE[0]!, key: `${KEY} ` }] as Array<Record<string, string>>) expect((await guesser.send(page, form(fields))).status).toBe(403)
    expect(guesser.lines).toEqual([])
  })

  test('the link lets a browser in, the key leaves the address, and the person who is picked has the roles of the settings', async () => {
    const browser = new TestBrowser()
    const { url, text, headers, way } = await browser.open(`${page}?key=${KEY}&to=${encodeURIComponent('/areas/development/runs?state=waiting')}`)
    expect(url).toBe(`${page}?to=${encodeURIComponent('/areas/development/runs?state=waiting')}`)
    expect(way).toHaveLength(2)
    for (const person of PEOPLE) expect(text).toContain(`value="${person}"`)
    expect(text).not.toContain(KEY)
    // else a browser sends "Origin: null" with the form, and the form is refused
    expect(headers.get('referrer-policy')).toBe('same-origin')
    expect(headers.get('content-security-policy')).toContain("form-action 'self'")
    expect(browser.lines).toEqual([`nexgile-agents-4170-key=${KEY}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`])
    expect((await me(browser)).status).toBe(401)

    const signedIn = await browser.send(page, form({ person: 'colleague@localhost', to: '/areas/development/runs?state=waiting' }))
    expect([signedIn.status, signedIn.headers.get('location')]).toEqual([303, '/areas/development/runs?state=waiting'])
    const { body } = await me(browser)
    // an address is the same person in small and large letters
    expect(body).toMatchObject({ name: 'Colleague', email: 'colleague@localhost', development: true, areas: [{ id: 'development', roles: ['administrator', 'auditor', 'finance-lead'] }] })

    // the Console's own way to the sign-in, for another person
    const again = await browser.open(`${program.url}/sign-in?to=/inbox`)
    expect([again.status, again.url]).toEqual([200, `${page}?to=${encodeURIComponent('/inbox')}`])
    await browser.send(page, form({ person: 'developer@localhost' }))
    expect((await me(browser)).body).toMatchObject({ name: 'Developer', areas: [{ roles: ['administrator', 'operator'] }] })
  })

  test('nobody is asked again after ten minutes, because there is no service: a session lasts as long as the key is remembered', async () => {
    const [session] = (await t.owner`select max(ends_at - started_at) as lasts, count(*)::int as sessions, count(*) filter (where ended_at is null)::int as open from sign_ins`) as Array<{ lasts: string; sessions: number; open: number }>
    // the session of the colleague ended when the same browser became the developer
    expect(session).toEqual({ lasts: '30 days', sessions: 2, open: 1 })
    // no part works beside it; the indexes of the search are made ready once, when the program starts
    expect(t.lines.filter((line) => line.event === 'part_started').map(({ part }) => part)).toEqual(['search_indexes'])
  })

  test('a program comes in with one request', async () => {
    const browser = new TestBrowser()
    const response = await browser.send(page, form({ person: 'developer@localhost', key: KEY }, null))
    expect([response.status, response.headers.get('location')]).toEqual([303, '/'])
    expect((await me(browser)).body.name).toBe('Developer')
  })

  test('a form of another page is refused, also of one on this machine, which has the same cookies', async () => {
    const browser = new TestBrowser()
    await browser.open(`${page}?key=${KEY}`)
    for (const origin of ['http://127.0.0.1:3000', 'http://localhost:4170', 'https://evil.example', 'null']) expect({ origin, status: (await browser.send(page, form({ person: PEOPLE[0]! }, origin))).status }).toEqual({ origin, status: 403 })
    expect((await browser.send(page, form({ person: PEOPLE[0]! }, null))).status).toBe(403)
    expect((await me(browser)).status).toBe(401)
  })

  test('a person who does not exist, and a page of another site to go to', async () => {
    const browser = new TestBrowser()
    await browser.open(`${page}?key=${KEY}`)
    for (const person of ['', 'nobody@localhost', 'DEVELOPER@localhost']) {
      const response = await browser.send(page, form({ person, to: '"><script>alert(1)</script>' }))
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).toContain('Who are you?')
      expect(text).not.toContain('<script>')
    }
    expect((await browser.send(page, { method: 'POST', body: 'x'.repeat(1_000_000), headers: { origin: ORIGIN } })).status).toBe(200)
    for (const to of ['https://evil.example', '//evil.example', '/\\evil.example', '/../..//evil.example']) expect({ to, there: (await browser.send(page, form({ person: PEOPLE[0]!, to }))).headers.get('location') }).toEqual({ to, there: '/' })
  })

  test('in German for a browser that asks for it', async () => {
    const browser = new TestBrowser({ 'accept-language': 'de-DE,de;q=0.9' })
    expect((await browser.open(page)).text).toContain('Öffnen Sie den Link des Befehls')
    expect((await browser.open(`${page}?key=${KEY}`)).text).toContain('<html lang="de">')
  })

  test('two Runtimes on one machine: a browser has a session in each', async () => {
    const other = await createInstallation((text) => text.replace('http://127.0.0.1:4170', 'http://127.0.0.1:4180'), DEVELOPMENT)
    try {
      const { url } = await other.start({ parts: () => [] })
      const names = async (address: string, origin: string) => {
        const response = await fetch(`${address}/sign-in/development`, { ...form({ person: PEOPLE[0]!, key: KEY }, origin), redirect: 'manual' })
        return response.headers.getSetCookie().map((line) => line.split('=')[0]!)
      }
      // a browser sends the cookies of a host to every port of it, and two with one name would replace each other
      expect([await names(program.url, ORIGIN), await names(url, 'http://127.0.0.1:4180')]).toEqual([['nexgile-agents-4170'], ['nexgile-agents-4180']])
    } finally {
      await other.drop()
    }
  })
})

describe('the database', () => {
  const areasOf = async (one: TestInstallation) => ((await one.owner`select id, closed_at is null as open from areas order by id`) as Array<{ id: string; open: boolean }>).map(({ id, open }) => `${id} ${open ? 'open' : 'closed'}`)
  const tablesOf = async (sql: SQL) => ((await sql`select tablename::text as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1`) as Array<{ name: string }>).map(({ name }) => name)

  test('its own one is taken again after a restart, and everything in it stays', async () => {
    const program = await t.start({ parts: () => [] })
    expect((await program.runtime.store.asAdministrator((tx) => listAreas(tx))).map(({ id, settings }) => ({ id, settings }))).toEqual([{ id: 'development', settings: { development: true, observationDays: 90 } }])
    // beside the two stands whoever answers over a link from outside: that one is there from the first migration of it
    expect((await t.owner`select count(*)::int as people from people where issuer = 'development'`)[0]).toEqual({ people: 2 })
  })

  test('its clock may be wrong, as in a virtual machine that slept with the laptop: one program on one machine compares nothing', async () => {
    const { runtime } = await t.start({ parts: () => [], sharedTime: async () => new Date('2026-01-01T00:00:00Z') })
    expect(Math.abs(runtime.clock.now().getTime() - Date.now())).toBeLessThan(1_000)
  })

  test('that of a Runtime in which people work is refused, and nothing in it changes; and the other way round', async () => {
    const real = await createInstallation()
    const without = { parts: () => [] }
    try {
      // as after an update of the command line, which would bring the tables of the company to its own version
      const program = await real.start(without)
      await real.owner`delete from schema_migrations where id = (select max(id) from schema_migrations)`
      const development = await createInstallation(undefined, DEVELOPMENT)
      Object.assign(development.env, { DB_URL: real.env.DB_URL, DB_OWNER_URL: real.env.DB_OWNER_URL })
      const why = await settingsError(development.start(without))
      expect(why).toBe('SettingsError: database: belongs to a Runtime that people work with (its area "finance"). In development the Runtime takes an empty database, or one that it made itself')
      expect(await areasOf(real)).toEqual(['finance open', 'sales open'])
      expect((await fetch(`${program.url}/health/ready`)).status).toBe(200)

      Object.assign(real.env, { DB_URL: t.env.DB_URL, DB_OWNER_URL: t.env.DB_OWNER_URL })
      expect(await settingsError(real.start(without, real.settings()))).toBe('SettingsError: database: belongs to a Runtime in development, with made-up people and runs. Take another one')
      expect(await areasOf(t)).toEqual(['development open'])
      await development.drop()
    } finally {
      await real.drop()
    }
  })

  test('that of another program is refused before a table is made there', async () => {
    const erp = await createTestDatabase({ migrate: false, report: false })
    const sql = new SQL(erp.url, { max: 1 })
    try {
      await sql.unsafe('create schema sales; create table sales.invoices (id text primary key)')
      const own = await createInstallation(undefined, DEVELOPMENT)
      Object.assign(own.env, { DB_OWNER_URL: erp.url })
      expect(await settingsError(own.start({ parts: () => [] }))).toBe('SettingsError: database: has tables of another program. In development the Runtime takes an empty database, or one that it made itself')
      expect(await tablesOf(sql)).toEqual(['invoices'])
      await own.drop()
    } finally {
      await sql.close()
      await erp.drop()
    }
  })
})

test('every run is a test, whoever starts it, and nothing else about it is different', async () => {
  const own = await createInstallation(undefined, DEVELOPMENT)
  try {
    const program = await own.start()
    await activate(program, workflow(), 'development')
    const runs = `${program.url}/api/v1/areas/development/runs`
    const browser = new TestBrowser()
    await browser.send(`${program.url}/sign-in/development`, form({ person: 'developer@localhost', key: KEY }))
    const json = { 'content-type': 'application/json', origin: ORIGIN }
    const started = await browser.send(`${program.url}/api/v1/areas/development/workflows/returns/runs`, { method: 'POST', headers: json, body: JSON.stringify({ input: { order: 'A-17' } }) })
    expect(started.status).toBe(201)
    const { runId } = (await started.json()) as { runId: string }
    const run = async () => (await (await browser.send(`${runs}/${runId}`)).json()) as { state: string; isTest: boolean }
    await until('the end of the run', async () => (await run()).state === 'done')
    expect(await run()).toMatchObject({ state: 'done', isTest: true, startedBy: { name: 'Developer' } })
  } finally {
    await own.drop()
  }
}, 30_000)

test('an installation in which people work does not have these routes, and says so', async () => {
  const real = await createInstallation(undefined, SOUND)
  try {
    const { url } = await real.start({ parts: () => [] })
    expect((await fetch(`${url}/sign-in/development?key=${KEY}`)).status).toBe(404)
    expect((await fetch(`${url}/sign-in/development`, form({ person: PEOPLE[0]!, key: KEY }))).status).toBe(404)
  } finally {
    await real.drop()
  }
})
