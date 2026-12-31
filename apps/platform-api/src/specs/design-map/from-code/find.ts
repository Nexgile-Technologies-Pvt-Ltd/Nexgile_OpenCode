/**
 * MAP-1, "Update from the code": the parts of a system as its repositories show them, by rules and not by a model, so the same
 * code gives the same parts. What counts is what starts: a service of a compose file or a manifest, a folder with a framework
 * of pages or a server and a start command, a `main` that is no tool. A library is a piece when two parts or more use it.
 *
 * Arrows are what a part waits for or is told to reach (`depends_on`, an address in its settings), the libraries that speak to a
 * known store or system of others, and the packages of the repository it uses. A mainframe has none of these: mainframe.ts
 * reads its jobs and programs.
 *
 * Rather one too few than one that is wrong: tests, examples, tools for building and watching, and migrations are left out.
 */
import type { DesignMapKind } from '@nexgile/platform-client'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { nameKey } from '../build.ts'
import { LINE_CHARS, sentenceLength, shortened } from '../facts.ts'
import { containersOf, isCompose, isManifestFolder, isProcfile, type Container } from './containers.ts'
import { JOB_COMMAND, JOB_NAME, ONE_SHOT, ONE_SHOT_COMMAND, STAND_IN, SYSTEMS, TOOL_IMAGES, type KnownSystem } from './known.ts'
import { isJobSource, isMainframeSource } from './mainframe-files.ts'
import { mainframeParts } from './mainframe.ts'
import { folderOf, isDataUnit, isDelphi, isManifest, join, LEFT_OUT, modulesOf, nameOf, type CodeModule, type RepositoryFiles } from './manifests.ts'
import { folderOfProgram, hasPages, programOf, standsIn, wordsOfFolders } from './programs.ts'

export interface FoundPart {
  /** What it is called, and by what key others are compared with it. */
  name: string
  key: string
  kind: DesignMapKind
  line: string | null
  /** Of a store with a name of its own: what it is a store of, "PostgreSQL". */
  product?: string
  /** Its folders, each with its repository. */
  code: Array<{ repository: string; path: string }>
  /** The keys of what it depends on. */
  uses: string[]
  /** What the files that build and start it call it: `ordering-api`. */
  called?: string
  /** The settings that hold the address of what it depends on, by name. */
  reaches?: Array<{ key: string; setting: string }>
  /** Hosts that nothing in its own repository is called like: another one of the project may have the part (`asOneSystem`). Never stored. */
  open?: Array<{ host: string; setting: string }>
  /** With `deep`: the settings whose address a start file gives, wherever it leads (reached.ts). Never stored. */
  told?: string[]
  /** What goes over the arrows to some of `uses`, as its code shows it (carries.ts). */
  words?: Array<{ key: string; word: string }>
  /** A program of this repository plays it while one develops: it is a system of others when somebody reaches it. */
  standsIn?: true
  /** The places that made an agent conclude that there is such a part; absent for one that the rules found. */
  concludedFrom?: Array<{ repository: string; path: string; line: number | null }>
  /** The files that show it, `owner/name//path`. */
  seenIn: string[]
}

/** Build files of one repository that are read, and characters of one. */
export const FILES_READ = 300
/** Files beside them that say in words what a folder is for. */
const READMES_READ = 40
const README = /(^|\/)readme(\.(md|markdown|txt))?$/i
/** Jobs and programs of a mainframe that are read besides. */
export const MAINFRAME_FILES_READ = { jobs: 200, programs: 300 } as const
export const FILE_BYTES = 256 * 1024
/** Environment files that are written to be copied: they hold no secret. */
const SETTINGS_FILE = /^\.?(env|environment)[.-](example|sample|template|dist)$/

/** Settings of a .NET program, which name the make of its database. */
const NET_SETTINGS = /^(?:web|app)\.config$/i

/**
 * The files of a repository that are read: the ones that build and start it, the texts beside them, then the jobs and programs of a mainframe; of
 * each the ones nearest its root first. `deep` (`specs.full_depth`): the settings of .NET programs too.
 */
export function filesToRead(paths: Iterable<string>, deep = false): string[] {
  const depth = (p: string) => p.split('/').length
  const nearest = (a: string, b: string) => depth(a) - depth(b) || (a < b ? -1 : 1)
  const all = [...paths].filter((p) => !LEFT_OUT.test(p) && !isTestPath(p))
  const hasDelphi = all.some(isDelphi)
  const mainframe = all.filter(isMainframeSource).sort(nearest)
  const builds = all
    .filter((p) => ((hasDelphi && isDataUnit(p)) || isManifest(p) || isCompose(p) || isProcfile(p) || isManifestFolder(p) || SETTINGS_FILE.test(nameOf(p)) || (deep && NET_SETTINGS.test(nameOf(p)))))
    .sort(nearest)
    .slice(0, FILES_READ)
  const folders = new Set([...builds, ...all.filter((p) => nameOf(p) === 'Dockerfile')].map(folderOf))
  const readmes = all.filter((p) => README.test(p) && folders.has(folderOf(p))).sort(nearest).slice(0, READMES_READ)
  return [...builds, ...readmes, ...mainframe.filter(isJobSource).slice(0, MAINFRAME_FILES_READ.jobs), ...mainframe.filter((p) => !isJobSource(p)).slice(0, MAINFRAME_FILES_READ.programs)]
}

const SHORT = new Set(['api', 'ui', 'db', 'crm', 'erp', 'cms', 'sms', 'pdf', 'sso', 'cdn', 'bff', 'cli', 'sdk', 'etl', 'ai', 'hr', 'pos', 'qa', 'sap', 'gui', 'mcp', 'iam', 'it'])
/** A folder's or package's name as people say it: `checkout-service` is "Checkout service", `web-api` "Web API". */
export function titleOf(name: string): string {
  const parts = name.slice(0, 200).replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '')
  const said = parts.map((w, i) => (SHORT.has(w.toLowerCase()) ? w.toUpperCase() : i === 0 ? w[0]!.toUpperCase() + w.slice(1) : /^\p{Lu}+$/u.test(w) ? w : w.toLowerCase()))
  return said.join(' ').slice(0, 80) || name.slice(0, 80)
}

/** When a job runs, in words where the schedule is a plain one. */
export function scheduleWords(cron: string): string {
  const [minute, hour, day, month, weekday] = cron.trim().split(/\s+/)
  const at = `${hour?.padStart(2, '0')}:${minute?.padStart(2, '0')}`
  if (/^\d+$/.test(minute ?? '') && /^\d+$/.test(hour ?? '') && day === '*' && month === '*') return weekday === '*' ? `Runs every day at ${at}` : `Runs at ${at} on the days ${weekday}`
  if (/^\*\/\d+$/.test(minute ?? '') && [hour, day, month, weekday].every((v) => v === '*')) return `Runs every ${minute!.slice(2)} minutes`
  if (/^\d+$/.test(minute ?? '') && [hour, day, month, weekday].every((v) => v === '*')) return 'Runs every hour'
  return `Runs on the schedule ${cron.trim()}`
}

/** What a new project's tool writes there, which says nothing of this one. */
const OF_A_TOOL = /\b(bootstrapped|scaffolded|generated) (with|by|from|using)\b|\bstarter\b|\bboilerplate\b|\btemplate\b|\bthis template\b/i
/** The first sentence of the first text of a README; null when it begins with something else than a few words. */
export function firstWords(markdown: string): string | null {
  const text = markdown.slice(0, 8000).replace(/^\uFEFF/, '').replace(/^---\r?\n[^]*?\n---\s*\n/, '').replace(/<!--[^]*?-->/g, '').replace(/^ {0,3}(`{3,}|~{3,})[^]*?^ {0,3}\1/gm, '').replace(/^ {0,3}(`{3,}|~{3,})[^]*/m, '')
  for (const block of text.split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((l) => !/^\s*(#|=+\s*$|-+\s*$|!\[|\[!\[|<|$)/.test(l))
    if (lines.length === 0 || (lines.length < block.trim().split(/\r?\n/).length && /^\s*(=+|-+)\s*$/m.test(block))) continue
    // a list, a table, a remark or a command is no text
    if (/^\s*([-*+>|$]|\d+[.)]\s)/.test(lines[0]!)) return null
    const plain = plainHeading(lines.join(' ').replace(/\s+/g, ' ')).trim()
    const said = plain.slice(0, sentenceLength(plain))
    return (said.match(/\p{L}{2,}/gu) ?? []).length < 3 || /:$/.test(said) || OF_A_TOOL.test(said) ? null : shortened(said, LINE_CHARS)
  }
  return null
}

/** A line that somebody wrote for a folder, as a box has it. */
export function lineOf(text: string | null): string | null {
  const plain = text === null ? '' : plainHeading(text.replace(/\s+/g, ' ')).trim()
  const said = plain.slice(0, sentenceLength(plain))
  return (said.match(/\p{L}{2,}/gu) ?? []).length < 2 || OF_A_TOOL.test(said) ? null : shortened(said, LINE_CHARS)
}

const systemOf = (test: (s: KnownSystem) => boolean): KnownSystem | null => SYSTEMS.find(test) ?? null
const storeOfImage = (image: string | null): KnownSystem | null => (image === null ? null : systemOf((s) => s.image?.test(image) === true))

interface Draft {
  part: FoundPart
  /** What the repository's files call it. */
  names: Set<string>
  module: CodeModule | null
  /** What its files name: another part, a store. */
  named: Set<string>
  reaches: Container['reaches']
  /** Known systems its libraries and settings speak to. */
  systems: Set<KnownSystem>
}

const settingsIn = (text: string): Map<string, string> => new Map([...text.matchAll(/^(?:export )?([A-Z][A-Z0-9_]*)[ \t]*=(.*)$/gm)].map((m) => [m[1]!, m[2]!.trim().replace(/^["']|["']$/g, '')]))
const systemsOfSettings = (settings: ReadonlyMap<string, string>): KnownSystem[] => {
  const found: KnownSystem[] = []
  for (const [name, value] of settings) {
    const s = systemOf((k) => k.setting?.test(name) === true || (value !== '' && k.scheme?.test(value) === true))
    if (s) found.push(s)
  }
  return found
}

/** A store that is called like one of these carries messages, whatever it is made with. */
const QUEUE_NAME = /^(?:message[-_]?|event[-_]?)?(?:queues?|broker|mq|bus|events?|messages?|topics?)$/i

/** The parts of one repository. `deep` (`specs.full_depth`): what the commands of containers start counts too (programs.ts). */
export function partsOfRepository(repository: string, files: RepositoryFiles, deep = false): FoundPart[] {
  const seen = (path: string) => `${repository}//${path}`
  const modules = modulesOf(files)
  const byFolder = new Map(modules.map((m) => [m.folder, m]))
  const byModuleName = new Map<string, CodeModule>()
  for (const m of modules) for (const n of [...m.names, m.folder]) if (n !== '' && !byModuleName.has(n)) byModuleName.set(n, m)
  const drafts: Draft[] = []
  const taken = new Set<CodeModule>()
  // one program that answers requests and has the pages too is what people use
  const kindOf = (m: CodeModule): DesignMapKind => {
    const kind = m.kind === 'library' ? 'service' : m.kind
    const inner = m.folder === '' ? '' : `${m.folder}/`
    return deep && kind === 'service' && hasPages(m.folder, files.paths) && !modules.some((o) => o !== m && o.kind === 'application' && o.folder.startsWith(inner)) ? 'application' : kind
  }
  const calledIn = (m: CodeModule): string => (m.folder === '' && m.names.length === 0 ? repository.split('/').pop()! : m.title)
  /** `called`: the word in its files that the name is made of. */
  const draft = (name: string, kind: DesignMapKind, line: string | null, file: string, module: CodeModule | null, folder: string | null, called?: string): Draft => {
    const d: Draft = { part: { name, key: nameKey(name), kind, line, code: folder === null ? [] : [{ repository, path: folder }], uses: [], seenIn: [seen(file)], ...(called === undefined ? {} : { called }) }, names: new Set(), module, named: new Set(), reaches: [], systems: new Set() }
    if (module) for (const n of module.names) d.names.add(n)
    drafts.push(d)
    return d
  }

  // what is started: one container after the other, each with the folder it is made from
  const stores = new Map<string, Draft[]>()
  const containers = new Map<string, Container[]>()
  for (const c of containersOf(files.texts)) containers.set(c.name, [...(containers.get(c.name) ?? []), c])
  /** The module a container runs: the one in its folder, else the one that is called like it. */
  const moduleOf = (all: readonly Container[]): CodeModule | null => {
    for (const c of all) {
      const at = c.folder === null ? undefined : byFolder.get(c.folder)
      if (at && !(c.folder === '' && at.kind === 'library')) return at
    }
    const named = (n: string | null) => (n === null ? undefined : modules.find((m) => m.folder !== '' && [nameOf(m.folder), ...m.names].some((x) => nameKey(x) === nameKey(n))))
    const own = named(all[0]!.name) ?? all.map((c) => named(c.image)).find((m) => m !== undefined)
    return own ?? null
  }
  for (const [name, all] of containers) {
    const images = all.map((c) => c.image).filter((i) => i !== null)
    // before the stores: `kafka-ui` is no Kafka
    if (images.some((i) => TOOL_IMAGES.test(i)) && all.every((c) => c.folder === null)) continue
    const store = images.map(storeOfImage).find((s) => s !== null) ?? null
    const settings = new Map(all.flatMap((c) => [...c.settings]))
    const command = all.map((c) => c.command).join(' ')
    if (store) {
      // `orders-db` says more than "PostgreSQL"; `db` does not
      const plain = /^(db|database|data|sql|cache|queue|broker|mq|search|store|storage|s3|bus|events?|messages?|\w*sql|postgres|pg|mongo(db)?|redis|valkey|kafka|rabbitmq|minio|elastic\w*|opensearch)([-_]?(db|server|master|primary|0|1))?$/i.test(name) || nameKey(name) === nameKey(store.name)
      const d = draft(plain ? store.name : titleOf(name), 'store', plain ? store.line : store.name, all[0]!.file, null, null, name)
      if (!plain) d.part.product = store.name
      // values in memory that are called a queue are one
      if (deep && store.name === 'Redis' && QUEUE_NAME.test(name)) Object.assign(d.part, { name: titleOf(name), key: nameKey(name), line: 'Messages between parts', product: store.name })
      d.names.add(name)
      stores.set(store.name, [...(stores.get(store.name) ?? []), d])
      continue
    }
    if (all.every((c) => c.isOnce) || STAND_IN.test(name) || ONE_SHOT.test(name) || (ONE_SHOT_COMMAND.test(command) && !/\b(start|serve|server|gunicorn|uvicorn|runserver)\b/i.test(command))) continue
    const module = moduleOf(all)
    const built = module?.folder ?? all.find((c) => c.folder !== null)?.folder ?? null
    const program = !deep || (built !== null && built !== '') ? null : (all.map((c) => programOf(c.command, c.folder ?? folderOf(c.file), files.paths)).find((p) => p !== null) ?? null)
    if (program !== null && standsIn(program)) {
      const d = draft(titleOf(name), 'outside', null, all[0]!.file, null, null, name)
      d.part.standsIn = true
      d.names.add(name)
      continue
    }
    const started = program === null ? '' : folderOfProgram(program)
    const folder = started === '' ? built : started
    const schedule = all.find((c) => c.schedule !== null)?.schedule ?? null
    const isSecond = module !== null && taken.has(module)
    const isJob = schedule !== null || JOB_COMMAND.test(command) || (JOB_NAME.test(name) && !/api|web|server/i.test(name))
    const kind = isJob ? 'job' : started !== '' && hasPages(started, files.paths) ? 'application' : module ? kindOf(module) : 'service'
    // two containers from one folder are two parts: the site and its worker
    const isPlain = /^(app|web|server|main|service|backend|frontend|web-?app)$/i.test(name)
    const called = module && !isSecond && !(isJob && module.kind !== 'job') && (module.folder !== '' || isPlain) ? calledIn(module) : name
    const line = schedule !== null ? scheduleWords(schedule) : !isSecond && module ? module.line : null
    if (module && !(isJob && module.kind !== 'job' && module.kind !== 'library')) taken.add(module)
    const d = draft(titleOf(called), kind, line, all[0]!.file, module, folder, called)
    d.names.add(name)
    for (const c of all) {
      d.part.seenIn.push(seen(c.file))
      for (const u of c.uses) d.named.add(u)
      d.reaches.push(...c.reaches)
    }
    if (module) d.part.seenIn.push(seen(module.file))
    if (started !== '') d.part.seenIn.push(seen(program!))
    for (const s of systemsOfSettings(settings)) d.systems.add(s)
  }

  // what a folder starts that no container names
  for (const m of modules) {
    if (m.kind === 'library' || taken.has(m)) continue
    draft(titleOf(calledIn(m)), kindOf(m), m.line, m.file, m, m.folder, calledIn(m))
    taken.add(m)
  }
  // an image that is built from a folder without a build file that is known
  for (const path of files.paths) {
    const folder = folderOf(path)
    if (nameOf(path) !== 'Dockerfile' || folder === '' || LEFT_OUT.test(path) || isTestPath(path) || /(^|\/)(docker|infra|deploy|build|ci|\.docker|images?|base|tools?|scripts?)(\/|$)/i.test(folder)) continue
    if (modules.some((m) => m.folder === folder || m.folder.startsWith(`${folder}/`)) || drafts.some((d) => d.part.code.some((c) => c.path === folder))) continue
    draft(titleOf(nameOf(folder)), JOB_NAME.test(nameOf(folder)) ? 'job' : 'service', null, path, null, folder, nameOf(folder))
  }

  // the packages of the repository that a part uses, and theirs in turn
  const parts = drafts.filter((d) => d.part.kind !== 'store')
  const usersOf = new Map<CodeModule, Set<Draft>>()
  const localOf = (m: CodeModule): CodeModule[] => [...m.modules].flatMap((n) => byModuleName.get(n) ?? []).filter((o) => o !== m)
  for (const d of parts) {
    if (!d.module) continue
    for (const m of localOf(d.module)) if (m.kind === 'library') usersOf.set(m, (usersOf.get(m) ?? new Set()).add(d))
    const reached = new Set([d.module])
    for (const m of reached) {
      for (const o of localOf(m)) if (o.kind === 'library') reached.add(o)
      for (const library of m.libraries) {
        const s = systemOf((k) => k.library?.test(library) === true)
        if (s) d.systems.add(s)
      }
    }
  }
  const ofModule = new Map(parts.flatMap((d) => (d.module && taken.has(d.module) ? [[d.module, d] as const] : [])).reverse())
  for (const [m, users] of usersOf) {
    if (users.size < 2) continue
    const d = draft(titleOf(m.title), 'piece', m.line, m.file, m, m.folder, m.title)
    ofModule.set(m, d)
  }
  for (const d of drafts) if (d.module) for (const m of localOf(d.module)) if (ofModule.has(m) && ofModule.get(m) !== d) d.part.uses.push(ofModule.get(m)!.part.key)

  // the settings a part is copied with; those at the root are the only part's
  for (const [path, text] of files.texts) {
    if (!SETTINGS_FILE.test(nameOf(path))) continue
    const at = parts.filter((d) => d.part.code.some((c) => c.path === folderOf(path)))
    for (const d of at.length > 0 ? at : folderOf(path) === '' && parts.length === 1 ? parts : []) for (const s of systemsOfSettings(settingsIn(text))) d.systems.add(s)
  }

  if (deep) for (const d of parts) if (d.reaches.length > 0) d.part.told = [...new Set(d.reaches.filter((r) => r.host !== 'localhost').map((r) => r.setting))]

  // the names become arrows, and the known systems boxes
  const systems = new Map<string, Draft>()
  for (const d of parts) {
    const others = new Set<Draft>()
    for (const n of d.named) {
      const to = drafts.find((o) => o !== d && [...o.names].some((x) => nameKey(x) === nameKey(n)))
      if (!to) {
        const open = d.reaches.filter((r) => r.host === n && !r.isPublic && r.host !== 'localhost')
        if (open.length > 0) d.part.open = [...(d.part.open ?? []), ...open.map(({ host, setting }) => ({ host, setting }))]
        continue
      }
      others.add(to)
      const settings = new Set(d.reaches.filter((r) => r.host === n).map((r) => r.setting))
      if (settings.size > 0) d.part.reaches = [...(d.part.reaches ?? []), ...[...settings].map((setting) => ({ key: to.part.key, setting }))]
    }
    for (const s of d.systems) {
      const known = stores.get(s.name) ?? []
      // of two databases of one make, the libraries do not say which
      if (known.length > 1 || known.some((k) => others.has(k))) continue
      let to = known[0] ?? systems.get(s.name)
      if (!to) systems.set(s.name, (to = draft(s.name, s.kind, s.line, d.module?.file ?? d.part.seenIn[0]!.split('//')[1]!, null, null)))
      others.add(to)
    }
    for (const o of others) d.part.uses.push(o.part.key)
  }
  // what a build file does not say in words, the text beside it may
  const readmes = new Map([...files.texts].flatMap(([path, text]) => (README.test(path) ? [[folderOf(path), text] as const] : [])))
  for (const { part } of drafts) if (part.line === null && part.code[0]) part.line = firstWords(readmes.get(part.code[0].path) ?? '')
  if (deep) {
    // one text at the root often has a line for each folder
    const folders = wordsOfFolders(readmes.get('') ?? '')
    for (const { part } of drafts) if (part.line === null && part.code[0]) part.line = lineOf(folders.get(part.code[0].path) ?? null)
  }
  return [...drafts.map((d) => d.part), ...mainframeParts(repository, files)]
}

const ORDER: readonly DesignMapKind[] = ['person', 'application', 'service', 'job', 'store', 'outside', 'piece']
/** One part that two repositories, or two files, show is one; in the order of the map. */
export function joined(parts: readonly FoundPart[]): FoundPart[] {
  const byKey = new Map<string, FoundPart>()
  for (const p of parts) {
    const known = byKey.get(p.key)
    if (!known) {
      byKey.set(p.key, { ...p, code: [...p.code], uses: [...p.uses], seenIn: [...p.seenIn], ...(p.reaches ? { reaches: [...p.reaches] } : {}), ...(p.words ? { words: [...p.words] } : {}), ...(p.open ? { open: [...p.open] } : {}), ...(p.told ? { told: [...p.told] } : {}) })
      continue
    }
    known.line ??= p.line
    if (known.kind === 'piece') known.kind = p.kind
    known.code.push(...p.code)
    known.uses.push(...p.uses)
    known.seenIn.push(...p.seenIn)
    if (p.called !== undefined) known.called ??= p.called
    if (p.reaches) known.reaches = [...(known.reaches ?? []), ...p.reaches]
    if (p.words) known.words = [...(known.words ?? []), ...p.words]
    if (p.open) known.open = [...(known.open ?? []), ...p.open]
    if (p.told) known.told = [...(known.told ?? []), ...p.told]
  }
  for (const p of byKey.values()) {
    const at = new Set<string>()
    p.code = p.code.filter((c) => !at.has(join(c.repository, c.path)) && at.add(join(c.repository, c.path)))
    p.uses = [...new Set(p.uses)].filter((u) => u !== p.key)
    p.seenIn = [...new Set(p.seenIn)]
  }
  return [...byKey.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.key < b.key ? -1 : 1))
}

/** The parts of a system in its repositories: applications first, then services, jobs, stores, systems of others and pieces, each by name. */
export const findParts = (repositories: ReadonlyArray<{ name: string; files: RepositoryFiles }>): FoundPart[] => joined(repositories.flatMap((r) => partsOfRepository(r.name, r.files)))

/**
 * DGN-1: the parts of all repositories of a project as one system. A service of one repository that is told to reach a host which another
 * repository starts gets its arrow, and nothing of an address is left in it.
 */
export function asOneSystem(parts: readonly FoundPart[]): FoundPart[] {
  const all = joined(parts)
  const byName = new Map<string, FoundPart | null>()
  // a name that two parts have says nothing
  for (const p of all) for (const key of new Set([p.key, ...(p.called === undefined ? [] : [nameKey(p.called)])])) byName.set(key, byName.has(key) ? null : p)
  return all.map(({ open, ...p }) => {
    for (const { host, setting } of open ?? []) {
      const to = byName.get(nameKey(host))
      if (!to || to.key === p.key) continue
      if (!p.uses.includes(to.key)) p.uses.push(to.key)
      p.reaches = [...(p.reaches ?? []), { key: to.key, setting }]
    }
    return p
  })
}
