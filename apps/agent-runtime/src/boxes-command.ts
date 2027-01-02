/**
 * `boxes serve` is the service that makes sealed boxes, a program of its own (SBX-1). `boxes state` and `boxes try` ask it as the Runtime does,
 * so whoever installs it sees whether it works, and what a program of theirs does in a box, before anybody turns it on for an area.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { type BenchImage, BenchKeeper, type BoxEnd, BoxKeeper, type BoxLanguage, type BoxLimit, type BoxMaker, type BoxState, BROWSER, type BoxUse, COMPUTER, ComputerKeeper, DockerBoxes, KubernetesBoxes, NotGiven, READER, READER_SECONDS, ReaderKeeper, type SourceFetch, RemoteBoxes, serveBoxes, WORKBENCH } from '@nexgile/agent-runtime/box'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { byWay, type OpenNetwork, wayTo } from '@nexgile/agent-runtime/http'
import { type BoxesSettings, BOXES_SETTINGS, readBoxesSettings } from './boxes-settings.ts'
import { readTemplateCommand, TEMPLATE_USAGE, type TemplateCommand, templateCommand } from './boxes-template.ts'
import { WrongCall, writeWhole } from './draft-map-file.ts'
import { errorWords, programLog, type Log } from './log.ts'
import type { Output } from './main.ts'
import { openOutside } from './models-part.ts'
import { DEFAULT_SETTINGS, readSettings, SettingsError } from './settings.ts'

export const BOXES_USAGE = `Usage: boxes serve [--settings <boxes.yaml>]
                the service that makes sealed boxes, until it is told to stop
       boxes check [--settings <boxes.yaml>]
                reads its settings and says everything that is wrong with them
       boxes state [--settings <runtime.yaml>]
                asks the service that the settings of the Runtime name how it is
       boxes try <program.py | program.js> [--file <file>]… [--site <host>]… [--out <folder>] [--settings <runtime.yaml>]
                runs a program in a box. It finds the files in its folder, and what it writes there comes into <folder>
       ${TEMPLATE_USAGE}`

export type BoxesCommand =
  | { what: 'serve' | 'check' | 'state'; settings?: string }
  | { what: 'try'; settings?: string; program: string; language: BoxLanguage; files: string[]; sites: string[]; out: string | null }
  | TemplateCommand

const LANGUAGES: Record<string, BoxLanguage> = { '.py': 'python', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript' }
const text = { type: 'string' } as const
const many = { type: 'string', multiple: true } as const

/** Null: this is no such command. */
export function readBoxesCommand(args: string[]): BoxesCommand | null {
  const [what, ...rest] = args
  try {
    if (what === 'serve' || what === 'check' || what === 'state') {
      const { settings } = parseArgs({ args: rest, options: { settings: text }, allowPositionals: false }).values
      return settings === '' ? null : { what, ...(settings !== undefined && { settings }) }
    }
    if (what === 'template') return readTemplateCommand(rest)
    if (what !== 'try') return null
    const { values, positionals } = parseArgs({ args: rest, options: { settings: text, file: many, site: many, out: text }, allowPositionals: true })
    const [program, ...more] = positionals
    const language = program === undefined ? undefined : LANGUAGES[extname(program).toLowerCase()]
    if (!program || !language || more.length > 0 || values.settings === '' || values.out === '') return null
    return { what, program, language, files: values.file ?? [], sites: values.site ?? [], out: values.out ?? null, ...(values.settings !== undefined && { settings: values.settings }) }
  } catch {
    return null
  }
}

/** What a browser puts aside while it works: its own files, and the memory that its programs share. */
const TEMPORARY_OF_BROWSER = 512 * 1024 * 1024

/** What programs load again when they need it: packages as they came. */
const TEMPORARY_OF_WORKBENCH = 1024 * 1024 * 1024

function makerOf({ maker, name }: BoxesSettings, { image, images = {}, limits, processors }: Its, of: BoxUse, env: Record<string, string | undefined>): BoxMaker {
  // each of them takes away its own boxes only
  const common = { image, limits, processors, installation: of === 'programs' ? name : `${name}-${of}`, ...(of !== 'programs' && { temporary: of === WORKBENCH ? TEMPORARY_OF_WORKBENCH : TEMPORARY_OF_BROWSER }), ...(of === WORKBENCH && { images: Object.values(images) as string[], startsFiles: true as const }) }
  if (maker.kind === 'docker') return new DockerBoxes({ ...common, address: maker.address, gvisor: maker.gvisor })
  const { NEXGILE_AGENTS_POD_NAME: pod, NEXGILE_AGENTS_POD_UID: uid } = env
  const { namespace, runtimeClass, nodeSelector, tolerations, pullSecrets, requests } = maker
  // a pod belongs to another one of its own name space only: the cluster would take away at once what belongs to one that it cannot find there
  const owner = namespace === null && pod && uid ? { name: pod, uid } : null
  return new KubernetesBoxes({ ...common, namespace, runtimeClass, nodeSelector, tolerations, pullSecrets, ...(requests && { requests }), owner })
}

type Its = Pick<BoxesSettings, 'image' | 'limits' | 'processors'> & { images?: Partial<Record<BenchImage, string>> }

/** The service itself asks a mirror for packages and the server of a repository, by the one rule for addresses. */
export const sourcesOver = (network: Partial<Pick<OpenNetwork, 'fetch' | 'isOverProxy'>>, insideHosts: readonly string[]): SourceFetch => async (address, { ca, ...init }) => {
  const way = await wayTo(new URL(address), { insideHosts, ...(network.isOverProxy && { isOverProxy: network.isOverProxy }) })
  if (way.kind !== 'open') {
    const { hostname } = new URL(address)
    throw new NotGiven(502, {
      inside: `The service of the boxes may not call "${hostname}", because it is inside the network of the company. An operator writes it into "sitesInside" of the settings of that service.`,
      never: `Nobody may call "${hostname}" from here.`, unknown: `The service of the boxes finds no address for "${hostname}".`,
    }[way.why])
  }
  return (network.fetch ?? fetch)(way.url, byWay(way, { ...init, redirect: 'manual', ...(ca !== undefined && { tls: { ca } }) } as RequestInit & { headers: Record<string, string> }))
}

/** Opens the port of the service and begins to try the boxes out. For tests and for `boxes serve`. */
export function startBoxes(settings: BoxesSettings, env: Record<string, string | undefined>, log: Log = programLog(), network?: Pick<OpenNetwork, 'proxyOf' | 'mayCall' | 'authorities'> & Partial<Pick<OpenNetwork, 'fetch' | 'isOverProxy'>>): { url: string; keeper: BoxKeeper; browser: BoxKeeper | null; stop(): Promise<void> } {
  const { waitMs, sitesInside, unreachable, listen, key, oldKey } = settings
  const sites = { inside: sitesInside, ...(network && { proxyOf: network.proxyOf, mayCall: network.mayCall, authorities: network.authorities }) }
  const keeperOf = (its: Its & Pick<BoxesSettings, 'most' | 'warm'>, runs: BoxUse): BoxKeeper =>
    new BoxKeeper({ maker: makerOf(settings, its, runs, env), runs, clock: systemClock, limits: its.limits, most: its.most, warm: its.warm, waitMs, sites, places: unreachable, log })
  const keeper = keeperOf(settings, 'programs')
  const browser = settings.browser && keeperOf(settings.browser, BROWSER)
  const open = settings.computers && keeperOf({ ...settings.computers, image: settings.browser!.image, warm: 0 }, COMPUTER)
  const computers = open && { boxes: open, keeper: new ComputerKeeper({ boxes: open, limits: settings.computers!.limits, log }) }
  // it has the browser and the walls of the others, and stays open for longer than one call
  const reading = settings.browser && settings.browser.readers > 0 ? { ...settings.browser, most: settings.browser.readers, warm: 0, limits: { ...settings.browser.limits, seconds: READER_SECONDS } } : null
  const pages = reading && keeperOf(reading, READER)
  const readers = pages && { boxes: pages, keeper: new ReaderKeeper({ boxes: pages, limits: reading.limits, log }) }
  const { workbenches } = settings
  const shells = workbenches && keeperOf({ ...workbenches, image: Object.values(workbenches.images)[0]!, warm: 0 }, WORKBENCH)
  const benches = shells && { boxes: shells, keeper: new BenchKeeper({ boxes: shells, images: workbenches.images, limits: workbenches.limits, processors: workbenches.processors, fetch: sourcesOver(network ?? {}, sitesInside), log }) }
  let service: ReturnType<typeof serveBoxes>
  try {
    service = serveBoxes({ keeper, ...(browser && { browser }), ...(computers && { computers }), ...(benches && { benches }), ...(readers && { readers }), key, oldKey, listen, onError: (error) => log.error('request_failed', errorWords(error)) })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    throw new SettingsError([{ field: 'listen', message: code === 'EADDRINUSE' ? `the port ${listen.port} is taken by another program` : `the program cannot listen there (${String(code ?? 'unknown error')})` }])
  }
  keeper.start()
  browser?.start()
  open?.start()
  pages?.start()
  shells?.start()
  return { url: service.url, keeper, browser, stop: service.stop }
}

const LIMITS: Record<BoxLimit, string> = { time: 'took too long', memory: 'needed too much memory', processes: 'started too many processes', disk: 'wrote too much', output: 'printed too much', files: 'wrote too many files' }
const WAYS = { gvisor: 'gVisor, a kernel of its own', container: 'a container without rights. Code that an agent has written does not run in it', e2b: 'a machine of its own at E2B' }

function sayState({ way, why, atWork, most, waiting, startMs, trials, triedAt }: BoxState): string[] {
  const open = trials.filter(({ refused }) => !refused)
  return [
    way === null ? `No code is run here: ${why}` : `Boxes work. Their walls: ${WAYS[way]}.`,
    `${atWork} of ${most} boxes at work, ${waiting} waiting.${startMs === null ? '' : ` 95 of 100 begin within ${startMs} ms.`}`,
    ...(triedAt === null ? [] : [`Tried from the inside at ${triedAt}: ${trials.length - open.length} of ${trials.length} ways out are closed.${open.length === 0 ? '' : ` Open: ${open.map(({ what }) => what).join(', ')}`}`]),
  ]
}

function sayEnd(end: BoxEnd): string {
  switch (end.kind) {
    case 'ended':
      return end.code === 0 ? `It came to its end after ${end.times.tookMs} ms.` : `It ended with an error (${end.code === null ? `signal ${end.signal}` : `code ${end.code}`}).`
    case 'broke_off':
      return `It was broken off: it ${LIMITS[end.limit]}.`
    case 'lost':
    case 'refused':
      return end.message
  }
}

/** Runs the command; the answer is the exit code. */
export async function boxesCommand(command: BoxesCommand, output: Output, env: Record<string, string | undefined>, untilStopped: (endsWithInput?: boolean) => AbortSignal): Promise<number> {
  if (command.what === 'template') return templateCommand(command, output, env, untilStopped())
  const path = command.settings ?? (command.what === 'serve' || command.what === 'check' ? env.NEXGILE_AGENTS_BOXES_SETTINGS || BOXES_SETTINGS : env.NEXGILE_AGENTS_SETTINGS || DEFAULT_SETTINGS)
  try {
    if (command.what === 'serve' || command.what === 'check') {
      const settings = readBoxesSettings(path, env)
      if (command.what === 'check') {
        output.out(`${path}: every setting can be read.`)
        return 0
      }
      const told = untilStopped(settings.endsWithInput)
      const log = programLog()
      const service = startBoxes(settings, env, log, await openOutside(settings, env))
      log.info('listening', { host: settings.listen.host, port: Number(new URL(service.url).port), boxes: settings.maker.kind })
      if (!told.aborted) await new Promise((resolve) => told.addEventListener('abort', resolve, { once: true }))
      await service.stop()
      log.info('stopped')
      return 0
    }
    const { boxes } = readSettings(path, env)
    if (boxes === null) {
      output.err(`${path}: "boxes" is missing, so this Runtime has no service that makes sealed boxes.`)
      return 1
    }
    const remote = new RemoteBoxes(boxes)
    const there = await remote.look()
    const { state } = there
    if (state === null) {
      output.err(there.why === null ? `The service of the sealed boxes does not answer at ${boxes.address}.` : `${there.why} It was asked at ${boxes.address}.`)
      return 1
    }
    if ('program' in command) return await tryProgram(command, remote, state, output, untilStopped())
    for (const line of sayState(state)) output.out(line)
    if (state.browser) for (const line of ['', 'Boxes with a browser, for pages of the web:', ...sayState(state.browser)]) output.out(line)
    if (state.computers) for (const line of ['', 'Computers that stay open, for agents that work on one:', ...sayState(state.computers)]) output.out(line)
    if (state.readers) for (const line of ['', 'Browsers that read websites for knowledge bases:', ...sayState(state.readers)]) output.out(line)
    if (state.benches) for (const line of ['', `Workbenches, for agents that work with a shell (${state.benches.images.join(', ')}):`, ...sayState(state.benches)]) output.out(line)
    return state.way === null || [state.browser, state.computers, state.benches, state.readers].some((one) => one?.way === null) ? 1 : 0
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    output.err(`${path}: ${err.problems.length === 1 ? 'a setting is' : `${err.problems.length} settings are`} wrong.\n${err.message}`)
    return 2
  }
}

async function tryProgram({ program, language, files, sites, out }: Extract<BoxesCommand, { what: 'try' }>, remote: RemoteBoxes, { limits }: BoxState, output: Output, signal: AbortSignal): Promise<number> {
  const read = (file: string): Buffer | null => {
    try {
      return readFileSync(file)
    } catch (err) {
      output.err(`${file} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown error'}).`)
      return null
    }
  }
  const source = read(program)
  const given = files.map((file) => ({ name: basename(file), bytes: read(file) }))
  if (source === null || given.some(({ bytes }) => bytes === null)) return 2
  let end: BoxEnd
  try {
    end = await remote.run({ language, program: source.toString('utf8'), files: given.map(({ name, bytes }) => ({ name, bytes: new Uint8Array(bytes!) })), sites, limits, writtenBy: 'people' }, signal)
  } catch (err) {
    if (!signal.aborted) throw err
    return 1
  }
  if ('output' in end) {
    if (end.output) output.out(end.output.trimEnd())
    if (end.errors) output.err(end.errors.trimEnd())
  }
  const isGood = end.kind === 'ended' && end.code === 0
  output.err(sayEnd(end))
  if (end.kind === 'ended' && end.files.length > 0) {
    if (out === null) output.err(`It wrote ${end.files.map(({ name }) => name).join(', ')}. With --out <folder> you get ${end.files.length === 1 ? 'it' : 'them'}.`)
    else {
      for (const { name, bytes } of end.files) {
        const file = join(out, name)
        try {
          mkdirSync(dirname(file), { recursive: true })
          writeWhole(file, bytes, { isSecret: false })
        } catch (err) {
          output.err(err instanceof WrongCall ? err.message : `${file} cannot be written (${(err as NodeJS.ErrnoException).code ?? 'unknown error'}).`)
          return 1
        }
        output.err(`${file} (${bytes.byteLength.toLocaleString('en')} bytes)`)
      }
    }
  }
  return isGood ? 0 : 1
}
