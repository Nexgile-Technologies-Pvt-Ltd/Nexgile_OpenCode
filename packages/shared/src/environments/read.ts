/**
 * Reads what a repository says about the machine that its code needs (MCH-3): the open format of `devcontainer.json`
 * (https://containers.dev/implementors/json_reference/, read on 30 December 2026) as far as it makes sense for a
 * workspace, and `.nexgile/environment.yaml` for what that format cannot say. `docs/cloud/environments.md` has both.
 *
 * - Nothing here runs or opens anything: the caller gives the texts, and gets the description, what became of each field,
 *   and what is wrong. A file with a mistake is a problem with its field, never half used.
 * - Every workspace starts from our own image, so `image`, `build` and `dockerComposeFile` are noted and not used.
 * - `onCreateCommand`, `updateContentCommand` and `postCreateCommand` run in this order, then the steps of ours.
 * - A field that nobody knows is noted as not understood. In our own file a field of the wrong kind is a problem.
 *
 * Browser-safe: no Node imports.
 */
import { choiceProblem, SIDE_SERVICE_KINDS, SIDE_SERVICE_LIMITS, SIDE_SERVICE_VERSIONS, usualChoice, type SideServiceChoice, type SideServiceKind, type SideServiceProblem } from '@nexgile/protocol/side-services'
import { LineCounter, parseDocument } from 'yaml'
import { stripJsonComments } from '../keybindings/format.ts'
import { projectEnvNameProblem } from '../projects/environment.ts'
import { PATTERN_STARS, starsOf } from './lock-files.ts'
import {
  emptyDescription,
  ENVIRONMENT_FILE,
  ENVIRONMENT_LIMITS as L,
  type EnvironmentDescription,
  type EnvironmentFeature,
  type EnvironmentNote,
  type EnvironmentPort,
  type EnvironmentProblem,
  type EnvironmentServices,
  type EnvironmentStep,
  type ReadEnvironment,
  type RebuildWhen,
  type SingleCommand,
  type StepCommand,
} from './types.ts'

/** The files of a described folder, by their path below it; only the ones that are there. */
export type EnvironmentFiles = Readonly<Record<string, string>>

export interface ReadOptions {
  /** Where the described folder is in the machine (`${containerWorkspaceFolder}`). */
  path?: string
  /** An organisation's own description: `repositories` is allowed, and steps may name one. */
  organisation?: boolean
}

/** Places of the open format, in the order in which its tools look. */
export const DEVCONTAINER_PLACES = ['.devcontainer/devcontainer.json', '.devcontainer.json'] as const
const DEVCONTAINER_IN_FOLDER = /^\.devcontainer\/([^/]+)\/devcontainer\.json$/
/** The exact versions of the features, beside a file of the open format. */
const lockFileOf = (file: string) => file.replace(/\.json$/, '-lock.json')
const isLockFile = (path: string) => /^(?:\.devcontainer\/(?:[^/]+\/)?|\.)devcontainer-lock\.json$/.test(path)

/** The paths of the files that `readEnvironment` may ask for, out of a list of the folder's files. */
export function isEnvironmentFile(path: string): boolean {
  return path === ENVIRONMENT_FILE || path === '.nexgile/environment.yml' || (DEVCONTAINER_PLACES as readonly string[]).includes(path) || DEVCONTAINER_IN_FOLDER.test(path) || isLockFile(path)
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneLine = (text: string, max = 120) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

class Reading {
  readonly description = emptyDescription()
  readonly files: string[] = []
  readonly notes: EnvironmentNote[] = []
  readonly problems: EnvironmentProblem[] = []

  constructor(readonly o: ReadOptions) {}

  note(file: string, field: string, state: EnvironmentNote['state'], code?: EnvironmentNote['code'], detail?: string): void {
    this.notes.push({ file, field, state, ...(code ? { code } : {}), ...(detail ? { detail: oneLine(detail, 200) } : {}) })
  }

  problem(file: string, message: string, field?: string, line?: number): void {
    this.problems.push({ file, message, ...(field ? { field } : {}), ...(line ? { line } : {}) })
  }
}

/** A folder below the described one, without `.` and `..`; null when it leads out of it. */
export function folderInside(folder: string): string | null {
  if (/^[/\\~]|^[A-Za-z]:|\\|\0/.test(folder)) return null
  const out: string[] = []
  for (const part of folder.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') return null
    out.push(part)
  }
  return out.join('/')
}

// ── The open format ─────────────────────────────────────────────────────────────────────────────────────────────

/** Fields that say something about a container of one's own, or about an editor: noted, never used. */
const NOT_USED: Readonly<Record<string, NonNullable<EnvironmentNote['code']>>> = Object.freeze({
  image: 'our_image', build: 'our_image', dockerFile: 'our_image', dockerfile: 'our_image', context: 'our_image',
  dockerComposeFile: 'our_image', service: 'our_image', runServices: 'our_image',
  runArgs: 'our_image', mounts: 'our_image', workspaceMount: 'our_image', workspaceFolder: 'our_image', privileged: 'our_image', capAdd: 'our_image',
  securityOpt: 'our_image', init: 'our_image', overrideCommand: 'our_image', shutdownAction: 'our_image',
  containerUser: 'our_image', remoteUser: 'our_image', updateRemoteUserUID: 'our_image', userEnvProbe: 'our_image',
  initializeCommand: 'not_a_person',
  entrypoint: 'each_start', postStartCommand: 'each_start', postAttachCommand: 'each_start', waitFor: 'each_start',
  customizations: 'editor', extensions: 'editor', settings: 'editor', otherPortsAttributes: 'editor',
})
/** Those of them that a feature has too. What it says of rights changes nothing here, and most debuggers work without. */
const FEATURE_NOT_USED = new Set(['mounts', 'privileged', 'entrypoint', 'postStartCommand', 'postAttachCommand'])
const IGNORED = new Set(['$schema', 'name', 'devPort'])

const COMMANDS = ['onCreateCommand', 'updateContentCommand', 'postCreateCommand'] as const

/** Fills the format's `${…}` in; what only a person's own computer knows is empty, or the default that is given. */
export function fillVariables(text: string, path: string, container: (name: string) => string | undefined = () => undefined): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return text.replace(/\$\{([A-Za-z]+)(?::([^}:]*))?(?::([^}]*))?\}/g, (whole, kind: string, arg: string | undefined, or: string | undefined) => {
    switch (kind) {
      case 'containerWorkspaceFolder':
      case 'localWorkspaceFolder':
        return path
      case 'containerWorkspaceFolderBasename':
      case 'localWorkspaceFolderBasename':
        return name
      case 'devcontainerId':
        return 'nexgile'
      case 'localEnv':
      case 'env':
        return or ?? ''
      case 'containerEnv':
        return container(arg ?? '') ?? or ?? ''
      default:
        return whole
    }
  })
}

/** One command of the format: a line for the shell, a program with arguments, or named ones that run beside each other. */
function devCommand(value: unknown, fill: (text: string) => string): StepCommand | null {
  const single = (v: unknown): SingleCommand | null => {
    if (typeof v === 'string') return v.trim() ? { line: fill(v.trim()) } : null
    if (Array.isArray(v) && v.length > 0 && v.every((x): x is string => typeof x === 'string') && v[0]!.trim()) return { argv: v.map(fill) }
    return null
  }
  if (!isObject(value)) return single(value)
  const together: Extract<StepCommand, { together: unknown }>['together'] = []
  for (const [name, v] of Object.entries(value)) {
    const command = single(v)
    if (!command) return null
    together.push({ name: oneLine(name, 60), command })
  }
  return together.length > 0 ? { together } : null
}

export function commandText(command: StepCommand): string {
  if ('line' in command) return command.line
  if ('argv' in command) return command.argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ')
  return command.together.map((c) => commandText(c.command)).join(' & ')
}

const isEmptyCommand = (value: unknown) => value === null || value === '' || (Array.isArray(value) && value.length === 0) || (isObject(value) && Object.keys(value).length === 0)

function readDevcontainer(r: Reading, file: string, text: string): void {
  let data: unknown
  try {
    data = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, ''))) : {}
  } catch (error) {
    r.problem(file, `This is not valid JSON: ${error instanceof Error ? oneLine(error.message) : 'it cannot be read'}`)
    return
  }
  if (!isObject(data)) return r.problem(file, 'This has to be one object: { … }')
  r.files.push(file)
  const d = r.description
  const path = r.o.path ?? '/workspace'
  const containerEnv = isObject(data.containerEnv) ? data.containerEnv : {}
  const own = (name: string, ...through: string[]): string | undefined => {
    const v = containerEnv[name]
    return typeof v === 'string' && !through.includes(name) ? fillVariables(v, path, (other) => own(other, name, ...through)) : undefined
  }
  const fill = (t: string) => fillVariables(t, path, own)
  if (typeof data.name === 'string' && data.name.trim()) d.name = oneLine(data.name, 80)

  for (const field of ['containerEnv', 'remoteEnv'] as const) {
    const value = data[field]
    if (value === undefined) continue
    if (!isObject(value)) {
      r.problem(file, 'This has to be an object of names and texts', field)
      continue
    }
    for (const [name, v] of Object.entries(value)) {
      // `null` takes a variable of the container away: there is none to take away
      if (v === null) continue
      if (typeof v !== 'string') r.problem(file, 'The value of a variable has to be a text', `${field}.${name}`)
      else if (name === 'PATH') readPath(r, file, `${field}.PATH`, v, path, own)
      else setVariable(r, file, `${field}.${name}`, name, fill(v))
    }
    r.note(file, field, 'used')
  }

  if (data.features !== undefined) {
    if (!isObject(data.features)) r.problem(file, 'This has to be an object of features and their settings', 'features')
    else {
      for (const [id, v] of Object.entries(data.features)) {
        const own = /^\.\.?\//.test(id)
        const folder = own ? folderInside([...file.split('/').slice(0, -1), id.replace(/^\.\//, '')].join('/')) : null
        if (own ? !folder : !isFeatureAddress(id)) {
          r.problem(file, own ? 'The folder of a feature has to be beside this file' : 'This is not the address of a feature', `features.${oneLine(id, 60)}`)
          continue
        }
        if (d.features.length >= L.features) {
          r.problem(file, `At most ${L.features} features are allowed`, 'features')
          break
        }
        d.features.push({ id, options: featureOptions(v), ...(folder ? { folder } : {}) })
        // A change of its files is a change of the machine
        if (folder && d.watch.length < L.watch) d.watch.push(`${folder}/**`)
      }
      if (d.features.length > 0) r.note(file, 'features', 'used')
    }
  }

  for (const field of COMMANDS) {
    const value = data[field]
    if (value === undefined || isEmptyCommand(value)) continue
    const command = devCommand(value, fill)
    if (!command) r.problem(file, 'A command is a text, a list of texts, or an object of them', field)
    else if (commandText(command).length > L.commandLength) r.problem(file, `A command has at most ${L.commandLength} characters`, field)
    else {
      addStep(r, file, field, { label: oneLine(commandText(command)), command, folder: '', minutes: L.stepMinutes })
      r.note(file, field, 'used')
    }
  }

  readPorts(r, file, 'forwardPorts', data.forwardPorts, true)
  if (isObject(data.portsAttributes)) {
    for (const [port, a] of Object.entries(data.portsAttributes)) {
      const known = d.ports.find((p) => String(p.port) === port)
      if (known && isObject(a) && typeof a.label === 'string' && a.label.trim()) known.label = oneLine(a.label, 60)
    }
    r.note(file, 'portsAttributes', 'used')
  }

  for (const [field, value] of Object.entries(data)) {
    if (IGNORED.has(field) || ['containerEnv', 'remoteEnv', 'features', 'forwardPorts', 'portsAttributes', ...COMMANDS].includes(field)) continue
    if (field === 'overrideFeatureInstallOrder' && Array.isArray(value)) {
      d.featureOrder = value.filter((v): v is string => typeof v === 'string')
      r.note(file, field, 'used')
      continue
    }
    if (field === 'appPort') {
      readPorts(r, file, field, value, true)
      continue
    }
    const code = NOT_USED[field]
    if (code) r.note(file, field, 'not_used', code, field === 'image' && typeof value === 'string' ? value : undefined)
    else r.note(file, field, 'not_understood', 'unknown')
  }
}

/** What a feature, a repository or a feature that needs another one says for its options. */
export function featureOptions(value: unknown): EnvironmentFeature['options'] {
  // "node": "20" is short for { "version": "20" }
  if (typeof value === 'string') return { version: value }
  if (!isObject(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string | boolean] => typeof e[1] === 'string' || typeof e[1] === 'boolean'))
}

/** `<registry>/<name>[:<version>][@sha256:<digest>]`, or the address of an archive. */
export function isFeatureAddress(id: string): boolean {
  return id.length <= 300 && (/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~%/+-]+$/.test(id) || /^[A-Za-z0-9][A-Za-z0-9.-]*(?::\d+)?(?:\/[A-Za-z0-9._-]+)+(?::[A-Za-z0-9._-]+)?(?:@sha256:[0-9a-f]{64})?$/.test(id))
}

/** Which exact version `devcontainer-lock.json` has for each feature (https://containers.dev/implementors/spec/#lockfile). */
function readLockFile(r: Reading, file: string, text: string): void {
  let features: unknown
  try {
    features = (JSON.parse(stripJsonComments(text)) as Json | null)?.features
  } catch {
    features = null
  }
  if (!isObject(features)) return r.problem(file, 'This is not a lock file of features. Delete it, or let the tool that made it write it again')
  for (const feature of r.description.features) {
    const entry = features[feature.id]
    const digest = isObject(entry) && typeof entry.resolved === 'string' ? /@(sha256:[0-9a-f]{64})$/.exec(entry.resolved)?.[1] : undefined
    if (digest) feature.digest = digest
  }
  r.files.push(file)
}

/**
 * What a feature's own `devcontainer-feature.json` says for the environment: its variables, the folders for `PATH`, and the
 * commands that run before those of the repository. A field that needs another container is noted.
 */
export function readFeature(id: string, data: Json, path: string): ReadEnvironment {
  const r = new Reading({ path })
  const used: Json = Object.fromEntries(Object.entries(data).filter(([field, value]) => (field === 'containerEnv' || FEATURE_NOT_USED.has(field) || (COMMANDS as readonly string[]).includes(field)) && value !== false && !isEmptyCommand(value)))
  // Its variables are lines of a Dockerfile, where one names another without "containerEnv:"
  if (isObject(used.containerEnv)) used.containerEnv = Object.fromEntries(Object.entries(used.containerEnv).map(([name, v]) => [name, typeof v === 'string' ? v.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, a?: string, b?: string) => `\${containerEnv:${a ?? b}}`) : v]))
  readDevcontainer(r, id, JSON.stringify(used))
  return {
    description: r.description,
    files: [],
    notes: r.notes.filter((n) => n.state !== 'used').map((n) => ({ ...n, file: '', field: `features.${id}.${n.field}` })),
    problems: r.problems.map((p) => ({ ...p, file: `The feature ${id}` })),
    alone: false,
  }
}

/** `PATH` written with `${containerEnv:PATH}`: what stands before and after it. Without it, all of it comes first. */
function readPath(r: Reading, file: string, field: string, value: string, path: string, own: (name: string) => string | undefined): void {
  const mark = '\u0000'
  const text = fillVariables(value.replace(/\$\{containerEnv:PATH(?::[^}]*)?\}|\$\{PATH\}|\$PATH\b/g, mark), path, own)
  const [before = '', after = ''] = text.includes(mark) ? [text.slice(0, text.indexOf(mark)), text.slice(text.indexOf(mark) + 1).replaceAll(mark, '')] : [text, '']
  addFolders(r, file, field, before.split(':'), r.description.pathBefore)
  addFolders(r, file, field, after.split(':'), r.description.pathAfter)
}

function addFolders(r: Reading, file: string, field: string, folders: readonly string[], to: string[]): void {
  for (const raw of folders) {
    const folder = raw.trim()
    if (!folder) continue
    if (!/^(?:\/|~\/|\$HOME\/|\$\{HOME\}\/)[^:\0]*$/.test(folder)) r.problem(file, `"${oneLine(folder, 60)}" has to be a whole path, or one that begins with ~/`, field)
    else if (r.description.pathBefore.length + r.description.pathAfter.length >= L.paths) return r.problem(file, `At most ${L.paths} folders are allowed`, field)
    else to.push(folder.replace(/^(?:\$HOME|\$\{HOME\})\//, '~/'))
  }
}

function setVariable(r: Reading, file: string, field: string, name: string, value: string): void {
  const problem = projectEnvNameProblem(name)
  if (problem === 'reserved') return r.problem(file, `${name} is used by the workspace itself and cannot be set`, field)
  if (problem) return r.problem(file, 'The name of a variable has letters, digits and _, and does not begin with a digit', field)
  if (value.length > L.variableLength) return r.problem(file, `The value is longer than ${L.variableLength} characters`, field)
  if (value.includes('\0')) return r.problem(file, 'The value has a character that no program can read', field)
  if (!(name in r.description.variables) && Object.keys(r.description.variables).length >= L.variables) return r.problem(file, `At most ${L.variables} variables are allowed`, field)
  r.description.variables[name.trim()] = value
}

function readPorts(r: Reading, file: string, field: string, value: unknown, lenient: boolean): void {
  if (value === undefined || value === null) return
  const list = Array.isArray(value) ? value : [value]
  for (const [i, v] of list.entries()) {
    const at = `${field}[${i}]`
    let port: EnvironmentPort | null = null
    if (isObject(v)) {
      if (Number.isInteger(v.port)) port = { port: v.port as number, ...(typeof v.name === 'string' && v.name.trim() ? { label: oneLine(v.name, 60) } : {}) }
    } else if (Number.isInteger(v)) port = { port: v as number }
    else if (typeof v === 'string') {
      // "3000", "3000:3000" (the last one is the one in the machine), "localhost:3000"
      const m = /^(?:[^:]*:)?(\d{1,5})$/.exec(v.trim())
      if (m) port = { port: Number(m[1]) }
    }
    if (!port || port.port < 1 || port.port > 65_535) {
      if (lenient && typeof v === 'string') r.note(file, at, 'not_understood', 'one_machine', v)
      else r.problem(file, 'A port is a whole number from 1 to 65535', at)
    } else if (!r.description.ports.some((p) => p.port === port.port)) {
      if (r.description.ports.length >= L.ports) return r.problem(file, `At most ${L.ports} ports are allowed`, field)
      r.description.ports.push(port)
    }
  }
  r.note(file, field, 'used')
}

function addStep(r: Reading, file: string, field: string, step: EnvironmentStep): void {
  if (r.description.steps.length >= L.steps) r.problem(file, `At most ${L.steps} steps are allowed`, field)
  else r.description.steps.push(step)
}

// ── Our own file ────────────────────────────────────────────────────────────────────────────────────────────────

const OWN_FIELDS = ['name', 'from', 'packages', 'services', 'steps', 'check', 'rebuild', 'watch', 'secrets', 'variables', 'path', 'ports', 'repositories'] as const

/** The content of our own file, and its fields with their lines. */
interface OwnFile {
  data: Json
  lineOf: (field: string) => number | undefined
}

function parseOwn(r: Reading, file: string, text: string): OwnFile | null {
  if (text.length > L.fileBytes) {
    r.problem(file, `The file is larger than ${L.fileBytes / 1024} KB`)
    return null
  }
  const lines = new LineCounter()
  const doc = parseDocument(text.replace(/^\uFEFF/, ''), { lineCounter: lines, prettyErrors: false })
  const error = doc.errors[0]
  if (error) {
    r.problem(file, `This is not valid YAML: ${oneLine(error.message)}`, undefined, lines.linePos(error.pos[0]).line)
    return null
  }
  let data: unknown
  try {
    data = doc.toJS({ maxAliasCount: 50 }) as unknown
  } catch (e) {
    r.problem(file, `This is not valid YAML: ${e instanceof Error ? oneLine(e.message) : 'it cannot be read'}`)
    return null
  }
  if (data === null || data === undefined) data = {}
  if (!isObject(data)) {
    r.problem(file, 'This has to be a list of fields, such as "steps:" and "check:"')
    return null
  }
  const items = (doc.contents as { items?: Array<{ key?: { value?: unknown; range?: [number, number, number] | null } }> } | null)?.items ?? []
  return {
    data,
    lineOf(field) {
      const key = items.find((i) => i.key?.value === field)?.key
      return key?.range ? lines.linePos(key.range[0]).line : undefined
    },
  }
}

function readOwn(r: Reading, file: string, { data, lineOf }: OwnFile): void {
  const d = r.description
  const problem = (field: string, message: string) => r.problem(file, message, field, lineOf(field.replace(/[[.].*$/, '')))
  const texts = (field: string, max: number, check: (text: string) => string | null, hint: string): string[] => {
    const value = data[field]
    if (value === undefined || value === null) return []
    const list = Array.isArray(value) ? value : [value]
    const out: string[] = []
    for (const [i, v] of list.entries()) {
      const wrong = typeof v === 'string' ? check(v.trim()) : hint
      if (wrong) problem(`${field}[${i}]`, wrong)
      else if (!out.includes((v as string).trim())) out.push((v as string).trim())
    }
    if (out.length > max) {
      problem(field, `At most ${max} are allowed here`)
      return []
    }
    r.note(file, field, 'used')
    return out
  }
  const step = (value: unknown, field: string): EnvironmentStep | null => {
    const from = isObject(value) ? value : { run: value }
    const unknown = Object.keys(from).find((k) => !['run', 'name', 'folder', 'minutes', 'repository'].includes(k))
    if (unknown) {
      problem(field, `"${oneLine(unknown, 40)}" is not known here: a step has run, name, folder and minutes`)
      return null
    }
    const run = typeof from.run === 'string' ? from.run.trim() : ''
    if (!run) {
      problem(field, 'A step needs its command, such as "npm ci"')
      return null
    }
    if (run.length > L.commandLength || run.includes('\0')) {
      problem(field, `A command has at most ${L.commandLength} characters`)
      return null
    }
    const folder = from.folder === undefined || from.folder === null ? '' : typeof from.folder === 'string' ? folderInside(from.folder.trim()) : null
    if (folder === null) {
      problem(`${field}.folder`, 'The folder has to be one inside the repository, without ".."')
      return null
    }
    const minutes = from.minutes === undefined || from.minutes === null ? L.stepMinutes : from.minutes
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > L.stepMinutesMax) {
      problem(`${field}.minutes`, `This has to be a whole number of minutes from 1 to ${L.stepMinutesMax}`)
      return null
    }
    let repository: string | undefined
    if (from.repository !== undefined) {
      if (!r.o.organisation) {
        problem(`${field}.repository`, 'Only a description of the organisation names repositories')
        return null
      }
      repository = typeof from.repository === 'string' ? d.repositories.find((n) => sameRepository(n, (from.repository as string).trim())) : undefined
      if (!repository) {
        problem(`${field}.repository`, 'This has to be one of the repositories that the description names')
        return null
      }
    }
    if (from.name !== undefined && typeof from.name !== 'string') {
      problem(`${field}.name`, 'The name has to be a text')
      return null
    }
    return { label: oneLine((from.name as string | undefined)?.trim() || run), command: { line: run, strict: true }, folder, minutes, ...(repository ? { repository } : {}) }
  }

  if (typeof data.name === 'string' && data.name.trim()) d.name = oneLine(data.name, 80)
  else if (data.name !== undefined && data.name !== null) problem('name', 'The name has to be a text')

  if (data.repositories !== undefined && !r.o.organisation) problem('repositories', 'Only a description of the organisation names repositories')
  else if (r.o.organisation) {
    d.repositories = texts('repositories', L.repositories, (t) => (/^[^\s\0]{1,200}$/.test(t) ? null : 'This is not the name of a repository, such as acme/shop-demo'), 'A repository is a text, such as acme/shop-demo')
    if (d.repositories.length === 0 && !r.problems.some((p) => p.field?.startsWith('repositories'))) problem('repositories', 'Name at least one repository, such as "repositories: [acme/shop-demo]"')
  }

  d.packages = texts('packages', L.packages, (t) => (/^[a-z0-9][a-z0-9+.-]{1,99}(?::[a-z0-9]{2,20})?(?:=[A-Za-z0-9.+:~-]{1,100})?$/.test(t) ? null : 'This is not the name of a Debian package'), 'A package is a text')

  if (data.services !== undefined && data.services !== null) {
    const services = readServices(data.services, problem)
    if (services) d.services = services
    r.note(file, 'services', 'used')
  }

  if (data.steps !== undefined && data.steps !== null) {
    for (const [i, v] of (Array.isArray(data.steps) ? data.steps : [data.steps]).entries()) {
      const s = step(v, `steps[${i}]`)
      if (s) addStep(r, file, 'steps', s)
    }
    r.note(file, 'steps', 'used')
  }
  if (data.check !== undefined && data.check !== null) {
    const s = step(data.check, 'check')
    if (s) d.check = s
    r.note(file, 'check', 'used')
  }

  if (data.rebuild !== undefined && data.rebuild !== null) {
    const words = (Array.isArray(data.rebuild) ? data.rebuild : [data.rebuild]) as unknown[]
    const when = new Set<RebuildWhen>()
    let ok = true
    for (const w of words) {
      if (w === 'nightly' || w === 'change') when.add(w)
      else if (!((w === 'never' || w === false) && words.length === 1)) ok = false
    }
    if (ok) d.rebuild = [...when]
    else problem('rebuild', 'This has to be nightly, change, both as [nightly, change], or never')
    r.note(file, 'rebuild', 'used')
  }

  d.watch = texts('watch', L.watch, (t) => (t.length > 300 || t === '' || folderInside(t.replace(/\*+/g, 'x')) === null ? 'This has to be a file inside the repository, such as requirements/*.txt' : starsOf(t) > PATTERN_STARS ? `At most ${PATTERN_STARS} * are allowed in one pattern` : null), 'A file is a text')
  d.secrets = texts('secrets', L.secrets, (t) => (/^[A-Z_][A-Z0-9_]{0,127}$/.test(t) ? null : 'The name of a secret has capital letters, digits and _'), 'The name of a secret is a text')

  if (data.variables !== undefined && data.variables !== null) {
    if (!isObject(data.variables)) problem('variables', 'This has to be a list of names and values')
    else {
      for (const [name, v] of Object.entries(data.variables)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') setVariable(r, file, `variables.${name}`, name, String(v))
        else problem(`variables.${oneLine(name, 60)}`, 'The value has to be a text or a number')
      }
      r.note(file, 'variables', 'used')
    }
  }
  if (data.path !== undefined && data.path !== null) {
    const folders = Array.isArray(data.path) ? data.path : [data.path]
    if (folders.some((f) => typeof f !== 'string')) problem('path', 'A folder is a text, such as ~/.local/tools/bin')
    // before the others: who names a folder with another Node.js in it means that one, not ours
    else addFolders(r, file, 'path', folders as string[], d.pathBefore)
    r.note(file, 'path', 'used')
  }
  readPorts(r, file, 'ports', data.ports, false)
  for (const p of r.problems) if (p.file === file && p.line === undefined && p.field) Object.assign(p, line(lineOf(p.field.replace(/[[.].*$/, ''))))

  for (const field of Object.keys(data)) if (!(OWN_FIELDS as readonly string[]).includes(field)) r.note(file, oneLine(field, 60), 'not_understood', 'unknown')
}

const line = (n: number | undefined) => (n ? { line: n } : {})

const SERVICE_WORDS: Readonly<Record<string, SideServiceKind>> = { postgres: 'postgres', postgresql: 'postgres', mysql: 'mysql', redis: 'redis', valkey: 'redis' }
const SERVICE_PROBLEMS: Readonly<Record<SideServiceProblem, { field: string; message: (kind: SideServiceKind) => string }>> = {
  version: { field: '.version', message: (kind) => `There is ${SIDE_SERVICE_VERSIONS[kind].all.join(', ')}` },
  port: { field: '.port', message: () => 'A port here is a whole number from 1024 to 65535' },
  portTaken: { field: '.port', message: () => 'Two of them cannot have the same port' },
  fill: { field: '.fill', message: () => 'This has to be a file inside the repository, such as db/seed.sql' },
  variable: { field: '.variables', message: () => 'The name of a variable has letters, digits and _, begins with no digit, and is none that the workspace itself uses' },
  variables: { field: '.variables', message: () => `At most ${SIDE_SERVICE_LIMITS.variables} are allowed here` },
  variableTwice: { field: '.variables', message: () => 'Each name can stand here once' },
}

/** `services: [postgres, redis]`, or `services: { postgres: 16, mysql: { version: "8.4", fill: db/seed.sql } }`. */
function readServices(value: unknown, problem: (field: string, message: string) => void): EnvironmentServices | null {
  const entries: Array<[string, unknown]> = Array.isArray(value) ? value.map((one) => [typeof one === 'string' ? one : '', null]) : isObject(value) ? Object.entries(value) : [[typeof value === 'string' ? value : '', null]]
  const out: EnvironmentServices = {}
  const chosen: Partial<Record<SideServiceKind, SideServiceChoice>> = {}
  let isRight = true
  const wrong = (field: string, message: string) => { isRight = false; problem(field, message) }
  for (const [name, said] of entries) {
    const kind = Object.hasOwn(SERVICE_WORDS, name) ? SERVICE_WORDS[name]! : null
    if (!kind) {
      wrong('services', `"${oneLine(name, 40)}" is not one of ${SIDE_SERVICE_KINDS.join(', ')}`)
      continue
    }
    const field = `services.${name}`
    // "redis:" alone, and "redis: true", are Redis as it usually is; false leaves it out
    if (said === false) continue
    const from = said === null || said === true ? {} : isObject(said) ? said : { version: said }
    const unknown = Object.keys(from).find((key) => !['version', 'port', 'fill', 'variables'].includes(key))
    if (unknown) {
      wrong(field, `"${oneLine(unknown, 40)}" is not known here: a database has version, port, fill and variables`)
      continue
    }
    const { version, port, fill, variables } = from
    if ((version ?? null) !== null && typeof version !== 'string' && typeof version !== 'number') wrong(`${field}.version`, 'The version is a number, such as 16')
    else if ((port ?? null) !== null && typeof port !== 'number') wrong(`${field}.port`, SERVICE_PROBLEMS.port.message(kind))
    else if ((fill ?? null) !== null && (typeof fill !== 'string' || !folderInside(fill.trim()))) wrong(`${field}.fill`, SERVICE_PROBLEMS.fill.message(kind))
    else if ((variables ?? null) !== null && !(Array.isArray(variables) ? variables : [variables]).every((one) => typeof one === 'string')) wrong(`${field}.variables`, 'The name of a variable is a text')
    else {
      const some = {
        ...((version ?? null) !== null ? { version: versionOf(kind, String(version)) } : {}),
        ...((port ?? null) !== null ? { port: port as number } : {}),
        ...((fill ?? null) !== null ? { fill: folderInside((fill as string).trim())! } : {}),
        ...((variables ?? null) !== null ? { variables: (Array.isArray(variables) ? variables : [variables]) as string[] } : {}),
      }
      const choice: SideServiceChoice = { ...usualChoice(kind), ...some, isOn: true }
      const code = choiceProblem(kind, choice, chosen)
      if (code) {
        wrong(`${field}${SERVICE_PROBLEMS[code].field}`, SERVICE_PROBLEMS[code].message(kind))
        continue
      }
      chosen[kind] = choice
      out[kind] = some
    }
  }
  return isRight && Object.keys(out).length > 0 ? out : null
}

/** Numbers of YAML: `8` is MySQL 8.4, `16.4` is PostgreSQL 16. */
function versionOf(kind: SideServiceKind, said: string): string {
  const { all } = SIDE_SERVICE_VERSIONS[kind]
  return all.includes(said) ? said : all.find((one) => said.startsWith(`${one}.`) || one.startsWith(`${said}.`)) ?? said
}

/** `shop-demo` names `acme/shop-demo`; both sides without regard to capital letters. */
export function sameRepository(fullName: string, written: string): boolean {
  const a = fullName.toLowerCase()
  const b = written.toLowerCase()
  return a === b || (!b.includes('/') && a.endsWith(`/${b}`))
}

// ── Both together ───────────────────────────────────────────────────────────────────────────────────────────────

/** Which file of the open format counts: the one that `from` names, else the first of the places, else the only folder that has one. */
function devcontainerFile(r: Reading, files: EnvironmentFiles, from: string | null): string | null {
  if (from !== null) {
    const place = folderInside(from)
    if (place === null) {
      r.problem(ENVIRONMENT_FILE, 'This has to be a file or a folder inside the repository, or none', 'from')
      return null
    }
    const wanted = place.endsWith('.json') ? [place] : [`${place}/devcontainer.json`]
    const found = wanted.find((p) => files[p] !== undefined)
    if (!found) r.problem(ENVIRONMENT_FILE, `There is no ${wanted[0]} in the repository`, 'from')
    return found ?? null
  }
  const first = DEVCONTAINER_PLACES.find((p) => files[p] !== undefined)
  if (first) return first
  const inFolders = Object.keys(files).filter((p) => DEVCONTAINER_IN_FOLDER.test(p)).sort()
  if (inFolders.length > 1) for (const p of inFolders) r.note(p, 'from', 'not_used', 'needs_name')
  return inFolders.length === 1 ? inFolders[0]! : null
}

/**
 * The description in the files of one folder. `files` holds every file for which `isEnvironmentFile` is true, by its path
 * below the folder. Without any, the description is empty: the build only clones.
 */
export function readEnvironment(files: EnvironmentFiles, o: ReadOptions = {}): ReadEnvironment {
  const r = new Reading(o)
  const ownName = files[ENVIRONMENT_FILE] !== undefined ? ENVIRONMENT_FILE : files['.nexgile/environment.yml'] !== undefined ? '.nexgile/environment.yml' : null
  const own = ownName ? parseOwn(r, ownName, files[ownName]!) : null
  const from = own?.data.from
  let place: string | null = null
  let skip = false
  if (from !== undefined && from !== null) {
    if (typeof from !== 'string' || !from.trim()) r.problem(ownName!, 'This has to be a file or a folder of the repository, or none', 'from', own!.lineOf('from'))
    else if (from.trim() === 'none') skip = true
    else place = from.trim()
  }
  if (o.organisation && place !== null) r.problem(ownName!, 'An organisation\'s description has no file to start from: leave this out, or write none so that the repositories\' own descriptions are not read', 'from', own!.lineOf('from'))
  else if (!(ownName && !own) && !skip) {
    const file = devcontainerFile(r, files, place)
    if (file) {
      if (files[file]!.length > L.fileBytes) r.problem(file, `The file is larger than ${L.fileBytes / 1024} KB`)
      else {
        readDevcontainer(r, file, files[file]!)
        const lock = files[lockFileOf(file)]
        if (lock !== undefined && r.description.features.length > 0) readLockFile(r, lockFileOf(file), lock)
      }
    }
  }
  if (own && ownName) {
    r.files.unshift(ownName)
    readOwn(r, ownName, own)
  }
  return { description: r.description, files: r.files, notes: r.notes, problems: r.problems, alone: skip }
}

/** The description that an organisation wrote for several repositories (`text` is our own format). */
export function readOrganisationEnvironment(text: string): ReadEnvironment {
  return readEnvironment({ [ENVIRONMENT_FILE]: text }, { organisation: true })
}

/** Whether nothing of the description would run or change anything. */
export function isEmptyDescription(d: EnvironmentDescription): boolean {
  return d.steps.length === 0 && !d.check && d.packages.length === 0 && d.features.length === 0 && !d.services
}
