/**
 * The real Runtime for the browser tests of the Console (apps/agent-console/e2e), as a program of its own: a database, the development
 * sign-in, and the Runtime at an address with a path in front. The tests tell it over HTTP what happens to it:
 *
 *   bun apps/agent-runtime/src/__tests__/bench.ts     prints one line, `{"address":…,"control":…}`, and ends when its input ends
 *
 * It needs `TEST_DATABASE_URL`, as every test with a database does, and the built Console.
 */
import { cpSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { CONSOLE_FOLDER } from '../console.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson } from './callers.ts'
import { createInstallation } from './test-program.ts'

/** Ten areas; the last one has a name that is longer than a phone is wide. */
const MORE_AREAS = ['purchasing', 'legal', 'support', 'logistics', 'personnel', 'quality', 'marketing', 'services']
const areaText = (id: string, at: number): string =>
  `  ${id}:\n    name: ${at === MORE_AREAS.length - 1 ? 'Kundendienst und Ersatzteilversorgung Donaudampfschifffahrt Süd-Ost' : id[0]!.toUpperCase() + id.slice(1)}\n    timeZone: Asia/Tokyo\n    roles:\n      administrator: { people: [admin@acme.test] }\n`

const free = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
const { port } = free
await free.stop(true)
const address = `http://127.0.0.1:${port}/agents`

const service = await startFakeSignIn({
  clientId: 'agents',
  clientSecret: 'hidden-word',
  license: null,
  users: [
    { email: 'owner@acme.test', name: 'Olivia Owner' },
    { email: 'nobody@acme.test', name: 'Nora Nobody' },
  ],
})
const installation = await createInstallation(
  (text) =>
    text
      .replace('https://tools.example.com/agents', address)
      .replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`)
      .replace('https://sign-in.example.com', service.issuer) + MORE_AREAS.map(areaText).join(''),
)

/** The Console of the next version: other names of its files, as a build with a change in it has, and none of the old ones. */
function nextConsole(): string {
  const folder = join(installation.folder, 'next-console')
  cpSync(CONSOLE_FOLDER, folder, { recursive: true })
  const assets = join(folder, 'assets')
  const names = readdirSync(assets).filter((name) => name.endsWith('.js'))
  const renamed = (text: string): string => names.reduce((all, name) => all.replaceAll(name, name.replace(/\.js$/, 'x.js')), text)
  for (const name of names) {
    writeFileSync(join(assets, name), renamed(readFileSync(join(assets, name), 'utf8')))
    renameSync(join(assets, name), join(assets, renamed(name)))
  }
  writeFileSync(join(folder, 'index.html'), renamed(readFileSync(join(folder, 'index.html'), 'utf8')))
  return folder
}

let program: Program | null = null
const start = async (consoleFolder = CONSOLE_FOLDER) => {
  // The browser asks the real sign-in service, so the Runtime does too
  program = await installation.start({ fetch: (url, init) => fetch(url, init), consoleFolder })
}
await start()

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** `{ name, roles: { finance: ['auditor'] }, minutes }`: a person with a session, and its cookie. */
  async person({ name, roles, minutes }) {
    const { id, headers } = await addPerson(program!, name, roles, minutes === undefined ? {} : { endsAt: new Date(Date.now() + minutes * 60_000) })
    const [cookie = '', value = ''] = headers.cookie!.split('=')
    return { id, cookie: { name: cookie, value, url: `${address}/` } }
  },
  async key({ area, role }) {
    await addKey(program!, area, role)
  },
  /** Ends every session of a person, as the clock, an administrator and the sign-in service do. */
  async endSessions({ id }) {
    await installation.owner`update sign_ins set ended_at = now() where person_id = ${id} and ended_at is null`
  },
  async stop() {
    await program!.stop()
    program = null
  },
  async start({ next }) {
    await start(next ? nextConsole() : undefined)
  },
}
const control = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 60,
  async fetch(request) {
    try {
      const deed = DEEDS[new URL(request.url).pathname.slice(1)]
      if (!deed || request.method !== 'POST') return new Response('no such deed', { status: 404 })
      return Response.json((await deed(await request.json())) ?? {})
    } catch (err) {
      return new Response(err instanceof Error ? err.stack : String(err), { status: 500 })
    }
  },
})
process.stdout.write(`${JSON.stringify({ address, control: control.url.origin, signIn: service.issuer })}\n`)

// The tests hold this pipe: it ends with them, however they end
for await (const _ of Bun.stdin.stream()) {
  // nothing is said over it
}
await control.stop(true)
await installation.drop()
await service.close()
process.exit(0)
