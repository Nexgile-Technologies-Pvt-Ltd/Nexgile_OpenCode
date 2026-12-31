/**
 * The CodeGraph helper process. Nexgile Code never loads the engine into the app, the runner or an API: it starts this
 * file as a process of its own, on Node 22.5 or later (`node:sqlite`) or the app's Electron as Node, so the engine's
 * memory, crashes and minutes of CPU stay outside. Plain CommonJS, run as it is: nothing builds it.
 *
 *   node <flags> host.cjs build '<BuildRequest JSON>'    one build or update, then exits
 *   node <flags> host.cjs serve                          answers questions from finished graphs, one JSON line each
 *   node <flags> host.cjs pack '<PackRequest JSON>'      writes the portable form of a finished graph (portable.cjs), then exits
 *
 * The protocol (types: ../src/protocol.ts) is one JSON object a line. Only stdout carries it: the engine's own console
 * output goes to stderr.
 *
 * **build** indexes `root` and publishes the graph into `store` as a new generation:
 *   1. The work happens in `<root>/.nxgraph-nexgile`, the one place the engine can keep a graph it is writing. The
 *      folder ignores itself in Git, the engine never indexes it, and it is removed at the end, also of a build that
 *      failed (a build that was killed leaves it: the next one removes it first).
 *   2. An update starts from a copy of the published graph, so readers keep a finished graph the whole time and a
 *      build killed half way changes nothing. A graph of another engine is not updated but built again.
 *   3. The finished database is closed, checked, taken out of WAL mode (a reader then needs no write access) and moved
 *      to `<store>/graph-<generation>.db`; `graph.json` then names it, written with a rename. Older generations go.
 * The process lowers its own priority, and a watcher thread ends it when it passes `maxRssMb` or `timeoutMs`: a line
 * says which, then the process kills itself. (A timer on the main thread would not do: the engine's link passes hold
 * that thread for seconds.)
 *
 * **serve** keeps the graphs it was asked about open (read-only, at most `MAX_OPEN`), and answers with the engine's own
 * tools, to which it adds the links that are no calls (`dataLinks`), or with data: the graph's files, what people read on
 * a page (`uses.cjs`, `reach.cjs`, `flags.cjs`, `unused.cjs`), the comments of a file that say why (`rationale`, a table no tool of the engine
 * shows). The reader's folder (`view`) may be another checkout of the same repository than the one indexed: source is
 * read from there, and the engine marks each file that differs from the one it indexed. It ends when stdin closes.
 */
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { Worker, isMainThread, workerData } = require('node:worker_threads')
const { flagsOf } = require('./flags.cjs')
const { jobsOf } = require('./jobs.cjs')
const { declareTables } = require('./changelogs.cjs')
const { linkMappers } = require('./mappers.cjs')
const { linkQueryBuilders } = require('./query-builders.cjs')
const { linkSqlStrings } = require('./sql-strings.cjs')
const { fromText, openCalls, toText } = require('./open-calls.cjs')
const { findPackageSources } = require('./packages.cjs')
const { writePortable } = require('./portable.cjs')
const { reachOf } = require('./reach.cjs')
const { settingsOf } = require('./settings.cjs')
const { unusedOf } = require('./unused.cjs')
const { isTest, reader, usesOf } = require('./uses.cjs')
const { leaveOutWrittenByTools } = require('./written-by-tools.cjs')

const ENGINE = '@nexgile-technologies-pvt-ltd/nxgraph'
const BUILD_FOLDER = '.nxgraph-nexgile'
const DATABASE = 'nxgraph.db'
const MANIFEST = 'graph.json'
/** Graphs a serving process keeps open. Each costs its page cache and a few prepared statements. */
const MAX_OPEN = 4
/** Comments of one file that are answered. */
const MAX_COMMENTS = 200
/** A question's line is short; anything longer is not one. */
const MAX_LINE = 1024 * 1024

/** What every engine run in this product has in common. */
const FIXED_ENV = {
  NXGRAPH_DIR: BUILD_FOLDER,
  // The process is already started with the engine's flags, and it is the only one working on the graph
  NXGRAPH_WASM_RELAUNCHED: '1',
  NXGRAPH_NO_DAEMON: '1',
  NXGRAPH_NO_WATCH: '1',
  NXGRAPH_NO_WATCHDOG: '1',
}

function send(message) {
  // Synchronous on purpose: a line is out before the process can end or be killed
  const data = Buffer.from(`${JSON.stringify(message)}\n`)
  let offset = 0
  while (offset < data.length) {
    try {
      offset += fs.writeSync(1, data, offset)
    } catch (error) {
      if (error && error.code === 'EAGAIN') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
        continue
      }
      // Nobody reads any more: the parent is gone
      process.exit(0)
    }
  }
}

/** A code for the parent's logs and state. The error's text can name files, so it goes to stderr only. */
function failureCode(error) {
  if (error && typeof error.graphCode === 'string') return error.graphCode
  const code = error && error.code
  if (code === 'ENOSPC' || code === 'EDQUOT' || /database or disk is full/i.test(String(error && error.message))) return 'disk_full'
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'not_writable'
  return 'engine_error'
}

function fail(graphCode, message) {
  return Object.assign(new Error(message), { graphCode })
}

async function main() {
  Object.assign(process.env, FIXED_ENV)
  // stdout carries the protocol: whatever the engine prints goes to stderr
  for (const name of ['log', 'info', 'debug']) console[name] = (...args) => console.error(...args)
  const mode = process.argv[2]
  // When the machine runs out of memory, Linux ends this process before anything the person is working with
  if (process.platform === 'linux') try { fs.writeFileSync('/proc/self/oom_score_adj', mode === 'serve' ? '800' : '1000') } catch { /* no /proc */ }
  if (mode === 'build') return build(JSON.parse(process.argv[3]))
  if (mode === 'serve') return serve()
  if (mode === 'pack') return pack(JSON.parse(process.argv[3]))
  throw fail('bad_request', 'Usage: host.cjs build <json> | serve | pack <json>')
}

function engineRoot() {
  return path.dirname(require.resolve(`${ENGINE}/package.json`))
}

function engine() {
  const root = engineRoot()
  const lib = require(root)
  return { root, NxGraph: lib.default, DatabaseConnection: lib.DatabaseConnection, impactLinks: lib.DEFAULT_IMPACT_EDGE_KINDS, unsafeRoot: require(path.join(root, 'dist', 'directory.js')).unsafeIndexRootReason }
}

// ---------------------------------------------------------------------------------------------------------------
// build

function readManifest(store) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(store, MANIFEST), 'utf8'))
    return manifest && typeof manifest.file === 'string' && fs.existsSync(path.join(store, path.basename(manifest.file))) ? manifest : null
  } catch {
    return null
  }
}

/** The work folder's `.gitignore`: it hides the folder from Git, and its first line says whose it is. */
const WORK_MARK = '# Nexgile Code keeps the code graph it is building here and removes the folder when it is done.'

/** Removes our own work folder; anything else of that name (a project's own folder, a link) is left alone. */
function removeWork(work) {
  let stat
  try {
    stat = fs.lstatSync(work)
  } catch {
    return
  }
  let mark = ''
  if (stat.isDirectory()) {
    try { mark = fs.readFileSync(path.join(work, '.gitignore'), 'utf8') } catch { /* none */ }
  }
  if (!mark.startsWith(WORK_MARK)) throw fail('folder_in_use', `${BUILD_FOLDER} is not ours`)
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

function makeWork(work) {
  fs.mkdirSync(work)
  fs.writeFileSync(path.join(work, '.gitignore'), `${WORK_MARK}\n*\n`)
}

function move(from, to) {
  try {
    fs.renameSync(from, to)
  } catch (error) {
    if (!error || error.code !== 'EXDEV') throw error
    // The store is on another volume than the project
    fs.copyFileSync(from, to)
    fs.rmSync(from, { force: true })
  }
}

const oneWorker = () => process.env.NXGRAPH_NO_PARALLEL_RESOLVE === '1' && process.env.NXGRAPH_PARSE_WORKERS === '1'

function useOneWorker() {
  process.env.NXGRAPH_PARSE_WORKERS = '1'
  process.env.NXGRAPH_NO_PARALLEL_RESOLVE = '1'
  delete process.env.NXGRAPH_RESOLVE_WORKERS
}

async function build(request) {
  const { root, store, engineId, maxRssMb = 0, maxFiles = 0, timeoutMs = 0, niceness = 10, env = {}, endings = {}, commit = null, force = false } = request
  if (typeof root !== 'string' || !path.isAbsolute(root) || typeof store !== 'string' || !path.isAbsolute(store) || !engineId) {
    throw fail('bad_request', 'root, store and engineId are needed')
  }
  try {
    os.setPriority(0, niceness)
  } catch { /* a system that refuses keeps the normal priority */ }
  for (const [name, value] of Object.entries(env)) {
    if (/^NXGRAPH_[A-Z_]+$/.test(name) && !(name in FIXED_ENV)) process.env[name] = String(value)
  }
  const startedAt = Date.now()
  new Worker(__filename, { workerData: { watch: true, maxRssMb, timeoutMs, parentPid: process.ppid } }).unref()

  const { root: folder, NxGraph, unsafeRoot } = engine()
  tellEndings(folder, endings)
  findPackageSources(folder)
  const unsafe = unsafeRoot(root)
  if (unsafe) throw fail('unsafe_folder', `Not a project folder: ${unsafe}`)
  // minified libraries and bundles: not the repository's own code, and the engine takes minutes for each (#1281)
  leaveOutWrittenByTools(folder, root, [BUILD_FOLDER])
  fs.mkdirSync(store, { recursive: true })
  const work = path.join(root, BUILD_FOLDER)
  const database = path.join(work, DATABASE)
  const published = readManifest(store)
  const update = !force && published !== null && published.engineId === engineId
  removeWork(work)
  makeWork(work)

  let peakRssMb = 0
  let lastProgress = 0
  let lastPhase = ''
  let files = 0
  let stop = new AbortController()
  const progress = step => {
    const rssMb = Math.round(process.memoryUsage.rss() / 1024 / 1024)
    peakRssMb = Math.max(peakRssMb, rssMb)
    const phase = String(step.phase)
    if (phase === 'parsing' && !update) files = Number(step.total) || 0
    // Known before the expensive part starts: a repository this memory limit cannot hold is not tried
    if (maxFiles > 0 && files > maxFiles) stop.abort()
    // Each worker costs memory of its own. With one, a build takes about half as long again, but a large repository fits
    if (maxRssMb > 0 && files > maxRssMb && !oneWorker()) stop.abort()
    const now = Date.now()
    if (phase === lastPhase && now - lastProgress < 500) return
    lastPhase = phase
    lastProgress = now
    send({ type: 'progress', phase, current: Number(step.current) || 0, total: Number(step.total) || 0, rssMb })
  }

  let graph = null
  try {
    let changed = true
    if (update) {
      fs.copyFileSync(path.join(store, path.basename(published.file)), database, fs.constants.COPYFILE_FICLONE)
      graph = await NxGraph.open(root)
      send({ type: 'started', mode: 'update' })
      const result = await graph.sync({ onProgress: progress, throwIfLocked: true, resynthesize: 'always' })
      changed = result.filesAdded + result.filesModified + result.filesRemoved > 0
    } else {
      graph = await NxGraph.init(root)
      send({ type: 'started', mode: 'full' })
      let result = await graph.indexAll({ onProgress: progress, signal: stop.signal })
      if (maxFiles > 0 && files > maxFiles) throw Object.assign(fail('too_large', `${files} files, the limit is ${maxFiles}`), { files })
      if (stop.signal.aborted) {
        // Stopped as soon as the files were counted: from the start again, with one worker
        graph.close()
        graph = null
        removeWork(work)
        makeWork(work)
        useOneWorker()
        stop = new AbortController()
        graph = await NxGraph.init(root)
        result = await graph.indexAll({ onProgress: progress, signal: stop.signal })
      }
      if (!result.success) throw fail('engine_error', `The index failed: ${JSON.stringify(result.errors ?? []).slice(0, 2000)}`)
    }
    peakRssMb = Math.max(peakRssMb, Math.round(process.memoryUsage.rss() / 1024 / 1024))
    const stats = graph.getStats()
    graph.close()
    graph = null
    const links = changed ? addLinks(database, root, folder) : stats.edgeCount

    const base = {
      engineId,
      root,
      commit,
      files: stats.fileCount,
      symbols: stats.nodeCount,
      links,
      checkedAt: Date.now(),
    }
    if (!changed) {
      // Nothing to publish: the graph people read is already this one
      const manifest = { ...published, ...base }
      writeManifest(store, manifest)
      send({ type: 'done', mode: 'update', changed: false, manifest, durationMs: Date.now() - startedAt, peakRssMb })
      return
    }

    finishDatabase(database)
    const file = `graph-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}.db`
    const target = path.join(store, file)
    move(database, `${target}.part`)
    fs.renameSync(`${target}.part`, target)
    const manifest = { ...base, file, bytes: fs.statSync(target).size, builtAt: base.checkedAt }
    writeManifest(store, manifest)
    removeOldGenerations(store, file)
    send({ type: 'done', mode: update ? 'update' : 'full', changed: true, manifest, durationMs: Date.now() - startedAt, peakRssMb })
  } finally {
    // Windows cannot remove a database that is still open
    try { graph?.close() } catch { /* the build's own error matters */ }
    removeWork(work)
  }
}

/**
 * Has the engine read more file endings than it knows, as if each repository's `nxgraph.json` named them. The engine asks
 * for that file's list whenever it looks at a path, so this is the one place to add to it; the repository's own words win.
 * A Salesforce project has `.tab` files of its own, which the engine reads by their folder: there the ending is not told.
 */
function tellEndings(folder, endings) {
  if (Object.keys(endings).length === 0) return
  const settings = require(path.join(folder, 'dist', 'project-config.js'))
  const own = settings.loadExtensionOverrides
  const told = new Map()
  settings.loadExtensionOverrides = root => {
    if (!told.has(root)) {
      const { '.tab': tab, ...rest } = endings
      const salesforce = ['sfdx-project.json', 'package.xml', 'src/package.xml', 'manifest/package.xml'].some(name => fs.existsSync(path.join(root, name)))
      told.set(root, tab === undefined || salesforce ? rest : { ...rest, '.tab': tab })
    }
    return { ...told.get(root), ...own(root) }
  }
}

/** Adds what the engine has no links for (`changelogs.cjs`, `mappers.cjs`, `sql-strings.cjs`, `query-builders.cjs`) and answers how many links the graph has then. */
function addLinks(file, root, folder) {
  const { DatabaseSync } = require('node:sqlite')
  const part = name => require(path.join(folder, 'dist', 'extraction', name))
  const db = new DatabaseSync(file)
  try {
    const engine = {
      maskSql: part('languages/sql.js').maskSql,
      scanSqlBatchStatement: part('cobol-sql.js').scanSqlBatchStatement,
      stripXmlComments: part('mybatis-extractor.js').MyBatisExtractor.stripXmlComments,
    }
    declareTables(db, root, engine)
    linkMappers(db, root, engine)
    linkSqlStrings(db, root, engine)
    linkQueryBuilders(db, root)
    return Number(db.prepare('SELECT count(*) AS links FROM edges').get().links)
  } finally {
    db.close()
  }
}

/** Folds the write-ahead log in, leaves WAL mode and checks the file, so a reader opens one plain file. */
function finishDatabase(file) {
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const mode = db.prepare('PRAGMA journal_mode=DELETE').get()
    if (String(Object.values(mode)[0]).toLowerCase() !== 'delete') throw fail('engine_error', 'The database is still in use')
    const check = db.prepare('PRAGMA quick_check(1)').get()
    if (String(Object.values(check)[0]).toLowerCase() !== 'ok') throw fail('engine_error', 'The database failed its check')
  } finally {
    db.close()
  }
}

function writeManifest(store, manifest) {
  const target = path.join(store, MANIFEST)
  const next = `${target}.${process.pid}.tmp`
  fs.writeFileSync(next, `${JSON.stringify(manifest, null, 2)}\n`)
  fs.renameSync(next, target)
}

function removeOldGenerations(store, keep) {
  for (const name of fs.readdirSync(store)) {
    if (name === keep || !/^graph-.*\.db(?:\.part)?$/.test(name)) continue
    // Windows refuses while a reader still has it open: the next build tries again
    try { fs.rmSync(path.join(store, name), { force: true }) } catch { /* later */ }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// serve

/**
 * The links that are no calls: from code to the table or file it reads or writes, and from a job's step to the program it
 * runs. The engine keeps them out of its lists of callers and callees and out of an impact that does not name them, so a
 * table with ten readers would be answered with "No callers found". `dataLinks` adds them to the engine's answers.
 */
const DATA_LINKS = ['reads', 'writes', 'executes']
const NOTHING_FOUND = /^(?:No (?:callers|callees|relevant code) found|Symbol "[^\n]*" not found)/
/** Names of an exploration that are looked up, and parts of a program or class that are looked through. */
const MAX_NAMES = 12
const MAX_PARTS = 2000

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()
const lastPart = name => name.split(/[./]|::/).pop() ?? name
/** A name as the code writes it: the engine keeps that a job's step names a procedure and not a program. */
const written = name => name.replace(/^proc:/, '')

/** `findAllSymbols` is the lookup of the engine's own tools. */
function dataLinks(findAllSymbols) {
  const placeholders = values => values.map(() => '?').join(',')

  /** Reads and writes of a table, and runs of a program, that this repository uses but does not declare. */
  const undeclared = (db, name) => {
    const tail = lastPart(name)
    const tails = [...new Set([tail, tail.toLowerCase(), tail.toUpperCase()])]
    return db.prepare(`SELECT from_node_id AS source, reference_kind AS kind, reference_name AS name, line FROM unresolved_refs
      WHERE status = 'failed' AND name_tail IN (${placeholders(tails)}) AND reference_kind IN (${placeholders(DATA_LINKS)}) ORDER BY file_path, line`)
      .all(...tails, ...DATA_LINKS).map(ref => ({ ...ref, name: written(ref.name) })).filter(ref => sameName(ref.name, name) || (tail === name && sameName(lastPart(ref.name), name)))
  }

  /**
   * What `symbol` names, and how the code writes it: SQL, PL/SQL and COBOL do not tell upper from lower case, the
   * engine's lookup does. With several spellings nothing is chosen: the engine then suggests them.
   */
  const lookUp = (entry, symbol) => {
    const found = spelledSo(entry, symbol)
    return { ...found, tables: tablesOf(entry).tableLinks(symbol, found.nodes) }
  }
  /** The tables that classes stand for, which no SQL has to name. */
  const tablesOf = entry => (entry.reader ??= reader(entry, entry.view))
  const spelledSo = ({ graph, db }, symbol) => {
    const nodes = findAllSymbols(graph, symbol).nodes
    if (nodes.length > 0) return { name: symbol, nodes, refs: [] }
    const spelled = new Set()
    for (const text of new Set([symbol, lastPart(symbol)])) {
      if (!text) continue
      for (const { node } of graph.searchNodes(text, { limit: 50 })) {
        const qualified = node.qualifiedName.slice(-symbol.length)
        if (sameName(node.name, symbol)) spelled.add(node.name)
        else if (text !== symbol && sameName(node.name, text) && sameName(qualified.replaceAll('::', '.'), symbol.replaceAll('::', '.'))) spelled.add(qualified)
      }
    }
    if (spelled.size === 1) {
      const [name] = spelled
      const found = findAllSymbols(graph, name).nodes
      if (found.length > 0) return { name, nodes: found, refs: [] }
    }
    const refs = spelled.size === 0 ? undeclared(db, symbol) : []
    const names = new Set(refs.map(ref => ref.name))
    return { name: names.size === 1 ? refs[0].name : symbol, nodes: [], refs }
  }

  /** The package, class or program that `node` is a part of; null for one that stands alone in its file. */
  const wholeOf = (graph, node) => {
    const [link] = graph.getIncomingEdgesTo([node.id], ['contains'])
    const whole = link ? graph.getNode(link.source) : null
    return whole && whole.kind !== 'file' ? whole : null
  }

  /** One row for each piece of code and what it uses: `node` or, when it is not declared here, `name`. */
  const linksOf = ({ graph, db }, { nodes, refs, tables = [] }, direction) => {
    const own = new Set(nodes.map(node => node.id))
    const rows = new Map()
    const add = (key, row, kind) => {
      const held = rows.get(key) ?? { ...row, kinds: new Set() }
      held.kinds.add(kind)
      rows.set(key, held)
    }
    if (direction === 'incoming') {
      const links = [...graph.getIncomingEdgesTo([...own], DATA_LINKS), ...refs, ...tables]
      for (const { source, kind, line } of links) {
        const node = graph.getNode(source)
        // Shown where it reads, not where it starts, and with the package or program it is a part of
        if (node) add(node.id, { node, line: line || node.startLine, from: wholeOf(graph, node) }, kind)
      }
      return [...rows.values()]
    }
    // Also from inside: a program's paragraphs, a package's procedures. And a job runs what its procedures run: their steps
    // are parts of it too
    const ids = new Set(own)
    const lent = new Map()
    const depths = new Map([...own].map(id => [id, 0]))
    for (let level = [...ids], depth = 1; level.length > 0 && ids.size < MAX_PARTS; depth++) {
      const parts = graph.getOutgoingEdgesFrom(level, ['contains']).map(edge => edge.target)
      const ran = graph.getOutgoingEdgesFrom(level, ['executes']).map(edge => graph.getNode(edge.target)).filter(node => node?.language === 'jcl')
      for (const node of ran) if (!ids.has(node.id)) lent.set(node.id, node)
      level = [...new Set([...parts, ...ran.map(node => node.id)])].filter(id => !ids.has(id))
      for (const id of level) {
        ids.add(id)
        depths.set(id, depth)
      }
    }
    const inside = source => {
      if (own.has(source)) return null
      const node = graph.getNode(source)
      const whole = node && lent.size > 0 ? wholeOf(graph, node) : null
      return whole && lent.has(whole.id) ? { name: `${node.name} of ${whole.name}` } : node
    }
    for (const { source, target, kind } of graph.getOutgoingEdgesFrom([...ids], DATA_LINKS)) {
      const node = graph.getNode(target)
      if (node) add(`${source}\0${target}`, { node, line: node.startLine, source, from: inside(source) }, kind)
    }
    for (const source of ids) {
      const uses = db.prepare(`SELECT reference_kind AS kind, reference_name AS name, line, file_path AS file FROM unresolved_refs
        WHERE status = 'failed' AND from_node_id = ? AND reference_kind IN (${placeholders(DATA_LINKS)}) ORDER BY line`).all(source, ...DATA_LINKS)
      for (const { kind, name, line, file } of uses) add(`${source}\0${name}`, { name: written(name), file, line, source, from: inside(source) }, kind)
    }
    // In the order of the code: a job's steps, then those of its procedures
    const places = graph.getNodesByIds([...new Set([...rows.values()].map(row => row.source))])
    const order = row => [depths.get(row.source) ?? 0, places.get(row.source)?.startLine ?? 0]
    return [...rows.values()].map(row => ({ row, at: order(row) })).sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]).map(({ row }) => row)
  }

  /** The list in the shape of the engine's own (`- name (kind) - file:line — via link`), or ''. */
  const list = (entry, found, direction, { limit = 20, offset = 0 } = {}) => {
    const rows = linksOf(entry, found, direction)
    if (rows.length === 0) return ''
    const title = direction === 'incoming' ? `What reads, writes or runs ${found.name}` : `What ${found.name} reads, writes or runs`
    const shown = rows.slice(offset, offset + limit).map(({ node, name, file, line, from, kinds }) => {
      const what = node ? `${node.name} (${node.kind}) - ${node.filePath}` : `${name} (not declared in this repository) - ${file}`
      return `- ${what}${line ? `:${line}` : ''} — via ${[...kinds].map(kind => ({ stands_for: 'standing for it', references: 'naming it' })[kind] ?? kind).join(', ')}${from ? `, in ${from.name}` : ''}`
    })
    const cut = shown.length < rows.length ? `\n\n> Showing ${shown.length} of ${rows.length}${offset ? `, after the first ${offset}` : ''}; pass \`limit\` (up to 100) or \`offset\` for the others.` : ''
    return `**${title} (${rows.length} found)**\n\n${shown.join('\n')}${cut}`
  }

  const join = (answer, added) => (added.length === 0 ? answer : (NOTHING_FOUND.test(answer) ? added : [answer.trimEnd(), ...added]).join('\n\n'))

  return {
    lookUp,
    /** The engine's answer about one symbol, with these links and the calls that have none (`open-calls.cjs`). */
    aboutSymbol(entry, tool, found, args, answer) {
      const inFile = typeof args.file === 'string' ? found.nodes.filter(node => node.filePath === args.file || node.filePath.endsWith(`/${args.file}`)) : []
      const wanted = inFile.length > 0 ? { ...found, nodes: inFile } : found
      const isImpact = tool === 'nxgraph_impact'
      // An impact follows the links by itself, but not to what is not declared here
      const linked = isImpact && !NOTHING_FOUND.test(answer) ? '' : list(entry, wanted, tool === 'nxgraph_callees' ? 'outgoing' : 'incoming', args)
      // The next page of a list has them no second time
      const calls = args.offset ? null : (entry.calls ??= openCalls(entry.db, isTest))
      const open = !calls ? '' : tool === 'nxgraph_callees' ? fromText(calls, found.name, wanted.nodes) : toText(calls, lastPart(found.name), wanted.nodes, { risk: isImpact })
      return join(answer, [linked, open].filter(Boolean))
    },
    /** The engine's answer to an exploration, with what reads, writes or runs the tables, files and programs it names. */
    aboutNames(entry, query, answer) {
      const names = [...new Set(String(query).split(/[\s,;?"'`()]+/).filter(name => name.length > 2))].slice(0, MAX_NAMES)
      const lists = names.map(name => list(entry, lookUp(entry, name), 'incoming', { limit: 10 }))
      return join(answer, [...new Set(lists)].filter(Boolean))
    },
  }
}

/** The file of `hidden` holds the paths to leave out, a JSON list: there can be more of them than a command line takes. */
function pack({ database, out, hidden }) {
  try { os.setPriority(10) } catch { /* not allowed: it runs as it is */ }
  const { codeEdgeSql } = require(path.join(engineRoot(), 'dist', 'docs', 'isolation.js'))
  const made = writePortable({ database, out, hidden: hidden ? JSON.parse(fs.readFileSync(hidden, 'utf8')) : [], isCodeEdge: codeEdgeSql('e.') })
  send({ type: 'done', ...made })
}

function serve() {
  const { root, NxGraph, DatabaseConnection, impactLinks } = engine()
  const { ToolHandler } = require(path.join(root, 'dist', 'mcp', 'tools.js'))
  const { lookUp, aboutSymbol, aboutNames } = dataLinks(require(path.join(root, 'dist', 'graph', 'named-symbol-flow.js')).findAllSymbols)
  const followed = [...impactLinks, ...DATA_LINKS]
  const { computeRisk } = require(path.join(root, 'dist', 'graph', 'risk.js'))
  const { lookupCommunities } = require(path.join(root, 'dist', 'graph', 'change-impact.js'))
  const deadCode = require(path.join(root, 'dist', 'graph', 'dead-code.js'))
  /** `<database>\0<view>` → its open graph, oldest use first */
  const open = new Map()
  let queue = Promise.resolve()

  const close = key => {
    const entry = open.get(key)
    open.delete(key)
    try { entry?.graph.close() } catch { /* already closed */ }
  }

  const openGraph = (database, view) => {
    const key = `${database}\0${view}`
    let entry = open.get(key)
    if (entry) {
      open.delete(key)
    } else {
      // A newer generation replaced the file: the old one is not asked about again
      const store = path.dirname(database)
      for (const [other, held] of open) if (path.dirname(held.database) === store && held.database !== database) close(other)
      const connection = DatabaseConnection.open(database, { readOnly: true })
      const graph = NxGraph.fromReadOnly(connection, view, { mode: 'shared', readOnly: true })
      entry = { graph, db: connection.getDb(), handler: new ToolHandler(graph), database, view }
    }
    open.set(key, entry)
    while (open.size > MAX_OPEN) close(open.keys().next().value)
    return entry
  }

  const answer = async request => {
    const { id, database, view, tool, args } = request
    try {
      const entry = openGraph(database, view)
      if (tool === 'files') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(entry.graph.getFiles().map(file => file.path)) })
        return
      }
      if (tool === 'comments') {
        const rows = entry.db.prepare('SELECT line, marker, text FROM rationale WHERE file_path = ? ORDER BY line, id LIMIT ?').all(String(args?.file ?? ''), MAX_COMMENTS)
        send({ type: 'answer', id, ok: true, text: JSON.stringify(rows.map(({ line, marker, text }) => ({ line, marker, text }))) })
        return
      }
      if (tool === 'uses') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(usesOf(entry, view, args ?? {})) })
        return
      }
      if (tool === 'reach') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(reachOf(entry, view, args ?? {}, { computeRisk, lookupCommunities })) })
        return
      }
      if (tool === 'flags') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(flagsOf(entry, view, args ?? {})) })
        return
      }
      if (tool === 'unused') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(unusedOf(entry, view, args ?? {}, deadCode)) })
        return
      }
      if (tool === 'jobs') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(jobsOf(entry, view, args ?? {})) })
        return
      }
      if (tool === 'settings') {
        send({ type: 'answer', id, ok: true, text: JSON.stringify(settingsOf(entry, view, args ?? {})) })
        return
      }
      const symbol = typeof args?.symbol === 'string' ? args.symbol : null
      const found = symbol === null ? null : lookUp(entry, symbol)
      const asked = { ...args, ...(found ? { symbol: found.name } : {}), ...(tool === 'nxgraph_impact' ? { edgeKinds: followed } : {}) }
      const result = await entry.handler.execute(tool, asked)
      let text = (result.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (result.isError !== true) {
        text = found ? aboutSymbol(entry, tool, found, asked, text) : aboutNames(entry, asked.query, text)
        if (found && found.name !== symbol) text = `${symbol} is spelled ${found.name} in the code.\n\n${text}`
      }
      send({ type: 'answer', id, ok: result.isError !== true, text })
    } catch (error) {
      process.stderr.write(`${error && error.stack ? error.stack : error}\n`)
      send({ type: 'answer', id, ok: false, code: 'engine_error' })
    }
  }

  let buffered = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffered += chunk
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const line = buffered.slice(0, end)
      buffered = buffered.slice(end + 1)
      if (!line.trim()) continue
      const request = JSON.parse(line)
      // One at a time: the engine's reads are synchronous, so nothing is lost by it
      queue = queue.then(() => answer(request))
    }
    if (buffered.length > MAX_LINE) process.exit(1)
  })
  process.stdin.on('end', () => {
    void queue.then(() => {
      for (const key of [...open.keys()]) close(key)
      process.exit(0)
    })
  })
  send({ type: 'ready', pid: process.pid })
}

// ---------------------------------------------------------------------------------------------------------------
// Start: the watcher thread of a build, or the process itself (last in the file, once everything above exists)

if (!isMainThread && workerData && workerData.watch === true) {
  const { maxRssMb, timeoutMs, parentPid } = workerData
  const startedAt = Date.now()
  const end = code => {
    send({ type: 'failed', code })
    process.kill(process.pid, 'SIGKILL')
  }
  let ticks = 0
  setInterval(() => {
    // The whole process's memory, the engine's worker threads included
    if (maxRssMb > 0 && process.memoryUsage.rss() > maxRssMb * 1024 * 1024) end('memory')
    else if (timeoutMs > 0 && Date.now() - startedAt > timeoutMs) end('timeout')
    else if (++ticks % 20 === 0 && process.platform !== 'win32' && process.ppid !== parentPid) {
      // The app that asked is gone (it crashed): nobody would read the result, and a build never outlives it
      process.kill(process.pid, 'SIGKILL')
    }
  }, 100)
} else if (isMainThread) {
  main().catch(error => {
    process.stderr.write(`${error && error.stack ? error.stack : error}\n`)
    send({ type: 'failed', code: failureCode(error), ...(error && typeof error.files === 'number' ? { files: error.files } : {}) })
    process.exit(1)
  })
}
