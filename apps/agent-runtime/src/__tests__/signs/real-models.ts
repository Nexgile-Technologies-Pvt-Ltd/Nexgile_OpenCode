/**
 * Does a real model work well with signs in the place of names (SAF-3)? An agent answers twenty made-up letters in the real program. The model reads `[person 1 …]`, a person says yes, and
 * the made-up post office shows what went out. It costs money: about 25 calls for each model.
 *
 *     TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/signs/real-models.ts models.yaml
 *
 * What stands in the file: packages/agent-runtime/src/models/__tests__/asked-models.ts, and each connection needs its `address`. It exits with 1 when a model reads a true value, or a letter goes out with a sign or a wrong name on it.
 */
import { readFileSync } from 'node:fs'
import { putConnection } from '@nexgile/agent-runtime/store'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { parse, stringify } from 'yaml'
import { addPerson, call } from '../callers.ts'
import { installedRelease } from '../installed-release.ts'
import { LETTER_FILES, postOffice } from '../letter-out.ts'
import { createInstallation, quietSignInService } from '../test-program.ts'
import { SIGNED_LETTERS } from './letters.ts'

const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun apps/agent-runtime/src/__tests__/signs/real-models.ts <file with connections and models>')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, { address?: string }>; models: Array<{ connection: string; model: string }> }
const AREA = '/api/v1/areas/finance'
const HIDES = '{ name: hide, address: hide, birth_date: hide }'
const CONTENT = `    content:\n      places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} }\n`
const SIGN = /\[[a-z ]+ \d+(?:\.\d+)? \w{5}\]/
const AT_ONCE = 5
const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'blocked'])
/** As the reader of the letter would see them as the same: "14.02.1968" and "14 February 1968" are, and spaces and lines do not count. */
const plain = (text: unknown): string => String(text).replaceAll(/[\s,]+/g, ' ').trim()
let isRight = true

for (const main of models) {
  // between the program and the vendor: it hands each request on as it is, and keeps what the model reads
  const read: string[] = []
  const vendor = connections[main.connection]!.address!.replace(/\/$/, '')
  const between = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 250,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = await request.text()
      read.push(body)
      const headers = new Headers(request.headers)
      for (const name of ['host', 'content-length', 'accept-encoding']) headers.delete(name)
      const answer = await fetch(`${vendor}${pathname}${search}`, { method: request.method, headers, body })
      return new Response(answer.body, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } })
    },
  })
  const own = { [main.connection]: { ...connections[main.connection], address: between.url.origin } }
  const t = await createInstallation((text) => `${text.replace('    roles:\n', `${CONTENT}    roles:\n`)}${stringify({ models: { exchangeRates: { EUR: '1.10' }, connections: own, areas: { finance: { main } } } })}`)
  try {
    const program = await t.start({ connectionsIn: 'database', env: { ...process.env, ...t.env }, fetch: (url, init) => (String(url).startsWith(between.url.origin) ? fetch(url, init) : quietSignInService(url, init)) })
    const post = postOffice()
    const { store, clock, identities, connectors } = program.runtime
    const connectorOf = connectors.of.bind(connectors)
    connectors.of = async (area, name) => (name === 'post' ? post.connector : connectorOf(area, name))
    await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
    // the area takes only a release whose tests ran with its own model
    const releaseId = await installedRelease(program, { files: packageOf(LETTER_FILES), models: { main: main.model } })
    const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (active.kind === 'refused') throw new Error(active.message)
    const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    const lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })

    const answered = async ({ name, address, born, letter }: (typeof SIGNED_LETTERS)[number], at: number) => {
      const number = `L-${at + 1}`
      const { body: { runId: run } } = await call(program, otto, 'POST', `${AREA}/workflows/reply/runs`, { input: { number, letter } })
      const look = async () => (await call(program, otto, 'GET', `${AREA}/runs/${run}`)).body
      let view = await look()
      for (const from = Date.now(); !ENDED.has(view.state); view = await look()) {
        const id = view.waitsFor?.[0]?.id
        if (id) await call(program, lea, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes' })
        if (Date.now() - from > 180_000) break
        await Bun.sleep(300)
      }
      const out = post.sent.get(number)
      const last = name.split(' ').at(-1)!
      const wrong = [
        ...(out ? [] : [`no letter went out: ${view.state} ${JSON.stringify(view.failure ?? view.problem ?? '').slice(0, 200)}`]),
        ...(out && plain(out.to) !== name ? [`it goes to "${out.to}"`] : []),
        ...(out && plain(out.address) !== plain(address) ? [`its address is "${out.address}"`] : []),
        ...(out && plain(out.born) !== born ? [`the date of birth is "${out.born}"`] : []),
        ...(out && SIGN.test(JSON.stringify(out)) ? [`a sign is still in it: ${SIGN.exec(JSON.stringify(out))![0]}`] : []),
        ...(out && !String(out.text).includes(last) ? [`the letter does not name them: "${String(out.text).slice(0, 60).replaceAll('\n', ' ')}"`] : []),
      ]
      return { number, name, wrong, text: String(out?.text ?? '') }
    }
    const outcomes: Array<Awaited<ReturnType<typeof answered>>> = []
    const left = SIGNED_LETTERS.map((letter, at) => ({ letter, at }))
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = left.shift(); next; next = left.shift()) outcomes.push(await answered(next.letter, next.at)) }))

    const words = read.join('\n')
    const seen = SIGNED_LETTERS.flatMap(({ name, address, born }) => [name, address, born]).filter((value) => words.includes(value))
    const good = outcomes.filter(({ wrong }) => wrong.length === 0)
    console.log(`\n## ${main.model}\n\n${good.length} of ${outcomes.length} letters went out with the right name, address and date of birth, and with the name in the text. ${read.length} calls. The model has read ${seen.length} true values${seen.length ? `: ${seen.join('; ')}` : ''}.\n`)
    for (const { number, name, wrong } of outcomes.filter((one) => one.wrong.length > 0)) console.log(`- ${number}, ${name}: ${wrong.join('. ')}.`)
    console.log(`\nOne of them:\n\n${good[0]?.text ?? '-'}`)
    isRight &&= seen.length === 0 && outcomes.every(({ wrong }) => !wrong.some((one) => one.startsWith('it goes to') || one.startsWith('a sign')))
  } finally {
    await t.drop()
    await between.stop(true)
  }
}
process.exit(isRight ? 0 : 1)
