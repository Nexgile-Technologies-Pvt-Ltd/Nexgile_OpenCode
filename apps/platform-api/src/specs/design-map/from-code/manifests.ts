/**
 * MAP-1: what the build files of a repository say of its folders: each `package.json`, `pom.xml`, `build.gradle`, `pyproject.toml`,
 * `go.mod`, `*.csproj` and so on is one module, with what it depends on, inside the repository and outside it, and whether it is
 * something that runs. Pure: the texts are given. A file that does not read is no module; nothing is run.
 */
import { withoutNotes } from '@nexgile/shared/codebase-index/pascal-symbols'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { JOB_FRAMEWORKS, JOB_NAME, PAGE_FRAMEWORKS, PAGE_LIBRARIES, SERVICE_FRAMEWORKS } from './known.ts'

export type ModuleKind = 'application' | 'service' | 'job' | 'library'

export interface CodeModule {
  /** From the repository's root; '' for the root itself. */
  folder: string
  /** What others in the repository call it: a package's name, an artifact, a project file. */
  names: string[]
  kind: ModuleKind
  /** The words for it: the last part of the package's name, or the folder. */
  title: string
  line: string | null
  /** Libraries, as their package managers name them. */
  libraries: Set<string>
  /** Other modules, by name or by folder. */
  modules: Set<string>
  file: string
}

/** The repository's files, and the texts of those that were read. */
export interface RepositoryFiles {
  paths: ReadonlySet<string>
  texts: ReadonlyMap<string, string>
}

/** Folders that are no part of the product. */
export const LEFT_OUT = /(^|\/)(node_modules|vendor|third[_-]?party|dist|out|target|\.git|\.github|\.devcontainer|examples?|samples?|demos?|fixtures?|templates?|playgrounds?|benchmarks?|docs?|documentation|e2e|storybook|\.storybook|website-old)(\/|$)/i

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const join = (folder: string, path: string): string => {
  const out: string[] = folder === '' ? [] : folder.split('/')
  for (const step of path.split('/')) {
    if (step === '' || step === '.') continue
    if (step === '..') out.pop()
    else out.push(step)
  }
  return out.join('/')
}

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const keys = (v: unknown): string[] => Object.keys(record(v))
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
const some = (names: Iterable<string>, pattern: RegExp): boolean => [...names].some((n) => pattern.test(n))

/** Whether the folder has one of these files, below it as deep as they say. */
function has(files: RepositoryFiles, folder: string, ...names: string[]): boolean {
  return names.some((n) => files.paths.has(folder === '' ? n : `${folder}/${n}`))
}
/** Whether a file below the folder is called like this. */
function below(files: RepositoryFiles, folder: string, pattern: RegExp): boolean {
  const start = folder === '' ? '' : `${folder}/`
  for (const path of files.paths) if (path.startsWith(start) && pattern.test(path.slice(start.length))) return true
  return false
}

/** What a folder that runs is, by its libraries and its name. */
function runs(libraries: Iterable<string>, name: string, page: boolean): Exclude<ModuleKind, 'library'> | null {
  const all = [...libraries]
  if (some(all, PAGE_FRAMEWORKS) || (page && some(all, PAGE_LIBRARIES))) return 'application'
  if (some(all, SERVICE_FRAMEWORKS)) return JOB_NAME.test(name) && !/api|web|server|service/i.test(name) ? 'job' : 'service'
  return some(all, JOB_FRAMEWORKS) || JOB_NAME.test(name) ? 'job' : null
}

// ── one reader for each kind of build file ──────────────────────────────────

type Reader = (at: { path: string; folder: string; source: string; files: RepositoryFiles }) => CodeModule[]

const lastPart = (name: string): string => name.replace(/^@[^/]+\//, '').split(/[/:]/).pop()!

const packageJson: Reader = ({ path, folder, source, files }) => {
  const p = record(JSON.parse(source))
  const own = { ...record(p.dependencies), ...record(p.optionalDependencies) }
  const dev = record(p.devDependencies)
  const scripts = record(p.scripts)
  const name = text(p.name) ?? nameOf(folder)
  const title = lastPart(name)
  const start = ['start', 'start:prod', 'serve', 'dev', 'preview'].map((s) => text(scripts[s])).filter((s) => s !== null)
  const libraries = new Set(Object.keys(own))
  // the tools of pages are often build tools; everything else of the build is no part of what runs
  for (const d of Object.keys(dev)) if (/^(astro|@sveltejs\/kit|electron|svelte|@angular\/core|next|nuxt)$/.test(d)) libraries.add(d)
  const page = has(files, folder, 'index.html', 'public/index.html', 'src/index.html', 'src/app.html', 'app/index.html')
  const isLibrary = (p.exports !== undefined || p.main !== undefined || p.module !== undefined || p.types !== undefined || Object.keys(record(p.peerDependencies)).length > 0) && !page
  const kind = page || Object.keys(own).some((d) => PAGE_FRAMEWORKS.test(d)) || !start.some((s) => /(^|\s)electron(\s|$)/.test(s)) ? runs(libraries, title, page) : 'application'
  // the root of a workspace only holds the others together, unless it starts something itself
  const holds = p.workspaces !== undefined || has(files, folder, 'pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json')
  const starts = start.length > 0 || has(files, folder, 'Dockerfile', 'server.js', 'src/server.ts', 'src/main.ts')
  const isRunning = kind !== null && starts && !(isLibrary && start.length === 0) && !(holds && !page && folder === '' && !some(Object.keys(own), SERVICE_FRAMEWORKS) && !some(Object.keys(own), PAGE_FRAMEWORKS))
  // a server written without a framework: something starts it, and it has a file to start with
  const plain = !isRunning && !holds && kind === null && !isLibrary && start.some((s) => /\b(node|bun|tsx|ts-node|nodemon|deno|wrangler)\b/.test(s)) && has(files, folder, 'server.js', 'server.ts', 'src/server.ts', 'src/server.js', 'src/main.ts', 'src/main.js', 'src/index.ts', 'src/index.js', 'index.js', 'index.ts', 'main.ts')
  return [{ folder, names: [name], kind: isRunning ? kind : plain ? 'service' : 'library', title, line: text(p.description), libraries, modules: new Set(Object.keys({ ...own, ...dev })), file: path }]
}

const PYTHON_NAME = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/
const python: Reader = ({ path, folder, source, files }) => {
  const file = nameOf(path)
  const libraries = new Set<string>()
  const take = (requirement: string) => {
    const name = PYTHON_NAME.exec(requirement)?.[1]
    if (name) libraries.add(name.toLowerCase().replace(/[._]/g, '-'))
  }
  let name: string | null = null
  let line: string | null = null
  if (file.endsWith('.txt')) for (const l of source.split('\n')) if (!/^\s*[#-]/.test(l)) take(l)
  if (file === 'Pipfile') for (const l of (source.split('[packages]')[1] ?? '').split('\n[')[0]!.split('\n')) take(l)
  if (file === 'pyproject.toml') {
    const p = record(Bun.TOML.parse(source))
    const project = record(p.project)
    const poetry = record(record(p.tool).poetry)
    name = text(project.name) ?? text(poetry.name)
    line = text(project.description) ?? text(poetry.description)
    for (const d of Array.isArray(project.dependencies) ? project.dependencies : []) if (typeof d === 'string') take(d)
    for (const d of keys(poetry.dependencies)) if (d !== 'python') take(d)
  }
  const entry = has(files, folder, 'manage.py', 'main.py', 'app.py', 'wsgi.py', 'asgi.py', 'server.py', 'app/main.py', 'src/main.py') || below(files, folder, /(^|\/)(wsgi|asgi|main|app)\.py$/)
  const title = name ?? nameOf(folder)
  const kind = runs(libraries, title, false)
  return [{ folder, names: name ? [name] : [], kind: kind !== null && entry ? kind : 'library', title, line, libraries, modules: new Set(libraries), file: path }]
}

// The texts come from other people's repositories: each reader below goes through a text once, however it is written.
/** What stands between `<tag>` and `</tag>`, each time. */
const inside = (xml: string, name: string): string[] => xml.split(`<${name}>`).slice(1).map((rest) => rest.split(`</${name}>`, 1)[0]!)
/** The text without what stands between them. */
const without = (xml: string, name: string): string => xml.split(`<${name}>`).map((part, i) => (i === 0 || !part.includes(`</${name}>`) ? part : part.slice(part.lastIndexOf(`</${name}>`) + name.length + 3))).join(' ')
/** `<tag>value</tag>` of an XML text, the first one. */
const tag = (xml: string, name: string): string | null => text(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1])

const JAVA_START = /(^|\/)src\/main\/(java|kotlin)\/.*(Application|Main|App)\.(java|kt)$/
/** The nearest modules below a folder answer for the files in them: a parent does not start what its child does. */
const java: Reader = ({ path, folder, source, files }) => {
  const isMaven = nameOf(path) === 'pom.xml'
  const own = isMaven ? without(without(source, 'parent'), 'dependencyManagement') : source
  const libraries = new Set<string>()
  const modules = new Set<string>()
  if (isMaven) {
    for (const dependency of inside(own, 'dependency')) {
      const artifact = tag(dependency, 'artifactId')
      if (artifact && tag(dependency, 'scope') !== 'test') {
        libraries.add(artifact)
        modules.add(artifact)
      }
    }
  } else {
    for (const m of own.matchAll(/^[ \t]*(\w+) ?\(? ?["'][\w.-]+:([\w.-]+)(?::[^"']*)?["']/gm)) if (!/^test/i.test(m[1]!)) libraries.add(m[2]!)
    for (const m of own.matchAll(/project\( ?(?:path: ?)?["']:([\w:.-]+)["']/g)) modules.add(m[1]!.split(':').pop()!)
  }
  const outer = isMaven ? ['dependency', 'dependencies', 'build', 'profiles'].reduce(without, own) : ''
  const artifact = isMaven ? tag(outer, 'artifactId') : null
  if (isMaven && tag(outer, 'packaging') === 'pom') return []
  const title = artifact ?? nameOf(folder)
  const starts = below(files, folder, JAVA_START) || tag(outer, 'packaging') === 'war'
  const kind = runs(libraries, title, false)
  const isAndroid = has(files, folder, 'src/main/AndroidManifest.xml')
  return [{ folder, names: [title, nameOf(folder)], kind: isAndroid ? 'application' : starts ? (kind ?? 'service') : 'library', title, line: isMaven ? tag(outer, 'description') : null, libraries, modules, file: path }]
}

const go: Reader = ({ path, folder, source, files }) => {
  const module = /^module\s+(\S+)/m.exec(source)?.[1] ?? nameOf(folder)
  const libraries = new Set([...source.matchAll(/^[ \t]*(?:require +)?([a-z0-9.-]+\.[a-z]+\/\S+) +v\d(.*)$/gm)].flatMap((m) => (m[2]!.includes('// indirect') ? [] : [m[1]!.replace(/\/v\d+$/, '')])))
  const start = folder === '' ? '' : `${folder}/`
  const commands = [...files.paths].flatMap((p) => (p.startsWith(start) ? (/^cmd\/([^/]+)\/main\.go$/.exec(p.slice(start.length))?.[1] ?? []) : []))
  const base = { names: [module, lastPart(module)], line: null, libraries, modules: libraries, file: path }
  if (commands.length > 0) {
    // the tools of a developer are commands too
    return commands.map((c) => ({ ...base, names: [c], folder: `${start}cmd/${c}`, title: c, kind: /(^|[-_])(cli|ctl|tool|gen|migrate|migrations|seed)([-_]|$)|ctl$/.test(c) ? ('library' as const) : JOB_NAME.test(c) ? ('job' as const) : ('service' as const) }))
  }
  return [{ ...base, folder, title: lastPart(module), kind: has(files, folder, 'main.go') ? (runs(libraries, lastPart(module), false) ?? 'service') : 'library' }]
}

const dotnet: Reader = ({ path, folder, source, files }) => {
  const name = nameOf(path).replace(/\.(cs|fs|vb)proj$/, '')
  const libraries = new Set([...source.matchAll(/<PackageReference\s[^<>]*Include="([^"]+)"/g)].map((m) => m[1]!))
  const modules = new Set([...source.matchAll(/<ProjectReference\s[^<>]*Include="([^"]+)"/g)].map((m) => join(folder, folderOf(m[1]!.replaceAll('\\', '/')))))
  const sdk = /<Project\s[^<>]*Sdk="([^"]+)"/.exec(source)?.[1] ?? ''
  // its settings name the make of the database; nothing else of them is looked at
  for (const file of ['Web.config', 'web.config', 'App.config', 'app.config']) for (const m of (files.texts.get(join(folder, file)) ?? '').matchAll(/\bprovider(?:Name)?\s*=\s*"?([A-Za-z][\w.]{3,60})/g)) libraries.add(m[1]!)
  const isTest = /<IsTestProject>\s*true/i.test(source) || some(libraries, /^(xunit|nunit|mstest)/i)
  const isPage = /BlazorWebAssembly/i.test(sdk) || some(libraries, /WebAssembly$|\.Maui/i) || /<UseWPF>true|<UseWindowsForms>true/i.test(source) || has(files, folder, 'App.razor', 'Components/App.razor')
  // before .NET Core a site had no word for it in its project file: the settings of the web server stand beside it
  const isOldSite = !/Sdk\.Web$/i.test(sdk) && has(files, folder, 'Web.config', 'web.config')
  const hasPages = isOldSite && [...files.paths].some((p) => (folder === '' || p.startsWith(`${folder}/`)) && /\.(aspx|cshtml|vbhtml|master)$/i.test(p))
  const kind: ModuleKind = isTest ? 'library' : isPage || hasPages ? 'application' : /Sdk\.Web$/i.test(sdk) || isOldSite ? 'service' : /Sdk\.Worker$/i.test(sdk) || (/<OutputType>\s*Exe/i.test(source) && (JOB_NAME.test(name) || some(libraries, JOB_FRAMEWORKS))) ? 'job' : 'library'
  return [{ folder, names: [name, folder], kind, title: name.split('.').slice(-1)[0]!.length > 3 ? name.split('.').slice(-1)[0]! : name, line: tag(source, 'Description'), libraries, modules, file: path }]
}

const ruby: Reader = ({ path, folder, source, files }) => {
  const libraries = new Set([...source.matchAll(/^[ \t]*gem +["']([^"']+)["']/gm)].map((m) => m[1]!))
  const title = nameOf(folder)
  return [{ folder, names: [], kind: has(files, folder, 'config.ru', 'config/application.rb') ? (runs(libraries, title, false) ?? 'service') : 'library', title, line: null, libraries, modules: new Set(), file: path }]
}

const php: Reader = ({ path, folder, source, files }) => {
  const p = record(JSON.parse(source))
  const libraries = new Set(keys(p.require))
  const title = lastPart(text(p.name) ?? nameOf(folder))
  return [{ folder, names: text(p.name) ? [text(p.name)!] : [], kind: has(files, folder, 'artisan', 'bin/console', 'public/index.php', 'index.php') ? (runs(libraries, title, false) ?? 'service') : 'library', title, line: text(p.description), libraries, modules: new Set(libraries), file: path }]
}

const rust: Reader = ({ path, folder, source, files }) => {
  const p = record(Bun.TOML.parse(source))
  const own = record(p.package)
  const name = text(own.name)
  if (!name) return []
  const dependencies = record(p.dependencies)
  const libraries = new Set(Object.keys(dependencies))
  const modules = new Set(Object.entries(dependencies).flatMap(([n, d]) => (text(record(d).path) ? [n] : [])))
  const kind = has(files, folder, 'src/main.rs') ? runs(libraries, name, false) : null
  return [{ folder, names: [name], kind: kind ?? 'library', title: name, line: text(own.description), libraries, modules, file: path }]
}

const dart: Reader = ({ path, folder, source, files }) => {
  const p = record(Bun.YAML.parse(source))
  const libraries = new Set(keys(p.dependencies))
  const name = text(p.name) ?? nameOf(folder)
  return [{ folder, names: [name], kind: libraries.has('flutter') && has(files, folder, 'lib/main.dart') ? 'application' : 'library', title: name, line: text(p.description), libraries, modules: libraries, file: path }]
}

const DELPHI = /\.(dpr|lpr)$/i
/** A unit that opens the database, by the names such units have. */
const DATA_UNIT = /^(u?(dm|db|data)\w*|\w*(dm|datamodule|database|connection))\.pas$/i
export const isDelphi = (path: string): boolean => DELPHI.test(path)
export const isDataUnit = (path: string): boolean => DATA_UNIT.test(nameOf(path))
/** The names in the `uses` of a source of Pascal; its notes and texts are blank. */
const unitsOf = (bare: string): string[] => [...bare.matchAll(/\buses\b([^;]*);/gi)].flatMap((m) => m[1]!.split(',').flatMap((u) => /^\s*([\p{L}_][\p{L}\p{N}_.]*)/u.exec(u)?.[1] ?? []))

/** A project of Delphi or Lazarus. It names its units, and the one that opens the database names the database's library. */
const delphi: Reader = ({ path, folder, source, files }) => {
  const bare = withoutNotes(source.split(/\r\n|\r|\n/)).join('\n')
  const [, what, own] = /^\s*(program|library)\s+([\p{L}_][\p{L}\p{N}_.]*)/iu.exec(bare) ?? []
  const name = own ?? nameOf(path).replace(DELPHI, '')
  const units = unitsOf(bare)
  const inIt = new Set(units.map((u) => `${u.toLowerCase()}.pas`))
  const below = folder === '' ? '' : `${folder}/`
  const data = [...files.texts].filter(([at]) => isDataUnit(at) && at.startsWith(below) && inIt.has(nameOf(at).toLowerCase()))
  const libraries = new Set([...units, ...data.flatMap(([, text]) => unitsOf(withoutNotes(text.split(/\r\n|\r|\n/)).join('\n')))])
  const isConsole = /\{\$APPTYPE\s+CONSOLE\}/i.test(source)
  const kind: ModuleKind = what?.toLowerCase() === 'library' ? 'library' : some(libraries, /^(vcl\.)?svcmgr$/i) ? 'service' : isConsole || JOB_NAME.test(name) ? 'job' : 'application'
  return [{ folder, names: [name], kind, title: name, line: null, libraries, modules: new Set(), file: path }]
}

/** A project of Visual Basic 6. */
const visualBasic: Reader = ({ path, folder, source }) => {
  const setting = (key: string) => text(new RegExp(`^${key}=[ \\t]*"?([^"\\r\\n]*)`, 'im').exec(source)?.[1])
  const name = setting('Name') ?? nameOf(path).replace(/\.vbp$/i, '')
  const type = setting('Type')
  if (type === null) return []
  return [{ folder, names: [name], kind: /^exe$/i.test(type) ? 'application' : 'library', title: name, line: setting('VersionFileDescription'), libraries: new Set(), modules: new Set(), file: path }]
}

/** Files that say each for itself what one program is, however many stand in one folder. */
const ONE_PROGRAM = /\.(dpr|lpr|vbp)$/i

const READERS: ReadonlyArray<[RegExp, Reader]> = [
  [/^package\.json$/, packageJson],
  [/^(pyproject\.toml|requirements\.txt|Pipfile)$/, python],
  [/^(pom\.xml|build\.gradle(\.kts)?)$/, java],
  [/^go\.mod$/, go],
  [/\.(cs|fs|vb)proj$/, dotnet],
  [/^Gemfile$/, ruby],
  [/^composer\.json$/, php],
  [/^Cargo\.toml$/, rust],
  [/^pubspec\.yaml$/, dart],
  [DELPHI, delphi],
  [/\.vbp$/i, visualBasic],
]

export const isManifest = (path: string): boolean => READERS.some(([name]) => name.test(nameOf(path)))

/** Folder names that say what a program is made of, not what it is for. */
const PLAIN_PACKAGE = /^(com|org|net|io|de|fr|uk|co|eu|main|app|application|web|webapp|site|src|impl|api|rest|core|common|server|backend|controllers?|services?|java|kotlin)$/i
/**
 * Java and Kotlin without a build file, as systems are handed over whose build stayed on somebody's machine: a source folder
 * is a module when a class that answers requests, or the folder of a web application, says that it runs.
 */
function withoutBuildFile(files: RepositoryFiles, known: ReadonlyMap<string, CodeModule>): CodeModule[] {
  const sources = new Map<string, string[]>()
  for (const path of files.paths) {
    const at = /^(?:(.*)\/)?(?:src\/main\/(?:java|kotlin)\/.+\.(?:java|kt)|(?:WebContent|src\/main\/webapp|WebRoot)\/WEB-INF\/web\.xml)$/.exec(path)
    if (at && !LEFT_OUT.test(path) && !isTestPath(path)) sources.set(at[1] ?? '', [...(sources.get(at[1] ?? '') ?? []), path])
  }
  return [...sources].flatMap(([folder, paths]) => {
    if ([...known.keys()].some((f) => f === '' || folder === f || folder.startsWith(`${f}/`) || f.startsWith(folder === '' ? '' : `${folder}/`))) return []
    const web = paths.find((p) => p.endsWith('/web.xml'))
    const answers = paths.filter((p) => /(Controller|Resource|Servlet|Endpoint)\.(java|kt)$/.test(p)).sort()[0]
    const file = web ?? answers
    if (file === undefined) return []
    // the packages that all classes share
    const packages = paths.filter((p) => p !== web).map((p) => folderOf(p).split('/'))
    const shared = (packages[0] ?? []).filter((step, i) => packages.every((p) => p[i] === step))
    const about = shared.slice(folder === '' ? 3 : folder.split('/').length + 3).findLast((step) => !PLAIN_PACKAGE.test(step)) ?? (PLAIN_PACKAGE.test(nameOf(folder)) ? '' : nameOf(folder))
    return [{ folder, names: about === '' ? [] : [about], kind: web ? ('application' as const) : ('service' as const), title: about, line: null, libraries: new Set<string>(), modules: new Set<string>(), file }]
  })
}

/** Every module of the repository, by its folder; of two build files in one folder the one that runs something. */
export function modulesOf(files: RepositoryFiles): CodeModule[] {
  const found = new Map<string, CodeModule>()
  for (const path of [...files.texts.keys()].sort()) {
    const read = READERS.find(([name]) => name.test(nameOf(path)))?.[1]
    if (!read) continue
    let modules: CodeModule[]
    try {
      modules = read({ path, folder: folderOf(path), source: files.texts.get(path)!, files })
    } catch {
      // a build file that does not read says nothing
      continue
    }
    for (const m of modules) {
      const known = found.get(m.folder)
      if (!known) found.set(m.folder, m)
      else if (ONE_PROGRAM.test(known.file) && ONE_PROGRAM.test(m.file)) found.set(m.file, m)
      else {
        // `requirements.txt` beside `pyproject.toml`: one module
        const more = known.kind === 'library' && m.kind !== 'library' ? m : known
        found.set(m.folder, { ...more, names: [...new Set([...known.names, ...m.names])], line: known.line ?? m.line, libraries: new Set([...known.libraries, ...m.libraries]), modules: new Set([...known.modules, ...m.modules]) })
      }
    }
  }
  for (const m of withoutBuildFile(files, found)) found.set(m.folder, m)
  return [...found.values()].sort((a, b) => (a.folder < b.folder ? -1 : 1))
}
