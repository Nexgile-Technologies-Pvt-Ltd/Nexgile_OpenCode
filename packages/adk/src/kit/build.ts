/**
 * From the description in code to the files of a package (docs/agents/package-format.md).
 *
 * Nothing runs here but the functions of the project that describe something. The same description gives the same bytes each time: no
 * clock, no random number and no path of the machine goes into a file.
 */
import { writePackage } from '@nexgile/agent-spec/files'
import { filePath, readPackageParts, PACKAGE_FORMAT, type AgentPackage } from '@nexgile/agent-spec/schema'
import { contentRulesOf } from './content-rules.ts'
import { CONNECTION_FIELDS, entriesIn, isPackage, MODEL_FIELDS, PACKAGE, PACKAGE_FIELDS, type PackageDescription, type WrittenProject } from './agent.ts'
import { ShapeError } from './data.ts'
import { CIRCLE, DescriptionError, ENTRY, isEntry, inWords, isGroup, needs, only, said, type Compiler, type Entry, type EntryPart, type Ref } from './entry.ts'
import { ExpressionError } from './expr.ts'
import { callerPlace, nearestPlace, placeIn, sayPlace, type CodePlace, type NotedPlace } from './place.ts'

export interface BuildProblem {
  /** The file of the package that it is about, such as `ontology/actions/book-refund.yaml`. Empty for the package as a whole. */
  file: string
  /** The place in that file, as the names of the fields from the outside to the inside. */
  path: (string | number)[]
  /** `code`: the code of the project describes something that cannot be. Every other code is one of the format. */
  code: string
  message: string
  /** The line of the project that wrote it. */
  source: CodePlace | null
}

export interface Built {
  ok: true
  /** The files of the package by their path, as PKG-1 describes them. The same description gives the same bytes. */
  files: Map<string, Uint8Array>
  /** What the files say, for who wants to look at it without reading YAML. */
  package: AgentPackage
  /** The line of the project that wrote a file of the package, or a place in it. For the findings of a check. */
  sourceOf(file: string, path?: readonly (string | number)[]): CodePlace | null
}
export type BuildResult = Built | { ok: false; problems: BuildProblem[] }

/** A text that was read from a file on Windows has other line ends. The package has one kind, so the same code gives the same bytes on every system. */
function sameLineEnds(value: unknown): unknown {
  if (typeof value === 'string') return value.includes('\r\n') ? value.replaceAll('\r\n', '\n') : value
  if (Array.isArray(value)) return value.map(sameLineEnds)
  if (isGroup(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, sameLineEnds(item)]))
  return value
}

/** In the order of the names, whatever the order of the code: the kit for Python writes the same bytes. */
const byName = <T>(named: { readonly [name: string]: T }): [string, T][] => Object.entries(named).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

const samePlace = (a: CodePlace, b: CodePlace | null): boolean => b !== null && a.file === b.file && a.line === b.line && a.column === b.column

const PART_WORDS: Record<EntryPart, string> = { objects: 'object', links: 'link', things: 'thing', words: 'word', matches: 'match', numbers: 'number', examples: 'example', reads: 'read', rules: 'rule', actions: 'action', agents: 'agent', workflows: 'workflow', skills: 'skill', templates: 'template', documents: 'document', tables: 'file with a table', facts: 'list of facts', policies: 'policy', tests: 'test', judges: 'judge', personas: 'simulated user', wishes: 'wish', python: 'script in Python', javascript: 'script in JavaScript' }
const aPart = (part: EntryPart) => `${'aeiou'.includes(PART_WORDS[part][0]!) ? 'an' : 'a'} ${PART_WORDS[part]}`

/**
 * Writes the files of the package that the code describes.
 *
 * Everything that is wrong comes back as a list, each with the file of the package and the line of the code. `build` throws only for what
 * is not a description at all.
 *
 * @example
 * const built = build(refundPackage)
 * if (built.ok) for (const [path, bytes] of built.files) writeFileSync(join(folder, path), bytes)
 * else for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
 */
export function build(description: PackageDescription): BuildResult {
  return write(description).result
}

/** The same for the command line, which runs a project as a process of its own. */
export function writeProject(description: PackageDescription): WrittenProject {
  const { result, places } = write(description)
  return { form: 1, problems: result.ok ? [] : result.problems, files: result.ok ? [...result.files] : [], places: [...places] }
}

function write(description: PackageDescription): { result: BuildResult; places: Map<string, NotedPlace[]> } {
  if (!isPackage(description)) throw new DescriptionError('build() takes what agentPackage() gave. A project exports it as its default: "export default agentPackage({ … })".')
  const { spec, place } = description[PACKAGE]
  const problems: BuildProblem[] = []
  // what no entry makes comes from the line of agentPackage()
  const places = new Map<string, NotedPlace[]>(place ? (['manifest', 'connections', 'models'] as const).map((part) => [filePath(part), [{ path: [], place }]]) : [])
  const byKey = new Map<string, Entry>()
  const queue: Entry[] = []
  // people write notes on the picture in Studio, and nobody in code
  const model: Record<EntryPart | 'skillFiles' | 'notes', Record<string, unknown>> & { manifest?: unknown; connections?: unknown; models?: unknown } = { agents: {}, workflows: {}, objects: {}, links: {}, things: {}, matches: {}, words: {}, numbers: {}, examples: {}, reads: {}, rules: {}, actions: {}, policies: {}, skills: {}, skillFiles: {}, templates: {}, documents: {}, tables: {}, facts: {}, tests: {}, judges: {}, personas: {}, wishes: {}, python: {}, javascript: {}, notes: {} }

  const add = (entry: Entry, where: string, from: Entry | null): void => {
    const key = `${entry.part}/${entry.id}`
    const known = byKey.get(key)
    if (known === entry) return
    if (known) {
      problems.push({
        file: filePath(entry.part, entry.id), path: [], code: 'code', source: entry[ENTRY].place,
        message: `Two entries have the id "${entry.id}": ${aPart(entry.part)} at ${sayPlace(known[ENTRY].place)} and one at ${sayPlace(entry[ENTRY].place)}${from ? `, which ${PART_WORDS[from.part]} "${from.id}" uses in "${where}"` : ''}. An id is there once for each kind. Give one of them another id, or use the same value in both places.`,
      })
      return
    }
    byKey.set(key, entry)
    queue.push(entry)
  }

  const resolve = <E extends Entry>(ref: Ref<E>, where: string, parts: EntryPart[]): E => {
    let value: unknown = ref
    if (typeof value === 'function') {
      try {
        value = (value as () => unknown)()
      } catch (error) {
        throw new DescriptionError(`"${where}" is a function that should give an entry, and it failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (!isEntry(value)) {
      const what = value === undefined ? 'undefined' : value === null ? 'null' : typeof value === 'string' ? `the text "${value.slice(0, 40)}"` : `${typeof value === 'object' ? 'an object that no function of the kit made' : `a ${typeof value}`}`
      throw new DescriptionError(`"${where}" names an entry of the package, and this is ${what}.${value === undefined ? ` ${CIRCLE}` : typeof value === 'string' ? ' Give the value that object(), read(), rule(), action(), agent() or workflow() gave back, not its id.' : ''}`)
    }
    if (parts.length > 0 && !parts.includes(value.part)) throw new DescriptionError(`"${where}" needs ${parts.map(aPart).join(' or ')}, and "${value.id}" is ${aPart(value.part)}.`)
    return value as E
  }

  if (!isGroup(spec)) throw new DescriptionError('agentPackage() takes an object with the head of the package.')
  // the line that called build(). What goes wrong below it and not in a function of the project has this line too, and it says nothing.
  const outside = callerPlace()
  const head = (run: () => void, file: string) => {
    try {
      run()
    } catch (error) {
      if (!(error instanceof DescriptionError)) throw error
      problems.push({ file, path: [], code: 'code', message: error.message, source: place })
    }
  }
  head(() => {
    only(spec, 'A package', PACKAGE_FIELDS)
    needs(spec, 'name', 'version', 'title', 'description', 'owner', 'contents')
    model.manifest = sameLineEnds({ format: PACKAGE_FORMAT, name: spec.name, version: spec.version, title: spec.title, description: spec.description, owner: spec.owner, ...(spec.contentRules !== undefined && { content_rules: contentRulesOf(spec.contentRules) }), ...(spec.keepFiles !== undefined && { keep_files: spec.keepFiles }) })
  }, filePath('manifest'))
  head(() => {
    if (spec.connections === undefined) return
    if (!isGroup(spec.connections)) throw new DescriptionError(`"connections" holds the business systems by name: { ledgerly: { kind: 'http', access: 'itself' } }. This is ${inWords(spec.connections)}.`)
    model.connections = { connections: Object.fromEntries(byName(spec.connections).map(([name, connection]) => {
      only(connection, `The connection "${name}"`, CONNECTION_FIELDS)
      const { testDocuments } = connection
      if (testDocuments !== undefined && !Array.isArray(testDocuments)) throw new DescriptionError(`"testDocuments" of the connection "${name}" is a list of documents: [refundRules]. This is ${inWords(testDocuments)}.`)
      const documents = testDocuments?.map((ref, index) => {
        const where = `connections.${name}.testDocuments[${index}]`
        const document = resolve(ref, where, ['documents'])
        add(document, where, null)
        return document.id
      })
      return [name, said({ kind: connection.kind, app: connection.app, base: connection.base, bases: connection.bases, label: connection.label, test_documents: documents, sites: connection.sites, title: connection.title, description: connection.description, access: connection.access })]
    })) }
  }, filePath('connections'))
  head(() => {
    if (spec.models === undefined) return
    if (!isGroup(spec.models)) throw new DescriptionError(`"models" holds the models by their role: { main: { description: 'Reads letters.' } }. This is ${inWords(spec.models)}.`)
    model.models = { models: Object.fromEntries(byName(spec.models).map(([name, one]) => {
      only(one, `The model "${name}"`, MODEL_FIELDS)
      return [name, said({ description: one.description, tested_with: one.testedWith, reserve: one.reserve })]
    })) }
  }, filePath('models'))

  for (const [index, ref] of entriesIn(spec.contents).entries()) {
    try {
      add(resolve(ref, `contents[${index}]`, []), 'contents', null)
    } catch (error) {
      if (!(error instanceof DescriptionError)) throw error
      problems.push({ file: '', path: ['contents'], code: 'code', message: error.message, source: place })
    }
  }

  while (queue.length > 0) {
    const entry = queue.shift()!
    const file = filePath(entry.part, entry.id)
    const noted: NotedPlace[] = entry[ENTRY].place ? [{ path: [], place: entry[ENTRY].place }] : []
    places.set(file, noted)
    const compiler: Compiler = {
      use: (ref, where, ...parts) => {
        const used = resolve(ref, where, parts)
        add(used, where, entry)
        return used
      },
      note: (path, place) => {
        if (place) noted.push({ path, place })
      },
      file: (path, words) => {
        const id = `${entry.id}/${path}`
        model.skillFiles[id] = words
        places.set(filePath('skillFiles', id), noted)
      },
    }
    try {
      model[entry.part][entry.id] = sameLineEnds(entry[ENTRY].compile(compiler))
    } catch (error) {
      if (!(error instanceof Error)) throw error
      const { message } = error
      const isSaid = error instanceof DescriptionError || error instanceof ExpressionError || error instanceof ShapeError
      // the line of the function of the project that was running, such as the line of a step; else the line that made the entry
      const place = (error instanceof ExpressionError ? error.place : null) ?? placeIn(error.stack)
      const inside = place && !samePlace(place, outside) ? place : null
      // an error of the project itself, with its own line. Without one, a value was given that the kit cannot use, and nothing said so before
      if (!isSaid && inside) throw error
      problems.push({ file, path: [], code: 'code', message: `The ${PART_WORDS[entry.part]} "${entry.id}": ${isSaid ? message : `one of its fields has a value that cannot stand there. ${message}`}`, source: inside ?? entry[ENTRY].place })
    }
  }

  const sourceOf: Built['sourceOf'] = (file, path) => nearestPlace(places.get(file) ?? [], path)

  const failed = problems.length > 0
  const read = readPackageParts(model as unknown as AgentPackage)
  if (!read.ok) {
    for (const problem of read.problems) {
      // an entry that the code could not describe is not in the model, so nobody knows whether the package holds something
      if (failed && problem.file === filePath('manifest') && problem.code === 'missing' && problem.path.length === 0) continue
      problems.push({ file: problem.file, path: [...problem.path], code: problem.code, message: problem.message, source: sourceOf(problem.file, problem.path) })
    }
  }
  if (problems.length > 0) return { result: { ok: false, problems }, places }

  const written = writePackage(model as unknown as AgentPackage)
  if (!written.ok) return { result: { ok: false, problems: written.problems.map((problem) => ({ file: problem.file, path: [...problem.path], code: problem.code, message: problem.message, source: sourceOf(problem.file, problem.path) })) }, places }
  // sorted by path, so that the order of the code does not show in what is listed
  const files = new Map([...written.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  return { result: { ok: true, files, package: model as unknown as AgentPackage, sourceOf }, places }
}
