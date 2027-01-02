/**
 * MCH-9 (#2334): the program that does the work, from its settings to the one connection: `nexgile-machine work`, which `run` starts and watches (./supervisor.ts).
 */
import { mkdirSync } from 'node:fs'

import { ask, controlServer, type Status } from './control.ts'
import { Doors } from './doors.ts'
import type { Host } from './host.ts'
import { readIdentity, writeIdentity, type Identity } from './identity.ts'
import { Line } from './line.ts'
import { linuxHost } from './linux.ts'
import { errorWords, type Log } from './log.ts'
import type { machineOf } from './machine.ts'
import { nativeHost } from './native/native.ts'
import { NEW_VERSION, Programs } from './programs.ts'
import { certificatesOf, doorsIn, Problem, proxyFor, type CompanyProxy, type Settings } from './settings.ts'
import { Updates } from './updates.ts'
import { VERSION } from './version.ts'
import type { Way } from './way.ts'
import { Work } from './work.ts'

/** Connected for so long, and a new version is one that works. */
const STEADY_MS = 20_000
/** The platform may have gone back to an older state of its database: a certificate that it does not know may be known again soon. */
const UNKNOWN_MS = 3_600_000
const FACTS_MS = 3_600_000
/** What was asked is finished before the program ends, but it does not wait for ever. */
const FINISH_MS = 25_000
const BEFORE_MS = 10_000

export const NOT_PAIRED = 'This machine is not paired yet. Make a key on the page "Your own machines" of your organisation\'s settings, and run: nexgile-machine pair <key>'

export function wayOf(settings: Settings, proxy: CompanyProxy | null): Way {
  return { server: settings.server, proxy: proxyFor(settings.server, proxy), ca: certificatesOf(settings) }
}

/** Without the name and the password in it. */
export function namedProxy(url: string | null): string | null {
  return url === null ? null : new URL(url).host
}

export function identityFor(settings: Settings): Identity {
  const identity = readIdentity(settings.folder)
  if (!identity) throw new Problem(NOT_PAIRED)
  return identity
}
/** Whether its settings name another address than the one at which Nexgile let it in. The same Nexgile may have moved, and then it knows the machine; or it is another one. */
const isElsewhere = (identity: Identity, settings: Settings): boolean => new URL(identity.server).origin !== settings.server
const stranger = (identity: Identity, settings: Settings): string =>
  `This machine was paired at ${identity.server}, and its settings name ${settings.server}, where nobody knows it. Write the address of before into ${settings.file}, or make a key at the new one and pair it there.`

/** Works until `signal`, or until a newer version takes its place or the machine was paired again. Resolves with the exit code. */
export async function work(settings: Settings, proxy: CompanyProxy | null, signal: AbortSignal, log: Log): Promise<number> {
  const { folder } = settings
  const identity = identityFor(settings)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // the one before may still finish its work
  for (const until = performance.now() + BEFORE_MS; await ask(folder, 'status'); await Bun.sleep(250)) if (performance.now() > until) throw new Problem(`Another nexgile-machine runs with ${folder} already.`)
  const way = wayOf(settings, proxy)
  const programs = new Programs(folder)
  const isNative = settings.system !== 'linux'
  const doors: Doors = new Doors(doorsIn(folder), { begin: (header) => line.begin(header), log }, isNative ? 'port' : 'socket')
  const host: Host = await (isNative ? nativeHost : linuxHost)({ settings, proxy, way, identity, doors, log })
  const { machine, images } = host
  const works = new Work(machine, log)

  const over = new AbortController()
  let isNew = false
  const again = () => ((isNew = true), over.abort())
  const updates = new Updates({ way, settings, programs, images, version: VERSION, architecture: host.architecture, busy: () => works.busy, leave: again, log })
  signal.addEventListener('abort', () => over.abort(), { once: true })
  // it was told to end while it began
  if (signal.aborted) over.abort()
  // who watches this program was killed: its next start brings another worker, and two are one too many
  const watcher = process.ppid
  const watched = setInterval(() => process.ppid !== watcher && over.abort(), 500)

  // the runners that went on while no program ran find their door again, before they are asked for
  const living = new Set(await host.living())
  for (const workspace of living) doors.open(workspace)
  for (const workspace of doors.all()) if (!living.has(workspace)) doors.close(workspace)

  let looking: Promise<void> | null = null
  const lookAgain = () => (looking ??= host.look().catch((err) => log.warn('facts.failed', errorWords(err))).finally(() => (looking = null)))
  const refresh = setInterval(lookAgain, FACTS_MS)
  let isPaused: boolean | null = null
  let steady: ReturnType<typeof setTimeout> | undefined
  let unknownSince: number | null = null
  let isStranger = false

  const line: Line = new Line({
    way,
    identity,
    keep: (mine) => writeIdentity(folder, mine),
    self: () => host.self(),
    report: async () => (void (host.isStale && lookAgain()), { load: host.load(), image: images.current, update: images.current ? updates.state : { ...updates.state, problem: updates.imageProblem ? oneLine(updates.imageProblem) : updates.state.problem } }),
    onAsked: (stream, header) => works.asked(stream, header),
    onConnected(welcome) {
      unknownSince = null
      updates.outdated(welcome.outdated)
      clearTimeout(steady)
      steady = setTimeout(() => line.isConnected && programs.isAlive(), STEADY_MS)
    },
    onRefused(code) {
      // another Nexgile: what runs here belongs to the one of before, so nothing is stopped
      if (isElsewhere(identity, settings) && (code === 'certificate_unknown' || code === 'signature_invalid')) return void ((isStranger = true), over.abort())
      if (code === 'certificate_unknown') unknownSince ??= Date.now()
      const isOver = code === 'machine_removed' || (unknownSince !== null && Date.now() - unknownSince > UNKNOWN_MS)
      if (isOver) void stopRunners(machine.runners, log)
    },
    onReport: (answer) => void (isPaused = answer.isPaused),
    log,
  })

  const status = async (): Promise<Status> => ({
    version: VERSION,
    machineId: identity.machineId,
    name: identity.name,
    organisation: identity.organisation,
    server: settings.server,
    proxy: namedProxy(way.proxy),
    isConnected: line.isConnected,
    refusal: line.refusal,
    isPaused,
    clockMs: line.clockMs,
    image: images.current,
    imageProblem: updates.imageProblem,
    update: updates.state,
    load: host.load(),
    cards: [...host.cards],
    runners: (await machine.runners.listManaged()).length,
    busy: works.busy,
  })
  const control = controlServer(folder, { status, update: () => updates.look(true), again })

  // with an image that is here already the platform hears of it in the first report
  await Promise.race([images.look().catch(() => {}).then(lookAgain), stopped(over.signal)])
  if (!over.signal.aborted) {
    log.info('machine.started', { version: VERSION, machine: identity.machineId, workspaces: living.size })
    line.start()
    updates.start()
    await stopped(over.signal)
  }

  updates.stop()
  clearInterval(refresh)
  clearInterval(watched)
  clearTimeout(steady)
  const until = performance.now() + FINISH_MS
  while (works.busy > 0 && performance.now() < until) await Bun.sleep(50)
  await line.stop()
  doors.stop()
  control.stop()
  log.info('machine.stopped', { version: VERSION })
  if (isStranger) throw new Problem(stranger(identity, settings))
  return isNew ? NEW_VERSION : 0
}

/** As the platform takes a line for an administrator. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029\s]+/gu, ' ').trim().slice(0, 300)
const stopped = (signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })))

/** This machine is no longer one of the organisation: nothing of it runs here any more. The disks are the company's, and stay until it takes them away (`remove`). */
export async function stopRunners(runners: ReturnType<typeof machineOf>['runners'], log: Log): Promise<void> {
  for (const { providerRef, workspaceId } of await runners.listManaged().catch(() => [])) {
    try {
      await runners.stop(providerRef, { graceSeconds: 10 })
      log.info('runner.stopped', { workspace: workspaceId, reason: 'machine_removed' })
    } catch (err) {
      log.warn('runner.not_stopped', { workspace: workspaceId, ...errorWords(err) })
    }
  }
}

/** Until the machine is paired (`nexgile-machine pair`): the program may run before, as in a container that starts with it. */
export async function untilPaired(folder: string, signal: AbortSignal, log: Log): Promise<void> {
  if (readIdentity(folder)) return
  log.info('machine.not_paired', { next: NOT_PAIRED })
  const control = controlServer(folder, null)
  try {
    while (!signal.aborted && !readIdentity(folder)) await Promise.race([Bun.sleep(500), stopped(signal)])
  } finally {
    control.stop()
  }
}
