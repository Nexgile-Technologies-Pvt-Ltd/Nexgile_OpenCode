/**
 * MCH-9 (#2334): `nexgile-machine`, the program that a company runs on a machine of its own, so that workspaces of its organisation run there. It opens one
 * connection to Nexgile from inside; nothing calls it, and it opens no port to the network. docs/cloud/own-machines.md is the guide for administrators.
 *
 *     nexgile-machine pair <key>   makes this machine one of the organisation that made the key, and starts it as a service
 *     nexgile-machine run          works until it is stopped (what the service does); not paired yet, it waits for that
 *     nexgile-machine check        looks at the settings, at Docker and at the way to Nexgile, and says what is wrong
 *     nexgile-machine status       what the one that runs does now
 *     nexgile-machine update       takes a new version now, without waiting for its time
 *     nexgile-machine remove       takes every workspace, disk and file of it off this machine
 *     nexgile-machine health       whether one runs here, for the health check of a container
 *     nexgile-machine version
 *
 * `--settings <path>` and `--folder <path>` name other places than those of each system (./native/system.ts).
 *
 * On Windows and macOS (MCH-11, ./native/) there is no container: each workspace is a program of an account of its own, and `nexgile-machine keep <folder>`, which only
 * this program starts, watches one of them.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { MACHINE_KEY, type MachineGraphicsCard, type MachineSelf } from '@nexgile/platform-client/schemas/own-machines'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import service from '../linux/nexgile-machine.service' with { type: 'text' }
import { dockerCall } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { groupOfKvm, NoKvm } from '../../platform-api/src/modules/runners/providers/docker-kvm.ts'
import { confinementOf, loadAppArmor, tryOut } from './confinement.ts'
import { ask, askOrWaits, type Status } from './control.ts'
import { machineDocker } from './docker.ts'
import { OUTSIDE } from './egress.ts'
import { diskOf, dockerInfo, type DockerInfo } from './facts.ts'
import { Cards, cardsAtFirst, factOf } from './graphics.ts'
import { mayKeep, newKey, readIdentity, writeIdentity } from './identity.ts'
import { Images } from './images.ts'
import { defaultName } from './line.ts'
import { consoleLog, errorWords } from './log.ts'
import { MACHINE_LABEL } from './machine.ts'
import { Programs, thisProgram } from './programs.ts'
import { saysWord } from './question.ts'
import { FOLDER, folderOf, Problem, readSettings, SETTINGS_FILE, takeProxy, type CompanyProxy, type Settings } from './settings.ts'
import { ENDS_WITH_INPUT, HOPELESS, supervise } from './supervisor.ts'
import { VERSION } from './version.ts'
import { newestRelease, NoWay, pairWith, Refused } from './way.ts'
import { factsOf, selfOf } from './linux.ts'
import { ACCOUNT } from './native/account.ts'
import { stopKeeper } from './native/keeper.ts'
import { accountFor, closeFolder, keepHere, mustBeOurs, nativeFacts, removeNative } from './native/native.ts'
import { installService, INSTALLED, logOf, removeService } from './native/service.ts'
import { foldersIn, systemHere, type NativeSystem } from './native/system.ts'
import { namedProxy, NOT_PAIRED, untilPaired, wayOf, work } from './worker.ts'

/** Where a new machine connects when its command names no other address. */
export const DEFAULT_SERVER = 'https://app.nexgileaidynamics.com'

/** What a person at the console reads. The program has no other language: it is for administrators, as its guide is. */
const say = (text: string) => process.stdout.write(`${text}\n`)
const good = (text: string) => say(`✓ ${text}`)
const bad = (text: string) => say(`✗ ${text}`)

const HELP = `Nexgile Machine ${VERSION}

  nexgile-machine pair <key>   pair this machine with the key from the page "Your own machines", and start it
      --server <address>       Nexgile, as you open it (${DEFAULT_SERVER})
      --name <name>            how the page calls this machine (its host name)
      --label <label>          what it is good for; may be given more than once
      --no-service             only pair: something else starts "nexgile-machine run"${systemHere() === 'linux' ? '' : '\n      --yes                    workspaces run here without a container, and I know what that means'}
  nexgile-machine check        look at the settings, ${systemHere() === 'linux' ? 'Docker' : 'this machine'} and the way to Nexgile
  nexgile-machine status       what it does now
  nexgile-machine update       take a new version now
  nexgile-machine remove       take every workspace, disk and file off this machine
  nexgile-machine run          work until it is stopped
  nexgile-machine version

  --settings <path>            ${SETTINGS_FILE}
  --folder <path>              ${FOLDER}`

const VALUES = ['settings', 'folder', 'server', 'name', 'label'] as const
const SWITCHES = ['no-service', 'yes'] as const
interface Command {
  words: string[]
  values: Partial<Record<(typeof VALUES)[number], string[]>>
  switches: Set<(typeof SWITCHES)[number]>
}

export function commandOf(args: readonly string[]): Command {
  const command: Command = { words: [], values: {}, switches: new Set() }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (!arg.startsWith('--')) {
      command.words.push(arg)
      continue
    }
    const [, name = '', given] = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg) ?? []
    if ((SWITCHES as readonly string[]).includes(name) && given === undefined) command.switches.add(name as (typeof SWITCHES)[number])
    else if ((VALUES as readonly string[]).includes(name)) {
      const value = given ?? args[++i]
      if (value === undefined) throw new Problem(`${arg} needs a value.`)
      ;(command.values[name as (typeof VALUES)[number]] ??= []).push(value)
    } else throw new Problem(`${arg.split('=')[0]} is not an option of this program.`)
  }
  return command
}

const gib = (mib: number): string => `${Math.round(mib / 1024)} GB`
const cardWords = ({ name, memoryMiB }: MachineGraphicsCard): string => `${name}${memoryMiB > 0 ? ` with ${gib(memoryMiB)}` : ''}`
const disk = (g: number): string => (g >= 1000 ? `${(g / 1024).toFixed(1).replace(/\.0$/, '')} TB` : `${g} GB`)

// ---- pair ----

/** Makes the file with the settings when there is none, from what the command says. */
function settingsFor({ values }: Command, file: string, folder: string): Settings {
  const server = values.server?.at(-1)
  if (!existsSync(file)) {
    const name = values.name?.at(-1)
    mkdirSync(dirname(file), { recursive: true, mode: 0o755 })
    writeFileSync(file, `${JSON.stringify({ server: server ?? DEFAULT_SERVER, ...(name && { name }), ...(values.label && { labels: values.label }) }, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    try {
      return readSettings(file, folder)
    } catch (err) {
      // what is wrong is in the command, not in a file that a person wrote
      rmSync(file)
      throw err
    }
  }
  const settings = readSettings(file, folder)
  if (server !== undefined && URL.parse(server)?.origin !== settings.server) throw new Problem(`${file} names ${settings.server}, and the command another address. Change the file first.`)
  if (values.name || values.label) throw new Problem(`There is ${file} already. Change the name and the labels there.`)
  return settings
}

const PROGRAM = '/usr/local/bin/nexgile-machine'
const UNIT = '/etc/systemd/system/nexgile-machine.service'

/** False: this machine starts its services in another way, or the program runs from its source code. */
function canBeService(settings: Settings): boolean {
  if (settings.system !== 'linux') return thisProgram().length === 1 && settings.file === SETTINGS_FILE && settings.folder === folderOf(SETTINGS_FILE)
  return thisProgram().length === 1 && process.getuid?.() === 0 && existsSync('/run/systemd/system') && settings.file === SETTINGS_FILE && settings.folder === FOLDER
}

async function startService(): Promise<void> {
  const [own] = thisProgram()
  if (own !== PROGRAM) {
    // beside it first: the one that is there may run
    copyFileSync(own!, `${PROGRAM}.new`)
    renameSync(`${PROGRAM}.new`, PROGRAM)
  }
  if (!existsSync(UNIT)) writeFileSync(UNIT, service, { mode: 0o644 })
  for (const args of [['daemon-reload'], ['enable', 'nexgile-machine'], ['restart', 'nexgile-machine']]) {
    const r = Bun.spawnSync(['systemctl', ...args], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
    if (r.exitCode !== 0) throw new Problem(`systemctl ${args.join(' ')} failed: ${r.stderr.toString().trim().slice(0, 300)}`)
  }
}

async function linuxSelf(settings: Settings): Promise<MachineSelf> {
  const docker = await dockerInfo(machineDocker)
  const cards = (await cardsAtFirst(machineDocker, settings.graphics)).map(factOf)
  return selfOf(settings, docker, factsOf(docker, existsSync(settings.folder) ? settings.folder : '/', settings.limits, cards))
}

/** What nobody should find out later, and everything that the service needs. Null: the person does not want it. */
async function nativeSelf(settings: Settings, system: NativeSystem, { switches }: Command): Promise<MachineSelf | null> {
  const account = await accountFor(settings, system)
  say(`Workspaces run on this ${system === 'macos' ? 'Mac' : 'Windows'} without a container, as programs of the account "${account.name}", which has no rights of an administrator.`)
  say('They cannot read the files of other people, and reach the network only as your organisation allows.')
  if (system === 'macos') say('For that this Mac opens no shared folder of another computer any more, for nobody here, but those at the addresses of "network.macos" in the settings.')
  if (system === 'windows') say('For that Windows opens no shared folder and no printer of another computer any more, for nobody here, but those at the addresses of "network.windows" in the settings.')
  say('But workspaces here are not held apart from each other, and a program in one can use the processors, the memory and the disk of the whole machine.')
  say('So use a machine that has no other task, and give it only to people whom you trust.')
  if (!switches.has('yes') && !(await saysWord('yes'))) return null
  await closeFolder(settings.folder, system)
  if (!(await account.isThere())) await account.ready()
  return nativeFacts(settings, system)
}

async function pair(command: Command, file: string, folder: string): Promise<number> {
  // people copy more than the key, and write it small
  const key = command.words.slice(1).join('').toUpperCase().replace(/[\s"'`]/g, '')
  if (!MACHINE_KEY.test(key)) throw new Problem('The key looks like NXM-7F2K-9QWD-3MXA-V8TR. An owner or admin makes one on the page "Your own machines" of the organisation\'s settings.')
  const settings = settingsFor(command, file, folder)
  const proxy = takeProxy(settings)
  if (settings.system !== 'linux') mustBeOurs(folder)
  const self = settings.system === 'linux' ? await linuxSelf(settings) : await nativeSelf(settings, settings.system, command)
  if (!self) return 1
  const { facts } = self
  const cards = facts.graphicsCards
  good(`${facts.processors} processors, ${gib(facts.memoryMiB)}, ${disk(facts.diskGiB)}${cards.length > 0 ? `, ${cards.length} graphics card${cards.length > 1 ? 's' : ''}` : ''}${facts.tools?.length ? `, ${facts.tools.join(', ')}` : ''}`)
  const way = wayOf(settings, proxy)
  mayKeep(folder)
  const { publicKey, privateKey } = newKey()
  const there = await askOrWaits(folder, 'status')
  const paired = await pairWith(way, { key, publicKey, name: settings.name ?? defaultName(), machine: self })
  writeIdentity(folder, { machineId: paired.machineId, server: settings.server, name: paired.name, organisation: paired.organisation, certificate: { ...paired.certificate, privateKey }, before: null, next: null })
  good(`Paired with ${paired.organisation} as "${paired.name}"${way.proxy ? `, through ${namedProxy(way.proxy)}` : ''}`)
  // one that waited for this sees it by itself
  if (there && there !== 'not_paired') await ask(folder, 'again')
  if (!there) {
    if (command.switches.has('no-service') || !canBeService(settings)) {
      say('Start it with: nexgile-machine run')
      return 0
    }
    await (settings.system === 'linux' ? startService() : installService(settings.system, thisProgram()[0]!, folder))
  }
  let last: Status | null = null
  const works = () => last?.isConnected && last.machineId === paired.machineId
  for (const until = performance.now() + 60_000; performance.now() < until && !works(); await Bun.sleep(300)) last = await ask(folder, 'status').catch(() => null)
  if (!last || !works()) {
    const log = settings.system === 'linux' ? 'journalctl -u nexgile-machine' : logOf(settings.system, folder)
    bad(`${there ? 'The program that runs here' : 'The service was started and'} has no connection yet. Look with: nexgile-machine status${there ? '' : `, and: ${log}`}`)
    return 1
  }
  good(`Connected outwards${last.proxy ? ` through ${last.proxy}` : ''}`)
  say(last.image ? 'Waiting for work.' : `It fetches the ${settings.system === 'linux' ? 'image' : 'programs'} of the workspaces now, and takes work after that. See how far it is with: nexgile-machine status`)
  return 0
}

// ---- check and status ----

type Look = <T>(what: () => Promise<T> | T, words: (value: T) => string) => Promise<T | null>

async function checkDocker(settings: Settings, look: Look): Promise<void> {
  const docker = await look(async (): Promise<DockerInfo> => {
    const info = await dockerInfo(machineDocker)
    if (info.oddUsers) throw new Problem(`Docker runs in the mode "${info.oddUsers}", in which the disks of workspaces cannot be mounted.`)
    if (!info.hasSeccomp) throw new Problem('Docker or the kernel of this machine has no seccomp, without which a workspace is not confined.')
    return info
  }, (d) => `Docker ${d.version} on ${d.system}, ${d.processors} processors, ${gib(d.memoryMiB)}${d.hasAppArmor ? ', with AppArmor' : ''}`)
  if (docker) {
    await look(() => {
      const { totalGiB, freeGiB } = diskOf([docker.folder, settings.folder])
      if (freeGiB < 40) throw new Problem(`Only ${freeGiB} GB of the disk with ${docker.folder} are free. The image of the workspaces alone needs about 20 GB while it is renewed.`)
      return { totalGiB, freeGiB }
    }, (d) => `${disk(d.freeGiB)} of ${disk(d.totalGiB)} are free`)
    const confinement = confinementOf(settings)
    await loadAppArmor(settings, docker)
    const images = new Images({ folder: settings.folder, exec: machineDocker, way: { server: settings.server, proxy: null, ca: null }, architecture: docker.architecture, own: settings.image, tryOut: (image) => tryOut(machineDocker, image, confinement, docker, settings.folder), log: { info() {}, warn() {} } }, new Programs(settings.folder).read().version)
    await look(async () => (await images.look(), images.current), (image) => (image ? `A workspace's sandbox starts${settings.isolation === 'microvm' ? ', in a virtual machine of its own' : ''}` : 'The image of the workspaces is not here yet: the program fetches it when it runs'))
    const cards = new Cards({ exec: machineDocker, settings, confinement, labels: {}, image: () => images.current, log: { info() {}, warn() {} }, canFetch: false })
    await cards.look()
    for (const card of cards.all) {
      await look(() => {
        if (card.problem !== null) throw new Problem(`${cardWords(card)}: ${card.problem}`)
      }, () => `${cardWords(card)} works in a container`)
    }
    if (settings.phones) {
      await look(() => {
        try {
          return groupOfKvm()
        } catch (err) {
          throw new Problem(`Phones ("phones" in the settings): ${err instanceof NoKvm ? err.message : 'the virtualisation of the processor cannot be read.'}`)
        }
      }, () => 'Workspaces from the size "large" on may use the virtualisation of the processor, for phones')
    }
  }
}

async function checkNative(settings: Settings, system: NativeSystem, look: Look): Promise<void> {
  const self = await look(() => nativeFacts(settings, system), ({ systemVersion, facts }) => `${systemVersion}, ${facts.processors} processors, ${gib(facts.memoryMiB)}${facts.tools?.length ? `, ${facts.tools.join(', ')}` : ''}`)
  if (!self) return
  await look(() => {
    const { totalGiB, freeGiB } = diskOf([settings.folder, system === 'windows' ? 'C:\\' : '/'])
    if (freeGiB < 40) throw new Problem(`Only ${freeGiB} GB of the disk are free. The programs of the workspaces need about 5 GB while they are renewed, and each workspace its own.`)
    return { totalGiB, freeGiB }
  }, (d) => `${disk(d.freeGiB)} of ${disk(d.totalGiB)} are free`)
  const account = await look(async () => {
    const own = await accountFor(settings, system)
    if (!(await own.isThere())) throw new Problem(`There is no account "${own.name}" yet. Pairing makes it: nexgile-machine pair <key>`)
    return own
  }, (own) => `The account "${own.name}" is there, and is no administrator`)
  if (!account) return
  await look(async () => {
    if (!(await account.isSignedIn())) throw new Problem(`Nobody is signed in as "${account.name}", so the Screen panel and programs with a window do not work. The guide says how to change that; everything else works.`)
  }, () => `"${account.name}" is signed in, so workspaces can show their screen`)
}

async function check(settings: Settings, proxy: CompanyProxy | null): Promise<number> {
  let wrong = 0
  const look: Look = async (what, words) => {
    try {
      const value = await what()
      good(words(value))
      return value
    } catch (err) {
      wrong++
      bad(err instanceof Problem || err instanceof NoWay || err instanceof Refused ? err.message : `${err instanceof Error ? err.name : 'error'}: ${err instanceof Error ? err.message.split('\n')[0] : ''}`)
      return null
    }
  }
  good(`${settings.file} can be read`)
  if (settings.system === 'linux') await checkDocker(settings, look)
  else await checkNative(settings, settings.system, look)
  const way = await look(() => wayOf(settings, proxy), (w) => `The way to ${settings.server} is ${w.proxy ? `through ${namedProxy(w.proxy)}` : 'direct'}${w.ca ? ', with your own certificates' : ''}`)
  if (way) {
    await look(async () => {
      try {
        return await newestRelease(way)
      } catch (err) {
        // it answered, in its own words
        if (err instanceof Refused) return null
        throw err
      }
    }, () => `Nexgile answers at ${settings.server}`)
  }
  await look(() => {
    const identity = readIdentity(settings.folder)
    if (!identity) throw new Problem('This machine is not paired yet: nexgile-machine pair <key>')
    if (Date.parse(identity.certificate.expiresAt) < Date.now()) throw new Problem('The certificate of this machine ended while it was away. Make a key for it on the page "Your own machines", and pair it again: it keeps its name and its workspaces.')
    return identity
  }, (i) => `Paired with ${i.organisation} as "${i.name}"`)
  return wrong === 0 ? 0 : 1
}

/** What the platform's refusals mean for the administrator of a machine. */
const REFUSED: Record<string, string> = {
  machine_removed: 'This machine was removed from the organisation. Pair it again with a new key, or take everything off it: nexgile-machine remove',
  certificate_unknown: 'Nexgile does not know the certificate of this machine. Pair it again with a new key.',
  signature_invalid: 'Nexgile has another address than the one in the settings of this machine, or the file with its key is not its own. Write the address of today as "server" into the settings, and start it again.',
  certificate_ended: 'The certificate of this machine ended. Make a key for it on the page "Your own machines", and pair it again: it keeps its name and its workspaces.',
  another_copy: 'Another program with the same certificate is connected, for instance on a copy of this machine\'s disk. Each machine needs a key of its own.',
  feature_disabled: 'Machines of your own are switched off for your organisation.',
  too_new: 'This program is newer than Nexgile there. Use the one that the page "Your own machines" gives you.',
}

const UPDATE_WORDS: Record<string, string> = { signature: 'its signature is not one that this machine trusts', not_started: 'it did not start', not_connected: 'it found no way to Nexgile', no_space: 'the disk is full', fetch_failed: 'it could not be fetched' }

const PARTS = systemHere() === 'linux' ? 'image' : 'programs'

export function statusLines(s: Status): string[] {
  const { update } = s
  const at = update.at ? new Date(update.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''
  const why = update.problem ? ` (${UPDATE_WORDS[update.problem] ?? update.problem})` : ''
  return [
    `"${s.name}" of ${s.organisation}, version ${s.version}`,
    s.isConnected ? `✓ Connected to ${s.server}${s.proxy ? ` through ${s.proxy}` : ''}` : `✗ No connection to ${s.server}${s.proxy ? ` through ${s.proxy}` : ''}. ${s.refusal ? (REFUSED[s.refusal] ?? s.refusal) : 'It tries again every second or two.'}`,
    ...(s.clockMs !== null && Math.abs(s.clockMs) > 30_000 ? [`✗ The clock of this machine is ${Math.round(Math.abs(s.clockMs) / 1000)} seconds ${s.clockMs > 0 ? 'fast' : 'slow'}. Beyond a minute it gets no new workspace.`] : []),
    s.image ? `✓ The ${PARTS} of the workspaces ${PARTS === 'image' ? 'is' : 'are'} ready` : `✗ The ${PARTS} of the workspaces ${PARTS === 'image' ? 'is' : 'are'} not ready yet${s.imageProblem ? `: ${s.imageProblem}` : ''}`,
    `${s.runners} workspace${s.runners === 1 ? '' : 's'} on it${s.isPaused ? ', and it is paused: no new one comes' : ''}. Processors ${s.load.processors} %, memory ${s.load.memory} %, disk ${s.load.disk} % (${s.load.diskFreeGiB} GB free)`,
    ...s.cards.map((c) => (c.problem === null ? `✓ ${cardWords(c)}` : `✗ ${cardWords(c)}: ${c.problem}`)),
    { current: 'It is up to date.', off: `It does not update itself${update.version ? `. Version ${update.version} is there: nexgile-machine update` : '.'}`, waiting: `Version ${update.version} waits until ${at}${why}.`, updating: `Version ${update.version} is being made ready.`, went_back: `✗ ${update.version ? `Version ${update.version}` : 'A new version'} was not taken${why}. This one goes on.` }[update.state],
  ]
}

async function status(folder: string): Promise<number> {
  const s = await askOrWaits(folder, 'status')
  if (s === 'not_paired') {
    bad(NOT_PAIRED)
    return 1
  }
  if (!s) {
    bad(`No nexgile-machine runs here with ${folder}.`)
    return 1
  }
  for (const line of statusLines(s)) say(line)
  return s.isConnected && s.image ? 0 : 1
}

async function update(folder: string): Promise<number> {
  const before = await ask(folder, 'status')
  if (!before) {
    bad('No nexgile-machine runs here. A new version is taken by the one that runs.')
    return 1
  }
  say('It looks for a new version, and fetches it when there is one. That can take some minutes.')
  // when it takes the new version it ends, and with it this request
  let after = await ask(folder, 'update', 6 * 3_600_000)
  for (const until = performance.now() + 60_000; !after && performance.now() < until; await Bun.sleep(300)) after = await ask(folder, 'status')
  if (!after) {
    bad('It did not come back within a minute. Look with: nexgile-machine status')
    return 1
  }
  for (const line of statusLines(after)) say(line)
  return after.update.state === 'went_back' ? 1 : 0
}

// ---- remove ----

async function remove({ switches }: Command, folder: string): Promise<number> {
  const system = systemHere()
  if (system !== 'linux') return removeWithoutDocker(system, switches.has('yes'), folder)
  if (await askOrWaits(folder, 'status')) throw new Problem('It runs. Stop it first: systemctl disable --now nexgile-machine')
  const list = async (args: string[]) => (await dockerCall(machineDocker, args)).stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  const mine = `label=${MACHINE_LABEL}`
  const [containers, volumes, networks] = [await list(['ps', '--all', '--quiet', '--filter', mine]), await list(['volume', 'ls', '--quiet', '--filter', mine]), await list(['network', 'ls', '--filter', mine, '--format', '{{.Name}}'])]
  say(`This takes ${volumes.length} disk${volumes.length === 1 ? '' : 's'} of workspaces with everything on them, the snapshots, the images and ${folder} off this machine.`)
  say('What was not pushed to your Git server is lost. Remove the machine on the page "Your own machines", too.')
  if (!switches.has('yes') && !(await saysWord('remove'))) return 1
  if (containers.length > 0) await dockerCall(machineDocker, ['rm', '--force', ...containers], { ok: ['not_found'], timeoutMs: 300_000 })
  for (const network of networks.filter((n) => n !== OUTSIDE)) await dockerCall(machineDocker, ['network', 'rm', network], { ok: ['not_found'] })
  if (networks.includes(OUTSIDE)) await dockerCall(machineDocker, ['network', 'rm', OUTSIDE], { ok: ['not_found'] })
  for (const volume of volumes) await dockerCall(machineDocker, ['volume', 'rm', volume], { ok: ['not_found'] })
  const images = await list(['image', 'ls', '--quiet', '--no-trunc', 'nexgile-machine/runner'])
  if (images.length > 0) await machineDocker(['image', 'rm', '--force', ...new Set(images)])
  rmSync(folder, { recursive: true, force: true })
  good('Everything is gone.')
  say(`What is left: ${[dirname(SETTINGS_FILE), UNIT, PROGRAM].filter((path) => existsSync(path)).join(', ') || 'nothing'}`)
  return 0
}

/** MCH-11: the service, the workspaces, their disks, the account and everything of this program's folder. */
async function removeWithoutDocker(system: NativeSystem, isSure: boolean, folder: string): Promise<number> {
  await accountFor({ folder }, system)
  const at = foldersIn(folder)
  const namesIn = (path: string) => (existsSync(path) ? readdirSync(path) : [])
  const disks = namesIn(at.disks).filter((name) => !name.endsWith('.new')).length
  say(`This stops the service, and takes ${disks} disk${disks === 1 ? '' : 's'} of workspaces with everything on them, the snapshots, the account "${ACCOUNT[system]}" with its home folder, and ${folder} off this machine.`)
  say('What was not pushed to your Git server is lost. Remove the machine on the page "Your own machines", too.')
  if (!isSure && !(await saysWord('remove'))) return 1
  await removeService(system)
  if (await askOrWaits(folder, 'status')) throw new Problem('The service is gone, and another nexgile-machine still runs with this folder. Stop it first.')
  for (const name of namesIn(at.runners)) await stopKeeper(join(at.runners, name), 5)
  let later: string | null = null
  const left = await removeNative({ folder }, system).then((said) => void (later = said), (err: unknown) => (err instanceof Error ? err.message : String(err)))
  // also when something of the account stayed: what the workspaces wrote goes
  await removeFolder(folder, 20_000)
  if (left !== undefined) {
    bad(left)
    return 1
  }
  if (later !== null) say(`Something still holds the home folder of the account, so it goes when this Windows starts again: ${later}`)
  good('Everything is gone.')
  say(`What is left: ${[dirname(SETTINGS_FILE), INSTALLED[system].program].filter((path) => existsSync(path)).join(', ') || 'nothing'}`)
  return 0
}

// ----

/** Calls `stop` when whoever started this program closes its input: on Windows nothing else asks a program to end. */
function endWithInput(stop: () => void): void {
  if (process.env[ENDS_WITH_INPUT] !== '1') return
  delete process.env[ENDS_WITH_INPUT]
  process.stdin.on('end', stop).on('close', stop).on('error', stop).resume()
}

export async function main(args: readonly string[]): Promise<number> {
  try {
    const command = commandOf(args)
    const [name] = command.words
    if (name === 'version') return (say(VERSION), 0)
    const file = resolve(command.values.settings?.at(-1) ?? SETTINGS_FILE)
    const given = command.values.folder?.at(-1)
    const folder = given === undefined ? folderOf(file) : resolve(given)
    switch (name) {
      case 'pair':
        return await pair(command, file, folder)
      case 'status':
        return await status(folder)
      case 'health':
        return (await ask(folder, 'status', 5_000)) ? 0 : 1
      case 'update':
        return await update(folder)
      case 'remove':
        return await remove(command, folder)
      case 'check': {
        const settings = readSettings(file, folder)
        return await check(settings, takeProxy(settings))
      }
      case 'keep':
        return await keepHere(command.words[1]!)
      case 'run':
      case 'work': {
        const over = new AbortController()
        // Bun's types of `process` name one event of its own and hide the signals behind it
        const signals: NodeJS.EventEmitter = process
        for (const signal of ['SIGTERM', 'SIGINT']) signals.on(signal, () => over.abort())
        endWithInput(() => over.abort())
        if (name === 'run') {
          await untilPaired(folder, over.signal, consoleLog)
          return await supervise({ programs: new Programs(folder), log: consoleLog, signal: over.signal, args: ['--settings', file, '--folder', folder] })
        }
        const settings = readSettings(file, folder)
        return await work(settings, takeProxy(settings), over.signal, consoleLog)
      }
      default:
        say(HELP)
        return name === undefined || name === 'help' ? 0 : 2
    }
  } catch (err) {
    if (args.includes('run') || args.includes('work')) consoleLog.warn('program.cannot_work', errorWords(err))
    else if (err instanceof Refused) bad(err.field === 'key' ? `${err.message} Make a new one on the page "Your own machines".` : err.message)
    else if (err instanceof Problem || err instanceof NoWay) bad(err.message)
    else bad(err instanceof Error ? `${err.name}: ${err.message.split('\n')[0]}` : 'It failed.')
    return err instanceof Problem ? HOPELESS : 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
