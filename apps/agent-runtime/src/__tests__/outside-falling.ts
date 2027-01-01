/** People outside the company who are asked by programs that are killed at random places: processes of their own, their emails, and the way from an email to the open page. */
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { designFile } from '@nexgile/agent-runtime/mail-designs/testing'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { allowDomain } from './asked-outside.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'

export const LINK = /\/answer\/finance#([\w-]+)\.(\d+)\.([\w-]+)/
export const CODE = /\b(\d{3}) (\d{3})\b/
type RunEvent = { at: string; event: { type: string; [name: string]: unknown } }

export interface FallingWorld {
  t: TestInstallation
  /** Between the programs and the database. */
  line: Proxy
  start(): Promise<OwnProcess>
  /** The same request with the same key, until a program that lives answers it. */
  ask(who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<any>
  /** Every email so far, in the order in which it came. */
  mails: Map<string, string>
  /** `isOver`: nobody sends it any more, so it is not waited for. `fromLastFall`: the time counts from the last fall, because nobody takes over the run of a fallen program before that. */
  mailTo(address: string, about: RegExp, after?: number, forMs?: number, isOver?: () => Promise<boolean>, fromLastFall?: boolean): Promise<string[]>
  /** A run of the workflow of this package. Returns its id. */
  begin(number: string): Promise<string>
  /** Until the run is done. Then all its events. While programs fall one after the other, none may live long enough to take over the runs of the ones before. */
  done(runId: string, what: string): Promise<RunEvent[]>
  /**
   * What somebody outside does: opens the link and types the code of the newest email. Whatever got lost is done again. Null: the link says meanwhile
   * that no answer is needed, or `isOver` says it before their email has gone out.
   */
  open(address: string, isOver?: () => Promise<boolean>, ofRun?: string): Promise<{ path: string; browser: TestCaller } | null>
  /** Two programs work at once. One after the other is killed at a moment that nobody chose, and started again, until so much time is over and so many have fallen. */
  whileFalling<T>(until: { ms: number; falls: number }, work: (falls: () => number) => Promise<T>): Promise<{ result: T; falls: number }>
  /** Neither a code nor a link stands in what the programs have written about themselves. */
  secretsSaid(): string[]
  drop(): Promise<void>
}

/** `design`: the emails have this design of the organisation. */
export async function fallingWorld({ example, change, design, system: { name, url } }: { example: string; change?: Record<string, [string, string]>; design?: string; system: { name: string; url: string } }): Promise<FallingWorld> {
  /** Those that answer now, and all that there were. */
  const running = new Set<OwnProcess>()
  let lastFall = 0
  const programs: OwnProcess[] = []
  let settings = ''
  const issuer: Bun.Server<undefined> = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: () => Response.json({ issuer: `${issuer.url.origin}/issuer`, authorization_endpoint: `${issuer.url.origin}/authorize`, token_endpoint: `${issuer.url.origin}/token`, jwks_uri: `${issuer.url.origin}/keys` }),
  })
  const t = await createInstallation((text) => (settings = withFeatures('flows')(text)
    .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')
    .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      ${name}: { kind: http, settings: { url: "${url}", sign_in: none } }\n$&`)))
  const first = await t.start({ fetch: undefined })
  const { releases, identities, outside } = first.runtime
  const { origin } = first.runtime.settings.address
  const actor = { kind: 'person', id: 'test' } as const
  const releaseId = await installedRelease(first, { files: exampleFiles(example), ...(change && { change }) })
  const active = await releases.activate({ areaId: 'finance', releaseId, actor, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const sponsor = await addPerson(first, 'Sponsor', { finance: ['builder'] })
  const given = await identities.put('finance', { kind: 'workflow', package: example, id: example, sponsor: sponsor.id, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { [name]: name } }, actor)
  if (given.kind === 'refused') throw new Error(given.message)
  const operator = await addPerson(first, 'Olga', { finance: ['operator', 'auditor'] })
  await allowDomain(first)
  await outside.rules.allowKinds('finance', { kinds: ['amount'], seen: null, reason: 'They know the price.', actor: { kind: 'person', id: sponsor.id } })
  if (design !== undefined) {
    const { mailDesigns } = first.runtime
    const by = { kind: 'person', id: sponsor.id } as const
    const taken = await mailDesigns.take('finance', await designFile(RELEASE_KEY.signer, design, 1), by)
    const chosen = await mailDesigns.choose('finance', { design, seen: null, reason: 'They know our colours.', actor: by })
    if (taken.kind !== 'taken' || chosen !== 'done') throw new Error(`${taken.kind}, ${chosen}`)
  }
  await first.stop()
  const database = new URL(t.env.DB_URL!)
  const line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href

  const start = async (): Promise<OwnProcess> => {
    const program = await startProcess(t, settings)
    running.add(program)
    programs.push(program)
    return program
  }
  const ask: FallingWorld['ask'] = async (who, method, path, body, headers = {}) => {
    const key = crypto.randomUUID()
    let got = 'nobody was there'
    for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
      const program = [...running][Math.floor(Math.random() * running.size)]
      const answer = program && (await call({ url: program.url } as Program, who, method, path, body, { 'idempotency-key': key, ...headers }).catch(() => null))
      if (answer && answer.status < 500) return answer
      if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    }
    throw new Error(`Nobody has answered ${method} ${path}: ${got}`)
  }
  const mails = new Map<string, string>()
  const mailTo: FallingWorld['mailTo'] = async (address, about, after = 0, forMs = 90_000, isOver, fromLastFall = false) => {
    const folder = join(t.folder, 'mail')
    for (const first = Date.now(); ; await Bun.sleep(100)) {
      const wasOver = isOver !== undefined && (await isOver())
      if (existsSync(folder)) for (const name of readdirSync(folder)) if (name.endsWith('.txt') && !mails.has(name)) mails.set(name, readFileSync(join(folder, name), 'utf8'))
      const found = [...mails.values()].filter((mail) => mail.startsWith(`To: ${address}\n`) && about.test(mail))
      if (found.length > after || wasOver || Date.now() > (fromLastFall ? Math.max(first, lastFall) : first) + forMs) return found
      // what a program had in its hands when it was killed, another one takes over after five minutes. One whose time has come keeps its place before the others
      if (Date.now() > first + 15_000) await t.owner`update outside_mails set next_at = now() where ended_at is null and tries > 0 and next_at > now()`
    }
  }
  const eventsOf = async (runId: string) => (await ask(operator, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body.events as RunEvent[]
  return {
    t, line, start, ask, mails, mailTo,
    begin: async (number) => (await ask(operator, 'POST', `/api/v1/areas/finance/workflows/${example}/runs`, { input: { number } })).body.runId,
    async done(runId, what) {
      // a call that was on its way when its program was killed can still arrive for a minute, so another program looks only after that what became of it
      for (const begun = Date.now(); ; await Bun.sleep(250)) {
        const last = Math.max(begun, lastFall) + 100_000
        const { body } = await ask(operator, 'GET', `/api/v1/areas/finance/runs/${runId}`)
        if (body.state === 'done') return await eventsOf(runId)
        if (body.state !== 'failed' && Date.now() < last) continue
        throw new Error(`${what} is ${body.state}: ${(await eventsOf(runId)).map(({ at, event }) => `${at} ${event.type}`).join(', ')}`)
      }
    },
    async open(address, isOver, ofRun) {
      const [mail] = await mailTo(address, LINK, 0, 120_000, isOver, true)
      if (mail === undefined) {
        if (await isOver?.()) return null
        const run = await t.owner`select state, started_at, now(), event_count, (select json_agg(e.type || ' ' || e.at) from run_events e where e.area_id = runs.area_id and e.run_id = runs.id) as events from runs where area_id = 'finance' and id = ${ofRun ?? ''}`.catch((err: Error) => err.message)
        const sent = await t.owner`select p.place, p.state, m.kind, m.tries, m.begun, m.result, m.next_at from outside_mails m join outside_people p on p.area_id = m.area_id and p.id = m.outside_id join questions q on q.area_id = p.area_id and q.id = p.question_id where q.run_id = ${ofRun ?? ''} order by p.place`
        throw new Error(`${address} got no email. Their run: ${JSON.stringify(run)}, its emails: ${JSON.stringify(sent)}`)
      }
      const [, id, link, secret] = LINK.exec(mail)!
      const [path, of] = [`/api/v1/outside/finance/${id}`, { number: Number(link), secret }]
      for (let codes = 0; ;) {
        const { body: { outcome, until } } = await ask(NOBODY, 'POST', `${path}/code`, of, { origin })
        if (outcome === 'ended') return null
        if (outcome !== 'sent' && outcome !== 'wait') throw new Error(`${address} got no code: ${outcome}`)
        const all = await mailTo(address, CODE, codes, outcome === 'sent' ? 20_000 : 2_000)
        if (all.length === codes) {
          // the code of before was used, and nobody heard the answer
          await Bun.sleep(Math.max(0, Date.parse(until) - Date.now()) + 100)
          continue
        }
        codes = all.length
        const opened = await ask(NOBODY, 'POST', `${path}/open`, { ...of, code: CODE.exec(all.at(-1)!)!.slice(1).join('') }, { origin })
        if (opened.body.outcome === 'opened') return { path, browser: { id: '', headers: { origin, cookie: opened.headers.get('set-cookie')!.split(';')[0]! } } }
      }
    },
    async whileFalling({ ms, falls: most }, work) {
      const calm = Date.now() + ms
      let falls = 0
      const loops = Array.from({ length: 2 }, async (_, n) => {
        await Bun.sleep(n * 700)
        for (let program = await start(); ; program = await start()) {
          await Bun.sleep(300 + Math.random() * 2_000)
          // on a slow machine a program needs so long to start that the time alone would leave too few falls
          if (Date.now() > calm && falls >= most) return program
          running.delete(program)
          await killProcess(program)
          lastFall = Date.now()
          falls++
        }
      })
      try {
        return { result: await work(() => falls), falls }
      } finally {
        for (const program of await Promise.all(loops)) {
          running.delete(program)
          await killProcess(program, 'SIGTERM')
        }
      }
    },
    secretsSaid() {
      const said = JSON.stringify([...t.lines, ...programs.flatMap(({ lines }) => lines)])
      if (said.length < 10_000) throw new Error('The programs have said nothing.')
      // A code of six digits stands by chance in one of the many ids of these lines, so it counts as a word of its own, also with the blank of the mail.
      const words = new Set(said.replace(/\\[nrt]/g, ' ').match(/(?<![\w-])\d{3}[ \u00a0]?\d{3}(?![\w-])/g)?.map((word) => word.replace(/\D/g, '')))
      return [...mails.values()].flatMap((mail) => {
        const [link, code] = [LINK.exec(mail)?.[3], CODE.exec(mail)?.slice(1).join('')]
        return [link !== undefined && said.includes(link) ? link : [], code !== undefined && words.has(code) ? code : []].flat()
      })
    },
    async drop() {
      killAll()
      await line.close()
      await t.drop()
      await issuer.stop(true)
    },
  }
}
