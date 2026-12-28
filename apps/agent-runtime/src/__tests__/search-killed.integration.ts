/**
 * The program is killed again and again while it reads documents for the search by meaning (#1994). Afterwards every part has the vector that it
 * would have had without that, no part was lost or is there twice, and the vendor was asked again only for what was on its way. `KILLS=50` says
 * how often. And the same when the database is away in the middle.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { type EmbeddingVendors, handbookFiles, startEmbeddingVendors } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type LogLine, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 6)
/** How long the database is away in the second test: `AWAY_MS=30000`. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(90_000 + KILLS * 15_000)
/** Texts in one request, and requests side by side: `atOnce` and `sideBySide` of the model. */
const ON_ITS_WAY = 32 * 4
const DOCUMENTS = 12
const SECTIONS = 60
/** What these settings leave out on purpose. */
const SAID_AT_EACH_START = ['no_copies_of_the_record', 'no_console']

let settings = ''
let t: TestInstallation
let vendors: EmbeddingVendors
let outside: Bun.Server<undefined>
let olga: TestCaller
const children: Bun.Subprocess[] = []

beforeAll(async () => {
  vendors = startEmbeddingVendors()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const { origin } = outside.url
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/keys` })
      // a vendor needs a moment, so that a kill meets work
      await Bun.sleep(150)
      const answer = await fetch(`${vendors.address}${pathname}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer() })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': 'application/json' } })
    },
  })
  const { origin } = outside.url
  t = await createInstallation((text) =>
    (settings = `${text}models:\n  connections:\n    vectors: { kind: openai-compatible, address: "${origin}/v1", key: { env: VECTORS_KEY } }\n  areas:\n    finance: { embedding: { connection: vectors, model: text-embedding-3-small, dimensions: 256 } }\n    sales: { embedding: { connection: vectors, model: text-embedding-3-small, dimensions: 256 } }\nnetwork: { noProxy: [127.0.0.1] }\n`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replaceAll(/^( {4}timeZone: .*)$/gm, '$1\n    features: [knowledge]')),
  )
  t.env.VECTORS_KEY = 'made-up-key'
  const program = await t.start({ env: t.env, fetch: undefined })
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  await program.stop()
})
afterAll(async () => {
  for (const child of children) child.kill('SIGKILL')
  await t?.drop()
  await outside?.stop(true)
  await vendors?.close()
})

/** `nexgile-agents run`, as an administrator starts it. */
async function start(env: Record<string, string> = {}) {
  const path = join(t.folder, 'runtime.yaml')
  await writeFile(path, `${settings}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env, ...env }, stdout: 'pipe', stderr: 'inherit' })
  children.push(child)
  const lines: LogLine[] = []
  void (async () => {
    let rest = ''
    for await (const chunk of child.stdout) {
      const parts = (rest + new TextDecoder().decode(chunk)).split('\n')
      rest = parts.pop()!
      lines.push(...parts.map((line) => JSON.parse(line) as LogLine))
    }
  })()
  const listening = () => lines.find(({ event }) => event === 'listening')
  await until('the program listens', () => child.exitCode !== null || listening() !== undefined, 30_000)
  if (!listening()) throw new Error(`It ended: ${JSON.stringify(lines.slice(-3))}`)
  return { child, lines, url: `http://127.0.0.1:${listening()!.port}` }
}

/** Another package for each number. Every fourth document is the same in all of them: its vectors are taken over and not asked for again. */
const packageOf = (n: number) => handbookFiles({ documents: Object.fromEntries(Array.from({ length: DOCUMENTS }, (_, d) => [`page-${d}`, `---\nid: page-${d}\ntitle: Page ${d}\n---\n\n# Page ${d}\n${Array.from({ length: SECTIONS }, (_, s) => `\n## Section ${s}\n\nWhat stands here ${d % 4 === 0 ? 'in each version' : `in version ${n}`} as ${d}-${s} is a refund of 14 days.\n`).join('')}`])) })
async function install(url: string, area: string, n: number): Promise<string> {
  const { status, body } = await callProgram({ url } as Program, olga, 'POST', `/api/v1/areas/${area}/releases`, await newRelease({ files: packageOf(n), version: `1.0.${n}` }))
  expect([status, body.error]).toEqual([201, undefined])
  return body.release.digest
}
/** Every part with its vector, as one line for each, without the names of the shelves. */
const kept = async (area: string): Promise<string[]> =>
  (await t.owner`
    select r.version || ' ' || d.name || ' ' || p.number || ' ' || md5(p.text) || ' ' || coalesce(md5(v.embedding::text), 'none') as line
    from search_shelves s join releases r on r.area_id = s.area_id and r.digest = s.owner join search_documents d on d.area_id = s.area_id and d.shelf_id = s.id
    join search_parts p on p.area_id = d.area_id and p.document_id = d.id
    left join search_vectors v on v.area_id = p.area_id and v.document_id = p.document_id and v.number = p.number
    where s.area_id = ${area} order by 1`).map(({ line }: { line: string }) => line)
const left = async (area: string): Promise<number> => Number((await t.owner`select count(*)::int as n from search_work where area_id = ${area}`)[0].n)

test(`killed ${KILLS} times while it reads documents: nothing is lost, and nothing happens twice`, async () => {
  const installed: number[] = []
  let met = 0
  for (let kill = 0; kill < KILLS; kill++) {
    const { child, url } = await start()
    // there is always something to read, and some kills meet the moment in which a release is installed
    if ((await left('finance')) === 0) {
      const n = installed.length + 1
      const installing = install(url, 'finance', n).then(() => true, () => false)
      const isEarly = Math.random() < 0.2
      if (isEarly) await Bun.sleep(Math.random() * 250)
      else await installing
      if (isEarly) child.kill('SIGKILL')
      const [{ is }] = await t.owner`select exists (select from releases where area_id = 'finance' and version = ${`1.0.${n}`}) as is`
      if (is) installed.push(n)
      if (isEarly) continue
    }
    await Bun.sleep(Math.random() * 900)
    child.kill('SIGKILL')
    await child.exited
    expect(child.signalCode).toBe('SIGKILL')
    if ((await left('finance')) > 0) met++
    // what the dead one held is given to the next one after a minute. A test does not wait for that
    await t.owner`update search_work set held_until = now() - interval '1 second' where held_until is not null`
  }

  // two at the same time finish it, and one of them reads the same documents in an area where nobody was killed
  const two = await Promise.all([start(), start()])
  const asked = () => vendors.seen.flatMap(({ body }) => body.input as string[])
  await until('all is read', async () => (await left('finance')) === 0, 60_000)
  const texts = asked()
  const again = texts.length - new Set(texts).size
  console.log(`${KILLS} kills, ${met} of them in the middle of the work, ${installed.length} releases of ${DOCUMENTS * SECTIONS} parts. The model was asked for ${texts.length} texts, for ${again} of them again.`)
  for (const n of installed.slice(-3)) await install(two[0].url, 'sales', n)
  const expected = Math.min(3, installed.length) * DOCUMENTS * SECTIONS
  await until('the others are read', async () => (await kept('sales')).filter((line) => !line.endsWith(' none')).length === expected, 60_000)
  const [finance, sales] = [await kept('finance'), await kept('sales')]
  expect(finance.filter((line) => line.endsWith(' none'))).toEqual([])
  // the newest three of a package are searched, and older ones that nobody uses are not kept
  expect([finance.length, finance.flatMap((line, i) => (line === sales[i] ? [] : [`${line} is not ${sales[i]}`])).slice(0, 5)]).toEqual([sales.length, []])
  // each kill can cost the requests that were on their way, and nothing more
  expect(again).toBeLessThanOrEqual(met * ON_ITS_WAY)
  expect(vendors.refused).toEqual([])
  for (const { child, lines } of two) {
    expect(lines.filter(({ level, event }) => (level === 'error' || level === 'warn') && !SAID_AT_EACH_START.includes(event))).toEqual([])
    child.kill('SIGTERM')
    expect(await child.exited).toBe(0)
  }
})

/** The way to the database, which somebody can cut. */
async function cable(url: string) {
  const { hostname, port } = new URL(url)
  const sockets = new Set<Socket>()
  let isCut = false
  const server = createServer((client) => {
    if (isCut) return void client.destroy()
    const database = connect(Number(port || 5432), hostname)
    for (const [one, other] of [[client, database], [database, client]] as const) {
      sockets.add(one)
      one.on('error', () => {}).on('close', () => {
        sockets.delete(one)
        other.destroy()
      })
    }
    client.pipe(database).pipe(client)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port: own } = server.address() as { port: number }
  return {
    through(address: string): string {
      const changed = new URL(address)
      changed.host = `127.0.0.1:${own}`
      return changed.toString()
    },
    cut() {
      isCut = true
      for (const socket of sockets) socket.destroy()
    },
    mend: () => void (isCut = false),
    close() {
      this.cut()
      server.close()
    },
  }
}

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the same program goes on by itself, and nothing is asked twice but what was on its way`, async () => {
  const way = await cable(t.env.DB_URL!)
  try {
    const { child, lines, url } = await start({ DB_URL: way.through(t.env.DB_URL!), DB_OWNER_URL: way.through(t.env.DB_OWNER_URL!) })
    const before = vendors.seen.length
    const n = 1_000
    const digest = await install(url, 'finance', n)
    const own = () => vendors.seen.slice(before).flatMap(({ body }) => (body.input as string[]).filter((text) => text.includes(`in version ${n} `)))
    await until('it reads', () => own().length > 0)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    const missing = async () => Number((await t.owner`
      select count(*)::int as n from search_shelves s join search_documents d on d.area_id = s.area_id and d.shelf_id = s.id join search_parts p on p.area_id = d.area_id and p.document_id = d.id
      where s.owner = ${digest} and not exists (select from search_vectors v where v.area_id = p.area_id and v.document_id = p.document_id and v.number = p.number)`)[0].n)
    await until('all is read', async () => (await left('finance')) === 0 && (await missing()) === 0, 90_000)
    expect((await kept('finance')).filter((line) => line.startsWith(`1.0.${n} `))).toHaveLength(DOCUMENTS * SECTIONS)
    const texts = own()
    expect(texts.length - new Set(texts).size).toBeLessThanOrEqual(ON_ITS_WAY)
    // it was the same program all the time, and it says what happened without a text of a document
    expect(child.exitCode).toBeNull()
    expect(JSON.stringify(lines)).not.toContain('is a refund of 14 days')
    child.kill('SIGTERM')
    await child.exited
  } finally {
    way.close()
  }
})
