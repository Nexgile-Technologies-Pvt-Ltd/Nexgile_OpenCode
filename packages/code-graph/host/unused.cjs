/**
 * Code that is probably never used (DBR-8), as data. `host.cjs serve` answers its tool `unused` from here.
 *
 * The engine's own reports find the functions, classes and whole files that nothing in the repository reaches, and know what
 * a framework, a test runner or an entry point starts. They say nothing of a database's routines and of mainframe programs,
 * so those have a rule here: nothing is linked to one, and its name is written nowhere else.
 *
 * Code can be called by a name that stands in a table, a file of settings or a string. Such a name is no link of the graph,
 * so every file of the repository is looked through: what is named anywhere else, comments left out, is not claimed (`named`).
 * In C and C++, the code itself is looked through as well (`C_FILES`).
 * What only unused code uses is unused too (`only_unused`). A trigger, a table and a paragraph of a program are never claimed:
 * the database runs the one, others may fill the other, and a paragraph is also run from the one above it.
 *
 * `startable` is what a list of calls can name and is not claimed: the routes, jobs, programs, scripts and routines. Nothing in
 * the code can say whether a route is still asked for or a job still runs (`used` false). A script is a file that somebody
 * starts by its name. Nobody looked for what starts it, so it is not said to be unused (`used` true).
 *
 * A line that imports something is no code that runs, and is not listed. Neither is a method that only reads or sets a field of
 * its object where libraries find it by the field's name (`BY_FIELD`): the graph has no caller for `getLogo`, and every answer
 * in JSON runs it.
 *
 * Names, files and lines only, never source. `hidden` are positions in the graph's list of files, as in `uses.cjs`: what a
 * hidden file uses is used, and the file is not named.
 *
 * With `forReview` it also lists what is less sure, for a caller that looks at each piece afterwards (SCN-5): the pieces of a file that
 * nothing reaches and only a name keeps, when their own names stand nowhere; and, in every language, what only tests use.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { StringDecoder } = require('node:string_decoder')
const { DATA, extensionOf, withoutComments } = require('./flags.cjs')
const { PAGES, linksIn, linksInCode, probesIn, routeFinder } = require('./page-links.cjs')
const { CASELESS, isTest, plain, reader, short, what } = require('./uses.cjs')

const MAX_FOUND = 2_000
const MAX_STARTABLE = 3_000
const MAX_NAMED = 100
/** Routines, programs and views that are looked at. */
const MAX_THINGS = 20_000
const MAX_FILES = 50_000
const MAX_BESIDE = 20_000
/** A larger file, such as the dump of a database, is read in pieces of this size, after all the others. */
const PIECE_BYTES = 1024 * 1024
/**
 * For reading the files, once the engine's reports are made. 16,000 files take one minute on a machine that does nothing
 * else and three beside other work, and what a file names that was not read would be claimed.
 */
const MAX_MS = 5 * 60_000
const MAX_LINE_CHARS = 4_000
/** Files of tests whose links are read for `forReview`. */
const MAX_TESTS = 5_000
const BLADE = /\.blade\.php$/i
/** Places of one name; what is named more often is used. */
const MAX_MENTIONS = 50
const MAX_ROUNDS = 12

const SQL = new Set(['sql', 'plsql', 'tsql'])
/** Files in which any word can name a program or a routine: databases, mainframes, scripts, and lists of data. */
const OPEN_FILES = new Set(['sql', 'pks', 'pkb', 'plsql', 'pkg', 'prc', 'fnc', 'trg', 'vw', 'ddl', 'dml', 'pls', 'tps', 'tpb', 'cbl', 'cob', 'cpy', 'jcl', 'proc', 'rexx', 'rex', 'cl', 'clle', 'clp', 'rpg', 'rpgle', 'sqlrpgle', 'sh', 'ksh', 'bash', 'bat', 'cmd', 'ctl', 'csd', 'par', 'prm', 'lst', 'csv', 'tsv', 'dat', 'txt'])
/** Files that are written for people: what they name is not used by that. */
const PROSE = new Set(['md', 'mdx', 'rst', 'adoc', 'html', 'htm'])
/** What a script does with a routine that is no use of it. */
const KEPT_BY = /^\s*(?:drop|alter|grant|revoke|show\s+err\w*|comment\s+on|prompt|audit|analyze|create\s+(?:or\s+replace\s+)?(?:public\s+)?synonym)\b/i
const END_OF = /^\s*end\s+["\w$#.]+\s*;/i
const QUOTED = /(["'`])((?:\\.|(?!\1)[^\\\n]){1,300})\1/g
const WORD = /[A-Za-z_$#@\u0080-\uffff][\w$#@\u0080-\uffff-]*/g
/** Something that can be the path of a file. */
const PATH_LIKE = /[^\s"'`(),;=:<>|&*[\]]+/g
/** What a file of a compiled language may be called where it runs. */
const COMPILED = { ts: ['js'], tsx: ['js', 'jsx'], mts: ['mjs'], cts: ['cjs'] }
/** Files that no code names, because a tool or the compiler finds them: settings in `.storybook/`, and declarations of types. */
const FOUND_BY_A_TOOL = /(?:^|\/)\.[^/]+\/|\.d\.[cm]?ts$/
/** `scanner_darwin.go`, `sum_linux_arm64.go`: Go reads such a file only when it builds for that system or processor. */
const GO_PLATFORM = /_(?:aix|android|darwin|dragonfly|freebsd|illumos|ios|js|linux|netbsd|openbsd|plan9|solaris|wasip1|windows|386|amd64|arm|arm64|loong64|mips|mipsle|mips64|mips64le|ppc64|ppc64le|riscv64|s390x|wasm)\.go$/
/** And one that begins with a condition only when that holds. */
const GO_CONDITION = /^\/\/(?:go:build| ?\+build) /m
/** `function name(` that is a statement. Elsewhere it is a value, used where it stands: `return function name(`. */
const DECLARED = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\b/
/** Languages whose libraries for JSON, forms, templates and databases read and fill an object by `getLogo`, `isLogo` and `setLogo`. */
const BY_FIELD = new Set(['java', 'groovy', 'php'])
const ACCESSOR = /^(?:get|set|is)([A-Z0-9_].*)$/
/**
 * The languages of C. A name that stands in a macro (`MESSAGE_DEF(PAGING, paging_t)`), in a table of functions or as the type of
 * a field is no link of the graph, and the file that uses it need not include the one that declares it.
 */
const C_FILES = new Set(['c', 'h', 'cc', 'hh', 'cpp', 'hpp', 'cxx', 'hxx', 'ipp', 'inl', 'm', 'mm'])
const C_LANGUAGES = new Set(['c', 'cpp', 'objc'])
/** `~Session`, `operator=`, `operator int`. And what has no name: `<anonymous>`. */
const OPERATOR = /^(?:~|operator(?![\w$])|<)/
/**
 * What a program calls without writing its name, so that no link and no search can find the use: operators (`order != null`, `a + b`,
 * `row[0]`), conversions, constructors and destructors, and what a loop, `using`, `await` or the serialisation asks of an object.
 */
const UNWRITTEN = {
  c: OPERATOR,
  cpp: OPERATOR,
  objc: OPERATOR,
  csharp: /^(?:~|operator(?![\w$])|<|(?:Deconstruct|Dispose(?:Async)?|Get(?:Async)?Enumerator|MoveNext(?:Async)?|GetAwaiter|GetPinnableReference)$)/,
  dart: /^(?:[^\p{L}_$]|call$)/u,
  groovy: /^(?:plus|minus|multiply|div|mod|power|or|and|xor|next|previous|positive|negative|bitwiseNegate|getAt|putAt|leftShift|rightShift|rightShiftUnsigned|isCase|asBoolean|asType|call|compareTo|propertyMissing|methodMissing)$/,
  java: /^(?:readObject|readObjectNoData|readResolve|writeObject|writeReplace|finalize)$/,
  lua: /^__/,
  ruby: /^(?:[^\p{L}_]|(?:initialize(?:_copy|_dup|_clone)?|each|call|coerce|hash|eql\?|inspect|to_(?:s|str|sym|a|ary|h|hash|i|int|f|r|proc|path)|method_missing|respond_to_missing\?|const_missing|method_added|inherited|included|extended|prepended)$)/u,
  scala: /^(?:[^\p{L}_$`]|unary_|(?:apply|unapply|unapplySeq|update|map|flatMap|foreach|withFilter|applyDynamic|selectDynamic|updateDynamic)$)/u,
  swift: /^(?:[^\p{L}_`]|(?:subscript|deinit|callAsFunction|dynamicallyCall)$)/u,
}
/** Kotlin says it of a function itself: `operator fun plus`. */
const KOTLIN_OPERATOR = /\boperator\b[^{=(]*\bfun\b/
const C_HEADER = /\.(?:h|hh|hpp|hxx|ipp|inl)$/
/** Words after which a name is used, though they look like the type of what is declared. */
const C_STATEMENT = /^\s*(?:return|else|case|goto|new|delete|throw|co_return|co_await|co_yield)\b/
/** Files that say how what is in their folder is built, or put into an image: it is a service or a module of its own. */
const BUILT_BY = /^(?:pom\.xml|.+\.gradle(?:\.kts)?|build\.(?:sbt|mill|xml)|package\.json|deno\.jsonc?|go\.mod|Cargo\.toml|pyproject\.toml|setup\.(?:py|cfg)|requirements\.txt|Pipfile|composer\.json|Gemfile|mix\.exs|rebar\.config|Package\.swift|Dockerfile|.+\.(?:cs|fs|vb)proj)$/i
/** Files that are started by their name. */
const SCRIPTS = new Set(['sh', 'ksh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'pl'])
/** And those that are when they say it: with `#!` as their first characters, or, in Python, with what runs when they are started. */
const MAY_START = new Set(['py', 'rb', 'js', 'mjs', 'cjs', 'ts', 'mts', 'php', 'lua', 'r'])
const STARTS_IN_PYTHON = /^if\s+__name__\s*==\s*["']__main__["']/m
/** Words that start what comes after them. */
const RUNS = /\b(?:call|exec|execute|begin|perform|run|submit|start)\s+(?:["\w$#]+\.)*"?$/i

/** A method of Go with a capital: a library may call it through an interface of its own, such as `ServeRADIUS`. */
const isOpenInGo = node => node.language === 'go' && node.kind === 'method' && /^\p{Lu}/u.test(node.name)

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const lower = text => text.toLowerCase()
/** A name that is no word of a language: `calledByName`, `used_by_name`, `TAX01`. */
const isTelling = name => /[a-z][A-Z]|[A-Za-z][_-][A-Za-z\d]|[A-Za-z]\d/.test(name)

/** `report`: the engine's `buildDeadCodeReport` and `buildUnreachedFilesReport`. */
function unusedOf(entry, view, args, { buildDeadCodeReport, buildUnreachedFilesReport }) {
  const { graph, db, hiddenFiles, seen, thingOf, withParts } = reader(entry, view, args.hidden)
  let until = Infinity
  let cut = false
  const root = (() => { try { return fs.realpathSync(view) } catch { return null } })()
  /** The file on the disk, and null for one outside of the folder or gone since the graph was built. */
  const onDisk = file => {
    if (root === null) { cut = true; return null }
    try {
      const at = fs.realpathSync(path.join(root, file))
      return path.relative(root, at).startsWith('..') ? null : { at, size: fs.statSync(at).size }
    } catch {
      return null
    }
  }
  /** The text of a file in pieces of whole lines, each with the number of its first line. Nothing for a picture or a program. */
  const piecesOf = function* (file) {
    const disk = onDisk(file)
    if (disk === null) return
    let open = null
    try {
      open = fs.openSync(disk.at, 'r')
      const buffer = Buffer.alloc(Math.max(1, Math.min(PIECE_BYTES, disk.size)))
      const decoder = new StringDecoder('utf8')
      let rest = ''
      let first = 1
      for (let read = 0, started = false; ; started = true) {
        if (Date.now() > until) { cut = true; return }
        read = fs.readSync(open, buffer, 0, buffer.length, null)
        if (read === 0) break
        const text = decoder.write(buffer.subarray(0, read))
        if (!started && text.slice(0, 1_000).includes('\0')) return
        const end = text.lastIndexOf('\n')
        // Of a line that is longer than anybody reads, the start is enough: it is passed over
        if (end < 0) { if (rest.length <= MAX_LINE_CHARS) rest += text; continue }
        const piece = rest + text.slice(0, end)
        yield { text: piece, first }
        first += piece.split('\n').length
        rest = text.slice(end + 1)
      }
      if (rest !== '') yield { text: rest, first }
    } catch {
      // gone since the graph was built
    } finally {
      if (open !== null) fs.closeSync(open)
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The routines, programs and views of databases and mainframes

  const languages = [...CASELESS].map(language => `'${language}'`).join(',')
  const nodes = [...graph.getNodesByIds(db.prepare(`SELECT id FROM nodes WHERE language IN (${languages}) AND kind IN ('module', 'function', 'method', 'class', 'interface', 'struct') ORDER BY file_path, start_line LIMIT ?`).all(MAX_THINGS + 1).map(row => row.id)).values()].filter(node => seen(node))
  if (nodes.length > MAX_THINGS) cut = true
  /** A package in its specification and its body is one thing, and so is each of its routines. */
  const things = new Map()
  /** The names of packages, for `other_package.yearly`. */
  const packages = new Set()
  for (const node of nodes.slice(0, MAX_THINGS)) {
    const kind = what(node)
    const isSql = SQL.has(node.language)
    if (isSql ? !['procedure', 'function', 'routine', 'package', 'view'].includes(kind) : node.language === 'jcl' ? kind !== 'job' : node.kind !== 'module') continue
    const full = plain(node.qualifiedName)
    if (kind === 'package') packages.add(full.split('.').pop())
    const key = isSql ? `${kind === 'package' || kind === 'view' ? kind : 'routine'}\0${full}` : `${node.filePath}\0${full}`
    const held = things.get(key)
    if (held) held.nodes.push(node)
    else things.set(key, { key, full, kind, nodes: [node] })
  }
  const owners = new Map()
  const lines = new Map()
  // Packages first: a line of a routine is the routine's, not its package's
  const all = [...things.values()].sort((a, b) => Number(b.kind === 'package') - Number(a.kind === 'package'))
  for (const thing of all) {
    thing.thing = thingOf(thing.nodes)
    thing.first = thing.thing.first
    thing.name = lower(thing.full.split('.').pop())
    const parts = thing.full.split('.')
    const holder = parts.length > 1 ? parts.at(-2) : null
    thing.holder = holder !== null && packages.has(holder) && thing.kind !== 'package' ? holder : null
    thing.in = thing.holder === null ? null : short(thing.first.qualifiedName.split(/::|\./).at(-2))
    thing.test = thing.nodes.every(node => isTest(node.filePath))
    thing.own = withParts(thing.nodes.map(node => node.id))
    for (const id of thing.own) owners.set(id, thing)
    for (const node of thing.nodes) {
      if (!lines.has(node.filePath)) lines.set(node.filePath, [])
      lines.get(node.filePath).push({ from: node.startLine, to: Math.max(node.startLine, node.endLine), thing })
    }
    /** What uses it: another thing of this list, or null for anything else. */
    thing.users = []
    thing.inTests = 0
    thing.mentions = 0
  }
  /** The innermost thing around a line. */
  const thingAt = (file, line) => {
    let at = null
    for (const one of lines.get(file) ?? []) if (one.from <= line && line <= one.to && (at === null || one.to - one.from <= at.to - at.from)) at = one
    return at?.thing ?? null
  }

  const NO_USE = new Set(['contains', 'depends_on', 'exports'])
  for (const thing of all) {
    if (thing.kind === 'job') continue
    const links = graph.getIncomingEdgesTo([...thing.own]).filter(link => !NO_USE.has(link.kind) && !thing.own.has(link.source))
    const sources = graph.getNodesByIds([...new Set(links.map(link => link.source))])
    for (const { source } of links) {
      const node = sources.get(source)
      if (node && seen(node) && isTest(node.filePath)) thing.inTests++
      else thing.users.push(owners.get(source) ?? null)
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // What the engine claims of the other languages

  const isOurs = node => CASELESS.has(node.language)
  const someBuilds = new Map()
  /** A Go file that only some builds have. The graph links a call to the file of one of them; the others are used all the same. */
  const isForSomeBuilds = file => {
    if (!file.endsWith('.go')) return false
    if (!someBuilds.has(file)) {
      const head = () => (piecesOf(file).next().value?.text ?? '').split(/^package\b/m)[0]
      someBuilds.set(file, GO_PLATFORM.test(file) || GO_CONDITION.test(head()))
    }
    return someBuilds.get(file)
  }
  const sameName = db.prepare("SELECT DISTINCT file_path FROM nodes WHERE name = ? AND kind = ? AND language = 'go'")
  /** Whether another build has this function from another file of its folder. */
  const hasOtherBuild = node => node.language === 'go' && sameName.all(node.name, node.kind).some(({ file_path: other }) =>
    other !== node.filePath && path.posix.dirname(other) === path.posix.dirname(node.filePath) && (isForSomeBuilds(other) || isForSomeBuilds(node.filePath)))
  const files = buildUnreachedFilesReport(graph).files.filter(file => file.category === 'unreferenced' && !hiddenFiles.has(file.filePath) && !isTest(file.filePath) && !CASELESS.has(file.language) && !lines.has(file.filePath) && !FOUND_BY_A_TOOL.test(file.filePath) && !isForSomeBuilds(file.filePath))
  const alone = new Set(files.map(file => file.filePath))
  const report = buildDeadCodeReport(graph, { includeExported: true, limit: MAX_FOUND * 2 })
  if (report.bounded || report.total > report.entries.length) cut = true
  const linesOf = new Map()
  const lineAt = (file, line) => {
    if (!linesOf.has(file)) linesOf.set(file, [...piecesOf(file)].flatMap(piece => piece.text.split('\n')))
    return linesOf.get(file)[line - 1] ?? ''
  }
  const isValue = node => {
    if (node.kind !== 'function') return false
    const line = lineAt(node.filePath, node.startLine)
    return /\bfunction\b/.test(line) && !DECLARED.test(line)
  }
  const fieldsOf = new Map()
  /** `getLogo` of a class with a field `logo`. What belongs to the class itself (`static`) no library asks an object for. */
  const isAccessor = node => {
    const said = node.kind === 'method' && !node.isStatic && BY_FIELD.has(node.language) ? ACCESSOR.exec(node.name) : null
    if (said === null) return false
    const over = graph.getIncomingEdgesTo([node.id], ['contains']).map(link => link.source)
    return over.some(id => {
      if (!fieldsOf.has(id)) fieldsOf.set(id, new Set([...graph.getNodesByIds(graph.getOutgoingEdgesFrom([id], ['contains']).map(link => link.target)).values()].filter(part => ['field', 'property', 'variable'].includes(part.kind)).map(part => lower(part.name).replace(/[$_]/g, ''))))
      const name = lower(said[1]).replace(/_/g, '')
      return fieldsOf.get(id).has(name) || fieldsOf.get(id).has(`is${name}`)
    })
  }
  /** In C the values of an enum are used by their own names, whatever the enum is called. */
  const namesOf = node => {
    if (node.kind !== 'enum' || !C_LANGUAGES.has(node.language)) return [node.name]
    const parts = graph.getNodesByIds(graph.getOutgoingEdgesFrom([node.id], ['contains']).map(link => link.target))
    return [node.name, ...[...parts.values()].filter(part => part.kind === 'enum_member').map(part => part.name)]
  }
  /** The line with the name: annotations may stand above it. */
  const declarationOf = node => {
    for (let line = node.startLine; line <= Math.min(node.endLine, node.startLine + 20); line++) if (/\bfun\b/.test(lineAt(node.filePath, line))) return lineAt(node.filePath, line)
    return ''
  }
  const isUnwritten = node => (node.language === 'kotlin' ? KOTLIN_OPERATOR.test(declarationOf(node)) : (UNWRITTEN[node.language]?.test(node.name) ?? false))
  const isClaimed = node => seen(node) && !isOurs(node) && !isTest(node.filePath) && node.kind !== 'import' && !isUnwritten(node) && !isValue(node) && !isAccessor(node) && !hasOtherBuild(node)
  const claimOf = (node, reason, inFile) => ({ file: node.filePath, names: namesOf(node), node, why: reason ? 'never_sent' : node.isExported || isOpenInGo(node) ? 'open_unused' : 'nothing_uses', inFile })
  /** The functions and classes of the files that are claimed as a whole. One of them counts only when a name keeps its file, and none the piece. */
  const inFiles = () => {
    const ids = files.flatMap(file => file.symbols.filter(symbol => symbol.kind === 'function' || symbol.kind === 'class').map(symbol => symbol.id))
    const used = new Set(graph.getIncomingEdgesTo(ids).filter(link => !NO_USE.has(link.kind) && link.source !== link.target).map(link => link.target))
    return [...graph.getNodesByIds(ids).values()].filter(node => !used.has(node.id) && isClaimed(node)).map(node => claimOf(node, null, true))
  }
  /** Functions and classes that something uses, and all of it is tests. What other code only passes on (`export { x } from`) may have users outside. */
  const onlyInTests = () => {
    const tests = graph.getFiles().map(file => file.path).filter(file => isTest(file) && !hiddenFiles.has(file))
    if (tests.length > MAX_TESTS) cut = true
    const uses = db.prepare("SELECT DISTINCT t.id FROM nodes s JOIN edges e ON e.source = s.id JOIN nodes t ON t.id = e.target WHERE s.file_path = ? AND e.kind NOT IN ('contains', 'exports', 'imports') AND t.kind IN ('function', 'class') LIMIT ?")
    const ids = new Set()
    for (const file of tests.slice(0, MAX_TESTS)) for (const { id } of uses.all(file, MAX_THINGS)) if (ids.size < MAX_THINGS) ids.add(id)
    if (ids.size === 0) return []
    const usedBy = new Map()
    const links = graph.getIncomingEdgesTo([...ids]).filter(link => !NO_USE.has(link.kind))
    const sources = graph.getNodesByIds([...new Set(links.map(link => link.source))])
    for (const link of links) if (link.source !== link.target) usedBy.set(link.target, (usedBy.get(link.target) ?? true) && isTest(sources.get(link.source)?.filePath ?? ''))
    return [...graph.getNodesByIds([...ids]).values()].filter(node => usedBy.get(node.id) === true && !alone.has(node.filePath) && isClaimed(node))
      .map(node => ({ file: node.filePath, names: namesOf(node), node, why: 'only_tests', inFile: false }))
  }
  const claimed = [
    ...files.map(file => ({ file: file.filePath, names: file.symbols.map(symbol => symbol.name), node: null, why: 'file_alone', inFile: false })),
    ...report.entries.filter(({ node }) => !alone.has(node.filePath) && isClaimed(node)).map(({ node, reason }) => claimOf(node, reason, false)),
    ...(args.forReview === true ? [...inFiles(), ...onlyInTests()] : []),
  ]

  // ---------------------------------------------------------------------------------------------------------------
  // Names that are written somewhere: in any file, also in one that the graph does not have

  /** Names of databases and mainframes, in any case → their things. */
  const anyCase = new Map()
  for (const thing of all) if (thing.kind !== 'job') anyCase.set(thing.name, [...(anyCase.get(thing.name) ?? []), thing])
  /** Names of the other languages as they are written → the claims about them. */
  const exact = new Map()
  for (const one of claimed) for (const name of one.names) exact.set(name, [...(exact.get(name) ?? []), one])
  /** Names that a file may have where it is named → the claims about files. */
  const fileNames = new Map()
  for (const one of claimed) {
    if (one.node !== null) continue
    const base = path.posix.basename(one.file)
    const extension = path.posix.extname(base)
    const stem = base.slice(0, base.length - extension.length)
    for (const name of [base, stem, ...(COMPILED[extension.slice(1)] ?? []).map(other => `${stem}.${other}`)]) fileNames.set(name, [...(fileNames.get(name) ?? []), one])
  }
  /** Lines that declare something of a name, whoever's it is: no use of it. */
  const declares = new Set()
  for (const node of nodes) if (anyCase.has(lower(node.name))) declares.add(`${node.filePath}\0${node.startLine}\0${lower(node.name)}`)

  const mentioned = (thing, file, line, known) => {
    if (++thing.mentions > MAX_MENTIONS) return
    const by = thingAt(file, line)
    if (by === thing || (by && thing.kind === 'package' && by.holder === thing.name)) { thing.mentions--; return }
    if (isTest(file)) { thing.inTests++; return }
    thing.users.push(by)
    thing.at ??= known ? { file, line } : { file: null, line: null }
  }
  const lookFor = (token, before, file, line, isOpen, known) => {
    const found = anyCase.get(lower(token))
    if (!found || declares.has(`${file}\0${line}\0${lower(token)}`)) return
    const qualifier = /([\w$#]+)"?\s*(?:\.|::)\s*"?$/.exec(before)?.[1].toLowerCase()
    for (const thing of found) {
      // `reports.yearly` is not `payroll.yearly`, and in a package the plain name is its own routine
      if (thing.holder !== null && qualifier !== thing.holder) {
        if (qualifier !== undefined && packages.has(qualifier)) continue
        const inside = qualifier === undefined ? thingAt(file, line) : null
        const around = inside?.holder ?? (inside?.kind === 'package' ? inside.name : null)
        if (around !== null && around !== undefined && around !== thing.holder && found.some(other => other.holder === around)) continue
      }
      // In other languages a word is a word, unless it is written like the name or stands behind a call
      if (!isOpen && !isTelling(token) && !(token === thing.first.name && token === token.toUpperCase() && token.length > 3) && qualifier === undefined && !RUNS.test(before)) continue
      mentioned(thing, file, line, known)
    }
  }
  /**
   * The name that was found, when it is not the claimed thing's own: something that a file declares, or a value of an enum of C.
   * Without it the reader looks for the file's name at the place, and it is not there (#1293).
   */
  const foundAs = (one, token) => (one.node === null || token !== one.node.name ? { name: short(token) } : {})
  const lookForExact = (token, before, file, line, known) => {
    for (const one of exact.get(token) ?? []) {
      if (one.at || one.file === file && (one.node === null || (one.node.startLine <= line && line <= one.node.endLine))) continue
      if (isTelling(token) || /(?:\.|::|#|->)$/.test(before)) one.at = known ? { file, line, ...foundAs(one, token) } : { file: null, line: null }
    }
  }
  /** In C the name alone is a use, wherever its code has it, but for the lines that declare it. */
  const lookForInC = (token, from, line, file, at) => {
    for (const one of exact.get(token) ?? []) {
      if (one.at || !C_FILES.has(extensionOf(one.file)) || (one.file === file && (one.node === null || (one.node.startLine <= at && at <= one.node.endLine)))) continue
      if (!declaresInC(line.slice(0, from), line.slice(from + token.length), C_HEADER.test(file))) one.at = { file, line: at, ...foundAs(one, token) }
    }
  }
  /** `tsx src/extract.ts` in a script, `filename: 'worker.ts'` in the settings of a build. */
  const lookForFiles = (line, file, at, known) => {
    for (const [found] of line.matchAll(PATH_LIKE)) {
      // `/js/menu.js?v=3`: a page asks for the file like this, so that no browser shows an old one
      const written = found.replace(/[?#].*$/, '')
      const base = written.slice(written.lastIndexOf('/') + 1)
      for (const one of fileNames.get(base) ?? []) {
        if (one.at || one.file === file || !namesFile(written, base, one.file, file)) continue
        one.at = known ? { file, line: at } : { file: null, line: null }
      }
    }
  }
  const wordsOf = function* (text) {
    for (const found of text.matchAll(WORD)) {
      yield [found[0], found.index]
      // `A-B` is a name of COBOL and a sum elsewhere, and `shop.Old#run` has two names
      if (/[-#@$]/.test(found[0])) for (const part of found[0].matchAll(/[^-#@$]+/g)) yield [part[0], found.index + part.index]
    }
  }
  // The routes, and those that something here asks for: code by a link of the graph or by its address in a string, a page by an
  // address in it, and a probe in the settings
  const routes = graph.getNodesByIds(db.prepare("SELECT id FROM nodes WHERE kind = 'route' ORDER BY file_path, start_line LIMIT ?").all(MAX_STARTABLE).map(one => one.id))
  const asked = new Set(routes.size === 0 ? [] : graph.getIncomingEdgesTo([...routes.keys()]).filter(link => !NO_USE.has(link.kind)).map(link => link.target))
  const routesOf = asked.size < routes.size ? routeFinder([...routes.values()].filter(node => !asked.has(node.id))) : null

  /** Where a route is made, its address is no use of it. */
  const askFor = (links, file, line) => {
    for (const link of links) for (const node of routesOf(link)) if (node.filePath !== file || node.startLine !== line) asked.add(node.id)
  }

  const lookThrough = (file, known) => {
    const extension = extensionOf(file)
    const isPage = routesOf !== null && PAGES.has(extension) && !isTest(file)
    if (PROSE.has(extension) && !isPage) return
    for (const piece of piecesOf(file)) {
      if (isPage) askFor(linksIn(piece.text))
      if (!PROSE.has(extension)) lookThroughPiece(piece, file, extension, known)
    }
  }
  const lookThroughPiece = ({ text, first }, file, extension, known) => {
    const isOpen = OPEN_FILES.has(extension)
    // The graph takes a template of Blade for PHP that holds text alone, and has no link for the calls in it
    const isData = DATA.has(extension) || !known || BLADE.test(file)
    const isC = !isData && C_FILES.has(extension)
    const canAsk = routesOf !== null && !isTest(file)
    if (canAsk) askFor(probesIn(text))
    // `//` begins a line of a job, and a comment elsewhere
    const all = extension === 'jcl' || extension === 'proc' ? text.split('\n').map(line => (line.startsWith('//*') ? '' : line)) : isData || extension === 'csv' || extension === 'txt' ? text.split('\n') : withoutComments(text, extension)
    all.forEach((line, index) => {
      if (line.length > MAX_LINE_CHARS || (isOpen && (KEPT_BY.test(line) || END_OF.test(line)))) return
      const at = first + index
      for (const [word, from] of wordsOf(line)) {
        lookFor(word, line.slice(Math.max(0, from - 80), from), file, at, isOpen, known)
        if (isData && exact.has(word)) lookForExact(word, line.slice(Math.max(0, from - 2), from), file, at, known)
        if (isC && exact.has(word)) lookForInC(word, from, line, file, at)
      }
      if (fileNames.size > 0) lookForFiles(line, file, at, known)
      if (isData) return
      if (canAsk) askFor(linksInCode(line), file, at)
      for (const found of line.matchAll(QUOTED)) {
        if (/\s/.test(found[2])) continue
        for (const [word, from] of wordsOf(found[2])) if (exact.has(word)) lookForExact(word, found[2].slice(Math.max(0, from - 2), from), file, at, known)
      }
    })
  }
  const isScript = file => {
    const extension = extensionOf(file)
    if (SCRIPTS.has(extension)) return true
    if (!MAY_START.has(extension)) return false
    for (const { text, first } of piecesOf(file)) {
      if (first === 1 && text.startsWith('#!')) return true
      if (extension !== 'py') return false
      if (STARTS_IN_PYTHON.test(text)) return true
    }
    return false
  }
  const scripts = []
  const inGraph = new Set(graph.getFiles().map(file => file.path))
  // Counted from here: a report of a large repository would use it up, and a name that stands in a file be claimed
  until = Date.now() + (Number(args.maxMs) || MAX_MS)
  const listed = [...inGraph].filter(file => !hiddenFiles.has(file))
  const beside = root === null ? [] : filesBeside(root, inGraph)
  // What nothing reaches is on the other list, and a hidden file beside the graph is not known as one
  if (root !== null) for (const file of listed.slice(0, MAX_FILES)) if (!isTest(file) && !alone.has(file) && !lines.has(file) && isScript(file)) scripts.push(file)
  if (anyCase.size + exact.size + fileNames.size > 0 || routesOf !== null) {
    if (listed.length > MAX_FILES) cut = true
    if (beside.length > MAX_BESIDE) cut = true
    // The reader's rules for hidden files know the graph's files only, so one beside it is not named
    const files = [...listed.slice(0, MAX_FILES).map(file => [file, true]), ...beside.slice(0, MAX_BESIDE).map(file => [file, false])]
    // The largest last: when the time is over, it was enough for all the others
    const large = files.filter(([file]) => (onDisk(file)?.size ?? 0) > PIECE_BYTES)
    const later = new Set(large)
    for (const one of files) if (!later.has(one)) lookThrough(...one)
    for (const one of large) lookThrough(...one)
  }
  // Single files are still read, to say how long they are
  until = Infinity

  // ---------------------------------------------------------------------------------------------------------------
  // What is unused: what nothing uses, and what only such code uses

  const unused = new Set(all.filter(thing => thing.kind !== 'job' && !thing.test && thing.users.length === 0))
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const more = all.filter(thing => thing.kind !== 'job' && !thing.test && !unused.has(thing) && thing.users.every(user => user !== null && (unused.has(user) || user === thing)))
    if (more.length === 0) break
    for (const thing of more) unused.add(thing)
  }
  const inUnusedPackage = thing => thing.holder !== null && [...unused].some(other => other.kind === 'package' && other.name === thing.holder)

  /** What a list of calls would have it under. A function of an application is in none: only production coverage knows it. */
  const sortOf = node => (node.kind === 'route' ? 'route' : SQL.has(node.language) ? (what(node) === 'view' ? null : 'routine') : isOurs(node) ? 'program' : null)
  const row = (node, more) => ({ name: short(node.name), what: what(node), sort: sortOf(node), file: node.filePath, line: node.startLine, in: null, ...more })
  const lengthOf = list => list.reduce((sum, node) => sum + Math.max(1, node.endLine - node.startLine + 1), 0)
  /** Without the lines that only announce it, as a package's specification does. */
  const bodyOf = thing => {
    const bodies = thing.nodes.filter(node => node.kind !== 'interface' && node.endLine > node.startLine)
    return bodies.length > 0 ? bodies : thing.nodes.slice(0, 1)
  }
  const holderOf = id => {
    const over = graph.getIncomingEdgesTo([id], ['contains']).map(link => link.source)
    const node = over.length > 0 ? graph.getNode(over[0]) : null
    return node && node.kind !== 'file' && node.kind !== 'namespace' ? short(node.name) : null
  }

  const found = []
  const named = []
  for (const thing of unused) {
    if (inUnusedPackage(thing)) continue
    const by = thing.users.find(user => user !== thing)
    found.push({ ...row(thing.first, { in: thing.in }), lines: lengthOf(bodyOf(thing)), why: by ? 'only_unused' : thing.inTests > 0 ? 'only_tests' : 'nothing_uses', by: by ? short(by.first.name) : null, nodes: thing.nodes })
  }
  const keptByName = new Set(claimed.filter(one => one.node === null && one.at).map(one => one.file))
  for (const one of claimed) {
    // Of a file that goes as a whole nothing is listed by itself, and what stands somewhere is said with its file
    if (one.inFile && (one.at || !keptByName.has(one.file))) continue
    const first = one.node ?? { name: path.posix.basename(one.file), filePath: one.file, startLine: 1 }
    const said = one.node ? row(one.node, { in: holderOf(one.node.id) }) : { name: short(first.name), what: 'file', sort: null, file: one.file, line: 1, in: null }
    if (one.at) named.push({ ...said, at: one.at })
    else found.push({ ...said, lines: one.node ? lengthOf([one.node]) : linesOfFile(one.file), why: one.why, by: null, nodes: one.node ? [one.node] : null })
  }
  // Those that no code calls and whose name stands somewhere: the reader is told where
  for (const thing of all) {
    if (thing.kind === 'job' || thing.test || unused.has(thing) || !thing.at) continue
    const linked = graph.getIncomingEdgesTo([...thing.own]).some(link => !NO_USE.has(link.kind) && !thing.own.has(link.source))
    if (!linked) named.push({ ...row(thing.first, { in: thing.in }), at: thing.at })
  }

  /** Files in which nothing is used: all that they declare is on the list. */
  const taken = new Set(found.flatMap(one => (one.nodes ?? []).map(node => node.id)))
  const whole = new Map()
  const isWhole = one => {
    if (one.nodes === null) return true
    if (!whole.has(one.file)) {
      const holder = db.prepare("SELECT id FROM nodes WHERE kind = 'file' AND file_path = ?").get(one.file)
      const inside = holder ? graph.getOutgoingEdgesFrom([holder.id], ['contains']).map(link => link.target) : []
      const parts = [...graph.getNodesByIds(inside).values()].filter(node => !['import', 'export', 'parameter', 'field', 'route', 'package', 'section', 'dataset'].includes(node.kind))
      whole.set(one.file, parts.length > 0 && parts.every(node => taken.has(node.id) || (node.kind === 'namespace' && graph.getOutgoingEdgesFrom([node.id], ['contains']).every(link => taken.has(link.target)))))
    }
    return whole.get(one.file)
  }

  const folder = file => file.slice(0, file.lastIndexOf('/') + 1)
  const inOrder = (a, b) => compare(folder(a.file), folder(b.file)) || compare(a.file, b.file) || a.line - b.line || compare(a.name, b.name)
  const rows = found.sort(inOrder).map(({ nodes: _, ...one }, index) => ({ ...one, whole: isWhole(found[index]) }))

  const isBuilt = new Map()
  /**
   * The folder of the service that a file is of: the nearest one above it that is built by itself. A list of the calls of one
   * service says nothing of the routes of another in the same repository. Null: not known.
   */
  const serviceOf = file => {
    if (root === null) return null
    const parts = file.split('/')
    for (let length = parts.length - 1; length >= 0; length--) {
      const at = parts.slice(0, length).join('/')
      if (!isBuilt.has(at)) {
        let names = []
        try { names = fs.readdirSync(path.join(root, at)) } catch { /* a folder that nobody can read is no service */ }
        isBuilt.set(at, names.some(name => BUILT_BY.test(name)))
      }
      if (isBuilt.get(at)) return at
    }
    return null
  }

  const startable = []
  for (const thing of all) if (!unused.has(thing) && !thing.test && thing.kind !== 'view') startable.push(row(thing.first, { in: thing.in, used: thing.kind !== 'job' && thing.users.length > 0, runs: null, service: null }))
  const links = routes.size === 0 ? [] : graph.getOutgoingEdgesFrom([...routes.keys()]).filter(link => !NO_USE.has(link.kind))
  const handlers = graph.getNodesByIds(links.map(link => link.target))
  const addresses = [...routes.values()].map(node => node.name.replace(/^[A-Z]+\s+/, ''))
  /** `app.use('/office', router)`: nobody calls it, but one of the routes that stand below it, and those are here themselves. */
  const isMount = node => /^USE \/./.test(node.name) && addresses.some(address => address.startsWith(`${node.name.slice(4)}/`))
  for (const node of routes.values()) {
    if (!seen(node) || isTest(node.filePath) || isMount(node)) continue
    const handler = links.filter(link => link.source === node.id).map(link => handlers.get(link.target)).find(one => seen(one) && ['function', 'method', 'class'].includes(one.kind))
    startable.push(row(node, { used: asked.has(node.id), runs: handler ? { name: short(handler.name), file: handler.filePath, line: handler.startLine } : null, service: serviceOf(node.filePath) }))
  }
  for (const file of scripts) startable.push({ name: short(path.posix.basename(file, path.posix.extname(file))), what: 'script', sort: 'program', file, line: 1, in: null, used: true, runs: null, service: null })
  startable.sort(inOrder)

  return {
    found: rows.slice(0, MAX_FOUND),
    foundTotal: rows.length,
    named: named.sort(inOrder).slice(0, MAX_NAMED),
    namedTotal: named.length + (report.excluded.mentioned ?? 0),
    startable: startable.slice(0, MAX_STARTABLE),
    startableTotal: startable.length,
    files: inGraph.size - hiddenFiles.size,
    cut: cut || rows.length > MAX_FOUND || startable.length > MAX_STARTABLE,
  }

  function linesOfFile(file) {
    let lines = 1
    for (const { text, first } of piecesOf(file)) lines = first + text.split('\n').length - 1
    return lines
  }
}

/**
 * Whether `written` in the file `from` means the file `file`. A path means it from where it stands (`./worker`), or, with its
 * ending, from some folder above (`src/worker.ts`). A plain `worker.ts` can be anybody's: it has to be a telling name, or stand
 * beside the file.
 */
function namesFile(written, base, file, from) {
  const hasEnding = base.includes('.') && base !== path.posix.basename(file, path.posix.extname(file))
  const withoutEnding = name => name.slice(0, name.length - (hasEnding ? path.posix.extname(base).length : 0))
  const target = file.slice(0, file.length - path.posix.extname(file).length)
  if (written.startsWith('.') && path.posix.join(path.posix.dirname(from), withoutEnding(written)) === target) return true
  if (!hasEnding) return false
  const parts = withoutEnding(written).split('/').filter(part => part !== '' && part !== '.' && part !== '..')
  if (parts.length > 1) return `/${target}`.endsWith(`/${parts.join('/')}`)
  return isTelling(parts[0] ?? '') || path.posix.dirname(from) === path.posix.dirname(file)
}

/**
 * Whether a line of C declares the name between `before` and `after` instead of using it: `int start(void);` in a header or at the
 * beginning of a line, `typedef uint32_t id_t;`, `} id_t;` and `struct id;`.
 */
function declaresInC(before, after, isHeader) {
  if (/^\s*(?:\[[^\]]*\]\s*)?;/.test(after)) return /\btypedef\b/.test(before) || /^\s*\}[\s*]*$/.test(before) || /\b(?:struct|class|union|enum)\s+$/.test(before)
  if (!/^\s*\(/.test(after) || C_STATEMENT.test(before)) return false
  const isIndented = /^\s/.test(before)
  if (isIndented && !isHeader) return false
  // `std::map<int, bool> found(`: what stands before the name is a type, and no sum, call or list
  if (/[^\w\s:*&~[\]]/.test(before.replace(/<[^<>]*>/g, '').replace(/<[^<>]*>/g, ''))) return false
  return isIndented ? /\w[\s*&]+$|>[\s*&]*$/.test(before) : true
}

/** Files of the folder that the graph does not have: lists of data and jobs that no parser reads. */
function filesBeside(root, inGraph) {
  const out = []
  const folders = ['']
  while (folders.length > 0 && out.length <= MAX_BESIDE) {
    const folder = folders.pop()
    let entries
    try { entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const file = folder === '' ? entry.name : `${folder}/${entry.name}`
      if (entry.isDirectory()) folders.push(file)
      else if (entry.isFile() && !inGraph.has(file)) out.push(file)
    }
  }
  return out.sort(compare)
}

module.exports = { unusedOf }
