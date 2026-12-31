import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Recording } from '@nexgile/agent-spec/recording'
import type { Call, Command, Result, Surroundings } from '../command.ts'
import { hasCode } from '../dev/boxes.ts'
import { hold } from '../dev/lock.ts'
import { deleteDatabase, serverOf, useDocker, useServer, type Database } from '../dev/database.ts'
import { Desk } from '../dev/desk.ts'
import { Deployer, NotDeployed, readSource, type Source } from '../dev/deploy.ts'
import { openDocker } from '../dev/docker.ts'
import { inTheirFile, LAUNCH_OPTIONS, launchOf, type Launch } from '../dev/launch.ts'
import { LocalServers } from '../dev/local-servers.ts'
import { signIn, type Person } from '../dev/people.ts'
import { hasPlace, openPlace, PLACES, type Place } from '../dev/place.ts'
import { portFor, type Running } from '../dev/program.ts'
import { placeOfRecording, readRecording, Recorder, settingsToRecord } from '../dev/recording.ts'
import { Replay, settingsOfReplay } from '../dev/replay.ts'
import { Runs, startWith, testsOfWorkflows, type Waiting } from '../dev/runs.ts'
import { DEV_FILE, modelRoles, MODEL_OPTIONS, ownModel, PEOPLE, PLAYED, readDevFile, runtimeSettings, topicRoles, type DevFile } from '../dev/settings.ts'
import { innerNameIn, TAPE, Traces } from '../dev/traces.ts'
import { watchFolder } from '../dev/watch.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { countFindings, sayFinding, sayHidden, type Finding } from '../findings.ts'
import { openPackage, shown } from '../folder.ts'
import { count } from '../text.ts'
import { writeWhole } from '../whole-file.ts'

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export const dev: Command = {
  name: 'dev',
  summary: 'Run the package of a folder on this machine, and again after each change',
  words: '[folder]',
  options: {
    ...LAUNCH_OPTIONS,
    port: { value: '<number>', says: 'Where the Runtime answers on this machine. Without it: 4170, or the next one that is free.' },
    run: { value: '<test>', says: 'Start a run with the input of this test of a workflow, and again after each change.' },
    record: { value: '<file>', says: 'Write the runs into this file, with everything that models, business systems and people answered.' },
    replay: { value: '<file>', says: 'Start the runs of such a file again: without a key, without the business systems, and without cost.' },
    forget: { says: 'Delete the runs, the database and the keys that "dev" keeps for this folder, and end.' },
  },
  more: `It starts the same Runtime as in production, in a mode for development: only this machine reaches it, and every run is a test. The link
that it prints opens the Console, as one of three made-up people. Whoever starts a run cannot approve what it does: another one does.

A saved file is checked and in use for the next run. With an error in the package, new runs stay with the last good state.
What happens in the runs stands here too. Type "run <test>" to start one, and answer here what waits for a person.
Runs and answers are still there at the next start. They are in a database, and in .nexgile/dev, which is no part of the package.
Scripts of the package run in a sealed box. Docker on this machine is enough for that, or "boxes" in .nexgile-dev.yaml names a service.

With --replay, a colleague sees the same runs. Each one is compared with what it did when it was recorded, also after a change of the package.
A recording holds true data of the business systems: look through it before you give it to somebody.`,
  examples: [
    { line: 'ANTHROPIC_API_KEY=... nexgile-agents dev', says: 'Runs the package in this folder, with a small model of Anthropic.' },
    { line: 'nexgile-agents dev refund --model qwen3 --model-service http://127.0.0.1:11434/v1', says: 'With a model on this machine, without a key and without cost.' },
    { line: 'nexgile-agents dev --run broken-lamp', says: 'Starts a run with the input of tests/broken-lamp.yaml at once, and after each saved file.' },
    { line: 'nexgile-agents dev --run broken-lamp --record ../lamp.recording.json', says: 'Writes what happens into a file. A colleague sees it with --replay ../lamp.recording.json.' },
    { line: 'nexgile-agents dev --database MY_POSTGRES', says: 'Without Docker: MY_POSTGRES has the address of a PostgreSQL 16 on this machine.' },
  ],
  exits: {
    0: 'You ended it with Ctrl+C, and everything is stopped. Or --forget has deleted what was kept.',
    1: `The database or the Runtime does not start, or ended by itself, or the settings have a mistake at the start. The message says what to do.`,
    2: 'Wrong use, or there is no package in the folder.',
  },
  async run(call, around) {
    const { folder: given, files, project } = await openPackage(call.words[0], around)
    if (!project && !files.has('agent-package.yaml')) throw wrongUse(`There is no package in ${shown(given, around.cwd)}: it has no agent-package.yaml. "nexgile-agents init" makes one.`)
    const recorded = modeOf(call, given, around)
    if (call.switches.has('forget') && !PLACES.some((name) => hasPlace(given, name))) return { exit: EXIT.ok, json: { folder: shown(given, around.cwd) }, notes: ['There is nothing to delete: "dev" has kept nothing for this folder.'] }
    const stop = around.untilStopped()
    const place = await openPlace(given, around, recorded?.kind === 'replay' ? 'replay' : 'dev')
    const letGo = await hold(place.keys.id, around.windows)
    if (letGo === null) throw problem('runs_already', `"dev" works in ${shown(given, around.cwd)} already, in another window. End it there with Ctrl+C.`)
    try {
      if (call.switches.has('forget')) return await forget(call, place, around)
      return await new Development(call, given, place, around, stop, recorded).run()
    } finally {
      letGo()
    }
  },
}

async function forget({ options }: Call, place: Place, around: Surroundings): Promise<Result> {
  const server = serverOf(options.database, around)
  if (around.ask) {
    const answer = await around.ask('Delete them? Type yes: ', [`The runs, the database and the keys of ${shown(place.folder, around.cwd)}`])
    if (answer.trim().toLowerCase() !== 'yes') throw problem('not_wanted', 'Nothing was deleted.')
  }
  const docker = server === null ? await openDocker(place.keys.id, around.env, () => {}, around.untilStopped()) : null
  for (const name of PLACES) {
    if (!hasPlace(place.folder, name)) continue
    const one = await openPlace(place.folder, around, name)
    await deleteDatabase(one, server, docker)
    rmSync(one.root, { recursive: true, force: true })
  }
  return { exit: EXIT.ok, json: { folder: shown(place.folder, around.cwd) }, notes: ['Deleted. The next "nexgile-agents dev" begins anew.'] }
}

/** What `--record` and `--replay` want. */
type Recorded = { kind: 'record'; path: string; name: string; isThere: boolean } | { kind: 'replay'; name: string; recording: Recording }

function modeOf({ options, switches }: Call, folder: string, around: Surroundings): Recorded | null {
  const { record, replay } = options
  if (record === undefined && replay === undefined) return null
  if (record !== undefined && replay !== undefined) throw wrongUse('--record writes a file and --replay reads one. Take one of the two.')
  if (switches.has('forget')) throw wrongUse(`--forget only deletes. It does not go together with --${record === undefined ? 'replay' : 'record'}.`)
  if (record !== undefined) return { kind: 'record', ...placeOfRecording(record, folder, around) }
  const other = ['settings', 'run', ...Object.keys(MODEL_OPTIONS)].find((name) => options[name] !== undefined)
  if (other !== undefined) throw wrongUse(`--${other} does not go together with --replay: which runs there are, and every answer in them, comes from the recording.`)
  return { kind: 'replay', name: shown(resolve(around.cwd, replay!), around.cwd), recording: readRecording(replay!, around) }
}

/** One use of the command, from its start to Ctrl+C. */
class Development {
  private readonly tell: (line: string) => void
  /** What has to end, in the order in which it began. */
  private readonly ends: Array<() => void | Promise<void>> = []
  private readonly settingsPath: string
  /** Roles of models that a state of the package needed. One that it needs no more stays: nobody restarts for that. */
  private readonly roles = new Set<string>()
  private port = 0
  private active: string | null = null
  /** The files of the active release. */
  private inUse: Source | null = null
  /** The test whose input the last run had. */
  private test: string | undefined
  private takesFiles = false
  private wasReady = false
  private changes = 0
  private recorder: Recorder | null = null
  private replay: Replay | null = null
  /** Something in the background went wrong for good. */
  private readonly trouble = Promise.withResolvers<never>()

  constructor(
    private readonly call: Call,
    private readonly folder: string,
    private readonly place: Place,
    private readonly around: Surroundings,
    private readonly stop: AbortSignal,
    private readonly recorded: Recorded | null,
  ) {
    this.trouble.promise.catch(() => {})
    this.tell = around.tell ?? (() => {})
    this.settingsPath = call.options.settings === undefined ? join(folder, DEV_FILE) : resolve(around.cwd, call.options.settings)
  }

  async run(): Promise<Result> {
    try {
      const result = await this.work()
      if (result) return result
    } catch (err) {
      // whatever fails after Ctrl+C fails because of it
      if (!this.stop.aborted) throw err
    } finally {
      if (this.wasReady) this.tell('Stopping ...')
      for (const end of this.ends.reverse()) await end()
    }
    return { exit: EXIT.ok, json: { folder: shown(this.folder, this.around.cwd), address: this.address, changes: this.changes }, notes: [`Everything is stopped. ${this.replay ? 'The next replay begins anew.' : 'The next "nexgile-agents dev" goes on with these runs.'}`] }
  }

  private get address(): string {
    return `http://127.0.0.1:${this.port}`
  }

  /** Returns when it was stopped, or with what is wrong at the start. */
  private async work(): Promise<Result | null> {
    const { call, around, place, stop } = this
    // before the first look at the files, so that no change is lost
    const watching = watchFolder(this.folder, [this.settingsPath], stop)
    this.ends.push(() => watching.close())
    let source = await readSource(this.folder, around)
    let file = this.readSettings(source, null)
    if (file.findings.length > 0) return { exit: EXIT.problem, json: {}, findings: file.findings }
    const { recorded } = this
    const model = recorded?.kind === 'replay' ? null : ownModel(call, around)
    const launch = launchOf(call, place, around)
    const { program, server } = launch
    this.port = await portFor(call.options.port, place.state.port)
    const servers = new LocalServers(place, around, this.tell)
    this.ends.push(() => servers.close())
    await servers.open(file)

    let database: Database | null = null
    const settingsWith = (of: DevFile) => {
      for (const role of source.package ? [...modelRoles(source.package), ...topicRoles(source.package)] : []) this.roles.add(role)
      return runtimeSettings(place, of, { port: this.port, database: database ?? { ownerUrl: 'postgres://not-yet', programUrl: 'postgres://not-yet' }, model, roles: this.roles.size === 0 && model ? ['main'] : [...this.roles], around, recording: recorded && (recorded.kind === 'record' ? 'record' : 'play'), servers, boxes: launch.boxes?.link ?? null, seen: program.seen })
    }
    /** What the Runtime does not take, as findings in the file. */
    const wrongIn = async (of: DevFile): Promise<Finding[]> => {
      const missing = servers.wrongIn(of)
      if (missing.length > 0) return missing
      const { text, env } = settingsWith(of)
      return inTheirFile(await program.check(text, env), of)
    }
    await launch.findDocker(this.tell, stop, needsBoxes(file, source))
    const { docker } = launch
    if (recorded?.kind === 'replay') await this.beginAnew(recorded.recording, () => deleteDatabase(place, server, docker))
    // both take a second or more
    const [begun, wrong, boxed] = await Promise.allSettled([server === null ? useDocker(docker!, place, around.env, pause, stop) : useServer(server, place), wrongIn(file), launch.boxes && this.startBoxes(launch)])
    if (begun.status === 'fulfilled') {
      database = begun.value
      this.ends.push(() => begun.value.stop())
    }
    if (wrong.status === 'rejected') throw wrong.reason
    if (wrong.value.length > 0) return { exit: EXIT.problem, json: {}, findings: wrong.value }
    if (begun.status === 'rejected') throw begun.reason
    if (boxed.status === 'rejected') throw boxed.reason
    await servers.use(file)

    let running: Running | null = null
    let settings = settingsWith(file)
    this.ends.push(async () => running?.stop())
    const start = async (): Promise<void> => {
      for (;;) {
        try {
          running = await program.start(settings.text, settings.env, this.address, stop)
          this.takesFiles = settings.takesFiles
          return
        } catch (err) {
          // another folder took it in the same moment
          if (!(err instanceof CommandError && err.code === 'port_taken') || call.options.port !== undefined) throw err
          this.port = await portFor(undefined, undefined)
          settings = settingsWith(file)
        }
      }
    }
    await start()
    this.wasReady = true
    place.keep({ ...place.state, port: this.port })
    this.tell(`Database: ${begun.value.says}`)
    this.tell(`Runtime: ${this.address}, ${program.says}. Its log is ${place.show('runtime.log')}`)
    if (model) this.tell(`Model: ${model.says}`)
    if (launch.boxes) this.tell(`Sealed boxes for scripts: ${launch.boxes.says}`)
    if (recorded?.kind === 'replay') this.tell(`Models and business systems: ${recorded.name}, ${count(recorded.recording.runs.length, 'run')} of ${recorded.recording.package.name} ${recorded.recording.package.version}`)

    const [developer, ...others] = await Promise.all(PEOPLE.map((email) => signIn(this.address, place.keys.development, email, around.env)))
    const people = [developer!, ...others] as const
    const deployer = new Deployer(place, people, file.name, recorded?.kind === 'replay')
    const waiting = new Map<string, Waiting>()
    if (recorded?.kind === 'replay') this.replay = new Replay({ recording: recorded.recording, place, people, waiting, tell: this.tell, onLeft: () => desk.look() })
    const traces = recorded?.kind === 'record' ? this.record(recorded, people, () => file) : null
    const { replay } = this
    const runs = new Runs(developer!, this.tell, waiting, () => (replay ?? desk).look(), (replay ?? traces)?.hear)
    const desk: Desk = new Desk({ people, waiting: replay?.left ?? waiting, around, tell: this.tell, start: (test) => this.startRun(developer!, test) })
    await servers.ready(stop)
    await allowCode(developer!, settings.hasBoxes)
    await this.bring(deployer, source, null)
    await runs.begin()
    if (!running!.hasConsole) this.tell('The Console is not built. Run "bun run build" in apps/agent-console of the repository, and start again. Everything else works without it.')
    this.tell(`Open ${this.address}/sign-in/development?key=${place.keys.development}`)
    this.tell('A saved file is in use for the next run. Ctrl+C ends everything.')
    const over = new AbortController()
    this.ends.push(() => over.abort())
    const following = runs.follow(AbortSignal.any([stop, over.signal])).then(() => 0)
    if (around.listen) this.ends.push(desk.open(around.listen))
    await this.runAgain(developer!, source)

    while (!stop.aborted) {
      const since = await Promise.race([watching.next(), begun.value.gone, running!.gone, following, this.trouble.promise])
      if (stop.aborted) break
      if (typeof since === 'string') throw problem('ended', since)
      const next = await this.again(source, file)
      if (next === null) continue
      const isOther = next.source.state !== source.state
      ;({ source, file } = next)
      await servers.open(file)
      if (launch.boxes === null && needsBoxes(file, source)) await this.takeBoxes(launch)
      const wanted = settingsWith(file)
      const isOtherText = wanted.text !== settings.text
      if (isOtherText || servers.areOther(file)) {
        const problems = [...file.findings, ...(file.findings.length === 0 ? await wrongIn(file) : [])]
        if (problems.length > 0) {
          this.tellFindings(problems, 'The Runtime goes on with the settings of before')
          if (!isOther) continue
        } else {
          await servers.use(file)
          if (isOtherText) {
            settings = wanted
            this.tell('The settings are others now. The Runtime starts again ...')
            await running!.stop()
            await start()
            await allowCode(developer!, settings.hasBoxes)
            this.tell(`The Runtime is back, after ${seconds(since)}.`)
          }
          await servers.ready(stop)
        }
      }
      // what could not be active before may be so with other settings
      await this.bring(deployer, source, since)
      await this.runAgain(developer!, source)
    }
    return null
  }

  private async startBoxes({ boxes }: Launch): Promise<void> {
    this.ends.push(() => boxes!.stop())
    await boxes!.start(this.stop)
    void boxes!.gone.then((why) => this.trouble.reject(problem('ended', why)))
  }

  /** The first script has come into the package while `dev` runs. Without a box, the package with it is not active, and everything else goes on. */
  private async takeBoxes(launch: Launch): Promise<void> {
    try {
      await launch.findDocker(this.tell, this.stop, true)
      await this.startBoxes(launch)
      this.tell(`Sealed boxes for scripts: ${launch.boxes!.says}`)
    } catch (err) {
      launch.boxes = null
      this.tellProblem(err)
    }
  }

  /** A replay has no traces of the last time: the time of its runs is that of the recording, and would be before them. */
  private async beginAnew(recording: Recording, deleteOld: () => Promise<void>): Promise<void> {
    const { place } = this
    // after everything else is stopped
    this.ends.push(deleteOld)
    await deleteOld()
    for (const name of ['objects', 'mail', TAPE]) rmSync(place.path(name), { recursive: true, force: true })
    place.keep({ port: place.state.port })
    await writeWhole([{ path: place.path(PLAYED), bytes: new TextEncoder().encode(JSON.stringify(recording)), secret: true }], 'replace', () => place.show(PLAYED))
  }

  private record({ path, name, isThere }: Extract<Recorded, { kind: 'record' }>, people: readonly Person[], file: () => DevFile): Traces {
    const { place, tell } = this
    const recorder = new Recorder({
      path, name, place, tell,
      settings: () => settingsToRecord(file()),
      package: () => ({ pkg: this.inUse!.package!, version: place.state.active!.version }),
    })
    const traces = new Traces((id) => people.find((person) => person.id === id)?.email ?? id, (id) => innerNameIn(place, id), (trace) => recorder.ended(trace))
    this.ends.push(async () => {
      await recorder.idle()
      for (const open of traces.open()) tell(`${open} has not ended, so it is not in ${name}.`)
    })
    tell(`Recording: ${name}, as soon as a run ends${isThere ? '. The runs that are in it now go then' : ''}`)
    return traces
  }

  /** `--run`: whoever changes something sees at once what comes of it. */
  private async runAgain(developer: Person, source: Source): Promise<void> {
    const { run: test } = this.call.options
    if (this.inUse !== source) return
    // it takes as long as its runs, and files can be saved meanwhile
    this.replay?.play(source.package!).catch((err: unknown) => {
      if (!this.stop.aborted) this.trouble.reject(err)
    })
    if (test !== undefined) await this.startRun(developer, test).catch((err: unknown) => this.tellProblem(err))
  }

  private async startRun(developer: Person, test = this.test): Promise<void> {
    const pkg = this.inUse?.package
    if (!pkg) return this.tell('Nothing is active yet, so nothing can run.')
    const possible = testsOfWorkflows(pkg)
    const name = test ?? (possible.length === 1 ? possible[0] : undefined)
    if (name === undefined) return this.tell(possible.length === 0 ? 'The package has no test that starts a workflow. Write one into tests/.' : `Which one? Type ${possible.map((one) => `run ${one}`).join(', or ')}.`)
    await startWith(developer, pkg, name, { takesFiles: this.takesFiles })
    this.test = name
  }

  /** What a person can repair, or what is over in a moment. */
  private tellProblem(err: unknown): void {
    if (!(err instanceof CommandError)) throw err
    this.tell(err.message)
  }

  /** `before`: a replay keeps what it has while the package has an error, because nobody knows then what it needs. */
  private readSettings({ package: pkg }: Source, before: DevFile | null): DevFile {
    const { recorded } = this
    if (recorded?.kind === 'replay') return before && !pkg ? before : settingsOfReplay(recorded.recording, recorded.name, pkg)
    return readDevFile(this.folder, this.call.options.settings, this.around)
  }

  /** The files after a change, or null when nothing is different, or they cannot be read. */
  private async again(source: Source, file: DevFile): Promise<{ source: Source; file: DevFile } | null> {
    if (!existsSync(this.folder)) throw problem('no_folder', `The folder ${shown(this.folder, this.around.cwd)} is gone.`)
    try {
      const read = await readSource(this.folder, this.around)
      const next = { source: read, file: this.readSettings(read, file) }
      return next.source.state === source.state && next.file.state === file.state ? null : next
    } catch (err) {
      if (!(err instanceof CommandError)) throw err
      this.tell(err.message)
      return null
    }
  }

  /** Makes this state of the files the active one, if it can be. `since`: when somebody saved it. */
  private async bring(deployer: Deployer, source: Source, since: number | null): Promise<void> {
    const stays = this.active === null ? 'Nothing is active yet' : `New runs still take ${this.active}`
    if (!source.package) return this.tellFindings(source.findings, stays, sayHidden(source.hidden), countFindings(source.findings, source.hidden))
    const { name } = source.package.manifest
    try {
      if (await deployer.isActive(source)) {
        this.active = `${name} ${this.place.state.active!.version}`
        this.inUse = source
        this.tell(`${this.active} is active, as before.`)
        return
      }
      const { version, notes } = await deployer.deploy(source, since === null ? 'nexgile-agents dev was started' : 'A file was saved')
      this.active = `${name} ${version}`
      this.inUse = source
      this.changes++
      for (const finding of source.findings) for (const line of sayFinding(finding)) this.tell(line)
      for (const note of notes) this.tell(note)
      this.tell(`${this.active} is active${since === null ? '' : `, after ${seconds(since)}`}: ${count(source.files.size, 'file')}, ${countFindings(source.findings, source.hidden)}.`)
    } catch (err) {
      if (!(err instanceof NotDeployed) && !(err instanceof CommandError)) throw err
      for (const line of err instanceof NotDeployed ? err.lines : [err.message]) this.tell(line)
      this.tell(`${stays}.`)
    }
  }

  private tellFindings(findings: readonly Finding[], stays: string, hidden: string[] = [], counted = countFindings(findings)): void {
    for (const line of [...findings.flatMap(sayFinding), ...hidden]) this.tell(line)
    this.tell(`${counted}. ${stays}.`)
  }
}

const needsBoxes = ({ value }: DevFile, { package: pkg }: Source): boolean => value.boxes === undefined && pkg !== null && hasCode(pkg)

/** Everybody may do everything here, so nobody has to go to the Console first. Whoever has decided this there once is not overruled. */
async function allowCode(person: Person, hasBoxes: boolean): Promise<void> {
  if (!hasBoxes) return
  const { switch: decided } = await person.call<{ switch: object | null }>('/api/v1/areas/:area/box')
  if (decided === null) await person.call('/api/v1/areas/:area/box', { method: 'PUT', body: { isOn: true, reason: 'nexgile-agents dev was started for a package with scripts' } })
}

const seconds = (since: number): string => `${((performance.now() - since) / 1000).toFixed(1)} s`
