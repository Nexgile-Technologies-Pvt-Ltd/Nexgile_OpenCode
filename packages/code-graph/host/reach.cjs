/**
 * What a change reaches (IMP-1), as data for the impact report of a spec: one question for everything the change starts
 * from in one repository. It stands on the reader of `uses.cjs`: the same things, links and left out files.
 *
 * A start is a name (with a table's column, or one of several things of the name), some lines of a file, or a whole file.
 * Lines stand for the routine they are in; where there is none, for what they declare; else for their file. A whole file
 * stands for everything in it. A package from outside (SCN-3) is a start by the names it is imported with; it stands for the lines that load it, one for
 * each file, and nothing is followed from there: whether the program uses the package at all is the question.
 *
 * The engine links a constant that another file imports to that file only, and a class's fields to nothing. The routines
 * whose own lines hold the name are taken there, as `uses.cjs` does for a table's column: found by name, not by link.
 *
 * A row is one piece of code that uses a start, itself or through others, with the shortest way to it. What the change
 * starts from is no row. `print` is a digest of the code's own lines without spaces: two answers with the same one are
 * about the same code. `risk` is the engine's own level for what uses the start. `tests` counts the pieces of test code
 * that reach the start within `testSteps` (`testedBy`): whether anything would notice that it behaves differently (IMP-2). A test that
 * sends a request has no link here, so `routes` has the routes that lead to the start as near, for who can find such a test,
 * and `otherRoutes` those that lead to none: `/items/${id}` in a test calls `/items/{id}`, and never `/items/search`.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { CASELESS, MAX_ROWS, MAX_STEPS, isTest, plain, reader, what } = require('./uses.cjs')

const MAX_STARTS = 200
/** Things of one start that are listed, and starts that a row names. */
const MAX_THINGS = 20
const MAX_FROM = 10
/** Routes that lead to one start, and the others of the repository. */
const MAX_ROUTES = 100
const MAX_OTHER_ROUTES = 2_000
const MAX_READ_ROUTES = 10_000
/** Pieces of test code that are named for one start. */
const MAX_TESTED_BY = 500
/** After this the starts that are left are not looked at (`late`): the asker waits for 45 s at most. */
const MAX_MS = 25_000
/** Files that import one start and are looked through for the routines that name it. */
const MAX_NAMERS = 100
/** Reading files for `print`. */
const MAX_READ_FILES = 2_000
const MAX_READ_BYTES = 4 * 1024 * 1024
const MAX_READ_MS = 8_000

/** Languages that also load a package in the middle of their code, where the engine keeps no import: `const { x } = require('y')`, `export … from`. */
const LOADS_IN_CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i
const LOADS = /\b(?:from|import|require\s*\(|import\s*\(|require\.resolve\s*\()\s*(['"`])([^'"`\n]{1,300})\1/g
const MAX_IMPORT_NAMES = 10

const HOW = ['writes', 'reads', 'calls', 'runs', 'uses']
const CALLABLE = new Set(['function', 'method', 'component', 'route'])
const CLASSES = new Set(['class', 'interface', 'struct', 'enum', 'trait', 'protocol'])
const SQL = new Set(['sql', 'plsql', 'tsql'])

const digest = text => createHash('sha256').update(text).digest('hex').slice(0, 16)
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
/** Whether `a` is the shorter way; of two as long, the one that is said first, whatever order the graph has them in. */
const isNearer = (a, b) => (a.step - b.step || HOW.indexOf(a.how) - HOW.indexOf(b.how) || a.line - b.line || compare(a.through ?? '', b.through ?? '')) < 0
const byPlace = (a, b) => compare(a.filePath, b.filePath) || a.startLine - b.startLine || compare(a.id, b.id)
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)
const lineNumber = value => (Number.isInteger(value) && value > 0 ? value : null)

function reachOf(entry, view, args, { computeRisk, lookupCommunities }) {
  const { graph, db, seen, things, thingOf, holders, withParts, matchOf, listed, usesNow, pick, usersOf, naming, said } = reader(entry, view, args.hidden)
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.round(Number(args.steps)) || 3))
  const testSteps = Math.min(steps, Math.max(1, Math.round(Number(args.testSteps)) || steps))
  const startedAt = Date.now()
  const nodesOf = rows => [...graph.getNodesByIds(rows.map(row => row.id)).values()].filter(seen).sort(byPlace)

  // -------------------------------------------------------------------------------------------------------------
  // What a start stands for

  const fileOf = file => nodesOf(db.prepare("SELECT id FROM nodes WHERE kind = 'file' AND file_path = ?").all(file))[0] ?? null

  /** The thing a node is a declaration of: a package's specification and its body are one. */
  const whole = node => (SQL.has(node.language) ? things(plain(node.qualifiedName)).find(thing => thing.nodes.some(other => other.id === node.id)) : null) ?? thingOf([node])

  /** What stands at the lines: the innermost routines, else what the lines declare. */
  const atLines = (file, from, to, routine) => {
    const nodes = nodesOf(db.prepare(`SELECT id FROM nodes WHERE file_path = ? AND start_line <= ? AND end_line >= ?
      AND kind NOT IN ('file', 'import', 'export', 'parameter', 'section', 'package') LIMIT 2000`).all(file, to, from))
    const over = holders(nodes.map(node => node.id))
    const routines = nodes.filter(node => CALLABLE.has(node.kind))
    if (routines.length > 0) {
      const called = routine ? routines.filter(node => (CASELESS.has(node.language) ? plain(node.name) === plain(routine) : node.name === routine)) : []
      const outer = new Set(routines.flatMap(node => over.get(node.id) ?? []))
      return (called.length > 0 ? called : routines.filter(node => !outer.has(node.id))).map(node => ({ thing: whole(node), column: null }))
    }
    const columns = nodes.filter(node => node.kind === 'field' && SQL.has(node.language))
    const here = new Set(nodes.map(node => node.id))
    const outermost = nodes.filter(node => !(over.get(node.id) ?? []).some(id => here.has(id)))
    // One column of a table's declaration is that column; more of it, or its first line, is the table
    if (columns.length === 1 && outermost.length === 1 && from > outermost[0].startLine) {
      const { thing, column } = pick(columns[0].qualifiedName, null, matchOf(thingOf([columns[0]])))
      if (thing) return [{ thing, column }]
    }
    // So with the fields of a class: `static LIMIT = 5` is not the whole class
    if (outermost.length === 1 && CLASSES.has(outermost[0].kind) && from > outermost[0].startLine) {
      const members = nodes.filter(node => over.get(node.id)?.[0] === outermost[0].id)
      // One that holds all of the lines is meant alone: `}), Second({` begins on the line that the first one ends on
      const all = members.filter(node => node.startLine <= from && node.endLine >= to)
      if (members.length > 0) return (all.length > 0 ? all : members).map(node => ({ thing: whole(outermost[0]), column: node.name, member: node }))
    }
    return outermost.map(node => ({ thing: whole(node), column: null }))
  }

  const texts = new Map()
  const readUntil = Date.now() + MAX_READ_MS
  const textOf = file => {
    try {
      const at = fs.realpathSync(path.join(view, file))
      return !path.relative(fs.realpathSync(view), at).startsWith('..') && fs.statSync(at).size <= MAX_READ_BYTES ? fs.readFileSync(at, 'utf8') : null
    } catch {
      return null
    }
  }

  /** Start → its answer, for the packages from outside: the line of each file that loads it, tests last. */
  const loadedBy = asked => {
    const all = asked.filter(start => Array.isArray(start.imports)).map(start => ({
      start, inside: text(start.inside, 4) ?? '/', names: start.imports.slice(0, MAX_IMPORT_NAMES).map(name => text(name, 300)).filter(Boolean), files: new Map(),
    }))
    const note = (one, file, line) => one.files.set(file, Math.min(line, one.files.get(file) ?? line))
    const imports = db.prepare("SELECT id FROM nodes WHERE kind = 'import' AND (name = ? OR substr(name, 1, length(?)) = ?) LIMIT 5000")
    for (const one of all) for (const name of one.names) for (const node of nodesOf(imports.all(name, name + one.inside, name + one.inside))) note(one, node.filePath, node.startLine)
    const inCode = all.filter(one => one.inside === '/')
    let isCut = false
    for (const { path: file } of inCode.length > 0 ? graph.getFiles() : []) {
      if (!LOADS_IN_CODE.test(file) || !seen({ filePath: file })) continue
      if (Date.now() > readUntil) {
        isCut = true
        break
      }
      const code = textOf(file)
      for (const found of code?.matchAll(LOADS) ?? []) {
        const loaded = found[2]
        for (const one of inCode) if (one.names.some(name => loaded === name || loaded.startsWith(`${name}/`))) note(one, file, code.slice(0, found.index).split('\n').length)
      }
    }
    return new Map(all.map(({ start, names, files }) => {
      const places = [...files].map(([file, line]) => ({ match: `${file}:${line}`, name: names[0], what: 'import', file, line, in: null, places: 1, end: line }))
        .sort((a, b) => Number(isTest(a.file)) - Number(isTest(b.file)) || compare(a.file, b.file))
      const tests = places.filter(place => isTest(place.file)).length
      return [start, { state: places.length > 0 ? 'found' : isCut ? 'late' : 'not_found', things: places.slice(0, MAX_THINGS), thingsTotal: places.length, direct: places.length - tests, total: places.length, tests }]
    }))
  }

  /** `subjects`: what the start stands for; or what a name could mean; or neither, when nothing here has the name. */
  const subjectsOf = start => {
    const file = text(start.file, 2_000)
    if (file) {
      const node = fileOf(file)
      if (!node) return { subjects: [] }
      const from = lineNumber(start.from)
      const at = from === null ? [] : atLines(file, from, Math.max(from, lineNumber(start.to) ?? from), text(start.routine, 300))
      return { subjects: at.length > 0 ? at : [{ thing: thingOf([node]), column: null }] }
    }
    const symbol = text(start.symbol, 500)
    if (!symbol) return { subjects: [] }
    const { all, thing, column } = pick(symbol, text(start.column, 200), text(start.match, 2_000))
    return thing ? { subjects: [{ thing, column }] } : { subjects: [], all }
  }

  // -------------------------------------------------------------------------------------------------------------
  // What uses them

  /** The routines of `file` whose own lines hold `name`, and what uses those, as rows. */
  const namersIn = (file, name, names) => {
    const routines = nodesOf(db.prepare(`SELECT id FROM nodes WHERE file_path = ? AND kind IN (${[...CALLABLE].map(() => '?').join(',')}) LIMIT 2000`).all(file, ...CALLABLE))
    const inside = holders(routines.map(node => node.id))
    const naming = new Map(routines.flatMap(node => (line => (line === null ? [] : [[node, line]]))(names.line(node, node.startLine))))
    // The method that names it, not the function around it
    const outer = new Set([...naming.keys()].flatMap(node => inside.get(node.id) ?? []))
    return [...naming].filter(([node]) => !outer.has(node.id)).flatMap(([node, line]) => [
      { node, how: 'uses', line, step: 1, through: null },
      ...(steps > 1 ? usersOf(thingOf([node]), null, steps - 1).rows.map(row => ({ ...row, step: row.step + 1, through: row.through ?? node.name })) : []),
    ])
  }

  /** The users of one subject, with those that are found by its name where the engine has no link. */
  const usersWithNames = ({ thing, column, member }) => {
    const found = usersOf(thing, column, steps)
    const name = member ? member.name : thing.first?.kind === 'file' || column ? null : thing.name
    if (!name) return found
    const names = naming(name)
    const files = new Set(member ? [member.filePath] : [])
    for (const { node, step } of found.rows) if (node.kind === 'file' && step === 1 && !isTest(node.filePath) && files.size < MAX_NAMERS) files.add(node.filePath)
    const rows = new Map([...files].map(file => [file, namersIn(file, name, names)]))
    return { ...found, rows: [...found.rows.filter(row => row.node.kind !== 'file' || !rows.get(row.node.filePath)?.length), ...[...rows.values()].flat()] }
  }

  /** The routes of the program that lead to a start, or that it is, nearest first. */
  const routesTo = (subjects, uses) => {
    const routes = new Map()
    const note = (node, step) => {
      if (node.kind === 'route' && step <= testSteps && !isTest(node.filePath)) routes.set(node.name, Math.min(step, routes.get(node.name) ?? step))
    }
    for (const { thing } of subjects) for (const node of thing.nodes) note(node, 0)
    for (const { node, step } of uses.values()) note(node, step)
    return [...routes].map(([name, routeSteps]) => ({ name, steps: routeSteps })).sort((a, b) => a.steps - b.steps || compare(a.name, b.name)).slice(0, MAX_ROUTES)
  }

  const otherRoutes = answers => {
    const near = new Set(answers.flatMap(answer => answer.routes.map(route => route.name)))
    if (near.size === 0) return []
    const all = nodesOf(db.prepare("SELECT id FROM nodes WHERE kind = 'route' ORDER BY file_path, start_line LIMIT ?").all(MAX_READ_ROUTES))
    return [...new Set(all.filter(node => !isTest(node.filePath) && !near.has(node.name)).map(node => node.name))].slice(0, MAX_OTHER_ROUTES)
  }

  const starts = (Array.isArray(args.starts) ? args.starts : []).slice(0, MAX_STARTS).filter(start => start && typeof start === 'object')
  const packages = loadedBy(starts)
  const own = new Set()
  /** node id → its nearest use of any start */
  const reached = new Map()
  let more = false
  const answers = starts.map((start, index) => {
    const answer = { state: 'not_found', things: [], thingsTotal: 0, column: null, matches: [], matchesTotal: 0, direct: 0, total: 0, tests: 0, testedBy: [], routes: [], risk: 'unknown', more: false }
    if (Date.now() - startedAt > MAX_MS) return { ...answer, state: 'late' }
    if (packages.has(start)) return { ...answer, ...packages.get(start) }
    const { subjects, all = [] } = subjectsOf(start)
    if (all.length > 1) {
      const order = [...all].sort((a, b) => Number(isTest(a.first?.filePath ?? '')) - Number(isTest(b.first?.filePath ?? '')) || compare(matchOf(a), matchOf(b)))
      return { ...answer, state: 'choose', matches: listed(order.slice(0, MAX_THINGS), all.length <= MAX_THINGS ? usesNow : null), matchesTotal: all.length }
    }
    if (subjects.length === 0) return answer
    const uses = new Map()
    const itself = new Set(subjects.flatMap(subject => (subject.member ? [subject.member.id] : [...withParts(subject.thing.nodes.map(node => node.id))])))
    for (const id of itself) own.add(id)
    for (const subject of subjects) {
      const found = usersWithNames(subject)
      answer.more ||= found.more
      answer.column ??= found.column
      for (const row of found.rows) {
        const held = uses.get(row.node.id)
        if (!held || isNearer(row, held)) uses.set(row.node.id, row)
      }
    }
    for (const [id, row] of uses) {
      const held = reached.get(id)
      if (!held) reached.set(id, { ...row, from: [index] })
      else {
        if (isNearer(row, held)) Object.assign(held, row)
        if (held.from.length < MAX_FROM) held.from.push(index)
      }
    }
    const direct = [...uses.values()].filter(row => row.step === 1).length
    const risk = computeRisk({
      direct,
      total: uses.size,
      subsystems: lookupCommunities(db, [...subjects.flatMap(({ thing }) => thing.nodes.map(node => node.id)), ...uses.keys()])?.length ?? 0,
      truncated: answer.more,
      exported: subjects.some(({ thing }) => thing.nodes.some(node => node.isExported === true)),
    })
    more ||= answer.more
    // Also a test that is a start of its own, as the evidence of a rule often is: it notices all the same
    const tests = [...uses].filter(([id, row]) => row.step <= testSteps && !itself.has(id) && isTest(row.node.filePath)).map(([, row]) => row.node)
    const listedThings = listed(subjects.slice(0, MAX_THINGS).map(({ thing }) => thing))
    return {
      ...answer,
      state: 'found',
      things: listedThings.map((thing, at) => ({ ...thing, end: subjects[at].thing.first?.endLine ?? null })),
      thingsTotal: subjects.length,
      direct,
      total: uses.size,
      tests: tests.length,
      testedBy: tests.slice(0, MAX_TESTED_BY).map(node => ({ file: node.filePath, name: node.name })),
      routes: routesTo(subjects, uses),
      risk: risk.level.toLowerCase(),
    }
  })

  const rows = [...reached.values()].filter(row => !own.has(row.node.id)).sort((a, b) => a.step - b.step || byPlace(a.node, b.node))
  if (rows.length > MAX_ROWS) more = true
  const kept = rows.slice(0, MAX_ROWS)

  // -------------------------------------------------------------------------------------------------------------
  // Their own lines

  const hashes = new Map(graph.getFiles().map(file => [file.path, file.contentHash]))
  const linesOf = file => {
    // gone since, or too much to read: the graph's digest of the file stands in
    if (!texts.has(file)) texts.set(file, texts.size < MAX_READ_FILES && Date.now() < readUntil ? (textOf(file)?.split('\n') ?? null) : null)
    return texts.get(file)
  }
  const printOf = node => {
    const lines = node.kind === 'file' ? null : linesOf(node.filePath)
    const own = lines?.slice(node.startLine - 1, Math.max(node.endLine, node.startLine)).join('\n').replace(/\s+/g, '')
    return digest(own || `${hashes.get(node.filePath) ?? ''}`)
  }

  const words = said(kept)
  // A file that names a start outside of any routine is the line that does, not all of the file
  const extent = ({ node, line }) => (node.kind === 'file' ? { start: line, end: line } : { start: node.startLine, end: Math.max(node.endLine, node.startLine) })
  return { starts: answers, rows: kept.map((row, at) => ({ ...words[at], ...extent(row), print: printOf(row.node), from: row.from })), otherRoutes: otherRoutes(answers), more }
}

module.exports = { reachOf }
