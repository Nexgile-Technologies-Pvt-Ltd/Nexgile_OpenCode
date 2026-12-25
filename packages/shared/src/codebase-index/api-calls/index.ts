/**
 * Who calls an API in the code of one repository (IMP-4): the files are read once for settings, constants and candidates,
 * the candidates again for calls, and what is near a call for the names of the API's fields.
 *
 * Rules, not a model: the same code gives the same answer. What is found is a place and names; no line of code, no address
 * and no value of a setting is in the answer.
 */
import { fileTypeOf } from '../file-types.ts'
import { fileExtension } from '../symbols.ts'
import { isTestPath } from '../worth-documenting.ts'
import { DECLARED_CLIENT, fileWord, importsOf, isGeneratedClient, isProcedureCode, Lines, operationKey, SourceFile, type FileFacts, type FoundCall, type RepositoryNames } from './calls.ts'
import { definitionKey, expressionsOf, resolve, type Definition } from './expressions.ts'
import { addressOf, Routes, type ApiDescription } from './routes.ts'
import { Settings, settingsFormat, settingsOf, sharedFolders, type Setting } from './settings.ts'

export type { CallKind, FoundCall } from './calls.ts'
export type { ApiDescription, ApiRoute } from './routes.ts'

export const API_CALL_LIMITS = {
  /** Calls one repository answers with. */
  calls: 500,
  /** Files whose names of fields are given. */
  readers: 400,
  /** Places of names in all of them together. */
  names: 10_000,
  /** Files near a call that are looked at for names. */
  near: 12,
} as const

/** The names of the API's fields that a file has, each where it is first. */
export interface NamesOfFile {
  file: string
  names: Array<{ name: string; line: number }>
}

export interface ApiCalls {
  calls: Array<FoundCall & { /** Places in `readers`: the calling file, the types it names, and who uses it. */ readers: number[] }>
  readers: NamesOfFile[]
  /** Calls past the limit. */
  more: number
  files: number
  /** Not every file was read in the time there was. */
  isCut: boolean
}

export interface ApiCallSource {
  /** Paths from the repository's root, with `/`. */
  files: readonly string[]
  /** Files that a tool wrote, where the caller knows them: read for the names of the operations they offer, never for calls. */
  generated?: readonly string[]
  /** null: gone, too large or no text. */
  read(path: string): Promise<string | null>
  /** No more time. */
  isLate?: () => boolean
  /**
   * Look for the tests that call one of the API's first so many routes, and for nothing else. The other routes are there so
   * that a call of theirs is not taken for one of these; what the other files say of an address counts all the same.
   */
  testsOf?: number
}

const READS_ENVIRONMENT = /process\.env|import\.meta\.env|getenv|environ|GetEnvironmentVariable|@Value|@ConfigProperty|\bENV\b|\benv\(|[cC]onfig/
/** A constant or member with an address, or one that is read from a setting; the value is read as an expression. */
const DEFINES = /(?:^|[\s,{(;])["']?([A-Za-z_$][\w$]*)["']?\s*(?::\s*[A-Za-z_][\w<>?.]*\s*)?(?::=|=|:)\s*(?=[^\n;]*(?:process\.env|meta\.env|getenv|Getenv|environ|\benv\(|\bENV\b|GetEnvironmentVariable|[cC]onfig|["'`][^"'`\n]*\/))(?=([^\n;]{1,300}))/gm
/** `(id: string) => …`, `id => …`: the name is a function. */
const ARROW = /^(?:async\s+)?(?:\([^()]*\)(?:\s*:\s*[\w<>]+)?|\w+)\s*=>\s*/
/** A repository of 20,000 files has 80,000. */
const MAX_DEFINITIONS = 150_000
/** What a library brings in one file has no address of the program, and thousands of names. */
const PACKED = /[.-]min\.\w+$/
/** A generated method, with the text on its parameters, has the address of its operation this near to its name. */
const METHOD_CHARS = 4_000

/** The first address that a generated method writes: `"/orders/{orderId}"`, `'/orders/:id'`. */
const PATH_TEMPLATE = /["'`](\/[\w\-.~/{}:$]*)["'`]/
const templateKey = (path: string): string => path.replace(/[?#].*$/, '').replace(/\{[^{}]*\}|:[A-Za-z_]\w*|\$\w+/g, '{}').replace(/\/+$/, '').toLowerCase()
/** Whether a generated method's address is the route's: the same words and values, perhaps behind the API's own start. */
const isTemplateOf = (written: string, route: string): boolean => {
  const has = templateKey(written)
  const wants = templateKey(route)
  return wants !== '' && (has === wants || has.endsWith(wants.startsWith('/') ? wants : `/${wants}`))
}

/** What the generated clients say of one operation's name. */
interface GeneratedOperation {
  /** Classes whose method of this name has the route's own address; '' for a method outside a class. */
  own: Set<string>
  /** Classes whose method of this name has another address: another route of the client. */
  other: Set<string>
  /** The languages the clients are written in. */
  families: Set<string>
}
export type GeneratedClient = 'own' | 'other' | 'shared' | 'known'

/** The address in the note above a method of a client that is written as an interface: `@GET("orders/{id}")`, `[Get("/orders/{id}")]`. */
const DECLARED_ADDRESS = /[@[](?:RequestLine|Http)?(?:Get|Post|Put|Patch|Delete|Head|GET|POST|PUT|PATCH|DELETE|HEAD|Request)?(?:Mapping|Exchange)?\(\s*(?:(?:value|path|url)\s*=\s*)?"(?:[A-Z]+ )?([^"\n]*)"/g
/** Whether such an address is the route's, or can be: what stands in front of it has no value (`api/projects/{id}/orders/{id}` has one). */
const canBeOf = (written: string, route: string): boolean => {
  const has = templateKey(`/${written.replace(/^\//, '')}`)
  const wants = templateKey(route)
  return has.endsWith(wants) && !has.slice(0, has.length - wants.length).includes('{}')
}

/** A class as its variable is usually named: `RecordsApi`, `recordsApi`, `_records_api`, `this.recordsApi`. */
const classKey = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase().replace(/[^a-z\d]/g, '')
/** Where a class begins: at the start of a line and before what follows a class's name, so that "the object has" of a comment is none. */
const CLASS = /^[ \t]*(?:(?:export|default|declare|public|private|protected|internal|abstract|final|sealed|static|partial|open|data|case|pub(?:\([a-z]+\))?)\s+)*(?:class|interface|object|trait|struct|impl|module)\s+([A-Za-z_]\w*)(?=\s*(?:[{(:<]|$|(?:extends|implements|with|where|for)\b))/gm
const classesIn = (text: string): Array<{ at: number; name: string }> => [...text.matchAll(CLASS)].map(m => ({ at: m.index, name: classKey(m[1]!) }))
/** The class a method stands in: Go's receiver before its name, else the class that was opened last. */
const classAt = (classes: ReadonlyArray<{ at: number; name: string }>, text: string, at: number): string => {
  const receiver = /\(\s*\w+\s+\*?\s*(\w+)\s*\)\s*$/.exec(text.slice(Math.max(0, at - 120), at))?.[1]
  if (receiver) return classKey(receiver)
  let found = ''
  for (const c of classes) {
    if (c.at > at) break
    found = c.name
  }
  return found
}
/** Languages that call each other's classes: a client in TypeScript is not what a Scala file calls. */
const FAMILIES: ReadonlyArray<readonly [string, RegExp]> = [
  ['js', /\.(?:[cm]?[jt]sx?|vue|svelte)$/],
  ['jvm', /\.(?:java|kts?|scala|sc|groovy)$/],
  ['dotnet', /\.(?:cs|vb|fs|cshtml|razor)$/],
  ['python', /\.pyi?$/],
  ['c', /\.(?:c|cc|cpp|cxx|h|hpp|m|mm)$/],
]
const familyOf = (path: string): string => {
  const name = path.toLowerCase()
  return FAMILIES.find(([, files]) => files.test(name))?.[0] ?? name.slice(name.lastIndexOf('.') + 1)
}

const groupOf = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return fileTypeOf(name, fileExtension(name))
}
const isCode = (path: string): boolean => {
  const type = groupOf(path)
  return type !== undefined && (type.group === 'source' || type.group === 'page' || type.group === 'build' || type.language === 'PL/SQL') && !/^(?:CSS|SVG|XAML)$/.test(type.language)
}

/** The names under which generators offer each operation. */
function operationsOf(api: ApiDescription): Map<string, number> {
  const out = new Map<string, number>()
  const twice = new Set<string>()
  for (const [i, r] of api.routes.entries()) {
    // without an operationId the generators put a name together from the path: /orders/{orderId} is ordersOrderIdGet
    const name = r.operationId ?? `${r.path.replace(/[{}]/g, '')}/${r.method}`
    const key = operationKey(name)
    if (key.length < 4 || /^(?:get|post|put|patch|delete|create|update|find|list|search|save|remove|status|health|login)$/.test(key)) continue
    if (out.has(key)) twice.add(key)
    out.set(key, i)
  }
  for (const key of twice) out.delete(key)
  return out
}

/** The most of a route's path that is written without a value in it: `api/v1/orders` of `/api/v1/orders/{id}/lines`. */
const longestRun = (path: string): string => path.split(/\/?\{[^{}]*\}\/?/).map(run => run.replace(/^\/|\/$/g, '')).reduce((a, b) => (b.length > a.length ? b : a), '')

const alternatives = (words: Iterable<string>, before = '', after = '', flags = ''): RegExp | null => {
  const list = [...new Set(words)].filter(w => w.length > 0).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return list.length > 0 ? new RegExp(`${before}(?:${list.join('|')})${after}`, flags) : null
}

/** A name as its fields, getters and columns have it: `getTotalAmount`, `total_amount`, `totalAmount`. */
export const fieldKey = (name: string): string => name.replace(/^(?:get|set|is|has|with)(?=[A-Z_])/, '').toLowerCase().replace(/[^a-z\d]/g, '')

export async function findApiCalls(source: ApiCallSource, api: ApiDescription, fields: readonly string[]): Promise<ApiCalls> {
  const routes = new Routes(api)
  const operations = operationsOf(api)
  const settings = new Settings()
  /** With those of the tests: an address in `src/test/resources` says nothing of the program. */
  const inTests = new Settings()
  const definitions = new Map<string, Definition[]>()
  const byWord = new Map<string, string[]>()
  let defined = 0
  let isCut = false
  const { testsOf } = source
  const isLate = () => (isCut ||= source.isLate?.() ?? false)

  // a word of a route as a part of an address: `/orders/`, `"orders"`, never the word in a sentence
  const hasRoute = alternatives(routes.needles, '[/"\'`}]', '(?=[/"\'`?#\\s{}$%:<\\\\]|$)', 'i')
  const hasOperation = operations.size > 0 ? new RegExp(`(?:[.]|->|::)(?:${[...operations.keys()].map(k => [...k].join('_?')).join('|')})(?:Async|WithHttpInfo|WithResponse|Raw|_with_http_info|_async)?(?:<[^>\\n]*>)?\\s*(?:[(,;)\\]}]|$)`, 'im') : null
  const candidates = new Set<string>()
  /** What the generated clients of the repository say of an operation's name (#1303). */
  const generated = new Map<string, GeneratedOperation>()
  const code: string[] = []
  /** Operations that a tool wrote as gRPC's procedures. */
  const procedures = new Set<string>()
  const addresses = new Map<number, RegExp>()
  /** `/orders` and `"orders/`, not the word alone. */
  const addressOfRoute = (route: number): RegExp => {
    const run = longestRun(api.routes[route]!.path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const known = addresses.get(route) ?? (run === '' ? /(?!)/ : new RegExp(`/${run}(?=[/"'\`?#\\s{$%:<\\\\]|$)|["'\`]${run}/`))
    addresses.set(route, known)
    return known
  }
  /** Interfaces of clients whose method has an operation's name, by that name: those with the route's address, and those with another one. */
  const declared = new Map<string, { own: Set<string>; other: Set<string> }>()
  const noteDeclared = (path: string, text: string): void => {
    if (operations.size === 0 || !DECLARED_CLIENT.test(text)) return
    const classes = [...text.matchAll(CLASS)].map(m => ({ at: m.index, name: m[1]! }))
    for (const m of text.matchAll(/\b([A-Za-z]\w{3,100})\s*\(/g)) {
      const name = operationKey(m[1]!)
      const route = operations.get(name)
      const of = classes.findLast(c => c.at < m.index)?.name
      if (route === undefined || of === undefined) continue
      const before = text.slice(Math.max(0, m.index - 500), m.index)
      const written = [...before.matchAll(DECLARED_ADDRESS)].at(-1)
      // the note of the method in front of this one
      if (!written || /;\s*\n/.test(before.slice(written.index + written[0].length))) continue
      const known = declared.get(`${familyOf(path)}:${name}`) ?? { own: new Set<string>(), other: new Set<string>() }
      declared.set(`${familyOf(path)}:${name}`, known)
      ;(canBeOf(written[1]!, api.routes[route]!.path) ? known.own : known.other).add(of)
    }
  }
  const noteOperations = (path: string, text: string): void => {
    const isProcedures = isProcedureCode(path, text)
    const classes = isProcedures ? [] : classesIn(text)
    /** Per operation: the classes of this file whose method has the route's own address, and those with another one. */
    const seen = new Map<string, { own: Set<string>; other: Set<string> }>()
    for (const m of text.matchAll(/\b([A-Za-z]\w{3,100})\s*(?:<[^>\n]*>)?\s*\(/g)) {
      const name = operationKey(m[1]!)
      const route = operations.get(name)
      if (route === undefined) continue
      if (isProcedures) {
        procedures.add(name)
        continue
      }
      // a generated client has the address in the method of its operation; without it the file has something else of that name
      const near = text.slice(m.index, m.index + METHOD_CHARS)
      const written = PATH_TEMPLATE.exec(near)?.[1]
      const isOwn = written === undefined ? addressOfRoute(route).test(near) : isTemplateOf(written, api.routes[route]!.path)
      const of = seen.get(name) ?? { own: new Set<string>(), other: new Set<string>() }
      seen.set(name, of)
      ;(isOwn ? of.own : of.other).add(classAt(classes, text, m.index))
    }
    for (const [name, { own, other }] of seen) {
      // a file that has the name and never the address is no client of the API, and says nothing of the others
      if (own.size === 0) continue
      const known = generated.get(name) ?? { own: new Set<string>(), other: new Set<string>(), families: new Set<string>() }
      generated.set(name, known)
      for (const c of own) known.own.add(c)
      for (const c of other) if (!own.has(c)) known.other.add(c)
      known.families.add(familyOf(path))
    }
  }
  /**
   * What the repository's generated clients say of a call: `own`, its receiver is the client's class for this route;
   * `other`, it is a class whose method of this name has another address; `shared`, the receiver is neither and several
   * classes have a method of this name; `known`, only this route's client has it. null: no generated client of the
   * file's language has such a method, so only the call itself can say whose it is.
   */
  const clientOf = (operation: string, owner: string, path: string, text: string): GeneratedClient | null => {
    const known = generated.get(operation)
    if (!known || !known.families.has(familyOf(path))) {
      // the file names an interface whose method of this name asks for another address, and none that asks for the route's
      const written = declared.get(`${familyOf(path)}:${operation}`)
      const isNamed = (name: string) => new RegExp(`\\b${name}\\b`).test(text)
      return written && [...written.other].some(isNamed) && ![...written.own].some(isNamed) ? 'other' : null
    }
    const name = classKey(owner)
    if (name !== '' && known.own.has(name)) return 'own'
    if (name !== '' && known.other.has(name)) return 'other'
    return [...known.other].some(c => !known.own.has(c)) ? 'shared' : 'known'
  }
  for (const path of source.generated ?? []) {
    if (!isCode(path)) continue
    if (isLate()) break
    const text = await source.read(path)
    if (text !== null && (hasRoute?.test(text) || isProcedureCode(path, text))) noteOperations(path, text)
  }
  for (const path of source.files) {
    const word = fileWord(path)
    byWord.set(word, [...(byWord.get(word) ?? []), path])
    const isSettings = settingsFormat(path) !== null
    if (!isSettings && !isCode(path)) continue
    if (isLate()) break
    const text = await source.read(path)
    if (text === null) continue
    if (isSettings) {
      const read = settingsOf(path, text)
      inTests.add(read)
      if (!isTestPath(path)) settings.add(read)
      if (!isCode(path)) continue
    }
    code.push(path)
    if (hasRoute?.test(text) || hasOperation?.test(text)) candidates.add(path)
    noteDeclared(path, text)
    if (isProcedureCode(path, text) || (hasRoute?.test(text) && isGeneratedClient(path, text))) noteOperations(path, text)
    if (defined < MAX_DEFINITIONS && !PACKED.test(path) && (READS_ENVIRONMENT.test(text) || text.includes('://') || /["'`]\//.test(text))) {
      for (const d of definitionsIn(path, text)) {
        definitions.set(d.name, [...(definitions.get(d.name) ?? []), d])
        if (++defined >= MAX_DEFINITIONS) break
      }
    }
  }

  const names = repositoryNames(settings, definitions)
  const namesInTests: RepositoryNames = { ...names, settings: inTests }
  // an address that a setting holds whole is called where its key is read
  const holdsRoute = (s: Setting): boolean => {
    const address = addressOf(s.value.replace(/\$\{[^{}]*\}/g, '\u0000'), { isConfigured: true })
    return address !== null && routes.match(address, null).length > 0
  }
  const whole = settings.all().filter(holdsRoute)
  /** `/_search`, where the start of the address is a setting of its own: who reads it is looked at, and only a whole address counts. */
  const holdsEnd = (value: string): boolean => {
    const address = value.startsWith('/') ? addressOf(value, { isConfigured: true }) : null
    return address !== null && routes.isEnd(address)
  }
  // the same for a constant of another file
  const constants = [...definitions.values()].flat().filter(d => {
    const got = resolve(d.pieces, { settings, file: d.file, definitionOf: () => null })
    const address = addressOf(got.text, { isConfigured: got.through.length > 0 })
    return address !== null && (routes.match(address, null).length > 0 || holdsEnd(got.text))
  })
  const named = alternatives([...inTests.all().filter(s => holdsRoute(s) || holdsEnd(s.value)).flatMap(s => spellings(s.key)), ...constants.flatMap(d => [d.name, getterEnd(d.name)])].filter(w => w.length > 3))
  const hits: Array<{ call: FoundCall; constant: string | null }> = []
  const usedConstants = new Set<string>()
  const usedSettings = new Set<string>()
  for (const path of code) {
    if ((!candidates.has(path) && !named) || (testsOf !== undefined && !isTestPath(path))) continue
    if (isLate()) break
    const text = await source.read(path)
    if (text === null || (!candidates.has(path) && !named!.test(text))) continue
    const file = new SourceFile(path, text)
    const { calls: direct, used } = file.calls(routes, isTestPath(path) ? namesInTests : names, words => hasRoute?.test(words) === true || named?.test(words) === true)
    for (const u of used) usedConstants.add(u)
    const lines = new Set(direct.map(({ call: c }) => `${c.route}:${c.line}`))
    const calls = [...direct, ...file.clientCalls(operations, { clientOf: (key, owner) => clientOf(key, owner, path, text), isProcedure: key => procedures.has(key) }, routes).filter(c => !lines.has(`${c.route}:${c.line}`)).map(call => ({ call, constant: null }))]
    for (const { call: c } of calls) if (c.through?.file) usedSettings.add(`${c.through.file}:${c.through.line}`)
    // the generated client's own files have every route: who calls the client is what counts
    if (isGeneratedClient(path, text)) continue
    hits.push(...calls)
  }
  // the constant that holds an address is no call where the one that uses it was found
  const found = hits.filter(h => (h.constant === null || !usedConstants.has(h.constant)) && (testsOf === undefined || h.call.route < testsOf)).map(h => h.call)
  // nobody was seen reading it, and yet somebody set the address up
  for (const s of testsOf === undefined ? whole : []) {
    if (usedSettings.has(`${s.file}:${s.line}`) || found.some(c => c.through && c.through.file === null && c.through.key === s.key)) continue
    const address = addressOf(s.value.replace(/\$\{[^{}]*\}/g, '\u0000'), { isConfigured: true })!
    for (const m of routes.match(address, null)) found.push({ route: m.route, file: s.file, line: s.line, routine: null, how: 'configured', isSure: false, through: { key: s.key, file: s.file, line: s.line }, isTest: false })
  }
  const place = (a: FoundCall, b: FoundCall) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)
  // what does not fit is a test before it is a call, and a guess before it is sure
  const kept = found
    .sort((a, b) => Number(a.isTest) - Number(b.isTest) || Number(b.isSure) - Number(a.isSure) || a.route - b.route || place(a, b))
    .slice(0, API_CALL_LIMITS.calls)
    .sort((a, b) => a.route - b.route || Number(a.isTest) - Number(b.isTest) || Number(b.isSure) - Number(a.isSure) || place(a, b))
  const { readers, of } = await readersOf(source, kept, fields, byWord, code, isLate)
  return { calls: kept.map(c => ({ ...c, readers: of.get(c.file) ?? [] })), readers, more: found.length - kept.length, files: source.files.length, isCut }
}

/** How code can write a setting's key: whole, and by its last words. */
function spellings(key: string): string[] {
  const parts = key.split(/[.:]|__/).filter(Boolean)
  const last = parts.at(-1) ?? key
  const camel = (words: string[]) => words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join('')
  const words = parts.slice(-2).flatMap(p => p.split(/[-_]/)).filter(Boolean)
  return [key, words.join('_').toUpperCase(), camel(words), ...(last.length > 6 ? [last, camel(last.split(/[-_]/).filter(Boolean))] : [])]
}

/** `OrdersUrl` of the field `ordersUrl`, as `getOrdersUrl()` has it. */
const getterEnd = (field: string): string => field[0]!.toUpperCase() + field.slice(1)

/** `@Value("${orders.url}") private String ordersUrl`, a field or a parameter that has the value of a setting. */
const INJECTED = /@(Value|ConfigProperty)\s*\(\s*(?:(?:value|name)\s*=\s*)?("[^"\n]{1,300}")[^()\n]{0,200}\)\s*(?:(?:private|protected|public|final|static|val|var|lateinit)\s+)*(?:[A-Z][\w<>,.?[\]]*\s+)?([A-Za-z_$][\w$]*)\s*[;=,):]/g

/** `(id: string, all = false) => `, `id => `. */
const parametersOf = (head: string): string[] => head.replace(/^async\s+/, '').replace(/^\(([^()]*)\).*$|\s*=>.*$/s, '$1').split(',').map(p => /^\s*([\w$]*)/.exec(p)![1]!)

function* definitionsIn(file: string, text: string): Generator<Definition> {
  const lines = new Lines(text)
  for (const m of text.includes('@Value') || text.includes('@ConfigProperty') ? text.matchAll(INJECTED) : []) {
    const value = m[2]!.slice(1, -1)
    const pieces = m[1] === 'Value' ? expressionsOf(m[2]!, file).value(0).pieces : [{ key: value }]
    if (pieces.length === 0 || pieces.every(p => p === null)) continue
    yield { name: m[3]!, file, at: m.index, end: m.index + m[0].length, line: lines.at(m.index), pieces, isFunction: false, parameters: [] }
  }
  for (const m of text.matchAll(DEFINES)) {
    const value = m[2]!
    const head = ARROW.exec(value)?.[0] ?? ''
    const arrow = head.length
    const { pieces } = expressionsOf(value.slice(arrow), file).value(0)
    if (pieces.length === 0 || pieces.every(p => p === null)) continue
    const at = m.index + m[0].indexOf(m[1]!)
    yield { name: m[1]!, file, at, end: at + m[0].length, line: lines.at(at), pieces, isFunction: arrow > 0, parameters: arrow > 0 ? parametersOf(head) : [] }
  }
}

function repositoryNames(settings: Settings, definitions: ReadonlyMap<string, Definition[]>): RepositoryNames {
  const byFile = Map.groupBy([...definitions.values()].flat(), d => d.file)
  const words = new Map<string, string[]>()
  for (const file of byFile.keys()) words.set(fileWord(file), [...(words.get(fileWord(file)) ?? []), file])
  const imported = new Map<string, ReadonlySet<string>>()
  const importedBy = (from: FileFacts): ReadonlySet<string> => {
    let files = imported.get(from.file)
    if (!files) imported.set(from.file, (files = new Set([...from.imports].flatMap(i => words.get(i) ?? []).filter(f => f !== from.file))))
    return files
  }
  const prints = new Map<Definition, string>()
  const print = (d: Definition): string => {
    const known = prints.get(d) ?? JSON.stringify(d.pieces)
    prints.set(d, known)
    return known
  }
  return {
    settings,
    definitionOf(name, from) {
      const parts = name.split('.')
      const all = (definitions.get(parts.at(-1)!) ?? []).filter(d => d.file !== from.file)
      if (all.length === 0) return null
      const imports = importedBy(from)
      // OrdersRoutes.BY_ID: the file of the class in front
      const near = all.filter(d => imports.has(d.file) || (parts.length > 1 && fileWord(d.file).toLowerCase() === parts.at(-2)!.toLowerCase()))
      const known = near.length > 0 ? near : parts.at(-1)!.length >= 6 ? all : []
      // each service of the repository has a file of this name: its own counts
      const folders = Math.max(...known.map(d => sharedFolders(d.file, from.file)))
      const of = known.filter(d => sharedFolders(d.file, from.file) === folders)
      return of.length > 0 && of.every(d => print(d) === print(of[0]!)) ? of[0]! : null
    },
    basesOf: from => [...importedBy(from)].flatMap(f => byFile.get(f) ?? []),
  }
}

/** Languages whose files say what they use: an import, or the same package. */
const SAYS_ITS_IMPORTS = new Set(['js', 'jvm', 'python', 'go', 'rs'])
const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0))
const lastWord = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
/** `../views/dataset.js` as written in `web/src/router.ts` is `web/src/views/dataset`; null when it leaves the repository. */
function resolved(from: string, written: string): string | null {
  const parts = folderOf(from).split('/').filter(Boolean)
  for (const part of written.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}
const withoutEnding = (path: string): string => path.replace(/\.[A-Za-z\d]+$/, '')
/** `import { Record, Page as P } from '../generated/api'`, `const { Record } = require('../generated/api')`: each name with the path it comes from. */
function namedImports(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const note = (names: string, from: string) => {
    for (const n of names.matchAll(/[A-Za-z_$][\w$]*/g)) if (!/^(?:type|as|default)$/.test(n[0])) out.set(n[0], from)
  }
  for (const m of text.matchAll(/\bimport\s+([^'"`;]{1,800}?)\s+from\s+["']([^"'\n]+)["']/g)) note(m[1]!, m[2]!)
  for (const m of text.matchAll(/\b(?:const|let|var)\s+(\{[^{}]{1,800}\}|[A-Za-z_$][\w$]*)\s*=\s*require\(\s*["']([^"'\n]+)["']\s*\)/g)) note(m[1]!, m[2]!)
  return out
}

/**
 * Whether a file that names `word` means this file and not another of the same name. A catalogue of data sets has a
 * `dataset.ts` in every package: who imports one of them uses none of the others, and a policy or a page in another
 * language uses none at all. Where the name is the only one, or the language does not say what it uses, the name is enough.
 */
function meansFile(user: string, text: string, imports: ReadonlySet<string>, word: string, file: string, sameName: number): boolean {
  if (sameName <= 1) return true
  if (familyOf(user) !== familyOf(file)) return false
  if (!SAYS_ITS_IMPORTS.has(familyOf(user))) return true
  const folder = folderOf(file)
  // the same package, or the package is what is imported: `import shop.clients.*`, `import "shop/clients"`
  if (folderOf(user) === folder || imports.has(lastWord(folder))) return true
  const target = withoutEnding(file)
  for (const m of text.matchAll(/["']([^"'\n]+)["']/g)) {
    const written = m[1]!
    if (fileWord(written) !== word && withoutEnding(lastWord(written)) !== word) continue
    if (written.startsWith('.')) {
      if (resolved(user, withoutEnding(written)) === target) return true
    } else if (lastWord(folderOf(written)).toLowerCase() === lastWord(folder).toLowerCase() && lastWord(folder) !== '') return true
  }
  return false
}

/**
 * Which of the API's fields the code near each call names: the file of the call, the types it names, and the files that
 * use it. A call often stands in a client of its own; the field is read by whoever uses that.
 */
async function readersOf(source: ApiCallSource, calls: readonly FoundCall[], fields: readonly string[], byWord: ReadonlyMap<string, string[]>, code: readonly string[], isLate: () => boolean): Promise<{ readers: NamesOfFile[]; of: Map<string, number[]> }> {
  const wanted = new Map<string, string[]>()
  for (const f of fields) if (fieldKey(f) !== '') wanted.set(fieldKey(f), [...(wanted.get(fieldKey(f)) ?? []), f])
  const files = [...new Set(calls.map(c => c.file))]
  const near = new Map<string, Set<string>>(files.map(f => [f, new Set([f])]))
  if (wanted.size === 0 || files.length === 0) return { readers: [], of: new Map() }
  for (const file of files) {
    const text = await source.read(file)
    if (text === null) continue
    const imports = importsOf(text)
    const saysImports = SAYS_ITS_IMPORTS.has(familyOf(file))
    const named = familyOf(file) === 'js' ? namedImports(text) : new Map<string, string>()
    // types by the name of their file: Order in Order.java, order.ts, order.py
    for (const type of new Set([...text.matchAll(/\b[A-Z][A-Za-z\d]{2,60}\b/g)].map(m => m[0]))) {
      const at = byWord.get(type) ?? byWord.get(type[0]!.toLowerCase() + type.slice(1)) ?? byWord.get(type.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase()) ?? []
      if (at.length !== 1 || near.get(file)!.size >= API_CALL_LIMITS.near || settingsFormat(at[0]!)) continue
      const found = at[0]!
      // a type of the language itself (`Record<string, unknown>`, `new Date()`) is not the one file of that name somewhere else
      if (saysImports && !imports.has(type) && !imports.has(fileWord(found)) && folderOf(found) !== folderOf(file) && !imports.has(lastWord(folderOf(found)))) continue
      // nor is a name that the file imports from another place: `import { Record } from '../generated/api'`
      const from = named.get(type)
      if (from?.startsWith('.') && ![withoutEnding(found), folderOf(found)].includes(resolved(file, withoutEnding(from)) ?? '')) continue
      near.get(file)!.add(found)
    }
  }
  // who uses the files with calls
  const users = new Map<string, string[]>()
  for (const f of files) users.set(fileWord(f), [...(users.get(fileWord(f)) ?? []), f])
  const hasUser = alternatives([...users.keys()].filter(w => w.length > 3 && !/^(?:index|main|utils?|helpers?|common|types?|constants?)$/i.test(w)))
  if (hasUser) {
    for (const path of code) {
      if (near.has(path) && files.length > 50) continue
      if (isLate()) break
      const text = await source.read(path)
      if (text === null || !hasUser.test(text)) continue
      const imports = importsOf(text)
      for (const [word, of] of users) {
        if (!imports.has(word) && !(word.length > 5 && /^[A-Z]/.test(word) && new RegExp(`\\b${word}\\b`).test(text))) continue
        const sameName = byWord.get(word)?.length ?? of.length
        for (const f of of) if (f !== path && near.get(f)!.size < 2 * API_CALL_LIMITS.near && meansFile(path, text, imports, word, f, sameName)) near.get(f)!.add(path)
      }
    }
  }
  const readers: NamesOfFile[] = []
  const places = new Map<string, number>()
  let total = 0
  const read = async (path: string): Promise<number | null> => {
    const known = places.get(path)
    if (known !== undefined) return known < 0 ? null : known
    const names = new Map<string, number>()
    const text = readers.length < API_CALL_LIMITS.readers && total < API_CALL_LIMITS.names ? await source.read(path) : null
    for (const [i, line] of (text ?? '').split('\n').entries()) {
      for (const m of line.matchAll(/[A-Za-z_$][\w$]*(?:-[a-z][\w]*)*/g)) for (const f of wanted.get(fieldKey(m[0])) ?? []) if (!names.has(f)) names.set(f, i + 1)
    }
    if (names.size === 0) {
      places.set(path, -1)
      return null
    }
    total += names.size
    readers.push({ file: path, names: [...names].slice(0, API_CALL_LIMITS.names).map(([name, line]) => ({ name, line })) })
    places.set(path, readers.length - 1)
    return readers.length - 1
  }
  const of = new Map<string, number[]>()
  for (const [file, paths] of near) {
    const list: number[] = []
    for (const p of paths) {
      const at = await read(p)
      if (at !== null) list.push(at)
    }
    of.set(file, list)
  }
  return { readers, of }
}
