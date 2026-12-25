/**
 * Holds three ways to draft a business map against each other (ONT-8, docs/agents/compare-drafts.md): our own drafts, an open library, and a
 * coding agent. Each gets the same made-up company, and code counts what it found.
 *
 *     export TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres
 *     bun run apps/agent-runtime/scripts/measure-map.ts --way ours                  three runs, about half a minute
 *     bun run apps/agent-runtime/scripts/measure-map.ts --way library               needs uv, which brings Python and the library
 *     bun run apps/agent-runtime/scripts/measure-map.ts --way library-declared      the same without its look at the values
 *     bun run apps/agent-runtime/scripts/measure-map.ts --way agent --key ANTHROPIC_API_KEY -- claude -p --output-format json …
 *     bun run apps/agent-runtime/scripts/measure-map.ts --compare                   all ways that were run, in order
 *
 * It makes the company in a database of its own on this machine and takes it away again. There is no option for another database, because a
 * library or an agent can send what it reads to somebody. The exit code is 0 when all runs finished, 1 when one did not, and 2 for a wrong call.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, platform, release, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { SQL } from 'bun'
import { measureWay, returnsDeskSql, rightMap, sayWays, type Run, type WayFile } from '@nexgile/agent-ontology/bench'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { installStockly, STOCKLY_LINKS, STOCKLY_OBJECTS, stocklyUrl } from '../../../infra/dev/fake-business/stockly.ts'
import { cleanEnvironment, runProgram } from './measure-map/program.ts'
import { agent, LIBRARY, LIBRARY_DAY, library, ours, type Reader, type RunWay } from './measure-map/ways.ts'

const USAGE = 'Usage: measure-map.ts --way ours|library|library-declared|agent [--runs 3] [--seconds 1800] [--out <folder>] [--model <name> --model-service <address> --model-key <variable> --price <in>,<out>,<currency>] [--key <variable> -- <command of the agent>]\n       measure-map.ts --compare [--out <folder>]'
class WrongCall extends Error {}

const OPTIONS = {
  way: { type: 'string' }, runs: { type: 'string', default: '3' }, seconds: { type: 'string', default: '1800' }, out: { type: 'string', default: 'measured-maps' }, compare: { type: 'boolean' },
  model: { type: 'string' }, 'model-service': { type: 'string' }, 'model-key': { type: 'string' }, price: { type: 'string' }, key: { type: 'string' },
} as const
const right = rightMap({ objects: STOCKLY_OBJECTS, links: STOCKLY_LINKS })

function whole(text: string, name: string): number {
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1) throw new WrongCall(`--${name} is a whole number from 1 on.`)
  return value
}
/** A secret comes by the name of its variable. */
function secret(name: string, option: string): { name: string; value: string } {
  const value = process.env[name]
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new WrongCall(`--${option} takes the name of a variable, and never the key itself.`)
  if (value === undefined || value === '') throw new WrongCall(`The variable ${name} is not set. This way asks a model and needs your own key.`)
  return { name, value }
}

async function said(command: string[], folder: string): Promise<string> {
  const { exit, out, error } = await runProgram(command, { cwd: folder, env: cleanEnvironment(folder, {}), seconds: 60 })
  if (exit !== 0) throw new WrongCall(`“${basename(command[0]!)} --version” ended with ${exit}: ${(error || out).trim().slice(0, 300)}`)
  return out.trim().split('\n')[0]!
}

interface Chosen { name: string; run: RunWay; versions: Record<string, string> }

function readerIn({ model, 'model-service': service, 'model-key': key, price }: { model?: string; 'model-service'?: string; 'model-key'?: string; price?: string }): Reader | null {
  if (model === undefined && service === undefined && key === undefined && price === undefined) return null
  if (model === undefined || service === undefined) throw new WrongCall('A model needs --model and --model-service.')
  const [, input, output, currency] = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?),([A-Z]{3})$/.exec(price ?? '') ?? []
  if (price !== undefined && currency === undefined) throw new WrongCall('--price is what a million tokens cost, in and out, such as 1.5,6,EUR.')
  return { model, service, key: key === undefined ? null : secret(key, 'model-key'), price: currency === undefined ? null : { input: Number(input), output: Number(output), currency } }
}

/** Installs the library once, in a folder of its own. Its files are nothing of ours, so nothing of them is ever loaded here. */
async function installLibrary(folder: string): Promise<{ schemauto: string; python: string }> {
  const inside = (name: string) => join(folder, ...(process.platform === 'win32' ? ['Scripts', `${name}.exe`] : ['bin', name]))
  const programs = { schemauto: inside('schemauto'), python: inside('python') }
  if (existsSync(programs.schemauto)) return programs
  if (Bun.which('uv') === null) throw new WrongCall('The library is written in Python, and uv installs it: https://docs.astral.sh/uv')
  console.log(`Installing ${LIBRARY.package} ${LIBRARY.version} (${LIBRARY.licence}) into ${folder} …`)
  for (const words of [['venv', '--python', '3.13', folder], ['pip', 'install', '--python', folder, '--exclude-newer', LIBRARY_DAY, `${LIBRARY.package}[postgres]==${LIBRARY.version}`]]) {
    const { success, stderr } = Bun.spawnSync(['uv', '--no-config', ...words], { stdin: 'ignore' })
    if (!success) { rmSync(folder, { recursive: true, force: true }); throw new WrongCall(`uv ${words[0]} did not work: ${stderr.toString().trim().slice(-500)}`) }
  }
  return programs
}

async function chosenWay(way: string, values: Parameters<typeof readerIn>[0] & { key?: string }, words: string[], out: string, scratch: string): Promise<Chosen> {
  const commit = Bun.spawnSync(['git', 'describe', '--always', '--dirty', '--exclude', '*'], { cwd: import.meta.dir }).stdout.toString().trim()
  if (way !== 'agent' && (words.length > 0 || values.key !== undefined)) throw new WrongCall('Only --way agent takes a command and --key.')
  if (way !== 'ours' && [values.model, values['model-service'], values['model-key'], values.price].some((one) => one !== undefined)) throw new WrongCall('--model is for --way ours. The command of an agent names its own.')
  if (way === 'ours') {
    const reader = readerIn(values)
    return { name: reader ? `our drafts, with ${reader.model}` : 'our drafts, without a model', run: ours(reader), versions: { nexgile: commit, 'model for the procedures': reader?.model ?? 'none' } }
  }
  if (way === 'library' || way === 'library-declared') {
    const values = way === 'library'
    const programs = await installLibrary(join(out, `${LIBRARY.package}-${LIBRARY.version}`))
    return { name: `${LIBRARY.package} ${LIBRARY.version}${values ? '' : ', without its look at the values'}`, run: library(programs, { values }), versions: { [LIBRARY.package]: `${LIBRARY.version}, ${LIBRARY.licence}`, 'what it needs': `as of ${LIBRARY_DAY}`, model: 'none' } }
  }
  if (way !== 'agent') throw new WrongCall(USAGE)
  if (words.length === 0 || values.key === undefined) throw new WrongCall('A coding agent needs --key <variable> with your own key, and its command after --, such as: --key ANTHROPIC_API_KEY -- claude -p --output-format json')
  const key = secret(values.key, 'key')
  if (Bun.which(words[0]!) === null) throw new WrongCall(`There is no program “${words[0]}”.`)
  if (words.some((word) => word.includes(key.value))) throw new WrongCall('The key stands in the command. It comes from the variable alone.')
  return { name: `coding agent, ${basename(words[0]!)}`, run: agent([Bun.which(words[0]!)!, ...words.slice(1)], key), versions: { [basename(words[0]!)]: await said([Bun.which(words[0]!)!, '--version'], scratch), command: `“${words.join(' ')}”`, nexgile: commit } }
}

async function measure(way: string, chosen: Chosen, { runs, seconds, out }: { runs: number; seconds: number; out: string }, signal: AbortSignal): Promise<WayFile> {
  const file: WayFile = { name: chosen.name, day: new Date().toISOString(), versions: { ...chosen.versions, system: `${platform()} ${release()} ${arch()}, Bun ${Bun.version}` }, runs: [] }
  const place = join(out, way)
  rmSync(place, { recursive: true, force: true })
  mkdirSync(place, { recursive: true })
  const built = Bun.spawnSync(['bun', resolve(import.meta.dir, '../../../packages/adk/scripts/build.ts'), place])
  if (!built.success) throw new Error(built.stderr.toString())
  const database = await createTestDatabase({ migrate: false, report: false })
  try {
    await installStockly(database.url)
    const sql = new SQL(database.url, { max: 1 })
    try { await sql.unsafe(returnsDeskSql()) } finally { await sql.close() }
    for (let number = 1; number <= runs; number++) {
      const folder = join(place, `run-${number}`)
      mkdirSync(folder)
      const run: Run = await chosen.run({ folder, url: stocklyUrl(database.url, 'reader', true), command: built.stdout.toString().trim(), seconds, signal })
      file.runs.push(run)
      // after each run, so that a long one is not lost
      writeFileSync(join(out, `${way}.json`), `${JSON.stringify(file, null, 1)}\n`)
      const { minutes, why } = measureWay(right, { name: chosen.name, runs: [run] }).runs[0]!
      console.log(`Run ${number}: ${why ?? `${Math.round(minutes)} minutes for a person`}, after ${run.seconds} seconds`)
    }
  } finally { await database.drop() }
  return file
}

async function main(args: string[], signal: AbortSignal): Promise<number> {
  const end = args.indexOf('--')
  const [mine, words] = end < 0 ? [args, []] : [args.slice(0, end), args.slice(end + 1)]
  let values
  try { values = parseArgs({ args: mine, options: OPTIONS }).values } catch (error) { throw new WrongCall(`${(error as Error).message}\n${USAGE}`) }
  const { way, compare } = values
  const out = resolve(values.out)
  if ((way === undefined) === (compare !== true)) throw new WrongCall(USAGE)
  let files: WayFile[]
  if (way === undefined) {
    files = (existsSync(out) ? readdirSync(out) : []).filter((name) => name.endsWith('.json')).sort().map((name) => JSON.parse(readFileSync(join(out, name), 'utf8')) as WayFile)
    if (files.length === 0) throw new WrongCall(`No way was measured in ${out} yet.`)
  } else {
    const [runs, seconds] = [whole(values.runs, 'runs'), whole(values.seconds, 'seconds')]
    if (!process.env.TEST_DATABASE_URL) throw new WrongCall('Set TEST_DATABASE_URL to an administrator of a PostgreSQL on this machine: docs/cloud/database.md')
    mkdirSync(out, { recursive: true })
    const scratch = mkdtempSync(join(tmpdir(), 'measure map '))
    try { files = [await measure(way, await chosenWay(way, values, words, out, scratch), { runs, seconds, out }, signal)] } finally { rmSync(scratch, { recursive: true, force: true }) }
  }
  const page = sayWays(right, files)
  writeFileSync(join(out, way === undefined ? 'compared.md' : `${way}.md`), `${page}\n`)
  console.log(`\n${page}\n\nThe drafts of each run are in ${out}.`)
  return files.some(({ runs }) => runs.some(({ map }) => map === null)) ? 1 : 0
}

const stop = new AbortController()
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => stop.abort(new WrongCall('Stopped.')))
try {
  process.exitCode = await main(process.argv.slice(2), stop.signal)
} catch (error) {
  if (!(error instanceof WrongCall)) throw error
  console.error(error.message)
  process.exitCode = 2
}
