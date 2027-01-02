/**
 * What the folders of the agent plan may import (AFD-2, ADR 0033).
 *
 *   bun scripts/ci/agent-packages-scope.ts      prints what is wrong, exits 1 if there is something
 *
 * The Runtime runs alone in a customer's network, so it must never load the coding agent, not even through another package. `RULES` has a
 * row for each folder, and `INNER_RULES` one for each border within the Runtime. This reads every import of the folders, static and
 * dynamic, with the TypeScript parser, and follows the packages of this repository file by file to the end. Then it reads what each
 * `package.json` brings: all files of the packages of this repository, and the packages of npm that are installed.
 *
 * It cannot see what a package of npm does by itself. scripts/__tests__/agent-packages-scope.test.ts runs it on the repository, and on made-up folders.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, posix, resolve } from 'node:path'
import ts from 'typescript'
import { productionDependencies } from '../licenses/collect'

/** What only tests may import out of their own folder: nothing of it is ever part of a program. */
const MADE_UP = ['infra/dev', 'infra/acceptance']

export interface FolderRule {
  /** The packages of this repository that it may import, and what they bring. */
  may: string[]
  /** Those that only the types may be taken of (`import type`): nothing of them is there at run time. */
  typesOnly?: string[]
  /** Programs that it has to run without: neither their modules nor their global names. Its tests and what lies beside `src` may use them. */
  without?: Array<'bun' | 'node'>
  /** Packages in `may` that it must not name in `dependencies`, because they would bring too much there. As `devDependencies` they are built in. */
  onlyBuiltIn?: string[]
}

/** The folders and their borders. A new row, or a new name in one, needs its reason in the issue that adds it. */
export const RULES: Record<string, FolderRule> = {
  'packages/agent-spec': { may: [], without: ['bun', 'node'] },
  'packages/agent-ontology': { may: ['@nexgile/agent-spec'], without: ['bun', 'node'] },
  // One question over several sources (#2424): the plan, the closed process and the match of records. The Runtime loads it in a customer's house
  // Of the Runtime it takes only the processes with limits (`own-process`): SELF_CONTAINED says so (#2457). Those end a reader of documents too, so they know its package
  'packages/data-across': { may: ['@nexgile/agent-spec', '@nexgile/agent-ontology', '@nexgile/agent-runtime', '@nexgile/file-readers'] },
  // Descriptions of outside systems (#2011): Studio's pages, the kits and the Runtime read them, so they load nothing and call nobody
  'packages/agent-connectors': { may: ['@nexgile/agent-spec'], without: ['bun', 'node'] },
  // A workflow as a picture (#2048), and the pane with the sheets of an agent beside a chat (#2176): the pages of Studio and of the Console draw them, so both show
  // the same. A cell of a sheet reads like one of a figure, whose words are in @nexgile/ui: only files of it that reach neither @nexgile/shared nor @nexgile/core
  'packages/agent-picture': { may: ['@nexgile/agent-spec', '@nexgile/ui'], without: ['bun', 'node'], onlyBuiltIn: ['@nexgile/ui'] },
  // @nexgile/redaction imports nothing. @nexgile/db takes it to keep secrets out of its rows. @nexgile/text-vectors and @nexgile/text-recognition import
  // nothing of ours: the model for the search by meaning and the text of scans, which Specs has too (#1994, #2023). @nexgile/file-readers brings @nexgile/sheet-cells
  // alone: a file has the same text in Specs and for an agent (#2024). @nexgile/document-systems brings @nexgile/file-readers alone: the readers of SharePoint,
  // Google Drive, Confluence and Notion of Specs, whose documents a knowledge base of the Runtime holds too (#2001). @nexgile/diagram-source imports nothing: what the
  // source of a diagram has to be before it is drawn, in the documents of Specs and in a sheet of an agent (#2176). @nexgile/protect brings @nexgile/agent-spec alone:
  // what a step locks and signs, which the Runtime does and Studio tries with made-up keys (#2169)
  'packages/agent-runtime': { may: ['@nexgile/agent-spec', '@nexgile/agent-ontology', '@nexgile/agent-connectors', '@nexgile/data-across', '@nexgile/db', '@nexgile/diagram-source', '@nexgile/document-systems', '@nexgile/file-readers', '@nexgile/protect', '@nexgile/redaction', '@nexgile/sheet-cells', '@nexgile/text-recognition', '@nexgile/text-vectors'] },
  'packages/adk': { may: ['@nexgile/agent-spec', '@nexgile/agent-ontology', '@nexgile/agent-connectors'], without: ['bun'] },
  'apps/agent-runtime': { may: ['@nexgile/agent-spec', '@nexgile/agent-ontology', '@nexgile/agent-connectors', '@nexgile/agent-runtime', '@nexgile/adk', '@nexgile/data-across', '@nexgile/db', '@nexgile/diagram-source', '@nexgile/document-systems', '@nexgile/file-readers', '@nexgile/protect', '@nexgile/redaction', '@nexgile/sheet-cells', '@nexgile/text-recognition', '@nexgile/text-vectors'] },
  // Only files of @nexgile/ui that reach neither @nexgile/shared nor @nexgile/core, such as its tokens.css. The catalogue of ready connections is
  // the same in the page and in the program that serves it (#2011)
  'apps/agent-console': { may: ['@nexgile/agent-spec', '@nexgile/agent-connectors', '@nexgile/agent-picture', '@nexgile/ui'], typesOnly: ['@nexgile/agent-runtime'], onlyBuiltIn: ['@nexgile/ui'] },
}

/** Something that only some files may import. The tests of the new folders always may, and so may a folder its own files. */
export interface InnerRule {
  /** A folder of the repository, or the name of a package of npm. */
  what: string
  /** Who may: folders. */
  by: string[]
  /** Single files that may too, for a reason of their own. */
  also?: string[]
  why: string
}

/** Code that stands for itself: beside its own files it imports only what is named here. */
export interface SelfContained {
  /** A folder or a file. */
  path: string
  /** Folders of the repository, or names of packages. */
  may: string[]
  why: string
}

/** Borders within the Runtime. The issues of its parts add theirs. */
export const INNER_RULES: InnerRule[] = [
  {
    what: 'packages/agent-runtime/src/connectors',
    // apps/agent-runtime makes the connectors and hands them to the gateway
    by: ['packages/agent-runtime/src/gateway', 'apps/agent-runtime/src'],
    // a memory service is no business system: an administrator has connected it for the whole area, and no agent calls it. These two take the client of MCP, and the
    // words for a line that breaks (#2166)
    also: ['packages/agent-runtime/src/agent-memory/service/http.ts', 'packages/agent-runtime/src/agent-memory/service/mcp/server.ts'],
    why: 'only the gateway calls a business system',
  },
  {
    what: 'packages/agent-runtime/src/testing',
    by: [],
    why: 'a double must not get into the Runtime',
  },
  {
    what: 'packages/agent-spec/src/testing',
    by: [],
    why: 'a made-up value must not get into a program',
  },
  { what: '@dbos-inc/dbos-sdk', by: ['packages/agent-runtime/src/engine'], why: 'one adapter knows the library of the engine, so that another one can take its place (ADR 0034)' },
]

export const SELF_CONTAINED: SelfContained[] = [
  { path: 'packages/data-across/src', may: ['@nexgile/agent-spec', '@nexgile/agent-ontology', 'packages/agent-runtime/src/own-process', '@duckdb/node-api', 'zod', 'bun', 'bun:ffi', 'node:os', 'node:url'], why: 'the Runtime and the platform load it, and neither should get the other with it' },
  { path: 'packages/agent-runtime/src/contracts', may: [], why: 'the shared interfaces know no engine, no vendor and no database' },
  { path: 'packages/agent-runtime/src/interpreter/next.ts', may: ['@nexgile/agent-spec'], why: 'the next steps follow from the package and the finished steps alone, without an engine, a clock or a network' },
  { path: 'packages/agent-runtime/src/chat', may: ['@nexgile/agent-spec', '@nexgile/agent-connectors', 'packages/file-readers/src/html-dom.ts', 'fflate', 'jose', 'marked', 'node:crypto', 'node:zlib'], why: 'Cowork answers in the same chat programs, in a server that has nothing else of the Runtime (#2309)' },
]

/** The programs of a coding agent. None of them may be installed with the Runtime, however it comes in. */
export const CODING_AGENTS = [/^@anthropic-ai\/claude-(agent-sdk|code)/, /^@earendil-works\/pi-(coding-agent|codemode|tui)$/, /^@openai\/codex/, /^@opencode-ai\//, /^@google\/gemini-cli/]
/** Packages of model vendors. The Runtime reaches them only through Pi. */
export const MODEL_VENDORS = [/^@anthropic-ai\//, /^openai$/, /^@google\/genai$/, /^@google-cloud\/vertexai$/, /^@aws-sdk\/client-bedrock/, /^@mistralai\//, /^cohere-ai$/, /^groq-sdk$/, /^ai$/, /^@ai-sdk\//]
const PI = '@earendil-works/pi-ai'

const within = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`)
/** A path with `/`, as this file uses them, also from Windows. */
export const posixPath = (path: string): string => path.replaceAll('\\', '/')

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const SKIPPED = new Set(['node_modules', 'dist', '.vite'])
/** Configuration of a tool of this repository. It is never part of a program. */
const TOOL_CONFIG = /(?:^|\/)eslint\.config\.[cm]?js$/

/** A file that only tests load. The folders `security` hold the attack tests with the world that they attack (SHP-4). */
export const isTest = (path: string): boolean => /(?:^|\/)(?:(?:__tests__|test|tests)|(?:packages|apps)\/agent-runtime\/security)\//.test(posixPath(path)) || /\.(?:test|integration)\.[jt]sx?$/.test(path)
/** A file that becomes part of a program. Beside `src` are examples, measurements and the settings of tools. */
const isShipped = (path: string, folder: string): boolean => within(path, `${folder}/src`) && !isTest(path)

export interface Import {
  /** The text between the quotes, or null when it is not a constant. */
  name: string | null
  line: number
  typeOnly: boolean
  /** The source, for a message about an import without a name. */
  text: string
}

export interface FileFacts {
  imports: Import[]
  /** `Bun`, `process` and `Buffer`, where they are used without being declared in the file. */
  globals: Array<{ name: string; line: number }>
}

const GLOBALS: Record<string, 'bun' | 'node'> = { Bun: 'bun', process: 'node', Buffer: 'node' }

/** Everything that a file loads, and the global names of Bun and Node.js that it uses. */
export function readFile(path: string, text: string): FileFacts {
  if (path.endsWith('.css')) {
    const imports = [...text.replaceAll(/\/\*[^]*?\*\//g, comment => comment.replaceAll(/[^\n]/g, ' ')).matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]/g)]
    return { imports: imports.map(match => ({ name: match[1]!, line: text.slice(0, match.index).split('\n').length, typeOnly: false, text: match[0] })), globals: [] }
  }
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const facts: FileFacts = { imports: [], globals: [] }
  const declared = new Set<string>()
  const used: FileFacts['globals'] = []
  const lineOf = (node: ts.Node | number) => source.getLineAndCharacterOfPosition(typeof node === 'number' ? node : node.getStart(source)).line + 1
  const add = (node: ts.Node, name: ts.Node | undefined, typeOnly: boolean) =>
    facts.imports.push({ name: name && ts.isStringLiteralLike(name) ? name.text : null, line: lineOf(node), typeOnly, text: node.getText(source).split('\n')[0]!.slice(0, 80) })

  for (const reference of source.referencedFiles) facts.imports.push({ name: reference.fileName.startsWith('.') ? reference.fileName : `./${reference.fileName}`, line: lineOf(reference.pos), typeOnly: true, text: reference.fileName })

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) add(node, node.moduleSpecifier, node.importClause?.isTypeOnly ?? false)
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) add(node, node.moduleSpecifier, node.isTypeOnly)
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node, node.moduleReference.expression, node.isTypeOnly)
    else if (ts.isImportTypeNode(node)) add(node, ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, true)
    else if (ts.isCallExpression(node)) {
      const called = node.expression
      const calledText = called.getText(source)
      if (called.kind === ts.SyntaxKind.ImportKeyword || calledText === 'require' || calledText === 'require.resolve' || calledText === 'import.meta.resolve' || calledText === 'import.meta.require') add(node, node.arguments[0], false)
      // What it gives loads a module by any name
      else if (/(?:^|\.)createRequire$/.test(calledText)) add(node, undefined, false)
    } else if (ts.isNewExpression(node) && node.expression.getText(source) === 'URL' && node.arguments?.[1]?.getText(source) === 'import.meta.url') {
      // A worker, or a file that lies beside the code. Only one with a fixed name can be followed
      const [first] = node.arguments
      if (first && ts.isStringLiteralLike(first)) add(node, first, false)
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text === 'globalThis' ? node.name.text : node.expression.text
      if (name in GLOBALS) used.push({ name, line: lineOf(node) })
    } else if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) || ts.isImportSpecifier(node) || ts.isFunctionDeclaration(node)) && node.name && ts.isIdentifier(node.name)) {
      declared.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  facts.globals = used.filter(({ name }) => !declared.has(name))
  return facts
}

interface Manifest {
  name?: string
  exports?: Record<string, unknown> | string
  main?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

/** The repository as the check sees it: files by their path with `/` from the root. */
class Repository {
  readonly packages = new Map<string, { folder: string; manifest: Manifest }>()
  private readonly facts = new Map<string, FileFacts>()

  constructor(readonly root: string) {
    for (const group of ['packages', 'apps']) {
      if (!existsSync(join(root, group))) continue
      for (const name of readdirSync(join(root, group)).sort()) {
        const folder = `${group}/${name}`
        if (!existsSync(join(root, folder, 'package.json'))) continue
        const manifest = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as Manifest
        if (manifest.name) this.packages.set(manifest.name, { folder, manifest })
      }
    }
  }

  isFile(path: string): boolean {
    return statSync(join(this.root, path), { throwIfNoEntry: false })?.isFile() ?? false
  }

  factsOf(path: string): FileFacts {
    let facts = this.facts.get(path)
    if (!facts) this.facts.set(path, (facts = readFile(path, readFileSync(join(this.root, path), 'utf8'))))
    return facts
  }

  /** The code and style files below a folder. */
  files(folder: string): string[] {
    const found: string[] = []
    const walk = (at: string): void => {
      for (const entry of readdirSync(join(this.root, at), { withFileTypes: true })) {
        const path = `${at}/${entry.name}`
        if (entry.isDirectory()) {
          if (!SKIPPED.has(entry.name)) walk(path)
        } else if ((CODE.test(entry.name) || entry.name.endsWith('.css')) && !TOOL_CONFIG.test(path)) found.push(path)
      }
    }
    if (existsSync(join(this.root, folder))) walk(folder)
    return found.sort()
  }

  /** The file behind a path without its ending, as the bundlers and Bun find it. */
  private file(path: string): string | null {
    const candidates = [path, ...['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.jsx'].map(end => path + end), ...['index.ts', 'index.tsx', 'index.js'].map(name => `${path}/${name}`)]
    // `./x.js` that is written as x.ts
    if (/\.[cm]?jsx?$/.test(path)) candidates.push(path.replace(/\.([cm]?)js(x?)$/, '.$1ts$2'))
    return candidates.find(candidate => this.isFile(candidate)) ?? null
  }

  relative(from: string, name: string): string | null {
    return this.file(posix.normalize(posix.join(posix.dirname(from), name)))
  }

  /** The file that `@nexgile/x/part` names, by the `exports` of the package. */
  inPackage(name: string, part: string): string | null {
    const { folder, manifest } = this.packages.get(name)!
    const { exports } = manifest
    if (exports === undefined) return this.file(part ? `${folder}/${part}` : `${folder}/${manifest.main ?? 'index.ts'}`)
    const map = typeof exports === 'string' ? { '.': exports } : exports
    const wanted = part ? `./${part}` : '.'
    const target = (value: unknown): string | null => {
      if (typeof value === 'string') return value
      if (value && typeof value === 'object') for (const inner of Object.values(value)) return target(inner)
      return null
    }
    const exact = target(map[wanted])
    if (exact) return this.file(posix.join(folder, exact))
    const patterns = Object.keys(map).filter(key => key.includes('*')).sort((a, b) => b.indexOf('*') - a.indexOf('*'))
    for (const pattern of patterns) {
      const [before, after] = pattern.split('*') as [string, string]
      if (!wanted.startsWith(before) || !wanted.endsWith(after) || wanted.length < pattern.length) continue
      const to = target(map[pattern])
      if (to) return this.file(posix.join(folder, to.replaceAll('*', wanted.slice(before.length, wanted.length - after.length))))
    }
    return null
  }
}

const BUILTIN = new Set(builtinModules)
/** `@scope/name/part` as name and part. */
export function splitName(name: string): { package: string; part: string } {
  const pieces = name.split('/')
  const length = name.startsWith('@') ? 2 : 1
  return { package: pieces.slice(0, length).join('/'), part: pieces.slice(length).join('/') }
}

/** `bun`, `node` or null, for a module that the program itself brings. */
export function builtInto(name: string): 'bun' | 'node' | null {
  if (name === 'bun' || name.startsWith('bun:')) return 'bun'
  if (name.startsWith('node:') || BUILTIN.has(name) || BUILTIN.has(splitName(name).package)) return 'node'
  return null
}

const list = (names: string[]): string => (names.length === 0 ? 'nothing of this repository' : `only ${names.join(', ')}`)

export interface ScopeOptions {
  rules?: Record<string, FolderRule>
  inner?: InnerRule[]
  selfContained?: SelfContained[]
}

/** Everything that breaks a rule, one line each: the file, the line, the import, and the rule. */
export function scopeProblems(root: string, { rules = RULES, inner = INNER_RULES, selfContained = SELF_CONTAINED }: ScopeOptions = {}): string[] {
  const repository = new Repository(root)
  const problems = new Set<string>()

  for (const [folder, rule] of Object.entries(rules)) {
    if (!existsSync(join(root, folder, 'package.json'))) {
      problems.add(`${folder}: there is no package.json, correct RULES`)
      continue
    }
    const manifest = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as Manifest
    const allowed = `${folder} may import ${list([...rule.may, ...(rule.typesOnly ?? []).map(name => `types of ${name}`)])}`
    const visited = new Set<string>()

    /** `chain` is how the file is reached, from a file of the folder on: each entry with its line. */
    const visit = (path: string, chain: string[]): void => {
      if (visited.has(path)) return
      visited.add(path)
      const own = within(path, folder)
      const shipped = own && isShipped(path, folder)
      const { imports, globals } = repository.factsOf(path)
      const complain = (line: number, what: string) => problems.add([...chain, `${path}:${line}: ${what}`].join(' > '))

      if (shipped) {
        for (const { name, line } of globals) {
          const program = GLOBALS[name]!
          if (rule.without?.includes(program)) complain(line, `uses ${name}, but ${folder} has to run without ${program === 'bun' ? 'Bun' : 'Node.js'}`)
        }
      }
      for (const { name: written, line, typeOnly, text } of imports) {
        if (written === null) {
          // Followed packages do it on purpose (a migration, a plugin); in the new folders nobody could tell what is loaded
          if (own) complain(line, `${text}: the name is not a constant, so nobody can tell what it loads`)
          continue
        }
        // Vite takes a question at the end: `./logo.svg?url`
        const name = posixPath(written).replace(/(?<=.)\?[A-Za-z\d.&]+$/, '')
        const said = `${typeOnly ? 'imports the types of' : 'imports'} ${JSON.stringify(written)}`
        if (name.startsWith('.') || name.startsWith('/')) {
          const target = name.startsWith('/') ? name : posix.normalize(posix.join(posix.dirname(path), name))
          const home = own ? folder : [...repository.packages.values()].find(one => within(path, one.folder))!.folder
          if (!within(target, home)) {
            // Tests may use the made-up systems of the local stack and the made-up companies of the acceptance; they are part of no program
            if (!(own && !shipped && MADE_UP.some((place) => within(target, place)))) complain(line, `${said}, a path out of ${home}. Import a package by its name; ${allowed}`)
            continue
          }
          const file = repository.relative(path, name)
          if (file === null) complain(line, `${said}, which is not there`)
          else if (CODE.test(file) || file.endsWith('.css')) {
            if (shipped && !isShipped(file, folder)) complain(line, `${said}, which is a test or lies beside src, so it is not part of the program`)
            visit(file, own ? [] : [...chain, `${path}:${line}`])
          }
          continue
        }
        const program = builtInto(name)
        if (program) {
          if (shipped && !typeOnly && rule.without?.includes(program)) complain(line, `${said}, but ${folder} has to run without ${program === 'bun' ? 'Bun' : 'Node.js'}`)
          continue
        }
        const target = splitName(name)
        const workspace = repository.packages.get(target.package)
        if (workspace) {
          if (workspace.folder === folder || within(path, workspace.folder)) {
            const file = repository.inPackage(target.package, target.part)
            if (file === null) complain(line, `${said}, which is not there`)
            else visit(file, own ? [] : [...chain, `${path}:${line}`])
          } else if (rule.may.includes(target.package)) {
            const file = repository.inPackage(target.package, target.part)
            if (file === null) complain(line, `${said}, which is not there`)
            else if (CODE.test(file) || file.endsWith('.css')) visit(file, [...chain, `${path}:${line}`])
          } else if (typeOnly && rule.typesOnly?.includes(target.package)) {
            // Nothing of it is left at run time
          } else complain(line, `${said}, but ${allowed}`)
          continue
        }
        if (name.startsWith('@nexgile/')) {
          complain(line, `${said}, which is not a package of this repository`)
          continue
        }
        if (own && [...CODING_AGENTS, ...MODEL_VENDORS].some(pattern => pattern.test(target.package))) complain(line, `${said}, but ${folder} reaches a model only through ${PI}`)
        // Installed beside us, it can be found here and be missing at a customer
        else if (shipped && !typeOnly && !(target.package in { ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies })) {
          complain(line, `${said}, which is not in the dependencies of ${folder}/package.json`)
        }
      }
    }
    const files = repository.files(folder)
    for (const path of files) visit(path, [])

    // What package.json brings, also when nothing imports it yet
    const reached = new Set<string>()
    const follow = (name: string, chain: string[]): void => {
      if (reached.has(name)) return
      reached.add(name)
      const { folder: at, manifest: of } = repository.packages.get(name)!
      // It is installed, so all of its program counts, and not only what somebody imports today. A folder with a row has its own look
      if (!(at in rules)) for (const path of repository.files(`${at}/src`)) if (!isTest(path)) visit(path, [...chain])
      for (const next of Object.keys({ ...of.dependencies, ...of.peerDependencies, ...of.optionalDependencies })) {
        if (!repository.packages.has(next)) continue
        if (!rule.may.includes(next)) problems.add(`${[...chain, `${at}/package.json`].join(' > ')}: depends on ${next}, but ${allowed}`)
        else follow(next, [...chain, `${at}/package.json`])
      }
    }
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies })) {
      if (!repository.packages.has(name)) continue
      if (!rule.may.includes(name)) problems.add(`${folder}/package.json: depends on ${name}, but ${allowed}`)
      else if (rule.onlyBuiltIn?.includes(name)) problems.add(`${folder}/package.json: depends on ${name}. Name it in devDependencies: it is built in, and brings too much when it is installed`)
      else follow(name, [`${folder}/package.json`])
    }
    for (const name of Object.keys(manifest.devDependencies ?? {})) {
      if (repository.packages.has(name) && !rule.may.includes(name) && !rule.typesOnly?.includes(name)) problems.add(`${folder}/package.json: has ${name} in devDependencies, but ${allowed}`)
    }
    // The list that is installed at a customer, not only the names in our files
    for (const found of productionDependencies(root, [join(root, folder)], { stopAt: [PI] })) {
      const how = found.chain.join(' > ')
      if (CODING_AGENTS.some(pattern => pattern.test(found.name))) problems.add(`${folder}/package.json: brings ${found.name}, a coding agent (${how})`)
      else if (MODEL_VENDORS.some(pattern => pattern.test(found.name))) problems.add(`${folder}/package.json: brings ${found.name}, a package of a model vendor, not through ${PI} (${how})`)
    }
    for (const found of productionDependencies(root, [join(root, folder)])) {
      if (CODING_AGENTS.some(pattern => pattern.test(found.name))) problems.add(`${folder}/package.json: brings ${found.name}, a coding agent (${found.chain.join(' > ')})`)
    }

    for (const path of files) {
      if (isTest(path)) continue
      for (const { name: written, line } of repository.factsOf(path).imports) {
        if (written === null) continue
        const name = posixPath(written)
        const { package: from, part } = splitName(name)
        const file = name.startsWith('.') ? repository.relative(path, name) : repository.packages.has(from) ? repository.inPackage(from, part) : null
        /** Whether the import is of this folder, or of this package. */
        const isOf = (what: string): boolean => (file !== null && within(file, what)) || (!name.startsWith('.') && from === what)
        const complain = (rest: string) => problems.add(`${path}:${line}: imports ${JSON.stringify(written)}${rest}`)
        for (const { what, by, also = [], why } of inner) {
          if (isOf(what) && ![what, ...by, ...also].some(one => within(path, one))) complain(`, but ${why}. Only ${by.length === 0 ? 'tests' : by.join(' and ')} may import ${what}`)
        }
        for (const { path: closed, may, why } of selfContained) {
          if (within(path, closed) && ![closed, ...may].some(isOf)) complain(`, but ${why}. Beside its own files, ${closed} may import ${may.length === 0 ? 'nothing' : `only ${may.join(' and ')}`}`)
        }
      }
    }
  }
  return [...problems].sort()
}

if (import.meta.main) {
  const problems = scopeProblems(resolve(import.meta.dir, '..', '..'))
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exit(1)
  console.log('✓ The folders of the agent plan import only what scripts/ci/agent-packages-scope.ts allows')
}
