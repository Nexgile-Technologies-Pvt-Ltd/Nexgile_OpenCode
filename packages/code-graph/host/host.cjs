/**
 * The CodeGraph helper process. Nexgile Code never loads the engine into the app, the runner or an API: it starts this
 * file as a process of its own, on Node 22.5 or later (`node:sqlite`) or the app's Electron as Node, so the engine's
 * memory, crashes and minutes of CPU stay outside. Plain CommonJS, run as it is: nothing builds it.
 *
 *   node <flags> host.cjs build '<BuildRequest JSON>'    one build or update, then exits
 *   node <flags> host.cjs serve                          answers questions from finished graphs, one JSON line each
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
 * tools. The reader's folder (`view`) may be another checkout of the same repository than the one indexed: source is
 * read from there, and the engine marks each file that differs from the one it indexed. It ends when stdin closes.
 */
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { Worker, isMainThread, workerData } = require('node:worker_threads')

const ENGINE = '@nexgile-technologies-pvt-ltd/nxgraph'
const BUILD_FOLDER = '.nxgraph-nexgile'
const DATABASE = 'nxgraph.db'
const MANIFEST = 'graph.json'
/** Graphs a serving process keeps open. Each costs its page cache and a few prepared statements. */
const MAX_OPEN = 4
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
  if (process.platform === 'linux') try { fs.writeFileSync('/proc/self/oom_score_adj', mode === 'build' ? '1000' : '800') } catch { /* no /proc */ }
  if (mode === 'build') return build(JSON.parse(process.argv[3]))
  if (mode === 'serve') return serve()
  throw fail('bad_request', 'Usage: host.cjs build <json> | serve')
}

function engineRoot() {
  return path.dirname(require.resolve(`${ENGINE}/package.json`))
}

function engine() {
  const root = engineRoot()
  const lib = require(root)
  return { root, NxGraph: lib.default, DatabaseConnection: lib.DatabaseConnection, unsafeRoot: require(path.join(root, 'dist', 'directory.js')).unsafeIndexRootReason }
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
  const { root, store, engineId, maxRssMb = 0, maxFiles = 0, timeoutMs = 0, niceness = 10, env = {}, commit = null, force = false } = request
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

  const { NxGraph, unsafeRoot } = engine()
  const unsafe = unsafeRoot(root)
  if (unsafe) throw fail('unsafe_folder', `Not a project folder: ${unsafe}`)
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
    peakRssMb = Math.max(peakRssMb, Math.round(process.memoryUsage.rss() / 1024 / 1024))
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
    send({ type: 'progress', phase, current: Number(step.current) || 0, total: Number(step.total) || 0 })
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
      if (maxFiles > 0 && files > maxFiles) throw fail('too_large', `${files} files, the limit is ${maxFiles}`)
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

    const base = {
      engineId,
      root,
      commit,
      files: stats.fileCount,
      symbols: stats.nodeCount,
      links: stats.edgeCount,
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

function serve() {
  const { root, NxGraph, DatabaseConnection } = engine()
  const { ToolHandler } = require(path.join(root, 'dist', 'mcp', 'tools.js'))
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
      const graph = NxGraph.fromReadOnly(DatabaseConnection.open(database, { readOnly: true }), view, { mode: 'shared', readOnly: true })
      entry = { graph, handler: new ToolHandler(graph), database }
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
      const result = await entry.handler.execute(tool, args ?? {})
      const text = (result.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n')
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
    send({ type: 'failed', code: failureCode(error) })
    process.exit(1)
  })
}
