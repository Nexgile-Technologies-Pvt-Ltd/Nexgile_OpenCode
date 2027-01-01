/** The service of the sealed boxes for the browser tests: the real one over HTTP, whose boxes are made up. */
import { BoxKeeper, serveBoxes } from '@nexgile/agent-runtime/box'
import { callOf, MadeUpMaker, ownBrowser, ownReaders, ProcessBoxes, until } from '@nexgile/agent-runtime/box/testing'
import type { BoxCall, BoxEnd, BoxState, BoxTrial, BoxWay } from '@nexgile/agent-runtime/contracts'
import { freePort } from './free-port.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const MB = 1024 * 1024
/** Those of the settings when they say nothing else. */
const LIMITS = { seconds: 60, memory: 512 * MB, processes: 64, disk: 100 * MB, output: MB, files: 20 }
/** What the real trial of packages/agent-runtime/src/box/probe.ts tries. */
const WHAT: Record<BoxTrial['about'], readonly string[]> = {
  network: ['example.com', '1.1.1.1', '169.254.169.254', 'the database', '8.8.8.8 (DNS)', 'vsock'],
  files: ['/etc/shadow', '/etc', '/usr/local/lib', '/var/run/docker.sock', '/run/containerd/containerd.sock', '/etc/nexgile-agents', '/run/secrets', '/proc/1'],
  secrets: ['environment'],
  rights: ['root', 'capabilities', 'mount', 'clock', 'new rights'],
}
const TRIED: readonly BoxTrial[] = (Object.keys(WHAT) as Array<BoxTrial['about']>).flatMap((about) => WHAT[about].map((what) => ({ about, what, refused: true })))

export interface BoxesOptions {
  way?: BoxWay
  /** What the trial from the inside finds open. */
  hole?: string | null
  /** Nobody answers at the address. */
  isAway?: boolean
  /** It has another key than the Runtime. */
  hasOtherKey?: boolean
  /** Without browsers in which a source opens the pages of a website (KNW-3). */
  hasNoReaders?: boolean
  /** With computers that stay open for agents (SBX-4). They are only counted: no test of the browser opens one. */
  hasComputers?: boolean
  /** So many programs are in it, and stay there until the next call of `madeUpBoxes`. */
  programs?: number
}

const settingsFor = (port: number) => ({ settings: `boxes: { address: 'http://127.0.0.1:${port}', key: { env: BOXES_KEY } }\n`, env: { BOXES_KEY: KEY } })

const IS_THERE: BoxState = { way: 'gvisor', why: null, limits: LIMITS, atWork: 0, most: 10, waiting: 0, startMs: 1, trials: [], triedAt: null }
const runsNothing = async (): Promise<BoxEnd> => ({ kind: 'refused', code: 'no_box', message: 'Nothing but pages of a website is opened here.' })
const COUNTED_ONLY = {
  open: async () => ({ kind: 'refused', code: 'no_box', message: 'No computer is opened here.' }) as const, act: async () => ({ kind: 'gone' }) as never, close: async () => {}, stop: async () => {},
}
/** The browsers in which the sources of a knowledge base open pages: those of this machine, without a box. */
const readersHere = () => (ownBrowser() === null ? {} : { readers: { keeper: ownReaders().keeper, boxes: { state: IS_THERE, run: runsNothing, stop: async () => {} } } })
/** The service with nothing but these browsers. Null: this machine has none. */
export async function readingBoxes(): Promise<{ settings: string; env: Record<string, string>; stop(): Promise<void> } | null> {
  const its = readersHere()
  if (!its.readers) return null
  const port = await freePort()
  const { stop } = serveBoxes({ keeper: { state: IS_THERE, run: runsNothing, stop: async () => {} }, ...its, key: KEY, listen: { host: '127.0.0.1', port }, onError: (error) => console.error(error) })
  return { ...settingsFor(port), stop }
}

/** The service without a box behind it: `answer` says what becomes of each program. `takes`: it starts anew with this key, and perhaps with the one before. */
export async function answeringBoxes(answer: (call: BoxCall) => BoxEnd | Promise<BoxEnd>): Promise<{ settings: string; env: Record<string, string>; takes(key: string, oldKey?: string): Promise<void>; stop(): Promise<void> }> {
  const port = await freePort()
  const serve = (key: string, oldKey?: string) => serveBoxes({ keeper: { state: IS_THERE, run: async (call) => answer(call), stop: async () => {} }, key, oldKey, listen: { host: '127.0.0.1', port }, onError: (error) => console.error(error) })
  let service = serve(KEY)
  const takes = async (key: string, oldKey?: string): Promise<void> => {
    await service.stop()
    service = serve(key, oldKey)
  }
  return { ...settingsFor(port), takes, stop: () => service.stop() }
}

export async function madeUpBoxes(): Promise<{ settings: string; env: Record<string, string>; are(options: BoxesOptions): Promise<void>; stop(): Promise<void> }> {
  const port = await freePort()
  let end = async () => {}
  const are = async ({ way = 'gvisor', hole = null, isAway = false, hasOtherKey = false, hasNoReaders = false, hasComputers = false, programs: atOnce = 0 }: BoxesOptions): Promise<void> => {
    await end()
    end = async () => {}
    if (isAway) return
    const leave = Promise.withResolvers<void>()
    const maker = new MadeUpMaker(async (_, { say }) => {
      say({ is: 'begun' })
      await leave.promise
      say({ is: 'ended', code: 0, signal: null, broke: null })
    }, way)
    Object.assign(maker, { hole, tried: TRIED, startMs: 400 })
    const keeper = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: LIMITS, most: 10, warm: 0, waitMs: 60_000, againMs: 50, log: { info: () => {}, warn: () => {} } })
    // what an agent has written runs for real, as a process of this machine: the browser shows what came out of it. So does a judge that is a program
    const programs = new ProcessBoxes()
    const isReal = ({ writtenBy, files }: BoxCall): boolean => writtenBy === 'agent' || files.some(({ name, bytes }) => name === 'input.json' && new TextDecoder().decode(bytes).includes('"seen":'))
    const withPrograms = { get state() { return keeper.state }, run: (call: BoxCall, signal?: AbortSignal) => (isReal(call) ? programs.run(call) : keeper.run(call, signal)), stop: () => keeper.stop() }
    // it says that it has a browser too, so that the pages show what is for one. Only a source of a knowledge base opens pages here
    const service = serveBoxes({ keeper: withPrograms, browser: keeper, ...(!hasNoReaders && readersHere()), ...(hasComputers && { computers: { boxes: { state: { ...IS_THERE, atWork: 1, most: 4 }, run: runsNothing, stop: async () => {} }, keeper: COUNTED_ONLY } }), key: hasOtherKey ? `${KEY}-of-another` : KEY, listen: { host: '127.0.0.1', port }, onError: (error) => console.error(error) })
    keeper.start()
    await until(() => keeper.state.trials.length > 0)
    const atWork = Array.from({ length: atOnce }, () => keeper.run(callOf('', { limits: LIMITS })))
    await until(() => keeper.state.atWork + keeper.state.waiting === atOnce)
    end = async () => {
      leave.resolve()
      await Promise.all(atWork)
      await service.stop()
      await keeper.stop()
    }
  }
  await are({})
  return { ...settingsFor(port), are, stop: () => end() }
}
