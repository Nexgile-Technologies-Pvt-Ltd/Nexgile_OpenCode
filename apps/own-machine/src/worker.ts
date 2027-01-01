/**
 * MCH-9 (#2334): the program that does the work, from its settings to the one connection: `nexgile-machine work`, which `run` starts and watches (./supervisor.ts).
 */
import { mkdirSync } from 'node:fs'

import type { MachineFacts, MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import { MACHINE_PROTOCOL } from '@nexgile/platform-client/schemas/own-machines'
import { confinementOf, loadAppArmor, tryOut } from './confinement.ts'
import { ask, controlServer, type Status } from './control.ts'
import { machineDocker } from './docker.ts'
import { Doors } from './doors.ts'
import { diskOf, dockerInfo, Load, type DockerInfo } from './facts.ts'
import { Cards } from './graphics.ts'
import { readIdentity, writeIdentity, type Identity } from './identity.ts'
import { Images } from './images.ts'
import { Line } from './line.ts'
import { errorWords, type Log } from './log.ts'
import { MACHINE_LABEL, machineOf } from './machine.ts'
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
  if (new URL(identity.server).origin !== settings.server) throw new Problem(`This machine was paired at ${identity.server}, and its settings name ${settings.server}. A key is of no use at another address: pair it there.`)
  return identity
}

/** What this machine has for workspaces. In a container Docker's folder is not to be seen, and ours is. */
export function factsOf(docker: DockerInfo, folder: string, { processors, memoryGiB }: Settings['limits'], graphicsCards: MachineFacts['graphicsCards']): MachineFacts {
  const memoryMiB = Math.min(docker.memoryMiB, memoryGiB ? memoryGiB * 1_024 : Number.POSITIVE_INFINITY)
  return { architecture: docker.architecture, processors: Math.min(docker.processors, processors ?? docker.processors), memoryMiB, diskGiB: diskOf([docker.folder, folder]).totalGiB, graphicsCards }
}

export const selfOf = (settings: Settings, docker: DockerInfo, facts: MachineFacts): MachineSelf => ({ system: 'linux', systemVersion: docker.system, facts, labels: settings.labels, isolation: settings.isolation, version: VERSION, protocol: MACHINE_PROTOCOL })

/** Works until `signal`, or until a newer version takes its place or the machine was paired again. Resolves with the exit code. */
export async function work(settings: Settings, proxy: CompanyProxy | null, signal: AbortSignal, log: Log): Promise<number> {
  const { folder } = settings
  const identity = identityFor(settings)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // the one before may still finish its work
  for (const until = performance.now() + BEFORE_MS; await ask(folder, 'status'); await Bun.sleep(250)) if (performance.now() > until) throw new Problem(`Another nexgile-machine runs with ${folder} already.`)
  const exec = machineDocker
  const docker = await dockerInfo(exec)
  if (docker.oddUsers) throw new Problem(`Docker here runs in the mode "${docker.oddUsers}", in which the disks of workspaces cannot be mounted. Use Docker without it.`)
  const confinement = confinementOf(settings)
  await loadAppArmor(settings, docker)
  const way = wayOf(settings, proxy)
  const programs = new Programs(folder)
  const images = new Images({ folder, exec, way, architecture: docker.architecture, own: settings.image, tryOut: (image) => tryOut(exec, image, confinement, docker, folder), log }, VERSION)

  const doors: Doors = new Doors(doorsIn(folder), { begin: (header) => line.begin(header), log })
  const cards = new Cards({ exec, settings, confinement, labels: { [MACHINE_LABEL]: identity.machineId }, image: () => images.current, log })
  const machine = machineOf({ machineId: identity.machineId, settings, proxy, certificates: way.ca, confinement, cards, doors, exec, image: () => images.current, knows: (image) => images.knows(image) })
  const works = new Work(machine, log)

  const over = new AbortController()
  let isNew = false
  const again = () => ((isNew = true), over.abort())
  const updates = new Updates({ way, settings, programs, images, version: VERSION, architecture: docker.architecture, busy: () => works.busy, leave: again, log })
  signal.addEventListener('abort', () => over.abort(), { once: true })
  // it was told to end while it began
  if (signal.aborted) over.abort()
  // who watches this program was killed: its next start brings another worker, and two are one too many
  const watcher = process.ppid
  const watched = setInterval(() => process.ppid !== watcher && over.abort(), 500)

  // the runners that went on while no program ran find their door again, before they are asked for. A gateway whose runner was not made yet, or is gone, has the
  // folder of its door, too: with that folder away, the next runner behind it would never reach Nexgile
  const [there, gateways] = await Promise.all([machine.runners.listManaged(), machine.runners.listWorkspaceResources!()])
  const living = new Set([...there.map((r) => r.workspaceId), ...gateways])
  for (const workspace of living) doors.open(workspace)
  for (const workspace of doors.all()) if (!living.has(workspace)) doors.close(workspace)

  let looking: Promise<void> | null = null
  const lookAtCards = () => (looking ??= cards.look().catch((err) => log.warn('cards.failed', errorWords(err))).finally(() => (looking = null)))
  const refresh = setInterval(lookAtCards, FACTS_MS)
  const load = new Load([docker.folder, folder])
  let isPaused: boolean | null = null
  let steady: ReturnType<typeof setTimeout> | undefined
  let unknownSince: number | null = null

  const line: Line = new Line({
    way,
    identity,
    keep: (mine) => writeIdentity(folder, mine),
    self: () => selfOf(settings, docker, factsOf(docker, folder, settings.limits, cards.facts)),
    report: async () => (void (cards.isStale && lookAtCards()), { load: load.now(), image: images.current, update: images.current ? updates.state : { ...updates.state, problem: updates.imageProblem ? oneLine(updates.imageProblem) : updates.state.problem } }),
    onAsked: (stream, header) => works.asked(stream, header),
    onConnected(welcome) {
      unknownSince = null
      updates.outdated(welcome.outdated)
      clearTimeout(steady)
      steady = setTimeout(() => line.isConnected && programs.isAlive(), STEADY_MS)
    },
    onRefused(code) {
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
    load: load.now(),
    cards: cards.facts,
    runners: (await machine.runners.listManaged()).length,
    busy: works.busy,
  })
  const control = controlServer(folder, { status, update: () => updates.look(true), again })

  // with an image that is here already the platform hears of it in the first report
  await Promise.race([images.look().catch(() => {}).then(lookAtCards), stopped(over.signal)])
  if (!over.signal.aborted) {
    log.info('machine.started', { version: VERSION, machine: identity.machineId, workspaces: there.length })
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
