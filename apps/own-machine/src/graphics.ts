/**
 * MCH-10 (#2335): the graphics cards of this machine. A workspace of the size `gpu` has one for itself, for as long as its container is there.
 *
 * Docker gives a card to a container by the name that its maker's toolkit wrote down for it (CDI, https://github.com/cncf-tags/container-device-interface), such as
 * `nvidia.com/gpu=0`, with the libraries of its driver. So the program finds the cards that Docker knows, and names them as `nvidia-smi` does; `graphics.devices` in the
 * settings names others, or fewer.
 *
 * As with the confinement (./confinement.ts) nothing is believed: a card counts once a container that is confined as a workspace had it in its /dev and may
 * open it. What is in the way stands beside the card on the page of the organisation, in `status` and in `check`.
 *
 * Which card a workspace has is written on its container, so that a program that starts anew, or a second one on the same Docker, knows it.
 *
 * `graphics.libraries` names an image with more than the driver, such as the libraries of CUDA. Its folder is copied into a volume of Docker's own once, and
 * lies read-only in each workspace with a card: some gigabytes that are there once, and not in the image of every workspace.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_LIMITS, type MachineGraphicsCard } from '@nexgile/platform-client/schemas/own-machines'
import { FIND_DEVICES, GRAPHICS_LIBRARIES_FOLDER as LIBRARIES_FOLDER } from '@nexgile/shared/sandbox/graphics'
import { dockerCall, type DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import type { Confinement } from './confinement.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'
import { Refusal } from './refusal.ts'

/** On the container of a workspace: which card it has. */
export const CARD_LABEL = 'nexgile.graphics'
const LIBRARIES_LABEL = 'nexgile.graphics-libraries'

const PULL_MS = 6 * 3_600_000
const HELP = 'https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/cdi-support.html'

/** A card, and what stands between it and a workspace. */
export interface Card extends Required<MachineGraphicsCard> {
  /** Docker's name for it; null: it has none. */
  device: string | null
  /** The groups of this machine that may open it, besides everybody. */
  groups: readonly string[]
}

/** A card as `nvidia-smi --query-gpu=index,uuid,name,memory.total --format=csv,noheader,nounits` says it. */
interface Nvidia {
  index: string
  uuid: string
  name: string
  memoryMiB: number
}

export function nvidiaCardsFrom(text: string): Nvidia[] {
  return text
    .split('\n')
    .map((line) => /^(\d+),\s*([\w-]+),\s*(.+),\s*(\d+|\[.*\])$/.exec(line.trim()))
    .filter((m) => m !== null)
    .map(([, index = '', uuid = '', name = '', memory]) => ({ index, uuid, name: name.replace(/\p{Cc}/gu, ' ').trim().slice(0, 100), memoryMiB: Number(memory) || 0 }))
}

const SMI = ['nvidia-smi', '--query-gpu=index,uuid,name,memory.total', '--format=csv,noheader,nounits']

async function nvidiaCardsHere(): Promise<Nvidia[]> {
  try {
    const asked = Bun.spawn(SMI, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 10_000 })
    const text = await new Response(asked.stdout).text()
    return (await asked.exited) === 0 ? nvidiaCardsFrom(text) : []
  } catch {
    return []
  }
}

/** The names that Docker has for devices. One before 28.3 says none unless its administrator turned them on. */
export async function devicesOfDocker(exec: DockerExec): Promise<string[]> {
  const r = await exec(['info', '--format', '{{json .}}'], { timeoutMs: 30_000 })
  try {
    const { DiscoveredDevices: found } = JSON.parse(r.stdout) as { DiscoveredDevices?: Array<{ Source?: string; ID?: string }> | null }
    return (found ?? []).filter((d) => d.Source === 'cdi' && typeof d.ID === 'string').map((d) => d.ID!)
  } catch {
    return []
  }
}

const MAKERS: Record<string, string> = { 'nvidia.com': 'NVIDIA', 'amd.com': 'AMD', 'intel.com': 'Intel' }
const nameIn = (device: string): string => device.slice(device.indexOf('=') + 1)
const makerOf = (device: string): string => MAKERS[device.slice(0, device.indexOf('/'))] ?? device.slice(0, device.indexOf('/'))

/** One name for each card among those of Docker, which has it by number, by its serial number, and all together (`all`). */
export function cardsAmong(devices: readonly string[]): string[] {
  const kinds = new Map<string, string[]>()
  for (const device of devices) {
    const kind = /^(?:nvidia|amd|intel)\.com\/gpu(?==)/.exec(device)?.[0]
    if (kind) kinds.set(kind, [...(kinds.get(kind) ?? []), device])
  }
  return [...kinds.values()].flatMap((all) => {
    // 0, or 0:1 for a part of a card that its administrator divided
    const numbered = all.filter((d) => /^\d+(?::\d+)*$/.test(nameIn(d)))
    const named = all.filter((d) => nameIn(d) !== 'all')
    // Windows' Linux has its card by that name alone
    return [numbered, named, all].find((list) => list.length > 0)!.sort((a, b) => nameIn(a).localeCompare(nameIn(b), 'en', { numeric: true }))
  })
}

/** What the administrator's settings and Docker say, before anything is tried. */
export function cardsFrom(settings: Settings['graphics'], devices: readonly string[], nvidia: readonly Nvidia[]): Card[] {
  const named = (device: string): Pick<Card, 'name' | 'memoryMiB'> => {
    const own = device.startsWith('nvidia.com/gpu=') ? nvidia.find((n) => n.uuid === nameIn(device) || n.index === nameIn(device).split(':')[0] || nameIn(device) === 'all') : undefined
    // how large a part of a divided card is, `nvidia-smi` does not say in this list
    return own ? { name: own.name, memoryMiB: nameIn(device).includes(':') ? 0 : own.memoryMiB } : { name: `${makerOf(device)} graphics card`.slice(0, 100), memoryMiB: 0 }
  }
  const wanted: Array<{ device: string; name?: string | undefined; memoryGiB?: number | undefined }> = (settings.devices ?? cardsAmong(devices)).map((d) => (typeof d === 'string' ? { device: d } : d))
  const cards = wanted.map((w): Card => {
    const { name, memoryMiB } = named(w.device)
    return {
      device: w.device,
      name: w.name ?? name,
      memoryMiB: w.memoryGiB ? w.memoryGiB * 1_024 : memoryMiB,
      groups: [],
      problem: devices.includes(w.device) ? 'The program did not try it yet.' : `Docker does not know "${w.device}". See with "docker info" which devices it has.`,
    }
  })
  if (!settings.devices && !devices.some((d) => d.startsWith('nvidia.com/'))) {
    for (const { name, memoryMiB } of nvidia) cards.push({ device: null, name, memoryMiB, groups: [], problem: `Docker does not know this card yet. It needs Docker 28.3 and the NVIDIA Container Toolkit 1.18, or later ones: ${HELP}` })
  }
  return cards.slice(0, MACHINE_LIMITS.graphicsCards)
}

/** For the first pairing, before there is an image to try a card with. */
export const cardsAtFirst = async (exec: DockerExec, settings: Settings['graphics']): Promise<Card[]> => cardsFrom(settings, await devicesOfDocker(exec), await nvidiaCardsHere())
export const factOf = ({ name, memoryMiB, problem }: Card): MachineGraphicsCard => ({ name, memoryMiB, problem: problem && problem.slice(0, 300) })

/** Each device in its /dev, with "yes" when a workspace may open it, else "no" and the group that may. */
const TRY = `for f in $(${FIND_DEVICES}); do if [ -r "$f" ] && [ -w "$f" ]; then echo "yes $f"; else echo "no $(stat -c %g "$f") $f"; fi; done`
/** What a toolkit gives besides, and nobody needs to compute: the screen of a card, and the rights to divide it. */
const SPARE = /^\/dev\/(?:dri\/card\d+|nvidia-caps\/.+)$/
const closedOf = (lines: readonly string[]) => lines.map((l) => /^no (\d+) (.+)$/.exec(l)).filter((m) => m !== null).map((m) => ({ group: m[1]!, path: m[2]! })).filter(({ path }) => !SPARE.test(path))

/** What Docker says is in the way: the cause stands in its last line, unless that only says how to get help. */
function reasonOf(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith("Run 'docker"))
  return (lines.at(-1) ?? '').replace(/^docker: (?:Error response from daemon: )?/, '')
}

export interface CardsOptions {
  exec: DockerExec
  settings: Pick<Settings, 'folder' | 'isolation' | 'graphics'>
  confinement: Confinement
  /** On everything that this program makes. */
  labels: Readonly<Record<string, string>>
  /** The image to try with; null: none is ready. */
  image(): string | null
  log: Log
  /** `check` only looks: what is missing the program fetches when it runs. */
  canFetch?: boolean
  /** Default: `nvidia-smi` of this machine. */
  nvidia?: () => Promise<Nvidia[]>
}

type Taken = Array<{ device: string; workspaceId: string; ref: string; isTaken: boolean }>

export class Cards {
  private cards: Card[] = []
  /** What was found out about a device with an image. A card that did not work is tried again each time. */
  private readonly good = new Map<string, readonly string[]>()
  /** The volume with the libraries. */
  private libraries: string | null = null
  private librariesProblem: string | null = null
  private fetching: Promise<void> | null = null
  private last: Promise<unknown> = Promise.resolve()
  /** Which card the container of an instance gets that is made now. */
  private readonly given = new Map<string, Card>()
  private triedWith: string | null = null

  constructor(private readonly o: CardsOptions) {}

  get all(): readonly Card[] {
    return this.cards
  }

  get facts(): MachineGraphicsCard[] {
    return this.cards.map(factOf)
  }

  /** Looks what is there now, and tries what is new. Once the image changed it is asked for again (`isStale`). */
  async look(opts: { wait?: boolean } = {}): Promise<void> {
    const image = this.o.image()
    const devices = await devicesOfDocker(this.o.exec)
    let nvidia = await (this.o.nvidia ?? nvidiaCardsHere)()
    if (nvidia.length === 0 && image) nvidia = await this.nvidiaInContainer(devices, image)
    const cards = cardsFrom(this.o.settings.graphics, devices, nvidia)
    for (const card of cards) {
      if (!card.device || !devices.includes(card.device)) continue
      const tried = await this.try(card.device, image)
      Object.assign(card, typeof tried === 'string' ? { problem: tried } : { problem: null, groups: tried })
    }
    if (image && this.o.settings.graphics.libraries && cards.some((c) => c.problem === null)) {
      this.fetching ??= this.fetchLibraries(image).finally(() => (this.fetching = null))
      // those that are here already take a moment
      await (opts.wait ? this.fetching : Promise.race([this.fetching, Bun.sleep(5_000)]))
      if (!this.libraries) for (const card of cards) card.problem ??= this.librariesProblem ?? 'Its libraries are being fetched.'
    }
    for (const card of cards) {
      const before = this.cards.find((c) => c.device === card.device)
      if (before?.problem !== card.problem) this.o.log.info(card.problem === null ? 'card.ready' : 'card.not_ready', { card: card.name, device: card.device ?? '', ...(card.problem && { reason: card.problem }) })
    }
    this.cards = cards
    this.triedWith = image
  }

  /** Something is known now that was not when they were looked at: another image, or the libraries that came. */
  get isStale(): boolean {
    return this.o.image() !== this.triedWith || (this.libraries !== null && this.cards.some((c) => c.problem === 'Its libraries are being fetched.'))
  }

  /** `nvidia-smi` in a container that has the cards, where this program is in a container itself and has none. */
  private async nvidiaInContainer(devices: readonly string[], image: string): Promise<Nvidia[]> {
    const all = devices.includes('nvidia.com/gpu=all') ? ['nvidia.com/gpu=all'] : cardsAmong(devices).filter((d) => d.startsWith('nvidia.com/'))
    if (all.length === 0) return []
    const r = await this.o.exec([...this.confined(), ...all.flatMap((d) => ['--device', d]), '--entrypoint', SMI[0]!, image, ...SMI.slice(1)], { timeoutMs: 60_000 })
    return r.code === 0 ? nvidiaCardsFrom(r.stdout) : []
  }

  private confined(): string[] {
    return ['run', '--rm', '--pull', 'never', '--network', 'none', '--memory', '512m', '--pids-limit', '256', ...this.o.confinement.dockerArgs]
  }

  /** What is in the way, or the groups that may open the card. */
  private async try(device: string, image: string | null): Promise<string | readonly string[]> {
    if (this.o.settings.isolation === 'microvm') return 'With "isolation": "microvm" a workspace gets no graphics card.'
    if (!image) return 'The image of the workspaces is not here yet.'
    const known = this.good.get(`${device} ${image}`)
    if (known) return known
    const ask = (groups: readonly string[]) => this.o.exec([...this.confined(), '--device', device, ...groups.flatMap((g) => ['--group-add', g]), '--entrypoint', 'sh', image, '-c', TRY], { timeoutMs: 120_000 })
    let r = await ask([])
    const lines = () => r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
    const groups = [...new Set(closedOf(lines()).map((c) => c.group).filter((g) => g !== '0'))]
    if (r.code === 0 && groups.length > 0) r = await ask(groups)
    if (r.code !== 0) return `A container with it does not start: ${reasonOf(r.stderr).slice(0, 200) || `exit ${r.code}`}`
    if (lines().length === 0) return 'A container with it has nothing of it in /dev.'
    const [closed] = closedOf(lines())
    if (closed) return `Only root of this machine may open ${closed.path}. Give it to a group, or to everybody.`
    if (!lines().some((l) => l.startsWith('yes '))) return 'A container with it has nothing of it that computes.'
    this.good.set(`${device} ${image}`, groups)
    return groups
  }

  // ---- the libraries ----

  private async fetchLibraries(runnerImage: string): Promise<void> {
    const { exec, log, settings } = this.o
    const { image, folder } = settings.graphics.libraries!
    const idOf = async () => (await exec(['image', 'inspect', '--format', '{{.Id}}', image], { timeoutMs: 30_000 })).stdout.trim()
    try {
      let id = await idOf()
      if (!id && this.o.canFetch !== false) {
        log.info('libraries.fetching', { image })
        await dockerCall(exec, ['pull', '--quiet', image], { timeoutMs: PULL_MS })
        id = await idOf()
      }
      const name = `nexgile-graphics-${createHash('sha256').update(`${id}\n${folder}`).digest('hex').slice(0, 24)}`
      const marks = join(settings.folder, 'graphics')
      const isWhole = join(marks, name)
      const isThere = (await exec(['volume', 'inspect', name], { timeoutMs: 30_000 })).code === 0
      if (this.o.canFetch === false) {
        if (!isThere || !existsSync(isWhole)) this.librariesProblem = 'Its libraries are not here yet: the program fetches them when it runs.'
        else this.libraries = name
        return
      }
      if (!isThere || !existsSync(isWhole)) {
        // whoever was stopped in the middle left a part of it
        await dockerCall(exec, ['volume', 'rm', '--force', name], { ok: ['not_found'] })
        const labels = Object.entries({ ...this.o.labels, [LIBRARIES_LABEL]: '1' }).flatMap(([k, v]) => ['--label', `${k}=${v}`])
        await dockerCall(exec, ['volume', 'create', ...labels, name])
        // Docker fills an empty volume with what the image has at that place as soon as a container is made. The container never starts, so the image needs no program
        const { stdout } = await dockerCall(exec, ['container', 'create', '--pull', 'never', '--network', 'none', ...labels, '--volume', `${name}:${folder}`, '--entrypoint', '/none', image], { timeoutMs: PULL_MS })
        await dockerCall(exec, ['container', 'rm', stdout.trim()])
        const look = await exec([...this.confined(), '--mount', `type=volume,source=${name},target=${LIBRARIES_FOLDER},readonly`, '--entrypoint', 'sh', runnerImage, '-c', `[ -n "$(ls -A ${LIBRARIES_FOLDER})" ]`], { timeoutMs: 60_000 })
        if (look.code !== 0) throw new Error(`the image ${image} has nothing in ${folder} that a workspace may read`)
        mkdirSync(marks, { recursive: true, mode: 0o700 })
        writeFileSync(isWhole, '')
        log.info('libraries.ready', { image, volume: name })
      }
      this.libraries = name
      this.librariesProblem = null
      await this.removeOldLibraries(name, marks)
    } catch (err) {
      this.libraries = null
      this.librariesProblem = `Its libraries ("graphics.libraries") are not here: ${err instanceof Error ? err.message.split('\n')[0]!.slice(0, 200) : 'they could not be fetched'}`
      log.warn('libraries.failed', { image, ...errorWords(err) })
    }
  }

  /** Those of another image, as soon as no workspace has them. */
  private async removeOldLibraries(but: string, marks: string): Promise<void> {
    const mine = Object.entries({ ...this.o.labels, [LIBRARIES_LABEL]: '1' }).flatMap(([k, v]) => ['--filter', `label=${k}=${v}`])
    const { stdout } = await dockerCall(this.o.exec, ['volume', 'ls', '--quiet', ...mine])
    for (const old of stdout.split('\n').map((l) => l.trim()).filter((name) => name && name !== but)) {
      if ((await this.o.exec(['volume', 'rm', old], { timeoutMs: 60_000 })).code === 0) rmSync(join(marks, old), { force: true })
    }
  }

  // ---- which workspace has which ----

  /** Every container on this Docker that has a card, also one of another program. One that ended has none, until it starts again. */
  private async inUse(): Promise<Taken> {
    const { stdout } = await dockerCall(this.o.exec, ['container', 'ls', '--all', '--filter', `label=${CARD_LABEL}`, '--format', `{{.Label "${CARD_LABEL}"}}\t{{.Label "nexgile.workspace"}}\t{{.Names}}\t{{.State}}`])
    return stdout
      .split('\n')
      .map((l) => l.trim().split('\t'))
      .filter((l) => l.length === 4)
      .map(([device, workspaceId, ref, state]) => ({ device: device!, workspaceId: workspaceId!, ref: ref!, isTaken: state !== 'exited' && state !== 'dead' }))
  }

  private oneByOne<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work, work)
    this.last = mine.catch(() => {})
    return mine
  }

  /** Makes the container of a workspace that needs a card, with one that no other has. Two at once never get the same. */
  async withCard<T>(spec: { resourceClass: string; workspaceId: string; runnerInstanceId: string }, make: () => Promise<T>): Promise<T> {
    if (spec.resourceClass !== 'gpu') return make()
    return this.oneByOne(async () => {
      const inUse = (await this.inUse()).filter((t) => t.isTaken && t.workspaceId !== spec.workspaceId)
      const card = this.cards.find((c) => c.problem === null && !inUse.some((t) => t.device === c.device))
      if (!card) throw new Refusal('refused', this.cards.some((c) => c.problem === null) ? 'every graphics card of this machine has a workspace' : 'this machine has no graphics card that is ready')
      this.given.set(spec.runnerInstanceId, card)
      try {
        return await make()
      } finally {
        this.given.delete(spec.runnerInstanceId)
      }
    })
  }

  /** Starts a container that is there. Its card may have gone to another workspace since it ended. */
  async startWithCard(ref: string, start: () => Promise<void>): Promise<void> {
    return this.oneByOne(async () => {
      const all = await this.inUse()
      const own = all.find((t) => t.ref === ref)
      if (own && all.some((t) => t.isTaken && t.device === own.device && t.workspaceId !== own.workspaceId)) throw new Refusal('refused', 'the graphics card of this workspace has another one now')
      return start()
    })
  }

  /** What Docker is told for the container of this instance. */
  beside(runnerInstanceId: string): string[] {
    const card = this.given.get(runnerInstanceId)
    if (!card?.device) return []
    return [
      '--device', card.device, '--label', `${CARD_LABEL}=${card.device}`, ...card.groups.flatMap((g) => ['--group-add', g]),
      ...(this.libraries ? ['--mount', `type=volume,source=${this.libraries},target=${LIBRARIES_FOLDER},readonly`] : []),
    ]
  }
}
