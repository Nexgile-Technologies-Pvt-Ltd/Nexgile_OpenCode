/**
 * The build of an environment (MCH-3, protocol/environment-build.ts) on the machine that the platform made for it. One
 * machine does one build and is thrown away; only the copy of its disk stays.
 *
 *   clone → read the descriptions → steps → check → put Git's own folder back → search for secrets → mark the disk
 *
 * - The descriptions come from the default branch, as the first sync of the checkouts cloned it. What needs the rights
 *   of an administrator, or a secret that is not marked for builds, ends the build before anything runs.
 * - A command gets the variables of the description and the secrets that it names, in the sandbox of every command. A
 *   feature (features.ts), which somebody else wrote, gets neither: only the variables of the features.
 * - What a build may change is the files of its repositories that Git does not keep, and the tools' folders of the home
 *   folder. Before the steps Git's own folder of each checkout is copied to where no command sees it, and it is put back
 *   afterwards: commits, stashes and settings of the steps go, the hooks that they installed stay. Then the files that
 *   Git keeps are as the commit has them.
 * - The disk is searched for every secret that a command could have had, the Git tokens too. One hit, or a search that
 *   does not end in its time, fails the build.
 */
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { delimiter, dirname, join, relative, sep } from 'node:path'
import {
  commandText,
  emptyDescription,
  ENVIRONMENT_FILE,
  ENVIRONMENT_LIMITS,
  folderInside,
  hasFeature,
  isDockerFeature,
  isEnvironmentFile,
  readEnvironment,
  readOrganisationEnvironment,
  sameRepository,
  type EnvironmentFiles,
  type EnvironmentServices,
  type EnvironmentStep,
  type FetchedFeature,
  type ReadEnvironment,
} from '@nexgile/shared/environments'
import { createSecretMask, secretForms, type SecretForm } from '@nexgile/shared/agent/secret-output'
import {
  ENVIRONMENT_BUILD_ENDED,
  ENVIRONMENT_BUILD_LIMITS as LIMITS,
  type EnvironmentBuildErrorCode,
  type EnvironmentBuildPackage,
  type EnvironmentBuildPhase,
  type EnvironmentBuildRequest,
  type EnvironmentBuildStatus,
  type EnvironmentBuildStep,
  SIDE_SERVICE_KINDS,
  SIDE_SERVICE_NAMES,
  SIDE_SERVICE_VERSIONS,
} from '@nexgile/shared/protocol'
import { getCommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { BuildLog, type Mask } from './build-log.ts'
import { FEATURE_MINUTES, FeatureError, fetchFeatures, installCommand, installWords, type WantedFeature } from './features.ts'
import { packagesOf } from './installed.ts'
import { writeMarker } from './marker.ts'
import { runCommand, type CommandOptions, type CommandRun, type RunningCommand } from './run-command.ts'
import { PATH_BEFORE_ENV } from './start.ts'
import { searchDiskFile, type SearchRequest, type SearchResult } from './secret-search.ts'
import { whyFailed } from './why-failed.ts'

/** A repository of the machine, as the checkouts know it (github/checkouts.ts). */
export interface BuildCheckout {
  id: string
  fullName: string
  path: string
  defaultBranch: string
  /** Why it could not be cloned or fetched. */
  error?: { code: string; message: string }
  /** There is no clone at all. */
  missing: boolean
}

export interface BuildHost {
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  /** Resolves when the first sync of the checkouts has ended, and the systems of the company's network are known that the repositories reach. */
  synced(): Promise<void>
  checkouts(): BuildCheckout[]
  /** The runner's own environment, which each command begins with. */
  env(): Record<string, string>
  /** The organisation's secrets that are marked "also for builds". */
  secrets(): Readonly<Record<string, string>>
  /** The Git tokens that the credential socket gives out now. */
  gitTokens(): string[]
  /** The share of the disk that is used, or null when it cannot be read. */
  diskUsed(): number | null
  /** MCH-5; none in a runner whose commands have no sandbox. */
  machine?: {
    /** Null once the steps can install Debian packages, else why they cannot. */
    whyNoPackages(): Promise<string | null>
    /** Null when the steps have Docker, else why they have none. */
    whyNoDocker(): string | null
    /** Ends Docker. The file of its disk, or null when no step used it. */
    endDocker(): Promise<string | null>
    /** The Debian packages beside those of the image. */
    debianPackages?(): Promise<Array<{ name: string; version: string; isAsked: boolean }>>
  }
  /** The databases beside the workspace (MCH-6); none in a runner whose commands have no sandbox. */
  services?: {
    /** Null once the organisation is known to have them, else why there are none. */
    whyNot(): Promise<string | null>
    /** They run, filled; throws with what went wrong. `say` gets what they print meanwhile. */
    have(wanted: EnvironmentServices, say: (line: string) => void, signal: AbortSignal): Promise<void>
    /** Ends them, with everything written. The folder of their files, which no command sees. */
    end(): Promise<string>
  }
  search?(request: SearchRequest): Promise<SearchResult>
  run?: typeof runCommand
  log?(event: 'environment.build', fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error'): void
  /** Tests make minutes shorter. */
  timeScale?: number
  now?(): Date
}

/** Above this share the disk counts as full, and the step that runs is stopped. */
const DISK_FULL_AT = 0.97
const SEARCH_MS = 15 * 60_000
const PACKAGES_MINUTES = 20
const SERVICES_MINUTES = 30
const FETCH_MINUTES = 10
/** Of what Git prints: enough for the paths of a repository with a million files. */
const GIT_CHARS = 100_000_000

class BuildError extends Error {
  constructor(readonly code: EnvironmentBuildErrorCode, message: string, readonly step?: number) {
    super(message)
  }
}
class Stopped extends Error {}

const few = (names: string[]): string => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`

interface Part {
  read: ReadEnvironment
  /** The checkout that its steps run in when they name no other. */
  checkout: BuildCheckout
  /** Its folder in that checkout. */
  folder: string
  /** The files by their path in the folder. */
  texts?: EnvironmentFiles
}

export class EnvironmentBuild {
  private phase: EnvironmentBuildPhase = 'cloning'
  private phaseFrom = performance.now()
  private readonly times: EnvironmentBuildStatus['times'] = {}
  private readonly steps: EnvironmentBuildStep[] = []
  private readonly plans: Array<{ step: EnvironmentStep; checkout: BuildCheckout; cwd: string; feature?: FetchedFeature; services?: EnvironmentServices }> = []
  /** In the order in which they are installed. */
  private features: FetchedFeature[] = []
  private isInstallingFeature = false
  private reading: EnvironmentBuildStatus['reading'] = null
  private commits: EnvironmentBuildStatus['commits'] = []
  private error: EnvironmentBuildStatus['error'] = null
  private bytes: number | null = null
  private packages: EnvironmentBuildPackage[] = []
  private readonly startedAt: Date
  private endedAt: Date | null = null
  private readonly log: BuildLog
  /** The values of the secrets that this build was given. */
  private given: Record<string, string> = {}
  private readonly tokens = new Set<string>()
  private kept: { count: number; forms: readonly SecretForm[]; mask: Mask } | null = null
  private readonly running = new Set<RunningCommand>()
  private stopAsked = false
  private diskFull = false
  /** Why this machine installs no packages, or null when it does. */
  private noPackages: string | null = 'This runner has no system packages.'
  private noDocker: string | null = 'This runner has no Docker.'
  private noServices: string | null = 'This runner has no databases.'
  private commandEnv: Record<string, string> = {}
  private featureEnv: Record<string, string> = {}
  private readonly ended: Promise<void>

  constructor(readonly request: EnvironmentBuildRequest, private readonly host: BuildHost) {
    this.startedAt = this.now()
    this.log = new BuildLog({ mask: () => this.mask(), forms: () => this.hidden().forms, now: () => this.now() })
    this.ended = this.run()
  }

  /** The secrets that the build's commands get from the runner: those that the description names, while its steps run. */
  secretEnv(): Record<string, string> {
    return (this.phase === 'steps' || this.phase === 'check') && !this.isInstallingFeature ? this.given : {}
  }

  get busy(): boolean {
    return !ENVIRONMENT_BUILD_ENDED.has(this.phase)
  }

  get good(): boolean {
    return this.phase === 'good'
  }

  status(after = 0): EnvironmentBuildStatus {
    const log = this.log.after(after)
    return {
      buildId: this.request.buildId,
      phase: this.phase,
      commits: this.commits,
      reading: this.reading,
      times: this.busy ? { ...this.times, [this.phase]: (this.times[this.phase] ?? 0) + Math.round(performance.now() - this.phaseFrom) } : { ...this.times },
      steps: this.steps.map((s) => ({ ...s })),
      error: this.error,
      bytes: this.bytes,
      startedAt: this.startedAt.toISOString(),
      endedAt: this.endedAt?.toISOString() ?? null,
      ...log,
      ...(this.good && !log.more ? { packages: this.packages } : {}),
    }
  }

  async stop(): Promise<void> {
    if (!this.busy) return
    this.stopAsked = true
    for (const one of this.running) one.stop()
    await this.ended
  }

  whenEnded(): Promise<void> {
    return this.ended
  }

  private now(): Date {
    return this.host.now?.() ?? new Date()
  }

  private get scale(): number {
    return this.host.timeScale ?? 1
  }

  private async run(): Promise<void> {
    let phase: EnvironmentBuildPhase = 'good'
    try {
      await this.build()
    } catch (error) {
      for (const step of this.steps) if (step.state === 'waiting') step.state = 'skipped'
      if (error instanceof Stopped) {
        phase = 'stopped'
        this.log.say('The build was stopped.')
      } else {
        phase = 'failed'
        this.error = error instanceof BuildError
          ? { code: error.code, message: error.message, ...(error.step === undefined ? {} : { step: error.step }) }
          : { code: 'internal', message: 'The build ended with an error of its own. Start it again; if it happens again, tell the support the number of the build.' }
        if (!(error instanceof BuildError)) this.host.log?.('environment.build', { result: 'error', build_id: this.request.buildId, reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
        this.log.say(this.error.message)
      }
    }
    // The secrets are not needed any more, except to keep them out of what is still asked for: the log is masked already
    this.endedAt = this.now()
    this.enter(phase)
    this.host.log?.('environment.build', { result: phase, build_id: this.request.buildId, number: this.request.number, seconds: Math.round((this.endedAt.getTime() - this.startedAt.getTime()) / 1000), ...(this.error ? { code: this.error.code } : {}) }, phase === 'failed' ? 'warn' : 'info')
  }

  private enter(phase: EnvironmentBuildPhase): void {
    if (phase === this.phase) return
    const now = performance.now()
    this.times[this.phase] = (this.times[this.phase] ?? 0) + Math.round(now - this.phaseFrom)
    this.phaseFrom = now
    this.phase = phase
  }

  private check(): void {
    if (this.stopAsked) throw new Stopped()
  }

  private async build(): Promise<void> {
    this.log.say(`Build no. ${this.request.number}: cloning ${this.request.repositories.map((r) => r.fullName).join(', ')}.`)
    await this.host.synced()
    this.check()
    const checkouts = this.request.repositories.map(({ id, fullName }) => {
      const found = this.host.checkouts().find((c) => c.id === id)
      if (!found) throw new BuildError('repository', `${fullName} is not connected any more, or the access to it was taken away.`)
      if (found.missing || found.error) throw new BuildError('repository', `${fullName} could not be cloned: ${found.error?.message ?? 'the clone did not end'}`)
      return found
    })
    this.noteTokens()
    for (const c of checkouts) {
      const commit = (await this.git(c.path, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
      this.commits.push({ repositoryId: c.id, branch: c.defaultBranch, commit })
      this.log.say(`${c.fullName}: ${c.defaultBranch} at ${commit.slice(0, 7)}`)
    }
    this.check()

    this.enter('reading')
    if (this.host.machine) {
      this.noPackages = await this.host.machine.whyNoPackages()
      this.noDocker = this.host.machine.whyNoDocker()
    }
    const parts = this.read(checkouts)
    await this.lookForServices(parts)
    try {
      this.takeSecrets(parts)
      await this.fetchFeatures(parts)
      this.plan(parts, checkouts)
    } finally {
      this.showTexts(parts)
    }

    const kept = await this.keepGit(checkouts)
    try {
      const deadline = performance.now() + LIMITS.minutes * 60_000 * this.scale
      this.enter('steps')
      for (const [i, step] of this.steps.entries()) {
        this.check()
        this.enter(step.kind === 'check' ? 'check' : 'steps')
        await this.step(i, deadline)
      }
      if (this.steps.length === 0) this.log.say('The description has no steps: the build holds the clones.')
    } finally {
      this.commandEnv = {}
      this.featureEnv = {}
    }
    this.check()

    this.enter('searching')
    this.noteTokens()
    await this.putGitBack(kept)
    rmSync(join(this.host.homeDir, '.npm', '_logs'), { recursive: true, force: true })
    rmSync(join(this.host.homeDir, '.cache', 'go-tmp'), { recursive: true, force: true })
    this.check()
    await this.searchForSecrets(checkouts)
    this.check()

    this.enter('sealing')
    await this.listPackages(checkouts)
    const { name, variables, pathBefore, pathAfter, ports } = this.merged(parts)
    writeMarker(this.host.dataDir, {
      buildId: this.request.buildId,
      number: this.request.number,
      ...(name ? { name } : {}),
      sealedAt: this.now().toISOString(),
      repositories: checkouts.map((c, i) => ({ id: c.id, fullName: c.fullName, path: c.path, branch: this.commits[i]!.branch, commit: this.commits[i]!.commit })),
      variables, pathBefore, pathAfter, ports,
    })
    this.log.say('The build is good. Its disk is copied now, and new workspaces start from the copy.')
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private read(checkouts: BuildCheckout[]): Part[] {
    const main = checkouts[0]!
    const parts: Part[] = []
    const { proposed } = this.request
    const own = (checkout: BuildCheckout, folder: string): void => {
      const at = join(checkout.path, folder)
      if (!isFolderIn(checkout.path, at)) throw new BuildError('description', `There is no folder "${folder}" in ${checkout.fullName}.`)
      const files: Record<string, string> = { ...environmentFiles(checkout.path, at) }
      if (proposed !== undefined) {
        // It counts in place of the repository's own, whichever of its two names that has
        delete files[OTHER_NAME]
        files[ENVIRONMENT_FILE] = proposed
      }
      parts.push({ read: readEnvironment(files, { path: at }), checkout, folder, texts: files })
    }
    if (this.request.description === undefined) own(main, this.request.folder)
    else {
      const read = readOrganisationEnvironment(this.request.description)
      if (!read.alone && read.problems.length === 0) for (const c of checkouts) own(c, '')
      parts.push({ read, checkout: main, folder: '' })
    }

    const all = this.merged(parts)
    const several = parts.length > 1
    const place = (part: Part, file: string) => (this.request.description !== undefined && part === parts.at(-1) ? 'the description' : `${several ? `${part.checkout.fullName}: ` : ''}${part.folder ? `${part.folder}/` : ''}${file}`)
    const problems = parts.flatMap((p) => p.read.problems.map((x) => ({ ...x, file: place(p, x.file) })))
    const { hasIt } = this
    const wanted = all.features.filter((f) => !hasIt(f.feature)).map((f) => f.feature.id)
    this.reading = {
      ...(all.name ? { name: all.name } : {}),
      files: parts.flatMap((p) => p.read.files.map((path) => ({ repository: p.checkout.fullName, path: p.folder ? `${p.folder}/${path}` : path, ...(proposed !== undefined && path === ENVIRONMENT_FILE ? { proposed: true as const } : {}) }))),
      notes: [
        ...parts.flatMap((p) => p.read.notes.map((x) => ({ ...x, file: place(p, x.file) }))),
        ...all.features.filter((f) => hasIt(f.feature)).map((f) => ({ file: '', field: `features.${f.feature.id}`, state: 'used' as const, code: 'there_already' as const })),
      ].slice(0, 200),
      problems: problems.slice(0, 50),
      packages: all.packages,
      features: all.features.map((f) => f.feature.id),
      variables: Object.keys(all.variables),
      secrets: all.secrets,
      ports: all.ports,
      rebuild: all.rebuild,
      watch: all.watch,
    }
    for (const f of this.reading.files) this.log.say(`Read ${several ? `${f.repository}: ` : ''}${f.path}`)
    if (this.reading.files.length === 0 && this.request.description === undefined) this.log.say(`There is no ${ENVIRONMENT_FILE} and no devcontainer.json: only the clone is kept.`)
    for (const n of this.reading.notes) if (n.state !== 'used') this.log.say(`Not used: ${n.field}${n.file ? ` (${n.file})` : ''}`)
    const first = problems[0]
    if (first) throw new BuildError('description', `${first.file}${first.line ? `, line ${first.line}` : ''}${first.field ? `, ${first.field}` : ''}: ${first.message}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`)
    const docker = this.noPackages ? undefined : wanted.find(isDockerFeature)
    if (docker) throw new BuildError('needs_admin', `${docker} cannot be installed: ${this.noDocker}`)
    if (this.noPackages && all.packages.length + wanted.length > 0) throw new BuildError('needs_admin', `${few([...all.packages, ...wanted])} cannot be installed: ${this.noPackages}`)
    return parts
  }

  /** An organisation without them builds as before: the description may be older than the day on which they were turned off. */
  private async lookForServices(parts: Part[]): Promise<void> {
    const { services } = this.merged(parts)
    if (!services) return
    this.noServices = await this.host.services?.whyNot() ?? (this.host.services ? null : this.noServices)
    if (this.noServices === null) return
    this.reading!.notes = this.reading!.notes.map((n) => (n.field === 'services' ? { ...n, state: 'not_used' as const, detail: this.noServices! } : n))
    this.log.say(`Not used: services. ${this.noServices}`)
  }

  /** Whether the image or the workspace has what the feature would install. */
  private readonly hasIt = (feature: WantedFeature['feature']): boolean => hasFeature(feature, this.noDocker === null)

  private async fetchFeatures(parts: Part[]): Promise<void> {
    const { features } = this.merged(parts)
    if (features.every((f) => this.hasIt(f.feature))) return
    const checkout = parts[0]!.checkout
    // Only the program that fetches gets the sign-in to a registry
    const env = { ...this.host.env(), ...(this.given.DOCKER_AUTH_CONFIG ? { DOCKER_AUTH_CONFIG: this.given.DOCKER_AUTH_CONFIG } : {}) }
    try {
      this.features = await fetchFeatures(features, {
        dataDir: this.host.dataDir,
        path: join(checkout.path, parts[0]!.folder),
        first: parts.flatMap((p) => p.read.description.featureOrder),
        hasIt: this.hasIt,
        say: (text) => this.log.say(text),
        run: async (argv) => {
          this.check()
          let output = ''
          const one = (this.host.run ?? runCommand)({ argv }, { cwd: checkout.path, env, writable: [], timeoutMs: FETCH_MINUTES * 60_000 * this.scale, onOutput: (chunk) => { output = (output + Buffer.from(chunk).toString('utf8')).slice(-2 * LIMITS.descriptionBytes) } })
          this.running.add(one)
          const { exitCode, problem } = await one.ended
          this.running.delete(one)
          this.check()
          return { exitCode, output: this.masked(problem ?? output) }
        },
      })
    } catch (error) {
      throw error instanceof FeatureError ? new BuildError(error.offline ? 'network' : 'description', error.message) : error
    }
    this.reading!.notes = [...this.reading!.notes, ...this.features.flatMap((f) => f.read.notes)].slice(0, 200)
    for (const f of this.features) for (const n of f.read.notes) this.log.say(`Not used: ${n.field}`)
  }

  /** What stands in the files that were read, for the page. The secrets that were given are known by now. */
  private showTexts(parts: Part[]): void {
    if (!this.reading) return
    const mask = this.mask()
    let left = LIMITS.descriptionBytes
    this.reading.files = this.reading.files.map((file) => {
      const part = parts.find((p) => p.checkout.fullName === file.repository && p.read.files.some((path) => (p.folder ? `${p.folder}/${path}` : path) === file.path))
      const text = mask(part?.texts?.[part.folder ? file.path.slice(part.folder.length + 1) : file.path] ?? '')
      if (!text || text.length > left) return file
      left -= text.length
      return { ...file, text }
    })
  }

  /** What is kept out of everything that is said, made anew when there is one more token: it is asked for with each line of a log. */
  private hidden(): { forms: readonly SecretForm[]; mask: Mask } {
    // Both only grow
    const count = Object.keys(this.given).length + this.tokens.size
    if (this.kept?.count !== count) {
      const secrets = { ...this.given, ...Object.fromEntries([...this.tokens].map((t, i) => [`Git token ${i + 1}`, t])) }
      this.kept = { count, forms: secretForms(secrets), mask: createSecretMask(secrets) ?? ((text) => text) }
    }
    return this.kept
  }

  private mask(): Mask {
    return this.hidden().mask
  }

  /**
   * What all descriptions say together: a later one wins where two name the same thing, and each wins over the features. On
   * the PATH a feature stands before those that were installed earlier, as in an image that is made of them.
   */
  private merged(parts: Part[]) {
    const all = parts.map((p) => p.read.description)
    const ofFeatures = this.features.map((f) => f.read.description)
    const unique = <T>(list: T[], key: (x: T) => unknown = (x) => x) => [...new Map(list.map((x) => [key(x), x])).values()]
    const services: EnvironmentServices = Object.assign({}, ...parts.map((p) => this.servicesOf(p)))
    return {
      ...(Object.keys(services).length > 0 ? { services } : {}),
      name: all.at(-1)?.name ?? all.find((d) => d.name)?.name,
      packages: unique(all.flatMap((d) => d.packages)),
      features: unique(
        parts.flatMap((p) => p.read.description.features.map((feature): WantedFeature => ({ feature, ...(feature.folder === undefined ? {} : { from: join(p.checkout.path, p.folder, feature.folder) }) }))),
        (f) => f.from ?? f.feature.id,
      ),
      variables: Object.assign({}, ...[...ofFeatures, ...all].map((d) => d.variables)) as Record<string, string>,
      pathBefore: unique([...all, ...ofFeatures.toReversed()].flatMap((d) => d.pathBefore)),
      pathAfter: unique([...ofFeatures, ...all].flatMap((d) => d.pathAfter)),
      secrets: unique(all.flatMap((d) => d.secrets)),
      ports: unique(all.flatMap((d) => d.ports), (p) => p.port),
      // When a build runs by itself is said by the environment's own description
      rebuild: all.at(-1)!.rebuild,
      watch: unique(all.flatMap((d) => d.watch)),
    }
  }

  /** What a repository says of a file that fills one begins in its described folder; the runner looks for it from the folder of the workspace. */
  private servicesOf({ read, checkout, folder, texts }: Part): EnvironmentServices {
    const { services = {} } = read.description
    if (!texts) return services
    const at = relative(this.host.workspaceRoot, join(checkout.path, folder)).split(sep).join('/')
    return Object.fromEntries(Object.entries(services).map(([kind, one]) => [kind, { ...one, ...(one.fill ? { fill: `${at}/${one.fill}` } : {}) }]))
  }

  private takeSecrets(parts: Part[]): void {
    const offered = this.host.secrets()
    for (const name of this.merged(parts).secrets) {
      const value = Object.hasOwn(offered, name) ? offered[name] : undefined
      if (!value) throw new BuildError('secret_missing', `The description asks for the secret ${name}. There is none of this name that is marked "also for builds".`)
      if (value.trim().length < LIMITS.secretChars) throw new BuildError('secret_too_short', `The secret ${name} has fewer than ${LIMITS.secretChars} characters, so nobody could tell whether it stayed on the disk of the build. Give builds a longer one.`)
      this.given[name] = value
    }
  }

  private plan(parts: Part[], checkouts: BuildCheckout[]): void {
    const all = this.merged(parts)
    const add = (kind: EnvironmentBuildStep['kind'], part: Part, step: EnvironmentStep, more: { feature?: FetchedFeature; services?: EnvironmentServices } = {}) => {
      const checkout = step.repository ? checkouts.find((c) => sameRepository(c.fullName, step.repository!)) : part.checkout
      if (!checkout) throw new BuildError('description', `The step "${step.label}" names ${step.repository}, which is not one of the repositories of this environment.`)
      const folder = [checkout === part.checkout ? part.folder : '', step.folder].filter(Boolean).join('/')
      this.plans.push({ step, checkout, cwd: join(checkout.path, folder), ...more })
      this.steps.push({ kind, label: this.masked(step.label), repository: checkout.fullName, folder, minutes: step.minutes, state: 'waiting' })
    }
    if (all.packages.length > 0) add('step', parts[0]!, { label: 'System packages', command: { argv: ['apt-get', 'install', '-y', ...all.packages] }, minutes: PACKAGES_MINUTES, folder: '' })
    // As the format has it: all are installed, then their commands run, then those of the repository
    for (const f of this.features) add('step', parts[0]!, { label: `Feature ${f.id}`, command: { argv: installCommand(f) }, minutes: FEATURE_MINUTES, folder: '' }, { feature: f })
    if (all.services && this.noServices === null) add('step', parts[0]!, { label: `Databases: ${servicesText(all.services)}`, command: { line: servicesText(all.services) }, minutes: SERVICES_MINUTES, folder: '' }, { services: all.services })
    for (const f of this.features) for (const step of f.read.description.steps) add('step', parts[0]!, step)
    for (const part of parts) for (const step of part.read.description.steps) add('step', part, step)
    for (const part of parts) if (part.read.description.check) add('check', part, part.read.description.check)

    const home = (folder: string) => (folder.startsWith('~/') ? join(this.host.homeDir, folder.slice(2)) : folder)
    const env = this.host.env()
    const withThe = (d: Pick<typeof all, 'variables' | 'pathBefore' | 'pathAfter'>) => ({
      ...env,
      // What tools ask to know that nobody sits in front of them
      CI: 'true',
      DEBIAN_FRONTEND: 'noninteractive',
      ...d.variables,
      PATH: [...d.pathBefore.map(home), ...(env.PATH ?? '').split(delimiter).filter(Boolean), ...d.pathAfter.map(home)].join(delimiter),
      // commands.sh puts folders of the image in front of that
      ...(d.pathBefore.length > 0 ? { [PATH_BEFORE_ENV]: d.pathBefore.map(home).join(delimiter) } : {}),
    })
    this.commandEnv = withThe(all)
    this.featureEnv = withThe(this.merged([{ ...parts[0]!, read: { ...parts[0]!.read, description: emptyDescription() } }]))
  }

  private masked(text: string): string {
    return createSecretMask(this.given)?.(text) ?? text
  }

  // ── Steps ───────────────────────────────────────────────────────────────────────────────────────────────────────

  private async step(index: number, deadline: number): Promise<void> {
    const shown = this.steps[index]!
    const { step, checkout, cwd, feature, services } = this.plans[index]!
    if (!isFolderIn(checkout.path, cwd)) {
      shown.state = 'failed'
      throw new BuildError(shown.kind === 'check' ? 'check_failed' : 'step_failed', `The step "${shown.label}" runs in the folder "${shown.folder}", which ${checkout.fullName} does not have.`, index)
    }
    const command = feature ? installWords(feature) : services ? shown.label : commandText(step.command)
    this.isInstallingFeature = feature !== undefined
    this.log.say(`${shown.kind === 'check' ? 'Check' : `Step ${index + 1}`}: ${shown.label === command ? command : `${shown.label}: ${command}`}${shown.folder ? ` (in ${shown.folder})` : ''}`, index)
    shown.state = 'running'
    const started = performance.now()
    const left = Math.max(1, deadline - started)
    const minutesMs = step.minutes * 60_000 * this.scale
    const output = this.log.output(index)
    const singles = 'together' in step.command ? step.command.together.map((c) => c.command) : [step.command]
    const writable = this.host.checkouts().map((c) => c.path)
    this.diskFull = false
    const runs = singles.map((single) => {
      const o = { cwd, env: feature ? this.featureEnv : this.commandEnv, writable, timeoutMs: Math.min(minutesMs, left), onOutput: (chunk: Uint8Array) => output.write(chunk) }
      const one = services ? haveServices(this.host.services!, services, o) : (this.host.run ?? runCommand)(single, o)
      this.running.add(one)
      return one
    })
    // One that fails takes the others along: what they do does not count any more
    for (const one of runs) {
      void one.ended.then((r) => {
        this.running.delete(one)
        if (r.exitCode !== 0) for (const other of runs) if (other !== one) other.stop()
      })
    }
    const watch = setInterval(() => {
      // One that is handed out while the step runs is searched for too
      this.noteTokens()
      if ((this.host.diskUsed() ?? 0) < DISK_FULL_AT) return
      this.diskFull = true
      for (const one of runs) one.stop()
    }, Math.max(50, 2_000 * this.scale))
    if (this.stopAsked) for (const one of runs) one.stop()
    let results: CommandRun[]
    try {
      results = await Promise.all(runs.map((r) => r.ended))
    } finally {
      clearInterval(watch)
    }
    output.end()
    const last = output.last()
    shown.ms = Math.round(performance.now() - started)
    // The first that failed by itself, not one that was stopped because of it
    const failed = results.find((r) => r.exitCode !== 0 && !r.stopped) ?? results.find((r) => r.exitCode !== 0)
    const seconds = shown.ms / 1000
    const duration = seconds < 90 ? `${seconds.toFixed(1)} s` : `${Math.round(seconds / 60)} min`
    if (this.stopAsked) {
      shown.state = 'failed'
      throw new Stopped()
    }
    if (this.diskFull) {
      shown.state = 'failed'
      throw new BuildError('disk_full', `The step "${shown.label}" filled the disk of the build and was stopped. Choose a larger machine for this environment, or let the step write less.`, index)
    }
    if (!failed) {
      shown.state = 'done'
      shown.exitCode = 0
      this.log.say(`Done in ${duration}.`, index)
      return
    }
    shown.state = failed.timedOut ? 'timeout' : 'failed'
    if (failed.exitCode !== null) shown.exitCode = failed.exitCode
    if (services && !failed.timedOut) throw new BuildError('step_failed', this.masked(last).slice(0, 500), index)
    if (failed.problem) throw new BuildError('internal', `The step "${shown.label}" could not be started: ${this.masked(failed.problem).slice(0, 300)}`, index)
    if (failed.timedOut && left < minutesMs) throw new BuildError('build_timeout', `The build did not end within ${LIMITS.minutes} minutes and was stopped at "${shown.label}".`, index)
    const why = whyFailed({ label: shown.label, command, kind: shown.kind, exitCode: failed.exitCode, timedOut: failed.timedOut, minutes: step.minutes, output: this.masked(output.text()), last: this.masked(last), hasPackages: this.noPackages === null })
    throw new BuildError(why.code, why.message, index)
  }

  // ── Git's own folders ───────────────────────────────────────────────────────────────────────────────────────────

  private async keepGit(checkouts: BuildCheckout[]): Promise<Array<{ checkout: BuildCheckout; copy: string }>> {
    const dir = join(this.host.configDir, 'environment-git')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const kept = []
    for (const [i, checkout] of checkouts.entries()) {
      const copy = join(dir, String(i))
      await cp(join(checkout.path, '.git'), copy, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
      kept.push({ checkout, copy })
    }
    return kept
  }

  private async putGitBack(kept: Array<{ checkout: BuildCheckout; copy: string }>): Promise<void> {
    for (const [i, { checkout, copy }] of kept.entries()) {
      const git = join(checkout.path, '.git')
      const built = `${copy}-built`
      await rm(built, { recursive: true, force: true })
      // Whatever a step made of it, a file or a link too: it is moved away as it is
      if (lstatSync(git, { throwIfNoEntry: false })) renameSync(git, built)
      renameSync(copy, git)
      await this.keepHooks(built, git)
      await rm(built, { recursive: true, force: true })
      await this.git(checkout.path, ['-c', 'core.hooksPath=/dev/null', 'reset', '--hard', '--quiet', this.commits[i]!.commit])
      const more = (await this.git(checkout.path, ['status', '--porcelain', '--untracked-files=normal'])).split('\n').filter(Boolean)
      if (more.length > 0) this.log.say(`${checkout.fullName}: the steps made ${more.length} ${more.length === 1 ? 'file or folder' : 'files or folders'} that .gitignore does not name; every new workspace shows them as changes: ${more.slice(0, 5).map((l) => l.slice(3)).join(', ')}${more.length > 5 ? ' …' : ''}`)
    }
  }

  /** The hooks that a step installed (husky, pre-commit, lefthook): they are part of what a team's setup does. */
  private async keepHooks(built: string, git: string): Promise<void> {
    if (!lstatSync(built, { throwIfNoEntry: false })?.isDirectory()) return
    const from = join(built, 'hooks')
    if (lstatSync(from, { throwIfNoEntry: false })?.isDirectory()) {
      for (const name of readdirSync(from)) {
        const stat = lstatSync(join(from, name))
        if (name.endsWith('.sample') || !stat.isFile() || stat.size > 256 * 1024) continue
        mkdirSync(join(git, 'hooks'), { recursive: true })
        writeFileSync(join(git, 'hooks', name), readFileSync(join(from, name)))
        chmodSync(join(git, 'hooks', name), 0o755)
      }
    }
    if (!lstatSync(join(built, 'config'), { throwIfNoEntry: false })?.isFile()) return
    const path = (await this.git(dirname(git), ['config', '--file', join(built, 'config'), '--no-includes', '--get', 'core.hooksPath'], true)).trim()
    // Only a folder of the repository itself
    if (path && folderInside(path)) await this.git(dirname(git), ['config', '--local', 'core.hooksPath', path])
  }

  /** Runs Git as the runner does for its checkouts. `may`: an exit code that is not 0 is an empty answer. */
  private git(cwd: string, args: string[], may = false): Promise<string> {
    return new Promise((done, fail) => {
      const child = spawn('git', ['-C', cwd, ...args], { env: { ...this.host.env(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      child.stdout.on('data', (c: Buffer) => { if (out.length < GIT_CHARS) out += c.toString('utf8') })
      child.stderr.on('data', (c: Buffer) => { err = (err + c.toString('utf8')).slice(-2_000) })
      child.on('error', fail)
      child.on('close', (code) => (code === 0 || may ? done(code === 0 ? out : '') : fail(new Error(`git ${args[0]} ended with ${code}: ${this.masked(err).slice(0, 300)}`))))
    })
  }

  // ── What it holds ───────────────────────────────────────────────────────────────────────────────────────────────

  private async listPackages(checkouts: BuildCheckout[]): Promise<void> {
    try {
      const lists = []
      for (const c of checkouts) lists.push({ path: c.path, files: (await this.git(c.path, ['ls-files', '-z'])).split('\0') })
      this.packages = await packagesOf(lists, (await this.host.machine?.debianPackages?.()) ?? [])
      if (this.packages.length > 0) this.log.say(`It has ${this.packages.length} packages, as the lock files name them.`)
    } catch (error) {
      // Only the comparison of two versions misses them
      this.host.log?.('environment.build', { result: 'packages_error', build_id: this.request.buildId, reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'warn')
    }
  }

  // ── Secrets ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A command can ask Git's helper for the token of its repository, so those count as secrets of the build too. */
  private noteTokens(): void {
    for (const token of this.host.gitTokens()) if (token.length >= LIMITS.secretChars) this.tokens.add(token)
  }

  private async searchForSecrets(checkouts: BuildCheckout[]): Promise<void> {
    this.log.say('Looking whether a secret stayed on the disk.')
    const secrets = [...Object.entries(this.given).map(([name, value]) => ({ name, value })), ...[...this.tokens].map((value) => ({ name: 'the Git token', value }))]
    const skip = [
      this.host.configDir,
      join(this.host.dataDir, '.lease'),
      join(this.host.dataDir, 'lost+found'),
      // Put back from before the first step
      ...checkouts.flatMap((c) => ['objects', 'modules'].map((d) => join(c.path, '.git', d))),
    ]
    const docker = await this.host.machine?.endDocker() ?? null
    const databases = await this.host.services?.end()
    const search = this.host.search ?? ((r: SearchRequest) => searchInSandbox(this.host, r, databases))
    let result: SearchResult
    try {
      result = await search({ root: this.host.dataDir, skip, secrets, deadlineMs: SEARCH_MS * this.scale })
    } catch (error) {
      this.host.log?.('environment.build', { result: 'search_error', build_id: this.request.buildId, reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
      throw new BuildError('search_failed', 'The search for secrets on the disk did not end well, so this build is not used.')
    }
    this.bytes = result.usedBytes + (docker ? statSync(docker).blocks * 512 : 0)
    if (result.unopened.length > 0) this.log.say(`Could not be opened, so not looked into: ${result.unopened.slice(0, 5).join(', ')}${result.unopened.length > 5 ? ' …' : ''}`)
    if (result.hits.length > 0) {
      for (const h of result.hits) this.log.say(`${h.secret} is in ${h.path} (${h.form})`)
      const h = result.hits[0]!
      throw new BuildError('secret_on_disk', `${h.secret === 'the Git token' ? 'The token for Git' : `The secret ${h.secret}`} stayed on the disk: ${h.path}${result.hits.length > 1 ? ` and ${result.hits.length - 1} more ${result.hits.length === 2 ? 'place' : 'places'}` : ''}. Everyone who opens a workspace would get it, so this build is not used. Let the step delete the file, or keep the secret in a variable.`)
    }
    if (!result.complete) throw new BuildError('search_failed', 'The disk is too large to search for secrets in the time that a build has, so this build is not used.')
    if (docker) await this.searchDocker(docker, secrets)
    this.log.say(`No secret in ${result.files} files (${Math.round(result.bytes / 1024 / 1024)} MB looked at in ${(result.ms / 1000).toFixed(1)} s).`)
  }

  /** No command sees Docker's disk (sandbox-launcher.ts), so the process above cannot look into it. */
  private async searchDocker(file: string, secrets: SearchRequest['secrets']): Promise<void> {
    let hit
    try {
      hit = await searchDiskFile(file, secrets, SEARCH_MS * this.scale)
    } catch (error) {
      this.host.log?.('environment.build', { result: 'search_error', build_id: this.request.buildId, reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
      throw new BuildError('search_failed', 'The search for secrets on the disk of Docker did not end well, so this build is not used.')
    }
    if (!hit) return
    this.log.say(`${hit.secret} is on the disk of Docker (${hit.form})`)
    throw new BuildError('secret_on_disk', `${hit.secret === 'the Git token' ? 'The token for Git' : `The secret ${hit.secret}`} stayed on the disk of Docker, in an image, a container or a volume. Everyone who opens a workspace would get it, so this build is not used. Give it to "docker build" with --secret, not with --build-arg, and do not write it into a container.`)
  }
}

/** `PostgreSQL 16, Redis 7` */
const servicesText = (services: EnvironmentServices): string => SIDE_SERVICE_KINDS.flatMap((kind) => (services[kind] ? [`${SIDE_SERVICE_NAMES[kind]} ${services[kind].version ?? SIDE_SERVICE_VERSIONS[kind].usual}`] : [])).join(', ')

/** The databases start and are filled as a command of the build runs: with its time, its output, and an end when somebody stops the build. */
function haveServices(host: NonNullable<BuildHost['services']>, wanted: EnvironmentServices, o: Pick<CommandOptions, 'timeoutMs' | 'onOutput'>): RunningCommand {
  const work = new AbortController()
  const state = { timedOut: false, stopped: false }
  const say = (text: string) => o.onOutput(Buffer.from(`${text}\n`))
  const timer = setTimeout(() => {
    state.timedOut = true
    work.abort(new Error('It took too long.'))
  }, o.timeoutMs)
  return {
    ended: host.have(wanted, say, work.signal).then(
      () => ({ exitCode: 0, ...state }),
      (error: unknown) => {
        say(error instanceof Error ? error.message : String(error))
        return { exitCode: 1, ...state }
      },
    ).finally(() => clearTimeout(timer)),
    stop() {
      state.stopped = true
      work.abort(new Error('The build was stopped.'))
    },
  }
}

/** The search as a process of its own, in the sandbox of a command, without a network. `readable`: a folder that commands do not see. */
async function searchInSandbox(host: BuildHost, request: SearchRequest, readable?: string): Promise<SearchResult> {
  const worker = join(import.meta.dir, 'search-worker.ts')
  const launcher = getCommandLauncher()
  const env = host.env()
  const plan = launcher
    ? await launcher({ command: process.execPath, args: [worker], cwd: host.workspaceRoot, env, purpose: 'other', network: 'blocked', ...(readable ? { readable: [readable] } : {}) })
    : { file: process.execPath, args: [worker], env }
  return await new Promise<SearchResult>((done, fail) => {
    const child = spawn(plan.file, plan.args, { cwd: host.workspaceRoot, env: plan.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    const out: Buffer[] = []
    let err = ''
    // The search ends by itself in its time; this is for one that hangs in a single file
    const timer = setTimeout(() => {
      try { process.kill(-child.pid!, 'SIGKILL') } catch { /* it ended */ }
    }, request.deadlineMs + 60_000)
    child.stdout.on('data', (c: Buffer) => { out.push(c) })
    child.stderr.on('data', (c: Buffer) => { err = (err + c.toString('utf8')).slice(-2_000) })
    child.on('error', fail)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) return fail(new Error(`the search ended with ${code}: ${err.slice(-300)}`))
      try {
        done(JSON.parse(Buffer.concat(out).toString('utf8')) as SearchResult)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
  })
}

/** Whether `path` is a folder of the checkout, also when links lead there. */
function isFolderIn(checkout: string, path: string): boolean {
  try {
    const root = realpathSync(checkout)
    const real = realpathSync(path)
    return (real === root || real.startsWith(`${root}${sep}`)) && lstatSync(real).isDirectory()
  } catch {
    return false
  }
}

/** Our own file under the other name that YAML files have. */
const OTHER_NAME = '.nexgile/environment.yml'

/** The files of a folder that describe an environment. A link counts only when it stays in the checkout. */
function environmentFiles(checkout: string, folder: string): EnvironmentFiles {
  const files: Record<string, string> = {}
  const take = (rel: string) => {
    if (!isEnvironmentFile(rel)) return
    try {
      const real = realpathSync(join(folder, rel))
      if (!real.startsWith(`${realpathSync(checkout)}${sep}`) || !lstatSync(real).isFile()) return
      // One that is too large is read to where the reader says so
      files[rel] = readFileSync(real, 'utf8').slice(0, ENVIRONMENT_LIMITS.fileBytes + 1)
    } catch {
      // not there
    }
  }
  take(ENVIRONMENT_FILE)
  take(OTHER_NAME)
  take('.devcontainer.json')
  take('.devcontainer-lock.json')
  const dir = join(folder, '.devcontainer')
  for (const at of ['.devcontainer', ...(existsSync(dir) ? safeList(dir) : []).map((name) => `.devcontainer/${name}`)]) {
    take(`${at}/devcontainer.json`)
    take(`${at}/devcontainer-lock.json`)
  }
  return files
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir).slice(0, 200)
  } catch {
    return []
  }
}
