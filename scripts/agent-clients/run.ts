/**
 * `bun run test:clients [python] [python-async] [typescript] [typescript-bun] [java] [csharp] [--only <words>] [--keep]`: the one list of tests of the small libraries
 * (`sdks/clients/tests.json`), for each language against the real program of `agents:dev` (`world.ts`). Each language has a small program, its
 * hand, that does with the library what a step says; what comes back is looked at here. A language that is not on this machine is named, and
 * then the answer is a no. Then come its examples. `--keep` leaves the world for the next run, which begins at once then.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type Answer, built, CLASS, CLIENTS, type Example, type Language, LANGUAGES, runExample, startHand, type Values } from './hands.ts'
import { runInFront } from './in-front.ts'
import { type Fault, madeUpAuthority, startLine, startProxy } from './line.ts'
import { differs, filled } from './match.ts'
import { type Receiver, startReceiver } from './receiver.ts'
import { type FakeLargeFiles, manyRows, ofBytes, startFakeLargeFiles } from '../../infra/dev/fake-large-files.ts'
import { type ClientsWorld, type PersonOf, startWorld } from './world.ts'

export interface Step {
  /** What the library does (the hands know the words), or what happens around it. */
  do?: string
  world?: string
  with?: Values
  /** Under which name its answer is kept. */
  as?: string
  gives?: unknown
  /** The library raises this. */
  fails?: Values
  /** So many milliseconds at least and at most. */
  within?: [number, number]
  /** It goes on beside the next steps, and `wait` with this name takes its answer. */
  beside?: string
  wait?: string
  /** So often beside each other, each with its number as `${each}`. */
  times?: number
}
export interface ListedTest {
  name: string
  /** What the line does to requests. */
  faults?: Fault[]
  /** `tls`: with a certificate of an authority of its own. `proxy`: only over a proxy with a name and a password. */
  over?: Array<'tls' | 'proxy'>
  /** What the area "finance" is opened with, beside its address and its key. False: a step opens it. */
  open?: Values | false
  steps: Step[]
  /** Variables of the program. */
  env?: Record<string, string>
  /** Languages in which this cannot be, with the reason. */
  not?: Record<string, string>
}
export interface TestList { tests: ListedTest[] }

const { values: flags, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: { only: { type: 'string' }, at: { type: 'string', default: '6' }, keep: { type: 'boolean' }, verbose: { type: 'boolean' } } })

/** Of webhooks. They are put together here, because a scanner takes one that stands in a file for a real one. */
const MADE_UP_SECRETS = { secret: `whsec_${btoa('made-up-secret-of-32-bytes-00001')}`, other: `whsec_${btoa('another-made-up-secret-of-bytes-2')}` }
const PROXY = { name: 'clerk', password: 'p@ss:word/1' }

/** Null: it passes. Otherwise what is wrong. */
async function run(test: ListedTest, language: Language, world: ClientsWorld, receiver: Receiver): Promise<string | null> {
  const authority = test.over?.includes('tls') ? madeUpAuthority() : null
  const line = await startLine(world.address, test.faults, authority ?? undefined)
  const proxy = test.over?.includes('proxy') ? await startProxy(PROXY.name, PROXY.password) : null
  const unique = crypto.randomUUID().slice(0, 12)
  const known: Values = {
    unique, madeUp: MADE_UP_SECRETS, hostSecret: world.hostSecret, line: line.address, runtime: world.address, keys: world.keys, ca: authority?.ca ?? '',
    proxy: proxy?.address.replace('http://', `http://${encodeURIComponent(PROXY.name)}:${encodeURIComponent(PROXY.password)}@`) ?? '', proxyWithWrongPassword: proxy?.address.replace('http://', 'http://clerk:wrong@') ?? '',
  }
  const secrets = [...Object.values(world.keys), world.hostSecret, PROXY.password, encodeURIComponent(PROXY.password), Buffer.from(`${PROXY.name}:${PROXY.password}`).toString('base64')]
  const beside = new Map<string, Promise<{ answer: Answer; ms: number }>>()

  /** What happens around the library. */
  const around: Record<string, (with_: any) => Promise<unknown> | unknown> = {
    /** `{ person, method, path, body }`: in the Console. */
    person: ({ person, method, path, body }) => world.as(person as PersonOf, method, path, body),
    /** A token of the sign-in service for a program that comes in the name of this person. */
    token: async ({ person }) => {
      const token = await world.tokenOf(person as PersonOf)
      secrets.push(token)
      return token
    },
    /** An access key of its own: `{ id, key }`. */
    async key() {
      const made = await world.newKey()
      secrets.push(made.key)
      return made
    },
    runsOf: ({ key }) => world.runsOf(key),
    /** A small one: the agent books 2,000 euros a day at most. */
    invoice: ({ total = '2.00' }) => world.newInvoice(total),
    /** A program with the same key has begun to hand a file in, and ended after so many bytes. */
    async begun({ name, size, sent }) {
      const bytes = Uint8Array.from({ length: size }, (_, index) => (index * 31 + (index >> 8)) % 251)
      const headers = { authorization: `Bearer ${world.keys.caller}`, 'content-type': 'application/octet-stream' }
      const digest = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
      const answer = await fetch(`${world.address}/api/v1/areas/finance/files?${new URLSearchParams({ name, size: String(size), digest })}`, { method: 'POST', headers, body: bytes.slice(0, sent) })
      if (!answer.ok) throw new Error(`It answers ${answer.status} ${await answer.text()}`)
      return await answer.json()
    },
    /** What a made-up CRM knows, two entries about each customer. `wrong`: this one has no text. `changed`: this one says something else than before. */
    crm: ({ count, wrong, changed }) => Array.from({ length: count }, (_, at) => ({
      owner: { customer: `cus-${unique}-${at >> 1}` }, kind: at % 2 === 0 ? 'agreement' : 'contact', key: `crm-${at}`, source: `CRM ${unique}`,
      text: at === wrong ? ' ' : `${at % 2 === 0 ? `${10 + at} days to pay` : `Kim Example ${at} is the one to call`}${at === changed ? ', from now on' : ''}`,
    })),
    /** The requests that came over the line, by a regular expression over method and way. */
    seen: ({ at }) => line.seen.filter(({ method, path }) => new RegExp(at).test(`${method} ${path}`)).map(({ method, path, headers, status }) => ({ method, path, headers, status })),
    /** Waits until a request was answered. */
    async answered({ at }) {
      while (!line.seen.some(({ method, path, status }) => (status ?? 0) > 0 && new RegExp(at).test(`${method} ${path}`))) await Bun.sleep(20)
    },
    /** An address of a program, which the Runtime can call. */
    listens: () => `${receiver.address}/${unique}`,
    /** Waits until the Runtime has called it about this task in this state, and gives the call. */
    async called({ task, state }) {
      const isIt = ({ path, body }: { path: string; body: string }): boolean => path.startsWith(`/${unique}`) && body.includes(task) && body.includes(state)
      while (!receiver.calls.some(isIt)) await Bun.sleep(20)
      return receiver.calls.find(isIt)
    },
    /** The number of the task that was asked for last. */
    taskOf: () => /\/tasks\/([^:?]+)/.exec(line.seen.findLast(({ path }) => path.includes('/tasks/'))!.path)![1],
    wentOverProxy: () => proxy!.went,
    away: ({ ms }) => line.away(ms),
    /** Asks for checks with this key until its limit of a minute is there. */
    async tooMany({ key }) {
      const ask = () => fetch(`${world.address}/api/v1/areas/finance/guard`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'prompt', policies: ['shop'], text: 'Hello' }) })
      for (let tries = 0; tries < 20; tries++) if ((await ask()).status === 429) return
      throw new Error('There is no limit')
    },
    sleep: ({ ms }) => Bun.sleep(ms),
    /** What the libraries do to a call of the Runtime. */
    signed: async ({ secret, id, at, body }) => {
      const key = await crypto.subtle.importKey('raw', Buffer.from(String(secret).replace('whsec_', ''), 'base64'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      return `v1,${Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${at}.${body}`))).toString('base64')}`
    },
  }

  const looked = (step: Step, { answer: { gives, fails }, ms }: { answer: Answer; ms: number }): string | null => {
    const said = JSON.stringify(fails ?? gives ?? null)
    // what goes back holds a key only where a step asks the world for it
    if (step.world === undefined && secrets.some((one) => said.includes(one))) return `a secret stands in ${said.slice(0, 400)}`
    if (step.as !== undefined) known[step.as] = gives ?? null
    const { text: _, ...plain } = fails ?? {}
    const wrong = step.fails === undefined ? (fails === undefined ? (step.gives === undefined ? null : differs(filled(step.gives, known), gives ?? null)) : `it fails: ${JSON.stringify(plain).slice(0, 700)}`) : fails === undefined ? `it gives ${said.slice(0, 300)}, and it has to fail` : differs(filled(step.fails, known), fails)
    if (wrong !== null) return wrong
    if (step.within && (ms < step.within[0] || ms > step.within[1])) return `it took ${Math.round(ms)} ms, and not ${step.within.join(' to ')}`
    return null
  }

  const numbers = new Map<string, number>()
  // a program for each test, as in life: what one leaves behind helps no other one
  const hand = startHand(language, filled(test.env ?? {}, known) as Record<string, string>)
  try {
    if (test.open !== false) {
      const { fails } = await hand.ask('open', { as: 'finance', area: 'finance', address: line.address, accessKey: world.keys.caller, ...(filled(test.open ?? {}, known) as Values) })
      if (fails) return `finance is not opened: ${JSON.stringify(fails).slice(0, 500)}`
    }
    for (const [index, step] of test.steps.entries()) {
      const at = `step ${index + 1} (${step.do ?? step.world ?? `wait ${step.wait}`})`
      const once = async (each: number | null): Promise<{ answer: Answer; ms: number }> => {
        const begun = performance.now()
        const values = filled(step.with ?? {}, each === null ? { ...known, numbers: Object.fromEntries(numbers) } : { ...known, each }) as Values
        const answer = step.world === undefined
          ? await hand.ask(step.do!, { ...(['start', 'run', 'follow', 'tell', 'runs', 'starts', 'call', 'sendFile', 'linkFile', 'fetchFile', 'send', 'begin', 'task', 'taskFile', 'talk', 'guard', 'remember', 'rememberAll', 'entries', 'find', 'entry', 'change', 'forget'].includes(step.do!) && { on: 'finance' }), ...(step.as !== undefined && { as: step.as }), ...values }, (n) => step.beside !== undefined && numbers.set(step.beside, n))
          : await Promise.resolve(around[step.world]!(values)).then((gives): Answer => ({ n: 0, gives }), (error: unknown): Answer => ({ n: 0, fails: { kind: 'World', message: String(error) } }))
        return { answer, ms: performance.now() - begun }
      }
      if (step.beside !== undefined) {
        beside.set(step.beside, once(null))
        await Bun.sleep(5)
        continue
      }
      if (step.times !== undefined) {
        const [all, left] = [[] as Array<string | null>, Array.from({ length: step.times }, (_, each) => each)]
        await Promise.all(Array.from({ length: 20 }, async () => {
          for (let each; (each = left.shift()) !== undefined; ) all.push(looked(step, await once(each)))
        }))
        const wrong = all.filter((one) => one !== null)
        if (wrong.length > 0) return `${at}: ${wrong.length} of ${step.times}: ${wrong[0]}`
        continue
      }
      const wrong = looked(step, step.wait === undefined ? await once(null) : await beside.get(step.wait)!)
      if (wrong !== null) return `${at}: ${wrong}`
    }
    return null
  } catch (error) {
    return String((error as Error).stack ?? error).slice(0, 600)
  } finally {
    hand.end()
    await Promise.all([line.end().catch(() => {}), proxy?.end()])
  }
}

async function runLanguage(name: string, tests: ListedTest[], world: ClientsWorld, receiver: Receiver): Promise<{ passed: number; failed: number; left: number }> {
  const language = LANGUAGES[name]!
  const count = { passed: 0, failed: 0, left: 0 }
  const say = (what: string, wrong: string | null, ms: number): void => {
    count[wrong === null ? 'passed' : 'failed'] += 1
    if (wrong !== null || flags.verbose) console.log(`  ${wrong === null ? '✓' : '✗'} ${what} (${Math.round(ms)} ms)${wrong === null ? '' : `\n      ${wrong}`}`)
  }
  const notBuilt = built(language.build, language.env)
  if (notBuilt !== null) {
    console.error(`${name}: ${notBuilt}`)
    return { ...count, failed: tests.length }
  }
  const left = [...tests]
  const begun = performance.now()
  await Promise.all(Array.from({ length: Number(flags.at) }, async () => {
    for (let test; (test = left.shift()) !== undefined; ) {
      const why = Object.entries(test.not ?? {}).find(([one]) => name.startsWith(one))?.[1]
      if (why !== undefined) {
        count.left += 1
        console.log(`  – ${test.name}: does not apply, ${why}`)
        continue
      }
      const since = performance.now()
      const late = Promise.withResolvers<string>()
      const timer = setTimeout(() => late.resolve('it is not over after three minutes'), 180_000)
      const wrong = await Promise.race([run(test, language, world, receiver), late.promise])
      clearTimeout(timer)
      say(test.name, wrong, performance.now() - since)
    }
  }))
  if (language.examples && (flags.only === undefined || flags.only.startsWith('example'))) {
    const notBuiltEither = built(language.examples.build, language.examples.env)
    for (const example of language.examples.names ?? (Object.keys(CLASS) as Example[])) {
      const since = performance.now()
      say(`the example "${example}"`, notBuiltEither ?? (await runExample(language, example, world)), performance.now() - since)
    }
    const since = performance.now()
    if (name === 'typescript') say('the example in front of a model', notBuiltEither ?? (await runInFront(world)), performance.now() - since)
  }
  console.log(`${name}: ${count.passed} passed, ${count.failed} failed${count.left > 0 ? `, ${count.left} do not apply` : ''} (${Math.round((performance.now() - begun) / 1000)} s)`)
  return count
}

/** Files that stay where they are: a table of 3 GB, and a letter that is small enough to come over. */
function storeOf({ storePort }: ClientsWorld): FakeLargeFiles {
  const store = startFakeLargeFiles({ port: storePort, isOpen: true })
  store.files.set('plans/Hall 2/measurements.csv', manyRows(3 * 1024 ** 3))
  store.files.set('plans/letter.txt', ofBytes(new TextEncoder().encode('Dear all'), 'text/plain'))
  return store
}

if (import.meta.main) {
  const names = positionals.length > 0 ? positionals : Object.keys(LANGUAGES)
  const unknown = names.filter((name) => !(name in LANGUAGES))
  if (unknown.length > 0) {
    console.error(`${unknown.join(', ')}: there are ${Object.keys(LANGUAGES).join(', ')}`)
    process.exit(2)
  }
  const { tests } = JSON.parse(readFileSync(`${CLIENTS}/tests.json`, 'utf8')) as TestList
  const wanted = tests.filter(({ name }) => flags.only === undefined || name.toLowerCase().includes(flags.only.toLowerCase()))
  console.log(`${wanted.length} tests in ${names.join(', ')}`)
  const world = await startWorld(console.log, flags.keep)
  const receiver = startReceiver(world)
  const store = storeOf(world)
  let failed = 0
  try {
    for (const name of names) failed += (await runLanguage(name, wanted, world, receiver)).failed
  } finally {
    await Promise.all([receiver.end(), store.stop()])
    await world.end(flags.keep)
  }
  process.exit(failed > 0 ? 1 : 0)
}
