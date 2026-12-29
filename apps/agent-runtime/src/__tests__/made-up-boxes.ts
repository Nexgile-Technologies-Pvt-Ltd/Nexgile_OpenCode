/** The service of the sealed boxes for the browser tests: the real one over HTTP, whose boxes are made up. */
import { BoxKeeper, serveBoxes } from '@nexgile/agent-runtime/box'
import { callOf, MadeUpMaker, ProcessBoxes, until } from '@nexgile/agent-runtime/box/testing'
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
  /** So many programs are in it, and stay there until the next call of `madeUpBoxes`. */
  programs?: number
}

const settingsFor = (port: number) => ({ settings: `boxes: { address: 'http://127.0.0.1:${port}', key: { env: BOXES_KEY } }\n`, env: { BOXES_KEY: KEY } })

/** The service without a box behind it: `answer` says what becomes of each program. */
export async function answeringBoxes(answer: (call: BoxCall) => BoxEnd | Promise<BoxEnd>): Promise<{ settings: string; env: Record<string, string>; stop(): Promise<void> }> {
  const port = await freePort()
  const state: BoxState = { way: 'gvisor', why: null, limits: LIMITS, atWork: 0, most: 10, waiting: 0, startMs: 1, trials: [], triedAt: null }
  const { stop } = serveBoxes({ keeper: { state, run: async (call) => answer(call), stop: async () => {} }, key: KEY, listen: { host: '127.0.0.1', port }, onError: (error) => console.error(error) })
  return { ...settingsFor(port), stop }
}

export async function madeUpBoxes(): Promise<{ settings: string; env: Record<string, string>; are(options: BoxesOptions): Promise<void>; stop(): Promise<void> }> {
  const port = await freePort()
  let end = async () => {}
  const are = async ({ way = 'gvisor', hole = null, isAway = false, programs: atOnce = 0 }: BoxesOptions): Promise<void> => {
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
    // what an agent has written runs for real, as a process of this machine: the browser shows what came out of it
    const programs = new ProcessBoxes()
    const withPrograms = { get state() { return keeper.state }, run: (call: BoxCall, signal?: AbortSignal) => (call.writtenBy === 'agent' ? programs.run(call) : keeper.run(call, signal)), stop: () => keeper.stop() }
    // it says that it has a browser too, so that the pages show what is for one. No page is opened with it
    const service = serveBoxes({ keeper: withPrograms, browser: keeper, key: KEY, listen: { host: '127.0.0.1', port }, onError: (error) => console.error(error) })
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
