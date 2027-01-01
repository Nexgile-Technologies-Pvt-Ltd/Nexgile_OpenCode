/**
 * Taking a proposal of a look back over (WIS-6): the line, the note, the skill, the rule or the environment is written, and can be taken out again.
 *
 * Each change is planned first and kept in the workspace's file (`state.ts`), then done. `finish` looks at what stands there, so a program that ended between the
 * two does it at the next start, once; and what somebody wrote there meanwhile stays.
 */
import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync } from '../utils/guarded-fs.ts'
import { dirname, join } from 'node:path'
import type { SideServiceKind } from '@nexgile/protocol/side-services'
import { isMap, isSeq, parseDocument, YAMLSeq } from 'yaml'
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts'
import { ENVIRONMENT_FILE, readEnvironment } from '../environments/index.ts'
import { accountPlace, workstreamPlace, type MemoryPlace } from '../memory/tidy/place.ts'
import { readFileOrEmpty } from '../memory/store.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import { loadProject, updateProject } from '../projects/storage.ts'
import { composeNewDraft, draftProblem } from '../skills/proposals/draft.ts'
import { currentSkillsPolicy } from '../skills/policy-state.ts'
import { invalidateSkillsCache } from '../skills/storage.ts'
import { getFolderInstructionsPath, serializeSteeringFile, updateFolderInstructions } from '../steering/storage.ts'
import { getProjectSteeringDir } from '../nexgile-project/paths.ts'
import type { Alike, Proposal, ProposalKind } from './proposal.ts'
import type { LookBackChange } from './state.ts'
import type { LookBackTarget } from './types.ts'
import { readProjectText } from '../agent/core/project-files.ts'

/** The databases beside a cloud workspace. */
export interface ServicesHere {
  isOn(kind: SideServiceKind): boolean
  set(kind: SideServiceKind, isOn: boolean, by?: string): void
}

/** Where a chat works, and so where a proposal of it goes. */
export interface TakePlace {
  workspaceRoot: string
  /** The workstream that the chat belongs to. */
  project?: string
  /** The folder that it works in, where the app trusts it: rules and instructions of any other are not read. */
  folder?: string
  /** Absent: there are none here. */
  services?: ServicesHere
  /** Whether the folder can say what its workspace needs (docs/cloud/environments.md). */
  hasEnvironments?: boolean
}

export class TakeError extends Error {}

export function targetOf(proposal: Pick<Proposal, 'kind' | 'service'>, place: TakePlace): LookBackTarget | null {
  switch (proposal.kind) {
    case 'instructions': return place.project ? 'workstream' : place.folder ? 'folder' : null
    case 'rule': return place.folder ? 'rule' : null
    case 'environment': return proposal.service ? (place.services ? 'service' : null) : place.hasEnvironments && place.folder ? 'packages' : null
    default: return proposal.kind
  }
}
export const offeredAt = (place: TakePlace): ProposalKind[] => [
  ...(targetOf({ kind: 'instructions' }, place) ? ['instructions' as const] : []),
  ...(place.services || targetOf({ kind: 'environment' }, place) ? ['environment' as const] : []),
  'memory', 'skill',
  ...(place.folder ? ['rule' as const] : []),
  'ask',
]

const memoryOf = (place: Pick<TakePlace, 'workspaceRoot'>, slug: string | undefined): MemoryPlace => {
  const project = slug ? loadProject(place.workspaceRoot, slug) : null
  if (slug && !project) throw new TakeError('The workstream is not there any more.')
  return project ? workstreamPlace(place.workspaceRoot, project) : accountPlace()
}

const skillFile = (place: TakePlace, name: string): string => join(getWorkspaceSkillsPath(place.workspaceRoot), name, 'SKILL.md')
const linesOf = (text: string): string[] => text.split('\n').map(line => line.replace(/^\s*[-*•]\s+/, '').trim()).filter(line => line && !/^(?:#|---|inclusion:|description:|name:)/.test(line))

/** What the agents of this place know already. */
export function knownAt(place: TakePlace): Alike[] {
  const said = [
    ...(place.project ? linesOf(loadProject(place.workspaceRoot, place.project)?.config.details ?? '') : []),
    ...(place.folder ? ['AGENTS.md', 'NEXGILE.md'].flatMap(name => linesOf(readFileOrEmpty(join(place.folder!, name)).slice(0, 100_000))) : []),
    ...(place.folder ? steeringOf(place.folder) : []),
  ].map((text): Alike => ({ kind: 'instructions', text }))
  const notes = [...(place.project ? memoryOf(place, place.project).read() : []), ...accountPlace().read()].map(({ note }): Alike => ({ kind: 'memory', text: note.text }))
  return [...said, ...notes]
}
function steeringOf(folder: string): string[] {
  try {
    const dir = getProjectSteeringDir(folder)
    return readdirSync(dir).filter(name => name.endsWith('.md')).slice(0, 100).flatMap(name => linesOf(readFileOrEmpty(join(dir, name)).slice(0, 100_000)))
  } catch {
    return []
  }
}

/** Whether it stands there already, although nobody took it over from a look back. */
export function isThere(proposal: Proposal, place: TakePlace): boolean {
  if (proposal.service) return !!place.services?.isOn(proposal.service)
  if (proposal.packages) return !!place.folder && proposal.packages.every(name => packagesIn(place.folder!).includes(name))
  return proposal.skill ? existsSync(skillFile(place, proposal.skill.name)) : false
}

const packagesIn = (folder: string): string[] => readEnvironment({ [ENVIRONMENT_FILE]: readFileOrEmpty(join(folder, ENVIRONMENT_FILE)) }).description.packages.map(name => name.replace(/[:=].*$/, ''))
const bullet = (line: string): string => `- ${line.replace(/\s*\n\s*/g, ' ').trim()}`
const hasLine = (text: string, line: string): boolean => text.split(/\r?\n/).some(one => one.trim() === line)

/** A name for the file of a rule, from the files that it is for. */
function ruleName(files: string, id: string): string {
  const words = files.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return `${words || 'files'}-${id.slice(-5)}`
}

/** What will be written. `text`: the words that the person saw and took over. */
export function planTake(proposal: Proposal, text: string, place: TakePlace, { person, now }: { person: string; now: number }): LookBackChange {
  const target = targetOf(proposal, place)
  switch (target) {
    case 'workstream': {
      const project = loadProject(place.workspaceRoot, place.project!)
      if (!project) throw new TakeError('The workstream is not there any more.')
      const line = bullet(text)
      return { to: 'workstream', slug: project.config.slug, line, had: hasLine(project.config.details ?? '', line) }
    }
    case 'folder': {
      const path = getFolderInstructionsPath(place.folder!)
      const line = bullet(text)
      return { to: 'folder', folder: place.folder!, line, had: hasLine(readFileOrEmpty(path), line), isNew: !existsSync(path) }
    }
    case 'memory': {
      const memory = memoryOf(place, place.project)
      const notes = memory.read()
      const raw = memory.written(text, now, [])
      return { to: 'memory', ...(place.project ? { slug: place.project } : {}), raw, at: notes.length, had: notes.some(one => one.raw === raw) }
    }
    case 'skill': {
      const { name, steps } = proposal.skill!
      const policy = currentSkillsPolicy()
      if (policy.failedClosed || !policy.installAllowed || policy.isForbidden(name)) throw new TakeError('The organisation does not allow this skill.')
      const path = skillFile(place, name)
      if (existsSync(path)) throw new TakeError(`There is a skill "${name}" already.`)
      const content = composeNewDraft(name, text, `# ${name}\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`)
      if (draftProblem(content, name, { minSteps: 3 })) throw new TakeError('This skill would not load.')
      return { to: 'file', path, content }
    }
    case 'rule': {
      const name = ruleName(proposal.files!, proposal.id)
      const path = join(getProjectSteeringDir(place.folder!), `${name}.md`)
      const content = serializeSteeringFile({ name, inclusion: 'fileMatch', fileMatchPattern: proposal.files!, body: `${bullet(text)}\n` }, name)
      if (existsSync(path) && readFileOrEmpty(path) !== content) throw new TakeError(`There is a rule "${name}" already.`)
      return { to: 'file', path, content }
    }
    case 'service': return { to: 'service', service: proposal.service!, had: place.services!.isOn(proposal.service!) }
    case 'packages': {
      const path = join(place.folder!, ENVIRONMENT_FILE)
      const before = readFileOrEmpty(path)
      if (readEnvironment({ [ENVIRONMENT_FILE]: before }).problems.length > 0) throw new TakeError(`Something is wrong in ${ENVIRONMENT_FILE}. Repair it first.`)
      const there = packagesIn(place.folder!)
      return { to: 'packages', folder: place.folder!, names: proposal.packages!.filter(name => !there.includes(name)), isNew: !existsSync(path) }
    }
    case 'ask': return { to: 'ask', person, id: proposal.id }
    default: throw new TakeError('This cannot be taken over here.')
  }
}

/** Brings what stands there to where the change wants it: `isBack` takes it out. Done twice, it is done once. The asks of a person are in the workspace's own file. */
export function finishTake(change: LookBackChange, isBack: boolean, place: Pick<TakePlace, 'workspaceRoot' | 'services'>, by?: string): void {
  switch (change.to) {
    case 'workstream': {
      const project = loadProject(place.workspaceRoot, change.slug)
      if (!project || change.had) return
      const details = project.config.details ?? ''
      if (hasLine(details, change.line) !== isBack) return
      updateProject(place.workspaceRoot, change.slug, { details: isBack ? withoutLine(details, change.line) : withLine(details, change.line) })
      return
    }
    case 'folder': {
      if (change.had) return
      const path = getFolderInstructionsPath(change.folder)
      const text = readFileOrEmpty(path)
      if (hasLine(text, change.line) !== isBack) return
      if (!isBack) return void updateFolderInstructions(change.folder, { section: '', content: change.line })
      const left = withoutLine(text, change.line)
      // A file that only this made, and in which nothing else stands, goes as it came
      if (change.isNew && !left.split('\n').some(line => /^\s*[-*•]\s/.test(line))) removeFile(path)
      else atomicWriteFileSync(path, left)
      return
    }
    case 'memory': {
      if (change.had || (change.slug && !loadProject(place.workspaceRoot, change.slug))) return
      const memory = memoryOf(place, change.slug)
      if (memory.read().some(({ raw }) => raw === change.raw) !== isBack) return
      const piece = { raw: change.raw, at: change.at }
      memory.change(isBack ? [piece] : [], isBack ? [] : [piece])
      return
    }
    case 'file': {
      const stands = existsSync(change.path) ? readProjectText(change.path) : null
      if (isBack) {
        if (stands === null) return
        if (stands !== change.content) throw new TakeError('It was changed since then. Change or delete it on its own page.')
        removeFile(change.path)
      } else if (stands === null) {
        mkdirSync(dirname(change.path), { recursive: true })
        atomicWriteFileSync(change.path, change.content)
      }
      if (change.path.endsWith('SKILL.md')) invalidateSkillsCache()
      return
    }
    case 'service': {
      if (!change.had && place.services && place.services.isOn(change.service) === isBack) place.services.set(change.service, !isBack, by)
      return
    }
    case 'packages': return changePackages(change, isBack)
    case 'ask': return
  }
}

const withLine = (text: string, line: string): string => {
  const base = text.replace(/\s+$/, '')
  return !base ? line : /(?:^|\n)[-*•] [^\n]*$/.test(base) ? `${base}\n${line}` : `${base}\n\n${line}`
}
function withoutLine(text: string, line: string): string {
  const lines = text.split('\n')
  const at = lines.findLastIndex(one => one.trim() === line)
  if (at < 0) return text
  // The empty line that stood before it goes with it, when one stands behind it too or nothing does
  const from = !lines[at - 1]?.trim() && !lines[at + 1]?.trim() ? Math.max(0, at - 1) : at
  return [...lines.slice(0, from), ...lines.slice(at + 1)].join('\n')
}
/** A file, and the folder that was made for it when nothing else is in it. */
function removeFile(path: string): void {
  rmSync(path, { force: true })
  try {
    rmdirSync(dirname(path))
  } catch {
    // Something else stands there
  }
}

function changePackages({ folder, names, isNew }: Extract<LookBackChange, { to: 'packages' }>, isBack: boolean): void {
  if (names.length === 0) return
  const path = join(folder, ENVIRONMENT_FILE)
  const doc = parseDocument(readFileOrEmpty(path))
  if (doc.errors.length > 0) throw new TakeError(`Something is wrong in ${ENVIRONMENT_FILE}. Repair it first.`)
  const there = packagesIn(folder)
  const change = names.filter(name => there.includes(name) === isBack)
  if (change.length === 0) return
  let list = doc.get('packages')
  // An empty `{}`, which is what is left when the last thing was taken out, would keep everything on one line
  if (isMap(doc.contents) && doc.contents.items.length === 0) doc.contents.flow = false
  if (!isSeq(list)) {
    const one = typeof list === 'string' ? [list] : []
    list = new YAMLSeq()
    for (const name of one) (list as YAMLSeq).add(doc.createNode(name))
    doc.set('packages', list)
  }
  const packages = list as YAMLSeq
  if (isBack) {
    packages.items = packages.items.filter(item => !change.includes(String((item as { value?: unknown }).value ?? item)))
    if (packages.items.length === 0) doc.delete('packages')
    if (isNew && isMap(doc.contents) && doc.contents.items.length === 0) return removeFile(path)
  } else {
    for (const name of change) packages.add(doc.createNode(name))
  }
  mkdirSync(dirname(path), { recursive: true })
  atomicWriteFileSync(path, doc.toString())
}
