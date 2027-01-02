/**
 * `bun run test:made-programs [python] [python-client] [openapi-fetch] [hey-api] [typescript-fetch] [go] [java] [csharp] [checks] [--whole] [--keep]`:
 * the description of the API as somebody uses it who makes a program of it. A real Runtime (`agents:dev`) gives the file, a generator of somebody else
 * makes a client out of it, and a small program (the folder of each one) begins a run with it, waits for a person, reads a long list to its end, hands a
 * file in and out, and is refused. Then the same program asks a Runtime of a later version, whose answers have a field and a word that nobody knew.
 *
 * `--whole`: also every route, and every route of Cowork and Studio, and not only the two groups that the small program needs. What is made of them is built and
 * not run. This takes some minutes for each language. `checks`: what others ask of such a file before they take it.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { ApiTexts } from '@nexgile/agent-spec/api-file'
import { openApiForOthers } from '../../apps/platform-api/src/http/openapi.ts'
import { type ClientsWorld, startWorld } from '../agent-clients/world.ts'
import { startLaterRuntime } from './later.ts'
import { CHECKS, FOLDER, madeFrom, MAKERS, prepared, ran, startedProgram } from './makers.ts'

const { values: flags, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: { whole: { type: 'boolean' }, keep: { type: 'boolean' } } })
const names = [...Object.keys(MAKERS), 'checks']
const unknown = positionals.filter((name) => !names.includes(name))
if (unknown.length > 0) {
  console.error(`There is no ${unknown.join(', ')}. These are there: ${names.join(', ')}.`)
  process.exit(2)
}
const wanted = positionals.length > 0 ? positionals : names

const fileFrom = async (world: ClientsWorld, query: Record<string, string>): Promise<string> => {
  const answer = await fetch(`${world.address}/api/v1/openapi.json?${new URLSearchParams(query)}`)
  if (!answer.ok) throw new Error(`The Runtime gives no file for ${JSON.stringify(query)}: ${answer.status} ${await answer.text()}`)
  return await answer.text()
}

const cloud = new ApiTexts((hasOpenWords) => openApiForOthers({ origin: 'https://cowork.example.com', hasOpenWords }))

/** Somebody answers the question of this run in the Console. */
async function answered(world: ClientsWorld, run: string): Promise<void> {
  for (let tries = 0; tries < 300; tries++) {
    const { entries } = (await world.as('admin@acme.test', 'GET', 'finance/inbox?kind=question')) as { entries: Array<{ id: string; run: string }> }
    const question = entries.find((one) => one.run === run)
    if (question) return void (await world.as('admin@acme.test', 'POST', `finance/questions/${question.id}/answer`, { answer: { note: 'It is broken' } }))
    await Bun.sleep(100)
  }
  throw new Error(`The run ${run} asks nobody`)
}

interface Said { state: string; listed: string[]; file: string; same: boolean; refused: string | null }
/** Null: the program did what it should. */
async function tried(name: string, folder: string, world: ClientsWorld, address: string): Promise<string | null> {
  const { key } = await world.newKey()
  const order = `M-${crypto.randomUUID().slice(0, 8)}`
  let begun: string | null = null
  const people: Array<Promise<void>> = []
  const { code, said } = await startedProgram(name, folder, { NEXGILE_ADDRESS: address, NEXGILE_ACCESS_KEY: key, ORDER: order }, (line) => {
    const run = /^begun (\S+)$/.exec(line)?.[1]
    if (run === undefined) return
    begun = run
    people.push(answered(world, run))
    people.at(-1)!.catch(() => undefined)
  })
  const wrong = (why: string): string => `${why}. It ends with ${code} and prints\n${said.replaceAll(key, '…').slice(-2500)}\n      ${folder}`
  const asked = await Promise.allSettled(people)
  const lost = asked.find((one) => one.status === 'rejected')
  if (lost) return wrong(String(lost.reason))
  const last = said.split('\n').find((line) => line.startsWith('{'))
  if (code !== 0 || begun === null || last === undefined) return wrong('it broke off')
  const { state, listed, file, same, refused } = JSON.parse(last) as Said
  if (state !== 'done') return wrong(`the run is ${state}`)
  if (!listed.includes(begun) || listed.length < 3 || new Set(listed).size !== listed.length) return wrong('the list of the runs is not whole')
  if (file !== 'Größe 1.bin' || !same) return wrong('the file has changed on its way')
  if (refused !== 'not_found') return wrong('it does not hear why it was refused')
  return null
}

const say = (line: string): void => console.log(line)
const problems: string[] = []
const took = (from: number): string => `${Math.round((performance.now() - from) / 100) / 10} s`
async function part(words: string, work: () => Promise<string | null | void>): Promise<void> {
  const from = performance.now()
  const wrong = await work().then((said) => said ?? null, (error: unknown) => (error instanceof Error ? error.message : String(error)))
  if (wrong !== null) problems.push(words)
  say(`${wrong === null ? '✓' : '✗'} ${words} (${took(from)})${wrong === null ? '' : `\n    ${wrong.replaceAll('\n', '\n    ')}`}`)
}

const world = await startWorld(say, flags.keep)
const later = await startLaterRuntime(world.address)
try {
  // the list of the runs has more than one page for the first program too
  const { key } = await world.newKey()
  for (const order of ['M-1', 'M-2']) {
    const answer = await fetch(`${world.address}/api/v1/areas/finance/workflows/asks/runs`, {
      method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ package: 'client-tests', input: { order } }),
    })
    if (!answer.ok) throw new Error(`A run before the first program was answered with ${answer.status}: ${await answer.text()}`)
  }
  for (const name of wanted.filter((one) => one in MAKERS)) {
    const { version, words, run } = MAKERS[name]!
    if (flags.whole) {
      await part(`${name}: a program of every route of a Runtime can be built`, async () => madeFrom(name, await fileFrom(world, { version, words, for: 'programs' }), { folder: join(FOLDER, `whole-${name}`), withProgram: false }))
      await part(`${name}: a program of every route of Cowork and Studio can be built`, async () => madeFrom(name, cloud.text({ version, hasOpenWords: words === 'open', groups: [] }), { folder: join(FOLDER, `cloud-${name}`), withProgram: false }))
    }
    if (!run) continue
    const folder = join(FOLDER, name)
    let isMade = false
    await part(`${name}: a program of two groups can be built`, async () => {
      await madeFrom(name, await fileFrom(world, { version, words, for: 'programs', groups: 'runs,files' }), { folder, withProgram: true })
      isMade = true
    })
    if (!isMade) continue
    await part(`${name}: it works`, async () => await tried(name, folder, world, world.address))
    await part(`${name}: it goes on with a later Runtime`, async () => await tried(name, folder, world, later.address))
  }
  if (wanted.includes('checks')) {
    const folder = join(FOLDER, 'checks')
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    for (const [name, { needs, versions, command }] of Object.entries(CHECKS)) {
      for (const version of versions) {
        const accepted = async (file: string, text: string): Promise<string | null> => {
          await prepared(needs)
          writeFileSync(join(folder, file), text)
          const { code, said } = await ran(command(join(folder, file)))
          return code === 0 ? null : said.slice(0, 2000)
        }
        for (const query of [{}, { for: 'programs', words: 'open' }, { for: 'programs', groups: 'runs,files' }] as Array<Record<string, string>>) {
          await part(`${name} takes the file ${new URLSearchParams({ version, ...query })}`, async () => await accepted(`${version}-${Object.values(query).join('-').replaceAll(',', '-')}.json`, await fileFrom(world, { version, ...query })))
        }
        if (flags.whole) await part(`${name} takes the file of Cowork and Studio in ${version}`, async () => await accepted(`${version}-cloud.json`, cloud.text({ version, hasOpenWords: false, groups: [] })))
      }
    }
  }
} finally {
  await later.end()
  await world.end(flags.keep)
}
say(problems.length === 0 ? 'every one of them is good' : `${problems.length} are not good:\n  ${problems.join('\n  ')}`)
process.exit(problems.length === 0 ? 0 : 1)
